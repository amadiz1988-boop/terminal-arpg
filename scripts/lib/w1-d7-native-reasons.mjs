// Native 單一真相（逐字）：D7=D 三個「負重／倉庫已滿」原因碼與使用者定案的玩家文字。
// 來源：PR-N1 fix2 REPORT §3（note_goal_blocked 兩句，test-supply-switch-removal.cpp:185-188）、DECISIONS 2026-10-20「使用者改決定 D7＝D」與
// 「中控裁定：N1 fix2 待確認兩點」（INVENTORY_FULL_NOTHING_STORABLE）。Web 的每張原因表都要對得上這裡；要改先改這裡並說明理由。
export const NATIVE_CAPACITY_BLOCK = Object.freeze({
  STORAGE_FULL: '倉庫已滿，請整理倉庫',
  INVENTORY_FULL_NO_STORAGE: '負重已滿，請整理背包或開啟自動存倉',
  INVENTORY_FULL_NOTHING_STORABLE: '負重已滿，請整理背包',
});
