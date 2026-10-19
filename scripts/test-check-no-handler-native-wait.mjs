// G8L-211 P-ASYNC-1 F136 (design v3.2 §3 allowlist rules, §7.2 batch 1; review rv-276 MAJOR-1): the handler Native-wait
// static guard follows resolvable AST values; opaque execution belongs to runtime (DECISIONS 65-68). Table 1 is
// every bypass the review found plus the variants around them, each on a small fixture tree; table 2 is the same on the
// real tree (the existing wrappers called from a new route); then the allowlist rules and the pins of the guard itself.
// Offline: in-memory trees only. No Dashboard, SQL or runtime.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import nodeTest from 'node:test';

// Only an explicit fixtures-only import opts out; normal imports and every test-runner entry register the suite.
const fixturesOnly = new URL(import.meta.url).searchParams.has('fixtures-only');
const test = fixturesOnly ? () => {} : nodeTest;

const root = fileURLToPath(new URL('..', import.meta.url));
const script = fileURLToPath(new URL('./check-no-handler-native-wait.mjs', import.meta.url));
const guard = fixturesOnly ? null : await import('./check-no-handler-native-wait.mjs').catch(() => null);
const ts = fixturesOnly ? null : (await import('typescript')).default;
const allowlist = () => JSON.parse(readFileSync(new URL('./handler-native-wait-allowlist.json', import.meta.url), 'utf8'));
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');

// A build without analyze() (the regex guard) still runs, and fails on what it finds rather than on a crash.
const analyze = files => (guard.analyze ? guard.analyze(files, { root }) : { sites: guard.scanFiles(files), missingSeeds: [] });
const checkWith = (analysis, list, options = {}) => guard.check(guard.analyze ? analysis : analysis.sites, list, options);
const result = (files, list = allowlist(), base) => checkWith(analyze(files), list, { base });
const NONE = { unexpected: [], stale: [], invalid: [], loosened: [], expired: [], missingSeeds: [] };
const clean = outcome => Object.fromEntries(Object.keys(NONE).map(key => [key, outcome[key] ?? []]));
const tree = () => guard.loadTree(root);
const edit = (files, path, change) => files.map(file => file.path === path ? { ...file, text: change(file.text) } : file);
const DASH = 'ops/ro-stack/dashboard.mjs';
const RESCUE = 'ops/ro-stack/dashboard/admin-rescue.mjs';

// ---- table 1: fixture trees (the three seeds, one handler, optional extra modules) ----
const SEEDS = {
  'ops/ro-stack/persistent-agent/stat-command-queue.mjs':
    "export async function waitForCommandResult(deps, account, charId, commandId) { return { status: 'CONFIRMED', commandId }; }\nexport function plain() { return 1; }\n",
  'ops/ro-stack/persistent-agent/await-live-revision.mjs':
    'export function awaitLiveRevision(relay, charId, revision) { return Promise.resolve(Boolean(relay && charId && revision)); }\n',
  'ops/ro-stack/persistent-agent/command-wakeup.mjs':
    'export function createCommandResultWakeReceiver() { function subscribe() { function wait() { return Promise.resolve(true); } return { wait }; } return { subscribe }; }\n',
};
const SERVER = 'ops/ro-stack/fixture-server.mjs';
const NS = "import * as q from './persistent-agent/stat-command-queue.mjs';";
const SETTLE = { top: "import { settle } from './fixture-settle.mjs';", body: '  await settle({}, 1, 2, "c");' };
const HELPER = 'ops/ro-stack/fixture-helper.mjs';
const WAIT_IMPORT = "import { waitForCommandResult } from './persistent-agent/stat-command-queue.mjs';";
export function fixture({ top = '', body = '', extra = {}, register = 'createServer((request, response) => handle(request, response));' }) {
  const server = [
    "import { createServer } from 'node:http';",
    "import { waitForCommandResult, plain } from './persistent-agent/stat-command-queue.mjs';",
    "import { awaitLiveRevision } from './persistent-agent/await-live-revision.mjs';",
    "import { createCommandResultWakeReceiver } from './persistent-agent/command-wakeup.mjs';",
    top,
    'async function handle(request, response) {',
    '  const deps = request.deps, flag = request.flag, name = request.name, noop = () => null;',
    body,
    '  response.end();',
    '}',
    register,
    '',
  ].join('\n');
  return [...Object.entries(SEEDS), [SERVER, server], ...Object.entries(extra)].map(([path, text]) => ({ path, text }));
}
const unexpectedSites = files => result(files, { entries: [] }).unexpected.map(site => site.site);

const S = 'ops/ro-stack/fixture-server\\.mjs::';
const LEGACY_BYPASSES = [
  ['direct call (the one the regex guard saw)', { body: '  await waitForCommandResult({}, 1, 2, "c");' }, [`${S}handle::call:waitForCommandResult$`]],
  ['optional call ?.()', { body: '  await waitForCommandResult?.({}, 1, 2, "c");' }, [`${S}handle::call:waitForCommandResult$`]],
  ['.call', { body: '  await waitForCommandResult.call(null, {}, 1, 2, "c");' }, [`${S}handle::call:waitForCommandResult$`]],
  ['.apply', { body: '  await waitForCommandResult.apply(null, [{}, 1, 2, "c"]);' }, [`${S}handle::call:waitForCommandResult$`]],
  ['.bind(...)(...)', { body: '  await waitForCommandResult.bind(null, {})(1, 2, "c");' }, [`${S}handle::call:waitForCommandResult$`]],
  ['bound alias', { body: '  const w = waitForCommandResult.bind(null, {});\n  await w(1, 2, "c");' }, [`${S}handle::call:w$`]],
  ['const alias', { body: '  const w = waitForCommandResult;\n  await w({}, 1, 2, "c");' }, [`${S}handle::call:w$`]],
  ['let alias reassigned', { body: '  let w = noop;\n  w = waitForCommandResult;\n  await w({}, 1, 2, "c");' }, [`${S}handle::call:w$`]],
  ['module-level alias', { top: 'const settle = waitForCommandResult;', body: '  await settle({}, 1, 2, "c");' }, [`${S}handle::call:settle$`]],
  ['conditional alias', { body: '  const w = flag ? waitForCommandResult : noop;\n  await w();' }, [`${S}handle::call:w$`]],
  ['logical operand', { body: '  await (deps.custom || waitForCommandResult)({}, 1, 2, "c");' }, [`${S}handle::call:deps\\.custom\\|\\|waitForCommandResult$`]],
  ['comma operand (0, W)()', { body: '  await (0, waitForCommandResult)({}, 1, 2, "c");' }, [`${S}handle::call:0,waitForCommandResult$`]],
  ['tagged template', { body: '  await waitForCommandResult`c`;' }, [`${S}handle::call:waitForCommandResult$`]],
  ['renamed destructuring of an unknown deps object', { body: '  const { waitForCommandResult: f } = deps;\n  await f({}, 1, 2, "c");' }, [`${S}handle::call:f$`]],
  ['destructuring of a local object', { body: '  const o = { waitForCommandResult };\n  const { waitForCommandResult: f } = o;\n  await f();' }, [`${S}handle::call:f$`]],
  ['member of a local object', { body: '  const o = { go: waitForCommandResult };\n  await o.go();' }, [`${S}handle::call:o\\.go$`]],
  ['string-literal member', { body: "  const o = { go: waitForCommandResult };\n  await o['go']();" }, [`${S}handle::call:o\\['go'\\]$`]],
  ['computed member of a local object', { body: '  const o = { go: waitForCommandResult, no: noop };\n  await o[name]();' }, [`${S}handle::call:o\\[name\\]$`]],
  ['spread into an object', { body: '  const o = { ...{ go: waitForCommandResult } };\n  await o.go();' }, [`${S}handle::call:o\\.go$`]],
  ['getter returning the wait', { top: 'const o = { get w() { return waitForCommandResult; } };', body: '  await o.w();' }, [`${S}handle::call:o\\.w$`]],
  ['namespace import', { top: NS, body: '  await q.waitForCommandResult({}, 1, 2, "c");' }, [`${S}handle::call:q\\.waitForCommandResult$`]],
  ['namespace string member', { top: NS, body: "  await q['waitForCommandResult']();" }, [`${S}handle::call:q\\['waitForCommandResult'\\]$`]],
  ['namespace computed member', { top: NS, body: '  await q[name]();' }, [`${S}handle::call:q\\[name\\]$`]],
  ['re-export under another name', { ...SETTLE, extra: { 'ops/ro-stack/fixture-settle.mjs':
    "export { waitForCommandResult as settle } from './persistent-agent/stat-command-queue.mjs';\n" } }, [`${S}handle::call:settle$`]],
  ['import, then export under another name', { ...SETTLE, extra: { 'ops/ro-stack/fixture-settle.mjs':
    `${WAIT_IMPORT}\nexport { waitForCommandResult as settle };\n` } }, [`${S}handle::call:settle$`]],
  ['export default', { top: "import settle from './fixture-settle.mjs';", body: '  await settle();', extra: { 'ops/ro-stack/fixture-settle.mjs':
    `${WAIT_IMPORT}\nexport default waitForCommandResult;\n` } }, [`${S}handle::call:settle$`]],
  ['import alias of the other seed', { top: "import { awaitLiveRevision as onRelay } from './persistent-agent/await-live-revision.mjs';",
    body: '  await onRelay(null, 1, 2);' }, [`${S}handle::call:onRelay$`]],
  ['dynamic import of a literal path', { body: "  const m = await import('./persistent-agent/stat-command-queue.mjs');\n  await m.waitForCommandResult();" },
    [`${S}handle::call:m\\.waitForCommandResult$`]],
  ['wrapper function in the same file', { top: 'async function settleIt(id) { return waitForCommandResult({}, 1, 2, id); }', body: '  await settleIt("c");' },
    [`${S}handle::call:settleIt$`, `${S}settleIt::call:waitForCommandResult$`]],
  ['arrow wrapper', { top: 'const settleIt = async (id) => waitForCommandResult({}, 1, 2, id);', body: '  await settleIt("c");' }, [`${S}handle::call:settleIt$`]],
  ['wrapper in another module', { top: "import { settleLater } from './fixture-helper.mjs';", body: '  await settleLater("c");', extra: { [HELPER]:
    `${WAIT_IMPORT}\nexport async function settleLater(id) { return waitForCommandResult({}, 1, 2, id); }\n` } },
  [`${S}handle::call:settleLater$`, 'fixture-helper\\.mjs::settleLater::call:waitForCommandResult$']],
  ['wrapper of a wrapper across two modules', { top: "import { outer } from './fixture-outer.mjs';", body: '  await outer("c");', extra: {
    [HELPER]: `${WAIT_IMPORT}\nexport async function settleLater(id) { return waitForCommandResult({}, 1, 2, id); }\n`,
    'ops/ro-stack/fixture-outer.mjs': "import { settleLater as later } from './fixture-helper.mjs';\nexport const outer = (id) => later(id);\n" } },
  [`${S}handle::call:outer$`, 'fixture-outer\\.mjs::outer::call:later$']],
  ['closure returned by a factory', { top: 'function makeSettle() { return async (id) => waitForCommandResult({}, 1, 2, id); }\nconst run = makeSettle();',
    body: '  await run("c");' }, [`${S}handle::call:run$`]],
  ['factory()() in one expression', { top: 'function makeSettle() { return async (id) => waitForCommandResult({}, 1, 2, id); }',
    body: '  await makeSettle()("c");' }, [`${S}handle::call:makeSettle\\(\\)$`]],
  ['object method', { top: 'const ops = { async run(id) { return waitForCommandResult({}, 1, 2, id); } };', body: '  await ops.run("c");' }, [`${S}handle::call:ops\\.run$`]],
  ['object returned by a factory (farmOperations shape)', { top: 'function makeOps() { return { run: (id) => waitForCommandResult({}, 1, 2, id) }; }\nconst ops = makeOps();',
    body: '  await ops.run("c");' }, [`${S}handle::call:ops\\.run$`]],
  ['class static method', { top: 'class Svc { static async run(id) { return waitForCommandResult({}, 1, 2, id); } }', body: '  await Svc.run("c");' },
    [`${S}handle::call:Svc\\.run$`]],
  ['class instance method through this', { top: 'class Svc { async run(id) { return this.settle(id); } settle(id) { return waitForCommandResult({}, 1, 2, id); } }\nconst svc = new Svc();',
    body: '  await svc.run("c");' }, [`${S}handle::call:svc\\.run$`]],
  ['default parameter value', { top: 'async function settleWith(id, w = waitForCommandResult) { return w({}, 1, 2, id); }', body: '  await settleWith("c");' },
    [`${S}handle::call:settleWith$`, `${S}settleWith::call:w$`]],
  ['a helper that tests one /api/ path is not a router: its wait still reaches the handler', { top:
    "async function helper(path) { if (path === '/api/x') return null; return waitForCommandResult({}, 1, 2, path); }", body: '  await helper(name);' },
  [`${S}handle::call:helper$`]],
  ['local helper defined in the handler', { body: '  const inner = async () => waitForCommandResult({}, 1, 2, "c");\n  await inner();' },
    [`${S}handle::call:inner$`, `${S}handle>inner::call:waitForCommandResult$`]],
  ['IIFE', { body: '  await (async () => waitForCommandResult({}, 1, 2, "c"))();' }, [`${S}handle::call:waitForCommandResult$`]],
  ['wrapper whose only wait is in an inline callback (farmOperations.cancel shape)', { top:
    'async function viaCallback(id) { return Promise.resolve(id).then((x) => waitForCommandResult({}, 1, 2, x)); }', body: '  await viaCallback("c");' },
  [`${S}handle::call:viaCallback$`]],
  ['inline callback that waits', { body: '  await Promise.resolve().then(() => waitForCommandResult({}, 1, 2, "c"));' }, [`${S}handle::call:waitForCommandResult$`]],
  ['the wait handed on as a callback', { body: '  await Promise.resolve("c").then(waitForCommandResult);' }, [`${S}handle::pass:Promise\\.resolve\\("c"\\)\\.then#0$`]],
  ['the wait handed to a timer', { body: '  setTimeout(waitForCommandResult, 0);' }, [`${S}handle::pass:setTimeout#0$`]],
  ['injected property called in another module', { top: "import { handleRescue } from './fixture-helper.mjs';",
    body: '  await handleRescue({ settle: waitForCommandResult });', extra: { [HELPER]: 'export async function handleRescue(deps) { return deps.settle(1); }\n' } },
  [`${S}handle::pass:handleRescue#0$`, 'fixture-helper\\.mjs::handleRescue::call:deps\\.settle$']],
  ['injected property destructured in the parameter', { top: "import { handleRescue } from './fixture-helper.mjs';",
    body: '  await handleRescue({ settle: waitForCommandResult });', extra: { [HELPER]: 'export async function handleRescue({ settle }) { return settle(1); }\n' } },
  ['fixture-helper\\.mjs::handleRescue::call:settle$']],
  ['member assignment', { body: '  deps.x = waitForCommandResult;\n  await deps.x();' }, [`${S}handle::escape:deps\\.x=$`, `${S}handle::call:deps\\.x$`]],
  ['globalThis assignment at module level', { top: 'globalThis.settle = waitForCommandResult;', body: '  await globalThis.settle();' },
    [`${S}\\(top\\)::escape:globalThis\\.settle=$`, `${S}handle::call:globalThis\\.settle$`]],
  ['array element', { body: '  await [waitForCommandResult][0]();' }, [`${S}handle::escape:\\[\\]$`]],
  ['for-of over a list of functions', { body: '  for (const f of [waitForCommandResult]) await f();' }, [`${S}handle::escape:\\[\\]$`]],
  ['Reflect.apply', { body: '  await Reflect.apply(waitForCommandResult, null, [{}, 1, 2, "c"]);' }, [`${S}handle::call:Reflect\\.apply\\(waitForCommandResult\\)$`]],
  ['eval (not statically known: fails closed)', { body: "  await eval('waitForCommandResult({}, 1, 2, \"c\")');" }, [`${S}handle::dynamic:eval$`]],
  ['new Function (fails closed)', { body: "  await new Function('w', 'return w()')(waitForCommandResult);" }, [`${S}handle::dynamic:new Function$`]],
  ['dynamic import of a computed path (fails closed)', { body: '  const m = await import(name);\n  await m.go();' }, [`${S}handle::dynamic:import$`]],
  ['computed member of an unknown object (fails closed)', { body: '  await deps[name]();' }, [`${S}handle::dynamic:deps\\[name\\]$`]],
  ['call of an unknown call result (fails closed)', { body: '  await deps.pick(name)();' }, [`${S}handle::dynamic:deps\\.pick\\(name\\)$`]],
  ['handler registered with .on("request")', { body: '  await waitForCommandResult({}, 1, 2, "c");',
    register: "const server = createServer();\nserver.on('request', (request, response) => handle(request, response));" }, [`${S}handle::call:waitForCommandResult$`]],
  ['handler passed by name to http.createServer', { body: '  await waitForCommandResult({}, 1, 2, "c");', register: "import http from 'node:http';\nhttp.createServer(handle);" },
    [`${S}handle::call:waitForCommandResult$`]],
  ['handler that cannot be resolved (fails closed)', { register: 'createServer(globalThis.handlerFor());' }, [`${S}\\(top\\)::dynamic:createServer\\(handler\\)$`]],
];
// Preserve original specs and old expected rows for runtime migration; do not discard hard cases.
const OPAQUE_BYPASS_LABELS = new Set([
  'renamed destructuring of an unknown deps object',
  'eval (not statically known: fails closed)', 'new Function (fails closed)',
  'dynamic import of a computed path (fails closed)', 'computed member of an unknown object (fails closed)',
  'call of an unknown call result (fails closed)', 'handler that cannot be resolved (fails closed)',
]);
const BYPASSES = LEGACY_BYPASSES.filter(([label]) => !OPAQUE_BYPASS_LABELS.has(label));
const CONTROLS = [
  ['comments, strings, templates and regexes', { body: "  // await waitForCommandResult()\n  /* awaitLiveRevision() */\n  const a = 'waitForCommandResult(1)', b = `awaitLiveRevision(${1})`, re = /waitForCommandResult\\(/;\n  void [a, b, re];" }],
  ['plain calls and unrelated members', { body: '  plain();\n  response.setHeader("x", "y");\n  await deps.other(1);\n  const o = { run: () => 1 };\n  o.run();' }],
  ['computed key on a closed table without waits', { body: '  const table = { a: plain, b: noop };\n  table[name]();' }],
  ['a wait outside any request handler (background job)', { top: 'async function sweeper() { await waitForCommandResult({}, 1, 2, "c"); }\nsweeper();' }],
  ['a definition named like a wait is not a call', { top: 'async function waitForResetCommand(account) { return account; }' }],
  ['typeof and comparisons of a wait are not calls', { body: '  if (typeof waitForCommandResult !== "function" || waitForCommandResult === noop) return;' }],
];

test('table 1: every resolvable direct or indirect wait is a row (fixture trees)', () => {
  assert.ok(guard, 'scripts/check-no-handler-native-wait.mjs exists');
  const misses = [];
  for (const [label, spec, expected] of BYPASSES) {
    const sites = unexpectedSites(fixture(spec));
    for (const pattern of expected) if (!sites.some(site => new RegExp(pattern).test(site))) misses.push(`${label}: no row ${pattern} in [${sites.join(' | ')}]`);
  }
  assert.deepEqual(misses, []);
});

test('table 1 controls: code that does not wait from a handler is no row', () => {
  assert.ok(guard);
  const found = CONTROLS.map(([label, spec]) => [label, unexpectedSites(fixture(spec))]).filter(([, sites]) => sites.length);
  assert.deepEqual(found, []);
});

test('receiver identity: injection or a store never taints every unrelated property with that spelling', () => {
  const specs = [
    { top: 'function execute({ run }) { return run(); }\nasync function background() { await execute({ run: waitForCommandResult }); }', body: 'await deps.run();' },
    { top: 'const worker = {}; worker.run = waitForCommandResult;', body: 'await deps.run();' },
    { body: 'await deps.waitForCommandResult(); await deps.awaitLiveRevision(); await deps.wait();' },
    { top: 'const worker = {}; worker.run = waitForCommandResult;', body: 'const local = { run: plain }; await local.run();' },
  ];
  for (const spec of specs) assert.deepEqual(unexpectedSites(fixture(spec)), [], JSON.stringify(spec));
});

test('receiver identity: a known injected wait does not contaminate an unrelated callback target', () => {
  const sites = unexpectedSites(fixture({
    top: 'function execute({ run }) { return run(); }',
    body: 'await execute({ run: waitForCommandResult }); await deps.run();',
  }));
  assert.ok(sites.some(site => /execute::call:run$/.test(site)), sites.join('\n'));
  assert.ok(!sites.some(site => /call:deps\.run$/.test(site)), sites.join('\n'));
});

test('generic callback plumbing: only the actual handler injection is a wait site', () => {
  const top = 'function invoke(callback) { return callback(); }\nasync function background() { return invoke(waitForCommandResult); }';
  assert.deepEqual(unexpectedSites(fixture({ top, body: 'await invoke(plain);' })), [], 'background W cannot taint a plain handler use');
  const known = unexpectedSites(fixture({ top, body: 'await invoke(waitForCommandResult);' }));
  assert.ok(known.some(site => /handle::(?:pass:invoke#0|call:invoke)$/.test(site)), known.join('\n'));
  assert.deepEqual(unexpectedSites(fixture({ top, body: 'await invoke(request.callback);' })), [], 'opaque callback is runtime-owned');
  assert.ok(RUNTIME_NATIVE_WAIT_CASES.some(row => row.label === 'opaque callback parameter' && row.expectedWait), 'opaque pair has executable runtime coverage');
});

// ---- table 2: the real tree, a new route calling what already waits ----
const KAFRA = "    if (url.pathname === '/api/kafra' && request.method === 'GET') {\n";
const intoKafra = statement => text => { assert.ok(text.includes(KAFRA)); return text.replace(KAFRA, `${KAFRA}      ${statement}\n`); };
const R = `${DASH}::handleDashboardRequest>dispatch>route\\[/api/kafra\\]::`.replace(/\./g, '\\.');
const REAL = [
  ['queueCanaryAutomation (waits up to 12 s for start_farm)', 'await queueCanaryAutomation(account, null, { action: "stop" });', `${R}call:queueCanaryAutomation$`],
  ['configureSavedNativeSupplyPolicy', 'await configureSavedNativeSupplyPolicy(account, {});', `${R}call:configureSavedNativeSupplyPolicy$`],
  ['ensureIdleFarmSupplyPolicy', 'await ensureIdleFarmSupplyPolicy(account, null);', `${R}call:ensureIdleFarmSupplyPolicy$`],
  ['stopCharacterActivityForRelease', 'await stopCharacterActivityForRelease(account, 2);', `${R}call:stopCharacterActivityForRelease$`],
  ['queueCharacterReset', 'await queueCharacterReset(account, "stat", "c");', `${R}call:queueCharacterReset$`],
  ['queueServerAgentStatPoint (W injected into the stat queue)', 'await queueServerAgentStatPoint(account, "str", {});', `${R}call:queueServerAgentStatPoint$`],
  ['farmOperations.run with a callback that waits', 'await farmOperations.run(2, () => waitForResetCommand(account, 2, "c"));', `${R}call:waitForResetCommand$`],
  ['W?.()', 'await waitForResetCommand?.(account, 2, "c");', `${R}call:waitForResetCommand$`],
  ['W.call', 'await waitForResetCommand.call(null, account, 2, "c");', `${R}call:waitForResetCommand$`],
  ['alias of W', 'const settle = waitForResetCommand; await settle(account, 2, "c");', `${R}call:settle$`],
];

test('table 2: the real tree, every existing wrapper and form called from a new route is a new row', () => {
  assert.ok(guard);
  const misses = [];
  for (const [label, statement, pattern] of REAL) {
    const sites = result(edit(tree(), DASH, intoKafra(statement))).unexpected.map(site => site.site);
    if (!sites.some(site => new RegExp(pattern).test(site))) misses.push(`${label}: no row ${pattern} in [${sites.join(' | ')}]`);
  }
  assert.deepEqual(misses, []);
});

test('table 2: one more farm.waitCommand( (W injected into admin-rescue) is a new row', () => {
  assert.ok(guard);
  const files = edit(tree(), RESCUE, text => text.replace('const fresh = await readState(charId);',
    'await farm.waitCommand(account, charId, requestId);\n          const fresh = await readState(charId);'));
  const sites = result(files).unexpected.map(site => site.site);
  assert.equal(sites.length, 1, sites.join('\n'));
  assert.match(sites[0], /admin-rescue\.mjs::.*::call:farm\.waitCommand$/);
});

// ---- table 3: retain rv-276-r2 cases, split resolvable flow from opaque execution (DECISIONS 65-68) ----
// Constant keys and finite targets on a closed table resolve. Truly unknown values belong to runtime.
const RESCUE_HELPER = (body) => ({ [HELPER]: `export async function handleRescue(deps) { ${body} }\n` });
const LEGACY_FAIL_CLOSED = [
  // computed keys (review U, U2-U5 and variants)
  ['U computed key from a const', { body: "  const K = 'go'; const o = { [K]: waitForCommandResult };\n  await o.go();" }, [`${S}handle::call:o\\.go$`]],
  ['U2 dispatch table with computed keys, unknown key', { top: "const STOP = 'stop', START = 'start';",
    body: '  const table = { [STOP]: waitForCommandResult, [START]: noop };\n  await table[name]();' }, [`${S}handle::call:table\\[name\\]$`]],
  ['U3 class static method under a computed const key', { top: "const K = 'go';\nclass Svc { static [K]() { return waitForCommandResult(); } }", body: '  await Svc.go();' },
    [`${S}handle::call:Svc\\.go$`]],
  ['U4 computed key from an unknown value, computed call', { body: '  const K = name; const o = { [K]: waitForCommandResult };\n  await o[K]();' }, [`${S}handle::call:o\\[K\\]$`]],
  ['U5 Symbol key', { body: '  const K = Symbol(); const o = { [K]: waitForCommandResult };\n  await o[K]();' }, [`${S}handle::call:o\\[K\\]$`]],
  ['computed key from a template literal', { body: '  const o = { [`go`]: waitForCommandResult };\n  await o.go();' }, [`${S}handle::call:o\\.go$`]],
  ['computed key from a string concatenation', { body: "  const o = { ['g' + 'o']: waitForCommandResult };\n  await o.go();" }, [`${S}handle::call:o\\.go$`]],
  ['computed key from a template with a const part', { top: "const P = 'g';", body: '  const o = { [`${P}o`]: waitForCommandResult };\n  await o.go();' }, [`${S}handle::call:o\\.go$`]],
  ['computed method name', { top: "const K = 'go';", body: '  const o = { [K]() { return waitForCommandResult(); } };\n  await o.go();' }, [`${S}handle::call:o\\.go$`]],
  ['computed getter name', { top: "const K = 'go';", body: '  const o = { get [K]() { return waitForCommandResult; } };\n  await o.go();' }, [`${S}handle::call:o\\.go$`]],
  ['class instance method under an unknown key, called through this[k]', { top:
    'const K = Symbol();\nclass Svc { [K]() { return waitForCommandResult(); } run() { return this[K](); } }\nconst svc = new Svc();', body: '  await svc.run();' },
  [`${S}handle::call:svc\\.run$`]],
  ['class static method under a Symbol key', { top: 'const SYM = Symbol();\nclass Svc { static [SYM]() { return waitForCommandResult(); } }', body: '  await Svc[SYM]();' },
    [`${S}handle::call:Svc\\[SYM\\]$`]],
  ['element access with a const key', { body: "  const K = 'go'; const o = { go: waitForCommandResult, no: noop };\n  await o[K]();" }, [`${S}handle::call:o\\[K\\]$`]],
  ['element access with a computed const key', { body: "  const o = { go: waitForCommandResult };\n  await o[`g${'o'}`]();" }, [`${S}handle::call:o\\[`]],
  ['computed key in destructuring', { body: "  const K = 'go'; const { [K]: f } = { go: waitForCommandResult };\n  await f();" }, [`${S}handle::call:f$`]],
  ['an object with a wait under an unknown key handed to another module', { top: "import { handleRescue } from './fixture-helper.mjs';",
    body: '  await handleRescue({ [name]: waitForCommandResult });', extra: RESCUE_HELPER('return deps.go(1);') }, [`${S}handle::pass:handleRescue#0$`]],
  ['an object with a wait under a const computed key handed on, called by name there', { top: "import { handleRescue } from './fixture-helper.mjs';\nconst K = 'go';",
    body: '  await handleRescue({ [K]: waitForCommandResult });', extra: RESCUE_HELPER('return deps.go(1);') },
  [`${S}handle::pass:handleRescue#0$`, 'fixture-helper\\.mjs::handleRescue::call:deps\\.go$']],
  ['member stored under an unknown key', { body: '  deps[name] = waitForCommandResult;\n  await deps[name]();' }, [`${S}handle::escape:deps\\[name\\]=$`]],
  // values that cannot be known (review D, A, C and variants)
  ['D catch binding of a thrown wait', { body: "  try { throw waitForCommandResult; } catch (e) { await e({}, 1, 2, 'c'); }" },
    [`${S}handle::escape:throw$`, `${S}handle::dynamic:e$`]],
  ['catch binding destructured', { body: '  try { throw { f: waitForCommandResult }; } catch ({ f }) { await f(); }' }, [`${S}handle::escape:throw$`, `${S}handle::dynamic:f$`]],
  ['thrown in a helper, called from the catch binding in the handler', { top: 'function boom() { throw waitForCommandResult; }',
    body: '  try { boom(); } catch (e) { await e(); }' }, [`${S}boom::escape:throw$`, `${S}handle::dynamic:e$`]],
  ['Promise.reject of the wait', { body: '  await Promise.reject(waitForCommandResult).catch((e) => e());' }, [`${S}handle::pass:Promise\\.reject#0$`]],
  ['A thunk via a parameter, its result aliased then called', { top: 'function run(get) { const f = get(); return f({}, 1, 2, "c"); }',
    body: '  await run(() => waitForCommandResult);' }, [`${S}handle::pass:run#0$`, `${S}run::dynamic:f$`]],
  ['thunk handed on by name', { top: 'const getW = () => waitForCommandResult;\nfunction run(get) { const f = get(); return f(); }', body: '  await run(getW);' },
    [`${S}handle::pass:run#0$`, `${S}run::dynamic:f$`]],
  ['thunk returning a factory of the wait, handed to a timer', { body: '  setTimeout(() => () => waitForCommandResult, 0);' }, [`${S}handle::pass:setTimeout#0$`]],
  ['object method returning the wait, handed to an unknown member', { body: '  await deps.run({ get() { return waitForCommandResult; } });' }, [`${S}handle::pass:deps\\.run#0$`]],
  ['C factory injected in an object, other module', { top: "import { handleRescue } from './fixture-helper.mjs';",
    body: '  await handleRescue({ make: () => waitForCommandResult });', extra: RESCUE_HELPER('const s = deps.make(); return s(1);') },
  [`${S}handle::pass:handleRescue#0$`, 'fixture-helper\\.mjs::handleRescue::dynamic:s$']],
  ['function returning the wait stored on a member', { body: '  deps.get = () => waitForCommandResult;\n  await deps.get()();' }, [`${S}handle::escape:deps\\.get=$`]],
  ['indirect reference: member under an unknown key of an unknown object', { body: '  const f = deps[name];\n  await f();' }, [`${S}handle::dynamic:f$`]],
  ['indirect reference: result of an unknown call', { body: '  const f = deps.pick(name);\n  await f();' }, [`${S}handle::dynamic:f$`]],
  ['indirect reference: awaited result of an unknown call', { body: '  const f = await deps.load();\n  await f();' }, [`${S}handle::dynamic:f$`]],
  ['indirect reference: alias of an alias of an unknown call result', { body: '  const g = deps.pick(name); const f = flag ? g : noop;\n  await f();' }, [`${S}handle::dynamic:f$`]],
  ['indirect reference in a helper module that imports a wait', { top: "import { viaGet } from './fixture-helper.mjs';", body: '  await viaGet(deps.get);',
    extra: { [HELPER]: `${WAIT_IMPORT}\nexport function viaGet(get) { const f = get(); return f(); }\nexport const unused = waitForCommandResult;\n` } },
  ['fixture-helper\\.mjs::viaGet::dynamic:f$']],
  // eval, Function and vm by value; createRequire (review E, F, G, H, S)
  ['E aliased eval', { body: "  const e = eval; await e('waitForCommandResult()');" }, [`${S}handle::dynamic:e$`]],
  ['F globalThis.eval', { body: "  await globalThis.eval('waitForCommandResult()');" }, [`${S}handle::dynamic:globalThis\\.eval$`]],
  ['G vm.runInThisContext', { top: "import vm from 'node:vm';", body: "  await vm.runInThisContext('waitForCommandResult()');" }, [`${S}handle::dynamic:vm\\.runInThisContext$`]],
  ['vm named import under another name', { top: "import { runInThisContext as run } from 'vm';", body: "  await run('waitForCommandResult()');" }, [`${S}handle::dynamic:run$`]],
  ['vm.Script then runInThisContext', { top: "import * as vm from 'node:vm';", body: "  await new vm.Script('waitForCommandResult()').runInThisContext();" },
    [`${S}handle::dynamic:new vm\\.Script$`]],
  ['S aliased Function constructor', { body: "  const F = Function; const g = new F('return 1'); await g();" }, [`${S}handle::dynamic:new F$`]],
  ['Function through a function constructor property', { body: "  await (() => null).constructor('return 1')();" }, [`${S}handle::dynamic:`]],
  ['H createRequire', { top: "import { createRequire } from 'node:module';\nconst req = createRequire(import.meta.url);", body: "  await req('./fixture-cjs.cjs').settle(1);",
    extra: { 'ops/ro-stack/fixture-cjs.cjs': "const q = require('./persistent-agent/stat-command-queue.mjs');\nexports.settle = (x) => q.waitForCommandResult({}, 1, 2, x);\n" } },
  [`${S}handle::dynamic:req$`]],
  ['createRequire through the module namespace', { top: "import * as mod from 'module';", body: "  await mod.createRequire(import.meta.url)('./fixture-cjs.cjs').settle(1);" },
    [`${S}handle::dynamic:mod\\.createRequire\\(import\\.meta\\.url\\)$`]],
  ['eval in a module without any wait, reached from the handler (code can import anything)', { top: "import { runCode } from './fixture-helper.mjs';",
    body: "  await runCode('1');", extra: { [HELPER]: 'export function runCode(s) { return eval(s); }\n' } }, ['fixture-helper\\.mjs::runCode::dynamic:eval$']],
];
const OPAQUE_FLOW_LABELS = new Set([
  'U4 computed key from an unknown value, computed call', 'U5 Symbol key',
  'class instance method under an unknown key, called through this[k]', 'class static method under a Symbol key',
  'an object with a wait under an unknown key handed to another module', 'member stored under an unknown key',
  'D catch binding of a thrown wait', 'catch binding destructured',
  'thrown in a helper, called from the catch binding in the handler', 'Promise.reject of the wait',
  'thunk returning a factory of the wait, handed to a timer',
  'object method returning the wait, handed to an unknown member',
  'indirect reference: member under an unknown key of an unknown object',
  'indirect reference: result of an unknown call', 'indirect reference: awaited result of an unknown call',
  'indirect reference: alias of an alias of an unknown call result',
  'indirect reference in a helper module that imports a wait',
  'E aliased eval', 'F globalThis.eval', 'G vm.runInThisContext', 'vm named import under another name',
  'vm.Script then runInThisContext', 'S aliased Function constructor',
  'Function through a function constructor property', 'H createRequire',
  'createRequire through the module namespace',
  'eval in a module without any wait, reached from the handler (code can import anything)',
]);
const RESOLVABLE_FLOW = LEGACY_FAIL_CLOSED.filter(([label]) => !OPAQUE_FLOW_LABELS.has(label))
  .map(([label, spec, expected]) => [label, spec, expected.map(pattern => pattern.replace('::dynamic:', '::call:'))]);
const FAIL_CLOSED_CONTROLS = [
  ['indirect call in a module with no wait in its import graph, handed nothing that waits', { top: "import { viaGet } from './fixture-helper.mjs';",
    body: '  await viaGet(noop);', extra: { [HELPER]: 'export function viaGet(get) { const f = get(); return f(); }\n' } }],
  ['computed keys on a closed table without waits', { top: "const A = 'a';", body: '  const table = { [A]: plain, [name]: noop };\n  table[name]();' }],
  ['a function returning a plain value handed on', { body: '  setTimeout(() => plain, 0);\n  await deps.run({ get() { return plain; } });' }],
  ['a thrown error that is not a wait', { body: "  try { throw new Error('x'); } catch (e) { response.setHeader('x', String(e)); }" }],
];

test('table 3: constant keys and resolvable callback/factory targets stay covered (fixture trees)', () => {
  assert.ok(guard);
  const misses = [];
  for (const [label, spec, expected] of RESOLVABLE_FLOW) {
    const sites = unexpectedSites(fixture(spec));
    for (const pattern of expected) if (!sites.some(site => new RegExp(pattern).test(site))) misses.push(`${label}: no row ${pattern} in [${sites.join(' | ')}]`);
  }
  assert.deepEqual(misses, []);
});

test('table 3 controls: closed tables and plain values are no row', () => {
  assert.ok(guard);
  const found = FAIL_CLOSED_CONTROLS.map(([label, spec]) => [label, unexpectedSites(fixture(spec))]).filter(([, sites]) => sites.length);
  assert.deepEqual(found, []);
});

// Real tree (review R1-R4 and the hand-made waits around the two seeds: the result-wake subscription and a promise that
// resolves on a relay / result-wake event).
const LEGACY_REAL_FAIL_CLOSED = [
  ['R1 the result-wake primitive: subscribe().wait()', 'const sub = persistentAgentResultWake.subscribe(2); await sub.wait(12000); sub.close();', `${R}call:sub\\.wait$`],
  ['R1 the same, chained', 'await persistentAgentResultWake.subscribe(2).wait(12000);', `${R}call:persistentAgentResultWake\\.subscribe\\(2\\)\\.wait$`],
  ['a promise resolved by a relay event (hand-made live-revision wait)',
    'await new Promise((resolve) => { stateSseBroker.relay?.onEvent((event) => { if (Number(event?.cid) === 2) resolve(true); }); });', `${R}call:new Promise$`],
  ['a promise resolved by a result wake', 'await new Promise((resolve) => persistentAgentResultWake.listen(resolve));', `${R}call:new Promise$`],
  ['R2 thunk via a parameter', 'const viaGet = (g) => { const f = g(); return f(account, 2, "c"); }; await viaGet(() => waitForResetCommand);', `${R}pass:viaGet#0$`],
  ['R3 computed key from a const', 'const K = "go"; const o = { [K]: waitForResetCommand }; await o.go(account, 2, "c");', `${R}call:o\\.go$`],
  ['R4 catch binding', 'try { throw queueCanaryAutomation; } catch (e) { await e(account, null, { action: "stop" }); }', `${R}escape:throw$`],
  ['dispatch table with computed keys', 'const table = { ["stop"]: queueCanaryAutomation }; await table[url.searchParams.get("a")](account, null, {});',
    `${R}call:table\\[url\\.searchParams\\.get\\("a"\\)\\]$`],
];
const REAL_RESOLVABLE = LEGACY_REAL_FAIL_CLOSED.filter(([label]) => label !== 'R4 catch binding');
test('table 3: the real tree, resolvable cases and hand-made waits around the seeds are new rows', () => {
  assert.ok(guard);
  const misses = [];
  for (const [label, statement, pattern] of REAL_RESOLVABLE) {
    const sites = result(edit(tree(), DASH, intoKafra(statement))).unexpected.map(site => site.site);
    if (!sites.some(site => new RegExp(pattern).test(site))) misses.push(`${label}: no row ${pattern} in [${sites.join(' | ')}]`);
  }
  assert.deepEqual(misses, []);
});

// ---- table 4: UNKNOWN belongs to runtime even when its module imports a wait ----
// The original opaque cases and old expected rows are kept for executable runtime tests. A known value at an unknown
// sink (throw W, Promise.reject(W), deps[name] = W) does not prove invocation; resolved calls of that value still do.
const OPAQUE_TARGETS = [
  ['opaque callback parameter', 'function invoke(callback) { return callback(); }', 'await invoke(request.callback);', 'invoke::dynamic:callback$'],
  ['optional opaque callback', 'function invoke(callback) { return callback?.(); }', 'await invoke(request.callback);', 'invoke::dynamic:callback$'],
  ['callback alias', 'function invoke(callback) { const f = callback; return f(); }', 'await invoke(request.callback);', 'invoke::dynamic:f$'],
  ['callback under constant computed key', '', "await deps['wa' + 'it']();", 'handle::dynamic:deps\\['],
  ['unknown named member', '', 'await deps.go();', 'handle::dynamic:deps\\.go$'],
  ['unknown member alias', '', 'const f = deps.go; await f();', 'handle::dynamic:f$'],
  ['uninitialised variable', '', 'let f; await f();', 'handle::dynamic:f$'],
  ['unknown global', '', 'await opaqueCallback();', 'handle::dynamic:opaqueCallback$'],
  ['destructured callback', 'function invoke({ callback }) { return callback(); }', 'await invoke(request.deps);', 'invoke::dynamic:callback$'],
  ['opaque callback in dispatch table', '', 'const table = { go: deps.go }; await table[name]();', 'handle::dynamic:table\\[name\\]$'],
];
const RUNTIME_INPUTS = Object.freeze({
  name: 'go', flag: true,
  depsFunctions: { waitForCommandResult: 'seed', go: 'seed', wait: 'seed', pick: 'returnSeed', load: 'loadSeed', get: 'returnSeed', run: 'invokeGetter' },
  requestCallback: 'seed', requestDepsCallback: 'seed',
  globalFunctions: { waitForCommandResult: 'seed', opaqueCallback: 'seed', handlerFor: 'returnWaitHandler' },
});
function runtimeCase(row) {
  const out = { ...row, inputs: RUNTIME_INPUTS, expectedWait: true };
  if (row.label === 'dynamic import of a computed path (fails closed)') {
    out.inputs = { ...RUNTIME_INPUTS, name: './fixture-dynamic.mjs' };
    out.runtimeSpec = { ...row.spec, extra: { 'ops/ro-stack/fixture-dynamic.mjs': `${WAIT_IMPORT}\nexport const go = waitForCommandResult;\n` } };
  }
  if (row.label === 'createRequire through the module namespace') {
    out.runtimeSpec = { ...row.spec, extra: { 'ops/ro-stack/fixture-cjs.cjs':
      "const q = require('./persistent-agent/stat-command-queue.mjs');\nexports.settle = (x) => q.waitForCommandResult({}, 1, 2, x);\n" } };
  }
  if (row.kind === 'real') {
    out.label = '對應真樹 R4 catch binding 的可執行 fixture';
    out.runtimeSpec = { top: 'const queueCanaryAutomation = waitForCommandResult;',
      body: 'try { throw queueCanaryAutomation; } catch (e) { await e({}, 1, 2, "c"); }' };
  }
  if (row.label === 'handler that cannot be resolved (fails closed)') out.dispatchCapturedHandler = true;
  if (['thunk returning a factory of the wait, handed to a timer', 'S aliased Function constructor',
    'Function through a function constructor property',
    'eval in a module without any wait, reached from the handler (code can import anything)'].includes(row.label)) out.expectedWait = false;
  if (row.label === 'uninitialised variable') {
    out.expectedWait = false;
    out.expectedError = 'TypeError';
    out.variants = [{ label: 'runtime-initialised opaque variable', expectedWait: true,
      spec: { body: 'let f = request.callback; await f();' }, inputs: RUNTIME_INPUTS }];
  }
  return out;
}
export const RUNTIME_NATIVE_WAIT_CASES = Object.freeze([
  ...LEGACY_BYPASSES.filter(([label]) => OPAQUE_BYPASS_LABELS.has(label))
    .map(([label, spec, legacyExpected]) => ({ kind: 'fixture', label, spec, legacyExpected })),
  ...LEGACY_FAIL_CLOSED.filter(([label]) => OPAQUE_FLOW_LABELS.has(label))
    .map(([label, spec, legacyExpected]) => ({ kind: 'fixture', label, spec, legacyExpected })),
  ...LEGACY_REAL_FAIL_CLOSED.filter(([label]) => label === 'R4 catch binding')
    .map(([label, statement, expected]) => ({ kind: 'real', label, statement, legacyExpected: [expected] })),
  ...OPAQUE_TARGETS.map(([label, top, body, expected]) => ({
    kind: 'opaque', label, spec: { top, body }, legacyExpected: [`${S}${expected}`],
  })),
].map(runtimeCase));

test('table 4: opaque execution is not a static violation; old cases are exported for runtime', () => {
  const found = RUNTIME_NATIVE_WAIT_CASES.filter(row => row.kind !== 'real')
    .map(({ label, spec }) => [label, unexpectedSites(fixture(spec))]).filter(([, sites]) => sites.length);
  assert.deepEqual(found, []);
  const realCatch = RUNTIME_NATIVE_WAIT_CASES.find(row => row.kind === 'real');
  assert.deepEqual(result(edit(tree(), DASH, intoKafra(realCatch.statement))).unexpected, []);
  assert.equal(RUNTIME_NATIVE_WAIT_CASES.length,
    OPAQUE_BYPASS_LABELS.size + OPAQUE_FLOW_LABELS.size + OPAQUE_TARGETS.length + 1,
    'every migrated case stays available to the runtime suite');
});

// ---- review rv-276-r2 MINOR-2: a row is one call, not a count of equal texts in a scope ----
const RESET_STOP_WAIT = '      const stopped = await waitForResetCommand(account, charId, stop.commandId);\n';
const RESET_PRIOR_WAIT = '      return { command: await waitForResetCommand(account, charId, commandId),\n';
const RESET_COMMAND = '    const command = await queueOwnershipCommand(account, charId, {\n';
// Mutation setup only: peel the trusted runtime permit in the named target so the original literal anchors retain
// their meaning. The real-tree and permit-transparency tests above always analyze the live wrapped source.
function withoutTargetPermits(text, target) {
  const sf = ts.createSourceFile(DASH, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS), names = new Set(), replacements = [];
  for (const node of sf.statements) if (ts.isImportDeclaration(node)
    && node.moduleSpecifier.text === './persistent-agent/handler-native-wait-context.mjs') {
    for (const binding of node.importClause?.namedBindings?.elements ?? [])
      if ((binding.propertyName ?? binding.name).text === 'withLegacyHandlerNativeWaitPermit') names.add(binding.name.text);
  }
  (function walk(node, inside = false) {
    inside ||= ts.isFunctionDeclaration(node) && node.name?.text === target;
    if (inside && ts.isCallExpression(node) && ts.isIdentifier(node.expression) && names.has(node.expression.text)) {
      const callback = node.arguments[3];
      assert.ok(node.arguments.length === 4 && ts.isArrowFunction(callback) && !ts.isBlock(callback.body));
      replacements.push([node.getStart(sf), node.end, callback.body.getText(sf)]);
    }
    ts.forEachChild(node, child => walk(child, inside));
  })(sf);
  for (const [start, end, replacement] of replacements.sort((a, b) => b[0] - a[0])) text = text.slice(0, start) + replacement + text.slice(end);
  return text;
}
function editReset(text, change) {
  text = withoutTargetPermits(text, 'queueCharacterReset');
  const marker = 'async function queueCharacterReset(account, type, commandId) {';
  const start = text.indexOf(marker);
  assert.ok(start >= 0 && text.indexOf(marker, start + marker.length) < 0, 'unique queueCharacterReset');
  const end = text.indexOf('\nasync function ', start + marker.length);
  assert.ok(end > start, 'next top-level async function bounds reset mutation');
  const before = text.slice(start, end);
  const changed = change(before);
  assert.notEqual(changed, before, 'reset mutation changes the intended function');
  return text.slice(0, start) + changed + text.slice(end);
}
const replaceOnce = (text, from, to) => {
  assert.equal(text.split(from).length - 1, 1, `unique mutation anchor: ${from.trim()}`);
  return text.replace(from, to);
};
test('review MINOR-2: removing one wait and adding another in the same scope is one new row and one stale row', () => {
  assert.ok(guard);
  const swap = edit(tree(), DASH, text => editReset(text, reset => {
    const removed = replaceOnce(reset, RESET_STOP_WAIT, "      const stopped = { status: 'CONFIRMED' };\n");
    return replaceOnce(removed, RESET_COMMAND, `    await waitForResetCommand(account, charId, state.revision);\n${RESET_COMMAND}`);
  }));
  const outcome = result(swap);
  assert.deepEqual(outcome.unexpected.map(site => site.site), [`${DASH}::queueCharacterReset::call:waitForResetCommand`]);
  assert.deepEqual(outcome.stale.map(row => row.site), [`${DASH}::queueCharacterReset::call:waitForResetCommand`]);
});
test('review MINOR-2: the same call text moved into another branch is one new row and one stale row', () => {
  assert.ok(guard);
  const moved = edit(tree(), DASH, text => editReset(text, reset => {
    const removed = replaceOnce(reset, RESET_PRIOR_WAIT, '      return { command: prior,\n');
    return replaceOnce(removed, RESET_COMMAND, `    if (state.revision) await waitForResetCommand(account, charId, commandId);\n${RESET_COMMAND}`);
  }));
  const outcome = result(moved);
  assert.equal(outcome.unexpected.length, 1, outcome.unexpected.map(site => `${site.site} ${site.at}`).join('\n'));
  assert.equal(outcome.stale.length, 1, outcome.stale.map(row => `${row.site} ${row.at}`).join('\n'));
});
test('review MINOR-2: every allowlist row names one call (no two rows share site and position)', () => {
  assert.ok(guard);
  const keys = allowlist().entries.map(row => `${row.site}|${row.at}`);
  assert.ok(allowlist().entries.every(row => typeof row.at === 'string'), 'every row has its position text');
  assert.equal(new Set(keys).size, keys.length);
});

test('runtime permits: only the exact context import is transparent to site/scope/at identity', () => {
  const contextPath = 'ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';
  const contextSource = 'export function withLegacyHandlerNativeWaitPermit(site, at, kind, callback) { return callback(); }\n';
  const direct = analyze(fixture({ body: 'await waitForCommandResult({}, 1, 2, "c");' })).sites;
  const wrapped = analyze(fixture({
    top: "import { withLegacyHandlerNativeWaitPermit as permit } from './persistent-agent/handler-native-wait-context.mjs';",
    body: 'await permit("legacy-site", "legacy-at", "WCR", () => waitForCommandResult({}, 1, 2, "c"));',
    extra: { [contextPath]: contextSource },
  })).sites;
  const identities = sites => sites.map(({ site, at }) => ({ site, at }));
  assert.deepEqual(identities(wrapped), identities(direct), 'permit does not add a call/pass row or change the wrapped call identity');
  const fake = unexpectedSites(fixture({
    top: "import { withLegacyHandlerNativeWaitPermit as permit } from './fixture-helper.mjs';",
    body: 'await permit("legacy-site", "legacy-at", "WCR", () => plain());',
    extra: { [HELPER]: `${WAIT_IMPORT}\nexport function withLegacyHandlerNativeWaitPermit() { return waitForCommandResult(); }\n` },
  }));
  assert.ok(fake.some(site => /handle::call:permit$/.test(site)), 'a lookalike imported elsewhere is an ordinary known waiting helper');
});

// Offline pin of the original 54-row metadata multiset at 2c4fceb73 (duplicates deliberately retained).
const ORIGINAL_ALLOWLIST_HASHES = Object.freeze([
  '066d3180fa356ede4ef3cba0cad7408515bae722d2981c427edccb50b40e3423',
  '0956213d118c00005baa5c19c2ce11c93faebd85abeb3d3de3d9bc1077780060',
  '0967750d5855cc93d43cd806b2cb1997d658088a80e35bd88b16632899953db6',
  '0bc486ad5fccd9105c32813202266cabf3da19c12d9d6cc430b5d7dcc6d8cbcd',
  '139b353e7a44c9b1fc35d4556f4c5bdb67080c63bc095427a33d5a2b4f31487f',
  '165f7a07bb80efa4bbb13603f8ed2e419d25b34ea9a0fabda967e51432bc669e',
  '165f7a07bb80efa4bbb13603f8ed2e419d25b34ea9a0fabda967e51432bc669e',
  '1a9b0a38cc6dc3032adc55d22e5b7d5a3fe10e085f44f64accb5c506ec3c05d1',
  '1d7d0e52db870c2cdbc70cb7792f9630008f960583eb4238f7fa218ca1f9bb07',
  '1fdd2dba49152dfb43a3e1a8f524d3dded1f06347bc7d0467ff21412b9e1961d',
  '243a70ee05a652692a9f1c4e0b98b6ee1af3712f7b69835eaa22f5a4eebc4bf1',
  '24ee7a4a0f7143865d5aafb6f9c427bfd4a0f9245898f25180efb60e860c29f5',
  '24ee7a4a0f7143865d5aafb6f9c427bfd4a0f9245898f25180efb60e860c29f5',
  '24ee7a4a0f7143865d5aafb6f9c427bfd4a0f9245898f25180efb60e860c29f5',
  '2adf898cbb6243328b2a6adf9e8696e0a021fbcb8e0f0d9b8794136407fc9613',
  '2b17d7f6c51b99d4ce9ce04935581c728d243c6ab00e43cbc307c0d9880ab0fe',
  '3db5eb3d7eefa369cb7f243c14ff34a8cd92357f1c48eb45f800a01a5bccb6a6',
  '40abbafcc625d5b73cf3af94992b02a1a6d5611740f8bc7f2801fe90202074a3',
  '46495993f9b72ad2a16fa23c82af4d7caca4c35a86e7db8b48d80db1e6f980d6',
  '4a88579454ead7d05b8d888a704e0f178b65028b8b93763026af72637bf7a0fd',
  '524e45ea10b7a5280fa78974ccf599bec25875156e7a568882c5ac81d7272039',
  '562d1e8ea84532c7889b37283c2da19779e143ca4f640ea3c55b4f74ebccbcf7',
  '562d1e8ea84532c7889b37283c2da19779e143ca4f640ea3c55b4f74ebccbcf7',
  '5688c1174a44ea183d7c827b3bfcf13f7f57f0eacd0874dbf252dc36bcb4d05c',
  '5bea4e1f51afa6bd101bf3b5bb15ec696448b3383b3926f8572eb2048d4891b5',
  '6cf5960304d33ea29e4374ac0932f897cf66d8bc72ba3ba98bd466055465296d',
  '759a8065d138fcb613ff27d3654143702ca2adfd13e1f21691a1583b3c19ae10',
  '7821129debd576a15cf9b508356f30de760d76f942c59ac674374832a6ab0aab',
  '7dc1273c54db2b106d439107bd3aee833844af6213aac283e866b2ab4e2686f7',
  '7dc9ddda77af1d31f223c7f2aaf96ebfe30b8f447aa4fd7c12a908c4ad909a5c',
  '7ff8c5324d06cbe15682a98ef803e6baaa90448f777b170b6757f389623c78f6',
  '980404ee1de5e968bd7c9a81279352368e4f400d54b193ef370f4c4e9a87481d',
  '986ac6b492fdf50b99243f3a173825358eeeb2233a6ae2190e5f3288f7ed3da2',
  '9e0fed66d5cd200237dd53a022308fc73aa59bd327926a5d871d50bae1469f6f',
  'a2c628d4f9cc48b3e3c331407ca8ec5f0d2e30ad17e337520c14a9fd44715a23',
  'a5169a40539603d94582b47afd5650d4871621042e3c2c8e629076727c3fa837',
  'b7fd21390df3e0664dd5572b4fb6ebf0198718754ad06068474eb3ea4e0f6596',
  'bc89833187f78d6ef860e49ec77be7b9089649765a7262866d54c30b23826ccf',
  'be5602dae22d98bce48da43af4a596ea6d065d9a8afe44d6e3a5cda7c4c2bbdc',
  'beb56bdf3463520b847eaa9ed61229efbe35174b45a6bc55ef56bf319fbdc69c',
  'c8acb96a6926927628b5f88bcd8b70351d4faee316622990c4c0ba9a64ed5cf2',
  'c92cef1cde8146ffecfd287c12b8e25df9b5a8de5f68a66f6494cc9e9dca70ef',
  'c9798b68afb4a614d946b2aa346d6bbb69ede40a8da07c7bc6c470dbba1429c1',
  'd0ee7b5a0d8e3ef112a73ccae78675025dae3591149ea7e8b35ce731dd685308',
  'd6494a471bd4ede1f7e806337385c7f164064458912e2cb9778087322df8c6ec',
  'd6494a471bd4ede1f7e806337385c7f164064458912e2cb9778087322df8c6ec',
  'e04887791a22cc57c5ac50d67e53cccc244ed1455c3531d262cc8e893b3f7675',
  'e04887791a22cc57c5ac50d67e53cccc244ed1455c3531d262cc8e893b3f7675',
  'e547fd03891c9d089266369d0c882b1cfe7b605799357bd080ac7327fe7dfa9a',
  'e8ece70222d2d65f79bfa426d34c83f5e1f62e19272bf997dddf8eb8c86b3455',
  'eeaf32c5f1d34b30b336227fa79234c87366f89718df9a59ebd422602a15d623',
  'f1bf65579a3e613196fcfade43834296cca23b2d31f862b6504a83c5d9d0017b',
  'f4abd18e232c3fe3b8f08a9bb2ff492785bd58a7979fe5b07d75203b4a7eb752',
  'f912b71fa87edeb723f3845217f908f5cbe2877aadddfdc5f891f90dc940725b',
]);
const sha256 = value => createHash('sha256').update(value).digest('hex');
test('allowlist metadata remains a subset of the original pinned 54 rows, never a swap', () => {
  assert.equal(ORIGINAL_ALLOWLIST_HASHES.length, 54);
  assert.equal(sha256([...ORIGINAL_ALLOWLIST_HASHES].sort().join('\n')),
    '38f36b4a63044331a563ad02185da9c4822a155bab65fa06046841465239a2b9');
  const remaining = new Map();
  for (const hash of ORIGINAL_ALLOWLIST_HASHES) remaining.set(hash, (remaining.get(hash) ?? 0) + 1);
  for (const row of allowlist().entries.filter(entry => entry.exceptionId === undefined)) {
    const hash = sha256(JSON.stringify([row.site, row.removeIn, row.why]));
    assert.ok((remaining.get(hash) ?? 0) > 0, `not an original row: ${row.site} ${row.removeIn} ${row.why}`);
    remaining.set(hash, remaining.get(hash) - 1);
  }
});

// The only rows that may exist besides the original ones are dated exceptions the control owner approved (DECISIONS.md), each pinned by
// site + batch + I number + deadline: I-59 (2026-10-19, queueManualRainbowIntentPrepared awaitLiveRevision, until 2026-11-15).
const APPROVED_EXCEPTIONS = Object.freeze([
  sha256(JSON.stringify([`${DASH}::queueManualRainbowIntentPrepared::call:awaitLiveRevision`, 'P-ASYNC-Q', 'I-59', '2026-11-15'])),
]);
test('dated exceptions are exactly the approved ones (site, batch, I number, deadline); nothing else is added', () => {
  const rows = allowlist().entries.filter(entry => entry.exceptionId !== undefined);
  assert.deepEqual(rows.map(row => sha256(JSON.stringify([row.site, row.removeIn, row.exceptionId, row.deadline]))).sort(), [...APPROVED_EXCEPTIONS].sort());
  assert.deepEqual(allowlist().entries.filter(entry => entry.removeIn === 'P-ASYNC-Q').map(row => row.exceptionId), ['I-59'], 'P-ASYNC-Q holds only dated exceptions');
});

test('allowlist only shrinks: position migration is allowed, site/removal batch/reason migration is not', () => {
  const original = { site: `${SERVER}::handle::call:waitForCommandResult`, at: '(old)', removeIn: 'P-ASYNC-6', why: 'legacy wait' };
  const base = { entries: [original] };
  const migrated = { ...original, at: '(new identity format)' };
  const analysis = { sites: [{ site: original.site, at: migrated.at }], missingSeeds: [] };
  assert.deepEqual(clean(checkWith(analysis, { positionFormat: guard.POSITION_FORMAT, entries: [migrated] }, { base })), NONE);
  for (const changed of [{ site: `${original.site}-new` }, { removeIn: 'P-STAT' }, { why: 'new exemption' }]) {
    assert.equal(checkWith(analysis, { positionFormat: guard.POSITION_FORMAT, entries: [{ ...migrated, ...changed }] }, { base }).loosened.length, 1);
  }
  assert.ok(allowlist().entries.filter(entry => entry.exceptionId === undefined).length <= 54, 'the original 54 exceptions cannot grow');
});

// ---- the allowlist ----
test('the real tree passes: every wait reached from a handler is on the allowlist and every row still exists', () => {
  assert.ok(guard);
  assert.deepEqual(clean(result(tree())), NONE);
  const batches = new Set(allowlist().entries.map(row => row.removeIn));
  for (const batch of ['P-ASYNC-R', 'P-ASYNC-2', 'P-ASYNC-3', 'P-ASYNC-4', 'P-ASYNC-5', 'P-ASYNC-6', 'P-STAT'])
    assert.ok(batches.has(batch), `rows for ${batch}`);
});

test('review MINOR-1: the town entry is its own row (batch 4), apart from the farm entry (batch 5)', () => {
  assert.ok(guard);
  const rows = new Map(allowlist().entries.map(row => [row.site, row.removeIn]));
  const route = path => `${DASH}::handleDashboardRequest>dispatch>route[${path}]::call:queueManualRainbowIntent`;
  assert.equal(rows.get(route('/api/world-map-teleport')), 'P-ASYNC-4', 'town: P-ASYNC-4 ends this edge');
  assert.equal(rows.get(route('/api/grind-target')), 'P-ASYNC-5', 'farm: P-ASYNC-5');
  const sites = analyze(tree()).sites.map(site => site.site);
  assert.ok(sites.includes(route('/api/world-map-teleport')) && sites.includes(route('/api/grind-target')), 'both are found as separate sites');
});

test('the CLI exits 0 on the real tree and prints the per-batch count', () => {
  const run = spawnSync(process.execPath, ['--max-old-space-size=2048', script], { cwd: root, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /OK .*P-ASYNC-2/);
});

test('allowlist rules: missing or unknown removal batch, P-RETIRE without deadline fail', () => {
  assert.ok(guard);
  const sites = analyze(tree());
  const list = allowlist();
  const invalid = changed => checkWith(sites, changed).invalid.length;
  const without = structuredClone(list);
  delete without.entries[0].removeIn;
  assert.equal(invalid(without), 1, 'row without removeIn');
  const unknown = structuredClone(list);
  unknown.entries[0].removeIn = 'LATER';
  assert.equal(invalid(unknown), 1, 'unknown batch');
  const retire = structuredClone(list);
  retire.entries[0].removeIn = 'P-RETIRE';
  assert.equal(invalid(retire), 1, 'P-RETIRE needs a deadline');
  retire.entries[0].deadline = '2026-11-30';
  assert.equal(invalid(retire), 0);
});

const W_IN_RELEASE = '  const stopped = await waitForResetCommand(account, charId, stop.commandId);\n  if';
const NO_W_IN_RELEASE = '  const stopped = { status: "CONFIRMED" };\n  if';
// Removing the one wait of F023 makes its whole chain stale: the wait, the wrapper edge and the route edge.
const RELEASE_CHAIN = [
  `${DASH}::handleDashboardRequest>dispatch>route[/api/characters/release]::call:releaseCharacter`,
  `${DASH}::releaseCharacter::call:stopCharacterActivityForRelease`,
  `${DASH}::stopCharacterActivityForRelease::call:waitForResetCommand`,
];
test('allowlist rules: a row whose wait is gone is stale, and so is every edge into a function that stopped waiting', () => {
  assert.ok(guard);
  const files = edit(tree(), DASH, text => {
    text = withoutTargetPermits(text, 'stopCharacterActivityForRelease');
    assert.ok(text.includes(W_IN_RELEASE)); return text.replace(W_IN_RELEASE, NO_W_IN_RELEASE);
  });
  assert.deepEqual(result(files).stale.map(row => row.site).sort(), RELEASE_CHAIN);
});

test('allowlist rules against the base: a new row or a moved batch is loosening; deleting rows is fine', () => {
  assert.ok(guard);
  const base = allowlist();
  const sites = analyze(tree());
  const grown = structuredClone(base);
  grown.entries.push({ ...grown.entries.find(row => row.site.endsWith('::queueCanaryAutomation::call:waitForResetCommand')) });
  assert.equal(checkWith(sites, grown, { base }).loosened.length, 1, 'longer than the base');
  const moved = structuredClone(base);
  const at = moved.entries.findIndex(row => row.removeIn !== 'P-ASYNC-6');
  moved.entries[at].removeIn = 'P-ASYNC-6';
  assert.equal(checkWith(sites, moved, { base }).loosened.length, 1, 'a later batch');
  const shrunk = structuredClone(base);
  shrunk.entries = shrunk.entries.filter(row => !RELEASE_CHAIN.includes(row.site));
  const removed = edit(tree(), DASH, text => withoutTargetPermits(text, 'stopCharacterActivityForRelease').replace(W_IN_RELEASE, NO_W_IN_RELEASE));
  assert.deepEqual(clean(result(removed, shrunk, base)), NONE);
});

test('a seed that disappears fails (renaming the Native wait is not a way out)', () => {
  assert.ok(guard);
  const seed = 'ops/ro-stack/persistent-agent/stat-command-queue.mjs';
  const files = edit(tree(), seed, text => text.replace('export async function waitForCommandResult(', 'export async function waitForCommandOutcome('));
  assert.deepEqual(result(files).missingSeeds, [`${seed}#waitForCommandResult`]);
});

test('CLI --base: an unknown base commit fails closed; a base without the allowlist is the first introduction', () => {
  assert.ok(guard);
  const unknown = spawnSync(process.execPath, ['--max-old-space-size=2048', script, '--base', '0'.repeat(40)], { cwd: root, encoding: 'utf8' });
  assert.equal(unknown.status, 2, unknown.stdout + unknown.stderr);
  assert.match(unknown.stderr, /BASE_UNAVAILABLE/);
  const git = (missingFile) => args => args[0] === 'cat-file' ? { status: 0, stdout: '' }
    : missingFile ? { status: 128, stderr: "fatal: path 'scripts/handler-native-wait-allowlist.json' does not exist" }
      : { status: 0, stdout: JSON.stringify(allowlist()) };
  assert.equal(guard.readBaseAllowlist(root, 'base', git(true)), null);
  assert.deepEqual(guard.readBaseAllowlist(root, 'base', git(false)), allowlist());
  assert.throws(() => guard.readBaseAllowlist(root, 'base', () => ({ status: 128, stderr: 'bad object' })), /BASE_UNAVAILABLE/);
});

// ---- pins: changing what the guard looks at is a reviewed change of this test, not a quiet pass ----
test('pins: wait names, seeds, scan roots, skipped directories, handler events and batches', () => {
  assert.ok(guard);
  assert.deepEqual([...guard.WAIT_NAMES], ['waitForResetCommand', 'awaitLiveRevision', 'waitForCommandResult']);
  assert.deepEqual([...guard.WAIT_SEEDS], ['ops/ro-stack/persistent-agent/stat-command-queue.mjs#waitForCommandResult',
    'ops/ro-stack/persistent-agent/await-live-revision.mjs#awaitLiveRevision',
    'ops/ro-stack/persistent-agent/command-wakeup.mjs#createCommandResultWakeReceiver>subscribe>wait']);
  assert.deepEqual([...guard.SCAN_ROOTS], ['ops/ro-stack']);
  assert.deepEqual([...guard.SKIP_DIRS], ['node_modules', 'poc', 'tests', 'vendor']);
  assert.deepEqual([...guard.ROOT_EVENTS], ['request', 'checkContinue', 'checkExpectation', 'connect', 'upgrade']);
  assert.equal(guard.ROUTER_MIN_ROUTES, 3);
  assert.equal(guard.ROOT_TEXT?.source, String.raw`createServer|\bServer\b|\.(?:on|once|addListener|prependListener)\(\s*['"${'`'}](?:request|checkContinue|checkExpectation|connect|upgrade)['"${'`'}]`);
  assert.deepEqual([...guard.REMOVAL_BATCHES], ['P-ASYNC-R', 'P-ASYNC-2', 'P-ASYNC-3', 'P-ASYNC-4', 'P-ASYNC-5', 'P-ASYNC-6', 'P-STAT', 'P-RETIRE', 'P-ASYNC-Q']);
  for (const name of ['WAIT_NAMES', 'WAIT_SEEDS', 'SCAN_ROOTS', 'SKIP_DIRS', 'ROOT_EVENTS', 'REMOVAL_BATCHES']) assert.ok(Object.isFrozen(guard[name]), name);
});

test('review MINOR-3: a local entry, test:g211-notify runs the guard and its test, CI compares with the base on push too', () => {
  const pkg = JSON.parse(read('../package.json'));
  assert.match(pkg.scripts['check:no-handler-native-wait'] ?? '', /node --max-old-space-size=2048 scripts\/check-no-handler-native-wait\.mjs --base origin\/main/);
  assert.match(pkg.scripts['test:g211-notify'], /scripts\/test-check-no-handler-native-wait\.mjs/);
  assert.match(pkg.scripts['test:g211-notify'], /node --max-old-space-size=2048 scripts\/check-no-handler-native-wait\.mjs(?:\s|$)/);
  const ci = read('../.github/workflows/ci.yml');
  const step = ci.slice(ci.indexOf('- name: Handler Native-wait guard'), ci.indexOf('- name:', ci.indexOf('- name: Handler Native-wait guard') + 10));
  assert.match(step, /github\.event\.pull_request\.base\.sha \|\| github\.event\.before/, 'push to main compares with the previous head');
  assert.match(step, /git fetch --no-tags --depth=1 origin "\$BASE_SHA"/, 'the base commit is fetched in this step');
  assert.match(step, /--base "\$BASE_SHA"/);
});

// ---- sync main (2026-10-20, DECISIONS 2026-10-19 「P-ASYNC-1 守門在 W2 抓到的 2 列」): the time-limited exception I-59 ----
// W2 fix26 waits for the next live revision inside the manual-travel handler (queueManualRainbowIntentPrepared). That is a real
// handler wait, approved as a dated exception: it belongs to P-ASYNC-Q, carries its I number and deadline, and the guard turns red
// by itself once the deadline has passed.
const I59_SITE = `${DASH}::queueManualRainbowIntentPrepared::call:awaitLiveRevision`;
const i59Rows = list => list.entries.filter(row => row.site === I59_SITE && row.exceptionId === 'I-59');
test('I-59: the manual-travel live-revision wait is one approved exception row (P-ASYNC-Q, deadline 2026-11-15)', () => {
  assert.ok(guard);
  const rows = i59Rows(allowlist());
  assert.equal(rows.length, 1, 'exactly one I-59 row');
  assert.equal(rows[0].removeIn, 'P-ASYNC-Q');
  assert.equal(rows[0].deadline, '2026-11-15');
  assert.match(rows[0].at, /^\(charId,current\.revision\)/);
  assert.match(rows[0].why, /I-59/);
});
test('I-59: the real tree is clean up to and including the deadline day', () => {
  assert.ok(guard);
  const analysis = analyze(tree());
  assert.deepEqual(clean(checkWith(analysis, allowlist(), { today: '2026-11-15' })), NONE);
});
test('I-59: the day after the deadline the guard is red by itself, with exactly the expired exception', () => {
  assert.ok(guard);
  const analysis = analyze(tree());
  const outcome = checkWith(analysis, allowlist(), { today: '2026-11-16' });
  assert.deepEqual(outcome.expired.map(row => [row.site, row.exceptionId, row.deadline]), [[I59_SITE, 'I-59', '2026-11-15']]);
  assert.deepEqual(clean({ ...outcome, expired: [] }), NONE, 'nothing else changes');
});
test('I-59: the CLI exits 1 after the deadline and names the exception; it exits 0 before', () => {
  assert.ok(guard);
  const late = spawnSync(process.execPath, ['--max-old-space-size=2048', script, '--today', '2026-11-16'], { cwd: root, encoding: 'utf8' });
  assert.equal(late.status, 1, late.stdout + late.stderr);
  assert.match(late.stderr, /EXPIRED exception I-59 .*2026-11-15/);
  const early = spawnSync(process.execPath, ['--max-old-space-size=2048', script, '--today', '2026-11-15'], { cwd: root, encoding: 'utf8' });
  assert.equal(early.status, 0, early.stdout + early.stderr);
});
test('I-59: a P-ASYNC-Q row needs an I number and a deadline; any deadline must be a date', () => {
  assert.ok(guard);
  const sites = analyze(tree());
  const invalid = changed => checkWith(sites, changed, { today: '2026-10-20' }).invalid.length;
  const list = allowlist();
  const at = list.entries.findIndex(row => row.exceptionId === 'I-59');
  assert.ok(at >= 0);
  const noNumber = structuredClone(list); delete noNumber.entries[at].exceptionId;
  assert.equal(invalid(noNumber), 1, 'no I number');
  const badNumber = structuredClone(list); badNumber.entries[at].exceptionId = '59';
  assert.equal(invalid(badNumber), 1, 'not an I number');
  const noDeadline = structuredClone(list); delete noDeadline.entries[at].deadline;
  assert.equal(invalid(noDeadline), 1, 'no deadline');
  const badDate = structuredClone(list); badDate.entries[at].deadline = '15/11/2026';
  assert.equal(invalid(badDate), 1, 'not a date');
  assert.equal(invalid(list), 0);
});
test('I-59: the clock can only be moved forward from the command line, and CI never passes it', () => {
  assert.ok(guard);
  const date = value => value.match(/dated exceptions checked on (\d{4}-\d{2}-\d{2})/)?.[1];
  const real = guard.taiwanToday();
  const back = spawnSync(process.execPath, ['--max-old-space-size=2048', script, '--today', '2020-01-01'], { cwd: root, encoding: 'utf8' });
  assert.equal(date(back.stdout), real, 'an earlier --today cannot relax the guard: ' + back.stdout + back.stderr);
  const none = spawnSync(process.execPath, ['--max-old-space-size=2048', script], { cwd: root, encoding: 'utf8' });
  assert.equal(date(none.stdout), real, 'no flag: the real Taiwan date');
  const bad = spawnSync(process.execPath, ['--max-old-space-size=2048', script, '--today', 'tomorrow'], { cwd: root, encoding: 'utf8' });
  assert.equal(bad.status, 2, bad.stdout + bad.stderr);
  const ci = read('../.github/workflows/ci.yml');
  assert.doesNotMatch(ci, /--today/);
  assert.doesNotMatch(read('../package.json'), /--today/);
});

// ---- sync main (2026-10-20, DECISIONS 2026-10-19 row 1 `commandResultPush`): a holder injected into a factory is not a wait ----
// W2's createCommandResultPush(...) is wired once at start-up and receives the whole result-wake receiver, but its handler-reachable code
// only ever calls `.listen` on it. The receiver HAS a waiting member (`subscribe`), and the factory is handler-reachable, so the guard used
// to report a `pass` row for the injection. An injected holder is a row only when the factory can reach one of its waiting members (or
// lets the holder escape); a factory that never touches the waiting members is not "waiting for Native" and needs no row, no exception.
const FACTORY = 'ops/ro-stack/fixture-factory.mjs';
const HOLDER_TOP = "import { makeRoute } from './fixture-factory.mjs';\nconst wake = createCommandResultWakeReceiver();\nconst route = makeRoute({ wake, tag: 1 });";
const holderSites = factoryText => unexpectedSites(fixture({ top: HOLDER_TOP, body: '  await route.admit(name);', extra: { [FACTORY]: factoryText } }));
const PASS_ROW = /pass:makeRoute#0$/;
test('holder injection: a factory that only calls .listen on the injected receiver is no row (destructured, deps.member, destructured member)', () => {
  assert.ok(guard);
  const only = {
    'destructured parameter': 'export function makeRoute({ wake, tag }) { return { async admit(id) { const off = wake?.listen(() => {}); try { await Promise.resolve(id); } finally { off?.(); } } }; }',
    'deps.member': 'export function makeRoute(deps) { return { async admit(id) { const off = deps.wake.listen(() => {}); off(); return id; } }; }',
    'member destructured at the use': 'export function makeRoute({ wake }) { return { async admit(id) { const { listen } = wake; listen(() => {}); return id; } }; }',
    'default value': 'export function makeRoute({ wake = null }) { return { async admit(id) { wake?.listen(() => {}); return id; } }; }',
  };
  for (const [label, text] of Object.entries(only)) assert.deepEqual(holderSites(text), [], label);
});
test('holder injection controls: reaching a waiting member, or letting the receiver escape, keeps the row', () => {
  assert.ok(guard);
  const kept = {
    'subscribe().wait called': 'export function makeRoute({ wake }) { return { async admit(id) { return wake.subscribe(1).wait(5); } }; }',
    'waiting member read into a variable': 'export function makeRoute({ wake }) { return { admit(id) { const s = wake.subscribe; return s; } }; }',
    'receiver handed to an opaque callee': 'export function makeRoute({ wake }) { return { admit(id) { return sinkOf(id).take(wake); } }; }\nfunction sinkOf(id) { return globalThis[id]; }',
    'receiver stored': 'export function makeRoute({ wake }) { const held = { wake }; return { admit(id) { return held.wake; } }; }',
    'receiver returned': 'export function makeRoute({ wake }) { return { admit(id) { return wake; } }; }',
    'spread': 'export function makeRoute({ wake }) { return { admit(id) { return { ...wake }; } }; }',
    'rest of the injected object handed on': 'export function makeRoute({ tag, ...rest }) { return { admit(id) { return sinkOf(id).take(rest); } }; }\nfunction sinkOf(id) { return globalThis[id]; }',
    'rest of the injected object read': 'export function makeRoute({ tag, ...rest }) { return { admit(id) { return rest.wake.subscribe; } }; }',
    'waiting member destructured at the use': 'export function makeRoute({ wake }) { return { admit(id) { const { subscribe } = wake; return subscribe; } }; }',
    'waiting member destructured in the parameter': 'export function makeRoute({ wake: { subscribe } }) { return { admit(id) { return subscribe; } }; }',
    'computed member':'export function makeRoute({ wake }) { return { admit(id) { return wake[id](1); } }; }',
    'deps handed on whole': 'export function makeRoute(deps) { return { admit(id) { return sinkOf(id).take(deps); } }; }\nfunction sinkOf(id) { return globalThis[id]; }',
  };
  for (const [label, text] of Object.entries(kept)) {
    const sites = holderSites(text);
    assert.ok(sites.some(site => PASS_ROW.test(site)), `${label}: the injection itself stays a row, got ${JSON.stringify(sites)}`);
  }
});
test('holder injection: a function-valued injection (the wait itself) keeps its row whatever the factory does with it', () => {
  assert.ok(guard);
  const sites = unexpectedSites(fixture({ top: "import { handleRescue } from './fixture-helper.mjs';", body: '  await handleRescue({ go: waitForCommandResult });',
    extra: RESCUE_HELPER('return deps.other;') }));
  assert.ok(sites.some(site => /handle::pass:handleRescue#0$/.test(site)), sites.join('\n'));
});
test('holder injection: the real tree has no row for createCommandResultPush and still has the three function-valued injections', () => {
  assert.ok(guard);
  const sites = analyze(tree()).sites.map(site => site.site);
  assert.ok(!sites.some(site => /createCommandResultPush/.test(site)), sites.filter(site => /createCommandResultPush/.test(site)).join('\n'));
  for (const injected of ['createAdminRescueRoute#0', 'createCrSupplyConfigTestRoute#0', 'createServerAgentStatQueue#0'])
    assert.ok(sites.some(site => site.endsWith(`pass:${injected}`)), injected);
});
