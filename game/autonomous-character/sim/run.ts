// AC1 Autonomous Character Core — pure simulation report renderer.
//
// Pure: takes no arguments beyond an optional seed and RETURNS text.
// It performs no file or network writes.

import { SIMULATION_POLICY } from '../config';
import { decisionSequenceHash, runSimulation } from './simulation';
import { buildDiversityReport, evaluateAcceptance, formatDiversityMarkdown } from './report';

export interface RenderedReport {
  readonly text: string;
  readonly decisionHash: string;
  readonly acceptancePass: boolean;
}

export function renderSimulationReport(seed = SIMULATION_POLICY.defaultSeed): RenderedReport {
  const result = runSimulation({ seed });
  const diversity = buildDiversityReport(result);
  const acceptance = evaluateAcceptance(result, SIMULATION_POLICY.ticksPerDay);
  const hash = decisionSequenceHash(result.decisionSequence);

  const lines: string[] = [];
  lines.push('## SIMULATION');
  lines.push('');
  lines.push(`SEED = ${seed}`);
  lines.push(`CHARACTERS = ${result.characters.length}`);
  lines.push(`GAME_DAYS = ${result.gameDays}`);
  lines.push(`TICKS = ${result.decisionSequence.length}`);
  lines.push(`DECISION_SEQUENCE_HASH = ${hash}`);
  lines.push('');
  lines.push('## DIVERSITY REPORT');
  lines.push('');
  lines.push(
    `ACTION_DISTRIBUTION_DISTANCE = ${diversity.actionDistributionDistance} ` +
      `(min pairwise ${diversity.minPairwiseActionDistance})`,
  );
  lines.push(`TARGET_SELECTION_DIVERSITY = ${diversity.targetSelectionDiversity}`);
  lines.push(`TEMPORAL_PATTERN_DIVERSITY = ${diversity.temporalPatternDiversity}`);
  lines.push(`RELATIONSHIP_NETWORK_DIVERSITY = ${diversity.relationshipNetworkDiversity}`);
  lines.push(`MAX_PAIRWISE_SIMILARITY = ${diversity.maxPairwiseSimilarity}`);
  lines.push(`DISTINCT_TOP_ACTIONS = ${diversity.distinctTopActions}`);
  lines.push('');
  lines.push(formatDiversityMarkdown(diversity));
  lines.push('');
  if (diversity.failures.length > 0) {
    lines.push('DIVERSITY_FAILURES:');
    for (const failure of diversity.failures) lines.push(`- ${failure}`);
    lines.push('');
  }
  lines.push('## DIVERSITY EXPLANATION');
  lines.push('');
  for (const summary of diversity.summary) lines.push(`- ${summary}`);
  lines.push('');
  lines.push('## ACCEPTANCE');
  lines.push('');
  for (const check of acceptance.checks) {
    lines.push(`- ${check.name}: ${check.pass ? 'PASS' : 'FAIL'} (${check.detail})`);
  }
  lines.push('');
  lines.push(`ACCEPTANCE_PASS = ${acceptance.pass ? 'YES' : 'NO'}`);

  return { text: lines.join('\n'), decisionHash: hash, acceptancePass: acceptance.pass };
}
