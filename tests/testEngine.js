// Tests for the question engine.   Run: node tests/testEngine.js
//
// The first version of this tool had a program of its own for every question type. The
// answers it confirmed are kept in originalAnswers.json, and must never change.

const assert = require('assert');
const { evaluate } = require('../engine/expression');
const { auditQuestion, generate, vary, render, checkType, solve, signatureOf, languagesOf, tryValues, stressType } = require('../engine');
const { getType, listTypes } = require('../engine/registry');
const originalAnswers = require('./originalAnswers.json');
const { tellCount } = require('../engine/options');
const words = require('../data/words.json');
const schools = require('../data/schools.json');

const SAMPLES = 400;
let passed = 0, failed = 0;
function test(name, fn) {
    try { fn(); passed++; console.log(`  ✅ ${name}`); }
    catch (err) { failed++; console.log(`  ❌ ${name}\n     ${err.message}`); }
}
const made = new Map(); // the same samples are used by every test
const eachQuestion = (type, fn, n = SAMPLES) => {
    for (const difficulty of Object.keys(type.difficulties)) {
        const key = `${type.id}/${difficulty}`;
        if (!made.has(key)) {
            made.set(key, Array.from({ length: SAMPLES }, (_, seed) => generate(type, { difficulty, seed })));
        }
        made.get(key).slice(0, n).forEach(fn);
    }
};
const answerOf = q => q.options[q.correct];

console.log('\nFormula language');
test('follows normal order of operations', () => {
    assert.strictEqual(evaluate('2 + 3 * 4 ^ 2 / 8', {}), 8);
    assert.strictEqual(evaluate('-2 ^ 2', {}), -4);
    assert.strictEqual(evaluate('10 - 3 - 2', {}), 5);
    assert.strictEqual(evaluate("a > 1 && !(b == 2) ? 'yes' : 'no'", { a: 2, b: 3 }), 'yes');
    assert.deepStrictEqual(evaluate('list(i, 0, 3, a + i * 2)', { a: 1 }), [1, 3, 5, 7]);
});
test('cannot reach JavaScript internals', () => {
    for (const bad of ['constructor', 'a.constructor', 'a.__proto__', 'process', 'toString()', 'a = 1', 'a[0]', '1 +', 'list(i, 0, 999999, i)']) {
        assert.throws(() => evaluate(bad, { a: {} }), undefined, bad);
    }
});

console.log('\nQuestion types');
test('every slot in every school blueprint can be filled', () => {
    for (const { blueprint } of Object.values(schools)) {
        for (const [concept, slots] of Object.entries(blueprint)) {
            for (const { ruleId, difficulty } of slots) {
                assert.strictEqual(getType(ruleId).concept, concept, ruleId);
                generate(getType(ruleId), { difficulty });
            }
        }
    }
});
for (const type of listTypes()) {
    test(`${type.id} passes its own check`, () => assert.deepStrictEqual(checkType(type), []));
}

test('every question type has every level, with harder numbers from easy to hard', () => {
    const size = (type, difficulty) => {
        const biggest = Array.from({ length: 60 }, (_, seed) => {
            const q = generate(type, { difficulty, seed });
            return Math.max(...`${render(type, q).text} ${auditQuestion(type, q).working}`.match(/\d+/g).map(Number));
        }).sort((a, b) => a - b);
        return biggest[30];
    };
    for (const type of listTypes()) {
        assert.deepStrictEqual(Object.keys(type.difficulties).sort(), ['easy', 'hard', 'medium'], type.id);
        // In a percentage the largest number is often the 100 itself
        const [easy, medium, hard] = ['easy', 'medium', 'hard'].map(l => size(type, l));
        assert(easy <= medium && (medium <= hard || type.concept === 'percentages'), `${type.id}: ${[easy, medium, hard]}`);
    }
});

console.log('\nAnswers');
test('the same answers as the first version of the tool', () => {
    for (const [id, questions] of Object.entries(originalAnswers)) {
        for (const { values, answer } of questions) assert.deepStrictEqual(solve(getType(id), values).answer, answer, `${id} ${JSON.stringify(values)}`);
    }
});
// The first version only knew one fixed sequence for these two
const nextTerm = {
    increasing_difference: s => {
        const d = s.slice(1).map((v, i) => v - s[i]);
        return s.at(-1) + d.at(-1) + (d[1] - d[0]);
    },
    perfect_squares: s => (Math.sqrt(s.at(-1)) + 1) ** 2
};
for (const [id, next] of Object.entries(nextTerm)) {
    test(id, () => eachQuestion(getType(id), q => assert.strictEqual(answerOf(q).value, next(solve(getType(id), q.values).scope.sequence))));
}
test('every question type is covered by one of these', () => {
    for (const { id } of listTypes()) assert(originalAnswers[id] || nextTerm[id], id);
});

console.log('\nOptions');
test('four different options, all positive, one correct', () => {
    for (const type of listTypes()) eachQuestion(type, q => {
        const { options } = render(type, q);
        assert.strictEqual(new Set(options.map(o => o.text)).size, 4, type.id);
        for (const o of q.options) for (const v of Object.values(o)) assert(typeof v !== 'number' || v > 0, type.id);
    }, 150);
});
test('the wrong options are real mistakes, with at most one small slip', () => {
    const bad = {};
    for (const type of listTypes()) {
        assert(type.mistakes.every(m => m.why && m.is && !/^ans(\.value)? [+-] \d+$/.test(m.slip || type.concept === 'number patterns' ? '' : m.is)), type.id);
        const slips = new Set(type.mistakes.filter(m => m.slip).map(m => m.why));
        eachQuestion(type, q => {
            const wrong = auditQuestion(type, q).reasons.filter((_, i) => i !== q.correct);
            if (wrong.filter(Boolean).length < 3 || wrong.filter(r => slips.has(r)).length > 1) bad[type.id] = (bad[type.id] || 0) + 1;
        }, 150);
    }
    // 450 questions of each type: a few may have numbers that leave too few mistakes
    assert.deepStrictEqual(Object.entries(bad).filter(([, n]) => n > 9), []);
});
test('errors of adding and subtracting on paper', () => {
    const of = src => evaluate(src, {});
    assert.deepStrictEqual(['noCarry(47, 38)', 'noCarry(9, 2)', 'noBorrow(52, 38)', 'keepBorrow(52, 38)', 'keepBorrow(58, 32)'].map(of), [75, 11, 26, 24, 26]);
});
test('no wrong pair of counts is also correct', () => {
    for (const id of ['le_cashier_notes', 'le_notebook_pen_combo']) eachQuestion(getType(id), q => {
        const { scope } = solve(getType(id), q.values);
        const right = q.options.filter(o => evaluate(getType(id).alsoCorrectWhen, { ...scope, ...o }));
        assert.strictEqual(right.length, 1);
    });
});
test('profit and loss both appear in the options', () => {
    for (const type of listTypes().filter(t => t.answer.kind)) eachQuestion(type, q => {
        assert.strictEqual(new Set(q.options.map(o => o.kind)).size, 2, type.id);
    });
});
test('guessing tricks do not beat luck by much (25% is pure luck)', () => {
    const size = o => Object.values(o).find(v => typeof v === 'number');
    const byRank = r => q => [...q.options].sort((a, b) => size(a) - size(b))[r];
    // Choose the option that stands out the most, first one on a tie
    const oddOneOut = q => q.options.map(o => [tellCount(o, q.options.filter(x => x !== o)), o])
        .reduce((a, b) => (b[0] > a[0] ? b : a))[1];
    const tricks = { smallest: byRank(0), second: byRank(1), third: byRank(2), largest: byRank(3), 'odd one out': oddOneOut };
    const tooEasy = [];
    for (const type of listTypes()) {
        for (const [name, guess] of Object.entries(tricks)) {
            let hits = 0, n = 0;
            eachQuestion(type, q => { n++; if (guess(q) === answerOf(q)) hits++; });
            if (hits / n > 0.45) tooEasy.push(`${type.id}: "${name}" is right ${Math.round(100 * hits / n)}%`);
        }
    }
    assert.deepStrictEqual(tooEasy, []);
});

console.log('\nVariations');
test('same structure and wording, different values and answer', () => {
    for (const type of listTypes()) eachQuestion(type, (q, seed) => {
        const v = vary(type, q, { seed });
        assert.strictEqual(v.context, q.context);
        assert.strictEqual(v.difficulty, q.difficulty);
        assert.notDeepStrictEqual(answerOf(v), answerOf(q), type.id);
        const variables = { ...type.variables, ...type.difficulties[q.difficulty] };
        for (const [name, spec] of Object.entries(variables)) {
            if (spec.keep) assert.strictEqual(v.values[name], q.values[name], `${type.id}.${name}`);
            else if (spec.pool) assert.notDeepStrictEqual(v.values[name], q.values[name], `${type.id}.${name}`);
        }
    }, 100);
});
test('does not repeat questions already used', () => {
    const type = getType('perfect_squares');
    const avoid = new Set();
    for (let i = 0; i < 12; i++) {
        const s = signatureOf(type, generate(type, { avoid }));
        assert(!avoid.has(s));
        avoid.add(s);
    }
});
test('the same pattern from two types counts as a repeat', () => {
    const squares = signatureOf(getType('perfect_squares'), { values: { startBase: 1, length: 4 } });
    const adding = signatureOf(getType('increasing_difference'), { values: { start: 1, firstDifference: 3, growth: 2, length: 5 } });
    assert.strictEqual(squares, adding);
});
test('own numbers: right answer, and a reason when a paper cannot use them', () => {
    const type = getType('si_find_amount');
    const own = chosen => tryValues(type, { difficulty: Object.keys(type.difficulties)[0], chosen });
    const good = own({ principal: 5000, rate: 10, time: 2 });
    assert(good.answer.includes('6000') && good.question && !good.problems.length);
    const half = own({ principal: 1230, rate: 5, time: 2 });
    assert(half.answer.includes('1353') && !half.question && half.problems[0].includes('61.5'));
    for (const principal of [-5, 1.5, null, 1e9]) assert.throws(() => own({ principal }), /whole number/);
    assert.throws(() => tryValues(getType('pct_part_of_whole'), { difficulty: 'easy', chosen: { total: 0 } }), /cannot be solved/);
});
test('no unfairly easy numbers, but a person can choose them', () => {
    const type = getType('pct_part_of_whole');
    for (let seed = 0; seed < 500; seed++) assert.notStrictEqual(generate(type, { seed }).values.total, 100);
    const own = tryValues(type, { difficulty: 'easy', chosen: { total: 100, subset: 7 } });
    assert(own.question && own.notes.some(n => n.includes('easier')));
});
test('300 questions of every type pass, and the extremes are shown', () => {
    for (const type of listTypes()) {
        const r = stressType(type);
        assert.deepStrictEqual(r.problems, [], type.id);
        assert(r.extremes.length >= 1 && r.extremes.every(x => x.working.length), type.id);
    }
});
test('the same seed gives the same question', () => {
    for (const type of listTypes()) assert.deepStrictEqual(generate(type, { seed: 5 }), generate(type, { seed: 5 }));
});

console.log('\nHindi and Marathi');
for (const lang of ['hi', 'mr']) {
    test(`${lang}: every type is translated, with the same numbers as English`, () => {
        const numbers = r => [r.text, ...r.options.map(o => o.text)].map(t => (t.match(/\d+/g) || []).sort().join());
        for (const type of listTypes()) {
            assert(languagesOf(type).includes(lang), type.id);
            eachQuestion(type, q => type.contexts.forEach((_, context) => {
                const here = render(type, { ...q, context }, lang), en = render(type, { ...q, context });
                const all = [here.text, ...here.options.map(o => o.text)].join(' ');
                assert(!/[a-z{}|]/i.test(all), `${type.id}: ${all}`);
                assert.deepStrictEqual(numbers(here), numbers(en), type.id);
                assert.strictEqual(here.correctLetter, en.correctLetter);
                assert.strictEqual(new Set(here.options.map(o => o.text)).size, 4);
            }), 100);
        }
    });
    test(`${lang}: every value a question can use has a translation`, () => {
        const names = require('../data/pools.json').names.map(n => n.text.en);
        const picks = listTypes().flatMap(t => Object.values(t.variables).flatMap(v => v.pick || []))
            .flatMap(v => (v !== null && typeof v === 'object' ? Object.values(v) : [v]))
            .filter(v => typeof v === 'string');
        for (const word of [...names, ...picks]) assert(words[word.toLowerCase()]?.[lang], word);
    });
}

console.log('\nNew content without code');
const sample = {
    id: 'speed', concept: 'speed and distance', name: 'Speed', description: 'Find distance',
    difficulties: { easy: {} },
    variables: { name: { pool: 'names', where: 'female' }, speed: { int: [20, 60], step: 5 }, hours: { int: [2, 6] } },
    answer: 'speed * hours', mistakes: ['speed + hours', 'speed * (hours + 1)'],
    contexts: [{ text: { en: '{name} travels at {speed} km per hour for {hours} hours. How far?', xx: 'XX {speed} {hours}' } }],
    option: { en: '{value} km', xx: '{value} xx' }
};
test('a new concept works from data alone', () => {
    assert.deepStrictEqual(checkType(sample), []);
    const q = generate(sample, { seed: 1 });
    assert.strictEqual(q.values.name.female, true);
    assert.strictEqual(answerOf(q).value, q.values.speed * q.values.hours);
});
test('another language keeps the same numbers and correct letter', () => {
    const q = generate(sample, { seed: 1 });
    const en = render(sample, q, 'en'), xx = render(sample, q, 'xx');
    assert.strictEqual(en.correctLetter, xx.correctLetter);
    assert.deepStrictEqual(en.options.map(o => parseInt(o.text)), xx.options.map(o => parseInt(o.text)));
});
test('{name.text} is the same as {name}, in every language', () => {
    const type = { ...sample, option: { en: '{value}', hi: '{value}', mr: '{value}' }, variables: { name: { pool: 'names' }, ...sample.variables },
        contexts: [{ text: { en: '{name}|{name.text}', hi: '{name}|{name.text}', mr: '{name}|{name.text}' } }] };
    const q = generate(type, { seed: 3 });
    for (const lang of ['en', 'hi', 'mr']) {
        const [a, b] = render(type, q, lang).text.split('|');
        assert.ok(a && a === b, `${a} / ${b}`);
    }
});

test('mistakes in a question type are reported', () => {
    assert.match(checkType({ ...sample, answer: 'speeed * hours' })[0], /speeed/);
    assert.match(checkType({ ...sample, conditions: ['1 == 2'] })[0], /limits are too tight/);
    assert.match(checkType({ ...sample, option: { en: 'km' } })[0], /options are the same/i);
    assert.match(checkType({ ...sample, answer: undefined })[0], /"answer" is missing/);
});

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
