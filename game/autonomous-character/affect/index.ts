// AC2A — Affect / Appraisal V1 public surface (GOV7).
//
// Pure policy/domain module: no network, no database, no rAthena mutation, no
// LLM. Affect reduction shares the AC2 life-state store and Event Ledger.

export * from './types';
export * from './config';
export * from './affect-vector';
export * from './control-source';
export * from './appraisal';
export * from './affect-reducer';
export * from './observability';
export * from './decision-input';