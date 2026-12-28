// Number patterns: finds the logic behind an example, and turns a logic into a
// question type, without AI.
//
//   findLogic([2, 5, 11, 23])   the logics that fit, simplest first
//   makeType({ logic, ... })    a question type that follows the logic
//   otherNexts(terms, next)     next numbers that a second logic would give
//
// A logic is { id, ops? }. Its numbers (start, step...) are "params". In a question
// type, the terms are t0, t1, t2..., each worked out from the ones before it.

const OPS = {
    '+': { name: 'add', find: (a, b) => (b > a ? b - a : null), run: (a, n) => a + n },
    '-': { name: 'subtract', find: (a, b) => (b < a ? a - b : null), run: (a, n) => a - n },
    '*': { name: 'multiply by', find: (a, b) => (b % a === 0 && b / a > 1 ? b / a : null), run: (a, n) => a * n },
    '/': { name: 'divide by', find: (a, b) => (a % b === 0 && a / b > 1 ? a / b : null), run: (a, n) => a / n }
};
const MIN_SHOWN = 4;
const MAX_SHOWN = 9;

/** The number that this operation uses for every pair, or null when it is not the same. */
function sameStep(op, pairs) {
    const n = pairs.length ? OPS[op].find(...pairs[0]) : null;
    return n !== null && pairs.every(([a, b]) => OPS[op].find(a, b) === n) ? n : null;
}
const pairsOf = (terms, from = 0, step = 1, gap = 1) => {
    const out = [];
    for (let i = from; i + gap < terms.length; i += step) out.push([terms[i], terms[i + gap]]);
    return out;
};
const upper = text => text[0].toUpperCase() + text.slice(1);
const single = (id, op, label, level) => ({
    label, level, min: 3, params: { start: 'Starts with', n: upper(OPS[op].name) },
    words: p => `${upper(OPS[op].name)} ${p.n} each time`,
    fit: t => { const n = sameStep(op, pairsOf(t)); return n && { start: t[0], n }; },
    term: i => (i ? `t${i - 1} ${op} n` : 'start'),
    example: { start: op === '-' ? 60 : 3, n: op === '*' ? 2 : 4 }
});

const LOGICS = {
    add: single('add', '+', 'Add the same number', 'easy'),
    subtract: single('subtract', '-', 'Subtract the same number', 'easy'),
    multiply: single('multiply', '*', 'Multiply by the same number', 'medium'),
    divide: {
        ...single('divide', '/', 'Divide by the same number', 'medium'),
        // Built from the end, so that every division comes out even
        params: { start: 'Answer', n: 'Divide by' },
        fit: t => {
            const n = sameStep('/', pairsOf(t));
            return n && t[t.length - 1] % n === 0 ? { start: t[t.length - 1] / n, n } : null;
        },
        term: (i, shown) => `start * n ^ ${shown - i}`,
        steps: last => ({ result: `${last} / n` }),
        example: { start: 3, n: 2 }
    },
    squares: {
        label: 'Square numbers', level: 'medium', min: 3, params: { start: 'First number squared' },
        words: p => `Squares of ${p.start}, ${p.start + 1}, ${p.start + 2}…`,
        fit: t => { const s = Math.sqrt(t[0]); return Number.isInteger(s) && s > 0 && t.every((x, i) => x === (s + i) ** 2) ? { start: s } : null; },
        term: i => `(start + ${i}) * (start + ${i})`, example: { start: 3 }
    },
    cubes: {
        label: 'Cube numbers', level: 'hard', min: 3, params: { start: 'First number cubed' },
        words: p => `Cubes of ${p.start}, ${p.start + 1}, ${p.start + 2}…`,
        fit: t => { const s = Math.round(Math.cbrt(t[0])); return s > 0 && t.every((x, i) => x === (s + i) ** 3) ? { start: s } : null; },
        term: i => `(start + ${i}) * (start + ${i}) * (start + ${i})`, example: { start: 1 }
    },
    grow: {
        label: 'The number added gets bigger', level: 'medium', min: 4,
        params: { start: 'Starts with', n: 'First number added', g: 'It grows by' },
        words: p => `Add ${p.n}, then ${p.n + p.g}, then ${p.n + 2 * p.g}…`,
        fit: t => {
            const n = t[1] - t[0]; const g = t[2] - t[1] - n;
            return n > 0 && g > 0 && t.every((x, i) => x === t[0] + i * n + g * i * (i - 1) / 2) ? { start: t[0], n, g } : null;
        },
        term: i => (i ? `t${i - 1} + n + ${i - 1} * g` : 'start'),
        steps: (last, before) => ({ gap: `${last} - ${before}`, nextGap: 'gap + g', result: `${last} + nextGap` }),
        example: { start: 2, n: 3, g: 2 }
    },
    fall: {
        label: 'The number subtracted gets bigger', level: 'medium', min: 4,
        params: { start: 'Starts with', n: 'First number subtracted', g: 'It grows by' },
        words: p => `Subtract ${p.n}, then ${p.n + p.g}, then ${p.n + 2 * p.g}…`,
        fit: t => {
            const n = t[0] - t[1]; const g = t[1] - t[2] - n;
            return n > 0 && g > 0 && t.every((x, i) => x === t[0] - i * n - g * i * (i - 1) / 2) ? { start: t[0], n, g } : null;
        },
        term: i => (i ? `t${i - 1} - n - ${i - 1} * g` : 'start'),
        steps: (last, before) => ({ gap: `${before} - ${last}`, nextGap: 'gap + g', result: `${last} - nextGap` }),
        example: { start: 90, n: 3, g: 2 }
    },
    sum: {
        label: 'Add the last two numbers', level: 'medium', min: 4,
        params: { start: 'First number', second: 'Second number' },
        words: () => 'Add the last two numbers to get the next one',
        fit: t => (t.every((x, i) => i < 2 || x === t[i - 1] + t[i - 2]) ? { start: t[0], second: t[1] } : null),
        term: i => (i > 1 ? `t${i - 2} + t${i - 1}` : i ? 'second' : 'start'),
        example: { start: 2, second: 3 }
    },
    timesPlus: {
        label: 'Multiply and add, in every step', level: 'hard', min: 4,
        params: { start: 'Starts with', n: 'Multiply by', c: 'Then add' },
        words: p => `Multiply by ${p.n} and add ${p.c} each time`,
        fit: t => fitTimes(t, 1),
        term: i => (i ? `t${i - 1} * n + c` : 'start'), example: { start: 2, n: 2, c: 1 }
    },
    timesMinus: {
        label: 'Multiply and subtract, in every step', level: 'hard', min: 4,
        params: { start: 'Starts with', n: 'Multiply by', c: 'Then subtract' },
        words: p => `Multiply by ${p.n} and subtract ${p.c} each time`,
        fit: t => fitTimes(t, -1),
        term: i => (i ? `t${i - 1} * n - c` : 'start'), example: { start: 3, n: 2, c: 1 }
    },
    cycle: {
        label: 'Two steps that take turns', level: 'hard', min: 5, ops: ['*', '+'],
        params: { start: 'Starts with', n: 'First step', m: 'Second step' },
        words: (p, [a, b]) => `${upper(OPS[a].name)} ${p.n}, then ${OPS[b].name} ${p.m}, and so on`,
        fit: (t, [a, b]) => {
            const n = sameStep(a, pairsOf(t, 0, 2)); const m = sameStep(b, pairsOf(t, 1, 2));
            return n && m && !(a === b && n === m) ? { start: t[0], n, m } : null;
        },
        term: (i, shown, [a, b]) => (i ? `t${i - 1} ${i % 2 ? `${a} n` : `${b} m`}` : 'start'),
        example: { start: 3, n: 2, m: 3 }
    },
    turns: {
        label: 'Two patterns mixed together', level: 'hard', min: 5, ops: ['*', '*'],
        params: { start: 'First pattern starts with', n: 'First pattern', second: 'Second pattern starts with', m: 'Second pattern' },
        words: (p, [a, b]) => `Two patterns mixed: one starts with ${p.start} (${OPS[a].name} ${p.n}), the other with ${p.second} (${OPS[b].name} ${p.m})`,
        fit: (t, [a, b]) => {
            const n = sameStep(a, pairsOf(t, 0, 2, 2)); const m = sameStep(b, pairsOf(t, 1, 2, 2));
            return n && m ? { start: t[0], n, second: t[1], m } : null;
        },
        term: (i, shown, [a, b]) => (i > 1 ? `t${i - 2} ${i % 2 ? `${b} m` : `${a} n`}` : i ? 'second' : 'start'),
        example: { start: 2, n: 2, second: 5, m: 3 }
    }
};

function fitTimes(t, sign) {
    const n = (t[2] - t[1]) / (t[1] - t[0]);
    const c = sign * (t[1] - n * t[0]);
    return Number.isInteger(n) && n > 1 && c > 0 && t.every((x, i) => !i || x === t[i - 1] * n + sign * c) ? { start: t[0], n, c } : null;
}

const allOps = Object.keys(OPS);
const formsOf = id => (LOGICS[id].ops ? allOps.flatMap(a => allOps.map(b => [a, b])) : [undefined]);

/** The terms for these params, by the same rules that the question type uses. */
function termsOf({ id, ops }, params, count) {
    const { evaluate } = require('./expression');
    const scope = { ...params };
    for (let i = 0; i < count; i++) scope[`t${i}`] = evaluate(LOGICS[id].term(i, count - 1, ops), scope);
    return Array.from({ length: count }, (_, i) => scope[`t${i}`]);
}

/** Limits around the example, so that variations are about as hard. */
function limitsFor(id, params) {
    const limits = {};
    for (const [name, v] of Object.entries(params)) {
        const isStart = name === 'start' || name === 'second';
        if (id === 'squares' || id === 'cubes') limits[name] = [1, Math.max(v + 2, id === 'squares' ? 20 : 8)];
        else limits[name] = isStart
            ? [Math.max(1, Math.floor(v / 2)), Math.max(v + 8, Math.ceil(v * 1.5))]
            : [Math.max(1, Math.min(2, v)), Math.max(v + 2, Math.min(v * 2, v + 6))];
    }
    return limits;
}

/** Every logic that fits these numbers: [{ logic, words, next, params, limits }], simplest first. */
function findLogic(terms) {
    if (terms.length < 3 || !terms.every(t => Number.isInteger(t) && t > 0)) return [];
    const found = [];
    for (const [id, logic] of Object.entries(LOGICS)) {
        if (terms.length < logic.min) continue;
        for (const ops of formsOf(id)) {
            const params = logic.fit(terms, ops);
            if (!params) continue;
            const next = termsOf({ id, ops }, params, terms.length + 1).pop();
            // Built from simpler steps: "add 3, then add 3" says nothing new
            if (!Number.isInteger(next) || next <= 0 || (logic.ops && found.some(f => f.next === next))) continue;
            found.push({ logic: { id, ops }, words: logic.words(params, ops), next, params, limits: limitsFor(id, params), level: logic.level });
        }
    }
    return found;
}

const otherNexts = (terms, next) => [...new Set(findLogic(terms).map(f => f.next))].filter(n => n !== next);

/** The logics to choose from by hand, each with numbers to start with. */
const listLogics = () => Object.entries(LOGICS).map(([id, l]) => ({
    id, label: l.label, ops: l.ops || null, params: l.params, level: l.level, min: Math.max(MIN_SHOWN, l.min), limits: limitsFor(id, l.example)
}));

/**
 * @param {{ id, ops? }} logic
 * @param {object} limits  { start: [1, 10], ... }
 * @param {number} shown   how many numbers the student sees
 * @returns a question type; throws an error in words for the screen
 */
function makeType({ logic, limits, shown, level, name }) {
    const def = logic && Object.hasOwn(LOGICS, String(logic.id)) ? LOGICS[logic.id] : null;
    if (!def) throw new Error('Choose a logic.');
    const ops = def.ops ? logic.ops : undefined;
    if (def.ops && !(Array.isArray(ops) && ops.length === 2 && ops.every(o => Object.hasOwn(OPS, o)))) throw new Error('Choose both steps.');
    const min = Math.max(MIN_SHOWN, def.min);
    if (!Number.isInteger(shown) || shown < min || shown > MAX_SHOWN) throw new Error(`Show from ${min} to ${MAX_SHOWN} numbers for this logic.`);
    if (!['easy', 'medium', 'hard'].includes(level)) throw new Error('Choose a level.');

    const variables = {};
    for (const [key, label] of Object.entries(def.params)) {
        const [from, to] = (limits && limits[key]) || [];
        if (![from, to].every(n => Number.isInteger(n) && n >= 1 && n <= 9999) || from > to) {
            throw new Error(`"${label}": give two whole numbers from 1 to 9999, the smaller one first.`);
        }
        variables[key] = { int: [from, to] };
    }
    // Every set of a paper multiplies by the same number, or some sets would be harder
    if (['multiply', 'divide', 'timesPlus', 'timesMinus'].includes(logic.id)) variables.n.keep = true;

    const derive = {};
    for (let i = 0; i <= shown; i++) derive[`t${i}`] = def.term(i, shown, ops);
    const pick = i => (i < shown - 1 ? `i == ${i} ? t${i} : ${pick(i + 1)}` : `t${i}`);
    derive.sequence = `list(i, 0, ${shown - 1}, ${pick(0)})`;

    const last = `t${shown - 1}`;
    const answer = `t${shown}`;
    const conditions = Array.from({ length: shown + 1 }, (_, i) => `t${i} >= 1 && t${i} <= 99999`);
    // Not 1, 1, 1, 1 or 2, 8, 2, 8
    conditions.push('t0 != t1', 't0 != t2');
    if (def.ops && ops[0] === ops[1]) conditions.push('n != m');
    if (logic.id === 'turns') conditions.push('start != second');
    const steps = def.steps ? def.steps(last, `t${shown - 2}`) : { result: def.term(shown, shown, ops) };
    const text = question => `${question}\n{sequence}, ___`;
    return {
        name: name || `${def.label}${def.ops ? `: ${ops.map(o => OPS[o].name.replace(' by', '')).join(', ')}` : ''}`,
        description: def.ops
            ? `${def.label}: ${OPS[ops[0]].name} one number, ${OPS[ops[1]].name} another. Find the next term.`
            : `${def.label}. Find the next term.`,
        difficulties: { [level]: {} },
        variables, derive, conditions, answer, steps,
        mistakes: [
            { why: 'Repeats the last step, as if the same number is added', is: `${last} + ${last} - t${shown - 2}` },
            { why: 'Goes back to the first step', is: `${last} + t1 - t0` },
            { why: 'Goes back two steps', is: `${last} + t${shown - 2} - t${shown - 3}` },
            { why: 'Adds the last two numbers', is: `${last} + t${shown - 2}` },
            { why: 'Skips a number, and gives the one after it', is: def.term(shown + 1, shown, ops) },
            { why: 'Adds the first number', is: `${last} + t0` },
            { why: 'Multiplies one time too many', is: `ans + ${last}` },
            { why: 'Multiplies one time too few', is: `ans - ${last}` },
            { why: 'Finds a step that is 1 too large', is: 'ans + 1' },
            { why: 'Finds a step that is 1 too small', is: 'ans - 1' },
            { why: 'Calculates one ten too many', slip: true, is: 'ans + 10' },
            { why: 'Calculates one ten too few', slip: true, is: 'ans - 10' }
        ],
        contexts: [{
            text: {
                en: text('What will be the next term in the pattern?'),
                hi: text('इस पैटर्न में अगली संख्या क्या होगी?'),
                mr: text('या पॅटर्नमध्ये पुढची संख्या कोणती असेल?')
            }
        }],
        option: { en: '{value}', hi: '{value}', mr: '{value}' }
    };
}

/**
 * The numbers of a pattern at another level: smaller for an easier one, larger for a harder one.
 * @param {number} by  how many levels up (1, 2) or down (-1, -2)
 */
function limitsAt(id, variables, by) {
    if (id === 'squares' || id === 'cubes') {
        const [from, to] = variables.start.int;
        const last = Math.max(from + 4, Math.ceil(to * (1 + by * 0.3)));
        return { start: { int: [by < 0 ? from : Math.ceil((from + to) / 2), last] } };
    }
    return Object.fromEntries(Object.entries(variables).map(([name, spec]) => {
        const [from, to] = spec.int;
        const isStart = name === 'start' || name === 'second';
        const middle = Math.ceil((from + to) / 2);
        const low = isStart || from === 1 ? Math.max(1, Math.ceil(from / 2)) : Math.max(2, from + by);
        const int = by < 0
            ? [low, Math.max(low + (isStart ? 7 : 1), by === -1 ? middle : Math.ceil((from + middle) / 2))]
            : [middle, to + by * Math.max(isStart ? 4 : 1, Math.ceil((to - from) / 2))];
        return [name, { ...spec, int }];
    }));
}

module.exports = { limitsAt, findLogic, otherNexts, listLogics, makeType, termsOf };
