// G8L-71 authoritative Player chat (public; party per G8L-240; guild per G8L-251). Pure rules shared
// by the Dashboard route and tests. Outbound: one session-bound social_* PA
// command. Inbound: only Native-confirmed receipts that rAthena addressed to the viewer.
export const PUBLIC_CHAT_ACTION = 'social_public';
export const PUBLIC_CHAT_RECEIPT_SCHEMA = 'pa-public-chat-v1';
export const PUBLIC_CHAT_MAX_BYTES = 80; // Native social_message_valid limit.
export const PUBLIC_CHAT_MAX_CHARS = 80;
export const PUBLIC_CHAT_FEED_LIMIT = 120;
export const PUBLIC_CHAT_WINDOW_MINUTES = 30;
// G8L-240 party text. Native already executes social_party through
// party_send_message, but confirms it without a receipt naming the members
// rAthena addressed, so Web cannot prove party-only visibility. Party stays
// fail-closed until Native writes PARTY_CHAT_RECEIPT_SCHEMA results.
export const PARTY_CHAT_ACTION = 'social_party';
export const PARTY_CHAT_RECEIPT_SCHEMA = 'pa-party-chat-v1';
export const PARTY_CHAT_NATIVE_RECEIPT = false;
// G8L-251 guild text. Native confirms social_guild with a pa-guild-chat-v1
// receipt naming the online guild members rAthena addressed. Guild stays
// fail-closed in both directions until that Native receipt is verified live.
export const GUILD_CHAT_ACTION = 'social_guild';
export const GUILD_CHAT_RECEIPT_SCHEMA = 'pa-guild-chat-v1';
export const GUILD_CHAT_NATIVE_RECEIPT = false;
const chatChannels = Object.freeze({
  public: { action: PUBLIC_CHAT_ACTION, schema: PUBLIC_CHAT_RECEIPT_SCHEMA,
    authority: 'rathena.clif_GlobalMessage', scopes: ['area', 'chat_room'] },
  party: { action: PARTY_CHAT_ACTION, schema: PARTY_CHAT_RECEIPT_SCHEMA,
    authority: 'rathena.party_send_message', scopes: ['party'] },
  guild: { action: GUILD_CHAT_ACTION, schema: GUILD_CHAT_RECEIPT_SCHEMA,
    authority: 'rathena.guild_send_message', scopes: ['guild'] },
});
// Server-constructed chat PA actions (never accepted from request JSON).
export const CHAT_ACTIONS = new Set(Object.values(chatChannels).map((entry) => entry.action));
const channelByAction = new Map(Object.entries(chatChannels).map(([channel, entry]) => [entry.action, channel]));
// Actions whose confirmed receipts the feed reads; party/guild join only with Native receipts.
export function enabledChatActions(partyReceipt = PARTY_CHAT_NATIVE_RECEIPT, guildReceipt = GUILD_CHAT_NATIVE_RECEIPT) {
  return [PUBLIC_CHAT_ACTION, ...(partyReceipt ? [PARTY_CHAT_ACTION] : []), ...(guildReceipt ? [GUILD_CHAT_ACTION] : [])];
}
const commandIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const identityFields = ['accountId', 'account', 'charId', 'characterId', 'char', 'actor', 'sender', 'senderCharId'];

export class PublicChatError extends Error {
  constructor(statusCode, code) {
    super(code);
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function normalizePublicChatRequest(body, newCommandId, partyReceipt = PARTY_CHAT_NATIVE_RECEIPT,
  guildReceipt = GUILD_CHAT_NATIVE_RECEIPT) {
  if (!body || typeof body !== 'object' || Array.isArray(body))
    throw new PublicChatError(422, 'CHAT_REQUEST_INVALID');
  // The actor is the authenticated session. A body naming any actor is
  // rejected outright instead of silently ignored.
  if (identityFields.some((key) => Object.hasOwn(body, key)))
    throw new PublicChatError(422, 'CHAT_IDENTITY_FIELD_FORBIDDEN');
  const channel = body.channel ?? 'public';
  if (body.action !== 'chat' || !enabledChatActions(partyReceipt, guildReceipt).includes(chatChannels[channel]?.action))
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
  return { message, commandId: supplied ?? String(newCommandId()).toLowerCase(), channel,
    action: chatChannels[channel].action };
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
// Party needs the same resident actor plus Native party receipts (both directions).
export function partyChatCapability(input, partyReceipt = PARTY_CHAT_NATIVE_RECEIPT) {
  if (!partyReceipt) return { outbound: false, inbound: false, reason: 'CAPABILITY_NOT_NATIVE' };
  return { ...publicChatCapability(input), inbound: true };
}
// Guild needs the same resident actor plus Native guild receipts (both directions).
// Guild membership itself is decided by Native (GUILD_MEMBERSHIP_REQUIRED).
export function guildChatCapability(input, guildReceipt = GUILD_CHAT_NATIVE_RECEIPT) {
  if (!guildReceipt) return { outbound: false, inbound: false, reason: 'CAPABILITY_NOT_NATIVE' };
  return { ...publicChatCapability(input), inbound: true };
}
// Route view: public fields at top level plus the party and guild direction pairs.
export function chatCapabilities(input, partyReceipt = PARTY_CHAT_NATIVE_RECEIPT, guildReceipt = GUILD_CHAT_NATIVE_RECEIPT) {
  return { ...publicChatCapability(input), party: partyChatCapability(input, partyReceipt),
    guild: guildChatCapability(input, guildReceipt) };
}
// The outbound decision for one requested channel (keeps stateRow for the revision).
export function channelCapability(capabilities, channel) {
  return channel === 'party' || channel === 'guild' ? { ...capabilities, ...capabilities[channel] } : capabilities;
}

function positiveInteger(value) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

// Row: command_id, char_id, confirmed_at ms, decoded result_json text, PA action.
// The receipt schema must match the confirmed action's channel.
export function parsePublicChatReceipt([commandId, charId, at, receiptText, action = PUBLIC_CHAT_ACTION]) {
  const sender = positiveInteger(charId), when = positiveInteger(at);
  const channel = channelByAction.get(action), rules = chatChannels[channel];
  if (!rules || !commandIdPattern.test(String(commandId ?? '')) || !sender || !when) return null;
  let receipt;
  try { receipt = JSON.parse(receiptText); } catch { return null; }
  if (receipt?.schema !== rules.schema || receipt.channel !== channel ||
      !rules.scopes.includes(receipt.scope) || receipt.authority !== rules.authority ||
      (channel === 'party' && !positiveInteger(receipt.partyId)) ||
      (channel === 'guild' && !positiveInteger(receipt.guildId)) ||
      positiveInteger(receipt.charId) !== sender || !positiveInteger(receipt.accountId) ||
      typeof receipt.sender !== 'string' || !receipt.sender ||
      typeof receipt.map !== 'string' || !/^[a-z0-9_@-]{1,31}$/i.test(receipt.map) ||
      typeof receipt.message !== 'string' || !receipt.message ||
      !Array.isArray(receipt.recipients) || !receipt.recipients.every((id) => positiveInteger(id)))
    return null;
  return {
    commandId: String(commandId), channel, senderCharId: sender, sender: receipt.sender,
    map: receipt.map, message: receipt.message, at: when, scope: receipt.scope,
    recipients: new Set(receipt.recipients.map(Number)),
  };
}

export function publicChatVisible(event, viewerCharId) {
  const viewer = Number(viewerCharId);
  if (!event || !positiveInteger(viewer)) return false;
  if (event.senderCharId === viewer) return true;
  // Area, party and guild chat reach only the characters rAthena addressed.
  return ['area', 'party', 'guild'].includes(event.scope) && event.recipients.has(viewer);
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
export function selectPublicChatFeed(rows, viewerCharId, cursorText, limit = PUBLIC_CHAT_FEED_LIMIT,
  partyReceipt = PARTY_CHAT_NATIVE_RECEIPT, guildReceipt = GUILD_CHAT_NATIVE_RECEIPT) {
  const seen = new Set(), visible = [];
  for (const row of rows) {
    const event = parsePublicChatReceipt(row);
    if (!event || seen.has(event.commandId) || !publicChatVisible(event, viewerCharId) ||
        !enabledChatActions(partyReceipt, guildReceipt).includes(chatChannels[event.channel].action)) continue;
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
      type: 'chat', channel: event.channel, sender: event.sender, message: event.message,
      at: event.at, commandId: event.commandId, map: event.map,
      own: event.senderCharId === Number(viewerCharId),
    })),
  };
}
