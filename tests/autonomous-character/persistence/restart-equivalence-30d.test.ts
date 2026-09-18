import { describe, expect, it } from 'vitest';
import { PersistentLifeRuntime } from '../../../game/autonomous-character/sim/persistent-runtime';
import { ARCHETYPE_FIXTURES } from '../../../game/autonomous-character/fixtures/archetypes';

const SEED = 0xac2_2026;
const DAYS = 30;

const uninterrupted = new PersistentLifeRuntime({ seed: SEED }).run(DAYS, []);
const restarted = new PersistentLifeRuntime({ seed: SEED }).run(DAYS, [7, 14, 21]);

describe('AC2 Part 14 — 30-day restart equivalence', () => {
  it('same decision sequence hash as the uninterrupted run', () => {
    expect(restarted.decisionHash).toBe(uninterrupted.decisionHash);
    expect(restarted.decisionSequence.length).toBe(uninterrupted.decisionSequence.length);
  });

  it('produces byte-identical final persisted life state', () => {
    expect(restarted.store.toJSON()).toBe(uninterrupted.store.toJSON());
  });

  it('keeps personality, needs and relationships continuous (no reset)', () => {
    for (const fixture of ARCHETYPE_FIXTURES) {
      const id = fixture.id;
      expect(restarted.store.getTraits(id)).toEqual(uninterrupted.store.getTraits(id));
      expect(restarted.store.getNeeds(id)!.values).toEqual(
        uninterrupted.store.getNeeds(id)!.values,
      );
      expect(restarted.store.personalityRows(id)).toHaveLength(10);
      expect(restarted.store.getNeeds(id)!.lastEvaluatedTick).toBe(DAYS * 96 - 1);
    }
    expect(restarted.store.relationshipCount()).toBeGreaterThan(0);
    expect(restarted.store.relationshipCount()).toBe(uninterrupted.store.relationshipCount());
  });

  it('never loses or duplicates an applied event', () => {
    expect(restarted.ledger.size).toBe(uninterrupted.ledger.size);
    for (const fixture of ARCHETYPE_FIXTURES) {
      const ids = restarted.store.getCheckpoint(fixture.id).appliedEventIds;
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it('does not lose autonomy level', () => {
    for (const fixture of ARCHETYPE_FIXTURES) {
      expect(restarted.store.getAutonomy(fixture.id)).toEqual(
        uninterrupted.store.getAutonomy(fixture.id),
      );
    }
  });

  it('actually advanced needs and grew relationships over 30 days', () => {
    const fixture = ARCHETYPE_FIXTURES[0];
    const finalNeeds = restarted.store.getNeeds(fixture.id)!.values;
    const initialNeeds = fixture.needs;
    const changed = (Object.keys(initialNeeds) as (keyof typeof initialNeeds)[]).some(
      (key) => finalNeeds[key] !== initialNeeds[key],
    );
    expect(changed).toBe(true);
    expect(restarted.ledger.size).toBeGreaterThan(0);
  });
});
