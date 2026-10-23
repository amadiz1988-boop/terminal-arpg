// G8L-211 P-GUARD static layer (scripts/flow-ast.mjs): one case per way of writing a call, timer, trigger, alias, loop,
// sub-route, SSE text frame and internal-route guard, each with the row it must make (or must not make). The rules are the
// registry's (docs/g211/flow-registry.json), the same data the guard and the runtime layer read.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { rulesOf, tokenize } from './check-flow-registry.mjs';
import { astEntries, guardDecides, internalRouteHandlers, parseScript, sseTextSends, subRouteEntries } from './flow-ast.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const rules = rulesOf(JSON.parse(readFileSync(join(REPO, 'docs/g211/flow-registry.json'), 'utf8')));
const rows = (text, client = true) => { const t = tokenize(text); return astEntries(t, parseScript(t.code), { client, rules, wrappers: rules.wrappers }); };
const keys = (text, client) => rows(text, client).map((r) => `${r.kind} ${r.key}`);
const has = (text, kind, prefix, client = true) => assert.ok(keys(text, client).some((k) => k.startsWith(`${kind} ${prefix}`)), `${kind} ${prefix} missing for: ${text}\n  got ${JSON.stringify(keys(text, client))}`);
const lacks = (text, kind, prefix, client = true) => assert.ok(!keys(text, client).some((k) => k.startsWith(`${kind} ${prefix}`)), `${kind} ${prefix} must not be a row: ${text}`);

test('client calls: optional call, global object (also through an alias and `?.`), element access, .call, wrapper alias, loader', () => {
  has('fetch?.(u);', 'client-call', 'fetch(u');
  has("window?.fetch?.('/api/x');", 'client-call', "fetch('/api/x'");
  has("const w = window; w.fetch('/api/w');", 'client-call', "fetch('/api/w'");
  has("const w = globalThis; const v = w; v['fetch']('/api/v');", 'client-call', "fetch('/api/v'");
  has("fetch.call(window, '/api/c');", 'client-call', 'fetch(window');
  has("const g = api; g('/api/g');", 'client-call', "g('/api/g'");
  has('refresh?.();', 'client-call', 'refresh(');
  has("navigator.sendBeacon('/api/b');", 'client-call', "sendBeacon('/api/b'");
  has("new WebSocket('/ws');", 'client-call', "WebSocket('/ws'");
  has('new XMLHttpRequest();', 'client-call', 'new XMLHttpRequest');
  has('new window.XMLHttpRequest();', 'client-call', 'new XMLHttpRequest');
  has('location.reload();', 'client-call', 'reload::');
  has('window.location.reload?.();', 'client-call', 'reload::');
  lacks('obj.api(1); this.request(2);', 'client-call', 'api(');
});

test('bounded HTTP helpers remain registered network callers', () => {
  has("requestResponseJson(stateFetch, '/api/config', options);", 'client-call', 'requestResponseJson(stateFetch');
  has("readResponseJson(fetch, '/api/state', options);", 'client-call', 'readResponseJson(fetch');
  has("readJson(fetch, '/ro/data/skill-trees.json');", 'client-call', 'readJson(fetch');
});

test('timers: optional call, aliases (const, destructuring, parameter default), global element access, member timers, string code', () => {
  has('setTimeout?.(f, 1);', 'client-timer', 'timeout::');
  has('(setTimeout)(f, 1);', 'client-timer', 'timeout::');
  has("(0, window.fetch)('/api/p');", 'client-call', "fetch('/api/p'");
  has('setInterval?.(f, 1);', 'client-timer', 'interval::');
  has('const t = setTimeout; t(f, 1);', 'client-timer', 'timeout::const t = setTimeout; t(f, 1);');
  has('const t = setTimeout; t(f, 1);', 'client-timer', 'alias::');
  has('const { setInterval: every } = window;\nevery(f, 1);', 'client-timer', 'interval::every(f, 1);');
  has('function g({ setTimer = setTimeout } = {}) {\n  setTimer(f, 1);\n}', 'client-timer', 'timeout::setTimer(f, 1);');
  has('function g(t = window.setTimeout) {\n  t(f, 1);\n}', 'client-timer', 'timeout::t(f, 1);');
  has("globalThis['setTimeout'](f, 1);", 'client-timer', 'timeout::');
  has('requestAnimationFrame(f);', 'client-timer', 'raf::');
  has('requestIdleCallback(f);', 'client-timer', 'idle::');
  has('AbortSignal.timeout(5);', 'client-timer', 'abort-timeout::');
  has('scheduler.postTask(f, { delay: 1 });', 'client-timer', 'task::');
  has('window.scheduler.wait(5);', 'client-timer', 'task::');
  has("setTimeout('refresh()', 1);", 'client-call', 'computed::');
  has('setTimeout(() => refreshPanel(), 1);', 'client-timer', 'timeout-poll::');
  lacks('socket.setTimeout(5);', 'client-timer', 'alias::');
});

test('computed and string code: window[name](), window[name] = f, eval, new Function, Reflect.apply on a tracked function', () => {
  has('window[name]();', 'client-call', 'computed::');
  has('window[name] = f;', 'client-call', 'computed::');
  has("eval('x');", 'client-call', 'computed::');
  has("globalThis.eval('x');", 'client-call', 'computed::');
  has("new Function('return 1');", 'client-call', 'computed::');
  has('Reflect.apply(fetch, null, []);', 'client-call', 'computed::');
  lacks("window['fetch'];", 'client-call', 'computed::');
  has("eval('x');", 'server-timer', 'computed::', false);
});

test('values: a tracked function handed away is a row; a property name, typeof, an object key or a presence test is not', () => {
  has('const f = fetch.bind(window);', 'client-call', 'alias::');
  has('setTimeout(refresh, 1);', 'client-timer', 'trigger-ref::');
  has("el.addEventListener('click', refresh);", 'client-timer', 'trigger-ref::');
  has('export const hooks = { refreshState };', 'client-timer', 'trigger-ref::');
  has('run(window.setTimeout);', 'client-timer', 'alias::');
  has("const Obs = globalThis.MutationObserver;", 'client-call', 'alias::');
  lacks('x.setTimeout = 1; y.refresh(); typeof fetch;', 'client-timer', 'alias::');
  lacks('const o = { refresh: () => 1 };', 'client-timer', 'trigger-ref::');
  lacks('if (!window.MutationObserver) none(); if (globalThis.fetch === undefined) none();', 'client-call', 'alias::');
  has('use(window.MutationObserver);', 'client-call', 'alias::');
  lacks("const o = { requestAnimationFrame: (...a) => 1 };", 'client-timer', 'alias::');
  assert.equal(keys('const O = globalThis.MutationObserver;\nif (!O) stop();\nif (O === x) stop();').filter((k) => k.includes('alias::')).length, 1, 'only the definition, not the presence tests');
});

test('triggers: event names through const, for-of, forEach and ?:, unknown names, global-only events, on-properties, Object.assign, constructors', () => {
  has("const ev = 'visibilitychange'; document.addEventListener(ev, f);", 'client-timer', 'trigger::');
  has("for (const e of ['click', 'online']) el.addEventListener(e, f);", 'client-timer', 'trigger::');
  lacks("for (const e of ['click', 'keydown']) el.addEventListener(e, f);", 'client-timer', 'trigger::');
  has("['focus'].forEach((e) => window.addEventListener(e, f));", 'client-timer', 'trigger::');
  lacks("['x'].map((e) => window.addEventListener(e, f));", 'client-timer', 'trigger::'); // resolved to a name that is not lifecycle
  has("el.addEventListener(flag ? 'click' : 'storage', f);", 'client-timer', 'trigger::');
  has('el.addEventListener(name, f);', 'client-timer', 'trigger::');
  has("addEventListener(opts.event ?? 'x', f);", 'client-timer', 'trigger::');
  has("window.addEventListener('focusin', f);", 'client-timer', 'trigger::');
  has("document.addEventListener('blur', f);", 'client-timer', 'trigger::');
  has("addEventListener('blur', f);", 'client-timer', 'trigger::'); // a bare addEventListener is window's
  has("document.body.addEventListener('focusout', f);", 'client-timer', 'trigger::');
  lacks("input.addEventListener('focusin', f);", 'client-timer', 'trigger::');
  has("el.addEventListener('message', f);", 'client-timer', 'trigger::');
  has("window['onfocus'] = f;", 'client-timer', 'trigger::');
  has('window.onfocus = f;', 'client-timer', 'trigger::');
  has('onvisibilitychange = f;', 'client-timer', 'trigger::');
  has('bc.onmessage ??= f;', 'client-timer', 'trigger::');
  has('Object.assign(window, { onfocus: f });', 'client-timer', 'trigger::');
  has("Object.defineProperty(document, 'onvisibilitychange', { value: f });", 'client-timer', 'trigger::');
  lacks('Object.assign(panel, { onfocus: f });', 'client-timer', 'trigger::');
  for (const c of ['IntersectionObserver', 'MutationObserver', 'ResizeObserver', 'PerformanceObserver', 'ReportingObserver', 'BroadcastChannel', 'MessageChannel', 'Worker', 'SharedWorker'])
    has(`new ${c}(f);`, 'client-timer', 'trigger::');
  has("new window.BroadcastChannel('x');", 'client-timer', 'trigger::');
  has('const O = MutationObserver;\nnew O(f);', 'client-timer', 'trigger::new O(f);');
});

test('loops: self-scheduling functions and constant-true loops with an await; a plain recursion or a bounded loop is not one', () => {
  has('function a() { x().then(a); }', 'client-timer', 'loop::');
  has('function b() { x().then(() => b()); }', 'client-timer', 'loop::');
  has('function b2() { x().catch(() => { y(() => b2()); }); }', 'client-timer', 'loop::');
  has('function c() { queueMicrotask(c); }', 'client-timer', 'loop::');
  has('async function d() { await x(); d(); }', 'client-timer', 'loop::');
  has('const e = () => x().finally(e);', 'client-timer', 'loop::');
  has('async function w() { while (true) { await x(); } }', 'client-timer', 'loop::');
  has('async function w2() { for (;;) { await x(); } }', 'client-timer', 'loop::');
  has('async function w3() { do { await x(); } while (1); }', 'client-timer', 'loop::');
  lacks('function walk(n) { n.kids.forEach((k) => walk(k)); }', 'client-timer', 'loop::');
  lacks('function walk2(n) { el.addEventListener("click", () => { walk2(n); }); }', 'client-timer', 'loop::');
  lacks('async function e(n) { if (n) await e(n.next); }', 'client-timer', 'loop::');
  lacks('async function w4() { while (more) { await x(); } }', 'client-timer', 'loop::');
  lacks('function w5() { while (true) { if (x()) break; } }', 'client-timer', 'loop::');
  lacks('function t() { setTimeout(t, 1); }', 'client-timer', 'loop::'); // the timer row already covers it
});

test('server timers: optional call, aliases, node:timers / timers / timers/promises imports and require, globalThis', () => {
  has('setInterval?.(f, 1);', 'server-timer', 'setInterval?.(f, 1);', false);
  has('const every = setInterval; every(f, 1);', 'server-timer', 'alias::', false);
  has('const every = setInterval;\nevery(f, 1);', 'server-timer', 'every(f, 1);', false);
  has("import { setInterval as tick } from 'node:timers';\ntick(f, 1);", 'server-timer', 'tick(f, 1);', false);
  has("import { setInterval as tick } from 'node:timers';", 'server-timer', 'import timers', false);
  has("import * as T from 'timers';\nT.setTimeout(f, 1);", 'server-timer', 'T.setTimeout(f, 1);', false);
  has("import * as T from 'node:timers';\nconst s = T.setInterval;\ns(f, 1);", 'server-timer', 's(f, 1);', false);
  has("import { setTimeout as sleep } from 'node:timers/promises';", 'server-timer', 'import timers/promises', false);
  has("const { setTimeout: s } = require('node:timers');\ns(f, 1);", 'server-timer', 's(f, 1);', false);
  has("const T = await import('node:timers');\nT.setInterval(f, 1);", 'server-timer', 'T.setInterval(f, 1);', false);
  has('globalThis.setImmediate(f);', 'server-timer', 'globalThis.setImmediate(f);', false);
  has('function r({ setTimer = setTimeout } = {}) {\n  setTimer(f, 1);\n}', 'server-timer', 'setTimer(f, 1);', false);
  lacks('fetch(u); refresh();', 'client-call', '', false);
});

test('SSE text frames: a literal event name is a send, `event: ${name}` is a dynamic send to register', () => {
  const sends = (text) => { const t = tokenize(text); return sseTextSends(t, parseScript(t.code)).map((r) => r.key); };
  assert.deepEqual(sends("res.write('event: rv1\\ndata: {}\\n\\n');"), ['send:rv1']);
  assert.deepEqual(sends('res.write(`event: rv2\\ndata: ${x}\\n\\n`);'), ['send:rv2']);
  assert.ok(sends('lines.push(`event: ${name}`);')[0].startsWith('send?::'));
  assert.deepEqual(sends("const s = 'no event here';"), []);
});

test('sub-routes: a literal compared with a computed part of the path (slice, split, a derived variable, switch, includes)', () => {
  const subs = (text) => { const t = tokenize(text); return subRouteEntries(t, parseScript(t.code), () => 'ANY').map((r) => r.key); };
  assert.deepEqual(subs("if (url.pathname.slice('/api/a/'.length) === 'claim') x();"), ['ANY sub:claim']);
  assert.deepEqual(subs("const [, , part] = url.pathname.split('/'); if (part === 'b') x();"), ['ANY sub:b']);
  assert.deepEqual(subs("const rest = pathname.slice(9); switch (rest) { case 'c': break; }"), ['ANY sub:c']);
  assert.deepEqual(subs("const rest = decodeURIComponent(url.pathname.slice(9)); if (['d', 'e'].includes(rest)) x();"), ['ANY sub:d', 'ANY sub:e']);
  assert.deepEqual(subs("if (url.pathname === '/api/x') x(); if (mode === 'y') z();"), []);
});

test('internal-guard: the route\'s if must decide on a predicate guard; a handler guard\'s result only has to be used', () => {
  const guarded = (text) => {
    const sf = parseScript(text);
    const [h] = internalRouteHandlers(sf);
    const kind = (call) => { const n = call.expression.text ?? call.expression.name?.text; return n === 'loopbackRequest' ? 'predicate' : n === 'counterResponse' ? 'handler' : null; };
    return guardDecides(h.ifStatement, sf, kind);
  };
  assert.equal(guarded("if (url.pathname === '/api/internal/a' && loopbackRequest(r)) { ok(); }"), true);
  assert.equal(guarded("if (url.pathname === '/api/internal/a') { if (!loopbackRequest(r)) return 404; ok(); }"), true);
  assert.equal(guarded("if (url.pathname === '/api/internal/a') { const ok = loopbackRequest(r); if (!ok) return 404; }"), true);
  assert.equal(guarded("if (url.pathname === '/api/internal/a') { return loopbackRequest(r) ? 200 : 404; }"), true);
  assert.equal(guarded("if (url.pathname === '/api/internal/a') { const ok = loopbackRequest(r); return 200; }"), false);
  assert.equal(guarded("if (url.pathname === '/api/internal/a') { loopbackRequest(r); return 200; }"), false);
  assert.equal(guarded("if (url.pathname === '/api/internal/a') { await loopbackRequest(r); return 200; }"), false);
  assert.equal(guarded("if (url.pathname === '/api/internal/a') { const res = counterResponse(r); return json(res.status); }"), true);
  assert.equal(guarded("if (url.pathname === '/api/internal/a') { counterResponse(r); return 200; }"), false);
});
