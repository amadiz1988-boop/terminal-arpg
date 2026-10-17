// Player text for a refused or failed World Map teleport. The table is SERVICE_ENTRY_MESSAGES (one table);
// this adds the unknown-code fallback and exposes it to the classic-script app.js (farmTargetBlockedMessage).
import { SERVICE_ENTRY_MESSAGES } from './service-entry-messages.mjs';
export const TELEPORT_GENERIC_MESSAGE = '傳送沒有完成，請稍後再重試。';
// A bare reason code (WORLD_MAP_FOO, farm_bar); prose and Chinese text are the caller's own wording.
const REASON_CODE = /^[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)*$/;
export function teleportReasonMessage(reason) {
  const text = String(reason ?? '').trim();
  if (!text) return TELEPORT_GENERIC_MESSAGE;
  if (Object.hasOwn(SERVICE_ENTRY_MESSAGES, text)) return SERVICE_ENTRY_MESSAGES[text];
  return REASON_CODE.test(text) ? TELEPORT_GENERIC_MESSAGE : text;
}
globalThis.teleportReasonMessage = teleportReasonMessage;
