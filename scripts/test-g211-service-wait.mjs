#!/usr/bin/env node
// G8L-211（使用者 12/29 17:30，南門08 掛機、奧丁開著按轉蛋，抵達後又等了 8 秒）：去世界樹開服務頁，等的只能是「抵達」和「服務頁自己的檔」，
// 不等會被服務頁蓋住的 3D 世界樹。回世界樹那張卡照舊等（test-g211-odin-logo-prime.mjs）。真的模組、假的網路與畫面，沒有瀏覽器。
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {runInNewContext} from 'node:vm';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import {playerPageSource} from './lib/player-page-source.mjs';
import {test, before, beforeEach, afterEach, after} from 'node:test';

const CHAR = 150075, D = '../ops/ro-stack/dashboard/';
const turns = async (n = 12) => { for (let i = 0; i < n; i += 1) await new Promise(r => { setTimeout(r, 2); }); };
const memory = () => { const m = new Map(); return {getItem: k => m.get(k) ?? null, setItem: (k, v) => { m.set(k, String(v)); }, removeItem: k => m.delete(k)}; };
const seen = new Set(), nodes = new Map(); // seen: over the whole file (a program is imported once)
const log = Object.assign([], {push(line) { seen.add(line); return Array.prototype.push.call(this, line); }});
let arrivals, toasts, gachaDuty, panelClosed, click, treeLoading, treeWaits, opened, disposed, replies, hooks, bus;

function element(tag = 'div') {
  const names = new Set(), on = new Map();
  return {tag, hidden: false, dataset: {}, style: {}, firstChild: {textContent: ''}, classList: {add: n => names.add(n), remove: n => names.delete(n), contains: n => names.has(n)},
    append(child) { if (child?.rel === 'stylesheet') { log.push(`css ${child.href}`); child.onload?.(); } }, after() {}, setAttribute() {}, removeAttribute() {}, querySelector: () => note,
    addEventListener(type, fn) { on.set(type, fn); if (this === button && type === 'click') click = fn; }, remove() {}, matches: () => false};
}
const note = {textContent: '頭中時裝'}, button = element('button');

before(async () => {
  nodes.set('[data-world-tree-service="gacha"]', button); nodes.set('#auction', element());
  globalThis.document = {hidden: false, body: element('body'), querySelector: s => nodes.get(s) ?? null, querySelectorAll: () => [], createElement: element, addEventListener() {}};
  globalThis.window = globalThis; globalThis.addEventListener ??= () => {}; globalThis.removeEventListener ??= () => {};
  Object.defineProperty(globalThis, 'sessionStorage', {value: memory(), configurable: true, writable: true});
  Object.defineProperty(globalThis, 'localStorage', {value: memory(), configurable: true, writable: true});
  globalThis.MutationObserver = class { constructor(fn) { this.fn = fn; } observe(node) { panelClosed = () => { node.classList.remove('active'); this.fn(); }; } };
  globalThis.getServiceEntryIdentity = () => CHAR;
  loadDashboardCore({files: ['state-delta'], autoRequires: false, context: globalThis});
  bus = globalThis.StateDelta.commands;
  globalThis.fetch = async (url, init = {}) => {
    const path = String(url); log.push(`${init.method ?? 'GET'} ${path}`);
    const body = replies[path] ? await replies[path](init) : {};
    return new Response(JSON.stringify(body), {status: 200, headers: {'content-type': 'application/json'}});
  };
  globalThis.serviceWait = {log, open: (query, arrival) => { opened.push(query); arrivals.push(arrival); }, close: () => { disposed += 1; }};
  // Only the gacha page itself is a stand-in: when it is imported and mounted is what these tests are about.
  hooks = registerHooks({load: (url, context, next) => (/\/poc\/gacha-v1\/app\.js/.test(url) ? {format: 'module', shortCircuit: true, source: `const w = globalThis.serviceWait; w.log.push('program');
    export const mountGacha = (host, options) => { w.log.push('mount'); w.open(options.query, options.arrival); return {dispose() { w.close(); }}; };`} : next(url, context))});
  globalThis.Image = class { set src(url) { log.push(`image ${url}`); queueMicrotask(() => { if (posterHeld) posterHeld = () => this.onload?.(); else this.onload?.(); }); } };
  ({gachaDuty} = await import(D + 'service-rotation.mjs'));
  await import(D + 'gacha-shell.mjs');
});
after(() => hooks.deregister());
beforeEach(() => {
  log.length = 0; opened = []; arrivals = []; toasts = []; globalThis.StateDelta.toast = text => { toasts.push(text); }; disposed = 0; treeLoading = true; treeWaits = 0;
  posterHeld = null; treeAfter = null;
  globalThis.roWorldTreeAhead = async after => { treeAfter = after; await after; log.push('tree'); };
  globalThis.roWorldTreeReady = async () => { treeWaits += 1; while (treeLoading) await new Promise(r => { setTimeout(r, 5); }); };
  bus.observe(CHAR, 'full', {map: 'prt_fild08', mode: 'AUTO_FARM', rev: 7});
  replies = {'/api/gacha/assets/gods/manifest-r2.json': () => ({machines: [1, 2, 3, 4, 5, 6, 7].map(n => ({poster: `god-${n}.jpg`}))}), '/api/gacha': () => ({onHub: false}), [`/api/ro/agents/${CHAR}/controller`]: () => ({liveStatus: {fresh: true, map: 'prt_fild08'}, agentMode: 'AUTO_FARM'}),
    '/api/world-map-teleport': init => ({command: {commandId: JSON.parse(init.body).commandId, charId: CHAR, action: 'world_map_teleport', status: 'QUEUED'}})};
});
const arrive = () => bus.observe(CHAR, 'delta', {map: 'g8l_hub', mode: 'PERSISTENT_IDLE', rev: 9});
// A test that failed half way must not leave its trip (busy card, held lock) to the next one.
afterEach(async () => { treeLoading = false; arrive(); await new Promise(r => { setTimeout(r, 30); }); });
let posterHeld = null, treeAfter = null;
const requests = () => log.filter(line => /^(GET|POST) /.test(line) && !line.includes('/assets/'));

test('按下去就先抓服務頁：程式、樣式、第一頁的檔都在抵達之前', async () => {
  const pressed = click(); await turns();
  const files = ['manifest-r2.json', 'pools.json'].map(f => `/api/gacha/assets/gods/${f}`).concat('/api/gacha/assets/exchange/manifest.json');
  assert.deepEqual(log.filter(line => /assets.*json$/.test(line)).toSorted(), files.map(f => `GET ${f}`).toSorted(), '還沒抵達，第一頁的檔已經在抓，各一次');
  assert.ok(seen.has('program') && seen.has('css /poc/gacha-v1/styles.css'), '程式、樣式也是');
  assert.deepEqual(log.filter(line => line.startsWith('image')), [`image /api/gacha/assets/gods/${gachaDuty.peek().id}.jpg`], '海報是待會開的那一位');
  // 和頁面自己要的同一份清單：那邊改了檔名，這裡就紅。
  const page = readFileSync(new URL(D + 'poc/gacha-v1/app.js', import.meta.url), 'utf8');
  assert.ok(page.includes("Promise.all([SRC.gods + 'pools.json', SRC.gods + 'manifest-r2.json', SRC.exchange + 'manifest.json']"));
  arrive(); await turns(); treeLoading = false; await pressed;
});
test('抵達就開轉蛋：3D 世界樹還在載（模擬慢 5 秒以上）也不等它', async () => {
  const pressed = click(); await turns();
  assert.deepEqual(opened, [], '還沒抵達：不開');
  arrive(); await turns();
  assert.equal(opened.length, 1, '抵達：服務頁立刻開');
  assert.equal(treeWaits, 0, '不為被蓋住的 3D 世界樹停');
  assert.match(String(arrivals[0]), /^[0-9a-f-]{36}$/, '告訴轉蛋頁：剛抵達，第一份資料還在路上');
  assert.deepEqual(toasts, [], '服務頁已經開了：不再跳「已回到世界樹」蓋住它的說明');
  treeLoading = false; await pressed;
  assert.ok(log.includes('tree'), '世界樹照樣在背景先載');
});
test('轉蛋自己的檔優先：都到了，3D 世界樹才在背景開始載', async () => {
  posterHeld = true;
  const pressed = click(); await turns();
  assert.ok(treeAfter instanceof Promise); assert.equal(log.includes('tree'), false, '海報還在下載：3D 先不搶');
  posterHeld(); await turns(); assert.equal(log.includes('tree'), true, '到了：3D 開始');
  arrive(); await turns(); assert.equal(opened.length, 1); treeLoading = false; await pressed;
});
test('推送已經說角色在別張地圖：點下去第一個請求就是傳送，不先問兩趟', async () => {
  const pressed = click(); await turns();
  assert.deepEqual(requests(), ['POST /api/world-map-teleport']);
  arrive(); await turns(); treeLoading = false; await pressed;
});
test('推送還沒有地圖（剛開頁、斷線）：照舊先問伺服器', async () => {
  bus.observe(CHAR, 'gone');
  const pressed = click(); await turns();
  assert.deepEqual(requests(), ['GET /api/gacha', `GET /api/ro/agents/${CHAR}/controller`, 'POST /api/world-map-teleport']);
  arrive(); await turns(); treeLoading = false; await pressed;
});
test('已在世界樹：不傳送、不抓第二份，問一次就開', async () => {
  arrive(); replies['/api/gacha'] = () => ({onHub: true});
  await click();
  assert.deepEqual(requests(), ['GET /api/gacha']); assert.equal(opened.length, 1); assert.equal(treeWaits, 0);
});
test('回世界樹那張卡照舊：遮罩等 3D 世界樹載完', async () => {
  const {worldTreeReturn} = await import(D + 'world-tree-return.mjs?v=g197-v5');
  let done = false; const running = worldTreeReturn.run(CHAR).then(r => { done = true; return r; }); await turns();
  assert.ok(!treeAfter, '沒有服務頁：3D 馬上載'); arrive(); await turns(); assert.equal(done, false); assert.equal(treeWaits, 1);
  treeLoading = false; assert.equal((await running).status, 'ARRIVED'); assert.deepEqual(toasts, ['已回到世界樹']);
});
test('世界樹還沒載好就關掉轉蛋：收得乾淨，奧丁還在自己的載入畫面（不是黑的、不是半張地圖）', async () => {
  const pressed = click(); await turns(); arrive(); await turns();
  assert.equal(opened.length, 1); assert.equal(treeLoading, true);
  const before = disposed; panelClosed(); assert.equal(disposed, before + 1, '關掉：轉蛋收掉');
  const app = playerPageSource().replaceAll('\r\n', '\n'), rule = /sceneWait: (\(\) => .*),\n/.exec(app)[1];
  const wait = waiting => runInNewContext(`(${rule})()`, {odinSightWanted: true, odinRblLoad: {}, odinSightLink: {}, odinRblStage: {waiting: () => waiting}});
  assert.equal(wait(true), true, '還在載：載入畫面留著'); assert.equal(wait(false), false, '畫好第一格才放開');
  treeLoading = false; await pressed;
});
test('傳送失敗：不開服務頁，先抓的檔不影響下一次', async () => {
  replies['/api/world-map-teleport'] = init => ({command: {commandId: JSON.parse(init.body).commandId, charId: CHAR, action: 'world_map_teleport', status: 'REJECTED', reasonCode: 'WORLD_MAP_BUSY'}});
  await click(); assert.equal(opened.length, 0); assert.equal(button.disabled ?? false, false);
});
