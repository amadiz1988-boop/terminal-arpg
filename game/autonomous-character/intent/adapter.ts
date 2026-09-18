// AC3 — Life Intent Adapter.
//
// Life Director -> high-level intent -> THIS ADAPTER -> Persistent Agent ->
// rAthena. The adapter is an adapter, not a second executor:
//
//   * it validates and gates the intent (Phase A capability matrix),
//   * clamps it to the live player-granted autonomy level (Part C),
//   * enforces safety over the Life Director (Part D),
//   * deduplicates by intent_id and rejects stale generations (Part E),
//   * consumes the AC2 scheduler asynchronously through a bounded queue
//     (Part G), and
//   * reports a factual terminal outcome back to the Event Ledger (Part I/J).
//
// It performs NO pathfinding, NO inventory/quest/NPC mutation, NO direct
// rAthena call and NO LLM call.

import type { CharacterKind } from '../types';
import type { WorldSafetyContext } from '../types';
import { SAFETY_POLICY } from '../config';
import {
  clampToAutonomyLevel,
  lifeDirectorAuthority,
  type HumanAutonomyGrant,
  type LifeDirectorRuntimeView,
} from '../autonomy';
import type { IntentLifecycleState, IntentReasonCode, LifeIntent } from './contract';
import { validateIntent } from './contract';
import { capabilityFor, IMPLEMENTED_ACTIONS } from './capability-matrix';
import type { FeasibilityDecision } from './capability-matrix';
import {
  applyTransition,
  createLifecycleRecord,
  isTerminalState,
  type IntentLifecycleRecord,
} from './lifecycle';
import { planIntent, type ExecutionPlan } from './planner';
import { planCommandId, type DestinationCatalog } from './destinations';
import { BoundedIntentQueue, DEFAULT_QUEUE_POLICY, type QueuePolicy } from './queue';
import type {
  PersistentAgentObservation,
  PersistentAgentOutcome,
  PersistentAgentPort,
} from './port';
import { buildObservation, type IntentObservation } from './observability';
import { emitPaFact, noopFactSink, type IntentFactSink } from './ledger-bridge';

export interface AdapterSafetyPolicy {
  readonly emergencyHpRatio: number;
  readonly blockWhenDead: boolean;
  readonly requireSupply: boolean;
}

export const DEFAULT_ADAPTER_SAFETY_POLICY: AdapterSafetyPolicy = {
  emergencyHpRatio: SAFETY_POLICY.emergencyHpRatio,
  blockWhenDead: true,
  requireSupply: true,
};

export interface AdapterSubmitContext {
  readonly nowMs: number;
  readonly nowIso: string;
  readonly characterKind: CharacterKind;
  readonly autonomyGrant: HumanAutonomyGrant;
  readonly runtime: LifeDirectorRuntimeView;
  readonly playerConnected: boolean;
  readonly currentLifeStateRevision: number;
  readonly currentLifeDirectorGeneration: number;
  readonly safety: WorldSafetyContext;
  readonly observation?: PersistentAgentObservation | null;
  readonly expectedPaRevision?: number;
}

export interface AdapterOptions {
  readonly port: PersistentAgentPort;
  readonly catalog: DestinationCatalog;
  readonly queuePolicy?: Partial<QueuePolicy>;
  readonly safetyPolicy?: Partial<AdapterSafetyPolicy>;
  readonly factSink?: IntentFactSink;
  readonly survivalEnabled?: boolean;
  readonly deathRecoveryEnabled?: boolean;
  /** Injected clock; deterministic in tests. */
  readonly nowIso?: () => string;
}

export type SubmitOutcome =
  | {
      readonly admitted: true;
      readonly intentId: string;
      readonly lifecycle: IntentLifecycleState;
      readonly detail: string;
    }
  | {
      readonly admitted: false;
      readonly intentId: string;
      readonly lifecycle: IntentLifecycleState;
      readonly reasonCode: IntentReasonCode;
      readonly detail: string;
      readonly duplicateOfExisting?: boolean;
    };

export interface DrainReport {
  readonly dispatched: number;
  readonly rejected: number;
  readonly skipped: number;
}

export interface ReconcileReport {
  readonly polled: number;
  readonly completed: number;
  readonly failed: number;
  readonly interrupted: number;
  readonly timedOut: number;
}

export interface SafetyOverrideResult {
  readonly interrupted: boolean;
  readonly intentId?: string;
  readonly reasonCode: IntentReasonCode;
  readonly detail: string;
}

export interface AdapterCounters {
  readonly submitted: number;
  readonly admitted: number;
  readonly rejected: number;
  readonly duplicate: number;
  readonly stale: number;
  readonly superseded: number;
  readonly safetyOverrides: number;
  readonly playerTakeovers: number;
  readonly expired: number;
  readonly dispatched: number;
  readonly completed: number;
  readonly failed: number;
  readonly interrupted: number;
  readonly queueBackpressure: number;
  readonly paUnavailable: number;
}

interface ActiveExecution {
  readonly intentId: string;
  readonly characterId: string;
  readonly plan: ExecutionPlan;
  stepIndex: number;
  activeCommandId?: string;
  stepToleratesRejection: boolean;
  readonly deadlineMs: number;
  /** Standing directive that must be actively stopped after a hold window. */
  readonly standing: boolean;
  readonly holdUntilMs?: number;
  /** Optional CAS revision for PA; the port may also resolve it live. */
  readonly expectedRevision?: number;
  /** Interrupt epoch captured at dispatch; stale polls are discarded. */
  readonly epoch: number;
}

function isSafetyUnsafe(
  intent: LifeIntent,
  safety: WorldSafetyContext,
  policy: AdapterSafetyPolicy,
): { readonly unsafe: boolean; readonly detail: string } {
  if (safety.dead && policy.blockWhenDead) {
    return { unsafe: true, detail: 'DEAD' };
  }
  if (safety.survivalEmergency) {
    return { unsafe: true, detail: 'SURVIVAL_EMERGENCY' };
  }
  if (policy.requireSupply && !safety.supplyOk) {
    return { unsafe: true, detail: 'SUPPLY_FAILURE' };
  }
  if (safety.hpRatio < policy.emergencyHpRatio && intent.intentType !== 'RETURN_TOWN' && intent.intentType !== 'IDLE_PERSONAL_TIME') {
    return { unsafe: true, detail: `LOW_HP:${safety.hpRatio}` };
  }
  return { unsafe: false, detail: 'OK' };
}

/** PA reason codes that only mean "already in the desired state". */
const BENIGN_REJECTION_CODES: readonly string[] = [
  'invalid_transition',
  'INVALID_TRANSITION',
];

export class LifeIntentAdapter {
  private readonly port: PersistentAgentPort;
  private readonly catalog: DestinationCatalog;
  private readonly safetyPolicy: AdapterSafetyPolicy;
  private readonly factSink: IntentFactSink;
  private readonly queue: BoundedIntentQueue<ActiveExecution>;
  private readonly survivalEnabled: boolean;
  private readonly deathRecoveryEnabled: boolean;
  private readonly nowIso: () => string;

  private readonly records = new Map<string, IntentLifecycleRecord>();
  private readonly intents = new Map<string, LifeIntent>();
  private readonly active = new Map<string, ActiveExecution>();
  private readonly observations = new Map<string, IntentObservation>();
  /** Per-character PA life-ledger cursor (last ingested sequence). */
  private readonly factCursor = new Map<string, number>();
  /** intentId -> most recent REAL PA fact event id observed for that intent. */
  private readonly intentFactRef = new Map<string, string>();
  /** characterId -> most recent intent id, for post-finalize fact correlation. */
  private readonly lastIntentByCharacter = new Map<string, string>();
  private readonly latestGeneration = new Map<string, number>();
  private readonly latestRevision = new Map<string, number>();
  private readonly interruptEpoch = new Map<string, number>();
  private readonly playerAuthority = new Set<string>();
  private observationSequence = 0;
  private stopped = false;
  private readonly counters: {
    -readonly [K in keyof AdapterCounters]: number;
  } = {
    submitted: 0,
    admitted: 0,
    rejected: 0,
    duplicate: 0,
    stale: 0,
    superseded: 0,
    safetyOverrides: 0,
    playerTakeovers: 0,
    expired: 0,
    dispatched: 0,
    completed: 0,
    failed: 0,
    interrupted: 0,
    queueBackpressure: 0,
    paUnavailable: 0,
  };

  constructor(options: AdapterOptions) {
    this.port = options.port;
    this.catalog = options.catalog;
    this.safetyPolicy = { ...DEFAULT_ADAPTER_SAFETY_POLICY, ...options.safetyPolicy };
    this.factSink = options.factSink ?? noopFactSink();
    this.queue = new BoundedIntentQueue<ActiveExecution>({
      ...DEFAULT_QUEUE_POLICY,
      ...options.queuePolicy,
    });
    this.survivalEnabled = options.survivalEnabled ?? true;
    this.deathRecoveryEnabled = options.deathRecoveryEnabled ?? false;
    this.nowIso = options.nowIso ?? (() => new Date().toISOString());
  }

  get isStopped(): boolean {
    return this.stopped;
  }

  get queueTier(): 0 | 1 | 2 {
    return this.queue.tier;
  }

  get backlog(): number {
    return this.queue.size;
  }

  get implementedActions(): readonly string[] {
    return IMPLEMENTED_ACTIONS;
  }

  stats(): AdapterCounters {
    return { ...this.counters };
  }

  /**
   * Stop the adapter WITHOUT touching the Persistent Agent. An in-flight PA task
   * keeps running; only new work is refused. This is the failure-isolation
   * contract for "Life Director stops".
   */
  stop(): void {
    this.stopped = true;
    for (const id of this.queue.expire(Number.MAX_SAFE_INTEGER)) {
      const exec = this.active.get(id);
      if (exec) this.finalize(exec, 'FAILED', 'ADAPTER_STOPPED', undefined, 'ADAPTER_STOPPED');
    }
  }

  resume(): void {
    this.stopped = false;
  }

  // -------------------------------------------------------------------------
  // Part C — player authority
  // -------------------------------------------------------------------------

  /**
   * Interrupt any autonomous intent because the player reconnected or took
   * manual control. Player authority always wins; the PA task is cancelled
   * best-effort and the personality decision is NOT mutated.
   */
  async interruptForPlayerTakeover(
    characterId: string,
    detail = 'PLAYER_RECONNECT',
  ): Promise<SafetyOverrideResult> {
    this.playerAuthority.add(characterId);
    this.counters.playerTakeovers += 1;
    const result = await this.interruptActive(characterId, 'PLAYER_TAKEOVER', detail);
    return result;
  }

  /** Called when the player explicitly releases control again. */
  releasePlayerAuthority(characterId: string): void {
    this.playerAuthority.delete(characterId);
  }

  isPlayerAuthorityActive(characterId: string): boolean {
    return this.playerAuthority.has(characterId);
  }

  // -------------------------------------------------------------------------
  // Part D — safety override
  // -------------------------------------------------------------------------

  /**
   * Survival authority overrides the Life Director. Returns INTERRUPTED with
   * reason SAFETY_OVERRIDE and does not mutate the personality decision.
   */
  async interruptForSafety(
    characterId: string,
    detail: string,
  ): Promise<SafetyOverrideResult> {
    this.counters.safetyOverrides += 1;
    return this.interruptActive(characterId, 'SAFETY_OVERRIDE', detail);
  }

  private async interruptActive(
    characterId: string,
    reasonCode: IntentReasonCode,
    detail: string,
  ): Promise<SafetyOverrideResult> {
    const exec = this.active.get(this.activeIntentId(characterId) ?? '');
    if (!exec) {
      return { interrupted: false, reasonCode, detail };
    }
    this.bumpEpoch(characterId);
    this.bestEffortCancel(characterId, exec);
    this.finalize(exec, 'INTERRUPTED', reasonCode, undefined, detail);
    return { interrupted: true, intentId: exec.intentId, reasonCode, detail };
  }

  private bestEffortCancel(characterId: string, exec: ActiveExecution): void {
    // Fire-and-forget cancellation; never awaited, never throws into callers.
    void this.port
      .dispatch({
        intentId: exec.intentId,
        characterId,
        commandId: `${exec.intentId}#cancel`,
        action: 'cancel_task',
        payload: {},
      })
      .catch(() => undefined);
  }

  private bestEffortStop(characterId: string, exec: ActiveExecution): void {
    // Clean end of a standing directive; fire-and-forget, never throws.
    void this.port
      .dispatch({
        intentId: exec.intentId,
        characterId,
        commandId: `${exec.intentId}#stop`,
        action: 'stop',
        payload: {},
      })
      .catch(() => undefined);
  }

  // -------------------------------------------------------------------------
  // Submit
  // -------------------------------------------------------------------------

  submit(intent: LifeIntent, ctx: AdapterSubmitContext): SubmitOutcome {
    this.counters.submitted += 1;
    const at = ctx.nowIso;

    // 0. Adapter fault isolation.
    if (this.stopped) {
      return this.reject(intent, ctx, 'ADAPTER_STOPPED', 'adapter stopped');
    }

    // 1. Duplicate / idempotency (never execute the same intent_id twice).
    const existing = this.records.get(intent.intentId);
    if (existing) {
      this.counters.duplicate += 1;
      return {
        admitted: false,
        intentId: intent.intentId,
        lifecycle: existing.state,
        reasonCode: 'DUPLICATE_INTENT',
        detail: `already ${existing.state}`,
        duplicateOfExisting: !isTerminalState(existing.state),
      };
    }

    // 2. Contract validation.
    const validation = validateIntent(intent);
    if (!validation.valid) {
      return this.reject(intent, ctx, 'INVALID_INTENT', validation.issues
        .map((issue) => `${issue.field}:${issue.detail}`)
        .join(','));
    }

    // 3. Expiration.
    if (Date.parse(intent.expiresAt) <= ctx.nowMs) {
      const record = this.beginRecord(intent, at);
      applyTransition(record, 'EXPIRED', 'INTENT_EXPIRED', at, 'expiresAt passed');
      this.counters.expired += 1;
      this.counters.rejected += 1;
      this.publish(intent, record, 'EXPIRED');
      return {
        admitted: false,
        intentId: intent.intentId,
        lifecycle: 'EXPIRED',
        reasonCode: 'INTENT_EXPIRED',
        detail: 'expiresAt passed',
      };
    }

    // 4. Capability gate (Phase A). Implement only PASS rows.
    const capability = capabilityFor(intent.intentType);
    const feasibility: FeasibilityDecision | 'UNKNOWN' = capability?.feasibility ?? 'UNKNOWN';
    if (feasibility !== 'PASS') {
      const reasonCode: IntentReasonCode =
        feasibility === 'BLOCKED' ? 'CAPABILITY_BLOCKED' : 'CAPABILITY_NOT_PASS';
      return this.reject(intent, ctx, reasonCode, `feasibility=${feasibility}`);
    }

    // 5. Player authority.
    if (this.playerAuthority.has(intent.characterId)) {
      return this.reject(intent, ctx, 'PLAYER_TAKEOVER', 'player authority active');
    }
    if (ctx.characterKind === 'HUMAN_PLAYER' && ctx.playerConnected) {
      return this.reject(intent, ctx, 'PLAYER_TAKEOVER', 'player client connected');
    }

    // 6. Live autonomy authority (the permission snapshot never grants
    // authority on its own). AC2 `lifeDirectorAuthority` models LEVEL_3 offline
    // life only; AC3 also supports the LEVEL_1/LEVEL_2 human scopes defined by
    // AUTONOMY_LEVEL_ALLOWED_ACTIONS, so player/controller denials are fatal
    // while level-scope denials fall through to the scope clamp below.
    const authority = lifeDirectorAuthority(ctx.characterKind, ctx.autonomyGrant, {
      runtime: ctx.runtime,
      playerConnected: ctx.playerConnected,
    });
    if (ctx.characterKind === 'HUMAN_PLAYER') {
      if (
        ctx.playerConnected ||
        ctx.runtime.controlOwner === 'PLAYER_CLIENT' ||
        authority.reason === 'PLAYER_CLIENT_HAS_CONTROL'
      ) {
        return this.reject(intent, ctx, 'PLAYER_TAKEOVER', 'player client has control');
      }
      if (
        authority.reason === 'NON_CANONICAL_CONTROLLER' ||
        authority.reason === 'NO_ELIGIBLE_OFFLINE_CONTROLLER'
      ) {
        return this.reject(intent, ctx, 'AUTHORITY_LEVEL_0', authority.reason);
      }
      if (ctx.autonomyGrant.level === 'LEVEL_0_MANUAL') {
        return this.reject(intent, ctx, 'AUTHORITY_LEVEL_0', 'LEVEL_0_MANUAL');
      }
    } else if (!authority.allowed) {
      return this.reject(intent, ctx, 'AUTHORITY_LEVEL_0', authority.reason);
    }
    const clamp = clampToAutonomyLevel(ctx.autonomyGrant.level, intent.intentType);
    if (clamp.clamped) {
      // Never reinterpret the Life Director intent as a different action.
      return this.reject(intent, ctx, 'AUTHORITY_CLAMPED', clamp.reason);
    }

    // 7. Stale generation / life-state revision (Part E).
    const knownGeneration = this.latestGeneration.get(intent.characterId);
    if (knownGeneration !== undefined && intent.generation < knownGeneration) {
      this.counters.stale += 1;
      return this.reject(
        intent,
        ctx,
        'STALE_GENERATION',
        `generation ${intent.generation} < ${knownGeneration}`,
      );
    }
    const knownRevision = this.latestRevision.get(intent.characterId);
    if (knownRevision !== undefined && intent.lifeStateRevision < knownRevision) {
      this.counters.stale += 1;
      return this.reject(
        intent,
        ctx,
        'STALE_LIFE_STATE',
        `revision ${intent.lifeStateRevision} < ${knownRevision}`,
      );
    }

    // 8. Supersession: one current high-level intent per character.
    const currentId = this.activeIntentId(intent.characterId);
    if (currentId) {
      const current = this.intents.get(currentId);
      if (current) {
        const dominates =
          intent.generation > current.generation ||
          (intent.generation === current.generation && intent.priority >= current.priority);
        if (!dominates) {
          this.counters.superseded += 1;
          return this.reject(intent, ctx, 'SUPERSEDED_INTENT', `current ${currentId} wins`);
        }
        this.counters.superseded += 1;
        this.bumpEpoch(intent.characterId);
        const currentExec = this.active.get(currentId);
        if (currentExec) {
          this.bestEffortCancel(intent.characterId, currentExec);
          this.finalize(
            currentExec,
            'INTERRUPTED',
            'SUPERSEDED_INTENT',
            undefined,
            `superseded by ${intent.intentId}`,
          );
        }
      }
    }

    // 9. Safety (Part D).
    const safetyCheck = isSafetyUnsafe(intent, ctx.safety, this.safetyPolicy);
    if (safetyCheck.unsafe) {
      const record = this.beginRecord(intent, at);
      applyTransition(record, 'INTERRUPTED', 'SAFETY_OVERRIDE', at, safetyCheck.detail);
      this.counters.safetyOverrides += 1;
      this.counters.rejected += 1;
      this.publish(intent, record, 'INTERRUPTED');
      return {
        admitted: false,
        intentId: intent.intentId,
        lifecycle: 'INTERRUPTED',
        reasonCode: 'SAFETY_OVERRIDE',
        detail: safetyCheck.detail,
      };
    }

    // 10. Plan (logical destination -> PA command contract).
    const plan = planIntent(intent, {
      catalog: this.catalog,
      observation: ctx.observation ?? null,
      survivalEnabled: this.survivalEnabled,
      deathRecoveryEnabled: this.deathRecoveryEnabled,
    });

    if (plan.kind === 'DEFER') {
      const record = this.beginRecord(intent, at);
      applyTransition(record, 'FAILED', plan.reasonCode, at, plan.detail);
      this.counters.rejected += 1;
      this.publish(intent, record, 'FAILED');
      return {
        admitted: false,
        intentId: intent.intentId,
        lifecycle: 'FAILED',
        reasonCode: plan.reasonCode,
        detail: plan.detail,
      };
    }

    if (plan.kind === 'NOOP') {
      const record = this.beginRecord(intent, at);
      applyTransition(record, 'ACCEPTED', 'LIFE_DIRECTOR_SELECTED', at, 'no execution required');
      applyTransition(record, 'EXECUTING', 'EXECUTION_STARTED', at, 'noop');
      applyTransition(record, 'COMPLETED', plan.reasonCode, at, plan.detail);
      this.counters.admitted += 1;
      this.latestGeneration.set(intent.characterId, intent.generation);
      this.latestRevision.set(intent.characterId, intent.lifeStateRevision);
      this.publish(intent, record, 'COMPLETED');
      return {
        admitted: true,
        intentId: intent.intentId,
        lifecycle: 'COMPLETED',
        detail: plan.detail,
      };
    }

    // 11. Bounded queue admission (Part G).
    const record = this.beginRecord(intent, at);
    applyTransition(record, 'ACCEPTED', 'LIFE_DIRECTOR_SELECTED', at, 'queued');
    const deadlineMs =
      intent.goalConstraints.maxDurationMs === undefined
        ? Date.parse(intent.expiresAt)
        : Math.min(Date.parse(intent.expiresAt), ctx.nowMs + intent.goalConstraints.maxDurationMs);
    const hasStandingStep = plan.plan.steps.some((step) => step.standing === true);
    const holdMs = intent.goalConstraints.maxDurationMs;
    const execution: ActiveExecution = {
      intentId: intent.intentId,
      characterId: intent.characterId,
      plan: plan.plan,
      stepIndex: 0,
      stepToleratesRejection: false,
      deadlineMs,
      standing: hasStandingStep && holdMs !== undefined,
      ...(hasStandingStep && holdMs !== undefined ? { holdUntilMs: ctx.nowMs + holdMs } : {}),
      ...(ctx.expectedPaRevision === undefined
        ? {}
        : { expectedRevision: ctx.expectedPaRevision }),
      epoch: this.epochOf(intent.characterId),
    };
    const enqueueResult = this.queue.enqueue(
      {
        id: intent.intentId,
        characterId: intent.characterId,
        priority: intent.priority,
        enqueuedAtMs: ctx.nowMs,
        expiresAtMs: Date.parse(intent.expiresAt),
        payload: execution,
      },
      ctx.nowMs,
    );
    if (enqueueResult.outcome === 'EVICTED_BY_PRIORITY') {
      // A lower-priority intent was displaced to make room. That is a factual
      // interruption, not a silent drop.
      const evicted = this.active.get(enqueueResult.evicted.id);
      if (evicted) {
        this.bumpEpoch(evicted.characterId);
        this.finalize(
          evicted,
          'INTERRUPTED',
          'QUEUE_BACKPRESSURE',
          undefined,
          `evicted by ${intent.intentId}`,
        );
      }
    }
    if (enqueueResult.outcome === 'REJECTED_FULL' || enqueueResult.outcome === 'REJECTED_BACKPRESSURE') {
      applyTransition(record, 'FAILED', 'QUEUE_BACKPRESSURE', at, enqueueResult.outcome);
      this.counters.queueBackpressure += 1;
      this.counters.rejected += 1;
      this.publish(intent, record, 'FAILED');
      return {
        admitted: false,
        intentId: intent.intentId,
        lifecycle: 'FAILED',
        reasonCode: 'QUEUE_BACKPRESSURE',
        detail: enqueueResult.outcome,
      };
    }

    this.active.set(intent.intentId, execution);
    this.latestGeneration.set(intent.characterId, intent.generation);
    this.latestRevision.set(intent.characterId, intent.lifeStateRevision);
    this.counters.admitted += 1;
    this.publish(intent, record, 'QUEUED');
    return {
      admitted: true,
      intentId: intent.intentId,
      lifecycle: 'ACCEPTED',
      detail: `queued (${plan.plan.steps.map((step) => step.action).join(' -> ')})`,
    };
  }

  // -------------------------------------------------------------------------
  // Drain / reconcile
  // -------------------------------------------------------------------------

  /** Dispatch queued plan steps to the Persistent Agent. Bounded per pass. */
  async drain(nowMs: number): Promise<DrainReport> {
    if (this.stopped) return { dispatched: 0, rejected: 0, skipped: 0 };
    const batch = this.queue.dequeueBatch(nowMs);
    let dispatched = 0;
    let rejected = 0;
    let skipped = 0;
    for (const entry of batch) {
      const exec = this.active.get(entry.id);
      if (!exec) {
        skipped += 1;
        continue;
      }
      if (exec.activeCommandId !== undefined) {
        skipped += 1;
        continue;
      }
      const ok = await this.dispatchStep(exec);
      if (ok) dispatched += 1;
      else rejected += 1;
    }
    return { dispatched, rejected, skipped };
  }

  /** Poll in-flight commands and advance or finalize their intents. */
  async reconcile(nowMs: number): Promise<ReconcileReport> {
    let polled = 0;
    let completed = 0;
    let failed = 0;
    let interrupted = 0;
    let timedOut = 0;

    // Ingest REAL PA facts first so a just-finalized intent can carry the fact
    // that actually happened (never a synthesized outcome).
    const charactersWithWork = new Set(
      Array.from(this.active.values()).map((exec) => exec.characterId),
    );
    for (const characterId of charactersWithWork) {
      await this.collectFacts(characterId);
    }

    for (const exec of Array.from(this.active.values())) {
      if (exec.activeCommandId === undefined) continue;
      if (this.epochOf(exec.characterId) !== exec.epoch) continue;

      if (exec.standing) {
        // A standing directive (e.g. SOLO_FARM with a declared duration) is not
        // "done" when PA admits it. Poll only for a terminal rejection, then
        // hold for the declared window before stopping and completing.
        let standingOutcome: PersistentAgentOutcome | null = null;
        try {
          standingOutcome = await this.port.pollOutcome(exec.activeCommandId);
        } catch {
          standingOutcome = null;
        }
        if (standingOutcome) {
          polled += 1;
          if (standingOutcome.status === 'INTERRUPTED') {
            this.counters.interrupted += 1;
            this.finalize(exec, 'INTERRUPTED', 'SAFETY_OVERRIDE', standingOutcome, standingOutcome.reasonCode);
            interrupted += 1;
            continue;
          }
          if (standingOutcome.status === 'FAILED') {
            this.counters.failed += 1;
            this.finalize(exec, 'FAILED', 'PA_COMMAND_FAILED', standingOutcome, standingOutcome.reasonCode);
            failed += 1;
            continue;
          }
        }
        if (exec.holdUntilMs !== undefined && nowMs >= exec.holdUntilMs) {
          this.bestEffortStop(exec.characterId, exec);
          this.counters.completed += 1;
          this.finalize(
            exec,
            'COMPLETED',
            'PA_COMMAND_COMPLETED',
            undefined,
            'standing directive held for declared duration',
          );
          completed += 1;
          continue;
        }
        if (nowMs >= exec.deadlineMs) {
          this.counters.interrupted += 1;
          this.bumpEpoch(exec.characterId);
          this.bestEffortCancel(exec.characterId, exec);
          this.finalize(exec, 'INTERRUPTED', 'EXECUTION_TIMEOUT', undefined, 'deadline elapsed');
          timedOut += 1;
        }
        continue;
      }

      if (nowMs >= exec.deadlineMs) {
        this.counters.interrupted += 1;
        this.bumpEpoch(exec.characterId);
        this.bestEffortCancel(exec.characterId, exec);
        this.finalize(exec, 'INTERRUPTED', 'EXECUTION_TIMEOUT', undefined, 'deadline elapsed');
        timedOut += 1;
        continue;
      }

      let outcome: PersistentAgentOutcome | null;
      try {
        outcome = await this.port.pollOutcome(exec.activeCommandId);
      } catch {
        continue;
      }
      if (!outcome) continue;
      polled += 1;
      if (this.epochOf(exec.characterId) !== exec.epoch) continue;

      if (outcome.status === 'COMPLETED') {
        exec.stepIndex += 1;
        if (exec.stepIndex >= exec.plan.steps.length) {
          this.counters.completed += 1;
          this.finalize(exec, 'COMPLETED', 'PA_COMMAND_COMPLETED', outcome, 'plan complete');
          completed += 1;
        } else {
          exec.activeCommandId = undefined;
          await this.dispatchStep(exec);
        }
        continue;
      }

      if (outcome.status === 'INTERRUPTED') {
        this.counters.interrupted += 1;
        this.finalize(exec, 'INTERRUPTED', 'SAFETY_OVERRIDE', outcome, outcome.reasonCode);
        interrupted += 1;
        continue;
      }

      // FAILED
      if (exec.stepToleratesRejection && this.isBenignRejection(outcome)) {
        this.counters.completed += 1;
        this.finalize(exec, 'COMPLETED', 'PA_COMMAND_COMPLETED', outcome, 'already satisfied');
        completed += 1;
        continue;
      }
      this.counters.failed += 1;
      this.finalize(exec, 'FAILED', 'PA_COMMAND_FAILED', outcome, outcome.reasonCode);
      failed += 1;
    }
    return { polled, completed, failed, interrupted, timedOut };
  }

  private isBenignRejection(outcome: PersistentAgentOutcome): boolean {
    const raw = outcome.facts?.paReasonCode;
    const paReason = typeof raw === 'string' ? raw : '';
    return BENIGN_REJECTION_CODES.includes(paReason);
  }

  private async dispatchStep(exec: ActiveExecution): Promise<boolean> {
    const step = exec.plan.steps[exec.stepIndex];
    if (!step) {
      this.finalize(exec, 'COMPLETED', 'PA_COMMAND_COMPLETED', undefined, 'no more steps');
      return true;
    }
    this.counters.dispatched += 1;
    let admission;
    try {
      admission = await this.port.dispatch({
        intentId: exec.intentId,
        characterId: exec.characterId,
        commandId: planCommandId(exec.intentId, exec.stepIndex),
        action: step.action,
        payload: step.payload,
        ...(exec.expectedRevision === undefined
          ? {}
          : { expectedRevision: exec.expectedRevision }),
      });
    } catch (error) {
      // Fault isolation: a transport throw becomes a failed intent, never a
      // propagated exception into the Life Director or the RO world.
      this.counters.paUnavailable += 1;
      this.counters.failed += 1;
      this.finalize(
        exec,
        'FAILED',
        'PA_UNAVAILABLE',
        undefined,
        error instanceof Error ? error.message : 'PORT_THREW',
      );
      return false;
    }
    if (!admission.admitted) {
      if (admission.status === 'UNAVAILABLE') {
        this.counters.paUnavailable += 1;
        this.counters.failed += 1;
        this.finalize(exec, 'FAILED', 'PA_UNAVAILABLE', undefined, admission.reasonCode);
      } else {
        this.counters.failed += 1;
        this.finalize(exec, 'FAILED', 'PA_REJECTED', undefined, admission.reasonCode);
      }
      return false;
    }
    exec.activeCommandId = admission.commandId;
    exec.stepToleratesRejection = step.tolerateRejection ?? false;
    const record = this.records.get(exec.intentId);
    if (record && record.state === 'ACCEPTED') {
      applyTransition(record, 'EXECUTING', 'EXECUTION_STARTED', this.at(), step.action);
      this.publish(this.intents.get(exec.intentId) as LifeIntent, record, 'DISPATCHED');
    }
    return true;
  }

  // -------------------------------------------------------------------------
  // Finalization / observability
  // -------------------------------------------------------------------------

  private finalize(
    exec: ActiveExecution,
    status: Extract<IntentLifecycleState, 'COMPLETED' | 'FAILED' | 'INTERRUPTED' | 'EXPIRED'>,
    reasonCode: IntentReasonCode,
    _outcome: PersistentAgentOutcome | undefined,
    detail: string,
  ): string | undefined {
    const record = this.records.get(exec.intentId);
    const intent = this.intents.get(exec.intentId);
    if (!record || !intent) return undefined;
    if (isTerminalState(record.state)) return undefined;

    applyTransition(record, status, reasonCode, this.at(), detail);
    this.active.delete(exec.intentId);
    this.queue.remove(exec.intentId);

    // A command status is NOT a world outcome. Any ledger ref attached to this
    // intent is a REAL PA fact collected while the intent was active, never a
    // synthesized COMBAT_SUCCESS/MAP_VISITED.
    const eventLedgerRef = this.intentFactRef.get(exec.intentId);
    this.publish(intent, record, status, eventLedgerRef);
    return eventLedgerRef;
  }

  /**
   * Ingest authoritative PA life-ledger facts for a character and forward the
   * mapped ones to the AC2 Event Ledger. Real facts only; returns how many AC2
   * events were emitted.
   */
  async collectFacts(characterId: string): Promise<number> {
    const since = this.factCursor.get(characterId) ?? 0;
    let facts;
    try {
      facts = await this.port.readFacts(characterId, since);
    } catch {
      return 0;
    }
    let emitted = 0;
    let highest = since;
    // Correlate facts with the active intent, or the most recent one so facts
    // produced just after a directive completes are not lost.
    const correlationIntent =
      this.activeIntentId(characterId) ?? this.lastIntentByCharacter.get(characterId);
    for (const fact of facts) {
      if (fact.eventId > highest) highest = fact.eventId;
      if (!correlationIntent) continue;
      const ref = emitPaFact(this.factSink, characterId, correlationIntent, fact);
      if (ref) {
        this.intentFactRef.set(correlationIntent, ref);
        emitted += 1;
      }
    }
    if (highest > since) this.factCursor.set(characterId, highest);
    return emitted;
  }

  private beginRecord(intent: LifeIntent, at: string): IntentLifecycleRecord {
    const record = createLifecycleRecord({
      intentId: intent.intentId,
      characterId: intent.characterId,
      at,
    });
    this.records.set(intent.intentId, record);
    this.intents.set(intent.intentId, intent);
    this.lastIntentByCharacter.set(intent.characterId, intent.intentId);
    return record;
  }

  private reject(
    intent: LifeIntent,
    ctx: AdapterSubmitContext,
    reasonCode: IntentReasonCode,
    detail: string,
  ): SubmitOutcome {
    const record = this.beginRecord(intent, ctx.nowIso);
    applyTransition(record, 'FAILED', reasonCode, ctx.nowIso, detail);
    this.counters.rejected += 1;
    this.publish(intent, record, 'FAILED');
    return {
      admitted: false,
      intentId: intent.intentId,
      lifecycle: 'FAILED',
      reasonCode,
      detail,
    };
  }

  private publish(
    intent: LifeIntent,
    record: IntentLifecycleRecord,
    executionState: string,
    eventLedgerRef?: string,
  ): void {
    this.observationSequence += 1;
    const observation = buildObservation({
      intent,
      lifecycle: record.state,
      executionState,
      reasonCode: record.reasonCode,
      ...(eventLedgerRef === undefined ? {} : { eventLedgerRef }),
      updatedAt: record.updatedAt,
      sequence: this.observationSequence,
    });
    this.observations.set(intent.intentId, observation);
  }

  // -------------------------------------------------------------------------
  // Reads
  // -------------------------------------------------------------------------

  lifecycleOf(intentId: string): IntentLifecycleRecord | undefined {
    return this.records.get(intentId);
  }

  intentOf(intentId: string): LifeIntent | undefined {
    return this.intents.get(intentId);
  }

  observationOf(intentId: string): IntentObservation | undefined {
    return this.observations.get(intentId);
  }

  eventLedgerRef(intentId: string): string | undefined {
    return this.intentFactRef.get(intentId);
  }

  activeIntentId(characterId: string): string | undefined {
    for (const exec of this.active.values()) {
      if (exec.characterId === characterId) return exec.intentId;
    }
    return undefined;
  }

  activeCount(): number {
    return this.active.size;
  }

  allObservations(): readonly IntentObservation[] {
    return [...this.observations.values()].sort((a, b) => a.sequence - b.sequence);
  }

  private epochOf(characterId: string): number {
    return this.interruptEpoch.get(characterId) ?? 0;
  }

  private bumpEpoch(characterId: string): void {
    this.interruptEpoch.set(characterId, this.epochOf(characterId) + 1);
  }

  private at(): string {
    return this.nowIso();
  }
}

/**
 * Reference the safety policy so the compiler keeps the config linkage when
 * SAFETY_POLICY changes shape.
 */
export function adapterSafetyDefaults(): AdapterSafetyPolicy {
  return DEFAULT_ADAPTER_SAFETY_POLICY;
}
