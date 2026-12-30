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
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { PLAYER_PAGE_FILES } from './lib/player-page-source.mjs';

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
  "interval::ops/ro-stack/dashboard/idle-splash.js::var iv=setInterval(function(){var n=performance.now(),t=n-t0,pv=step(n),busy=!!pv&&!pv.done,s=pv?pv.loaded+\"/\"+pv.total+\"/\"+pv.sized:\"\";if(s!==sig||d.readyState",
  // R7e（11/05）：本機 bitmap 回收、不讀狀態、不發請求；原廠 MapRenderer.js:375-376 每幀觸發 MemoryManager.js:111-155 的 10 秒節流掃表／idle 分批回收；保留 rAF 外計時器以守 M52 每幀工作量上限。
  "interval::ops/ro-stack/dashboard/appearance-raw-loader.mjs::if(autoCollect){timer=setInterval(()=>scheduleCollect(),10000);timer.unref?.();}",
  "interval::ops/ro-stack/dashboard/npc-voice-player.mjs::run.timer = win.setInterval(() => this.#watch(run), 100);", // G8L-291 NPC 說話那幾秒看本機聲音時鐘有沒有走，不讀遊戲狀態、不發請求，說完就停
  "interval::ops/ro-stack/dashboard/app.js::worldMapCooldownTimer = setInterval(() => void tick(), 1000);",
  "interval::ops/ro-stack/dashboard/app.js::farmWaitTimer = setInterval(tick, 1000);", // 傳送冷卻的倒數字，只算本機時鐘、不讀任何東西，最長 60 秒就停
  "timeout-poll::ops/ro-stack/dashboard/app.js::audioSaveTimer = setTimeout(() => {",
  "timeout-poll::ops/ro-stack/dashboard/app.js::petSettingsSaveTimer = setTimeout(() => {",
  "interval::ops/ro-stack/dashboard/player-minimap.js::minimapFreshnessTimer = setInterval(renderMinimapFreshness, 250);",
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
  "timeout-poll::ops/ro-stack/dashboard/player-audio.js::musicRetryTimer = setTimeout(() => { // a new map clears it (setMusicContext)",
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
  // G8L-211 M2: 4 of app.js's literals moved verbatim to player-telemetry.js (66 = 62 + 4).
  // G8L-211 M5: 1 moved verbatim to player-ranking.js (62 = 61 + 1).
  // G8L-211 M8: 1 moved verbatim into chat-channels.js (61 = 60 + 1).
  // G8L-211 M10: 1 moved verbatim to player-character.js (60 = 59 + 1).
  // G8L-211 M12: 1 moved verbatim to player-map-info.js (59 = 58 + 1).
  // G8L-211 M14: 4 moved verbatim to player-account.js (58 = 54 + 4).
  "ops/ro-stack/dashboard/app.js": 54,
  "ops/ro-stack/dashboard/chat-channels.js": 1,
  "ops/ro-stack/dashboard/player-character.js": 1,
  "ops/ro-stack/dashboard/player-map-info.js": 1,
  "ops/ro-stack/dashboard/player-account.js": 4,
  "ops/ro-stack/dashboard/player-ranking.js": 1,
  "ops/ro-stack/dashboard/player-telemetry.js": 4,
  "ops/ro-stack/dashboard/auction-client.mjs": 5,
  "ops/ro-stack/dashboard/auction-shell.mjs": 3,
  "ops/ro-stack/dashboard/card-synthesis-session.mjs": 3,
  "ops/ro-stack/dashboard/chat-emotes.mjs": 1,
  // G8L-211 聊天室 P1：POST /api/social 指令（開房／加入／離開／房內發言，使用者動作），不是狀態讀取、沒有計時器。
  "ops/ro-stack/dashboard/chat-room.mjs": 1,
  "ops/ro-stack/dashboard/config-editor.js": 2,
  // +1 G8L-211 等服務頁：按下轉蛋那一次，先抓第一頁的靜態素材（/api/gacha/assets/ 的三份清單與海報），不是狀態讀取、沒有計時器。
  "ops/ro-stack/dashboard/gacha-shell.mjs": 2,
  // 世界樹首頁（12/24）：轉蛋、拍賣場卡片小圖的私有素材路徑（img src），不是狀態讀取、沒有計時器。
  "ops/ro-stack/dashboard/service-rotation.mjs": 1,
  "ops/ro-stack/dashboard/job-change-session.mjs": 3,
  // 上鎖星號：玩家按一次送一次 POST /api/item-action（和 app.js 使用／穿脫同一支），不讀狀態、沒有計時器。
  "ops/ro-stack/dashboard/item-lock.mjs": 1,
  "ops/ro-stack/dashboard/kafra-ui.mjs": 3,
  // 隨身倉庫／商店：開窗或交易送一次指令；收到伺服器「有新內容」的通知才讀一次 GET /api/portable（商人換分類再讀一次）。沒有計時器重讀。
  "ops/ro-stack/dashboard/portable-session.mjs": 6,
  // +1 G8L-211 #537 眾神殿：貢獻鈕的代幣圖 img src（靜態素材，同 top-bar.css 那張），不是狀態讀取、沒有計時器。
  "ops/ro-stack/dashboard/lobby-stage.mjs": 1,
  // #760 奧丁之眼全開的延遲 ms：照原廠 NetworkManager.js:639-644 每 10 秒 CZ_REQUEST_TIME 量往返，改用 0 DB 的 GET /api/probe；
  // 只在全開且頁面看得見時、同時一個在途；不讀玩家狀態（probe URL 字面值 2 處：Resource Timing 比對＋送出）。
  "ops/ro-stack/dashboard/log-ping.js": 2,
  "ops/ro-stack/dashboard/login-register.mjs": 2,
  "ops/ro-stack/dashboard/merchant-ui.mjs": 5,
  // 免登入手機測試頁：使用者按「開始」量完送一筆結果（POST 既有的觀測入口），不讀狀態、沒有計時器。
  "ops/ro-stack/dashboard/phone-lab.mjs": 1,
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
  // +1 G8L-211 PK-W3: POST /api/web-presence when the page is hidden / shown (F018, the main page's same POST): a write that keeps
  // the stream open instead of closing and reopening it; never a read, never on a timer.
  "ops/ro-stack/dashboard/service-push.mjs": 2,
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
// G8L-211 M1-M14: app.js's declarations move verbatim into player-*.js (scripts/lib/player-page-source.mjs); they keep app.js's patterns.
const PLAYER_PAGE_PATHS = PLAYER_PAGE_FILES.map((name) => `ops/ro-stack/dashboard/${name}`);
export function findRemovedReads(text, file) {
  const found = [];
  const patterns = (file.endsWith('/app.js') && !file.includes('/poc/')) || PLAYER_PAGE_PATHS.includes(file)
    ? [/\/api\/live-position\b/, /\b(?:pollEvents|pollSocial|pollLivePosition|fillInventoryMetadata)\s*\(/, /\b(?:positionTimer|eventTimer|socialTimer|webActivityHeartbeatTimer)\s*=/, /webExperienceTelemetryFlushTimer\s*=\s*setTimeout/, /\/api\/combat-snapshot\b/, /\bstatCommandReconcileAt\b/,
      // G8L-211 PK-W1: arrival / foreground-resume / diary reads that the push already covers
      /showWorldMapArrival\([^)]*\);\s*void refresh\(/, /latencyTrace:\s*resumeTrace\b/, /\brefreshPersistentLife\b/]
    : SERVER_SCAN_FILES.includes(file) ? [/\brevalidateSessions\s*\(/, /\bcheckSessions\s*[:=(]/, /if\s*\(legacyChanged\)/, /\bSAFETY_NET_OFF_MS\b|\bfullTries\b|\bfullRetryMax\b/,
      /\bsettingsProvider\b/, // G8L-211 PK-W5: the broker never re-reads the rollout file (config-reload applies it)
      /\b(?:runWakeRead|loadStateSsePayload|wakeReread|recompute)\b/] // G8L-211 PK-W4: no /api/state read on a result wake or drain
    : file.endsWith('/command-result-push.mjs') ? [/\b(?:wakeCharacter|wakeAll|recentIds)\b/] // PK-W4 W-S-10: no command SELECT on a wake
    : file.endsWith('/dashboard.mjs') ? [/startBackgroundInterval\s*\(.*(?:reconcile|restore)/, /while\s*\(Date\.now\(\)\s*<\s*deadline\)/, /\basync function reconcileNoviceOnboarding\b/, /\/api\/combat-snapshot\b/,
      /\breadAuctionEntry\b/, // G8L-211 PK-W2: GET /api/auction retired (F151)
      /\b(?:runWakeRead|loadStateSsePayload)\b/, /\bcommandResultPush\.wake\s*\(/] // G8L-211 PK-W4
    : file.endsWith('/gacha-shell.mjs') ? [/^\s+entry = await readEntry\(\)/m]
    : [];
  for (const pattern of patterns) if (pattern.test(text)) found.push(`removed-read::${file}::${pattern}`);
  if (LIVE_EXPORT_SCAN_FILES.includes(file) && LIVE_EXPORT_READ.test(withoutFunctions(text, LIVE_EXPORT_READERS)))
    found.push(`removed-read::${file}::${LIVE_EXPORT_READ}`);
  return found;
}

// G8L-211 PK-N5 (N-05): the Web reads no persistent_agent_live_* table; live values come from the push mirror and, since PK-N5 1b,
// the snapshot Native pushes when a service window opens (kafra and gacha too since PK-N5 1c). These readers remain only as that
// snapshot's fallback (an old Native, lost, stale) until PK-N5 2, plus W-S-01's fingerprint (D1); any other FROM/JOIN of a
// live table in these files is red.
export const LIVE_EXPORT_READ = /\b(?:FROM|JOIN)\s+`?persistent_agent_live_/; // SQL keywords are upper case here; prose "from" is not a read
// PK-N5 1c #11: the admin unload / reload and quarantine-recovery transports take resident / revision from the push (adminLive).
export const LIVE_EXPORT_SCAN_FILES = Object.freeze(['ops/ro-stack/dashboard.mjs',
  'ops/ro-stack/admin-fixture-routes.mjs', 'ops/ro-stack/admin-roster.mjs', 'ops/ro-stack/player-preferences.mjs', 'ops/ro-stack/player-stats-read.mjs', 'ops/ro-stack/dashboard-read-routes.mjs',
  'ops/ro-stack/social-chat.mjs',
  'ops/ro-stack/dashboard/admin-character-lifecycle.mjs', 'ops/ro-stack/dashboard/admin-quarantine-recovery.mjs']);
export const LIVE_EXPORT_READERS = Object.freeze(['readPersistentAgentLiveStatusRow', 'readServerAgentReadModel',
  'readMerchantSnapshot', 'readKafraSnapshot', 'readStateSseFingerprints']);
// Drops each named top-level function (from "function <name>(" to the first line that is exactly "}").
export function withoutFunctions(text, names) {
  let out = String(text).replaceAll('\r\n', '\n');
  for (const name of names) {
    const start = out.search(new RegExp(`^(?:export )?(?:async )?function ${name}\\(`, 'm'));
    if (start < 0) continue;
    const end = out.indexOf('\n}\n', start);
    out = out.slice(0, start) + (end < 0 ? '' : out.slice(end + 3));
  }
  return out;
}

export function scanAll(root) {
  const timers = [];
  for (const scanRoot of SCAN_ROOTS)
    for (const path of walk(join(root, scanRoot))) timers.push(...findTimerPolls(readFileSync(path, 'utf8'), relative(root, path).replace(/\\/g, '/')));
  const server = [];
  for (const file of SERVER_SCAN_FILES) server.push(...findServerRereads(readFileSync(join(root, file), 'utf8'), file));
  const removed = [];
  for (const file of new Set([...PLAYER_PAGE_PATHS, 'ops/ro-stack/dashboard.mjs', 'ops/ro-stack/dashboard/gacha-shell.mjs', 'ops/ro-stack/command-result-push.mjs', ...SERVER_SCAN_FILES, ...LIVE_EXPORT_SCAN_FILES]))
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

// ---- (5) G8L-211 poll-audit 12/16: Web server + long-running ops/ro-stack code (not only state-sse*.mjs) ----
// Every timer, alias of a timer, endless loop, fs watch, and "now - lastRead < ttlMs" reread in server code is listed; a new one is red
// until it is fixed or gets an entry with a class and reason. ①② entries must name their package and an until no later than POLL_DEADLINE.
export const POLL_DEADLINE = '2027-01-15';
// Server scope = what the production server process loads: SERVER_ENTRY and every relative import it reaches (same idea as
// check-flow-registry's reach()). One-shot CLI/ops tools (deploy, krm, backups) are not loaded by it, so they stay ⑥ by construction.
export const SERVER_ENTRY = 'ops/ro-stack/dashboard.mjs';
const SERVER_TIMER_CALL = /\b(setInterval|setTimeout|setImmediate)\s*\(/g;
// A timer handed out as a value (`setTimer = setTimeout`, `root.setInterval?.bind(root)`): log-ping hid a 10 s interval this way.
export const TIMER_ALIAS = /\b(?:setInterval|setTimeout|setImmediate)\b(?!\s*\()/g;
export const ENDLESS_LOOP = /\bwhile\s*\(\s*(?:true|1)\s*\)|\bfor\s*\(\s*;\s*;\s*\)/g;
export const FS_WATCH = /\b(?:fs|fsp|promises)\.(?:watch|watchFile)\s*\(|\bwatchFile\s*\(/g;
// "now - lastAt < someMs" / ">= someMs": a cache that re-asks after a TTL is a poll driven by traffic instead of a timer.
export const TTL_REREAD = /\b(?:now|Date\.now|this\.clock|clock|this\.now)\s*\(?\)?\s*-\s*[\w.]+\s*(?:<|>=)\s*[\w.]*(?:Ms|TTL|Ttl)\b/g;
const stripJsComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
export function findServerPolls(rawText, file) {
  const text = stripJsComments(rawText), found = [];
  for (const m of text.matchAll(SERVER_TIMER_CALL)) found.push(`srv-timer::${file}::${entryText(text, m.index)}`);
  for (const m of text.matchAll(TIMER_ALIAS)) found.push(`timer-alias::${file}::${entryText(text, m.index)}`);
  for (const m of text.matchAll(ENDLESS_LOOP)) found.push(`srv-loop::${file}::${entryText(text, m.index)}`);
  for (const m of text.matchAll(FS_WATCH)) found.push(`fs-watch::${file}::${entryText(text, m.index)}`);
  for (const m of text.matchAll(TTL_REREAD)) found.push(`ttl-reread::${file}::${entryText(text, m.index)}`);
  return found;
}
// import x from './a', import './a', import('./a'), export { x } from './a', export * from './a'
const IMPORT_SPEC = /\b(?:import|export)\s*(?:[\w*{}\s,$]+from\s*)?\(?\s*['"](\.{1,2}\/[^'"?]+)/g;
export function reachServer(root, entry = SERVER_ENTRY) {
  const seen = new Set(), queue = [entry];
  while (queue.length) {
    const rel = queue.shift();
    if (seen.has(rel)) continue;
    let text; try { text = readFileSync(join(root, rel), 'utf8'); } catch { continue; }
    seen.add(rel);
    for (const m of stripJsComments(text).matchAll(IMPORT_SPEC)) {
      const next = join(rel, '..', m[1]).replace(/\\/g, '/');
      if (/\.(?:js|mjs|cjs)$/.test(next) && !isExcluded(next)) queue.push(next);
    }
  }
  return [...seen].sort();
}
export function scanServer(root) {
  const server = reachServer(root), found = [];
  for (const rel of server) found.push(...findServerPolls(readFileSync(join(root, rel), 'utf8'), rel));
  // Client files the server does not load: timer calls are section (2); only an aliased timer would slip past it.
  const loaded = new Set(server);
  for (const scanRoot of SCAN_ROOTS)
    for (const path of walk(join(root, scanRoot))) {
      const rel = relative(root, path).replace(/\\/g, '/');
      if (loaded.has(rel) || /\/(?:archive|vendor)\//.test(rel)) continue;
      const text = stripJsComments(readFileSync(path, 'utf8'));
      for (const m of text.matchAll(TIMER_ALIAS)) found.push(`timer-alias::${rel}::${entryText(text, m.index)}`);
    }
  return found;
}

// ---- (6) Native (ghost-island-rathena at NATIVE_REPO, the snapshot CI already exports for check-flow-registry) ----
// rAthena's own timers are ⑤ by construction: a site counts as upstream when the same file::callback exists that many times in the
// verified upstream snapshot commit (the repo's root commit). Everything the project added must be in NATIVE_ALLOWLIST.
export const NATIVE_UPSTREAM_COMMIT = 'be09a2bba2f053632bc076e6a9d46b99218f226a';
const stripCComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/\/\/[^\n]*/g, '');
export function splitArgs(body) { // body = "( a, f(b, c), d )" -> ['a', 'f(b, c)', 'd']
  const args = []; let depth = 0, cur = '';
  for (const ch of body.slice(1, -1)) {
    if ('([{'.includes(ch)) depth += 1; else if (')]}'.includes(ch)) depth -= 1;
    if (ch === ',' && depth === 0) { args.push(cur.trim()); cur = ''; } else cur += ch;
  }
  return [...args, cur.trim()];
}
// Shared timer setters of persistent_agent_sched.cpp (name -> which argument is the callback): the site that counts is each CALLER with the
// callback it hands over; only the setter's own add_timer(<its TimerFunc parameter>) is skipped. A new setter is not here, so it stays red.
export const NATIVE_TIMER_SETTERS = Object.freeze({ rearm: 1, arm_deadline: 0 });
function setterBodies(text) { // [start, end, parameter] of each setter's definition
  return [...text.matchAll(/\bvoid\s+(\w+)\s*\(([^()]*\bTimerFunc\s+(\w+)[^()]*)\)\s*\{/g)].filter((m) => Object.hasOwn(NATIVE_TIMER_SETTERS, m[1])).map((m) => {
    let end = m.index + m[0].length;
    for (let depth = 1; depth > 0 && end < text.length; end += 1) depth += text[end] === '{' ? 1 : text[end] === '}' ? -1 : 0;
    return [m.index, end, m[3]];
  });
}
export function findNativePolls(rawText, file) {
  const text = stripCComments(rawText), found = [];
  if (/\.(?:c|cc|cpp|h|hpp|inc)$/.test(file)) {
    const setters = setterBodies(text);
    for (const m of text.matchAll(/\badd_timer(?:_interval)?\s*\(/g)) {
      if (/\b(?:int|void|TIMER_FUNC)\s+$/.test(text.slice(Math.max(0, m.index - 12), m.index))) continue; // the declaration in timer.cpp/hpp
      const cb = splitArgs(callBody(text, m.index + m[0].length - 1))[1] ?? '?';
      if (setters.some(([from, to, param]) => m.index > from && m.index < to && cb === param)) continue; // counted at its callers, below
      found.push(`native-timer::${file}::${cb.replace(/\s+/g, ' ')}`);
    }
    for (const m of text.matchAll(/\b(rearm|arm_deadline)\s*\(/g)) {
      if (/\bvoid\s+$/.test(text.slice(Math.max(0, m.index - 12), m.index))) continue; // its own declaration or definition
      const args = splitArgs(callBody(text, m.index + m[0].length - 1));
      if (args.length > 1) found.push(`native-timer::${file}::${args[NATIVE_TIMER_SETTERS[m[1]]].replace(/\s+/g, ' ')}`); // rearm(Subsystem) = row.tick
    }
    for (const m of text.matchAll(/\bstd::this_thread::sleep_for\s*\(|\b(?:Sleep|usleep|nanosleep)\s*\(/g)) found.push(`native-sleep::${file}::${entryText(text, m.index)}`);
  }
  if (file.endsWith('.sql')) for (const m of text.matchAll(/\bCREATE\s+(?:DEFINER\s*=\s*\S+\s+)?EVENT\b/gi)) found.push(`native-sql-event::${file}::${entryText(text, m.index)}`);
  return found;
}
const git = (repo, args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: 256 << 20 });
const NATIVE_FILES = (name) => /^(?:src\/(?:map|char|login|common|custom)\/.*\.(?:cpp|hpp|inc|h)|sql-files\/.*\.sql)$/.test(name) && !/\/3rdparty\//.test(name);
export function scanNative(repo, ref = 'HEAD') {
  // git grep -l narrows thousands of files to the few that can match (exit 1 = no match).
  const at = (rev) => { try { return git(repo, ['grep', '-l', '-I', '-i', '-E', 'add_timer|rearm *\\(|arm_deadline *\\(|sleep_for|Sleep *\\(|usleep|nanosleep|CREATE.*EVENT', rev, '--', 'src', 'sql-files'])
    .split('\n').map((line) => line.slice(rev.length + 1)).filter(NATIVE_FILES); } catch (error) { if (error.status === 1) return []; throw error; } };
  const read = (rev, name) => git(repo, ['show', `${rev}:${name}`]);
  const collect = (rev) => at(rev).flatMap((name) => { const t = read(rev, name); return /add_timer|rearm|arm_deadline|sleep|EVENT/i.test(t) ? findNativePolls(t, name) : []; });
  return check(collect(ref), collect(NATIVE_UPSTREAM_COMMIT)); // multiset difference = what the project added
}

// Allowlists for (5)/(6). Object form so each entry carries its class; ①② must name a package and end by POLL_DEADLINE.
// The seed lists live in no-polling-allowlist.mjs (generated once from AUDIT.md, then edited by hand: ①② entries may only be removed; a ③～⑥ entry may be added with a reason).
export function checkClassified(found, allowlist, today = new Date().toISOString().slice(0, 10)) {
  const problems = [], counts = new Map();
  for (const entry of allowlist) {
    if (!/^[①②③④⑤⑥]$/.test(entry.cls ?? '') || !entry.reason) problems.push(`allow-invalid::${entry.key}::needs cls ①～⑥ and reason`);
    // keep: a user ruling that keeps a ① for good (only the 10/16 safety net); it can never be added later (pin-added).
    if (/[①②]/.test(entry.cls ?? '') && !entry.keep && (!entry.pkg || !entry.until || entry.until > POLL_DEADLINE)) problems.push(`allow-invalid::${entry.key}::①② need pkg and until <= ${POLL_DEADLINE}`);
    if (entry.ahead && (!/^[③④⑤⑥]$/.test(entry.cls ?? '') || !entry.key.startsWith('native-'))) problems.push(`allow-invalid::${entry.key}::ahead is only for a ③～⑥ Native entry`);
    if (entry.until && entry.until < today) problems.push(`allow-expired::${entry.key}::until ${entry.until} (${entry.pkg ?? 'no pkg'})`);
    counts.set(entry.key, (counts.get(entry.key) ?? 0) + (entry.n ?? 1));
  }
  const left = new Map(counts);
  for (const key of found) { const n = left.get(key) ?? 0; if (n > 0) left.set(key, n - 1); else problems.push(`new-poll::${key}`); }
  // ahead: a ③～⑥ Native timer whose Native PR is newer than this repo's pin (manifest nativeSha); drop the mark with the pin bump.
  const ahead = new Set(allowlist.filter((e) => e.ahead).map((e) => e.key));
  for (const [key, n] of left) if (n > 0 && !ahead.has(key)) problems.push(`allow-stale::${key}::${n} allowed but not found (fixed? delete the entry)`);
  return problems;
}
// Pin against origin/main: a key may not be added, n may not grow, until may not move later (the 7 deferred gaps never move again).
export function compareAllowlists(base, head) {
  const byKey = new Map(base.map((e) => [e.key, e])), problems = [];
  for (const e of head) {
    const b = byKey.get(e.key);
    const legit = /^[③④⑤⑥]$/.test(e.cls ?? '') && !!e.reason; // a one-shot timeout, animation, vendor or ops timer: reviewed by its reason
    if (!b) { if (!legit || e.keep) problems.push(`pin-added::${e.key}`); }
    else if ((e.n ?? 1) > (b.n ?? 1) && !(legit && e.cls === b.cls)) problems.push(`pin-widened::${e.key}::n ${b.n ?? 1} -> ${e.n}`);
    // A ①② whose timer stays after the fix (e.g. the notify tick keeps its outbound flush) may drop to ③④⑥ only with fixedBy = its pkg.
    else if (/[①②]/.test(b.cls ?? '') && !b.keep && !/[①②]/.test(e.cls ?? '')) { if (e.fixedBy !== b.pkg) problems.push(`pin-reclassified::${e.key}::${b.cls} -> ${e.cls} needs fixedBy "${b.pkg}"`); }
    else if ((e.until ?? '') > (b.until ?? '') || (b.until && !e.until)) problems.push(`pin-postponed::${e.key}::${b.until} -> ${e.until ?? 'none'}`);
    if (e.keep && !b?.keep) problems.push(`pin-keep-added::${e.key}`);
  }
  return problems;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const argOf = (flag) => { const i = process.argv.indexOf(flag); return i > 0 ? process.argv[i + 1] : null; };
  const root = argOf('--root') ?? fileURLToPath(new URL('..', import.meta.url));
  if (process.argv.includes('--print-server')) { console.log(scanServer(root).join('\n')); process.exit(0); }
  if (process.argv.includes('--print-native')) { console.log(scanNative(argOf('--native') ?? process.env.NATIVE_REPO, process.env.NATIVE_REF ?? 'HEAD').join('\n')); process.exit(0); }
  const allow = await import(pathToFileURL(argOf('--allowlist') ?? join(root, 'scripts/no-polling-allowlist.mjs')).href);
  const nativeRepo = argOf('--native') ?? process.env.NATIVE_REPO;
  const extra = [...checkClassified(scanServer(root), allow.SERVER_POLL_ALLOWLIST)];
  if (nativeRepo) extra.push(...checkClassified(scanNative(nativeRepo, process.env.NATIVE_REF ?? 'HEAD'), allow.NATIVE_POLL_ALLOWLIST));
  else if (process.env.CI) extra.push('native-missing::NATIVE_REPO is not set in CI (the Native snapshot step must run first); not skipping');
  else console.warn('WARN check-no-state-polling: NATIVE_REPO not set, Native section skipped (CI sets it)');
  const basePath = argOf('--base-allowlist');
  if (basePath) {
    const base = await import(pathToFileURL(basePath).href);
    extra.push(...compareAllowlists(base.SERVER_POLL_ALLOWLIST, allow.SERVER_POLL_ALLOWLIST), ...compareAllowlists(base.NATIVE_POLL_ALLOWLIST, allow.NATIVE_POLL_ALLOWLIST));
  }
  if (extra.length) { console.error('NEW_POLLING (server/Native): use the push registry (統推) or remove; allowlists may only shrink:'); for (const e of extra) console.error(`  ${e}`); process.exitCode = 1; }
  const result = scanAll(root);
  const print = { '--print': result.statePolls, '--print-timers': result.timers, '--print-server': result.server };
  for (const [flag, lines] of Object.entries(print)) if (process.argv.includes(flag)) { console.log(lines.join('\n')); process.exit(0); }
  if (process.argv.includes('--print-panels')) { console.log(JSON.stringify(result.panelFetches, null, 2)); process.exit(0); }
  const unexpected = checkAll(result);
  if (process.argv.includes('--json')) {
    const all = [...extra, ...unexpected]; // the (5)/(6) problems too: --json is the debug-tool entry (debug-tool-registry.json)
    console.log(JSON.stringify({result: all.length ? 'FAIL' : 'PASS', firstBrokenLayer: all.length ? 'WEB_SOURCE' : null,
      unexpectedCount: all.length, unexpected: all.slice(0, 30),
      timerSites: result.timers.length, serverSites: result.server.length, panelFiles: Object.keys(result.panelFetches).length}));
    process.exit(all.length ? 1 : 0);
  }
  if (unexpected.length) {
    console.error('NEW_STATE_POLLING: timer-driven refresh / per-viewer reread / panel fetch outside the allowlist (use the SSE stream, or justify and add to the allowlist):');
    for (const entry of unexpected) console.error(`  ${entry}`);
    process.exit(1);
  }
  const count = (kind) => result.server.filter((line) => line.startsWith(kind)).length;
  console.log(`check-no-state-polling: ${result.statePolls.filter((line) => !ALLOWLIST.includes(line)).length} state poll(s) of the player state, ${count('server-transitional::')} TRANSITIONAL, ${count('server-periodic-reread::') + count('server-reread::')} periodic server reread(s), ${result.timers.length} timer(s), ${Object.keys(result.panelFetches).length} panel file(s); none of the removed paths is back`);
}
