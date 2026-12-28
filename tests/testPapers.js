// Tests for blueprints, sets and variations.   Run: npm run test:papers

const assert = require('assert');
const { checkBlueprint, planOf, makeSets, varySet, canVary } = require('../engine/papers');
const { signatureOf, solve } = require('../engine');
const { getType } = require('../engine/registry');
const { schoolRuleMap } = require('../data/schoolConfigs.json');

let passed = 0, failed = 0;
function test(name, fn) {
    try { fn(); passed++; console.log(`  ✅ ${name}`); }
    catch (err) { failed++; console.log(`  ❌ ${name}\n     ${err.message}`); }
}
const signatures = questions => questions.map(q => signatureOf(q.source));

for (const [school, blueprint] of Object.entries(schoolRuleMap)) {
    test(`${school}: 10 sets, alike in structure, no question twice`, () => {
        assert.deepStrictEqual(checkBlueprint(blueprint), []);
        for (let run = 0; run < 10; run++) {
            const sets = makeSets(blueprint, 10);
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
        }
    });
}

test('"any question type" spreads over the types before repeating one', () => {
    const blueprint = { 'number patterns': { slots: [{ difficulty: 'easy', count: 1 }, { difficulty: 'medium', count: 3 }] } };
    const seen = new Set();
    for (let i = 0; i < 50; i++) {
        const [{ questions }] = makeSets(blueprint, 1);
        assert.deepStrictEqual(questions.map(q => q.difficulty), ['easy', 'medium', 'medium', 'medium']);
        questions.forEach(q => seen.add(q.ruleId));
    }
    assert(seen.size > 2, `only ${[...seen]}`);
});

test('a type with few questions still gives full sets', () => {
    const blueprint = { 'number patterns': { slots: [{ ruleId: 'perfect_squares', difficulty: 'medium', count: 6 }] } };
    const sets = makeSets(blueprint, 10);
    for (const { questions } of sets) assert.strictEqual(new Set(signatures(questions)).size, 6);
});

test('bad blueprints are explained', () => {
    const bad = slot => checkBlueprint({ 'number patterns': { slots: [slot] } }).join();
    assert.match(bad({ difficulty: 'easy', count: 0 }), /from 1 to/);
    assert.match(bad({ difficulty: 'nope' }), /no nope question type/);
    assert.match(bad({ difficulty: 'easy', ruleId: 'nope' }), /unknown/);
    assert.match(bad({}), /needs a difficulty/);
    assert.match(checkBlueprint({ history: { slots: [{ difficulty: 'easy' }] } }).join(), /question type yet/);
    assert.match(checkBlueprint({ 'number patterns': { slots: [{ difficulty: 'easy', count: 40 }, { difficulty: 'medium', count: 40 }] } }).join(), /60 questions at most/);
});

test('variation of a hand-picked list keeps its order', () => {
    const [{ questions }] = makeSets(schoolRuleMap.SOP, 1);
    const picked = [questions[9], questions[2], questions[9]];
    assert.deepStrictEqual(varySet(picked).map(q => q.ruleId), picked.map(q => q.ruleId));
});

console.log(`\nPapers: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
