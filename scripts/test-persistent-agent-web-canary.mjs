// Contract test for the Web <-> SERVER_AGENT canary adapter.
// Pure logic only: no dashboard, no database, no browser.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  LIVE_STATUS_SOURCE,
  W1_ACTION,
  W1_ACTIONS,
  buildW1CommandPayload,
  createControllerStatus,
  createLiveStatusView,
  createUnavailableControllerStatus,
  expectedTransition,
  isW1Action,
  resolveFarmTarget,
} from '../ops/ro-stack/persistent-agent/web-canary.mjs';

const repoRoot = join(fileURLToPath(import.meta.url), '..', '..');
const dashboardSource = await readFile(
  join(repoRoot, 'ops', 'ro-stack', 'dashboard.mjs'),
  'utf8',
);
const webCanarySource = await readFile(
  join(repoRoot, 'ops', 'ro-stack', 'persistent-agent', 'web-canary.mjs'),
  'utf8',
);
const appSource = await readFile(
  join(repoRoot, 'ops', 'ro-stack', 'dashboard', 'app.js'),
  'utf8',
);
const checks = [];
function check(label, fn) {
  try {
    fn();
    checks.push({ label, ok: true });
    console.log(`PASS  ${label}`);
  } catch (error) {
    checks.push({ label, ok: false, error: error.message });
    console.log(`FAIL  ${label}: ${error.message}`);
  }
}

const allowlisted = { allowed: true, reason: null };

const legacyRow = {
  agentEnabled: false,
  controlOwner: 'OPENKORE',
  ownershipState: 'OPENKORE',
  agentMode: 'PERSISTENT_IDLE',
  runtimeState: 'INACTIVE',
  revision: 13,
};
const idleAgentRow = {
  agentEnabled: true,
  controlOwner: 'SERVER_AGENT',
  ownershipState: 'SERVER_AGENT',
  agentMode: 'PERSISTENT_IDLE',
  runtimeState: 'ACTIVE',
  revision: 40,
  targetMap: 'prt_fild05',
  targetRules: JSON.stringify({ mobId: 1076 }),
};
const farmingRow = {
  ...idleAgentRow,
  agentMode: 'AUTO_FARM',
  taskType: 'farm',
  taskPhase: 'combat',
  revision: 41,
};
const farmTarget = { targetMap: 'prt_fild05', mobId: 1076 };

check('legacy OPENKORE character is reported as OPENKORE', () => {
  const status = createControllerStatus({
    charId: 150032,
    stateRow: legacyRow,
    rollout: allowlisted,
  });
  assert.equal(status.controller, 'OPENKORE');
  assert.equal(status.available, true);
  assert.equal(status.canary, true);
  assert.equal(status.actions.claim, true);
  assert.equal(status.actions.startFarm, false);
  assert.equal(status.actions.stopFarm, false);
  assert.equal(status.actions.release, false);
});

check('claim is not legal while the agent is already enabled', () => {
  const status = createControllerStatus({
    charId: 150032,
    stateRow: { ...legacyRow, agentEnabled: true },
    rollout: allowlisted,
  });
  assert.equal(status.actions.claim, false);
});

check('non-allowlisted character exposes no SERVER_AGENT actions', () => {
  const status = createControllerStatus({
    charId: 9,
    stateRow: legacyRow,
    rollout: { allowed: false, reason: 'rollout_not_allowlisted' },
  });
  assert.equal(status.canary, false);
  assert.equal(status.actions.claim, false);
  assert.equal(status.actions.startFarm, false);
  assert.equal(status.actions.stopFarm, false);
  assert.equal(status.actions.release, false);
  assert.equal(status.controller, 'OPENKORE');
});

check('claimed idle agent may start farm and release', () => {
  const status = createControllerStatus({
    charId: 150032,
    stateRow: idleAgentRow,
    rollout: allowlisted,
    farmTarget,
  });
  assert.equal(status.controller, 'SERVER_AGENT');
  assert.equal(status.actions.claim, false);
  assert.equal(status.actions.startFarm, true);
  assert.equal(status.actions.stopFarm, false);
  assert.equal(status.actions.release, true);
});

check('start farm is blocked when no server-side farm target resolves', () => {
  const status = createControllerStatus({
    charId: 150032,
    stateRow: idleAgentRow,
    rollout: allowlisted,
    farmTarget: null,
  });
  assert.equal(status.actions.startFarm, false);
  assert.equal(status.actionBlockers.startFarm, 'farm_target_unresolved');
});

check('farming agent may stop but not start again', () => {
  const status = createControllerStatus({
    charId: 150032,
    stateRow: farmingRow,
    rollout: allowlisted,
    farmTarget,
  });
  assert.equal(status.actions.startFarm, false);
  assert.equal(status.actions.stopFarm, true);
  assert.equal(status.actionBlockers.startFarm, 'task_already_active');
  assert.equal(status.agentMode, 'AUTO_FARM');
  assert.equal(status.taskPhase, 'combat');
});

check('recovery/supply automatic modes are surfaced verbatim', () => {
  const status = createControllerStatus({
    charId: 150032,
    stateRow: { ...farmingRow, agentMode: 'AUTO_FARM', taskPhase: 'RECOVERING' },
    rollout: allowlisted,
    farmTarget,
  });
  assert.equal(status.agentMode, 'AUTO_FARM');
  assert.equal(status.taskPhase, 'RECOVERING');
  assert.equal(status.runtimeState, 'ACTIVE');
});

check('unavailable status never claims OPENKORE ownership', () => {
  const status = createUnavailableControllerStatus(150032, 'agent_status_unavailable');
  assert.equal(status.available, false);
  assert.equal(status.controlOwner, null);
  assert.equal(status.controller, undefined);
  assert.equal(status.actions.claim, false);
  assert.equal(status.actions.startFarm, false);
  assert.equal(status.actions.stopFarm, false);
  assert.equal(status.actions.release, false);
  assert.equal(status.unavailableReason, 'agent_status_unavailable');
});

check('farm target prefers persisted agent intent over grind config', () => {
  assert.deepEqual(
    resolveFarmTarget({
      stateRow: idleAgentRow,
      grindTarget: { mapId: 'pay_dun00', mobId: 1002 },
    }),
    { targetMap: 'prt_fild05', mobId: 1076 },
  );
});

check('farm target falls back to dashboard grind config', () => {
  assert.deepEqual(
    resolveFarmTarget({
      stateRow: { ...idleAgentRow, targetMap: null, targetRules: null },
      grindTarget: { mapId: 'pay_dun00', mobId: 1002 },
    }),
    { targetMap: 'pay_dun00', mobId: 1002 },
  );
});

check('farm target is unresolved when either field is missing', () => {
  assert.equal(resolveFarmTarget({ stateRow: null, grindTarget: null }), null);
  assert.equal(
    resolveFarmTarget({ stateRow: null, grindTarget: { mapId: 'pay_dun00' } }),
    null,
  );
  assert.equal(
    resolveFarmTarget({ stateRow: null, grindTarget: { mobId: 1002 } }),
    null,
  );
});

check('the W1 action set is exactly four fixed actions', () => {
  assert.deepEqual([...W1_ACTIONS].sort(), [
    'claim_agent',
    'release_agent',
    'start_farm',
    'stop_farm',
  ]);
  assert.equal(isW1Action('claim_agent'), true);
  assert.equal(isW1Action('start_farm'), true);
  assert.equal(isW1Action('stop_farm'), true);
  assert.equal(isW1Action('release_agent'), true);
});

check('arbitrary or raw commands are rejected', () => {
  for (const action of [
    'start_quest_sequence',
    'service_shop_buy',
    'talk_to_npc',
    'dialog_select',
    'cancel_task',
    'stop',
    "__RAW__ pc_useitem 501",
    '',
  ])
    assert.equal(isW1Action(action), false, `${action} must be rejected`);
  assert.throws(() => buildW1CommandPayload('start_quest'), /invalid_w1_action/);
  assert.throws(() => buildW1CommandPayload('__RAW__'), /invalid_w1_action/);
});

check('W1 payloads are typed and minimal', () => {
  assert.deepEqual(buildW1CommandPayload(W1_ACTION.CLAIM_AGENT), {});
  assert.deepEqual(buildW1CommandPayload(W1_ACTION.RELEASE_AGENT), {});
  assert.deepEqual(buildW1CommandPayload(W1_ACTION.STOP_FARM), {});
  assert.deepEqual(
    buildW1CommandPayload(W1_ACTION.START_FARM, { farmTarget }),
    {
      targetMap: 'prt_fild05',
      mobId: 1076,
      lootEnabled: true,
      survivalEnabled: true,
      deathRecoveryEnabled: true,
    },
  );
  assert.throws(
    () => buildW1CommandPayload(W1_ACTION.START_FARM, { farmTarget: null }),
    /farm_target_unresolved/,
  );
  assert.throws(
    () =>
      buildW1CommandPayload(W1_ACTION.START_FARM, {
        farmTarget: { targetMap: 'prt_fild05', mobId: 0 },
      }),
    /farm_target_unresolved/,
  );
});

check('expected transitions match authoritative ownership model', () => {
  assert.deepEqual(expectedTransition('claim_agent'), {
    ownershipState: 'SERVER_AGENT',
    agentMode: 'PERSISTENT_IDLE',
  });
  assert.deepEqual(expectedTransition('start_farm'), {
    ownershipState: 'SERVER_AGENT',
    agentMode: 'AUTO_FARM',
  });
  assert.deepEqual(expectedTransition('release_agent'), {
    controlOwner: 'OPENKORE',
    ownershipState: 'OPENKORE',
  });
});

check('dashboard wires the canary adapter without a global OpenKore switch', () => {
  assert.ok(dashboardSource, 'dashboard source not loaded');
  assert.ok(dashboardSource.includes("persistent-agent/web-canary.mjs"));
  // The canary route is per character.
  assert.ok(
    dashboardSource.includes(
      '\\/api\\/ro\\/agents\\/(\\d+)\\/controller',
    ),
    'per-character controller route missing',
  );
  // Existing OpenKore automation path is preserved.
  assert.ok(
    dashboardSource.includes('await setAutomationIntent(account.accountId, true)'),
    'legacy automation start path missing',
  );
  assert.ok(
    dashboardSource.includes('await startWorker(account)'),
    'legacy OpenKore worker start missing',
  );
  // Authority comes from the ownership row, never from a page mode.
  assert.ok(
    dashboardSource.includes('persistent_agent_state WHERE char_id='),
    'authoritative ownership read missing',
  );
});

// --- Live-status read model recurrence tests -------------------------------
// These assertions require actual observed value / phase / freshness change.
// Weak freshness checks (distinct-count or "contains a digit") are not used.

const NOW = Date.parse('2026-09-17T02:00:01.000Z');
const liveRow = (overrides = {}) => ({
  charId: 150067,
  accountId: 2000099,
  revision: 41,
  resident: true,
  hp: 100,
  maxHp: 133,
  sp: 30,
  maxSp: 40,
  zeny: 5000,
  map: 'prt_fild05',
  x: 100,
  y: 200,
  runtimePhase: 'AUTO_FARM',
  supplyItemId: 501,
  supplyItemAmount: 12,
  updatedAt: '2026-09-17 02:00:00.750',
  ageMs: 250,
  ...overrides,
});

check('live HP changes actually change the Web-readable snapshot value', () => {
  const before = createLiveStatusView(liveRow({ hp: 100 }), { now: NOW });
  const after = createLiveStatusView(liveRow({ hp: 43 }), { now: NOW });
  assert.equal(before.hp, 100);
  assert.equal(after.hp, 43);
  assert.notEqual(before.hp, after.hp);
  assert.equal(before.revision, after.revision, 'value change is not a revision change');
});

check('live position changes actually change the Web-readable snapshot value', () => {
  const before = createLiveStatusView(liveRow({ x: 100, y: 200 }), { now: NOW });
  const after = createLiveStatusView(liveRow({ x: 137, y: 58 }), { now: NOW });
  assert.notEqual(`${before.x},${before.y}`, `${after.x},${after.y}`);
  assert.equal(after.map, 'prt_fild05');
});

check('live SP / Zeny / supply amount are observed values, not placeholders', () => {
  const view = createLiveStatusView(
    liveRow({ sp: 7, maxSp: 40, zeny: 4870, supplyItemAmount: 15 }),
    { now: NOW },
  );
  assert.equal(view.sp, 7);
  assert.equal(view.zeny, 4870);
  assert.equal(view.supplyItemAmount, 15);
  assert.equal(view.supplyItemId, 501);
  assert.equal(view.source, LIVE_STATUS_SOURCE);
  assert.equal(view.fresh, true);
});

check('RECOVERING is a real exported phase', () => {
  assert.equal(
    createLiveStatusView(liveRow({ runtimePhase: 'RECOVERING', hp: 43 }), { now: NOW }).phase,
    'RECOVERING',
  );
});

check('SUPPLY is a real exported phase', () => {
  assert.equal(
    createLiveStatusView(liveRow({ runtimePhase: 'SUPPLY' }), { now: NOW }).phase,
    'SUPPLY',
  );
});

check('RETURN_TO_FARM transitions back to AUTO_FARM visibly', () => {
  const returning = createLiveStatusView(
    liveRow({ runtimePhase: 'RETURN_TO_FARM', revision: 44, supplyItemAmount: 15, zeny: 4870 }),
    { now: NOW },
  );
  const farming = createLiveStatusView(
    liveRow({ runtimePhase: 'AUTO_FARM', revision: 45, supplyItemAmount: 15, zeny: 4870 }),
    { now: NOW },
  );
  assert.equal(returning.phase, 'RETURN_TO_FARM');
  assert.equal(farming.phase, 'AUTO_FARM');
  assert.notEqual(returning.phase, farming.phase);
  assert.equal(farming.supplyItemAmount, returning.supplyItemAmount);
});

check('stale / unavailable snapshots are explicit and never faked as live', () => {
  const stale = createLiveStatusView(liveRow({ ageMs: 60_000 }), { now: NOW });
  assert.equal(stale.fresh, false);
  assert.equal(stale.stale, true);
  assert.equal(stale.reason, 'live_status_stale');
  const offline = createLiveStatusView(liveRow({ resident: false, ageMs: 100 }), { now: NOW });
  assert.equal(offline.fresh, false);
  assert.equal(offline.reason, 'live_status_not_resident');
  const missing = createLiveStatusView(null, { now: NOW });
  assert.equal(missing.available, false);
  assert.equal(missing.fresh, false);
  assert.equal(missing.reason, 'live_status_unavailable');
});

check('controller status surfaces the normalized live snapshot', () => {
  const liveStatus = createLiveStatusView(liveRow({ hp: 51 }), { now: NOW });
  const status = createControllerStatus({
    charId: 150067,
    stateRow: farmingRow,
    rollout: allowlisted,
    farmTarget,
    liveStatus,
  });
  assert.equal(status.liveStatus.hp, 51);
  assert.equal(status.liveStatus.phase, 'AUTO_FARM');
  assert.equal(status.controller, 'SERVER_AGENT');
  assert.equal(
    createUnavailableControllerStatus(150067, 'agent_status_unavailable').liveStatus,
    null,
  );
});

check('browser / dashboard read path has no write authority over the live model', () => {
  for (const source of [dashboardSource, webCanarySource, appSource]) {
    assert.ok(!/INSERT\s+INTO\s+`?persistent_agent_live_status/i.test(source));
    assert.ok(!/UPDATE\s+`?persistent_agent_live_status/i.test(source));
    assert.ok(!/DELETE\s+FROM\s+`?persistent_agent_live_status/i.test(source));
  }
  assert.ok(
    dashboardSource.includes('FROM persistent_agent_live_status'),
    'dashboard live-status read missing',
  );
});

check('non-canary OpenKore live path stays preferred and unchanged', () => {
  assert.ok(dashboardSource.includes('async function currentStatusSnapshot('));
  assert.ok(dashboardSource.includes("path = join(instancesRoot, id, 'status.json')"));
  const resolver = dashboardSource.slice(
    dashboardSource.indexOf('async function currentCharacterLiveSnapshot'),
    dashboardSource.indexOf('async function readCharacterControllerStatus'),
  );
  assert.ok(resolver.includes('currentStatusSnapshot'), 'OpenKore snapshot must be consulted');
  assert.ok(
    resolver.includes('if (openkoreSnapshot) return openkoreSnapshot;'),
    'OpenKore snapshot must win when present',
  );
  assert.ok(
    resolver.indexOf('openkoreSnapshot') < resolver.indexOf('readCharacterControllerStatus'),
    'canary live model is only a fallback',
  );
});

const failures = checks.filter((entry) => !entry.ok);
console.log(
  `\nweb-canary contract: ${checks.length - failures.length}/${checks.length} passed`,
);
if (failures.length) {
  for (const failure of failures) console.log(` - ${failure.label}: ${failure.error}`);
  process.exitCode = 1;
}
