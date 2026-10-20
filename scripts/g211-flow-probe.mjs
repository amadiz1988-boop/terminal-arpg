// G8L-211 P-GUARD runtime layer: whatever way the code is written (optional call, alias, computed name, eval), a read has to
// go through fetch / EventSource / XMLHttpRequest / WebSocket / sendBeacon / navigation, and a repeat has to come from a
// timer, an event or a promise chain. This probe owns those globals in a test or page fixture: a virtual clock runs the
// timers (no real wait), every request is recorded per client and endpoint with where it came from, and a page left idle for
// N virtual seconds that reads the same API endpoint twice FAILs (IDLE_REPEAT_READ). Nothing is waived in this file: the
// allowed exceptions of the connection rules ("不算違規") are named in docs/g211/flow-registry.json `runtime.allow`, and a
// known violation still in the code is a dated `runtime.residual` row (past its date it FAILs, fixed it must be removed).
import { AsyncLocalStorage } from 'node:async_hooks';
import { setImmediate as realImmediate } from 'node:timers';

export const READ_METHODS = Object.freeze(['GET', 'HEAD']);
// An API read (what the rules count); static assets (maps, images, JSON data files) are not reads of game state.
export const API_PATH = /^\/(?:api|auth)(?:\/|$)/;
// A user action owns what it causes for this long (the request itself and a debounce after it); later work is the page's own.
export const USER_WINDOW_MS = 5_000;
const MATCH_KEYS = ['endpoint', 'origin', 'file', 'client', 'event'];
const origin = new AsyncLocalStorage();

const pathOf = (url) => { try { return new URL(String(url), 'http://fixture.invalid').pathname; } catch { return String(url); } };
const callerFile = () => {
  for (const line of String(new Error().stack).split('\n').slice(2)) {
    const m = /\(?((?:file:\/\/\/)?[A-Za-z]:[^():]+|\/[^():]+|[\w./-]+\.(?:m?js|html)):(\d+):\d+\)?$/.exec(line.trim());
    if (m && !/g211-flow-probe\.mjs$/.test(m[1]) && !/^node:/.test(m[1])) return `${m[1].replace(/^file:\/\/\//, '').replace(/\\/g, '/')}:${m[2]}`;
  }
  return 'unknown';
};
const matches = (a, row) => Object.entries(a.match ?? {}).every(([k, v]) => (k === 'file' ? String(row.file ?? '').replace(/:\d+$/, '').endsWith(v) : k === 'event' ? row.event === v : row[k] === v));

// runtime.exceptions: [{id, rule}] - each one quotes the "不算違規" line it stands on. runtime.allow: [{id, exception, match,
// max?, perSecond?, reason, by}] - `max` reads per origin (default 1), or a rate. runtime.residual: [{id, match, until,
// owner, reason}] - a violation that is still in the code, with the date it has to be gone by.
export function validateRuntime(runtime = {}, today = new Date().toISOString().slice(0, 10)) {
  const problems = [];
  const names = new Set((runtime.exceptions ?? []).map((e) => e.id));
  for (const e of runtime.exceptions ?? []) if (!e.id || !String(e.rule ?? '').trim()) problems.push(`RUNTIME_EXCEPTION_INVALID ${e.id ?? '?'}: needs id and rule (the 不算違規 text it stands on)`);
  const validMatch = (m) => m && typeof m === 'object' && Object.keys(m).length > 0 && Object.keys(m).every((k) => MATCH_KEYS.includes(k));
  for (const a of runtime.allow ?? [])
    if (!a.id || !names.has(a.exception) || !validMatch(a.match) || !String(a.reason ?? '').trim() || !/^G8L-\d+$/.test(a.by ?? ''))
      problems.push(`RUNTIME_ALLOW_INVALID ${a.id ?? '?'}: needs id, a listed exception, a match (${MATCH_KEYS.join('/')}), reason and by=G8L-<n>`);
  for (const r of runtime.residual ?? []) {
    if (!r.id || !validMatch(r.match) || !/^\d{4}-\d{2}-\d{2}$/.test(r.until ?? '') || !String(r.owner ?? '').trim() || !String(r.reason ?? '').trim())
      problems.push(`RUNTIME_RESIDUAL_INVALID ${r.id ?? '?'}: needs id, match, until (YYYY-MM-DD), owner and reason`);
    else if (today > r.until) problems.push(`RUNTIME_RESIDUAL_EXPIRED ${r.id}: until ${r.until} (${r.reason})`);
  }
  return problems;
}

export function createFlowProbe({ runtime = {}, startMs = Date.UTC(2026, 9, 18, 0, 0, 0), trace = false } = {}) {
  let now = startMs;
  let seq = 0;
  let phase = 'boot';
  let idleFrom = null;
  let userActions = 0;
  const timers = new Map();
  const requests = [];
  const errors = [];
  const sql = [];
  const current = () => origin.getStore() ?? { origin: phase === 'boot' ? 'boot' : 'idle', id: phase };

  // A timer keeps the user action or server timer that set it; one set by boot code that fires in the idle window belongs
  // to the idle window (that is what polling looks like).
  function schedule(kind, fn, delay, args, repeat) {
    const id = ++seq;
    const store = current();
    const run = () => {
      const own = store.origin === 'user' || store.origin === 'server-timer';
      const ctx = own ? { ...store, event: `${store.event ?? store.origin}>${kind}` } : { origin: phase === 'boot' ? 'boot' : 'idle', id: phase, event: `${store.event ?? 'boot'}>${kind}` };
      origin.run(ctx, () => {
        if (typeof fn === 'function') fn(...args);
        else errors.push({ kind: 'STRING_TIMER', message: String(fn).slice(0, 120), violation: true });
      });
    };
    const ms = Math.max(0, Number(delay) || 0);
    timers.set(id, { id, kind, at: now + ms, delay: Math.max(kind === 'interval' ? 1 : 0, ms), run, repeat, file: callerFile() });
    return id;
  }
  const clear = (id) => { timers.delete(typeof id === 'object' && id ? id.id : id); };
  const handle = (id) => ({ id, unref() { return this; }, ref() { return this; }, hasRef: () => false, refresh() { return this; }, [Symbol.toPrimitive]: () => id });
  const api = {
    setTimeout: (fn, delay, ...args) => handle(schedule('timeout', fn, delay, args, false)),
    setInterval: (fn, delay, ...args) => handle(schedule('interval', fn, delay, args, true)),
    setImmediate: (fn, ...args) => handle(schedule('immediate', fn, 0, args, false)),
    clearTimeout: clear, clearInterval: clear, clearImmediate: clear,
    requestAnimationFrame: (fn) => schedule('raf', () => fn(now - startMs), 16, [], false),
    cancelAnimationFrame: clear,
    requestIdleCallback: (fn) => schedule('idle', () => fn({ didTimeout: false, timeRemaining: () => 0 }), 50, [], false),
    cancelIdleCallback: clear,
  };
  const VDate = class extends Date {
    constructor(...a) { if (a.length) super(...a); else super(now); }
    static now() { return now; }
  };
  const performance = { now: () => now - startMs, mark() {}, measure() {}, clearMarks() {}, clearMeasures() {}, getEntriesByName: () => [], getEntriesByType: () => [], timeOrigin: startMs };
  const abortSignal = {
    abort: (reason) => AbortSignal.abort(reason),
    any: (signals) => AbortSignal.any(signals),
    timeout: (ms) => { const c = new AbortController(); api.setTimeout(() => c.abort(new DOMException('signal timed out', 'TimeoutError')), ms); return c.signal; },
  };

  function record({ transport, method = 'GET', url, client = 'page' }) {
    const store = current();
    const t = now - startMs;
    // Past the user window the action no longer owns the work (a stream loop or a timer chain it started is the page's).
    const stale = store.origin === 'user' && t - store.at > USER_WINDOW_MS;
    const row = { t, phase, transport, method: String(method).toUpperCase(), path: pathOf(url), url: String(url).slice(0, 200), client,
      origin: stale ? 'idle' : store.origin, originId: stale ? 'idle' : store.id, event: store.event ?? null, file: store.file ?? null };
    row.endpoint = `${row.method} ${row.path}`;
    if (trace) row.stack = String(new Error().stack).split('\n').slice(2, 40).map((l) => l.trim().replace(/^at /, '')).filter((l) => !/g211-(?:flow-probe|page-fixture)\.mjs|node:internal/.test(l)).join(' < ');
    requests.push(row);
    return row;
  }
  async function flush(rounds = 6) { for (let i = 0; i < rounds; i += 1) await new Promise((r) => realImmediate(r)); }
  // Run every timer due up to now+ms in time order; microtasks and fixture I/O settle between callbacks.
  async function advance(ms) {
    const until = now + ms;
    for (;;) {
      await flush();
      let next = null;
      for (const t of timers.values()) if (t.at <= until && (!next || t.at < next.at || (t.at === next.at && t.id < next.id))) next = t;
      if (!next) break;
      now = Math.max(now, next.at);
      if (next.repeat) next.at = now + next.delay; else timers.delete(next.id);
      try { next.run(); } catch (error) { errors.push({ kind: next.kind, message: String(error?.message ?? error).slice(0, 200) }); }
    }
    now = until;
    await flush();
  }
  return {
    ...api, Date: VDate, performance, AbortSignal: abortSignal,
    now: () => now, elapsed: () => now - startMs, advance, flush, record, requests, errors, sql, timers,
    get phase() { return phase; },
    // Boot is over: from here on the page is left alone (no user input) for the idle window.
    startIdle() { phase = 'idle'; idleFrom = now - startMs; },
    // One user action; what it causes inside USER_WINDOW_MS (its debounce included) is that action's.
    user(fn) { userActions += 1; return origin.run({ origin: 'user', id: `user#${userActions}`, at: now - startMs }, fn); },
    // Run fn as an event of the current phase (a lifecycle event, an observer, a stream frame): never a user action.
    event(name, fn) { return origin.run({ origin: phase === 'boot' ? 'boot' : 'idle', id: phase, event: name }, fn); },
    // Server side: timers a server module sets (callbacks are server-timer origin, keyed by the file:line that set them).
    serverTimers() {
      const wrap = (kind) => (fn, delay, ...args) => { const file = callerFile(); return origin.run({ origin: 'server-timer', id: file, file }, () => api[kind](fn, delay, ...args)); };
      return { ...api, setTimeout: wrap('setTimeout'), setInterval: wrap('setInterval'), setImmediate: wrap('setImmediate') };
    },
    // A server route handler: each request is recorded for the client the handler names (session, viewer or address).
    wrapHandler(handler, { clientOf = (request) => request?.headers?.['x-fixture-client'] ?? request?.socket?.remoteAddress ?? 'client' } = {}) {
      return (request, response) => { record({ transport: request?.transport ?? 'route', method: request?.method, url: request?.url, client: clientOf(request) }); return handler(request, response); };
    },
    // A fake DB in a node test calls this per statement, so a server timer that runs SQL shows up with the file that set it.
    query(label = 'sql') { const store = current(); sql.push({ t: now - startMs, phase, label, origin: store.origin, file: store.file ?? null, originId: store.id }); },
    report: (today) => evaluate({ requests, sql, errors, runtime, idleMs: idleFrom === null ? 0 : now - startMs - idleFrom, today }),
  };
}

const maxOf = (a, idleMs, fallback) => (a.max ?? (a.perSecond ? Math.max(1, Math.floor((idleMs / 1000) * a.perSecond) + 1) : fallback));
// The verdict. API reads after boot are grouped per client, endpoint and origin (the idle window is one origin, each user
// action another); two or more = IDLE_REPEAT_READ unless runtime.allow names that read (within its max/rate). Server-timer
// SQL needs an allow entry too (SERVER_TIMER_SQL): the hot path has 0 SQL, the listed safety net runs within its rate.
// A violation a runtime.residual row matches is reported as residual (dated), not as a failure.
export function evaluate({ requests, sql = [], errors = [], runtime = {}, idleMs = 0, today = new Date().toISOString().slice(0, 10) }) {
  const allow = runtime.allow ?? [];
  const residual = runtime.residual ?? [];
  // Two exceptions shape the grouping itself, so they too only apply when the registry names them: `entry-read` (the
  // entry's reads before the idle window are not counted) and `user-action` (each user action is its own origin).
  const named = new Set((runtime.exceptions ?? []).map((e) => e.id));
  const found = [];
  const waived = [];
  // Each read is judged on its own row: one an allow entry names counts against that entry, one a residual names counts
  // against the residual, the rest of the group counts on its own (a residual never hides an unrelated repeat).
  const groups = new Map();
  const violations = []; const residuals = []; const used = new Set();
  for (const r of requests) {
    if ((r.phase === 'boot' && named.has('entry-read')) || !READ_METHODS.includes(r.method) || !(API_PATH.test(r.path) || r.transport === 'navigation')) continue;
    const a = allow.find((entry) => matches(entry, r));
    const res = a ? null : residual.find((entry) => matches(entry, r));
    const bucket = r.origin === 'user' && named.has('user-action') ? r.originId : r.origin === 'user' ? 'user' : r.origin;
    const key = `${r.client}\0${r.endpoint}\0${bucket}\0${a ? `allow:${a.id}` : res ? `residual:${res.id}` : ''}`;
    if (!groups.has(key)) groups.set(key, { rows: [], a, res });
    groups.get(key).rows.push(r);
  }
  for (const { rows, a, res } of groups.values()) {
    if (a && rows.length <= maxOf(a, idleMs, 1)) { waived.push({ allow: a.id, endpoint: rows[0].endpoint, origin: rows[0].origin, count: rows.length }); continue; }
    if (rows.length < 2) continue;
    const v = { code: 'IDLE_REPEAT_READ', client: rows[0].client, endpoint: rows[0].endpoint, origin: rows[0].origin, originId: rows[0].originId, event: rows[0].event, file: rows[0].file, count: rows.length, at: rows.map((r) => r.t), allow: a?.id ?? null };
    if (res && today <= res.until) { residuals.push({ ...v, residual: res.id, until: res.until }); used.add(res.id); }
    else found.push(res ? { ...v, code: 'RUNTIME_RESIDUAL_EXPIRED', residual: res.id, until: res.until } : v);
  }
  const timerSql = new Map();
  for (const q of sql) if (q.origin === 'server-timer' && q.phase !== 'boot') { const k = `${q.file}\0${q.label}`; timerSql.set(k, [...(timerSql.get(k) ?? []), q]); }
  for (const rows of timerSql.values()) {
    const row = { origin: 'server-timer', file: rows[0].file, endpoint: `SQL ${rows[0].label}` };
    const a = allow.find((entry) => matches(entry, row));
    const max = a ? maxOf(a, idleMs, 0) : 0;
    if (rows.length > max) found.push({ code: 'SERVER_TIMER_SQL', ...row, count: rows.length, max, allow: a?.id ?? null });
    else waived.push({ allow: a.id, endpoint: row.endpoint, origin: 'server-timer', count: rows.length });
  }
  for (const e of errors) if (e.violation) found.push({ code: e.kind, endpoint: e.message });
  violations.push(...found);
  return { ok: violations.length === 0, violations, residuals, residualsUsed: [...used], waived, idleMs, reads: requests.filter((r) => r.phase !== 'boot').length };
}
