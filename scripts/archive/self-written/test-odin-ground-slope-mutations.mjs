// G8L-211 Q1b: every mutant of the slope light and the texture holes must fail an assertion: the generator's, library's and texture glue's against
// test-odin-ground-slope.mjs, the page's (odin-ground.js) against the real-browser tests (test-odin-ground-slope-web.mjs and, for a weightless or
// opaque pack, test-odin-ground-light-web.mjs). Tables and runner: scripts/lib/odin-ground-light-mutants.mjs (in memory, watchdog, per-mutant timeout).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SLOPE_EQUIVALENT, SLOPE_PACK_MUTANTS, SLOPE_WEB_MUTANTS, SUITES, rowOf, runTable } from './lib/odin-ground-light-mutants.mjs';

const pack = SLOPE_PACK_MUTANTS.map((row) => rowOf(row, false)), web = SLOPE_WEB_MUTANTS.map((row) => rowOf(row, true));
// One browser at a time by default (lesson 11/06: the stage this file runs in already runs two test files at once). A local run may ask for two.
const BROWSERS = process.env.ODIN_GROUND_MUTANT_BROWSERS === '2' ? 2 : 1;
const source = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const fileOf = (target) => target === 'archive/self-written/odin-ground.js' ? 'ops/ro-stack/dashboard/archive/self-written/odin-ground.js' : target;

test('slope mutation tables: unique ids, every anchor once in its file, each equivalent row with its reason, controls green', { timeout: 900000 }, async () => {
  const rows = [...pack, ...web];
  assert.equal(new Set([...rows.map((row) => row.id), ...SLOPE_EQUIVALENT.map((row) => row[0])]).size, rows.length + SLOPE_EQUIVALENT.length);
  for (const row of rows) {
    assert.notEqual(row.from, row.to, row.id); assert.ok(Object.values(SUITES).includes(row.suite), row.id);
    assert.equal(source(fileOf(row.target)).split(row.from).length, 2, `anchor ${row.id}`);
  }
  for (const [id, , , target, suite, from, to, why] of SLOPE_EQUIVALENT) {
    assert.equal(source(target).split(from).length, 2, `equivalent anchor ${id}`); assert.notEqual(from, to, id);
    assert.ok(SUITES[suite] && why.length > 40, id);
  }
  const pairs = [...new Map(rows.map((row) => [`${row.suite} ${row.pattern}`, { id: `control: ${row.suite} / ${row.pattern}`, pattern: row.pattern, suite: row.suite, control: true }])).values()];
  const controls = await runTable(pairs, { concurrency: BROWSERS, onResult: (row, result) => console.log(`${result.verdict} ${row.id} ${result.ms}ms`) });
  assert.deepEqual(controls.filter((result) => result.verdict !== 'CONTROL-GREEN').map((result) => `${result.id}: ${result.output.slice(-2000)}`), []);
});
for (const [name, rows, concurrency] of /** @type {const} */ ([['generator, library and texture glue', pack, 2], ['page (real browser)', web, BROWSERS]])) {
  test(`slope mutants of the ${name} all fail a behavioural assertion`, { timeout: 3600000 }, async () => {
    const results = await runTable(rows, { concurrency, onResult: (row, result) => console.log(`${result.verdict} ${row.id} [${row.fn}: ${row.decision}] ${result.ms}ms`) });
    const alive = results.filter((result) => result.verdict !== 'KILLED');
    for (const result of alive) console.log(`--- ${result.id} ${result.verdict}\n${result.output.slice(-3000)}`);
    console.log(JSON.stringify({ table: name, total: rows.length, killed: rows.length - alive.length, alive: alive.map((result) => `${result.id}:${result.verdict}`) }));
    assert.deepEqual(alive.map((result) => `${result.id}:${result.verdict}`), []);
  });
}
