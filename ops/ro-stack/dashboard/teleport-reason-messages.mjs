// Player text for a refused or failed World Map teleport. The table is SERVICE_ENTRY_MESSAGES (one table);
// this adds the unknown-code fallback and exposes it to the classic-script app.js (teleportBlockedMessage, farmTargetBlockedMessage).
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
  // Native CANCELLED row (RUNTIME_RESTARTED_RESULT_UNKNOWN) and its still-open ACCEPTED row (WORLD_MAP_TELEPORT_RESULT_UNKNOWN):
  // since Native #77 (I-34) the map has already moved and charged, so the character may be at the destination AND the fee taken.
  // Never promise "no charge"; the position and Zeny pushes make the screen right, the player checks them before resending.
  RUNTIME_RESTARTED_RESULT_UNKNOWN: '伺服器重新啟動，傳送結果未定，目前無法確認：角色可能已到達目的地，也可能已經扣費。確認後畫面會自動更新；請先查看角色目前所在的地圖與 Zeny，再決定要不要重新傳送。',
  WORLD_MAP_TELEPORT_RESULT_UNKNOWN: '伺服器連線中斷，傳送結果確認中：角色可能已到達目的地，也可能已經扣費。確認後畫面會自動更新；請先查看角色目前所在的地圖與 Zeny，再決定要不要重新傳送。',
});
// A bare reason code (WORLD_MAP_FOO, farm_bar); prose and Chinese text are the caller's own wording.
const REASON_CODE = /^[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)*$/;
// The teleport wording of a code the teleport table knows, undefined for any other (the hunt buttons use this: a code that is not a
// teleport is not called "傳送沒有完成").
export function teleportCodeMessage(reason) {
  const text = String(reason ?? '').trim();
  if (Object.hasOwn(TELEPORT_CONTEXT_MESSAGES, text)) return TELEPORT_CONTEXT_MESSAGES[text];
  if (Object.hasOwn(SERVICE_ENTRY_MESSAGES, text)) return SERVICE_ENTRY_MESSAGES[text];
  return undefined;
}
export function teleportReasonMessage(reason) {
  const text = String(reason ?? '').trim();
  if (!text) return TELEPORT_GENERIC_MESSAGE;
  return teleportCodeMessage(text) ?? (REASON_CODE.test(text) ? TELEPORT_GENERIC_MESSAGE : text);
}
globalThis.teleportReasonMessage = teleportReasonMessage;
globalThis.teleportCodeMessage = teleportCodeMessage;
