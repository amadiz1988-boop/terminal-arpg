import { describe, expect, it } from 'vitest';
import { LifeStateStore } from '../../../game/autonomous-character/persistence/store';
import { createHumanAutonomyGrant, lifeDirectorAuthority } from '../../../game/autonomous-character/autonomy';
import type { LifeDirectorAuthorityContext } from '../../../game/autonomous-character/autonomy';

const disconnected: LifeDirectorAuthorityContext = {
  runtime: { controlOwner: 'NONE', runtimeState: 'OFFLINE' },
  playerConnected: false,
};
const reconnected: LifeDirectorAuthorityContext = {
  runtime: { controlOwner: 'PLAYER_CLIENT', runtimeState: 'ONLINE' },
  playerConnected: true,
};

const CHAR = 'human-1';

function grant(offlineLifeOptIn: boolean) {
  return createHumanAutonomyGrant({
    characterId: CHAR,
    level: 'LEVEL_3_OFFLINE_LIFE_AUTONOMY',
    grantedBy: 'PLAYER',
    offlineLifeOptIn,
  });
}

describe('AC2 Part 15 — HUMAN_PLAYER autonomy hard invariant', () => {
  it('LEVEL_3 with opt_in=false + disconnect => Life Director authority NO', () => {
    const g = grant(false);
    expect(g.level).toBe('LEVEL_2_FARM_AUTONOMY');
    expect(lifeDirectorAuthority('HUMAN_PLAYER', g, disconnected)).toEqual({
      allowed: false,
      reason: 'HUMAN_AUTONOMY_LEVEL_LEVEL_2_FARM_AUTONOMY_NO_LIFE_DIRECTOR',
    });
  });

  it('LEVEL_3 with opt_in=true + disconnect => Life Director authority YES', () => {
    const g = grant(true);
    expect(g.offlineLifeOptIn).toBe(true);
    expect(lifeDirectorAuthority('HUMAN_PLAYER', g, disconnected)).toEqual({
      allowed: true,
      reason: 'HUMAN_GRANTED_OFFLINE_LIFE_AUTONOMY',
    });
  });

  it('player reconnect / manual takeover revokes authority immediately', () => {
    const store = new LifeStateStore();
    store.setAutonomy(grant(true));
    // Reconnect must not require a persisted mutation to revoke authority.
    expect(lifeDirectorAuthority('HUMAN_PLAYER', grant(true), reconnected)).toEqual({
      allowed: false,
      reason: 'PLAYER_CLIENT_HAS_CONTROL',
    });
    // Persisted opt-in is unchanged and only the player may change it.
    expect(store.getAutonomy(CHAR)?.offlineLifeOptIn).toBe(true);
  });

  it('disconnect/reconnect never mutates the persisted autonomy grant', () => {
    const store = new LifeStateStore();
    store.setAutonomy(grant(true));
    const before = store.toJSON();
    // Evaluate authority in both connection states; no store writes occur.
    lifeDirectorAuthority('HUMAN_PLAYER', grant(true), disconnected);
    lifeDirectorAuthority('HUMAN_PLAYER', grant(true), reconnected);
    expect(store.toJSON()).toBe(before);
  });
});
