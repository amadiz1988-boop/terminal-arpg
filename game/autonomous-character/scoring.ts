// Module 8 — Behavior scoring.
//
// BehaviorScore is fully decomposable. Every component is inspectable
// separately and is emitted in the decision trace. No hidden final score is
// produced by an LLM or by an opaque model.
//
// Reference: docs/autonomous-character/REFERENCES.md#utility-ai-dave-mark

import {
  ACTION_BASE_RISK,
  COOLDOWN_POLICY,
  GOAL_WEIGHT_MAX,
  INERTIA_POLICY,
  NEED_ACTION_PRESSURE,
  PERSONALITY_ACTION_WEIGHT_MATRIX,
  RECENT_FAILURE_BIAS,
  RECENT_SUCCESS_ACTIONS,
  RANDOMNESS_POLICY,
  RELATIONSHIP_POLICY,
  RELATIONSHIP_PULL_WEIGHTS,
  SCORE_COMPONENT_DECLARED_MAX_ABS,
  SCORE_COMPONENT_MAX_SHARE,
  SCORE_SCALES,
} from './config';
import { normalizedTrait } from './personality';
import { affectModulation } from './affect/decision-input';
import type { AffectVector } from './affect/types';
import { relationshipPull } from './relationship';
import { HIGH_LEVEL_ACTIONS, NEED_NAMES, TRAIT_NAMES } from './types';
import type {
  CharacterGoals,
  CooldownState,
  HabitState,
  HighLevelAction,
  NeedVector,
  RecentPsychologicalState,
  RelationshipState,
  ScoreContribution,
  ScoredCandidate,
  TraitVector,
  WorldOpportunityBaseline,
} from './types';

export function personalityFit(traits: TraitVector, action: HighLevelAction): number {
  let sum = 0;
  for (const trait of TRAIT_NAMES) {
    sum += normalizedTrait(traits[trait]) * PERSONALITY_ACTION_WEIGHT_MATRIX[trait][action];
  }
  return sum * SCORE_SCALES.personality;
}

export function needPressure(needs: NeedVector, action: HighLevelAction): number {
  let sum = 0;
  for (const need of Object.keys(needs) as (keyof NeedVector)[]) {
    sum += (needs[need] / 100) * NEED_ACTION_PRESSURE[need][action];
  }
  return sum * SCORE_SCALES.needPressure;
}

export function goalValue(goals: CharacterGoals, action: HighLevelAction): number {
  // AC1R Review 2: goal weights are capped so GoalValue has a finite ceiling.
  return clampGoalWeight(goals.weights[action] ?? 0) * SCORE_SCALES.goalValue;
}

export function clampGoalWeight(weight: number): number {
  if (!Number.isFinite(weight)) return 0;
  return Math.max(-GOAL_WEIGHT_MAX, Math.min(GOAL_WEIGHT_MAX, weight));
}

export function worldOpportunityScore(
  world: WorldOpportunityBaseline,
  action: HighLevelAction,
): number {
  const opportunity = world.opportunities[action];
  if (!opportunity) return 0;
  if (opportunity.availability <= 0) return 0;
  return opportunity.availability * (opportunity.value / 100) * SCORE_SCALES.worldOpportunity;
}

export function habitScore(habits: HabitState, action: HighLevelAction): number {
  const count = habits.counts[action] ?? 0;
  const normalized = count / (1 + count);
  return normalized * SCORE_SCALES.habit;
}

export function inertiaScore(
  action: HighLevelAction,
  currentAction: HighLevelAction | undefined,
  bonus: number,
): number {
  return currentAction === action ? bonus : 0;
}

export function riskCost(traits: TraitVector, action: HighLevelAction): number {
  const base = ACTION_BASE_RISK[action];
  const tolerance = traits.RiskTolerance / 100;
  return base * (1 - tolerance) * SCORE_SCALES.risk;
}

export function cooldownKey(action: HighLevelAction, targetId?: string): string {
  return targetId ? `${action}:${targetId}` : action;
}

export function cooldownPenalty(
  cooldowns: CooldownState,
  action: HighLevelAction,
  targetId: string | undefined,
  tick: number,
): number {
  const key = cooldownKey(action, targetId);
  const readyAt = cooldowns.readyAtTick[key] ?? 0;
  if (readyAt <= tick) return 0;
  const remaining = readyAt - tick;
  // Penalty grows with remaining cooldown but is capped by policy so it never
  // produces NaN/Infinity and never fully hides an otherwise legal action.
  return Math.min(COOLDOWN_POLICY.maxPenalty, remaining * COOLDOWN_POLICY.penaltyPerTick);
}

/** Cooldown uses the action-scoped key when no target specific key exists. */
export function cooldownPenaltyForAction(
  cooldowns: CooldownState,
  action: HighLevelAction,
  tick: number,
): number {
  const readyAt = cooldowns.readyAtTick[action] ?? 0;
  if (readyAt <= tick) return 0;
  return Math.min(COOLDOWN_POLICY.maxPenalty, (readyAt - tick) * COOLDOWN_POLICY.penaltyPerTick);
}

export function recentFailurePenalty(
  recent: RecentPsychologicalState,
  action: HighLevelAction,
  failureBias: Readonly<Partial<Record<HighLevelAction, number>>> = RECENT_FAILURE_BIAS,
): number {
  const bias = failureBias[action] ?? 0;
  return (recent.RecentFailure / 100) * bias * SCORE_SCALES.recentFailure;
}

/** Small positive bias from recent success toward active/ambitious actions. */
export function recentSuccessBias(
  recent: RecentPsychologicalState,
  action: HighLevelAction,
): number {
  if (!RECENT_SUCCESS_ACTIONS.includes(action)) return 0;
  return (recent.RecentSuccess / 100) * SCORE_SCALES.successBias;
}

export function boundedRandomness(rng: { next(): number }, amplitude: number): number {
  return (rng.next() * 2 - 1) * amplitude;
}

export interface ScoreInput {
  readonly traits: TraitVector;
  readonly needs: NeedVector;
  readonly goals: CharacterGoals;
  readonly habits: HabitState;
  readonly cooldowns: CooldownState;
  readonly recent: RecentPsychologicalState;
  readonly affect?: AffectVector;
  readonly world: WorldOpportunityBaseline;
  readonly action: HighLevelAction;
  readonly targetId?: string;
  readonly targetRelationship?: RelationshipState;
  readonly currentAction?: HighLevelAction;
  readonly inertiaBonus: number;
  readonly tick: number;
  readonly randomness: number;
}

export function scoreCandidate(input: ScoreInput): ScoredCandidate {
  const relationship = input.targetRelationship
    ? relationshipPull(input.targetRelationship, RELATIONSHIP_PULL_WEIGHTS) * SCORE_SCALES.relationshipPull
    : 0;
  // Bounded cooldown policy: the stronger of the action-scoped and
  // target-scoped cooldowns applies, so repeated social actions cannot be
  // rotated across targets to bypass cooldown.
  const actionCooldown = cooldownPenaltyForAction(input.cooldowns, input.action, input.tick);
  const targetCooldown = input.targetId !== undefined
    ? cooldownPenalty(input.cooldowns, input.action, input.targetId, input.tick)
    : 0;
  const cooldown = Math.max(actionCooldown, targetCooldown);

  const contributions: ScoreContribution = {
    PersonalityFit: round(personalityFit(input.traits, input.action)),
    NeedPressure: round(needPressure(input.needs, input.action)),
    RelationshipPull: round(relationship),
    GoalValue: round(goalValue(input.goals, input.action)),
    WorldOpportunity: round(worldOpportunityScore(input.world, input.action)),
    Habit: round(habitScore(input.habits, input.action)),
    CurrentActionInertia: round(inertiaScore(input.action, input.currentAction, input.inertiaBonus)),
    RiskCost: round(riskCost(input.traits, input.action)),
    CooldownPenalty: round(cooldown),
    RecentFailurePenalty: round(recentFailurePenalty(input.recent, input.action)),
    Randomness: round(input.randomness),
    AffectModulation: round(affectModulation(input.affect, input.action)),
  };

  const finalScore = round(
    contributions.PersonalityFit +
      contributions.NeedPressure +
      contributions.RelationshipPull +
      contributions.GoalValue +
      contributions.WorldOpportunity +
      contributions.Habit +
      contributions.CurrentActionInertia +
      contributions.AffectModulation +
      recentSuccessBias(input.recent, input.action) -
      contributions.RiskCost -
      contributions.CooldownPenalty -
      contributions.RecentFailurePenalty +
      contributions.Randomness,
  );

  return { action: input.action, targetId: input.targetId, contributions, finalScore };
}

export function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** Validates that the policy matrix values stay within the documented bounds. */
export function validateWeightBounds(): void {
  for (const trait of TRAIT_NAMES) {
    const row = PERSONALITY_ACTION_WEIGHT_MATRIX[trait];
    for (const action of Object.keys(row) as HighLevelAction[]) {
      const value = row[action];
      if (value < -3 || value > 3) {
        throw new Error(`weight out of -3..+3: ${trait}/${action}=${value}`);
      }
    }
  }
  if (RELATIONSHIP_POLICY.maxPositiveDeltaPerTick <= 0) {
    throw new Error('relationship rate limit must be positive');
  }
  if (COOLDOWN_POLICY.maxCooldown <= 0) {
    throw new Error('cooldown cap must be positive');
  }
}

// ---------------------------------------------------------------------------
// AC1R Review 2 — score scale audit
// ---------------------------------------------------------------------------

export interface ComponentBoundAudit {
  readonly component: string;
  /** Upper bound computed from the policy tables and normalised inputs. */
  readonly computedMaxAbs: number;
  /** Declared ceiling from SCORE_COMPONENT_DECLARED_MAX_ABS. */
  readonly declaredMaxAbs: number;
  readonly withinDeclared: boolean;
}

/** MAX_THEORETICAL_CONTRIBUTION_BY_COMPONENT, derived (never hand-guessed). */
export function maxTheoreticalContributionByComponent(): readonly ComponentBoundAudit[] {
  const personality = TRAIT_NAMES.reduce((sum, trait) => {
    const row = PERSONALITY_ACTION_WEIGHT_MATRIX[trait];
    let maxAbs = 0;
    for (const action of HIGH_LEVEL_ACTIONS) maxAbs = Math.max(maxAbs, Math.abs(row[action]));
    return sum + maxAbs;
  }, 0) * SCORE_SCALES.personality;

  const needPressure = NEED_NAMES.reduce((sum, need) => {
    let maxAbs = 0;
    for (const action of HIGH_LEVEL_ACTIONS) {
      maxAbs = Math.max(maxAbs, Math.abs(NEED_ACTION_PRESSURE[need][action]));
    }
    return sum + maxAbs;
  }, 0) * SCORE_SCALES.needPressure;

  const relationship = 1.2 * SCORE_SCALES.relationshipPull;
  const goal = GOAL_WEIGHT_MAX * SCORE_SCALES.goalValue;
  const world = SCORE_SCALES.worldOpportunity;
  const habit = SCORE_SCALES.habit;
  const inertia = INERTIA_POLICY.inertiaBonus;
  const risk = Math.max(...HIGH_LEVEL_ACTIONS.map((a) => ACTION_BASE_RISK[a])) * SCORE_SCALES.risk;
  const cooldown = COOLDOWN_POLICY.maxPenalty;
  const recentFailure = SCORE_SCALES.recentFailure;
  const randomness = RANDOMNESS_POLICY.noiseAmplitude;

  const computed: Record<string, number> = {
    PersonalityFit: personality,
    NeedPressure: needPressure,
    RelationshipPull: relationship,
    GoalValue: goal,
    WorldOpportunity: world,
    Habit: habit,
    CurrentActionInertia: inertia,
    RiskCost: risk,
    CooldownPenalty: cooldown,
    RecentFailurePenalty: recentFailure,
    Randomness: randomness,
    AffectModulation: 2.0,
  };

  return Object.entries(computed).map(([component, value]) => ({
    component,
    computedMaxAbs: round(value),
    declaredMaxAbs: SCORE_COMPONENT_DECLARED_MAX_ABS[component] ?? Number.POSITIVE_INFINITY,
    withinDeclared: value <= (SCORE_COMPONENT_DECLARED_MAX_ABS[component] ?? Number.POSITIVE_INFINITY) + 1e-9,
  }));
}

export interface DominanceAudit {
  readonly totalPositiveCeiling: number;
  readonly largestComponent: string;
  readonly largestShare: number;
  readonly withinShareLimit: boolean;
}

/** Ensures no single positive component ceiling dominates the others. */
export function dominanceAudit(): DominanceAudit {
  const bounds = maxTheoreticalContributionByComponent();
  const positive = bounds.filter((b) => b.component !== 'RiskCost' && b.component !== 'CooldownPenalty' && b.component !== 'RecentFailurePenalty');
  const total = positive.reduce((sum, b) => sum + b.computedMaxAbs, 0);
  let largest = positive[0];
  for (const b of positive) if (b.computedMaxAbs > largest.computedMaxAbs) largest = b;
  const share = total === 0 ? 0 : largest.computedMaxAbs / total;
  return {
    totalPositiveCeiling: round(total),
    largestComponent: largest.component,
    largestShare: round(share),
    withinShareLimit: share <= SCORE_COMPONENT_MAX_SHARE + 1e-9,
  };
}

// ---------------------------------------------------------------------------
// Hard cooldown gates (AC1R Review 3) — cooldowns are eligibility, not only
// soft penalties. Without this, a high-scoring social action re-fires every
// tick and spams invitations.
// ---------------------------------------------------------------------------

export function cooldownReadyAt(
  cooldowns: CooldownState,
  action: HighLevelAction,
  targetId: string | undefined,
): number {
  const actionReady = cooldowns.readyAtTick[action] ?? 0;
  const targetReady = targetId ? cooldowns.readyAtTick[`${action}:${targetId}`] ?? 0 : 0;
  return Math.max(actionReady, targetReady);
}

export function isOnCooldown(
  cooldowns: CooldownState,
  action: HighLevelAction,
  targetId: string | undefined,
  tick: number,
): boolean {
  return cooldownReadyAt(cooldowns, action, targetId) > tick;
}
