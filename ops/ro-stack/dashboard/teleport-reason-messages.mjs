// Player text for a refused or failed World Map teleport. The words are the reason-text.json scopes teleport > serviceEntry (one table);
// this adds the unknown-code fallback and exposes it to the classic-script app.js (teleportBlockedMessage, farmTargetBlockedMessage).
import { ReasonText } from './reason-text.generated.mjs';
export const TELEPORT_GENERIC_MESSAGE = '傳送沒有完成，請稍後再重試。';
// Codes the service-entry scope words for "go to a service" (or does not carry yet) but that a World Map teleport also gets
// (process_world_map_teleport admission / char restart): the `teleport` scope of reason-text.json words them for teleporting (chain teleport > serviceEntry).
// A bare reason code (WORLD_MAP_FOO, farm_bar); prose and Chinese text are the caller's own wording.
const REASON_CODE = /^[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)*$/;
// The teleport wording of a code the teleport table knows, undefined for any other (the hunt buttons use this: a code that is not a
// teleport is not called "傳送沒有完成").
export function teleportCodeMessage(reason) {
  return ReasonText.known(String(reason ?? '').trim(), 'teleport');
}
export function teleportReasonMessage(reason) {
  const text = String(reason ?? '').trim();
  if (!text) return TELEPORT_GENERIC_MESSAGE;
  return teleportCodeMessage(text) ?? (REASON_CODE.test(text) ? TELEPORT_GENERIC_MESSAGE : text);
}
globalThis.teleportReasonMessage = teleportReasonMessage;
globalThis.teleportCodeMessage = teleportCodeMessage;
