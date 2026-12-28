// ============================================================================
// EXPRESS API SERVER
// ============================================================================
//
// REST API that wraps the rule engine for SaaS consumption.
//
// Start:   npm start   (or  node server/index.js)
//
// Endpoints:
//   GET  /api/health                    — health check (uptime, version, rules)
//   GET  /api/rules                     — list all rules (id, name, concept, tags, …)
//   GET  /api/rules/:id                 — single rule metadata
//   POST /api/rules/:id/generate        — generate a question  { difficulty? }
//   POST /api/rules/:id/generate-batch  — generate N questions { difficulty, count }
//   POST /api/rules/:id/try             — a person's own numbers  { difficulty, values?, chosen? }
//   POST /api/rules/:id/stress          — 300 questions, checked, with the extremes
//   GET  /api/schools                   — list all schools with labels
//   GET  /api/schools/:id/config        — full concept/slot config for a school
//   GET  /api/schools/:id/slots         — flat slot array (paper blueprint)
//   GET  /api/display-config            — conceptExplanations, titles, schoolFullNames
//   POST /api/papers/generate           — generate a full paper  { school, sets }
//   POST /api/papers/translate          — another language       { questions, lang }
//   POST /api/papers/variation          — new names and numbers  { questions, others }
//   POST /api/papers/mix                — a set from other sets  { sets, mixes }
//   POST /api/papers/check              — repeats, answers, whole numbers  { sets }
//
// ============================================================================

require('dotenv').config();

const express = require('express');
const cors = require('cors');
const path = require('path');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const logger = require('./logger');

// --- Question engine ---
const { getType, listTypes, isAdded, listAdded, setAdded } = require('../engine/registry');
const { generate, signatureOf, tryValues, stressType } = require('../engine');
const { checkBlueprint, planOf, present, makeSets, varySet, mixSets, auditPaper, translateSet, canVary, MAX_QUESTIONS, MAX_SETS } = require('../engine/papers');
const translations = require('../data/translations.json');
const { findLogic, listLogics } = require('../engine/patterns');
const typeJobs = require('./typeJobs');
const claude = require('./claude');

// --- Data layer (Firestore-first, JSON fallback) ---
const dataLoader = require('./dataLoader');
const { verifyAdmin } = require('./authMiddleware');

const app = express();
const PORT = parseInt(process.env.PORT, 10) || 3000;
const NODE_ENV = process.env.NODE_ENV || 'development';

// ── Security headers (helmet) ───────────────────────────────────────────────
app.use(helmet({
    contentSecurityPolicy: false,   // allow inline scripts in app.html for now
    crossOriginEmbedderPolicy: false
}));

// ── CORS ────────────────────────────────────────────────────────────────────
const corsOrigin = process.env.CORS_ORIGIN || '*';
app.use(cors({
    origin: corsOrigin === '*' ? true : corsOrigin.split(',').map(s => s.trim())
}));

app.use(express.json({ limit: '3mb' })); // 26 sets of 60 questions

// ── Rate limiting ───────────────────────────────────────────────────────────
const windowMs = parseInt(process.env.RATE_LIMIT_WINDOW_MS, 10) || 15 * 60 * 1000;

// General API limiter
const apiLimiter = rateLimit({
    windowMs,
    max: parseInt(process.env.RATE_LIMIT_MAX_REQUESTS, 10) || 1000,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many requests — please try again later.' }
});

// Stricter limiter for generation endpoints (expensive operations)
const generateLimiter = rateLimit({
    windowMs,
    max: parseInt(process.env.RATE_LIMIT_GENERATE_MAX, 10) || 300,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Generation rate limit reached — please wait before generating more.' }
});

// Each question type made with Claude costs money
const aiLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: parseInt(process.env.RATE_LIMIT_AI_MAX, 10) || 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Many question types were made in the last hour. Try again later.' }
});

// Apply general limiter to all /api/ routes
app.use('/api/', apiLimiter);

// ── Request logging middleware ──────────────────────────────────────────────
app.use((req, res, next) => {
    if (!req.path.startsWith('/api/')) return next(); // skip static files
    const start = Date.now();
    const origEnd = res.end.bind(res);
    res.end = function (...args) {
        const ms = Date.now() - start;
        const body = req.method === 'POST' ? ` ${(JSON.stringify(req.body) || '').slice(0, 300)}` : '';
        logger.info(`${req.method} ${req.originalUrl}${body} → ${res.statusCode} (${ms}ms)`);
        origEnd(...args);
    };
    next();
});

// ── Static files (serve the browser app) ────────────────────────────────────
// Only these files: the folder also holds server code and may hold private keys
const BROWSER_FILES = ['app.html', 'styles.css', 'script.js', 'papers.js', 'sets.js', 'menu.js', 'picker.js', 'trust.js', 'blueprint.js', 'types.js', 'print.js'];
app.get(BROWSER_FILES.map(f => `/${f}`), (req, res) => {
    res.sendFile(path.join(__dirname, '..', path.basename(req.path)));
});

// Redirect root to app.html
app.get('/', (req, res) => {
    res.redirect('/app.html');
});

// ============================================================================
// INPUT VALIDATION HELPERS
// ============================================================================

function validateSchool(school) {
    if (!school || typeof school !== 'string') {
        return 'Missing required field: "school"';
    }
    const sanitized = school.trim().toUpperCase();
    const validSchools = dataLoader.listSchools();
    if (!validSchools.includes(sanitized)) {
        return `Invalid school "${school}". Valid: ${validSchools.join(', ')}`;
    }
    return null; // valid
}

function validateRuleId(id) {
    if (!id || typeof id !== 'string') {
        return 'Missing rule ID';
    }
    const sanitized = id.trim();
    if (sanitized.length > 100) return 'Rule ID too long';
    if (!/^[a-z0-9_]+$/.test(sanitized)) return `Invalid rule ID format: "${id}"`;
    return null; // format valid (existence checked via getType)
}

function validateDifficulty(difficulty, rule) {
    if (!difficulty) return null; // optional, will use default
    if (typeof difficulty !== 'string') return 'Difficulty must be a string';
    const sanitized = difficulty.trim().toLowerCase();
    const validDiffs = Object.keys(rule.difficulties);
    if (!validDiffs.includes(sanitized)) {
        return `Unknown difficulty "${difficulty}" for rule "${rule.id}". Valid: ${validDiffs.join(', ')}`;
    }
    return null; // valid
}

function validateCount(count) {
    const n = parseInt(count, 10);
    if (isNaN(n) || n < 1) return 'Count must be a positive integer';
    if (n > 100) return 'Count cannot exceed 100';
    return null; // valid
}

// ============================================================================
// QUESTION HELPERS
// ============================================================================

// "mcq" means the answer is a combination, not one number
const answerTypeOf = type =>
    typeof type.answer === 'object' && !('value' in type.answer) ? 'mcq' : 'numeric';

// ============================================================================
// API ROUTES
// ============================================================================

// ---------- Health check ----------------------------------------------------

const pkg = require('../package.json');
const startTime = Date.now();

/**
 * GET /api/health
 * Returns server health information.
 */
app.get('/api/health', (req, res) => {
    const uptimeMs = Date.now() - startTime;
    res.json({
        status: 'ok',
        version: pkg.version,
        uptime: `${Math.floor(uptimeMs / 1000)}s`,
        uptimeMs,
        env: NODE_ENV,
        rules: listTypes().length,
        schools: dataLoader.listSchools().length,
        dataSource: dataLoader.getDataSource(),
        ai: claude.isReady(),
        timestamp: new Date().toISOString()
    });
});

// ---------- Rules -----------------------------------------------------------

/**
 * GET /api/rules
 * Returns an array of rule summaries.
 */
app.get('/api/rules', (req, res) => {
    const rules = listTypes().map(r => ({
        id: r.id,
        name: r.name,
        description: r.description,
        concept: r.concept,
        tags: r.tags,
        gradeLevel: r.gradeLevel,
        answerType: answerTypeOf(r),
        difficulties: Object.keys(r.difficulties),
        added: isAdded(r.id),
        own: Boolean(r.logic)
    }));
    res.json({ rules });
});

/**
 * GET /api/rules/:id
 * Returns full metadata for a single rule.
 */
app.get('/api/rules/:id', (req, res) => {
    const idErr = validateRuleId(req.params.id);
    if (idErr) return res.status(400).json({ error: idErr });

    const rule = getType(req.params.id);
    if (!rule) return res.status(404).json({ error: `Rule "${req.params.id}" not found` });

    res.json({
        id: rule.id,
        name: rule.name,
        description: rule.description,
        concept: rule.concept,
        tags: rule.tags,
        gradeLevel: rule.gradeLevel,
        answerType: answerTypeOf(rule),
        difficulties: Object.keys(rule.difficulties)
    });
});

/**
 * POST /api/rules/:id/generate
 * Body (optional): { difficulty: 'easy' }
 * Returns a generated question + answer.
 */
app.post('/api/rules/:id/generate', generateLimiter, (req, res) => {
    const idErr = validateRuleId(req.params.id);
    if (idErr) return res.status(400).json({ error: idErr });

    const rule = getType(req.params.id);
    if (!rule) return res.status(404).json({ error: `Rule "${req.params.id}" not found` });

    try {
        const { difficulty } = req.body || {};

        // Validate difficulty if provided
        if (difficulty) {
            const diffErr = validateDifficulty(difficulty, rule);
            if (diffErr) return res.status(400).json({ error: diffErr });
        }

        // Default: pick a random difficulty
        const diffs = Object.keys(rule.difficulties);
        const chosen = difficulty || diffs[Math.floor(Math.random() * diffs.length)];
        const question = present(rule, generate(rule, { difficulty: chosen }));

        res.json({ ruleId: rule.id, question: { ...question, formattedQuestion: question.question } });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

/**
 * POST /api/rules/:id/generate-batch
 * Body: { difficulty: 'easy', count: 12 }
 * Returns an array of generated questions with display options.
 */
app.post('/api/rules/:id/generate-batch', generateLimiter, (req, res) => {
    const idErr = validateRuleId(req.params.id);
    if (idErr) return res.status(400).json({ error: idErr });

    const rule = getType(req.params.id);
    if (!rule) return res.status(404).json({ error: `Rule "${req.params.id}" not found` });

    const { difficulty, count = 1 } = req.body || {};

    // Validate count
    const countErr = validateCount(count);
    if (countErr) return res.status(400).json({ error: countErr });

    // Validate difficulty
    const diffKey = difficulty || Object.keys(rule.difficulties)[0];
    if (difficulty) {
        const diffErr = validateDifficulty(difficulty, rule);
        if (diffErr) return res.status(400).json({ error: diffErr });
    }

    const n = Math.min(Math.max(parseInt(count) || 1, 1), 100);

    const questions = [];
    const used = new Set();
    try {
        while (questions.length < n) {
            const question = generate(rule, { difficulty: diffKey, avoid: used });
            used.add(signatureOf(rule, question));
            questions.push(present(rule, question));
        }
    } catch (err) {
        // No more different questions left: return the ones we have, never repeats
        logger.warn(`${rule.id}: ${questions.length} of ${n} generated: ${err.message}`);
    }

    res.json({
        ruleId: rule.id,
        difficulty: diffKey,
        requested: n,
        generated: questions.length,
        questions
    });
});

/**
 * POST /api/rules/:id/try
 * Body: { difficulty, context?, values?, chosen? }
 * The question with a person's own numbers: its answer, how it is solved, and whether
 * a paper can use it. Without "values" it starts from a new question.
 */
app.post('/api/rules/:id/try', generateLimiter, (req, res) => {
    const type = getType(req.params.id);
    if (!type) return res.status(404).json({ error: 'This question type is not here any more' });
    const { difficulty, context, values, chosen } = req.body || {};
    const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
    if (typeof difficulty !== 'string' || !Object.hasOwn(type.difficulties, difficulty)
        || (values !== undefined && !(isObject(values) && Number.isInteger(context) && type.contexts[context]))
        || (chosen !== undefined && !isObject(chosen))) {
        return res.status(400).json({ error: 'These numbers cannot be tried' });
    }
    try {
        const { question, ...result } = tryValues(type, { difficulty, context, values, chosen });
        res.json({ ...result, usable: Boolean(question) && !result.problems.length, question: question && present(type, question) });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

/** POST /api/rules/:id/stress: makes and checks 300 questions, and returns the extremes. */
app.post('/api/rules/:id/stress', generateLimiter, (req, res) => {
    const type = getType(req.params.id);
    if (!type) return res.status(404).json({ error: 'This question type is not here any more' });
    try {
        const result = stressType(type);
        res.json({ ...result, extremes: result.extremes.map(x => ({ label: x.label, working: x.working, question: present(type, x.question) })) });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// ---------- Schools ---------------------------------------------------------

/**
 * GET /api/schools
 * Returns the list of schools with labels.
 */
app.get('/api/schools', (req, res) => {
    const schoolLabels = dataLoader.getSchoolLabels();
    const schools = dataLoader.listSchools().map(s => ({
        id: s,
        label: schoolLabels[s] || s
    }));
    res.json({ schools });
});

/**
 * GET /api/schools/:id/config
 * Returns the concept configuration for a school (for dropdown population).
 */
app.get('/api/schools/:id/config', (req, res) => {
    const schoolErr = validateSchool(req.params.id);
    if (schoolErr) return res.status(400).json({ error: schoolErr });

    const config = dataLoader.getConceptConfig(req.params.id);
    if (!config) return res.status(404).json({ error: `School "${req.params.id}" not found` });
    res.json({ school: req.params.id, concepts: config });
});

/**
 * GET /api/schools/:id/slots
 * Returns the flat slot array (paper blueprint) for a school.
 */
app.get('/api/schools/:id/slots', (req, res) => {
    const schoolErr = validateSchool(req.params.id);
    if (schoolErr) return res.status(400).json({ error: schoolErr });

    const slots = dataLoader.getSlots(req.params.id);
    if (!slots) return res.status(404).json({ error: `School "${req.params.id}" not found` });
    const totalSlots = planOf(dataLoader.getSchoolRuleMap()[req.params.id.trim().toUpperCase()]).length;
    res.json({ school: req.params.id, totalSlots, slots });
});

// ---------- Display config --------------------------------------------------

/**
 * GET /api/display-config
 * Returns all display configuration (explanations, titles, school names).
 */
app.get('/api/display-config', (req, res) => {
    res.json({
        conceptExplanations: dataLoader.getConceptExplanations(),
        conceptDisplayTitles: dataLoader.getConceptDisplayTitles(),
        schoolFullNames: dataLoader.getSchoolFullNames(),
        translations: dataLoader.getTranslations()
    });
});

// ---------- Papers (batch generation) ---------------------------------------

/**
 * POST /api/papers/generate
 * Body: { school: 'SOP', sets: 4 }
 *
 * Makes a paper from the school's blueprint. Set A is new, and the other sets
 * are variations of it: same questions, new names and numbers.
 */
app.post('/api/papers/generate', generateLimiter, (req, res) => {
    const { school, sets = 1 } = req.body || {};

    const schoolErr = validateSchool(school);
    if (schoolErr) return res.status(400).json({ error: schoolErr });
    if (!Number.isInteger(sets) || sets < 1 || sets > MAX_SETS) {
        return res.status(400).json({ error: `The number of sets must be from 1 to ${MAX_SETS}` });
    }

    const id = school.trim().toUpperCase();
    const blueprint = dataLoader.getSchoolRuleMap()[id];
    const problems = checkBlueprint(blueprint);
    if (!Object.keys(blueprint).length) problems.push('it has no concepts yet');
    if (problems.length) {
        return res.status(400).json({ error: `The ${id} blueprint needs a fix: ${problems[0]}` });
    }

    try {
        const made = makeSets(blueprint, sets);
        res.json({
            school: id,
            schoolLabel: dataLoader.getSchoolLabels()[id] || id,
            schoolFullName: dataLoader.getSchoolFullNames()[id] || id,
            conceptOrder: Object.keys(blueprint),
            totalQuestions: made[0].questions.length,
            sets: made
        });
    } catch (err) {
        logger.error('Paper for %s failed: %s', id, err.message);
        res.status(500).json({ error: `Could not make the paper: ${err.message}` });
    }
});

/**
 * POST /api/papers/variation
 * Body: { questions: [...], others: [...] }
 *
 * Returns the same questions with new names and numbers. "others" are questions
 * that should not come back, such as those in the paper's other sets. Send only
 * { concept, source } for each question.
 */
app.post('/api/papers/variation', generateLimiter, (req, res) => {
    const { questions, others = [] } = req.body || {};
    if (!Array.isArray(questions) || !questions.length || questions.length > MAX_QUESTIONS
        || !Array.isArray(others) || others.length > MAX_QUESTIONS * MAX_SETS
        || ![...questions, ...others].every(canVary)) {
        return res.status(400).json({ error: 'These questions cannot be varied' });
    }
    try {
        res.json({ questions: varySet(questions, others) });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

const isSet = questions => Array.isArray(questions) && questions.length > 0 && questions.length <= MAX_QUESTIONS && questions.every(canVary);

/**
 * POST /api/papers/mix
 * Body: { sets: [[{ concept, source }]], mixes: [[...]] }
 *
 * Returns { questions, from }: a new set that takes each question from one of the
 * sets, and which set each one came from. "mixes" are earlier ones to differ from.
 */
app.post('/api/papers/mix', generateLimiter, (req, res) => {
    const { sets, mixes = [] } = req.body || {};
    const ok = Array.isArray(sets) && Array.isArray(mixes) && sets.length >= 2 && sets.length + mixes.length <= MAX_SETS
        && [...sets, ...mixes].every(isSet) && [...sets, ...mixes].every(s => s.length === sets[0].length);
    if (!ok) return res.status(400).json({ error: 'A mix needs at least two sets with the same number of questions' });
    try {
        res.json(mixSets(sets, mixes));
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

/**
 * POST /api/papers/check
 * Body: { sets: [{ name, questions: [{ concept, source }], mix? }] }
 *
 * Returns { sets: [[{ problems, working }]] }, one entry for each question.
 */
app.post('/api/papers/check', (req, res) => {
    const { sets } = req.body || {};
    if (!Array.isArray(sets) || !sets.length || sets.length > MAX_SETS || !sets.every(s => s && isSet(s.questions))) {
        return res.status(400).json({ error: 'This paper cannot be checked' });
    }
    try {
        res.json({ sets: auditPaper(sets) });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

/**
 * POST /api/papers/translate
 * Body: { questions: [{ concept, source }], lang: 'hi' }
 *
 * Returns { question, displayOptions } for each question, with the same numbers
 * and the same order of options.
 */
app.post('/api/papers/translate', generateLimiter, (req, res) => {
    const { questions, lang } = req.body || {};
    if (!Object.hasOwn(translations, String(lang))) {
        return res.status(400).json({ error: `Unknown language. Valid: ${Object.keys(translations).join(', ')}` });
    }
    if (!Array.isArray(questions) || !questions.length || questions.length > MAX_QUESTIONS * MAX_SETS || !questions.every(canVary)) {
        return res.status(400).json({ error: 'These questions cannot be translated' });
    }
    try {
        res.json({ questions: translateSet(questions, lang) });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// ============================================================================
// ADMIN ROUTES (CRUD for schools, concepts, display config)
// ============================================================================

/**
 * POST /api/admin/refresh
 * Force reload data from Firestore.
 */
app.post('/api/admin/refresh', verifyAdmin, async (req, res) => {
    try {
        const source = await dataLoader.refreshCache();
        res.json({ message: 'Cache refreshed', source, data: dataLoader.getDataSource() });
    } catch (err) {
        res.status(500).json({ error: 'Failed to refresh: ' + err.message });
    }
});

/**
 * GET /api/admin/schools/:id
 * Get full school data (for edit form).
 */
app.get('/api/admin/schools/:id', verifyAdmin, (req, res) => {
    const schoolId = req.params.id.trim().toUpperCase();
    const schoolLabels = dataLoader.getSchoolLabels();
    const schoolFullNames = dataLoader.getSchoolFullNames();
    const schoolRuleMap = dataLoader.getSchoolRuleMap();
    const conceptDisplayLabels = dataLoader.getConceptDisplayLabels();

    if (!schoolRuleMap[schoolId]) {
        return res.status(404).json({ error: `School "${schoolId}" not found` });
    }

    const concepts = {};
    for (const [key, slots] of Object.entries(schoolRuleMap[schoolId])) {
        concepts[key] = {
            displayLabel: conceptDisplayLabels[key] || key,
            slots
        };
    }

    res.json({
        id: schoolId,
        label: schoolLabels[schoolId] || schoolId,
        fullName: schoolFullNames[schoolId] || schoolId,
        concepts
    });
});

/**
 * PUT /api/admin/schools/:id
 * Create or update a school.
 * Body: { label, fullName, concepts: { 'concept key': { displayLabel, slots: [...] } } }
 */
app.put('/api/admin/schools/:id', verifyAdmin, async (req, res) => {
    const schoolId = req.params.id.trim().toUpperCase();

    if (!schoolId || schoolId.length > 20 || !/^[A-Z0-9_]+$/.test(schoolId)) {
        return res.status(400).json({ error: 'Invalid school ID — use uppercase letters, numbers, underscores (max 20 chars)' });
    }

    const { label, fullName, concepts } = req.body || {};

    if (!label || typeof label !== 'string') {
        return res.status(400).json({ error: 'Missing required field: "label"' });
    }

    if (concepts && typeof concepts !== 'object') {
        return res.status(400).json({ error: '"concepts" must be an object' });
    }

    const problems = checkBlueprint(concepts || {});
    if (problems.length) return res.status(400).json({ error: problems.join('. ') });

    try {
        const doc = await dataLoader.saveSchool(schoolId, { label, fullName, concepts });
        res.json({ message: `School "${schoolId}" saved`, school: doc });
    } catch (err) {
        res.status(500).json({ error: 'Failed to save school: ' + err.message });
    }
});

/**
 * DELETE /api/admin/schools/:id
 * Delete a school.
 */
app.delete('/api/admin/schools/:id', verifyAdmin, async (req, res) => {
    const schoolId = req.params.id.trim().toUpperCase();

    const schoolRuleMap = dataLoader.getSchoolRuleMap();
    if (!schoolRuleMap[schoolId]) {
        return res.status(404).json({ error: `School "${schoolId}" not found` });
    }

    try {
        await dataLoader.deleteSchool(schoolId);
        res.json({ message: `School "${schoolId}" deleted` });
    } catch (err) {
        res.status(500).json({ error: 'Failed to delete school: ' + err.message });
    }
});

/**
 * PUT /api/admin/display-config
 * Update display config (explanations, titles, full names).
 * Body: { conceptExplanations?, conceptDisplayTitles?, schoolFullNames? }
 */
app.put('/api/admin/display-config', verifyAdmin, async (req, res) => {
    const { conceptExplanations, conceptDisplayTitles, schoolFullNames } = req.body || {};

    if (!conceptExplanations && !conceptDisplayTitles && !schoolFullNames) {
        return res.status(400).json({ error: 'Provide at least one of: conceptExplanations, conceptDisplayTitles, schoolFullNames' });
    }

    try {
        const doc = await dataLoader.saveDisplayConfig({
            conceptExplanations,
            conceptDisplayTitles,
            schoolFullNames
        });
        res.json({ message: 'Display config updated', config: doc });
    } catch (err) {
        res.status(500).json({ error: 'Failed to update display config: ' + err.message });
    }
});

/**
 * PUT /api/admin/concept-labels
 * Update concept display labels.
 * Body: { labels: { 'number patterns': 'Number Patterns', ... } }
 */
app.put('/api/admin/concept-labels', verifyAdmin, async (req, res) => {
    const { labels } = req.body || {};

    if (!labels || typeof labels !== 'object' || Object.keys(labels).length === 0) {
        return res.status(400).json({ error: 'Provide "labels" object with at least one entry' });
    }

    try {
        await dataLoader.saveConceptLabels(labels);
        res.json({ message: 'Concept labels updated', labels });
    } catch (err) {
        res.status(500).json({ error: 'Failed to update concept labels: ' + err.message });
    }
});

// ---------- Question types made with Claude ----------------------------------

/** The key of a concept, for one that exists or a new name. */
function readConcept(concept) {
    if (badText(concept, 60) || !/^[\p{L}\p{N} ,&'()-]+$/u.test(concept)) {
        throw new Error('Choose a concept, or give a new one a short name of letters and numbers.');
    }
    const title = concept.trim().replace(/\s+/g, ' ');
    const key = title.toLowerCase();
    return { concept: key, title, isNewConcept: !listTypes().some(t => t.concept === key) };
}

function readName(name = '') {
    if (typeof name !== 'string' || name.length > 80) throw new Error('Keep the name under 80 letters.');
    return name.trim();
}

const badText = (text, max) => typeof text !== 'string' || !text.trim() || text.length > max;

/**
 * POST /api/admin/question-types/drafts
 * Body: { request, concept, name?, logic?, rightAnswer? } to start, or { request, from } to change a draft.
 * "concept" is a concept key or the name of a new concept.
 */
app.post('/api/admin/question-types/drafts', verifyAdmin, aiLimiter, (req, res) => {
    const { request, concept, from, logic = '', rightAnswer = '' } = req.body || {};
    if (!claude.isReady()) {
        return res.status(503).json({ error: 'This needs a Claude API key on the server (ANTHROPIC_API_KEY and CLAUDE_MODEL).' });
    }
    if (badText(request, 4000)) return res.status(400).json({ error: 'Describe the question, or paste a sample, in up to 4000 letters.' });
    if (typeof logic !== 'string' || logic.length > 2000 || typeof rightAnswer !== 'string' || rightAnswer.length > 100) {
        return res.status(400).json({ error: 'Keep the logic under 2000 letters and the answer under 100.' });
    }
    let what;
    try {
        what = from ? {} : { ...readConcept(concept), name: readName(req.body.name) };
    } catch (err) {
        return res.status(400).json({ error: err.message });
    }
    try {
        res.status(202).json({ job: typeJobs.start({ ...what, request: request.trim(), from, logic: logic.trim(), rightAnswer: rightAnswer.trim() }) });
    } catch (err) {
        res.status(409).json({ error: err.message });
    }
});

/**
 * POST /api/admin/patterns/find
 * Body: { terms: [2, 5, 11, 23] }
 * Finds the logic of a number pattern, without AI. Also lists every logic there is.
 */
app.post('/api/admin/patterns/find', verifyAdmin, (req, res) => {
    const { terms = [] } = req.body || {};
    if (!Array.isArray(terms) || terms.length > 12 || !terms.every(t => Number.isInteger(t) && Math.abs(t) < 1e6)) {
        return res.status(400).json({ error: 'Write up to 12 whole numbers, with commas between them.' });
    }
    res.json({ found: findLogic(terms), logics: listLogics() });
});

/**
 * POST /api/admin/patterns
 * Body: { logic: { id, ops? }, limits: { start: [1, 10] }, shown, level, name?, concept? }
 * Makes a draft question type from a logic. It is approved like the ones from Claude.
 */
app.post('/api/admin/patterns', verifyAdmin, (req, res) => {
    const { name, concept = 'number patterns' } = req.body || {};
    try {
        res.status(201).json({ job: typeJobs.startOwn({ ...req.body, name: readName(name), ...readConcept(concept) }) });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

/** GET a job: how it is going, or its draft with new examples each time. */
app.get('/api/admin/question-types/drafts/:job', verifyAdmin, (req, res) => {
    const job = typeJobs.view(req.params.job);
    if (!job) return res.status(404).json({ error: 'This draft is no longer on the server. Start again.' });
    res.json(job);
});

/** POST: a person approves a draft, and it can be used in papers. */
app.post('/api/admin/question-types/drafts/:job/approve', verifyAdmin, async (req, res) => {
    const draft = typeJobs.draftOf(req.params.job);
    if (!draft) return res.status(404).json({ error: 'This draft is no longer on the server. Start again.' });
    if (draft.saving) return res.status(409).json({ error: 'This draft is being saved already' });
    draft.saving = true;
    try {
        // More types of an added concept carry its title and explanation too
        const sibling = listAdded().find(t => t.concept === draft.type.concept && t.conceptInfo);
        const type = sibling ? { ...draft.type, conceptInfo: sibling.conceptInfo } : draft.type;
        await dataLoader.saveQuestionType(type, req.user.email);
        typeJobs.forget(req.params.job);
        res.json({ id: type.id, name: type.name, concept: type.concept });
    } catch (err) {
        draft.saving = false;
        res.status(500).json({ error: 'Failed to save: ' + err.message });
    }
});

/** DELETE an added question type that no blueprint needs. */
app.delete('/api/admin/question-types/:id', verifyAdmin, async (req, res) => {
    const { id } = req.params;
    if (!isAdded(id)) return res.status(404).json({ error: 'Only question types that were added here can be deleted' });

    const brokenSchools = () => Object.entries(dataLoader.getSchoolRuleMap())
        .filter(([, blueprint]) => checkBlueprint(blueprint).length).map(([school]) => school);
    const all = listAdded();
    const before = brokenSchools();
    setAdded(all.filter(t => t.id !== id));
    const needIt = brokenSchools().filter(s => !before.includes(s));
    setAdded(all);
    if (needIt.length) return res.status(409).json({ error: `The blueprint of ${needIt.join(', ')} needs this question type. Change the blueprint first.` });

    try {
        await dataLoader.deleteQuestionType(id);
        res.json({ message: 'Question type deleted' });
    } catch (err) {
        res.status(500).json({ error: 'Failed to delete: ' + err.message });
    }
});

// ============================================================================
// GLOBAL ERROR HANDLER
// ============================================================================

// 404 for unknown API routes
app.use('/api/{*path}', (req, res) => {
    res.status(404).json({ error: `Endpoint not found: ${req.method} ${req.originalUrl}` });
});

// Catch-all error handler
app.use((err, req, res, next) => {
    logger.error('Unhandled error', {
        method: req.method,
        path: req.originalUrl,
        error: err.message,
        stack: NODE_ENV === 'development' ? err.stack : undefined
    });
    res.status(500).json({
        error: NODE_ENV === 'production'
            ? 'Internal server error'
            : err.message
    });
});

// ============================================================================
// START SERVER (async — initialize data layer first)
// ============================================================================

async function startServer() {
    // Initialize the Firestore data layer (falls back to JSON if unavailable)
    await dataLoader.init();

    app.listen(PORT, '0.0.0.0', () => {
        const ds = dataLoader.getDataSource();
        logger.info(`NG Admissions API running`, {
            port: PORT,
            env: NODE_ENV,
            rules: listTypes().length,
            schools: ds.schools,
            dataSource: ds.source,
            url: `http://0.0.0.0:${PORT}`
        });
        logger.info(`Browser app: http://localhost:${PORT}/app.html`);
        logger.info(`Health check: http://localhost:${PORT}/api/health`);
    });
}

startServer().catch(err => {
    logger.error('Failed to start server: %s', err.message);
    process.exit(1);
});

module.exports = app;  // for testing
