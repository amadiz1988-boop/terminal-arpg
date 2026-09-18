// AC1R Review 8 — bounded relationship storage model.
//
// A production world cannot keep N^2 directional relationship rows hot in
// memory, and SharedHistory must never grow into an unbounded transcript.
//
// Model:
//   HOT STATE      = per-direction compressed dimensions + bounded recent
//                    SharedHistory refs (<= RELATIONSHIP_STORAGE_POLICY.maxSharedHistory)
//   RECENT WINDOW  = recentEventWindowTicks, used for interaction suppression
//   DURABLE REFS   = Event Ledger eventIds (factsRef); this store never copies
//                    full event payloads and never synthesises history
//   COMPACTION     = oldest hot refs are dropped once the bounded window is
//                    exceeded; dimensions remain the compacted truth
//
// No LLM summarisation is implemented here.

import { RELATIONSHIP_STORAGE_POLICY } from './config';
import { relationshipKey } from './relationship';
import type { RelationshipState } from './types';

export function neighborSalience(state: RelationshipState): number {
  const d = state.dimensions;
  return d.Familiarity + d.Trust + d.Affection + d.Reliance + d.Respect - d.Conflict;
}

export interface RelationshipStoreSnapshot {
  readonly pairs: number;
  readonly maxNeighborCount: number;
  readonly bounded: boolean;
}

export class BoundedRelationshipStore {
  private readonly states = new Map<string, RelationshipState>();
  private readonly maxNeighbors: number;

  constructor(options: { maxTrackedNeighborsPerCharacter?: number } = {}) {
    this.maxNeighbors =
      options.maxTrackedNeighborsPerCharacter ??
      RELATIONSHIP_STORAGE_POLICY.maxTrackedNeighborsPerCharacter;
  }

  get size(): number {
    return this.states.size;
  }

  get(fromCharacterId: string, toCharacterId: string): RelationshipState | undefined {
    return this.states.get(relationshipKey(fromCharacterId, toCharacterId));
  }

  upsert(state: RelationshipState): void {
    this.states.set(relationshipKey(state.fromCharacterId, state.toCharacterId), state);
    this.prune(state.fromCharacterId);
    this.prune(state.toCharacterId);
  }

  /** Bounded neighbour list for one character (hot set, salience-ordered). */
  neighborsOf(characterId: string): readonly RelationshipState[] {
    const out: RelationshipState[] = [];
    for (const state of this.states.values()) {
      if (state.fromCharacterId === characterId) out.push(state);
    }
    out.sort((a, b) => neighborSalience(b) - neighborSalience(a) || a.toCharacterId.localeCompare(b.toCharacterId));
    return out.slice(0, this.maxNeighbors);
  }

  neighborIdsOf(characterId: string): readonly string[] {
    return this.neighborsOf(characterId).map((s) => s.toCharacterId);
  }

  /**
   * Evict the least salient directions so a character never tracks more than
   * maxTrackedNeighborsPerCharacter hot relationships.
   */
  prune(characterId: string): number {
    const owned = [...this.states.values()].filter((s) => s.fromCharacterId === characterId);
    if (owned.length <= this.maxNeighbors) return 0;
    owned.sort(
      (a, b) =>
        neighborSalience(a) - neighborSalience(b) ||
        a.lastUpdatedTick - b.lastUpdatedTick ||
        a.toCharacterId.localeCompare(b.toCharacterId),
    );
    const removeCount = owned.length - this.maxNeighbors;
    for (let i = 0; i < removeCount; i += 1) {
      const victim = owned[i];
      this.states.delete(relationshipKey(victim.fromCharacterId, victim.toCharacterId));
    }
    return removeCount;
  }

  /** Durable Event Ledger references only — no transcript payloads. */
  durableRefsOf(characterId: string): readonly string[] {
    const refs: string[] = [];
    for (const state of this.neighborsOf(characterId)) {
      for (const ref of state.sharedHistory) refs.push(ref.factsRef ?? ref.eventId);
    }
    return refs;
  }

  snapshot(): RelationshipStoreSnapshot {
    let maxNeighborCount = 0;
    const counts = new Map<string, number>();
    for (const state of this.states.values()) {
      const next = (counts.get(state.fromCharacterId) ?? 0) + 1;
      counts.set(state.fromCharacterId, next);
      maxNeighborCount = Math.max(maxNeighborCount, next);
    }
    return {
      pairs: this.states.size,
      maxNeighborCount,
      bounded: maxNeighborCount <= this.maxNeighbors,
    };
  }
}
