// G8L-211 W1: the production path must not read C++ for the standby set. The old extractor stays only as a library for the PA reader
// tests (test-pa-readers*.mjs) until N6/W6 deletes it, so this locks the rule: nothing outside tests imports or runs it, it has no CLI /
// writer of standby-reasons.json, and there is exactly one reader of the artifact.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const EXTRACTOR = 'scripts/g211-tt/extract-standby-reasons.mjs';
const tracked = execFileSync('git', ['-C', new URL('.', root).pathname.replace(/^\/([A-Za-z]:)/, '$1'), 'ls-files', '-co', '--exclude-standard', '-z'], { maxBuffer: 64 * 1024 * 1024 }).toString().split('\0').filter(Boolean);
const isTest = path => /(^|\/)(test-[^/]*|[^/]*\.test\.[a-z]+)$/.test(path) || /(^|\/)tests?\//.test(path) || path.startsWith('docs/') || path.startsWith('archive/');
const production = tracked.filter(path => /\.(mjs|js|cjs|ts|tsx|json|ya?ml|cmd|ps1|sh)$/.test(path) && !isTest(path) && path !== EXTRACTOR && !/(^|\/)package-lock\.json$/.test(path));
const read = path => readFileSync(new URL(path, root), 'utf8');

test('no production file (script, lib, workflow, package.json, tool) names or runs the standby extractor', () => {
  assert.ok(production.length > 500, `ANCHOR: only ${production.length} production files scanned`);
  assert.ok(production.includes('scripts/g211-tt/sync-native-contract.mjs') && production.includes('scripts/lib/g211-tt/pins.mjs'));
  const users = production.filter(path => /extract-standby-reasons/.test(read(path)));
  assert.deepEqual(users, [], `production path reaches the retired extractor: ${users.join(', ')}`);
});

test('the extractor has no CLI and cannot write the artifact or the manifest', () => {
  const source = read(EXTRACTOR);
  assert.doesNotMatch(source, /process\.argv/);
  assert.doesNotMatch(source, /writeFileSync|appendFileSync|rmSync/);
  assert.doesNotMatch(source, /manifest\.json|docs\/g211\/native-contract/);
});

test('sync reads standby-reasons.json only as a Native file: no C++ source read, no derived entry', () => {
  const sync = read('scripts/g211-tt/sync-native-contract.mjs'), pins = read('scripts/lib/g211-tt/pins.mjs');
  assert.match(sync, /CONTRACT_FILES = Object\.freeze\(\[[^\]]*STANDBY_FILE/);
  assert.doesNotMatch(sync + pins, /DERIVED_FILES|derived|src\/map|readNativeSources/);
});

test('the only module that interprets standby-reasons.json is scripts/lib/g211-tt/standby-contract.mjs', () => {
  const readers = production.filter(path => /\.(mjs|js|ts)$/.test(path) && /readStandbyArtifact|semanticHashOf/.test(read(path)));
  assert.deepEqual(readers.sort(), ['scripts/g211-tt/sync-native-contract.mjs', 'scripts/lib/g211-tt/standby-contract.mjs']);
});
