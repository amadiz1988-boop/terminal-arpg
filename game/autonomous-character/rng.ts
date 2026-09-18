// AC1 Autonomous Character Core — deterministic seeded RNG.
//
// Same seed + same state must reproduce the exact decision sequence.
// Implementation: mulberry32 with a splitmix32 stream salt so independent
// sub-streams (characters, noise, selection) can be forked deterministically.
//
// References:
//   docs/autonomous-character/REFERENCES.md#project-random-reuse
//   docs/autonomous-character/REFERENCES.md#splitmix32-mulberry32

import type { SeededRandomSource } from './types';
import { createRandom } from '../ro/core/random';

function splitmix32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x9e3779b9) | 0;
    let t = a ^ (a >>> 16);
    t = Math.imul(t, 0x21f0aaad);
    t = t ^ (t >>> 15);
    t = Math.imul(t, 0x735a2d97);
    return (t ^ (t >>> 15)) >>> 0;
  };
}

/**
 * Deterministic random source for the decision core.
 *
 * The base stream DIRECTLY REUSES `game/ro/core/random.ts` (`createRandom`),
 * the project's existing deterministic replay RNG. AC1 adds deterministic
 * sub-stream forking so each character/tick/decision has an independent,
 * reproducible stream.
 */
export class SeededRandom implements SeededRandomSource {
  readonly seed: number;
  private readonly nextValue: () => number;

  constructor(seed: number) {
    this.seed = seed >>> 0;
    this.nextValue = createRandom(this.seed);
  }

  next(): number {
    return this.nextValue();
  }

  /** Deterministic child stream; does not advance the parent stream. */
  fork(label: string): SeededRandom {
    return new SeededRandom(hashSeed(this.seed, label));
  }

  int(minInclusive: number, maxInclusive: number): number {
    const span = maxInclusive - minInclusive + 1;
    return minInclusive + Math.floor(this.next() * span);
  }

  range(min: number, max: number): number {
    return min + this.next() * (max - min);
  }

  /** Weighted pick. Weights must be non-negative and sum > 0. */
  weightedIndex(weights: readonly number[]): number {
    const total = weights.reduce((a, b) => a + Math.max(0, b), 0);
    if (total <= 0) return 0;
    let roll = this.next() * total;
    for (let i = 0; i < weights.length; i += 1) {
      roll -= Math.max(0, weights[i]);
      if (roll <= 0) return i;
    }
    return weights.length - 1;
  }
}

export function hashSeed(seed: number, label: string): number {
  let h = (seed >>> 0) ^ 0x811c9dc5;
  for (let i = 0; i < label.length; i += 1) {
    h ^= label.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return splitmix32(h)();
}

export function createSeededRandom(seed: number): SeededRandom {
  return new SeededRandom(seed);
}
