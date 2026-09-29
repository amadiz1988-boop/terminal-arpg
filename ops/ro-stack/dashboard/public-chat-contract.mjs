// G8L-71 authoritative Player public chat. Pure rules shared by the Dashboard
// route and tests. Outbound: one session-bound social_public PA command.
// Inbound: only Native-confirmed receipts that rAthena addressed to the viewer.
export const PUBLIC_CHAT_ACTION = 'social_public';
export const PUBLIC_CHAT_RECEIPT_SCHEMA = 'pa-public-chat-v1';
export const PUBLIC_CHAT_MAX_BYTES = 80; // Native social_message_valid limit.
export const PUBLIC_CHAT_MAX_CHARS = 80;
export const PUBLIC_CHAT_FEED_LIMIT = 120;
export const PUBLIC_CHAT_WINDOW_MINUTES = 30;
const commandIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const identityFields = ['accountId', 'account', 'charId', 'characterId', 'char', 'actor', 'sender', 'senderCharId'];

export class PublicChatError extends Error {
  constructor(statusCode, code) {
    super(code);
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function normalizePublicChatRequest(body, newCommandId) {
  if (!body || typeof body !== 'object' || Array.isArray(body))
    throw new PublicChatError(422, 'CHAT_REQUEST_INVALID');
  // The actor is the authenticated session. A body naming any actor is
  // rejected outright instead of silently ignored.
  if (identityFields.some((key) => Object.hasOwn(body, key)))
    throw new PublicChatError(422, 'CHAT_IDENTITY_FIELD_FORBIDDEN');
  if (body.action !== 'chat' || (body.channel ?? 'public') !== 'public')
    throw new PublicChatError(501, 'CAPABILITY_NOT_NATIVE');
  const message = String(body.message ?? '').trim();
  if (!message) throw new PublicChatError(422, 'CHAT_MESSAGE_EMPTY');
  if (/[\u0000-\u001f\u007f]/u.test(message))
    throw new PublicChatError(422, 'CHAT_MESSAGE_CONTROL_CHARACTER');
  if (/^[@/]/u.test(message)) throw new PublicChatError(422, 'CHAT_COMMAND_PREFIX_FORBIDDEN');
  if (Array.from(message).length > PUBLIC_CHAT_MAX_CHARS ||
      Buffer.byteLength(message, 'utf8') > PUBLIC_CHAT_MAX_BYTES)
    throw new PublicChatError(422, 'CHAT_MESSAGE_TOO_LONG');
  const supplied = body.commandId === undefined ? null : String(body.commandId).toLowerCase();
  if (supplied !== null && !commandIdPattern.test(supplied))
    throw new PublicChatError(422, 'invalid_command_id');
  return { message, commandId: supplied ?? String(newCommandId()).toLowerCase() };
}

// Outbound is ready only for this session's own resident SERVER_AGENT
// character. Unknown or stale state fails closed.
export function publicChatCapability({ accountId, charId, stateRow, liveStatus }) {
  if (!stateRow || Number(stateRow.charId) !== Number(charId) ||
      Number(stateRow.accountId) !== Number(accountId))
    return { outbound: false, reason: 'CHAT_ACTOR_UNAVAILABLE' };
  if (stateRow.controlOwner !== 'SERVER_AGENT' || stateRow.ownershipState !== 'SERVER_AGENT' ||
      stateRow.agentEnabled !== true)
    return { outbound: false, reason: 'CAPABILITY_NOT_NATIVE' };
  if (!Number.isSafeInteger(stateRow.revision) || stateRow.revision < 0)
    return { outbound: false, reason: 'CHAT_REVISION_UNAVAILABLE' };
  if (liveStatus?.fresh !== true || liveStatus.resident !== true)
    return { outbound: false, reason: 'CHAT_CHARACTER_OFFLINE' };
  return { outbound: true, reason: null };
}

function positiveInteger(value) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

// Row: command_id, char_id, confirmed_at ms, decoded result_json text.
export function parsePublicChatReceipt([commandId, charId, at, receiptText]) {
  const sender = positiveInteger(charId), when = positiveInteger(at);
  if (!commandIdPattern.test(String(commandId ?? '')) || !sender || !when) return null;
  let receipt;
  try { receipt = JSON.parse(receiptText); } catch { return null; }
  if (receipt?.schema !== PUBLIC_CHAT_RECEIPT_SCHEMA || receipt.channel !== 'public' ||
      !['area', 'chat_room'].includes(receipt.scope) ||
      receipt.authority !== 'rathena.clif_GlobalMessage' ||
      positiveInteger(receipt.charId) !== sender || !positiveInteger(receipt.accountId) ||
      typeof receipt.sender !== 'string' || !receipt.sender ||
      typeof receipt.map !== 'string' || !/^[a-z0-9_@-]{1,31}$/i.test(receipt.map) ||
      typeof receipt.message !== 'string' || !receipt.message ||
      !Array.isArray(receipt.recipients) || !receipt.recipients.every((id) => positiveInteger(id)))
    return null;
  return {
    commandId: String(commandId), senderCharId: sender, sender: receipt.sender,
    map: receipt.map, message: receipt.message, at: when, scope: receipt.scope,
    recipients: new Set(receipt.recipients.map(Number)),
  };
}

export function publicChatVisible(event, viewerCharId) {
  const viewer = Number(viewerCharId);
  if (!event || !positiveInteger(viewer)) return false;
  if (event.senderCharId === viewer) return true;
  return event.scope === 'area' && event.recipients.has(viewer);
}

const compareKey = (a, b) => a.at - b.at || (a.commandId < b.commandId ? -1 : a.commandId > b.commandId ? 1 : 0);
// An empty first read still hands out a cursor, so the next poll is a delta
// and never resets rows the player is currently sending.
export const PUBLIC_CHAT_EMPTY_CURSOR = '0.00000000-0000-0000-0000-000000000000';
export function encodePublicChatCursor(event) {
  return `${event.at}.${event.commandId}`;
}
export function decodePublicChatCursor(text) {
  const match = /^(\d{1,16})\.([0-9a-f-]{36})$/.exec(String(text ?? ''));
  if (!match || !commandIdPattern.test(match[2])) return null;
  const at = Number(match[1]);
  return Number.isSafeInteger(at) ? { at, commandId: match[2] } : null;
}

// Bounded, deduplicated, ordered inbox for one viewer. Browser output never
// includes the recipient list or any other character's identity.
export function selectPublicChatFeed(rows, viewerCharId, cursorText, limit = PUBLIC_CHAT_FEED_LIMIT) {
  const seen = new Set(), visible = [];
  for (const row of rows) {
    const event = parsePublicChatReceipt(row);
    if (!event || seen.has(event.commandId) || !publicChatVisible(event, viewerCharId)) continue;
    seen.add(event.commandId);
    visible.push(event);
  }
  visible.sort(compareKey);
  const cursor = decodePublicChatCursor(cursorText);
  const selected = cursor
    ? visible.filter((event) => compareKey(event, cursor) > 0).slice(0, limit)
    : visible.slice(-limit);
  const last = selected.at(-1);
  return {
    reset: !cursor,
    cursor: last ? encodePublicChatCursor(last) : (cursor ? String(cursorText) : PUBLIC_CHAT_EMPTY_CURSOR),
    events: selected.map((event) => ({
      type: 'chat', channel: 'public', sender: event.sender, message: event.message,
      at: event.at, commandId: event.commandId, map: event.map,
      own: event.senderCharId === Number(viewerCharId),
    })),
  };
}
