// Shared by mutation tables: is a run of this table worth anything on this checkout? The verdict of a table depends only on its inputs, so a pull request that touched none of them changes nothing.
// Practice this follows: Google runs mutants on the change under review (arxiv.org/pdf/2102.11378); cargo-mutants has --in-diff and keeps a full run elsewhere (mutants.rs/pr-diff.html). Here a push to main is that full run.
// Anything short of proof runs the table: a push, no base, a shallow clone, no merge base, a git failure, an empty diff.
import { spawnSync } from 'node:child_process';
import { relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const gitIn = cwd => (...args) => {
  const child = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, timeout: 60000, maxBuffer: 16 * 1024 * 1024 });
  return { ok: child.status === 0 && !child.error, out: child.stdout ?? '' };
};
const norm = file => String(file).replaceAll('\\', '/');
const run = reason => ({ skip: false, reason, files: 0, touched: [] });

export function scopeDecision({ inputs, cwd, env = process.env, git = gitIn(cwd) }) {
  if (env.GITHUB_EVENT_NAME !== 'pull_request') return run('not-a-pull-request');
  if (!env.GITHUB_BASE_REF) return run('no-base-ref');
  const shallow = git('rev-parse', '--is-shallow-repository');
  if (!shallow.ok || shallow.out.trim() !== 'false') return run('shallow-or-unknown');
  const base = git('merge-base', `origin/${env.GITHUB_BASE_REF}`, 'HEAD');
  if (!base.ok || !base.out.trim()) return run('no-merge-base');
  const diff = git('diff', '--no-renames', '--name-only', '-z', `${base.out.trim()}...HEAD`);
  if (!diff.ok) return run('diff-failed');
  const changed = diff.out.split('\0').filter(Boolean).map(norm);
  if (!changed.length) return run('empty-diff');
  const wanted = new Set(inputs.map(norm)), touched = changed.filter(file => wanted.has(file));
  return touched.length ? { skip: false, reason: 'touched', files: changed.length, touched } : { skip: true, reason: 'not-touched', files: changed.length, touched };
}
// What the cases really loaded and the list leaves out: this is how a list goes stale (StrykerJS's incremental mode cannot see past the mutated file and the test file, stryker-mutator.io/docs/stryker-js/incremental/).
export function missingInputs({ loaded, inputs, root }) {
  const wanted = new Set(inputs.map(norm)), missing = new Set();
  for (const item of loaded) {
    const path = String(item).startsWith('file:') ? fileURLToPath(String(item).split('?')[0]) : String(item);
    const file = relative(root, path);
    if (file.startsWith('..') || file === '' || file.split(sep)[0] === 'node_modules' || /^[a-z]+:/i.test(file)) continue;
    if (!wanted.has(norm(file))) missing.add(norm(file));
  }
  return [...missing].sort();
}
// Writes every file a process and its children load, to the file named by G211_LOADED_FILES: both the module loader's and readFileSync's, since the fixture runs classic scripts it read as text.
export const RECORD_HOOK = `
  import { registerHooks, syncBuiltinESMExports } from 'node:module';
  import fs from 'node:fs';
  import { fileURLToPath } from 'node:url';
  const seen = new Set(), read = fs.readFileSync, append = fs.appendFileSync, log = process.env.G211_LOADED_FILES;
  fs.readFileSync = function (file, ...rest) { if (typeof file === 'string' || file instanceof URL) seen.add(file instanceof URL ? fileURLToPath(file) : file); return read.call(this, file, ...rest); };
  syncBuiltinESMExports();
  registerHooks({ load(url, context, nextLoad) { seen.add(url); return nextLoad(url, context); } });
  process.on('exit', () => { append(log, [...seen].join('\\n') + '\\n'); });`;
