// G8L-211 P-ASYNC-1 F136 (design v3.2 §3 allowlist rules, §7.2 batch 1; review rv-276 MAJOR-1): the handler Native-wait
// guard follows values on the AST, so a wait reached from a request handler is a row however it is written. Table 1 is
// every bypass the review found plus the variants around them, each on a small fixture tree; table 2 is the same on the
// real tree (the existing wrappers called from a new route); then the allowlist rules and the pins of the guard itself.
// Offline: in-memory trees only. No Dashboard, SQL or runtime.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = fileURLToPath(new URL('..', import.meta.url));
const script = fileURLToPath(new URL('./check-no-handler-native-wait.mjs', import.meta.url));
const guard = await import('./check-no-handler-native-wait.mjs').catch(() => null);
const allowlist = () => JSON.parse(readFileSync(new URL('./handler-native-wait-allowlist.json', import.meta.url), 'utf8'));
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');

// A build without analyze() (the regex guard) still runs, and fails on what it finds rather than on a crash.
const analyze = files => (guard.analyze ? guard.analyze(files, { root }) : { sites: guard.scanFiles(files), missingSeeds: [] });
const checkWith = (analysis, list, options = {}) => guard.check(guard.analyze ? analysis : analysis.sites, list, options);
const result = (files, list = allowlist(), base) => checkWith(analyze(files), list, { base });
const NONE = { unexpected: [], stale: [], invalid: [], loosened: [], missingSeeds: [] };
const clean = outcome => Object.fromEntries(Object.keys(NONE).map(key => [key, outcome[key] ?? []]));
const tree = () => guard.loadTree(root);
const edit = (files, path, change) => files.map(file => file.path === path ? { ...file, text: change(file.text) } : file);
const DASH = 'ops/ro-stack/dashboard.mjs';
const RESCUE = 'ops/ro-stack/dashboard/admin-rescue.mjs';

// ---- table 1: fixture trees (the two seeds, one handler, optional extra modules) ----
const SEEDS = {
  'ops/ro-stack/persistent-agent/stat-command-queue.mjs':
    "export async function waitForCommandResult(deps, account, charId, commandId) { return { status: 'CONFIRMED', commandId }; }\nexport function plain() { return 1; }\n",
  'ops/ro-stack/persistent-agent/await-live-revision.mjs':
    'export function awaitLiveRevision(relay, charId, revision) { return Promise.resolve(Boolean(relay && charId && revision)); }\n',
};
const SERVER = 'ops/ro-stack/fixture-server.mjs';
const NS = "import * as q from './persistent-agent/stat-command-queue.mjs';";
const SETTLE = { top: "import { settle } from './fixture-settle.mjs';", body: '  await settle({}, 1, 2, "c");' };
const HELPER = 'ops/ro-stack/fixture-helper.mjs';
const WAIT_IMPORT = "import { waitForCommandResult } from './persistent-agent/stat-command-queue.mjs';";
function fixture({ top = '', body = '', extra = {}, register = 'createServer((request, response) => handle(request, response));' }) {
  const server = [
    "import { createServer } from 'node:http';",
    "import { waitForCommandResult, plain } from './persistent-agent/stat-command-queue.mjs';",
    "import { awaitLiveRevision } from './persistent-agent/await-live-revision.mjs';",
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
const BYPASSES = [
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
const CONTROLS = [
  ['comments, strings, templates and regexes', { body: "  // await waitForCommandResult()\n  /* awaitLiveRevision() */\n  const a = 'waitForCommandResult(1)', b = `awaitLiveRevision(${1})`, re = /waitForCommandResult\\(/;\n  void [a, b, re];" }],
  ['plain calls and unrelated members', { body: '  plain();\n  response.setHeader("x", "y");\n  await deps.other(1);\n  const o = { run: () => 1 };\n  o.run();' }],
  ['computed key on a closed table without waits', { body: '  const table = { a: plain, b: noop };\n  table[name]();' }],
  ['a wait outside any request handler (background job)', { top: 'async function sweeper() { await waitForCommandResult({}, 1, 2, "c"); }\nsweeper();' }],
  ['a definition named like a wait is not a call', { top: 'async function waitForResetCommand(account) { return account; }' }],
  ['typeof and comparisons of a wait are not calls', { body: '  if (typeof waitForCommandResult !== "function" || waitForCommandResult === noop) return;' }],
];

test('table 1: every bypass of the review and its variants is a row (fixture trees)', () => {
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
  const run = spawnSync(process.execPath, ['--max-old-space-size=3072', script], { cwd: root, encoding: 'utf8' });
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
  const files = edit(tree(), DASH, text => { assert.ok(text.includes(W_IN_RELEASE)); return text.replace(W_IN_RELEASE, NO_W_IN_RELEASE); });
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
  const removed = edit(tree(), DASH, text => text.replace(W_IN_RELEASE, NO_W_IN_RELEASE));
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
  const unknown = spawnSync(process.execPath, ['--max-old-space-size=3072', script, '--base', '0'.repeat(40)], { cwd: root, encoding: 'utf8' });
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
    'ops/ro-stack/persistent-agent/await-live-revision.mjs#awaitLiveRevision']);
  assert.deepEqual([...guard.SCAN_ROOTS], ['ops/ro-stack']);
  assert.deepEqual([...guard.SKIP_DIRS], ['node_modules', 'poc', 'tests', 'vendor']);
  assert.deepEqual([...guard.ROOT_EVENTS], ['request', 'checkContinue', 'checkExpectation', 'connect', 'upgrade']);
  assert.equal(guard.ROUTER_MIN_ROUTES, 3);
  assert.equal(guard.ROOT_TEXT?.source, String.raw`createServer|\bServer\b|\.(?:on|once|addListener|prependListener)\(\s*['"${'`'}](?:request|checkContinue|checkExpectation|connect|upgrade)['"${'`'}]`);
  assert.deepEqual([...guard.REMOVAL_BATCHES], ['P-ASYNC-R', 'P-ASYNC-2', 'P-ASYNC-3', 'P-ASYNC-4', 'P-ASYNC-5', 'P-ASYNC-6', 'P-STAT', 'P-RETIRE']);
  for (const name of ['WAIT_NAMES', 'WAIT_SEEDS', 'SCAN_ROOTS', 'SKIP_DIRS', 'ROOT_EVENTS', 'REMOVAL_BATCHES']) assert.ok(Object.isFrozen(guard[name]), name);
});

test('review MINOR-3: a local entry, test:g211-notify runs the guard and its test, CI compares with the base on push too', () => {
  const pkg = JSON.parse(read('../package.json'));
  assert.match(pkg.scripts['check:no-handler-native-wait'] ?? '', /node scripts\/check-no-handler-native-wait\.mjs --base origin\/main/);
  assert.match(pkg.scripts['test:g211-notify'], /scripts\/test-check-no-handler-native-wait\.mjs/);
  assert.match(pkg.scripts['test:g211-notify'], /node scripts\/check-no-handler-native-wait\.mjs(?:\s|$)/);
  const ci = read('../.github/workflows/ci.yml');
  const step = ci.slice(ci.indexOf('- name: Handler Native-wait guard'), ci.indexOf('- name:', ci.indexOf('- name: Handler Native-wait guard') + 10));
  assert.match(step, /github\.event\.pull_request\.base\.sha \|\| github\.event\.before/, 'push to main compares with the previous head');
  assert.match(step, /git fetch --no-tags --depth=1 origin "\$BASE_SHA"/, 'the base commit is fetched in this step');
  assert.match(step, /--base "\$BASE_SHA"/);
});
