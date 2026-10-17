// Player text for a refused or failed World Map teleport. The table is SERVICE_ENTRY_MESSAGES (one table);
// this adds the unknown-code fallback and exposes it to the classic-script app.js (farmTargetBlockedMessage).
import { SERVICE_ENTRY_MESSAGES } from './service-entry-messages.mjs';
export const TELEPORT_GENERIC_MESSAGE = '傳送沒有完成，請稍後再重試。';
// Codes the shared table words for "go to a service" (or does not carry yet) but that a World Map teleport also gets
// (process_world_map_teleport admission / char restart). The teleport path words them for teleporting.
const TELEPORT_CONTEXT_MESSAGES = Object.freeze({
  invalid_transition: '角色目前正在進行其他行動（任務、對話、移動或自動行動），無法傳送，請等目前行動結束後再重試。',
  ownership_conflict: '角色目前由其他控制端操作，無法傳送。',
  already_owned: '角色目前由其他控制端操作，無法傳送。',
  active_client: '角色目前在遊戲客戶端登入中，無法由網頁傳送。',
  active_openkore: '角色目前由舊版自動程式控制，無法傳送。',
  agent_not_owner: '角色自主尚未接管此角色，請先確認角色自主狀態後再傳送。',
  // Native CANCELLED row: PREPAREd, never committed; the character may already be at the destination. Do not invite a blind resend.
  RUNTIME_RESTARTED_RESULT_UNKNOWN: '伺服器重新啟動，傳送結果無法確認（角色可能已到達目的地），沒有扣費。請先查看角色目前所在的地圖，再決定要不要重新傳送。',
});
// A bare reason code (WORLD_MAP_FOO, farm_bar); prose and Chinese text are the caller's own wording.
const REASON_CODE = /^[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)*$/;
export function teleportReasonMessage(reason) {
  const text = String(reason ?? '').trim();
  if (!text) return TELEPORT_GENERIC_MESSAGE;
  if (Object.hasOwn(TELEPORT_CONTEXT_MESSAGES, text)) return TELEPORT_CONTEXT_MESSAGES[text];
  if (Object.hasOwn(SERVICE_ENTRY_MESSAGES, text)) return SERVICE_ENTRY_MESSAGES[text];
  return REASON_CODE.test(text) ? TELEPORT_GENERIC_MESSAGE : text;
}
globalThis.teleportReasonMessage = teleportReasonMessage;
