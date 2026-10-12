import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { decideNormalizationAction, resolveSpawnEntry } from '../ops/ro-stack/persistent-agent/novice-onboarding-spawn.mjs';

const dashboard = readFileSync(resolve(import.meta.dirname, '../ops/ro-stack/dashboard.mjs'), 'utf8');
assert.match(dashboard, /normalization\.action === 'WAIT_FOR_MAP'/);

const base = {
  sequenceId: 'novice_onboarding',
  s00StepIndex: 0,
  s00Map: 'iz_int',
};

const entry = resolveSpawnEntry({
  ...base,
  spawnMap: 'iz_int04',
  spawnX: 18,
  spawnY: 30,
});
assert.equal(entry.status, 'PASS');
assert.equal(entry.mode, 'PRE_S00_NORMALIZATION');
assert.equal(entry.authoritativeMap, 'iz_int');

const secondLeg = decideNormalizationAction({
  ...base,
  authoritativeMap: 'iz_int04',
  spawnX: 18,
  spawnY: 30,
});
assert.deepEqual(secondLeg, {
  action: 'WAIT_FOR_MAP',
  reason: 'HIDDEN_WARP_ENTRY_REACHED',
});

const duplicate = decideNormalizationAction({
  ...base,
  authoritativeMap: 'iz_int04',
  spawnX: 18,
  spawnY: 30,
  secondLegDispatched: true,
});
assert.deepEqual(duplicate, {
  action: 'WAIT_FOR_MAP',
  reason: 'HIDDEN_WARP_ENTRY_REACHED',
});

const invalid = resolveSpawnEntry({
  ...base,
  spawnMap: 'iz_int04',
  spawnX: 19,
  spawnY: 30,
});
assert.equal(invalid.status, 'FAIL_CLOSED');

console.log('NOVICE_SPAWN_COMPLETION_BRIDGE_PASS checks=4');
