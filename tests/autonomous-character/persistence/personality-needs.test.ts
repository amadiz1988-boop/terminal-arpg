import { describe, expect, it } from 'vitest';
import { LifeStateStore } from '../../../game/autonomous-character/persistence/store';
import { CURRENT_MODEL_VERSIONS } from '../../../game/autonomous-character/persistence/versions';
import {
  NEED_CATCHUP_MAX_TICKS,
  applyElapsedPassive,
  evaluateNeeds,
} from '../../../game/autonomous-character/persistence/needs-checkpoint';
import { createTraits } from '../../../game/autonomous-character/personality';
import { createNeeds } from '../../../game/autonomous-character/needs';
import { TRAIT_NAMES } from '../../../game/autonomous-character/types';

const NOW = '2026-01-01T00:00:00.000Z';

describe('AC2 Part 3 — personality persistence', () => {
  it('stores one versioned row per trait (not an opaque blob)', () => {
    const store = new LifeStateStore();
    const traits = createTraits({ Sociability: 71, Empathy: 88 });
    store.setPersonality('c1', traits, CURRENT_MODEL_VERSIONS.personalityModelVersion, NOW, 100);

    const rows = store.personalityRows('c1');
    expect(rows).toHaveLength(TRAIT_NAMES.length);
    for (const row of rows) {
      expect(row.modelVersion).toBe(CURRENT_MODEL_VERSIONS.personalityModelVersion);
      expect(typeof row.value).toBe('number');
      expect(row.lastUpdatedAt).toBe(NOW);
    }
    expect(store.getPersonalityTrait('c1', 'Sociability')?.value).toBe(71);
    expect(store.getTraits('c1')).toEqual(traits);
  });

  it('survives snapshot/restore', () => {
    const store = new LifeStateStore();
    const traits = createTraits({ Ambition: 80 });
    store.setPersonality('c1', traits, CURRENT_MODEL_VERSIONS.personalityModelVersion, NOW);
    const restored = LifeStateStore.fromJSON(store.toJSON());
    expect(restored.getTraits('c1')).toEqual(traits);
  });
});

describe('AC2 Part 4 — checkpointed needs', () => {
  it('derives elapsed passive change deterministically', () => {
    const needs = createNeeds({ Social: 40 });
    const a = applyElapsedPassive(needs, 10, CURRENT_MODEL_VERSIONS.needModelVersion);
    const b = applyElapsedPassive(needs, 10, CURRENT_MODEL_VERSIONS.needModelVersion);
    expect(a).toEqual(b);
    expect(a.Social).toBeGreaterThanOrEqual(needs.Social);
  });

  it('bounds catch-up so a long offline gap cannot saturate needs', () => {
    const needs = createNeeds();
    const huge = applyElapsedPassive(needs, NEED_CATCHUP_MAX_TICKS * 10);
    const capped = applyElapsedPassive(needs, NEED_CATCHUP_MAX_TICKS);
    expect(huge).toEqual(capped);
  });

  it('evaluation is idempotent for the same tick and preserves restart state', () => {
    const store = new LifeStateStore();
    store.setNeeds({
      characterId: 'c1',
      values: createNeeds({ Wealth: 20 }),
      modelVersion: CURRENT_MODEL_VERSIONS.needModelVersion,
      lastEvaluatedAt: NOW,
      lastEvaluatedTick: 0,
    });
    const record = store.getNeeds('c1')!;
    const once = evaluateNeeds(record, 96, NOW);
    const twice = evaluateNeeds(once, 96, NOW);
    expect(twice.values).toEqual(once.values);
    expect(twice.lastEvaluatedTick).toBe(96);

    // Restart recovery: state round-trips exactly.
    store.setNeeds(once);
    const restored = LifeStateStore.fromJSON(store.toJSON());
    expect(restored.getNeeds('c1')).toEqual(once);
  });
});
