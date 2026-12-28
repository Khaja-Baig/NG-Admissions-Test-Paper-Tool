// Builds the four options of a question.
//
// Wrong options come from the question type's "mistakes" (what a student gets
// by making a common error). Near-by numbers only fill the gaps, when fewer than
// three mistakes can be used. The final four are then chosen so that the right
// answer does not stand out.

const { evaluate } = require('./expression');
const { otherNexts } = require('./patterns');

const toFields = (spec, scope) => {
    const fields = spec !== null && typeof spec === 'object' ? spec : { value: spec };
    return Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, evaluate(v, scope)]));
};
// A mistake is a formula, or { why, is } with the reason in words. A "slip" is a small error in
// calculating. It says less about a student than a wrong idea, so at most one option is a slip.
const formulaOf = mistake => (mistake !== null && typeof mistake === 'object' && 'is' in mistake ? mistake.is : mistake);
const answerValue = answer => ('value' in answer && Object.keys(answer).length === 1 ? answer.value : answer);
const keyOf = fields => JSON.stringify(Object.entries(fields).sort());

// Numbers near the answer. Words (Profit/Loss) are taken from the mistakes.
function nearby(answer, mistakes, rng) {
    const numeric = Object.keys(answer).filter(k => typeof answer[k] === 'number');
    const words = Object.keys(answer).filter(k => typeof answer[k] === 'string');
    if (numeric.length === 0) return [];
    const out = [];
    for (let i = 0; i < 24; i++) {
        const option = { ...answer };
        for (const k of words) option[k] = rng.pick([answer, ...mistakes])[k];
        for (const k of numeric) {
            const v = answer[k];
            // Move in steps that suit the number: 1s for small, 5s, 10s, 100s for larger
            const size = Math.abs(v);
            const steps = size < 20 ? [1, 2] : size < 200 ? [1, 2, 5, 10] : size < 2000 ? [2, 10, 20, 50] : [10, 50, 100, 200];
            const move = rng.pick(steps) * rng.int(1, 4);
            option[k] = v + (rng.next() < 0.5 ? -move : move);
        }
        out.push(option);
    }
    return out;
}

// Things a student could spot without doing the maths.
const lookOf = fields => Object.values(fields).flatMap(v =>
    typeof v === 'number' ? [v % 10 === 0, v % 5 === 0, v % 2 === 0, String(Math.abs(v)).length] : [v]);

const partsInCommon = (a, b) => Object.keys(a).filter(k => a[k] === b[k]).length;

/** How many clues set an option apart from the other three. */
function tellCount(option, others, looks = new Map([option, ...others].map(o => [o, lookOf(o)]))) {
    let clues = 0;
    looks.get(option).forEach((f, i) => { if (others.every(o => looks.get(o)[i] !== f)) clues++; });
    // In two-part answers, sharing parts with the most options is a clue too
    const shared = o => partsInCommon(o, option) + others.reduce((n, x) => n + (x === o ? 0 : partsInCommon(o, x)), 0);
    const own = others.reduce((n, o) => n + partsInCommon(option, o), 0);
    if (own > 0 && others.every(o => shared(o) < own)) clues++;
    return clues;
}

/** @param {number} [targetRank]  how many wrong options should be smaller than the answer */
function buildOptions(type, scope, answer, rng, targetRank = rng.int(0, 3)) {
    const wrongScope = { ...scope, ans: answerValue(answer) };

    // A pattern may have a second logic: its answer must not be an option
    const alsoFits = Array.isArray(scope.sequence) ? otherNexts(scope.sequence, answer.value) : [];

    const isUsable = option => {
        if (alsoFits.includes(option.value)) return false;
        const numbersOk = Object.entries(option).every(([k, v]) =>
            typeof v !== 'number' || (Number.isFinite(v) && v > 0 && (Number.isInteger(v) || !Number.isInteger(answer[k]))));
        if (!numbersOk) return false;
        const s = { ...wrongScope, ...option };
        if (type.optionLimit && !evaluate(type.optionLimit, s)) return false;
        // e.g. another pair of counts that also adds up to the total
        if (type.alsoCorrectWhen && evaluate(type.alsoCorrectWhen, s)) return false;
        return true;
    };

    const seen = new Set([keyOf(answer)]);
    const collect = (list, limit) => {
        const out = [];
        for (const option of list) {
            if (out.length >= limit) break;
            if (seen.has(keyOf(option)) || !isUsable(option)) continue;
            seen.add(keyOf(option));
            out.push(option);
        }
        return out;
    };
    const real = (type.mistakes || []).filter(m => !m.slip);
    const slips = (type.mistakes || []).filter(m => m.slip);
    const use = (list, limit) => collect(list.map(m => toFields(formulaOf(m), wrongScope)), limit);
    const ideas = use(real, 12);
    const mistakes = [...ideas, ...use(slips, 4)];
    const pool = mistakes.length < 3 ? [...mistakes, ...collect(nearby(answer, mistakes, rng), 10)] : mistakes;
    if (pool.length < 3) return null;

    // Aim for a random place in size order: real mistakes often fall on one side
    // of the answer, and then "pick the smallest" would work.
    const looks = new Map([answer, ...pool].map(o => [o, lookOf(o)]));
    const sizeKey = Object.keys(answer).find(k => typeof answer[k] === 'number');
    const wordKeys = Object.keys(answer).filter(k => typeof answer[k] === 'string');
    let best = null;
    for (let a = 0; a < pool.length; a++) {
        for (let b = a + 1; b < pool.length; b++) {
            for (let c = b + 1; c < pool.length; c++) {
                const wrong = [pool[a], pool[b], pool[c]];
                const fromIdeas = [a, b, c].filter(i => i < ideas.length).length;
                const fromMistakes = [a, b, c].filter(i => i < mistakes.length).length;
                const rank = sizeKey ? wrong.reduce((n, w) =>
                    n + (w[sizeKey] < answer[sizeKey] ? 1 : w[sizeKey] === answer[sizeKey] ? 0.5 : 0), 0) : targetRank;
                // Words such as Profit and Loss should be split two and two
                const unevenWords = wordKeys.reduce((n, k) =>
                    n + Math.abs(wrong.filter(w => w[k] === answer[k]).length - 1), 0);
                const clues = 3 * unevenWords
                    + 4 * tellCount(answer, wrong, looks)
                    + 2.5 * Math.max(0, Math.abs(rank - targetRank) - 0.5);
                // An option far from the others is not believable, even if it is a real mistake
                const far = sizeKey ? wrong.reduce((n, w) => n + Math.max(0, Math.abs(Math.log2(w[sizeKey] / answer[sizeKey])) - 1.5), 0) : 0;
                const slipsTooMany = Math.max(0, Math.min(2, ideas.length) - fromIdeas);
                const score = fromMistakes + fromIdeas - 12 * slipsTooMany - clues - far + rng.next() * 0.5;
                if (!best || score > best.score) best = { score, wrong, good: fromMistakes === 3 && fromIdeas >= 2 && clues === 0 };
            }
        }
    }

    const options = rng.shuffle([answer, ...best.wrong]);
    return { options, correct: options.indexOf(answer), good: best.good };
}

/** Why a student would choose each option: a reason, or null (the right one, or a number near it). */
function reasonsOf(type, scope, answer, options) {
    const wrongScope = { ...scope, ans: answerValue(answer) };
    const reasons = new Map();
    const ideasFirst = [...(type.mistakes || [])].sort((a, b) => Boolean(a.slip) - Boolean(b.slip));
    for (const mistake of ideasFirst) {
        const key = keyOf(toFields(formulaOf(mistake), wrongScope));
        if (mistake.why && !reasons.has(key)) reasons.set(key, mistake.why);
    }
    reasons.delete(keyOf(answer));
    return options.map(o => reasons.get(keyOf(o)) || null);
}

module.exports = { buildOptions, reasonsOf, toFields, keyOf, tellCount };
