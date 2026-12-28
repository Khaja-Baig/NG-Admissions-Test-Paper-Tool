// The only place that calls the Claude API. Needs ANTHROPIC_API_KEY and CLAUDE_MODEL.

const Anthropic = require('@anthropic-ai/sdk');
const logger = require('./logger');

let client = null;

const isReady = () => Boolean(process.env.ANTHROPIC_API_KEY && process.env.CLAUDE_MODEL);

/** An error whose message can be shown on the screen. */
function problem(message) {
    return Object.assign(new Error(message), { fromClaude: true });
}

function explain(err) {
    if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
        return 'Claude did not accept the API key. Check ANTHROPIC_API_KEY on the server.';
    }
    if (err instanceof Anthropic.NotFoundError) return 'Claude does not know this model. Check CLAUDE_MODEL on the server.';
    if (err instanceof Anthropic.RateLimitError) return 'Claude is busy or the usage limit is reached. Try again in a few minutes.';
    if (err instanceof Anthropic.APIConnectionError) return 'The server could not reach Claude. Try again.';
    if (err instanceof Anthropic.APIError) return `Claude returned an error (${err.status}). The server log has the details, such as no credit left on the account.`;
    return 'Something went wrong while asking Claude. The server log has the details.';
}

/** @returns {Promise<string>} the text of the answer */
async function ask({ system, messages, task }) {
    client = client || new Anthropic();
    let message;
    try {
        message = await client.beta.messages.stream({
            model: process.env.CLAUDE_MODEL,
            max_tokens: 64000,
            thinking: { type: 'adaptive' },
            output_config: { effort: task === 'write' ? 'high' : 'medium' },
            cache_control: { type: 'ephemeral' },
            // Another model answers if a safety check declines a harmless request
            betas: ['server-side-fallback-2026-07-01'],
            fallbacks: 'default',
            system,
            messages
        }).finalMessage();
    } catch (err) {
        logger.error('Claude request failed: %s', err.message);
        throw problem(explain(err));
    }
    logger.info('Claude %s: %d tokens in, %d out', task, message.usage.input_tokens, message.usage.output_tokens);
    if (message.stop_reason === 'refusal') throw problem('Claude declined this request. Describe the question in another way.');
    if (message.stop_reason !== 'end_turn') throw problem('The answer from Claude was cut off. Try again with a simpler question.');
    return message.content.filter(b => b.type === 'text').map(b => b.text).join('');
}

module.exports = { ask, isReady };
