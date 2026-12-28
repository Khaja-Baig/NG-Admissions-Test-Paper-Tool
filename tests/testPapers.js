// Tests for blueprints, sets and variations.   Run: node tests/testPapers.js

const assert = require('assert');
const { checkBlueprint, planOf, makeSets, varySet, mixSets, auditPaper, canVary, MAX_SETS } = require('../engine/papers');
const { signatureOf, solve } = require('../engine');
const { getType } = require('../engine/registry');
const schools = require('../data/schools.json');

const blueprints = Object.entries(schools).map(([id, s]) => [id, s.blueprint]);

let passed = 0, failed = 0;
function test(name, fn) {
    try { fn(); passed++; console.log(`  ✅ ${name}`); }
    catch (err) { failed++; console.log(`  ❌ ${name}\n     ${err.message}`); }
}
const signatures = questions => questions.map(q => signatureOf(getType(q.source.typeId), q.source));

for (const [school, blueprint] of blueprints) {
    test(`${school}: 26 sets, alike in structure, no question twice, every check passed`, () => {
        assert.deepStrictEqual(checkBlueprint(blueprint), []);
        for (let run = 0; run < 3; run++) {
            const sets = makeSets(blueprint, MAX_SETS);
            const plan = planOf(blueprint);
            for (const { questions } of sets) {
                assert.deepStrictEqual(questions.map(q => [q.concept, q.difficulty, q.ruleId]), plan.map(p => [p.concept, p.difficulty, p.ruleId]));
                questions.forEach(q => {
                    assert(getType(q.ruleId));
                    assert.strictEqual(new Set(q.displayOptions.map(o => o.text)).size, 4);
                    assert(canVary(JSON.parse(JSON.stringify(q))), 'survives being saved and sent back');
                });
            }
            for (const { questions } of sets) {
                const letters = questions.map(q => q.correctLetter).join('');
                assert(!/(.)\1\1/.test(letters), `the same letter three times in a row: ${letters}`);
                for (const l of 'ABCD') assert.strictEqual(letters.split(l).length - 1, questions.length / 4);
                questions.forEach(q => assert.deepStrictEqual(q.source.options[q.source.correct], solve(getType(q.ruleId), q.source.values).answer));
            }
            const all = sets.flatMap(s => signatures(s.questions));
            assert.strictEqual(new Set(all).size, all.length);
            assert.deepStrictEqual(auditPaper(sets).flat().flatMap(q => q.problems), []);
        }
    });
}

test('"any question type" spreads over the types before repeating one', () => {
    const blueprint = { 'number patterns': [{ difficulty: 'easy', count: 1 }, { difficulty: 'medium', count: 3 }] };
    const seen = new Set();
    for (let i = 0; i < 50; i++) {
        const [{ questions }] = makeSets(blueprint, 1);
        assert.deepStrictEqual(questions.map(q => q.difficulty), ['easy', 'medium', 'medium', 'medium']);
        questions.forEach(q => seen.add(q.ruleId));
    }
    assert(seen.size > 2, `only ${[...seen]}`);
});

test('the level of a row can be changed, and "any type" prefers types made for the level', () => {
    for (const difficulty of ['easy', 'medium', 'hard']) {
        const [{ questions }] = makeSets({ percentages: [{ ruleId: 'pct_not_fresh', difficulty, count: 2 }, { difficulty, count: 2 }] }, 1);
        assert(questions.every(q => q.difficulty === difficulty));
        questions.slice(2).forEach(q => assert.strictEqual(Object.keys(getType(q.ruleId).difficulties)[0], difficulty));
    }
});

test('a type with few questions still gives full sets', () => {
    const blueprint = { 'number patterns': [{ ruleId: 'perfect_squares', difficulty: 'medium', count: 6 }] };
    const sets = makeSets(blueprint, 10);
    for (const { questions } of sets) assert.strictEqual(new Set(signatures(questions)).size, 6);
});

for (const [school, blueprint] of blueprints) {
    test(`${school}: a mix keeps the structure and takes evenly from every set`, () => {
        for (const count of [2, 3, 4, 7]) {
            const sets = makeSets(blueprint, count).map(s => s.questions);
            const mixes = [];
            for (let n = 0; n < Math.min(count, 4); n++) {
                const { questions, from } = mixSets(sets, mixes);
                questions.forEach((q, i) => {
                    assert.strictEqual(q.question, sets[from[i]][i].question);
                    assert.strictEqual(q.ruleId, sets[0][i].ruleId);
                });
                const share = sets.map((_, s) => from.filter(x => x === s).length);
                assert(Math.max(...share) - Math.min(...share) <= 1, `uneven: ${share}`);
                assert.strictEqual(new Set(signatures(questions)).size, questions.length);
                for (const m of mixes) {
                    const same = m.filter((q, i) => q.question === questions[i].question).length;
                    assert(same < questions.length * 0.7, `${same} of ${questions.length} shared with another mix (${count} sets)`);
                }
                mixes.push(questions);
            }
            const paper = [...sets.map(questions => ({ questions })), ...mixes.map(questions => ({ questions, mix: true }))];
            assert.deepStrictEqual(auditPaper(paper).flat().flatMap(q => q.problems), []);
        }
    });
}

test('the check of a paper finds what is wrong', () => {
    const copy = v => JSON.parse(JSON.stringify(v));
    const sets = makeSets(schools.SOB.blueprint, 2);
    const problems = edit => { const s = copy(sets); edit(s); return auditPaper(s).flat().flatMap(q => q.problems).join(); };
    assert.strictEqual(problems(() => {}), '');
    assert.match(problems(s => { s[1].questions[3] = s[0].questions[3]; }), /The same question as Q4 in Set A/);
    assert.strictEqual(problems(s => { s[1].questions[3] = s[0].questions[3]; s[1].mix = true; }), '');
    assert.match(problems(s => { s[1].questions[3] = s[1].questions[2]; }), /as Q3 in this set/);
    assert.match(problems(s => { const q = s[0].questions[0].source; q.correct = (q.correct + 1) % 4; }), /not the right one/);
    assert.match(problems(s => { const q = s[0].questions[0].source; q.options[(q.correct + 1) % 4] = q.options[q.correct]; }), /options are the same/);
    // 1230 at 5% is 61.5 a year, although two years give a whole number
    const amount = s => s[0].questions.find(q => q.ruleId === 'si_find_amount').source;
    assert.match(problems(s => { const q = amount(s); Object.assign(q.values, { principal: 1230, rate: 5, time: 2 }); q.options[q.correct] = { value: 1353 }; }), /fraction or decimal/);
});

test('a pattern never offers the answer of a second logic', () => {
    // 4, 12 in 5, 4, 10, 12, 20 may go on with 36 (times 3) or 20 (add 8)
    const blueprint = { 'number patterns': [{ ruleId: 'alternating_multiplier', difficulty: 'hard', count: 20 }] };
    for (let i = 0; i < 5; i++) assert.deepStrictEqual(auditPaper(makeSets(blueprint, 3)).flat().flatMap(q => q.problems), []);
});

test('bad blueprints are explained', () => {
    const bad = slot => checkBlueprint({ 'number patterns': [slot] }).join();
    assert.match(bad({ difficulty: 'easy', count: 0 }), /from 1 to/);
    assert.match(bad({ difficulty: 'nope' }), /no nope question type/);
    assert.match(bad({ difficulty: 'easy', ruleId: 'nope' }), /unknown/);
    assert.match(bad({}), /needs a difficulty/);
    for (const list of [null, 'x', { slots: [] }, [null]]) assert.match(checkBlueprint({ percentages: list }).join(), /needs a list/);
    assert.match(checkBlueprint({ history: [{ difficulty: 'easy' }] }).join(), /question type yet/);
    assert.match(checkBlueprint({ 'number patterns': [{ difficulty: 'easy', count: 40 }, { difficulty: 'medium', count: 40 }] }).join(), /60 questions at most/);
});

test('variation of a hand-picked list keeps its order', () => {
    const [{ questions }] = makeSets(schools.SOP.blueprint, 1);
    const picked = [questions[9], questions[2], questions[9]];
    assert.deepStrictEqual(varySet(picked).map(q => q.ruleId), picked.map(q => q.ruleId));
});

console.log(`\nPapers: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
