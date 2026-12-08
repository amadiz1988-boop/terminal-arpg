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
// G8L-211 chat p2 R4c: rAthena announces every unoccupied castle in English at WoE start/end (npc/guild/
// agit_controller.txt:75, npc/re/guild3/agit_main_te.txt:191; no conf switch, the script calls announce directly).
// Up to 20+ such lines a time flood 系統; the Web drops exactly this one sentence. Conquered/occupied lines stay.
const UNOCCUPIED_CASTLE = /^The \[[^\]\n]{1,40}\] castle is currently unoccupied\.$/u;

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
  return message && !UNOCCUPIED_CASTLE.test(message) ? { id, at: when, message, authority: facts.authority } : null;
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

// G8L-239: Native global chat (social_global) broadcasts through
// intif_broadcast2 as "<sender> : <message>", and G8L-245 mirrors that very
// broadcast into this table. Native exposes no correlation id, so a mirror row
// is the same line as a global chat receipt when the authority is
// intif_broadcast2, the text is exactly "<sender> : <message>" (or its CHAT_SIZE_MAX
// truncation) and both happened within SYSTEM_MIRROR_WINDOW_MS. Each receipt
// suppresses at most one mirror row, so a genuine broadcast with the same text
// still shows. Real GM/admin broadcasts never match a receipt and stay visible.
export const SYSTEM_MIRROR_WINDOW_MS = 60000;
// The mirror is recorded when the broadcast is sent, before Native confirms the
// command, so an unmatched row this young may still gain its receipt: hold it
// (and everything after it, to keep order) until the next poll.
export const SYSTEM_MIRROR_HOLD_MS = 5000;
const MIRROR_AUTHORITY = 'rathena.intif_broadcast2';
const mirrorText = (event) => `${event.sender} : ${event.message}`.replace(/[\u0000-\u001f\u007f]/gu, ' ').trim();

function mirrorMatches(row, mirror) {
  if (Math.abs(row.at - mirror.at) > SYSTEM_MIRROR_WINDOW_MS) return false;
  const expected = mirrorText(mirror);
  if (row.message === expected) return true;
  // Native cuts the packet at CHAT_SIZE_MAX - 1 bytes.
  return Buffer.byteLength(row.message, 'utf8') >= SYSTEM_MESSAGE_MAX_BYTES - 1 && expected.startsWith(row.message);
}

// Bounded, deduplicated, ordered feed. A reset (or a missing system cursor)
// returns the newest window; otherwise only rows after the cursor.
// options.mirrors: global chat events [{sender, message, at}] when the global
// chat feed is enabled (undefined = no dedupe, no hold); options.now: clock.
export function selectSystemMessageFeed(rows, cursor, limit = SYSTEM_MESSAGE_FEED_LIMIT, options = {}) {
  const seen = new Set(), visible = [];
  for (const row of rows) {
    const event = parseSystemMessageRow(row);
    if (!event || seen.has(event.id)) continue;
    seen.add(event.id);
    visible.push(event);
  }
  visible.sort((a, b) => a.id - b.id);
  const after = positiveInteger(cursor) ?? (cursor === 0 ? 0 : null);
  const window = after === null
    ? visible.slice(-limit)
    : visible.filter((event) => event.id > after).slice(0, limit);
  const mirrors = Array.isArray(options.mirrors) ? options.mirrors.map((mirror) => ({ ...mirror, used: false })) : null;
  const now = options.now ?? Date.now();
  const selected = [];
  let last = null;
  for (const event of window) {
    if (mirrors && event.authority === MIRROR_AUTHORITY) {
      const hit = mirrors.find((mirror) => !mirror.used && mirrorMatches(event, mirror));
      if (hit) { hit.used = true; last = event.id; continue; }
      if (now - event.at < SYSTEM_MIRROR_HOLD_MS) break;
    }
    selected.push(event);
    last = event.id;
  }
  return {
    cursor: last ?? after ?? 0,
    events: selected.map((event) => ({
      type: 'system', channel: 'system', sender: '系統', message: event.message,
      at: event.at, commandId: `system-${event.id}`,
    })),
  };
}
