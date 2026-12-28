// Stands in for the AI companies, so the tests need no key and cost nothing:
//   node -r ./tests/fakeFirebase.js -r ./tests/fakeAI.js server/index.js
// It "writes" one question type about sharing sweets, and solves its questions.
// Only the network is replaced: server/ai.js sends its real requests and gets answers in
// the form of each company. The words in a key say what happens with it: used, expired,
// minute (too fast, once), onemodel (the limit of the best model is reached), small, slow.

const sharing = {
    type: {
        name: 'Share Equally',
        description: 'Sweets are shared equally between children. Find how many each child gets.',
        difficulties: { easy: {}, medium: { each: { int: [11, 40] } }, hard: { each: { int: [41, 90] } } },
        variables: { children: { int: [3, 20] }, each: { int: [2, 15] } },
        derive: { total: 'children * each' },
        conditions: ['ans != children'],
        answer: 'total / children',
        steps: { result: 'total / children' },
        mistakes: [
            { why: 'Subtracts instead of dividing', is: 'total - children' },
            { why: 'Gives the number of children', is: 'children' },
            { why: 'Forgets one child', is: 'round(total / (children - 1))' },
            { why: 'Counts one child too many', is: 'round(total / (children + 1))' },
            { why: 'Shares only half of them', is: 'round(ans / 2)' },
            { why: 'Gives each child double', is: 'ans * 2' },
            { why: 'A small slip while dividing', slip: true, is: 'ans + 1' },
            { why: 'A small slip while dividing', slip: true, is: 'ans - 1' }
        ],
        contexts: [{ text: {
            en: '{total} laddoos are shared equally between {children} children.\nHow many laddoos does each child get?',
            hi: '{total} लड्डू {children} बच्चों में बराबर बाँटे जाते हैं।\nहर बच्चे को कितने लड्डू मिलते हैं?',
            mr: '{total} लाडू {children} मुलांमध्ये समान वाटले.\nप्रत्येक मुलाला किती लाडू मिळतील?'
        } }],
        option: { en: '{value}', hi: '{value}', mr: '{value}' }
    },
    conceptInfo: {
        title: { en: 'Sharing', hi: 'बाँटना', mr: 'वाटणी' },
        explanation: { en: ['Sharing equally means dividing.'], hi: ['बराबर बाँटने का मतलब है भाग देना।'], mr: ['समान वाटणी म्हणजे भागाकार.'] }
    }
};

/** Solves "total shared between children" from the words of the questions. */
function solve(paper) {
    return JSON.stringify(paper.split(/Question \d+\n/).slice(1).map((q, i) => {
        const [total, children] = q.match(/\d+/g).map(Number);
        const option = q.split('\n').find(l => /^[A-D]\) /.test(l) && Number(l.slice(3)) === total / children);
        return { n: i + 1, letter: option ? option[0] : '', problem: '', note: '' };
    }));
}

/** What the AI says, from the words of the last message. */
function reply(system, last) {
    if (system.startsWith('You check')) return solve(last);
    if (last === 'Reply with OK.') return 'OK';
    if (last.includes('impossible')) return '{ "cannot": "It needs a picture." }';
    return JSON.stringify({ ...sharing, sampleValues: { children: 4, each: 6 } });
}

// ---- The network ----

const calls = []; // { host, path, key, model }, for the tests
const tooFast = new Set();

const MODELS = {
    'generativelanguage.googleapis.com': ['gemini-4-helium', 'gemini-9.1-flash', 'gemini-10-flash', 'gemini-10-flash-image', 'gemini-flash-lite-latest', 'gemini-flash-latest', 'gemini-embedding-001'],
    'api.openai.com': ['whisper-1', 'gpt-5.6-sol', 'gpt-6-luna', 'gpt-6.2-sol', 'gpt-6.2-sol-2026-11-01', 'gpt-6-astra', 'gpt-image-2'],
    'api.groq.com': ['whisper-large-v3', 'llama-3.3-70b-versatile', 'openai/gpt-oss-120b', 'openai/gpt-oss-20b'],
    'openrouter.ai': ['big/paid-model', 'some/model:free', 'openrouter/free'],
    'api.x.ai': ['grok-4', 'grok-5', 'grok-imagine-image'],
    'api.deepseek.com': ['deepseek-reasoner', 'deepseek-chat'],
    'api.mistral.ai': ['mistral-embed', 'mistral-small-latest', 'mistral-large-latest'],
    'api.anthropic.com': ['claude-sonnet-10', 'claude-opus-10', 'claude-opus-9-1', 'claude-haiku-9']
};

const openAIError = (message, code) => ({ error: { message, type: code, code } });
const google = (code, status, message, details = []) => ({ error: { code, status, message, details } });
const quota = (quotaId, value, seconds) => google(429, 'RESOURCE_EXHAUSTED',
    `You exceeded your current quota, please check your plan and billing details.\n* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: ${value}\nPlease retry in ${seconds}s.`,
    [{ '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId }] }, { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: `${seconds}s` }]);

/** [status, body, headers] for the trouble of a key, or null. */
function trouble(host, key, model, listing) {
    const kind = (key.match(/expired|used|minute|onemodel|small|slow/) || [])[0];
    const isGoogle = host.startsWith('generative');
    if (kind === 'expired' && host !== 'openrouter.ai') {
        // The answer of Google to a wrong key, seen on 28 December 2026
        if (isGoogle) return [400, google(400, 'INVALID_ARGUMENT', 'API key not valid. Please pass a valid API key.', [{ reason: 'API_KEY_INVALID' }])];
        if (host === 'api.anthropic.com') return [401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }];
        return [401, openAIError(`Incorrect API key provided: ${key}.`, 'invalid_api_key')];
    }
    if (listing) return null; // OpenRouter lists its models for any key
    if (kind === 'expired') return [401, { error: { message: 'User not found.', code: 401 } }];
    if (kind === 'used') {
        if (isGoogle) return [429, quota('GenerateRequestsPerDayPerProjectPerModel-FreeTier', 20, 0.01)];
        if (host === 'api.anthropic.com') return [400, { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' } }];
        if (host === 'openrouter.ai') return [429, { error: { message: 'Rate limit exceeded: free-models-per-day', code: 429 } }];
        if (host === 'api.groq.com') return [429, openAIError('Rate limit reached for model on tokens per day (TPD): Limit 200000', 'rate_limit_exceeded')];
        if (host === 'api.deepseek.com') return [402, openAIError('Insufficient Balance', 'invalid_request_error')];
        return [429, openAIError('You exceeded your current quota, please check your plan and billing details.', 'insufficient_quota')];
    }
    if (kind === 'onemodel' && ['gemini-flash-latest', 'openai/gpt-oss-120b'].includes(model)) {
        return isGoogle ? [429, quota('GenerateRequestsPerDayPerProjectPerModel-FreeTier', 0, 0.01)] : [429, openAIError('Rate limit reached on requests per day (RPD)', 'rate_limit_exceeded')];
    }
    if (kind === 'minute' && !tooFast.has(key)) {
        tooFast.add(key);
        return isGoogle ? [429, quota('GenerateRequestsPerMinutePerProjectPerModel-FreeTier', 5, 0.01)]
            : [429, openAIError('Rate limit reached on tokens per minute (TPM)', 'rate_limit_exceeded'), { 'retry-after': '0.01' }];
    }
    if (kind === 'small') return [413, openAIError('Request too large for model on tokens per minute (TPM): Limit 8000, Requested 9000', 'rate_limit_exceeded')];
    if (kind === 'slow') return [503, isGoogle ? google(503, 'UNAVAILABLE', 'The model is overloaded.') : openAIError('Overloaded', 'overloaded'), { 'retry-after': '0.01' }];
    return null;
}

/** The answer of Claude, in the pieces that it streams. */
function streamed(text, model) {
    const events = [
        { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model, content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } },
        { type: 'message_stop' }
    ];
    return new Response(events.map(e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });
}

async function company(url, init) {
    const { hostname: host, pathname: path } = new URL(url);
    const headers = new Headers(init.headers);
    const key = headers.get('x-goog-api-key') || headers.get('x-api-key') || (headers.get('authorization') || '').replace('Bearer ', '');
    const body = init.body ? JSON.parse(init.body) : null;
    const model = body && (body.model || path.match(/models\/(.+):generateContent/)[1]);
    calls.push({ host, path, key, model });
    await new Promise(r => setTimeout(r, 20));
    const json = (status, data, more) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', ...more } });
    const bad = trouble(host, key, model, !body);
    if (bad) return json(...bad);

    const isGoogle = host.startsWith('generative');
    if (!body) {
        if (isGoogle) return json(200, { models: MODELS[host].map(m => ({ name: `models/${m}`, supportedGenerationMethods: [m.includes('embedding') ? 'embedContent' : 'generateContent'] })) });
        const can = yes => ({ effort: { supported: yes }, thinking: { types: { adaptive: { supported: yes } } } });
        return json(200, { data: MODELS[host].map(id => ({ id, capabilities: can(!id.includes('haiku')) })), has_more: false });
    }
    if (isGoogle) {
        const text = reply(body.systemInstruction.parts[0].text, body.contents.at(-1).parts[0].text);
        return json(200, { candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ text: 'thinking', thought: true }, { text }] } }] });
    }
    if (host === 'api.anthropic.com') return streamed(reply(body.system, body.messages.at(-1).content), model);
    const [first] = body.messages;
    const text = reply(first.content, body.messages.at(-1).content);
    return json(200, { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: `<think>{ hmm }</think>${text}` } }] });
}

const realFetch = globalThis.fetch;
globalThis.fetch = (url, init = {}) => (Object.hasOwn(MODELS, new URL(url.url || url).hostname) ? company(url.url || url, init) : realFetch(url, init));

// The paid key, for the login "test" of fakeFirebase.js
process.env.ANTHROPIC_API_KEY = 'sk-ant-paid-key-on-the-server';
process.env.CLAUDE_MODEL = 'claude-paid';
process.env.AI_OWNER_EMAILS = 'Owner@example.org';

module.exports = { sharing, solve, calls };
