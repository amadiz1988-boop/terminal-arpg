// G8L-211: how a transaction controller learns the Native result of a command it enqueued, without polling.
// The first row is the POST response (C12), or ONE explicit read when the player presses resume / 檢查結果; every later row is
// pushed on the state stream as a `command` event and delivered through StateDelta.commands. Waiting is a single one-shot
// timer, never a loop of reads. Rows are classified only by commandOutcome (指令結果推送合約 v0.4 rule A1).
import { commandOutcome, isSettled } from './command-outcome.mjs';
export { commandOutcome, isSettled };
export const TERMINAL_STATUSES = new Set(['CONFIRMED', 'REJECTED', 'CANCELLED', 'FAILED']);
export const isTerminalCommand = (command) => TERMINAL_STATUSES.has(command?.status);
export const commandResults = () => globalThis.StateDelta?.commands ?? null;

// Resolves with the first pushed row that satisfies `until` (default: terminal), or null at timeoutMs / without a push channel.
export function waitForCommand(results, commandId, { timeoutMs = 30_000, until = isTerminalCommand, onUpdate, charId } = {}) {
  if (!results?.wait) return Promise.resolve(null);
  return results.wait(commandId, { timeoutMs, until, onUpdate, ...(charId ? { charId } : {}) });
}

// W2 fix4 (連線鐵律 8, 中控決定): a deadline is not a failure. When timeoutMs passes without a row, onDeadline() shows 結果確認中
// (nothing is rolled back) and the same wait continues with no timer until the result is pushed (contract v0.4.1: every row has
// a closer). Without a push channel there is nothing to await: it returns null at once (the caller offers its explicit check).
export async function waitPastDeadline(results, commandId, { timeoutMs, onDeadline = () => {}, ...options } = {}) {
  if (!results?.wait) return null;
  const row = await waitForCommand(results, commandId, { ...options, timeoutMs });
  if (row) return row;
  onDeadline();
  return waitForCommand(results, commandId, { ...options, timeoutMs: null });
}

// Follows `commandId` until decide(row) answers anything but 'wait'. The first row is `first` (the POST response) when given,
// otherwise read once; further rows are pushed ones whose status or reason moved on. With onDeadline (W2 fix4) the deadline
// calls onDeadline(row) once and the pushed rows are still followed with no timer. 'timeout' (row null) is returned only
// without onDeadline (nothing arrived within timeoutMs overall) or without a push channel.
export async function followCommand({ first = null, read, results, commandId, timeoutMs, decide, onDeadline = null }) {
  const deadline = Date.now() + timeoutMs;
  let row = first?.commandId === commandId ? first : await read(), late = false;
  for (;;) {
    const verdict = await decide(row);
    if (verdict !== 'wait') return { row, verdict };
    const status = row.status, reason = row.reasonCode ?? null;
    const options = { charId: row.charId, until: (next) => next.status !== status || (next.reasonCode ?? null) !== reason };
    const remaining = late ? null : Math.max(1, deadline - Date.now()), prior = row;
    row = onDeadline && !late
      ? await waitPastDeadline(results, commandId, { ...options, timeoutMs: remaining, onDeadline: () => { late = true; onDeadline(prior); } })
      : await waitForCommand(results, commandId, { ...options, timeoutMs: remaining });
    if (!row) return { row: null, verdict: 'timeout' };
  }
}

// One readback for this explicit action. A lagging projection stays pending until the player checks again.
export async function readbackAfterConfirm({ read, ready }) {
  await read();
  return ready();
}
