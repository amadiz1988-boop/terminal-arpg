// AC1R dev tool — generate the performance benchmark artifact.
//
//   npx tsx game/autonomous-character/sim/generate-benchmark.ts <out-file>
//
// Pure decision core only; no production runtime, no network, no LLM.

import { writeFileSync } from 'node:fs';
import { runBenchmark } from './benchmark';
import { DECISION_SCHEDULING_POLICY, SIMULATION_POLICY, TARGET_SELECTION_POLICY } from '../config';

const out = process.argv[2];
const populations = [100, 500, 1000];
const ticks = SIMULATION_POLICY.ticksPerDay * SIMULATION_POLICY.gameDays;
const results = runBenchmark(populations, { ticks });

const lines: string[] = [];
lines.push('# Performance Benchmark — Pure Life Director');
lines.push('');
lines.push('AC1R Review 7. Generated artifact; do not hand-edit.');
lines.push('');
lines.push('```text');
lines.push(`POPULATIONS              = ${populations.join(', ')}`);
lines.push(`TICKS                    = ${ticks} (${SIMULATION_POLICY.gameDays} in-game days)`);
lines.push(`EVAL_INTERVAL_TICKS      = ${DECISION_SCHEDULING_POLICY.lifeDirectorEvaluationIntervalTicks}`);
lines.push(`MAX_CANDIDATES_DECISION  = ${TARGET_SELECTION_POLICY.maxCandidatesPerDecision}`);
lines.push(`TICK_DURATION            = 15 in-game minutes`);
lines.push('```');
lines.push('');
lines.push('| POPULATION | EVALUATIONS | CANDIDATES/DECISION | MEDIAN_MS | P95_MS | MAX_MS | MEAN_MS | FULL_ROUND_MS | DECISIONS/DAY | CPU_MS/DAY |');
lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
for (const r of results) {
  lines.push(
    `| ${r.population} | ${r.evaluations} | ${r.candidatesPerDecision} | ${r.latency.medianMs} | ${r.latency.p95Ms} | ${r.latency.maxMs} | ${r.latency.meanMs} | ${r.fullRoundMs} | ${r.decisionsPerGameDay} | ${r.cpuMsPerGameDay} |`,
  );
}
lines.push('');
lines.push('## Notes');
lines.push('');
lines.push('- Staggered scheduling: each character evaluates every');
lines.push(`  ${DECISION_SCHEDULING_POLICY.lifeDirectorEvaluationIntervalTicks} ticks, never every game tick.`);
lines.push('- Target candidates are bounded per decision; the realtime path never scans the population.');
lines.push('- Relationship neighbourhoods are bounded per character, so memory is O(N*K), not O(N^2).');
lines.push('- LLM is never in this path.');

const text = `${lines.join('\n')}\n`;
if (out) {
  writeFileSync(out, text, 'utf8');
  process.stdout.write(`wrote ${out}\n`);
} else {
  process.stdout.write(text);
}
