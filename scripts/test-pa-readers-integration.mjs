import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { expandNativeSource, normalizePaSources } from './lib/pa-source.mjs';
import { readNativeSources, extract, contractOf } from './g211-tt/extract-standby-reasons.mjs';

const pa = 'src/map/persistent_agent.cpp';
const readers = [
  ['scripts/test-world-map-supply-cutover.mjs', 1],
  ['scripts/test-world-tree-entry-points.mjs', 1],
  ['scripts/test-service-entry-messages.mjs', 1],
  ['scripts/test-south-gate-spawn-source.mjs', 1],
  ['scripts/test-novice-onboarding-integration.mjs', 1],
  ['ops/ro-stack/tests/test-native-command-contract-amendment.mjs', 1],
  ['ops/ro-stack/tests/test-krm-farm-restore-build.mjs', 1],
  ['ops/ro-stack/native-promotion-contract.mjs', 1],
  ['ops/ro-stack/native-candidate-amendment.mjs', 1],
  ['ops/ro-stack/krm-scoped-native-build.mjs', 5],
  ['ops/ro-stack/krm-successor-contract.mjs', 1],
  ['ops/ro-stack/krm-g138-build.mjs', 2],
  ['ops/ro-stack/krm-recovery-build.mjs', 1],
];

for (const [file, count] of readers) test(`PA reader wiring: ${file}`, () => {
  const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  assert.equal([...source.matchAll(/\bexpandNativeSource\(/g)].length, count);
  assert.match(source, /import \{ expandNativeSource \} from ['"].*\/lib\/pa-source\.mjs['"]/);
});

test('standby reader normalizes both source branches', () => {
  const source = readFileSync(new URL('./g211-tt/extract-standby-reasons.mjs', import.meta.url), 'utf8');
  assert.equal([...source.matchAll(/normalizePaSources\(files\)/g)].length, 2);
});

test('uppercase parts use the same grammar as the shared Native expander', () => {
  const files = new Map([[pa, '#include "persistent_agent_part_Core.inc"\n'], ['src/map/persistent_agent_part_Core.inc', 'body\n']]);
  normalizePaSources(files);
  assert.deepEqual([...files], [[pa, 'body\n']]);
  assert.throws(() => normalizePaSources(new Map([[pa, '#include "persistent_agent_part_Core.inc"\n']])), /PA_PART_MISSING/);
});

test('pinned Native source and standby contract remain identical through 23 synthetic parts', () => {
  const native = process.env.NATIVE_REPO ?? 'C:/Users/Administrator/source/ghost-island-rathena';
  const ref = '9204e37d81ecf36818f31b26a2a494730863ad3b';
  const original = readNativeSources({ repo: native, ref });
  const text = original.files.get(pa);
  const lines = text.match(/[^\n]*\n|[^\n]+$/g);
  const split = new Map(original.files);
  let root = '';
  for (let i = 0; i < 23; i++) {
    const name = `persistent_agent_part_fixture_${i}.inc`;
    root += `#include "${name}"\n`;
    split.set(`src/map/${name}`, lines.slice(Math.floor(lines.length * i / 23), Math.floor(lines.length * (i + 1) / 23)).join(''));
  }
  split.set(pa, root);
  normalizePaSources(split);
  assert.equal(split.get(pa), text);
  assert.deepEqual([...split.keys()].sort(), [...original.files.keys()].sort());
  assert.deepEqual(contractOf(extract(split), ref), contractOf(extract(original.files), ref));
  assert.equal(expandNativeSource(text, native, pa, ref), text);
  const physical = execFileSync('git', ['-C', native, 'show', `${ref}:${pa}`], { timeout: 30000, maxBuffer: 8 * 2 ** 20 });
  assert.deepEqual(Buffer.from(split.get(pa)), physical);
});
