#!/usr/bin/env node
// G8L-211 step 8 prep: fail when a NEW timer-driven refresh of /api/state appears in the Web client.
// Scope (all allowlisted by name, anything new fails): (1) state polls, (2) every setInterval and every
// setTimeout poll under dashboard/**, (3) server-side per-viewer timer rereads in state-sse.mjs,
// (4) panel fetch refresh sites (count of '/api/...' endpoint literals per dashboard file).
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

// ---- (2) INVENTORY.md B4: setInterval (11) and setTimeout polls (9) in the Web client ----
// Every setInterval is inventoried (including pure-UI ones, so a new one needs a conscious entry); a setTimeout is
// a poll when its callback reads data (fetch/api/refresh/poll/load/sync/reconnect or an /api/ path).
export const TIMEOUT_POLL_BODY = /\b(?:fetch|api|refresh\w*|poll\w*|load\w*|sync\w*|reconnect\w*|openStateStream)\s*\(|\/api\/|\b(?:poll|refresh)\w*\b/;
const entryText = (text, index) => {
  const lineStart = text.lastIndexOf('\n', index) + 1;
  const lineEnd = text.indexOf('\n', index);
  return text.slice(lineStart, lineEnd < 0 ? undefined : lineEnd).trim().slice(0, 160);
};
export function findTimerPolls(text, file) {
  const found = [];
  for (const match of text.matchAll(TIMER)) {
    const open = match.index + match[0].length - 1;
    const kind = match[1] === 'setInterval' ? 'interval' : TIMEOUT_POLL_BODY.test(callBody(text, open)) ? 'timeout-poll' : null;
    if (kind) found.push(`${kind}::${file}::${entryText(text, match.index)}`);
  }
  return found;
}
export const TIMER_ALLOWLIST = Object.freeze([
  "interval::ops/ro-stack/dashboard/admin/server-ops.js::setInterval(() => { if (!state.busy) refresh(); }, 10_000);",
  "interval::ops/ro-stack/dashboard/app.js::worldMapCooldownTimer = setInterval(() => void tick(), 1000);",
  "timeout-poll::ops/ro-stack/dashboard/app.js::audioSaveTimer = setTimeout(",
  "timeout-poll::ops/ro-stack/dashboard/app.js::petSettingsSaveTimer = setTimeout(",
  "timeout-poll::ops/ro-stack/dashboard/app.js::socialTimer = setTimeout(",
  "interval::ops/ro-stack/dashboard/app.js::minimapFreshnessTimer = setInterval(renderMinimapFreshness, 250);",
  "interval::ops/ro-stack/dashboard/app.js::webActivityHeartbeatTimer = setInterval(",
  "timeout-poll::ops/ro-stack/dashboard/app.js::eventTimer = setTimeout(pollEvents, 0);",
  "timeout-poll::ops/ro-stack/dashboard/app.js::positionTimer = setTimeout(() => void pollLivePosition(), interval);",
  "interval::ops/ro-stack/dashboard/app.js::statePoll = setInterval(() => {",
  "timeout-poll::ops/ro-stack/dashboard/app.js::eventTimer = setTimeout(",
  "timeout-poll::ops/ro-stack/dashboard/app.js::setTimeout(refresh, 500);",
  "timeout-poll::ops/ro-stack/dashboard/app.js::setTimeout(refresh, 300);",
  "timeout-poll::ops/ro-stack/dashboard/app.js::setTimeout(refresh, 300);",
  "interval::ops/ro-stack/dashboard/app.js::setInterval(() => {",
  "interval::ops/ro-stack/dashboard/app.js::setInterval(() => {",
  "interval::ops/ro-stack/dashboard/app.js::setInterval(() => {",
  "interval::ops/ro-stack/dashboard/auction-shell.mjs::const badgeTimer = setInterval(refreshBadge, 30000);",
  "interval::ops/ro-stack/dashboard/card-synthesis-reveal.mjs::this.smokeTimers = [setInterval(() => { jet(); jet(); }, 110), setInterval(roll, 260)];",
  "interval::ops/ro-stack/dashboard/card-synthesis-reveal.mjs::this.smokeTimers = [setInterval(() => { jet(); jet(); }, 110), setInterval(roll, 260)];",
  "interval::ops/ro-stack/dashboard/pet-companion.js::setInterval(updateInactivity, 1000);",
  "interval::ops/ro-stack/dashboard/player-web-observability.js::frameRunning = true; requestAnimationFrame(frame); setInterval(flushFrames, FLUSH_MS); installPerformanceObservers();",
  "timeout-poll::ops/ro-stack/dashboard/poc/auction-v1/app.js::clearTimeout(liveTimer); liveTimer = setTimeout(() => liveWork(null, () => LIVE.client.refresh(liveFilter())), 300);",
  "timeout-poll::ops/ro-stack/dashboard/poc/auction-v1/live-bootstrap.mjs::saveTimer = setTimeout(() => fetch('/api/preferences', { method: 'POST', credentials: 'same-origin', keepalive: true,",
  "interval::ops/ro-stack/dashboard/poc/minimap-live-combat/readonly-live-adapter.js::positionTimer = setInterval(() => void pollPosition(), positionIntervalMs);",
  "interval::ops/ro-stack/dashboard/poc/minimap-live-combat/readonly-live-adapter.js::if (!stream) eventTimer = setInterval(() => void pollEvents(), eventIntervalMs);",
  "timeout-poll::ops/ro-stack/dashboard/voice-message-ui.mjs::timer = setTimeout(poll, delay);",
  "interval::ops/ro-stack/dashboard/world-tree-return.mjs::setInterval(sync, 500);",
]);

// ---- (3) server side: per-viewer timer rereads in state-sse.mjs ----
export const SERVER_SCAN_FILES = ['ops/ro-stack/state-sse.mjs'];
// A timer whose callback re-enters the load path, or the time comparison that marks a viewer dirty for a reread.
export const SERVER_TIMER_BODY = /\b(?:tick|recompute|flush|loadState|checkChanges)\s*\(/;
export const SERVER_REREAD_LINE = /\bviewer\.lastLoadAt\s*>=/g;
// TRANSITIONAL G8L-211 step6-remove: the low-frequency cold-field reload (>= 30 s, viewed characters only) that stands in for
// the fields Native does not push yet. It is allowlisted ONLY while its line carries the tag; step 8 deletes the code and this
// entry together. An untagged comparison against coldReloadMs is reported as `untagged-cold-reload` and can never be allowed.
export const TRANSITIONAL_TAG = 'TRANSITIONAL G8L-211 step6-remove';
export const SERVER_COLD_RELOAD_LINE = /-\s*\w+\s*>=\s*this\.coldReloadMs\b/g;
export function findServerRereads(text, file) {
  const found = [];
  for (const match of text.matchAll(TIMER))
    if (SERVER_TIMER_BODY.test(callBody(text, match.index + match[0].length - 1))) found.push(`server-timer::${file}::${entryText(text, match.index)}`);
  for (const match of text.matchAll(SERVER_REREAD_LINE)) found.push(`server-reread::${file}::${entryText(text, match.index)}`);
  for (const match of text.matchAll(SERVER_COLD_RELOAD_LINE)) {
    const lineEnd = text.indexOf('\n', match.index);
    const tagged = text.slice(text.lastIndexOf('\n', match.index) + 1, lineEnd < 0 ? undefined : lineEnd).includes(TRANSITIONAL_TAG);
    found.push(`${tagged ? 'server-transitional' : 'untagged-cold-reload'}::${file}::${entryText(text, match.index)}`);
  }
  return found;
}
export const SERVER_ALLOWLIST = Object.freeze([
  // The shared change-check / safety-net timer (500 ms; only runs while a stream is open).
  'server-timer::ops/ro-stack/state-sse.mjs::this.timer = setInterval(() => void this.tick(), this.changeCheckMs);',
  // Trailing coalescing timer for a deferred reload (minimumLoadIntervalMs), not an extra poll.
  'server-timer::ops/ro-stack/state-sse.mjs::viewer.trailing = setTimeout(() => {',
  // The per-viewer reread: only legacy viewers (rollout flag off / no delta opt-in) reload every refreshMs (5 s). Pushed (delta) viewers never
  // reload periodically, hub healthy or not (r14b: the 5 s hub-failure reload is gone); a lost hub ends in the client lock / login redirect.
  // TRANSITIONAL G8L-211 step6-remove: counted and flagged; the step 8 removal patch must delete the line and this entry.
  'server-transitional::ops/ro-stack/state-sse.mjs::if (!(current - at >= this.coldReloadMs) || this.coldBusy.has(characterId)) continue; // TRANSITIONAL G8L-211 step6-remove',
  'server-reread::ops/ro-stack/state-sse.mjs::const periodic = !viewer.delta && now - viewer.lastLoadAt >= this.refreshMs;',
]);

// ---- (4) panel fetch refresh sites: '/api/...' endpoint literals per dashboard file ----
export const API_LITERAL = /['"`]\/api\/[^'"`\s]*/g;
export function countApiLiterals(root, roots = SCAN_ROOTS) {
  const counts = {};
  for (const scanRoot of roots)
    for (const path of walk(join(root, scanRoot))) {
      const n = (readFileSync(path, 'utf8').match(API_LITERAL) ?? []).length;
      if (n) counts[relative(root, path).replace(/\\/g, '/')] = n;
    }
  return counts;
}
// Existing counts; a count may go down but never up, and a file that is not listed may not start fetching.
export const PANEL_FETCH_BASELINE = Object.freeze({
  "ops/ro-stack/dashboard/admin/observatory.js": 1,
  "ops/ro-stack/dashboard/admin/server-ops-rescue-api.mjs": 10,
  "ops/ro-stack/dashboard/admin/server-ops.js": 8,
  "ops/ro-stack/dashboard/admin-quarantine-recovery.mjs": 1,
  "ops/ro-stack/dashboard/admin-rescue.mjs": 1,
  "ops/ro-stack/dashboard/app.js": 66,
  "ops/ro-stack/dashboard/auction-client.mjs": 5,
  "ops/ro-stack/dashboard/auction-shell.mjs": 3,
  "ops/ro-stack/dashboard/card-synthesis-session.mjs": 3,
  "ops/ro-stack/dashboard/chat-emotes.mjs": 1,
  "ops/ro-stack/dashboard/config-editor.js": 2,
  "ops/ro-stack/dashboard/gacha-shell.mjs": 1,
  "ops/ro-stack/dashboard/job-change-session.mjs": 3,
  "ops/ro-stack/dashboard/kafra-ui.mjs": 3,
  "ops/ro-stack/dashboard/login-register.mjs": 2,
  "ops/ro-stack/dashboard/merchant-ui.mjs": 5,
  "ops/ro-stack/dashboard/player-web-observability.js": 2,
  "ops/ro-stack/dashboard/poc/auction-v1/app.js": 4,
  "ops/ro-stack/dashboard/poc/auction-v1/live-bootstrap.mjs": 2,
  "ops/ro-stack/dashboard/poc/gacha-v1/app.js": 5,
  "ops/ro-stack/dashboard/poc/gacha-v1/gacha-client.mjs": 2,
  "ops/ro-stack/dashboard/poc/minimap-live-combat/readonly-live-adapter.js": 4,
  "ops/ro-stack/dashboard/refine-session.mjs": 3,
  "ops/ro-stack/dashboard/ro-asset-resolver.js": 1,
  "ops/ro-stack/dashboard/service-entry-session.mjs": 10,
  "ops/ro-stack/dashboard/supply-weight-api.mjs": 1,
  "ops/ro-stack/dashboard/voice-message-ui.mjs": 6,
  "ops/ro-stack/dashboard/world-tree/core.mjs": 3,
  "ops/ro-stack/dashboard/world-tree/server.mjs": 1,
  "ops/ro-stack/dashboard/world-tree-return.mjs": 4,
});
export function checkPanelFetches(counts, baseline = PANEL_FETCH_BASELINE) {
  return Object.entries(counts)
    .filter(([file, n]) => n > (baseline[file] ?? 0))
    .map(([file, n]) => `panel-fetch::${file}::${n} endpoint literal(s), allowed ${baseline[file] ?? 0}`);
}

export function scanAll(root) {
  const timers = [];
  for (const scanRoot of SCAN_ROOTS)
    for (const path of walk(join(root, scanRoot))) timers.push(...findTimerPolls(readFileSync(path, 'utf8'), relative(root, path).replace(/\\/g, '/')));
  const server = [];
  for (const file of SERVER_SCAN_FILES) server.push(...findServerRereads(readFileSync(join(root, file), 'utf8'), file));
  return { statePolls: scan(root), timers, server, panelFetches: countApiLiterals(root) };
}
export function checkAll(result) {
  return [
    ...check(result.statePolls),
    ...check(result.timers, TIMER_ALLOWLIST),
    ...check(result.server, SERVER_ALLOWLIST),
    ...checkPanelFetches(result.panelFetches),
  ];
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const result = scanAll(root);
  const print = { '--print': result.statePolls, '--print-timers': result.timers, '--print-server': result.server };
  for (const [flag, lines] of Object.entries(print)) if (process.argv.includes(flag)) { console.log(lines.join('\n')); process.exit(0); }
  if (process.argv.includes('--print-panels')) { console.log(JSON.stringify(result.panelFetches, null, 2)); process.exit(0); }
  const unexpected = checkAll(result);
  if (unexpected.length) {
    console.error('NEW_STATE_POLLING: timer-driven refresh / per-viewer reread / panel fetch outside the allowlist (use the SSE stream, or justify and add to the allowlist):');
    for (const entry of unexpected) console.error(`  ${entry}`);
    process.exit(1);
  }
  const transitional = result.server.filter((line) => line.startsWith('server-transitional::')).length;
  console.log(`check-no-state-polling: ${result.statePolls.length} state poll(s), ${result.timers.length} timer(s), ${result.server.length} server reread(s) (${transitional} TRANSITIONAL, step 8 must remove), ${Object.keys(result.panelFetches).length} panel file(s); no new ones`);
}
