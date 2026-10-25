// P-WRITEQ-2: background activity only; the general SQL scheduler is P-WRITEQ-1.
import { AsyncLocalStorage } from 'node:async_hooks';

// Module initialization precedes requests. Both the first and subsequent batches
// run without any request's latency/write-admission/cancellation context.
const outsideRequest = AsyncLocalStorage.snapshot();

// An insertion-ordered dirty-key set, advanced only by completion (no timer).
// A key noted during its own write is retained for the next batch. Failed batches
// are counted as lost, never retried; a later independent note may write again.
export function createCoalescedKeyWriter({ write, maxPending = 4096, maxBatch = 500, runOutside = outsideRequest }) {
  const pending = new Set();
  const counts = { sentStatements: 0, sentKeys: 0, lost: 0, failedBatches: 0, maxBatch: 0 };
  let inFlight = false;
  function flush() {
    if (inFlight || pending.size === 0) return;
    const keys = [];
    for (const key of pending) {
      keys.push(key);
      if (keys.length >= maxBatch) break;
    }
    for (const key of keys) pending.delete(key);
    inFlight = true;
    counts.sentStatements += 1;
    counts.sentKeys += keys.length;
    counts.maxBatch = Math.max(counts.maxBatch, keys.length);
    let done;
    try {
      done = Promise.resolve(runOutside(() => write(keys)));
    } catch (error) {
      done = Promise.reject(error);
    }
    done.catch(() => {
      counts.lost += keys.length;
      counts.failedBatches += 1;
    }).finally(() => {
      inFlight = false;
      flush();
    });
  }
  return {
    note(key) {
      if (pending.has(key)) return;
      if (pending.size >= maxPending) {
        pending.delete(pending.values().next().value);
        counts.lost += 1;
      }
      pending.add(key);
      flush();
    },
    stats: () => ({ pending: pending.size, inFlight, ...counts }),
  };
}
