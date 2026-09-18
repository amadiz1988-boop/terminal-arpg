// AC2 Persistent Life State — out-of-band Life Director scheduler (Part 10/11).
//
// The scheduler is asynchronous, low-frequency, staggered, backpressure-aware,
// pausable, and event-triggerable. It owns NO rAthena call edge and no clock of
// its own: time is injected, so it is deterministic and testable.
//
// Failure isolation (Part 11): the scheduler only reads/writes its own
// schedule rows. Stopping it cannot stall the store, the ledger, or any other
// component. On resume it continues from persisted `next_decision_at`.

import { hashSeed } from '../rng';
import type { BackpressureTier, DecisionScheduleRecord, LifeStateStore } from './store';

export interface SchedulerPolicy {
  readonly normalCadenceSeconds: number;
  /** Cadence multiplier per tier: 0 normal, 1 slowed, 2 degraded. */
  readonly tierMultipliers: readonly number[];
  readonly highWatermark: number;
  readonly lowWatermark: number;
  /** Maximum decisions started per scheduling pass. */
  readonly maxBatchPerTick: number;
  /** Event-triggered reevaluation allowance per event id. */
  readonly eventReevaluationMaxPerEvent: number;
}

export const DEFAULT_SCHEDULER_POLICY: SchedulerPolicy = {
  normalCadenceSeconds: 30,
  tierMultipliers: [1, 2, 4],
  highWatermark: 200,
  lowWatermark: 50,
  maxBatchPerTick: 64,
  eventReevaluationMaxPerEvent: 1,
};

export interface SchedulerOptions {
  readonly policy?: Partial<SchedulerPolicy>;
  readonly staggerSeed?: number;
}

export class LifeDirectorScheduler {
  private readonly store: LifeStateStore;
  private readonly policy: SchedulerPolicy;
  private readonly staggerSeed: number;
  private pausedFlag = false;
  private currentTier: BackpressureTier = 0;
  private readonly consumedEventIds = new Map<string, Set<string>>();

  constructor(store: LifeStateStore, options: SchedulerOptions = {}) {
    this.store = store;
    this.policy = { ...DEFAULT_SCHEDULER_POLICY, ...options.policy };
    this.staggerSeed = options.staggerSeed ?? 0xa2_2026;
  }

  get paused(): boolean {
    return this.pausedFlag;
  }

  get tier(): BackpressureTier {
    return this.currentTier;
  }

  /** Idempotent enrollment. Staggered so no synchronized decision spike. */
  enroll(characterId: string, nowMs: number, cadenceSeconds = this.policy.normalCadenceSeconds): DecisionScheduleRecord {
    const existing = this.store.getSchedule(characterId);
    if (existing) return existing;
    const cadenceMs = cadenceSeconds * 1000;
    const offsetMs = cadenceMs > 0 ? hashSeed(this.staggerSeed, `stagger:${characterId}`) % cadenceMs : 0;
    const record: DecisionScheduleRecord = {
      characterId,
      nextDecisionAt: nowMs + offsetMs,
      cadenceSeconds,
      backpressureTier: 0,
      paused: false,
      lastDecisionAt: 0,
    };
    this.store.setSchedule(record);
    return record;
  }

  pause(): void {
    this.pausedFlag = true;
    for (const record of this.store.scheduleRecords()) {
      this.store.setSchedule({ ...record, paused: true });
    }
  }

  resume(): void {
    this.pausedFlag = false;
    for (const record of this.store.scheduleRecords()) {
      this.store.setSchedule({ ...record, paused: false });
    }
  }

  /**
   * Bounded immediate reevaluation for an important factual event. Returns
   * false when the event already triggered (idempotent per event id).
   */
  triggerEvent(characterId: string, eventId: string, nowMs: number): boolean {
    const consumed = this.consumedEventIds.get(characterId) ?? new Set<string>();
    if (consumed.has(eventId) || this.policy.eventReevaluationMaxPerEvent <= 0) return false;
    consumed.add(eventId);
    this.consumedEventIds.set(characterId, consumed);
    const record = this.store.getSchedule(characterId);
    if (!record) return false;
    this.store.setSchedule({ ...record, nextDecisionAt: Math.min(record.nextDecisionAt, nowMs) });
    return true;
  }

  backlog(nowMs: number): number {
    let count = 0;
    for (const record of this.store.scheduleRecords()) {
      if (!record.paused && record.nextDecisionAt <= nowMs) count += 1;
    }
    return count;
  }

  /**
   * Return the character ids due for evaluation now, bounded by maxBatchPerTick.
   * Applies backpressure degradation and advances persisted next_decision_at.
   */
  dueBatch(nowMs: number): readonly string[] {
    const due = this.store.scheduleRecords().filter(
      (record) => !record.paused && record.nextDecisionAt <= nowMs,
    );
    this.updateTier(due.length);
    const batch = due.slice(0, this.policy.maxBatchPerTick);
    const cadenceMs = this.effectiveCadenceMs(this.currentTier);
    const ids: string[] = [];
    for (const record of batch) {
      ids.push(record.characterId);
      this.store.setSchedule({
        ...record,
        nextDecisionAt: nowMs + cadenceMs,
        backpressureTier: this.currentTier,
        lastDecisionAt: nowMs,
      });
    }
    return ids;
  }

  private updateTier(backlog: number): void {
    if (backlog > this.policy.highWatermark) {
      this.currentTier = 2;
    } else if (backlog > this.policy.lowWatermark) {
      this.currentTier = this.currentTier === 2 ? 2 : 1;
    } else {
      this.currentTier = 0;
    }
  }

  private effectiveCadenceMs(tier: BackpressureTier): number {
    const multiplier = this.policy.tierMultipliers[tier] ?? 1;
    return this.policy.normalCadenceSeconds * 1000 * multiplier;
  }
}
