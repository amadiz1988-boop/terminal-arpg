// AC1 dev tool — generate the simulation results artifact.
//
// Not part of the pure core. This script is the only AC1 file that touches the
// filesystem, and only when explicitly invoked by an operator:
//
//   npx tsx game/autonomous-character/sim/generate-report.ts <out-file>
//
// The pure decision core and simulation never perform file or network I/O.

import { writeFileSync } from 'node:fs';
import { SIMULATION_POLICY } from '../config';
import { renderSimulationReport } from './run';

const out = process.argv[2];
const report = renderSimulationReport(SIMULATION_POLICY.defaultSeed);
if (out) {
  writeFileSync(out, `${report.text}\n`, 'utf8');
  process.stdout.write(`wrote ${out}\n`);
} else {
  process.stdout.write(`${report.text}\n`);
}
