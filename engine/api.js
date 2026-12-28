// What the tool can ask about papers and question types. Used in two places, so that both
// give the same answers:
//   server/index.js   while there is internet
//   public/sw.js      in the browser, when there is none
//
//   answer('/api/papers/generate', { school: 'SOP', sets: 4 }, schools)

const { generate, signatureOf, tryValues, stressType } = require('./index');
const { getType } = require('./registry');
const papers = require('./papers');
const paperWords = require('../data/paperWords.json');

const { MAX_QUESTIONS, MAX_SETS } = papers;

/** Something is wrong with the request, in words for the screen. "kind" tells the browser what to do. */
function refuse(message, status = 400, kind = undefined) {
    throw Object.assign(new Error(message), { status, kind });
}

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
/** Questions are sent as { concept, source }. */
const areQuestions = (list, max) => Array.isArray(list) && list.length > 0 && list.length <= max && list.every(papers.canVary);
const isSet = list => areQuestions(list, MAX_QUESTIONS);

const PAPERS = {
    /** Set A from the blueprint of a school, and variations of it: { school, sets } */
    generate({ school, sets = 1 }, schools) {
        const id = String(school || '').trim().toUpperCase();
        if (!Object.hasOwn(schools, id)) refuse(`There is no school "${id}"`);
        if (!Number.isInteger(sets) || sets < 1 || sets > MAX_SETS) refuse(`The number of sets must be from 1 to ${MAX_SETS}`);
        const { blueprint } = schools[id];
        const problems = papers.checkBlueprint(blueprint);
        if (!Object.keys(blueprint).length) problems.push('it has no concepts yet');
        if (problems.length) refuse(`The ${id} blueprint needs a fix: ${problems[0]}`);
        return { sets: papers.makeSets(blueprint, sets) };
    },

    /** The same questions with new names and numbers. "others" should not come back: { questions, others } */
    variation({ questions, others = [] }) {
        if (!isSet(questions) || (others.length !== 0 && !areQuestions(others, MAX_QUESTIONS * MAX_SETS))) refuse('These questions cannot be varied');
        return { questions: papers.varySet(questions, others) };
    },

    /** A set that takes each question from one of these sets. "mixes" are earlier ones to differ from: { sets, mixes } */
    mix({ sets, mixes = [] }) {
        const ok = Array.isArray(sets) && Array.isArray(mixes) && sets.length >= 2 && sets.length + mixes.length <= MAX_SETS
            && [...sets, ...mixes].every(s => isSet(s) && s.length === sets[0].length);
        if (!ok) refuse('A mix needs at least two sets with the same number of questions');
        return papers.mixSets(sets, mixes);
    },

    /** Problems and working of every question: { sets: [{ name, questions, mix? }] } */
    check({ sets }) {
        if (!Array.isArray(sets) || !sets.length || sets.length > MAX_SETS || !sets.every(s => s && isSet(s.questions))) refuse('This paper cannot be checked');
        return { sets: papers.auditPaper(sets) };
    },

    /** Text and options in another language, with the same numbers: { questions, lang } */
    translate({ questions, lang }) {
        if (!Object.hasOwn(paperWords, String(lang))) refuse(`Unknown language. Choose one of ${Object.keys(paperWords).join(', ')}`);
        if (!areQuestions(questions, MAX_QUESTIONS * MAX_SETS)) refuse('These questions cannot be translated');
        return { questions: papers.translateSet(questions, lang) };
    }
};

const TYPES = {
    /** New questions, all different: { difficulty, count } */
    generate(type, { difficulty, count = 1 }) {
        if (!Number.isInteger(count) || count < 1 || count > 100) refuse('Ask for 1 to 100 questions');
        const questions = [];
        const used = new Set();
        while (questions.length < count) {
            let question;
            try { question = generate(type, { difficulty, avoid: used }); } catch { break; } // there are no more different ones
            used.add(signatureOf(type, question));
            questions.push(papers.present(type, question));
        }
        return { questions };
    },

    /**
     * The question with a person's own numbers: its answer, how it is solved, and whether a
     * paper can use it. Without "values" it starts from a new one: { difficulty, context?, values?, chosen? }
     */
    try(type, { difficulty, context, values, chosen }) {
        if ((values !== undefined && !(isObject(values) && Number.isInteger(context) && type.contexts[context]))
            || (chosen !== undefined && !isObject(chosen))) refuse('These numbers cannot be tried');
        const { question, ...result } = tryValues(type, { difficulty, context, values, chosen });
        return { ...result, usable: Boolean(question) && !result.problems.length, question: question && papers.present(type, question) };
    },

    /** Makes and checks 300 questions, and returns the extremes. */
    stress(type) {
        const result = stressType(type);
        return { ...result, extremes: result.extremes.map(x => ({ label: x.label, working: x.working, reasons: x.reasons, question: papers.present(type, x.question) })) };
    }
};

/**
 * @param {string} path     /api/papers/<action> or /api/types/<id>/<action>
 * @param {object} body
 * @param {object} schools  { SOP: { blueprint } }
 * @throws an error with a "status" when the request is refused
 */
function answer(path, body, schools) {
    const [, , area, id, action] = path.split('/');
    const input = isObject(body) ? body : {};
    try {
        if (area === 'papers' && action === undefined && Object.hasOwn(PAPERS, id)) return PAPERS[id](input, schools);
        if (area !== 'types' || !Object.hasOwn(TYPES, String(action))) return refuse('There is nothing here', 404);
        const type = getType(id);
        if (!type) refuse('This question type is not here any more', 404);
        if (action !== 'stress' && !Object.hasOwn(type.difficulties, String(input.difficulty))) refuse(`"${type.name}" has no level "${input.difficulty}"`);
        return TYPES[action](type, input);
    } catch (err) {
        throw err.status ? err : Object.assign(err, { status: 400 });
    }
}

module.exports = { answer, refuse, isObject };
