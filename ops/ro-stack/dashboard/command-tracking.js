// One continuation policy for classic scripts and modules. UI cancellation only; never cancels a Native command.
(function (root) {
  if (root.CommandTracking) return;
  const scopes = new Set(), MAX_SCOPES = 4096, exhausted = new Map();
  // Bounded delivery-recovery identities, scoped to the exact writer, token and character (not the current screen's text).
  function takeAbandon(commandId, charId) {
    const entry = exhausted.get(commandId);
    if (!entry || entry.charId !== charId || Date.now() - entry.at > 600_000 || !entry.current()) return false;
    exhausted.delete(commandId);
    return true;
  }
  const recoveryId = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
  const recoveryOwner = owner => Number.isSafeInteger(owner?.accountId) && owner.accountId > 0 && Number.isSafeInteger(owner?.charId) && owner.charId > 0;
  const recoveryError = (cause, code = 'COMMAND_RECOVERY_UNAVAILABLE') => Object.assign(Error('無法保存指令確認資料，尚未送出，請稍後再試'),
    {code, data: {admission: 'refused'}, cause});
  // Delivery identities, not gameplay results. No TTL eviction; a claimed ID may leave after a later reconnect 404.
  function createRecoveryJournal({storage, locks, viewer = `${Date.now()}:${Math.random()}`} = {}) {
    // Local continuations only; durable identities remain in the bounded journal. `known` outlives a chain, because another
    // page may clear the shared row: 'sent' = this page started a POST of the ID; 'closed' = such an ID whose outcome this page
    // then saw itself (a terminal or an admission refusal). At most 256: a 'closed' entry goes first (forgetting it costs one
    // redundant read, nothing is lost); dropping a 'sent' one leaves a lost mark.
    const deliveries = new Map(), known = new Map();
    const deliveryKey = (owner, id) => `g211-command-delivery:${owner.accountId}:${owner.charId}:${id}`;
    const remember = (key, state) => {
      if (state === 'closed' && !known.has(key)) return; // other pages' terminals are not this page's sends
      known.delete(key); known.set(key, state);
      if (known.size <= 256) return;
      const closed = [...known].find(([, value]) => value === 'closed')?.[0];
      if (closed !== undefined) {known.delete(closed); return;}
      known.delete(known.keys().next().value); root.console?.warn('COMMAND_RECOVERY_SENT_DROPPED', {lost: 1});
    };
    const continuation = key => {
      let begun, finish;
      const local = {started: false, origin: new Promise(resolve => {begun = resolve;}), finished: new Promise(resolve => {finish = resolve;})};
      // origin: true when this chain created the durable identity, false for a duplicate attempt, null if it ended before begin answered.
      local.mark = {begun: value => begun(value === true), started() {local.started = true; remember(key, 'sent');}};
      local.end = () => {begun(null); finish();};
      return local;
    };
    const run = async (owner, update, options = {}, write = true) => {
      if (!recoveryOwner(owner) || typeof locks?.request !== 'function') throw recoveryError();
      const key = `g211-command-recovery:${owner.accountId}:${owner.charId}`;
      const active = scope(options.signal); let timer, cancel;
      try {
        const stopped = new Promise((_resolve, reject) => {
          cancel = () => reject(recoveryError(null, 'COMMAND_RECOVERY_CANCELLED'));
          active.signal.addEventListener('abort', cancel, {once: true});
          if (active.signal.aborted) cancel();
        });
        timer = setTimeout(active.abort, 12_000);
        const locked = locks.request(key, {mode: 'exclusive', signal: active.signal}, () => {
          if (active.signal.aborted || options.isCurrent?.() === false) return false;
          const raw = storage.getItem(key);
          if (raw?.length > 65_536) throw recoveryError();
          const saved = raw === null ? {v: 1, entries: []} : JSON.parse(raw);
          if (saved?.v !== 1 || !Array.isArray(saved.entries) || saved.entries.length > 256 ||
              saved.entries.some(row => !recoveryId(row?.commandId) || typeof row.viewer !== 'string' || row.viewer.length > 128 ||
                typeof row.exhausted !== 'boolean' || typeof row.claimed !== 'boolean') ||
              new Set(saved.entries.map(row => row.commandId)).size !== saved.entries.length) throw recoveryError();
          const result = update(saved.entries);
          if (write) storage.setItem(key, JSON.stringify(saved));
          return result;
        });
        return await Promise.race([stopped, locked]);
      } catch (error) {throw error?.data?.admission === 'refused' ? error : recoveryError(error);}
      finally {clearTimeout(timer); active.signal.removeEventListener('abort', cancel); active.abort();}
    };
    // The original chain owns this per-ID lease, including resend backoff. A different viewer is not proof of death.
    const delivery = async (owner, id, work, options = {}, probe = false) => {
      if (!recoveryOwner(owner) || !recoveryId(id) || typeof locks?.request !== 'function') throw recoveryError();
      const key = deliveryKey(owner, id);
      const active = scope(options.signal); let timer, cancel, acquired = false, local;
      const current = () => !active.signal.aborted && options.isCurrent?.() !== false;
      try {
        const stopped = new Promise((_resolve, reject) => {
          cancel = () => reject(acquired ? Object.assign(Error('已停止等候這筆指令'), {name: 'AbortError', code: 'CANCELLED'})
            : recoveryError(null, 'COMMAND_RECOVERY_CANCELLED'));
          active.signal.addEventListener('abort', cancel, {once: true});
          if (active.signal.aborted) cancel();
        });
        timer = setTimeout(active.abort, 12_000);
        // Web Locks forbids signal together with ifAvailable. The outer race and callback guard cover cancellation.
        // A probe that finds the lease busy answers null: some live chain, on this page or another, owns it.
        const locked = locks.request(key,
          {mode: 'exclusive', ...(probe ? {ifAvailable: true} : {signal: active.signal})}, lock => {
            if (!current()) return false;
            if (!lock) return null;
            acquired = true; clearTimeout(timer);
            if (!probe) {
              if (deliveries.size >= 256) throw recoveryError(null, 'COMMAND_RECOVERY_FULL');
              local = continuation(key); deliveries.set(key, local);
            }
            return Promise.race([stopped, Promise.resolve().then(() => current() ? work(local?.mark) : false)]);
          });
        return await Promise.race([stopped, locked]);
      } catch (error) {throw acquired || error?.data?.admission === 'refused' ? error : recoveryError(error);}
      finally {
        clearTimeout(timer); active.signal.removeEventListener('abort', cancel); active.abort();
        if (local) {if (deliveries.get(key) === local) deliveries.delete(key); local.end();}
      }
    };
    return {
      delivery,
      // The one C8 decision (CMD_RESULT_CONTRACT C8; 連線鐵律 8, 11): a re-entry reads every pending ID once. It skips only on
      // proof that this event lost nothing of the ID: this page's own chain created the identity and has not sent; this page
      // itself saw the outcome; or the ID has no durable identity (options.durable: it was in this event's journal snapshot),
      // no POST from this page and no row of it in this page's bus (options.evidence) - an observer ahead of the lazy module.
      // A missing row or a busy lease is not that proof. false: skip, or deferred to the live local POST (options.defer);
      // null: read once, no exhaust/abandon; true: read, and this event may exhaust (options.exhaust) and abandon the row
      // under the free lease.
      async recover(owner, id, options = {}) {
        if (!recoveryId(id)) return true; // Legacy observer-only IDs cannot own a durable delivery lease.
        const key = deliveryKey(owner, id), sendKnown = () => known.get(key) === 'sent' || options.evidence === true;
        const settle = async promise => {
          const active = scope(options.signal);
          try {
            return await Promise.race([promise, new Promise((_resolve, reject) => {
              const stop = () => reject(recoveryError(null, 'COMMAND_RECOVERY_CANCELLED'));
              if (active.signal.aborted) stop(); else active.signal.addEventListener('abort', stop, {once: true});
            })]);
          } finally {active.abort();}
        };
        // undefined: the local chain ended without deciding; the durable facts below decide.
        const fromLocal = async local => {
          if (local.started) {
            if (options.defer) {options.defer(local.finished); return false;}
            await settle(local.finished); return undefined;
          }
          // Sampled now, before this chain's own POST can start: only an earlier send of the same ID counts.
          const earlier = sendKnown(), origin = await settle(local.origin); // begin answers inside its bounded journal wait
          if (origin === true) return earlier ? null : false;
          return origin === false ? null : undefined; // a duplicate of an existing identity, which another attempt may have sent
        };
        const unjournaled = () => known.get(key) !== 'closed' && (options.durable === true || sendKnown()) ? null : false;
        const local = deliveries.get(key), early = local && await fromLocal(local);
        if (local && early !== undefined) return early;
        const found = await delivery(owner, id, () => run(owner, rows => {
          const row = rows.find(row => row.commandId === id);
          if (row && options.exhaust !== false) row.exhausted = true;
          return Boolean(row);
        }, options, options.exhaust !== false), options, true);
        if (found === true) return true;
        if (found === false) return unjournaled();
        // The busy lease may be a local chain that started while this probe was queued.
        const late = deliveries.get(key), decided = late && await fromLocal(late);
        if (late && decided !== undefined) return decided;
        // A foreign live lease: its durable identity still gets this read, but never exhaustion or abandon.
        return await run(owner, rows => rows.some(row => row.commandId === id), options, false) ? null : unjournaled();
      },
      begin(owner, commandId, options) {
        return run(owner, rows => {
          if (!recoveryId(commandId)) throw recoveryError();
          if (rows.some(row => row.commandId === commandId)) return false;
          if (rows.length >= 256) throw recoveryError(null, 'COMMAND_RECOVERY_FULL');
          rows.push({commandId, viewer, exhausted: false, claimed: false});
          return true;
        }, options);
      },
      exhaust: (owner, id, options) => run(owner, rows => {const row = rows.find(row => row.commandId === id); if (row) row.exhausted = true;}, options),
      claim: (owner, id, options) => run(owner, rows => {
        const row = rows.find(row => row.commandId === id);
        if (!row?.exhausted || row.claimed) return false;
        row.claimed = true; return true;
      }, options),
      pending: (owner, options) => run(owner, rows => rows.map(row => ({commandId: row.commandId, restored: row.viewer !== viewer, claimed: row.claimed})), options, false),
      forgetClaimed: (owner, id, options) => run(owner, rows => {
        const index = rows.findIndex(row => row.commandId === id && row.exhausted && row.claimed);
        if (index < 0) return false;
        rows.splice(index, 1); return true;
      }, options),
      complete(owner, command, options) {
        return run(owner, rows => {
          if (!root.StateDelta?.commands?.isTerminal(command) || Number(command.charId) !== owner.charId ||
              command.accountId !== undefined && Number(command.accountId) !== owner.accountId) return;
          remember(deliveryKey(owner, command.commandId), 'closed'); // this page holds the terminal
          const index = rows.findIndex(row => row.commandId === command.commandId);
          if (index >= 0) rows.splice(index, 1);
        }, options);
      },
      refuse: (owner, id, options) => run(owner, rows => {
        remember(deliveryKey(owner, id), 'closed'); // admission refused before anything was stored
        const index = rows.findIndex(row => row.commandId === id); if (index >= 0) rows.splice(index, 1);
      }, options),
    };
  }
  let recoveryJournal = null;
  function captureRecovery(charId = null) {
    const writer = root.stateWriter;
    if (typeof writer?.recoveryScope !== 'function') return null;
    const owner = {...writer.recoveryScope()}, token = writer.token();
    if (!recoveryOwner(owner) || charId !== null && charId !== owner.charId) throw recoveryError();
    const isCurrent = () => root.stateWriter === writer && writer.token() === token && writer.isCurrent?.() !== false &&
      writer.recoveryScope()?.accountId === owner.accountId && writer.recoveryScope()?.charId === owner.charId;
    try {recoveryJournal ??= createRecoveryJournal({storage: root.localStorage, locks: root.navigator?.locks});}
    catch (error) {throw recoveryError(error);}
    return {owner, journal: recoveryJournal, isCurrent};
  }
  function completeRecovery(command) {
    if (!root.StateDelta?.commands?.isTerminal(command)) return;
    try {
      const entry = captureRecovery();
      if (entry?.isCurrent()) void entry.journal.complete(entry.owner, command, {isCurrent: entry.isCurrent})
        .catch(() => root.console?.warn('COMMAND_RECOVERY_CLEANUP_UNKNOWN'));
    } catch {root.console?.warn('COMMAND_RECOVERY_CLEANUP_UNKNOWN');}
  }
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
  function cancelAll() { exhausted.clear(); for (const abort of [...scopes]) abort(); }
  // One HTTP attempt owns import, headers and decode. Closing it must not cancel a command's later attempts.
  function httpDeadline({signal, timeoutMs = 12000, isCurrent = () => true, setTimer = setTimeout, clearTimer = clearTimeout} = {}) {
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw Error('REQUEST_DEADLINE_INVALID');
    const active = scope(signal), writer = root.stateWriter, token = writer?.token();
    const current = () => !active.signal.aborted && isCurrent() && root.stateWriter === writer &&
      (!writer || writer.token() === token && writer.isCurrent?.() !== false);
    let timer, error, rejectStopped;
    const stopped = new Promise((_resolve, reject) => {rejectStopped = reject;});
    stopped.catch(() => {});
    const stop = cause => {if (error) return; error = cause; clearTimer(timer); rejectStopped(cause); active.abort();};
    const cancel = () => stop(Object.assign(Error('已停止等候這個畫面的回覆'), {name: 'AbortError', code: 'CANCELLED'}));
    active.signal.addEventListener('abort', cancel, {once: true});
    if (active.signal.aborted) cancel();
    else timer = setTimer(() => stop(Object.assign(Error('結果確認中，請勿重複送出'), {name: 'TimeoutError', code: 'REQUEST_TIMEOUT'})), timeoutMs);
    const load = work => Promise.race([stopped, Promise.resolve().then(() => {
      if (!current()) {cancel(); throw error;}
      return work();
    }).then(value => {if (!current()) {cancel(); throw error;} return value;})]);
    const close = () => {clearTimer(timer); active.signal.removeEventListener('abort', cancel); active.abort();};
    return {signal: active.signal, load, close, async run(work) {try {return await load(work);} finally {close();}}};
  }
  async function httpModule(load, request, options) {
    const deadline = httpDeadline(options);
    try {return await request(await deadline.load(load), deadline);}
    finally {deadline.close();}
  }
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
  const readonlyCatalogs = new Set([
    '/ro/client/showcase/manifest.json', '/ro/data/skill-trees.json', '/ro/data/map-info.json',
    '/skill-tree-layouts.json', '/skill-ui-assets.json',
  ]);
  const readonlyCatalogLoads = new Map();
  function readClassicAsset(url, options = {}) {
    if (!readonlyCatalogs.has(url) || options.signal || options.decode && options.decode !== 'json')
      return fetchClassicAsset(url, options);
    if (!readonlyCatalogLoads.has(url)) {
      const loading = fetchClassicAsset(url, {...options, cache: 'default'}).catch(error => {
        readonlyCatalogLoads.delete(url);
        throw error;
      });
      readonlyCatalogLoads.set(url, loading);
    }
    return readonlyCatalogLoads.get(url);
  }
  async function fetchClassicAsset(url, {decode = 'json', ...options} = {}) {
    return boundedAsset(async signal => {
      const {readResponseJson} = await import('/http-read.mjs?v=g211-w2-f-http');
      signal.throwIfAborted();
      const {data} = await readResponseJson(fetch, url, {...options, signal, decode: async (response, signal) => {
        if (!response.ok) throw Object.assign(new Error('素材讀取失敗'), {status: response.status}); // the status, as http-read.mjs checked() gives it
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
  async function post(attempt, {commandId, charId = null, signal = null, isCurrent = () => true,
    setTimer = setTimeout, clearTimer = clearTimeout, random = Math.random} = {}) {
    if (typeof commandId !== 'string' || !commandId) throw Error('COMMAND_ID_REQUIRED');
    const active = scope(signal), writer = root.stateWriter, token = writer?.token();
    let recovery = null;
    const current = () => !active.signal.aborted && isCurrent() && (!recovery || recovery.isCurrent()) && (!writer || root.stateWriter === writer &&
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
      if (!current()) throw cancelled();
      recovery = captureRecovery(charId);
      // mark tells the delivery lease (and so C8) whether this chain created the identity and when its first POST starts.
      const send = async (mark = {begun() {}, started() {}}) => {
      if (recovery) {
        const created = await waiting(() => recovery.journal.begin(recovery.owner, commandId, {signal: active.signal, isCurrent: current}));
        mark.begun(created);
        if (!created) throw Object.assign(Error('這筆指令仍在確認中，繼續等候伺服器推送'), {code: 'COMMAND_ALREADY_TRACKED', acceptanceUnknown: true});
      }
      for (let retry = 0; ; retry += 1) {
        if (!current()) throw cancelled();
        try {
          const result = await waiting(() => {mark.started(); return attempt(active.signal, retry);});
          completeRecovery(result?.data?.command);
          if (recovery && bodyAdmissionRefused(result?.data ?? result?.body)) {
            try {await waiting(() => recovery.journal.refuse(recovery.owner, commandId, {signal: active.signal, isCurrent: current}));}
            catch {if (!current()) throw cancelled(); root.console?.warn('COMMAND_RECOVERY_CLEANUP_UNKNOWN');}
          }
          return result;
        }
        catch (error) {
          if (!current() || error?.name === 'AbortError' || error?.code === 'CANCELLED') throw cancelled();
          if (Number.isFinite(error?.status) || String(error?.code).endsWith('_DEADLINE_INVALID') || commandAdmissionRefused(error)) {
            if (recovery && commandAdmissionRefused(error)) {
              try {await waiting(() => recovery.journal.refuse(recovery.owner, commandId, {signal: active.signal, isCurrent: current}));}
              catch {if (!current()) throw cancelled(); root.console?.warn('COMMAND_RECOVERY_CLEANUP_UNKNOWN');}
            }
            throw error;
          }
          if (retry === 2) {
            if (recovery) {
              try {await waiting(() => recovery.journal.exhaust(recovery.owner, commandId, {signal: active.signal, isCurrent: current}));}
              catch {if (!current()) throw cancelled(); root.console?.warn('COMMAND_RECOVERY_EXHAUST_UNKNOWN');}
            }
            for (const [id, entry] of exhausted) if (Date.now() - entry.at > 600_000 || !entry.current()) exhausted.delete(id);
            if (!recovery && Number.isSafeInteger(charId) && charId > 0) {
              if (exhausted.size >= 256) {exhausted.delete(exhausted.keys().next().value); root.console?.warn('COMMAND_RECOVERY_DROPPED', {lost: 1});}
              // The POST's signal/current predicate ends with transport cleanup. Recovery belongs to the owner instead.
              exhausted.set(commandId, {charId, at: Date.now(), current: () =>
                root.stateWriter === writer && writer?.token() === token && writer?.isCurrent?.() !== false});
            }
            throw Object.assign(Error('結果未定，繼續等候伺服器推送'),
              {code: error?.code ?? 'COMMAND_ACCEPTANCE_UNKNOWN', acceptanceUnknown: true, acceptanceExhausted: true, cause: error});
          }
          const suggested = Number(error?.retryAfterMs);
          const delay = Number.isFinite(suggested) && suggested >= 0 ? Math.max(1, Math.min(30_000, suggested))
            : Math.round(250 * 2 ** retry * (1 + Math.max(0, Math.min(1, random())) * 0.5));
          let timer;
          try {await waiting(() => new Promise(resolve => {timer = setTimer(resolve, delay);}));}
          finally {if (timer !== undefined) clearTimer(timer);}
        }
      }
      };
      return await (recovery ? recovery.journal.delivery(recovery.owner, commandId, send, {signal: active.signal, isCurrent: current}) : send());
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
  // The push stream dropped (error/close/degraded; a Native gone is not a drop): the screen is locked until a full arrives again, with the
  // 1-based reconnect attempt number for the lock text; no full within deadlineMs of the drop -> onTimeout() (login page).
  // `down`/`upAt` mirror createResubscriber, so the count knows whether the try after a drop is the uncounted immediate one.
  // G8L-211 P0 F012: fulls that keep coming and dropping again never reach the deadline, so an unstable period (a drop until a connection
  // stays up for stableMs) also ends after maxDrops drops (onTimeout). Counted: losing a connection that had come back (a full unlocked
  // it) while visible; a failed reconnect try is no new drop. No timer: judged at each drop.
  // Already locked: a reconnect attempt failed and the next one is being scheduled (attempt number N+1).
  // First drop: the first reconnect attempt (number 1) is scheduled at once, so the text never says 0.
  // A hidden tab keeps the lock but does not start the deadline; resume() starts it.
  // The tab went to the background: the deadline stops (no redirect while nobody looks).
  // The tab is visible again and one reconnect is made at once: a fresh deadline starts now (and restarts if that try fails).
  // That try is the connection coming back, so the retry after it fails is the counted backoff, not another immediate try.
  function streamAdmission(kind, {expired, locked, capacity}, state, waiting, hold, exhaust) {
    if (expired) return false;
    // Initial admission is not a refused attempt. A healthy heartbeat can end a disconnect deadline,
    // but neither proves a baseline nor resets refusal/drop/backoff history.
    if (kind === 'capacity') {
      // Initial refusal + two automatic Retry-After opportunities; only an accepted full/gone resets this budget.
      if (++state.refusals > 2) return exhaust();
      // A refusal during a genuine outage cannot extend its existing 30-second deadline.
      if (!locked || capacity) waiting();
    } else waiting();
    hold(); return true;
  }
  // The same field on a raw response body (JSON text or object), for transports that decode later.
  function bodyAdmissionRefused(body) {
    let data = body;
    if (typeof data === 'string') { try { data = JSON.parse(data); } catch { return false; } }
    return data?.admission === 'refused';
  }
  root.addEventListener?.('pagehide', cancelAll);
  root.addEventListener?.('g211-command-scope-end', cancelAll);
  root.CommandTracking = {pastDeadline, scope, cancelAll, httpDeadline, httpModule, post, takeAbandon, createRecoveryJournal, captureRecovery, completeRecovery, boundedAsset, loadDeferredScript, preloadImage, readClassicAsset,
    commandAdmissionRefused, bodyAdmissionRefused, streamAdmission};
})(globalThis);
