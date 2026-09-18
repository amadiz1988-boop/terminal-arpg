// AC1 Autonomous Character Core — public module surface.
//
// Pure policy/domain module:
//   - no network
//   - no database
//   - no browser dependency
//   - no rAthena mutation
//   - no LLM call
//   - no production Persistent Agent integration

export * from './types';
export * from './config';
export * from './identity';
export * from './personality';
export * from './needs';
export * from './relationship';
export * from './relationship-store';
export * from './permissions';
export * from './autonomy';
export * from './recent-state';
export * from './affect';
export * from './scoring';
export * from './target-selection';
export * from './behavior-selector';
export * from './trace';
export * from './fixtures/archetypes';
export * from './sim/world';
export * from './sim/simulation';
export * from './sim/report';
export * from './sim/run';
export * from './persistence';
export * from './sim/persistent-runtime';
export * from './sim/capacity-benchmark';
export * from './intent';
export { SeededRandom, createSeededRandom, hashSeed } from './rng';
