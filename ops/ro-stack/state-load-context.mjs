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
