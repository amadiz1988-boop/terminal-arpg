// Target selection — separate from behavior selection.
//
// Step 1: choose a high-level action (behavior selection).
// Step 2: choose a person target (this module), using relationship dimensions,
//         availability, distance and recent-interaction cooldown.
//
// Loyalty and Curiosity modify the selection tendency. Relationships are never
// reduced to a single "好感度".
//
// AC1R Review 7: the caller must supply a BOUNDED candidate list per decision
// (TARGET_SELECTION_POLICY.maxCandidatesPerDecision). `boundCandidateIds` is a
// defensive fallback for small worlds/tests only; production must not scan the
// full population on the realtime path.

import { RANDOMNESS_POLICY, RELATIONSHIP_PULL_WEIGHTS, TARGET_SELECTION_POLICY } from './config';
import { relationshipPull } from './relationship';
import { hashSeed } from './rng';
import type {
  HighLevelAction,
  RelationshipState,
  TraitVector,
} from './types';

export interface TargetCandidate {
  readonly characterId: string;
  /** 0..1 availability in the world. */
  readonly availability: number;
  /** 0..100 proximity score (higher = closer). */
  readonly proximity: number;
  /** Tick when this pair last interacted (action-scoped), if any. */
  readonly lastInteractionTick?: number;
  /** True when the target currently needs help (for HELP_NEARBY). */
  readonly needsHelp?: boolean;
  /** True when the target is a known friend (for JOIN_FRIEND). */
  readonly isFriend?: boolean;
}

export interface TargetSelectionContext {
  readonly action: HighLevelAction;
  readonly tick: number;
  readonly traits: TraitVector;
  readonly candidates: readonly TargetCandidate[];
  readonly relationships: ReadonlyMap<string, RelationshipState>;
  readonly fromCharacterId: string;
  readonly interactionCooldownTicks: number;
}

export interface ScoredTarget {
  readonly characterId: string;
  readonly score: number;
  readonly contributions: Readonly<Record<string, number>>;
}

export interface TargetSelectionResult {
  readonly targetId?: string;
  readonly ranked: readonly ScoredTarget[];
}

/**
 * Deterministic, bounded candidate selection used only when a caller hands the
 * engine a full population list. Sorting by a stable hash gives a reproducible
 * subset; it is NOT the production realtime strategy (which must pass an
 * already-bounded `candidatePartners` list).
 */
export function boundCandidateIds(
  ids: readonly string[],
  fromCharacterId: string,
  tick: number,
  limit = TARGET_SELECTION_POLICY.maxCandidatesPerDecision,
): readonly string[] {
  if (ids.length <= limit) return ids;
  return [...ids]
    .sort((a, b) => hashSeed(0, `${fromCharacterId}|${tick}|${a}`) - hashSeed(0, `${fromCharacterId}|${tick}|${b}`))
    .slice(0, limit);
}

export function selectTarget(ctx: TargetSelectionContext): TargetSelectionResult {
  const P = TARGET_SELECTION_POLICY;
  const loyalty = ctx.traits.Loyalty / 100;
  const curiosity = ctx.traits.Curiosity / 100;
  const ranked: ScoredTarget[] = [];

  for (const candidate of ctx.candidates) {
    const relationship = ctx.relationships.get(`${ctx.fromCharacterId}->${candidate.characterId}`);
    const pull = relationshipPull(relationship, RELATIONSHIP_PULL_WEIGHTS);
    const availability = candidate.availability * P.scaleAvailability;
    const proximity = (candidate.proximity / 100) * P.scaleProximity;
    const cooldown = cooldownFactor(candidate.lastInteractionTick, ctx.tick, ctx.interactionCooldownTicks);

    const familiarity = relationship ? relationship.dimensions.Familiarity / 100 : 0;
    const trust = relationship ? relationship.dimensions.Trust / 100 : 0;

    const loyaltyBonus = loyalty * (familiarity * P.loyaltyFamiliarityWeight + trust * P.loyaltyTrustWeight);
    const curiosityBonus = curiosity * ((1 - familiarity) * P.curiosityNoveltyWeight);

    let actionBonus = 0;
    if (ctx.action === 'HELP_NEARBY') {
      actionBonus += candidate.needsHelp ? P.helpNeededBonus : P.helpNotNeededPenalty;
    }
    if (ctx.action === 'JOIN_FRIEND') {
      actionBonus += candidate.isFriend ? P.friendBonus : P.nonFriendPenalty;
    }
    if (ctx.action === 'SEEK_PARTY' || ctx.action === 'SOCIALIZE') {
      actionBonus += candidate.availability * P.openSocialAvailabilityBonus;
    }

    const score = pull * P.scaleRelationshipPull + availability + proximity + loyaltyBonus + curiosityBonus + actionBonus - cooldown;

    ranked.push({
      characterId: candidate.characterId,
      score: round3(score),
      contributions: {
        RelationshipPull: round3(pull * P.scaleRelationshipPull),
        Availability: round3(availability),
        Proximity: round3(proximity),
        LoyaltyBonus: round3(loyaltyBonus),
        CuriosityBonus: round3(curiosityBonus),
        ActionBonus: round3(actionBonus),
        CooldownPenalty: round3(-cooldown),
      },
    });
  }

  ranked.sort((a, b) => b.score - a.score);
  return { targetId: ranked[0]?.characterId, ranked };
}

function cooldownFactor(
  lastInteractionTick: number | undefined,
  tick: number,
  cooldownTicks: number,
): number {
  if (lastInteractionTick === undefined || lastInteractionTick < 0) return 0;
  const readyAt = lastInteractionTick + cooldownTicks;
  if (readyAt <= tick) return 0;
  return Math.min(
    TARGET_SELECTION_POLICY.cooldownPenaltyCap,
    (readyAt - tick) * TARGET_SELECTION_POLICY.cooldownPenaltyPerTick,
  );
}

export function targetNoiseAmplitude(): number {
  return RANDOMNESS_POLICY.noiseAmplitude;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}
