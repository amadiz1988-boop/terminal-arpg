// Decision trace formatting — administrative/debug observability.
//
// Raw psychological internals are NOT exposed to ordinary players by default.
// This formatter is intended for admin/debug surfaces and simulation reports.

import type { DecisionTrace, ScoredCandidate } from './types';

export function formatTrace(trace: DecisionTrace): string {
  const lines: string[] = [];
  lines.push(`ACTION = ${trace.action}${trace.targetId ? ` TARGET = ${trace.targetId}` : ''}`);
  lines.push(`FINAL_SCORE = ${trace.finalScore}`);
  lines.push('CONTRIBUTIONS:');
  for (const [key, value] of Object.entries(trace.contributions)) {
    lines.push(`  ${key} = ${value}`);
  }
  lines.push('ALTERNATIVES:');
  for (const alt of trace.alternatives) {
    lines.push(`  ${alt.action}${alt.targetId ? `:${alt.targetId}` : ''} = ${alt.finalScore}`);
  }
  lines.push(`TOP_FACTORS: ${trace.topFactors.join(', ')}`);
  lines.push(`WHY_THIS_ACTION: ${trace.whyThisAction.join(', ') || '(authority override)'}`);
  lines.push(`WHY_NOT_ALTERNATIVE: ${trace.whyNotAlternatives.join(' | ') || '(no alternative)'}`);
  if (trace.whyThisTarget.length > 0) {
    lines.push(`WHY_THIS_TARGET: ${trace.whyThisTarget.join(', ')}`);
  }
  lines.push(`WHAT_CHANGED_SINCE_LAST_DECISION: ${trace.sinceLastDecision.join(', ')}`);
  if (trace.authorityNotes.length > 0) {
    lines.push(`AUTHORITY: ${trace.authorityNotes.join(', ')}`);
  }
  return lines.join('\n');
}

export function traceToJson(trace: DecisionTrace): string {
  return JSON.stringify(trace);
}

export function contributionTable(trace: DecisionTrace): readonly (readonly [string, number])[] {
  return Object.entries(trace.contributions);
}

export function assertTraceComplete(trace: DecisionTrace): void {
  const required = [
    'PersonalityFit', 'NeedPressure', 'RelationshipPull', 'GoalValue',
    'WorldOpportunity', 'Habit', 'CurrentActionInertia', 'RiskCost',
    'CooldownPenalty', 'RecentFailurePenalty', 'Randomness', 'AffectModulation',
  ] as const;
  for (const key of required) {
    if (typeof trace.contributions[key] !== 'number') {
      throw new Error(`decision trace missing contribution ${key}`);
    }
  }
  if (!trace.action) throw new Error('decision trace missing action');
  if (!Number.isFinite(trace.finalScore)) throw new Error('decision trace has non-finite score');
  // AC1R Review 10: operator questions must be answerable from real factors.
  if (!Array.isArray(trace.whyThisAction) || trace.whyThisAction.length === 0) {
    throw new Error('decision trace missing whyThisAction');
  }
  if (!Array.isArray(trace.sinceLastDecision) || trace.sinceLastDecision.length === 0) {
    throw new Error('decision trace missing sinceLastDecision');
  }
  if (trace.whyThisAction.some((entry) => entry.includes('NaN'))) {
    throw new Error('decision trace whyThisAction contains NaN');
  }
}

export function summarizeScored(candidate: ScoredCandidate): string {
  return `${candidate.action}${candidate.targetId ? `:${candidate.targetId}` : ''}=${candidate.finalScore}`;
}
