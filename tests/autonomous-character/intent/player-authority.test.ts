import { describe, expect, it } from 'vitest';
import { createHumanAutonomyGrant } from '../../../game/autonomous-character/autonomy';
import { LifeIntentAdapter } from '../../../game/autonomous-character/intent/adapter';
import {
  createClock,
  FakePersistentAgentPort,
  rejectionReason,
  makeContext,
  makeIntent,
  testCatalog,
} from './support/harness';

function build() {
  const clock = createClock();
  const port = new FakePersistentAgentPort();
  const adapter = new LifeIntentAdapter({
    port,
    catalog: testCatalog(),
    nowIso: clock.nowIso,
  });
  return { clock, port, adapter };
}

function humanGrant(level: Parameters<typeof createHumanAutonomyGrant>[0]['level'], optIn = false) {
  return createHumanAutonomyGrant({
    characterId: 'char-1',
    level,
    grantedBy: 'PLAYER',
    grantedAtTick: 0,
    offlineLifeOptIn: optIn,
  });
}

describe('AC3 Part C �?player authority', () => {
  it('forbids Life Director execution at LEVEL_0_MANUAL', () => {
    const { adapter } = build();
    const outcome = adapter.submit(
      makeIntent({ intentId: 'l0' }),
      makeContext({
        characterKind: 'HUMAN_PLAYER',
        autonomyGrant: humanGrant('LEVEL_0_MANUAL'),
      }),
    );
    expect(outcome.admitted).toBe(false);
    expect(rejectionReason(outcome)).toBe('AUTHORITY_LEVEL_0');
    expect(adapter.activeCount()).toBe(0);
  });

  it('allows only safety-scoped actions at LEVEL_1_SAFETY_ASSIST', () => {
    const { adapter } = build();
    const returnTown = adapter.submit(
      makeIntent({ intentId: 'l1-return', intentType: 'RETURN_TOWN', logicalDestination: 'town:prontera' }),
      makeContext({
        characterKind: 'HUMAN_PLAYER',
        autonomyGrant: humanGrant('LEVEL_1_SAFETY_ASSIST'),
      }),
    );
    expect(returnTown.admitted).toBe(true);

    const farm = adapter.submit(
      makeIntent({ intentId: 'l1-farm' }),
      makeContext({
        characterKind: 'HUMAN_PLAYER',
        autonomyGrant: humanGrant('LEVEL_1_SAFETY_ASSIST'),
      }),
    );
    expect(farm.admitted).toBe(false);
    expect(rejectionReason(farm)).toBe('AUTHORITY_CLAMPED');
  });

  it('allows farm/supply/navigation scope at LEVEL_2_FARM_AUTONOMY', () => {
    const { adapter } = build();
    const farm = adapter.submit(
      makeIntent({ intentId: 'l2-farm' }),
      makeContext({
        characterKind: 'HUMAN_PLAYER',
        autonomyGrant: humanGrant('LEVEL_2_FARM_AUTONOMY'),
      }),
    );
    expect(farm.admitted).toBe(true);
  });

  it('downgrades LEVEL_3 without opt-in and keeps it out of offline life autonomy', () => {
    const withoutOptIn = humanGrant('LEVEL_3_OFFLINE_LIFE_AUTONOMY', false);
    expect(withoutOptIn.level).toBe('LEVEL_2_FARM_AUTONOMY');
    const { adapter } = build();
    const outcome = adapter.submit(
      makeIntent({ intentId: 'l3-nooptin' }),
      makeContext({ characterKind: 'HUMAN_PLAYER', autonomyGrant: withoutOptIn }),
    );
    expect(outcome.admitted).toBe(true);
  });

  it('rejects autonomous intent while a player client is connected', () => {
    const { adapter } = build();
    const outcome = adapter.submit(
      makeIntent({ intentId: 'connected' }),
      makeContext({ characterKind: 'HUMAN_PLAYER', playerConnected: true }),
    );
    expect(outcome.admitted).toBe(false);
    expect(rejectionReason(outcome)).toBe('PLAYER_TAKEOVER');
  });

  it('interrupts an in-flight intent on manual takeover and returns authority', async () => {
    const { clock, port, adapter } = build();
    const submitted = adapter.submit(makeIntent({ intentId: 'takeover' }), makeContext());
    expect(submitted.admitted).toBe(true);
    await adapter.drain(clock.nowMs());
    expect(port.dispatched).toHaveLength(1);

    const takeover = await adapter.interruptForPlayerTakeover('char-1');
    expect(takeover.interrupted).toBe(true);
    expect(takeover.reasonCode).toBe('PLAYER_TAKEOVER');
    expect(adapter.lifecycleOf('takeover')?.state).toBe('INTERRUPTED');
    expect(adapter.activeCount()).toBe(0);
    expect(adapter.isPlayerAuthorityActive('char-1')).toBe(true);

    // New autonomous intents stay blocked until the player releases control.
    const blocked = adapter.submit(makeIntent({ intentId: 'after' }), makeContext());
    expect(blocked.admitted).toBe(false);
    expect(rejectionReason(blocked)).toBe('PLAYER_TAKEOVER');

    adapter.releasePlayerAuthority('char-1');
    const allowed = adapter.submit(makeIntent({ intentId: 'later' }), makeContext());
    expect(allowed.admitted).toBe(true);
  });
});
