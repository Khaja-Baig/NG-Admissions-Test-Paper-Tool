// The companies whose API keys the tool understands. Model names change often, so the
// tool asks the company which models a key may use, and takes the first that fits "prefer".

// Not for writing text, or a dated copy of another model
const NOT_FOR_TEXT = /embed|image|audio|tts|whisper|transcri|speech|guard|moderat|realtime|live|ocr|rerank|dall-e|sora|robotics|computer|codex|search|\d{4}-\d{2}-\d{2}/i;

const COMPANIES = {
    gemini: {
        name: 'Google Gemini', key: /^(AIza|AQ\.)/, base: 'https://generativelanguage.googleapis.com/v1beta',
        prefer: [/^gemini-flash-latest$/, /^gemini-[\d.]+-flash$/, /^gemini-flash-lite-latest$/, /^gemini-[\d.]+-flash-lite$/, /^gemini/],
        limitPerModel: true
    },
    claude: { name: 'Claude', key: /^sk-ant-/, prefer: [/opus/, /sonnet/] },
    openrouter: {
        name: 'OpenRouter', key: /^sk-or-/, base: 'https://openrouter.ai/api/v1',
        prefer: [/^openrouter\/free$/, /:free$/], only: /^openrouter\/free$|:free$/
    },
    groq: {
        name: 'Groq', key: /^gsk_/, base: 'https://api.groq.com/openai/v1',
        prefer: [/gpt-oss-120b/, /70b|versatile/], limitPerModel: true
    },
    xai: { name: 'Grok (xAI)', key: /^xai-/, base: 'https://api.x.ai/v1', prefer: [/^grok-[\d.-]+$/, /^grok/] },
    // DeepSeek keys start the same way: the person can say so when OpenAI does not know the key
    openai: { name: 'ChatGPT (OpenAI)', key: /^sk-/, base: 'https://api.openai.com/v1', prefer: [/^gpt-[\d.]+-sol$/, /^gpt-[\d.]+$/, /^gpt/] },
    deepseek: { name: 'DeepSeek', base: 'https://api.deepseek.com', prefer: [/chat/] },
    mistral: { name: 'Mistral', base: 'https://api.mistral.ai/v1', prefer: [/^mistral-large-latest$/, /^mistral-medium-latest$/] }
};

/** @returns {string|undefined} the company of a key, by how the key starts */
const companyOf = key => Object.keys(COMPANIES).find(id => COMPANIES[id].key && COMPANIES[id].key.test(key));

/** The models that can write questions, the best choice first. Of the same kind, the newest version first. */
function rankModels(company, models) {
    const { prefer, only = /./ } = COMPANIES[company];
    const place = id => { const at = prefer.findIndex(p => p.test(id)); return at < 0 ? prefer.length : at; };
    return models.filter(id => only.test(id) && !NOT_FOR_TEXT.test(id))
        .sort((a, b) => place(a) - place(b) || b.localeCompare(a, 'en', { numeric: true }));
}

/** The first model of each preferred kind: what to try when the limit of one is reached. */
function choicesOf(company, models) {
    const ranked = rankModels(company, models);
    const first = COMPANIES[company].prefer.map(p => ranked.find(id => p.test(id)));
    return [...new Set([...first, ranked[0]])].filter(Boolean).slice(0, 4);
}

module.exports = { COMPANIES, companyOf, rankModels, choicesOf };
