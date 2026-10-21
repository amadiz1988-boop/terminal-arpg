// G8L-211 指令結果分類（指令結果推送合約 v0.4 §1.1、§1.4）。只看 DB 的 command_status＋reason_code；
// 收據裡自己帶的 outcome／status 是遊戲結果資料，不得拿來分類（規則 A1）。伺服器（W2-A）與前端（W2-B）共用。
// 原因代碼表之後由 tools/pa-command-contract/reason-codes.json（N3a-Q，從 Native 原始碼產生）取代。
export const PROGRESS_REASONS = Object.freeze(new Set([
  'GACHA_EXECUTING', 'STORAGE_EXECUTING', 'STORAGE_SAVE_PENDING', 'AUCTION_SAVE_PENDING',
]));
export const UNCERTAIN_REASONS = Object.freeze(new Set([
  'SERVICE_ENTRY_RESULT_UNKNOWN', 'MERCHANT_RESULT_UNKNOWN', 'REFINE_RESULT_UNKNOWN', 'CARD_SYNTHESIS_RESULT_UNKNOWN',
  'STORAGE_RESULT_UNKNOWN', 'STORAGE_ACCOUNT_CONFLICT', 'JOB_CHANGE_RESULT_UNKNOWN', 'GACHA_RESULT_UNKNOWN',
  'AUCTION_RESULT_UNKNOWN', 'AUCTION_INTENT_UNKNOWN', 'AUCTION_RECEIPT_UNKNOWN', 'AUCTION_SAVE_LIFECYCLE_LOST',
  'AUCTION_SAVE_TIMEOUT', 'AUCTION_SESSION_DIVERGED', 'AUCTION_CONFIRM_FAILED',
  'AGENT_QUARANTINED_RESULT_UNKNOWN', 'RUNTIME_RESTARTED_RESULT_UNKNOWN',
  // W2 fix22 (review21 m-1): a manual travel press that ended after its stop was sent (settled:'closed'); the stop's result is not known
  'MANUAL_TRAVEL_RESULT_UNKNOWN',
]));
const TERMINAL = new Set(['CONFIRMED', 'REJECTED', 'UNKNOWN_CLOSED']);

// CONFIRMED | REJECTED | PENDING | UNCERTAIN | UNKNOWN_CLOSED. An ACCEPTED row with an unregistered reason waits
// like PENDING and is reported through onUnregistered (telemetry COMMAND_REASON_UNREGISTERED).
export function commandOutcome(command, {onUnregistered = null} = {}) {
  const status = command?.status, reason = command?.reasonCode || null;
  if (status === 'CONFIRMED') return 'CONFIRMED';
  if (status === 'REJECTED' || status === 'ABANDONED') return 'REJECTED';
  // A closed row with an unknown result is not a failure (FAILED is a reserved value, treated like CANCELLED).
  if (status === 'CANCELLED' || status === 'FAILED') return UNCERTAIN_REASONS.has(reason) ? 'UNKNOWN_CLOSED' : 'REJECTED';
  if (status === 'ACCEPTED') {
    if (UNCERTAIN_REASONS.has(reason)) return 'UNCERTAIN';
    if (reason !== null && !PROGRESS_REASONS.has(reason)) onUnregistered?.(reason);
  }
  return 'PENDING';
}
// Transport tombstones have no Native receipt and do not change world state. Match the original owned intent exactly.
export const isNotDelivered = (command, intent) => command?.status === 'ABANDONED' && command.action === 'abandon' &&
  command.reasonCode === 'COMMAND_NOT_DELIVERED' && command.commandId === intent?.commandId && command.charId === intent?.charId;
export const isTerminalOutcome = (outcome) => TERMINAL.has(outcome);
export const isSettled = (command) => commandOutcome(command) !== 'PENDING';
// Bus order: PENDING(0) < UNCERTAIN(1) < terminal(2); a lower rank never replaces a higher one.
export const outcomeRank = (outcome) => (TERMINAL.has(outcome) ? 2 : outcome === 'UNCERTAIN' ? 1 : 0);
// Player text for the two non-final outcomes (§6.5, W2-B C13), and CHECKING: a deadline passed without a result (W2 fix4,
// 連線鐵律 8): nothing is rolled back or failed, the push is still awaited. No internal state names; same wording in state-delta.js.
export const COMMAND_OUTCOME_TEXT = Object.freeze({
  ABANDONED: '沒有送達，請再試一次',
  CHECKING: '結果確認中',
  UNCERTAIN: '結果未定，勿重送',
  UNKNOWN_CLOSED: '結果未定（已結案），請以目前的背包、倉庫與金錢為準',
});
