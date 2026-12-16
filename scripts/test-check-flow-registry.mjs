// G8L-211 P-GUARD: the flow registry guard (scripts/check-flow-registry.mjs) must fail on every flow nobody registered.
// Fixture repos are built in a temp dir; the last tests run the guard on this repo and on a mutated copy of it.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { classify } from './ci-change-classifier.mjs';
import * as guard from './check-flow-registry.mjs';

const { KNOWN_GAPS = [], FIXED_GAPS = [], LIMITS, checkRegistry, run, scanRepo, toRegistryEntries } = guard;

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const TODAY = '2026-10-17';
// The fixture repos use this repo's rules and runtime (one copy of the data, docs/g211/flow-registry.json).
const REPO_REGISTRY = JSON.parse(readFileSync(join(REPO, 'docs/g211/flow-registry.json'), 'utf8'));
const RULES = REPO_REGISTRY.rules;
const RUNTIME = REPO_REGISTRY.runtime;
// The UNTRIAGED ceiling this PR shipped with. LIMITS.untriagedMax may only go down from here; raising it fails this file.
const UNTRIAGED_CEILING_AT_INTRODUCTION = 354;
// The same for flows that have no code row yet (review #260 r2).
const FLOWS_WITHOUT_ENTRIES_AT_INTRODUCTION = 91;

const FILES = {
  'ops/ro-stack/dashboard.mjs': `import './state-sse.mjs';
import './pa-notify-relay.mjs';
import './persistent-agent/command-wakeup.mjs';
import { directLoopbackRequest } from './dashboard-local.mjs';
import './dashboard/admin-rescue.mjs';
function loopbackRequest(request) {
  return directLoopbackRequest(request);
}
export function handle(request, url) {
  if (url.pathname === '/api/internal/probe') {
    if (!loopbackRequest(request)) return 404;
    return 'ok';
  }
  // if (url.pathname === '/api/commented-out') return 1;
  if (request.method === 'GET' && url.pathname === '/api/ping') return 'pong';
  if (url.pathname.match(/^\\/api\\/items\\/(\\d+)$/)) return 'item';
  return \`/api/items/\${url.search}\`;
}
setInterval(() => heartbeat(), 5000);
`,
  'ops/ro-stack/dashboard-local.mjs': `export function directLoopbackRequest(request) {
  if (request.socket.remoteAddress !== '127.0.0.1') return false;
  return !Object.keys(request.headers).some((name) => name.startsWith('cf-'));
}
`,
  'ops/ro-stack/dashboard/admin-rescue.mjs': `import { lifecycleRoute } from './test-character-lifecycle.mjs';
export const rescue = (url) => lifecycleRoute(url);
`,
  'ops/ro-stack/dashboard/test-character-lifecycle.mjs': `export const lifecycleRoute = (url) => url.pathname === '/api/admin/test-fixture/lifecycle';
`,
  'ops/ro-stack/state-sse.mjs': `export const send = (type) => encodeSseEvent({ event: 'full', data: {} }) + encodeSseEvent({ event: 'heartbeat', data: {} });
`,
  'ops/ro-stack/pa-notify-relay.mjs': `export function onLine(line, event) {
  if (line === 'PONG') return;
  if (event.t === 'full') return 1;
  if (['reset'].includes(event.t)) return 2;
}
`,
  'ops/ro-stack/persistent-agent/command-wakeup.mjs': `export const wake = (socket) => socket.send('PA_WAKE_V1', 1, '127.0.0.1');
`,
  'ops/ro-stack/dashboard/app.js': `const stream = new EventSource('/api/state-stream');
stream.addEventListener('full', () => {});
stream.addEventListener('heartbeat', () => {});
document.addEventListener('click', () => {});
panel.dispatchEvent(new CustomEvent('panel-ready'));
panel.addEventListener('panel-ready', () => {});
fetch('/api/preferences', { method: 'POST' });
setInterval(() => tickClock(), 1000);
setTimeout(() => closeDialog(), 300);
`,
  'docs/g211/flow-registry.json': JSON.stringify({ rules: RULES, runtime: RUNTIME }),
  'ops/ro-stack/dashboard/index.html': '<!doctype html><html><body>\n<script src="/app.js?v=1" defer></script>\n</body></html>\n',
  'ops/ro-stack/tests/test-ignored.mjs': `fetch('/api/never-scanned');\nsetInterval(() => {}, 1);\n`,
  'native/src/map/persistent_agent_notify.hpp': `publish(cid, frame(cid, aid, "full", seq, ts, "imm", reason, body));
publish(cid, frame(cid, aid, "reset", seq, ts, "imm", reason, body));
if (words[0] == "SUB") send_line(sub, "PONG");
`,
  'docs/g211/native-contract/notify-events.json': JSON.stringify({ frames: { reset: { events: [{ kind: 'x' }] } } }),
  'native/src/char/char.cpp': `if(committed)pa_wake::notify_result(cid);\n`,
};

function makeRepo(extra = {}) {
  const root = mkdtempSync(join(tmpdir(), 'flowreg-'));
  for (const [rel, text] of Object.entries({ ...FILES, ...extra })) {
    if (text === null) continue;
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), text);
  }
  return root;
}
const withRepo = (extra, fn) => {
  const root = makeRepo(extra);
  try { return fn(root); } finally { rmSync(root, { recursive: true, force: true }); }
};
const NATIVE = (root) => ({ nativeRepo: join(root, 'native') });
const registryFrom = (scanned, over = {}) => ({
  version: 1,
  flows: [{ id: 'F001', domain: 'x', name: 'x', owner: 'x' }],
  entries: toRegistryEntries(scanned.entries, () => 'F001'),
  allow: [],
  nativeEvents: { 'reset.x': { flow: 'F001', ignored: 'fixture event' } },
  rules: RULES,
  runtime: RUNTIME,
  ...over,
});
const verdict = (root, edit = {}, opts = {}) => {
  const baseline = scanRepo(root, NATIVE(root));
  const registry = registryFrom(baseline, edit.registry);
  const files = edit.files ?? {};
  const mutated = scanRepo(root, {
    ...NATIVE(root), ...opts.scan,
    readText: (rel) => (rel in files ? files[rel] : readFileSync(join(root, rel), 'utf8')),
  });
  return checkRegistry(mutated, typeof edit.registry === 'function' ? edit.registry(registry) : registry, { today: TODAY, ...opts.check });
};
const codes = (result) => result.problems.map((p) => `${p.code}:${p.kind ?? ''}`);
const app = (add) => ({ 'ops/ro-stack/dashboard/app.js': FILES['ops/ro-stack/dashboard/app.js'] + add });
const server = (add) => ({ 'ops/ro-stack/dashboard.mjs': FILES['ops/ro-stack/dashboard.mjs'] + add });

test('push-sweep V7: a generated bundle that production imports is not walked into; the same code in any other file still is', () => {
  const body = "fetch('/api/state'); setTimeout(() => {}, 5);\n";
  const extra = { ...app("\nimport('./odin-rbl-bundle/stage.js'); import('./plain/stage.js');\n"),
    'ops/ro-stack/dashboard/odin-rbl-bundle/stage.js': body, 'ops/ro-stack/dashboard/plain/stage.js': body };
  withRepo(extra, (root) => {
    const files = new Set(scanRepo(root, NATIVE(root)).entries.map((e) => e.file));
    assert.ok(files.has('ops/ro-stack/dashboard/plain/stage.js'), 'an imported ordinary file is scanned');
    assert.ok(!files.has('ops/ro-stack/dashboard/odin-rbl-bundle/stage.js'), 'the generated bundle is a leaf of the import walk');
    const bundled = new Set(scanRepo(root, { ...NATIVE(root), generated: [] }).entries.map((e) => e.file));
    assert.ok(bundled.has('ops/ro-stack/dashboard/odin-rbl-bundle/stage.js'), 'without the rule the same file is scanned (the rule is what hides it)');
    assert.deepEqual(guard.GENERATED_BUNDLES, ['(^|/)dashboard/odin-rbl-bundle/'], 'only the rbl bundle directory is a generated leaf');
  });
});

test('fixture inventory: every kind is found, tests/comments/DOM listeners are not', () => withRepo({}, (root) => {
  const { entries, nativeSkipped } = scanRepo(root, NATIVE(root));
  assert.equal(nativeSkipped, false);
  const kinds = new Set(entries.map((e) => e.kind));
  for (const kind of ['route', 'client-call', 'client-timer', 'server-timer', 'sse-event', 'relay-frame', 'native-frame', 'udp'])
    assert.ok(kinds.has(kind), `kind ${kind} missing`);
  const text = JSON.stringify(entries);
  assert.ok(!text.includes('never-scanned'), 'tests/ is excluded');
  assert.ok(!text.includes('commented-out'), 'comments are not code');
  assert.ok(!entries.some((e) => e.kind === 'sse-event' && e.key.includes('click')), 'DOM listeners are not SSE events');
  assert.ok(entries.some((e) => e.kind === 'client-timer' && e.key.startsWith('timeout::') && e.key.includes('closeDialog')), 'every setTimeout is registered, a UI one too');
  assert.ok(!entries.some((e) => e.kind === 'sse-event' && e.key.includes('panel-ready')), 'a locally dispatched CustomEvent is not an SSE event');
  assert.ok(entries.some((e) => e.kind === 'route' && e.file.endsWith('test-character-lifecycle.mjs')), 'an excluded-looking file imported by production code is scanned');
  assert.equal(checkRegistry({ entries, nativeSkipped }, registryFrom({ entries }), { today: TODAY }).ok, true);
}));

test('classic bounded wrappers retain each asset and telemetry caller in the inventory', () => withRepo(app(`
readClassicAsset('/ro/maps/field.fld2.bin');
readClassicAsset('/ro/data/skill-trees.json');
const assetRead = readClassicAsset;
assetRead('/ro/client/manifest.json');
sendClassicTelemetry('/api/web-experience/telemetry', {method: 'POST'});
`), (root) => {
  const rows = scanRepo(root, NATIVE(root)).entries.filter(row => row.kind === 'client-call');
  for (const key of [
    "readClassicAsset('/ro/maps/field.fld2.bin'",
    "readClassicAsset('/ro/data/skill-trees.json'",
    "assetRead('/ro/client/manifest.json'",
    "sendClassicTelemetry('/api/web-experience/telemetry'",
  ]) assert.ok(rows.some(row => row.key === key), `missing bounded wrapper caller: ${key}`);
}));

test('an unregistered route fails, also a new method on a registered path and a new regex route', () => withRepo({}, (root) => {
  for (const add of [
    "if (url.pathname === '/api/new-thing') return 1;\n",
    "if (request.method === 'DELETE' && url.pathname === '/api/ping') return 1;\n",
    'if (url.pathname.match(/^\\/api\\/other\\/(\\d+)$/)) return 1;\n',
  ]) {
    const result = verdict(root, { files: server(add) });
    assert.equal(result.ok, false, add);
    assert.deepEqual(codes(result), ['UNREGISTERED_FLOW:route'], add);
  }
}));

test('client side: new endpoint, new call site on a known endpoint, new timer and new SSE listener fail', () => withRepo({}, (root) => {
  assert.deepEqual(codes(verdict(root, { files: app("fetch('/api/brand-new');\n") })), ['UNREGISTERED_FLOW:client-call', 'UNREGISTERED_FLOW:client-call']);
  assert.deepEqual(codes(verdict(root, { files: app("fetch('/api/preferences', { method: 'POST' });\n") })), ['UNREGISTERED_FLOW:client-call']);
  assert.deepEqual(codes(verdict(root, { files: app('setInterval(() => redraw(), 250);\n') })), ['UNREGISTERED_FLOW:client-timer']);
  assert.deepEqual(codes(verdict(root, { files: app('setTimeout(() => refreshPanel(), 900);\n') })), ['UNREGISTERED_FLOW:client-timer']);
  assert.deepEqual(codes(verdict(root, { files: app("stream.addEventListener('mystery', () => {});\n") })), ['UNREGISTERED_FLOW:sse-event', 'SSE_ORPHAN:sse-event']);
  assert.deepEqual(codes(verdict(root, { files: app("const s2 = new EventSource('/api/other-stream');\n") })), ['UNREGISTERED_FLOW:client-call', 'UNREGISTERED_FLOW:client-call']);
}));

test('server side: new timer, new SSE event, new relay frame, new UDP datagram fail', () => withRepo({}, (root) => {
  assert.deepEqual(codes(verdict(root, { files: server('setTimeout(() => reread(), 100);\n') })), ['UNREGISTERED_FLOW:server-timer']);
  const sse = 'ops/ro-stack/state-sse.mjs';
  assert.deepEqual(codes(verdict(root, { files: { [sse]: `${FILES[sse]}const x = encodeSseEvent({ event: 'surprise', data: {} });\n` } })), ['UNREGISTERED_FLOW:sse-event', 'SSE_ORPHAN:sse-event']);
  const relay = 'ops/ro-stack/pa-notify-relay.mjs';
  assert.deepEqual(codes(verdict(root, { files: { [relay]: `${FILES[relay]}if (event.t === 'command') return 2;\n` } })), ['UNREGISTERED_FLOW:relay-frame']);
  const wake = 'ops/ro-stack/persistent-agent/command-wakeup.mjs';
  assert.deepEqual(codes(verdict(root, { files: { [wake]: `${FILES[wake]}export const w2 = 'PA_RESULT_V3';\n` } })), ['UNREGISTERED_FLOW:udp']);
}));

test('native frames: skipped with a warning when NATIVE_REPO is unset, checked when set', () => withRepo({}, (root) => {
  const none = scanRepo(root, {});
  assert.equal(none.nativeSkipped, true);
  assert.ok(!none.entries.some((e) => e.kind === 'native-frame'));
  const reg = registryFrom(scanRepo(root, NATIVE(root)));
  assert.equal(checkRegistry(none, reg, { today: TODAY }).ok, true, 'native rows are not stale when native is skipped');
  const hpp = 'native/src/map/persistent_agent_notify.hpp';
  writeFileSync(join(root, hpp), `${FILES[hpp]}publish(cid, frame(cid, aid, "gone", seq, ts, "imm", reason, ""));\n`);
  assert.deepEqual(codes(checkRegistry(scanRepo(root, NATIVE(root)), reg, { today: TODAY })), ['UNREGISTERED_FLOW:native-frame']);
  writeFileSync(join(root, hpp), FILES[hpp]);
  const cpp = 'native/src/char/char.cpp';
  writeFileSync(join(root, cpp), `${FILES[cpp]}if(other)pa_wake::notify_result(cid);\n`);
  assert.deepEqual(codes(checkRegistry(scanRepo(root, NATIVE(root)), reg, { today: TODAY })), ['UNREGISTERED_FLOW:native-frame']);
}));

test('a registered flow whose code is gone is STALE_REGISTRY', () => withRepo({}, (root) => {
  const withoutTimer = FILES['ops/ro-stack/dashboard/app.js'].replace('setInterval(() => tickClock(), 1000);\n', '');
  const result = verdict(root, { files: { 'ops/ro-stack/dashboard/app.js': withoutTimer } });
  assert.equal(result.ok, false);
  assert.ok(result.problems.every((p) => p.code === 'STALE_REGISTRY'));
  assert.ok(result.problems.some((p) => p.kind === 'client-timer'));
}));

test('registry rules: unknown flow id, UNTRIAGED ceiling, residual expiry', () => withRepo({}, (root) => {
  const retarget = (flow, extra = {}) => (registry) => ({ ...registry, entries: registry.entries.map((e, i) => (i === 0 ? { ...e, flow, ...extra } : e)), ...extra.registry });
  assert.deepEqual(codes(verdict(root, { registry: retarget('F999') })), ['UNKNOWN_FLOW:route']);
  for (const ok of ['F001', 'UI', 'P-RETIRE', 'P-GUARD']) assert.equal(verdict(root, { registry: retarget(ok) }).ok, true, ok);
  assert.deepEqual(codes(verdict(root, { registry: retarget('UNTRIAGED') }, { check: { limits: { untriagedMax: 0, allowMax: 0 } } })), ['UNTRIAGED_OVER_BASELINE:']);
  assert.equal(verdict(root, { registry: retarget('UNTRIAGED') }, { check: { limits: { untriagedMax: 1, allowMax: 0 } } }).ok, true);
  assert.deepEqual(codes(verdict(root, { registry: retarget('P-RETIRE', { residual: '2026-10-16' }) })), ['RESIDUAL_EXPIRED:route']);
  assert.equal(verdict(root, { registry: retarget('P-RETIRE', { residual: '2026-11-30' }) }).ok, true);
  assert.deepEqual(codes(verdict(root, { registry: retarget('F001', { residual: 'soon' }) })), ['RESIDUAL_EXPIRED:route']);
}));

test('allow: needs reason and a G8L id, must still match something, and is capped by LIMITS.allowMax', () => withRepo({}, (root) => {
  const files = server("if (url.pathname === '/api/false-positive') return 1;\n");
  const probe = verdict(root, { files });
  const hit = probe.problems[0];
  const allow = (over = {}) => (registry) => ({ ...registry, allow: [{ kind: hit.kind, file: hit.file, key: hit.key, reason: 'literal is a log label', by: 'G8L-211', ...over }] });
  const ok = verdict(root, { files, registry: allow() }, { check: { limits: { untriagedMax: 99, allowMax: 1 } } });
  assert.equal(ok.ok, true, JSON.stringify(ok.problems));
  assert.equal(LIMITS.allowMax, 0, 'the real allow budget starts at zero and only shrinks');
  assert.deepEqual(codes(verdict(root, { files, registry: allow() })), ['ALLOW_OVER_BUDGET:']);
  const limits = { limits: { untriagedMax: 99, allowMax: 1 } };
  assert.deepEqual(codes(verdict(root, { files, registry: allow({ reason: '' }) }, { check: limits })), ['ALLOW_INVALID:route', 'UNREGISTERED_FLOW:route']);
  assert.deepEqual(codes(verdict(root, { files, registry: allow({ by: 'someone' }) }, { check: limits })), ['ALLOW_INVALID:route', 'UNREGISTERED_FLOW:route']);
  assert.deepEqual(codes(verdict(root, { files: {}, registry: allow() }, { check: limits })), ['ALLOW_STALE:route']);
}));

test('review #260 evasions fail: named-callback setTimeout loop, rAF/rIC loops, timed reload, a loader on a new trigger, any EventSource receiver', () => withRepo({ 'ops/ro-stack/dashboard/other-panel.mjs': 'export {};\n' }, (root) => {
  const has = (result, code, kind) => result.problems.some((p) => p.code === code && p.kind === kind);
  const cases = [
    ['function loop() { tick(); setTimeout(loop, 3000); }\n', 'client-timer'],
    ['function rvLoop(){ refreshCharacterPanel(); setTimeout(rvLoop, 3000); }\n', 'client-timer'],
    ['function frameLoop() { requestAnimationFrame(frameLoop); }\n', 'client-timer'],
    ['function idleLoop() { requestIdleCallback(idleLoop); }\n', 'client-timer'],
    ['setTimeout(() => location.reload(), 5000);\n', 'client-timer'],
    ['button.onclick = () => location.reload();\n', 'client-call'],
    ["window.addEventListener('focus', () => refreshState());\n", 'client-call'],
    ["window.addEventListener('focus', () => refreshState());\n", 'client-timer'],
    ["document.addEventListener('visibilitychange', () => refresh());\n", 'client-call'],
    ["function rvL(stateStream){ stateStream.addEventListener('rv260', () => {}); }\n", 'sse-event'],
    ["function rvFeed(feed){ feed.addEventListener('rv264', () => {}); }\n", 'sse-event'], // receiver name says nothing
  ];
  for (const [add, kind] of cases) assert.ok(has(verdict(root, { files: app(add) }), 'UNREGISTERED_FLOW', kind), `${kind} not caught: ${add}`);
  const other = 'ops/ro-stack/dashboard/other-panel.mjs';
  assert.ok(has(verdict(root, { files: { [other]: "export const bind = (source) => source.addEventListener('rv261', () => {});\n" } }), 'UNREGISTERED_FLOW', 'sse-event'), 'a stream handed to a file that never names EventSource');
}));

test('review #260 r2 evasions fail: a loader passed as a value, on-properties, observers/BroadcastChannel, timer aliases, template names', () => withRepo({}, (root) => {
  const caught = (add, kind = 'client-timer') => verdict(root, { files: app(add) }).problems.some((p) => p.code === 'UNREGISTERED_FLOW' && p.kind === kind);
  const cases = [
    'window.onfocus = refresh;\n',
    'document.onvisibilitychange = () => refreshCharacterResetInfo();\n', // not a wrapper name: the on-property is the trigger
    'new IntersectionObserver(refresh).observe(document.body);\n',
    'new MutationObserver(loadGameEntryLeanState).observe(document.body, { childList: true });\n',
    'new ResizeObserver(() => refreshCharacterResetInfo()).observe(document.body);\n',
    "const rvBc = new BroadcastChannel('rv'); rvBc.onmessage = refresh;\n",
    "const rvBc2 = new BroadcastChannel('rv'); rvBc2.onmessage = () => refreshCharacterResetInfo();\n",
    "existingChannel.addEventListener('message', () => refreshCharacterResetInfo());\n",
    'panel.onPoll = refresh;\n', // obj.cb = loader
    'const rvR = refresh; rvR();\n', // alias
    "button.addEventListener('mouseenter', refreshState);\n", // a DOM event, but the loader is handed over as a value
    'export const hooks = { refreshState };\n',
    'setTimeout(refresh, 3000);\n',
    "document.addEventListener('visibilitychange', refresh);\n",
    "await new Promise((r) => AbortSignal.timeout(3000).addEventListener('abort', r));\n",
    'const rvT = window.setTimeout; function rvL() { refreshCharacterResetInfo(); rvT(rvL, 3000); }\n',
    'const { setInterval: rvEvery } = window; rvEvery(() => refreshCharacterResetInfo(), 3000);\n',
    'window.addEventListener(`focus`, () => refreshCharacterResetInfo());\n',
    'window.addEventListener(`pageshow`, () => refreshCharacterResetInfo());\n',
    'scheduler.postTask(() => refreshCharacterResetInfo(), { delay: 3000 });\n',
  ];
  for (const add of cases) assert.ok(caught(add), `client-timer not caught: ${add}`);
  assert.ok(caught("const rvF = window.fetch; rvF('/x');\n", 'client-call'), 'a fetch alias');
  // not flows: property names, typeof checks, strings and template text that only mention a loader or timer
  for (const add of ['state.refresh = 1;\n', 'if (typeof fetch === "function") ok();\n', "const label = 'refresh setTimeout';\n", 'const html = `<b>${name}</b> refresh`;\n', 'refreshButton.type = "button";\n'])
    assert.equal(verdict(root, { files: app(add) }).ok, true, `false positive: ${add}`);
}));

test('review #260 r2: dynamic imports resolve a ?query, a /root path and a template path; a computed one must be registered', () => withRepo({}, (root) => {
  const routeIn = (file) => verdict(root, { files: server(`const m = await import(${file});\n`) }).problems.some((p) => p.code === 'UNREGISTERED_FLOW' && p.kind === 'route' && p.key.includes('/api/rv-dyn'));
  const mod = "export const rvRoute = (u) => u.pathname === '/api/rv-dyn';\n";
  writeFileSync(join(root, 'ops/ro-stack/rv-dyn.mjs'), mod);
  assert.ok(routeIn("'./rv-dyn.mjs?v=1'"), 'a ?v= query on the import path');
  assert.ok(routeIn('`./rv-${name}.mjs`'), 'a template path is resolved against the directory');
  const computed = verdict(root, { files: server('const m = await import(modulePath);\n') });
  assert.ok(computed.problems.some((p) => p.code === 'UNREGISTERED_FLOW' && p.kind === 'import'), JSON.stringify(computed.problems));
  writeFileSync(join(root, 'ops/ro-stack/dashboard/krm-panel.mjs'), "fetch('/api/rv-krm');\n");
  const clientAbs = verdict(root, { files: app("import('/krm-panel.mjs?v=2');\n") });
  assert.ok(clientAbs.problems.some((p) => p.code === 'UNREGISTERED_FLOW' && p.key.includes('/api/rv-krm')), 'a client /root import of an excluded-looking file is scanned');
}));

test('review #260 r2: a front-end file loaded by an HTML <script src> or a script path string is scanned even with an excluded name; so is inline script', () => withRepo({}, (root) => {
  const krm = 'ops/ro-stack/dashboard/krm-rv260.js';
  writeFileSync(join(root, krm), "setInterval(() => fetch('/api/state'), 3000);\n");
  assert.equal(verdict(root).ok, true, 'an unreferenced krm-* file is not production code');
  const html = 'ops/ro-stack/dashboard/index.html';
  const page = (body) => ({ [html]: `<!doctype html><html><body>\n${body}\n<script src="/app.js?v=1" defer></script>\n</body></html>\n` });
  const viaHtml = verdict(root, { files: page('<script\n  src="/krm-rv260.js?v=rv"\n  defer></script>') });
  assert.ok(viaHtml.problems.some((p) => p.code === 'UNREGISTERED_FLOW' && p.file === krm), JSON.stringify(viaHtml.problems));
  const viaString = verdict(root, { files: app("loadDeferredScript('/krm-rv260.js?v=rv');\n") });
  assert.ok(viaString.problems.some((p) => p.code === 'UNREGISTERED_FLOW' && p.file === krm), 'a script path string in client code');
  const inline = verdict(root, { files: page("<script>setInterval(() => fetch('/api/state'), 3000);</script>") });
  assert.ok(inline.problems.some((p) => p.code === 'UNREGISTERED_FLOW' && p.kind === 'client-timer' && p.file === html), JSON.stringify(inline.problems));
  const handler = verdict(root, { files: page('<div onfocus="refresh()"></div>') });
  assert.ok(handler.problems.some((p) => p.code === 'UNREGISTERED_FLOW' && p.kind === 'client-call' && p.file === html && p.key.startsWith('refresh(')), 'an on*= attribute is inline script too');
  const module = verdict(root, { files: page("<script type=\"module\">import './krm-rv260.js?v=2';</script>") });
  assert.ok(module.problems.some((p) => p.code === 'UNREGISTERED_FLOW' && p.file === krm), 'an inline module import');
}));

test('review #260 r2: an /api/internal route that calls the guard but ignores its answer is unguarded', () => withRepo({}, (root) => {
  const add = "export const y = (request, url) => {\n  if (url.pathname === '/api/internal/ignored') { directLoopbackRequest(request); return 'open'; }\n};\n";
  const result = verdict(root, { files: server(add) });
  assert.ok(result.problems.some((p) => p.code === 'INTERNAL_UNGUARDED' && p.key.includes('/api/internal/ignored')), JSON.stringify(result.problems));
  const awaited = server("export const z = async (request, url) => {\n  if (url.pathname === '/api/internal/awaited') {\n    await loopbackRequest(request);\n    return 'open';\n  }\n};\n");
  assert.ok(verdict(root, { files: awaited }).problems.some((p) => p.code === 'INTERNAL_UNGUARDED' && p.key.includes('/api/internal/awaited')));
}));

test('known gaps are printed as WARN on every run, each is listed in the docs, and one past its date fails', () => withRepo({}, (root) => {
  // PK-G 12/16: GAP-1～4 all left through FIXED_GAPS; the WARN / --json / expiry mechanism is checked with a sample gap.
  assert.deepEqual(KNOWN_GAPS, []);
  assert.deepEqual(FIXED_GAPS.map((gap) => gap.id), ['GAP-1', 'GAP-2', 'GAP-3', 'GAP-4']);
  const doc = readFileSync(join(REPO, 'docs/g211/flow-registry.md'), 'utf8');
  for (const gap of FIXED_GAPS) {
    assert.match(gap.id, /^GAP-\d+$/);
    assert.ok(doc.includes(gap.id), `${gap.id} is not in docs/g211/flow-registry.md`);
  }
  const knownGaps = [{ id: 'GAP-9', owner: 'G8L-211 sample', until: '2027-01-15', text: 'sample gap (G8L-211)' }];
  mkdirSync(join(root, 'docs/g211'), { recursive: true });
  writeFileSync(join(root, 'docs/g211/flow-registry.json'), JSON.stringify(registryFrom(scanRepo(root, NATIVE(root)))));
  const env = { NATIVE_REPO: join(root, 'native') };
  const out = run({ root, args: [], env, today: TODAY, limits: { untriagedMax: 0, allowMax: 0, flowsWithoutEntriesMax: 0 }, knownGaps });
  assert.equal(out.code, 0, out.out);
  for (const gap of knownGaps) assert.ok(out.out.includes(`WARN known gap ${gap.id}`), `${gap.id} not printed`);
  assert.deepEqual(JSON.parse(run({ root, args: ['--json'], env, today: TODAY, limits: { untriagedMax: 0, allowMax: 0, flowsWithoutEntriesMax: 0 }, knownGaps }).out).knownGaps, knownGaps.map((g) => g.id));
  const dated = knownGaps.filter((g) => g.until).map((g) => g.until).sort()[0];
  const late = new Date(Date.parse(dated) + 86400000).toISOString().slice(0, 10);
  const expired = run({ root, args: [], env, today: late, limits: { untriagedMax: 0, allowMax: 0, flowsWithoutEntriesMax: 0 }, knownGaps });
  assert.doesNotMatch(run({ root, args: [], env, today: TODAY, limits: { untriagedMax: 0, allowMax: 0, flowsWithoutEntriesMax: 0 } }).out, /WARN known gap/, 'the real list is empty');
  assert.equal(expired.code, 1);
  assert.match(expired.out, /KNOWN_GAP_EXPIRED/);
}));

test('flows without code rows have a ceiling that may only go down', () => withRepo({}, (root) => {
  assert.ok(Number.isInteger(LIMITS.flowsWithoutEntriesMax), 'LIMITS.flowsWithoutEntriesMax exists');
  assert.ok(LIMITS.flowsWithoutEntriesMax <= FLOWS_WITHOUT_ENTRIES_AT_INTRODUCTION, `LIMITS.flowsWithoutEntriesMax was raised to ${LIMITS.flowsWithoutEntriesMax}`);
  const reg = JSON.parse(readFileSync(join(REPO, 'docs/g211/flow-registry.json'), 'utf8'));
  const used = new Set(reg.entries.map((e) => e.flow));
  assert.equal(LIMITS.flowsWithoutEntriesMax, reg.flows.filter((f) => !used.has(f.id)).length, 'the ceiling equals the committed count');
  mkdirSync(join(root, 'docs/g211'), { recursive: true });
  writeFileSync(join(root, 'docs/g211/flow-registry.json'), JSON.stringify(registryFrom(scanRepo(root, NATIVE(root)), { flows: [{ id: 'F001' }, { id: 'F002' }, { id: 'F003' }] })));
  const env = { NATIVE_REPO: join(root, 'native') };
  const over = run({ root, args: [], env, today: TODAY, limits: { untriagedMax: 0, allowMax: 0, flowsWithoutEntriesMax: 1 } });
  assert.equal(over.code, 1); assert.match(over.out, /FLOWS_WITHOUT_ENTRIES_OVER_BASELINE/);
  const slack = run({ root, args: [], env, today: TODAY, limits: { untriagedMax: 0, allowMax: 0, flowsWithoutEntriesMax: 3 } });
  assert.equal(slack.code, 1); assert.match(slack.out, /FLOWS_WITHOUT_ENTRIES_CEILING_SLACK/);
  assert.equal(run({ root, args: [], env, today: TODAY, limits: { untriagedMax: 0, allowMax: 0, flowsWithoutEntriesMax: 2 } }).code, 0);
}));

test('exclude: a test-* file imported by production code is scanned, and the registry cannot widen exclude', () => withRepo({}, (root) => {
  const life = 'ops/ro-stack/dashboard/test-character-lifecycle.mjs';
  const result = verdict(root, { files: { [life]: `${FILES[life]}export const hidden = (url) => url.pathname === '/api/admin/rv260-hidden';\n` } });
  assert.ok(result.problems.some((p) => p.code === 'UNREGISTERED_FLOW' && p.kind === 'route' && p.key.includes('rv260-hidden')), JSON.stringify(result.problems));
  const widened = verdict(root, { registry: (registry) => ({ ...registry, exclude: ['(^|/)dashboard\\.mjs$'] }) });
  assert.ok(widened.problems.some((p) => p.code === 'EXCLUDE_IN_REGISTRY'), JSON.stringify(widened.problems));
  const emptied = verdict(root, { registry: (registry) => ({ ...registry, rules: { ...registry.rules, wrappers: [] } }) });
  assert.ok(emptied.problems.some((p) => p.code === 'RULES_MISSING'), 'an emptied rules list fails (narrowing one fails the origin/main pin test)');
  assert.ok(verdict(root, { registry: (registry) => ({ ...registry, runtime: undefined }) }).problems.some((p) => p.code === 'RUNTIME_MISSING'));
}));

test('internal-guard: an /api/internal route or loopback helper that does not exclude cf-* fails', () => withRepo({}, (root) => {
  assert.equal(verdict(root).ok, true, JSON.stringify(verdict(root).problems));
  const unguarded = verdict(root, { files: server("export const x = (url) => { if (url.pathname === '/api/internal/leak') return 'open'; };\n") });
  assert.ok(unguarded.problems.some((p) => p.code === 'INTERNAL_UNGUARDED' && p.key.includes('/api/internal/leak')), JSON.stringify(unguarded.problems));
  const before = FILES['ops/ro-stack/dashboard.mjs'].replace("  if (url.pathname === '/api/internal/probe') {", "  if (url.pathname === '/api/internal/next-door') return 'open';\n  if (url.pathname === '/api/internal/probe') {");
  assert.ok(verdict(root, { files: { 'ops/ro-stack/dashboard.mjs': before } }).problems.some((p) => p.code === 'INTERNAL_UNGUARDED' && p.key.includes('next-door')), 'the next route\'s guard does not count');
  const local = 'ops/ro-stack/dashboard-local.mjs';
  const socketOnly = verdict(root, { files: { [local]: "export function directLoopbackRequest(request) {\n  return request.socket.remoteAddress === '127.0.0.1';\n}\n" } });
  assert.ok(socketOnly.problems.some((p) => p.code === 'INTERNAL_GUARD_UNSAFE' && p.key === 'directLoopbackRequest'), JSON.stringify(socketOnly.problems));
  assert.ok(socketOnly.problems.some((p) => p.code === 'INTERNAL_GUARD_UNSAFE' && p.key === 'loopbackRequest'), 'a helper that only delegates to an unsafe helper is unsafe');
  assert.ok(socketOnly.problems.some((p) => p.code === 'INTERNAL_UNGUARDED' && p.key.includes('/api/internal/probe')));
  const bypass = FILES['ops/ro-stack/dashboard.mjs'].replace('return directLoopbackRequest(request);', "return request.socket.remoteAddress === '127.0.0.1';");
  assert.ok(verdict(root, { files: { 'ops/ro-stack/dashboard.mjs': bypass } }).problems.some((p) => p.code === 'INTERNAL_GUARD_UNSAFE' && p.key === 'loopbackRequest'));
}));

test('SSE pairing: a sent event nobody listens to (or the reverse) needs orphan:"reason"; Native aux types need a Native producer', () => withRepo({}, (root) => {
  const sse = 'ops/ro-stack/state-sse.mjs';
  const files = { [sse]: `${FILES[sse]}const y = encodeSseEvent({ event: 'lonely', data: {} });\n` };
  const registerAll = (orphan) => (registry) => {
    const rows = toRegistryEntries(scanRepo(root, { ...NATIVE(root), readText: (rel) => (rel in files ? files[rel] : readFileSync(join(root, rel), 'utf8')) }).entries, () => 'F001');
    return { ...registry, entries: rows.map((e) => (e.key === 'send:lonely' && orphan !== undefined ? { ...e, orphan } : e)) };
  };
  assert.deepEqual(codes(verdict(root, { files, registry: registerAll() })), ['SSE_ORPHAN:sse-event']);
  assert.deepEqual(codes(verdict(root, { files, registry: registerAll('') })), ['ORPHAN_REASON_MISSING:sse-event', 'SSE_ORPHAN:sse-event']);
  assert.equal(verdict(root, { files, registry: registerAll('kept for the admin tool, G8L-211') }).ok, true);
  // The producer check reads the pinned notify-events.json (no NATIVE_REPO needed): the table is the single Native truth.
  const table = 'docs/g211/native-contract/notify-events.json';
  const withTable = (frames, fn) => { const keep = readFileSync(join(root, table), 'utf8'); writeFileSync(join(root, table), JSON.stringify({ frames })); try { return fn(); } finally { writeFileSync(join(root, table), keep); } };
  const pinned = (extra, over) => registryFrom(scanRepo(root, NATIVE(root)), { entries: toRegistryEntries(scanRepo(root, NATIVE(root)).entries, () => 'F001').map((e) => (extra(e) ? { ...e, ...over } : e)) });
  const pairing = (opts = {}) => checkRegistry(scanRepo(root, opts), pinned((e) => e.key === 'aux:reset', opts.orphan ? { orphan: 'x' } : {}), { today: TODAY });
  const pairCodes = (result) => codes(result).filter((c) => !/^NATIVE_EVENT_(STALE|UNREGISTERED)/.test(c)); // the per-event rules have their own assertions below
  assert.equal(pairing().ok, true, 'without NATIVE_REPO the table still pairs the relay aux type');
  assert.deepEqual(pairCodes(withTable({}, () => pairing())), ['SSE_ORPHAN:relay-frame'], 'aux type the table does not have');
  assert.deepEqual(pairCodes(pairing({ orphan: true })), ['ORPHAN_STALE:relay-frame'], 'orphan reason while the table has the frame');
  assert.deepEqual(pairCodes(withTable({ reset: { events: [] }, ghost: { events: [] } }, () => pairing())), ['NATIVE_FRAME_DROPPED:native-event'], 'Native frame the relay forwards nowhere');
  assert.deepEqual(pairCodes(withTable({}, () => checkRegistry(scanRepo(root, {}), pinned((e) => e.key === 'aux:reset', { orphan: 'reserved' }), { today: TODAY }))), [], 'an orphan reason is honoured when the table lacks the frame');
  assert.deepEqual(codes(withTable({ reset: { events: [{ kind: 'x' }, { kind: 'y' }] } }, () => pairing())), ['NATIVE_EVENT_UNREGISTERED:native-event'], 'a new table event without a registry row is red');
  assert.deepEqual(codes(withTable({ reset: { events: [] } }, () => pairing())), ['NATIVE_EVENT_STALE:native-event'], 'a registry row for an event the table dropped is red');
  rmSync(join(root, table));
  assert.deepEqual(codes(pairing()), ['NATIVE_EVENTS_MISSING:native-event'], 'no pinned table is a failure, never a skip');
}));

test('the UNTRIAGED ceiling is tight and may only go down; flows without code rows are listed', () => withRepo({}, (root) => {
  assert.ok(LIMITS.untriagedMax <= UNTRIAGED_CEILING_AT_INTRODUCTION, `LIMITS.untriagedMax was raised to ${LIMITS.untriagedMax}`);
  const slack = verdict(root, {}, { check: { tight: true, limits: { untriagedMax: 3, allowMax: 0 } } });
  assert.deepEqual(codes(slack), ['UNTRIAGED_CEILING_SLACK:'], 'a ceiling above the real count must be lowered');
  const reg = JSON.parse(readFileSync(join(REPO, 'docs/g211/flow-registry.json'), 'utf8'));
  const counted = reg.entries.filter((e) => e.flow === 'UNTRIAGED').reduce((n, e) => n + (e.n ?? 1), 0);
  assert.equal(LIMITS.untriagedMax, counted, 'LIMITS.untriagedMax equals the UNTRIAGED rows in the committed registry');
  mkdirSync(join(root, 'docs/g211'), { recursive: true });
  const registry = registryFrom(scanRepo(root, NATIVE(root)), { flows: [{ id: 'F001' }, { id: 'F002' }, { id: 'F003' }] });
  writeFileSync(join(root, 'docs/g211/flow-registry.json'), JSON.stringify(registry));
  const env = { NATIVE_REPO: join(root, 'native') };
  const out = run({ root, args: [], env, today: TODAY, limits: { untriagedMax: 0, allowMax: 0 } });
  assert.match(out.out, /WARN 2 flows have no code rows yet: F002, F003/);
  const json = JSON.parse(run({ root, args: ['--json'], env, today: TODAY, limits: { untriagedMax: 0, allowMax: 0 } }).out);
  assert.deepEqual(json.flowsWithoutEntries, ['F002', 'F003']);
}));

test('round 3: the guard checks the registry runtime section and scans sub-routes, SSE text frames and AST rows in the repo scan', () => withRepo({}, (root) => {
  const withRuntime = (runtime) => (registry) => ({ ...registry, runtime: { ...registry.runtime, ...runtime } });
  const bad = verdict(root, { registry: withRuntime({ allow: [{ id: 'x', exception: 'nope', match: { endpoint: 'GET /api/x' }, reason: 'r', by: 'G8L-211' }] }) });
  assert.ok(bad.problems.some((p) => p.code === 'RUNTIME_ALLOW_INVALID'), JSON.stringify(bad.problems));
  const late = verdict(root, { registry: withRuntime({ residual: [{ id: 'R-9', match: { endpoint: 'GET /api/x' }, until: '2026-10-01', owner: 'o', reason: 'r' }] }) });
  assert.ok(late.problems.some((p) => p.code === 'RUNTIME_RESIDUAL_EXPIRED'), JSON.stringify(late.problems));
  const sub = verdict(root, { files: server("export const s = (url) => url.pathname.slice('/api/items/'.length) === 'claim';\n") });
  assert.ok(sub.problems.some((p) => p.code === 'UNREGISTERED_FLOW' && p.kind === 'route' && p.key.endsWith('sub:claim')), JSON.stringify(sub.problems));
  const sse = 'ops/ro-stack/state-sse.mjs';
  const text = verdict(root, { files: { [sse]: `${FILES[sse]}export const t = (res) => res.write(\`event: textonly\\ndata: {}\\n\\n\`);\n` } });
  assert.ok(text.problems.some((p) => p.code === 'UNREGISTERED_FLOW' && p.key === 'send:textonly'), JSON.stringify(text.problems));
  const optional = verdict(root, { files: app('setInterval?.(() => redraw(), 250);\n') });
  assert.ok(optional.problems.some((p) => p.code === 'UNREGISTERED_FLOW' && p.kind === 'client-timer' && p.key.startsWith('interval::setInterval?.(')), JSON.stringify(optional.problems));
  const serverAlias = verdict(root, { files: server("import { setInterval as tick } from 'node:timers';\ntick(() => {}, 1000);\n") });
  assert.ok(serverAlias.problems.some((p) => p.kind === 'server-timer' && p.key === 'tick(() => {}, 1000);'), JSON.stringify(serverAlias.problems));
}));

test('CI: a PR that only touches docs/g211/flow-registry.json still runs the full CI (the guard)', () => {
  assert.equal(classify(['docs/g211/flow-registry.json']).mode, 'full');
  assert.equal(classify(['docs/g211/flow-registry.md', 'docs/g211/flow-registry.json']).mode, 'full');
});

test('this repo: the committed registry matches the code (the CI gate)', () => {
  const { code, out } = run({ root: REPO, args: [], env: {} });
  assert.equal(code, 0, out);
});

test('mutation on this repo: an extra unregistered route / fetch / timer / SSE event / UDP literal each fail the gate', () => {
  const reg = JSON.parse(readFileSync(join(REPO, 'docs/g211/flow-registry.json'), 'utf8'));
  const mutate = (rel, add) => {
    const scanned = scanRepo(REPO, { readText: (r) => readFileSync(join(REPO, r), 'utf8') + (r === rel ? add : '') });
    return checkRegistry(scanned, reg, { today: TODAY });
  };
  const cases = [
    ['ops/ro-stack/dashboard.mjs', "\nif (new URL('/', 'http://x').pathname === '/api/zz-unregistered') {}\n", 'route'],
    ['ops/ro-stack/dashboard/app.js', "\nfetch('/api/zz-unregistered');\n", 'client-call'],
    ['ops/ro-stack/dashboard/app.js', '\nsetInterval(() => redraw(), 777);\n', 'client-timer'],
    ['ops/ro-stack/dashboard.mjs', '\nsetInterval(() => poll(), 777);\n', 'server-timer'],
    ['ops/ro-stack/state-sse.mjs', "\nconst zz = encodeSseEvent({ event: 'zz_unregistered', data: {} });\n", 'sse-event'],
    ['ops/ro-stack/persistent-agent/command-wakeup.mjs', "\nexport const zz = 'PA_ZZ_V9';\n", 'udp'],
    ['ops/ro-stack/dashboard/app.js', '\nfunction zzLoop(){ refreshCharacterPanel(); setTimeout(zzLoop, 3000); }\n', 'client-timer'],
    ['ops/ro-stack/dashboard/app.js', "\nwindow.addEventListener('focus', () => refreshState());\n", 'client-call'],
    ['ops/ro-stack/dashboard/app.js', '\nsetTimeout(() => location.reload(), 5000);\n', 'client-timer'],
    ['ops/ro-stack/dashboard/app.js', '\nfunction zzRaf(){ requestAnimationFrame(zzRaf); }\n', 'client-timer'],
    ['ops/ro-stack/dashboard/app.js', '\nfunction zzIdle(){ requestIdleCallback(zzIdle); }\n', 'client-timer'],
    ['ops/ro-stack/dashboard/app.js', "\nfunction zzL(stateStream){ stateStream.addEventListener('zz260', () => {}); }\n", 'sse-event'],
    ['ops/ro-stack/dashboard/test-character-lifecycle.mjs', "\nexport const zzPath = '/api/admin/zz260-hidden';\n", 'route'],
    ['ops/ro-stack/dashboard/app.js', '\nwindow.onfocus = refresh;\n', 'client-timer'],
    ['ops/ro-stack/dashboard/app.js', '\nnew IntersectionObserver(refresh).observe(document.body);\n', 'client-timer'],
    ['ops/ro-stack/dashboard/app.js', '\ndocument.onvisibilitychange = () => refreshCharacterResetInfo();\n', 'client-timer'],
    ['ops/ro-stack/dashboard/app.js', '\nwindow.addEventListener(`focus`, () => refreshCharacterResetInfo());\n', 'client-timer'],
  ];
  for (const [rel, add, kind] of cases) {
    const result = mutate(rel, add);
    assert.equal(result.ok, false, `${kind} mutation passed`);
    assert.ok(result.problems.some((p) => p.code === 'UNREGISTERED_FLOW' && p.kind === kind), `${kind}: ${JSON.stringify(result.problems)}`);
  }
});

test('mutation on this repo: dropping the cf-* rejection from directLoopbackRequest fails internal-guard (F143/F144)', () => {
  const reg = JSON.parse(readFileSync(join(REPO, 'docs/g211/flow-registry.json'), 'utf8'));
  const rel = 'ops/ro-stack/dashboard-query-monitor.mjs';
  const text = readFileSync(join(REPO, rel), 'utf8');
  const cut = "  return !Object.keys(headers).some(name => name.startsWith('cf-') || PROXY_HEADERS.includes(name));";
  assert.ok(text.includes(cut), 'directLoopbackRequest changed; update this mutation');
  const scanned = scanRepo(REPO, { readText: (r) => (r === rel ? text.replace(cut, '  return true;') : readFileSync(join(REPO, r), 'utf8')) });
  const problems = checkRegistry(scanned, reg, { today: TODAY }).problems;
  for (const name of ['directLoopbackRequest', 'loopbackRequest']) assert.ok(problems.some((p) => p.code === 'INTERNAL_GUARD_UNSAFE' && p.key === name), name);
  for (const path of ['/api/internal/health', '/api/internal/probe', '/api/internal/state-sse-stats', '/api/internal/db-query-counts'])
    assert.ok(problems.some((p) => p.code === 'INTERNAL_UNGUARDED' && p.key.endsWith(path)), path);
});

test('CLI: --json carries result/firstBrokenLayer/unexpected, --print-inventory lists rows, a failure exits 1', () => withRepo({}, (root) => {
  mkdirSync(join(root, 'docs/g211'), { recursive: true });
  const registry = registryFrom(scanRepo(root, NATIVE(root)));
  writeFileSync(join(root, 'docs/g211/flow-registry.json'), JSON.stringify(registry));
  const env = { NATIVE_REPO: join(root, 'native') };
  const good = run({ root, args: ['--json'], env, today: TODAY, limits: { untriagedMax: 0, allowMax: 0 } });
  assert.equal(good.code, 0, good.out);
  assert.deepEqual(JSON.parse(good.out).unexpected, []);
  assert.equal(JSON.parse(good.out).result, 'PASS');
  const inventory = run({ root, args: ['--print-inventory'], env });
  assert.equal(inventory.code, 0);
  assert.ok(inventory.out.trim().split('\n').length > 5);
  writeFileSync(join(root, 'ops/ro-stack/dashboard.mjs'), `${FILES['ops/ro-stack/dashboard.mjs']}if (url.pathname === '/api/cli-new') {}\n`);
  const bad = run({ root, args: ['--json'], env, today: TODAY, limits: { untriagedMax: 0, allowMax: 0 } });
  assert.equal(bad.code, 1);
  const parsed = JSON.parse(bad.out);
  assert.equal(parsed.result, 'FAIL');
  assert.equal(parsed.firstBrokenLayer, 'route');
  assert.match(parsed.unexpected[0], /^UNREGISTERED_FLOW kind=route /);
}));

test('SSE sender scan: only sse-named server files; a resource catalog `type === \'Weapon\'` is not an SSE event', () => {
  const resolver = 'ops/ro-stack/ro-asset-resolver.mjs';
  const resolverText = "export const isWeapon = (item) => item.type === 'Weapon';\nexport const isArmor = (item) => item.type === 'Armor';\n";
  const dash = FILES['ops/ro-stack/dashboard.mjs'];
  const sendKeys = (root) => scanRepo(root, NATIVE(root)).entries.filter((e) => e.kind === 'sse-event' && e.key.startsWith('send:')).map((e) => e.key);
  withRepo({ [resolver]: resolverText, 'ops/ro-stack/dashboard.mjs': `import './ro-asset-resolver.mjs';\n${dash}` }, (root) => {
    const keys = sendKeys(root);
    assert.deepEqual(keys.filter((k) => /Weapon|Armor/.test(k)), [], 'resource catalog type checks are not SSE events');
    assert.ok(keys.includes('send:full'), 'the real SSE sender file is still scanned');
  });
  // The same lines in an sse-named file are SSE senders (the scan is narrowed by file, not switched off).
  const sse = 'ops/ro-stack/state-sse.mjs';
  withRepo({ [sse]: `${FILES[sse]}${resolverText}` }, (root) => {
    assert.ok(sendKeys(root).includes('send:Weapon'), 'type === literal in an sse file still counts');
  });
  for (const [name, expected] of [['ops/ro-stack/state-sse.mjs', true], ['ops/ro-stack/combat-sse.mjs', true], ['ops/ro-stack/state-sse-helpers.mjs', true], ['ops/ro-stack/sse.mjs', true],
    [resolver, false], ['ops/ro-stack/krm-private-asset-gate.mjs', false], ['ops/ro-stack/krm-gacha-private-assets.mjs', false], ['ops/ro-stack/private-asset-release-gate.mjs', false]])
    assert.equal(guard.SSE_SENDER_FILE.test(name), expected, name);
});
