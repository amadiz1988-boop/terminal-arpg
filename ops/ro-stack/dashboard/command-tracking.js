// One continuation policy for classic scripts and modules. UI cancellation only; never cancels a Native command.
(function (root) {
  if (root.CommandTracking) return;
  const scopes = new Set(), MAX_SCOPES = 4096;
  function scope(signal = null) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    const release = () => { scopes.delete(abort); signal?.removeEventListener('abort', abort); };
    controller.signal.addEventListener('abort', release, {once: true});
    if (scopes.size >= MAX_SCOPES) {
      scopes.values().next().value();
      root.console?.warn('COMMAND_OBSERVER_DROPPED', {lost: 1});
    }
    scopes.add(abort);
    if (signal?.aborted) abort();
    else signal?.addEventListener('abort', abort, {once: true});
    return {signal: controller.signal, abort};
  }
  function cancelAll() { for (const abort of [...scopes]) abort(); }
  // Presentation assets only: one deadline includes fetch, body and decode, even if they ignore abort.
  function boundedAsset(work, {signal = null} = {}) {
    return new Promise((resolve, reject) => {
      const controller = new AbortController(); let done = false, timer;
      const finish = (error, value) => {
        if (done) return;
        done = true; clearTimeout(timer); signal?.removeEventListener('abort', cancel);
        if (error) {controller.abort(); reject(error);} else resolve(value);
      };
      const cancel = () => finish(Object.assign(Error('素材載入已取消'), {name: 'AbortError'}));
      if (signal?.aborted) {cancel(); return;}
      signal?.addEventListener('abort', cancel, {once: true});
      timer = setTimeout(() => finish(Object.assign(Error('素材載入逾時'), {name: 'TimeoutError'})), 12000);
      Promise.resolve().then(() => {controller.signal.throwIfAborted(); return work(controller.signal);})
        .then(value => finish(null, value), error => finish(error));
    });
  }
  const deferredScriptPromises = new Map();
  function loadDeferredScript(source) {
    if (!deferredScriptPromises.has(source)) {
      deferredScriptPromises.set(
        source,
        new Promise((resolve, reject) => {
          const script = document.createElement('script');
          script.src = source;
          script.async = true;
          let settled = false;
          const failure = () => new Error(`延後載入失敗：${source.split('?')[0]}`);
          const finish = error => {
            if (settled) return;
            settled = true; clearTimeout(timer);
            script.onload = script.onerror = null;
            if (error) {script.remove(); reject(error);} else resolve();
          };
          const timer = setTimeout(() => finish(failure()), 12_000);
          script.onload = () => finish();
          script.onerror = () => finish(failure());
          try {document.head.append(script);} catch (error) {finish(error);}
        }),
      );
    }
    return deferredScriptPromises.get(source);
  }
  function preloadImage(source) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      let settled = false;
      const finish = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        image.onload = image.onerror = null;
        if (error) { image.src = ''; reject(error); } else resolve(image);
      };
      const timer = setTimeout(() => finish(new Error(`圖片讀取逾時：${source}`)), 12_000);
      image.onload = () => finish(image.naturalWidth && image.naturalHeight ? null : new Error(`空白圖片：${source}`));
      image.onerror = () => finish(new Error(`無法載入：${source}`));
      image.src = source;
    });
  }
  async function readClassicAsset(url, {decode = 'json', ...options} = {}) {
    return boundedAsset(async signal => {
      const {readResponseJson} = await import('/http-read.mjs?v=g211-w2-f-http');
      signal.throwIfAborted();
      const {data} = await readResponseJson(fetch, url, {...options, signal, decode: async (response, signal) => {
        if (!response.ok) throw new Error('素材讀取失敗');
        return typeof decode === 'function' ? decode(response, signal) : response[decode]();
      }});
      signal.throwIfAborted();
      return data;
    }, {signal: options.signal});
  }
  // A deadline changes feedback, not the result. The second wait has no timer and the same cancellation signal.
  async function pastDeadline(waitOnce, {timeoutMs, onDeadline = () => {}, isCurrent = () => true, signal = null} = {}) {
    const active = scope(signal), current = () => !active.signal.aborted && isCurrent();
    try {
      if (!current()) return null;
      const first = await waitOnce(timeoutMs, active.signal);
      if (!current()) return null;
      if (first || timeoutMs === null) return first;
      onDeadline();
      if (!current()) return null;
      const later = await waitOnce(null, active.signal);
      return current() ? later : null;
    } finally { active.abort(); }
  }
  // Only lost HTTP acceptance may be retried: two resends of the exact same intent.
  // A received HTTP response is not retried, and neither a timeout nor a 404 is a Native result.
  async function post(attempt, {commandId, signal = null, isCurrent = () => true,
    setTimer = setTimeout, clearTimer = clearTimeout, random = Math.random} = {}) {
    if (typeof commandId !== 'string' || !commandId) throw Error('COMMAND_ID_REQUIRED');
    const active = scope(signal), writer = root.stateWriter, token = writer?.token();
    const current = () => !active.signal.aborted && isCurrent() && (!writer || root.stateWriter === writer &&
      writer.token() === token && writer.isCurrent?.() !== false);
    const cancelled = () => Object.assign(Error('已停止等候這個畫面的回覆'), {name: 'AbortError', code: 'CANCELLED'});
    const waiting = work => new Promise((resolve, reject) => {
      const cancel = () => {cleanup(); reject(cancelled());};
      const cleanup = () => active.signal.removeEventListener('abort', cancel);
      if (!current()) {cancel(); return;}
      active.signal.addEventListener('abort', cancel, {once: true});
      Promise.resolve().then(() => {if (!current()) throw cancelled(); return work();}).then(value => {cleanup(); current() ? resolve(value) : reject(cancelled());},
        error => {cleanup(); reject(current() ? error : cancelled());});
    });
    try {
      for (let retry = 0; ; retry += 1) {
        if (!current()) throw cancelled();
        try {return await waiting(() => attempt(active.signal, retry));}
        catch (error) {
          if (!current() || error?.name === 'AbortError' || error?.code === 'CANCELLED') throw cancelled();
          if (Number.isFinite(error?.status) || String(error?.code).endsWith('_DEADLINE_INVALID')) throw error;
          if (retry === 2) throw Object.assign(Error('結果未定，繼續等候伺服器推送'),
            {code: error?.code ?? 'COMMAND_ACCEPTANCE_UNKNOWN', acceptanceUnknown: true, cause: error});
          const suggested = Number(error?.retryAfterMs);
          const delay = Number.isFinite(suggested) && suggested >= 0 ? Math.max(1, Math.min(30_000, suggested))
            : Math.round(250 * 2 ** retry * (1 + Math.max(0, Math.min(1, random())) * 0.5));
          let timer;
          try {await waiting(() => new Promise(resolve => {timer = setTimer(resolve, delay);}));}
          finally {if (timer !== undefined) clearTimer(timer);}
        }
      }
    } finally {active.abort();}
  }
  // W2 fix11 (DECISIONS 2026-10-18 review10 M3): the server states "refused before anything was stored" in one field,
  // admission: 'refused'. No status or code list here; a failure without the field (proxy 502, lost reply, a refusal that
  // may follow an earlier copy of the same UUID) is "結果未定" and the wait goes on.
  function commandAdmissionRefused(error) {
    if (error?.acceptanceUnknown) return false;
    const data = error?.data ?? error?.payload;
    return data?.admission === 'refused';
  }
  // The same field on a raw response body (JSON text or object), for transports that decode later.
  function bodyAdmissionRefused(body) {
    let data = body;
    if (typeof data === 'string') { try { data = JSON.parse(data); } catch { return false; } }
    return data?.admission === 'refused';
  }
  root.addEventListener?.('pagehide', cancelAll);
  root.addEventListener?.('g211-command-scope-end', cancelAll);
  root.CommandTracking = {pastDeadline, scope, cancelAll, post, boundedAsset, loadDeferredScript, preloadImage, readClassicAsset, commandAdmissionRefused, bodyAdmissionRefused};
})(globalThis);
