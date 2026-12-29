// One-shot transport. One deadline covers headers AND JSON decoding. No retry,
// polling or assumption that an aborted write did not reach the server.
function responseJson(fetchImpl, url, {
  signal, timeoutMs = 12000, setTimer = setTimeout, clearTimer = clearTimeout,
  AbortControllerImpl = AbortController, decode = 'json', isCurrent = () => true, deadline = null, ...options
} = {}, read = false) {
  const code = read ? 'READ' : 'REQUEST';
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0)
    return Promise.reject(new Error(code + '_DEADLINE_INVALID'));
  const work = () => new Promise((resolve, reject) => {
    const controller = new AbortControllerImpl();
    const writer = globalThis.stateWriter, token = writer?.token();
    const parent = deadline?.signal ?? signal;
    const lifecycle = globalThis.CommandTracking?.scope(parent);
    const active = lifecycle?.signal ?? parent;
    const current = () => !active?.aborted && isCurrent() && globalThis.stateWriter === writer &&
      (!writer || writer.token() === token && writer.isCurrent?.() !== false);
    let settled = false, timer;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimer(timer);
      active?.removeEventListener('abort', cancel);
      lifecycle?.abort();
      if (error) reject(error); else resolve(value);
    };
    const cancel = () => {
      finish(Object.assign(new Error(read ? 'READ_CANCELLED' : '已停止等候這個畫面的回覆'), {name: 'AbortError', code: read ? 'READ_CANCELLED' : 'CANCELLED'}));
      controller.abort();
    };
    if (!current()) { cancel(); return; }
    active?.addEventListener('abort', cancel, {once: true});
    if (!deadline) timer = setTimer(() => {
      finish(Object.assign(new Error(read ? 'READ_TIMEOUT' : '結果確認中，請勿重複送出'), {name: 'TimeoutError', code: code + '_TIMEOUT'}));
      controller.abort();
    }, timeoutMs);
    // Handlers remain attached after cancellation/deadline. A late body rejection
    // is consumed; a late response cannot revive a departed consumer.
    Promise.resolve().then(async () => {
      if (settled) return;
      const response = await fetchImpl(url, {credentials: 'same-origin', cache: 'no-store', ...options, signal: controller.signal});
      if (settled) return;
      if (!current()) { cancel(); return; }
      const data = await (typeof decode === 'function' ? decode(response, controller.signal) :
        decode === null ? null : ['json', 'text', 'blob', 'arrayBuffer'].includes(decode) ? response[decode]() :
          Promise.reject(new Error(code + '_DECODE_INVALID')));
      if (!current()) { cancel(); return; }
      return {response, data};
    }).then(value => finish(null, value), error => current() ? finish(error) : cancel());
  });
  return deadline ? deadline.run(work) : work();
}
// One read asked for before its page is there (service-ahead.mjs): the page's own first read of that URL takes it, once. Not a good answer: the page reads for itself.
const AHEAD_MS = 30_000; // older than this it is not shown as the page's current list
let ahead = null;
export function readAhead(fetchImpl, url, options) {
  const read = responseJson(fetchImpl, url, options);
  ahead = {url, read, at: Date.now()};
  return read.catch(() => null);
}
export function dropAhead() { ahead = null; }
export function requestResponseJson(fetchImpl, url, options = {}) {
  const own = () => responseJson(fetchImpl, url, options);
  if (ahead?.url !== url || (options.method ?? 'GET') !== 'GET') return own();
  const {read, at} = ahead; ahead = null;
  if (Date.now() - at > AHEAD_MS) return own();
  return read.then(got => (got.response.ok && !options.signal?.aborted ? got : own()), own);
}
export function readResponseJson(fetchImpl, url, options = {}) {
  if (String(options.method ?? 'GET').toUpperCase() !== 'GET')
    return Promise.reject(new Error('READ_METHOD_INVALID'));
  return responseJson(fetchImpl, url, {...options, method: 'GET'}, true);
}
const checked = ({response, data}) => {
  if (!response.ok) throw Object.assign(new Error(data?.error || 'READ_UNAVAILABLE'), {
    status: response.status, code: data?.code ?? data?.error ?? 'READ_UNAVAILABLE', data,
  });
  return data;
};
export async function readJson(fetchImpl, url, options) {
  return checked(await readResponseJson(fetchImpl, url, options));
}
export async function requestJson(fetchImpl, url, options) {
  return checked(await requestResponseJson(fetchImpl, url, options));
}
