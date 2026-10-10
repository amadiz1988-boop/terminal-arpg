#!/usr/bin/env node
// Structure budget check (R3 / R5 of docs/project-control/structure-efficiency-direction-v1.md).
// Read-only by default. Baseline writes require --write-baseline --execute and can only tighten.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_BASELINE = 'docs/project-control/structure-budget-baseline.json';
export const DEFAULT_POLICY = Object.freeze({
  agentsFile: 'AGENTS.md',
  agentsMaxLines: 400,
  newFileMaxLines: 800,
  registerAboveLines: 1500,
  codeExtensions: ['.mjs', '.cjs', '.js', '.jsx', '.ts', '.tsx', '.ps1', '.psm1', '.py', '.pl', '.pm', '.sh', '.c', '.cc', '.cpp', '.h', '.hpp'],
  excludePrefixes: ['node_modules/', 'vendor/', 'third_party/', 'archive/', 'public/', 'dist/', 'tmp/', '.tmp-', '.local/', '.next/', '.vinext/', '.wrangler/'],
  excludeSubstrings: ['/node_modules/', '/vendor/', '/fixtures/', '/generated/', '.generated.', '.min.'],
});

export function countLines(text) {
  if (!text) return 0;
  const parts = text.split('\n').length;
  return text.endsWith('\n') ? parts - 1 : parts;
}

export function isBudgetedCodeFile(rel, policy = DEFAULT_POLICY) {
  const p = rel.replace(/\\/g, '/');
  if (!policy.codeExtensions.includes(path.posix.extname(p).toLowerCase())) return false;
  if (policy.excludePrefixes.some((x) => p.startsWith(x))) return false;
  if (policy.excludeSubstrings.some((x) => p.includes(x))) return false;
  return true;
}

export function listFiles(root) {
  const out = execFileSync('git', ['-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  return [...new Set(out.split('\0').filter(Boolean))].sort();
}

function readLines(root, rel) {
  const abs = path.join(root, rel);
  try {
    if (!fs.statSync(abs).isFile()) return null;
  } catch {
    return null;
  }
  return countLines(fs.readFileSync(abs, 'utf8'));
}

export function measure(root, policy = DEFAULT_POLICY) {
  const files = {};
  for (const rel of listFiles(root)) {
    if (!isBudgetedCodeFile(rel, policy)) continue;
    const lines = readLines(root, rel);
    if (lines !== null) files[rel] = lines;
  }
  return { agentsLines: readLines(root, policy.agentsFile), files };
}

export function evaluate({ root, baseline, policy = DEFAULT_POLICY }) {
  const { agentsLines, files } = measure(root, policy);
  const registered = baseline?.files ?? {};
  const violations = [];
  if (agentsLines !== null && agentsLines > policy.agentsMaxLines) {
    violations.push({ rule: 'R3_AGENTS_LINE_LIMIT', file: policy.agentsFile, lines: agentsLines, limit: policy.agentsMaxLines });
  }
  for (const [rel, lines] of Object.entries(files)) {
    const base = registered[rel];
    if (base === undefined) {
      if (lines > policy.newFileMaxLines) violations.push({ rule: 'R5_NEW_FILE_OVER_LIMIT', file: rel, lines, limit: policy.newFileMaxLines });
    } else {
      // Registered large files must not grow; registered mid-size files must not cross the large-file line.
      const limit = Math.max(base, policy.registerAboveLines);
      if (lines > limit) violations.push({ rule: 'R5_LARGE_FILE_GREW', file: rel, lines, limit });
    }
  }
  return { agentsLines, codeFiles: Object.keys(files).length, registered: Object.keys(registered).length, violations, files };
}

export function buildBaseline(files, previous, policy = DEFAULT_POLICY) {
  const next = {};
  if (!previous) {
    for (const [rel, lines] of Object.entries(files)) if (lines > policy.newFileMaxLines) next[rel] = lines;
  } else {
    // Tighten only: lower counts that shrank, drop files that no longer exist; never add or raise.
    for (const [rel, base] of Object.entries(previous.files ?? {})) {
      if (files[rel] === undefined) continue;
      next[rel] = Math.min(base, files[rel]);
    }
  }
  return {
    version: 1,
    description: 'R5 line baseline. Files above newFileMaxLines that existed at registration; registered files above registerAboveLines must not grow. Tighten with --write-baseline --execute.',
    policy: { newFileMaxLines: policy.newFileMaxLines, registerAboveLines: policy.registerAboveLines },
    files: Object.fromEntries(Object.entries(next).sort(([a], [b]) => a.localeCompare(b))),
  };
}

function parseArgs(argv) {
  const args = { root: process.cwd(), baseline: DEFAULT_BASELINE, json: false, write: false, execute: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--root') args.root = path.resolve(argv[++i]);
    else if (a === '--baseline') args.baseline = argv[++i];
    else if (a === '--json') args.json = true;
    else if (a === '--write-baseline') args.write = true;
    else if (a === '--execute') args.execute = true;
    else throw new Error('unknown argument: ' + a);
  }
  return args;
}

export function main(argv = process.argv.slice(2), log = console.log) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (err) {
    log('STRUCTURE_BUDGET = ERROR ' + err.message);
    return 2;
  }
  const baselinePath = path.resolve(args.root, args.baseline);
  const previous = fs.existsSync(baselinePath) ? JSON.parse(fs.readFileSync(baselinePath, 'utf8')) : null;
  if (args.write) {
    const { files } = measure(args.root);
    const next = buildBaseline(files, previous);
    const text = JSON.stringify(next, null, 2) + '\n';
    if (!args.execute) {
      log('STRUCTURE_BASELINE_DRY_RUN entries=' + Object.keys(next.files).length + ' path=' + args.baseline + ' (add --execute to write)');
      return 0;
    }
    fs.mkdirSync(path.dirname(baselinePath), { recursive: true });
    fs.writeFileSync(baselinePath, text);
    log('STRUCTURE_BASELINE_WRITTEN entries=' + Object.keys(next.files).length + ' mode=' + (previous ? 'tighten' : 'init'));
    return 0;
  }
  if (!previous) {
    log('STRUCTURE_BUDGET = FAIL baseline missing: ' + args.baseline);
    return 1;
  }
  const result = evaluate({ root: args.root, baseline: previous });
  if (args.json) log(JSON.stringify({ ...result, files: undefined }, null, 2));
  for (const v of result.violations) log(v.rule + ' ' + v.file + ' lines=' + v.lines + ' limit=' + v.limit);
  log('STRUCTURE_BUDGET = ' + (result.violations.length ? 'FAIL' : 'PASS') + ' agentsLines=' + result.agentsLines + ' codeFiles=' + result.codeFiles + ' registered=' + result.registered + ' violations=' + result.violations.length);
  return result.violations.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
