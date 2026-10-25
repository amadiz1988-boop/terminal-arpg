// G8L-211 PR276 fix4 review regressions. Offline only: no Dashboard import,
// listeners, SQL, Native, or Production files. Coordinator runs serially with
// --max-old-space-size=2048 after the tests-only pre-FAIL checkpoint.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import {
  WEB_RUNTIME_IMPORT_PATHS, WEB_RUNTIME_SOURCE_CLASSES, cachedReader,
  isWebToolingPath, webRuntimeReleaseClass, webRuntimeReleasePaths, webRuntimeSourceClass,
} from '../ops/ro-stack/web-runtime-source-policy.mjs';
import { generateHandlerNativeWaitManifest } from './generate-handler-native-wait-manifest.mjs';

const ROOT = new URL('../', import.meta.url);
const ROOT_PATH = fileURLToPath(ROOT);
const CONTEXT = 'ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';
const MANIFEST = 'ops/ro-stack/persistent-agent/handler-native-wait-manifest.json';
const DASHBOARD = 'ops/ro-stack/dashboard.mjs';
const ASSET_CLASS = 'DASHBOARD_WEB_RUNTIME_ASSET';
const read = path => readFileSync(new URL(path, ROOT), 'utf8');
const canonicalHash = text => createHash('sha256').update(text.replaceAll('\r\n', '\n')).digest('hex');
const pinned = () => JSON.parse(read(MANIFEST));
let generated;
function currentGenerated() {
  generated ??= generateHandlerNativeWaitManifest();
  assert.equal(generated.ok, true, generated.errors.join('\n'));
  return generated.manifest;
}
function checkoutPaths() {
  // Include work-in-progress new runtime files: this tests their real boundary,
  // not a false MISSING failure solely because the coordinator has not staged them.
  const paths = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--',
    'ops/ro-stack', 'docs/ro-asset-index', 'docs/project-control/world-tree-gacha-v1-private-assets.json'], {
    cwd: ROOT_PATH, encoding: 'utf8', timeout: 15000, maxBuffer: 4 * 1024 * 1024,
  }).split('\0').filter(path => path && existsSync(new URL(path, ROOT)));
  return [...new Set(paths)].sort();
}

test('runtime guard module is an exact reviewed Web import, never tooling', () => {
  assert.ok(WEB_RUNTIME_IMPORT_PATHS.includes(CONTEXT), 'the actual Dashboard dependency must be in the fixed import list');
  assert.equal(webRuntimeReleaseClass(CONTEXT), 'DASHBOARD_WEB_IMPORT');
  assert.equal(isWebToolingPath(CONTEXT), false);
  assert.equal(webRuntimeReleaseClass(CONTEXT.replace('-context.mjs', '-context-extra.mjs')), null);
});

test('runtime JSON pin has an exact data-asset category without admitting neighboring JSON', () => {
  const category = WEB_RUNTIME_SOURCE_CLASSES[ASSET_CLASS];
  assert.ok(category, 'readFileSync JSON is not discovered by the module import closure');
  assert.deepEqual(category.paths, [MANIFEST], 'only this exact runtime asset is reviewed');
  assert.equal(category.pattern, undefined, 'no JSON wildcard may broaden the release boundary');
  assert.equal(webRuntimeSourceClass(MANIFEST), ASSET_CLASS);
  assert.equal(webRuntimeReleaseClass(MANIFEST), ASSET_CLASS);
  assert.equal(WEB_RUNTIME_IMPORT_PATHS.includes(MANIFEST), false, 'data is classified explicitly, not pretended to be an import');
  for (const path of [MANIFEST.replace('.json', '-extra.json'), MANIFEST.replace('.json', '.json.bak'),
    'ops/ro-stack/persistent-agent/other-runtime-data.json', 'ops/ro-stack/krm-source-browser-runner.mjs']) {
    assert.equal(webRuntimeReleaseClass(path), null, path);
  }
});

test('a minimal valid release includes both the imported guard and non-imported runtime JSON', () => {
  const images = new Map([
    [DASHBOARD, Buffer.from("import './persistent-agent/handler-native-wait-context.mjs';\n")],
    [CONTEXT, Buffer.from(read(CONTEXT))],
    [MANIFEST, Buffer.from(read(MANIFEST))],
  ]);
  const closure = webRuntimeReleasePaths([...images.keys()], path => {
    assert.ok(images.has(path), 'fixture has every actual relative dependency: ' + path);
    return images.get(path);
  });
  assert.deepEqual(closure, [...images.keys()].sort());
});

test('actual checkout release closure includes every runtime pin and exactly the fixed import set', () => {
  const paths = checkoutPaths();
  assert.ok(paths.includes(CONTEXT) && paths.includes(MANIFEST), 'new files must be present before checking admission');
  const closure = webRuntimeReleasePaths(paths, cachedReader(path => Buffer.from(read(path))));
  assert.ok(closure.includes(CONTEXT), 'actual Dashboard import closure contains the guard');
  assert.ok(closure.includes(MANIFEST), 'actual release contains the JSON read at guard startup');
  assert.deepEqual(closure.filter(path => !webRuntimeSourceClass(path)), [...WEB_RUNTIME_IMPORT_PATHS]);
  for (const file of pinned().files) {
    assert.ok(webRuntimeReleaseClass(file.path), 'runtime may only hash shippable source: ' + file.path);
    assert.ok(closure.includes(file.path), 'a release-only tree can verify this pin: ' + file.path);
  }
  assert.equal(closure.includes('ops/ro-stack/krm-source-browser-runner.mjs'), false, 'offline browser tooling must stay out');
});

test('committed runtime pin contains only nonempty, current, shippable source images', () => {
  const data = pinned();
  assert.equal(data.version, 1);
  assert.ok(data.files.length > 0);
  assert.equal(new Set(data.files.map(file => file.path)).size, data.files.length);
  for (const file of data.files) {
    assert.ok(file.entries.length > 0, 'zero-entry files cannot invalidate all legacy permits: ' + file.path);
    assert.ok(webRuntimeReleaseClass(file.path), 'pin must be shippable, not developer tooling: ' + file.path);
    assert.equal(file.sha256, canonicalHash(read(file.path)), 'pin must match its current actual source: ' + file.path);
  }
  assert.deepEqual(data, currentGenerated(), 'the checked-in asset must be reproducible from the offline generator');
});

test('generator pins only entry owners while still recognizing every legacy registration', () => {
  const data = currentGenerated();
  assert.deepEqual(data.files.filter(file => file.entries.length === 0).map(file => file.path), []);
  const allowlist = JSON.parse(read('scripts/handler-native-wait-allowlist.json')).entries;
  const entries = data.files.flatMap(file => file.entries);
  assert.equal(entries.length, allowlist.length + 3, 'shrinking allowlist plus precisely three internal bridges');
  // The two seed-internal bridges, and (2026-10-20 sync with main) the W2 admission hint listener: a flag for one SELECT, never awaited.
  assert.deepEqual(entries.filter(entry => !allowlist.some(row => row.site === entry.site && row.at === entry.at)).map(entry => entry.site).sort(), [
    'ops/ro-stack/dashboard.mjs::commandResultPush::call:persistentAgentResultWake.listen',
    'runtime-internal:awaitLiveRevision->PaNotifyRelay.onEvent',
    'runtime-internal:waitForCommandResult->commandResultWake.wait',
  ]);
  for (const row of allowlist) {
    assert.equal(entries.filter(entry => entry.site === row.site && entry.at === row.at).length, 1, row.site);
  }
});

test('zero-entry tooling and seed edits cannot churn global runtime authority; an owner edit does', () => {
  const data = currentGenerated();
  const zeroEntryPaths = [CONTEXT, 'ops/ro-stack/krm-source-browser-runner.mjs',
    'ops/ro-stack/pa-notify-relay.mjs', 'ops/ro-stack/persistent-agent/command-wakeup.mjs'];
  const unrelated = generateHandlerNativeWaitManifest({ files: zeroEntryPaths.map(path => ({
    path, text: read(path) + '\n// offline unrelated-source mutation\n',
  })) });
  assert.equal(unrelated.ok, true, unrelated.errors.join('\n'));
  assert.deepEqual(unrelated.manifest, data, 'no-entry files are scanned but never hashed into the production pin');
  const owner = generateHandlerNativeWaitManifest({ files: [{ path: DASHBOARD,
    text: read(DASHBOARD) + '\n// offline entry-owner mutation\n' }] });
  assert.equal(owner.ok, true, owner.errors.join('\n'));
  assert.notEqual(owner.manifest.files.find(file => file.path === DASHBOARD).sha256,
    data.files.find(file => file.path === DASHBOARD).sha256, 'entry-owner source drift still changes its hash');
});

test('unrelated owner edits and shifted coordinates leave the committed edge contract byte-identical', () => {
  const before = currentGenerated();
  const shifted = generateHandlerNativeWaitManifest({ files: [{ path: DASHBOARD,
    text: '// unrelated branch edit before all issuers\n\n' + read(DASHBOARD) + '\n// unrelated branch edit after all issuers\n' }] });
  assert.equal(shifted.ok, true, shifted.errors.join('\n'));
  assert.deepEqual(shifted.manifest, before, 'source positions and whole-owner hashes must not churn the committed contract');
});

// Tiny synthetic source authority, not a copy of the Dashboard/runtime tree.
// Its manifest is genuinely valid and the unmodified real guard must allow it
// before any stack mutation is introduced; otherwise a broken manifest could
// hide permitCallsite() entirely and make the malformed-stack test meaningless.
async function guardFixture(t) {
  const base = process.env.G211_TEST_TMP_ROOT || join(tmpdir(), 'g211-handler-native-wait-release');
  mkdirSync(base, { recursive: true });
  const root = mkdtempSync(join(base, 'fixture-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function put(path, text) {
    const target = join(root, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text, 'utf8');
    return target;
  }
  const issuer = [
    "import { withLegacyHandlerNativeWaitPermit, assertHandlerNativeWaitAllowed } from './persistent-agent/handler-native-wait-context.mjs';",
    'export function issue(callback) {',
    "  return withLegacyHandlerNativeWaitPermit('fixture-site', 'fixture-at', 'fixture-native-wait', () => { assertHandlerNativeWaitAllowed('fixture-native-wait'); return callback(); });",
    '}', '',
  ].join('\n');
  put(CONTEXT, read(CONTEXT));
  put(MANIFEST, JSON.stringify({ version: 1, files: [{ path: DASHBOARD, sha256: canonicalHash(issuer), entries: [{
    site: 'fixture-site', at: 'fixture-at', targetKind: 'fixture-native-wait', line: 3, column: 10,
  }] }] }));
  const issuerFile = put(DASHBOARD, issuer);
  const runtime = await import(pathToFileURL(join(root, CONTEXT)).href);
  const { issue } = await import(pathToFileURL(issuerFile).href);
  const events = [];
  const run = (callback, mode = 'production') => runtime.runWithHandlerNativeWaitContext({
    mode, onViolation: event => events.push(event),
  }, callback);
  assert.equal(run(() => issue(() => 'valid-pin'), 'test'), 'valid-pin', 'real guard must grant the valid exact source permit');
  assert.deepEqual(events, [], 'positive control is allowed, not merely reported then ignored');
  return { run, issue, events };
}
function restoreProperty(object, key, descriptor) {
  if (descriptor) Object.defineProperty(object, key, descriptor);
  else delete object[key];
}
function withErrorProperties(callback) {
  const keys = ['prepareStackTrace', 'captureStackTrace', 'stackTraceLimit'];
  const saved = keys.map(key => [key, Object.getOwnPropertyDescriptor(Error, key)]);
  try { return callback(); }
  finally { for (const [key, descriptor] of saved) restoreProperty(Error, key, descriptor); }
}

const MALFORMED_STACKS = [
  ['invalid URL percent escape', () => 'Error\n    at file:///bad%ZZ.mjs:3:10'],
  ['encoded path separator', () => 'Error\n    at file:///bad%2Fpath.mjs:3:10'],
  ['stack formatter throws', () => { throw new RangeError('fixture stack formatter'); }],
  ['stack value conversion throws', () => ({ toString() { throw new TypeError('fixture stack conversion'); } })],
  ['unrecognized frame', () => 'Error\n    at opaque-frame'],
];
for (const [label, prepare] of MALFORMED_STACKS) {
  test('production malformed stack stays report-only, runs original callback, and grants no permit: ' + label, async t => {
    const { run, issue, events } = await guardFixture(t);
    let calls = 0;
    const value = withErrorProperties(() => {
      Error.prepareStackTrace = prepare;
      return run(() => issue(() => { calls++; return 'original-result'; }));
    });
    assert.equal(value, 'original-result', 'stack parsing cannot turn a production operation into an HTTP failure');
    assert.equal(calls, 1, 'production neither skips nor duplicates the original operation');
    assert.equal(events.length, 2, 'unregistered edge and actual guarded entry each report; neither grants a permit');
    assert.equal(events[0].reason, 'UNREGISTERED_LEGACY_EDGE');
    assert.ok(events.every(event => event.code === 'HANDLER_NATIVE_WAIT_FORBIDDEN' && event.kind === 'fixture-native-wait'));
  });
}

test('malformed stack in test mode fails with the guard contract, not a URL/parser exception', async t => {
  const { run, issue, events } = await guardFixture(t);
  let calls = 0;
  withErrorProperties(() => {
    Error.prepareStackTrace = MALFORMED_STACKS[0][1];
    assert.throws(() => run(() => issue(() => { calls++; }), 'test'), error =>
      error.code === 'HANDLER_NATIVE_WAIT_FORBIDDEN' && error.reason === 'UNREGISTERED_LEGACY_EDGE');
  });
  assert.equal(calls, 0);
  assert.equal(events.length, 1);
});

test('permit stack capture is bounded even under a large caller limit and restores it before callback', async t => {
  const { run, issue, events } = await guardFixture(t);
  const limits = [], frameCounts = [];
  withErrorProperties(() => {
    const capture = Error.captureStackTrace;
    Error.stackTraceLimit = 73;
    Error.captureStackTrace = function (target, constructor) {
      limits.push(Error.stackTraceLimit);
      return capture(target, constructor);
    };
    Error.prepareStackTrace = (error, frames) => {
      frameCounts.push(frames.length);
      return `${error.name}: ${error.message}\n${frames.map(frame => '    at ' + frame).join('\n')}`;
    };
    assert.equal(run(() => issue(() => {
      assert.equal(Error.stackTraceLimit, 73, 'temporary process-global limit must be restored before user work');
      return 'bounded-positive';
    }), 'test'), 'bounded-positive');
    assert.equal(Error.stackTraceLimit, 73);
  });
  assert.deepEqual(events, [], 'bounded capture still locates and authorizes the genuine issuer');
  assert.equal(limits.length, 1);
  assert.ok(limits.every(limit => Number.isInteger(limit) && limit > 0 && limit <= 2), 'only the immediate issuer frames are captured');
  assert.equal(frameCounts.length, 1);
  assert.ok(frameCounts.every(count => count > 0 && count <= 2), 'materialization cannot expand to the callers high stack limit');
});

test('stack limit is restored if stack materialization throws, before production callback and after return', async t => {
  const { run, issue, events } = await guardFixture(t);
  withErrorProperties(() => {
    Error.stackTraceLimit = 47;
    Error.prepareStackTrace = () => { throw new Error('fixture formatter failure'); };
    assert.equal(run(() => issue(() => {
      assert.equal(Error.stackTraceLimit, 47, 'exception path restores the limit before original work');
      return 'exception-preserved';
    })), 'exception-preserved');
    assert.equal(Error.stackTraceLimit, 47);
  });
  assert.equal(events.length, 2, 'capture failure is rejected as provenance, not as the production operation');
});
