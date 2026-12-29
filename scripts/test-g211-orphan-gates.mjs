import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const expected = JSON.parse(readFileSync(new URL('./fixtures/g211-orphan-gates.json', import.meta.url)));
const manifest = JSON.parse(readFileSync(new URL('./notify-suite.json', import.meta.url)));
function validate(stages) {
  const files = stages.flat();
  for (const file of [...expected.ordinary, ...expected.mutations])
    assert.equal(files.filter(value => value === file).length, 1, file);
  assert.equal(files.includes('scripts/test-g211-p0b-mutations.mjs'), false, 'in-place mutation remains HOLD');
  for (const file of expected.ordinary)
    assert.deepEqual(stages.find(stage => stage.includes(file)), ['node', '--max-old-space-size=2048', file]);
  assert.deepEqual(stages.find(stage => stage.includes('scripts/run-orphan-mutations.mjs')),
    ['node', '--max-old-space-size=2048', 'scripts/run-orphan-mutations.mjs', ...expected.mutations]);
}

test('D31 gate disposition schedules all 104 unique PASS files, including voice scope, and excludes HOLD', () => {
  assert.equal(expected.ordinary.length, 100); // kafra-resize and world-tree-minimap were retired with what they tested;
  assert.equal(expected.mutations.length, 4);
  assert.equal(new Set([...expected.ordinary, ...expected.mutations]).size, 104);
  assert.ok(expected.ordinary.includes('scripts/test-g211-orphan-voice-scope.mjs'));
  validate(manifest);
});

test('gate checks catch a missing voice regression, duplicate entry and mutation outside the serial runner', () => {
  validate(manifest);
  const missing = manifest.filter(stage => !stage.includes('scripts/test-g211-orphan-voice-scope.mjs'));
  assert.throws(() => validate(missing), /test-g211-orphan-voice-scope/);
  assert.throws(() => validate([...manifest, ['node', '--max-old-space-size=2048', expected.ordinary[0]]]), /test-account-admission/);
  const misplaced = structuredClone(manifest);
  const serial = misplaced.find(stage => stage.includes('scripts/run-orphan-mutations.mjs'));
  serial.splice(serial.indexOf(expected.mutations[0]), 1);
  misplaced.push(['node', '--max-old-space-size=2048', expected.mutations[0]]);
  assert.throws(() => validate(misplaced), /deep-equal/);
});
