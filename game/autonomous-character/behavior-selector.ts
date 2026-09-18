// Modules 6, 8, 9, 11 — Behavior selection.
//
// Pipeline:
//   1. build legal candidates (permissions + world + safety + hard cooldowns
//      + bounded social guardrails)
//   2. score every legal candidate with full decomposition
//   3. apply behavior inertia / minimum tenure / switch threshold
//   4. take bounded top-N (default 3)
//   5. weighted (softmax) selection among top-N using seeded RNG
//
// Randomness can never let a terrible/unsafe low-ranked action beat all good
// options: only top-N candidates are eligible and noise is bounded.
//
// Explainability (AC1R Review 10) is emitted from real contribution values only.
// Reference: docs/autonomous-character/REFERENCES.md#utility-ai-dave-mark

import {
  AUTHORITY_PRIORITY,
  INERTIA_POLICY,
  RANDOMNESS_POLICY,
  SAFETY_POLICY,
  SOCIAL_GUARDRAIL_POLICY,
  TARGET_SELECTION_POLICY,
  TICK_DURATION_MODEL,
} from './config';
import { checkActionPermission } from './permissions';
import { affectReasonCodes } from './affect/observability';
import { scoreCandidate } from './scoring';
import { boundCandidateIds, selectTarget } from './target-selection';
import {
  HIGH_LEVEL_ACTIONS,
  TARGETED_ACTIONS,
} from './types';
import type {
  ActionCandidate,
  AutonomousCharacterState,
  DecisionResult,
  DecisionTrace,
  HighLevelAction,
  ScoreContribution,
  ScoredCandidate,
  SelectionInput,
} from './types';

interface BuiltCandidate {
  readonly candidate: ActionCandidate;
  /** Real target-score contributions for the chosen target (WHY_THIS_TARGET). */
  readonly targetRationale?: readonly string[];
}

interface ScoredEntry {
  readonly scored: ScoredCandidate;
  readonly targetRationale?: readonly string[];
}

export function buildLegalCandidates(input: SelectionInput): BuiltCandidate[] {
  const { character, world, safety } = input;
  const built: BuiltCandidate[] = [];

  for (const action of HIGH_LEVEL_ACTIONS) {
    const permission = checkActionPermission(action, character.permissions);
    if (!permission.allowed) {
      built.push({ candidate: { action, legal: false, blockedReason: `PERMISSION:${permission.missing.join('|')}` } });
      continue;
    }

    if (safety.dead && SAFETY_POLICY.deadBlockedActions.includes(action)) {
      built.push({ candidate: { action, legal: false, blockedReason: 'SAFETY:DEAD' } });
      continue;
    }

    if (safety.survivalEmergency && !SAFETY_POLICY.emergencyAllowedActions.includes(action)) {
      built.push({ candidate: { action, legal: false, blockedReason: 'SAFETY:SURVIVAL_EMERGENCY' } });
      continue;
    }

    const opportunity = world.opportunities[action];
    if (!opportunity || opportunity.availability <= 0) {
      built.push({ candidate: { action, legal: false, blockedReason: 'WORLD_UNAVAILABLE' } });
      continue;
    }

    if (TARGETED_ACTIONS.includes(action)) {
      const candidateIds = targetCandidateIds(action, input);
      const target = selectTarget({
        action,
        tick: world.tick,
        traits: character.traits,
        candidates: candidateIds.map((c) => c.candidate),
        relationships: input.relationships,
        fromCharacterId: character.identity.characterId,
        interactionCooldownTicks: TARGET_SELECTION_POLICY.interactionCooldownTicks,
      });
      if (!target.targetId) {
        built.push({ candidate: { action, legal: false, blockedReason: 'NO_TARGET' } });
        continue;
      }

      const chosen = target.ranked.find((r) => r.characterId === target.targetId);
      built.push({
        candidate: { action, legal: true, targetId: target.targetId },
        targetRationale: chosen ? targetRationale(chosen) : undefined,
      });
      continue;
    }

    built.push({ candidate: { action, legal: true } });
  }

  return built;
}

interface CandidateWithRationale {
  readonly candidate: {
    readonly characterId: string;
    readonly availability: number;
    readonly proximity: number;
    readonly needsHelp?: boolean;
    readonly isFriend?: boolean;
    readonly lastInteractionTick?: number;
  };
  readonly rationale: readonly string[];
}

function targetCandidateIds(action: HighLevelAction, input: SelectionInput): readonly CandidateWithRationale[] {
  const self = input.character.identity.characterId;
  const worldPartners =
    input.world.candidatePartners?.[self] ??
    boundCandidateIds(input.world.availablePartners, self, input.world.tick);
  const others = worldPartners.filter((id) => id !== self);
  const helperIds =
    input.world.helpNeededBy.length > 0
      ? boundCandidateIds(input.world.helpNeededBy, `${self}:help`, input.world.tick)
      : [];
  const helper = helperIds.filter((id) => id !== self);

  const withMeta = (id: string, proximity: number, extra: Partial<CandidateWithRationale['candidate']>): CandidateWithRationale => {
    const rel = input.relationships.get(`${self}->${id}`);
    return {
      candidate: {
        characterId: id,
        availability: 1,
        proximity,
        lastInteractionTick: rel?.lastInteractionTick,
        ...extra,
      },
      rationale: [],
    };
  };

  if (action === 'HELP_NEARBY') {
    return helper.map((id) => withMeta(id, TARGET_SELECTION_POLICY.proximityHelper, { needsHelp: true, isFriend: true }));
  }
  if (action === 'JOIN_FRIEND') {
    return others
      .filter((id) => isFriend(input, id))
      .map((id) => withMeta(id, TARGET_SELECTION_POLICY.proximityFriend, { isFriend: true }));
  }
  return others.map((id) =>
    withMeta(id, TARGET_SELECTION_POLICY.proximityDefault, { isFriend: isFriend(input, id) }),
  );
}

function isFriend(input: SelectionInput, id: string): boolean {
  const rel = input.relationships.get(`${input.character.identity.characterId}->${id}`);
  return !!rel && rel.dimensions.Familiarity >= 20 && rel.dimensions.Conflict < 40;
}

/**
 * Bounded daily initiation budget (AC1R Review 3). Generic policy, never
 * archetype-specific. Absent SocialGuardState means the budget is not tracked
 * (small unit tests); hard cooldowns still apply.
 */
export function socialGuardCheck(
  input: SelectionInput,
  action: HighLevelAction,
  targetId: string | undefined,
  inGameDay: number,
): { allowed: boolean; reason: string } {
  if (!SOCIAL_GUARDRAIL_POLICY.invitationActions.includes(action)) {
    return { allowed: true, reason: 'NOT_AN_INVITATION' };
  }
  const guard = input.character.socialGuard;
  if (!guard) return { allowed: true, reason: 'SOCIAL_GUARD_ABSENT' };
  const dayKey = String(inGameDay);
  const usedToday = guard.initiationsByDay[dayKey] ?? 0;
  if (usedToday >= SOCIAL_GUARDRAIL_POLICY.maxInitiationsPerDay) {
    return { allowed: false, reason: `SOCIAL:DAILY_BUDGET:${usedToday}` };
  }
  if (targetId !== undefined) {
    const targetKey = `${dayKey}:${targetId}`;
    const usedForTarget = guard.initiationsByTargetByDay[targetKey] ?? 0;
    if (usedForTarget >= SOCIAL_GUARDRAIL_POLICY.maxInitiationsPerTargetPerDay) {
      return { allowed: false, reason: `SOCIAL:TARGET_DAILY_BUDGET:${usedForTarget}` };
    }
  }
  return { allowed: true, reason: 'WITHIN_BUDGET' };
}

function effectiveInertiaBonus(input: SelectionInput): number {
  const { character, world } = input;
  if (!character.currentAction) return 0;
  const tenure = tenureTicks(character, world.tick);
  const decayed = INERTIA_POLICY.inertiaBonus - tenure * INERTIA_POLICY.inertiaDecayPerTick;
  return Math.max(INERTIA_POLICY.inertiaFloor, decayed);
}

function tenureTicks(character: AutonomousCharacterState, tick: number): number {
  const start = character.currentActionRunStartTick ?? character.currentActionStartedTick;
  if (start === undefined) return Number.POSITIVE_INFINITY;
  return Math.max(0, tick - start);
}

export function selectBehavior(input: SelectionInput): DecisionResult {
  const isLegal = (action: HighLevelAction) =>
    input.world.opportunities[action]?.availability > 0 &&
    checkActionPermission(action, input.character.permissions).allowed;

  // 1. Hard operator/player command wins outright.
  if (input.safety.hardCommand) {
    const action = input.safety.hardCommand;
    if (isLegal(action)) {
      return buildForcedResult(input, action, []);
    }
    return buildForcedResult(input, 'IDLE_PERSONAL_TIME', [
      `HARD_COMMAND_REJECTED:${action}`,
    ]);
  }

  const inertiaBonus = effectiveInertiaBonus(input);
  const built = buildLegalCandidates(input);
  const legal = built.filter((b) => b.candidate.legal);
  const notes: string[] = [];
  const denied = built.filter((b) => !b.candidate.legal).map((b) => `${b.candidate.action}:${b.candidate.blockedReason}`);

  const scored: ScoredEntry[] = legal.map((entry) => {
    const { action, targetId } = entry.candidate;
    const relationship = targetId
      ? input.relationships.get(`${input.character.identity.characterId}->${targetId}`)
      : undefined;
    const randomness = (input.rng.next() * 2 - 1) * RANDOMNESS_POLICY.noiseAmplitude;
    return {
      scored: scoreCandidate({
        traits: input.character.traits,
        needs: input.character.needs,
        goals: input.character.goals,
        habits: input.character.habits,
        cooldowns: input.character.cooldowns,
        recent: input.character.recent,
        affect: input.character.affect,
        world: input.world,
        action,
        targetId,
        targetRelationship: relationship,
        currentAction: input.character.currentAction,
        inertiaBonus,
        tick: input.world.tick,
        randomness,
      }),
      targetRationale: entry.targetRationale,
    };
  });

  scored.sort((a, b) => b.scored.finalScore - a.scored.finalScore);

  const currentEntry = input.character.currentAction
    ? scored.find(
        (s) =>
          s.scored.action === input.character.currentAction &&
          (input.character.currentActionTargetId === undefined ||
            s.scored.targetId === input.character.currentActionTargetId),
      )
    : undefined;

  // Tenure is keyed to the ACTION (not the target): a character committed to
  // "seek party" may switch partners without that counting as a life-direction
  // change. This is what makes minimum tenure actually hold.
  const currentActionEntry = input.character.currentAction
    ? scored.find((s) => s.scored.action === input.character.currentAction)
    : undefined;

  const topN = scored.slice(0, Math.min(RANDOMNESS_POLICY.topN, scored.length));
  let chosen: ScoredEntry | undefined;

  const tenure = tenureTicks(input.character, input.world.tick);
  const bestOther = topN.find((s) => !isSameAsCurrent(s.scored, input));

  if (currentActionEntry && tenure < INERTIA_POLICY.minActionTenureTicks) {
    // 2a. Minimum tenure: ordinary actions cannot flip faster than this.
    chosen = currentActionEntry;
    notes.push('MIN_TENURE_HELD');
  } else if (
    currentEntry &&
    bestOther &&
    bestOther.scored.finalScore <= currentEntry.scored.finalScore + INERTIA_POLICY.switchThreshold
  ) {
    // 2b. Anti-thrash: an ordinary new action must beat current + threshold.
    chosen = currentEntry;
    notes.push('INERTIA_HELD');
  } else {
    const pool = topN.length > 0 ? topN : scored;
    chosen = weightedPick(pool, input.rng);
    if (currentEntry && chosen !== currentEntry) notes.push('INERTIA_SWITCH');
  }

  if (!chosen) {
    // No legal candidate at all: fall back to a safe idle intent.
    return buildForcedResult(input, 'IDLE_PERSONAL_TIME', [
      ...denied.map((d) => `FILTERED:${d}`),
      'NO_LEGAL_CANDIDATE',
    ]);
  }

  const alternatives = topN.filter((s) => s !== chosen).map((s) => s.scored).slice(0, RANDOMNESS_POLICY.topN);
  const trace = buildTrace(input, chosen, alternatives, notes, denied, inertiaBonus, currentEntry);
  return { action: chosen.scored.action, targetId: chosen.scored.targetId, trace };
}

function isSameAsCurrent(scored: ScoredCandidate, input: SelectionInput): boolean {
  if (scored.action !== input.character.currentAction) return false;
  if (input.character.currentActionTargetId === undefined) return true;
  return scored.targetId === input.character.currentActionTargetId;
}

function weightedPick(pool: readonly ScoredEntry[], rng: { next(): number }): ScoredEntry {
  const max = Math.max(...pool.map((s) => s.scored.finalScore));
  const temperature = Math.max(0.001, RANDOMNESS_POLICY.temperature);
  const weights = pool.map((s) => Math.exp((s.scored.finalScore - max) / temperature));
  const total = weights.reduce((a, b) => a + b, 0);
  if (total <= 0) return pool[0];
  let roll = rng.next() * total;
  for (let i = 0; i < pool.length; i += 1) {
    roll -= weights[i];
    if (roll <= 0) return pool[i];
  }
  return pool[pool.length - 1];
}

function topFactorLabel(contributions: ScoreContribution): string {
  let best = 'none';
  let bestAbs = 0;
  for (const [name, value] of Object.entries(contributions)) {
    if (Math.abs(value) > bestAbs) {
      bestAbs = Math.abs(value);
      best = `${name}=${value}`;
    }
  }
  return best;
}

function targetRationale(target: { characterId: string; score: number; contributions: Readonly<Record<string, number>> }): readonly string[] {
  const entries = Object.entries(target.contributions)
    .filter(([, value]) => Math.abs(value) > 0.001)
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
    .slice(0, 4)
    .map(([name, value]) => `${name}=${value}`);
  return [`TARGET=${target.characterId}`, `TARGET_SCORE=${target.score}`, ...entries];
}

function buildTrace(
  input: SelectionInput,
  chosen: ScoredEntry,
  alternatives: readonly ScoredCandidate[],
  notes: readonly string[],
  denied: readonly string[],
  inertiaBonus: number,
  currentEntry: ScoredEntry | undefined,
): DecisionTrace {
  const contributions = chosen.scored.contributions;
  const topFactors = Object.entries(contributions)
    .filter(([, value]) => Math.abs(value) > 0.001)
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
    .slice(0, 3)
    .map(([name, value]) => `${name}=${value}`);

  const whyThisAction = Object.entries(contributions)
    .filter(([, value]) => Math.abs(value) > 0.001)
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
    .slice(0, 5)
    .map(([name, value]) => `${name}=${value}`);

  const whyNotAlternatives = alternatives.map((alt) => {
    const gap = Math.round((chosen.scored.finalScore - alt.finalScore) * 1000) / 1000;
    return `${alt.action}${alt.targetId ? `:${alt.targetId}` : ''} score=${alt.finalScore} gap=${gap} top=${topFactorLabel(alt.contributions)}`;
  });

  const sinceLastDecision: string[] = [];
  const previousAction = input.character.currentAction;
  if (previousAction === undefined) {
    sinceLastDecision.push('PREVIOUS_ACTION=NONE', 'FIRST_DECISION');
  } else {
    sinceLastDecision.push(`PREVIOUS_ACTION=${previousAction}`);
    const switched = chosen.scored.action !== previousAction;
    sinceLastDecision.push(`SWITCHED=${switched ? 'YES' : 'NO'}`);
    if (currentEntry) {
      const delta = Math.round((chosen.scored.finalScore - currentEntry.scored.finalScore) * 1000) / 1000;
      sinceLastDecision.push(`PREVIOUS_ACTION_SCORE=${currentEntry.scored.finalScore}`, `SCORE_DELTA=${delta}`);
    } else {
      sinceLastDecision.push('PREVIOUS_ACTION_NOT_LEGAL');
    }
    for (const note of notes) sinceLastDecision.push(`NOTE:${note}`);
  }

  return {
    tick: input.world.tick,
    inGameDay: Math.floor(input.world.tick / TICK_DURATION_MODEL.ticksPerDay),
    characterId: input.character.identity.characterId,
    action: chosen.scored.action,
    targetId: chosen.scored.targetId,
    finalScore: chosen.scored.finalScore,
    contributions,
    alternatives,
    topFactors,
    currentAction: input.character.currentAction,
    currentActionScore: currentEntry?.scored.finalScore,
    switchThreshold: INERTIA_POLICY.switchThreshold,
    inertiaApplied: notes.includes('INERTIA_HELD') || notes.includes('MIN_TENURE_HELD'),
    authorityNotes: [
      ...AUTHORITY_PRIORITY.slice(0, 5).map((authority) => `AUTHORITY:${authority}`),
      ...notes,
      ...denied,
      `INERTIA_BONUS:${round3(inertiaBonus)}`,
    ],
    whyThisAction,
    whyNotAlternatives,
    whyThisTarget: chosen.targetRationale ?? [],
    sinceLastDecision,
    previousAction,
    affectReasonCodes: affectReasonCodes({
      affect: input.character.affect,
      needs: input.character.needs,
      recentFailure: input.character.recent.RecentFailure,
    }),
  };
}

function buildForcedResult(
  input: SelectionInput,
  action: HighLevelAction,
  notes: readonly string[],
): DecisionResult {
  const zero = {
    PersonalityFit: 0, NeedPressure: 0, RelationshipPull: 0, GoalValue: 0,
    WorldOpportunity: 0, Habit: 0, CurrentActionInertia: 0, RiskCost: 0,
    CooldownPenalty: 0, RecentFailurePenalty: 0, Randomness: 0, AffectModulation: 0,
  };
  const trace: DecisionTrace = {
    tick: input.world.tick,
    inGameDay: Math.floor(input.world.tick / TICK_DURATION_MODEL.ticksPerDay),
    characterId: input.character.identity.characterId,
    action,
    finalScore: 0,
    contributions: zero,
    alternatives: [],
    topFactors: ['AUTHORITY_OVERRIDE'],
    switchThreshold: INERTIA_POLICY.switchThreshold,
    inertiaApplied: false,
    authorityNotes: notes,
    whyThisAction: ['AUTHORITY_OVERRIDE'],
    whyNotAlternatives: [],
    whyThisTarget: [],
    sinceLastDecision: input.character.currentAction === undefined
      ? ['PREVIOUS_ACTION=NONE']
      : [`PREVIOUS_ACTION=${input.character.currentAction}`],
    previousAction: input.character.currentAction,
    affectReasonCodes: [],
  };
  return { action, trace };
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}
