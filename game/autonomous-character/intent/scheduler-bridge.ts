// AC3 — Part G: AC2 Life Director scheduler -> intent -> adapter bridge.
//
// The AC2 `LifeDirectorScheduler` is already asynchronous, staggered and
// backpressure-aware. This bridge consumes a bounded due-batch and hands the
// produced intents to the adapter. It never polls a map-server tick and it
// never blocks on rAthena.

import type { LifeDirectorScheduler } from '../persistence/scheduler';
import type { LifeIntent } from './contract';
import type { AdapterSubmitContext, SubmitOutcome } from './adapter';
import type { LifeIntentAdapter } from './adapter';

export interface IntentProducer {
  /** Produce zero or one high-level intent for a character due for evaluation. */
  produce(characterId: string, nowMs: number, nowIso: string): LifeIntent | null;
}

export interface SchedulerBridgeOptions {
  readonly scheduler: LifeDirectorScheduler;
  readonly producer: IntentProducer;
  readonly adapter: LifeIntentAdapter;
  readonly contextFor: (
    characterId: string,
    intent: LifeIntent,
    nowMs: number,
    nowIso: string,
  ) => AdapterSubmitContext;
  /** Extra bound on how many characters one consume pass may handle. */
  readonly maxPerPass?: number;
}

export interface SchedulerConsumeReport {
  readonly due: number;
  readonly produced: number;
  readonly submitted: number;
  readonly admitted: number;
  readonly rejected: number;
}

export class SchedulerIntentBridge {
  private readonly options: SchedulerBridgeOptions;

  constructor(options: SchedulerBridgeOptions) {
    this.options = options;
  }

  /** One bounded consume pass. Drain/reconcile stay explicit and separate. */
  consumeDue(nowMs: number, nowIso: string): SchedulerConsumeReport {
    const due = this.options.scheduler.dueBatch(nowMs);
    const limit = this.options.maxPerPass ?? due.length;
    const batch = due.slice(0, limit);
    let produced = 0;
    let submitted = 0;
    let admitted = 0;
    let rejected = 0;

    for (const characterId of batch) {
      const intent = this.options.producer.produce(characterId, nowMs, nowIso);
      if (!intent) continue;
      produced += 1;
      const ctx = this.options.contextFor(characterId, intent, nowMs, nowIso);
      const outcome: SubmitOutcome = this.options.adapter.submit(intent, ctx);
      submitted += 1;
      if (outcome.admitted) admitted += 1;
      else rejected += 1;
    }

    return { due: batch.length, produced, submitted, admitted, rejected };
  }
}
