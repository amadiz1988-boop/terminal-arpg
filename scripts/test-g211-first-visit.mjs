// G8L-211 讀取優化 ⑥（新玩家第一次的兩個等待）：(a) 地圖舞台程式（749 kB 壓縮）進 logo 預載清單，進度條照實算位元組；
// (b) 服務影片（用到才看的）標成 late：logo 不等、不算進度，頁面可操作（logo 收掉、那輪抓完）後在閒置時一支一支抓；海姆達爾影片也等 operable。
// 假 fetch 用真 ReadableStream；變異都在記憶體改 opening-preload.mjs 原始碼。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { playerPageSource } from './lib/player-page-source.mjs';

const DASH = path.resolve(import.meta.dirname, '../ops/ro-stack/dashboard');
const PRELOAD = fs.readFileSync(path.join(DASH, 'opening-preload.mjs'), 'utf8').replaceAll('\r\n', '\n');
const APP = playerPageSource().replaceAll('\r\n', '\n');
const load = source => import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
const swap = (source, from, to) => { assert.equal(source.split(from).length, 2, `mutation anchor: ${from}`); return source.replace(from, () => to); };
const red = name => error => { console.log(`mutant ${name} red: ${String(error.message).split('\n')[0].slice(0, 140)}`); return error instanceof assert.AssertionError; };
const drain = async () => { for (let i = 0; i < 30; i++) await new Promise(resolve => setImmediate(resolve)); };
const fakeNet = size => { const gets = []; return { gets, fetch: async (url, init = {}) => { if ((init.method ?? 'GET') === 'GET') gets.push(url); return new Response(new Uint8Array(size(url)), { status: 200 }); } }; };

// 規則一（真檔）：清單裡的兩個位元組數＝檔案實際大小（串流數的是解壓後位元組；壓縮回應沒有 Content-Length，HEAD 量不到）。
async function sizeRules({ STAGE_FILES, stageMedia }) {
  // 背景檔的網址帶內容雜湊，和舞台檔自己要的同一個（預載才會命中快取，也不會拿到上一版：test-g211-worker-loads.mjs）
  const worker = /ThreadEventHandler\.js\?v=[0-9a-f]{16}/.exec(fs.readFileSync(path.join(DASH, 'odin-rbl-bundle/odin-rbl-stage.js'), 'utf8'))?.[0], files = ['odin-rbl-bundle/odin-rbl-stage.js', `odin-rbl-bundle/${worker}`], again = '重產：node scripts/gen-odin-rbl-bundle.mjs --write（連 STAGE_FILES 一起換）';
  assert.deepEqual(STAGE_FILES.map(([file]) => file), files, again);
  for (const [file, bytes] of STAGE_FILES) assert.equal(fs.statSync(path.join(DASH, file.split('?')[0])).size, bytes, `${file} ${again}`);
  assert.deepEqual(stageMedia().map(item => item.url), files.map(file => `/${file}`));
  assert.ok(APP.includes("import('./odin-rbl-bundle/odin-rbl-stage.js')"), 'app.js 仍從同一個網址載舞台（預載才會命中快取）');
}
void test('舞台檔清單的位元組數等於 odin-rbl-bundle 真檔大小', () => load(PRELOAD).then(sizeRules));

const RBL = '/ro/client/rbl/';
const MAP_LIST = { schema: 'odin-rbl-prefetch/2', files: [['data/a.rsw', 1000]] };
const mapFetch = async url => (url === `${RBL}prefetch/m.json` ? new Response(JSON.stringify(MAP_LIST), { status: 200 }) : new Response(null, { status: 404 }));

async function listRules({ openingPreloadList, pageList }) {
  const stage = async () => [{ url: '/s.js', bytes: 30 }, { url: '/w.js', bytes: 5 }];
  const lobby = async () => ['/m/film.mp4', '/m/poster.jpg', '/m/cut.png'];
  const services = async () => ['/s/merchant.jpg', '/s/merchant.mp4'];
  const base = { map: 'm', lobby, services, bake: null, fetch: mapFetch };
  const parts = items => items.map(item => [item.url, item.part]);
  // 已登入：舞台排在大廳之前（第一次開眼要它，比大廳影片急）
  assert.deepEqual(parts(await openingPreloadList({ ...base, stage })).slice(0, 3), [['/s.js', 'stage'], ['/w.js', 'stage'], ['/m/film.mp4', 'lobby']]);
  // 沒給 stage（預設）：清單和以前一樣
  assert.equal((await openingPreloadList(base)).some(item => item.part === 'stage'), false);
  // 沒登入（大廳列不出來）：不列舞台（沒有人會開眼）
  assert.equal((await openingPreloadList({ ...base, lobby: async () => { throw new Error('401'); }, stage })).some(item => item.part === 'stage'), false);
  // 舞台列不出來：其餘照列
  assert.equal((await openingPreloadList({ ...base, stage: async () => { throw new Error('x'); } })).length, 6);
  // 頁面用的清單：服務影片、大廳影片 → late；海報、剪影、服務圖不動；舞台在最前
  const page = await pageList({ ...base, stage });
  assert.deepEqual(parts(page), [['/s.js', 'stage'], ['/w.js', 'stage'], ['/m/film.mp4', 'lobby'], ['/m/poster.jpg', 'lobby'], ['/m/cut.png', 'lobby'], [`${RBL}data/a.rsw`, 'map'], ['/s/merchant.jpg', 'late'], ['/s/merchant.mp4', 'late']]);
}
void test('清單：舞台在前、只有登入者有；頁面清單把服務影片標 late、大廳影片不標', () => load(PRELOAD).then(listRules));

const items = [{ url: '/stage.js', bytes: 30, part: 'stage' }, { url: '/m/poster.jpg', bytes: 10, part: 'lobby' }, { url: '/a.rsw', bytes: 20, part: 'map' }, { url: '/f1.mp4', bytes: 7, part: 'late' }, { url: '/f2.mp4', bytes: 9, part: 'late' }];
const lister = async () => items.map(item => ({ ...item }));
const sizes = url => items.find(item => item.url === url)?.bytes ?? 1;

async function lateRules({ createOpeningPreload }) {
  // logo 播放中：舞台、海報、地圖照抓並算進進度；late 不抓、不算
  let splash = true; const idles = [], net = fakeNet(sizes);
  const pre = createOpeningPreload({ fetch: net.fetch, list: lister, now: () => splash, idle: fn => idles.push(fn), saveData: () => false, loaded: () => Promise.resolve() });
  pre.map('m'); await drain();
  assert.deepEqual(net.gets.toSorted(), ['/a.rsw', '/m/poster.jpg', '/stage.js'], 'logo 那輪：舞台＋海報＋地圖，沒有 late');
  assert.deepEqual(pre.progress(), { loaded: 60, total: 60, sized: true, done: true }, '進度＝舞台 30＋海報 10＋地圖 20（真實位元組），late 不在內');
  // 那輪抓完但 logo 還在：late 還不抓
  await new Promise(resolve => setTimeout(resolve, 700)); await drain();
  assert.deepEqual(net.gets.length, 3, 'logo 還在：late 不抓');
  // logo 收掉：下一個閒置時刻才開始，一支一支
  splash = false; await new Promise(resolve => setTimeout(resolve, 700)); await drain();
  assert.equal(idles.length, 1, 'logo 收掉＋那輪抓完之後才排一個閒置時刻');
  assert.equal(net.gets.length, 3, '閒置時刻還沒到：不抓');
  idles.shift()(); await drain();
  assert.deepEqual(net.gets.slice(3), ['/f1.mp4', '/f2.mp4'], '可操作之後：late 影片依序抓');
  assert.deepEqual(pre.progress(), { loaded: 60, total: 60, sized: true, done: true }, 'late 不改 logo 的進度');
  // Legacy 忙（busy）：那輪抓完後 Legacy 開始載圖，late 不抓；不忙了才抓
  let busyNow = false; const got0 = [];
  const pre3 = createOpeningPreload({ fetch: async (url, init = {}) => { if ((init.method ?? 'GET') === 'GET') { got0.push(url); if (url === '/a.rsw') busyNow = true; } return new Response(new Uint8Array(sizes(url)), { status: 200 }); },
    list: lister, now: () => false, busy: () => busyNow, idle: fn => fn(), saveData: () => false, loaded: () => Promise.resolve() });
  pre3.map('m'); await new Promise(resolve => setTimeout(resolve, 900)); await drain();
  assert.equal(got0.some(url => url.endsWith('.mp4')), false, 'Legacy 忙（busy）：late 不抓');
  busyNow = false; await new Promise(resolve => setTimeout(resolve, 600)); await drain();
  assert.deepEqual(got0.filter(url => url.endsWith('.mp4')), ['/f1.mp4', '/f2.mp4'], '不忙了：late 才抓');
  // 抓一半被新的一輪（開眼）打斷：沒抓完的還欠著，新的一輪完成後補抓
  let busy = false, split = true; const idles2 = [], got = [];
  const hold = new Promise(resolve => { setTimeout(resolve, 0); });
  const slow = async (url, init = {}) => { if ((init.method ?? 'GET') !== 'GET') return new Response(null, { status: 200 }); got.push(url);
    if (url === '/f1.mp4' && split) { split = false; await new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted')))); } return new Response(new Uint8Array(sizes(url)), { status: 200 }); };
  const pre2 = createOpeningPreload({ fetch: slow, list: async ({ map }) => items.filter(item => (map === 'm' ? true : item.part === 'map')).map(item => ({ ...item })), now: () => false, busy: () => busy, idle: fn => fn(), saveData: () => false, loaded: () => hold });
  pre2.map('m'); await new Promise(resolve => setTimeout(resolve, 900)); await drain();
  assert.deepEqual(got.filter(url => url.endsWith('.mp4')), ['/f1.mp4'], '開始抓第一支（卡住）');
  pre2.map('n', true); busy = false; await new Promise(resolve => setTimeout(resolve, 1500)); await drain();
  assert.deepEqual(got.filter(url => url.endsWith('.mp4')), ['/f1.mp4', '/f1.mp4', '/f2.mp4'], '被急件打斷的那支還欠著，急件那輪完成後補抓，再抓下一支');
}
void test('late：logo 不等、不算進度；可操作後閒置時一支一支抓；被急件打斷後補抓', () => load(PRELOAD).then(lateRules));

// g211-fps-covered：logo 收掉後玩家可能還在選角色、正要進場：進了遊戲、頁面資料補齊才抓；海姆達爾影片（operable）照舊不等這個
async function enteredRules({ createOpeningPreload }) {
  const game = { dataset: {} }, was = globalThis.document, net = fakeNet(sizes), films = () => net.gets.filter(url => url.endsWith('.mp4')); globalThis.document = { readyState: 'complete', getElementById: id => (id === 'game' ? game : null) };
  try {
    const pre = createOpeningPreload({ fetch: net.fetch, list: lister, now: () => false, idle: fn => fn(), saveData: () => false }); let open = false; pre.map('m'); void pre.operable().then(() => { open = true; });
    for (const state of [undefined, 'bootstrap', 'first-playable']) { game.dataset.hydrationState = state; await new Promise(resolve => setTimeout(resolve, 700)); await drain(); assert.deepEqual(films(), [], `還沒進好（${state}）：服務影片不抓`); }
    assert.equal(open, true, '別的等可操作的照舊'); game.dataset.hydrationState = 'background-ready'; await new Promise(resolve => setTimeout(resolve, 700)); await drain(); assert.deepEqual(films(), ['/f1.mp4', '/f2.mp4'], '進好了：閒置時一支一支抓');
  } finally { if (was === undefined) delete globalThis.document; else globalThis.document = was; }
}
void test('late：進了遊戲才抓，選角色、進場中不抓', () => load(PRELOAD).then(enteredRules));
void test('變異 lateBeforeEntering 必須紅', () => { assert.equal(PRELOAD.split('await operable(entered);').length, 2); return assert.rejects(load(PRELOAD.replace('await operable(entered);', 'await operable();')).then(enteredRules), { code: 'ERR_ASSERTION' }); });

async function operableRules({ createOpeningPreload }) {
  let splash = true, order = [];
  const idles = [], pre = createOpeningPreload({ fetch: fakeNet(() => 1).fetch, list: async () => [], now: () => splash, idle: fn => idles.push(fn), saveData: () => false, loaded: () => Promise.resolve() });
  // 還沒有任何一輪（沒登入、省流量）：logo 一收就可操作
  void pre.operable().then(() => order.push('A')); await new Promise(resolve => setTimeout(resolve, 600)); assert.deepEqual([order, idles.length], [[], 0], 'logo 在：不可操作');
  splash = false; await new Promise(resolve => setTimeout(resolve, 700)); assert.equal(idles.length, 1); idles.shift()(); await drain();
  assert.deepEqual(order, ['A'], 'logo 收掉＋一個閒置時刻後可操作');
  // 有一輪還沒抓完：不可操作
  let release; const gate = new Promise(resolve => { release = resolve; });
  const pre2 = createOpeningPreload({ fetch: async () => { await gate; return new Response(new Uint8Array(5), { status: 200 }); }, list: async () => [{ url: '/x', bytes: 5, part: 'map' }], now: () => false, idle: fn => fn(), saveData: () => false, loaded: () => Promise.resolve() });
  pre2.map('m'); void pre2.operable().then(() => order.push('B')); await new Promise(resolve => setTimeout(resolve, 700)); await drain();
  assert.deepEqual(order, ['A'], '那輪還沒抓完：不可操作');
  release(); await new Promise(resolve => setTimeout(resolve, 700)); await drain();
  assert.deepEqual(order, ['A', 'B'], '抓完才可操作');
}
void test('operable：logo 收掉且那輪抓完（或沒有那輪）才解開', () => load(PRELOAD).then(operableRules));

void test('頁面接線：海姆達爾影片等 operable；清單用 pageList', () => {
  assert.ok(APP.includes("globalThis.roOpeningPreload?.operable?.() ?? Promise.resolve()).then(() =>\n      media.scheduleLogin(navigator.connection"), 'app.js show(): scheduleLogin 在 operable 之後');
  assert.ok(PRELOAD.includes('createOpeningPreload({ now: () => globalThis.document.getElementById(\'splash\') !== null, list: pageList })'), '頁面的預載用 pageList');
});

async function sizingRules({ createOpeningPreload }) {
  // 大小不明的 late 檔：抓時才 HEAD 量；量不到（-1）就不抓
  const gets = [], heads = [];
  const fetch = async (url, init = {}) => { if (init.method === 'HEAD') { heads.push(url); return url === '/ok.mp4' ? new Response(null, { status: 200, headers: { 'content-length': '7' } }) : new Response(null, { status: 404 }); } gets.push(url); return new Response(new Uint8Array(7), { status: 200 }); };
  const pre = createOpeningPreload({ fetch, list: async () => [{ url: '/ok.mp4', bytes: null, part: 'late' }, { url: '/bad.mp4', bytes: null, part: 'late' }], now: () => false, idle: fn => fn(), saveData: () => false, loaded: () => Promise.resolve() });
  pre.map('m'); await new Promise(resolve => setTimeout(resolve, 900)); await drain();
  assert.deepEqual([heads, gets], [['/ok.mp4', '/bad.mp4'], ['/ok.mp4']], '量到大小的抓、量不到的不抓；logo 那輪不為 late 發 HEAD');
}
void test('late 檔大小不明：用到時才 HEAD', () => load(PRELOAD).then(sizingRules));
const all = async mod => { await sizingRules(mod); await sizeRules(mod); await listRules(mod); await lateRules(mod); await operableRules(mod); };
const BAD = {
  stageNotFirst: () => swap(PRELOAD, 'items.unshift(...(await stage())', 'items.push(...(await stage())'),
  stageWithoutLogin: () => swap(PRELOAD, 'if (entered && stage) try', 'if (stage) try'),
  stageAlwaysOn: () => swap(PRELOAD, 'stage = null, npcs = null', 'stage = stageMedia, npcs = null'),
  serviceNotLate: () => swap(PRELOAD, "(item.part === 'service' ? {", "(false ? {"),
  filmLate: () => swap(PRELOAD, "item.part === 'service' ? { ...item, part: 'late' } : item", "item.part === 'service' || /\.mp4$/.test(item.url) ? { ...item, part: 'late' } : item"),
  lateInBar: () => swap(PRELOAD, "listed = everything.filter(item => item.part !== 'late')", 'listed = everything'),
  lateNeverQueued: () => swap(PRELOAD, "!fetched.has(item.url)) later.push(item);", '!fetched.has(item.url)) void item;'),
  lateNoSizing: () => swap(PRELOAD, '      if (item.bytes < 0) continue;', '      if (false) continue;'),
  lateNoHead: () => swap(PRELOAD, '      if (item.bytes === null) try {', '      if (false) try {'),
  lateWhileLogo: () => swap(PRELOAD, '(!now() && (run === null || state.done) ? idle(resolve)', '((run === null || state.done) ? idle(resolve)'),
  lateBeforeRunDone: () => swap(PRELOAD, '(!now() && (run === null || state.done) ? idle(resolve)', '(!now() ? idle(resolve)'),
  lateNoIdle: () => swap(PRELOAD, '? idle(resolve) :', '? resolve() :'),
  lateIgnoresBusy: () => swap(PRELOAD, '      while (busy() && !signal.aborted) await pause();\n', ''),
  lateNotStopped: () => swap(PRELOAD, '    lateRun?.abort();\n    wanted', '    wanted'),
  lateLostOnAbort: () => swap(PRELOAD, '      if (signal.aborted && !fetched.has(item.url)) later.unshift(item); // stopped by a new run: still owed\n', ''),
  lateNotResumed: () => swap(PRELOAD, 'if (!signal.aborted) void fetchLate();', ''),
  operableNeverIfNoRun: () => swap(PRELOAD, '(run === null || state.done)', '(run !== null && state.done)'),
  appHeimNotWaiting: () => null,
  pageListUnused: () => swap(PRELOAD, ", list: pageList });", ' });'),
  stageSizeStale: () => { const [was, name, size] = /(ThreadEventHandler\.js[^']*', )(\d+)/.exec(PRELOAD); return swap(PRELOAD, was, name + (Number(size) + 1)); },
  stageUrlStale: () => swap(PRELOAD, /ThreadEventHandler\.js\?v=[0-9a-f]+/.exec(PRELOAD)[0], 'ThreadEventHandler.js?v=0000000000000000'),
};
for (const [name, source] of Object.entries(BAD)) {
  if (name === 'appHeimNotWaiting') continue;
  void test(`變異 ${name} 必須紅`, () => assert.rejects(async () => { const src = source(); await load(src).then(all); if (name === 'pageListUnused') throw new assert.AssertionError({ message: 'wiring' }); }, red(name)));
}
