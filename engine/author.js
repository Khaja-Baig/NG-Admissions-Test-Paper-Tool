// Makes a question type from a description or a sample question, with AI.
//
//   1. The AI writes the question type as data (never code that is run).
//   2. checkDraft() tries it out: limits, options, languages. The engine works out
//      every answer from the formula.
//   3. The AI, without seeing the formula or the answers, solves sample questions from
//      their wording alone. A different answer means the wording or the formula is wrong.
//   Problems go back to step 1. What is left at the end is for a person to approve.
//
// "ask" is given by the caller: async ({ system, messages, task }) => text

const WORDS = require('../data/words.json');
const pools = require('../data/pools.json');
const { checkType, generate, render, answerText, auditQuestion } = require('./index');
const { makeType, limitsAt } = require('./patterns');
const { getType } = require('./registry');

const LANGUAGES = ['en', 'hi', 'mr'];
const LANGUAGE_NAMES = { en: 'English', hi: 'Hindi', mr: 'Marathi' };
const LEVELS = ['easy', 'medium', 'hard'];
const MAX_DRAFTS = 3;
const SAMPLES_TO_SOLVE = 9;
const FIELDS = ['name', 'description', 'difficulties', 'variables', 'derive', 'conditions', 'answer', 'steps', 'decimals', 'mistakes',
    'optionLimit', 'alsoCorrectWhen', 'contexts', 'option', 'words'];

// ── What the AI is told ─────────────────────────────────────────────────────

const example = id => {
    const { id: _, concept, ...type } = getType(id);
    return JSON.stringify({ type }, null, 1);
};

const writerPrompt = () => `You write question types for the printed admission test of a school in India. Students are teenagers, many from rural and low-income homes. Each question has four options and one right answer.

A question type is JSON data. Our program picks the values, works out the answer from your formula, builds the options, and writes the question in English, Hindi and Marathi. The same type is used for many papers, so every combination of values it allows must give a sensible, solvable question.

# Fields

- name: short English name. description: one English sentence.
- difficulties: { "easy": {}, "medium": {}, "hard": {} } with all three levels, because a person chooses the level later. Put the level of the request first, with {}, and give the other two clearly easier and harder numbers. A level may replace variables (they keep their place in the order) or add some, for example { "easy": { "total": { "int": [10, 50], "step": 10 } } }. Everything else is the same for all levels, so a level cannot have its own text or formula: if the request needs that, make the type for the main case.
- variables, one of these for each:
  { "int": [min, max], "step": 5 }   a whole number; limits may be formulas using variables written above it, for example [5, "total - 5"]
  { "pick": ["apples", "mangoes"] }   one from a list of words or numbers
  { "pool": "names" }   a person with fields text, female (true or false), and in English he, He, his
  Add "keep": true when other sets of the same paper must have the same value, because another value would make the question easier or harder. Names and things should change.
- derive: values worked out from the variables, in order: { "left": "total - used" }.
- conditions: formulas that must all be true. "ans" is the answer. Use them to keep numbers realistic and answers clean, for example "isInt(ans)".
- answer: one formula. For an answer with several parts, an object of formulas: { "kind": "profit ? 'Profit' : 'Loss'", "amount": "abs(sp - cp)" }.
- steps: how a student works out the answer on paper, in order, as named formulas: { "oneYear": "principal * rate / 100", "allYears": "oneYear * time", "result": "principal + allYears" }. A step may use the names of earlier steps, but not "answer" or "ans". Start from the numbers in the question text. The last step must give the answer (its number). "answer" cannot use the names of steps. Every step must come out as a whole number above zero: add conditions that make sure of it. Use + - * / only, no functions.
- decimals: true only when the request is about decimals or fractions. Otherwise every number in the question, the steps and the answer must be whole.
- mistakes: 6 to 9 wrong answers, each { "why": "Adds the rate instead of a percentage", "is": "principal + rate" }. "is" is written like "answer". They become the wrong options, so each must be what a student really gets by one clear wrong idea about this question: swaps two numbers, forgets a step or a number, stops too early, uses the wrong total, takes the wrong operation, thinks the wrong way round. "why" says the wrong idea in 4 to 10 simple English words.
  - Never a number that is only near the answer, such as "ans + 10".
  - Some must be smaller than the answer and some larger, for every combination of values, or the right one could be guessed.
  - They must be believable: about the size of the answer, not a hundred times it.
  - One or two may be a small error in calculating instead: add "slip": true. noCarry(a, b) adds without carrying, noBorrow(a, b) takes the smaller digit from the larger in each column, keepBorrow(a, b) borrows but forgets that the ten is gone.
  - round() is allowed here, when a division may not come out even.
  One that repeats the answer or another option, is not above zero, or is a decimal when the answer is whole, is left out by itself, so give enough.
- optionLimit: optional formula every wrong option must meet, for example "value < 100".
- alsoCorrectWhen: optional formula that is true when a wrong option would in fact also be right.
- contexts: 1 to 3 wordings, each { "text": { "en", "hi", "mr" } }. Different wordings must need the same formula.
- option: how an option is written, { "en": "₹{value}", "hi": ..., "mr": ... }. {value} is the answer, or use the names of its parts.
- words: Hindi and Marathi for words used as values that are not in the list below: { "ropes": { "hi": { "text": "रस्सियाँ", "g": "f" }, "mr": { "text": "दोऱ्या", "g": "f" } } }. The key is exactly the English word used as a value.

# Formulas

Numbers, 'text', names, a.b, + - * / % ^, == != < <= > >=, && || !, test ? a : b, and the functions abs, min, max, round, floor, ceil, isInt, noCarry, noBorrow, keepBorrow, and list(i, from, to, expression) for a sequence. Nothing else exists.

# Text

{variable} or {any formula} is replaced by its value. In Hindi and Marathi:
- {item|=थे/थीं} gives the first for a masculine word, the second for a feminine word (and a third for neuter, in Marathi: always give three there). It needs "g": "m", "f" or "n" on the word.
- {item|o} gives another form of the word, such as the one before को, में, का. It needs that form on the word: { "text": ..., "g": ..., "o": ... }. In the list below, "of" is a Marathi word with -ची, and "f", "mp", "fp", "np" are the forms of a colour. A form that a word does not have is an error, so give the word its own entry in "words" when you need one.
- {name.female ? 'करती' : 'करता'} fits the verb to the person.
Use \\n between sentences that should start on a new line, with the question itself on the last line.

# Rules

- The answer and every option must be numbers above zero, or words.
- When the request gives the logic, the steps must follow it exactly.
- A pattern whose numbers depend on the one before: write each in derive, { "t1": "start", "t2": "t1 * 2 + 1", "t3": "t2 * 2 + 1" }, and show them in the text.
- The question must be answerable from its text alone, with no picture, table or outside fact.
- Say everything the solver needs: which quantity, which unit, simple or compound, per person or in total.
- Write simple sentences. Use everyday Indian things, names from the pool, ₹, and realistic prices, ages and amounts.
- Hindi and Marathi must read as if written in that language, with correct gender, number and case for every possible value. They must not contain Latin letters, except a single letter such as x; words that people use, such as कार or बस, are fine. Use the digits 0 to 9 in all languages, and the same numbers as in English.
- If grammar gets hard, choose a simpler sentence or fewer words in "pick".
- Never reveal the answer in the text.
- Allow at least 50 different questions at each level by the numbers alone.
- English: avoid "a {thing}" when a value may start with a vowel, and "1 hours": keep such numbers above 1.

# Words that already have Hindi and Marathi

${Object.entries(WORDS).filter(([word]) => word !== '_about' && !pools.names.some(n => n.text.en.toLowerCase() === word))
    .map(([word, w]) => `${word}: ${JSON.stringify(w)}`).join('\n')}

# Two examples

${example('pct_after_addition')}

${example('pl_simple_cp_sp')}

# Reply

Reply with one JSON object and nothing else: { "type": { ... } }.
When you are told the right answer to the sample question, add "sampleValues": the values of the variables that give exactly that sample, for example { "total": 40, "fresh": 30 }. The program uses them to see that your formula gives the same answer. Give the numbers and words that the formulas use; a person from the pool can be left out.
When you are told that the concept is new, add its title and a short explanation for students, which is printed above its questions (3 to 6 short lines of plain text, without markup; a small worked example with other numbers is welcome): { "type": ..., "conceptInfo": { "title": { "en", "hi", "mr" }, "explanation": { "en": ["..."], "hi": ["..."], "mr": ["..."] } } }.
If the request cannot be made in this format, or it is not a question for a school test, reply { "cannot": "the reason, in one or two simple English sentences" }.`;

const SOLVER_PROMPT = `You check questions for a printed school test before students see them. For each question, work out the answer only from what is written, then find it among the options.

Reply with one JSON array and nothing else, with one entry for each question:
{ "n": 1, "letter": "A", "problem": "", "note": "" }
- letter: the right option. Use "" if no option is right, or if more than one is.
- problem: only when a student could not be sure what to answer, or the sentence says something wrong or impossible: say what, in one short English sentence. Otherwise "".
- note: only when the language is unnatural or has a grammar mistake: quote it and give the correction. Otherwise "".
Judge each question on its own. Do not guess what the writer meant.`;

// ── Reading and checking a draft ────────────────────────────────────────────

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The JSON in a reply, with or without a code fence or a sentence around it. */
function readJson(text) {
    const start = text.search(/[[{]/);
    const end = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'));
    if (start < 0 || end < start) throw new Error('the reply is not JSON');
    try {
        return JSON.parse(text.slice(start, end + 1));
    } catch (err) {
        throw new Error(`the reply is not valid JSON: ${err.message}`);
    }
}

const numbersIn = text => (text.match(/\d+(?:\.\d+)?/g) || []).sort().join(' ');

function shapeProblems(type) {
    const problems = [];
    for (const field of ['variables', 'difficulties', 'derive', 'steps', 'words', 'option']) {
        if (type[field] !== undefined && !isObject(type[field])) problems.push(`"${field}" must be an object`);
    }
    for (const field of ['conditions', 'mistakes', 'contexts']) {
        if (type[field] !== undefined && !Array.isArray(type[field])) problems.push(`"${field}" must be a list`);
    }
    for (const field of ['name', 'description']) {
        if (typeof type[field] !== 'string' || !type[field].trim() || type[field].length > 200) problems.push(`"${field}" must be a short text`);
    }
    if (problems.length) return problems;

    const levels = Object.keys(type.difficulties || {});
    if (!levels.length || !levels.every(l => LEVELS.includes(l) && isObject(type.difficulties[l]))) {
        problems.push('"difficulties" must use easy, medium and hard, each with an object');
    }
    const specs = [type.variables || {}, ...levels.map(l => type.difficulties[l] || {})];
    for (const [name, spec] of specs.flatMap(Object.entries)) {
        if (!/^[A-Za-z]\w*$/.test(name) || ['ans', 'value', 'list', 'true', 'false'].includes(name)) problems.push(`"${name}" cannot be the name of a variable`);
        if (!isObject(spec)) problems.push(`variable "${name}" must be an object`);
    }
    const contexts = type.contexts || [];
    if (!contexts.length || contexts.length > 8) problems.push('give 1 to 8 wordings in "contexts"');
    for (const lang of LANGUAGES) {
        if (!contexts.every(c => isObject(c) && isObject(c.text) && typeof c.text[lang] === 'string' && c.text[lang].length <= 1500)) {
            problems.push(`every wording needs a "${lang}" text`);
        }
        if (!contexts.every(c => isObject(c) && isObject(c.option || type.option) && typeof (c.option || type.option)[lang] === 'string')) {
            problems.push(`the option needs a "${lang}" text`);
        }
    }
    return problems;
}

/** Sample questions, every level and wording as evenly as possible. */
function sampleQuestions(type, count, seed = Math.floor(Math.random() * 2 ** 31)) {
    const levels = Object.keys(type.difficulties);
    const used = new Set();
    return Array.from({ length: count }, (_, i) => {
        // Different values each time, as long as the type has them
        let q;
        for (let tries = 0; tries < 20; tries++) {
            q = generate(type, { difficulty: levels[i % levels.length], seed: seed + i + tries * count });
            if (!used.has(JSON.stringify(q.values))) break;
        }
        used.add(JSON.stringify(q.values));
        // A type's wordings all fit the same values
        return { ...q, context: Math.floor(i / levels.length) % type.contexts.length };
    });
}

/** Problems a program can find, [] when there are none. */
function checkDraft(type) {
    const shape = shapeProblems(type);
    if (shape.length) return shape;
    const problems = checkType(type, { samples: 60, maxMs: 6000 });
    if (!isObject(type.steps) || !Object.keys(type.steps).length) problems.push('"steps" is missing: write how the answer is worked out');
    if (problems.length) return problems;
    const thin = [];
    try {
        for (const q of sampleQuestions(type, 60, 1)) {
            const english = render(type, q, 'en');
            for (const lang of LANGUAGES) {
                const { text, options } = render(type, q, lang);
                const all = [text, ...options.map(o => o.text)].join('\n');
                const about = `(${LANGUAGE_NAMES[lang]}: "${text}")`;
                if (/[{}|]|undefined|NaN|\[object/.test(all)) problems.push(`a value was not filled in ${about}`);
                if (/\d\.\d{3,}/.test(all)) problems.push(`a number has too many decimals ${about}`);
                if (lang !== 'en' && !/[\u0900-\u097F]/.test(text)) problems.push(`the text is not in ${LANGUAGE_NAMES[lang]} ${about}`);
                if (lang !== 'en' && /[A-Za-z]{2,}/.test(all)) problems.push(`English words are left ${about}`);
                if (numbersIn(text) !== numbersIn(english.text)
                    || options.some((o, i) => numbersIn(o.text) !== numbersIn(english.options[i].text))) {
                    problems.push(`the numbers differ from the English "${english.text}" ${about}`);
                }
                if (problems.length) return problems.slice(0, 3);
            }
            if (auditQuestion(type, q).reasons.filter(Boolean).length < 3) thin.push(english.text);
        }
        if (thin.length > 6) problems.push(`"mistakes": in ${thin.length} of 60 questions fewer than three of them could be used, for example "${thin[0]}". Add real student mistakes with "why", some smaller and some larger than the answer`);
    } catch (err) {
        problems.push(err.message);
    }
    return problems;
}

/** Whether the formula gives the answer that the person expects for their own sample. */
function checkSample(type, values, rightAnswer) {
    if (!rightAnswer) return [];
    if (!isObject(values)) return ['"sampleValues" is missing'];
    let got;
    try {
        got = answerText(type, values);
    } catch (err) {
        return [`"sampleValues" does not work: ${err.message}`];
    }
    const plain = text => numbersIn(text.replace(/(\d),(?=\d)/g, '$1'));
    const same = plain(rightAnswer) ? plain(got) === plain(rightAnswer) : got.trim().toLowerCase() === rightAnswer.trim().toLowerCase();
    return same ? [] : [`for the sample question your formula gives "${got}", but the right answer is "${rightAnswer}"`];
}

function checkConceptInfo(info) {
    const texts = l => (Array.isArray(l) ? l : []);
    const ok = isObject(info) && isObject(info.title) && isObject(info.explanation) && LANGUAGES.every(lang =>
        typeof info.title[lang] === 'string' && info.title[lang].trim() && info.title[lang].length <= 80
        && texts(info.explanation[lang]).length && texts(info.explanation[lang]).length <= 12
        && texts(info.explanation[lang]).every(p => typeof p === 'string' && p.length <= 600));
    return ok ? [] : ['this concept is new: "conceptInfo" needs a title and an explanation (a list of short texts) in en, hi and mr'];
}

/** The AI solves samples from the wording alone. Returns { problems, notes, solved }. */
async function solveSamples(type, ask) {
    const samples = sampleQuestions(type, SAMPLES_TO_SOLVE).map((q, i) => {
        // English most often; Hindi and Marathi at different levels and wordings
        const lang = ['en', 'hi', 'en', 'mr', 'en', 'hi', 'mr', 'en', 'en'][i];
        return { lang, ...render(type, q, lang) };
    });
    const paper = samples.map((s, i) =>
        `Question ${i + 1}\n${s.text}\n${s.options.map(o => `${o.letter}) ${o.text}`).join('\n')}`).join('\n\n');

    const reply = readJson(await ask({ task: 'solve', system: SOLVER_PROMPT, messages: [{ role: 'user', content: paper }] }));
    const problems = [];
    const notes = [];
    samples.forEach((s, i) => {
        const found = Array.isArray(reply) ? reply.find(r => isObject(r) && Number(r.n) === i + 1) : null;
        const about = `${LANGUAGE_NAMES[s.lang]} question "${s.text}" with options ${s.options.map(o => `${o.letter}) ${o.text}`).join(', ')}`;
        if (!found) problems.push(`the checker gave no answer to the ${about}`);
        else if (found.problem) problems.push(`the checker says "${found.problem}" about the ${about}`);
        else if (found.letter !== s.correctLetter) {
            problems.push(`your formula gives ${s.correctLetter}, but a checker who only read the text got "${found.letter || 'no single right option'}" for the ${about}`);
        }
        if (found && found.note) notes.push(`${LANGUAGE_NAMES[s.lang]}: ${String(found.note).slice(0, 300)}`);
    });
    return { problems, notes, solved: samples.length };
}

// ── The whole job ───────────────────────────────────────────────────────────

const idFrom = name => `${name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'type'}_${Date.now().toString(36)}`;

/**
 * @param {object} job
 * @param {string} job.request         description or sample question
 * @param {string} job.concept         concept key
 * @param {string} [job.logic]         how it is solved, in the person's words
 * @param {string} [job.rightAnswer]   the answer to the sample question
 * @param {boolean} job.isNewConcept   the AI also writes a title and explanation
 * @param {object[]} [job.messages]    the conversation so far, to change an earlier draft
 * @param {Function} ask
 * @param {Function} onStep            told what is happening, in words for the screen
 * @returns {Promise<{ type, notes, solved, drafts, messages }>}
 */
async function createType({ request, concept, isNewConcept, logic = '', rightAnswer = '', messages = [] }, ask, onStep = () => {}) {
    const history = [...messages, {
        role: 'user',
        content: messages.length
            ? `The person who checks the questions asks for this change:\n\n${request}\n\nReply with the whole JSON again.`
            : `Concept: ${concept}${isNewConcept ? ' (new)' : ''}\n\nMake a question type from this description or sample question. For a sample, keep its structure, but let names and numbers change.\n\n${request}`
                + (logic ? `\n\nThe logic, which must be followed:\n${logic}` : '')
                + (rightAnswer ? `\n\nThe right answer to the sample question: ${rightAnswer}` : '')
    }];
    let problems = [];

    for (let draft = 1; draft <= MAX_DRAFTS; draft++) {
        onStep(draft === 1 ? 'Writing the question type in three languages' : `Fixing a problem it found (try ${draft} of ${MAX_DRAFTS})`);
        const text = await ask({ task: 'write', system: writerPrompt(), messages: history });
        history.push({ role: 'assistant', content: text });

        let notes = [];
        try {
            const reply = readJson(text);
            if (reply.cannot) {
                const refusal = new Error(`The AI could not make this: ${String(reply.cannot).slice(0, 500)}`);
                refusal.final = true;
                throw refusal;
            }
            if (!isObject(reply.type)) throw new Error('the reply has no "type"');
            const type = Object.fromEntries(FIELDS.filter(f => reply.type[f] !== undefined).map(f => [f, reply.type[f]]));
            type.id = idFrom(String(type.name || ''));
            type.concept = concept;
            if (isNewConcept) type.conceptInfo = reply.conceptInfo;

            onStep('Trying it out with many different numbers');
            problems = [...(isNewConcept ? checkConceptInfo(type.conceptInfo) : []), ...checkDraft(type)];
            if (!problems.length && !LEVELS.every(l => type.difficulties[l])) problems = ['"difficulties" needs all three levels: easy, medium and hard'];
            if (!problems.length) problems = checkSample(type, reply.sampleValues, rightAnswer);
            if (!problems.length) {
                onStep('A second AI is solving sample questions without seeing the answers');
                const result = await solveSamples(type, ask);
                ({ problems, notes } = result);
                if (!problems.length) return { type, notes, solved: result.solved, drafts: draft, messages: history };
            }
        } catch (err) {
            if (err.final || err.fromAi) throw err;
            problems = [err.message];
        }
        history.push({
            role: 'user',
            content: `This does not work yet:\n${problems.slice(0, 5).map(p => `- ${p}`).join('\n')}\n\n${notes.length ? `Language notes:\n${notes.map(n => `- ${n}`).join('\n')}\n\n` : ''}Find the cause, fix it, and reply with the whole JSON again.`
        });
    }
    const failed = new Error(`No question type passed the checks after ${MAX_DRAFTS} tries. Describe the question more exactly, or paste a full sample question. Last problem: ${problems[0].slice(0, 400)}`);
    failed.problems = problems;
    throw failed;
}

/** What makes a type unusable. A pattern may have few different questions: its maker was told. */
const seriousProblems = type => checkDraft(type).filter(p => !(type.logic && Number((/only (\d+) different questions/.exec(p) || [])[1]) >= 5));

/** Adds the levels that a number pattern does not have yet, where its logic allows them. */
function withLevels(type) {
    if (!type.logic) return type;
    const [usual] = Object.keys(type.difficulties);
    const difficulties = { ...type.difficulties };
    for (const level of LEVELS.filter(l => !difficulties[l])) {
        const variables = limitsAt(type.logic.id, type.variables, LEVELS.indexOf(level) - LEVELS.indexOf(usual));
        if (!seriousProblems({ ...type, difficulties: { [level]: variables } }).length) difficulties[level] = variables;
    }
    return { ...type, difficulties };
}

/** A question type from a person's own number pattern logic, checked like the others. */
function createPattern(input) {
    const type = { ...makeType(input), concept: input.concept || 'number patterns', logic: { id: input.logic.id, ops: input.logic.ops || null } };
    if (input.isNewConcept) {
        // Its title is not printed without an explanation, so it needs no translation
        const { title } = input;
        type.conceptInfo = { title: { en: title, hi: title, mr: title }, explanation: { en: [], hi: [], mr: [] } };
    }
    type.id = idFrom(type.name);
    const [problem] = checkDraft(type);
    const few = /only (\d+) different questions/.exec(problem);
    if (few && Number(few[1]) >= 5) {
        return { type: withLevels(type), notes: [`These limits give only ${few[1]} different questions, so more sets than that will repeat one.`] };
    }
    if (few) throw new Error('These limits give too few different questions. Make them wider.');
    if (/limits are too tight|too hard to find/.test(problem)) throw new Error('These limits do not work with this logic. Use smaller numbers, or make the limits wider.');
    if (problem) throw new Error(problem);
    return { type: withLevels(type), notes: [] };
}

/** Examples for a person to check, in every language. */
function examplesOf(type, count = 4) {
    return sampleQuestions(type, count).map(q => ({
        difficulty: q.difficulty,
        working: auditQuestion(type, q).working,
        reasons: auditQuestion(type, q).reasons,
        ...Object.fromEntries(LANGUAGES.map(lang => {
            const { text, options, correctLetter } = render(type, q, lang);
            return [lang, { question: text, displayOptions: options, correctLetter }];
        }))
    }));
}

module.exports = { seriousProblems, createType, createPattern, withLevels, checkDraft, examplesOf, writerPrompt, SOLVER_PROMPT };
