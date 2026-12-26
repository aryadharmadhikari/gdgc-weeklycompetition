// automation/llm.mjs
// Calls one fixed AI model on Groq or OpenRouter. There is no fallback model on purpose:
// models mark differently, so a switch halfway through would be unfair to some students.

import { SubmissionError, buildEvaluationMessages, readEvaluation } from './prompt.mjs';

const DEFAULT_GROQ_MODEL = 'openai/gpt-oss-120b';
const MAX_REPLY_TOKENS = 4000;
const MAX_RETRY_WAIT_MS = 60_000;
// The AI service rejected this request, for example because the answers are too long.
const REJECTED_REQUEST_STATUSES = [400, 413, 422];

/** Pick the provider and the single model to grade with. */
export function selectModel(env = process.env) {
    const preferred = (env.AI_PROVIDER || 'auto').trim().toLowerCase();
    const groqKey = env.GROQ_API_KEY?.trim();
    const openrouterKey = env.OPENROUTER_API_KEY?.trim();
    const openrouterModel = env.OPENROUTER_MODEL?.trim();

    if (groqKey && preferred !== 'openrouter') {
        return {
            provider: 'groq',
            url: 'https://api.groq.com/openai/v1/chat/completions',
            apiKey: groqKey,
            model: env.GROQ_MODEL?.trim() || DEFAULT_GROQ_MODEL
        };
    }
    if (openrouterKey && preferred !== 'groq') {
        // "openrouter/free" picks a different model on each call.
        if (!openrouterModel || openrouterModel === 'openrouter/free') {
            throw new Error('Set OPENROUTER_MODEL to one specific model.');
        }
        return {
            provider: 'openrouter',
            url: 'https://openrouter.ai/api/v1/chat/completions',
            apiKey: openrouterKey,
            model: openrouterModel
        };
    }
    throw new Error('Missing AI API key. Set GROQ_API_KEY, or OPENROUTER_API_KEY and OPENROUTER_MODEL.');
}

/** Grade one submission. Retries short rate limits and unusable replies. */
export async function evaluateSubmissionWithAI(weekData, submission, scheme, options = {}) {
    const { env = process.env, fetchFn = fetch, maxRetries = 4, wait = sleep } = options;
    const target = selectModel(env);
    const messages = buildEvaluationMessages(weekData, submission, scheme);

    for (let attempt = 0; ; attempt++) {
        try {
            const reply = await requestReply(target, messages, fetchFn, attempt + 1);
            return { ...readEvaluation(reply, submission, scheme), model: `${target.provider}:${target.model}` };
        } catch (error) {
            if (error.isFinal || attempt >= maxRetries) throw error;
            await wait(Math.min(MAX_RETRY_WAIT_MS, error.retryAfterMs ?? 2000 * 2 ** attempt));
        }
    }
}

/**
 * Safely extract a JSON object from an LLM response (handles <think> blocks and markdown code fences).
 */
export function extractJsonObject(rawText = '') {
    const cleaned = String(rawText ?? '')
        .replace(/<think>[\s\S]*?<\/think>/gi, '')
        .replace(/```(json)?\s*/gi, '');
    try {
        return JSON.parse(cleaned.slice(cleaned.indexOf('{'), cleaned.lastIndexOf('}') + 1));
    } catch {
        // The parser's own message quotes the reply, and logs are public.
        throw new SubmissionError('AI did not return valid JSON.');
    }
}

/** A new seed for each attempt, or a retry would likely get the same unusable reply. */
async function requestReply({ url, apiKey, model }, messages, fetchFn, seed) {
    const response = await fetchFn(url, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, temperature: 0, seed, max_tokens: MAX_REPLY_TOKENS, messages })
    });
    if (!response.ok) throw await describeFailure(response);
    const payload = await response.json();
    return extractJsonObject(payload?.choices?.[0]?.message?.content);
}

/** Only the status is reported: error bodies can quote the prompt, which holds the grading rules. */
async function describeFailure(response) {
    const body = await response.text().catch(() => '');
    const ErrorType = REJECTED_REQUEST_STATUSES.includes(response.status) ? SubmissionError : Error;
    const error = new ErrorType(`AI request failed with HTTP ${response.status}.`);
    const isDailyLimit = response.status === 429 && /daily|per day|rpd|tpd|credits|quota/i.test(body);
    if (isDailyLimit) error.code = 'AI_DAILY_LIMIT';
    error.isFinal = isDailyLimit || (response.status < 500 && response.status !== 429);

    const retryAfterSeconds = Number(response.headers?.get?.('retry-after'));
    if (retryAfterSeconds > 0) error.retryAfterMs = retryAfterSeconds * 1000;
    return error;
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}
