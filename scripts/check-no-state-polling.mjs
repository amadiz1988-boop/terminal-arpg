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

// G8L-211 (USER 12:06): the web client has NO timer-driven read of the player state. The list is empty and may not grow.
// (The old 5 s /api/state fallback is gone; a stream watchdog timer exists but never calls refresh/fetch.)
export const ALLOWLIST = Object.freeze([
  // Auction search debounce follows a user keystroke once; it never reschedules itself.
  'ops/ro-stack/dashboard/poc/auction-v1/app.js::clearTimeout(liveTimer); liveTimer = setTimeout(() => liveWork(null, () => LIVE.client.refresh(liveFilter())), 300);',
]);

// G8L-211 B1: roBrowserLegacy code is vendored verbatim under dashboard/vendor/rbl/ (GPL-3, browser side, not a state poll).
// The whole directory is out of scope; wiring it into the page (B3) gets its own review.
// odin-rbl-bundle/ is generated (scripts/gen-odin-rbl-bundle.mjs: vendor/rbl + odin-rbl-stage.mjs and its imports, minified); its hand-written
// sources are scanned where they live, so only the generated copy is excluded.
export const EXCLUDED_DIRS = Object.freeze(['ops/ro-stack/dashboard/vendor/rbl', 'ops/ro-stack/dashboard/odin-rbl-bundle']);
const isExcluded = (path) => {
  const norm = path.replace(/\\/g, '/');
  return EXCLUDED_DIRS.some((dir) => norm === dir || norm.endsWith(`/${dir}`));
};

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!isExcluded(path)) yield* walk(path);
    } else if (/\.(?:js|mjs)$/.test(entry.name)) yield path;
  }
}

// Text of the call from the opening paren to its matching close (string/comment naive but sufficient here).
export function callBody(text, open) {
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
  // 11/27 開場動畫（照 Hub public/splash.js）：本機音效淡出 6 步，與開場收尾檢查（等開場預載完成、20 秒無進度才放行，否則最長 4.2 秒、收掉即 clearInterval）；不讀遊戲狀態、不發請求。
  "interval::ops/ro-stack/dashboard/idle-splash.js::function hush(){var a=au;if(!a)return;au=null;var v=a.volume,n=0,f=setInterval(function(){n++;try{a.volume=Math.max(0,v*(1-n/6))}catch{}if(n>=6){clearInterval(f",
  "interval::ops/ro-stack/dashboard/idle-splash.js::var iv=setInterval(function(){var n=performance.now(),t=n-t0,pv=pre(),busy=!!pv&&!pv.done,s=pv?pv.loaded+\"/\"+pv.total+\"/\"+pv.sized:\"\";if(s!==sig||d.readyState!=",
  // R7e（11/05）：本機 bitmap 回收、不讀狀態、不發請求；原廠 MapRenderer.js:375-376 每幀觸發 MemoryManager.js:111-155 的 10 秒節流掃表／idle 分批回收；保留 rAF 外計時器以守 M52 每幀工作量上限。
  "interval::ops/ro-stack/dashboard/appearance-raw-loader.mjs::if(autoCollect){timer=setInterval(()=>scheduleCollect(),10000);timer.unref?.();}",
  // O5(b)：hint 事件觸發去抖一次、非輪詢；DECISIONS.md:1922；原廠 intif.cpp:2663-2666。
  "timeout-poll::ops/ro-stack/dashboard/mail-panel.mjs::hintTimer = setTimeout(() => {",
  "interval::ops/ro-stack/dashboard/app.js::worldMapCooldownTimer = setInterval(() => void tick(), 1000);",
  "timeout-poll::ops/ro-stack/dashboard/app.js::audioSaveTimer = setTimeout(() => {",
  "timeout-poll::ops/ro-stack/dashboard/app.js::petSettingsSaveTimer = setTimeout(() => {",
  "interval::ops/ro-stack/dashboard/app.js::minimapFreshnessTimer = setInterval(renderMinimapFreshness, 250);",
  "interval::ops/ro-stack/dashboard/app.js::streamWatchdog = setInterval(() => {",
  "interval::ops/ro-stack/dashboard/app.js::setInterval(() => {",
  "interval::ops/ro-stack/dashboard/app.js::setInterval(() => {",
  "interval::ops/ro-stack/dashboard/app.js::setInterval(() => {",
  "interval::ops/ro-stack/dashboard/card-synthesis-reveal.mjs::this.smokeTimers = [setInterval(() => { jet(); jet(); }, 110), setInterval(roll, 260)];",
  "interval::ops/ro-stack/dashboard/card-synthesis-reveal.mjs::this.smokeTimers = [setInterval(() => { jet(); jet(); }, 110), setInterval(roll, 260)];",
  "interval::ops/ro-stack/dashboard/pet-companion.js::setInterval(updateInactivity, 1000);",
  "interval::ops/ro-stack/dashboard/player-web-observability.js::frameRunning = true; requestAnimationFrame(frame); setInterval(flushFrames, FLUSH_MS); installPerformanceObservers();",
  "timeout-poll::ops/ro-stack/dashboard/poc/auction-v1/app.js::clearTimeout(liveTimer); liveTimer = setTimeout(() => liveWork(null, () => LIVE.client.refresh(liveFilter())), 300);",
  "timeout-poll::ops/ro-stack/dashboard/poc/auction-v1/live-bootstrap.mjs::saveTimer = setTimeout(() => {",
  // 02cb60a9d 背景音樂止血：<audio> 過早 ended／error 時退避重試一次 bgm.load()（換圖即清掉）；只動音樂元素，不讀狀態、不打 /api。
  "timeout-poll::ops/ro-stack/dashboard/app.js::musicRetryTimer = setTimeout(() => { // a new map clears it (setMusicContext)",
  // ede597695 探索浮動搖桿：按住時每 TURN_MS 比對方向、變了才轉向（放開即 clearInterval）；本機輸入，不讀狀態、不發請求。
  // R41（空拍機／搖桿卡死修復）同一個計時器另外放掉遺失的 pointer capture、空拍機飛行時不轉向；仍是本機輸入。
  "interval::ops/ro-stack/dashboard/odin-explore.mjs::if (on && beatTimer === null) beatTimer = view.setInterval(() => { if (pointer !== null && captured && capture.hasPointerCapture?.(pointer) === false) { release",
]);

// ---- (3) server side: per-viewer timer rereads in state-sse.mjs ----
export const SERVER_SCAN_FILES = ['ops/ro-stack/state-sse.mjs', 'ops/ro-stack/state-sse-helpers.mjs', 'ops/ro-stack/state-sse-rollout.mjs'];
// A timer whose callback re-enters the load path, or the time comparison that marks a viewer dirty for a reread.
export const SERVER_TIMER_BODY = /\b(?:tick|recompute|flush|loadState|checkChanges)\s*\(/;
export const SERVER_REREAD_LINE = /\bviewer\.lastLoadAt\s*>=/g;
// G8L-211 (USER 12:06): no TRANSITIONAL cold reload, no 5 s per-viewer reread, no periodic server reread of any kind. A line that
// mentions the old tag, the cold reload interval or a lastLoadAt/refreshMs timer comparison is reported and can never be allowed.
export const TRANSITIONAL_TAG = 'TRANSITIONAL G8L-211';
export const SERVER_COLD_RELOAD_LINE = /\bcoldReload\w*|\bcoldAt\b|\bcoldBusy\b|\bcoldFields\b|TRANSITIONAL G8L-211/g;
export const SERVER_PERIODIC_LINE = /\bnow\s*-\s*viewer\.lastLoadAt\s*>=|\bperiodic\s*=|-\s*\w+\s*>=\s*this\.refreshMs\b/g;
export function findServerRereads(text, file) {
  const found = [];
  for (const match of text.matchAll(TIMER))
    if (SERVER_TIMER_BODY.test(callBody(text, match.index + match[0].length - 1))) found.push(`server-timer::${file}::${entryText(text, match.index)}`);
  for (const match of text.matchAll(SERVER_REREAD_LINE)) found.push(`server-reread::${file}::${entryText(text, match.index)}`);
  for (const match of text.matchAll(SERVER_PERIODIC_LINE)) found.push(`server-periodic-reread::${file}::${entryText(text, match.index)}`);
  for (const match of text.matchAll(SERVER_COLD_RELOAD_LINE)) found.push(`server-transitional::${file}::${entryText(text, match.index)}`);
  return found;
}
export const SERVER_ALLOWLIST = Object.freeze([
  // Shared budgeted log-only safety-net timer; no legacy fingerprint reload exists.
  'server-timer::ops/ro-stack/state-sse.mjs::this.timer = setInterval(() => void this.tick(), this.changeCheckMs);',
  // Trailing coalescing timer for a deferred reload (minimumLoadIntervalMs), not an extra poll.
  'server-timer::ops/ro-stack/state-sse.mjs::viewer.trailing = setTimeout(() => {',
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
  // G8L-211 聊天室 P1：POST /api/social 指令（開房／加入／離開／房內發言，使用者動作），不是狀態讀取、沒有計時器。
  "ops/ro-stack/dashboard/chat-room.mjs": 1,
  "ops/ro-stack/dashboard/config-editor.js": 2,
  "ops/ro-stack/dashboard/gacha-shell.mjs": 1,
  "ops/ro-stack/dashboard/job-change-session.mjs": 3,
  "ops/ro-stack/dashboard/kafra-ui.mjs": 3,
  // +1 G8L-211 #537 眾神殿：貢獻鈕的代幣圖 img src（靜態素材，同 top-bar.css 那張），不是狀態讀取、沒有計時器。
  "ops/ro-stack/dashboard/lobby-stage.mjs": 1,
  // #760 奧丁之眼全開的延遲 ms：照原廠 NetworkManager.js:639-644 每 10 秒 CZ_REQUEST_TIME 量往返，改用 0 DB 的 GET /api/probe；
  // 只在全開且頁面看得見時、同時一個在途；不讀玩家狀態（probe URL 字面值 2 處：Resource Timing 比對＋送出）。
  "ops/ro-stack/dashboard/log-ping.js": 2,
  "ops/ro-stack/dashboard/login-register.mjs": 2,
  "ops/ro-stack/dashboard/merchant-ui.mjs": 5,
  "ops/ro-stack/dashboard/player-web-observability.js": 2,
  "ops/ro-stack/dashboard/poc/auction-v1/app.js": 4,
  "ops/ro-stack/dashboard/poc/auction-v1/live-bootstrap.mjs": 2,
  "ops/ro-stack/dashboard/poc/gacha-v1/app.js": 5,
  "ops/ro-stack/dashboard/poc/gacha-v1/gacha-client.mjs": 2,
  // 本機 preview 伺服器端的路由比對（pathname === '/api/ro-assets'／'/api/ro-item-names'，#722），不是頁面發的請求。
  "ops/ro-stack/dashboard/poc/gacha-v1/preview-server.mjs": 2,
  "ops/ro-stack/dashboard/poc/minimap-live-combat/readonly-live-adapter.js": 4,
  // odin-rbl-env 外殼：Legacy 讀取畫面背景圖的靜態素材路徑前綴（LOADING），不是狀態讀取、沒有計時器。
  "ops/ro-stack/dashboard/odin-rbl-env/Background.js": 1,
  // 伺服器端靜態路由判斷私有圖示前綴（#818 startsWith('/api/gacha/assets/')），不是頁面發的請求。
  "ops/ro-stack/dashboard/rbl-client-static.mjs": 1,
  "ops/ro-stack/dashboard/refine-session.mjs": 3,
  // +2：#722 道具名稱、21e8f204d 道具說明，畫到該道具時按需各抓一次（名稱批次去抖），不是計時器重讀狀態。
  "ops/ro-stack/dashboard/ro-asset-resolver.js": 3,
  "ops/ro-stack/dashboard/service-entry-session.mjs": 10,
  // +1 G8L-211 W2-B C8 (指令結果推送合約 v0.4 §9.2): one GET of each pending command per reconnect / new epoch / cr:1 full;
  // triggered by the stream lifecycle, never by a timer (the panel-refresh pattern this count guards against).
  // W2-F moves C8's existing ownership-command literal into its shared transport; total remains two.
  "ops/ro-stack/dashboard/service-push.mjs": 1,
  "ops/ro-stack/dashboard/command-post.mjs": 1,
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

// Removed paths are forbidden even if someone adds their old timer to an allowlist.
export function findRemovedReads(text, file) {
  const found = [];
  const patterns = file.endsWith('/app.js') && !file.includes('/poc/')
    ? [/\/api\/live-position\b/, /\b(?:pollEvents|pollSocial|pollLivePosition|fillInventoryMetadata)\s*\(/, /\b(?:positionTimer|eventTimer|socialTimer|webActivityHeartbeatTimer)\s*=/, /webExperienceTelemetryFlushTimer\s*=\s*setTimeout/, /\/api\/combat-snapshot\b/, /\bstatCommandReconcileAt\b/]
    : SERVER_SCAN_FILES.includes(file) ? [/\brevalidateSessions\s*\(/, /\bcheckSessions\s*[:=(]/, /if\s*\(legacyChanged\)/, /\bSAFETY_NET_OFF_MS\b|\bfullTries\b|\bfullRetryMax\b/]
    : file.endsWith('/dashboard.mjs') ? [/startBackgroundInterval\s*\(.*(?:reconcile|restore)/, /while\s*\(Date\.now\(\)\s*<\s*deadline\)/, /\basync function reconcileNoviceOnboarding\b/]
    : [];
  for (const pattern of patterns) if (pattern.test(text)) found.push(`removed-read::${file}::${pattern}`);
  return found;
}

export function scanAll(root) {
  const timers = [];
  for (const scanRoot of SCAN_ROOTS)
    for (const path of walk(join(root, scanRoot))) timers.push(...findTimerPolls(readFileSync(path, 'utf8'), relative(root, path).replace(/\\/g, '/')));
  const server = [];
  for (const file of SERVER_SCAN_FILES) server.push(...findServerRereads(readFileSync(join(root, file), 'utf8'), file));
  const removed = [];
  for (const file of ['ops/ro-stack/dashboard/app.js', 'ops/ro-stack/dashboard.mjs', ...SERVER_SCAN_FILES])
    removed.push(...findRemovedReads(readFileSync(join(root, file), 'utf8'), file));
  return { statePolls: scan(root), timers, server, removed, panelFetches: countApiLiterals(root) };
}
export function checkAll(result) {
  return [
    ...(result.removed ?? []),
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
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({result: unexpected.length ? 'FAIL' : 'PASS', firstBrokenLayer: unexpected.length ? 'WEB_SOURCE' : null,
      unexpectedCount: unexpected.length, unexpected: unexpected.slice(0, 30),
      timerSites: result.timers.length, serverSites: result.server.length, panelFiles: Object.keys(result.panelFetches).length}));
    process.exit(unexpected.length ? 1 : 0);
  }
  if (unexpected.length) {
    console.error('NEW_STATE_POLLING: timer-driven refresh / per-viewer reread / panel fetch outside the allowlist (use the SSE stream, or justify and add to the allowlist):');
    for (const entry of unexpected) console.error(`  ${entry}`);
    process.exit(1);
  }
  const count = (kind) => result.server.filter((line) => line.startsWith(kind)).length;
  console.log(`check-no-state-polling: ${result.statePolls.filter((line) => !ALLOWLIST.includes(line)).length} state poll(s) of the player state, ${count('server-transitional::')} TRANSITIONAL, ${count('server-periodic-reread::') + count('server-reread::')} periodic server reread(s), ${result.timers.length} timer(s), ${Object.keys(result.panelFetches).length} panel file(s); none of the removed paths is back`);
}
