import { describe, expect, it } from 'vitest';
import { AFFECT_POLICY } from '../../../game/autonomous-character/affect/config';
import { applyAffectElapsed, createAffect } from '../../../game/autonomous-character/affect/affect-vector';
import { evaluateAffect } from '../../../game/autonomous-character/affect/affect-reducer';
import { LifeStateStore } from '../../../game/autonomous-character/persistence/store';
import { CURRENT_MODEL_VERSIONS } from '../../../game/autonomous-character/persistence/versions';
import { seedCharacter, makeEvent, processEvent, affectOf } from './support/harness';

describe('AC2A Part I — bounded deterministic decay / recovery', () => {
  it('is deterministic and restart-safe under a controlled clock', () => {
    const a = applyAffectElapsed(createAffect({ Stress: 80 }), 96);
    const b = applyAffectElapsed(createAffect({ Stress: 80 }), 96);
    expect(a).toEqual(b);
  });

  it('clamps long elapsed catch-up so a need cannot saturate', () => {
    const short = applyAffectElapsed(createAffect({ Stress: 80 }), AFFECT_POLICY.catchupMaxTicks);
    const long = applyAffectElapsed(createAffect({ Stress: 80 }), AFFECT_POLICY.catchupMaxTicks * 100);
    expect(long).toEqual(short);
  });

  it('evaluateAffect is idempotent for the same tick', () => {
    const record = {
      characterId: 'a',
      values: createAffect({ Stress: 80 }),
      modelVersion: CURRENT_MODEL_VERSIONS.affectModelVersion,
      lastEvaluatedAt: '2026-01-01T00:00:00.000Z',
      lastEvaluatedTick: 0,
    };
    const once = evaluateAffect(record, 96, '2026-01-02T00:00:00.000Z');
    const twice = evaluateAffect(once, 96, '2026-01-02T00:00:00.000Z');
    expect(twice.values).toEqual(once.values);
  });

  it('recovers frustration after successful progress', () => {
    const store = new LifeStateStore();
    seedCharacter(store, 'a', { affect: { Frustration: 70 } });
    processEvent(store, makeEvent('a', 'QUEST_COMPLETED'));
    expect(affectOf(store, 'a').Frustration).toBeLessThan(70);
  });

  it('decays stress during a safe period via bounded elapsed ticks', () => {
    const store = new LifeStateStore();
    seedCharacter(store, 'a', { affect: { Stress: 80 } });
    const record = store.getAffect('a')!;
    store.setAffect(evaluateAffect(record, 96, '2026-01-02T00:00:00.000Z'));
    expect(affectOf(store, 'a').Stress).toBeLessThan(80);
    expect(affectOf(store, 'a').Stress).toBeGreaterThanOrEqual(AFFECT_POLICY.baseline.Stress);
  });
});