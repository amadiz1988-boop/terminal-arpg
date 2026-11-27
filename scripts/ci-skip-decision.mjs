#!/usr/bin/env node
// CI skip decision (G8L-211 web-fast). Wraps the G8L-190 classifier with one more conservative rule:
// a docs-only diff still runs everything when any non-markdown tracked file names a changed doc (path or file name),
// because a test may pin that document's text (docs/g211/*.md, docs/CURRENT_STATUS.md, ...).
// Usage: node scripts/ci-skip-decision.mjs --event <pull_request|push|...> --base <sha> [--head <ref>]
// Prints mode=docs|assets|web-ui|full and reason=...; only a pull_request can be narrower than full.
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { classify, diffFiles } from './ci-change-classifier.mjs';

export function decideSkip(files, isReferenced) {
  const base = classify(files);
  if (base.mode === 'full') return base;
  // docs: every file is markdown. assets / web-ui: a changed markdown doc is checked like docs mode; a non-markdown docs/** file is
  // checked against runtime code only (scripts/ops/tools/.github, not tests/: vitest pins run in npm test, which assets/web-ui keep).
  // Binary media elsewhere is pinned by hash tests that npm test runs.
  const hit = files.find((file) => {
    const p = file.replaceAll('\\', '/');
    if (p.toLowerCase().endsWith('.md')) return isReferenced(file);
    return p.startsWith('docs/') && isReferenced(file, 'runtime');
  });
  return hit === undefined ? base : { mode: 'full', reason: `referenced-by-code:${hit}` };
}

// True when a tracked non-markdown file contains the doc's path or its file name.
// scope 'runtime' also ignores tests/** and .gitattributes (vitest runs in every non-docs mode).
export function referencedByCode(file, scope = 'all', cwd = process.cwd()) {
  const names = [file.replaceAll('\\', '/'), path.posix.basename(file.replaceAll('\\', '/'))];
  const excludes = scope === 'runtime' ? [':(exclude)tests', ':(exclude).gitattributes'] : [];
  for (const name of names) {
    try {
      execFileSync('git', ['grep', '-q', '-F', '-e', name, '--', '.', ':(exclude)*.md', ...excludes], { cwd, stdio: 'ignore' });
      return true; // exit 0 = at least one match
    } catch (error) {
      if (error.status !== 1) return true; // exit 1 = no match; anything else (git failed) is unknown -> treat as referenced
    }
  }
  return false;
}

function main(argv) {
  const arg = (name) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const event = arg('--event');
  const base = arg('--base');
  let result;
  if (event !== 'pull_request') result = { mode: 'full', reason: `event:${event ?? 'unknown'}` };
  else if (!base) result = { mode: 'full', reason: 'no-base' };
  else {
    const files = diffFiles(base, arg('--head') || 'HEAD');
    result = decideSkip(files, (file, scope) => referencedByCode(file, scope));
    if (result.mode === 'docs') result.reason = `docs-only:${files.join(',')}`;
    else if (result.mode !== 'full') result.reason = `${result.reason}:${files.length} files`;
  }
  process.stdout.write(`mode=${result.mode}\nreason=${result.reason}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
