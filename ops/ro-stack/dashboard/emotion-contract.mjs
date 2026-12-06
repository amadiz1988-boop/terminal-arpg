// G8L-239 authoritative Player emotes. Pure rules shared by the Dashboard
// route, the browser picker (chat-emotes.mjs) and tests. Outbound: one
// session-bound social_emotion PA command; rAthena clif_emotion shows it.
// Inbound: only Native-confirmed emotion receipts addressed to the viewer.
import {
  PUBLIC_CHAT_FEED_LIMIT, PublicChatError, decodePublicChatCursor, encodePublicChatCursor,
} from './public-chat-contract.mjs';

export const EMOTION_ACTION = 'social_emotion';
export const EMOTION_RECEIPT_SCHEMA = 'pa-emotion-v1';
export const EMOTION_AUTHORITY = 'rathena.clif_emotion';
// Native social_emotion confirms with the EMOTION_RECEIPT_SCHEMA receipt
// (persistent_agent_social.cpp emotion_receipt, bdb3082a; production Native
// bd2c8188 contains it, G8L-211 chat p1 1a). Passing false keeps the
// fail-closed path for callers that need it.
export const EMOTION_NATIVE_RECEIPT = true;
// Server-constructed PA actions (never accepted from request JSON).
export const EMOTION_ACTIONS = new Set([EMOTION_ACTION]);
// Exactly the ids Native social_emotion_allowed() accepts (ghost-island-rathena
// src/map/persistent_agent.cpp), same as the legacy status-export.pl allowlist.
// `et` is the rAthena enum emotion_type name (src/map/clif.hpp). symbol, label
// and source are the existing Dashboard palette (source = OpenKore name).
export const EMOTION_CATALOG = Object.freeze([
  { id: 0, et: 'ET_SURPRISE', symbol: '❗', label: '驚嘆', source: '*!*' },
  { id: 1, et: 'ET_QUESTION', symbol: '❓', label: '疑問', source: '*?*' },
  { id: 2, et: 'ET_DELIGHT', symbol: '♪', label: '開心', source: '*Whistling*' },
  { id: 3, et: 'ET_THROB', symbol: '♥', label: '愛心', source: '*Heart*' },
  { id: 4, et: 'ET_SWEAT', symbol: '💧', label: '流汗', source: '*Sweat*' },
  { id: 5, et: 'ET_AHA', symbol: '💡', label: '靈感', source: '*Idea*' },
  { id: 7, et: 'ET_ANGER', symbol: '💢', label: '碎念', source: '*Grumble*' },
  { id: 9, et: 'ET_THINK', symbol: '…', label: '無言', source: '*...*' },
  { id: 10, et: 'ET_SCISSOR', symbol: '✌', label: '勝利', source: '*Peace*' },
  { id: 12, et: 'ET_WRAP', symbol: '👋', label: '揮手', source: '*Wave*' },
  { id: 14, et: 'ET_BIGTHROB', symbol: '💕', label: '喜愛', source: '*Love*' },
  { id: 15, et: 'ET_THANKS', symbol: '🙏', label: '感謝', source: '*Thanks*' },
  { id: 16, et: 'ET_KEK', symbol: '😭', label: '大哭', source: '*Wah*' },
  { id: 17, et: 'ET_SORRY', symbol: '🙇', label: '抱歉', source: '*Sorry*' },
  { id: 20, et: 'ET_SCRATCH', symbol: '🤔', label: '思考', source: '*Hmm*' },
  { id: 21, et: 'ET_BEST', symbol: '👍', label: '稱讚', source: '*Nice One*' },
  { id: 23, et: 'ET_HUK', symbol: '😲', label: '驚訝', source: '*Omg*' },
  { id: 26, et: 'ET_HELP', symbol: '🆘', label: '求救', source: '*Help*' },
  { id: 28, et: 'ET_CRY', symbol: '😢', label: '哭泣', source: '*Sob*' },
  { id: 29, et: 'ET_KIK', symbol: 'GG', label: '好遊戲', source: '*Good Game*' },
  { id: 30, et: 'ET_CHUP', symbol: '💋', label: '親吻', source: '*Kiss*' },
  { id: 33, et: 'ET_OK', symbol: '👌', label: '確定', source: '*Ok*' },
  { id: 36, et: 'ET_STARE', symbol: '😠', label: '生氣', source: '*Angry*' },
  { id: 45, et: 'ET_SLEEPY', symbol: '🥱', label: '打哈欠', source: '*Yawn*' },
  { id: 46, et: 'ET_CONGRATULATION', symbol: '🎉', label: '恭喜', source: '*Congratulations*' },
].map((entry) => Object.freeze(entry)));
const catalogById = new Map(EMOTION_CATALOG.map((entry) => [entry.id, entry]));
export const emotionById = (id) => catalogById.get(Number(id)) ?? null;

const commandIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const identityFields = ['accountId', 'account', 'charId', 'characterId', 'char', 'actor', 'sender', 'senderCharId'];

export function normalizeEmotionRequest(body, newCommandId, nativeReceipt = EMOTION_NATIVE_RECEIPT) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || body.action !== 'emotion')
    throw new PublicChatError(422, 'CHAT_REQUEST_INVALID');
  if (identityFields.some((key) => Object.hasOwn(body, key)))
    throw new PublicChatError(422, 'CHAT_IDENTITY_FIELD_FORBIDDEN');
  if (!nativeReceipt) throw new PublicChatError(501, 'CAPABILITY_NOT_NATIVE');
  if (typeof body.emotionId !== 'number' || !catalogById.has(body.emotionId))
    throw new PublicChatError(422, 'EMOTION_NOT_ALLOWED');
  const supplied = body.commandId === undefined ? null : String(body.commandId).toLowerCase();
  if (supplied !== null && !commandIdPattern.test(supplied))
    throw new PublicChatError(422, 'invalid_command_id');
  return { emotionId: body.emotionId, commandId: supplied ?? String(newCommandId()).toLowerCase(), action: EMOTION_ACTION };
}

// Same resident SERVER_AGENT actor rules as public text, plus Native receipts.
export function emotionCapability(textCapability, nativeReceipt = EMOTION_NATIVE_RECEIPT) {
  if (!nativeReceipt) return { outbound: false, inbound: false, reason: 'CAPABILITY_NOT_NATIVE' };
  return { outbound: textCapability?.outbound === true, inbound: true, reason: textCapability?.outbound === true ? null : (textCapability?.reason ?? 'CHAT_ACTOR_UNAVAILABLE') };
}

function positiveInteger(value) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

// Row: command_id, char_id, confirmed_at ms, decoded result_json text, PA action.
export function parseEmotionReceipt([commandId, charId, at, receiptText, action = EMOTION_ACTION]) {
  const sender = positiveInteger(charId), when = positiveInteger(at);
  if (action !== EMOTION_ACTION || !commandIdPattern.test(String(commandId ?? '')) || !sender || !when) return null;
  let receipt;
  try { receipt = JSON.parse(receiptText); } catch { return null; }
  if (receipt?.schema !== EMOTION_RECEIPT_SCHEMA || receipt.scope !== 'area' || receipt.authority !== EMOTION_AUTHORITY ||
      positiveInteger(receipt.charId) !== sender || !positiveInteger(receipt.accountId) ||
      typeof receipt.emotionId !== 'number' || !catalogById.has(receipt.emotionId) ||
      typeof receipt.sender !== 'string' || !receipt.sender ||
      typeof receipt.map !== 'string' || !/^[a-z0-9_@-]{1,31}$/i.test(receipt.map) ||
      !Array.isArray(receipt.recipients) || !receipt.recipients.every((id) => positiveInteger(id)))
    return null;
  return {
    commandId: String(commandId), senderCharId: sender, sender: receipt.sender, map: receipt.map,
    emotionId: receipt.emotionId, at: when, recipients: new Set(receipt.recipients.map(Number)),
  };
}

export function emotionVisible(event, viewerCharId) {
  const viewer = positiveInteger(viewerCharId);
  return Boolean(event && viewer) && (event.senderCharId === viewer || event.recipients.has(viewer));
}

const compareKey = (a, b) => a.at - b.at || (a.commandId < b.commandId ? -1 : a.commandId > b.commandId ? 1 : 0);

// Emotion receipts share the chat cursor key space (confirmed_at, command_id)
// of persistent_agent_command, so they merge into the chat feed under one
// cursor. A stream that hit the limit caps the merged window at its last row,
// so the returned cursor never skips rows of the other stream.
export function mergeEmotionFeed(chat, rows, viewerCharId, cursorText, limit = PUBLIC_CHAT_FEED_LIMIT) {
  const seen = new Set(), visible = [];
  for (const row of rows) {
    const event = parseEmotionReceipt(row);
    if (!event || seen.has(event.commandId) || !emotionVisible(event, viewerCharId)) continue;
    seen.add(event.commandId);
    visible.push(event);
  }
  visible.sort(compareKey);
  const cursor = decodePublicChatCursor(cursorText);
  const emotions = (cursor ? visible.filter((event) => compareKey(event, cursor) > 0).slice(0, limit) : visible.slice(-limit))
    .map((event) => ({
      type: 'emotion', channel: 'public', sender: event.sender, emotionId: event.emotionId,
      message: emotionById(event.emotionId).label, at: event.at, commandId: event.commandId, map: event.map,
      own: event.senderCharId === Number(viewerCharId),
    }));
  let merged = [...chat.events, ...emotions].sort(compareKey);
  if (cursor) {
    const caps = [chat.events, emotions].filter((events) => events.length >= limit).map((events) => events.at(-1));
    const cap = caps.sort(compareKey)[0];
    if (cap) merged = merged.filter((event) => compareKey(event, cap) <= 0);
  } else merged = merged.slice(-limit);
  const last = merged.at(-1);
  return { ...chat, events: merged, cursor: last ? encodePublicChatCursor(last) : chat.cursor };
}

// Dashboard wiring (dependencies injected so dashboard.mjs stays a thin router).
export function createEmotionSubmit({ readCapability, enforceRateLimit, queueCommand, newCommandId, HttpError, serverAgentOwner,
  nativeReceipt = EMOTION_NATIVE_RECEIPT }) {
  return async function submitEmotion(account, body) {
    const request = normalizeEmotionRequest(body, newCommandId, nativeReceipt);
    const capability = await readCapability(account);
    if (!capability.outbound) {
      if (capability.reason === 'CAPABILITY_NOT_NATIVE' && capability.stateRow?.controlOwner !== serverAgentOwner)
        throw new HttpError(409, 'LEGACY_OPENKORE_MIGRATION_REQUIRED');
      throw new HttpError(409, capability.reason);
    }
    // Existing Dashboard social limiter ('emotion' key); Native keeps its own
    // emotionlasttime rule and answers EMOTION_RATE_LIMITED.
    enforceRateLimit(account.accountId, 'emotion');
    const command = await queueCommand(account, Number(account.characterId), {
      action: request.action, commandId: request.commandId, expectedRevision: capability.stateRow.revision,
    }, { emotionId: request.emotionId });
    return { commandId: command.commandId, status: command.status, transport: 'persistent_agent_command' };
  };
}
export function emotionFeedSql(viewer, windowMinutes) {
  return `SELECT c.command_id,c.char_id,ROUND(UNIX_TIMESTAMP(c.confirmed_at)*1000),HEX(c.result_json),c.action FROM persistent_agent_live_status s STRAIGHT_JOIN persistent_agent_command c FORCE INDEX (ix_agent_command_pending) ON c.char_id=s.char_id AND c.command_status='CONFIRMED' AND c.requested_at>=CURRENT_TIMESTAMP(3)-INTERVAL ${Number(windowMinutes)} MINUTE WHERE (s.resident=1 OR s.char_id=${Number(viewer)}) AND c.action IN ('${EMOTION_ACTION}') AND c.result_json IS NOT NULL ORDER BY c.confirmed_at,c.command_id LIMIT 600;`;
}
// Wraps the chat feed reader; without Native receipts it is the chat reader itself.
export function createEmotionFeed({ sql, decodeHexText, windowMinutes, nativeReceipt = EMOTION_NATIVE_RECEIPT }) {
  return (account, readChat) => async (cursorText) => {
    const chat = await readChat(cursorText);
    if (!nativeReceipt) return chat;
    const viewer = Number(account.characterId);
    const output = await sql(emotionFeedSql(viewer, windowMinutes));
    const rows = (output ? output.split(/\r?\n/) : []).filter(Boolean).map((line) => {
      const [commandId, charId, at, hex, action] = line.split('\t');
      let text = '';
      try { text = decodeHexText(hex); } catch { text = ''; }
      return [commandId, charId, at, text, action];
    });
    return mergeEmotionFeed(chat, rows, viewer, cursorText);
  };
}
