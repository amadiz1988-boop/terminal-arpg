import { describe, expect, it } from 'vitest';
import {
  applyDailyRelationshipDecay,
  applyRelationshipEvent,
  createRelationship,
  recordInteraction,
  relationshipPull,
  relationshipKey,
} from '../../game/autonomous-character/relationship';
import { RELATIONSHIP_POLICY, RELATIONSHIP_PULL_WEIGHTS } from '../../game/autonomous-character/config';
import type { RelationshipEvent } from '../../game/autonomous-character/types';

function event(
  type: RelationshipEvent['eventType'],
  tick: number,
  from = 'A',
  to = 'B',
): RelationshipEvent {
  return { eventId: `${type}:${tick}`, fromCharacterId: from, toCharacterId: to, eventType: type, inGameDay: 0, tick };
}

describe('Module 4 — relationship model V1', () => {
  it('defines the eight required dimensions with SharedHistory as factual references', () => {
    const rel = createRelationship('A', 'B');
    expect(Object.keys(rel.dimensions).sort()).toEqual(
      ['Affection', 'Conflict', 'Familiarity', 'Reliance', 'Respect', 'RomanticInterest', 'Trust'].sort(),
    );
    expect(Array.isArray(rel.sharedHistory)).toBe(true);
  });

  it('derives state from real events and stores factual history references', () => {
    const rel = createRelationship('A', 'B');
    const result = applyRelationshipEvent(rel, event('HUNTED_TOGETHER', 1));
    expect(result.next.dimensions.Familiarity).toBeGreaterThan(0);
    expect(result.next.sharedHistory).toHaveLength(1);
    expect(result.next.sharedHistory[0].eventType).toBe('HUNTED_TOGETHER');
    expect(result.next.sharedHistory[0].eventId).toBe('HUNTED_TOGETHER:1');
  });

  it('supports asymmetric relationships', () => {
    const aToB = applyRelationshipEvent(createRelationship('A', 'B'), event('HEALED_BY', 1, 'A', 'B')).next;
    const bToA = createRelationship('B', 'A');
    expect(aToB.dimensions.Trust).not.toBe(bToA.dimensions.Trust);
    expect(aToB.dimensions.Trust).toBeGreaterThan(0);
  });

  it('caps dimensions and rate limits large deltas', () => {
    let rel = createRelationship('A', 'B');
    for (let i = 0; i < 100; i += 1) {
      rel = applyRelationshipEvent(rel, event('RESCUED_BY', i)).next;
    }
    for (const dim of Object.keys(rel.dimensions) as (keyof typeof rel.dimensions)[]) {
      expect(rel.dimensions[dim]).toBeLessThanOrEqual(100);
      expect(rel.dimensions[dim]).toBeGreaterThanOrEqual(0);
    }
    const single = applyRelationshipEvent(createRelationship('A', 'B'), event('RESCUED_BY', 1));
    const positive = Object.values(single.appliedDelta).filter((v) => v > 0);
    expect(Math.max(...positive)).toBeLessThanOrEqual(RELATIONSHIP_POLICY.maxPositiveDeltaPerTick);
  });

  it('decays slowly toward baseline', () => {
    let rel = applyRelationshipEvent(createRelationship('A', 'B'), event('HUNTED_TOGETHER', 1)).next;
    const before = rel.dimensions.Familiarity;
    rel = applyDailyRelationshipDecay(rel);
    expect(rel.dimensions.Familiarity).toBeLessThan(before);
  });

  it('is multidimensional, not one 好感度 scalar', () => {
    let rel = createRelationship('A', 'B');
    rel = applyRelationshipEvent(rel, event('PROMISE_BROKEN', 1)).next;
    rel = applyRelationshipEvent(rel, event('HELPED_OTHER', 2)).next;
    expect(rel.dimensions.Conflict).toBeGreaterThan(0);
    expect(rel.dimensions.Respect).toBeGreaterThan(0);
    const pull = relationshipPull(rel, RELATIONSHIP_PULL_WEIGHTS);
    expect(Number.isFinite(pull)).toBe(true);
  });

  it('records interactions and keys directions separately', () => {
    const rel = recordInteraction(createRelationship('A', 'B'), 5);
    expect(rel.lastInteractionTick).toBe(5);
    expect(relationshipKey('A', 'B')).toBe('A->B');
    expect(relationshipKey('A', 'B')).not.toBe(relationshipKey('B', 'A'));
  });

  it('does not universally activate RomanticInterest', () => {
    let rel = createRelationship('A', 'B');
    for (let i = 0; i < 50; i += 1) {
      rel = applyRelationshipEvent(rel, event('MEANINGFUL_CONVERSATION', i)).next;
      rel = applyRelationshipEvent(rel, event('HUNTED_TOGETHER', i)).next;
    }
    // Even with long positive history, romance is not auto-unlocked by chatting.
    expect(rel.dimensions.RomanticInterest).toBe(0);
  });
});
