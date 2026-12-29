#!/usr/bin/env node
// G8L-211 P-ASYNC-1 F136 (connection rule 2, design P-ASYNC v3.2 §3; review rv-276 MAJOR-1): fail when server code gains
// a NEW place where a request handler waits for Native, directly or through anything that does. The analysis is on the
// TypeScript AST (handler-native-wait-graph.mjs): names resolve through scopes and imports, values through aliases,
// objects, factories and destructuring, and waiting is transitive, so a wrapper, `?.()`, `.call/.apply/.bind`, an
// alias, a re-export or a precisely injected property is the same wait. Unresolved dynamic execution belongs to the
// AsyncLocalStorage runtime layer (DECISIONS 65-68), not a static violation. Existing allowlist rows are keyed by
// file + scope[route] + kind:code text and `at` (the call's arguments, branch path and rank; never line numbers), so a
// row is one call (review rv-276-r2 MINOR-2), with the batch that removes it. The list may only shrink:
// a row whose site is gone is stale and fails, and with --base <sha> (CI: the PR base, or the previous head on a push
// to main) site/removal batch/reason/deadline must remain a multiset subset of the base. Only the one-time position
// format migration may change `at`; once the base declares this format, positions are pinned too. P-ASYNC-6 ends empty.
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAIN_TIP, mainBaselineSha } from './lib/main-baseline.mjs';
import { analyzeFiles, CODE_MODULES, LISTEN_NAMES, REQUIRE_MODULES, ROOT_EVENTS, ROOT_TEXT, ROUTER_MIN_ROUTES, WAIT_NAMES, WAIT_SEEDS }
  from './handler-native-wait-graph.mjs';

export { CODE_MODULES, LISTEN_NAMES, REQUIRE_MODULES, ROOT_EVENTS, ROOT_TEXT, ROUTER_MIN_ROUTES, WAIT_NAMES, WAIT_SEEDS };
export const SCAN_ROOTS = Object.freeze(['ops/ro-stack']);
export const SKIP_DIRS = Object.freeze(['node_modules', 'poc', 'tests', 'vendor']);
export const ALLOWLIST_PATH = 'scripts/handler-native-wait-allowlist.json';
export const POSITION_FORMAT = 'arguments-branch-rank-v1';
// Design §3 batches; P-RETIRE rows also carry a deadline (RM:100). W-HUNT-a holds the dated exceptions the control owner approved
// (DECISIONS 2026-10-19; PLAN §8 point 2 moved I-59 from P-ASYNC-Q to W-NEXTDEST; DECISIONS 2026-10-20 closed #293 and gave I-59 to W-HUNT-a, P-ASYNC-5): each carries its I number (`exceptionId`) and a `deadline`; the day after it the guard is red by itself.
export const REMOVAL_BATCHES = Object.freeze(['P-ASYNC-R', 'P-ASYNC-2', 'P-ASYNC-3', 'P-ASYNC-4', 'P-ASYNC-5', 'P-ASYNC-6',
  'P-STAT', 'P-RETIRE', 'W-HUNT-a']);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CONTROL_EXTENSION = '11/28 中控 lean', CONTROL_EXTENSION_LIMIT = '2027-01-31';
// Taiwan calendar date (the project's clock), from the epoch, so the runner's time zone does not matter.
export const taiwanToday = (now = Date.now()) => new Date(now + 8 * 3600_000).toISOString().slice(0, 10);

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) { if (!SKIP_DIRS.includes(entry.name)) yield* walk(join(dir, entry.name)); }
    else if (/\.(?:mjs|js|cjs)$/.test(entry.name) && !/\.min\.js$/.test(entry.name)) yield join(dir, entry.name);
  }
}
// The analysis roots; their imports (inside or outside SCAN_ROOTS) are followed from disk.
export function loadTree(root, roots = SCAN_ROOTS) {
  const files = [];
  for (const scanRoot of roots)
    for (const path of walk(join(root, scanRoot)))
      files.push({ path: relative(root, path).replace(/\\/g, '/'), text: readFileSync(path, 'utf8').replaceAll('\r\n', '\n') });
  return files;
}
// { sites: [{ site, at, line, kind }], missingSeeds, roots, reachable, waiting, waitingProps }
export const analyze = (files, { root = fileURLToPath(new URL('..', import.meta.url)) } = {}) => analyzeFiles(root, files);
export const scanFiles = (files, options) => analyze(files, options).sites;

const counts = keys => keys.reduce((map, key) => map.set(key, (map.get(key) ?? 0) + 1), new Map());
const keyOf = row => `${row.site}|${row.at ?? ''}`;
export function check(analysis, allowlist, { base = null, today = taiwanToday() } = {}) {
  const sites = Array.isArray(analysis) ? analysis : analysis.sites;
  const missingSeeds = Array.isArray(analysis) ? [] : analysis.missingSeeds ?? [];
  const rows = allowlist?.entries ?? [];
  const invalid = rows.filter(row => !REMOVAL_BATCHES.includes(row.removeIn) ||
    (row.removeIn === 'P-RETIRE' && !DATE.test(row.deadline ?? '')) ||
    ((row.removeIn === 'W-HUNT-a' || row.exceptionId !== undefined) && (!DATE.test(row.deadline ?? '') || !/^I-\d+$/.test(row.exceptionId ?? ''))) ||
    (row.deadline !== undefined && !DATE.test(row.deadline)) || typeof row.site !== 'string' || typeof row.at !== 'string');
  // Empty lists are also the fixture API for observing every site; nonempty current lists must stay migrated.
  if (rows.length && allowlist.positionFormat !== POSITION_FORMAT)
    invalid.push({ site: '(allowlist positionFormat)', positionFormat: allowlist.positionFormat });
  const left = counts(rows.map(keyOf));
  const unexpected = [];
  for (const site of sites) {
    const key = keyOf(site), n = left.get(key) ?? 0;
    if (n > 0) left.set(key, n - 1); else unexpected.push(site);
  }
  const staleLeft = new Map(left);
  const stale = rows.filter(row => { const key = keyOf(row), n = staleLeft.get(key) ?? 0; if (n > 0) staleLeft.set(key, n - 1); return n > 0; });
  // A dated row (P-RETIRE, W-HUNT-a) is allowed through its deadline day; from the next day it is a violation.
  const expired = rows.filter(row => DATE.test(row.deadline ?? '') && row.deadline < today);
  const loosened = [];
  if (base) {
    const migrated = base.positionFormat === POSITION_FORMAT;
    const identity = row => JSON.stringify([row.site, row.removeIn, row.why, row.deadline ?? null, row.exceptionId ?? null, ...(migrated ? [row.at] : [])]);
    // Control extension (2026-11-28 中控 lean): a dated exception row carrying extendedBy === CONTROL_EXTENSION may move its deadline (never past
    // CONTROL_EXTENSION_LIMIT) and rewrite its `why`; it then matches the base row by site/batch/I number/position only. Nothing else loosens.
    const extended = row => row.extendedBy === CONTROL_EXTENSION && DATE.test(row.deadline ?? '') && row.deadline <= CONTROL_EXTENSION_LIMIT;
    const looseIdentity = row => JSON.stringify([row.site, row.removeIn, row.exceptionId ?? null, ...(migrated ? [row.at] : [])]);
    const baseLeft = counts((base.entries ?? []).map(identity));
    const baseLoose = counts((base.entries ?? []).filter(row => row.exceptionId !== undefined && DATE.test(row.deadline ?? '')).map(looseIdentity));
    for (const row of rows) {
      const key = identity(row), n = baseLeft.get(key) ?? 0;
      if (n > 0) { baseLeft.set(key, n - 1); continue; }
      const loose = looseIdentity(row), m = baseLoose.get(loose) ?? 0;
      if (extended(row) && m > 0) baseLoose.set(loose, m - 1); else loosened.push(row);
    }
  }
  return { unexpected, stale, invalid, loosened, expired, missingSeeds };
}

// Allowlist as of a base commit; null when that commit has no allowlist yet (its first introduction).
// A base commit that is not available fails closed.
const defaultGit = root => args => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
export function readBaseAllowlist(root, ref, git = defaultGit(root)) {
  if (git(['cat-file', '-e', `${ref}^{commit}`]).status !== 0) throw new Error(`BASE_UNAVAILABLE ${ref}`);
  const shown = git(['show', `${ref}:${ALLOWLIST_PATH}`]);
  if (shown.status !== 0) {
    if (/does not exist|exists on disk, but not in/.test(shown.stderr ?? '')) return null;
    throw new Error(`BASE_UNAVAILABLE ${ref}: ${shown.stderr}`);
  }
  return JSON.parse(shown.stdout);
}

export function main(argv) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const baseAt = argv.indexOf('--base');
  let base = null;
  if (baseAt >= 0) {
    try { const asked = argv[baseAt + 1]; base = readBaseAllowlist(root, asked === MAIN_TIP ? mainBaselineSha(root) : asked); } // a literal origin/main means the merge-base, not the tip
    catch (error) { console.error(error.message); return 2; }
    if (base === null) console.log('check-no-handler-native-wait: base has no allowlist (first introduction), shrink check skipped');
  }
  const allowlist = JSON.parse(readFileSync(join(root, ALLOWLIST_PATH), 'utf8'));
  // `--today YYYY-MM-DD` only exists to show the deadline going red: it can move the clock forward, never back.
  const todayAt = argv.indexOf('--today');
  const realToday = taiwanToday();
  const asked = todayAt >= 0 ? argv[todayAt + 1] : null;
  if (asked !== null && !DATE.test(asked ?? '')) { console.error('--today needs YYYY-MM-DD'); return 2; }
  const today = asked !== null && asked > realToday ? asked : realToday;
  const analysis = analyze(loadTree(root), { root });
  const { unexpected, stale, invalid, loosened, expired, missingSeeds } = check(analysis, allowlist, { base, today });
  const problems = [
    ...missingSeeds.map(seed => `MISSING wait seed (every row is traced to it; renaming the Native wait is not a way out): ${seed}`),
    ...unexpected.map(site => `NEW Native wait reached from a request handler (connection rule 2: return 202, push the result): ${site.site} ${site.at} (line ${site.line})`),
    ...stale.map(row => `STALE allowlist row, its site is gone: delete it: ${row.site} ${row.at}`),
    ...invalid.map(row => `INVALID allowlist (positionFormat must be ${POSITION_FORMAT}; removeIn must be one of ${REMOVAL_BATCHES.join('/')}; P-RETIRE needs deadline; W-HUNT-a (or any row with an exceptionId) needs deadline and exceptionId I-<n>; a deadline is YYYY-MM-DD; site and at are text): ${row.site}`),
    ...expired.map(row => `EXPIRED exception ${row.exceptionId ?? row.removeIn} (deadline ${row.deadline}, today ${today}): remove this wait or get the exception renewed by control: ${row.site} ${row.at}`),
    ...loosened.map(row => `LOOSENED allowlist (it may only shrink): not in the base list with this batch: ${row.site} ${row.at} ${row.removeIn}`),
  ];
  if (problems.length) { for (const line of problems) console.error(line); return 1; }
  const byBatch = [...counts(allowlist.entries.map(row => row.removeIn))].map(([batch, n]) => `${batch}: ${n}`).join(', ');
  console.log(`check-no-handler-native-wait: OK ${analysis.sites.length} sites = ${allowlist.entries.length} allowlist rows (${byBatch}); `
    + `${analysis.roots} handler roots, ${analysis.reachable} handler-reachable functions, ${analysis.waiting} waiting functions; dated exceptions checked on ${today}`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = main(process.argv.slice(2));
