// G8L-211 W1: mutation bite for test-g211-standby-artifact.mjs. Each mutant weakens ONE check of the standby reader / sync CLI / pins in memory
// (node:module registerHooks in a child process; no file in the repo is written) and the artifact test must go red on the case named for it.
// A mutant whose anchor text is not found is a tool error, never a kill. NODE_OPTIONS carries the hook into the sync CLI the test spawns.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';

const TARGET = new URL('./test-g211-standby-artifact.mjs', import.meta.url);
const CONTRACT = 'scripts/lib/g211-tt/standby-contract.mjs', SYNC = 'scripts/g211-tt/sync-native-contract.mjs', PINS = 'scripts/lib/g211-tt/pins.mjs';
const MUTANTS = [
  ['S1 semanticHash is not checked', CONTRACT, 'if (artifact.semanticHash !== semanticHashOf(artifact))', 'if (false)', 'content edited, semanticHash not recomputed'],
  ['S2 schemaVersion is not checked', CONTRACT, 'if (artifact.schemaVersion !== STANDBY_SCHEMA)', 'if (false)', 'schemaVersion changed'],
  ['S3 channel is not checked', CONTRACT, 'if (artifact.channel !== STANDBY_CHANNEL)', 'if (false)', 'channel is the arrival channel'],
  ['S4 orphan site is accepted', CONTRACT, '!Object.hasOwn(artifact.codes, site?.code)', 'false', 'site names a code the table does not have'],
  ['S5 a site-origin code without sites is accepted', CONTRACT, "entry?.origin === 'site' && !sited.has(code)", 'false', 'a site-origin code loses all its sites'],
  ['S6 occurrence count is ignored', CONTRACT, '|${site.count}|', '|', 'occurrence count of a site rises'],
  ['S7 qualified function (namespace) is ignored', CONTRACT, '${site.code}|${site.function}|', '${site.code}|', 'namespace of a site function changes'],
  ['S8 sites are compared as a Set (a duplicate disappears)', CONTRACT, 'const multiset = keys => keys.sort();', 'const multiset = keys => [...new Set(keys)].sort();', 'a site is duplicated'],
  ['S9 forwarders are not compared', CONTRACT, 'if (JSON.stringify(multiset((committed?.forwarders', 'if (false && JSON.stringify(multiset((committed?.forwarders', 'forwarder namespace changes'],
  ['S10 forwarder parameter position is ignored', CONTRACT, '${fwd.function}#${fwd.param}->', '${fwd.function}->', 'forwarder parameter position changes'],
  ['S11 a new code is not reported', CONTRACT, 'if (!a[code]) failures.push(`STANDBY_CODE_NEW', 'if (false) failures.push(`STANDBY_CODE_NEW', 'a code is added'],
  ['S12 a gone code is not reported', CONTRACT, 'if (!b[code]) failures.push(`STANDBY_CODE_GONE', 'if (false) failures.push(`STANDBY_CODE_GONE', 'a code is removed'],
  ['S13 every code needs Chinese, live or not', CONTRACT, '.filter(([, entry]) => entry.live)', '.filter(() => true)', 'Chinese coverage'],
  ['S14 sync does not validate the artifact', SYNC, "if (errors.length) throw new Error(errors.join('\n'));", '', 'artifact semanticHash does not match'],
  ['S15 sync does not require the artifact in Native', SYNC, 'if (!files.has(STANDBY_FILE)) throw', 'if (false) throw', 'Native has no standby-reasons.json'],
  ['S16 sync does not copy the standby file', SYNC, ', STANDBY_FILE]);', ']);', 'a good Native artifact is copied'],
  ['S17 sync --check ignores a hand-edited copy', SYNC, 'if (!have || !have.equals(buffer))', 'if (false)', 'a good Native artifact is copied'],
  ['S18 pins do not compare the standby copy with Native', PINS, 'else if (!buffer.equals(theirs))', 'else if (false)', 'a missing, hand-edited, extra or wrong-sha standby copy'],
];

const hook = dir => {
  const file = join(dir, 'hook.mjs');
  writeFileSync(file, `import { registerHooks } from 'node:module';
const { suffix, find, replace } = JSON.parse(process.env.G211_STANDBY_MUTANT);
let hits = 0;
registerHooks({ load(url, context, next) {
  const result = next(url, context);
  if (!url.endsWith('/' + suffix)) return result;
  const source = String(result.source);
  if (!source.includes(find)) { console.error('MUTANT_ANCHOR_MISSING ' + suffix); process.exit(97); }
  return { ...result, source: source.replace(find, () => replace) };
} });
`);
  return file;
};
const run = (dir, mutant) => {
  const env = { ...process.env, NATIVE_REPO: '' };
  delete env.NODE_TEST_CONTEXT; // the child is a fresh test run, not a nested one
  if (mutant) Object.assign(env, { G211_STANDBY_MUTANT: JSON.stringify(mutant), NODE_OPTIONS: `--import ${pathToFileURL(hook(dir)).href}` });
  return spawnSync(process.execPath, ['--test', '--test-timeout=120000', fileURLToPath(TARGET)], { encoding: 'utf8', timeout: 240000, env });
};

test('control: the unmutated artifact test is green', { timeout: 300000 }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'g211-w1-mut-'));
  try {
    const result = run(dir, null);
    assert.equal(result.status, 0, result.stdout.split('\n').filter(line => line.includes('✖')).join('\n'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

for (const [name, suffix, find, replace, caseName] of MUTANTS) test(`mutant ${name} is killed by the case "${caseName}"`, { timeout: 300000 }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'g211-w1-mut-'));
  try {
    const result = run(dir, { suffix, find, replace });
    assert.notEqual(result.status, 97, `anchor not found in ${suffix}: the mutant never ran`);
    assert.notEqual(result.status, 0, 'mutant survived');
    const failed = result.stdout.split('\n').filter(line => /^\s*✖/.test(line)).join('\n');
    assert.ok(failed.includes(caseName), `killed, but not by "${caseName}":\n${failed}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
