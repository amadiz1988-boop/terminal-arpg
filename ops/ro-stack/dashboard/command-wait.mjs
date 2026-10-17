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

// Follows `commandId` until decide(row) answers anything but 'wait'. The first row is `first` (the POST response) when given,
// otherwise read once; further rows are pushed ones whose status or reason moved on. Returns { row, verdict }, verdict 'timeout'
// (row null) when nothing arrived within timeoutMs overall.
export async function followCommand({ first = null, read, results, commandId, timeoutMs, decide }) {
  const deadline = Date.now() + timeoutMs;
  let row = first?.commandId === commandId ? first : await read();
  for (;;) {
    const verdict = await decide(row);
    if (verdict !== 'wait') return { row, verdict };
    const status = row.status, reason = row.reasonCode ?? null;
    row = await waitForCommand(results, commandId, {
      timeoutMs: Math.max(1, deadline - Date.now()), charId: row.charId,
      until: (next) => next.status !== status || (next.reasonCode ?? null) !== reason,
    });
    if (!row) return { row: null, verdict: 'timeout' };
  }
}

// One readback for this explicit action. A lagging projection stays pending until the player checks again.
export async function readbackAfterConfirm({ read, ready }) {
  await read();
  return ready();
}
