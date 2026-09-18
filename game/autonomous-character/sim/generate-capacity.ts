// AC2 dev tool — generate the measured persistence capacity artifact.
//
//   npx tsx game/autonomous-character/sim/generate-capacity.ts <out-file>
//
// In-process persistence/reducer path only. No production runtime, no network,
// no database, no LLM.

import { writeFileSync } from 'node:fs';
import { formatCapacityReport, runCapacityBenchmark } from './capacity-benchmark';
import { DECISION_SCHEDULING_POLICY } from '../config';

const out = process.argv[2];
const populations = [100, 500, 1000, 5000];
const report = runCapacityBenchmark(populations);
const measured = report.measured;

const lines: string[] = [];
lines.push('# AC2 Persistence Capacity — Measured vs Estimated');
lines.push('');
lines.push('Generated artifact; do not hand-edit.');
lines.push('');
lines.push('```text');
lines.push(`POPULATIONS              = ${populations.join(', ')}`);
lines.push(`BASE_CADENCE_SECONDS     = 30`);
lines.push(`EVAL_INTERVAL_TICKS      = ${DECISION_SCHEDULING_POLICY.lifeDirectorEvaluationIntervalTicks}`);
lines.push(`SUBSTRATE                = in-process LifeStateStore + LifeEventLedger`);
lines.push('```');
lines.push('');
lines.push(formatCapacityReport(report));
lines.push('');
lines.push('## Per-character daily load (modelled from measured row size)');
lines.push('');
lines.push('| POPULATION | DB_READS/DECISION | DB_WRITES/DECISION | EVENTS/CHAR/DAY | LEDGER_ROWS/DAY | STORAGE_MB/DAY |');
lines.push('| --- | --- | --- | --- | --- | --- |');
for (const m of measured) {
  lines.push(
    `| ${m.population} | ${m.storeReadsPerDecision} | ${m.avgStoreWritesPerDecision.toFixed(2)} | 50 | ${m.ledgerRowsPerDay} | ${(
      m.storageGrowthPerDayBytes / (1024 * 1024)
    ).toFixed(2)} |`,
  );
}
lines.push('');
lines.push('## Notes');
lines.push('');
lines.push('- MEASURED values come from the actual AC2 reducer + store, not intuition.');
lines.push('- ESTIMATED values are the pre-implementation feasibility numbers and are');
lines.push('  reported separately; they are NOT promoted to measured PASS.');
lines.push('- No per-tick persistence: needs are checkpointed and elapsed-derived.');
lines.push('- Relationship rows are bounded by the 24-neighbour hot cap (O(N*K), not O(N^2)).');
lines.push('- No database round-trip is included; that is an AC3 adapter concern.');
lines.push('- LLM is never in this path.');

const text = `${lines.join('\n')}\n`;
if (out) {
  writeFileSync(out, text, 'utf8');
  process.stdout.write(`wrote ${out}\n`);
} else {
  process.stdout.write(text);
}
