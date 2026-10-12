// Deterministic (no live rAthena) tests for the NO_KILL_ROUTE sub-phase
// orchestration: bridge translation + Assassin adapter phase transitions.
import assert from 'node:assert/strict';
import {
  ServerAgentQuestBridge,
  translateQuestObjective,
} from '../ops/ro-stack/quest-runtime/server-agent-bridge.mjs';
import {
  AssassinNoKillPhase,
  AssassinPhase,
  reconcileAssassinState,
} from '../ops/ro-stack/quest-runtime/assassin-adapter.mjs';

let cases = 0;
const ok = (name) => {
  cases += 1;
  console.log(`PASS ${name}`);
};

const startObjective = (noKillPhase) => ({
  type: 'NO_KILL_ROUTE',
  action: 'no_kill_start',
  serverCommand: { name: 'terminal_assassin_sync', arguments: ['no_kill_start'] },
  completionMode: 'SERVER_AUTHORITY',
  map: 'in_moc_16',
  x: 87,
  y: 48,
  range: 3,
  completionQuestId: 8005,
  noKillPhase,
});

function assassinState(noKillPhase, extra = {}) {
  return {
    assassin: {
      phase: AssassinPhase.NO_KILL_ACTIVE,
      noKillPhase,
      results: { precision: true },
    },
    currentObjective: startObjective(noKillPhase),
    questStatus: 'TRIAL_ACTIVE',
    questSessionId: 'unit-session',
    objectiveGeneration: 1,
    checkpoint: null,
    completedSteps: [],
    combatPolicy: { mode: 'NO_ATTACK', targets: [] },
    previousCombatPolicy: { mode: 'NORMAL', targets: [] },
    agentLease: {
      questSessionId: 'unit-session',
      objectiveId: 'assassin.no_kill_trial',
      generation: 1,
      sourceRevision: 1,
    },
    missionStage: { type: 'TRIAL', title: '潛行生存試煉' },
    interruptPolicy: 'LOCKED',
    ...extra,
  };
}

// 1. START_PENDING translates to exactly one run_server_command(no_kill_start).
const startTranslation = translateQuestObjective(startObjective('START_PENDING'));
assert.equal(startTranslation.action, 'run_server_command');
assert.equal(startTranslation.payload.command, 'terminal_assassin_sync');
assert.equal(startTranslation.payload.arguments, 'no_kill_start');
ok('start_pending_dispatches_one_start_command');

// 2. Same reconcile without authoritative progress does not duplicate/advance.
const noProgress = reconcileAssassinState(assassinState('START_PENDING'), {
  variables: { ASSIN_Q: 3 },
  questStates: {},
  items: {},
  map: 'in_moc_16',
});
assert.equal(noProgress.assassin.noKillPhase, 'START_PENDING');
ok('no_authoritative_progress_no_advance_no_duplicate');

// 3. ASSIN_Q >= 4 advances to NAVIGATING.
const advanced = reconcileAssassinState(assassinState('START_PENDING'), {
  variables: { ASSIN_Q: 4 },
  questStates: {},
  items: {},
  map: 'in_moc_16',
});
assert.equal(advanced.assassin.noKillPhase, AssassinNoKillPhase.NAVIGATING);
assert.equal(advanced.currentObjective.noKillPhase, AssassinNoKillPhase.NAVIGATING);
ok('assin_q_ge_4_advances_to_navigating');

// 4. NAVIGATING translates to start_navigation(route).
const navTranslation = translateQuestObjective(startObjective('NAVIGATING'));
assert.equal(navTranslation.action, 'start_navigation');
assert.deepEqual(navTranslation.payload.route, [{ map: 'in_moc_16', x: 87, y: 48 }]);
ok('navigating_dispatches_navigation');

// 5. Same-map equality is NOT arrival: the route starts and ends on in_moc_16,
//    so the start position must not advance the phase.
const sameMapNoProgress = reconcileAssassinState(assassinState('NAVIGATING'), {
  variables: { ASSIN_Q: 4 },
  questStates: {},
  items: {},
  map: 'in_moc_16',
  x: 87,
  y: 102,
});
assert.equal(sameMapNoProgress.assassin.noKillPhase, AssassinNoKillPhase.NAVIGATING);
ok('same_map_start_position_does_not_advance');

// 5b. Missing authoritative position fails closed (no false arrival).
const missingPosition = reconcileAssassinState(assassinState('NAVIGATING'), {
  variables: { ASSIN_Q: 4 },
  questStates: {},
  items: {},
  map: 'in_moc_16',
});
assert.equal(missingPosition.assassin.noKillPhase, AssassinNoKillPhase.NAVIGATING);
ok('missing_authoritative_position_does_not_advance');

// 5c. Authoritative arrival within the objective tolerance advances.
const arrived = reconcileAssassinState(assassinState('NAVIGATING'), {
  variables: { ASSIN_Q: 4 },
  questStates: {},
  items: {},
  map: 'in_moc_16',
  x: 87,
  y: 46,
});
assert.equal(arrived.assassin.noKillPhase, AssassinNoKillPhase.RECONCILING);
ok('authoritative_destination_arrival_advances_to_reconciling');

// 6. RECONCILING emits no fake finish command (reconcile-only).
const reconcileTranslation = translateQuestObjective(startObjective('RECONCILING'));
assert.deepEqual(reconcileTranslation, { reconcileOnly: true });
const enqueued = [];
const bridge = new ServerAgentQuestBridge({
  enqueueCommand: async (command) => enqueued.push(command),
  readAgentStateRevision: async () => 7,
});
const reconcileDispatch = await bridge.dispatch(
  assassinState('RECONCILING', { charId: 1, accountId: 1 }),
);
assert.equal(reconcileDispatch.reconcileOnly, true);
assert.equal(reconcileDispatch.commandId, null);
assert.equal(enqueued.length, 0);
ok('reconciling_no_fake_finish_command_and_no_enqueue');

// 7. ASSIN_Q >= 5 + quest 8005 completes the objective (advances to MAZE).
const completed = reconcileAssassinState(
  assassinState('RECONCILING'),
  { variables: { ASSIN_Q: 5 }, questStates: { 8005: 1 }, items: {}, map: 'in_moc_16' },
);
assert.equal(completed.assassin.phase, AssassinPhase.MAZE);
assert.equal(completed.assassin.results.noKill, true);
ok('assin_q_ge_5_and_quest8005_completes');

// 8. Stale/unavailable revision is rejected at dispatch time.
const staleBridge = new ServerAgentQuestBridge({
  enqueueCommand: async () => {
    throw new Error('should_not_enqueue');
  },
  readAgentStateRevision: async () => Number.NaN,
});
await assert.rejects(
  () => staleBridge.dispatch(assassinState('START_PENDING', { charId: 1, accountId: 1 })),
  /AGENT_STATE_UNAVAILABLE/,
);
ok('stale_revision_rejected');

// 9. Duplicate-safe: after START_PENDING advances, the persisted phase drives
//    NAVIGATING, so the start command is not re-issued by the next dispatch.
const afterAdvance = reconcileAssassinState(assassinState('START_PENDING'), {
  variables: { ASSIN_Q: 4 },
  questStates: {},
  items: {},
  map: 'in_moc_16',
});
assert.equal(afterAdvance.currentObjective.noKillPhase, 'NAVIGATING');
const nextAction = translateQuestObjective(afterAdvance.currentObjective);
assert.equal(nextAction.action, 'start_navigation');
ok('duplicate_request_does_not_reissue_start_after_advance');

// 10. Restart/reload from each persisted sub-phase produces the same next action.
assert.equal(translateQuestObjective(startObjective('START_PENDING')).action, 'run_server_command');
assert.equal(translateQuestObjective(startObjective('NAVIGATING')).action, 'start_navigation');
assert.deepEqual(translateQuestObjective(startObjective('RECONCILING')), { reconcileOnly: true });
ok('restart_from_each_persisted_subphase_same_next_action');

// 11. Player takeover / trial interruption cannot continue a stale phase.
const interrupted = reconcileAssassinState(
  assassinState('NAVIGATING', { questStatus: 'TRIAL_FAILED' }),
  { variables: { ASSIN_Q: 4 }, questStates: {}, items: {}, map: 'in_moc_16' },
);
assert.equal(interrupted.assassin.phase, AssassinPhase.NO_KILL_READY);
assert.equal(interrupted.currentObjective, null);
ok('player_takeover_interrupt_safely_resets');

// Fail-closed: unknown sub-phase and missing route/command.
assert.throws(() => translateQuestObjective(startObjective('BOGUS')), /QUEST_NO_KILL_PHASE_INVALID/);
assert.throws(
  () => translateQuestObjective({ ...startObjective('START_PENDING'), serverCommand: null }),
  /QUEST_SERVER_COMMAND_MISSING/,
);
assert.throws(
  () => translateQuestObjective({ ...startObjective('NAVIGATING'), map: '' }),
  /QUEST_GO_MAP_INVALID/,
);
ok('unknown_phase_and_missing_route_fail_closed');

console.log(`P2I_NO_KILL_DETERMINISTIC_PASS cases=${cases}`);
