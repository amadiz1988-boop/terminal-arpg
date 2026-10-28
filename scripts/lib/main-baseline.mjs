// G8L-211: the baseline of every "compare with main's copy of this file" guard (tt-ratchet, P-GUARD, handler Native-wait shrink).
// Baseline = the main commit the checked-out code was actually merged with: `git merge-base HEAD origin/main`.
// Not the origin/main tip: Web CI queues for an hour or more, and actions/checkout of a pull_request event is the refs/pull/N/merge
// commit made at trigger time, while `fetch-depth: 0` fetches the tip of that later moment. Tip vs older merge = false red.
// Same as upstream CI practice: GitHub's own "changed files" / `git diff base...head` and Bazel/Chromium "affected since merge-base".
// On main itself merge-base is HEAD: by design (main only receives code through PRs, so the guard takes effect on the PR).
// An unresolvable merge-base FAILS (fail-closed); it never falls back to the tip.
import { execFileSync } from 'node:child_process';

export const MAIN_TIP = 'origin/main';
const SHA = /^[0-9a-f]{40}$/;

export function mainBaselineSha(cwd, { tip = MAIN_TIP } = {}) {
  let out;
  try { out = execFileSync('git', ['-C', cwd, 'merge-base', 'HEAD', tip], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }
  catch (error) {
    throw new Error(`MAIN_BASELINE_UNRESOLVED: git merge-base HEAD ${tip} failed (CI: git fetch origin main with full history first): ${String(error.stderr ?? error.message).trim()}`);
  }
  if (!SHA.test(out)) throw new Error(`MAIN_BASELINE_UNRESOLVED: git merge-base HEAD ${tip} returned "${out}"`);
  return out;
}
