// Keys of every company, and what the tool does when one is used up, expired or too slow.
// The companies are the stand-ins of fakeAI.js; server/ai.js is the real one.

const { calls } = require('./fakeAI');
const { run } = require('./http');
process.env.LOG_LEVEL = 'error';
const { check, connect, mayUsePaid, paidKey } = require('../server/ai');

const KEYS = {
    gemini: ['AIza-key-123456', 'gemini-flash-latest'], claude: ['sk-ant-key-123456', 'claude-opus-10'],
    openai: ['sk-proj-key-123456', 'gpt-6.2-sol'], groq: ['gsk_key-123456', 'openai/gpt-oss-120b'],
    openrouter: ['sk-or-v1-key-123456', 'openrouter/free'], xai: ['xai-key-123456', 'grok-5'],
    deepseek: ['sk-key-123456', 'deepseek-chat'], mistral: ['abcdefkey-123456', 'mistral-large-latest']
};
const NOT_RECOGNISED = ['deepseek', 'mistral'];
const question = { task: 'solve', system: 'You check', messages: [{ role: 'user', content: 'Question 1\n12 for 4\nA) 3\nB) 4' }] };
const failure = promise => promise.then(() => null, err => err);

run('AI keys', async t => {
    for (const [company, [key, best]] of Object.entries(KEYS)) {
        const given = word => ({ key: word ? key.replace('123456', `${word}-${company}`) : key, ...(NOT_RECOGNISED.includes(company) ? { company } : {}) });
        const found = await check(given());
        t(`${company}: recognised, with its best model`, found.company === company && found.model === best && found.models[0] === best);
        t(`${company}: only models that write text`, !/embed|whisper|image|2026-11|haiku|paid-model/.test(found.models.join()));
        t(`${company}: answers`, JSON.parse(await connect({ ...given(), model: found.model })(question))[0].letter === 'A');
        t(`${company}: finds a model by itself`, JSON.parse(await connect(given())(question))[0].letter === 'A' && calls.at(-1).model === best);

        for (const [word, kind, says] of [['used', 'used', /exhausted.*Please change it/], ['expired', 'invalid', /wrong or expired.*Please change it/]]) {
            const errors = [await failure(check(given(word))), await failure(connect(given(word))(question))];
            t(`${company}: a key that is ${word}`, errors.every(e => e && e.kind === kind && says.test(e.message) && !e.message.includes(word + '-')));
        }
        t(`${company}: too fast, then it waits and goes on`, Boolean(await connect(given('minute'))(question)));
        t(`${company}: a slow company does not refuse a good key`, (await check(given('slow'))).company === company);
        t(`${company}: a slow company is not a key that is used up`, (await failure(connect(given('slow'))(question))).kind === 'busy');
        t(`${company}: too little text at a time`, (await failure(connect(given('small'))(question))).kind === 'small');
    }
    for (const [key, next] of [['AIza-onemodel-1', 'gemini-10-flash'], ['gsk_onemodel-1', 'llama-3.3-70b-versatile']]) {
        t(`${key}: starts with the next model`, (await check({ key })).model === next);
        t(`${key}: goes on with the next model`, Boolean(await connect({ key, model: key.startsWith('g') ? 'openai/gpt-oss-120b' : 'gemini-flash-latest' })(question)) && calls.at(-1).model === next);
    }
    t('a key goes only to its own company', calls.every(c => !c.key.startsWith('AIza') || c.host.startsWith('generative')) && calls.every(c => !c.key.startsWith('gsk_') || c.host === 'api.groq.com'));

    t('the paid key: only the owner', mayUsePaid({ email: 'owner@Example.org' }) && !mayUsePaid({ email: 'other@example.org' }) && !mayUsePaid({}));
    t('the paid key answers', JSON.parse(await connect(paidKey())(question))[0].letter === 'A' && calls.at(-1).model === 'claude-paid');
});
