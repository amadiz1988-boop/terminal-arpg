// G8L-244 Player voice messages. Pure rules shared by the voice service and
// tests. Outbound: the Web stores the clip, then queues one session-bound
// social_voice PA command. Native rAthena admits it and confirms a pa-voice-v1
// receipt that names the area recipients (minus its ignore list). Only the
// sender and those recipients, minus the viewer's Web block list, may play it.
import {
  PUBLIC_CHAT_EMPTY_CURSOR, PUBLIC_CHAT_FEED_LIMIT, decodePublicChatCursor, encodePublicChatCursor,
} from './public-chat-contract.mjs';

export const VOICE_ACTION = 'social_voice';
export const VOICE_RECEIPT_SCHEMA = 'pa-voice-v1';
export const VOICE_RECEIPT_AUTHORITY = 'rathena.persistent_agent.voice_area';
// Existing limits of the pre-G8L-244 voice path (docs/RO_CHAT_CHANNEL_AND_VOICE.md).
export const VOICE_MIN_DURATION_MS = 250;
export const VOICE_MAX_DURATION_MS = 30000;
export const VOICE_MIN_BYTES = 128;
export const VOICE_MAX_BYTES = 1024 * 1024;
// enforceSocialRateLimit already spaces 'voice' at 3000 ms per account.
export const VOICE_RATE_LIMIT_KEY = 'voice';
// rAthena MAX_IGNORE_LIST (src/map/map.hpp) bounds the Web block list too.
export const VOICE_BLOCK_LIST_MAX = 20;
// OPEN QUESTION (G8L-244): no retention value exists in either repo. While it
// is null the feature stays closed and stored clips are purged.
export const VOICE_RETENTION_MS = null;
// Fail-closed release flag: flips to true only after Native live tests pass.
export const VOICE_NATIVE_LIVE_VERIFIED = false;
export const VOICE_REPORT_REASONS = Object.freeze(['harassment', 'spam', 'inappropriate', 'other']);
export const VOICE_TYPES = new Map([
  ['audio/webm', 'webm'],
  ['audio/ogg', 'ogg'],
  ['audio/mp4', 'm4a'],
  ['audio/aac', 'aac'],
]);
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Player-facing text per code; the HTTP body carries both.
export const VOICE_ERROR_TEXTS = Object.freeze({
  VOICE_NATIVE_UNVERIFIED: '語音訊息尚未開放',
  VOICE_RETENTION_UNSET: '語音訊息尚未開放',
  VOICE_FORMAT_UNSUPPORTED: '語音格式不支援',
  VOICE_FORMAT_MISMATCH: '語音格式不支援',
  VOICE_DURATION_INVALID: '語音長度需介於 0.25 至 30 秒',
  VOICE_TOO_LARGE: '語音檔案太大',
  VOICE_EMPTY: '沒有錄到聲音',
  VOICE_NOT_FOUND: '語音訊息不存在或已過期',
  VOICE_REPORT_REASON_INVALID: '請選擇檢舉原因',
  VOICE_BLOCK_LIST_FULL: '封鎖名單已滿',
  VOICE_BLOCK_NAME_INVALID: '角色名稱不正確',
  VOICE_SENDER_MUTED: '角色目前被禁言',
  VOICE_SENDER_IN_CHAT_ROOM: '在聊天室中無法傳送語音',
  VOICE_REJECTED_BY_NATIVE_POLICY: '遊戲伺服器拒絕此語音',
  CHAT_CHARACTER_OFFLINE: '角色目前不在線上，暫時無法發言',
  CHAT_ACTOR_UNAVAILABLE: '角色狀態無法確認，暫時無法發言',
  CHAT_REVISION_UNAVAILABLE: '角色狀態無法確認，暫時無法發言',
  CAPABILITY_NOT_NATIVE: '此角色尚未切換到伺服器代理，暫時無法傳送語音',
});
export const VOICE_FEATURE_CLOSED_REASONS = Object.freeze(['VOICE_NATIVE_UNVERIFIED', 'VOICE_RETENTION_UNSET']);

export class VoiceError extends Error {
  constructor(statusCode, code) {
    super(code);
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function voiceErrorBody(code) {
  return { error: VOICE_ERROR_TEXTS[code] ?? '語音訊息操作失敗', code };
}

export function isVoiceId(value) {
  return uuidPattern.test(String(value ?? ''));
}

// Production uses the constants above. Only the isolated test runtime may
// open the feature, and only with an explicit retention.
export function resolveVoiceConfig({ runtimeMode, env = {} }) {
  if (runtimeMode === 'isolated-test' && env.RO_VOICE_TEST_ENABLED === '1') {
    const minutes = Number(env.RO_VOICE_TEST_RETENTION_MINUTES);
    return {
      verified: true,
      retentionMs: Number.isSafeInteger(minutes) && minutes > 0 ? minutes * 60000 : null,
    };
  }
  return { verified: VOICE_NATIVE_LIVE_VERIFIED === true, retentionMs: VOICE_RETENTION_MS };
}

export function voiceFeatureReason(config) {
  if (config?.verified !== true) return 'VOICE_NATIVE_UNVERIFIED';
  if (!Number.isSafeInteger(config.retentionMs) || config.retentionMs <= 0) return 'VOICE_RETENTION_UNSET';
  return null;
}

// Outbound needs the feature open and the same proof as public text.
export function voiceCapability(config, publicCapability) {
  const featureReason = voiceFeatureReason(config);
  if (featureReason) return { outbound: false, reason: featureReason };
  if (publicCapability?.outbound !== true)
    return { outbound: false, reason: publicCapability?.reason ?? 'CHAT_ACTOR_UNAVAILABLE' };
  return { outbound: true, reason: null };
}

function startsWith(data, bytes, offset = 0) {
  return data.length >= offset + bytes.length && bytes.every((byte, index) => data[offset + index] === byte);
}
// The declared MIME must match the container signature, so a stored clip can
// never be served as anything other than audio.
export function voiceSignatureMatches(mime, data) {
  if (!Buffer.isBuffer(data)) return false;
  if (mime === 'audio/webm') return startsWith(data, [0x1a, 0x45, 0xdf, 0xa3]);
  if (mime === 'audio/ogg') return startsWith(data, [0x4f, 0x67, 0x67, 0x53]);
  if (mime === 'audio/mp4') return startsWith(data, [0x66, 0x74, 0x79, 0x70], 4);
  if (mime === 'audio/aac') return data.length > 1 && data[0] === 0xff && (data[1] & 0xf0) === 0xf0;
  return false;
}

export function normalizeVoiceUpload(headers) {
  const mime = String(headers?.['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  const extension = VOICE_TYPES.get(mime);
  if (!extension) throw new VoiceError(415, 'VOICE_FORMAT_UNSUPPORTED');
  const durationText = String(headers?.['x-ro-voice-duration'] ?? '');
  const durationMs = /^\d{1,6}$/.test(durationText) ? Number(durationText) : NaN;
  if (!(durationMs >= VOICE_MIN_DURATION_MS && durationMs <= VOICE_MAX_DURATION_MS))
    throw new VoiceError(422, 'VOICE_DURATION_INVALID');
  const declared = Number(headers?.['content-length'] ?? 0);
  if (declared > VOICE_MAX_BYTES) throw new VoiceError(413, 'VOICE_TOO_LARGE');
  return { mime, extension, durationMs };
}

export function validateVoiceData(mime, data) {
  if (!Buffer.isBuffer(data) || data.length < VOICE_MIN_BYTES) throw new VoiceError(422, 'VOICE_EMPTY');
  if (data.length > VOICE_MAX_BYTES) throw new VoiceError(413, 'VOICE_TOO_LARGE');
  if (!voiceSignatureMatches(mime, data)) throw new VoiceError(415, 'VOICE_FORMAT_MISMATCH');
}

function positiveInteger(value) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

// Row: command_id, char_id, confirmed_at ms, receipt text, stored voice_id,
// stored char_id, stored created_at ms. The receipt must agree with the row
// the Web stored for that command.
export function parseVoiceReceipt([commandId, charId, at, receiptText, storedVoiceId, storedCharId, createdAt]) {
  const sender = positiveInteger(charId), when = positiveInteger(at), created = positiveInteger(createdAt);
  if (!isVoiceId(commandId) || !sender || !when || !created || positiveInteger(storedCharId) !== sender) return null;
  let receipt;
  try { receipt = JSON.parse(receiptText); } catch { return null; }
  if (receipt?.schema !== VOICE_RECEIPT_SCHEMA || receipt.channel !== 'public' || receipt.scope !== 'area' ||
      receipt.authority !== VOICE_RECEIPT_AUTHORITY ||
      positiveInteger(receipt.charId) !== sender || !positiveInteger(receipt.accountId) ||
      typeof receipt.sender !== 'string' || !receipt.sender ||
      typeof receipt.map !== 'string' || !/^[a-z0-9_@-]{1,31}$/i.test(receipt.map) ||
      !isVoiceId(receipt.voiceId) || receipt.voiceId !== storedVoiceId ||
      !(receipt.durationMs >= VOICE_MIN_DURATION_MS && receipt.durationMs <= VOICE_MAX_DURATION_MS) ||
      !Array.isArray(receipt.recipients) || !receipt.recipients.every((id) => positiveInteger(id)))
    return null;
  return {
    commandId: String(commandId), senderCharId: sender, sender: receipt.sender, map: receipt.map,
    voiceId: receipt.voiceId, durationMs: Math.round(receipt.durationMs), at: when, createdAt: created,
    recipients: new Set(receipt.recipients.map(Number)),
  };
}

export function voiceExpired(event, config, now) {
  if (voiceFeatureReason(config)) return true;
  return !event || event.createdAt + config.retentionMs <= now;
}

// Sender always; otherwise a Native recipient whose account has not blocked
// the sender.
export function voiceVisible(event, viewerCharId, blockedCharIds = new Set()) {
  const viewer = Number(viewerCharId);
  if (!event || !positiveInteger(viewer)) return false;
  if (event.senderCharId === viewer) return true;
  return event.recipients.has(viewer) && !blockedCharIds.has(event.senderCharId);
}

const compareKey = (a, b) => a.at - b.at || (a.commandId < b.commandId ? -1 : a.commandId > b.commandId ? 1 : 0);
export function selectVoiceFeed(rows, viewerCharId, cursorText, {
  blocked = new Set(), config, now, limit = PUBLIC_CHAT_FEED_LIMIT,
} = {}) {
  const seen = new Set(), visible = [];
  for (const row of rows) {
    const event = parseVoiceReceipt(row);
    if (!event || seen.has(event.commandId) || voiceExpired(event, config, now) ||
        !voiceVisible(event, viewerCharId, blocked)) continue;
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
    // Never the recipient list or another character's id.
    events: selected.map((event) => ({
      type: 'voice', channel: 'public', sender: event.sender, message: '語音訊息',
      at: event.at, commandId: event.commandId, voiceId: event.voiceId, durationMs: event.durationMs,
      map: event.map, own: event.senderCharId === Number(viewerCharId),
    })),
  };
}

export function normalizeVoiceReport(body) {
  const reason = String(body?.reason ?? '');
  if (!VOICE_REPORT_REASONS.includes(reason)) throw new VoiceError(422, 'VOICE_REPORT_REASON_INVALID');
  return { reason };
}

// HTTP byte range for <audio> seeking (iOS Safari asks for bytes=0-1 first).
export function voiceByteRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(String(header ?? '').trim());
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start <= end && start < size ? { start, end } : { invalid: true };
}

// The sender's own clips that Native refused, so the Web can say why. Only
// the viewer's rows reach this function (the query filters by char_id).
export function selectOwnVoiceRejections(rows) {
  return rows
    .filter(([voiceId, status, reason]) => isVoiceId(voiceId) && status === 'REJECTED' && /^[A-Za-z_]{1,64}$/.test(String(reason ?? '')))
    .map(([voiceId, , reason]) => ({ voiceId, code: reason, message: VOICE_ERROR_TEXTS[reason] ?? '遊戲伺服器拒絕此語音' }));
}
