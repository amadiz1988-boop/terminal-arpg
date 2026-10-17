// G8L-211 P-ASYNC-1 F136 (design v3.2 §3 allowlist rules, §7.2 batch 1): the handler Native-wait guard and its own mutations.
// Offline: scans the real tree in memory, then mutated copies of it. No Dashboard, SQL or runtime.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = fileURLToPath(new URL('..', import.meta.url));
const script = fileURLToPath(new URL('./check-no-handler-native-wait.mjs', import.meta.url));
const guard = await import('./check-no-handler-native-wait.mjs').catch(() => null);
const allowlist = () => JSON.parse(readFileSync(new URL('./handler-native-wait-allowlist.json', import.meta.url), 'utf8'));

const tree = () => guard.loadTree(root);
const edit = (files, path, change) => files.map(file => file.path === path ? { ...file, text: change(file.text) } : file);
const add = (files, path, text) => [...files, { path, text }];
const DASH = 'ops/ro-stack/dashboard.mjs';
const RESCUE = 'ops/ro-stack/dashboard/admin-rescue.mjs';
// Insert a statement right after the opening line of a top-level function.
const intoFunction = (name, statement) => text => text.replace(new RegExp(`(\\n(?:async )?function ${name}\\([^\\n]*\\{\\n)`), `$1${statement}\n`);
const result = (files, list = allowlist(), base) => guard.check(guard.scanFiles(files), list, { base });
const clean = outcome => ({ unexpected: outcome.unexpected, stale: outcome.stale, invalid: outcome.invalid, loosened: outcome.loosened });
const NONE = { unexpected: [], stale: [], invalid: [], loosened: [] };

test('the real tree passes: every Native wait in server code is on the allowlist and every row still exists', () => {
  assert.ok(guard, 'scripts/check-no-handler-native-wait.mjs exists');
  assert.deepEqual(clean(result(tree())), NONE);
  // Design §3: one removal batch per row; every Web batch that still owns a wait has its rows.
  const batches = new Set(allowlist().entries.map(row => row.removeIn));
  for (const batch of ['P-ASYNC-R', 'P-ASYNC-2', 'P-ASYNC-3', 'P-ASYNC-4', 'P-ASYNC-5', 'P-ASYNC-6', 'P-STAT'])
    assert.ok(batches.has(batch), `rows for ${batch}`);
});

test('the CLI exits 0 on the real tree and prints the per-batch count', () => {
  const run = spawnSync(process.execPath, [script], { cwd: root, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /OK .*P-ASYNC-2/);
});

test('mutation: an added await of W / ALR / waitForCommandResult in a handler fails', () => {
  assert.ok(guard);
  for (const [name, statement, site] of [
    ['queueManualRainbowIntent', '  await waitForResetCommand(account, 1, "x");', `${DASH}::queueManualRainbowIntent::waitForResetCommand`],
    ['queueManualRainbowIntent', '  await awaitLiveRevision(1, 2);', `${DASH}::queueManualRainbowIntent::awaitLiveRevision`],
    ['queueCharacterReset', '  await waitForCommandResult({}, account, 1, "x");', `${DASH}::queueCharacterReset::waitForCommandResult`],
  ]) {
    const outcome = result(edit(tree(), DASH, intoFunction(name, statement)));
    assert.deepEqual(outcome.unexpected.map(entry => entry.site), [site], statement);
  }
});

test('mutation: one more farm.waitCommand( call (injected alias of W) fails', () => {
  assert.ok(guard);
  const files = edit(tree(), RESCUE, text => text.replace('const fresh = await readState(charId);',
    'await farm.waitCommand(account, charId, requestId);\n          const fresh = await readState(charId);'));
  const outcome = result(files);
  assert.equal(outcome.unexpected.length, 1);
  assert.match(outcome.unexpected[0].site, /admin-rescue\.mjs::.*::\.waitCommand$/);
});

test('mutation: a new injected alias of W and its *.alias( call in another module both fail', () => {
  assert.ok(guard);
  let files = edit(tree(), DASH, text => text.replace('    waitCommand: waitForResetCommand,',
    '    waitCommand: waitForResetCommand,\n    settle: waitForResetCommand,'));
  files = add(files, 'ops/ro-stack/new-handler.mjs', 'export async function handle(deps) {\n  return deps.settle(1, 2, 3);\n}\n');
  const sites = result(files).unexpected.map(entry => entry.site).sort();
  assert.equal(sites.length, 2, sites.join('\n'));
  assert.match(sites[0], /dashboard\.mjs::.*::inject:settle=waitForResetCommand$/);
  assert.equal(sites[1], 'ops/ro-stack/new-handler.mjs::handle::.settle');
});

test('mutation: an import alias of a wait is a wait', () => {
  assert.ok(guard);
  const files = add(tree(), 'ops/ro-stack/aliased.mjs',
    "import { waitForCommandResult as settle } from './persistent-agent/stat-command-queue.mjs';\nexport async function go() { await settle({}, {}, 1, 'x'); }\n");
  assert.deepEqual(result(files).unexpected.map(entry => entry.site), ['ops/ro-stack/aliased.mjs::go::settle']);
});

test('comments, strings, templates and definitions are not waits', () => {
  assert.ok(guard);
  const text = [
    '// await waitForResetCommand(account, 1, 2)',
    '/* awaitLiveRevision(1, 2) */',
    "const a = 'waitForCommandResult(1)', b = \"farm.waitCommand(x)\", c = `awaitLiveRevision(${1})`;",
    'const re = /waitForResetCommand\\(/;',
    'async function waitForResetCommand(account) { return account; }',
    'export function awaitLiveRevision(relay) { return relay; }',
    '',
  ].join('\n');
  assert.deepEqual(guard.scanFiles([{ path: 'ops/ro-stack/x.mjs', text }]), []);
  // A real call inside a template expression still counts.
  assert.equal(guard.scanFiles([{ path: 'ops/ro-stack/y.mjs', text: 'async function f() { return `${await waitForResetCommand(1)}`; }\n' }]).length, 1);
});

test('allowlist rules: missing or unknown removal batch, P-RETIRE without deadline fail', () => {
  assert.ok(guard);
  const list = allowlist();
  const without = structuredClone(list);
  delete without.entries[0].removeIn;
  assert.equal(result(tree(), without).invalid.length, 1, 'row without removeIn');
  const unknown = structuredClone(list);
  unknown.entries[0].removeIn = 'LATER';
  assert.equal(result(tree(), unknown).invalid.length, 1, 'unknown batch');
  const retire = structuredClone(list);
  retire.entries[0].removeIn = 'P-RETIRE';
  assert.equal(result(tree(), retire).invalid.length, 1, 'P-RETIRE needs a deadline');
  retire.entries[0].deadline = '2026-11-30';
  assert.equal(result(tree(), retire).invalid.length, 0);
});

test('allowlist rules: a row whose wait is gone is stale and must be deleted (the list only shrinks)', () => {
  assert.ok(guard);
  const files = edit(tree(), DASH, text => text.replace('  const stopped = await waitForResetCommand(account, charId, stop.commandId);\n  if',
    '  const stopped = { status: "CONFIRMED" };\n  if'));
  assert.deepEqual(result(files).stale.map(row => row.site), [`${DASH}::stopCharacterActivityForRelease::waitForResetCommand`]);
});

test('allowlist rules against the base: a new row or a moved batch is loosening; deleting a row is fine', () => {
  assert.ok(guard);
  const base = allowlist();
  const grown = structuredClone(base);
  grown.entries.push({ ...grown.entries.find(row => row.site.endsWith('::queueCanaryAutomation::waitForResetCommand')) });
  const files = edit(tree(), DASH, intoFunction('queueCanaryAutomation', '  await waitForResetCommand(account, 1, "x");'));
  const outcome = result(files, grown, base);
  assert.deepEqual(outcome.unexpected, [], 'the grown list covers the new call');
  assert.equal(outcome.loosened.length, 1, 'but it is longer than the base');
  const moved = structuredClone(base);
  moved.entries[0].removeIn = 'P-ASYNC-6';
  assert.equal(result(tree(), moved, base).loosened.length, base.entries[0].removeIn === 'P-ASYNC-6' ? 0 : 1);
  const shrunk = structuredClone(base);
  const gone = shrunk.entries.findIndex(row => row.site.endsWith('::stopCharacterActivityForRelease::waitForResetCommand'));
  shrunk.entries.splice(gone, 1);
  const removed = edit(tree(), DASH, text => text.replace('  const stopped = await waitForResetCommand(account, charId, stop.commandId);\n  if',
    '  const stopped = { status: "CONFIRMED" };\n  if'));
  assert.deepEqual(clean(result(removed, shrunk, base)), NONE);
});

test('CLI --base: an unknown base commit fails closed; a base without the allowlist is the first introduction', () => {
  assert.ok(guard);
  const unknown = spawnSync(process.execPath, [script, '--base', '0'.repeat(40)], { cwd: root, encoding: 'utf8' });
  assert.equal(unknown.status, 2, unknown.stdout + unknown.stderr);
  assert.match(unknown.stderr, /BASE_UNAVAILABLE/);
  // Base commit present but without the allowlist file (main before P-ASYNC-1): nothing to compare yet.
  const git = (missingFile) => args => args[0] === 'cat-file' ? { status: 0, stdout: '' }
    : missingFile ? { status: 128, stderr: "fatal: path 'scripts/handler-native-wait-allowlist.json' does not exist" }
      : { status: 0, stdout: JSON.stringify(allowlist()) };
  assert.equal(guard.readBaseAllowlist(root, 'base', git(true)), null);
  assert.deepEqual(guard.readBaseAllowlist(root, 'base', git(false)), allowlist());
  assert.throws(() => guard.readBaseAllowlist(root, 'base', () => ({ status: 128, stderr: 'bad object' })), /BASE_UNAVAILABLE/);
});
