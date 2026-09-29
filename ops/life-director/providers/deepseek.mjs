// Life Director V1: DeepSeek chat provider (product decision P1: DeepSeek).
//
// OpenAI-compatible endpoint POST https://api.deepseek.com/chat/completions
// (api-docs.deepseek.com, checked 2026-09-29). Default model deepseek-flash;
// the legacy deepseek-chat name was retired on 2026-07-24. The key comes only
// from the environment and is never logged or returned. Any failure throws, and
// dialogue.mjs falls back to templates.

export const DEEPSEEK_DEFAULT_MODEL = 'deepseek-flash';
export const DEEPSEEK_DEFAULT_BASE_URL = 'https://api.deepseek.com';

export function createDeepSeekProvider({
  apiKey = process.env.DEEPSEEK_API_KEY,
  model = process.env.LIFE_DIRECTOR_DEEPSEEK_MODEL || DEEPSEEK_DEFAULT_MODEL,
  baseUrl = process.env.LIFE_DIRECTOR_DEEPSEEK_BASE_URL || DEEPSEEK_DEFAULT_BASE_URL,
  fetchImpl = globalThis.fetch,
  maxTokens = 80,
  temperature = 0.8,
} = {}) {
  if (!apiKey) return null; // no key: templates only
  if (!/^https:\/\//.test(baseUrl)) throw new Error('DEEPSEEK_BASE_URL_MUST_BE_HTTPS');
  return async function deepseekProvider(prompt, { signal } = {}) {
    const factLines = (prompt.facts ?? []).map((fact) => `- ${fact}`).join('\n');
    const response = await fetchImpl(`${baseUrl}/chat/completions`, {
      method: 'POST',
      signal,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        max_tokens: maxTokens,
        temperature: Number.isFinite(prompt.temperature) ? prompt.temperature : temperature,
        stream: false,
        messages: [
          { role: 'system', content: factLines ? `${prompt.system}\n已發生的事實：\n${factLines}` : prompt.system },
          { role: 'user', content: prompt.user },
        ],
      }),
    });
    if (!response.ok) throw new Error(`DEEPSEEK_HTTP_${response.status}`);
    const body = await response.json();
    const text = body?.choices?.[0]?.message?.content;
    if (typeof text !== 'string' || !text.trim()) throw new Error('DEEPSEEK_EMPTY_REPLY');
    return text;
  };
}
