import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {ensureFreeMemory} from './lib/resource-wait.mjs';
import {join} from 'node:path';

const outputRequired = new Set([
  'scripts/test-card-synthesis-free-mutations.mjs',
  'scripts/test-card-synthesis-refresh-mutations.mjs',
]);
const allowed = new Set([...outputRequired,
  'scripts/test-command-seq-response-mutations.mjs',
  'scripts/test-g211-fix6-standalone-mutations.mjs',
  'scripts/g211-qa-g1w-mutations.mjs',
]);
const files = process.argv.slice(2);
assert.ok(files.length && new Set(files).size === files.length);
for (const file of files) {
  assert.ok(allowed.has(file), `not an approved isolated mutation: ${file}`);
  ensureFreeMemory(4 * 2 ** 30, {label: `mutation start ${file}`});
  const args = ['--max-old-space-size=2048', file];
  if (outputRequired.has(file)) {
    const out = mkdtempSync(join(tmpdir(), 'g211-orphan-mutations-'));
    console.log(`MUTATION_EVIDENCE ${file} ${out}`);
    args.push('--output', out);
  }
  const run = spawnSync(process.execPath, args, {
    stdio: 'inherit', windowsHide: true, timeout: 300000,
    env: {...process.env, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --max-old-space-size=2048`.trim()},
  });
  if (run.error) console.error(run.error);
  if (run.error || run.status !== 0) {process.exitCode = run.status || 1; break;}
  ensureFreeMemory(3 * 2 ** 30, {label: `mutation stop floor ${file}`});
}
