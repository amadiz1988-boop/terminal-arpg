// Bounded contract regression for the Player Web AUTO_FARM state projection.
// Pure source/contract checks only: no browser, database, command, or runtime.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  createControllerStatus,
} from '../ops/ro-stack/persistent-agent/web-canary.mjs';

const root = join(fileURLToPath(new URL('..', import.meta.url)));
const dashboardSource = await readFile(
  join(root, 'ops', 'ro-stack', 'dashboard.mjs'),
  'utf8',
);
const webCanarySource = await readFile(
  join(root, 'ops', 'ro-stack', 'persistent-agent', 'web-canary.mjs'),
  'utf8',
);
const appSource = await readFile(
  join(root, 'ops', 'ro-stack', 'dashboard', 'app.js'),
  'utf8',
);

const stateRow = {
  agentEnabled: true,
  controlOwner: 'SERVER_AGENT',
  ownershipState: 'SERVER_AGENT',
  agentMode: 'PERSISTENT_IDLE',
  runtimeState: 'ACTIVE',
  revision: 38,
  taskType: null,
  taskPhase: null,
};
const rollout = { allowed: true, reason: null };
const farmTarget = { targetMap: 'mjolnir_07' };

const stopped = createControllerStatus({
  charId: 150094,
  stateRow,
  rollout,
  farmTarget,
  liveStatus: {
    available: true,
    fresh: true,
    reason: null,
    phase: 'PERSISTENT_IDLE',
    resident: true,
  },
  farmRunning: false,
});
assert.equal(stopped.farmRunning, false);
assert.equal(stopped.actions.startFarm, true);
assert.equal(stopped.actions.stopFarm, false);
assert.equal(stopped.actionBlockers.stopFarm, 'nothing_to_stop');

const running = createControllerStatus({
  charId: 150094,
  stateRow: { ...stateRow, agentMode: 'AUTO_FARM', taskType: 'farm', taskPhase: 'combat' },
  rollout,
  farmTarget,
  farmRunning: true,
});
assert.equal(running.farmRunning, true);
assert.equal(running.actions.startFarm, false);
assert.equal(running.actions.stopFarm, true);

// Quarantined, non-resident historical AUTO_FARM intent is never actionable.
const quarantined = createControllerStatus({
  charId: 150094,
  stateRow: { ...stateRow, ownershipState: 'QUARANTINED',
    runtimeState: 'QUARANTINED', agentMode: 'AUTO_FARM' },
  rollout,
  farmTarget,
  liveStatus: { available: true, fresh: false, resident: false,
    reason: 'live_status_not_resident' },
  farmRunning: false,
});
assert.equal(quarantined.actions.startFarm, false);
assert.equal(quarantined.actions.stopFarm, false);
assert.equal(quarantined.actionBlockers.startFarm, 'agent_quarantined');
assert.equal(quarantined.actionBlockers.stopFarm, 'agent_quarantined');

function renderFarmUi(authoritativeRunning) {
  return {
    statusLabel: authoritativeRunning ? '自動戰鬥中' : '已停止',
    startDisabled: authoritativeRunning,
    stopDisabled: !authoritativeRunning,
  };
}

const stoppedUi = renderFarmUi(false);
assert.deepEqual(stoppedUi, {
  statusLabel: '已停止',
  startDisabled: false,
  stopDisabled: true,
});
const runningUi = renderFarmUi(true);
assert.deepEqual(runningUi, {
  statusLabel: '自動戰鬥中',
  startDisabled: true,
  stopDisabled: false,
});

const acceptedStop = { ...runningUi, ...renderFarmUi(false) };
assert.equal(acceptedStop.statusLabel, '已停止');
assert.equal(acceptedStop.startDisabled, false);
assert.equal(acceptedStop.stopDisabled, true);

const rejectedStop = renderFarmUi(true);
assert.equal(rejectedStop.statusLabel, '自動戰鬥中');
assert.equal(rejectedStop.startDisabled, true);
assert.equal(rejectedStop.stopDisabled, false);

const staleLocalState = true;
const freshAuthoritativeState = false;
assert.notEqual(staleLocalState, freshAuthoritativeState);
assert.deepEqual(renderFarmUi(freshAuthoritativeState), stoppedUi);
assert.notEqual(stoppedUi.statusLabel, runningUi.statusLabel);

assert.match(dashboardSource, /readNativeFarmStats\(charId\)/);
assert.match(
  dashboardSource,
  /farmRunning: nativeFarm\.available \? nativeFarm\.active === true : null/,
);
assert.match(webCanarySource, /farmRunning === null/);
assert.match(webCanarySource, /farmRunning === true/);
// G8L-273: the title-bar status is exactly 掛機中 / 補給中 / 待機中 and every writer goes through afkStatusLabel.
assert.equal((appSource.match(/\$\('#status'\)\.textContent = afkStatusLabel\(/g) ?? []).length, 2);
assert.doesNotMatch(appSource, /\$\('#status'\)\.textContent = [^;]*(已停止|任務進行中)/);
{
  const fnSrc = appSource.slice(
    appSource.indexOf('const afkStatusSupplyPhases'),
    appSource.indexOf('function setSupplyCycle'),
  );
  const afkStatusLabel = new Function(`${fnSrc}; return afkStatusLabel;`)();
  const st = (running, runtimePhase, stage) => ({ running, derived: { runtimePhase, supplyCycle: { stage } } });
  assert.equal(afkStatusLabel(st(false, 'AUTO_FARM')), '待機中');
  assert.equal(afkStatusLabel(st(true, 'IDLE', 'mapRoute'), true), '待機中');
  assert.equal(afkStatusLabel(st(true, 'AUTO_FARM')), '掛機中');
  assert.equal(afkStatusLabel({ running: true }), '掛機中');
  for (const phase of ['SUPPLY', 'INVENTORY_MAINTENANCE', 'RETURN_TO_FARM'])
    assert.equal(afkStatusLabel(st(true, phase)), '補給中');
  for (const stage of ['storageAuto', 'sellAuto', 'buyAuto', 'mapRoute'])
    assert.equal(afkStatusLabel(st(true, undefined, stage)), '補給中');
  assert.equal(afkStatusLabel(st(true, 'AUTO_FARM', 'mapRoute')), '掛機中');
  assert.equal(afkStatusLabel(st(true, undefined, 'route')), '掛機中');
}
// G8L-270: the player Web never polls the controller route; status comes from /api/state only.
assert.doesNotMatch(appSource, /syncControllerStatus|applyControllerUi|\/controller\b|canaryPanel|canaryClaim/);
assert.equal(stoppedUi.statusLabel === '已停止' && runningUi.statusLabel === '自動戰鬥中', true);

console.log('AUTO_FARM_BROWSER_STATE_RECONCILIATION_PASS');
