// AC3 Life Intent Adapter — public surface.
//
// This layer is the ONLY bridge between the Life Director high-level intent
// model and the Persistent Agent execution capability. It is pure/offline:
// transport is injected through `PersistentAgentPort`, and no rAthena, DB,
// network or LLM access happens here.

export * from './capability-matrix';
export * from './contract';
export * from './lifecycle';
export * from './destinations';
export * from './port';
export * from './planner';
export * from './queue';
export * from './ledger-bridge';
export * from './observability';
export * from './adapter';
export * from './scheduler-bridge';
