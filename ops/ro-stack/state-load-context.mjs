import { AsyncLocalStorage } from 'node:async_hooks';

// Result reads reuse the HTTP projection stack. Keep cancellation local to that
// read, including its SQL calls, without sharing a signal across viewers.
const stateLoads = new AsyncLocalStorage();
export const currentStateLoadSignal = () => stateLoads.getStore()?.signal;

export function trackStateLoadQuery(query) {
  const context = stateLoads.getStore();
  const pending = query();
  if (context) {
    context.pending.add(pending);
    const finished = () => context.pending.delete(pending);
    pending.then(finished, finished);
  }
  return pending;
}

export function hasStateLoadSlot(broker) {
  return broker.activeLoads + broker.activeWakeLoads < broker.maximumConcurrentLoads;
}

export function stateLoadInterval(broker, viewer) {
  return viewer.wakeHint ? Math.min(broker.wakeLoadIntervalMs, broker.minimumLoadIntervalMs) : broker.minimumLoadIntervalMs;
}

// Deadline cancellation is not completion: a loader/SQL that cannot abort
// keeps its slot until it settles. Its late result is never installed.
export async function loadStateWithDeadline(broker, viewer, owner = viewer) {
  const controller = new AbortController();
  owner.loadController = controller;
  const timer = setTimeout(() => {
    if (controller.signal.aborted) return;
    broker.metrics.timeouts += 1;
    controller.abort(Object.assign(new Error('state_load_timeout'), { timeout: true }));
  }, broker.loadTimeoutMs);
  timer.unref?.();
  try {
    const result = await withStateLoadSignal(controller.signal,
      () => broker.loadState(viewer, { signal: controller.signal }));
    controller.signal.throwIfAborted();
    return result;
  } finally {
    clearTimeout(timer);
    delete owner.loadController;
  }
}

export const withStateLoadSignal = (signal, load) => {
  const context = { signal, pending: new Set() };
  return stateLoads.run(context, async () => {
    try { return await load(); }
    finally {
      // Promise.all can reject before sibling SQL/acquisitions finish. They
      // still own this load's capacity, even when the HTTP projection has left.
      while (context.pending.size) await Promise.allSettled([...context.pending]);
    }
  });
};
