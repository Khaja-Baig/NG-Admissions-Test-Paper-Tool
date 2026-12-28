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
const { buildOptions, toFields, keyOf } = require('./options');
const pools = require('../data/pools.json');

const MAX_ATTEMPTS = 5000;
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
    const text = fill(type, type.contexts[0].text.en, scopeOf(type, question.values), 'en');
    const numbers = text.match(/\d+(?:\.\d+)?/g);
    return `${type.id}: ${numbers ? numbers.join(' ') : text}`;
}

function build(type, { difficulty, context, rng, previous, avoid, relax }) {
    const variables = variablesFor(type, difficulty);
    const before = previous && signatureOf(type, previous);
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        const values = pickValues(variables, rng, previous && previous.values, relax);
        const solved = values && solve(type, values);
        if (!solved) continue;

        const question = { typeId: type.id, difficulty, context, values };
        const signature = signatureOf(type, question);
        if (avoid.has(signature) || signature === before) continue;
        // Prefer a different answer too, so an old key never fits the new paper
        if (previous && attempt < MAX_ATTEMPTS / 2
            && keyOf(solved.answer) === keyOf(previous.options[previous.correct])) continue;

        const built = buildOptions(type, solved.scope, solved.answer, rng);
        if (!built) continue;
        return { ...question, ...built };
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
 * @returns {{ problems: string[], working: string[] }}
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
    return { problems, working };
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
            if (found.size < Math.min(20, samples / 2)) problems.push(`${difficulty}: only ${found.size} different questions, widen the limits`);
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

module.exports = { generate, vary, render, checkType, auditQuestion, answerText, solve, signatureOf, languagesOf };
