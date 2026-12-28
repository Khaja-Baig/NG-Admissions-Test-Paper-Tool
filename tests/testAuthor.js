// Making question types with Claude: what must be refused, and what gets through.
// Claude itself is replaced by scripted answers.

const assert = require('assert');
const { createType, checkDraft, examplesOf, writerPrompt } = require('../engine/author');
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
    'a wrong formula': c => { c.answer = 'total - children'; },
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

    console.log(`Making question types: ${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
})();
