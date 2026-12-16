// G8L-211 P-GUARD pins: KNOWN_GAPS (until only earlier, a gap leaves only through FIXED_GAPS with the test that proves it,
// each has an owner), LIMITS (only down), the registry rules (only grow) and the runtime exceptions / allow / residual /
// leaveEvents (only shrink) are compared with origin/main's copy (`git show origin/main:<file>`; CI fetches main first).
// Until this PR is on main, main has no such files and the snapshot this guard shipped with is the base.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { mainBaselineSha } from './lib/main-baseline.mjs';
import { FIXED_GAPS, KNOWN_GAPS, LIMITS, comparePins, gapsFromSource, limitsFromSource } from './check-flow-registry.mjs';
import { compareAllowlists } from './check-no-state-polling.mjs';
import * as pollAllow from './no-polling-allowlist.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const GUARD = 'scripts/check-flow-registry.mjs';
const REGISTRY = 'docs/g211/flow-registry.json';
const read = (rel) => readFileSync(join(REPO, rel), 'utf8');
// the copy on the main commit this checkout was merged with (merge-base, see lib/main-baseline.mjs); null when main does not have the file yet.
// A baseline that cannot be resolved fails (no silent skip).
function onMain(rel) {
  const base = mainBaselineSha(REPO);
  try { return execFileSync('git', ['-C', REPO, 'show', `${base}:${rel}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }); }
  catch (error) {
    const msg = String(error.stderr ?? error.message);
    if (/exists on disk, but not in|does not exist in|path '.*' does not exist/.test(msg)) return null;
    throw new Error(`main baseline ${base} is not readable (git fetch origin main first; ci.yml does): ${msg.trim()}`);
  }
}
// The snapshot this guard shipped with (round 3, 2026-10-18): the base while main has no copy.
const AT_INTRODUCTION = Object.freeze({
  gaps: { known: [{ id: 'GAP-1', until: '2026-11-30' }, { id: 'GAP-2', until: '2026-11-30' }, { id: 'GAP-3', until: '2026-11-30' }, { id: 'GAP-4', until: '2026-11-30' }], fixed: [] },
  limits: { untriagedMax: 328, allowMax: 0, flowsWithoutEntriesMax: 79 },
  // the lists are written out here, so editing the registry never moves the base
  registry: {
  rules: {
    networkPrimitives: ['fetch', 'sendBeacon', 'EventSourceImpl', 'StateEventSource', 'EventSource', 'WebSocket', 'XMLHttpRequest'],
    wrappers: ['api', 'request', 'post', 'stateFetch', 'serviceRequest', 'requestJson'],
    loaders: ['refresh', 'refreshOnce', 'refreshState', 'loadState', 'pollState', 'loadGameEntryLeanState'],
    clientTimers: ['setInterval', 'setTimeout', 'requestAnimationFrame', 'requestIdleCallback'],
    memberTimers: ['AbortSignal.timeout', 'scheduler.postTask', 'scheduler.wait'],
    serverTimers: ['setInterval', 'setTimeout', 'setImmediate'],
    timerModules: ['timers', 'node:timers', 'timers/promises', 'node:timers/promises'],
    globalObjects: ['window', 'globalThis', 'self', 'top', 'parent', 'frames'],
    lifecycleEvents: ['focus', 'visibilitychange', 'pageshow', 'pagehide', 'online', 'offline', 'storage', 'message', 'messageerror', 'popstate', 'hashchange'],
    globalOnlyEvents: ['blur', 'focusin', 'focusout', 'resume', 'freeze'],
    triggerConstructors: ['IntersectionObserver', 'MutationObserver', 'ResizeObserver', 'PerformanceObserver', 'ReportingObserver', 'BroadcastChannel', 'MessageChannel', 'Worker', 'SharedWorker'],
    dynamicCode: ['eval', 'Function'],
  },
  runtime: {
    idleSeconds: 120,
    leaveEvents: ['pagehide', 'pageshow', 'offline'],
    exceptions: ['heartbeat', 'login-health', 'safety-net', 'native-wake-floor', 'entry-read', 'user-action', 'ui-timer'].map((id) => ({ id })),
    allow: [{ id: 'state-sse-safety-net', match: { origin: 'server-timer', file: 'ops/ro-stack/state-sse.mjs' }, perSecond: 0.2 }],
    residual: [{ id: 'R-1', match: { endpoint: 'GET /api/state-stream', event: 'visibilitychange' }, until: '2026-11-30' }],
  },
  },
});
// PK-G 12/16: the GAP-1～4 proofs live in the runtime probe, the internal-loopback run, the poll guard's server section and TT A4.
const testTitles = () => [...['scripts/test-check-flow-registry.mjs', 'scripts/test-g211-flow-bypass-corpus.mjs', 'scripts/test-g211-runtime-probe.mjs',
  'scripts/test-g211-internal-loopback.mjs', 'scripts/test-check-no-state-polling-ext.mjs', 'scripts/test-g211-tt-commands.mjs'].map(read).join('\n').matchAll(/\btest\(\s*(['"`])((?:(?!\1).)+)\1/g)].map((m) => m[2]);
const current = () => ({ gaps: gapsFromSource(read(GUARD)), limits: limitsFromSource(read(GUARD)), registry: JSON.parse(read(REGISTRY)) });

test('the committed guard and registry only tighten against origin/main (or the shipped snapshot while main has none)', () => {
  const mainGuard = onMain(GUARD); const mainRegistry = onMain(REGISTRY);
  const base = {
    gaps: mainGuard ? gapsFromSource(mainGuard) : AT_INTRODUCTION.gaps,
    limits: mainGuard ? limitsFromSource(mainGuard) : AT_INTRODUCTION.limits,
    registry: mainRegistry ? JSON.parse(mainRegistry) : AT_INTRODUCTION.registry,
  };
  assert.deepEqual(comparePins(base, current(), { testTitles: testTitles() }), []);
  // the snapshot is a floor too (a main copy that was weakened before this test existed does not reset it)
  assert.deepEqual(comparePins(AT_INTRODUCTION, current(), { testTitles: testTitles() }), []);
});

test('gapsFromSource reads the exported lists: every known gap has until and owner, matching the module', () => {
  const parsed = gapsFromSource(read(GUARD));
  assert.deepEqual(parsed.known.map((g) => [g.id, g.until, g.owner]), KNOWN_GAPS.map((g) => [g.id, g.until, g.owner]));
  assert.deepEqual(parsed.fixed.map((g) => g.id), FIXED_GAPS.map((g) => g.id));
  for (const g of KNOWN_GAPS) { assert.match(g.until, /^\d{4}-\d{2}-\d{2}$/, g.id); assert.ok(String(g.owner).trim(), g.id); }
  assert.deepEqual(limitsFromSource(read(GUARD)), { ...LIMITS });
});

test('docs/g211/flow-registry.md and KNOWN_GAPS list the same gap ids, both ways', () => {
  const doc = read('docs/g211/flow-registry.md');
  const section = doc.slice(doc.indexOf('## 已知缺口'), doc.indexOf('\n## ', doc.indexOf('## 已知缺口') + 3));
  const inDoc = new Set([...section.matchAll(/\bGAP-\d+\b/g)].map((m) => m[0]));
  const inCode = new Set([...KNOWN_GAPS, ...FIXED_GAPS].map((g) => g.id));
  assert.deepEqual([...inDoc].sort(), [...inCode].sort());
  for (const g of KNOWN_GAPS) assert.ok(section.includes(g.until), `${g.id} until ${g.until} not in the doc`);
});

test('every way of loosening a pin is caught', () => {
  const now = current(); const titles = testTitles();
  // PK-G 12/16: the real KNOWN_GAPS is empty; the gap cases run on a sample known gap (the base has it too)
  if (!now.gaps.known.length) now.gaps.known.push({ id: 'GAP-9', until: '2027-01-15', owner: 'G8L-211 sample', test: null });
  // PK-W3 12/16: R-1, the last runtime residual, is gone; the residual cases run on it as a sample (the base has it too)
  if (!now.registry.runtime.residual.length) now.registry.runtime.residual.push({ id: 'R-1', match: { endpoint: 'GET /api/state-stream', event: 'visibilitychange' }, until: '2027-01-15', owner: 'G8L-211 sample', reason: 'r' });
  const clone = () => JSON.parse(JSON.stringify(now));
  const cases = [
    ['until later', (n) => { n.gaps.known[0].until = '2099-12-31'; }, 'PIN_GAP_UNTIL_LATER'],
    ['deferred gap past the J-D date', (n) => { n.gaps.known[0].until = '2027-02-01'; }, 'PIN_GAP_UNTIL_LATER'],
    ['owner removed', (n) => { n.gaps.known[0].owner = ''; }, 'PIN_GAP_OWNER'],
    ['gap deleted', (n) => { n.gaps.known.shift(); }, 'PIN_GAP_REMOVED'],
    ['gap moved to fixed without a real test', (n) => { n.gaps.fixed.push({ id: n.gaps.known.shift().id, test: 'no such test' }); }, 'PIN_GAP_FIXED_UNPROVEN'],
    ['limit raised', (n) => { n.limits.untriagedMax += 1; }, 'PIN_LIMIT_RAISED'],
    ['rule removed', (n) => { n.registry.rules.lifecycleEvents = n.registry.rules.lifecycleEvents.filter((e) => e !== 'online'); }, 'PIN_RULE_REMOVED'],
    ['exception added', (n) => { n.registry.runtime.exceptions.push({ id: 'new-one', rule: 'x' }); }, 'PIN_EXCEPTION_ADDED'],
    ['allow added', (n) => { n.registry.runtime.allow.push({ id: 'x', exception: 'heartbeat', match: { endpoint: 'GET /api/state' }, reason: 'r', by: 'G8L-211' }); }, 'PIN_RUNTIME_ALLOW_ADDED'],
    ['allow rate raised', (n) => { n.registry.runtime.allow[0].perSecond = 1; }, 'PIN_RUNTIME_ALLOW_WIDENED'],
    ['allow match widened', (n) => { n.registry.runtime.allow[0].match = { origin: 'server-timer' }; }, 'PIN_RUNTIME_ALLOW_WIDENED'],
    ['residual added', (n) => { n.registry.runtime.residual.push({ id: 'R-9', match: { endpoint: 'GET /api/state' }, until: '2026-11-01', owner: 'o', reason: 'r' }); }, 'PIN_RESIDUAL_ADDED'],
    ['residual until later', (n) => { n.registry.runtime.residual[0].until = '2027-02-01'; }, 'PIN_RESIDUAL_WIDENED'],
    ['leave event added', (n) => { n.registry.runtime.leaveEvents.push('visibilitychange'); }, 'PIN_LEAVE_EVENT_ADDED'],
    ['idle window shortened', (n) => { n.registry.runtime.idleSeconds = 30; }, 'PIN_IDLE_SHORTER'],
  ];
  for (const [name, edit, code] of cases) {
    const n = clone(); edit(n);
    assert.ok(comparePins(now, n, { testTitles: titles }).some((p) => p.startsWith(code)), `${name} not caught`);
  }
  const fixedOk = clone(); fixedOk.gaps.fixed.push({ id: fixedOk.gaps.known.shift().id, test: titles[0] });
  assert.deepEqual(comparePins(now, fixedOk, { testTitles: titles }), [], 'a gap moved to FIXED_GAPS with a real test title is fine');
  // 12/15 中控裁：GAP-1～4 與 R-1 可延到 2027-01-31（併 J-D 收尾），別的規則不放寬
  const deferred = clone(); for (const g of deferred.gaps.known) g.until = '2027-01-31'; deferred.registry.runtime.residual[0].until = '2027-01-31';
  assert.deepEqual(comparePins(AT_INTRODUCTION, deferred, { testTitles: titles }), [], 'the five J-D items may move to 2027-01-31');
  const stillTight = clone(); stillTight.registry.runtime.residual[0].match = { endpoint: 'GET /api/x' }; stillTight.registry.runtime.residual[0].until = '2027-01-31';
  assert.ok(comparePins(AT_INTRODUCTION, stillTight, { testTitles: titles }).some((p) => p.startsWith('PIN_RESIDUAL_WIDENED')), 'a wider match is still caught');
  const tighter = clone(); tighter.gaps.known[0].until = '2026-11-01'; tighter.registry.runtime.exceptions.pop(); tighter.limits.untriagedMax -= 1;
  assert.deepEqual(comparePins(now, tighter, { testTitles: titles }), [], 'tightening is always allowed');
});

// PK-G 12/16: the poll allowlists (server, Native, TT A4 legacy) only shrink against main: no new key, no larger n, no later until,
// a ①② leaves its class only with fixedBy = its package, no new keep. Until main has the file, this PR's copy is the base.
test('the poll allowlists (scripts/no-polling-allowlist.mjs) only tighten against origin/main', async () => {
  const mainText = onMain('scripts/no-polling-allowlist.mjs');
  const base = mainText ? await import(`data:text/javascript,${encodeURIComponent(mainText)}`) : pollAllow;
  for (const list of ['SERVER_POLL_ALLOWLIST', 'NATIVE_POLL_ALLOWLIST', 'A4_LEGACY_ALLOWLIST']) {
    assert.ok(Array.isArray(pollAllow[list]), list);
    assert.deepEqual(compareAllowlists(base[list] ?? [], pollAllow[list]), [], list);
  }
});
