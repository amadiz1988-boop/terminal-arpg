// G8L-211 P-WRITEQ (design v2.1). P-WRITEQ-2 ships only createCoalescedKeyWriter;
// the per-key write scheduler (P-WRITEQ-1) lands in this module later.
import { AsyncLocalStorage } from 'node:async_hooks';

// Captured at module load, outside any request: a batch never counts toward the
// latency trace of whichever request happened to trigger it (design §3.7).
const outsideRequest = AsyncLocalStorage.snapshot();

// Fire-and-forget writes keyed by id (Web presence). Keys collect in a bounded
// insertion-ordered set; at most one statement is in flight and the next batch is
// sent when it settles, so there is no timer. A key noted while its batch is in
// flight goes into the next batch, so writes for one key never overlap. A failed
// batch is counted as lost and never resent; the caller writes again on its own.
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
