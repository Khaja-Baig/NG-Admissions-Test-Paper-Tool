// The only place that talks to an AI. There are two kinds of keys:
//   - a person's own key, from any company in aiCompanies.js. It comes with each request
//     from their browser, is used for that request, and is never saved or logged.
//   - the paid Claude key on the server (ANTHROPIC_API_KEY and CLAUDE_MODEL). Only the
//     people in AI_OWNER_EMAILS use it.

const Anthropic = require('@anthropic-ai/sdk');
const logger = require('./logger');
const { COMPANIES, companyOf, rankModels, choicesOf } = require('./aiCompanies');

const ANSWER_MS = 280 * 1000;
const CHECK_MS = 45 * 1000;
const LONGEST_WAIT_MS = 65 * 1000;

const OWNERS = (process.env.AI_OWNER_EMAILS || '').toLowerCase().split(',').map(e => e.trim()).filter(Boolean);

/** May this login use the paid key on the server? */
const mayUsePaid = user => Boolean(process.env.ANTHROPIC_API_KEY && process.env.CLAUDE_MODEL && OWNERS.includes((user.email || '').toLowerCase()));

// ---- What can go wrong, in words for the screen ----
// "kind" tells the browser what to do: with "used" and "invalid" the key has to be changed

const MESSAGES = {
    used: name => `The ${name} API key is exhausted: its free limit or credit is used up. Please change it.`,
    invalid: name => `${name} does not accept this API key: it is wrong or expired. Please change it.`,
    model: name => `${name} does not offer this model to your key. Choose another model.`,
    small: name => `The plan of this ${name} key allows too little text at a time. Use a key of another company, such as Google Gemini.`,
    busy: name => `${name} is busy, or gets too many requests from this key. Try again in a few minutes, or use another key.`,
    away: name => `${name} could not be reached. Try again.`,
    declined: name => `${name} declined this request. Describe the question in another way.`,
    cut: name => `The answer from ${name} was cut off. Try a simpler question or another model.`,
    other: name => `${name} returned an error. Try again, or choose another model or key.`,
    company: () => 'The tool does not recognise this key. Choose the company it comes from.'
};

const problem = (kind, company, more = {}) =>
    Object.assign(new Error(MESSAGES[kind](company ? COMPANIES[company].name : '')), { fromAi: true, kind, ...more });

/** What an answer that is not OK means. Companies say it in different ways. */
function kindOf(status, text) {
    if (status === 401 || /api[ _-]?key[^.]{0,30}(not valid|invalid|expired|incorrect|leaked)|(invalid|incorrect|expired|valid)[ _]api[ _-]?key|API_KEY_INVALID/i.test(text)) return 'invalid';
    const aDay = /per[ _-]?day|daily|limit: 0(?![\d.])/i.test(text);
    if (status === 429 && !aDay && /per[ _-]?minute|\([TR]PM\)/i.test(text)) return 'busy';
    if (status === 402 || (status < 500 && (aDay || /insufficient[ _](quota|balance|credit)|credit balance|exceeded your current quota|spending limit|billing_error/i.test(text)))) return 'used';
    if (status === 413 || /context[ _]length|too large|too many tokens/i.test(text)) return 'small';
    if (status === 404 || /model[^.]{0,60}(not found|not exist|not supported|decommissioned)/i.test(text)) return 'model';
    if (status === 403) return 'invalid';
    if (status === 429 || status >= 500) return 'busy';
    return 'other';
}

/** An error for the screen; the details go to the log, without the key. */
function explain(company, key, status, text, wait) {
    const kind = kindOf(status, text);
    logger.warn('%s answered %d (%s): %s', COMPANIES[company].name, status, kind, text.replaceAll(key, '[key]').replace(/\s+/g, ' ').slice(0, 400));
    return problem(kind, company, { wait });
}

// ---- Asking a company ----
// Each has models(key) → [id] and answer({ key, model, system, messages, task, ms }) → text

async function getJson(company, key, path, body, ms) {
    const google = company === 'gemini';
    let res;
    let text;
    try {
        res = await fetch(COMPANIES[company].base + path, {
            method: body ? 'POST' : 'GET',
            headers: { 'Content-Type': 'application/json', ...(google ? { 'x-goog-api-key': key } : { Authorization: `Bearer ${key}` }) },
            body: body && JSON.stringify(body),
            signal: AbortSignal.timeout(ms)
        });
        text = await res.text();
    } catch (err) {
        logger.warn('%s could not be reached: %s', COMPANIES[company].name, err.message);
        throw problem('away', company);
    }
    if (!res.ok) {
        const seconds = parseFloat(res.headers.get('retry-after') || (text.match(/"retryDelay":\s*"([\d.]+)s"/) || [])[1]);
        throw explain(company, key, res.status, text, seconds * 1000);
    }
    try {
        return JSON.parse(text);
    } catch {
        throw problem('other', company);
    }
}

const gemini = {
    async models(key) {
        const { models = [] } = await getJson('gemini', key, '/models?pageSize=1000', null, CHECK_MS);
        return models.filter(m => (m.supportedGenerationMethods || []).includes('generateContent')).map(m => m.name.replace('models/', ''));
    },
    async answer({ key, model, system, messages, ms }) {
        const data = await getJson('gemini', key, `/models/${encodeURIComponent(model)}:generateContent`, {
            systemInstruction: { parts: [{ text: system }] },
            contents: messages.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }))
        }, ms);
        const [candidate] = data.candidates || [];
        if (!candidate) throw problem('declined', 'gemini');
        if (candidate.finishReason === 'MAX_TOKENS') throw problem('cut', 'gemini');
        const text = ((candidate.content || {}).parts || []).filter(p => !p.thought).map(p => p.text || '').join('');
        if (!text) throw problem(candidate.finishReason === 'STOP' ? 'other' : 'declined', 'gemini');
        return text;
    }
};

/** OpenAI's way of asking, which most other companies copied. */
const likeOpenAI = company => ({
    async models(key) {
        const { data = [] } = await getJson(company, key, '/models', null, CHECK_MS);
        return data.map(m => m.id);
    },
    async answer({ key, model, system, messages, ms }) {
        const data = await getJson(company, key, '/chat/completions', { model, messages: [{ role: 'system', content: system }, ...messages] }, ms);
        // OpenRouter can answer 200 with an error inside
        if (data.error) throw explain(company, key, Number(data.error.code) || 500, JSON.stringify(data.error));
        const [choice] = data.choices || [];
        if (!choice) throw problem('other', company);
        if (choice.finish_reason === 'length') throw problem('cut', company);
        if (choice.finish_reason === 'content_filter' || choice.message.refusal) throw problem('declined', company);
        const text = (choice.message.content || '').replace(/<think>[\s\S]*?<\/think>/g, '');
        if (!text.trim()) throw problem('other', company);
        return text;
    }
});

const claude = {
    async call(key, action) {
        try {
            return await action(new Anthropic({ apiKey: key, authToken: null, maxRetries: 0 }));
        } catch (err) {
            if (err.fromAi) throw err;
            if (err instanceof Anthropic.APIError && err.status) {
                throw explain('claude', key, err.status, err.message, parseFloat(err.headers && err.headers.get('retry-after')) * 1000);
            }
            logger.warn('Claude could not be reached: %s', err.message);
            throw problem('away', 'claude');
        }
    },
    models: key => claude.call(key, async client => {
        const ids = [];
        // Newest first. The requests below need adaptive thinking and effort.
        for await (const m of client.models.list({}, { timeout: CHECK_MS })) {
            const can = m.capabilities;
            if (!can || (can.effort.supported && can.thinking.types.adaptive.supported)) ids.push(m.id);
        }
        return ids;
    }),
    answer: ({ key, model, system, messages, task, ms }) => claude.call(key, async client => {
        const message = await client.beta.messages.stream({
            model,
            max_tokens: 64000,
            thinking: { type: 'adaptive' },
            output_config: { effort: { write: 'high', solve: 'medium' }[task] || 'low' },
            cache_control: { type: 'ephemeral' },
            // Another model answers if a safety check declines a harmless request
            betas: ['server-side-fallback-2026-07-01'],
            fallbacks: 'default',
            system,
            messages
        }, { timeout: ms }).finalMessage();
        if (message.stop_reason === 'refusal') throw problem('declined', 'claude');
        if (message.stop_reason !== 'end_turn') throw problem('cut', 'claude');
        return message.content.filter(b => b.type === 'text').map(b => b.text).join('');
    })
};

const talkTo = company => ({ gemini, claude }[company] || likeOpenAI(company));

// ---- What the rest of the server uses ----

/** A key that comes from a browser: { key, company?, model? } */
function readKey({ key, company, model } = {}) {
    if (typeof key !== 'string' || !/^[\x21-\x7e]{10,500}$/.test(key)) throw problem('invalid', null, { message: 'This does not look like an API key. Copy the whole key and paste it again.' });
    if (company !== undefined && !Object.hasOwn(COMPANIES, company)) throw problem('company');
    if (model !== undefined && (typeof model !== 'string' || !/^[\w.:/@-]{1,120}$/.test(model))) throw problem('model', company || 'gemini');
    const from = company || companyOf(key);
    if (!from) throw problem('company');
    return { key, company: from, model };
}

/** Tries a new key with one very small question. @returns what the browser keeps besides the key */
async function check(given) {
    const { key, company, model } = readKey(given);
    const { name } = COMPANIES[company];
    const all = await talkTo(company).models(key);
    const models = rankModels(company, all).slice(0, 60);
    const choices = model ? [model] : choicesOf(company, all);
    if (!choices.length) throw problem('model', company);
    let first;
    for (const choice of choices) {
        try {
            await talkTo(company).answer({ key, model: choice, system: 'Answer in one word.', messages: [{ role: 'user', content: 'Reply with OK.' }], task: 'check', ms: CHECK_MS });
            return { company, name, model: choice, models };
        } catch (err) {
            // The key is right, only the company is slow now
            if (err.kind === 'busy') return { company, name, model: choice, models };
            if (!['used', 'model'].includes(err.kind)) throw err;
            first = first || err;
        }
    }
    throw first;
}

const wait = ms => new Promise(done => setTimeout(done, ms));

/**
 * @param {object} given  { key, company?, model? } of a person
 * @returns {Function}    ask({ system, messages, task }) → the text of the answer
 */
function connect(given) {
    const { key, company, model } = readKey(given);
    let now = model;
    let left = null; // other models, for when the limit of this one is reached

    async function patiently(question) {
        for (let tries = 1; ; tries++) {
            try {
                return await talkTo(company).answer({ ...question, key, model: now, ms: ANSWER_MS });
            } catch (err) {
                if (!['busy', 'away'].includes(err.kind) || tries === 3 || err.wait > LONGEST_WAIT_MS) throw err;
                await wait(err.wait >= 0 ? err.wait + 200 : tries * 8000);
            }
        }
    }

    return async question => {
        if (!now) [now] = choicesOf(company, await talkTo(company).models(key));
        if (!now) throw problem('model', company);
        for (;;) {
            try {
                return await patiently(question);
            } catch (err) {
                if (err.kind !== 'used' || !COMPANIES[company].limitPerModel) throw err;
                left = left || choicesOf(company, await talkTo(company).models(key)).filter(id => id !== now);
                if (!left.length) throw err;
                now = left.shift();
                logger.info('%s: the limit of a model is reached, going on with %s', COMPANIES[company].name, now);
            }
        }
    };
}

const paidKey = () => ({ key: process.env.ANTHROPIC_API_KEY, company: 'claude', model: process.env.CLAUDE_MODEL });

module.exports = { mayUsePaid, paidKey, check, connect };
