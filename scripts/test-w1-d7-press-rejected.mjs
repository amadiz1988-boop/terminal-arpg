// PR-W1 fix2：世界樹待機仍滿時，玩家按彩虹橋去掛機圖 → Native（fix3）在 world_map_teleport 入口拒絕，reason＝D7 三碼之一。
// Web 只做「碼→中文」：拒絕時畫面回到可再按（按鈕恢復）、提示是白話中文、不外露英文碼；過場影片只在 Native 推送 stage:'travel' 後才會開始（W-HUNT-a，裁定 2；202 不播），
// 推送的 REJECTED 一到就停（Web 不自己判斷規則，也不等 Native）。跑的是 app.js 真的 submit 處理函式（掛機地圖那一支）、
// 真的 waitForWorldMapAuthority、真的指令匯流排（state-delta）與真的過場狀態機（world-map-teleport-presentation）。
// 變異測試用 W1_D7_DASH 指到被改過的 dashboard 目錄副本。
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { NATIVE_CAPACITY_BLOCK } from './lib/w1-d7-native-reasons.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const DASH = process.env.W1_D7_DASH ? resolve(process.env.W1_D7_DASH) : join(root, 'ops/ro-stack/dashboard');
const read = (file) => readFileSync(join(DASH, file), 'utf8').replaceAll('\r\n', '\n');
const { ReasonText } = await import(pathToFileURL(join(DASH, 'reason-text.generated.mjs')).href); // 單一生成表
const { createWorldMapTeleportPresentation } = await import(pathToFileURL(join(DASH, 'world-map-teleport-presentation.mjs')).href);
const teleport = await import(pathToFileURL(join(DASH, 'teleport-reason-messages.mjs')).href);
const app = playerPageSource().replaceAll('\r\n', '\n');
const seam = (start, end, from = 0) => {
  const a = app.indexOf(start, from), b = app.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `production seam: ${start}`);
  return app.slice(a, b);
};
const CHAR = 7, MAP = 'prt_fild08';
const turn = () => new Promise((resolveTurn) => setImmediate(resolveTurn));

// 掛機地圖的確認按鈕處理函式（selectWorldMap 的 apply → submit.onclick），原樣取出
const selectStart = app.indexOf('async function selectWorldMap(');
assert.ok(selectStart > 0);
const applyAt = app.indexOf('apply.onclick = () => {', selectStart);
const submitHandler = seam('submit.onclick = async () => {', '    submit.focus();', applyAt);

function page(order) {
  const context = vm.createContext({ setTimeout, clearTimeout, AbortController, console, crypto: { randomUUID: () => 'press-1' } });
  context.globalThis = context;
  loadDashboardCore({files: ['state-delta', 'state-delta-view', 'command-tracking', 'state-delta-commands'], autoRequires: false, context: context});
  assert.deepEqual({ ...context.ReasonText.scope('standby') }, { ...ReasonText.scope('standby') }, 'module 與頁面使用同一生成表');
  const media = { play: 0, stop: 0, fallback: 0 }, notices = [], apiCalls = [];
  const nodes = new Map();
  const $ = (key) => nodes.get(key) ?? (nodes.set(key, { textContent: '', classList: { add() {}, remove() {}, contains: () => false }, dataset: {} }), nodes.get(key));
  const presentation = createWorldMapTeleportPresentation({
    onStage: () => {}, onComplete: () => {}, onFailure: () => {}, pauseBgm() {}, resumeBgm() {},
    stopPresentation: () => { media.stop++; },
    showFallback: () => { media.fallback++; },
    playPresentation: () => { media.play++; return new Promise(() => {}); },
  });
  let respond;
  const api = (_url, options) => {
    const body = JSON.parse(options.body);
    apiCalls.push(body);
    const row = { commandId: body.commandId, charId: CHAR, status: 'QUEUED', action: 'world_map_teleport' };
    // order 'accepted-first'：202 先回來；order 'rejected-first'：推送的拒絕先到，202 之後才被處理
    return new Promise((resolveApi) => { respond = () => resolveApi({ command: row, mapId: body.mapId }); });
  };
  const submit = { textContent: '', disabled: false, onclick: null, focus() {} };
  const apply = { disabled: false };
  const confirm = { classList: { add() {}, remove() {} } };
  Object.assign(context, {
    $, api, presentation, worldMapTravelPresentation: presentation, worldMapTravelLifetime: new AbortController(),
    lastState: { character: { charId: CHAR }, derived: { map: 'g8l_hub', runtimePhase: 'RECOVERY_BLOCKED' } },
    appCommandScope: () => ({ signal: new AbortController().signal, isCurrent: () => true }),
    showWorldMapNotice: (text) => notices.push(text), closeWorldMap() {}, renderWorldMapNodes() {},
    farmMapAvailabilityData: null, farmMapAvailabilityLoadedAt: 0, pushedStateWaiters: new Set(),
    submit, apply, confirm, mapId: MAP, map: { name: '測試掛機圖' },
    teleportReasonMessage: teleport.teleportReasonMessage, teleportCodeMessage: teleport.teleportCodeMessage,
  });
  vm.runInContext(`${seam('function pushedPlayerView()', 'function showWorldMapArrival(')}
${seam('const farmTargetRouteBlockerMessages = {', 'function renderWorldMapNodes(')}
${seam('function deliverAppCommand(', 'function settleNoopAppCommand(')}
${seam('function rejectAppCommand(', 'async function waitAppCommandAcrossPages(')}
${submitHandler}
globalThis.__submit = submit;`, context);
  const reject = (code) => context.StateDelta.commands.deliver({ command: { commandId: 'press-1', charId: CHAR, status: 'REJECTED', action: 'world_map_teleport', reasonCode: code } });
  return { context, media, notices, apiCalls, submit, apply, presentation, respond: () => respond(), reject, order };
}

async function press(code, order) {
  const p = page(order);
  p.presentation.open();
  const pressed = p.submit.onclick();
  await turn();
  if (order === 'rejected-first') { p.reject(code); await turn(); p.respond(); } else { p.respond(); await turn(); p.reject(code); }
  await pressed;
  await turn();
  return p;
}

// 玩家整理完背包／倉庫後，不必關掉世界地圖就能再按一次：確認鍵的處理函式（進入條件＝畫面在可再按狀態）會再送一次請求
async function pressAgain(p) {
  const before = p.apiCalls.length;
  p.submit.onclick();
  await turn();
  assert.equal(p.apiCalls.length, before + 1, '拒絕之後同一個畫面可以再按一次（不用關掉再開）');
}

for (const [code, text] of Object.entries(NATIVE_CAPACITY_BLOCK)) {
  test(`${code}：推送的拒絕比 202 先到 → 不播過場、提示白話、按鈕恢復、畫面回到可再按`, async () => {
    const p = await press(code, 'rejected-first');
    assert.equal(p.media.play, 0, '過場影片沒有開始');
    assert.deepEqual(p.notices, [text]);
    assert.equal(p.submit.disabled, false, '確認鍵恢復');
    assert.equal(p.apply.disabled, false, '設定鍵恢復');
    assert.equal(p.presentation.state, 'MAP_PORTAL_OPEN', '回到可以再按的狀態');
    await pressAgain(p);
    assert.ok(!/[A-Z]{2,}_[A-Z_]+/.test(p.notices[0]));
  });
  // W-HUNT-a（中控裁定 2）：過場只認 Native 推送的 stage:'travel'，202 不播；拒絕的收尾照舊（stop 冪等，可能被呼叫一次）。
  test(`${code}：202 先到、之後才推送拒絕 → 影片不開始；提示白話、按鈕恢復、不卡在等待抵達`, async () => {
    const p = await press(code, 'accepted-first');
    assert.equal(p.media.play, 0, '202 不是過場訊號');
    assert.ok(p.media.stop <= 1, '收尾最多停一次');
    assert.equal(p.media.fallback, 0);
    assert.deepEqual(p.notices, [text]);
    assert.equal(p.submit.disabled, false);
    assert.equal(p.apply.disabled, false);
    assert.equal(p.presentation.isTransitionActive(), false, '不再算傳送進行中（不鎖畫面）');
    assert.equal(p.presentation.state, 'MAP_PORTAL_OPEN', '回到可以再按的狀態');
    await pressAgain(p);
  });
}

test('未知碼被拒：同樣停影片、按鈕恢復，提示是通用中文、不外露英文碼', async () => {
  for (const order of ['rejected-first', 'accepted-first']) {
    const p = await press('INVENTORY_FULL_FUTURE_CODE', order);
    assert.equal(p.notices.length, 1);
    assert.ok(/[一-鿿]/.test(p.notices[0]) && !/[A-Z]{2,}_[A-Z_]+/.test(p.notices[0]), p.notices[0]);
    assert.equal(p.submit.disabled, false);
    assert.equal(p.apply.disabled, false);
    assert.equal(p.presentation.state, 'MAP_PORTAL_OPEN');
  }
});

test('拒絕到的時候世界地圖已經被玩家關掉（等待中關閉）：不把畫面狀態改成可再按，之後重新開啟仍然正常', async () => {
  const p = page('accepted-first');
  p.context.$('#worldMapOverlay').classList.contains = () => true; // 已隱藏
  p.presentation.open();
  const pressed = p.submit.onclick();
  await turn(); p.respond(); await turn(); p.reject('STORAGE_FULL'); await pressed; await turn();
  assert.equal(p.presentation.state, 'IDLE');
  assert.equal(p.presentation.open(), true, '重新開啟地圖時 open() 仍可用');
});

test('接線：前往掛機地圖與前往城鎮兩個 catch 都走同一個收尾（沒有各自半套）', () => {
  assert.equal(app.split('settleWorldMapPressFailure(error);').length - 1, 2);
  assert.ok(!/if \(!worldMapTravelPresentation\.failed\(error\)\)\s*worldMapTravelPresentation\.preflightRejected\(\);\s*(confirm\.classList\.add\('hidden'\);\s*)?showWorldMapNotice/.test(app));
});
