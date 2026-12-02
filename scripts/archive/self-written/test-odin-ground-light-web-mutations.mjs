// G8L-211 Q1: every mutant of the lit ground in the page (odin-ground.js) must fail an assertion of the real-browser tests:
// the light's own (test-odin-ground-light-web.mjs) and, for the decisions select and paintRange already had, the ground's (test-odin-ground-web.mjs).
// Table and runner: scripts/lib/odin-ground-light-mutants.mjs (registerHooks host scripts/lib/odin-ground-browser.mjs; one browser at a time unless asked for two).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SUITES, WEB_EQUIVALENT, WEB_MUTANTS, rowOf, runTable } from './lib/odin-ground-light-mutants.mjs';

const rows = WEB_MUTANTS.map((row) => rowOf(row, true));
// One browser at a time by default: the stage this file runs in already runs two test files at once (lesson 11/06). A local run may ask for two.
const BROWSERS = process.env.ODIN_GROUND_MUTANT_BROWSERS === '2' ? 2 : 1;
test('page mutation table: unique ids, and a control that is green for every test a mutant is aimed at', { timeout: 900000 }, async () => {
  assert.equal(new Set(rows.map((row) => row.id)).size, rows.length);
  for (const row of rows) { assert.notEqual(row.from, row.to, row.id); assert.ok(Object.values(SUITES).includes(row.suite), row.id); }
  // The equivalent rows are not run here (each needs both whole files); their anchors must still be one place in the product, and each has its reason.
  const product = readFileSync(new URL('../ops/ro-stack/dashboard/archive/self-written/odin-ground.js', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  for (const [id, , , , , from, , why] of WEB_EQUIVALENT) { assert.equal(product.split(from).length, 2, `equivalent anchor ${id}`); assert.ok(why.length > 40, id); assert.ok(!rows.some((row) => row.id === id), id); }
  const pairs = [...new Map(rows.map((row) => [`${row.suite} ${row.pattern}`, { id: `control: ${row.suite} / ${row.pattern}`, pattern: row.pattern, suite: row.suite }])).values()];
  const controls = await runTable(pairs.map((pair) => ({ ...pair, control: true })), { concurrency: BROWSERS, onResult: (row, result) => console.log(`${result.verdict} ${row.id} ${result.ms}ms`) });
  assert.deepEqual(controls.filter((result) => result.verdict !== 'CONTROL-GREEN').map((result) => `${result.id}: ${result.output.slice(-2000)}`), []);
});
test('lit ground mutants all fail a behavioural assertion in a real browser', { timeout: 3600000 }, async () => {
  const results = await runTable(rows, { concurrency: BROWSERS, onResult: (row, result) => console.log(`${result.verdict} ${row.id} [${row.fn}: ${row.decision}] ${result.ms}ms`) });
  const alive = results.filter((result) => result.verdict !== 'KILLED');
  for (const result of alive) console.log(`--- ${result.id} ${result.verdict}\n${result.output.slice(-3000)}`);
  console.log(JSON.stringify({ total: rows.length, killed: rows.length - alive.length, alive: alive.map((result) => `${result.id}:${result.verdict}`) }));
  assert.deepEqual(alive.map((result) => `${result.id}:${result.verdict}`), []);
});
