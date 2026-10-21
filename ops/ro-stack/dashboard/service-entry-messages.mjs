// Player text for every service-entry terminal reasonCode (Native reject/fail and Web-side).
// scripts/test-service-entry-messages.mjs fails when a reachable code has no entry here.
import { STANDBY_REASON_TEXT } from './standby-reason-text.mjs';
import { NATIVE_CONTRACT_REASON_MESSAGES } from './native-contract-reason-messages.mjs';
const RETRY = '請稍後再重試。';
export const SERVICE_ENTRY_MESSAGES = Object.freeze({
  ...NATIVE_CONTRACT_REASON_MESSAGES,
  // Native admission (process_service_enter / persistent_agent_state_start_service)
  // Native uses this one code for monster combat, duel (duel_group) and PK (state.killer).
  SERVICE_ENTRY_COMBAT_RESTRICTED: '決鬥或 PK 狀態中無法進入服務。',
  // Pending Native (G8L-197 design Q3, merge-after G8L-191/193): distinct duel and PK rejections.
  // Native does not emit them yet; listed in SERVICE_ENTRY_PENDING_NATIVE_CODES below.
  SERVICE_ENTRY_DUEL_RESTRICTED: '角色正在決鬥中，無法前往服務。請先結束或離開決鬥後再重試。',
  SERVICE_ENTRY_PK_RESTRICTED: '角色處於 PK 狀態，無法前往服務。請等 PK 狀態解除後再重試。',
  SERVICE_ENTRY_ACTIVITY_BUSY: '角色正在執行其他行動（任務、對話、移動、補給或其他服務），請等目前行動結束後再重試。',
  SERVICE_ENTRY_SCHEMA_UNAVAILABLE: '服務資料尚未就緒，' + RETRY,
  SERVICE_ENTRY_NPC_UNAVAILABLE: '服務 NPC 目前無法使用，' + RETRY,
  SERVICE_ENTRY_COOLDOWN: '前往服務的冷卻時間尚未結束，請稍候幾秒再重試。',
  SERVICE_ENTRY_REQUEST_TOO_EARLY: '前往服務的請求過於頻繁，請稍候幾秒再重試。',
  invalid_payload: '服務請求內容無效，請重新整理頁面後再重試。',
  invalid_transition: '角色目前的狀態無法前往服務，請先停止自動行動後再重試。',
  storage_error: '伺服器暫時無法保存角色狀態，' + RETRY,
  not_found: '找不到角色的自動代理狀態，請重新整理頁面後再重試。',
  stale_revision: '角色狀態已更新，請重新整理後再重試。',
  ownership_conflict: '角色目前由其他控制端操作，無法前往服務。',
  already_owned: '角色目前由其他控制端操作，無法前往服務。',
  active_client: '角色目前在遊戲客戶端登入中，無法由網頁前往服務。',
  active_openkore: '角色目前由舊版自動程式控制，無法前往服務。',
  agent_not_owner: '角色自主尚未接管此角色，請先確認角色自主狀態。',
  // Native travel (tick_service_entry / service_approach_ready / restart restore)
  SERVICE_CHARACTER_DEAD: '角色已死亡，請先復活後再前往服務。',
  SERVICE_ENTRY_ORIGIN_CHANGED: '角色在出發前已移動到其他地圖，請重新開啟服務。',
  SERVICE_ENTRY_ARRIVAL_UNCONFIRMED: '無法確認角色已抵達服務位置，請重試核對。',
  SERVICE_ENTRY_FALLBACK_UNAVAILABLE: '目前所在地圖無法傳送到服務處，請移動到一般城鎮或野外後再重試。',
  SERVICE_ENTRY_MAP_RESTRICTED: '目前所在地圖（攻城、對戰或副本）禁止傳送到服務處。',
  SERVICE_ENTRY_TELEPORT_RESTRICTED: '目前所在地圖或角色狀態禁止傳送，請移動到其他地圖後再重試。',
  SERVICE_ENTRY_NO_LEGAL_CELL: '服務處附近沒有可站立的位置，' + RETRY,
  SERVICE_ENTRY_TELEPORT_REJECTED: '傳送到服務處被拒絕，' + RETRY,
  SERVICE_ENTRY_STATE_INVALID: '服務流程狀態異常，請重新開啟服務。',
  SERVICE_ENTRY_RESTART_INTERRUPTED: '伺服器重新啟動中斷了前往服務的流程，請重新開啟服務。',
  SERVICE_ENTRY_RESULT_UNKNOWN: '前往服務的結果無法確認，角色已暫停保護，請稍後重新核對。',
  SERVICE_TIMEOUT: '前往服務逾時，請重試。',
  SERVICE_STUCK: '角色在前往服務途中受阻，請重試。',
  SERVICE_UNREACHABLE: '找不到前往服務處的路徑，請重試。',
  SERVICE_EXECUTING_CAS_FAILED: '服務流程狀態保存失敗，角色已暫停保護，請稍後重新核對。',
  SERVICE_LIFECYCLE_INVALID: '角色已離線或控制權變更，前往服務已中止。',
  SERVICE_FAILURE_STATE_CAS_FAILED: '服務失敗狀態保存失敗，角色已暫停保護，請稍後重新核對。',
  // 指令結果推送合約 v0.4 §1.2 / §6.5 (N3a-Q): an interrupted service entry only moved the character.
  SERVICE_ENTRY_INTERRUPTED: '前往服務被中斷，角色位置以地圖為準。',
  SERVICE_ENTRY_CONFIRM_FAILED: '前往服務未完成，角色位置以地圖為準。',
  AGENT_QUARANTINED_INTERRUPTED: '前往服務被中斷，角色位置以地圖為準。',
  RUNTIME_RESTARTED_INTERRUPTED: '前往服務被中斷，角色位置以地圖為準。',
  AGENT_QUARANTINED_RESULT_UNKNOWN: '結果未定，勿重送',
  RUNTIME_RESTARTED_RESULT_UNKNOWN: '結果未定，勿重送',
  // Web admission (dashboard.mjs queueServiceEntryCommand / service-entry-admission.mjs)
  SERVICE_ENTRY_INTENT_INVALID: '服務請求內容無效，請重新整理頁面後再重試。',
  SERVICE_ENTRY_BUSY: '前一次前往服務仍在處理中，請稍候再重試。',
  SERVICE_ENTRY_RATE_LIMIT: '前往服務的請求過於頻繁，請稍候幾秒再重試。',
  SERVICE_ENTRY_CAPACITY: '服務入口目前人數較多，' + RETRY,
  SERVICE_ENTRY_ADMISSION_UNAVAILABLE: '服務入口暫時無法使用，' + RETRY,
  idempotency_conflict: '同一請求內容不一致，請重新整理頁面後再重試。',
  login_required: '登入已失效，請重新登入。',
  ownership_not_found: '找不到角色的自動代理狀態，請重新整理頁面後再重試。',
  command_not_found: '找不到這次前往服務的請求紀錄，請重試。',
  // Web session / view (service-entry-session.mjs / service-entry.mjs)
  SERVICE_ENTRY_REJECTED: '伺服器拒絕前往服務，請重試。',
  SERVICE_ENTRY_WAIT_TIMEOUT: '等待伺服器確認逾時，請重試核對。',
  SERVICE_CHARACTER_UNAVAILABLE: '目前沒有可用的角色，請先選擇角色。',
  SERVICE_IDENTITY_WAIT_TIMEOUT: '角色資料載入逾時，請重試。',
  SERVICE_PREVIOUS_ENTRY_PENDING: '前一次服務仍在核對，請返回該服務重試。',
  SERVICE_PREVIOUS_FAILURE_UNRESOLVED: '前一次服務失敗的狀態尚未解除，請稍候再重試。',
  SERVICE_PRESENTATION_INVALID: '服務畫面紀錄無效，請重新整理頁面後再重試。',
  SERVICE_OWNER_UNAVAILABLE: '角色自主尚未接管此角色，請先確認角色自主狀態。',
  SERVICE_CONTROLLER_UNAVAILABLE: '角色即時狀態尚未就緒，請重試。',
  SERVICE_ANIMATION_INCOMPLETE: '傳送動畫未能完整播放，請重試播放；角色狀態將重新核對。',
  SERVICE_RECEIPT_MISMATCH: '伺服器回應與這次請求不符，請重試核對。',
  SERVICE_STATUS_UNKNOWN: '伺服器回應狀態無法辨識，請重試核對。',
  SERVICE_CONTEXT_UNAVAILABLE: '服務畫面尚未就緒，請重新整理頁面。',
  SERVICE_SURFACE_UNAVAILABLE: '服務畫面尚未就緒，請重試。',
  SERVICE_SNAPSHOT_PENDING: '服務資料同步中，請按重試。',
  CARD_SYNTHESIS_SELECTION_STALE: '資料已更新，請重新選擇',
  CARD_SYNTHESIS_IDENTITY_UNAVAILABLE: '道具資料不足，暫不可合成',
  CARD_SYNTHESIS_INPUT_INELIGIBLE: '此卡不可作為材料',
  COMMAND_UNKNOWN_CLOSED: '結果未定（已結案），請以目前的背包、倉庫與金錢為準',
  // World Tree lock / supply interruption (world-tree-teleport-lock.mjs, user decision 12:05)
  WORLD_TREE_TELEPORT_BUSY: '另一個世界樹傳送正在進行，請等目前傳送結束後再重試。',
  SUPPLY_IN_PROGRESS: '伺服器尚未能中斷補給，請稍後再重試。',
  // D7=D (Native owns the rule): over the weight line after the Hub services -> standby in the Hub; a press for a farm map is refused with the same reason.
  // The sentences live once, in standby-reason-text.mjs (state-delta.js reads the same table); scripts/test-w1-standby-reason-text.mjs pins it to Native.
  ...STANDBY_REASON_TEXT,
  // World Map teleport refusals (Native PR #70 and process_world_map_teleport); text drafts: G8L-211 tp-reason-text.
  // Wording follows tools/pa-command-contract/arrival-reasons.json (zh) and states only what Native guarantees.
  WORLD_MAP_TELEPORT_PREPARE_REFUSED: '傳送準備時角色狀態已改變，沒有傳送，也沒有扣費，請稍後再試。',
  WORLD_MAP_TELEPORT_PREPARE_LOST: '傳送準備途中被中斷，沒有傳送，也沒有扣費，請重新操作。',
  WORLD_MAP_TELEPORT_PREPARE_NOT_SENT: '傳送沒有送出（伺服器連線中斷），沒有傳送，也沒有扣費，請稍後再試。',
  WORLD_MAP_TELEPORT_STALE_BEFORE_EFFECT: '傳送前角色狀態或位置已改變，沒有傳送，也沒有扣費，請重新操作。',
  WORLD_MAP_TELEPORT_AUTHORITY_CHANGED: '傳送前角色的控制狀態已改變，沒有傳送，也沒有扣費，請稍後再試。',
  WORLD_MAP_TELEPORT_PRE_EFFECT_REJECTED: '目的地無法落腳或 Zeny 不足，沒有傳送，也沒有扣費。',
  WORLD_MAP_TELEPORT_REJECTED: '傳送失敗，角色留在原地，沒有扣費，請稍後再試。',
  WORLD_MAP_TELEPORT_STORAGE_NOT_ADMITTED: '傳送資料尚未就緒，沒有傳送，也沒有扣費，請稍後再試。',
  WORLD_MAP_COOLDOWN_STORAGE_UNAVAILABLE: '傳送冷卻無法記錄，角色留在原地，沒有扣費，請稍後再試。',
  WORLD_MAP_DESTINATION_UNAVAILABLE: '目的地目前無法傳送，請改選其他地點或稍後再試。',
  WORLD_MAP_SAFE_LANDING_UNAVAILABLE: '目的地附近找不到可安全落腳的位置，沒有傳送，請稍後再試。',
  INSUFFICIENT_ZENY: 'Zeny 不足，沒有傳送，也沒有扣費。',
  FARM_INTENT_INVALID: '掛機設定無效，沒有傳送，請重新設定後再試。',
  ACCOUNT_AUTOMATION_LIMIT: '這個帳號同時掛機的角色數已達上限，請先讓其他角色停止後再試。',
  STALE: '角色狀態已更新，請重新整理後再重試。',
  SUPPLY_INTENT_PERSIST_FAILED: '補給設定保存失敗，沒有傳送，請稍後再試。',
});
// Codes with player text ahead of the Native change that emits them.
export const SERVICE_ENTRY_PENDING_NATIVE_CODES = Object.freeze(['SERVICE_ENTRY_DUEL_RESTRICTED', 'SERVICE_ENTRY_PK_RESTRICTED',
  'SERVICE_ENTRY_INTERRUPTED', 'SERVICE_ENTRY_CONFIRM_FAILED', 'AGENT_QUARANTINED_INTERRUPTED', 'RUNTIME_RESTARTED_INTERRUPTED',
  'AGENT_QUARANTINED_RESULT_UNKNOWN', 'RUNTIME_RESTARTED_RESULT_UNKNOWN']);
const FALLBACK = '服務尚未就緒，請重試核對。';
// Unknown codes show the generic line only; the raw code goes to the console for support, never into player text.
export function serviceEntryMessage(code) {
  const text = String(code ?? '').trim();
  if (!text) return FALLBACK;
  if (Object.hasOwn(SERVICE_ENTRY_MESSAGES, text)) return SERVICE_ENTRY_MESSAGES[text];
  if (/[一-鿿]/.test(text)) return text; // Dashboard already returned player text.
  console.debug?.('service-entry unknown code', text);
  return FALLBACK;
}
