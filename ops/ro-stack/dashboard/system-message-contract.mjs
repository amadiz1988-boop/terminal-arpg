// G8L-245 system channel read model. Native records only server-wide rAthena
// broadcasts (intif_broadcast / intif_broadcast2, target ALL_CLIENT) into
// persistent_agent_system_message. Every online character received those, so
// any authenticated viewer with a character may read them. Pure rules shared
// by the Dashboard route and tests; limits reuse the public chat feed values.
import {PUBLIC_CHAT_FEED_LIMIT, PUBLIC_CHAT_WINDOW_MINUTES} from './public-chat-contract.mjs';

export const SYSTEM_MESSAGE_SCHEMA = 'pa-system-message-v1';
export const SYSTEM_MESSAGE_FEED_LIMIT = PUBLIC_CHAT_FEED_LIMIT;
export const SYSTEM_MESSAGE_WINDOW_MINUTES = PUBLIC_CHAT_WINDOW_MINUTES;
// rAthena CHAT_SIZE_MAX; Native truncates before recording.
export const SYSTEM_MESSAGE_MAX_BYTES = 255;
const authorities = new Set(['rathena.intif_broadcast', 'rathena.intif_broadcast2']);

function positiveInteger(value) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

// Row: cursor, occurred_at ms, decoded facts JSON text.
export function parseSystemMessageRow([cursor, at, factsText]) {
  const id = positiveInteger(cursor), when = positiveInteger(at);
  if (!id || !when) return null;
  let facts;
  try { facts = JSON.parse(factsText); } catch { return null; }
  if (facts?.schema !== SYSTEM_MESSAGE_SCHEMA || facts.kind !== 'broadcast' ||
      facts.scope !== 'all_client' || !authorities.has(facts.authority) ||
      typeof facts.message !== 'string' || !facts.message.trim() ||
      Buffer.byteLength(facts.message, 'utf8') > SYSTEM_MESSAGE_MAX_BYTES * 3)
    return null;
  // Control characters never reach the browser; text is rendered as text.
  const message = facts.message.replace(/[\u0000-\u001f\u007f]/gu, ' ').trim();
  return message ? { id, at: when, message } : null;
}

// The browser treats /api/social cursors as opaque. The combined form keeps
// app.js unchanged: "<public chat cursor>~<system cursor>".
export function splitSocialCursor(text) {
  const [chat, system] = String(text ?? '').split('~');
  return { chat: chat || null, system: /^\d{1,16}$/.test(system ?? '') ? Number(system) : null };
}
export function joinSocialCursor(chatCursor, systemCursor) {
  return `${chatCursor}~${systemCursor}`;
}

// Bounded, deduplicated, ordered feed. A reset (or a missing system cursor)
// returns the newest window; otherwise only rows after the cursor.
export function selectSystemMessageFeed(rows, cursor, limit = SYSTEM_MESSAGE_FEED_LIMIT) {
  const seen = new Set(), visible = [];
  for (const row of rows) {
    const event = parseSystemMessageRow(row);
    if (!event || seen.has(event.id)) continue;
    seen.add(event.id);
    visible.push(event);
  }
  visible.sort((a, b) => a.id - b.id);
  const after = positiveInteger(cursor) ?? (cursor === 0 ? 0 : null);
  const selected = after === null
    ? visible.slice(-limit)
    : visible.filter((event) => event.id > after).slice(0, limit);
  return {
    cursor: selected.at(-1)?.id ?? after ?? 0,
    events: selected.map((event) => ({
      type: 'system', channel: 'system', sender: '系統', message: event.message,
      at: event.at, commandId: `system-${event.id}`,
    })),
  };
}
