import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { decideNormalizationAction } from '../ops/ro-stack/persistent-agent/novice-onboarding-spawn.mjs';

const root = path.resolve(import.meta.dirname, '..');
const dashboard = fs.readFileSync(path.join(root, 'ops/ro-stack/dashboard.mjs'), 'utf8');
const app = fs.readFileSync(path.join(root, 'ops/ro-stack/dashboard/app.js'), 'utf8');
const sequence = JSON.parse(fs.readFileSync(
  path.join(root, 'ops/ro-stack/persistent-agent/quest-sequences/novice-onboarding.json'),
  'utf8',
));

const freshEligible = ({ character, checkpoint, ownership, resident }) =>
  character.classId === 0 &&
  character.targetJob === 'thief' &&
  checkpoint === null &&
  ownership.controlOwner === 'SERVER_AGENT' &&
  ownership.ownershipState === 'SERVER_AGENT' &&
  ownership.agentEnabled === 1 &&
  resident === 1;

const triggerOnce = (state) => {
  if (!freshEligible(state)) return { action: null, dispatchCount: 0 };
  const decision = decideNormalizationAction({
    authoritativeMap: state.map,
    spawnX: state.x,
    spawnY: state.y,
    firstLegDispatched: state.firstLegDispatched,
    secondLegDispatched: state.secondLegDispatched,
    s00Dispatched: state.s00Dispatched,
    checkpoint: state.checkpoint,
    sequenceId: sequence.sequenceId,
    s00StepIndex: 0,
    s00Map: 'iz_int',
  });
  return {
    action: decision.action === 'FAIL_CLOSED' ||
      decision.action === 'NOOP' || decision.action.startsWith('WAIT_')
      ? null
      : decision.action,
    dispatchCount: decision.dispatchCount ?? 0,
  };
};

function repeatedDispatch(state, times = 2) {
  let dispatchCount = 0;
  let action = null;
  for (let index = 0; index < times; index += 1) {
    const next = triggerOnce(state);
    if (!next.action) continue;
    action = next.action;
    dispatchCount += next.dispatchCount;
    if (next.action === 'FIRST_LEG') {
      state = { ...state, x: 18, y: 30, firstLegDispatched: true };
    } else if (next.action === 'SECOND_LEG') {
      state = { ...state, secondLegDispatched: true };
    } else if (next.action === 'S00') {
      state = { ...state, s00Dispatched: true };
    }
  }
  return { action, dispatchCount };
}

assert.match(app, /function maybeAutoFirstJob\(onboarding, character\)/);
assert.match(app, /autoFirstJobAttempt\.key === key/);
assert.match(app, /api\(`\/api\/onboarding\/\$\{action\}`/);
assert.match(dashboard, /if \(spawnEntry\.status !== 'PASS'\)/);
assert.match(dashboard, /action: 'start_navigation'/);
assert.match(dashboard, /action: 'start_quest_sequence'/);
assert.match(dashboard, /agentMode === 'AUTO_QUEST'/);

const base = {
  character: { classId: 0, targetJob: 'thief' },
  x: 18,
  y: 26,
  checkpoint: null,
  ownership: {
    controlOwner: 'SERVER_AGENT',
    ownershipState: 'SERVER_AGENT',
    agentEnabled: 1,
  },
  resident: 1,
};

assert.deepEqual(triggerOnce({ ...base, map: 'iz_int' }), {
  action: 'S00',
  dispatchCount: 1,
});
for (const map of ['iz_int01', 'iz_int02', 'iz_int03', 'iz_int04']) {
  assert.deepEqual(triggerOnce({ ...base, map }), {
    action: 'FIRST_LEG',
    dispatchCount: 1,
  });
  assert.deepEqual(triggerOnce({ ...base, map, x: 18, y: 30 }), {
    action: null,
    dispatchCount: 0,
  });
}
assert.deepEqual(repeatedDispatch({ ...base, map: 'iz_int01' }), {
  action: 'FIRST_LEG',
  dispatchCount: 1,
});
assert.deepEqual(repeatedDispatch({ ...base, map: 'iz_int' }), {
  action: 'S00',
  dispatchCount: 1,
});
assert.equal(triggerOnce({ ...base, map: 'iz_int01', checkpoint: { step: 'S00' } }).action, null);
assert.equal(triggerOnce({ ...base, map: 'unsupported_spawn_map' }).action, null);
assert.equal(triggerOnce({
  ...base,
  map: 'iz_int01',
  ownership: { ...base.ownership, controlOwner: 'OPENKORE' },
}).action, null);
assert.equal(triggerOnce({ ...base, map: 'iz_int01', x: 18, y: 30, secondLegDispatched: true }).action, null);
assert.equal(triggerOnce({ ...base, map: 'iz_int', s00Dispatched: true }).action, null);
assert.equal(triggerOnce({ ...base, map: 'iz_int01', x: 18, y: 26, firstLegDispatched: true }).action, null);

console.log('NOVICE_LIVE_TRIGGER_REGRESSION_PASS');
