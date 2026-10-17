#!/usr/bin/env node
// G8L-211 P-ASYNC-1 F136 (connection rule 2, design P-ASYNC v3.2 §3): fail when server code gains a NEW place that
// waits for Native inside a request. Waits: waitForResetCommand (W), awaitLiveRevision (ALR), waitForCommandResult,
// their import aliases, and injected aliases: an object property `<prop>: <wait>` anywhere in server code (e.g.
// dashboard.mjs `waitCommand: waitForResetCommand` for admin-rescue) makes every `*.<prop>(` call a wait too.
// Every site that exists today is a row in handler-native-wait-allowlist.json keyed by file + top-level statement +
// callee (so moving code does not matter, adding a wait does), with the batch that removes it. The list may only
// shrink: a row whose wait is gone is stale and fails, and with --base <sha> (CI pull requests) a row that is not in
// the base list, or whose batch changed, fails. P-ASYNC-6 ends with an empty list.
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SCAN_ROOTS = ['ops/ro-stack'];
const SKIP_DIRS = new Set(['node_modules', 'tests', 'poc', 'vendor']);
export const WAIT_NAMES = Object.freeze(['waitForResetCommand', 'awaitLiveRevision', 'waitForCommandResult']);
export const ALLOWLIST_PATH = 'scripts/handler-native-wait-allowlist.json';
// Design §3 batches; P-RETIRE rows also carry a deadline (RM:100).
export const REMOVAL_BATCHES = Object.freeze(['P-ASYNC-R', 'P-ASYNC-2', 'P-ASYNC-3', 'P-ASYNC-4', 'P-ASYNC-5', 'P-ASYNC-6',
  'P-STAT', 'P-RETIRE']);

// Same text with comments, string/template literal text and regex literal bodies blanked (newlines and offsets kept),
// so only code can match. Template ${…} expressions stay code.
export function stripCode(text) {
  const out = text.split('');
  const blank = (from, to) => { for (let k = from; k < to; k++) if (out[k] !== '\n') out[k] = ' '; };
  const KEYWORDS = /(?:^|[^\w$])(?:return|typeof|case|do|else|in|of|new|delete|void|throw|instanceof|yield|await)$/;
  let i = 0;
  function code(closeOnBrace) {
    let depth = 0, prev = '';
    while (i < text.length) {
      const c = text[i], d = text[i + 1];
      if (c === '/' && d === '/') { const end = text.indexOf('\n', i); const j = end < 0 ? text.length : end; blank(i, j); i = j; continue; }
      if (c === '/' && d === '*') { const end = text.indexOf('*/', i + 2); const j = end < 0 ? text.length : end + 2; blank(i, j); i = j; continue; }
      if (c === '"' || c === "'") {
        let j = i + 1;
        while (j < text.length && text[j] !== c && text[j] !== '\n') j += text[j] === '\\' ? 2 : 1;
        blank(i + 1, j); i = j + 1; prev = 'x'; continue;
      }
      if (c === '`') { i++; template(); prev = 'x'; continue; }
      if (c === '/' && (prev === '' || '(,=:[!&|?{};+-*%<>~^'.includes(prev) || KEYWORDS.test(text.slice(Math.max(0, i - 12), i).trimEnd()))) {
        let j = i + 1, inClass = false;
        while (j < text.length && text[j] !== '\n' && (inClass || text[j] !== '/')) {
          if (text[j] === '\\') j++;
          else if (text[j] === '[') inClass = true;
          else if (text[j] === ']') inClass = false;
          j++;
        }
        blank(i + 1, j); i = j + 1; prev = 'x'; continue;
      }
      if (c === '{') depth++;
      if (c === '}') { if (closeOnBrace && depth === 0) { i++; return; } depth--; }
      if (!/\s/.test(c)) prev = c;
      i++;
    }
  }
  function template() {
    const start = i;
    while (i < text.length && text[i] !== '`') {
      if (text[i] === '\\') { i += 2; continue; }
      if (text[i] === '$' && text[i + 1] === '{') { blank(start, i); i += 2; code(true); template(); return; }
      i++;
    }
    blank(start, i); i++;
  }
  code(false);
  return out.join('');
}

// Name of the top-level statement that holds offset `at` (column-0 statement starts in stripped text).
function scopeAt(stripped, at) {
  let lineStart = stripped.lastIndexOf('\n', at - 1) + 1;
  while (lineStart > 0 && !/^[A-Za-z_$@]/.test(stripped.slice(lineStart, lineStart + 1)))
    lineStart = stripped.lastIndexOf('\n', lineStart - 2) + 1;
  const line = stripped.slice(lineStart, stripped.indexOf('\n', lineStart) >>> 0);
  const named = line.match(/^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?|class|const|let|var)\s+([\w$]+)/);
  return named?.[1] ?? line.match(/^[\w$.?]+/)?.[0] ?? '(top)';
}
const lineAt = (text, at) => text.slice(0, at).split('\n').length;
const escape = name => name.replace(/[$]/g, '\\$');

export function scanFiles(files) {
  const stripped = files.map(file => ({ ...file, code: stripCode(file.text) }));
  // Injected aliases, from every server file: `<prop>: <wait>` (not a call).
  const injected = new Map();
  const injections = [];
  for (const file of stripped)
    for (const match of file.code.matchAll(new RegExp(`(?<![\\w$.])([\\w$]+)\\s*:\\s*(${WAIT_NAMES.join('|')})\\b(?!\\s*\\()`, 'g'))) {
      if (match[1] === match[2]) continue; // `waitForResetCommand: waitForResetCommand` keeps the name, no alias
      injected.set(match[1], match[2]);
      injections.push({ file, at: match.index, callee: `inject:${match[1]}=${match[2]}` });
    }
  const sites = [];
  for (const file of stripped) {
    const names = new Map(WAIT_NAMES.map(name => [name, name]));
    for (const match of file.code.matchAll(/import\s*\{([^}]*)\}\s*from/g))
      for (const spec of match[1].split(','))
        { const [from, as] = spec.trim().split(/\s+as\s+/); if (as && WAIT_NAMES.includes(from)) names.set(as.trim(), from); }
    const patterns = [...names.keys()].map(name => [new RegExp(`(?<![\\w$])(\\??\\.\\s*)?${escape(name)}\\s*\\(`, 'g'), name, false]);
    for (const prop of injected.keys()) patterns.push([new RegExp(`\\??\\.\\s*${escape(prop)}\\s*\\(`, 'g'), prop, true]);
    for (const [pattern, name, member] of patterns)
      for (const match of file.code.matchAll(pattern)) {
        const before = file.code.slice(Math.max(0, match.index - 40), match.index);
        if (/\bfunction\*?\s*$/.test(before)) continue; // definition
        sites.push({ file, at: match.index, callee: member ? `.${name}` : name });
      }
  }
  return [...injections, ...sites].map(({ file, at, callee }) => ({
    site: `${file.path}::${scopeAt(file.code, at)}::${callee}`, line: lineAt(file.text, at) }))
    .sort((a, b) => a.site.localeCompare(b.site) || a.line - b.line);
}

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) { if (!SKIP_DIRS.has(entry.name)) yield* walk(join(dir, entry.name)); }
    else if (/\.(?:mjs|js|cjs)$/.test(entry.name) && !/\.min\.js$/.test(entry.name)) yield join(dir, entry.name);
  }
}
export function loadTree(root, roots = SCAN_ROOTS) {
  const files = [];
  for (const scanRoot of roots)
    for (const path of walk(join(root, scanRoot)))
      files.push({ path: relative(root, path).replace(/\\/g, '/'), text: readFileSync(path, 'utf8').replaceAll('\r\n', '\n') });
  return files;
}

const counts = keys => keys.reduce((map, key) => map.set(key, (map.get(key) ?? 0) + 1), new Map());
export function check(sites, allowlist, { base = null } = {}) {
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
  return { unexpected, stale, invalid, loosened };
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
  const sites = scanFiles(loadTree(root));
  const { unexpected, stale, invalid, loosened } = check(sites, allowlist, { base });
  const problems = [
    ...unexpected.map(site => `NEW Native wait in server code (connection rule 2: return 202, push the result): ${site.site} (line ${site.line})`),
    ...stale.map(row => `STALE allowlist row, its wait is gone: delete it: ${row.site}`),
    ...invalid.map(row => `INVALID allowlist row (removeIn must be one of ${REMOVAL_BATCHES.join('/')}; P-RETIRE needs deadline): ${row.site}`),
    ...loosened.map(row => `LOOSENED allowlist (it may only shrink): not in the base list with this batch: ${row.site} ${row.removeIn}`),
  ];
  if (problems.length) { for (const line of problems) console.error(line); return 1; }
  const byBatch = [...counts(allowlist.entries.map(row => row.removeIn))].map(([batch, n]) => `${batch}: ${n}`).join(', ');
  console.log(`check-no-handler-native-wait: OK ${sites.length} sites = ${allowlist.entries.length} allowlist rows (${byBatch})`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = main(process.argv.slice(2));
