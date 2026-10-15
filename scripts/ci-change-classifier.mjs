#!/usr/bin/env node
// CI change classifier (G8L-190). Decides whether a PR needs the FULL ci.yml run or only the
// docs-only subset (structure budget + gate). Anything not provably docs-only is FULL.
// Usage: node scripts/ci-change-classifier.mjs --base <sha> [--head <ref>]  (prints mode=docs|full)
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// GitHub's changed-files listing caps near 3000 files; treat anything near it as untrustworthy.
export const MAX_TRUSTED_FILES = 2900;

const POLICY_PREFIXES = ['docs/project-control/', 'docs/control/'];

export function isDocsOnlyPath(file) {
  const p = file.replaceAll('\\', '/');
  if (!p || p.startsWith('/') || p.split('/').includes('..')) return false;
  const base = path.posix.basename(p).toLowerCase();
  if (base === 'agents.md') return false;
  if (!p.toLowerCase().endsWith('.md')) return false;
  if (POLICY_PREFIXES.some((x) => p.startsWith(x))) return false;
  return p.startsWith('docs/');
}

// files: array of changed paths, or null when the diff could not be computed reliably.
export function classify(files) {
  if (!Array.isArray(files)) return { mode: 'full', reason: 'diff-unavailable' };
  if (files.length === 0) return { mode: 'full', reason: 'empty-diff' };
  if (files.length >= MAX_TRUSTED_FILES) return { mode: 'full', reason: 'file-limit' };
  const other = files.find((f) => !isDocsOnlyPath(f));
  if (other !== undefined) return { mode: 'full', reason: `non-docs:${other}` };
  return { mode: 'docs', reason: 'docs-only' };
}

export function diffFiles(base, head = 'HEAD', cwd = process.cwd()) {
  try {
    const out = execFileSync('git', ['diff', '--name-only', '--no-renames', '-z', base, head], {
      cwd,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return out.split('\0').filter(Boolean);
  } catch {
    return null;
  }
}

function main(argv) {
  const arg = (name) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const base = arg('--base');
  const result = base ? classify(diffFiles(base, arg('--head') || 'HEAD')) : { mode: 'full', reason: 'no-base' };
  process.stdout.write(`mode=${result.mode}\nreason=${result.reason}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
