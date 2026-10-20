// G8L-211 TT-W: mutation run of the FRAMEWORK. Each mutant weakens one check in memory (G211_TT_MUTANT, scripts/lib/g211-tt/mutant.mjs;
// no repo file changes) and the TT test files must go red. 0 survivors or the exit code is 1. Then 3 PRODUCT mutants on a throwaway
// checkout (--product <dir>, a clean worktree of the commit under test): the table loses a row, a row gets the wrong F number, a
// legacy reason loses its evidence. One mutant at a time, --max-old-space-size=2048, external timeout.
// Usage: node scripts/g211-tt/mutants.mjs [--product <dir>] [--only M3]
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FRAMEWORK_MUTANTS } from '../lib/g211-tt/mutant.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const TESTS = ['table', 'routes', 'commands', 'fields', 'reasons', 'ratchet', 'deadlines', 'self'].map(name => `scripts/test-g211-tt-${name}.mjs`);
const arg = name => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null);

function run(cwd, env, label) {
  const result = spawnSync(process.execPath, ['--max-old-space-size=2048', '--test', '--test-concurrency=1', '--test-timeout=120000', ...TESTS],
    { cwd, env: { ...process.env, ...env }, encoding: 'utf8', timeout: 300000, maxBuffer: 64 * 1024 * 1024 });
  const out = `${result.stdout}\n${result.stderr}`;
  const verdict = out.includes('✖ failing tests:') ? out.slice(out.indexOf('✖ failing tests:')) : out;
  const failed = [...out.matchAll(/^✖ (.+?) \(/gm)].map(match => match[1]).filter(name => !name.endsWith('.mjs'));
  const prefixes = [...new Set([...verdict.matchAll(/^\s*((?:ROW|A[1-4][BE]?|B[1-3]|C[1-4]|RATCHET|PIN|STALE_LEGACY|LEGACY_EXPIRED|ENTRY_MISSING|FIXTURE_ERROR)[A-Z0-9_]*):/gm)].map(match => match[1]))];
  return { label, killed: result.status !== 0, status: result.status, failed, prefixes: prefixes.slice(0, 6), signal: result.signal };
}

const only = arg('--only');
const results = [];
for (const [id, what] of Object.entries(FRAMEWORK_MUTANTS)) {
  if (only && only !== id) continue; // --only P = the product mutants only
  results.push({ id, what, ...run(root, { G211_TT_MUTANT: id }, id) });
}

if (arg('--product') && (!only || only === 'P')) {
  const dir = arg('--product');
  const file = join(dir, 'ops/ro-stack/command-table.mjs');
  const original = readFileSync(file, 'utf8');
  const tmp = mkdtempSync(join(tmpdir(), 'g211-tt-product-'));
  const table = (await import(new URL('../../ops/ro-stack/command-table.mjs', import.meta.url))).COMMAND_TABLE;
  // the REAL #260 registry (docs/g211/flow-registry.json, in main) and a synthetic #276 allowlist (route[...] for every waits-native row; #276 is not in main)
  writeFileSync(join(tmp, 'allowlist.json'), JSON.stringify({ entries: table.filter(row => row.legacy.includes('waits-native')).map(row => ({ site: `dashboard.mjs::dispatch>route[${row.path}]::call:x` })) }));
  const env = { G211_TT_ALLOWLIST: join(tmp, 'allowlist.json') };
  const mutate = (label, what, edit, expect, extraEnv = {}) => {
    writeFileSync(file, edit(original));
    const result = run(dir, { ...env, ...extraEnv }, label);
    writeFileSync(file, original);
    results.push({ id: label, what, ...result, expect });
  };
  const baseline = run(dir, env, 'baseline-with-real-registry');
  results.push({ id: 'P0', what: 'unmutated table with the real registry + synthetic allowlist must be GREEN', ...baseline, killed: !baseline.killed, expect: 'green' });
  mutate('P1', 'the table loses a row (quest.dispatch)', text => text.split('\n').filter(line => !line.includes("row('quest.dispatch'")).join('\n'), 'ROW_MISSING / Q1 set test');
  mutate('P2', 'a row gets the wrong F number (stat.allocate F040 -> F999)', text => text.replace("'allocate_stat_point', 'F040'", "'allocate_stat_point', 'F999'"), 'ROW_FLOW');
  mutate('P3', 'a legacy reason stays after its evidence is gone (the allowlist loses stat.allocate)', text => text, 'STALE_LEGACY:W',
    { G211_TT_ALLOWLIST: (() => { const path = join(tmp, 'allowlist-minus.json'); writeFileSync(path, JSON.stringify({ entries: table.filter(row => row.legacy.includes('waits-native') && row.id !== 'stat.allocate').map(row => ({ site: `dashboard.mjs::dispatch>route[${row.path}]::call:x` })) })); return path; })() });
  // fix1 (audit Top10 #1, ruling 2, review m1): deadline, film and multi-action F
  mutate('P4', 'a hunt row goes back to the deadlock date (hunt.target until 11-06 -> 11-03, before W-GATE)', text => text.replace("'F102', 'W-HUNT', '11-06'", "'F102', 'W-HUNT', '11-03'"), 'ROW_UNTIL_BEFORE_OWNER');
  mutate('P5', 'the hunt rows lose their film (film travel -> null)', text => text.replace("why: HUNT_WHY, film: 'travel' }", "why: HUNT_WHY, film: null }"), 'film column test');
  mutate('P6', 'item.equip forgets the F the registry holds (registryFlow removed)', text => text.replace("'F031', 'J1', '11-17', [G, N], { cells: ['inv', 'equip', 'derivedStats'], registryFlow: 'F030' }", "'F031', 'J1', '11-17', [G, N], { cells: ['inv', 'equip', 'derivedStats'] }"), 'ROW_FLOW');
  mutate('P7', 'the hunt rows lose their reasonOwner override (S and R fall back to N-PREFIX / W-GATE)', text => text.replace("reasonOwner: { 'reads-world': 'W-HUNT', 'stop-first-in-web': 'W-HUNT' }", "reasonOwner: {}"), 'ROW_UNTIL_BEFORE_OWNER');
  mutate('P8', 'W-GATE is due a day earlier but the rows keep 11-06 (slack)', text => text.replace("'W-GATE': '2026-11-06'", "'W-GATE': '2026-11-05'"), 'ROW_UNTIL_AFTER_OWNERS');
}

console.log('id | killed | failing tests | prefixes');
for (const entry of results) console.log(`${entry.id} | ${entry.killed ? 'KILLED' : 'SURVIVED'} | ${entry.failed?.slice(0, 2).join(' ; ')} | ${entry.prefixes?.join(',')} | ${entry.what}`);
const survivors = results.filter(entry => !entry.killed);
console.log(`\n${results.length} mutants, ${survivors.length} survivors`);
process.exit(survivors.length ? 1 : 0);
