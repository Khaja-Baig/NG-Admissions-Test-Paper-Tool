// Setup: schools, the words of concepts, question types and people. * is only for admins.
//
// * PUT, DELETE  /schools/:id                 { label, fullName, blueprint }
// * PUT          /concepts/:concept           { title, explanation: [line] }
//   POST         /patterns/find               the logic of a number pattern, without AI
//   POST         /patterns                    a draft from a logic
//   GET          /ai                          may this login use the paid key
//   POST         /ai/check                    try a person's own key: { key, company?, model? }
//   POST         /question-types/drafts       a draft made by AI
//   GET          /question-types/drafts/:job  how it is going, or its examples
//   POST         /question-types/drafts/:job/approve
// * DELETE       /question-types/:id
// * GET, POST    /people                      the list; { email, role }
// * PUT, DELETE  /people/:uid                 { role }
// * POST         /people/:uid/link            a link to choose a password

const express = require('express');
const { rateLimit } = require('express-rate-limit');
const store = require('./store');
const typeJobs = require('./typeJobs');
const ai = require('./ai');
const people = require('./people');
const { needsAdmin } = require('./auth');
const { refuse, isObject } = require('../engine/api');
const { checkBlueprint } = require('../engine/papers');
const { listTypes, isAdded, listAdded, setAdded } = require('../engine/registry');
const { findLogic, listLogics } = require('../engine/patterns');

const router = express.Router();

const isText = (text, max) => typeof text === 'string' && text.trim() !== '' && text.length <= max;
const tidy = text => text.trim().replace(/\s+/g, ' ');

/** Saving can fail for reasons that a person should see. */
async function save(action) {
    try {
        await action();
    } catch (err) {
        if (err.status) throw err;
        refuse(`Not saved: ${err.message}`, 500);
    }
}

// ---- Schools ----

router.put('/schools/:id', needsAdmin, async (req, res) => {
    const id = req.params.id.trim().toUpperCase();
    const { label, fullName = label, blueprint = {} } = req.body || {};
    if (!/^[A-Z0-9_]{1,20}$/.test(id)) refuse('Give the school a short code of up to 20 letters and numbers');
    if (!isText(label, 120) || !isText(fullName, 120)) refuse('Give the school a name');
    if (!isObject(blueprint)) refuse('The blueprint is missing');
    const problems = checkBlueprint(blueprint);
    if (problems.length) refuse(problems.join('. '));
    await save(() => store.saveSchool(id, { label, fullName, blueprint }));
    res.json({ id });
});

router.delete('/schools/:id', needsAdmin, async (req, res) => {
    const id = req.params.id.trim().toUpperCase();
    if (!Object.hasOwn(store.getSchools(), id)) refuse(`There is no school "${id}"`, 404);
    await save(() => store.deleteSchool(id));
    res.json({ id });
});

// ---- The words of a concept ----

router.put('/concepts/:concept', needsAdmin, async (req, res) => {
    const { concept } = req.params;
    const { title, explanation } = req.body || {};
    if (!listTypes().some(t => t.concept === concept)) refuse(`There is no concept "${concept}"`, 404);
    if (!isText(title, 100)) refuse('Give the concept a title of up to 100 letters');
    if (!Array.isArray(explanation) || explanation.length > 60 || !explanation.every(l => typeof l === 'string' && l.length <= 1000)) {
        refuse('The explanation is too long');
    }
    await save(() => store.saveConceptWords(concept, { title: tidy(title), explanation }));
    res.json({ concept });
});

// ---- New question types ----

/** For a concept that exists, or the name of a new one. */
function readConcept(concept) {
    if (!isText(concept, 60) || !/^[\p{L}\p{N} ,&'()-]+$/u.test(concept)) {
        refuse('Choose a concept, or give a new one a short name of letters and numbers.');
    }
    const title = tidy(concept);
    const key = title.toLowerCase();
    return { concept: key, title, isNewConcept: !listTypes().some(t => t.concept === key) };
}

function readName(name = '') {
    if (typeof name !== 'string' || name.length > 80) refuse('Keep the name under 80 letters.');
    return name.trim();
}

router.post('/patterns/find', (req, res) => {
    const { terms = [] } = req.body || {};
    if (!Array.isArray(terms) || terms.length > 12 || !terms.every(t => Number.isInteger(t) && Math.abs(t) < 1e6)) {
        refuse('Write up to 12 whole numbers, with commas between them.');
    }
    res.json({ found: findLogic(terms), logics: listLogics() });
});

/** Body: { logic: { id, ops? }, limits: { start: [1, 10] }, shown, level, name?, concept? } */
router.post('/patterns', (req, res) => {
    const { name, concept = 'number patterns' } = req.body || {};
    const about = { name: readName(name), ...readConcept(concept) };
    try {
        res.status(201).json({ job: typeJobs.startOwn({ ...req.body, ...about }) });
    } catch (err) {
        refuse(err.message);
    }
});

// ---- AI ----

/** Runs something from ai.js; its errors are written for the screen. */
async function withAi(action, status) {
    try {
        return await action();
    } catch (err) {
        throw err.fromAi ? Object.assign(err, { status }) : err;
    }
}

router.get('/ai', (req, res) => res.json({ paid: ai.mayUsePaid(req.user) }));

router.post('/ai/check', async (req, res) => {
    res.json(await withAi(() => ai.check(req.body || {}), 422));
});

const aiLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: Number(process.env.RATE_LIMIT_AI_MAX) || 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Many question types were made in the last hour. Try again later.' }
});

/** Body: { ai?, request, concept, name?, logic?, rightAnswer? }, or { ai?, request, from } to change a draft. */
router.post('/question-types/drafts', aiLimiter, async (req, res) => {
    const { request, concept, name, from, logic = '', rightAnswer = '' } = req.body || {};
    const own = (req.body || {}).ai;
    if (!own && !ai.mayUsePaid(req.user)) refuse('Add your AI key first.', 422);
    if (!isText(request, 4000)) refuse('Describe the question, or paste a sample, in up to 4000 letters.');
    if (typeof logic !== 'string' || logic.length > 2000 || typeof rightAnswer !== 'string' || rightAnswer.length > 100) {
        refuse('Keep the logic under 2000 letters and the answer under 100.');
    }
    const about = from ? {} : { ...readConcept(concept), name: readName(name) };
    const ask = await withAi(() => ai.connect(own || ai.paidKey()), 422);
    try {
        res.status(202).json({ job: typeJobs.start({ ...about, request: request.trim(), from, logic: logic.trim(), rightAnswer: rightAnswer.trim() }, ask) });
    } catch (err) {
        refuse(err.message, 409);
    }
});

const DRAFT_GONE = 'This draft is no longer on the server. Start again.';

/** The examples are new each time. */
router.get('/question-types/drafts/:job', (req, res) => {
    res.json(typeJobs.view(req.params.job) || refuse(DRAFT_GONE, 404));
});

/** A person approves a draft, and papers can use it. */
router.post('/question-types/drafts/:job/approve', async (req, res) => {
    const draft = typeJobs.draftOf(req.params.job) || refuse(DRAFT_GONE, 404);
    if (draft.saving) refuse('This draft is being saved already', 409);
    draft.saving = true;
    try {
        // More types of an added concept carry its title and explanation too
        const sibling = listAdded().find(t => t.concept === draft.type.concept && t.conceptInfo);
        const type = sibling ? { ...draft.type, conceptInfo: sibling.conceptInfo } : draft.type;
        await save(() => store.saveQuestionType(type, req.user.email));
        typeJobs.forget(req.params.job);
        res.json({ id: type.id, name: type.name, concept: type.concept });
    } finally {
        draft.saving = false;
    }
});

/** An added question type that no blueprint needs. */
router.delete('/question-types/:id', needsAdmin, async (req, res) => {
    const { id } = req.params;
    if (!isAdded(id)) refuse('Only question types that were added here can be deleted', 404);

    const broken = () => Object.entries(store.getSchools()).filter(([, s]) => checkBlueprint(s.blueprint).length).map(([school]) => school);
    const all = listAdded();
    const before = broken();
    setAdded(all.filter(t => t.id !== id));
    const needIt = broken().filter(s => !before.includes(s));
    setAdded(all);
    if (needIt.length) refuse(`The blueprint of ${needIt.join(', ')} needs this question type. Change the blueprint first.`, 409);

    await save(() => store.deleteQuestionType(id));
    res.json({ id });
});

// ---- People ----

router.use('/people', needsAdmin);

router.get('/people', (req, res) => res.json({ people: people.list() }));

router.post('/people', async (req, res) => {
    let email;
    await save(async () => { email = await people.invite(req.body || {}); });
    res.status(201).json({ email, people: people.list() });
});

router.put('/people/:uid', async (req, res) => {
    await save(() => people.setRole(req.params.uid, (req.body || {}).role, req.user));
    res.json({ people: people.list() });
});

router.delete('/people/:uid', async (req, res) => {
    await save(() => people.remove(req.params.uid, req.user));
    res.json({ people: people.list() });
});

router.post('/people/:uid/link', async (req, res) => res.json({ link: await people.passwordLink(req.params.uid) }));

module.exports = router;
