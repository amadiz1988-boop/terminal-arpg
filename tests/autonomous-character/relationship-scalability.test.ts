import { describe, expect, it } from 'vitest';
import {
  BoundedRelationshipStore,
  neighborSalience,
} from '../../game/autonomous-character/relationship-store';
import {
  applyRelationshipEvent,
  createRelationship,
} from '../../game/autonomous-character/relationship';
import { RELATIONSHIP_POLICY, RELATIONSHIP_STORAGE_POLICY } from '../../game/autonomous-character/config';

describe('AC1R Review 8 — relationship scalability / storage model', () => {
  it('documents a hot/durable/compaction model', () => {
    expect(RELATIONSHIP_STORAGE_POLICY.maxTrackedNeighborsPerCharacter).toBeGreaterThan(0);
    expect(RELATIONSHIP_STORAGE_POLICY.maxSharedHistory).toBe(RELATIONSHIP_POLICY.maxSharedHistory);
    expect(RELATIONSHIP_STORAGE_POLICY.compactionBoundary).toContain('Event Ledger');
  });

  it('materialises only touched pairs, not the full N^2 matrix', () => {
    const store = new BoundedRelationshipStore({ maxTrackedNeighborsPerCharacter: 100 });
    for (let i = 0; i < 50; i += 1) {
      store.upsert(createRelationship('hero', `npc-${i}`));
    }
    // 50 touched directions, not the 51*50 possible directions of a full matrix.
    expect(store.size).toBe(50);
    expect(store.neighborsOf('hero')).toHaveLength(50);
  });

  it('bounds the hot neighbour set per character', () => {
    const store = new BoundedRelationshipStore({ maxTrackedNeighborsPerCharacter: 8 });
    for (let i = 0; i < 200; i += 1) {
      store.upsert(createRelationship('hero', `npc-${i}`));
    }
    expect(store.neighborsOf('hero').length).toBeLessThanOrEqual(8);
    expect(store.neighborIdsOf('hero').length).toBeLessThanOrEqual(8);
    expect(store.snapshot().bounded).toBe(true);
    expect(store.snapshot().maxNeighborCount).toBeLessThanOrEqual(8);
  });

  it('keeps the most salient relationships when pruning', () => {
    const store = new BoundedRelationshipStore({ maxTrackedNeighborsPerCharacter: 2 });
    const low = createRelationship('hero', 'low');
    const high = applyRelationshipEvent(createRelationship('hero', 'high'), {
      eventId: 'e', fromCharacterId: 'hero', toCharacterId: 'high', eventType: 'RESCUED_BY', inGameDay: 0, tick: 1,
    }).next;
    const mid = applyRelationshipEvent(createRelationship('hero', 'mid'), {
      eventId: 'e2', fromCharacterId: 'hero', toCharacterId: 'mid', eventType: 'HUNTED_TOGETHER', inGameDay: 0, tick: 2,
    }).next;
    store.upsert(low);
    store.upsert(mid);
    store.upsert(high);
    const ids = store.neighborIdsOf('hero');
    expect(ids).toContain('high');
    expect(ids).not.toContain('low');
    expect(neighborSalience(high)).toBeGreaterThan(neighborSalience(low));
  });

  it('exposes durable Event Ledger references, never a transcript payload', () => {
    const store = new BoundedRelationshipStore({ maxTrackedNeighborsPerCharacter: 4 });
    let rel = createRelationship('hero', 'ally');
    for (let i = 0; i < 100; i += 1) {
      rel = applyRelationshipEvent(rel, {
        eventId: `HUNTED_TOGETHER:${i}`,
        fromCharacterId: 'hero',
        toCharacterId: 'ally',
        eventType: 'HUNTED_TOGETHER',
        inGameDay: Math.floor(i / 10),
        tick: i,
        factsRef: `ledger:${i}`,
      }).next;
    }
    expect(rel.sharedHistory.length).toBeLessThanOrEqual(RELATIONSHIP_POLICY.maxSharedHistory);
    store.upsert(rel);
    const refs = store.durableRefsOf('hero');
    expect(refs.length).toBeLessThanOrEqual(RELATIONSHIP_POLICY.maxSharedHistory);
    expect(refs.every((ref) => typeof ref === 'string')).toBe(true);
    expect(refs[0]).toMatch(/^ledger:/);
  });
});
