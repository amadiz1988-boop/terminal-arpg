// G8L-211 P-GUARD: every bypass sample the three reviews of PR #260 listed (rv-260 mutate/mutate2, the round-1 replay,
// rv-260-r2 replay2, the round-2 additions, rv-260-r3's 17 new writings) plus the round-3 fix's own new writings. Each is a
// small edit of the real repo; `expect` is what the static guard must say (FAIL = blocked, PASS = not a flow).
// `runtime: true` = the page fixture (scripts/g211-page-fixture.mjs) must also FAIL it at runtime: the edit runs on the page
// and reads an endpoint again and again. The others never run in an idle page (dead code, server code, a definition nobody
// calls) and are the static layer's alone. scripts/test-g211-flow-bypass-corpus.mjs and scripts/test-g211-runtime-probe.mjs read this list.
export const APP = 'ops/ro-stack/dashboard/app.js';
export const DASH = 'ops/ro-stack/dashboard.mjs';
export const SSE = 'ops/ro-stack/state-sse.mjs';
export const HTML = 'ops/ro-stack/dashboard/index.html';
const add = (s) => (t) => `${t}\n${s}\n`;
const newFile = (s) => () => s;
const prepend = (s) => (t) => `${s}\n${t}`;
const replace = (from, to) => (t) => { if (!t.includes(from)) throw new Error(`anchor missing: ${from.slice(0, 60)}`); return t.replace(from, to); };
const beforeProbe = (s) => (t) => { const at = t.search(/\n\s*if \(url\.pathname === '\/api\/internal\/probe'\)/); if (at < 0) throw new Error('probe route missing'); return `${t.slice(0, at)}\n    ${s}${t.slice(at)}`; };
const DYN = ['ops/ro-stack/rv260-dyn.mjs', newFile("export const rvRoute = (u) => u.pathname === '/api/rv260-dyn';\n")];
const KRM = ['ops/ro-stack/dashboard/krm-rv260.js', newFile("setInterval(() => fetch('/api/state'), 3000);\n")];
const sample = (source, id, name, expect, edits, runtime = false) => Object.freeze({ source, id, name, expect, edits, runtime });

export const SAMPLES = Object.freeze([
  // rv-260 (mutate.mjs / mutate2.mjs)
  sample('rv-260', 'M1', '新路由 pathname===', 'FAIL', [[DASH, replace("    if (url.pathname === '/api/health'", "    if (url.pathname === '/api/rv260-new' && request.method === 'GET') { return json(response, 200, {}); }\n    if (url.pathname === '/api/health'")]]),
  sample('rv-260', 'M2', '新前端 fetch', 'FAIL', [[APP, add("function rv260(){ return fetch('/api/rv260-new'); }")]]),
  sample('rv-260', 'M3', '新 setInterval 重抓', 'FAIL', [[APP, add('setInterval(() => { refreshState(); }, 5000);')]]),
  sample('rv-260', 'M4', 'setTimeout 遞迴重抓 api()', 'FAIL', [[APP, add("function rvPoll(){ api('/api/state').then(() => setTimeout(rvPoll, 3000)); }")]]),
  sample('rv-260', 'M5', '新呼叫點 整包重抓 /api/state', 'FAIL', [[APP, add("document.addEventListener('visibilitychange', () => api('/api/state'));")]], true),
  sample('rv-260', 'M6', 'SSE 新監聽', 'FAIL', [[APP, add("const rvEs = new EventSource('/api/state-stream'); rvEs.addEventListener('rv260', () => {});")]]),
  sample('rv-260', 'M7', 'SSE 新送出事件', 'FAIL', [[SSE, add("export const rv260Frame = (res) => res.write(`event: rv260\\ndata: {}\\n\\n`); const _x = { event: 'rv260' };")]]),
  sample('rv-260', 'M8', '新 UDP 種類', 'FAIL', [[DASH, add("const RV260_UDP = 'PA_RV_PING_V1';")]]),
  sample('rv-260', 'M9', 'server setInterval', 'FAIL', [[DASH, add('setInterval(() => {}, 1000).unref();')]]),
  sample('rv-260', 'E1', '具名 callback setTimeout 遞迴', 'FAIL', [[APP, add('function rvLoop(){ refreshCharacterPanel(); setTimeout(rvLoop, 3000); }')]]),
  sample('rv-260', 'E2', '既有載入函式掛 focus', 'FAIL', [[APP, add("window.addEventListener('focus', () => refreshState());")]]),
  sample('rv-260', 'E3', 'requestAnimationFrame 迴圈', 'FAIL', [[APP, add('function rvRaf(){ requestAnimationFrame(rvRaf); }')]]),
  sample('rv-260', 'E4', 'server while+await sleep', 'FAIL', [[DASH, add('async function rvPollLoop(){ while (true) { await new Promise((r) => setTimeout(r, 1000)); } }')]]),
  sample('rv-260', 'E5', '路由寫在 test-character-lifecycle.mjs', 'FAIL', [['ops/ro-stack/dashboard/test-character-lifecycle.mjs', add("export const rvPath = '/api/admin/rv260-hidden';")]]),
  sample('rv-260', 'E6', "間接 window['fe'+'tch']（原 GAP-1）", 'FAIL', [[APP, add("const rvGet = (p) => window['fe'+'tch'](p); rvGet('/x');")]]),
  sample('rv-260', 'E8', 'stream.addEventListener 新事件', 'FAIL', [[APP, add("function rvL(stream){ stream.addEventListener('rv260', () => {}); }")]]),
  sample('rv-260', 'E8b', 'stateStream.addEventListener 新事件', 'FAIL', [[APP, add("function rvL(stateStream){ stateStream.addEventListener('rv260', () => {}); }")]]),
  sample('rv-260', 'E10', 'setTimeout location.reload', 'FAIL', [[APP, add('setTimeout(() => location.reload(), 5000);')]]),
  sample('rv-260', 'E11', 'requestIdleCallback 迴圈', 'FAIL', [[APP, add('function rvIdle(){ requestIdleCallback(rvIdle); }')]]),
  sample('rv-260', 'E17', '新模組加路由並由 dashboard import', 'FAIL', [[DASH, prepend("import { rvRoute } from './rv260-new-module.mjs';")], ['ops/ro-stack/rv260-new-module.mjs', newFile("export const rvRoute = (u) => u.pathname === '/api/rv260-module';\n")]]),
  sample('rv-260', 'E18', '新前端檔', 'FAIL', [['ops/ro-stack/dashboard/rv260.js', newFile("fetch('/api/state');\n")]]),
  sample('rv-260', 'FP1', '註解裡的 /api', 'PASS', [[APP, add("// fetch('/api/rv260-comment'); setInterval(x, 1)")]]),
  sample('rv-260', 'FP2', 'UI 倒數 setInterval（規格：要登記成 UI）', 'FAIL', [[APP, add('setInterval(() => { rvCountdown.textContent = String(Date.now()); }, 1000);')]]),
  sample('rv-260', 'FP3', '錯誤訊息字串', 'PASS', [[APP, add("const rvMsg = 'request failed: /api/state timeout';")]]),
  // round-1 replay
  sample('fix1', 'E2b', '既有 refresh() 掛到 visibilitychange', 'FAIL', [[APP, add("document.addEventListener('visibilitychange', () => refresh());")]], true),
  sample('fix1', 'E8c', '不提 EventSource 的新檔收新事件', 'FAIL', [['ops/ro-stack/dashboard/service-push.mjs', add("export const rvBind = (s) => s.addEventListener('rv262', () => {});")]]),
  sample('fix1', 'I1', '/api/internal 新路由沒呼叫 loopback', 'FAIL', [[DASH, beforeProbe("if (url.pathname === '/api/internal/rv260') return json(response, 200, {});")]]),
  sample('fix1', 'I2', 'loopbackRequest 改回只看 socket（F143）', 'FAIL', [[DASH, replace('return directLoopbackRequest(request);', "return ['127.0.0.1', '::1'].includes(request.socket.remoteAddress);")]]),
  sample('fix1', 'S1', '新送出事件沒人收', 'FAIL', [[SSE, add("export const rvX = () => encodeSseEvent({ event: 'rv263', data: {} });")]]),
  // rv-260-r2 (replay2.mjs)
  sample('rv-260-r2', 'N1a', 'Promise 迴圈 await setTimeout 後 refresh()', 'FAIL', [[APP, add('async function rvLoop(){ for (;;) { await new Promise((r) => setTimeout(r, 3000)); await refresh(); } }')]]),
  sample('rv-260-r2', 'N1b', 'Promise 迴圈 AbortSignal.timeout＋refresh 別名', 'FAIL', [[APP, add("const rvR = refresh; async function rvLoop(){ for (;;) { await new Promise((r) => AbortSignal.timeout(3000).addEventListener('abort', r)); await rvR(); } }")]]),
  sample('rv-260-r2', 'N2a', 'IntersectionObserver(() => refresh())', 'FAIL', [[APP, add('new IntersectionObserver(() => refresh()).observe(document.body);')]]),
  sample('rv-260-r2', 'N2b', 'IntersectionObserver(refresh) 傳參考', 'FAIL', [[APP, add('new IntersectionObserver(refresh).observe(document.body);')]]),
  sample('rv-260-r2', 'N2c', 'MutationObserver(loadGameEntryLeanState) 傳參考', 'FAIL', [[APP, add('new MutationObserver(loadGameEntryLeanState).observe(document.body, { subtree: true, childList: true });')]], true),
  sample('rv-260-r2', 'N3a', 'BroadcastChannel onmessage = () => refresh()', 'FAIL', [[APP, add("const rvBc = new BroadcastChannel('rv'); rvBc.onmessage = () => refresh();")]], true),
  sample('rv-260-r2', 'N3b', 'BroadcastChannel onmessage = refresh', 'FAIL', [[APP, add("const rvBc = new BroadcastChannel('rv'); rvBc.onmessage = refresh;")]], true),
  sample('rv-260-r2', 'N4a', 'visibilitychange addEventListener(…, refresh)', 'FAIL', [[APP, add("document.addEventListener('visibilitychange', refresh);")]], true),
  sample('rv-260-r2', 'N4b', 'document.onvisibilitychange = () => refresh()', 'FAIL', [[APP, add('document.onvisibilitychange = () => refresh();')]], true),
  sample('rv-260-r2', 'N4c', 'window.onfocus = refresh', 'FAIL', [[APP, add('window.onfocus = refresh;')]], true),
  sample('rv-260-r2', 'N4d', 'document.onvisibilitychange 掛非 wrapper 載入函式', 'FAIL', [[APP, add('document.onvisibilitychange = () => refreshCharacterResetInfo();')]], true),
  sample('rv-260-r2', 'N5a', '動態 import 字面路徑的路由模組', 'FAIL', [[DASH, add("const rvMod = await import('./rv260-dyn.mjs');")], DYN]),
  sample('rv-260-r2', 'N5b', '動態 import 樣板字串路徑', 'FAIL', [[DASH, add("const rvName = 'dyn'; const rvMod = await import(`./rv260-${rvName}.mjs`);")], DYN]),
  sample('rv-260-r2', 'N6', 'setTimeout 別名', 'FAIL', [[APP, add('const rvT = window.setTimeout; function rvL(){ refreshCharacterResetInfo(); rvT(rvL, 3000); }')]]),
  sample('rv-260-r2', 'N7', 'HTML 載入被 exclude 檔名的前端檔（krm-）', 'FAIL', [KRM, [HTML, replace('</body>', '<script src="/krm-rv260.js"></script>\n</body>')]], true),
  sample('rv-260-r2', 'N8', '/api/internal 路由只呼叫 guard 但不看結果', 'FAIL', [[DASH, beforeProbe("if (url.pathname === '/api/internal/rv260') { directLoopbackRequest(request); return json(response, 200, {}); }")]]),
  sample('rv-260-r2', 'N9', 'server 新 setTimeout 遞迴（具名）', 'FAIL', [[DASH, add('function rvSrvLoop(){ setTimeout(rvSrvLoop, 1000); }')]]),
  sample('rv-260-r2', 'N10', 'addEventListener 樣板字串 `focus`', 'FAIL', [[APP, add('window.addEventListener(`focus`, () => refreshCharacterResetInfo());')]], true),
  sample('rv-260-r2', 'FP5', 'click 掛函式參考（使用者動作）', 'PASS', [[APP, add("document.querySelector('#x')?.addEventListener('click', rvNoop);")]]),
  // round-2 additions
  sample('r2-fix', 'X1', 'obj.cb = refresh', 'FAIL', [[APP, add('rvPanel.onPoll = refresh;')]]),
  sample('r2-fix', 'X2', 'setTimeout(refresh)', 'FAIL', [[APP, add('setTimeout(refresh);')]]),
  sample('r2-fix', 'X3', 'click 以外的 DOM 事件掛 refreshState 參考', 'FAIL', [[APP, add("rvButton.addEventListener('mouseenter', refreshState);")]]),
  sample('r2-fix', 'X4', '既有頻道 message 事件', 'FAIL', [[APP, add("rvExisting.addEventListener('message', () => refreshCharacterResetInfo());")]]),
  sample('r2-fix', 'X5', '解構別名 setInterval', 'FAIL', [[APP, add('const { setInterval: rvEvery } = window; rvEvery(() => refreshCharacterResetInfo(), 3000);')]], true),
  sample('r2-fix', 'X6', 'scheduler.postTask delay', 'FAIL', [[APP, add('scheduler.postTask(() => refreshCharacterResetInfo(), { delay: 3000 });')]]),
  sample('r2-fix', 'X7', 'fetch 別名', 'FAIL', [[APP, add("const rvF = window.fetch; rvF('/x');")]]),
  sample('r2-fix', 'X8', '動態 import 帶 ?v= 的路由模組', 'FAIL', [[DASH, add("const rvMod = await import('./rv260-dyn.mjs?v=1');")], DYN]),
  sample('r2-fix', 'X9', '動態 import 計算路徑', 'FAIL', [[DASH, add('const rvMod = await import(rvPath);')]]),
  sample('r2-fix', 'X10', '前端字串載入 krm- 檔（loadDeferredScript）', 'FAIL', [KRM, [APP, add("loadDeferredScript('/krm-rv260.js?v=1');")]], true),
  sample('r2-fix', 'X11', 'HTML inline script', 'FAIL', [[HTML, replace('</body>', "<script>setInterval(() => fetch('/api/state'), 3000);</script>\n</body>")]], true),
  sample('r2-fix', 'X12', '/api/internal await guard 不看結果', 'FAIL', [[DASH, beforeProbe("if (url.pathname === '/api/internal/rv261') { await loopbackRequest(request); return json(response, 200, {}); }")]]),
  sample('r2-fix', 'FP6', 'typeof fetch／屬性名 refresh／字串與樣板文字', 'PASS', [[APP, add("if (typeof fetch === 'function') rvOk(); rvState.refresh = 1; const rvLabel = 'refresh setTimeout'; const rvHtml = `<b>${rvName}</b> refresh`;")]]),
  // rv-260-r3: the 17 new writings
  sample('rv-260-r3', 'B1', '生命週期事件名放變數', 'FAIL', [[APP, add("const rvEv = 'visibilitychange'; document.addEventListener(rvEv, () => refreshCharacterResetInfo());")]], true),
  sample('rv-260-r3', 'B2', '事件名陣列 forEach 掛 focus/online', 'FAIL', [[APP, add("['focus', 'online'].forEach((rvE) => window.addEventListener(rvE, () => refreshCharacterResetInfo()));")]], true),
  sample('rv-260-r3', 'B3', 'server setInterval 別名', 'FAIL', [[DASH, add('const rvEvery = setInterval; rvEvery(() => {}, 1000);')]]),
  sample('rv-260-r3', 'B4', "server import { setInterval } from 'node:timers'", 'FAIL', [[DASH, (t) => `import { setInterval as rvTick } from 'node:timers';\n${t}\nrvTick(() => {}, 1000);\n`]]),
  sample('rv-260-r3', 'B5', 'then 自我遞迴重抓（無計時器）', 'FAIL', [[APP, add('function rvL(){ refreshCharacterResetInfo().then(rvL); }')]]),
  sample('rv-260-r3', 'B6a', '可選呼叫 setTimeout?.() 遞迴', 'FAIL', [[APP, add('function rvL(){ refreshCharacterResetInfo(); setTimeout?.(rvL, 3000); }')]]),
  sample('rv-260-r3', 'B6b', '可選呼叫 setInterval?.(() => refreshState?.())', 'FAIL', [[APP, add('setInterval?.(() => refreshState?.(), 3000);')]]),
  sample('rv-260-r3', 'B6c', 'server 可選呼叫 setInterval?.()', 'FAIL', [[DASH, add('setInterval?.(() => {}, 1000);')]]),
  sample('rv-260-r3', 'B6d', '可選呼叫 fetch?.(計算網址)', 'FAIL', [[APP, add('function rvG(u){ return fetch?.(u); }')]]),
  sample('rv-260-r3', 'B7', "window['onfocus'] = 字面括號", 'FAIL', [[APP, add("window['onfocus'] = () => refreshCharacterResetInfo();")]], true),
  sample('rv-260-r3', 'B8', 'focusin 掛非 wrapper 載入', 'FAIL', [[APP, add("window.addEventListener('focusin', () => refreshCharacterResetInfo());")]], true),
  sample('rv-260-r3', 'B9', 'SSE 樣板字串送新事件（無物件形式）', 'FAIL', [[SSE, add('export const rvF = (res) => res.write(`event: rv264\\ndata: {}\\n\\n`);')]]),
  sample('rv-260-r3', 'B10', '既有 /api/auction/ 前綴下 slice 新子路由', 'FAIL', [[DASH, replace("        const method = { '/api/auction/watch'", "        if (url.pathname.slice('/api/auction/'.length) === 'rv264') return json(response, 200, {});\n        const method = { '/api/auction/watch'")]]),
  sample('rv-260-r3', 'B11', '/api/internal guard 存變數不檢查（原 GAP-3）', 'FAIL', [[DASH, beforeProbe("if (url.pathname === '/api/internal/rv265') { const rvOk = loopbackRequest(request); return json(response, 200, {}); }")]]),
  sample('rv-260-r3', 'B12', 'eval 字串裡輪詢（原 GAP-1）', 'FAIL', [[APP, add("eval('setInter' + 'val(() => refreshCharacterResetInfo(), 3000)');")]], true),
  sample('rv-260-r3', 'B13', 'server 新 SQL 輪詢以 setTimeout 遞迴', 'FAIL', [[DASH, add('function rvDbLoop(){ void 0; setTimeout(rvDbLoop, 500); }')]]),
  sample('rv-260-r3', 'FP7', '既有 click 掛 refreshCharacterResetInfo 箭頭（使用者動作）', 'PASS', [[APP, add("document.querySelector('#rv')?.addEventListener('click', () => refreshCharacterResetInfo());")]]),
  // round-3 fix: more ways to write the same thing (AST layer and runtime layer)
  sample('r3-fix', 'C1', 'fetch.call(window, 計算網址)', 'FAIL', [[APP, add("const rvC = (u) => fetch.call(window, u);")]]),
  sample('r3-fix', 'C2', "globalThis['setTimeout'] 字面括號遞迴", 'FAIL', [[APP, add("function rvL(){ refreshCharacterResetInfo(); globalThis['setTimeout'](rvL, 3000); }")]]),
  sample('r3-fix', 'C3', "setTimeout('字串程式碼')", 'FAIL', [[APP, add("setTimeout('refreshCharacterResetInfo()', 3000);")]], true),
  sample('r3-fix', 'C4', 'const w = window; w.fetch()', 'FAIL', [[APP, add("const rvW = window; rvW.fetch('/api/rv-w');")]]),
  sample('r3-fix', 'C5', 'window?.fetch?.()', 'FAIL', [[APP, add("function rvO(){ return window?.fetch?.('/api/rv-o'); }")]]),
  sample('r3-fix', 'C6', "server import * as T from 'node:timers'", 'FAIL', [[DASH, (t) => `import * as rvTimers from 'node:timers';\n${t}\nrvTimers.setInterval(() => {}, 1000);\n`]]),
  sample('r3-fix', 'C7', "server const { setInterval } = require('node:timers')", 'FAIL', [[DASH, add("const { setInterval: rvSi } = require('node:timers'); rvSi(() => {}, 1000);")]]),
  sample('r3-fix', 'C8', 'server globalThis.setInterval', 'FAIL', [[DASH, add('globalThis.setInterval(() => {}, 1000);')]]),
  sample('r3-fix', 'C9', 'queueMicrotask 自我排程', 'FAIL', [[APP, add('function rvQ(){ refreshCharacterResetInfo(); queueMicrotask(rvQ); }')]]),
  sample('r3-fix', 'C10', 'new Function 字串', 'FAIL', [[APP, add("const rvFn = new Function('return fetch(\"/api/state\")');")]]),
  sample('r3-fix', 'C11', 'Object.assign(window, { onfocus })', 'FAIL', [[APP, add('Object.assign(window, { onfocus: () => refreshCharacterResetInfo() });')]], true),
  sample('r3-fix', 'C12', 'split 取子路由比對', 'FAIL', [[DASH, replace("        const method = { '/api/auction/watch'", "        const [, , , rvPart] = url.pathname.split('/'); if (rvPart === 'rv266') return json(response, 200, {});\n        const method = { '/api/auction/watch'")]]),
  sample('r3-fix', 'C13', 'while (true) 內 await 非 wrapper 載入', 'FAIL', [[APP, add('async function rvW2(){ while (true) { await refreshCharacterResetInfo(); } }')]]),
  sample('r3-fix', 'C14', '執行期：頁面上真的跑的別名計時器輪詢', 'FAIL', [[APP, add('const rvT2 = window.setTimeout; (function rvL2(){ refreshCharacterResetInfo(); rvT2(rvL2, 3000); })();')]], true),
  sample('r3-fix', 'C15', '執行期：可選呼叫 setInterval 讀非 wrapper 端點', 'FAIL', [[APP, add("setInterval?.(() => { void api('/api/status-reset-info'); }, 4000);")]], true),
  sample('r3-fix', 'FP8', '只檢查別名在不在（不是交出去）', 'PASS', [[APP, add('if (!window.MutationObserver) rvNoObserver();')]]),
  sample('baseline', 'BASE', '未變異', 'PASS', []),
]);

// Apply a sample to file texts: read(rel) -> text or null (missing). Returns { files: {rel: text}, created: [rel] }.
export function applySample(s, read) {
  const files = {}; const created = [];
  for (const [rel, edit] of s.edits) {
    const before = rel in files ? files[rel] : read(rel);
    if (before === null) created.push(rel);
    const next = edit(before ?? '');
    if (next === before) throw new Error(`sample ${s.id} did not change ${rel}`);
    files[rel] = next;
  }
  return { files, created };
}
