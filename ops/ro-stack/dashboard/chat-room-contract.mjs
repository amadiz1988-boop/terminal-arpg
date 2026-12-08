// G8L-211 chat room P1 (Web). Pure rules shared by the Dashboard route, the browser room window (chat-room.mjs) and tests.
// Outbound: one session-bound PA command, Native social_chatroom_create / _join / _leave (ghost-island-rathena #334,
// persistent_agent_social.cpp process_chatroom_command -> rAthena chat_createpcchat / chat_joinchat / chat_leavechat).
// The result is Native's: the character's chatroom field (full / delta) and t:"social" room events; nothing is read back here.
import { PublicChatError } from './public-chat-contract.mjs';

export const CHATROOM_CREATE = 'social_chatroom_create';
export const CHATROOM_JOIN = 'social_chatroom_join';
export const CHATROOM_LEAVE = 'social_chatroom_leave';
// Server-constructed PA actions (never accepted from request JSON on the ownership route).
export const CHATROOM_ACTIONS = new Set([CHATROOM_CREATE, CHATROOM_JOIN, CHATROOM_LEAVE]);
const OPS = Object.freeze({ create: CHATROOM_CREATE, join: CHATROOM_JOIN, leave: CHATROOM_LEAVE });
// Native's payload rule (conf/persistent_agent_commands.json social_chatroom_create; rAthena CHATROOM_TITLE_SIZE 36+1,
// CHATROOM_PASS_SIZE 8+1, MAX_CHAT_USERS 20): title 1..36 bytes, password 0..8 bytes, no control byte, limit 1..20.
export const CHATROOM_TITLE_MAX_BYTES = 36;
export const CHATROOM_PASS_MAX_BYTES = 8;
export const CHATROOM_LIMIT_MAX = 20;
// roBrowserLegacy UI/Components/ChatRoomCreate/ChatRoomCreate.html:28-32: the limit choices of the original window.
export const CHATROOM_LIMITS = Object.freeze([2, 4, 8, 12, 20]);
// User 12/08: someone entering plays the original data/wav/버튼소리.wav (Legacy WhisperBox.js:95 plays it for a whisper; the Web
// already ships it byte for byte as ui_button_original.wav, sha256 9750cba0...), someone leaving data/wav/버튼소리_.wav.
export const CHATROOM_SOUNDS = Object.freeze({ enter: 'ui_button_original.wav', leave: '버튼소리_.wav' });

const commandIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const identityFields = ['accountId', 'account', 'charId', 'characterId', 'char', 'actor', 'sender', 'senderCharId'];
const bytes = (text) => new TextEncoder().encode(text).length;
// A C0 control byte or DEL (written without a regex literal: oxlint no-control-regex).
const control = { test: (text) => [...text].some((ch) => ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f) };

// A text Native takes (empty only where allowed); returns the refusal code or null.
export function chatroomTextRefusal(text, max, emptyOk) {
  if (typeof text !== 'string') return 'CHATROOM_REQUEST_INVALID';
  if (!text) return emptyOk ? null : 'CHATROOM_TITLE_EMPTY';
  if (control.test(text)) return 'CHATROOM_TEXT_CONTROL_CHARACTER';
  return bytes(text) > max ? (max === CHATROOM_TITLE_MAX_BYTES ? 'CHATROOM_TITLE_TOO_LONG' : 'CHATROOM_PASSWORD_TOO_LONG') : null;
}

export function normalizeChatroomRequest(body, newCommandId) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || body.action !== 'chatroom' || !Object.hasOwn(OPS, body.op))
    throw new PublicChatError(422, 'CHATROOM_REQUEST_INVALID');
  if (identityFields.some((key) => Object.hasOwn(body, key)))
    throw new PublicChatError(422, 'CHAT_IDENTITY_FIELD_FORBIDDEN');
  const payload = {};
  if (body.op === 'create') {
    const title = typeof body.title === 'string' ? body.title.trim() : body.title;
    const refusal = chatroomTextRefusal(title, CHATROOM_TITLE_MAX_BYTES, false);
    if (refusal) throw new PublicChatError(422, refusal);
    if (!Number.isSafeInteger(body.limit) || body.limit < 1 || body.limit > CHATROOM_LIMIT_MAX)
      throw new PublicChatError(422, 'CHATROOM_LIMIT_INVALID');
    if (typeof body.public !== 'boolean') throw new PublicChatError(422, 'CHATROOM_REQUEST_INVALID');
    Object.assign(payload, { title, limit: body.limit, public: body.public });
  }
  if (body.op === 'join') {
    if (!Number.isSafeInteger(body.chatId) || body.chatId <= 0 || body.chatId > 0xffffffff)
      throw new PublicChatError(422, 'CHATROOM_REQUEST_INVALID');
    payload.chatId = body.chatId;
  }
  if (body.op === 'leave') {
    if (Object.hasOwn(body, 'password')) throw new PublicChatError(422, 'CHATROOM_REQUEST_INVALID');
  } else if (body.password !== undefined && body.password !== '') {
    const refusal = chatroomTextRefusal(body.password, CHATROOM_PASS_MAX_BYTES, true);
    if (refusal) throw new PublicChatError(422, refusal);
    payload.password = body.password;
  }
  const supplied = body.commandId === undefined ? null : String(body.commandId).toLowerCase();
  if (supplied !== null && !commandIdPattern.test(supplied)) throw new PublicChatError(422, 'invalid_command_id');
  return { commandId: supplied ?? String(newCommandId()).toLowerCase(), action: OPS[body.op], payload };
}

// Dashboard wiring (dependencies injected so dashboard.mjs stays a thin router), the same actor rule as public text.
export function createChatroomSubmit({ readCapability, enforceRateLimit, queueCommand, newCommandId, HttpError, serverAgentOwner }) {
  return async function submitChatroom(account, body) {
    const request = normalizeChatroomRequest(body, newCommandId);
    const capability = await readCapability(account);
    if (!capability.outbound) {
      if (capability.reason === 'CAPABILITY_NOT_NATIVE' && capability.stateRow?.controlOwner !== serverAgentOwner)
        throw new HttpError(409, 'LEGACY_OPENKORE_MIGRATION_REQUIRED');
      throw new HttpError(409, capability.reason);
    }
    enforceRateLimit(account.accountId, 'chatroom');
    const command = await queueCommand(account, Number(account.characterId), {
      action: request.action, commandId: request.commandId, expectedRevision: capability.stateRow.revision,
    }, request.payload);
    return { commandId: command.commandId, status: command.status, transport: 'persistent_agent_command' };
  };
}

// Native's chatroom field ({chatId,title,limit,users,public,owner} | null); anything else is not a room.
export function chatroomField(value) {
  if (!value || typeof value !== 'object' || !Number.isSafeInteger(value.chatId) || value.chatId <= 0) return null;
  return { chatId: value.chatId, title: String(value.title ?? ''), limit: Number(value.limit) || 0, users: Number(value.users) || 0,
    public: value.public !== false, owner: value.owner === true };
}

// A social event that belongs to the room window, not the chat feed (rAthena: a member reads room lines only in its room
// window, AREA_CHAT_WOC skips it): Native's room lines (channel chatroom), member / owner / status / close events, and the
// player's own room lines read back from its receipt (scope chat_room, selectPublicChatFeed).
export const isChatroomEvent = (entry) => entry?.type === 'chatroom' || (entry?.type === 'chat' && entry.channel === 'chatroom');

// Whose entering or leaving rings (user 12/08): another member's enter / exit / kick; never the player's own.
export function chatroomSound(entry) {
  if (entry?.type !== 'chatroom' || entry.self === true) return null;
  if (entry.kind === 'enter') return 'enter';
  return entry.kind === 'exit' || entry.kind === 'kick' ? 'leave' : null;
}
