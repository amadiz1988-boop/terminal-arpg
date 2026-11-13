// G8L-211 Q1: every mutant of the ground light's generator, library and codec glue must fail an assertion of test-odin-ground-light.mjs.
// Table and runner: scripts/lib/odin-ground-light-mutants.mjs (in memory, watchdog, per-mutant timeout, two at a time).
import test from 'node:test';
import assert from 'node:assert/strict';
import { PACK_MUTANTS, SUITES, rowOf, runTable } from './lib/odin-ground-light-mutants.mjs';

const rows = PACK_MUTANTS.map((row) => rowOf(row, false));
test('generator mutation table: unique ids, and a control that is green for every test a mutant is aimed at', { timeout: 900000 }, async () => {
  assert.equal(new Set(rows.map((row) => row.id)).size, rows.length);
  for (const row of rows) assert.notEqual(row.from, row.to, row.id);
  const patterns = [...new Set(rows.map((row) => row.pattern))];
  const controls = await runTable(patterns.map((pattern) => ({ id: `control: ${pattern}`, pattern, suite: SUITES.pack, control: true })), {
    onResult: (row, result) => console.log(`${result.verdict} ${row.id} ${result.ms}ms`) });
  assert.deepEqual(controls.filter((result) => result.verdict !== 'CONTROL-GREEN').map((result) => `${result.id}: ${result.output.slice(-2000)}`), []);
});
test('generator, library and codec glue mutants all fail a behavioural assertion', { timeout: 1800000 }, async () => {
  const results = await runTable(rows, { onResult: (row, result) => console.log(`${result.verdict} ${row.id} [${row.fn}: ${row.decision}] ${result.ms}ms`) });
  const alive = results.filter((result) => result.verdict !== 'KILLED');
  for (const result of alive) console.log(`--- ${result.id} ${result.verdict}\n${result.output.slice(-3000)}`);
  console.log(JSON.stringify({ total: rows.length, killed: rows.length - alive.length, alive: alive.map((result) => `${result.id}:${result.verdict}`) }));
  assert.deepEqual(alive.map((result) => `${result.id}:${result.verdict}`), []);
});
