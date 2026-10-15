#!/usr/bin/env node
// G8L-211 step 8 prep: fail when a NEW timer-driven refresh of /api/state appears in the Web client.
// A timer call (setInterval / setTimeout) whose callback body refreshes state is a "state poll".
// The ones that exist today are listed in ALLOWLIST by file + trimmed first line of the call, so
// moving code does not matter but adding a poll does. After the fingerprint path is removed
// (docs/g211/remove-fingerprint-path.patch) shrink the allowlist; it may only get shorter.
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SCAN_ROOTS = ['ops/ro-stack/dashboard'];
export const TIMER = /\b(setInterval|setTimeout)\(/g;
// Body of a timer callback that reads state: refresh()/refreshOnce(), a /api/state fetch, or the poll helpers.
export const STATE_READ = /\brefresh(?:Once)?\(|\/api\/state(?!-stream)\b|\bpollState\(|\bloadState\(/;

export const ALLOWLIST = Object.freeze([
  // File + trimmed text of the timer line (node scripts/check-no-state-polling.mjs --print lists the current ones).
  // The player state poll: skipped while the SSE stream is healthy; removed with the fingerprint path.
  'ops/ro-stack/dashboard/app.js::statePoll = setInterval(() => {',
  // Admin ops panel and the auction proof-of-concept refresh their own panels, not the player state.
  'ops/ro-stack/dashboard/admin/server-ops.js::setInterval(() => { if (!state.busy) refresh(); }, 10_000);',
  'ops/ro-stack/dashboard/poc/auction-v1/app.js::clearTimeout(liveTimer); liveTimer = setTimeout(() => liveWork(null, () => LIVE.client.refresh(liveFilter())), 300);',
]);

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else if (/\.(?:js|mjs)$/.test(entry.name)) yield path;
  }
}

// Text of the call from the opening paren to its matching close (string/comment naive but sufficient here).
function callBody(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === '(') depth += 1;
    else if (text[i] === ')' && --depth === 0) return text.slice(open, i + 1);
  }
  return text.slice(open);
}

export function findStatePolls(text, file) {
  const found = [];
  for (const match of text.matchAll(TIMER)) {
    const open = match.index + match[0].length - 1;
    if (!STATE_READ.test(callBody(text, open))) continue;
    const lineStart = text.lastIndexOf('\n', match.index) + 1;
    const lineEnd = text.indexOf('\n', match.index);
    found.push(`${file}::${text.slice(lineStart, lineEnd < 0 ? undefined : lineEnd).trim()}`);
  }
  return found;
}

export function scan(root, roots = SCAN_ROOTS) {
  const found = [];
  for (const scanRoot of roots)
    for (const path of walk(join(root, scanRoot)))
      found.push(...findStatePolls(readFileSync(path, 'utf8'), relative(root, path).replace(/\\/g, '/')));
  return found;
}

export function check(found, allowlist = ALLOWLIST) {
  const allowed = new Map();
  for (const entry of allowlist) allowed.set(entry, (allowed.get(entry) ?? 0) + 1);
  const unexpected = [];
  for (const entry of found) {
    const left = allowed.get(entry) ?? 0;
    if (left > 0) allowed.set(entry, left - 1);
    else unexpected.push(entry);
  }
  return unexpected;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const found = scan(root);
  if (process.argv.includes('--print')) { console.log(found.join('\n')); process.exit(0); }
  const unexpected = check(found);
  if (unexpected.length) {
    console.error('NEW_STATE_POLLING: timer-driven state refresh outside the allowlist (use the SSE stream, or justify and add to ALLOWLIST):');
    for (const entry of unexpected) console.error(`  ${entry}`);
    process.exit(1);
  }
  console.log(`check-no-state-polling: ${found.length} known state poll(s), no new ones`);
}
