// Phase E — pure 7-day simulation harness.
//
// No LLM, no production runtime, no real clock waits. The simulation is fully
// driven by the pure decision core and a deterministic seeded RNG.

import {
  COOLDOWN_POLICY,
  HABIT_DECAY_PER_TICK,
  INERTIA_INTERRUPT_EVENTS,
  REPETITIVE_FARM_STRIDE,
  SAFETY_POLICY,
  SIMULATION_POLICY,
  SOCIAL_GUARDRAIL_POLICY,
} from '../config';
import { selectBehavior } from '../behavior-selector';
import { applyActionToNeeds, applyNeedEvent, tickPassiveNeeds } from '../needs';
import { applyPersonalityDrift } from '../personality';
import {
  applyDailyRelationshipDecay,
  applyRelationshipEvent,
  createRelationship,
  recordInteraction,
  relationshipKey,
} from '../relationship';
import {
  createRecentEventLog,
  deriveRecentState,
  pushRecentEvents,
  type RecentEvent,
  type RecentEventLog,
} from '../recent-state';
import { SeededRandom, hashSeed } from '../rng';
import { ARCHETYPE_FIXTURES } from '../fixtures/archetypes';
import {
  HIGH_LEVEL_ACTIONS,
} from '../types';
import type {
  AdminIdentityFilter,
  AutonomousCharacterState,
  CharacterGoals,
  CooldownState,
  DecisionResult,
  HabitState,
  HighLevelAction,
  NeedVector,
  PermissionProfile,
  RelationshipState,
  SocialGuardState,
  TraitVector,
} from '../types';
import { createCharacterRecord } from '../identity';
import {
  advanceWorld,
  buildWorldBaseline,
  createInitialWorld,
  type WorldState,
} from './world';

export interface SimMetrics {
  readonly actionTicks: Record<HighLevelAction, number>;
  totalTicks: number;
  soloTicks: number;
  partyTicks: number;
  socialTicks: number;
  questTicks: number;
  exploreTicks: number;
  activeInvitations: number;
  acceptedInvitations: number;
  helpEvents: number;
  exploredAreas: number;
  questsCompleted: number;
  moneyActions: number;
  socialInteractions: number;
  uniquePartners: Set<string>;
  partnerCounts: Record<string, number>;
  actionSwitchCount: number;
  deaths: number;
  lastAction?: HighLevelAction;
  impossible: Record<HighLevelAction, number>;
  /** Actions selected while the world had zero availability (must be 0). */
  selectedUnavailable: number;
  /** Active actions selected during death/survival emergency (must be 0). */
  safetyViolations: number;
  // --- AC1R Review 3/6 metrics ---
  /** Consecutive-run lengths of the selected action, in ticks. */
  actionRunLengths: number[];
  /** Invitations re-attempted toward a target inside its cooldown (must be 0). */
  repeatInviteWithinCooldown: number;
  /** Largest one-day initiation total observed for this character. */
  maxInitiationsInOneDay: number;
  /** Initiation count per target over the whole run. */
  initiationsByTarget: Record<string, number>;
  /** Invitations suppressed by a guardrail (budget/cooldown). */
  suppressedInvites: number;
}

export interface SimCharacter {
  readonly id: string;
  readonly name: string;
  readonly professionLabel: string;
  traits: TraitVector;
  needs: NeedVector;
  readonly goals: CharacterGoals;
  readonly permissions: PermissionProfile;
  habits: HabitState;
  cooldowns: CooldownState;
  socialGuard: SocialGuardState;
  recentLog: RecentEventLog;
  currentAction?: HighLevelAction;
  currentActionTargetId?: string;
  currentActionStartedTick?: number;
  /** Tick when the current ACTION (not target) began, for duration metrics. */
  currentActionRunStartTick?: number;
  consecutiveFarmTicks: number;
  lastInviteTickByTarget: Record<string, number>;
  /** Tick of the most recent invitation of any kind. */
  lastInviteTick: number;
  hpRatio: number;
  supplyOk: boolean;
  zeny: number;
  progress: number;
  alive: boolean;
  readonly metrics: SimMetrics;
}

export interface SimTraceRecord {
  readonly tick: number;
  readonly inGameDay: number;
  readonly characterId: string;
  readonly trace: DecisionResult['trace'];
}

export interface SimTickTrace {
  readonly traces: readonly SimTraceRecord[];
}

export interface NeedSnapshot {
  readonly characterId: string;
  readonly inGameDay: number;
  readonly needs: NeedVector;
}

export interface SimulationResult {
  readonly seed: number;
  readonly gameDays: number;
  readonly ticksPerDay: number;
  readonly characters: readonly SimCharacter[];
  readonly traces: readonly SimTraceRecord[];
  readonly needHistory: readonly NeedSnapshot[];
  readonly decisionSequence: readonly string[];
  readonly relationshipEvents: readonly { from: string; to: string; type: string; tick: number }[];
  readonly adminFilter: AdminIdentityFilter;
}

const TICK_MS_PER_INGAME_MINUTE = 1;

function emptyActionRecord(): Record<HighLevelAction, number> {
  return Object.fromEntries(HIGH_LEVEL_ACTIONS.map((a) => [a, 0])) as Record<HighLevelAction, number>;
}

function createMetrics(): SimMetrics {
  return {
    actionTicks: emptyActionRecord(),
    totalTicks: 0,
    soloTicks: 0,
    partyTicks: 0,
    socialTicks: 0,
    questTicks: 0,
    exploreTicks: 0,
    activeInvitations: 0,
    acceptedInvitations: 0,
    helpEvents: 0,
    exploredAreas: 0,
    questsCompleted: 0,
    moneyActions: 0,
    socialInteractions: 0,
    uniquePartners: new Set<string>(),
    partnerCounts: {},
    actionSwitchCount: 0,
    deaths: 0,
    impossible: emptyActionRecord(),
    selectedUnavailable: 0,
    safetyViolations: 0,
    actionRunLengths: [],
    repeatInviteWithinCooldown: 0,
    maxInitiationsInOneDay: 0,
    initiationsByTarget: {},
    suppressedInvites: 0,
  };
}

function emptySocialGuard(): SocialGuardState {
  return { initiationsByDay: {}, initiationsByTargetByDay: {} };
}

function emptyHabits(): HabitState {
  return { counts: emptyActionRecord() };
}

export function createSimCharacters(fixtures = ARCHETYPE_FIXTURES): SimCharacter[] {
  return fixtures.map((fixture) => ({
    id: fixture.id,
    name: fixture.name,
    professionLabel: fixture.professionLabel,
    traits: fixture.traits,
    needs: fixture.needs,
    goals: fixture.goals,
    permissions: fixture.permissions,
    habits: emptyHabits(),
    cooldowns: { readyAtTick: {} },
    socialGuard: emptySocialGuard(),
    recentLog: createRecentEventLog(24),
    currentActionRunStartTick: undefined,
    consecutiveFarmTicks: 0,
    lastInviteTickByTarget: {},
    lastInviteTick: Number.NEGATIVE_INFINITY,
    hpRatio: 0.9,
    supplyOk: true,
    zeny: 1000,
    progress: 0,
    alive: true,
    metrics: createMetrics(),
  }));
}

export function createRelationships(characters: readonly SimCharacter[]): Map<string, RelationshipState> {
  const map = new Map<string, RelationshipState>();
  for (const a of characters) {
    for (const b of characters) {
      if (a.id === b.id) continue;
      map.set(relationshipKey(a.id, b.id), createRelationship(a.id, b.id));
    }
  }
  return map;
}

interface OutcomeEffect {
  needEvents: string[];
  recentEvents: RecentEvent[];
  relationshipEvents: {
    from: string;
    to: string;
    type: Parameters<typeof applyRelationshipEvent>[1]['eventType'];
  }[];
  success: boolean;
  rejected: boolean;
  hpDelta: number;
  zenyDelta: number;
  progressDelta: number;
  supplyRestored: boolean;
  death: boolean;
  exploredFrontier: boolean;
  resolvedHelpFor?: string;
}

/**
 * Resolve the outcome of a selected intent. This is the simulation's world
 * response model, not production gameplay. It is deterministic given the RNG.
 */
function resolveOutcome(
  character: SimCharacter,
  action: HighLevelAction,
  targetId: string | undefined,
  relationships: ReadonlyMap<string, RelationshipState>,
  world: WorldState,
  rng: SeededRandom,
  inviteAllowed: boolean,
): OutcomeEffect {
  const tick = world.tick;
  const events: string[] = [];
  const recent: RecentEvent[] = [];
  const rel: OutcomeEffect['relationshipEvents'][number][] = [];
  let success = false;
  let rejected = false;
  let hpDelta = 0;
  let zenyDelta = 0;
  let progressDelta = 0;
  let supplyRestored = false;
  let death = false;
  let exploredFrontier = false;
  let resolvedHelpFor: string | undefined;

  const roll = () => rng.next();

  switch (action) {
    case 'SOLO_FARM': {
      progressDelta += 1;
      zenyDelta += 4;
      hpDelta -= 0.05;
      // Repetition pressure accrues per sustained streak, not every single
      // tick (AC1R Review 4): firing every tick saturated Novelty instantly.
      if ((character.consecutiveFarmTicks + 1) % REPETITIVE_FARM_STRIDE === 0) {
        events.push('REPETITIVE_FARM');
      }
      success = roll() > 0.12;
      recent.push({ type: success ? 'SUCCESS' : 'FAILURE', tick, weight: success ? 1 : 0.7 });
      if (character.hpRatio < 0.18 && roll() < 0.5) death = true;
      break;
    }
    case 'SEEK_PARTY':
    case 'JOIN_FRIEND': {
      if (!targetId) break;
      if (!inviteAllowed) {
        // Guardrail suppressed a new invitation: the character continues the
        // social activity (needs are still satisfied by the action rule) but
        // sends no new invite. Counted as explicit guardrail evidence.
        character.metrics.suppressedInvites += 1;
        success = true;
        recent.push({ type: 'SOCIAL_POSITIVE', tick, weight: 0.4 });
        break;
      }
      character.metrics.activeInvitations += 1;
      const relState = relationships.get(relationshipKey(character.id, targetId));
      const familiarity = relState?.dimensions.Familiarity ?? 0;
      const trust = relState?.dimensions.Trust ?? 0;
      const conflict = relState?.dimensions.Conflict ?? 0;
      const base = action === 'JOIN_FRIEND' ? 0.6 : 0.35;
      const probability = clamp(base + trust / 250 + familiarity / 300 - conflict / 150, 0.05, 0.92);
      if (roll() < probability) {
        success = true;
        character.metrics.acceptedInvitations += 1;
        character.metrics.uniquePartners.add(targetId);
        character.metrics.partnerCounts[targetId] = (character.metrics.partnerCounts[targetId] ?? 0) + 1;
        events.push('GROUP_SUCCESS', 'PARTY_JOINED');
        rel.push({ from: character.id, to: targetId, type: 'PARTY_JOINED' });
        rel.push({ from: targetId, to: character.id, type: 'PARTY_JOINED' });
        recent.push({ type: 'SOCIAL_POSITIVE', tick, weight: 1 });
        progressDelta += 1;
        zenyDelta += 2;
        hpDelta -= 0.02;
      } else {
        rejected = true;
        events.push('PARTY_REJECTED');
        rel.push({ from: character.id, to: targetId, type: 'REJECTED_INVITATION' });
        rel.push({ from: targetId, to: character.id, type: 'REJECTED_INVITATION' });
        recent.push({ type: 'SOCIAL_NEGATIVE', tick, weight: 1 });
      }
      break;
    }
    case 'HELP_NEARBY': {
      if (!targetId) break;
      character.metrics.helpEvents += 1;
      const emergency = character.hpRatio < 0.4;
      rel.push({ from: character.id, to: targetId, type: 'HELPED_OTHER' });
      rel.push({ from: targetId, to: character.id, type: emergency ? 'RESCUED_BY' : 'HEALED_BY' });
      events.push('GROUP_SUCCESS');
      recent.push({ type: 'SOCIAL_POSITIVE', tick, weight: 0.8 });
      success = true;
      resolvedHelpFor = targetId;
      hpDelta -= 0.01;
      break;
    }
    case 'QUEST': {
      success = roll() < 0.68;
      if (success) {
        character.metrics.questsCompleted += 1;
        progressDelta += 3;
        zenyDelta += 8;
        events.push('QUEST_COMPLETED', 'LEVEL_UP');
        recent.push({ type: 'SUCCESS', tick, weight: 1.3 });
      } else {
        events.push('REPEATED_FAILURE');
        recent.push({ type: 'FAILURE', tick, weight: 1 });
        hpDelta -= 0.06;
      }
      break;
    }
    case 'EXPLORE': {
      character.metrics.exploredAreas += 1;
      exploredFrontier = true;
      progressDelta += 1;
      success = roll() < 0.85;
      recent.push({ type: success ? 'SUCCESS' : 'FAILURE', tick, weight: 0.9 });
      hpDelta -= 0.07;
      if (character.hpRatio < 0.18 && roll() < 0.6) death = true;
      break;
    }
    case 'EARN_MONEY': {
      zenyDelta += 10;
      character.metrics.moneyActions += 1;
      events.push('GROUP_SUCCESS');
      recent.push({ type: 'SUCCESS', tick, weight: 0.7 });
      success = true;
      break;
    }
    case 'RETURN_TOWN': {
      supplyRestored = true;
      hpDelta += 0.5;
      success = true;
      break;
    }
    case 'SOCIALIZE': {
      if (!targetId) break;
      character.metrics.socialInteractions += 1;
      character.metrics.uniquePartners.add(targetId);
      character.metrics.partnerCounts[targetId] = (character.metrics.partnerCounts[targetId] ?? 0) + 1;
      rel.push({ from: character.id, to: targetId, type: 'MEANINGFUL_CONVERSATION' });
      rel.push({ from: targetId, to: character.id, type: 'MEANINGFUL_CONVERSATION' });
      recent.push({ type: 'SOCIAL_POSITIVE', tick, weight: 1 });
      success = true;
      break;
    }
    case 'IDLE_PERSONAL_TIME': {
      hpDelta += 0.08;
      success = true;
      break;
    }
  }

  return {
    needEvents: events,
    recentEvents: recent,
    relationshipEvents: rel,
    success,
    rejected,
    hpDelta,
    zenyDelta,
    progressDelta,
    supplyRestored,
    death,
    exploredFrontier,
    resolvedHelpFor,
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export interface SimulationOptions {
  readonly seed?: number;
  readonly gameDays?: number;
  readonly characterCount?: number;
  readonly fixtures?: typeof ARCHETYPE_FIXTURES;
}

export function runSimulation(options: SimulationOptions = {}): SimulationResult {
  const seed = options.seed ?? SIMULATION_POLICY.defaultSeed;
  const gameDays = options.gameDays ?? SIMULATION_POLICY.gameDays;
  const ticksPerDay = SIMULATION_POLICY.ticksPerDay;
  const totalTicks = gameDays * ticksPerDay;

  const fixtures = (options.fixtures ?? ARCHETYPE_FIXTURES).slice(0, options.characterCount ?? SIMULATION_POLICY.characterCount);
  const characters = createSimCharacters(fixtures);
  const byId = new Map(characters.map((c) => [c.id, c]));
  const orderedIds = [...characters].map((c) => c.id);
  const relationships = createRelationships(characters);

  let world = createInitialWorld(orderedIds);
  const traces: SimTraceRecord[] = [];
  const needHistory: NeedSnapshot[] = [];
  const decisionSequence: string[] = [];
  const relationshipEvents: { from: string; to: string; type: string; tick: number }[] = [];

  for (let tick = 0; tick < totalTicks; tick += 1) {
    world = { ...world, tick };
    // World generates help needs deterministically each tick.
    world = { ...world, helpNeededBy: generateHelpNeeds(world, tick, seed) };
    const baseline = buildWorldBaseline(world);

    for (const id of orderedIds) {
      const character = byId.get(id);
      if (!character) continue;
      const tickRng = new SeededRandom(hashSeed(seed, `char:${id}:tick:${tick}`));
      const safety = {
        survivalEmergency: character.hpRatio <= 0.25 && character.alive,
        hpRatio: character.hpRatio,
        supplyOk: character.supplyOk,
        dead: !character.alive,
      };

      const state: AutonomousCharacterState = {
        identity: createCharacterRecord({
          characterId: character.id,
          characterKind: 'AUTONOMOUS_CHARACTER',
          displayName: character.name,
        }).identity,
        traits: character.traits,
        needs: character.needs,
        goals: character.goals,
        permissions: character.permissions,
        habits: character.habits,
        cooldowns: character.cooldowns,
        socialGuard: character.socialGuard,
        recent: deriveRecentState(character.recentLog, tick),
        currentAction: character.currentAction,
        currentActionTargetId: character.currentActionTargetId,
        currentActionStartedTick: character.currentActionStartedTick,
        currentActionRunStartTick: character.currentActionRunStartTick,
      };

      const result = selectBehavior({
        character: state,
        world: baseline,
        safety,
        relationships,
        rng: tickRng,
      });

      traces.push({ tick, inGameDay: Math.floor(tick / ticksPerDay), characterId: id, trace: result.trace });
      decisionSequence.push(
        `${id}|${tick}|${result.action}|${result.targetId ?? '-'}|${result.trace.finalScore.toFixed(3)}`,
      );

      if (baseline.opportunities[result.action].availability <= 0) {
        character.metrics.selectedUnavailable += 1;
      }
      if (
        (!character.alive || safety.survivalEmergency) &&
        !SAFETY_POLICY.emergencyAllowedActions.includes(result.action)
      ) {
        character.metrics.safetyViolations += 1;
      }

      applyDecision(character, result, world, relationships, tickRng, relationshipEvents);
      recordImpossibleIfBlocked(character, result, world);
    }

    world = advanceWorld(world, tick + 1);

    const endOfDay = (tick + 1) % ticksPerDay === 0;
    if (endOfDay) {
      for (const id of orderedIds) {
        const character = byId.get(id);
        if (!character) continue;
        for (const [key, rel] of relationships) {
          relationships.set(key, applyDailyRelationshipDecay(rel));
        }
        character.traits = applyPersonalityDrift(
          character.traits,
          { kind: 'NORMAL_DAY' },
          new SeededRandom(hashSeed(seed, `drift:${id}:day:${tick}`)),
        );
        needHistory.push({
          characterId: id,
          inGameDay: Math.floor(tick / ticksPerDay),
          needs: character.needs,
        });
      }
    }
  }

  return {
    seed,
    gameDays,
    ticksPerDay,
    characters,
    traces,
    needHistory,
    decisionSequence,
    relationshipEvents,
    adminFilter: { all: '全部', humanPlayer: '真人玩家', autonomousCharacter: '自主角色', testCharacter: '測試角色' },
  };
}

function generateHelpNeeds(world: WorldState, tick: number, seed: number): string[] {
  const rng = new SeededRandom(hashSeed(seed, `help:${tick}`));
  const needed: string[] = [];
  for (const id of world.aliveIds) {
    if (rng.next() < 0.12) needed.push(id);
  }
  return needed;
}

/**
 * AC1R Review 3: decide whether a NEW invitation may be initiated now. The
 * behavior "seek party / join friend" may continue as social activity, but a
 * fresh invitation is bounded by per-day, per-target and inter-invite limits.
 */
function computeInviteAllowed(
  character: SimCharacter,
  action: HighLevelAction,
  targetId: string | undefined,
  tick: number,
): boolean {
  if (!targetId || !SOCIAL_GUARDRAIL_POLICY.invitationActions.includes(action)) return true;
  const dayKey = String(Math.floor(tick / SIMULATION_POLICY.ticksPerDay));
  const usedToday = character.socialGuard.initiationsByDay[dayKey] ?? 0;
  if (usedToday >= SOCIAL_GUARDRAIL_POLICY.maxInitiationsPerDay) return false;
  const usedForTarget = character.socialGuard.initiationsByTargetByDay[`${dayKey}:${targetId}`] ?? 0;
  if (usedForTarget >= SOCIAL_GUARDRAIL_POLICY.maxInitiationsPerTargetPerDay) return false;
  if (tick - character.lastInviteTick < SOCIAL_GUARDRAIL_POLICY.minTicksBetweenInitiations) return false;
  const lastTarget = character.lastInviteTickByTarget[targetId] ?? Number.NEGATIVE_INFINITY;
  const socialCooldown = COOLDOWN_POLICY.socialTargetCooldowns[action] ?? 0;
  if (tick < lastTarget + socialCooldown) return false;
  return true;
}

function applyDecision(
  character: SimCharacter,
  result: DecisionResult,
  world: WorldState,
  relationships: Map<string, RelationshipState>,
  rng: SeededRandom,
  relationshipEvents: { from: string; to: string; type: string; tick: number }[],
): void {
  const action = result.action;
  const targetId = result.targetId;
  const tick = world.tick;

  const inviteAllowed = computeInviteAllowed(character, action, targetId, tick);
  const effect = resolveOutcome(character, action, targetId, relationships, world, rng, inviteAllowed);

  // Interrupt events override inertia by clearing the current activity.
  const interrupted = effect.needEvents.some((e) => INERTIA_INTERRUPT_EVENTS.includes(e));
  if (interrupted || character.currentAction !== action || character.currentActionTargetId !== targetId) {
    if (character.currentAction !== action) {
      character.metrics.actionSwitchCount += 1;
      const runStart = character.currentActionRunStartTick ?? 0;
      character.metrics.actionRunLengths.push(Math.max(1, tick - runStart));
      character.currentActionRunStartTick = tick;
    }
    character.currentAction = action;
    character.currentActionTargetId = targetId;
    character.currentActionStartedTick = tick;
  }

  // AC1R Review 4: sustained-farm streak tracking.
  character.consecutiveFarmTicks = action === 'SOLO_FARM' ? character.consecutiveFarmTicks + 1 : 0;

  // Needs: passive accrual + action effect + named events.
  let needs = tickPassiveNeeds(character.needs);
  needs = applyActionToNeeds(needs, action);
  for (const type of effect.needEvents) {
    needs = applyNeedEvent(needs, { type, magnitude: effect.success ? 1 : 0.7 });
  }
  if (effect.rejected) needs = applyNeedEvent(needs, { type: 'PARTY_REJECTED' });
  character.needs = needs;

  // Habits decay and increment.
  const counts = { ...character.habits.counts };
  for (const a of HIGH_LEVEL_ACTIONS) counts[a] = (counts[a] ?? 0) * HABIT_DECAY_PER_TICK;
  counts[action] = (counts[action] ?? 0) + 1;
  character.habits = { counts };

  // Cooldowns.
  const readyAt = { ...character.cooldowns.readyAtTick };
  const actionCooldown = COOLDOWN_POLICY.actionCooldowns[action] ?? 0;
  if (actionCooldown > 0) readyAt[action] = Math.min(COOLDOWN_POLICY.maxCooldown, tick + actionCooldown);
  if (targetId) {
    const socialCooldown = COOLDOWN_POLICY.socialTargetCooldowns[action] ?? 0;
    if (socialCooldown > 0) {
      const extra = effect.rejected ? COOLDOWN_POLICY.rejectionExtra : 0;
      readyAt[`${action}:${targetId}`] = Math.min(
        COOLDOWN_POLICY.maxCooldown,
        tick + socialCooldown + extra,
      );
    }
    // Record interaction for target-selection cooldown.
    const key = relationshipKey(character.id, targetId);
    const rel = relationships.get(key);
    if (rel) relationships.set(key, recordInteraction(rel, tick));
  }
  character.cooldowns = { readyAtTick: readyAt };

  // AC1R Review 3: bounded daily initiation budget + repeat-invite detection.
  if (inviteAllowed && targetId && SOCIAL_GUARDRAIL_POLICY.invitationActions.includes(action)) {
    const dayKey = String(Math.floor(tick / SIMULATION_POLICY.ticksPerDay));
    const byDay = { ...character.socialGuard.initiationsByDay };
    byDay[dayKey] = (byDay[dayKey] ?? 0) + 1;
    const byTarget = { ...character.socialGuard.initiationsByTargetByDay };
    const targetKey = `${dayKey}:${targetId}`;
    byTarget[targetKey] = (byTarget[targetKey] ?? 0) + 1;
    character.socialGuard = { initiationsByDay: byDay, initiationsByTargetByDay: byTarget };
    character.metrics.maxInitiationsInOneDay = Math.max(
      character.metrics.maxInitiationsInOneDay,
      byDay[dayKey],
    );
    character.metrics.initiationsByTarget[targetId] =
      (character.metrics.initiationsByTarget[targetId] ?? 0) + 1;

    const socialCooldown = COOLDOWN_POLICY.socialTargetCooldowns[action] ?? 0;
    const last = character.lastInviteTickByTarget[targetId] ?? Number.NEGATIVE_INFINITY;
    if (tick < last + socialCooldown) {
      character.metrics.repeatInviteWithinCooldown += 1;
    }
    character.lastInviteTickByTarget[targetId] = tick;
    character.lastInviteTick = tick;
  }

  // Recent psychological state.
  character.recentLog = pushRecentEvents(character.recentLog, effect.recentEvents);

  // Relationships (factual events only).
  for (const event of effect.relationshipEvents) {
    const key = relationshipKey(event.from, event.to);
    const rel = relationships.get(key);
    if (!rel) continue;
    const out = applyRelationshipEvent(rel, {
      eventId: `${event.type}:${event.from}->${event.to}:${tick}`,
      fromCharacterId: event.from,
      toCharacterId: event.to,
      eventType: event.type,
      inGameDay: Math.floor(tick / SIMULATION_POLICY.ticksPerDay),
      tick,
    });
    relationships.set(key, out.next);
    relationshipEvents.push({ from: event.from, to: event.to, type: event.type, tick });
  }

  // Resources / survival.
  character.hpRatio = clamp(character.hpRatio + effect.hpDelta, 0, 1);
  character.zeny = Math.max(0, character.zeny + effect.zenyDelta);
  character.progress += effect.progressDelta;
  if (effect.supplyRestored) character.supplyOk = true;
  if (!character.supplyOk && character.zeny < 50) character.supplyOk = true;
  if (character.zeny <= 0) character.supplyOk = false;
  if (effect.death) {
    character.alive = false;
    character.hpRatio = 0.1;
    character.metrics.deaths += 1;
    character.currentAction = 'RETURN_TOWN';
    character.currentActionStartedTick = tick;
    character.needs = applyNeedEvent(character.needs, { type: 'DEATH' });
    character.traits = applyPersonalityDrift(
      character.traits,
      { kind: 'DEATH', direction: { RiskTolerance: -1, Independence: 0.2 } },
      rng,
    );
  } else if (!character.alive && action === 'RETURN_TOWN') {
    character.alive = true;
    character.hpRatio = Math.max(character.hpRatio, 0.6);
    character.needs = applyNeedEvent(character.needs, { type: 'RECOVERY' });
  }

  // Metrics.
  character.metrics.actionTicks[action] += 1;
  character.metrics.totalTicks += 1;
  if (action === 'SOLO_FARM') character.metrics.soloTicks += 1;
  if (action === 'SEEK_PARTY' || action === 'JOIN_FRIEND') character.metrics.partyTicks += 1;
  if (action === 'SOCIALIZE') character.metrics.socialTicks += 1;
  if (action === 'QUEST') character.metrics.questTicks += 1;
  if (action === 'EXPLORE') character.metrics.exploreTicks += 1;
  character.metrics.lastAction = action;

  if (effect.resolvedHelpFor) {
    world.helpNeededBy = world.helpNeededBy.filter((id) => id !== effect.resolvedHelpFor);
  }
  if (effect.exploredFrontier) {
    world.frontierRemaining = Math.max(0, world.frontierRemaining - 1);
  }
}

function recordImpossibleIfBlocked(character: SimCharacter, result: DecisionResult, world: WorldState): void {
  for (const note of result.trace.authorityNotes) {
    const cleaned = note.replace(/^FILTERED:/, '');
    if (cleaned.endsWith(':WORLD_UNAVAILABLE') || cleaned.endsWith(':NO_TARGET')) {
      const action = cleaned.split(':')[0] as HighLevelAction;
      if (character.metrics.impossible[action] !== undefined) {
        character.metrics.impossible[action] += 1;
      }
    }
  }
  void world;
}

export function decisionSequenceHash(sequence: readonly string[]): string {
  let h = 0x811c9dc5;
  for (const line of sequence) {
    for (let i = 0; i < line.length; i += 1) {
      h ^= line.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export { TICK_MS_PER_INGAME_MINUTE };
