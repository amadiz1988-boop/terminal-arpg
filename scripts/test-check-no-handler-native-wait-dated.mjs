// G8L-211 P-ASYNC-1 sync with main (2026-10-20, DECISIONS 2026-10-19 「P-ASYNC-1 守門在 W2 抓到的 2 列」): the dated exception I-59 and the
// injected-holder rule, split out of test-check-no-handler-native-wait.mjs (structure budget: 800 lines per new file).
// Offline: in-memory fixture trees and the real tree; no Dashboard, SQL or runtime.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = fileURLToPath(new URL('..', import.meta.url));
const script = fileURLToPath(new URL('./check-no-handler-native-wait.mjs', import.meta.url));
const guard = await import('./check-no-handler-native-wait.mjs');
const { fixture } = await import('./test-check-no-handler-native-wait.mjs?fixtures-only');
const realAllowlist = () => JSON.parse(readFileSync(new URL('./handler-native-wait-allowlist.json', import.meta.url), 'utf8'));
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const analyze = files => guard.analyze(files, { root });
const checkWith = (analysis, list, options = {}) => guard.check(analysis, list, options);
const NONE = { unexpected: [], stale: [], invalid: [], loosened: [], expired: [], missingSeeds: [] };
const clean = outcome => Object.fromEntries(Object.keys(NONE).map(key => [key, outcome[key] ?? []]));
const tree = () => guard.loadTree(root);
const sha256 = value => createHash('sha256').update(value).digest('hex');
const DASH = 'ops/ro-stack/dashboard.mjs';
const HELPER = 'ops/ro-stack/fixture-helper.mjs';
const RESCUE_HELPER = (body) => ({ [HELPER]: `export async function handleRescue(deps) { ${body} }\n` });
const unexpectedSites = files => checkWith(analyze(files), { entries: [] }).unexpected.map(site => site.site);

// The dated exceptions the control owner approved (DECISIONS.md), pinned by site + batch + I number + deadline. None is left: I-59 (the
// manual-travel wait for the next live revision) was removed together with its wait on 2026-12-17 (PK-W4 PR-1).
const APPROVED_EXCEPTIONS = Object.freeze([]);
test('dated exceptions are exactly the approved ones (site, batch, I number, deadline); nothing else is added', () => {
  const rows = realAllowlist().entries.filter(entry => entry.exceptionId !== undefined);
  assert.deepEqual(rows.map(row => sha256(JSON.stringify([row.site, row.removeIn, row.exceptionId, row.deadline]))).sort(), [...APPROVED_EXCEPTIONS].sort());
  assert.deepEqual(realAllowlist().entries.filter(entry => entry.removeIn === 'W-HUNT-a'), [], 'W-HUNT-a holds only dated exceptions, and none is approved now');
  assert.ok(!guard.REMOVAL_BATCHES.includes('P-ASYNC-Q'), 'P-ASYNC-Q is not a batch any more')
  assert.ok(guard.REMOVAL_BATCHES.includes('W-HUNT-a'));
  assert.ok(!guard.REMOVAL_BATCHES.includes('W-NEXTDEST'), 'W-NEXTDEST (#293) was closed: the batch is gone, nothing may point at it');
  assert.ok(realAllowlist().entries.every(row => row.removeIn !== 'W-NEXTDEST'));
});

// ---- the time limit itself: the guard turns red by itself once a dated exception's deadline has passed ----
// No real row is dated any more, so the rule is shown on the real tree with one real row (the manual-travel wait after a confirmed stop)
// dated in memory; the file on disk is never changed.
const DATED_SITE = `${DASH}::queueManualRainbowIntentPrepared::call:awaitLiveRevision`;
const DATED = Object.freeze({ removeIn: 'W-HUNT-a', exceptionId: 'I-59', deadline: '2027-01-31', extendedBy: '11/28 中控 lean' });
const allowlist = () => {
  const list = realAllowlist(), rows = list.entries.filter(row => row.site === DATED_SITE);
  assert.equal(rows.length, 1, 'exactly one row to date');
  Object.assign(rows[0], DATED);
  return list;
};
test('I-59: the retired wait is gone from the handler, and so is its row', () => {
  assert.doesNotMatch(read('../ops/ro-stack/dashboard.mjs'), /awaitLiveRevision\(charId, current\.revision\)/);
  assert.ok(realAllowlist().entries.every(row => !(row.site === DATED_SITE && row.at.startsWith('(charId,current.revision)'))));
});
test('I-59: the real tree is clean up to and including the deadline day', () => {
  assert.ok(guard);
  const analysis = analyze(tree());
  assert.deepEqual(clean(checkWith(analysis, allowlist(), { today: '2027-01-31' })), NONE);
});
test('I-59: the day after the (11/28 extended) deadline the guard is red by itself, with exactly the expired exception', () => {
  assert.ok(guard);
  const analysis = analyze(tree());
  const outcome = checkWith(analysis, allowlist(), { today: '2027-02-01' });
  assert.deepEqual(outcome.expired.map(row => [row.site, row.exceptionId, row.deadline]), [[DATED_SITE, 'I-59', '2027-01-31']]);
  assert.deepEqual(clean({ ...outcome, expired: [] }), NONE, 'nothing else changes');
});
const DATED_CLI = ['--import', `data:text/javascript,${encodeURIComponent(`import fs from 'node:fs'; import { syncBuiltinESMExports } from 'node:module';
const real = fs.readFileSync;
fs.readFileSync = (path, ...rest) => { const text = real(path, ...rest); if (!String(path).replaceAll('\\\\', '/').endsWith('scripts/handler-native-wait-allowlist.json')) return text;
  const list = JSON.parse(text); Object.assign(list.entries.find(row => row.site === ${JSON.stringify(DATED_SITE)}), ${JSON.stringify(DATED)}); return JSON.stringify(list); };
syncBuiltinESMExports();`)}`];
test('I-59: the CLI exits 1 after the deadline and names the exception; it exits 0 before', () => {
  assert.ok(guard);
  const late = spawnSync(process.execPath, ['--max-old-space-size=2048', ...DATED_CLI, script, '--today', '2027-02-01'], { cwd: root, encoding: 'utf8' });
  assert.equal(late.status, 1, late.stdout + late.stderr);
  assert.match(late.stderr, /EXPIRED exception I-59 .*2027-01-31/);
  const early = spawnSync(process.execPath, ['--max-old-space-size=2048', ...DATED_CLI, script, '--today', '2027-01-31'], { cwd: root, encoding: 'utf8' });
  assert.equal(early.status, 0, early.stdout + early.stderr);
});
test('I-59: a W-HUNT-a row needs an I number and a deadline; any deadline must be a date', () => {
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
// W-HUNT-a removes the wait and its row in the same PR. The guard accepts exactly that: against a base that still has the row, a list
// without it is not "loosened" (it shrank), and the tree without the wait is not "stale". Keeping the row after the wait is gone is stale.
const I59_CALL = /\n[^\n]*queueManualRainbowIntentPrepared::call:awaitLiveRevision[^\n]*/;
test('I-59: W-HUNT-a can remove the wait and the row together; the guard stays green and the shrink check passes', () => {
  assert.ok(guard);
  const base = allowlist();
  const files = tree().map(file => file.path === DASH ? { ...file, text: file.text.replace(I59_CALL, '\n') } : file);
  assert.notEqual(files.find(file => file.path === DASH).text, tree().find(file => file.path === DASH).text, 'the wait call was cut');
  const without = { ...base, entries: base.entries.filter(row => row.exceptionId !== 'I-59') };
  assert.deepEqual(clean(checkWith(analyze(files), without, { base, today: '2026-10-20' })), NONE);
  assert.deepEqual(checkWith(analyze(files), base, { base, today: '2026-10-20' }).stale.map(row => row.exceptionId), ['I-59'], 'the row left behind is stale');
});
test('I-59: re-pointing the row at another batch is a loosening (so the batch has to be right in this PR)', () => {
  assert.ok(guard);
  const base = allowlist();
  const moved = structuredClone(base);
  moved.entries.find(row => row.exceptionId === 'I-59').removeIn = 'P-ASYNC-4';
  assert.equal(checkWith(analyze(tree()), moved, { base, today: '2026-10-20' }).loosened.length, 1);
});
test('I-59: the clock can only be moved forward from the command line, and CI never passes it', () => {
  assert.ok(guard);
  const date = value => value.match(/dated exceptions checked on (\d{4}-\d{2}-\d{2})/)?.[1];
  // Freeze only the test process clock: two AST scans can straddle Taiwan midnight. The real CLI gate is unchanged.
  for (const [instant, real] of [['2026-10-20T15:59:59.999Z', '2026-10-20'], ['2026-10-20T16:00:00.000Z', '2026-10-21']]) {
    const epoch = Date.parse(instant);
    assert.equal(guard.taiwanToday(epoch), real, instant);
    const run = args => spawnSync(process.execPath, ['--max-old-space-size=2048', '--import',
      `data:text/javascript,${encodeURIComponent(`Date.now = () => ${epoch};`)}`, script, ...args], { cwd: root, encoding: 'utf8' });
    const back = run(['--today', '2020-01-01']);
    assert.equal(back.status, 0, back.stdout + back.stderr);
    assert.equal(date(back.stdout), real, 'an earlier --today cannot relax the guard: ' + back.stdout + back.stderr);
    const none = run([]);
    assert.equal(none.status, 0, none.stdout + none.stderr);
    assert.equal(date(none.stdout), real, 'no flag: the real Taiwan date');
    const bad = run(['--today', 'tomorrow']);
    assert.equal(bad.status, 2, bad.stdout + bad.stderr);
  }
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
// G8L-211 P-ASYNC-Q merge: the stat queue is no longer handed a wait (P-STAT removed), so its injection row is gone and must stay gone.
test('holder injection: the real tree has no row for createCommandResultPush and still has the two function-valued injections', () => {
  assert.ok(guard);
  const sites = analyze(tree()).sites.map(site => site.site);
  assert.ok(!sites.some(site => /createCommandResultPush/.test(site)), sites.filter(site => /createCommandResultPush/.test(site)).join('\n'));
  for (const injected of ['createAdminRescueRoute#0', 'createCrSupplyConfigTestRoute#0'])
    assert.ok(sites.some(site => site.endsWith(`pass:${injected}`)), injected);
  assert.ok(!sites.some(site => /createServerAgentStatQueue/.test(site)), sites.filter(site => /createServerAgentStatQueue/.test(site)).join('\n'));
});

// ---- 11/28 control lean: the one extension card that may move a dated exception against a base that still has the old row ----
test('I-59 control extension: against the old base only the 11/28 card (deadline <= 2027-01-31) may change deadline/why; anything else is loosened', () => {
  const analysis = analyze(tree());
  const row = allowlist().entries.find(entry => entry.exceptionId === 'I-59');
  const oldBase = { ...allowlist(), entries: allowlist().entries.map(entry => entry === row || entry.exceptionId === 'I-59'
    ? { ...entry, deadline: '2026-11-17', extendedBy: 'D62', why: `${entry.why} (old)` } : entry) };
  assert.deepEqual(clean(checkWith(analysis, allowlist(), { base: oldBase, today: '2026-11-28' })), NONE, 'the real extension passes');
  const edit = patch => ({ ...allowlist(), entries: allowlist().entries.map(entry => entry.exceptionId === 'I-59' ? { ...entry, ...patch } : entry) });
  for (const patch of [{ extendedBy: 'D99' }, { deadline: '2027-02-01' }, { extendedBy: undefined }])
    assert.deepEqual(checkWith(analysis, edit(patch), { base: oldBase, today: '2026-11-28' }).loosened.map(entry => entry.exceptionId), ['I-59'], JSON.stringify(patch));
});
