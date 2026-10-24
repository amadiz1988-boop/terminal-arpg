// The path-matrix copies deploy-211/ alone, so the reader lives in that folder too.
// The two files must stay the same bytes; a generator --check is heavier than this.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const canonical = new URL('../ops/ro-stack/governance-json.ps1', import.meta.url);
const copy = new URL('../ops/ro-stack/deploy-211/governance-json.ps1', import.meta.url);

test('deploy-211 governance-json.ps1 is the same bytes as ops/ro-stack/governance-json.ps1', () => {
  const left = readFileSync(canonical);
  const right = readFileSync(copy);
  assert.ok(left.length > 0, 'canonical reader is empty');
  assert.equal(Buffer.compare(left, right), 0, 'governance-json.ps1 copies drifted');
});
