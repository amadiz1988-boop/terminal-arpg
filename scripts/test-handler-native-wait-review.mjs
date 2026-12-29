// G8L-211 PR276 fix4: independent static review gaps (fix4/static-review.md G1-G5, P1, P2, S2, S3) as small concrete
// fixtures. Every test that targets a gap states the input and the row it must produce (or must not produce) and is
// paired with plain / background / unaffected controls that hold before and after the fix. Offline: in-memory trees
// (the fixture builder of the static suite, imported with ?fixtures-only so that suite is not registered twice) and the
// real, unmodified permit context module. No Dashboard, SQL, Native or runtime.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { fixture } from './test-check-no-handler-native-wait.mjs?fixtures-only';
import * as guard from './check-no-handler-native-wait.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const allowlist = () => JSON.parse(readFileSync(new URL('./handler-native-wait-allowlist.json', import.meta.url), 'utf8'));
const SERVER = 'ops/ro-stack/fixture-server.mjs';
const S = `${SERVER}::`;
const identities = files => guard.check(guard.analyze(files, { root }), { entries: [] }).unexpected.map(({ site, at }) => ({ site, at }));
const sitesOf = files => identities(files).map(row => row.site);
// Every expected entry (exact site string or RegExp) must be one of the rows; the failure names the rows that exist.
const missesFor = (label, files, expected) => {
  const sites = sitesOf(files);
  return expected.filter(want => !sites.some(site => (typeof want === 'string' ? site === want : want.test(site))))
    .map(want => `${label}: no row ${want} in [${sites.join(' | ')}]`);
};
const noRows = cases => cases.map(([label, spec]) => [label, sitesOf(fixture(spec))]).filter(([, sites]) => sites.length);

// ---- G1: a wait injected through two factory layers ----
// `createServer(makeServer(W))` where makeServer(w) returns makeHandler(w) and makeHandler(w) returns the handler that
// calls w. The call w(...) is bare-parameter plumbing, so the one row is the originating injection at the top level:
//   fixture-server.mjs::(top)::pass:makeServer#0   (exactly this one row; at = '')
const FACTORIES = [
  'function makeHandler(w) { return async (req, res) => { await w({}, 1, 2, "c"); res.end(); }; }',
  'function makeServer(w) { return makeHandler(w); }',
  'function makeApp(w) { return makeServer(w); }',
].join('\n');
test('G1: a wait injected through nested handler factories is the injection row at the top level', () => {
  const cases = [
    ['two layers', 'createServer(makeServer(waitForCommandResult));', `${S}(top)::pass:makeServer#0`],
    ['three layers', 'createServer(makeApp(waitForCommandResult));', `${S}(top)::pass:makeApp#0`],
  ];
  const wrong = [];
  for (const [label, register, row] of cases) {
    const sites = sitesOf(fixture({ top: FACTORIES, register }));
    if (sites.length !== 1 || sites[0] !== row) wrong.push(`${label}: want exactly [${row}], got [${sites.join(' | ')}]`);
  }
  assert.deepEqual(wrong, []);
});
test('G1 controls: one factory layer is a row; plain injection and a background-only factory call are no row', () => {
  const misses = missesFor('one layer', fixture({ top: FACTORIES, register: 'createServer(makeHandler(waitForCommandResult));' }),
    [`${S}(top)::pass:makeHandler#0`]);
  assert.deepEqual(misses, []);
  assert.deepEqual(noRows([
    ['plain through two layers', { top: FACTORIES, register: 'createServer(makeServer(plain));' }],
    ['plain through three layers', { top: FACTORIES, register: 'createServer(makeApp(plain));' }],
    ['wait injected into a factory whose handler is never registered', { top: `${FACTORIES}\nconst background = makeServer(waitForCommandResult);` }],
  ]), []);
});

// ---- G2: parameter reassignment and defaults are not plumbing ----
// invoke(cb) { cb = waitForCommandResult; return cb(...) }, handler: await invoke(plain)
//   -> rows  fixture-server.mjs::handle::call:invoke  and  fixture-server.mjs::invoke::call:cb
// same through `let f = cb; f = waitForCommandResult; f()` -> handle::call:invoke and invoke::call:f
// viaDefault(id, w = waitForCommandResult) { return relay(w) }, handler: await viaDefault("c")
//   -> row handle::call:viaDefault, and at least one row in the viaDefault scope (the default's injection or the call)
const RELAY = 'function relay(cb) { return cb({}, 1, 2, "c"); }';
test('G2: a parameter that is reassigned to a wait, or defaults to one, is not callback plumbing', () => {
  const misses = [
    ...missesFor('param reassigned', fixture({ top: 'async function invoke(cb) { cb = waitForCommandResult; return cb({}, 1, 2, "c"); }', body: '  await invoke(plain);' }),
      [`${S}handle::call:invoke`, `${S}invoke::call:cb`]),
    ...missesFor('alias of param reassigned', fixture({ top: 'async function invoke(cb) { let f = cb; f = waitForCommandResult; return f({}, 1, 2, "c"); }', body: '  await invoke(plain);' }),
      [`${S}handle::call:invoke`, `${S}invoke::call:f`]),
    ...missesFor('default forwarded', fixture({ top: `${RELAY}\nasync function viaDefault(id, w = waitForCommandResult) { return relay(w); }`, body: '  await viaDefault("c");' }),
      [`${S}handle::call:viaDefault`, /fixture-server\.mjs::viaDefault::(?:pass|call):/]),
    ...missesFor('default called directly (already covered by the static suite)', fixture({ top: 'async function viaDefault(id, w = waitForCommandResult) { return w({}, 1, 2, id); }', body: '  await viaDefault("c");' }),
      [`${S}handle::call:viaDefault`, `${S}viaDefault::call:w`]),
  ];
  assert.deepEqual(misses, []);
});
test('G2 controls: reassigned or defaulted to something plain, and untouched bare plumbing, are no row', () => {
  assert.deepEqual(noRows([
    ['param reassigned to plain', { top: 'async function invoke(cb) { cb = plain; return cb(); }', body: '  await invoke(plain);' }],
    ['alias reassigned to plain', { top: 'async function invoke(cb) { let f = cb; f = plain; return f(); }', body: '  await invoke(plain);' }],
    ['default is plain, forwarded', { top: `${RELAY}\nasync function viaDefault(id, w = plain) { return relay(w); }`, body: '  await viaDefault("c");' }],
    ['untouched parameter, background wait injected elsewhere', { top: 'function invoke(cb) { return cb(); }\nasync function background() { return invoke(waitForCommandResult); }', body: '  await invoke(plain);' }],
  ]), []);
});

// ---- G3: bind pre-arguments reach the bound function's parameters ----
// run(cb) { return cb(...) }; const bound = run.bind(null, waitForCommandResult); handler: await bound()
//   in the handler:    one row in handle::  matching pass:run.bind#1 or call:bound
//   at module level:   fixture-server.mjs::handle::call:bound
const RUN = 'function run(cb) { return cb({}, 1, 2, "c"); }';
test('G3: a wait pre-bound with bind reaches the parameter of the bound function', () => {
  const misses = [
    ...missesFor('bind inside the handler', fixture({ top: RUN, body: '  const bound = run.bind(null, waitForCommandResult);\n  await bound();' }),
      [/fixture-server\.mjs::handle::(?:pass:run\.bind#1|call:bound)$/]),
    ...missesFor('bind at module level', fixture({ top: `${RUN}\nconst bound = run.bind(null, waitForCommandResult);`, body: '  await bound();' }),
      [`${S}handle::call:bound`]),
  ];
  assert.deepEqual(misses, []);
});
test('G3 controls: a plain pre-bound argument is no row; binding the wait itself and a late bound argument still are', () => {
  assert.deepEqual(noRows([
    ['plain pre-bound inside the handler', { top: RUN, body: '  const bound = run.bind(null, plain);\n  await bound();' }],
    ['plain pre-bound at module level', { top: `${RUN}\nconst bound = run.bind(null, plain);`, body: '  await bound();' }],
  ]), []);
  assert.deepEqual([
    ...missesFor('wait itself bound', fixture({ body: '  const w = waitForCommandResult.bind(null, {});\n  await w(1, 2, "c");' }), [`${S}handle::call:w`]),
    ...missesFor('wait given at the call of a bound function', fixture({ top: RUN, body: '  const bound = run.bind(null);\n  await bound(waitForCommandResult);' }),
      [/fixture-server\.mjs::handle::(?:pass:bound#0|call:bound)$/]),
  ], []);
});

// ---- G4: constructor injection ----
// class Svc { constructor(w) { this.w = w } run() { return this.w(...) } }; handler: await new Svc(waitForCommandResult).run()
//   -> rows  fixture-server.mjs::Svc>run::call:this.w  and  handle::call:newSvc(waitForCommandResult).run
// held in a variable: const svc = new Svc(waitForCommandResult); await svc.run()  -> Svc>run::call:this.w and handle::call:svc.run
const SVC = 'class Svc { constructor(w) { this.w = w; } run() { return this.w({}, 1, 2, "c"); } }';
test('G4: a wait injected through a constructor and called through this is a row', () => {
  const misses = [
    ...missesFor('chained', fixture({ top: SVC, body: '  await new Svc(waitForCommandResult).run();' }),
      [`${S}Svc>run::call:this.w`, /fixture-server\.mjs::handle::call:newSvc\(waitForCommandResult\)\.run$/]),
    ...missesFor('instance in a variable', fixture({ top: SVC, body: '  const svc = new Svc(waitForCommandResult);\n  await svc.run();' }),
      [`${S}Svc>run::call:this.w`, `${S}handle::call:svc.run`]),
  ];
  assert.deepEqual(misses, []);
});
test('G4 controls: a plain constructor argument is no row', () => {
  assert.deepEqual(noRows([
    ['plain chained', { top: SVC, body: '  await new Svc(plain).run();' }],
    ['plain in a variable', { top: SVC, body: '  const svc = new Svc(plain);\n  await svc.run();' }],
  ]), []);
});

// ---- G5: `.call` / `.apply` / `.bind` names do not make the whole holder the callee ----
// const ops = { run: waitForCommandResult, apply: plain }; await ops.apply()  -> no row (apply is plain)
// a class instance whose own method is named apply/call and another method waits -> no row for the apply/call call
// real forms stay rows: w.call(null, ...) -> handle::call:w; ops.run.call(...) -> handle::call:ops.run;
// an own member named apply that IS the wait -> handle::call:ops (or ops.apply)
test('G5: a member named call or apply does not make its holder a wait', () => {
  const OPS = (name) => `const ops = { run: waitForCommandResult, ${name}: plain };`;
  assert.deepEqual(noRows([
    ['object member apply is plain', { top: OPS('apply'), body: '  await ops.apply();' }],
    ['object member call is plain', { top: OPS('call'), body: '  await ops.call(1);' }],
    ['class method named apply, another method waits', { top: 'class Patcher { apply(patch) { return patch; } run() { return waitForCommandResult({}, 1, 2, "c"); } }\nconst patcher = new Patcher();', body: '  patcher.apply(1);' }],
    ['class method named call, another method waits', { top: 'class Dialer { call(number) { return number; } run() { return waitForCommandResult({}, 1, 2, "c"); } }\nconst dialer = new Dialer();', body: '  dialer.call(1);' }],
  ]), []);
});
test('G5 controls: the real .call/.apply of a wait, and an own member named apply that is the wait, stay rows', () => {
  assert.deepEqual([
    ...missesFor('alias .call', fixture({ body: '  const w = waitForCommandResult;\n  await w.call(null, {}, 1, 2, "c");' }), [`${S}handle::call:w`]),
    ...missesFor('alias .apply', fixture({ body: '  const w = waitForCommandResult;\n  await w.apply(null, [{}, 1, 2, "c"]);' }), [`${S}handle::call:w`]),
    ...missesFor('member .call', fixture({ top: 'const ops = { run: waitForCommandResult };', body: '  await ops.run.call(null, {}, 1, 2, "c");' }), [`${S}handle::call:ops.run`]),
    ...missesFor('own member apply is the wait', fixture({ top: 'const ops = { apply: waitForCommandResult };', body: '  await ops.apply({}, 1, 2, "c");' }),
      [/fixture-server\.mjs::handle::call:ops(?:\.apply)?$/]),
  ], []);
});

// ---- permits: the exact context module, not a lookalike ----
const CONTEXT = 'ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';
const CONTEXT_TEXT = readFileSync(new URL(`../${CONTEXT}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const PERMIT_IMPORT = "import { withLegacyHandlerNativeWaitPermit as permit } from './persistent-agent/handler-native-wait-context.mjs';";
const withPermit = (body, top = '', register) => fixture({ top: `${PERMIT_IMPORT}\n${top}`, body, ...(register ? { register } : {}), extra: { [CONTEXT]: CONTEXT_TEXT } });
const DIRECT = [{ site: `${S}handle::call:waitForCommandResult`, at: '({},1,2,"c")' }];

// P1: the permit contract is a zero-parameter arrow whose body is one call. Anything else must not hide a wait: a wait in
// a parameter default of the callback is still the row  fixture-server.mjs::handle::call:waitForCommandResult.
test('P1: a permit callback with a parameter default cannot hide a wait', () => {
  const misses = [
    ...missesFor('default value', withPermit('  await permit("legacy-site", "legacy-at", "WCR", (x = waitForCommandResult({}, 1, 2, "c")) => 1);'),
      [`${S}handle::call:waitForCommandResult`]),
    ...missesFor('destructured default', withPermit('  await permit("legacy-site", "legacy-at", "WCR", ({ y = waitForCommandResult({}, 1, 2, "c") } = {}) => 1);'),
      [`${S}handle::call:waitForCommandResult`]),
    ...missesFor('array destructured default', withPermit('  await permit("legacy-site", "legacy-at", "WCR", ([z = waitForCommandResult({}, 1, 2, "c")] = []) => 1);'),
      [`${S}handle::call:waitForCommandResult`]),
  ];
  assert.deepEqual(misses, []);
});
test('P1 controls: the exact zero-parameter call arrow keeps the wrapped call identity; other shapes still show their wait', () => {
  assert.deepEqual(identities(withPermit('  await permit("legacy-site", "legacy-at", "WCR", () => waitForCommandResult({}, 1, 2, "c"));', '', 'createServer(handle);')), DIRECT);
  assert.deepEqual(identities(fixture({ body: '  await waitForCommandResult({}, 1, 2, "c");', register: 'createServer(handle);' })), DIRECT);
  assert.deepEqual([
    ...missesFor('parameter, call body', withPermit('  await permit("legacy-site", "legacy-at", "WCR", (x) => waitForCommandResult({}, 1, 2, "c"));'), [`${S}handle::call:waitForCommandResult`]),
    ...missesFor('block body', withPermit('  await permit("legacy-site", "legacy-at", "WCR", () => { return waitForCommandResult({}, 1, 2, "c"); });'), [`${S}handle::call:waitForCommandResult`]),
    ...missesFor('function expression', withPermit('  await permit("legacy-site", "legacy-at", "WCR", function () { return waitForCommandResult({}, 1, 2, "c"); });'), [`${S}handle::call:waitForCommandResult`]),
  ], []);
  assert.deepEqual(noRows([['permit of a plain call with a plain default', { top: `${PERMIT_IMPORT}`, body: '  await permit("s", "a", "k", (x = plain()) => 1);', extra: { [CONTEXT]: CONTEXT_TEXT } }]]), []);
});

// P2: a permit result handed on as an argument is the same value as the unwrapped call.
//   foo(permit("s","a","k",() => waitForCommandResult))  must give the rows of  foo(waitForCommandResult)
//   (fixture-server.mjs::handle::pass:foo#0, at '')
const FOO = 'function foo(cb) { return cb({}, 1, 2, "c"); }';
test('P2: a permit result passed as an argument has the same rows as the unwrapped argument', () => {
  const direct = identities(fixture({ top: FOO, body: '  await foo(waitForCommandResult);' }));
  assert.ok(direct.some(row => row.site === `${S}handle::pass:foo#0`), `unwrapped control: ${JSON.stringify(direct)}`);
  const wrapped = identities(withPermit('  await foo(permit("legacy-site", "legacy-at", "WCR", () => waitForCommandResult));', FOO));
  assert.deepEqual(wrapped, direct);
});
test('P2 controls: a plain permit result passed as an argument is no row', () => {
  assert.deepEqual(identities(fixture({ top: FOO, body: '  await foo(plain);' })), []);
  assert.deepEqual(identities(withPermit('  await foo(permit("legacy-site", "legacy-at", "WCR", () => plain));', FOO)), []);
});

// ---- S2: the one-time position migration is pinned by the base; the current list cannot drop its own format ----
// Row: handle::call:waitForCommandResult at '({},1,2,"c")', batch P-ASYNC-6.
//   base declares positionFormat + the row changes `at`            -> loosened = 1
//   base without positionFormat (the one-time migration) + new at  -> loosened = 0
//   current list without (or with another) positionFormat          -> invalid or loosened >= 1 for any base
const ROW = { site: `${S}handle::call:waitForCommandResult`, at: '({},1,2,"c")', removeIn: 'P-ASYNC-6', why: 'legacy wait' };
const MOVED = { ...ROW, at: '({},1,2,"d")' };
const analysisOf = row => ({ sites: [{ site: row.site, at: row.at }], missingSeeds: [] });
// positionFormat: omitted -> the current format; null -> the field is deleted; any other text -> that text.
const listOf = (row, positionFormat = guard.POSITION_FORMAT) => ({ ...(positionFormat === null ? {} : { positionFormat }), entries: [row] });
const baseOf = (row, positionFormat) => ({ ...(positionFormat === undefined ? {} : { positionFormat }), entries: [row] });
const problems = outcome => outcome.invalid.length + outcome.loosened.length;
test('S2: once the base declares the position format, changing `at` is loosening', () => {
  const base = baseOf(ROW, guard.POSITION_FORMAT);
  const moved = guard.check(analysisOf(MOVED), listOf(MOVED), { base });
  assert.equal(moved.loosened.length, 1, JSON.stringify(moved.loosened));
  assert.deepEqual([moved.unexpected.length, moved.stale.length, moved.invalid.length], [0, 0, 0]);
  const same = guard.check(analysisOf(ROW), listOf(ROW), { base });
  assert.deepEqual([same.unexpected.length, same.stale.length, same.invalid.length, same.loosened.length], [0, 0, 0, 0]);
});
test('S2 control: a base without the format allows the one-time `at` migration, never a site or batch change', () => {
  const legacyBase = baseOf(ROW, undefined);
  assert.equal(guard.check(analysisOf(MOVED), listOf(MOVED), { base: legacyBase }).loosened.length, 0);
  assert.equal(guard.check(analysisOf(ROW), listOf({ ...ROW, removeIn: 'P-STAT' }), { base: legacyBase }).loosened.length, 1);
});
test('S2: the current list must carry the exact position format, whatever the base says', () => {
  assert.equal(guard.POSITION_FORMAT, 'arguments-branch-rank-v1');
  assert.equal(allowlist().positionFormat, guard.POSITION_FORMAT, 'the committed allowlist declares the format');
  const bases = [['no base', null], ['legacy base', baseOf(ROW, undefined)], ['migrated base', baseOf(ROW, guard.POSITION_FORMAT)]];
  const accepted = [], rejected = [];
  for (const [label, base] of bases) {
    const options = base ? { base } : {};
    if (problems(guard.check(analysisOf(ROW), listOf(ROW, guard.POSITION_FORMAT), options))) accepted.push(`${label}: valid list rejected`);
    if (!problems(guard.check(analysisOf(ROW), listOf(ROW, null), options))) rejected.push(`${label}: format deleted but accepted`);
    if (!problems(guard.check(analysisOf(ROW), listOf(ROW, 'other-format'), options))) rejected.push(`${label}: wrong format accepted`);
  }
  assert.deepEqual([...accepted, ...rejected], []);
});

// ---- S3: the migrated positions of the original rows are fixed ----
// The metadata (site/removeIn/why) of the original 54 rows is pinned by the static suite. Here only the position text is
// pinned, keyed by the site: sha256(JSON.stringify([site, at])) for the 53 rows that remain. A row may be deleted, never
// re-pointed at another call of the same text. Regenerate only with the reviewer's approval of the changed position.
// 2026-10-20 sync with main (W2 897a5f4f4): 8 pins were replaced by the same call's new argument text / branch path (W2 changed the code
// around it: commandId ?? requestId arguments, `{ requestId }`, a try around ensureIdleFarmSupplyPolicy, the settleStop loop condition,
// readOwnershipCommand), and 1 pin was added for the approved dated exception I-59 (queueManualRainbowIntentPrepared awaitLiveRevision
// `(charId,current.revision)`, W-HUNT-a, deadline 2026-11-17 per D62 / 11/05 D8). Moves are listed in sync-main/REPORT.md.
const MIGRATED_POSITION_PINS = Object.freeze([
  '04c651046d46b6c03548ab252319596c76d5fab16830cdb1e2d4ab3859191dee',
  '0ac49b30b63f5d99b4fcfd77ee0ed9acf73fd1f04827957b3c9114ed93e3d7b6',
  '0c26e8abe694a6b7d46b4599804362eaec5d7115901475815925fca13e51c823',
  '0c41dd0bb1bf4d729af3ad35d00058c8e04e5668280d92ca62d1bdadd9298f79',
  '1117b4d8e961d41ed37cd20116dfccab1c063b0b7b544f5f0fdd72a6d83a9102',
  '167d8f94bad0e4fee96e20ad8d6307452316288f93f11111578b438e192c50ea',
  '185f227aa9cc916cff64dac3e65e990a3cd00d92ffd94f871e952af00633dcf3',
  '19276f9c151d667b747285abc2fee3b3d6dbeb10d822d19a26bab204378175f6',
  '1ccc166929bf2c21d2bfe424a1ed188006296bdc3991781b94ecb3576a1db23c',
  '2010f0c2ecaf316825e7232c457a829ebc59c5111e4d3669f50b448992b8593e',
  '2c3c8b43a41406a99cfb3984b3c3072fdb27132d157563d048f8506fd94b0202',
  '3134f124d7c6805c38090ecba8716e6207b8d023c60ee39b10a7cf2a8e223ee1',
  '315dad8a856fc0bb199d2e958c329e963cd4cba39a64bdbf8894f9a028cbd3cf',
  '371c451fd8a14483b1ff145470e603ed33d93ed2336d43cff8f33c28453b03cb',
  '3a6433b060e85a9b31c465deb2425ee22fbcc1c2ccb445431ff47d237d67f060',
  '3d383e74f23a5c3472d7ca1d7ed4c04cde3592e515b14d8de21579ff74d657fd',
  '4078beaf4e63bd4f809888d46a48aff3c41c2c8cf5390145515b226469a70841',
  '476f6219d50a7df525167d15b6ef5ea452b2e85da9c716802fee069365394b17',
  '49a9abc9c35361d73574af3f2ce4d7b30ab0966a27b7fb6f5edc4fefb876a91f',
  '579cceccfaf3da5e76578bec0801b22dadb1a070f7ea8a9e55da009543551d3a',
  '5c4149de529bd6ac51deb18a1d5ff7c5092342e5eff0f2b3447b25751a6d3509',
  '6679c30d2276fba614e8eb54a043a512d286b7f745207195e7a6951f6531ce98',
  '6b2ffcb87e21b41407ccee0acf5c5d9bfb6de7fa08641194df7f657acecd41a3',
  '7702e3a86fa9470d73cc76283081de6bc8b5bcaedea2f58af7a1bfa71d6e6987',
  '77c69f11d3b5cc223426a092fb07f26bfaa72107c5c4c13990716497d66f270a',
  '78ffbd953cc1017b1ec3881a4cbecb6fc502f304e7d2bd15de010d472af26328',
  '7c52ac60ca75379248c83da17c81fc837bce850ac3fbe3cc58f8608f776c3cd2',
  '7d8575e142c287dccdd225c4543496a7673814e22075934d414c405103d8b489',
  '81bb7b1702dee99cc21fe4dbfe9bc6abf59ab66d457f11d94d263933f4d71100',
  '84f28919a2d36d92b89a5005a658ba0e2d7619eab9ff2bfba4f384bc036e9543',
  '892c70e90d3e513969f2e9a2ee70e07fb35a2c0dbafa8847e5c6380a1659779b',
  '893913df6940cae4761f74ad0d04e128c801e29f0e523191b98bf15b87707d34',
  '8d53fdd3a01552c1afbf4238b83e2edfd724e289829c1f3c2a34f3f8067f4ab5',
  '8e36ade9752ac0e2301fee2685873dec756782dea7483dda80d552917cceca5d',
  '9aa4b4e6285eddfb25998d75ab59960d788e2a3b82c017746dadac569f65e1ef',
  'b3c1881c62b36fd3b824d63bfdb242f75c3ac0cd63e9e0cd8c1d2c03b56bbb2d',
  'b9129d7fe79ee7bf7e7526146715c5c57e3442c3aa9b82909fe35a0203b1cbb5',
  'b93ee6b9a01282d59cc02e2ef511292e6fb6cf49f78bf223d1646f850194d778',
  'ba53ade6c6b0b83174d387380acdd4100ca707bbfa31e5de71837d319aa3e82b',
  'bc529339f3b94803f8220b87091027a2aa8429dd1b9ce511ba40b9d2353b06f0',
  'c306377ab831e77fcfa44cdeedd0696dc919cd7e462df985e7c6895329859392',
  'c5a6864950350e4277f3e4f1309eed3d8a0a65e8eedcc84eaf3a0d48f2a99079',
  'cdb31ab576f706e1a3441533c2a76743688af4dcb88cb3035d0bd5b952d35628',
  'd0718368929f718d08d79d281bda8c8e1ca9763065f6932c0e51f56eadaf4d73',
  'd4a6a9784b1d0c430790d9c150d60c4ea38aecfb8063b8ab7f76a4855a0dd637',
  'dce95da356e1ffa852b4a56d03cfddae3ddd58f8fc9e753e2770728e05428e6a',
  'ddd1ad1657db6e4105af06095b6399a331797351ec55e7e1cfd0d84aeaff97f2',
  'e0d2e614b48f5f00f57ccb6f5b1eeb3b052f6e12e614260b52bdf591da82b723',
  'e8685ecb59ebc0b2a1485bbd2b6ed83c9f5e2e7c369d6e128b3b849018b6c077',
  'e92955fe2cc7754134f70c09205a20454f917352126c5ebdf8df8823f7f76575',
  'ea18e26347467cb0abf0bfe9eadabc7dc0a9ef99671084911ecbca03c7dd244c',
  'f0f050d6d7e25225606e039326667c8d586cab869a055b43249780d78cc1c29b',
  'f226fc3c80e01e08ce7887aa5d1793b9f53cbaafda32dde9ed396be095c20d8d',
  'fb295d96b34afef152c5803776d2ac45693086516f3e96b287bf5ea2abf1d952',
]);
test('S3: every allowlist row keeps its pinned migrated position (delete only, never re-point)', () => {
  assert.equal(MIGRATED_POSITION_PINS.length, 54);
  assert.equal(new Set(MIGRATED_POSITION_PINS).size, 54, 'pins are distinct (site+position is one call)');
  const left = new Set(MIGRATED_POSITION_PINS);
  const foreign = [];
  for (const row of allowlist().entries) {
    const hash = createHash('sha256').update(JSON.stringify([row.site, row.at])).digest('hex');
    if (left.delete(hash)) continue;
    foreign.push(`${row.site} ${row.at}`);
  }
  assert.deepEqual(foreign, [], 'rows whose site+position is not a pinned migrated one');
});

// Which files are analysis roots: every way to write the class in code, never a sentence that starts with the word. One error
// text in a 3.6 MB browser bundle made each analysis take two minutes.
test('ROOT_TEXT: every code form of Server is a root, prose is not, and no browser bundle is analyzed as a server', () => {
  for (const code of ['new Server(handle)', 'new http.Server (handle)', 'class A extends Server {}', 'class Server extends Base {}',
    "import { Server } from 'node:http';", 'import { Server as S }', "import Server from './s.mjs';", 'x instanceof Server', 'Server instanceof Function',
    'Server in table', 'for (const Server of list)', 'Server\nstart()', 'const Server = http.Server;', 'Server?.create()', 'createServer(handle)',
    "server.on('request', handle)"]) assert.ok(guard.ROOT_TEXT.test(code), code);
  for (const prose of ['Error(`Server returned HTML page`)', '// Server only (dashboard.mjs)', "'Server Agent session started'"])
    assert.ok(!guard.ROOT_TEXT.test(prose), prose);
  assert.deepEqual(guard.loadTree(root).filter(file => file.text.length > 1_000_000 && guard.ROOT_TEXT.test(file.text)).map(file => file.path), []);
});

test('the same call written twice in one branch is two rows, told apart by rank', () => {
  const call = '  await waitForCommandResult({}, 1, 2, "c");\n';
  const rows = identities(fixture({ body: call + call })).filter(row => /call:waitForCommandResult$/.test(row.site));
  assert.equal(rows.length, 2);
  assert.equal(new Set(rows.map(row => row.at)).size, 2, rows.map(row => row.at).join(' | '));
});

test('a member stored after the object was made is what a later call reads', () => {
  assert.deepEqual(missesFor('late store', fixture({ body: '  const o = { go: plain };\n  o.go = waitForCommandResult;\n  await o.go({}, 1, 2, "c");' }),
    [`${S}handle::call:o.go`]), []);
});

// The real script on a tiny copied tree: a new wait must reach the exit code, not only the message.
test('the CLI exits 1 on a new wait and 0 without it', () => {
  const copy = mkdtempSync(join(tmpdir(), 'native-wait-cli-'));
  try {
    for (const name of ['check-no-handler-native-wait', 'handler-native-wait-graph', 'handler-native-wait-ast', 'handler-native-wait-holder', 'lib/handler-native-wait-cache', 'lib/main-baseline'])
      cpSync(join(root, `scripts/${name}.mjs`), join(copy, `scripts/${name}.mjs`));
    symlinkSync(join(root, 'node_modules'), join(copy, 'node_modules'), 'junction');
    writeFileSync(join(copy, 'package.json'), '{"type":"module"}');
    writeFileSync(join(copy, 'scripts/handler-native-wait-allowlist.json'), JSON.stringify({ positionFormat: guard.POSITION_FORMAT, entries: [] }));
    const run = body => {
      for (const { path, text } of fixture({ body })) { mkdirSync(dirname(join(copy, path)), { recursive: true }); writeFileSync(join(copy, path), text); }
      return spawnSync(process.execPath, [join(copy, 'scripts/check-no-handler-native-wait.mjs')], { cwd: copy, encoding: 'utf8' });
    };
    const red = run('  await waitForCommandResult({}, 1, 2, "c");');
    assert.equal(red.status, 1, red.stdout + red.stderr);
    assert.match(red.stderr, /NEW Native wait .*handle::call:waitForCommandResult/);
    const green = run('  plain();');
    assert.equal(green.status, 0, green.stdout + green.stderr);
  } finally { rmSync(copy, { recursive: true, force: true }); }
});
