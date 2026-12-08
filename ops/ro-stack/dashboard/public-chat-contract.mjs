// G8L-71 authoritative Player chat (public; party per G8L-240; whisper per G8L-241; global per G8L-239;
// guild per G8L-251).
// Pure rules shared by the Dashboard route and tests. Outbound: one session-bound
// social_* PA command. Inbound: only Native-confirmed receipts that rAthena
// addressed to the viewer.
export const PUBLIC_CHAT_ACTION = 'social_public';
export const PUBLIC_CHAT_RECEIPT_SCHEMA = 'pa-public-chat-v1';
export const PUBLIC_CHAT_MAX_BYTES = 80; // Native social_message_valid limit.
export const PUBLIC_CHAT_MAX_CHARS = 80;
// G8L-211 chat p1 inline emoji. Code points above U+FFFF (most emoji, e.g. 😄 👍) are 4 UTF-8 bytes; Native reads the
// payload and writes the receipt over its map-server DB session. Open since G8L-211 chat p2 R4c (12/06): Native R26
// confirmed production default_codepage utf8mb4. Set false to close 4-byte text again (symbols inside U+FFFF stay open).
export const CHAT_ASTRAL_NATIVE = true;
// Why a text cannot be sent (or null). A lone UTF-16 surrogate (a split emoji) has no UTF-8 form at all.
export function chatTextRefusal(message, astral = CHAT_ASTRAL_NATIVE) {
  const text = String(message ?? '');
  if (/[\uD800-\uDFFF]/u.test(text)) return 'CHAT_MESSAGE_CONTROL_CHARACTER';
  if (!astral && /[\u{10000}-\u{10FFFF}]/u.test(text)) return 'CHAT_EMOJI_NOT_OPEN';
  return null;
}
export const PUBLIC_CHAT_FEED_LIMIT = 120;
export const PUBLIC_CHAT_WINDOW_MINUTES = 30;
// G8L-241 whisper (Web channel 'private'). Native social_whisper delivers through
// rAthena clif_wis_message and confirms with a receipt naming the one recipient.
// Closed (false) until Native social_whisper is deployed and PROD-verified; then set true.
export const WHISPER_CHAT_ACTION = 'social_whisper';
export const WHISPER_CHAT_RECEIPT_SCHEMA = 'pa-whisper-chat-v1';
export const WHISPER_CHAT_NATIVE_RECEIPT = true; // G8L-257: Native social_whisper (#32) live in prod since D2 e92d0c69 + 66-command contract
export const WHISPER_TARGET_MAX_BYTES = 23; // Native social_target_valid: < NAME_LENGTH (24).
// G8L-240 party text. Native already executes social_party through
// party_send_message, but confirms it without a receipt naming the members
// rAthena addressed, so Web cannot prove party-only visibility. Party stays
// fail-closed until Native writes PARTY_CHAT_RECEIPT_SCHEMA results.
export const PARTY_CHAT_ACTION = 'social_party';
export const PARTY_CHAT_RECEIPT_SCHEMA = 'pa-party-chat-v1';
export const PARTY_CHAT_NATIVE_RECEIPT = false;
// G8L-239 global text. Native social_global confirms with a pa-global-chat-v1 receipt: production Native (bd2c8188,
// contains bdb3082a) sends it as rAthena main chat (intif_broadcast2); G8L-211 chat p2 Native sends it to the
// channels.conf #global channel (channel_send, the channel's own delay limits flooding). G8L-211 chat p2 (user 12/06):
// open by default; PA_NATIVE_GLOBAL_CHAT_ENABLED=0 closes it again in both directions (rollback switch).
export const GLOBAL_CHAT_ACTION = 'social_global';
export const GLOBAL_CHAT_RECEIPT_SCHEMA = 'pa-global-chat-v1';
export const GLOBAL_CHAT_NATIVE_RECEIPT = globalThis.process?.env?.PA_NATIVE_GLOBAL_CHAT_ENABLED !== '0';
// G8L-251 guild text. Native social_guild sends through rAthena
// guild_send_message and confirms with a pa-guild-chat-v1 receipt naming the
// online guild members addressed on that map server. Guild stays closed in both
// directions unless PA_NATIVE_GUILD_CHAT_ENABLED=1, set only after that receipt
// is proven on a deployed Native build.
export const GUILD_CHAT_ACTION = 'social_guild';
export const GUILD_CHAT_RECEIPT_SCHEMA = 'pa-guild-chat-v1';
export const GUILD_CHAT_NATIVE_RECEIPT = globalThis.process?.env?.PA_NATIVE_GUILD_CHAT_ENABLED === '1';
const chatChannels = Object.freeze({
  public: { action: PUBLIC_CHAT_ACTION, schema: PUBLIC_CHAT_RECEIPT_SCHEMA, receiptChannel: 'public',
    authority: 'rathena.clif_GlobalMessage', scopes: ['area', 'chat_room'] },
  private: { action: WHISPER_CHAT_ACTION, schema: WHISPER_CHAT_RECEIPT_SCHEMA, receiptChannel: 'whisper',
    authority: 'rathena.clif_wis_message', scopes: ['whisper'] },
  party: { action: PARTY_CHAT_ACTION, schema: PARTY_CHAT_RECEIPT_SCHEMA, receiptChannel: 'party',
    authority: 'rathena.party_send_message', scopes: ['party'] },
  global: { action: GLOBAL_CHAT_ACTION, schema: GLOBAL_CHAT_RECEIPT_SCHEMA, receiptChannel: 'global',
    authority: ['rathena.intif_broadcast2', 'rathena.channel_send'], scopes: ['server'] },
  guild: { action: GUILD_CHAT_ACTION, schema: GUILD_CHAT_RECEIPT_SCHEMA, receiptChannel: 'guild',
    authority: 'rathena.guild_send_message', scopes: ['guild'] },
});
// Server-constructed chat PA actions (never accepted from request JSON).
export const CHAT_ACTIONS = new Set(Object.values(chatChannels).map((entry) => entry.action));
const channelByAction = new Map(Object.entries(chatChannels).map(([channel, entry]) => [entry.action, channel]));
// Actions whose confirmed receipts the feed reads; whisper, party, global and guild join only with Native receipts.
export function enabledChatActions(whisperReceipt = WHISPER_CHAT_NATIVE_RECEIPT, partyReceipt = PARTY_CHAT_NATIVE_RECEIPT,
  globalReceipt = GLOBAL_CHAT_NATIVE_RECEIPT, guildReceipt = GUILD_CHAT_NATIVE_RECEIPT) {
  return [PUBLIC_CHAT_ACTION, ...(whisperReceipt ? [WHISPER_CHAT_ACTION] : []), ...(partyReceipt ? [PARTY_CHAT_ACTION] : []),
    ...(globalReceipt === true ? [GLOBAL_CHAT_ACTION] : []), ...(guildReceipt === true ? [GUILD_CHAT_ACTION] : [])];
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

export function normalizePublicChatRequest(body, newCommandId, whisperReceipt = WHISPER_CHAT_NATIVE_RECEIPT,
  partyReceipt = PARTY_CHAT_NATIVE_RECEIPT, globalReceipt = GLOBAL_CHAT_NATIVE_RECEIPT, guildReceipt = GUILD_CHAT_NATIVE_RECEIPT,
  astral = CHAT_ASTRAL_NATIVE) {
  if (!body || typeof body !== 'object' || Array.isArray(body))
    throw new PublicChatError(422, 'CHAT_REQUEST_INVALID');
  // The actor is the authenticated session. A body naming any actor is
  // rejected outright instead of silently ignored.
  if (identityFields.some((key) => Object.hasOwn(body, key)))
    throw new PublicChatError(422, 'CHAT_IDENTITY_FIELD_FORBIDDEN');
  const channel = body.channel ?? 'public';
  if (body.action !== 'chat' || !Object.hasOwn(chatChannels, channel) ||
      !enabledChatActions(whisperReceipt, partyReceipt, globalReceipt, guildReceipt).includes(chatChannels[channel].action))
    throw new PublicChatError(501, 'CAPABILITY_NOT_NATIVE');
  // Only whisper names a recipient; elsewhere a target field is refused.
  let target = null;
  if (channel === 'private') {
    target = String(body.target ?? '').trim();
    if (!target) throw new PublicChatError(422, 'CHAT_TARGET_REQUIRED');
    if (/[\u0000-\u001f\u007f]/u.test(target) || Buffer.byteLength(target, 'utf8') > WHISPER_TARGET_MAX_BYTES)
      throw new PublicChatError(422, 'CHAT_TARGET_INVALID');
  } else if (Object.hasOwn(body, 'target')) throw new PublicChatError(422, 'CHAT_TARGET_FORBIDDEN');
  const message = String(body.message ?? '').trim();
  if (!message) throw new PublicChatError(422, 'CHAT_MESSAGE_EMPTY');
  if (/[\u0000-\u001f\u007f]/u.test(message))
    throw new PublicChatError(422, 'CHAT_MESSAGE_CONTROL_CHARACTER');
  const refusal = chatTextRefusal(message, astral);
  if (refusal) throw new PublicChatError(422, refusal);
  if (/^[@/]/u.test(message)) throw new PublicChatError(422, 'CHAT_COMMAND_PREFIX_FORBIDDEN');
  if (Array.from(message).length > PUBLIC_CHAT_MAX_CHARS ||
      Buffer.byteLength(message, 'utf8') > PUBLIC_CHAT_MAX_BYTES)
    throw new PublicChatError(422, 'CHAT_MESSAGE_TOO_LONG');
  const supplied = body.commandId === undefined ? null : String(body.commandId).toLowerCase();
  if (supplied !== null && !commandIdPattern.test(supplied))
    throw new PublicChatError(422, 'invalid_command_id');
  return { message, commandId: supplied ?? String(newCommandId()).toLowerCase(), channel,
    action: chatChannels[channel].action, target };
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
// Whisper needs the same resident actor plus Native whisper receipts (both directions).
export function whisperChatCapability(input, whisperReceipt = WHISPER_CHAT_NATIVE_RECEIPT) {
  if (!whisperReceipt) return { outbound: false, inbound: false, reason: 'CAPABILITY_NOT_NATIVE' };
  return { ...publicChatCapability(input), inbound: true };
}
// Party needs the same resident actor plus Native party receipts (both directions).
export function partyChatCapability(input, partyReceipt = PARTY_CHAT_NATIVE_RECEIPT) {
  if (!partyReceipt) return { outbound: false, inbound: false, reason: 'CAPABILITY_NOT_NATIVE' };
  return { ...publicChatCapability(input), inbound: true };
}
// Global needs the same resident actor plus the Native receipt flag (both directions).
export function globalChatCapability(input, globalReceipt = GLOBAL_CHAT_NATIVE_RECEIPT) {
  if (globalReceipt !== true) return { outbound: false, inbound: false, reason: 'CAPABILITY_NOT_NATIVE' };
  return { ...publicChatCapability(input), inbound: true };
}
// Guild needs the same resident actor plus the Native receipt flag (both directions).
// Membership is decided by Native (GUILD_MEMBERSHIP_REQUIRED / GUILD_DATA_UNAVAILABLE).
export function guildChatCapability(input, guildReceipt = GUILD_CHAT_NATIVE_RECEIPT) {
  if (guildReceipt !== true) return { outbound: false, inbound: false, reason: 'CAPABILITY_NOT_NATIVE' };
  return { ...publicChatCapability(input), inbound: true };
}

function positiveInteger(value) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

const countValue = (value) => Number.isSafeInteger(value) && value >= 0;
// Row: command_id, char_id, confirmed_at ms, decoded result_json text, PA action.
// The receipt schema must match the confirmed action's channel.
export function parsePublicChatReceipt([commandId, charId, at, receiptText, action = PUBLIC_CHAT_ACTION]) {
  const sender = positiveInteger(charId), when = positiveInteger(at);
  const channel = channelByAction.get(action), rules = chatChannels[channel];
  if (!rules || !commandIdPattern.test(String(commandId ?? '')) || !sender || !when) return null;
  let receipt;
  try { receipt = JSON.parse(receiptText); } catch { return null; }
  // A whisper receipt names exactly one recipient: the target rAthena delivered to.
  const whisper = channel === 'private';
  if (receipt?.schema !== rules.schema || receipt.channel !== rules.receiptChannel ||
      !rules.scopes.includes(receipt.scope) || ![rules.authority].flat().includes(receipt.authority) ||
      (channel === 'party' && !positiveInteger(receipt.partyId)) ||
      (channel === 'guild' && !positiveInteger(receipt.guildId)) ||
      (whisper && (typeof receipt.target !== 'string' || !receipt.target ||
        !positiveInteger(receipt.targetCharId) || !Array.isArray(receipt.recipients) ||
        receipt.recipients.length !== 1 ||
        positiveInteger(receipt.recipients[0]) !== positiveInteger(receipt.targetCharId))) ||
      positiveInteger(receipt.charId) !== sender || !positiveInteger(receipt.accountId) ||
      typeof receipt.sender !== 'string' || !receipt.sender ||
      typeof receipt.map !== 'string' || !/^[a-z0-9_@-]{1,31}$/i.test(receipt.map) ||
      typeof receipt.message !== 'string' || !receipt.message ||
      // Global has no recipient list: rAthena addressed every online character.
      (channel === 'global'
        ? Object.hasOwn(receipt, 'recipients') || !countValue(receipt.mapServerUsers) || !countValue(receipt.serverUsers)
        : !Array.isArray(receipt.recipients) || !receipt.recipients.every((id) => positiveInteger(id))))
    return null;
  return {
    commandId: String(commandId), channel, senderCharId: sender, sender: receipt.sender,
    map: receipt.map, message: receipt.message, at: when, scope: receipt.scope,
    recipients: new Set(channel === 'global' ? [] : receipt.recipients.map(Number)), target: whisper ? receipt.target : null,
  };
}

export function publicChatVisible(event, viewerCharId) {
  const viewer = Number(viewerCharId);
  if (!event || !positiveInteger(viewer)) return false;
  if (event.senderCharId === viewer) return true;
  // Server scope is rAthena main chat: every online character is addressed.
  if (event.scope === 'server') return true;
  // Area chat, whispers, party and guild chat reach only the characters rAthena addressed.
  return ['area', 'whisper', 'party', 'guild'].includes(event.scope) && event.recipients.has(viewer);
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
  whisperReceipt = WHISPER_CHAT_NATIVE_RECEIPT, partyReceipt = PARTY_CHAT_NATIVE_RECEIPT, globalReceipt = GLOBAL_CHAT_NATIVE_RECEIPT,
  guildReceipt = GUILD_CHAT_NATIVE_RECEIPT) {
  const seen = new Set(), visible = [], actions = enabledChatActions(whisperReceipt, partyReceipt, globalReceipt, guildReceipt);
  for (const row of rows) {
    const event = parsePublicChatReceipt(row);
    if (!event || seen.has(event.commandId) || !publicChatVisible(event, viewerCharId) ||
        !actions.includes(chatChannels[event.channel].action)) continue;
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
    // Whisper events add the recipient name, which both participants already know.
    events: selected.map((event) => ({
      // G8L-211 chat room P1: the sender's own room line (rAthena CHAT_WOS, receipt scope chat_room) belongs to its room window,
      // never the public tab (AREA_CHAT_WOC skips a room member); chat-room-contract.mjs isChatroomEvent.
      type: 'chat', channel: event.scope === 'chat_room' ? 'chatroom' : event.channel, sender: event.sender, message: event.message,
      at: event.at, commandId: event.commandId, map: event.map,
      own: event.senderCharId === Number(viewerCharId),
      ...(event.target ? { target: event.target } : {}),
    })),
  };
}
