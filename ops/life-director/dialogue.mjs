// Life Director V1: dialogue with real players (product decision P1).
//
// The LLM produces what a resident says; it never decides actions (party,
// trade, movement, combat stay with rules and PA). Every call is capped per
// resident, per player and globally; over the cap, on timeout or on error the
// resident answers from templates. Output is checked before it is sent through
// the PA social_private / social_public actions, which apply rAthena's own
// length, flood and mute rules.

export const DEFAULT_LIMITS = Object.freeze({
  perResidentHour: 20,
  perResidentDay: 100,
  perPlayerPerResidentHour: 10,
  globalDay: 2000,
  pairCooldownMs: 10_000,
  providerTimeoutMs: 8_000,
  maxChars: 80, // Native social_message_valid limit
});

const HOUR = 3_600_000;
const DAY = 86_400_000;

// Usage is a plain object the worker persists: { calls: [{ at, residentId, sender }] }
export function pruneUsage(usage, now) {
  return { calls: (usage?.calls ?? []).filter((call) => now - call.at < DAY) };
}

function count(usage, now, windowMs, match) {
  return usage.calls.filter((call) => now - call.at < windowMs && match(call)).length;
}

// Which inbox rows deserve a reply: whispers, and area chat that names the resident.
export function wantsReply(message, residentName, residentId = null) {
  if (!message) return false;
  if (residentId != null && Number(message.senderCharId) === Number(residentId)) return false;
  if (message.kind === 'WHISPER') return true;
  if (message.kind === 'AREA') return typeof residentName === 'string' && residentName.length > 0 &&
    String(message.text ?? '').includes(residentName);
  return false;
}

export function planReply({ message, residentName, residentId, usage, now, limits = DEFAULT_LIMITS, lastReplyAt = {} }) {
  if (!wantsReply(message, residentName, residentId)) return { mode: 'SKIP', reason: 'NOT_ADDRESSED' };
  const sender = String(message.senderName ?? '');
  if (!sender) return { mode: 'SKIP', reason: 'SENDER_UNKNOWN' };
  if (now - (lastReplyAt[sender] ?? -Infinity) < limits.pairCooldownMs) return { mode: 'SKIP', reason: 'PAIR_COOLDOWN' };
  const u = pruneUsage(usage, now);
  if (count(u, now, DAY, () => true) >= limits.globalDay) return { mode: 'TEMPLATE', reason: 'GLOBAL_DAILY_CAP' };
  if (count(u, now, HOUR, (c) => c.residentId === residentId) >= limits.perResidentHour)
    return { mode: 'TEMPLATE', reason: 'RESIDENT_HOURLY_CAP' };
  if (count(u, now, DAY, (c) => c.residentId === residentId) >= limits.perResidentDay)
    return { mode: 'TEMPLATE', reason: 'RESIDENT_DAILY_CAP' };
  if (count(u, now, HOUR, (c) => c.residentId === residentId && c.sender === sender) >= limits.perPlayerPerResidentHour)
    return { mode: 'TEMPLATE', reason: 'PLAYER_HOURLY_CAP' };
  return { mode: 'LLM', reason: 'WITHIN_LIMITS' };
}

const TEMPLATES = Object.freeze({
  greeting: ['你好呀！', '嗨，今天也辛苦了。', '哈囉～'],
  busy: ['我正在忙，晚點聊！', '等我打完這隻再說～'],
  question: ['這個我不太確定耶。', '嗯…我也還在摸索。'],
  default: ['嗯嗯。', '了解！', '哈哈。'],
});

export function classifyIntent(text) {
  const t = String(text ?? '');
  if (/(你好|哈囉|嗨|hi|hello|安安)/iu.test(t)) return 'greeting';
  if (/[?？]|嗎|怎麼|哪裡|多少/u.test(t)) return 'question';
  return 'default';
}

export function templateReply(text, { busy = false, seed = 0 } = {}) {
  const pool = busy ? TEMPLATES.busy : TEMPLATES[classifyIntent(text)];
  return pool[Math.abs(seed) % pool.length];
}

const FORBIDDEN = [/密碼/u, /password/iu, /帳號/u, /給你\s*\d+\s*(z|zeny|元)/iu, /匯款|轉帳|代儲/u, /https?:\/\//iu];

// Returns the text to send, or null when it must not be sent.
export function sanitizeReply(text, limits = DEFAULT_LIMITS) {
  let out = String(text ?? '').replace(/[\u0000-\u001f\u007f]/gu, ' ').replace(/\s+/gu, ' ').trim();
  if (!out) return null;
  if (/^[@/#]/u.test(out)) return null;
  if (FORBIDDEN.some((pattern) => pattern.test(out))) return null;
  const chars = Array.from(out);
  if (chars.length > limits.maxChars) out = chars.slice(0, limits.maxChars).join('');
  return out;
}

// Facts only: the prompt lists what the ledger and live state say, and forbids
// inventing anything else.
export function buildPrompt({ persona, facts, message }) {
  return {
    system: [
      `你是仙境傳說世界裡的冒險者「${persona.name}」。${persona.style ?? ''}`,
      '只用繁體中文回覆一句話，最多 40 個字。',
      '只能提到下列已發生的事實；沒有列出的事不要說成發生過。',
      '不要答應交易、組隊、給錢或任何遊戲操作；不要索取或提供帳號資料；不要貼連結。',
    ].join('\n'),
    facts: (facts ?? []).slice(0, 10),
    user: `${message.senderName}: ${message.text}`,
  };
}

// provider: async ({ system, facts, user }, { signal }) => string
export async function composeReply({ plan, provider, persona, facts, message, limits = DEFAULT_LIMITS, seed = 0, busy = false }) {
  if (plan.mode === 'SKIP') return { text: null, source: 'SKIP', reason: plan.reason };
  if (plan.mode === 'LLM' && provider) {
    const controller = new AbortController();
    let timer;
    try {
      const raw = await Promise.race([
        provider(buildPrompt({ persona, facts, message }), { signal: controller.signal }),
        new Promise((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new Error('LLM_TIMEOUT')); }, limits.providerTimeoutMs); }),
      ]);
      const text = sanitizeReply(raw, limits);
      if (text) return { text, source: 'LLM', reason: plan.reason };
      return { text: sanitizeReply(templateReply(message.text, { busy, seed }), limits), source: 'TEMPLATE', reason: 'LLM_OUTPUT_REJECTED' };
    } catch (error) {
      return { text: sanitizeReply(templateReply(message.text, { busy, seed }), limits), source: 'TEMPLATE', reason: error?.message === 'LLM_TIMEOUT' ? 'LLM_TIMEOUT' : 'LLM_ERROR' };
    } finally {
      clearTimeout(timer);
    }
  }
  return { text: sanitizeReply(templateReply(message.text, { busy, seed }), limits), source: 'TEMPLATE', reason: plan.mode === 'LLM' ? 'LLM_PROVIDER_UNAVAILABLE' : plan.reason };
}
