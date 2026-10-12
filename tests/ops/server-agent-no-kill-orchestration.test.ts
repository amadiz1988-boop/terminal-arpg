import { describe, expect, it } from 'vitest';
import {
  ServerAgentQuestBridge,
  translateQuestObjective,
} from '../../ops/ro-stack/quest-runtime/server-agent-bridge.mjs';
import {
  AssassinNoKillPhase,
  AssassinPhase,
  reconcileAssassinState,
} from '../../ops/ro-stack/quest-runtime/assassin-adapter.mjs';

function objective(noKillPhase) {
  return {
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
  };
}

function state(noKillPhase, extra = {}) {
  return {
    assassin: { phase: AssassinPhase.NO_KILL_ACTIVE, noKillPhase, results: {} },
    currentObjective: objective(noKillPhase),
    questStatus: 'TRIAL_ACTIVE',
    questSessionId: 's',
    objectiveGeneration: 1,
    completedSteps: [],
    checkpoint: null,
    combatPolicy: { mode: 'NO_ATTACK', targets: [] },
    previousCombatPolicy: { mode: 'NORMAL', targets: [] },
    agentLease: { questSessionId: 's', objectiveId: 'assassin.no_kill_trial', generation: 1, sourceRevision: 1 },
    missionStage: { type: 'TRIAL' },
    interruptPolicy: 'LOCKED',
    ...extra,
  };
}

const authority = (assinQ, quests = {}, map = 'in_moc_16', x = null, y = null) => ({
  variables: { ASSIN_Q: assinQ },
  questStates: quests,
  items: {},
  map,
  x,
  y,
});

describe('NO_KILL_ROUTE sub-phase orchestration', () => {
  it('translates each sub-phase to the correct generic primitive', () => {
    expect(translateQuestObjective(objective('START_PENDING'))).toMatchObject({
      action: 'run_server_command',
      payload: { command: 'terminal_assassin_sync', arguments: 'no_kill_start' },
    });
    expect(translateQuestObjective(objective('NAVIGATING'))).toMatchObject({
      action: 'start_navigation',
      payload: { route: [{ map: 'in_moc_16', x: 87, y: 48 }] },
    });
    expect(translateQuestObjective(objective('RECONCILING'))).toEqual({ reconcileOnly: true });
  });

  it('fails closed for unknown phase, missing command and missing route', () => {
    expect(() => translateQuestObjective(objective('BOGUS'))).toThrow(/QUEST_NO_KILL_PHASE_INVALID/);
    expect(() => translateQuestObjective({ ...objective('START_PENDING'), serverCommand: null })).toThrow(
      /QUEST_SERVER_COMMAND_MISSING/,
    );
    expect(() => translateQuestObjective({ ...objective('NAVIGATING'), map: '' })).toThrow(
      /QUEST_GO_MAP_INVALID/,
    );
  });

  it('does not enqueue a command while RECONCILING', async () => {
    const enqueued = [];
    const bridge = new ServerAgentQuestBridge({
      enqueueCommand: async (command) => enqueued.push(command),
      readAgentStateRevision: async () => 7,
    });
    const result = await bridge.dispatch(state('RECONCILING', { charId: 1, accountId: 1 }));
    expect(result.reconcileOnly).toBe(true);
    expect(result.commandId).toBeNull();
    expect(enqueued).toHaveLength(0);
  });

  it('rejects an unavailable revision', async () => {
    const bridge = new ServerAgentQuestBridge({
      enqueueCommand: async () => {},
      readAgentStateRevision: async () => Number.NaN,
    });
    await expect(bridge.dispatch(state('START_PENDING', { charId: 1, accountId: 1 }))).rejects.toThrow(
      /AGENT_STATE_UNAVAILABLE/,
    );
  });

  it('advances phases only on authoritative progress and completes on ASSIN_Q>=5 + quest 8005', () => {
    expect(reconcileAssassinState(state('START_PENDING'), authority(3)).assassin.noKillPhase).toBe(
      'START_PENDING',
    );
    expect(reconcileAssassinState(state('START_PENDING'), authority(4)).assassin.noKillPhase).toBe(
      AssassinNoKillPhase.NAVIGATING,
    );
    // Same map is not arrival: the route starts and ends on in_moc_16.
    expect(
      reconcileAssassinState(state('NAVIGATING', { completedSteps: [] }), authority(4)).assassin.noKillPhase,
    ).toBe(AssassinNoKillPhase.NAVIGATING);
    expect(
      reconcileAssassinState(state('NAVIGATING', { completedSteps: [] }), authority(4, {}, 'in_moc_16', 87, 102))
        .assassin.noKillPhase,
    ).toBe(AssassinNoKillPhase.NAVIGATING);
    // Authoritative arrival inside the objective tolerance advances.
    expect(
      reconcileAssassinState(state('NAVIGATING', { completedSteps: [] }), authority(4, {}, 'in_moc_16', 87, 46))
        .assassin.noKillPhase,
    ).toBe(AssassinNoKillPhase.RECONCILING);
    // Native completion while still NAVIGATING is also authoritative.
    expect(
      reconcileAssassinState(state('NAVIGATING', { completedSteps: [] }), authority(5, { 8005: 1 })).assassin
        .noKillPhase,
    ).toBe(AssassinNoKillPhase.RECONCILING);
    const done = reconcileAssassinState(state('RECONCILING'), authority(5, { 8005: 1 }));
    expect(done.assassin.phase).toBe(AssassinPhase.MAZE);
    expect(done.assassin.results.noKill).toBe(true);
  });

  it('resets safely on trial interruption', () => {
    const interrupted = reconcileAssassinState(
      state('NAVIGATING', { questStatus: 'TRIAL_FAILED' }),
      authority(4),
    );
    expect(interrupted.assassin.phase).toBe(AssassinPhase.NO_KILL_READY);
    expect(interrupted.currentObjective).toBeNull();
  });
});
