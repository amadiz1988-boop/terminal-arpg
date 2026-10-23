// G8L-211 指令結果分類（指令結果推送合約 v0.4 §1.1、§1.4）。只看 DB 的 command_status＋reason_code；
// 收據裡自己帶的 outcome／status 是遊戲結果資料，不得拿來分類（規則 A1）。伺服器（W2-A）與前端（W2-B）共用。
// The UNCERTAIN / PROGRESS lists come from reason-text.generated.mjs (pinned Native reason-codes.json + reason-text.json: K4), never hand-copied.
import { ReasonText } from './reason-text.generated.mjs';
export const PROGRESS_REASONS = ReasonText.PROGRESS;
export const UNCERTAIN_REASONS = ReasonText.UNCERTAIN;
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
export const COMMAND_OUTCOME_TEXT = ReasonText.OUTCOME_TEXT;
