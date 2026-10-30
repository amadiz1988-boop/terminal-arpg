#!/usr/bin/env node
// CI skip decision (G8L-211 web-fast). Wraps the G8L-190 classifier with one more conservative rule:
// a docs-only diff still runs everything when any non-markdown tracked file names a changed doc (path or file name),
// because a test may pin that document's text (docs/g211/*.md, docs/CURRENT_STATUS.md, ...).
// Usage: node scripts/ci-skip-decision.mjs --event <pull_request|push|...> --base <sha> [--head <ref>]
// Prints mode=docs|full and reason=...; only a pull_request can be docs.
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { classify, diffFiles } from './ci-change-classifier.mjs';

export function decideSkip(files, isReferenced) {
  const base = classify(files);
  if (base.mode !== 'docs') return base;
  const hit = files.find((file) => isReferenced(file));
  return hit === undefined ? base : { mode: 'full', reason: `referenced-by-code:${hit}` };
}

// True when a tracked non-markdown file contains the doc's path or its file name.
export function referencedByCode(file, cwd = process.cwd()) {
  const names = [file.replaceAll('\\', '/'), path.posix.basename(file.replaceAll('\\', '/'))];
  for (const name of names) {
    try {
      execFileSync('git', ['grep', '-q', '-F', '-e', name, '--', '.', ':(exclude)*.md'], { cwd, stdio: 'ignore' });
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
    result = decideSkip(files, (file) => referencedByCode(file));
    if (result.mode === 'docs') result.reason = `docs-only:${files.join(',')}`;
  }
  process.stdout.write(`mode=${result.mode}\nreason=${result.reason}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
