export function createSerializedAccountGate({ maxPending = 12 } = {}) {
  let queue = Promise.resolve();
  let pending = 0;
  const sources = new Map();

  return {
    async run(source, task) {
      const key = String(source);
      if (sources.has(key) || pending >= maxPending) return { busy: true };
      pending += 1;
      sources.set(key, true);
      const current = queue.then(() => task());
      queue = current.catch(() => {});
      try {
        return { busy: false, result: await current };
      } finally {
        pending -= 1;
        sources.delete(key);
      }
    },
    pending() {
      return pending;
    },
    has(source) {
      return sources.has(String(source));
    },
  };
}
