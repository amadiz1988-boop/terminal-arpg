// Bounded contract regression for the Player Web AUTO_FARM state projection.
// Pure source/contract checks only: no browser, database, command, or runtime.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  createControllerStatus,
  createLiveStatusView,
} from '../ops/ro-stack/persistent-agent/web-canary.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const root = join(fileURLToPath(new URL('..', import.meta.url)));
const dashboardSource = await readFile(
  join(root, 'ops', 'ro-stack', 'dashboard.mjs'),
  'utf8',
);
const webCanarySource = await readFile(
  join(root, 'ops', 'ro-stack', 'persistent-agent', 'web-canary.mjs'),
  'utf8',
);
const appSource = playerPageSource();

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
assert.equal(stopped.actions.stopFarm, true, 'idempotent stop is admitted; Native judges the result');
assert.equal(stopped.actionBlockers.stopFarm, undefined);

const running = createControllerStatus({
  charId: 150094,
  stateRow: { ...stateRow, agentMode: 'AUTO_FARM', taskType: 'farm', taskPhase: 'combat' },
  rollout,
  farmTarget,
  farmRunning: true,
});
assert.equal(running.farmRunning, true);
assert.equal(running.actions.startFarm, true, 'statistics never gate Native admission');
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
// G8L-211: renderAfkStatus gates every entry point through the Native behavior client. PR #384 removed the retired Eden command entry, so one caller is gone.
assert.equal((appSource.match(/setAfkStatus\(afkStatusLabel\(/g) ?? []).length, 1);
assert.equal((appSource.match(/renderAfkStatus\(/g) ?? []).length, 6); // declaration + five callers
assert.match(appSource, /StateDelta\.renderNativeBehavior\(stateDeltaClient\?\.behavior\(state\?\.character\?\.charId\), behavior => setAfkStatus\(afkStatusLabel\(behavior, activeTask\)\)/);
assert.equal((appSource.match(/\$\('#status'\)/g) ?? []).length, 1);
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
  assert.equal(afkStatusLabel({ running: true }), '待機中', 'statistics without an authoritative phase cannot claim farming');
  for (const phase of ['SUPPLY', 'SUPPLY_REST', 'INVENTORY_MAINTENANCE', 'RETURN_TO_FARM'])
    assert.equal(afkStatusLabel(st(true, phase)), '補給中');
  for (const stage of ['storageAuto', 'sellAuto', 'buyAuto', 'mapRoute'])
    assert.equal(afkStatusLabel(st(true, 'IDLE', stage)), '補給中');
  assert.equal(afkStatusLabel(st(true, 'AUTO_FARM', 'mapRoute')), '掛機中');
  assert.equal(afkStatusLabel(st(true, undefined, 'route')), '待機中');
  // supplyPhase (projected by /api/state derived) wins over the collapsed IDLE runtimePhase.
  const sp = (supplyPhase, extra = {}) => ({ running: true, derived: { runtimePhase: 'IDLE', supplyPhase, ...extra } });
  for (const p of ['INVENTORY_MAINTENANCE', 'SUPPLY_HOME_REQUIRED', 'SUPPLY'])
    assert.equal(afkStatusLabel(sp(p)), '補給中');
  for (const p of ['DEATH_TOWN_MAINTENANCE', 'STUCK', 'RESPAWNING', 'DEAD'])
    assert.equal(afkStatusLabel(sp(p)), '待機中', 'death/recovery cannot claim active supply');
  assert.equal(afkStatusLabel(sp(null)), '待機中');
  // G8L-287: Native pushes only phase=SUPPLY_REST (no supply block) while resting in the World Tree; from the frame to the title it is 補給中.
  const { loadDashboardCore } = await import('../ops/ro-stack/dashboard-core-loader.mjs');
  const rest = loadDashboardCore({ files: ['state-delta'] }).StateDelta.project({ phase: 'SUPPLY_REST' }, 7, { character: { charId: 7 }, derived: {} });
  assert.equal(rest.running, true);
  assert.equal(afkStatusLabel(rest), '補給中');
  // Town fly / 回世界樹 / butterfly wing: the server stops the farm first (stop_farm, then
  // world_map_teleport), so running=false and the character idles in town/hub -> standby.
  for (const map of ['g8l_hub', 'prontera', 'payon'])
    assert.equal(afkStatusLabel({ running: false, derived: { runtimePhase: 'IDLE', supplyPhase: null, map } }), '待機中');
  // A real supply phase in the hub (the supply cycle routes through it) is never standby.
  assert.equal(afkStatusLabel(sp('SUPPLY', { map: 'g8l_hub' })), '補給中');
  // Rainbow-bridge AFK map pick: running + AUTO_FARM -> 掛機中.
  assert.equal(afkStatusLabel({ running: true, derived: { runtimePhase: 'AUTO_FARM', supplyPhase: null, map: 'prt_fild08' } }), '掛機中');
  // Current controls use the shared pushed controller, not a local statistics gate.
  assert.match(appSource, /StateDelta\.syncAutomationControls\(state, \{query: \$, taskInProgress,/);
  assert.match(dashboardSource, /mode === 'AUTO_FARM'\s+\? await queueOwnershipCommand\(account, charId,\s+\{ action: 'stop_farm'/);
  // Retired Web arrival/restart loop must not be restored for town returns.
  assert.doesNotMatch(dashboardSource, /async function reconcileRelocations\(/);
  // Server: the live view carries the real supplyPhase and /api/state derived copies it.
  const view = (runtimePhase) => createLiveStatusView({ resident: true, ageMs: 100, runtimePhase });
  assert.equal(view('INVENTORY_MAINTENANCE').phase, 'IDLE');
  assert.equal(view('INVENTORY_MAINTENANCE').supplyPhase, 'INVENTORY_MAINTENANCE');
  assert.equal(view('AUTO_FARM').supplyPhase, null);
  // Supply labels now come from the pushed frame overlay, not a DB controller projection.
  const delta = await readFile(new URL('../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8');
  const overlayStart = delta.indexOf('function supplyOverlay(');
  const overlayEnd = delta.indexOf('\n  // Native fields', overlayStart);
  assert.ok(overlayStart > 0 && overlayEnd > overlayStart);
  const overlay = new Function(`${delta.slice(overlayStart, overlayEnd)}; return supplyOverlay;`)();
  assert.deepEqual(overlay({supply: {stage: 'buyAuto'}}, false), {supplyCycle: {stage: 'buyAuto'}, supplyPhase: 'SUPPLY'});
  assert.deepEqual(overlay({phase: 'IDLE'}, false), {supplyCycle: null, supplyPhase: null});
  assert.deepEqual(overlay({}, true), undefined);
}
// G8L-270: the player Web never polls the controller route; status comes from /api/state only.
assert.doesNotMatch(appSource, /syncControllerStatus|applyControllerUi|\/controller\b|canaryPanel|canaryClaim/);
assert.equal(stoppedUi.statusLabel === '已停止' && runningUi.statusLabel === '自動戰鬥中', true);

console.log('AUTO_FARM_BROWSER_STATE_RECONCILIATION_PASS');
