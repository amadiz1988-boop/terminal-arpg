// Phase E / AC1R Review 5 — multi-measure diversity report + acceptance.

import {
  DIVERSITY_POLICY,
  SOCIAL_GUARDRAIL_POLICY,
  TICK_DURATION_MODEL,
} from '../config';
import { HIGH_LEVEL_ACTIONS } from '../types';
import type { HighLevelAction, PermissionName } from '../types';
import type { SimCharacter, SimulationResult } from './simulation';
import { assertTraceComplete } from '../trace';

export interface CharacterDiversityRow {
  readonly CHARACTER: string;
  readonly TOP_ACTIONS: string;
  readonly SOLO_PERCENT: number;
  readonly PARTY_PERCENT: number;
  readonly SOCIAL_PERCENT: number;
  readonly QUEST_PERCENT: number;
  readonly EXPLORE_PERCENT: number;
  readonly HELP_COUNT: number;
  readonly INVITE_COUNT: number;
  readonly INVITES_PER_DAY: number;
  readonly INVITES_PER_TARGET_PER_DAY: number;
  readonly MAX_INITIATIONS_IN_ONE_DAY: number;
  readonly REPEAT_INVITE_WITHIN_COOLDOWN: number;
  readonly UNIQUE_PARTNERS: number;
  readonly MOST_FREQUENT_PARTNER: string;
  readonly AVG_ACTION_DURATION_TICKS: number;
  readonly MEDIAN_ACTION_DURATION_TICKS: number;
  readonly P95_ACTION_DURATION_TICKS: number;
  readonly ACTION_SWITCH_COUNT: number;
}

export interface DiversityMeasures {
  /** Mean pairwise total-variation distance between action distributions. */
  readonly actionDistributionDistance: number;
  readonly minPairwiseActionDistance: number;
  /** Retained for continuity; not used as the sole gate. */
  readonly maxPairwiseSimilarity: number;
  /** Mean normalised entropy of each character's target choices (0..1). */
  readonly targetSelectionDiversity: number;
  /** Mean normalised entropy of action use across days (0..1). */
  readonly temporalPatternDiversity: number;
  /** Normalised entropy of the directed relationship edge distribution (0..1). */
  readonly relationshipNetworkDiversity: number;
  readonly distinctTopActions: number;
}

export interface DiversityReport extends DiversityMeasures {
  readonly rows: readonly CharacterDiversityRow[];
  readonly summary: readonly string[];
  readonly diversityPass: boolean;
  readonly failures: readonly string[];
}

function percent(count: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((count / total) * 1000) / 10;
}

function mean(values: readonly number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * p));
  return sorted[idx];
}

/** Normalised Shannon entropy of a count distribution (0 = one bucket). */
export function normalizedEntropy(counts: readonly number[]): number {
  const total = counts.reduce((a, b) => a + b, 0);
  if (total <= 0) return 0;
  let h = 0;
  let buckets = 0;
  for (const count of counts) {
    if (count <= 0) continue;
    buckets += 1;
    const p = count / total;
    h -= p * Math.log(p);
  }
  if (buckets <= 1) return 0;
  return h / Math.log(buckets);
}

/** Total-variation distance between two probability vectors (0..1). */
export function totalVariationDistance(a: readonly number[], b: readonly number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) sum += Math.abs(a[i] - b[i]);
  return sum / 2;
}

function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

function distribution(character: SimCharacter): number[] {
  const total = Math.max(1, character.metrics.totalTicks);
  return HIGH_LEVEL_ACTIONS.map((action) => character.metrics.actionTicks[action] / total);
}

function topAction(character: SimCharacter): HighLevelAction {
  return [...HIGH_LEVEL_ACTIONS]
    .map((action) => ({ action, count: character.metrics.actionTicks[action] }))
    .sort((a, b) => b.count - a.count || a.action.localeCompare(b.action))[0].action;
}

export function buildDiversityReport(result: SimulationResult): DiversityReport {
  const totalTicks = result.characters.reduce((sum, c) => sum + c.metrics.totalTicks, 0);
  const days = Math.max(1, result.gameDays);

  const rows: CharacterDiversityRow[] = result.characters.map((character) => {
    const metrics = character.metrics;
    const topActions = [...HIGH_LEVEL_ACTIONS]
      .map((action) => ({ action, count: metrics.actionTicks[action] }))
      .sort((a, b) => b.count - a.count || a.action.localeCompare(b.action))
      .slice(0, 3)
      .map((entry) => `${entry.action}(${entry.count})`)
      .join(', ');
    const topPartner = Object.entries(metrics.partnerCounts)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
    const runs = metrics.actionRunLengths;
    return {
      CHARACTER: character.name,
      TOP_ACTIONS: topActions,
      SOLO_PERCENT: percent(metrics.soloTicks, metrics.totalTicks),
      PARTY_PERCENT: percent(metrics.partyTicks, metrics.totalTicks),
      SOCIAL_PERCENT: percent(metrics.socialTicks, metrics.totalTicks),
      QUEST_PERCENT: percent(metrics.questTicks, metrics.totalTicks),
      EXPLORE_PERCENT: percent(metrics.exploreTicks, metrics.totalTicks),
      HELP_COUNT: metrics.helpEvents,
      INVITE_COUNT: metrics.activeInvitations,
      INVITES_PER_DAY: round2(metrics.activeInvitations / days),
      INVITES_PER_TARGET_PER_DAY: round2(invitesPerTargetPerDay(character, days)),
      MAX_INITIATIONS_IN_ONE_DAY: metrics.maxInitiationsInOneDay,
      REPEAT_INVITE_WITHIN_COOLDOWN: metrics.repeatInviteWithinCooldown,
      UNIQUE_PARTNERS: metrics.uniquePartners.size,
      MOST_FREQUENT_PARTNER: topPartner ? `${topPartner[0]}(${topPartner[1]})` : '-',
      AVG_ACTION_DURATION_TICKS: round2(mean(runs)),
      MEDIAN_ACTION_DURATION_TICKS: percentile(runs, 0.5),
      P95_ACTION_DURATION_TICKS: percentile(runs, 0.95),
      ACTION_SWITCH_COUNT: metrics.actionSwitchCount,
    };
  });

  // --- Measure 1: action distribution distance -----------------------------
  const distributions = result.characters.map((c) => distribution(c));
  let maxSimilarity = 0;
  let minDistance = 1;
  const distances: number[] = [];
  for (let i = 0; i < distributions.length; i += 1) {
    for (let j = i + 1; j < distributions.length; j += 1) {
      maxSimilarity = Math.max(maxSimilarity, cosineSimilarity(distributions[i], distributions[j]));
      const d = totalVariationDistance(distributions[i], distributions[j]);
      distances.push(d);
      minDistance = Math.min(minDistance, d);
    }
  }
  const actionDistributionDistance = mean(distances);

  // --- Measure 2: target selection diversity --------------------------------
  const targetDiversities = result.characters.map((c) =>
    normalizedEntropy(Object.values(c.metrics.partnerCounts)),
  );

  // --- Measure 3: temporal pattern diversity --------------------------------
  const temporalDiversities = result.characters.map((c) =>
    temporalDiversity(result.decisionSequence, c.id, result.ticksPerDay, result.gameDays),
  );

  // --- Measure 4: relationship network diversity ----------------------------
  const networkDiversity = relationshipNetworkDiversity(result);

  const distinctTopActions = new Set(result.characters.map((c) => topAction(c))).size;

  const failures: string[] = [];
  if (actionDistributionDistance < DIVERSITY_POLICY.minActionDistributionDistance) {
    failures.push(`ACTION_DISTRIBUTION_DISTANCE=${round4(actionDistributionDistance)} < ${DIVERSITY_POLICY.minActionDistributionDistance}`);
  }
  if (distinctTopActions < DIVERSITY_POLICY.minDistinctTopActions) {
    failures.push(`DISTINCT_TOP_ACTIONS=${distinctTopActions} < ${DIVERSITY_POLICY.minDistinctTopActions}`);
  }
  if (mean(targetDiversities) < DIVERSITY_POLICY.minTargetSelectionDiversity) {
    failures.push(`TARGET_SELECTION_DIVERSITY=${round4(mean(targetDiversities))} < ${DIVERSITY_POLICY.minTargetSelectionDiversity}`);
  }
  if (mean(temporalDiversities) < DIVERSITY_POLICY.minTemporalPatternDiversity) {
    failures.push(`TEMPORAL_PATTERN_DIVERSITY=${round4(mean(temporalDiversities))} < ${DIVERSITY_POLICY.minTemporalPatternDiversity}`);
  }
  if (networkDiversity < DIVERSITY_POLICY.minRelationshipNetworkDiversity) {
    failures.push(`RELATIONSHIP_NETWORK_DIVERSITY=${round4(networkDiversity)} < ${DIVERSITY_POLICY.minRelationshipNetworkDiversity}`);
  }

  const summary = result.characters.map((character) => {
    const top = topAction(character);
    const traitHint = explainTopByTraits(character, top);
    const needHint = explainTopByNeeds(character);
    return `${character.name} → ${top}: ${traitHint}${needHint ? `; ${needHint}` : ''}`;
  });

  void totalTicks;

  return {
    rows,
    summary,
    actionDistributionDistance: round4(actionDistributionDistance),
    minPairwiseActionDistance: round4(minDistance),
    maxPairwiseSimilarity: round4(maxSimilarity),
    targetSelectionDiversity: round4(mean(targetDiversities)),
    temporalPatternDiversity: round4(mean(temporalDiversities)),
    relationshipNetworkDiversity: round4(networkDiversity),
    distinctTopActions,
    failures,
    diversityPass: failures.length === 0,
  };
}

function invitesPerTargetPerDay(character: SimCharacter, days: number): number {
  const perTarget = Object.entries(character.metrics.initiationsByTarget ?? {});
  if (perTarget.length === 0) return 0;
  const total = perTarget.reduce((sum, [, count]) => sum + count, 0);
  return total / days / perTarget.length;
}

function temporalDiversity(
  decisionSequence: readonly string[],
  characterId: string,
  ticksPerDay: number,
  gameDays: number,
): number {
  const perDay: number[][] = [];
  for (let day = 0; day < gameDays; day += 1) perDay.push(HIGH_LEVEL_ACTIONS.map(() => 0));
  for (const line of decisionSequence) {
    const parts = line.split('|');
    if (parts[0] !== characterId) continue;
    const tick = Number(parts[1]);
    const action = parts[2] as HighLevelAction;
    const day = Math.floor(tick / ticksPerDay);
    const idx = HIGH_LEVEL_ACTIONS.indexOf(action);
    if (day < 0 || day >= gameDays || idx < 0) continue;
    perDay[day][idx] += 1;
  }
  return mean(perDay.map((counts) => normalizedEntropy(counts)));
}

function relationshipNetworkDiversity(result: SimulationResult): number {
  const edgeCounts = new Map<string, number>();
  for (const event of result.relationshipEvents) {
    const key = [event.from, event.to].sort().join('~');
    edgeCounts.set(key, (edgeCounts.get(key) ?? 0) + 1);
  }
  return normalizedEntropy([...edgeCounts.values()]);
}

function explainTopByTraits(character: SimCharacter, action: HighLevelAction): string {
  const relevant: string[] = [];
  const t = character.traits;
  const r = (v: number) => Math.round(v * 10) / 10;
  if (action === 'SOLO_FARM') relevant.push(`Independence=${r(t.Independence)}`, `Sociability=${r(t.Sociability)}`);
  if (action === 'SEEK_PARTY' || action === 'JOIN_FRIEND') relevant.push(`Sociability=${r(t.Sociability)}`, `Loyalty=${r(t.Loyalty)}`);
  if (action === 'SOCIALIZE') relevant.push(`Sociability=${r(t.Sociability)}`, `Empathy=${r(t.Empathy)}`);
  if (action === 'HELP_NEARBY') relevant.push(`Empathy=${r(t.Empathy)}`, `Loyalty=${r(t.Loyalty)}`);
  if (action === 'QUEST') relevant.push(`Curiosity=${r(t.Curiosity)}`, `Discipline=${r(t.Discipline)}`, `Initiative=${r(t.Initiative)}`);
  if (action === 'EXPLORE') relevant.push(`Curiosity=${r(t.Curiosity)}`, `RiskTolerance=${r(t.RiskTolerance)}`);
  if (action === 'EARN_MONEY') relevant.push(`Ambition=${r(t.Ambition)}`, `Discipline=${r(t.Discipline)}`);
  if (action === 'RETURN_TOWN') relevant.push(`RiskTolerance=${r(t.RiskTolerance)}`);
  if (action === 'IDLE_PERSONAL_TIME') relevant.push(`Ambition=${r(t.Ambition)}`, `Initiative=${r(t.Initiative)}`);
  return `traits ${relevant.join(', ')}`;
}

function explainTopByNeeds(character: SimCharacter): string {
  const top = Object.entries(character.needs)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 2)
    .map(([name, value]) => `${name}=${Math.round(value * 10) / 10}`);
  return top.length > 0 ? `dominant needs ${top.join(', ')}` : '';
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

export interface AcceptanceCheck {
  readonly name: string;
  readonly pass: boolean;
  readonly detail: string;
}

export interface AcceptanceReport {
  readonly checks: readonly AcceptanceCheck[];
  readonly pass: boolean;
}

export function evaluateAcceptance(
  result: SimulationResult,
  maxAllocatedSwitches: number,
): AcceptanceReport {
  const checks: AcceptanceCheck[] = [];

  let traceFailures = 0;
  for (const record of result.traces) {
    try {
      assertTraceComplete(record.trace);
    } catch {
      traceFailures += 1;
    }
  }
  checks.push({
    name: 'EXPLAINABILITY',
    pass: traceFailures === 0,
    detail: `${result.traces.length} traces, ${traceFailures} incomplete`,
  });

  const safetyViolations = result.characters.reduce((sum, c) => sum + c.metrics.safetyViolations, 0);
  checks.push({
    name: 'SAFETY_PRIORITY',
    pass: safetyViolations === 0,
    detail: `${safetyViolations} violations`,
  });

  let permissionViolations = 0;
  for (const character of result.characters) {
    for (const action of HIGH_LEVEL_ACTIONS) {
      const required = permissionFor(action);
      if (required === undefined) continue;
      if (character.metrics.actionTicks[action] > 0 && character.permissions[required] === false) {
        permissionViolations += 1;
      }
    }
  }
  checks.push({
    name: 'PERMISSION_SAFETY',
    pass: permissionViolations === 0,
    detail: `${permissionViolations} violations`,
  });

  // Anti-thrash (Review 6): threshold plus a real duration model.
  const maxSwitches = Math.max(...result.characters.map((c) => c.metrics.actionSwitchCount));
  const allRuns = result.characters.flatMap((c) => c.metrics.actionRunLengths);
  const medianRun = percentile(allRuns, 0.5);
  checks.push({
    name: 'ANTI_THRASH',
    pass: maxSwitches <= maxAllocatedSwitches && medianRun >= DIVERSITY_POLICY.minMedianActionDurationTicks,
    detail: `max switches ${maxSwitches} <= ${maxAllocatedSwitches}; median run ${medianRun} ticks >= ${DIVERSITY_POLICY.minMedianActionDurationTicks}; ${TICK_DURATION_MODEL.label}`,
  });

  // Social spam guardrails (Review 3).
  const repeatInvites = result.characters.reduce((sum, c) => sum + c.metrics.repeatInviteWithinCooldown, 0);
  const maxInitiationsPerDay = Math.max(
    0,
    ...result.characters.map((c) => c.metrics.maxInitiationsInOneDay),
  );
  checks.push({
    name: 'SOCIAL_SPAM_GUARDRAILS',
    pass:
      repeatInvites === 0 &&
      !SOCIAL_GUARDRAIL_POLICY.repeatInviteWithinCooldownAllowed &&
      maxInitiationsPerDay <= SOCIAL_GUARDRAIL_POLICY.maxInitiationsPerDay,
    detail: `REPEAT_INVITE_WITHIN_COOLDOWN=${repeatInvites}; MAX_INITIATIONS_PER_DAY=${maxInitiationsPerDay} <= ${SOCIAL_GUARDRAIL_POLICY.maxInitiationsPerDay}`,
  });

  const diversity = buildDiversityReport(result);
  checks.push({
    name: 'DIVERSITY',
    pass: diversity.diversityPass,
    detail:
      `ACTION_DISTRIBUTION_DISTANCE=${diversity.actionDistributionDistance}, ` +
      `TARGET_SELECTION_DIVERSITY=${diversity.targetSelectionDiversity}, ` +
      `TEMPORAL_PATTERN_DIVERSITY=${diversity.temporalPatternDiversity}, ` +
      `RELATIONSHIP_NETWORK_DIVERSITY=${diversity.relationshipNetworkDiversity}, ` +
      `distinctTopActions=${diversity.distinctTopActions}`,
  });

  const selectedUnavailable = result.characters.reduce(
    (sum, c) => sum + c.metrics.selectedUnavailable,
    0,
  );
  const maxBlocked = Math.max(
    ...result.characters.map((c) => Math.max(...Object.values(c.metrics.impossible))),
  );
  checks.push({
    name: 'WORLD_OPPORTUNITY_RESPONSE',
    pass: selectedUnavailable === 0,
    detail: `selectedUnavailable=${selectedUnavailable}, maxBlockedTicks=${maxBlocked} (filtered, never attempted)`,
  });

  const relEvents = result.relationshipEvents.length;
  const anyPartner = result.characters.some((c) => c.metrics.uniquePartners.size > 0);
  checks.push({
    name: 'RELATIONSHIP_EFFECT',
    pass: relEvents > 0 && anyPartner,
    detail: `${relEvents} relationship events, partnerVariety=${anyPartner}`,
  });

  return { checks, pass: checks.every((c) => c.pass) };
}

function permissionFor(action: HighLevelAction): PermissionName | undefined {
  switch (action) {
    case 'SOLO_FARM':
    case 'EARN_MONEY':
      return 'CAN_SELECT_FARM_AREA';
    case 'SEEK_PARTY':
    case 'JOIN_FRIEND':
      return 'CAN_SEEK_PARTY';
    case 'HELP_NEARBY':
      return 'CAN_HELP_NEARBY';
    case 'QUEST':
      return 'CAN_ACCEPT_QUEST';
    case 'EXPLORE':
      return 'CAN_EXPLORE';
    case 'SOCIALIZE':
      return 'CAN_SOCIALIZE';
    default:
      return undefined;
  }
}

export function formatDiversityMarkdown(report: DiversityReport): string {
  const header = '| CHARACTER | TOP_ACTIONS | SOLO% | PARTY% | SOCIAL% | QUEST% | EXPLORE% | HELP | INVITE | INVITES/DAY | MAX_INV/DAY | REPEAT_INV | UNIQUE_PARTNERS | MOST_FREQUENT_PARTNER | AVG_TICKS | MED_TICKS | P95_TICKS | SWITCHES |';
  const sep = '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |';
  const rows = report.rows.map(
    (r) =>
      `| ${r.CHARACTER} | ${r.TOP_ACTIONS} | ${r.SOLO_PERCENT} | ${r.PARTY_PERCENT} | ${r.SOCIAL_PERCENT} | ${r.QUEST_PERCENT} | ${r.EXPLORE_PERCENT} | ${r.HELP_COUNT} | ${r.INVITE_COUNT} | ${r.INVITES_PER_DAY} | ${r.MAX_INITIATIONS_IN_ONE_DAY} | ${r.REPEAT_INVITE_WITHIN_COOLDOWN} | ${r.UNIQUE_PARTNERS} | ${r.MOST_FREQUENT_PARTNER} | ${r.AVG_ACTION_DURATION_TICKS} | ${r.MEDIAN_ACTION_DURATION_TICKS} | ${r.P95_ACTION_DURATION_TICKS} | ${r.ACTION_SWITCH_COUNT} |`,
  );
  return [header, sep, ...rows].join('\n');
}
