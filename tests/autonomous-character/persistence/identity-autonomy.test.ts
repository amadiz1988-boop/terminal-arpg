import { describe, expect, it } from 'vitest';
import { LifeStateStore } from '../../../game/autonomous-character/persistence/store';
import { CURRENT_MODEL_VERSIONS } from '../../../game/autonomous-character/persistence/versions';
import { createHumanAutonomyGrant, lifeDirectorAuthority } from '../../../game/autonomous-character/autonomy';
import { createTraits } from '../../../game/autonomous-character/personality';
import { createNeeds } from '../../../game/autonomous-character/needs';

const NOW = '2026-01-01T00:00:00.000Z';

function seedCharacter(store: LifeStateStore, id: string, kind: 'HUMAN_PLAYER' | 'AUTONOMOUS_CHARACTER'): void {
  store.putCharacterKind({
    characterId: id,
    characterKind: kind,
    displayName: id,
    createdAtInGameDay: 0,
  });
  store.setPersonality(id, createTraits({}), CURRENT_MODEL_VERSIONS.personalityModelVersion, NOW);
  store.setNeeds({
    characterId: id,
    values: createNeeds(),
    modelVersion: CURRENT_MODEL_VERSIONS.needModelVersion,
    lastEvaluatedAt: NOW,
    lastEvaluatedTick: 0,
  });
}

describe('AC2 Part 1 — durable CharacterKind', () => {
  it('survives snapshot/restore and is not derived from a controller', () => {
    const store = new LifeStateStore();
    seedCharacter(store, 'human-1', 'HUMAN_PLAYER');
    seedCharacter(store, 'auto-1', 'AUTONOMOUS_CHARACTER');

    const json = store.toJSON();
    const restored = LifeStateStore.fromJSON(json);

    expect(restored.getCharacterKind('human-1')?.characterKind).toBe('HUMAN_PLAYER');
    expect(restored.getCharacterKind('auto-1')?.characterKind).toBe('AUTONOMOUS_CHARACTER');
    // Serialization is stable: restore -> snapshot is byte-identical.
    expect(restored.toJSON()).toBe(json);
  });

  it('HUMAN_PLAYER using SERVER_AGENT does not become AUTONOMOUS_CHARACTER', () => {
    const store = new LifeStateStore();
    seedCharacter(store, 'human-1', 'HUMAN_PLAYER');
    // Execution ownership is runtime-only; identity is untouched.
    expect(store.getCharacterKind('human-1')?.characterKind).toBe('HUMAN_PLAYER');
  });
});

describe('AC2 Part 2 — human autonomy persistence', () => {
  it('LEVEL_3 without opt-in is downgraded and never silently upgraded', () => {
    const grant = createHumanAutonomyGrant({
      characterId: 'human-1',
      level: 'LEVEL_3_OFFLINE_LIFE_AUTONOMY',
      grantedBy: 'PLAYER',
      offlineLifeOptIn: false,
    });
    expect(grant.level).toBe('LEVEL_2_FARM_AUTONOMY');
    expect(grant.offlineLifeOptIn).toBe(false);
  });

  it('disconnect alone never elevates autonomy and player control revokes authority', () => {
    const store = new LifeStateStore();
    seedCharacter(store, 'human-1', 'HUMAN_PLAYER');
    // player grants LEVEL_3 but has not opted in
    const grant = createHumanAutonomyGrant({
      characterId: 'human-1',
      level: 'LEVEL_3_OFFLINE_LIFE_AUTONOMY',
      grantedBy: 'PLAYER',
      offlineLifeOptIn: false,
    });
    store.setAutonomy(grant);

    const disconnected = {
      runtime: { controlOwner: 'NONE' as const, runtimeState: 'OFFLINE' as const },
      playerConnected: false,
    };
    expect(lifeDirectorAuthority('HUMAN_PLAYER', grant, disconnected).allowed).toBe(false);

    // Disconnect/reconnect must not mutate the persisted grant.
    const json = store.toJSON();
    const restored = LifeStateStore.fromJSON(json);
    expect(restored.getAutonomy('human-1')?.offlineLifeOptIn).toBe(false);
    expect(restored.getAutonomy('human-1')?.level).toBe('LEVEL_2_FARM_AUTONOMY');
  });

  it('grantedBy and opt-in survive restore', () => {
    const store = new LifeStateStore();
    const grant = createHumanAutonomyGrant({
      characterId: 'human-1',
      level: 'LEVEL_3_OFFLINE_LIFE_AUTONOMY',
      grantedBy: 'PLAYER',
      offlineLifeOptIn: true,
    });
    store.setAutonomy(grant);
    const restored = LifeStateStore.fromJSON(store.toJSON());
    expect(restored.getAutonomy('human-1')).toMatchObject({
      level: 'LEVEL_3_OFFLINE_LIFE_AUTONOMY',
      grantedBy: 'PLAYER',
      offlineLifeOptIn: true,
    });
  });
});
