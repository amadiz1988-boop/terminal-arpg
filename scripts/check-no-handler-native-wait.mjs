#!/usr/bin/env node
// G8L-211 P-ASYNC-1 F136 (connection rule 2, design P-ASYNC v3.2 §3; review rv-276 MAJOR-1): fail when server code gains
// a NEW place where a request handler waits for Native, directly or through anything that does. The analysis is on the
// TypeScript AST (handler-native-wait-graph.mjs): names resolve through scopes and imports, values through aliases,
// objects, factories and destructuring, and waiting is transitive, so a wrapper, `?.()`, `.call/.apply/.bind`, an
// alias, a re-export or an injected property is the same wait; what cannot be resolved statically inside handler code
// fails closed (a `dynamic:` row). Every site that exists today is a row in handler-native-wait-allowlist.json keyed by
// file + scope[route] + kind:code text (never line numbers), with the batch that removes it. The list may only shrink:
// a row whose site is gone is stale and fails, and with --base <sha> (CI: the PR base, or the previous head on a push
// to main) a row that is not in the base list, or whose batch changed, fails. P-ASYNC-6 ends with an empty list.
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeFiles, ROOT_EVENTS, ROOT_TEXT, ROUTER_MIN_ROUTES, WAIT_NAMES, WAIT_SEEDS } from './handler-native-wait-graph.mjs';

export { ROOT_EVENTS, ROOT_TEXT, ROUTER_MIN_ROUTES, WAIT_NAMES, WAIT_SEEDS };
export const SCAN_ROOTS = Object.freeze(['ops/ro-stack']);
export const SKIP_DIRS = Object.freeze(['node_modules', 'poc', 'tests', 'vendor']);
export const ALLOWLIST_PATH = 'scripts/handler-native-wait-allowlist.json';
// Design §3 batches; P-RETIRE rows also carry a deadline (RM:100).
export const REMOVAL_BATCHES = Object.freeze(['P-ASYNC-R', 'P-ASYNC-2', 'P-ASYNC-3', 'P-ASYNC-4', 'P-ASYNC-5', 'P-ASYNC-6',
  'P-STAT', 'P-RETIRE']);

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
// { sites: [{ site, line, kind }], missingSeeds, roots, reachable, waiting, waitingProps }
export const analyze = (files, { root = fileURLToPath(new URL('..', import.meta.url)) } = {}) => analyzeFiles(root, files);
export const scanFiles = (files, options) => analyze(files, options).sites;

const counts = keys => keys.reduce((map, key) => map.set(key, (map.get(key) ?? 0) + 1), new Map());
export function check(analysis, allowlist, { base = null } = {}) {
  const sites = Array.isArray(analysis) ? analysis : analysis.sites;
  const missingSeeds = Array.isArray(analysis) ? [] : analysis.missingSeeds ?? [];
  const rows = allowlist?.entries ?? [];
  const invalid = rows.filter(row => !REMOVAL_BATCHES.includes(row.removeIn) ||
    (row.removeIn === 'P-RETIRE' && !/^\d{4}-\d{2}-\d{2}$/.test(row.deadline ?? '')) || typeof row.site !== 'string');
  const left = counts(rows.map(row => row.site));
  const unexpected = [];
  for (const site of sites) {
    const n = left.get(site.site) ?? 0;
    if (n > 0) left.set(site.site, n - 1); else unexpected.push(site);
  }
  const staleLeft = new Map(left);
  const stale = rows.filter(row => { const n = staleLeft.get(row.site) ?? 0; if (n > 0) staleLeft.set(row.site, n - 1); return n > 0; });
  const loosened = [];
  if (base) {
    const baseLeft = counts((base.entries ?? []).map(row => `${row.site}|${row.removeIn}`));
    for (const row of rows) {
      const key = `${row.site}|${row.removeIn}`, n = baseLeft.get(key) ?? 0;
      if (n > 0) baseLeft.set(key, n - 1); else loosened.push(row);
    }
  }
  return { unexpected, stale, invalid, loosened, missingSeeds };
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

function main(argv) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const baseAt = argv.indexOf('--base');
  let base = null;
  if (baseAt >= 0) {
    try { base = readBaseAllowlist(root, argv[baseAt + 1]); } catch (error) { console.error(error.message); return 2; }
    if (base === null) console.log('check-no-handler-native-wait: base has no allowlist (first introduction), shrink check skipped');
  }
  const allowlist = JSON.parse(readFileSync(join(root, ALLOWLIST_PATH), 'utf8'));
  const analysis = analyze(loadTree(root), { root });
  const { unexpected, stale, invalid, loosened, missingSeeds } = check(analysis, allowlist, { base });
  const problems = [
    ...missingSeeds.map(seed => `MISSING wait seed (every row is traced to it; renaming the Native wait is not a way out): ${seed}`),
    ...unexpected.map(site => `NEW Native wait reached from a request handler (connection rule 2: return 202, push the result): ${site.site} (line ${site.line})`),
    ...stale.map(row => `STALE allowlist row, its site is gone: delete it: ${row.site}`),
    ...invalid.map(row => `INVALID allowlist row (removeIn must be one of ${REMOVAL_BATCHES.join('/')}; P-RETIRE needs deadline): ${row.site}`),
    ...loosened.map(row => `LOOSENED allowlist (it may only shrink): not in the base list with this batch: ${row.site} ${row.removeIn}`),
  ];
  if (problems.length) { for (const line of problems) console.error(line); return 1; }
  const byBatch = [...counts(allowlist.entries.map(row => row.removeIn))].map(([batch, n]) => `${batch}: ${n}`).join(', ');
  console.log(`check-no-handler-native-wait: OK ${analysis.sites.length} sites = ${allowlist.entries.length} allowlist rows (${byBatch}); `
    + `${analysis.roots} handler roots, ${analysis.reachable} handler-reachable functions, ${analysis.waiting} waiting functions`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = main(process.argv.slice(2));
