#!/usr/bin/env node
// Read-only diagnostic: Dashboard command payload vs canonical Native command contract.
// Usage: node scripts/diagnose-command-contract-parity.mjs [--action <name>]... [--native-contract <path>] [--dashboard <path>] [--json]
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_DASHBOARD_PATH, DEFAULT_NATIVE_CONTRACT_PATH, PARITY, loadParity } from './lib/player-scenario/command-contract-parity.mjs';

export function main(argv) {
  const options = { actions: [], dashboardPath: DEFAULT_DASHBOARD_PATH, nativeContractPath: DEFAULT_NATIVE_CONTRACT_PATH, json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--action') options.actions.push(argv[++index]);
    else if (arg === '--dashboard') options.dashboardPath = argv[++index];
    else if (arg === '--native-contract') options.nativeContractPath = argv[++index];
    else if (arg === '--json') options.json = true;
    else if (arg === '--help' || arg === '-h') return { code: 0, output: 'Usage: node scripts/diagnose-command-contract-parity.mjs [--action <name>]... [--native-contract <path>] [--dashboard <path>] [--json]' };
    else return { code: 2, output: 'Unknown argument: ' + arg };
  }
  const report = loadParity({
    dashboardPath: options.dashboardPath,
    nativeContractPath: options.nativeContractPath,
    actions: options.actions.length ? options.actions : null,
  });
  const code = report.result === PARITY.PASS ? 0 : report.result === PARITY.FAIL ? 1 : 2;
  if (options.json) return { code, output: JSON.stringify(report, null, 2) };
  const lines = ['COMMAND_CONTRACT_PARITY = ' + report.result + (report.reason ? ' (' + report.reason + ')' : '')];
  for (const row of report.actions) {
    lines.push(row.action + ' = ' + row.result + (row.problems.length ? ' ' + row.problems.join(',') : ''));
    if (row.missingRequired.length) lines.push('  MISSING_REQUIRED = ' + row.missingRequired.join(', '));
    if (row.unknownFields.length) lines.push('  UNKNOWN_FIELDS = ' + row.unknownFields.join(', '));
    if (row.inconclusive?.length) lines.push('  INCONCLUSIVE = ' + row.inconclusive.join(', ') + ' (static analysis cannot see helper-built payload; use a live scenario)');
    if (row.firstBrokenTransition) lines.push('  FIRST_BROKEN_TRANSITION = ' + row.firstBrokenTransition);
  }
  return { code: report.result === PARITY.INCONCLUSIVE ? 3 : code, output: lines.join('\n') };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { code, output } = main(process.argv.slice(2));
  console.log(output);
  process.exitCode = code;
}
