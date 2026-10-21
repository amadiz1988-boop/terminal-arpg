// G8L-211 W1 fix4: the one table of standby terminal reason code -> player text. Native owns the codes and the sentences; the Web only maps
// code to Chinese (ghost-island-rathena 75af69f src/map/persistent_agent.cpp:862-878, note_goal_blocked facts["message"], copied word for word):
// D7=D "over the weight line / storage full" x3, plus the two stops Native reports when supply retries run out or storage rejects an item.
// scripts/test-w1-standby-reason-text.mjs pins every sentence to Native (fixture by default, a checkout with --native-root).
// Consumers: state-delta.js (a classic script: index.html loads this module first, so it reads globalThis.StandbyReasonText) and
// service-entry-messages.mjs (imports). Add a code here only after Native sends it; no second copy anywhere else.
export const STANDBY_REASON_TEXT = Object.freeze({
  STORAGE_FULL: '倉庫已滿，請整理倉庫',
  INVENTORY_FULL_NO_STORAGE: '負重已滿，請整理背包或開啟自動存倉',
  INVENTORY_FULL_NOTHING_STORABLE: '負重已滿，請整理背包',
  SUPPLY_RETRY_EXHAUSTED: '補給重試已用盡，掛機已停止，請檢查補給設定',
  STORAGE_ITEM_REJECTED: '有物品無法存入倉庫，掛機已停止，請檢查背包物品',
});
globalThis.StandbyReasonText = STANDBY_REASON_TEXT;

// Web admission refusals are separate from the five Native-owned standby codes above.
export const WEB_ADMISSION_REASON_TEXT = Object.freeze({
  FARM_START_REQUIRES_STOP: '掛機中，請先停止再換掛機圖',
});
globalThis.WebAdmissionReasonText = WEB_ADMISSION_REASON_TEXT;
