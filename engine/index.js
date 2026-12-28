// Question engine: turns question types (data) into questions.
//
//   generate(type, { difficulty })  a new question
//   vary(type, question)            same structure and wording, new names and numbers
//   render(type, question, lang)    question -> text and options in a language
//   checkType(type)                 problems in a question type, [] when it is fine
//   auditQuestion(type, question)   problems in one question, and how it is solved
//
// A question stores values, not text, so one question can be shown in any
// language and always keeps the same numbers and the same correct option.
//
// The question type format is described in data/questionTypes/README.md.

const WORDS = require('../data/words.json');
const { evaluate, explain } = require('./expression');
const { otherNexts } = require('./patterns');
const { buildOptions, reasonsOf, toFields, keyOf } = require('./options');
const pools = require('../data/pools.json');

const MAX_ATTEMPTS = 5000;
const GOOD_ATTEMPTS = 60;
const LETTERS = 'ABCD';

// ── Random numbers (a seed makes the result repeatable) ─────────────────────

function createRng(seed = Math.floor(Math.random() * 2 ** 32)) {
    let s = seed >>> 0;
    const next = () => { // mulberry32
        s = (s + 0x6D2B79F5) >>> 0;
        let t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
    };
    const int = (min, max) => min + Math.floor(next() * (max - min + 1));
    return {
        next, int,
        pick: list => list[int(0, list.length - 1)],
        shuffle(list) {
            const out = [...list];
            for (let i = out.length - 1; i > 0; i--) {
                const j = int(0, i);
                [out[i], out[j]] = [out[j], out[i]];
            }
            return out;
        }
    };
}

// ── Values ──────────────────────────────────────────────────────────────────

const variablesFor = (type, difficulty) => ({ ...type.variables, ...type.difficulties[difficulty] });

const choicesOf = spec => {
    if (!spec.pool) return spec.pick;
    if (!Object.hasOwn(pools, spec.pool)) throw new Error(`Unknown pool "${spec.pool}"`);
    return spec.where ? pools[spec.pool].filter(entry => evaluate(spec.where, entry)) : pools[spec.pool];
};

function pickValues(variables, rng, previous, relax) {
    const values = {};
    for (const [name, spec] of Object.entries(variables)) {
        if (previous && spec.keep && !relax) {
            values[name] = previous[name];
        } else if (spec.int) {
            const [min, max] = (relax && spec.more ? spec.more : spec.int).map(bound => evaluate(bound, values));
            const step = spec.step || 1;
            const low = Math.ceil(min / step);
            const high = Math.floor(max / step);
            if (!(low <= high)) return null;
            values[name] = rng.int(low, high) * step;
        } else {
            const all = choicesOf(spec);
            // A variation should not reuse the same name or item
            const fresh = previous ? all.filter(c => JSON.stringify(c) !== JSON.stringify(previous[name])) : all;
            values[name] = rng.pick(fresh.length ? fresh : all);
        }
    }
    return values;
}

function scopeOf(type, values) {
    const scope = { ...values };
    for (const [name, expr] of Object.entries(type.derive || {})) scope[name] = evaluate(expr, scope);
    return scope;
}

const numbersIn = value => (typeof value === 'number' ? [value] : Array.isArray(value) ? value.flatMap(numbersIn) : []);

/** The steps a student takes: [{ text: "6000 × 12 ÷ 100", value: 720, whole: true }]. */
function workingOf(type, scope) {
    const known = { ...scope };
    return Object.entries(type.steps || {}).map(([name, src]) => {
        const step = explain(src, known);
        known[name] = step.value;
        return step;
    });
}

/** No fraction, decimal or number below zero in the question or on the way to the answer. */
const isClean = (type, scope, answer) => type.decimals
    || (Object.values(scope).flatMap(numbersIn).every(Number.isInteger)
        && Object.values(answer).flatMap(numbersIn).every(Number.isInteger)
        && workingOf(type, scope).every(s => s.whole && Number.isInteger(s.value) && s.value > 0));

function solve(type, values) {
    const scope = scopeOf(type, values);
    const answer = toFields(type.answer, scope);
    const ans = 'value' in answer && Object.keys(answer).length === 1 ? answer.value : answer;
    const ok = (type.conditions || []).every(c => evaluate(c, { ...scope, ans }))
        && Object.values(answer).every(v => typeof v !== 'number' || (Number.isFinite(v) && v > 0))
        && isClean(type, scope, answer);
    return ok ? { scope, answer } : null;
}

// ── Generate and vary ───────────────────────────────────────────────────────

/**
 * What makes a question different from others of its type: the numbers a student reads.
 * With other names only, it is the same question again.
 */
function signatureOf(type, question) {
    const scope = scopeOf(type, question.values);
    // Two types can make the same pattern: 1, 4, 9, 16 is "squares" and "add 3, 5, 7". One
    // number more or less is no difference either, it would show the answer of the other.
    if (Array.isArray(scope.sequence)) return `pattern: ${scope.sequence.slice(0, 4).join(' ')}`;
    const text = fill(type, type.contexts[0].text.en, scope, 'en');
    const numbers = text.match(/\d+(?:\.\d+)?/g);
    return `${type.id}: ${numbers ? numbers.join(' ') : text}`;
}

function build(type, { difficulty, context, rng, previous, avoid, relax }) {
    const variables = variablesFor(type, difficulty);
    const before = previous && signatureOf(type, previous);
    const targetRank = rng.int(0, 3);
    let solvable = 0;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        const values = pickValues(variables, rng, previous && previous.values, relax);
        const solved = values && solve(type, values);
        if (!solved || (type.avoid || []).some(c => evaluate(c, solved.scope))) continue;

        const question = { typeId: type.id, difficulty, context, values };
        const signature = signatureOf(type, question);
        if (avoid.has(signature) || signature === before) continue;
        // Prefer a different answer too, so an old key never fits the new paper
        if (previous && attempt < MAX_ATTEMPTS / 2
            && keyOf(solved.answer) === keyOf(previous.options[previous.correct])) continue;

        const built = buildOptions(type, solved.scope, solved.answer, rng, targetRank);
        // First look for numbers where three real mistakes fit and nothing gives the answer away
        if (!built || (!built.good && solvable++ < GOOD_ATTEMPTS)) continue;
        return { ...question, options: built.options, correct: built.correct };
    }
    throw new Error(`"${type.id}" could not make a new ${difficulty} question: its limits are too tight`);
}

/** @param {Set<string>} [options.avoid] signatures of questions already used */
function generate(type, { difficulty = Object.keys(type.difficulties)[0], seed, avoid = new Set() } = {}) {
    if (!Object.hasOwn(type.difficulties, difficulty)) {
        throw new Error(`Unknown difficulty "${difficulty}" for "${type.id}"`);
    }
    const rng = createRng(seed);
    return build(type, { difficulty, context: rng.int(0, type.contexts.length - 1), rng, avoid });
}

/** @param {boolean} [options.relax] also change what a variation normally keeps, such as the length of a pattern */
function vary(type, question, { seed, avoid = new Set(), relax = false } = {}) {
    return build(type, {
        difficulty: question.difficulty, context: question.context,
        rng: createRng(seed), previous: question, avoid, relax
    });
}

// ── Text ────────────────────────────────────────────────────────────────────

const forms = entry => (typeof entry === 'string' ? { text: entry } : entry);

/** The forms of an English word in another language: { text, g, ... }. */
function translate(type, word, lang) {
    const own = Object.hasOwn(type.words || {}, word) && type.words[word][lang];
    const key = word.toLowerCase();
    const entry = own || (Object.hasOwn(WORDS, key) && WORDS[key][lang]);
    if (!entry) throw new Error(`"${type.id}": the word "${word}" has no "${lang}" translation`);
    return forms(entry);
}

/** The English word behind a value, or null when there is nothing to translate. */
const wordOf = value => {
    if (value !== null && typeof value === 'object' && value.text) return value.text.en;
    return typeof value === 'string' && /[a-z]/i.test(value) ? value : null;
};

function show(type, value, lang) {
    if (Array.isArray(value)) return value.map(v => show(type, v, lang)).join(', ');
    // {name.text} is the same as {name}
    if (value !== null && typeof value === 'object' && typeof value.en === 'string') value = { text: value };
    if (value !== null && typeof value === 'object' && (!value.text || !value.text.en)) {
        throw new Error(`No text for ${JSON.stringify(value)}`);
    }
    if (value !== null && typeof value === 'object' && value.text[lang]) return value.text[lang];
    const word = wordOf(value);
    if (word === null) return String(value);
    if (lang !== 'en') return translate(type, word, lang).text;
    const own = Object.hasOwn(type.words || {}, word) && type.words[word].en;
    return own || word;
}

/**
 * {value}            the value as text
 * {value|o}          a form of the word from data/words.json
 * {value|=a/b/c}     a, b or c when the word is masculine, feminine or neuter
 * {colour|for item}  the colour in the gender of the item
 */
function fill(type, template, scope, lang) {
    const need = (entry, key, about) => {
        if (entry[key] === undefined) throw new Error(`"${type.id}": "${about}" has no "${key}" in "${lang}"`);
        return entry[key];
    };
    return template.replace(/\{([^{}]+)\}/g, (_, code) => {
        const [, expr, form] = code.match(/^(.*[^|])\|([^|]+)$/) || [null, code, null];
        const value = evaluate(expr, scope);
        if (!form) return show(type, value, lang);

        const word = translate(type, wordOf(value), lang);
        if (form.startsWith('=')) {
            return need(form.slice(1).split('/'), 'mfn'.indexOf(need(word, 'g', expr)), form);
        }
        if (form.startsWith('for ')) {
            const other = translate(type, wordOf(evaluate(form.slice(4), scope)), lang);
            return need(word, `${need(other, 'g', form)}p`, expr);
        }
        return need(word, form, expr);
    });
}

const languagesOf = type => Object.keys(type.contexts[0].text)
    .filter(lang => type.contexts.every(c => c.text[lang] && (c.option || type.option)[lang]));

function render(type, question, lang = 'en') {
    const context = type.contexts[question.context];
    const optionText = context.option || type.option;
    if (!context.text[lang] || !optionText[lang]) throw new Error(`"${type.id}" is not available in "${lang}"`);
    const scope = scopeOf(type, question.values);
    return {
        text: fill(type, context.text[lang], scope, lang),
        options: question.options.map((option, i) => ({
            letter: LETTERS[i],
            text: fill(type, optionText[lang], { ...scope, ...option }, lang)
        })),
        correctLetter: LETTERS[question.correct]
    };
}

// ── Check one question ──────────────────────────────────────────────────────

/**
 * Checks a finished question from its values alone, without trusting how it was made.
 * The steps are a second way to the answer, apart from the answer formula.
 * @returns {{ problems: string[], working: string[], reasons: (string|null)[] }}  reasons: the mistake behind each option
 */
function auditQuestion(type, question) {
    const problems = [];
    const scope = scopeOf(type, question.values);
    const answer = toFields(type.answer, scope);
    const steps = workingOf(type, scope);
    const working = steps.map(s => `${s.text} = ${s.value}`);
    const right = question.options[question.correct];

    if (!isClean(type, scope, answer)) problems.push('A fraction or decimal comes up while solving it');
    if (keyOf(right) !== keyOf(answer)) problems.push('The marked answer is not the right one');
    const last = steps.length && steps[steps.length - 1].value;
    const result = 'value' in answer ? answer.value : null;
    if (steps.length && result !== null && last !== result) problems.push(`Solving it step by step gives ${last}, not ${result}`);

    const texts = render(type, question).options.map(o => o.text);
    if (new Set(texts).size !== texts.length) problems.push('Two options are the same');
    const isRight = o => keyOf(o) === keyOf(answer)
        || Boolean(type.alsoCorrectWhen && evaluate(type.alsoCorrectWhen, { ...scope, ans: result === null ? answer : result, ...o }));
    if (question.options.filter(isRight).length !== 1) problems.push('More than one option is right');
    if (Array.isArray(scope.sequence)
        && otherNexts(scope.sequence, result).some(n => question.options.some(o => o.value === n))) {
        problems.push('Another logic also fits this pattern, and its answer is one of the options');
    }
    return { problems, working, reasons: reasonsOf(type, scope, answer, question.options) };
}

// ── Check a question type before it is used ─────────────────────────────────

/** @param {number} [options.maxMs] give up on types whose limits make questions slow to find */
function checkType(type, { samples = 100, maxMs = Infinity } = {}) {
    const startedAt = Date.now();
    const problems = [];
    for (const field of ['id', 'concept', 'name', 'description', 'difficulties', 'variables', 'answer', 'contexts', 'option']) {
        if (!type[field]) problems.push(`"${field}" is missing`);
    }
    if (problems.length) return problems;
    if (!Object.keys(type.difficulties).length) problems.push('add at least one difficulty');
    if (!Array.isArray(type.contexts) || !type.contexts.length) problems.push('add at least one wording in "contexts"');
    if (problems.length) return problems;

    for (const [name, spec] of Object.entries(type.variables)) {
        const kinds = ['int', 'pick', 'pool'].filter(k => spec[k]);
        if (kinds.length !== 1) problems.push(`variable "${name}" needs exactly one of int, pick or pool`);
    }
    if (problems.length) return problems;

    const languages = languagesOf(type);
    if (!languages.length) return ['no language has both question and option text'];

    try {
        for (const difficulty of Object.keys(type.difficulties)) {
            const found = new Set();
            for (let i = 0; i < samples; i++) {
                if (Date.now() - startedAt > maxMs) throw new Error('good questions are too hard to find: choose limits that fit the conditions more often');
                const q = generate(type, { difficulty, seed: i });
                found.add(signatureOf(type, q));
                const [problem] = auditQuestion(type, q).problems;
                if (problem) throw new Error(problem);
                vary(type, q, { seed: i });
                for (const lang of languages) {
                    // Every wording must work, not only the one this sample got
                    type.contexts.forEach((_, context) => {
                        const { options } = render(type, { ...q, context }, lang);
                        if (new Set(options.map(o => o.text)).size !== 4) throw new Error('two options look the same');
                    });
                }
            }
            const reserve = Object.values(variablesFor(type, difficulty)).some(spec => spec.more);
            if (found.size < Math.min(20, samples / 2) && !reserve) problems.push(`${difficulty}: only ${found.size} different questions, widen the limits`);
        }
    } catch (err) {
        problems.push(err.message);
    }
    return problems;
}

/** The right answer for these values as text, e.g. "₹720 profit". */
function answerText(type, values, lang = 'en') {
    const scope = scopeOf(type, values);
    return fill(type, (type.contexts[0].option || type.option)[lang], { ...scope, ...toFields(type.answer, scope) }, lang);
}

// ── A person's own numbers, and extremes ────────────────────────────────────

const labelOf = name => name.replace(/([a-z])([A-Z0-9])/g, '$1 $2').toLowerCase().replace(/^./, c => c.toUpperCase());
const labelOfChoice = c => (c !== null && typeof c === 'object'
    ? (c.text ? c.text.en : [...new Set(Object.values(c))].join(', ')) : c === true ? 'Yes' : c === false ? 'No' : String(c));

/** The variables a reader can see or that change the answer; some only shape wrong options. */
function visibleVariables(type, difficulty) {
    const used = JSON.stringify([type.derive, type.answer, type.steps, type.contexts.map(c => c.text.en)]);
    return Object.entries(variablesFor(type, difficulty)).filter(([name]) => new RegExp(`\\b${name}\\b`).test(used));
}

/**
 * The question with a person's own numbers. Works for numbers that the tool itself would
 * not choose, and says why they cannot be used in a paper.
 * @param {object} [values]  the values to start from; a new question when left out
 * @param {object} [chosen]  { principal: 5000, name: 3 }: numbers, or the place in a list of choices
 */
function tryValues(type, { difficulty, context, values, chosen } = {}) {
    const start = values ? { values, context } : generate(type, { difficulty });
    const now = { ...start.values };
    const problems = [];
    const notes = [];
    const fields = [];
    for (const [name, spec] of visibleVariables(type, difficulty)) {
        const label = labelOf(name);
        const pick = chosen && Object.hasOwn(chosen, name) ? chosen[name] : undefined;
        if (spec.int) {
            if (pick !== undefined) {
                if (!Number.isInteger(pick) || pick < 0 || pick > 1e7) throw new Error(`${label}: give a whole number.`);
                now[name] = pick;
            }
            const [min, max] = spec.int.map(bound => evaluate(bound, now));
            if (min <= max && (now[name] < min || now[name] > max)) notes.push(`${label} is normally from ${min} to ${max}.`);
            fields.push({ name, label, value: now[name] });
        } else {
            const choices = choicesOf(spec);
            if (pick !== undefined) {
                if (!Object.hasOwn(choices, pick)) throw new Error(`${label}: choose from the list.`);
                now[name] = choices[pick];
            }
            const at = choices.findIndex(c => JSON.stringify(c) === JSON.stringify(now[name]));
            fields.push({ name, label, value: Math.max(0, at), choices: choices.map(labelOfChoice) });
        }
    }

    const scope = scopeOf(type, now);
    const answer = toFields(type.answer, scope);
    const steps = workingOf(type, scope);
    if (!steps.every(s => Number.isFinite(s.value))) throw new Error('These numbers cannot be solved, for example because of a division by 0.');
    const tidy = n => String(Math.round(n * 100) / 100);
    const working = steps.map(s => `${s.text} = ${tidy(s.value)}`.replace(/\d+\.\d{3,}/g, n => tidy(Number(n))));
    const solved = solve(type, now);
    if (solved && (type.avoid || []).some(c => evaluate(c, solved.scope))) notes.push('The tool itself does not choose these numbers, because they make the question easier than in other sets.');
    if (!solved) {
        const bad = steps.findIndex(s => !s.whole || !Number.isInteger(s.value));
        const low = steps.findIndex(s => s.value <= 0);
        problems.push(bad >= 0 && !type.decimals ? `Not for a paper: a fraction comes up in ${working[bad]}`
            : low >= 0 ? `Not for a paper: the result of ${working[low]} is not above zero`
                : 'Not for a paper: these numbers do not go together in this question');
    }
    const built = solved && buildOptions(type, solved.scope, solved.answer, createRng());
    if (solved && !built) problems.push('Not for a paper: there are no good wrong options for these numbers');
    const question = built ? { typeId: type.id, difficulty, context: start.context, values: now, ...built } : null;
    const audit = question && auditQuestion(type, question);
    if (audit) problems.push(...audit.problems);
    const shown = Object.fromEntries(Object.entries(answer).map(([k, v]) => [k, typeof v === 'number' ? Number(tidy(v)) : v]));
    return {
        fields, values: now, context: start.context, question, working, problems, notes, reasons: audit ? audit.reasons : [],
        text: fill(type, type.contexts[start.context].text.en, scope, 'en'),
        answer: fill(type, (type.contexts[start.context].option || type.option).en, { ...scope, ...shown }, 'en')
    };
}

/** Makes many questions, checks each, and keeps the ones at the limits. */
function stressType(type, count = 300) {
    const levels = Object.keys(type.difficulties);
    const problems = [];
    const different = new Set();
    const best = {};
    const keep = (label, score, q, { working, reasons }) => {
        if (!best[label] || score > best[label].score) best[label] = { label, score, question: q, working, reasons };
    };
    for (let i = 0; i < count; i++) {
        const q = generate(type, { difficulty: levels[i % levels.length] });
        const audit = auditQuestion(type, q);
        problems.push(...audit.problems);
        if (!i) keep('A usual question', 0, q, audit);
        different.add(signatureOf(type, q));
        const answer = Object.values(q.options[q.correct]).filter(v => typeof v === 'number');
        const numbers = `${render(type, q).text} ${audit.working}`.match(/\d+/g).map(Number);
        if (answer.length) {
            keep('Smallest answer', -answer[0], q, audit);
            keep('Largest answer', answer[0], q, audit);
        }
        keep('Largest number while solving', Math.max(...numbers), q, audit);
    }
    // One question may be the extreme in two ways
    const extremes = Object.values(best).filter((x, i, all) => all.findIndex(y => y.question === x.question) === i);
    return { made: count, different: different.size, problems, extremes };
}

module.exports = { tryValues, stressType, generate, vary, render, checkType, auditQuestion, answerText, solve, signatureOf, languagesOf };
