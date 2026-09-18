import { describe, expect, it, vi } from 'vitest';
import {
  ServerAgentQuestBridge,
  translateQuestObjective,
} from '../../ops/ro-stack/quest-runtime/server-agent-bridge.mjs';

const lease = {
  questSessionId: 'session-1',
  objectiveId: 'objective-1',
  generation: 1,
  sourceRevision: 1,
};

const state = (objective) => ({
  charId: 1500001,
  accountId: 2000001,
  agentLease: lease,
  currentObjective: objective,
  missionStage: { type: 'DIALOG' },
  interruptPolicy: 'LOCKED',
  combatPolicy: { mode: 'NORMAL', targets: [], names: [] },
});

describe('translateQuestObjective', () => {
  it('maps a SERVER_COMMAND objective to the generic run_server_command primitive', () => {
    expect(
      translateQuestObjective({
        type: 'SERVER_COMMAND',
        serverCommand: { name: 'terminal_assassin_sync', arguments: ['commit'] },
      }),
    ).toEqual({
      action: 'run_server_command',
      payload: { command: 'terminal_assassin_sync', arguments: 'commit' },
    });
  });

  it('maps a threat-free GO_MAP objective to start_navigation', () => {
    expect(
      translateQuestObjective({ type: 'GO_MAP', map: 'in_rogue', x: 370, y: 320 }),
    ).toEqual({
      action: 'start_navigation',
      payload: { route: [{ map: 'in_rogue', x: 370, y: 320 }] },
    });
  });

  it('fails closed for objectives with no native primitive or non-native semantics', () => {
    expect(() => translateQuestObjective({ type: 'NO_KILL_ROUTE' })).toThrow(
      /QUEST_NO_KILL_PHASE_INVALID/,
    );
    expect(() => translateQuestObjective({ type: 'SUPPLY' })).toThrow(
      /QUEST_OBJECTIVE_NOT_NATIVE/,
    );
    expect(() =>
      translateQuestObjective({
        type: 'GO_MAP',
        map: 'in_rogue',
        x: 1,
        y: 1,
        unavoidableThreatPolicy: 'REROUTE',
      }),
    ).toThrow(/QUEST_GO_MAP_THREAT_POLICY_NOT_NATIVE/);
  });

  it('rejects malformed server command identities before they reach the queue', () => {
    expect(() =>
      translateQuestObjective({
        type: 'SERVER_COMMAND',
        serverCommand: { name: 'terminal_assassin_sync', arguments: ['bad arg'] },
      }),
    ).toThrow(/QUEST_SERVER_COMMAND_ARGUMENTS_INVALID/);
    expect(() =>
      translateQuestObjective({
        type: 'SERVER_COMMAND',
        serverCommand: { name: 'DROP TABLE', arguments: [] },
      }),
    ).toThrow(/QUEST_SERVER_COMMAND_INVALID/);
  });
});

describe('ServerAgentQuestBridge', () => {
  it('enqueues a persistent_agent_command at the authoritative agent revision', async () => {
    const enqueueCommand = vi.fn(async () => {});
    const bridge = new ServerAgentQuestBridge({
      enqueueCommand,
      readAgentStateRevision: async () => 42,
    });
    const dispatch = await bridge.dispatch(
      state({
        type: 'SERVER_COMMAND',
        serverCommand: { name: 'terminal_assassin_sync', arguments: ['commit'] },
      }),
    );
    expect(dispatch.transport).toBe('persistent_agent_command');
    expect(dispatch.action).toBe('run_server_command');
    expect(enqueueCommand).toHaveBeenCalledTimes(1);
    const call = enqueueCommand.mock.calls[0][0];
    expect(call).toMatchObject({
      charId: 1500001,
      accountId: 2000001,
      action: 'run_server_command',
      expectedRevision: 42,
      payload: { command: 'terminal_assassin_sync', arguments: 'commit' },
    });
    expect(typeof call.commandId).toBe('string');
  });

  it('never dispatches when the agent read model has no revision', async () => {
    const enqueueCommand = vi.fn(async () => {});
    const bridge = new ServerAgentQuestBridge({
      enqueueCommand,
      readAgentStateRevision: async () => Number.NaN,
    });
    await expect(
      bridge.dispatch(
        state({
          type: 'SERVER_COMMAND',
          serverCommand: { name: 'terminal_assassin_sync', arguments: ['commit'] },
        }),
      ),
    ).rejects.toThrow(/AGENT_STATE_UNAVAILABLE/);
    expect(enqueueCommand).not.toHaveBeenCalled();
  });
});
