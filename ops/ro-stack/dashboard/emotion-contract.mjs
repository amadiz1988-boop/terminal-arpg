// G8L-239 authoritative Player emotes, G8L-211 chat p2 actions. Pure rules shared by the Dashboard route, the
// browser pad (chat-emotes.mjs) and tests. Outbound: one session-bound PA command, social_emotion (rAthena
// clif_emotion) or social_action (sit / stand / turn, rAthena clif_parse_ActionRequest / clif_parse_ChangeDir).
// Neither is a chat line (user 12/06, anti-flood): the bubble or the move shows only on the character, so there is
// no feed reader here; the pad follows its own command to the Native result.
import { PublicChatError } from './public-chat-contract.mjs';
import LegacyEmotions from './vendor/rbl/DB/Emotions.js';

export const EMOTION_ACTION = 'social_emotion';
export const MOTION_ACTION = 'social_action';
// Native social_emotion confirms with a pa-emotion-v1 receipt (persistent_agent_social.cpp, bdb3082a; production
// Native bd2c8188 contains it, G8L-211 chat p1 1a). Passing false keeps the fail-closed path for callers that need it.
export const EMOTION_NATIVE_RECEIPT = true;
// Server-constructed PA actions (never accepted from request JSON).
export const EMOTION_ACTIONS = new Set([EMOTION_ACTION, MOTION_ACTION]);
// roBrowserLegacy's emoticon window (UI/Components/Emoticons/Emoticons.js:283-301): DB/Emotions.js `order` is the
// window's slot -> emotion.spr action; the slot's /command names the rAthena emotion_type sent (ProcessCommand ->
// CZ_REQ_EMOTION). id = emotion_type (what Native social_emotion_allowed accepts), sprite = emotion.act action.
export const EMOTION_CATALOG = Object.freeze(Object.keys(LegacyEmotions.order).map(Number).sort((a, b) => a - b)
  .map((slot) => {
    const sprite = LegacyEmotions.order[slot], command = LegacyEmotions.names[sprite];
    return Object.freeze({ id: LegacyEmotions.commands[command], sprite, command });
  }));
const catalogById = new Map(EMOTION_CATALOG.map((entry) => [entry.id, entry]));
export const emotionById = (id) => catalogById.get(typeof id === 'string' && /^\d{1,3}$/.test(id) ? Number(id) : id) ?? null;
// roBrowserLegacy src/Controls/ProcessCommand.js player moves: stand / sit :266-283 (CZ_REQUEST_ACT 3 / 2),
// doridori :286-320 (head side to side), bangbang :322-337 (turn +1), bingbing :339-354 (turn +7). Nothing else there moves the character.
export const MOTIONS = Object.freeze(['sit', 'stand', 'doridori', 'bangbang', 'bingbing']);

const commandIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const identityFields = ['accountId', 'account', 'charId', 'characterId', 'char', 'actor', 'sender', 'senderCharId'];

export function normalizeEmotionRequest(body, newCommandId, nativeReceipt = EMOTION_NATIVE_RECEIPT) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || body.action !== 'emotion')
    throw new PublicChatError(422, 'CHAT_REQUEST_INVALID');
  if (identityFields.some((key) => Object.hasOwn(body, key)))
    throw new PublicChatError(422, 'CHAT_IDENTITY_FIELD_FORBIDDEN');
  if (!nativeReceipt) throw new PublicChatError(501, 'CAPABILITY_NOT_NATIVE');
  // Exactly one of: an emote (emotionId) or an action (motion).
  const motion = Object.hasOwn(body, 'motion');
  if (motion === Object.hasOwn(body, 'emotionId')) throw new PublicChatError(422, 'CHAT_REQUEST_INVALID');
  if (motion ? !MOTIONS.includes(body.motion) : typeof body.emotionId !== 'number' || !catalogById.has(body.emotionId))
    throw new PublicChatError(422, motion ? 'MOTION_NOT_ALLOWED' : 'EMOTION_NOT_ALLOWED');
  const supplied = body.commandId === undefined ? null : String(body.commandId).toLowerCase();
  if (supplied !== null && !commandIdPattern.test(supplied))
    throw new PublicChatError(422, 'invalid_command_id');
  return { commandId: supplied ?? String(newCommandId()).toLowerCase(),
    ...(motion ? { action: MOTION_ACTION, payload: { motion: body.motion } } : { action: EMOTION_ACTION, payload: { emotionId: body.emotionId } }) };
}

// Same resident SERVER_AGENT actor rules as public text, plus Native receipts.
export function emotionCapability(textCapability, nativeReceipt = EMOTION_NATIVE_RECEIPT) {
  if (!nativeReceipt) return { outbound: false, inbound: false, reason: 'CAPABILITY_NOT_NATIVE' };
  return { outbound: textCapability?.outbound === true, inbound: true, reason: textCapability?.outbound === true ? null : (textCapability?.reason ?? 'CHAT_ACTOR_UNAVAILABLE') };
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
    // Existing Dashboard social limiter ('emotion' key, emotes and actions alike); Native keeps its own
    // emotionlasttime rule for both and answers EMOTION_RATE_LIMITED / ACTION_RATE_LIMITED.
    enforceRateLimit(account.accountId, 'emotion');
    const command = await queueCommand(account, Number(account.characterId), {
      action: request.action, commandId: request.commandId, expectedRevision: capability.stateRow.revision,
    }, request.payload);
    return { commandId: command.commandId, status: command.status, transport: 'persistent_agent_command' };
  };
}
