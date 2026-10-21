import assert from 'node:assert/strict';
// External browser storage and Web Locks primitives shared by independent viewers. No command policy lives here.
export function browserRecoveryFixture() {
  const data = new Map(), held = new Set(), queues = new Map(), calls = [];
  const storage = {getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value)};
  const locks = {request(key, options, callback) {
    assert.equal(options.mode, 'exclusive'); calls.push(key);
    return new Promise((resolve, reject) => {
      const abortError = () => Object.assign(Error('aborted'), {name: 'AbortError'});
      if (options.ifAvailable && options.signal) {reject(Object.assign(Error('ifAvailable cannot use signal'), {name: 'NotSupportedError'})); return;}
      if (options.signal?.aborted) {reject(abortError()); return;}
      let queued = false;
      const cancel = () => {
        if (!queued) return;
        queues.set(key, (queues.get(key) ?? []).filter(row => row !== run));
        queued = false; reject(abortError());
      };
      const run = () => {
        queued = false; options.signal?.removeEventListener('abort', cancel);
        if (options.signal?.aborted) {reject(abortError()); return;}
        if (held.has(key)) {
          if (options.ifAvailable) {Promise.resolve().then(() => callback(null)).then(resolve, reject); return;}
          queued = true;
          const queue = queues.get(key) ?? []; queue.push(run); queues.set(key, queue);
          options.signal?.addEventListener('abort', cancel, {once: true}); return;
        }
        held.add(key);
        Promise.resolve().then(() => callback({name: key, mode: options.mode})).finally(() => {
          held.delete(key); queues.get(key)?.shift()?.();
        }).then(resolve, reject);
      };
      run();
    });
  }};
  return {data, storage, locks, calls, held};
}
