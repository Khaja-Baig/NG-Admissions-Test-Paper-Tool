// Making question types with Claude: what must be refused, and what gets through.
// Claude itself is replaced by scripted answers.

const assert = require('assert');
const { createType, createPattern, checkDraft, examplesOf, writerPrompt } = require('../engine/author');
const { findLogic, listLogics, makeType, termsOf } = require('../engine/patterns');
const { listTypes } = require('../engine/registry');
const { sharing, solve } = require('./fakeClaude');

const copy = v => JSON.parse(JSON.stringify(v));
const JOB = { request: 'Share sweets equally', concept: 'sharing', isNewConcept: true };
let passed = 0, failed = 0;
async function test(name, fn) {
    try { await fn(); passed++; } catch (err) { failed++; console.log(`❌ ${name}\n   ${err.message}`); }
}

/** Claude writing these drafts one after another. "solver" may be wrong on purpose. */
function scripted(drafts, solver = solve) {
    const calls = [];
    const ask = async ({ task, messages }) => {
        calls.push({ task, last: messages[messages.length - 1].content });
        if (task === 'solve') return solver(messages[0].content);
        const next = drafts.shift();
        return typeof next === 'string' ? next : JSON.stringify(next);
    };
    return { ask, calls };
}
const changed = edit => { const c = copy(sharing); edit(c.type, c); return c; };

const BAD = {
    'a wrong formula': c => { c.answer = 'total - children'; c.steps = { result: 'total - children' }; },
    'a text that leaves out a number': c => { c.contexts[0].text.en = 'Some laddoos are shared equally between {children} children, {total} in all but 3 are lost.\nHow many does each get?'; }
};
const REFUSED_BY_PROGRAM = {
    'no Marathi': c => { delete c.contexts[0].text.mr; },
    'Hindi with another number': c => { c.contexts[0].text.hi = c.contexts[0].text.hi.replace('{children}', '{children + 1}'); },
    'English left in Hindi': c => { c.contexts[0].text.hi = c.contexts[0].text.hi.replace('लड्डू', 'laddoo'); },
    'an unknown word': c => { c.variables.thing = { pick: ['spaceships', 'rockets'] }; c.contexts[0].text.hi += ' {thing}'; },
    'an unknown name': c => { c.answer = 'total / kids'; },
    'code instead of a formula': c => { c.answer = "process.exit()"; },
    'a reserved name': c => { c.variables.ans = { int: [1, 5] }; },
    'an impossible condition': c => { c.conditions = ['ans > 1000']; },
    'too few questions': c => { c.variables = { children: { int: [3, 4] }, each: { int: [5, 6] } }; c.difficulties = { easy: {} }; },
    'long decimals': c => { c.answer = 'total / (children + 7)'; c.conditions = []; },
    'no solving steps': c => { delete c.steps; },
    'steps that give another answer': c => { c.steps = { result: 'total - children' }; },
    'a fraction while solving': c => { c.steps = { part: 'total / (children + 1)', result: 'total / children' }; },
    'only one level': c => { c.difficulties = { easy: {} }; },
    'an unknown level': c => { c.difficulties = { extreme: {} }; },
    'contexts that are not a list': c => { c.contexts = 'text'; }
};

(async () => {
    await test('every question type in the tool passes the same checks', () => {
        for (const type of listTypes()) assert.deepStrictEqual(checkDraft(type), [], type.id);
    });
    await test('the instructions for Claude can be built', () => assert(writerPrompt().includes('"type"')));

    await test('a good draft is accepted, with id, concept and explanation set', async () => {
        const { ask, calls } = scripted([sharing]);
        const steps = [];
        const r = await createType(JOB, ask, s => steps.push(s));
        assert.match(r.type.id, /^share_equally_[a-z0-9]+$/);
        assert.strictEqual(r.type.concept, 'sharing');
        assert.strictEqual(r.type.conceptInfo.title.hi, 'बाँटना');
        assert.deepStrictEqual(calls.map(c => c.task), ['write', 'solve']);
        assert.strictEqual(steps.length, 3);
    });
    await test('the solver sees no answer', async () => {
        const { ask, calls } = scripted([sharing]);
        await createType(JOB, ask);
        assert(!/correct|answer|formula/i.test(calls[1].last));
    });
    await test('text around the JSON does not matter', async () => {
        const { ask } = scripted(['Here it is:\n```json\n' + JSON.stringify(sharing) + '\n```\nDone.']);
        assert.strictEqual((await createType(JOB, ask)).drafts, 1);
    });
    for (const [name, edit] of Object.entries(REFUSED_BY_PROGRAM)) {
        await test(`refused before it reaches the solver: ${name}`, async () => {
            const { ask, calls } = scripted([changed(edit), sharing]);
            const r = await createType(JOB, ask);
            assert.strictEqual(r.drafts, 2);
            assert.deepStrictEqual(calls.map(c => c.task), ['write', 'write', 'solve']);
            assert.match(calls[1].last, /does not work yet/);
        });
    }
    await test('refused by the solver: a wrong formula', async () => {
        const { ask, calls } = scripted([changed(BAD['a wrong formula']), sharing]);
        const r = await createType(JOB, ask);
        assert.strictEqual(r.drafts, 2);
        assert.match(calls[2].last, /your formula gives/);
    });
    await test('refused by the solver: unclear wording', async () => {
        let first = true;
        const { ask, calls } = scripted([sharing, sharing], paper => {
            const reply = JSON.parse(solve(paper));
            if (first) reply[3].problem = 'It does not say if the sweets are shared equally.';
            first = false;
            return JSON.stringify(reply);
        });
        assert.strictEqual((await createType(JOB, ask)).drafts, 2);
        assert.match(calls[2].last, /shared equally\." about/);
    });
    await test('refused: the solver skips a question or sends nonsense', async () => {
        for (const bad of [p => JSON.stringify(JSON.parse(solve(p)).slice(1)), () => '{}', () => 'All fine!']) {
            await assert.rejects(createType(JOB, scripted([sharing, sharing, sharing], bad).ask), /No question type passed/);
        }
    });
    await test('gives up after three drafts and says why', async () => {
        const bad = changed(BAD['a wrong formula']);
        await assert.rejects(createType(JOB, scripted([bad, bad, bad]).ask), /after 3 tries.*your formula gives/s);
    });
    await test('language notes reach the person', async () => {
        const { ask } = scripted([sharing], p => JSON.stringify(JSON.parse(solve(p)).map(r => ({ ...r, note: r.n === 2 ? 'say X' : '' }))));
        assert.deepStrictEqual((await createType(JOB, ask)).notes, ['Hindi: say X']);
    });
    await test('a new concept needs its explanation in every language', async () => {
        const { ask, calls } = scripted([changed((t, all) => { delete all.conceptInfo.explanation.mr; }), sharing]);
        await createType(JOB, ask);
        assert.match(calls[1].last, /conceptInfo/);
    });
    await test('a request that cannot be made stops at once', async () => {
        const { ask, calls } = scripted(['{ "cannot": "It needs a picture." }']);
        await assert.rejects(createType(JOB, ask), /It needs a picture/);
        assert.strictEqual(calls.length, 1);
    });
    await test('trouble with the Claude account stops at once', async () => {
        let calls = 0;
        const ask = async () => { calls++; throw Object.assign(new Error('no credit'), { fromClaude: true }); };
        await assert.rejects(createType(JOB, ask), /no credit/);
        assert.strictEqual(calls, 1);
    });
    await test('a change continues the same conversation', async () => {
        const first = await createType(JOB, scripted([sharing]).ask);
        const { ask, calls } = scripted([sharing]);
        const second = await createType({ ...JOB, request: 'Use mangoes', messages: first.messages }, ask);
        assert.match(calls[0].last, /asks for this change:\n\nUse mangoes/);
        assert.strictEqual(second.messages.length, 4);
    });
    await test('examples have the same right letter in every language', () => {
        for (const e of examplesOf({ ...sharing.type, id: 'x', concept: 'sharing' }, 6)) {
            assert(e.en.correctLetter === e.hi.correctLetter && e.hi.correctLetter === e.mr.correctLetter);
        }
    });

    await test('the logic reaches Claude, and a wrong answer to the sample is sent back', async () => {
        const job = { ...JOB, logic: 'Divide by the children', rightAnswer: '6 laddoos' };
        const { ask, calls } = scripted([{ ...sharing, sampleValues: { children: 4, each: 5 } }, { ...sharing, sampleValues: { children: 4, each: 6 } }]);
        assert.strictEqual((await createType(job, ask)).drafts, 2);
        assert.match(calls[0].last, /must be followed:\nDivide by the children/);
        assert.match(calls[1].last, /your formula gives "5", but the right answer is "6 laddoos"/);
    });

    // ---- A person's own pattern, without Claude ----
    await test('finds the logic of an example', () => {
        const expected = {
            '3,7,11,15': 'add 19', '50,45,40,35': 'subtract 30', '2,6,18,54': 'multiply 162', '96,48,24,12': 'divide 6',
            '9,16,25,36': 'squares 49', '1,8,27,64': 'cubes 125', '2,5,10,17': 'grow 26', '90,87,82,75': 'fall 66',
            '2,3,5,8,13': 'sum 21', '2,5,11,23': 'timesPlus 47', '3,5,9,17': 'timesMinus 33',
            '3,6,9,18,21': 'cycle 42', '5,4,10,12,20,36': 'turns 40'
        };
        for (const [terms, want] of Object.entries(expected)) {
            const [f] = findLogic(terms.split(',').map(Number));
            assert.strictEqual(f && `${f.logic.id} ${f.next}`, want, terms);
        }
        assert.deepStrictEqual(findLogic([7, 3, 9, 2, 40]), []);
        assert.deepStrictEqual(findLogic([1, 2]), []);
        assert.strictEqual(new Set(findLogic([5, 4, 10, 12, 20]).map(f => f.next)).size, 2, 'two logics fit');
    });
    await test('every logic makes questions that follow it, in three languages', () => {
        for (const l of listLogics()) {
            const { type } = createPattern({ logic: { id: l.id, ops: l.ops }, limits: l.limits, shown: l.min, level: l.level });
            for (const e of examplesOf(type, 8)) {
                const terms = e.en.question.match(/\d+/g).map(Number);
                const answer = Number(e.en.displayOptions.find(o => o.letter === e.en.correctLetter).text);
                const found = findLogic(terms).filter(f => f.next === answer);
                assert(found.length, `${l.id}: ${terms} -> ${answer}`);
                for (const f of findLogic(terms)) assert(f.next === answer || !e.en.displayOptions.some(o => Number(o.text) === f.next), `${l.id}: ${terms}`);
                assert.deepStrictEqual(e.mr.question.match(/\d+/g).map(Number), terms);
            }
        }
    });
    await test('the example itself is one of the questions its own limits allow', () => {
        for (const terms of [[2, 5, 11, 23], [90, 87, 82, 75], [3, 6, 9, 18, 21]]) {
            const [f] = findLogic(terms);
            assert.deepStrictEqual(termsOf(f.logic, f.params, terms.length), terms);
            for (const [k, v] of Object.entries(f.params)) assert(f.limits[k][0] <= v && v <= f.limits[k][1], k);
        }
    });
    await test('a logic that cannot work is refused in plain words', () => {
        const good = { logic: { id: 'add' }, limits: { start: [1, 20], n: [2, 9] }, shown: 4, level: 'easy' };
        const refused = (edit, message) => assert.throws(() => createPattern({ ...good, ...edit }), message);
        refused({ logic: { id: 'constructor' } }, /Choose a logic/);
        refused({ logic: { id: 'cycle', ops: ['+', 'x'] } }, /both steps/);
        refused({ limits: { start: [5, 1], n: [2, 9] } }, /smaller one first/);
        refused({ limits: { start: ['1', 2], n: [2, 9] } }, /two whole numbers/);
        refused({ limits: { start: [1, 1], n: [2, 3] } }, /too few/);
        refused({ shown: 2 }, /Show from 4/);
        refused({ level: 'expert' }, /level/);
        refused({ logic: { id: 'subtract' }, limits: { start: [1, 5], n: [50, 60] } }, /do not work/);
        assert(createPattern({ ...good, logic: { id: 'cubes' }, limits: { start: [1, 8] } }).notes[0].includes('8 different'));
        assert(makeType(good).steps);
    });

    console.log(`Making question types: ${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
})();
