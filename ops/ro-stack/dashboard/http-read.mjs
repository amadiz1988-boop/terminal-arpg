// One-shot GET transport. The same deadline covers headers AND JSON decoding.
// Abort is best-effort at the network layer; our promise still settles if the
// fetch/body implementation ignores it. No retry, polling or write semantics.
export function readResponseJson(fetchImpl, url, {
  signal, timeoutMs = 12000, setTimer = setTimeout, clearTimer = clearTimeout,
  AbortControllerImpl = AbortController, ...options
} = {}) {
  if (String(options.method ?? 'GET').toUpperCase() !== 'GET')
    return Promise.reject(new Error('READ_METHOD_INVALID'));
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0)
    return Promise.reject(new Error('READ_DEADLINE_INVALID'));
  return new Promise((resolve, reject) => {
    const controller = new AbortControllerImpl();
    let settled = false, timer;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimer(timer);
      signal?.removeEventListener('abort', cancel);
      if (error) reject(error); else resolve(value);
    };
    const cancel = () => {
      finish(Object.assign(new Error('READ_CANCELLED'), {name: 'AbortError', code: 'READ_CANCELLED'}));
      controller.abort();
    };
    if (signal?.aborted) { cancel(); return; }
    signal?.addEventListener('abort', cancel, {once: true});
    timer = setTimer(() => {
      finish(Object.assign(new Error('READ_TIMEOUT'), {name: 'TimeoutError', code: 'READ_TIMEOUT'}));
      controller.abort();
    }, timeoutMs);
    // Both rejection handlers stay attached after cancellation/deadline, so a
    // late body rejection is consumed and cannot revive a departed consumer.
    Promise.resolve().then(async () => {
      if (settled) return;
      const response = await fetchImpl(url, {credentials: 'same-origin', cache: 'no-store', ...options, method: 'GET', signal: controller.signal});
      if (settled) return;
      const data = await response.json();
      return {response, data};
    }).then(value => finish(null, value), error => finish(error));
  });
}

// Most read consumers want data or an HTTP error. Keep the entire envelope for
// callers that must inspect an authoritative command even on a non-2xx status.
export async function readJson(fetchImpl, url, options) {
  const {response, data} = await readResponseJson(fetchImpl, url, options);
  if (!response.ok) throw Object.assign(new Error(data?.error || 'READ_UNAVAILABLE'), {
    status: response.status, code: data?.code ?? data?.error ?? 'READ_UNAVAILABLE', data,
  });
  return data;
}
