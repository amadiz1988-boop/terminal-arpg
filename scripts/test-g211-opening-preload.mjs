// G8L-211 開場預載（opening-preload.mjs）＋ logo 彩條讀條（idle-splash.js）。規則（出處：g211-odin-smooth prompt R2c～R2e）：
//   清單：單一函式，順序＝① 大廳第一位女神的影片／封面／去背＋其餘女神封面 ② 自己角色地圖（樹裡 prefetch/<map>.json）；重複不列、列不出來的部分略過。
//   執行：總量上限內依序抓（超過的那項略過）、進度＝實際讀到的位元組、只升不降；同一張地圖不重抓、換地圖中斷前一輪；省流量模式完全不抓。
//   時機：logo 動畫在播就立刻開始，否則等閒置；按下開眼（urgent）立刻。
//   logo：彩條依進度落格、百分比只升不降到 100；沒抓完 logo 留著等到 6 秒；沒有預載時與原動畫相同、不顯示百分比。
// A 段用假的 fetch（真 ReadableStream）；B 段真 Chromium＋真 idle-splash.js／.css＋手動時鐘；C 段真 index.html＋fixture 伺服器。變異都在記憶體改原始碼。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';
import { createFixture } from './world-tree-browser-fixture.mjs';
import { requestPath } from './generate-odin-rbl-prefetch.mjs';
import { rblKeyOfPath } from '../ops/ro-stack/dashboard/rbl-client-static.mjs';
import { playerPageSource, routePlayerPage } from './lib/player-page-source.mjs';
const DASH = path.resolve(import.meta.dirname, '../ops/ro-stack/dashboard');
const read = file => fs.readFileSync(path.join(DASH, file), 'utf8').replaceAll('\r\n', '\n');
const PRELOAD = read('opening-preload.mjs'), SPLASH = read('idle-splash.js'), APP = playerPageSource().replaceAll('\r\n', '\n');
const load = source => import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
const swap = (source, from, to) => { assert.equal(source.split(from).length, 2, `mutation anchor: ${from}`); return source.replace(from, () => to); };
const red = name => error => { console.log(`mutant ${name} red: ${String(error.message).split('\n')[0].slice(0, 140)}`); return error instanceof assert.AssertionError; };
const settle = () => new Promise(resolve => setImmediate(resolve));
const drain = async () => { for (let i = 0; i < 20; i++) await settle(); };

// ── A：清單與執行 ────────────────────────────────────────────────────────
// 假伺服器：files = { url: 位元組數 | { size, head?, status?, gate? } }；gate（promise）放行前該檔的內容不送。
function fakeNet(files) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    calls.push({ url, method: init.method ?? 'GET', priority: init.priority, cache: init.cache, signal: init.signal });
    const spec = typeof files[url] === 'object' && !(files[url] instanceof Uint8Array) ? files[url] : { size: files[url] };
    if (files[url] === undefined || spec.status) return new Response(null, { status: spec.status ?? 404 });
    if (spec.json) return new Response(JSON.stringify(spec.json), { status: 200 });
    if (init.method === 'HEAD') return new Response(null, { status: 200, headers: { 'content-length': String(spec.head ?? spec.size) } });
    const body = new ReadableStream({ async start(controller) {
      for (let sent = 0; sent < spec.size; sent += 400) {
        if (spec.gate) await Promise.race([spec.gate, new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted'))))]).catch(error => { controller.error(error); throw error; });
        controller.enqueue(new Uint8Array(Math.min(400, spec.size - sent)));
      }
      controller.close();
    } });
    return new Response(body, { status: 200 });
  };
  return { fetch, calls, gets: () => calls.filter(c => c.method === 'GET').map(c => c.url), heads: () => calls.filter(c => c.method === 'HEAD').map(c => c.url) };
}
const MAP_LIST = { json: { schema: 'odin-rbl-prefetch/2', files: [['data/a.rsw', 1000], ['data/a.gnd', 2000], ['data/texture/t.bmp', 500]] } };
const RBL = '/ro/client/rbl/';

async function listRules({ openingPreloadList, npcMedia }) {
  const net = fakeNet({ [`${RBL}prefetch/prt_fild08.json`]: MAP_LIST });
  const lobby = async () => ['/m/film.mp4', '/m/poster.jpg', '/m/cut.png', '/m/poster.jpg', undefined, '/m/other.jpg'];
  assert.deepEqual(await openingPreloadList({ services: null, map: 'prt_fild08', lobby, fetch: net.fetch }), [
    { url: '/m/film.mp4', bytes: null, part: 'lobby' }, { url: '/m/poster.jpg', bytes: null, part: 'lobby' }, { url: '/m/cut.png', bytes: null, part: 'lobby' }, { url: '/m/other.jpg', bytes: null, part: 'lobby' },
    { url: `${RBL}data/a.rsw`, bytes: 1000, part: 'map' }, { url: `${RBL}data/a.gnd`, bytes: 2000, part: 'map' }, { url: `${RBL}data/texture/t.bmp`, bytes: 500, part: 'map' },
  ], '大廳在前、地圖在後；重複與空的不列');
  assert.deepEqual((await openingPreloadList({ services: null, map: 'prt_fild08', lobby: async () => { throw new Error('401'); }, fetch: net.fetch })).map(i => i.url),
    [`${RBL}data/a.rsw`, `${RBL}data/a.gnd`, `${RBL}data/texture/t.bmp`], '沒登入（大廳列不出來）只列地圖');
  assert.deepEqual((await openingPreloadList({ services: null, map: 'no_list', lobby, fetch: net.fetch })).length, 4, '樹裡沒有這張地圖的清單：只列大廳');
  // R5：舊的整包清單（/1：模型與模型貼圖也在內，R82 payon 472 檔／25 MB）不讀；只讀第一幀那段（/2）。
  for (const schema of [undefined, 'odin-rbl-prefetch/1', 'odin-rbl-prefetch/3', '']) {
    const old = fakeNet({ [`${RBL}prefetch/m.json`]: { json: { schema, files: [['data/m.rsw', 1]] } } });
    assert.deepEqual(await openingPreloadList({ services: null, map: 'm', lobby: null, fetch: old.fetch }), [], `清單 schema ${schema}：不讀`);
  }
  assert.deepEqual(await openingPreloadList({ services: null, map: null, lobby: null, fetch: net.fetch }), [], '什麼都不知道：空清單，不發請求');
  assert.deepEqual(net.gets().filter(url => url.includes('null')), [], '沒有地圖時不問清單');
  const services = async () => ['/s/merchant.jpg', '/s/merchant.mp4', '/m/film.mp4'];
  assert.deepEqual((await openingPreloadList({ map: 'prt_fild08', lobby: async () => ['/m/film.mp4'], services, fetch: net.fetch })).map(i => [i.url, i.part]),
    [['/m/film.mp4', 'lobby'], [`${RBL}data/a.rsw`, 'map'], [`${RBL}data/a.gnd`, 'map'], [`${RBL}data/texture/t.bmp`, 'map'], ['/s/merchant.jpg', 'service'], ['/s/merchant.mp4', 'service']],
    '③ 服務 NPC 影片排在地圖之後（重複的不列）');
  assert.deepEqual((await openingPreloadList({ services: null, map: null, lobby: async () => { throw new Error('401'); }, services, fetch: net.fetch })), [], '沒登入：服務影片也不列');
  assert.deepEqual((await openingPreloadList({ map: null, lobby: null, services, fetch: net.fetch })), [], '大廳那段抓過了（lobby null）：服務影片也不再列');
  assert.deepEqual((await openingPreloadList({ map: null, lobby: async () => [], services: async () => { throw new Error('module'); }, fetch: net.fetch }).catch(() => 'threw')), [], '服務模組載不到：略過、不丟例外');
  const order = fakeNet({ [`${RBL}prefetch/m.json`]: { json: { schema: 'odin-rbl-prefetch/2', files: [['data/model/x.rsm', 1], ['data/texture/t.bmp', 2], ['data/m.GND', 3], ['data/m.rsw', 4], ['data/model/y.rsm', 5], ['data/m.gat', 6]] } } });
  assert.deepEqual((await openingPreloadList({ services: null, map: 'm', lobby: null, fetch: order.fetch })).map(i => i.url.slice(RBL.length)), ['data/m.rsw', 'data/m.gat', 'data/m.GND', 'data/model/x.rsm', 'data/texture/t.bmp', 'data/model/y.rsm'],
    '地圖三檔照 Legacy 的順序排最前（rsw、gat、gnd），其餘照清單');
  // R7：世界樹的 NPC（②a）排在地圖之後、服務影片之前；只在 logo 那輪（已登入）列、不論角色在哪張圖；過場那輪（lobby null）不列（視野內的由 Legacy prime 自己載）。
  const npcCalls = [], npcs = async () => { npcCalls.push(1); return [{ url: `${RBL}data/sprite/npc/tw_a.act`, bytes: 7 }, { url: `${RBL}data/sprite/npc/tw_a.spr`, bytes: 9 }]; };
  assert.deepEqual((await openingPreloadList({ map: 'prt_fild08', lobby: async () => [], services, npcs, fetch: net.fetch })).map(i => [i.url.replace(RBL, ''), i.part]),
    [['data/a.rsw', 'map'], ['data/a.gnd', 'map'], ['data/texture/t.bmp', 'map'], ['data/sprite/npc/tw_a.act', 'npc'], ['data/sprite/npc/tw_a.spr', 'npc'], ['/s/merchant.jpg', 'service'], ['/s/merchant.mp4', 'service'], ['/m/film.mp4', 'service']], '②a NPC 在地圖之後、服務影片之前');
  for (const [m, lobbyRun] of [['pay_fild01', null], [null, async () => []], [null, null]]) await openingPreloadList({ map: m, lobby: lobbyRun, services: null, npcs, fetch: net.fetch });
  assert.deepEqual(npcCalls.length, 2, 'logo 那輪（已登入）才問，有沒有地圖都一樣；過場那輪、沒登入不問');
  const hub = async () => ({ HUB_NPCS: { map: 'g8l_hub', arrival: [1, 1], npcs: [[19001, 1, 1, 'data/sprite/npc/tw_a', 9, 7], [90, 2, 2, 'data/sprite/npc/4_f_01', 3, 2]] } });
  const urls = list => list.map(i => [i.url.replace(RBL, ''), i.bytes]);
  assert.deepEqual(urls(await npcMedia(hub)), [['data/sprite/npc/tw_a.act', 7], ['data/sprite/npc/tw_a.spr', 9], ['data/sprite/npc/4_f_01.act', 2], ['data/sprite/npc/4_f_01.spr', 3]], '世界樹：每個 NPC 的 act 再 spr（Legacy 的順序）、大小照表');
  const odd = fakeNet({ [`${RBL}prefetch/m.json`]: { json: { schema: 'odin-rbl-prefetch/2', files: [['data/ok', 5], ['data/neg', -1], ['data/str', '9'], ['data/float', 1.5]] } } });
  assert.deepEqual((await openingPreloadList({ services: null, map: 'm', lobby: null, fetch: odd.fetch })).map(i => i.url), [`${RBL}data/ok`], '大小不是非負整數的列不收');
}

// 大廳那段：沒選守護神的玩家，抓預設那位（大廳自己也是 pick('rotate')）的影片／封面／去背；選過的不問清單（那位的清單由大廳自己問一次）。
async function lobbyRules({ lobbyMedia }) {
  const shows = { rotate: { media: ['/rot.mp4', '/rot.jpg', '/rot-cut.png'], poster: '/rot.jpg' } };
  const asked = [];
  const modules = (guardian, table = shows) => async () => [{ currentGuardian: () => guardian }, { pick: async id => { asked.push(id); return table[id] ?? null; } }];
  assert.deepEqual(await lobbyMedia(modules(null)), ['/rot.mp4', '/rot.jpg', '/rot-cut.png'], '沒選：預設那位的影片／封面／去背');
  assert.deepEqual(asked.splice(0), ['rotate'], '問的是大廳自己會問的那一個');
  assert.deepEqual(await lobbyMedia(modules('amy')), [], '選過守護神：大廳段不抓');
  assert.deepEqual(asked, [], '也不替大廳先問那位的清單（同一選擇只試一次）');
  assert.deepEqual(await lobbyMedia(modules(null, {})).catch(error => String(error)), [], '預設那位列不出來：空的，不丟例外');
  assert.deepEqual(await lobbyMedia(modules(null, { rotate: { poster: '/p.jpg' } })), [], '沒有素材清單的展示（不是影片）：不猜');
}

// ③ 哪些服務：固定一部影片的商人、鍛造、卡片合成——封面、再影片（服務的 <video> 先要的順序）。
async function serviceRules({ serviceMedia }) {
  const modules = async () => [{ MERCHANT_FILM: { src: '/m.mp4', poster: '/m.jpg', shoutAt: 1 } }, { CARD_ALCHEMIST_FILM: { src: '/c.mp4', poster: '/c.jpg' } }, { refineAssets: { forgeLoop: '/f.mp4', forgePoster: '/f.jpg', forgeFail: '/x.jpg' } }];
  assert.deepEqual(await serviceMedia(modules), ['/m.jpg', '/m.mp4', '/f.jpg', '/f.mp4', '/c.jpg', '/c.mp4']);
}
void test('③ 服務 NPC 影片：商人、鍛造、卡片合成的封面＋影片', () => load(PRELOAD).then(serviceRules));
async function runRules({ createOpeningPreload }) {
  const list = files => async () => files.map(([url, bytes]) => ({ url, bytes }));
  // 上限：依序放，放不下的那項略過，後面較小的照放；大小未知的問伺服器（HEAD）。
  let net = fakeNet({ '/a': 1000, '/big': 5000, '/c': 800, '/unknown': { size: 700 }, '/gone': { status: 404 } });
  let pre = createOpeningPreload({ fetch: net.fetch, list: list([['/a', 1000], ['/big', 5000], ['/unknown', null], ['/gone', null], ['/c', 800]]), now: () => true, budget: 2600, saveData: () => false });
  assert.deepEqual(pre.progress(), { loaded: 0, total: 0, sized: false, done: false }, '開始前：還不知道要載多少');
  pre.map('m1');
  await drain();
  assert.deepEqual(net.heads().sort(), ['/gone', '/unknown'], '只有清單沒帶大小的才問');
  assert.deepEqual(net.gets().sort(), ['/a', '/c', '/unknown'], '超過上限的（/big）與問不到大小的（/gone）不抓');
  assert.deepEqual(pre.progress(), { loaded: 2500, total: 2500, sized: true, done: true }, '進度＝實際讀到的位元組');
  assert.ok(net.calls.every(call => call.priority === 'low'), '全部低優先');
  assert.ok(net.calls.filter(call => call.method === 'GET').every(call => call.cache === 'force-cache'), '已在瀏覽器快取的不再向伺服器要');
  // 同一張地圖再說一次不重抓；另一張地圖只抓還沒抓過的。
  pre.map('m1');
  await drain();
  assert.equal(net.gets().length, 3, '同一張地圖不重抓');
  // 逐塊進度：只升不降；清單寫 1000、實際來 1600 的檔最多算 1000；失敗的檔從分母拿掉。
  let open; const gate = new Promise(resolve => { open = resolve; });
  net = fakeNet({ '/x': { size: 1600 }, '/slow': { size: 1200, gate }, '/fail': { status: 500 } });
  pre = createOpeningPreload({ fetch: net.fetch, list: list([['/x', 1000], ['/slow', 1200], ['/fail', 800]]), now: () => true, saveData: () => false });
  pre.map('m');
  await drain();
  const mid = { ...pre.progress() };
  assert.deepEqual(mid, { loaded: 1000, total: 2200, sized: true, done: false }, '中途：/x 算滿 1000（不超過清單）、/fail 的 800 不再欠、/slow 還沒來');
  pre.map('m');
  await drain();
  assert.deepEqual([{ ...pre.progress() }, net.calls.find(call => call.url === '/slow').signal.aborted], [mid, false], '抓到一半再說同一張地圖：不中斷、不重來');
  open();
  await drain(); await drain();
  assert.deepEqual(pre.progress(), { loaded: 2200, total: 2200, sized: true, done: true }, '抓完');
  // 另一張地圖和前一張共用的檔（/x）已經抓過：不重抓。
  const shared = fakeNet({ '/x': 1000, '/y': 300 });
  pre = createOpeningPreload({ fetch: shared.fetch, list: async ({ map }) => (map === 'a' ? [{ url: '/x', bytes: 1000 }] : [{ url: '/x', bytes: 1000 }, { url: '/y', bytes: 300 }]), now: () => true, saveData: () => false });
  pre.map('a');
  await drain();
  pre.map('b');
  await drain();
  assert.deepEqual([shared.gets(), pre.progress().total], [['/x', '/y'], 300], '抓過的檔不重抓、也不算進新一輪');
  // 換地圖：前一輪中斷，新一輪開始。
  let hold; const never = new Promise(resolve => { hold = resolve; });
  net = fakeNet({ '/old': { size: 900, gate: never }, '/new': 300 });
  let which = 'old';
  pre = createOpeningPreload({ fetch: net.fetch, list: async ({ map }) => { which = map; return [{ url: `/${map}`, bytes: map === 'old' ? 900 : 300 }]; }, now: () => true, saveData: () => false });
  pre.map('old');
  await drain();
  const oldCall = net.calls.find(call => call.url === '/old');
  assert.equal(oldCall.signal.aborted, false, 'nonvacuous: 舊地圖在抓');
  pre.map('new');
  await drain();
  assert.equal(oldCall.signal.aborted, true, '換地圖：前一輪中斷（同時只抓一張）');
  assert.deepEqual([which, pre.progress().loaded, pre.progress().done], ['new', 300, true], '新地圖抓完');
  hold();
  // 省流量模式：完全不抓、沒有進度。
  net = fakeNet({ '/a': 10 });
  pre = createOpeningPreload({ fetch: net.fetch, list: list([['/a', 10]]), now: () => true, saveData: () => true });
  pre.map('m'); pre.map('m', true);
  await drain();
  assert.deepEqual([net.calls.length, pre.progress()], [0, null], '省流量模式不抓、沒有進度');
  // 時機：logo 沒在播就等閒置；按下開眼（urgent）立刻；閒置輪到時已抓過或地圖已換就不抓。
  net = fakeNet({ '/m': 10, '/n': 10, '/o': 10 });
  const idles = [], lobbies = [];
  pre = createOpeningPreload({ fetch: net.fetch, list: async ({ map, lobby }) => { lobbies.push([map, lobby]); return [{ url: `/${map}`, bytes: 10 }]; }, now: () => false, idle: fn => idles.push(fn), saveData: () => false });
  pre.map('m'); await drain();
  assert.deepEqual([net.calls.length, idles.length], [0, 1], '沒有 logo：先排閒置，不立刻抓');
  pre.map('m'); assert.equal(idles.length, 1, '同一張地圖在等閒置時不重排');
  pre.map('m', true); await drain();
  assert.deepEqual(net.gets(), ['/m'], '按下開眼立刻抓');
  idles[0](); await drain();
  assert.deepEqual([net.gets(), pre.progress().loaded], [['/m'], 10], '閒置輪到時已經抓過：不重來');
  pre.map('n'); pre.map('o'); idles[1](); await drain();
  assert.deepEqual(net.gets(), ['/m'], '閒置輪到時地圖已換（n→o）：舊的不抓');
  idles[2](); await drain();
  assert.deepEqual(net.gets(), ['/m', '/o'], '目前這張在閒置時抓');
  assert.deepEqual(lobbies, [['m', null], ['o', null]], 'R7／web-perf-bisect：急件（開眼、出發）與閒置那輪都只列地圖（lobby null：不列大廳、NPC、服務）；大廳段只屬 logo 那輪');
  let release; const trip = fakeNet({ '/hub': { size: 10, gate: new Promise(resolve => { release = resolve; }) }, '/prt': 10 }), later = [];
  pre = createOpeningPreload({ fetch: trip.fetch, list: async ({ map }) => [{ url: `/${map}`, bytes: 10 }], now: () => false, idle: fn => later.push(fn), saveData: () => false });
  pre.map('hub', true); pre.map('prt'); await drain(); later[0](); await drain(); // the trip's last push from the old map asks for an idle run
  assert.deepEqual([trip.gets(), trip.calls[0].signal.aborted], [['/hub'], false], 'R7：出發（急件）還在抓：過場中舊地圖的閒置那輪不打斷它');
  pre.map('hub'); release(); await drain(); later[0](); await drain();
  assert.deepEqual(trip.gets(), ['/hub'], 'R7：目的地的推送一到就取消舊地圖的閒置（急件抓完也不抓舊地圖）');
}
// 文件還在載：先不抓（頁面自己的檔優先）；載完才開始。
async function pageFirst({ createOpeningPreload }) {
  const net = fakeNet({ '/p': 100 });
  let pageLoaded;
  const gate = new Promise(resolve => { pageLoaded = resolve; });
  const pre = createOpeningPreload({ fetch: net.fetch, list: async () => [{ url: '/p', bytes: 100 }], now: () => true, saveData: () => false, loaded: () => gate });
  pre.map('m');
  await drain();
  assert.deepEqual([net.calls.length, pre.progress().sized], [0, false], '文件還在載：什麼都不抓、還不知道要載多少');
  pageLoaded();
  await drain();
  assert.deepEqual([net.gets(), pre.progress().done], [['/p'], true], '文件載完才開始抓');
}
// R3 審查 2(b)：還沒登入時跑的那一輪沒有大廳（列不出來）——登入後那一輪照樣抓大廳；抓過大廳之後才不再問。
async function lobbyAfterLogin({ createOpeningPreload }) {
  const net = fakeNet({ '/lobby.mp4': 10, '/m1': 10, '/m2': 10 });
  let loggedIn = false; const asked = [];
  const list = async ({ map, lobby }) => {
    asked.push(lobby === null ? 'no-lobby' : 'lobby');
    return [...(lobby !== null && loggedIn ? [{ url: '/lobby.mp4', bytes: 10, part: 'lobby' }] : []), ...(map ? [{ url: `/${map}`, bytes: 10, part: 'map' }] : [])];
  };
  const pre = createOpeningPreload({ fetch: net.fetch, list, now: () => true, saveData: () => false });
  pre.map(null);
  await drain();
  loggedIn = true;
  pre.map('m1');
  await drain();
  assert.deepEqual(net.gets(), ['/lobby.mp4', '/m1'], '未登入那輪沒有大廳：登入後那輪照樣抓大廳');
  pre.map('m2');
  await drain();
  assert.deepEqual([asked, net.gets()], [['lobby', 'lobby', 'no-lobby'], ['/lobby.mp4', '/m1', '/m2']], '大廳抓過之後不再問大廳');
}
// R5（R82：急件 6 路與 Legacy 6 路搶 HTTP/1.1 每主機 6 條連線）：HTTP/1.1 最多 2 個。g211-load-http2（12/15）：h3／h2 一條連線多工，照原廠
// Legacy 6 個（roBrowserLegacy Loaders/MapLoader.js:37）；協定不明也算多工；預設讀頁面 navigation 的 nextHopProtocol。
async function lanesRule({ createOpeningPreload, lanesFor }) {
  const gate = new Promise(() => {}), files = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`/f${i}`, { size: 10, gate }]));
  const count = async (options, urgent) => { const net = fakeNet(files); createOpeningPreload({ fetch: net.fetch, list: async () => Object.keys(files).map(url => ({ url, bytes: 10 })), now: () => true, saveData: () => false, ...options }).map('m', urgent); await drain(); return net.gets().length; };
  for (const [protocol, want] of [['http/1.1', 2], ['h2', 6], ['h3', 6], ['', 6]]) for (const urgent of [false, true])
    assert.equal(await count({ lanes: lanesFor(protocol) }, urgent), want, `${protocol || '協定不明'}${urgent ? '（有人在等）' : '（logo 期間）'}：同時 ${want} 個`);
  const perf = Object.getOwnPropertyDescriptor(globalThis, 'performance');
  try { for (const [protocol, want] of [['http/1.1', 2], ['h3', 6]]) { Object.defineProperty(globalThis, 'performance', { configurable: true, value: { getEntriesByType: type => type === 'navigation' ? [{ nextHopProtocol: protocol }] : [] } }); assert.equal(await count({}, true), want, `預設讀頁面協定 ${protocol}：同時 ${want} 個`); } }
  finally { Object.defineProperty(globalThis, 'performance', perf); }
}
void test('同時抓幾個：HTTP/1.1 最多 2 個，h2／h3 最多 6 個', () => load(PRELOAD).then(lanesRule));
// R5：Legacy 在載地圖（busy）時不開新檔；正在抓的那個不中斷；Legacy 載完才接著抓。yieldTo 換上頁面的判斷。
async function yieldRule({ createOpeningPreload }) {
  let legacy = true, open; const gate = new Promise(resolve => { open = resolve; });
  const net = fakeNet({ '/a': { size: 10, gate }, '/b': { size: 10, gate }, '/c': 10, '/d': 10 });
  const pre = createOpeningPreload({ fetch: net.fetch, list: async () => ['/a', '/b', '/c', '/d'].map(url => ({ url, bytes: 10 })), now: () => true, saveData: () => false, lanes: 2 }); // 讓路與條數無關：用 HTTP/1.1 的 2 條
  pre.map('m');
  await drain();
  assert.deepEqual(net.gets(), ['/a', '/b'], 'nonvacuous：還沒換上判斷時照抓兩個（/a、/b 卡著）');
  pre.yieldTo(() => legacy);
  open();
  await drain();
  assert.deepEqual([net.gets(), pre.progress().loaded, net.calls[0].signal.aborted], [['/a', '/b'], 20, false], 'Legacy 在載：抓到一半的抓完、不開新檔、不中斷');
  await new Promise(resolve => setTimeout(resolve, 450));
  await drain();
  assert.deepEqual(net.gets(), ['/a', '/b'], '等了一陣子 Legacy 還在載：仍不開新檔');
  legacy = false;
  await new Promise(resolve => setTimeout(resolve, 450));
  await drain();
  assert.deepEqual([net.gets(), pre.progress().done], [['/a', '/b', '/c', '/d'], true], 'Legacy 載完：接著抓完');
  let loading = true;
  const net2 = fakeNet({ '/n': 10, '/o': 10 }), pre2 = createOpeningPreload({ fetch: net2.fetch, list: async ({ map }) => [{ url: `/${map}`, bytes: 10 }], now: () => true, saveData: () => false, busy: () => loading });
  pre2.map('n');
  await drain();
  pre2.map('o');
  await drain();
  loading = false;
  await new Promise(resolve => setTimeout(resolve, 450));
  await drain();
  assert.deepEqual([net2.gets(), pre2.progress().done], [['/o'], true], '等 Legacy 時換地圖：前一輪不再抓，只抓新的');
}
void test('讓路：Legacy 載地圖時不開新檔', () => load(PRELOAD).then(yieldRule));
void test('大廳：未登入那輪不算抓過大廳', () => load(PRELOAD).then(lobbyAfterLogin));
void test('時機：文件載完才開始抓', () => load(PRELOAD).then(pageFirst));
void test('清單：大廳在前、地圖在後，列不出來的略過', () => load(PRELOAD).then(listRules));
void test('大廳那段：沒選守護神才抓預設那位，選過的不問', () => load(PRELOAD).then(lobbyRules));
void test('執行：上限、位元組進度、不重抓、換圖中斷、省流量、時機', () => load(PRELOAD).then(runRules));
const budgetRule = mod => assert.equal(mod.BUDGET_BYTES, 50 * 1024 * 1024, '上限 50 MB'); // R7：世界樹 NPC 22 MB 加上地圖、烘焙、影片
void test('R7：預載上限 50 MB', () => load(PRELOAD).then(budgetRule));

// 12/23（中控，東京入口的存取紀錄）：iPhone 每次改版後，舞台檔 6 秒內抓兩次——匯入一次、預載一次。Chrome 會把同時的兩個請求併成一個，WebKit 不會。
// 期望值：Playwright 的 WebKit（2370）開三次頁數伺服器收到幾次：以前 2-0-0，現在 1-0-0；只先抓不記版本是 1-1-1（匯入用過的檔，fetch 拿不到快取）。CI 只有 Chromium，所以這裡驗「只要一次」的規則，WebKit 的數字在 REPORT。
async function stageOnce({ createOpeningPreload }) {
  const S = [{ url: '/s.js?v=1', bytes: 3000 }, { url: '/w.js', bytes: 500 }], listing = files => async () => [...files.map(i => ({ ...i, part: 'stage' })), { url: '/a.rsw', bytes: 1000, part: 'map' }];
  const shelf = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v); } }; }, times = (net, url) => net.gets().filter(u => u === url).length;
  const make = (net, disk, files = S, more = {}) => createOpeningPreload({ fetch: net.fetch, list: listing(files), now: () => true, saveData: () => false, store: () => disk, ...more });
  const slow = () => { let open, n = 0; const blocked = new Promise(resolve => { open = resolve; }); return { open: () => open(), spec: { size: 3000, get gate() { return n++ < 4 ? Promise.resolve() : blocked; } } }; }; // 頭兩塊（800）馬上來，其餘等放行（假伺服器每塊看兩次 gate）
  const disk = shelf();
  for (const first of ['匯入先', '預載先']) {
    const s = slow(), net = fakeNet({ '/s.js?v=1': s.spec, '/w.js': 500, '/a.rsw': 1000 }), pre = make(net, first === '匯入先' ? disk : shelf()); let ready = false;
    const load = () => void pre.stage(S).then(() => { ready = true; });
    if (first === '匯入先') { load(); await drain(); pre.map('m'); } else { pre.map('m'); await drain(); load(); }
    await drain(); const at = pre.progress(), owed = first === '匯入先' ? 0 : 500; // 匯入先：小的那個在清單出來之前就到了，不必再列
    assert.deepEqual([ready, { ...at }], [false, { loaded: 1800 + owed, total: 4000 + owed, sized: true, done: false }], first + '：還沒抓完不匯入；進度＝真的收到的，接上之前就到的那 800 也算');
    pre.map('n'); await drain(); assert.equal(pre.progress().done, false, '換一張圖：不中斷舞台');
    s.open(); await drain(); assert.deepEqual([ready, times(net, '/s.js?v=1'), times(net, '/w.js'), pre.progress().done, pre.progress().loaded === pre.progress().total], [true, 1, 1, true, true], first + '：兩個檔各只抓一次，抓完才匯入');
  }
  // 下次開頁、同一版：不再先抓，直接匯入（誰先都一樣）；新的一版照樣先抓
  for (const early of [true, false]) { const net = fakeNet({ '/a.rsw': 1000 }), pre = make(net, disk); if (early) await pre.stage(S); pre.map('m'); await drain(); await pre.stage(S); assert.deepEqual([net.gets(), pre.progress().total], [['/a.rsw'], 1000], '抓過的那一版不再抓、也不算進進度'); }
  const S2 = [{ url: '/s.js?v=2', bytes: 3000 }, { url: '/w.js', bytes: 500 }], fresh = fakeNet({ '/s.js?v=2': 3000, '/w.js': 500, '/a.rsw': 1000 }); await make(fresh, disk, S2).stage(S2); assert.deepEqual(fresh.gets(), ['/s.js?v=2', '/w.js'], '改版');
  // 抓不到：放行（匯入自己再要）、不記；預載照走。存不了（無痕、被擋）：照抓
  const bad = fakeNet({ '/s.js?v=1': { status: 500 }, '/w.js': 500, '/a.rsw': 1000 }), blank = shelf(), broken = make(bad, blank); await assert.doesNotReject(broken.stage(S), '抓不到也放行'); broken.map('m'); await drain(); assert.deepEqual([blank.getItem('ro-stage-held'), broken.progress().done, broken.progress().total], [null, true, 1000]);
  const blockedStore = fakeNet({ '/s.js?v=1': 3000, '/w.js': 500 }); await assert.doesNotReject(createOpeningPreload({ fetch: blockedStore.fetch, list: listing(S), saveData: () => false, store: () => { throw new Error('denied'); } }).stage(S), '存不了也放行'); assert.equal(blockedStore.gets().length, 2);
  const saver = fakeNet({ '/s.js?v=1': 3000, '/w.js': 500 }); await make(saver, shelf(), S, { saveData: () => true }).stage(S); assert.deepEqual(saver.gets(), [], '省流量：不先抓，直接匯入');
}
void test('舞台檔只抓一次：匯入和預載共用一條下載，抓完才匯入；同一版下次不再先抓', () => load(PRELOAD).then(stageOnce));
const PRELOAD_BAD = {
  mapBeforeLobby: [swap(PRELOAD, "  if (lobby) try { for (const url of await lobby()) add(url, null, 'lobby'); entered = true; } catch { /* not logged in, or the lobby's tree is not there */ }\n", '').replace("  return items;\n}", "  if (lobby) try { for (const url of await lobby()) add(url, null, 'lobby'); entered = true; } catch { /* x */ }\n  return items;\n}"), listRules],
  storedChoiceAsked: [swap(PRELOAD, '  if (currentGuardian() !== null) return [];\n', ''), lobbyRules],
  storedOnly: [swap(PRELOAD, 'if (currentGuardian() !== null) return [];', 'if (currentGuardian() === null) return [];'), lobbyRules],
  missingShowThrows: [swap(PRELOAD, "return (await pick('rotate'))?.media ?? [];", "return (await pick('rotate')).media ?? [];"), lobbyRules],
  missingMediaLeaks: [swap(PRELOAD, "return (await pick('rotate'))?.media ?? [];", "return (await pick('rotate'))?.media;"), lobbyRules],
  pageNotAwaited: [swap(PRELOAD, '      await loaded();\n', ''), pageFirst],
  duplicatesKept: [swap(PRELOAD, '&& !items.some(item => item.url === url)', ''), listRules],
  asksListForNoMap: [swap(PRELOAD, '  if (map) try {', '  try {'), listRules],
  badSizesKept: [swap(PRELOAD, 'if (Number.isSafeInteger(bytes) && bytes >= 0) add(RBL + path, bytes);', 'add(RBL + path, bytes);'), listRules],
  noBudget: [swap(PRELOAD, 'item.bytes >= 0 && mine.total + item.bytes <= budget', 'item.bytes >= 0'), runRules],
  stopsAtFirstTooBig: [swap(PRELOAD, "for (const item of items) if (item.bytes >= 0 && mine.total + item.bytes <= budget) { fits.push(item); mine.total += item.bytes; }", "for (const item of items) { if (!(item.bytes >= 0 && mine.total + item.bytes <= budget)) break; fits.push(item); mine.total += item.bytes; }"), runRules],
  unknownSizeFetched: [swap(PRELOAD, "Number(response.headers.get('content-length')) || -1 : -1", "Number(response.headers.get('content-length')) || 0 : 0"), runRules],
  headForAll: [swap(PRELOAD, 'items.filter(item => item.bytes === null).map(', 'items.map('), runRules],
  notLow: [swap(PRELOAD, "read(item.url, { priority: 'low', signal }, count)", 'read(item.url, { signal }, count)'), runRules],
  revalidatesCached: [swap(PRELOAD, "fetch(url, { cache: 'force-cache', ...options })", 'fetch(url, options)'), runRules],
  stageTwice: [swap(PRELOAD, 'let w = wires.get(url);', 'let w = null;'), stageOnce],
  stageOwnDownload: [swap(PRELOAD, "if (item.part === 'stage') { const w = wire(item.url); count(w.got); w.tell.add(count); await w.end; } else await read(", 'await read('), stageOnce],
  stageEarlyBytesLost: [swap(PRELOAD, 'count(w.got); ', ''), stageOnce],
  stageProgressFrozen: [swap(PRELOAD, 'for (const count of w.tell) count(n); ', ''), stageOnce],
  stageNotAwaited: [swap(PRELOAD, 'await Promise.allSettled(files.filter(', 'void Promise.allSettled(files.filter('), stageOnce],
  stageFailureThrows: [swap(PRELOAD, 'await Promise.allSettled(files', 'await Promise.all(files'), stageOnce],
  stageAskedEveryVisit: [swap(PRELOAD, 'store()?.setItem(HELD, version(files));', 'void 0;'), stageOnce],
  stageRunAsksAgain: [swap(PRELOAD, " recall(listed.filter(item => item.part === 'stage'));", ''), stageOnce],
  stageAnyVersion: [swap(PRELOAD, 'store()?.getItem(HELD) === version(files)', 'store()?.getItem(HELD)'), stageOnce],
  stageFailureKept: [swap(PRELOAD, 'if (files.every(file => fetched.has(file.url))) store()', 'store()'), stageOnce],
  stageUnderSaveData: [swap(PRELOAD, '{ if (saveData()) return; // 省流量', '{ // 省流量'), stageOnce],
  stageStoreThrows: [swap(PRELOAD, 'try { if (files.every(file => fetched.has(file.url))) store()?.setItem(HELD, version(files)); } catch { /* no storage */ }', 'if (files.every(file => fetched.has(file.url))) store()?.setItem(HELD, version(files));'), stageOnce],
  refetches: [swap(PRELOAD, '.filter(item => !fetched.has(item.url))', ''), runRules],
  sameMapAgain: [swap(PRELOAD, 'if (name === running) { wanted = name; return; }', '{ wanted = name; }'), runRules],
  overCounts: [swap(PRELOAD, 'const counted = Math.min(n, item.bytes - got);', 'const counted = n;'), runRules],
  failedStillOwed: [swap(PRELOAD, '    mine.total -= item.bytes - got;', ''), runRules],
  noAbort: [swap(PRELOAD, '    run?.abort();\n', ''), runRules],
  ignoresSaveData: [swap(PRELOAD, '    if (saveData()) return;', ''), runRules],
  progressUnderSaveData: [swap(PRELOAD, 'progress: () => { if (saveData()) return null; const work', 'progress: () => { const work'), runRules],
  neverIdle: [swap(PRELOAD, 'if (urgent || now()) { void start(name, urgent, !urgent); return; }', '{ void start(name, urgent, !urgent); return; }'), runRules],
  urgentWaits: [swap(PRELOAD, 'if (urgent || now()) { void start(name, urgent, !urgent); return; }', 'if (now()) { void start(name, urgent, !urgent); return; }'), runRules],
  urgentLobby: [swap(PRELOAD, 'withLobby = !lobbyDone && logo;', 'withLobby = !lobbyDone;'), runRules],
  idleOverRush: [swap(PRELOAD, ' && rush?.done !== false) void start(name);', ') void start(name);'), runRules],
  sameMapKeepsIdle: [swap(PRELOAD, '    if (name === running) { wanted = name; return; }', '    if (name === running) return;'), runRules],
  h1SixLanes: [swap(PRELOAD, "protocol === 'http/1.1' ? 2 : 6", "protocol === 'http/1.1' ? 6 : 6"), lanesRule], h2TwoLanes: [swap(PRELOAD, "protocol === 'http/1.1' ? 2 : 6", "protocol === 'http/1.1' ? 2 : 2"), lanesRule], h2EightLanes: [swap(PRELOAD, "protocol === 'http/1.1' ? 2 : 6", "protocol === 'http/1.1' ? 2 : 8"), lanesRule],
  protocolIgnored: [swap(PRELOAD, 'lanes = lanesFor(pageProtocol())', 'lanes = lanesFor()'), lanesRule], protocolNotNavigation: [swap(PRELOAD, "getEntriesByType?.('navigation')", "getEntriesByType?.('resource')"), lanesRule],
  lanesIgnored: [swap(PRELOAD, 'Array.from({ length: lanes }', 'Array.from({ length: 6 }'), lanesRule], urgentMoreLanes: [swap(PRELOAD, 'Array.from({ length: lanes }', 'Array.from({ length: Math.max(lanes, 8) }'), lanesRule],
  oldListRead: [swap(PRELOAD, 'if (listed?.schema === LIST_SCHEMA) for', 'if (listed) for'), listRules],
  listSchemaLoose: [swap(PRELOAD, 'if (listed?.schema === LIST_SCHEMA) for', 'if (listed?.schema !== undefined) for'), listRules],
  noYield: [swap(PRELOAD, '          if (busy()) { await pause(); continue; }\n', ''), yieldRule],
  yieldSkipsFile: [swap(PRELOAD, 'if (busy()) { await pause(); continue; }', 'if (busy()) { next++; await pause(); continue; }'), yieldRule],
  oldRunResumes: [swap(PRELOAD, 'while (next < fits.length && !signal.aborted) {', 'while (next < fits.length) {'), yieldRule],
  yieldToIgnored: [swap(PRELOAD, '    yieldTo(fn) { busy = fn; },', '    yieldTo() {},'), yieldRule],
  yieldAbortsInFlight: [swap(PRELOAD, 'if (busy()) { await pause(); continue; }', 'if (busy()) { run?.abort(); await pause(); continue; }'), yieldRule],
  idleRequeued: [swap(PRELOAD, '    if (name === wanted) return; // already waiting for its idle moment\n', ''), runRules],
  idleFetchesStale: [swap(PRELOAD, 'if (wanted === name && running !== name && rush', 'if (running !== name && rush'), runRules],
  idleRestarts: [swap(PRELOAD, 'if (wanted === name && running !== name && rush', 'if (wanted === name && rush'), runRules],
  lobbyDoneWithoutLobby: [swap(PRELOAD, "if (!signal.aborted && listed.some(item => item.part === 'lobby')) lobbyDone = true;", 'if (!signal.aborted && withLobby) lobbyDone = true;'), lobbyAfterLogin],
  lobbyNeverDone: [swap(PRELOAD, "if (!signal.aborted && listed.some(item => item.part === 'lobby')) lobbyDone = true;", ''), lobbyAfterLogin],
  mapFilesNotFirst: [swap(PRELOAD, '.files.toSorted((a, b) => rank(a[0]) - rank(b[0])))', '.files)'), listRules],
  mapFilesWrongOrder: [swap(PRELOAD, "['.rsw', '.gat', '.gnd']", "['.gnd', '.gat', '.rsw']"), listRules],
  mapFilesCaseSensitive: [swap(PRELOAD, 'path.toLowerCase().endsWith(ext)', 'path.endsWith(ext)'), listRules],
  restNotLast: [swap(PRELOAD, '.findIndex(ext => path.toLowerCase().endsWith(ext)) >>> 0', '.findIndex(ext => path.toLowerCase().endsWith(ext))'), listRules],
  servicesBeforeMap: [swap(PRELOAD, "  if (entered && services) try { for (const url of await services()) add(url, null, 'service'); } catch { /* a service module that did not load: its film loads when it opens */ }\n", '').replace("  if (map) try {\n", "  if (entered && services) try { for (const url of await services()) add(url, null, 'service'); } catch { /* x */ }\n  if (map) try {\n"), listRules],
  servicesWithoutLogin: [swap(PRELOAD, 'if (entered && services) try {', 'if (services) try {'), listRules],
  servicesThrow: [swap(PRELOAD, "add(url, null, 'service'); } catch { /* a service module that did not load: its film loads when it opens */ }", "add(url, null, 'service'); } finally { /* x */ }"), listRules],
  serviceFilmFirst: [swap(PRELOAD, '.flatMap(film => [film.poster, film.src])', '.flatMap(film => [film.src, film.poster])'), serviceRules],
  serviceForgeMissing: [swap(PRELOAD, '{ src: refineAssets.forgeLoop, poster: refineAssets.forgePoster }, ', ''), serviceRules],
  lobbyNotTagged: [swap(PRELOAD, "add(url, null, 'lobby')", 'add(url, null)'), listRules],
  doneBeforeSized: [swap(PRELOAD, "let state = { loaded: 0, total: 0, sized: false, done: false }, run", "let state = { loaded: 0, total: 0, sized: true, done: false }, run"), runRules],
  // R7 ②a 世界樹 NPC
  npcOnTrips: [swap(PRELOAD, '  if (entered && npcs) try {', '  if (npcs) try {'), listRules],
  npcOnlyWithMap: [swap(PRELOAD, '  if (entered && npcs) try {', '  if (map && entered && npcs) try {'), listRules],
  npcSprFirst: [swap(PRELOAD, '[{ url: `${RBL}${path}.act`, bytes: act }, { url: `${RBL}${path}.spr`, bytes: spr }]', '[{ url: `${RBL}${path}.spr`, bytes: spr }, { url: `${RBL}${path}.act`, bytes: act }]'), listRules],
  npcSizesSwapped: [swap(PRELOAD, '{ url: `${RBL}${path}.act`, bytes: act }', '{ url: `${RBL}${path}.act`, bytes: spr }'), listRules],
  npcUntagged: [swap(PRELOAD, "add(item.url, item.bytes, 'npc')", 'add(item.url, item.bytes)'), listRules],
  npcAfterServices: [swap(PRELOAD, "  if (entered && npcs) try { for (const item of await npcs()) add(item.url, item.bytes, 'npc'); } catch { /* not loaded: the NPCs load as they come into sight */ }\n", '').replace('  return items;\n}', "  if (entered && npcs) try { for (const item of await npcs()) add(item.url, item.bytes, 'npc'); } catch { /* x */ }\n  return items;\n}"), listRules],
  budget25: [swap(PRELOAD, 'export const BUDGET_BYTES = 50 * 1024 * 1024;', 'export const BUDGET_BYTES = 25 * 1024 * 1024;'), budgetRule],
};
for (const [name, [source, check]] of Object.entries(PRELOAD_BAD)) void test(`變異 ${name} 必須紅`, () => assert.rejects(() => load(source).then(check), red(name)));

// R5（R82：payon 整包 472 檔／25 MB 和 Legacy 自己的請求一起跑）：每張地圖的清單只有 Legacy 一個等一個要的地圖三檔＋地面／水面貼圖
// （MapLoader.js:164-266），模型與模型貼圖（:280-330）留給 Legacy；schema /2（頁面只讀 /2）。假 refs 照 mapReferences 的讀法（讀不到模型就不列它的貼圖）。
const GEN = fs.readFileSync(path.join(import.meta.dirname, 'generate-odin-rbl-prefetch.mjs'), 'utf8').replaceAll('\r\n', '\n')
  .replace("'../ops/ro-stack/dashboard/rbl-client-static.mjs'", `'${new URL('../ops/ro-stack/dashboard/rbl-client-static.mjs', import.meta.url)}'`)
  .replace("'./lib/odin-rbl-closure.mjs'", `'${new URL('./lib/odin-rbl-closure.mjs', import.meta.url)}'`);
async function genRule({ prefetchList }) {
  const names = ['data/m.rsw', 'data/m.gnd', 'data/m.gat', 'data/texture/ground.bmp', 'data/model/House.rsm', 'data/texture/house.bmp', 'data/model/tree.rsm'];
  const files = Object.fromEntries(names.map(name => [rblKeyOf(name), name])), reads = [];
  const refs = (map, read, aliases, name) => {
    const found = new Set([`data/${map}.rsw`, `data/${map}.gnd`, `data/${map}.gat`].map(name));
    read(name(`data/${map}.rsw`)); read(name(`data/${map}.gnd`));
    found.add(name('data/texture/ground.bmp'));
    for (const model of ['data/model/House.rsm', 'data/model/tree.rsm'].map(name)) { found.add(model); if (read(model) && model.endsWith('House.rsm')) found.add(name('data/texture/house.bmp')); }
    return { names: [...found].sort(), models: [] };
  };
  const list = prefetchList({ map: 'm', files, read: sha => { reads.push(sha); return Buffer.from(sha); }, size: sha => sha.length, refs });
  assert.deepEqual(list, { schema: 'odin-rbl-prefetch/2', map: 'm', bytes: 10 + 10 + 10 + 23, files: [['data/m.gat', 10], ['data/m.gnd', 10], ['data/m.rsw', 10], ['data/texture/ground.bmp', 23]] }, `只有三檔與地面貼圖 ${JSON.stringify(list)}`);
  assert.deepEqual(reads.sort(), ['data/m.gnd', 'data/m.rsw'], '模型檔不讀（它的貼圖也就不列）');
  assert.equal(prefetchList({ map: 'm', files, read: () => null, size: () => 0, refs: () => { throw new Error('bad rsw'); } }), null, '地圖檔讀不懂：沒有清單');
}
const rblKeyOf = name => name.toLowerCase();
void test('產生器：清單只有地圖三檔＋地面貼圖、schema /2', () => load(GEN).then(genRule));
for (const [name, from, to] of [['genModelsKept', 'for (const name of names.filter(name => !isModel(name))) {', 'for (const name of names) {'],
  ['genModelTexturesKept', '(!isModel(name) && has(name) ? read(', '(has(name) ? read('], ['genSchemaOld', "PREFETCH_SCHEMA = 'odin-rbl-prefetch/2'", "PREFETCH_SCHEMA = 'odin-rbl-prefetch/1'"],
  ['genModelCase', "name.toLowerCase().startsWith('data/model/')", "name.startsWith('data/model/House')"]])
  void test(`變異 ${name} 必須紅`, () => assert.rejects(() => load(swap(GEN, from, to)).then(genRule), red(name)));

void test('清單裡的路徑＝Legacy 會要的網址（伺服器認得、逐段編碼、反斜線轉正）', () => {
  const name = 'data\\texture\\\xc0\xaf\xc0\xfa\xc0\xce\xc5\xcd\xc6\xe4\xc0\xcc\xbd\xba/A b#.BMP';
  assert.equal(requestPath(name), 'data/texture/%C3%80%C2%AF%C3%80%C3%BA%C3%80%C3%8E%C3%85%C3%8D%C3%86%C3%A4%C3%80%C3%8C%C2%BD%C2%BA/A%20b%23.BMP');
  assert.equal(rblKeyOfPath(RBL + requestPath(name)), 'data/texture/\xc0\xaf\xc0\xfa\xc0\xce\xc5\xcd\xc6\xe4\xc0\xcc\xbd\xba/a b#.bmp', '伺服器解回同一個索引鍵');
});

// ── B：logo 彩條 ─────────────────────────────────────────────────────────
let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });
const CSS = read('idle-splash.css');
// 頁面：#game 已顯示（主畫面好了）、文件讀完；window.pre 是測試控制的預載進度（undefined＝沒有這個模組）。
async function splash(source, { pre, reduced = false, loading = false } = {}, fn) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: reduced ? 'reduce' : 'no-preference' });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.route('http://t/**', route => {
      const url = route.request().url();
      if (url.endsWith('/idle-splash.js')) return route.fulfill({ contentType: 'text/javascript', body: source });
      if (url.endsWith('/idle-splash.css')) return route.fulfill({ contentType: 'text/css', body: CSS });
      if (url.includes('/app-icon/')) return route.fulfill({ contentType: 'image/webp', body: fs.readFileSync(path.join(DASH, 'app-icon/idle-splash.webp')) });
      if (/\.mp3/.test(url)) return route.abort();
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/idle-splash.css"></head><body style="margin:0;background:#123"><main id="game"></main></body></html>' });
    });
    await page.clock.install({ time: 0 });
    await page.goto('http://t/?splash=1');
    await page.evaluate(([state, stillLoading]) => {
      window.state = state;
      if (state !== undefined) window.roOpeningPreload = { progress: () => window.state };
      if (stillLoading) Object.defineProperty(document, 'readyState', { configurable: true, get: () => window.docState ?? 'loading' });
    }, [pre, loading]);
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 30000));
    await page.addScriptTag({ url: 'http://t/idle-splash.js' });
    const look = () => page.evaluate(() => {
      const el = document.getElementById('splash');
      if (!el) return { gone: true };
      // 彩條那一列（logo 圖上 x 14.8%～85.2%、y 91.9%）有顏色的比例：只數落定的格（飛行中的在別處）。
      const canvas = el.querySelector('canvas'), dpr = canvas.width / innerWidth, B = 156, bx = (innerWidth - B) / 2, by = (innerHeight - B) / 2;
      const row = canvas.getContext('2d').getImageData(Math.round((bx + B * 0.148) * dpr), Math.round((by + B * 0.9195) * dpr), Math.round(B * 0.704 * dpr), 1).data;
      let lit = 0; for (let i = 0; i < row.length; i += 4) if (row[i + 3] > 128 && row[i + 1] > 60) lit++; // 彩條四色的綠都 > 60；深色底座是 18
      return { gone: false, pct: el.hasAttribute('data-pct') ? Number(el.dataset.pct) : null, bar: lit / (row.length / 4), full: el.classList.contains('s4'), out: el.classList.contains('sp-out') };
    });
    const at = async ms => { await page.clock.runFor(ms - await page.evaluate(() => performance.now() - window.t0p)); return look(); };
    await page.evaluate(() => { window.t0p = performance.now(); });
    const set = state => page.evaluate(value => { window.state = value; }, state);
    await fn({ page, look, at, set });
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}
const near = (value, want, tolerance, why) => assert.ok(Math.abs(value - want) <= tolerance, `${why}: ${value} ≉ ${want}`);

// 有預載：彩條依位元組比例落格、百分比只升不降；抓完才換完整 logo、接著淡出。
const follows = ({ at, set }) => (async () => {
  let seen = await at(1700); // 原動畫這時彩條已落了大半（1.3 秒起落）；閃光（1.05～1.47 秒）也過了
  assert.deepEqual([seen.pct, seen.bar], [null, 0], '還不知道要載多少：不顯示百分比、彩條不落');
  await set({ loaded: 0, total: 1000, sized: true, done: false });
  seen = await at(2400);
  assert.deepEqual([seen.pct, seen.full], [0, false], '0%：彩條空著、logo 不換');
  near(seen.bar, 0, 0.02, '0% 的彩條');
  await set({ loaded: 400, total: 1000, sized: true, done: false });
  seen = await at(3000);
  assert.equal(seen.pct, 40, '40%');
  near(seen.bar, 0.4, 0.06, '彩條落到 40%');
  await set({ loaded: 300, total: 1000, sized: true, done: false }); // 新一輪從頭算（換地圖）：畫面上的數字不倒退
  seen = await at(3200);
  assert.equal(seen.pct, 40, '百分比只升不降');
  assert.deepEqual([seen.gone, seen.out, seen.full], [false, false, false], '沒抓完：過了原本的 2.5 秒也留著');
  await set({ loaded: 1000, total: 1000, sized: true, done: true });
  seen = await at(3400);
  assert.equal(seen.pct, 100, '100%');
  near(seen.bar, 1, 0.06, '彩條落滿');
  seen = await at(3800);
  assert.ok(seen.gone || (seen.full && seen.out), `抓完：換完整 logo 後淡出 ${JSON.stringify(seen)}`);
  assert.equal((await at(4600)).gone, true, '淡出後移除');
})();
// r2（使用者 12/09）：沒有時間上限，慢但在動就一直等；整體 20 秒沒進度才淡出（彩條停在當時的進度、不假裝完成）。
const capped = ({ at, set }) => (async () => {
  let seen = await at(9000);
  assert.deepEqual([seen.gone, seen.out, seen.pct, seen.full], [false, false, 30, false], `9 秒（舊上限 6 秒之後）還在等 ${JSON.stringify(seen)}`); near(seen.bar, 0.3, 0.06, '彩條停在 30%');
  await set({ loaded: 400, total: 1000, sized: true, done: false }); seen = await at(28800); // 9 秒又動了：停滯從這裡重算
  assert.deepEqual([seen.gone, seen.out, seen.pct], [false, false, 40], `動過之後 19.8 秒沒進度：還在等 ${JSON.stringify(seen)}`); seen = await at(29200);
  assert.deepEqual([seen.out, seen.full], [true, false], `20 秒沒進度：淡出，不換成畫著滿條的完整 logo ${JSON.stringify(seen)}`); assert.equal((await at(29900)).gone, true);
})();
// 沒有預載（省流量模式 progress()＝null、沒東西要載、模組沒載到）：和原動畫一樣，不顯示百分比。
const original = ({ at }) => (async () => {
  let seen = await at(2000);
  near(seen.bar, 1, 0.06, '彩條照原動畫 1.3～1.9 秒落滿');
  assert.deepEqual([seen.pct, seen.full], [null, false], '不顯示百分比；2.08 秒前還沒換完整 logo');
  seen = await at(2400);
  assert.deepEqual([seen.full, seen.out], [true, false], '2.08 秒換完整 logo、2.52 秒前不收');
  seen = await at(2700);
  assert.ok(seen.gone || seen.out, '2.52 秒後主畫面好了就收');
  assert.equal((await at(3400)).gone, true);
})();
// 模組還沒執行（文件還在載）：先等，不當成沒有預載；文件讀完仍沒有才照原動畫。
const lateModule = ({ page, at }) => (async () => {
  let seen = await at(2000);
  assert.deepEqual([seen.pct, seen.bar], [null, 0], '文件還在載：彩條先不落');
  await page.evaluate(() => { window.docState = 'complete'; });
  seen = await at(2400);
  near(seen.bar, 1, 0.06, '文件讀完仍沒有預載模組：照原動畫落滿');
})();
// 減少動態：只淡入淡出、不顯示百分比，但同樣等預載（20 秒沒進度才放行）。
const calm = ({ at, set }) => (async () => {
  let seen = await at(1500);
  assert.deepEqual([seen.gone, seen.out, seen.pct === null || seen.pct >= 0], [false, false, true], '減少動態：還在抓就等');
  await set({ loaded: 10, total: 10, sized: true, done: true });
  seen = await at(1700);
  assert.ok(seen.gone || seen.out, '抓完就收');
})();
const SPLASH_RUNS = [
  ['有預載', follows, { pre: { loaded: 0, total: 0, sized: false, done: false } }],
  ['沒上限、20 秒沒進度才放行', capped, { pre: { loaded: 300, total: 1000, sized: true, done: false } }],
  ['省流量模式（進度是 null）', original, { pre: null }],
  ['沒東西要載', original, { pre: { loaded: 0, total: 0, sized: true, done: true } }],
  ['沒有預載模組', original, {}],
  ['模組還沒執行', lateModule, { loading: true }],
  ['減少動態', calm, { pre: { loaded: 0, total: 10, sized: true, done: false }, reduced: true }],
];
for (const [name, check, options] of SPLASH_RUNS) void test(`logo 讀條：${name}`, { timeout: 120000 }, () => splash(SPLASH, options, check));
const SPLASH_BAD = {
  barIgnoresProgress: [swap(SPLASH, 'fr=!pv?1:!pv.sized?0:pv.total>0?pv.loaded/pv.total:1;', 'fr=1;'), 0],
  unsizedCountsAsDone: [swap(SPLASH, 'fr=!pv?1:!pv.sized?0:pv.total>0?pv.loaded/pv.total:1;', 'fr=!pv?1:pv.total>0?pv.loaded/pv.total:1;'), 0],
  emptyListHolds: [swap(SPLASH, 'fr=!pv?1:!pv.sized?0:pv.total>0?pv.loaded/pv.total:1;', 'fr=!pv?1:!pv.sized?0:pv.total>0?pv.loaded/pv.total:0;'), 3],
  seatsAllAtOnce: [swap(SPLASH, 'while(nr<NS&&fr>=(nr+1)/NS)', 'while(nr<NS&&fr>0)'), 0],
  pctFalls: [swap(SPLASH, 'if(pn>pct){pct=pn;', '{pct=pn;'), 0],
  pctBeforeSized: [swap(SPLASH, 'if(pv&&pv.sized&&pv.total>0){var pn', 'if(pv){var pn'), 0],
  pctForEmptyList: [swap(SPLASH, 'if(pv&&pv.sized&&pv.total>0){var pn', 'if(pv&&pv.sized){var pn'), 3],
  logoBeforeFull: [swap(SPLASH, 'if(!full&&nr>=NS&&t>=SE1+260&&t>=last+DUR+100)', 'if(!full&&t>=SE1+260)'), 0],
  logoTooEarly: [swap(SPLASH, 'if(!full&&nr>=NS&&t>=SE1+260&&t>=last+DUR+100)', 'if(!full&&nr>=NS&&t>=last+DUR+100)'), 2],
  logoWhileSeatsFly: [swap(SPLASH, 'if(!full&&nr>=NS&&t>=SE1+260&&t>=last+DUR+100)', 'if(!full&&nr>=NS&&t>=SE1+260)'), 0],
  leavesWhileLoading: [swap(SPLASH, 'if(busy?n-beat>=STALL:(', 'if((busy&&n-beat>=STALL)||('), 6],
  leavesBeforeLogo: [swap(SPLASH, '(t>=MIN&&ready()&&full)', '(t>=MIN&&ready())'), 0],
  noCap: [swap(SPLASH, 'if(busy?n-beat>=STALL:', 'if(busy?false:'), 1],
  capTooLong: [swap(SPLASH, 'STALL=20000,', 'STALL=22000,'), 1],
  capTooShort: [swap(SPLASH, 'if(busy?n-beat>=STALL:(t>=MAX||', 'if(busy?t>=6000:(t>=MAX||'), 1],
  fullLogoAtCap: [swap(SPLASH, 'hush();if(full)el.classList.add("s4");', 'hush();el.classList.add("s4");'), 1],
  moduleNeverAwaited: [swap(SPLASH, 'd.readyState==="complete"?null:WAIT', 'null'), 5],
  moduleAwaitedForever: [swap(SPLASH, 'd.readyState==="complete"?null:WAIT', 'WAIT'), 5],
  calmNeverFull: [swap(SPLASH, 'if(calm){full=true;el.classList.add("s4")}', 'if(calm){el.classList.add("s4")}'), 6],
  paintStopsEarly: [swap(SPLASH, 'if(!done&&(t<SE1+600||!full))requestAnimationFrame(paint)}', 'if(!done&&t<SE1+600)requestAnimationFrame(paint)}'), 0],
};
for (const [name, [source, run]] of Object.entries(SPLASH_BAD)) {
  void test(`變異 ${name} 必須紅`, { timeout: 120000 }, () => assert.rejects(() => splash(source, SPLASH_RUNS[run][2], SPLASH_RUNS[run][1]), red(name)));
}

// ── C：真頁面接線 ────────────────────────────────────────────────────────
// 真 index.html＋fixture 伺服器（已登入、角色在 g8l_hub）。樹裡的清單與檔案由測試回答並記下請求時 logo 還在不在。
async function realPage({ splashOn, saveData = false, app = null, press = false }) {
  const fixture = createFixture({ realPage: { index: read('index.html'), registry: read('world-tree/registry.generated.mjs') }, services: [] });
  await new Promise(resolve => fixture.server.listen(0, '127.0.0.1', resolve));
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const requests = [];
  try {
    if (saveData) await context.addInitScript(() => Object.defineProperty(navigator, 'connection', { configurable: true, get: () => ({ saveData: true }) }));
    // logo 上的百分比每變一次記一筆（logo 一出現就開始看，不等頁面載完）。
    await context.addInitScript(() => { window.pcts = []; new MutationObserver(() => { const pct = document.getElementById('splash')?.dataset.pct; if (pct !== undefined && Number(pct) !== window.pcts.at(-1)) window.pcts.push(Number(pct)); }).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-pct'] }); });
    const page = await context.newPage();
    // 烘焙光照（G8L-211 畫面增強）不在這裡驗：本機 public/ 有沒有烘焙 PNG 不該改變這裡的位元組（烘焙預載見 test-g211-odin-gfx.mjs）
    await context.route('**/ro/client/gfx-bake/manifest.json*', route => route.fulfill({ contentType: 'application/json', body: '{"maps":{}}' }));
    await context.route('**/ro/client/rbl/prefetch/*.json', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ schema: 'odin-rbl-prefetch/2', files: [['data/g8l_hub.rsw', 3000], ['data/texture/hub.bmp', 2000]] }) }));
    // R7：世界樹的 NPC（odin-hub-npcs.mjs）換成一組小夾具：清單排在地圖三檔之後（act 先、spr 後）
    await context.route('**/odin-hub-npcs.mjs*', route => route.fulfill({ contentType: 'text/javascript', body: "export const HUB_NPCS = { map: 'g8l_hub', arrival: [200, 170], npcs: [[19017, 200, 170, 'data/sprite/npc/tw_t', 100, 50]] };" }));
    await context.route('**/ro/client/rbl/data/**', async route => {
      requests.push({ path: new URL(route.request().url()).pathname, splash: await page.evaluate(() => document.getElementById('splash') !== null).catch(() => null) });
      return route.fulfill({ contentType: 'application/octet-stream', body: Buffer.alloc(route.request().url().endsWith('.rsw') ? 3000 : 2000) });
    });
    if (press) await context.addInitScript(() => { window.requestIdleCallback = () => 0; }); // 閒置永遠輪不到：只剩按下開眼那一條路
    if (app) await routePlayerPage(context, app);
    // logo 的時鐘由測試推：機器再忙，logo 也不會在登入狀態回來之前自己播完（否則預抓會改走閒置那條路，和這裡要驗的無關）。
    if (splashOn) { await page.clock.install({ time: 0 }); await page.clock.pauseAt(1000); }
    await page.goto(`http://127.0.0.1:${fixture.server.address().port}/${splashOn ? '?splash=1' : ''}`);
    if (splashOn) {
      // 先一次推 1 ms（頁面自己的零延遲計時器照跑），等清單裡的檔都要過了、或推滿 1.5 秒，才用 50 ms 一步把 logo 播完。
      for (let i = 0; await page.evaluate(() => document.getElementById('splash') !== null); i++) await page.clock.runFor(i < 1500 && requests.length < 4 ? 1 : 50);
      await page.clock.resume();
    }
    await page.locator('#selectEnter').waitFor({ state: 'visible' });
    const pcts = [];
    if (press) {
      const idleRequests = requests.length;
      await page.click('#selectEnter');
      await page.waitForFunction(() => !document.getElementById('game').classList.contains('hidden') && document.getElementById('odinEyeToggle') !== null, null, { timeout: 20000 });
      // 狀態（角色所在地圖）進來前按的那次不算：每 0.5 秒再按（關→半開→全開→關，每輪都有一次「開」）；沒接線時等不到，照樣回報（由呼叫端判紅）
      for (let i = 0; i < 40 && requests.length === idleRequests; i++) { await page.evaluate(() => document.getElementById('odinEyeToggle').click()); await page.waitForFunction(() => window.roOpeningPreload?.progress()?.done === true, null, { timeout: 500 }).catch(() => {}); }
      return { requests, pcts, idleRequests, progress: await page.evaluate(() => window.roOpeningPreload?.progress()) };
    }
    if (splashOn) {
      await page.waitForFunction(() => !document.getElementById('splash'), null, { timeout: 20000 });
      pcts.push(...await page.evaluate(() => window.pcts));
    } else await page.waitForFunction(() => window.roOpeningPreload?.progress()?.done === true || window.roOpeningPreload?.progress() === null, null, { timeout: 20000 });
    return { requests, pcts, progress: await page.evaluate(() => window.roOpeningPreload?.progress()) };
  } finally { await context.close(); await new Promise(resolve => fixture.server.close(resolve)); }
}
const wired = async app => {
  const run = await realPage({ splashOn: true, app });
  assert.deepEqual(run.requests.map(r => r.path).sort(), ['/ro/client/rbl/data/g8l_hub.rsw', '/ro/client/rbl/data/texture/hub.bmp'], 'logo 期間抓了自己角色地圖清單裡的檔；世界樹整包 NPC 不列（web-perf-cold：視野內的由舞台 prime 載）');
  assert.ok(run.requests.every(r => r.splash === true), `請求發出時 logo 還在播 ${JSON.stringify(run.requests)}`);
  assert.deepEqual([run.progress.loaded, run.progress.total, run.progress.done], [3656828, 3656828, true], '進度＝清單位元組（web-perf-cold：不含整包 NPC；first-visit：含舞台 3067651＋415391（G8L-211 iphone-hang merge #911 後重產打包檔））');
  assert.ok(run.pcts.length > 0 && run.pcts.at(-1) === 100 && run.pcts.every((p, i) => i === 0 || p >= run.pcts[i - 1]), `百分比單調遞增到 100：${run.pcts}`);
};
void test('真頁面：logo 期間預抓自己角色的地圖、百分比單調到 100；沒有 logo 時閒置預抓；省流量模式不抓', { timeout: 240000 }, async () => {
  await wired(null);
  const idle = await realPage({ splashOn: false });
  assert.deepEqual(idle.requests.map(r => r.path).sort((a, b) => a.localeCompare(b)), ['/ro/client/rbl/data/g8l_hub.rsw', '/ro/client/rbl/data/texture/hub.bmp'], '沒播 logo（自動化瀏覽器）：閒置時照樣預抓地圖；世界樹 NPC 只在 logo 那輪抓（web-perf-bisect）');
  const saver = await realPage({ splashOn: true, saveData: true });
  assert.deepEqual([saver.requests.length, saver.pcts, saver.progress], [0, [], null], '省流量模式：不抓、不顯示百分比');
});
// 按下開眼：不等閒置、立刻抓（閒置那條路在這裡永遠輪不到）。
const pressed = async app => {
  const run = await realPage({ splashOn: false, press: true, app });
  assert.equal(run.idleRequests, 0, '還沒按：閒置沒輪到，什麼都沒抓');
  assert.deepEqual(run.requests.map(r => r.path).sort(), ['/ro/client/rbl/data/g8l_hub.rsw', '/ro/client/rbl/data/texture/hub.bmp'], '按下開眼就抓自己角色地圖清單裡的檔（急件只列地圖，R7）');
};
void test('真頁面：按下開眼立刻抓地圖（不等閒置）', { timeout: 240000 }, () => pressed(null));
void test('變異 pressNeverFetches（按下開眼不交給預載）必須紅', { timeout: 240000 }, () =>
  assert.rejects(() => pressed(swap(APP, "  if (on && lastState?.character?.map) globalThis.roOpeningPreload?.map(lastState.character.map, true);", '')), red('pressNeverFetches')));
void test('變異 pressNotUrgent（按下開眼仍排閒置）必須紅', { timeout: 240000 }, () =>
  assert.rejects(() => pressed(swap(APP, "globalThis.roOpeningPreload?.map(lastState.character.map, true);", 'globalThis.roOpeningPreload?.map(lastState.character.map);')), red('pressNotUrgent')));
void test('變異 appNeverTells（app.js 不把地圖交給預載）必須紅', { timeout: 240000 }, () =>
  assert.rejects(() => wired(swap(APP, "  globalThis.roOpeningPreload?.map(session.account ? session.character?.map ?? null : null);", '')), red('appNeverTells')));

// 舞台檔只抓一次（上面 stageOnce）的接線：app.js 的 loadOdinRblStage 原樣拿來跑，真的 opening-preload.mjs。瀏覽器看到的順序：預載那條先整個抓完，才輪到匯入
async function stageOrder(app) {
  const from = app.indexOf('let odinRblLoad = null;'), fn = app.slice(from, app.indexOf('\n}\n', from) + 3); assert.ok(from > 0 && fn.includes('function loadOdinRblStage()'), '拿得到載入函式');
  const context = await browser.newContext(), log = [];
  try {
    await context.route('**/*', async route => {
      const request = route.request(), file = new URL(request.url()).pathname, js = body => route.fulfill({ contentType: 'text/javascript', body });
      if (file === '/') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><script type="module">import '/opening-preload.mjs'; window.warned = []; console.warn = (...a) => window.warned.push(a.map(String).join(' ')); let odinRblStage = null; const pageAudioContext = () => null; ${fn} window.done = loadOdinRblStage().then(stage => Boolean(stage));</script>` });
      if (file.startsWith('/odin-rbl-bundle/')) { const row = { file: file.split('/').at(-1), type: request.resourceType(), from: performance.now(), to: Infinity }; log.push(row); await new Promise(resolve => setTimeout(resolve, 300)); await js(file.endsWith('odin-rbl-stage.js') ? 'export const createRblStage = () => ({});' : ''); row.to = performance.now(); return undefined; }
      if (file === '/lobby-stage.mjs') return js('export const currentGuardian = () => null, sceneryCovered = () => false;');
      if (file.endsWith('scope.json')) return route.fulfill({ contentType: 'application/json', body: '{"scope":{}}' });
      const source = path.join(DASH, file.slice(1)); return file.endsWith('js') && fs.existsSync(source) ? js(fs.readFileSync(source, 'utf8')) : route.fulfill({ status: 404, body: '' });
    });
    const page = await context.newPage(); await page.goto('http://stage.test/'); assert.deepEqual(await page.evaluate(async () => [await window.done, window.warned]), [true, []], '舞台載得起來');
    const mine = log.filter(row => row.file === 'odin-rbl-stage.js'), pre = mine.find(row => row.type === 'fetch'), own = mine.find(row => row.type === 'script'); // 攔截請求時瀏覽器不用快取，所以匯入那次也看得到
    assert.ok(pre && own && own.from >= pre.to, `先抓完才匯入：${JSON.stringify(mine)}`);
  } finally { await context.close(); }
}
void test('真頁面：app.js 載舞台先等預載那一條抓完才匯入', { timeout: 120000 }, () => stageOrder(APP));
void test('變異 importDoesNotWait（不等就匯入：iPhone 又抓兩次）必須紅', { timeout: 120000 }, () =>
  assert.rejects(() => stageOrder(swap(APP, "Promise.resolve(globalThis.roOpeningPreload?.stage()).then(() => import('./odin-rbl-bundle/odin-rbl-stage.js'))", "import('./odin-rbl-bundle/odin-rbl-stage.js')")), red('importDoesNotWait')));

// R3 審查 2(c)：掛機換地圖的閒置預抓只在本次登入開過奧丁之眼之後（沒開過眼不多花流量）。
// 記下頁面交給預載的每張地圖（包住 roOpeningPreload.map）；狀態推送收到新地圖、app 的處理（同步）跑完後才看，不靠等秒數。
async function eyeGate(app) {
  const fixture = createFixture({ realPage: { index: read('index.html'), registry: read('world-tree/registry.generated.mjs') }, services: [] });
  await new Promise(resolve => fixture.server.listen(0, '127.0.0.1', resolve));
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    await context.addInitScript(() => {
      window.told = []; window.pushed = [];
      let pre;
      Object.defineProperty(window, 'roOpeningPreload', { configurable: true, get: () => pre, set: value => { const map = value.map; pre = { ...value, map: (name, urgent) => { window.told.push(name); return map(name, urgent); } }; } });
    });
    const page = await context.newPage();
    if (app) await routePlayerPage(context, app);
    await page.goto(`http://127.0.0.1:${fixture.server.address().port}/`);
    await page.locator('#selectEnter').waitFor({ state: 'visible' });
    await page.click('#selectEnter');
    await page.waitForFunction(() => !document.getElementById('game').classList.contains('hidden') && document.getElementById('odinEyeToggle') !== null && window.told.includes('g8l_hub'), null, { timeout: 20000 });
    // 頁面的狀態串流（state-delta.js StateEventSource）每個事件同步交給 app 處理；處理完才記下這個事件帶的地圖。
    await page.evaluate(() => {
      const proto = window.StateDelta.StateEventSource.prototype, emit = proto.emit;
      proto.emit = function (type, event) { emit.call(this, type, event); try { const data = typeof event?.data === 'string' ? JSON.parse(event.data) : event?.data; if (data?.state?.character?.map) window.pushed.push(data.state.character.map); } catch { /* not JSON */ } };
    });
    fixture.state.map = 'prt_fild08'; fixture.state.rev += 1;
    await page.waitForFunction(() => window.pushed.includes('prt_fild08'), null, { timeout: 20000 });
    assert.deepEqual(await page.evaluate(() => window.told.filter(name => name !== 'g8l_hub')), [], '沒開過眼：換地圖不交給預載');
    for (let i = 0; i < 40 && !(await page.evaluate(() => window.told.includes('prt_fild08'))); i++) { await page.evaluate(() => document.getElementById('odinEyeToggle').click()); await page.waitForFunction(() => window.told.includes('prt_fild08'), null, { timeout: 500 }).catch(() => {}); }
    fixture.state.map = 'pay_fild01'; fixture.state.rev += 1;
    await page.waitForFunction(() => window.pushed.includes('pay_fild01'), null, { timeout: 20000 });
    assert.ok(await page.evaluate(() => window.told.includes('pay_fild01')), `開過眼之後：換地圖交給預載 ${await page.evaluate(() => window.told)}`);
  } finally { await context.close(); await new Promise(resolve => fixture.server.close(resolve)); }
}
void test('真頁面：沒開過奧丁之眼不預抓換到的地圖，開過之後才抓', { timeout: 240000 }, () => eyeGate(null));
void test('變異 mapChangeUngated（沒開過眼也預抓）必須紅', { timeout: 240000 }, () =>
  assert.rejects(() => eyeGate(swap(APP, 'if (state.character?.map && odinEyeSeen) globalThis', 'if (state.character?.map) globalThis')), red('mapChangeUngated')));
void test('變異 eyeNeverSeen（開眼不記下）必須紅', { timeout: 240000 }, () =>
  assert.rejects(() => eyeGate(swap(APP, '  if (on) odinEyeSeen = true;\n', '')), red('eyeNeverSeen')));
// R3／R2g：海姆達爾過場一開始（彩虹橋兩條送出路徑都在 preflightAccepted 開始過場，app.js ensureWorldMapTravelPresentation）就預載目的地地圖
// （同一套預載、急件）；沒開過眼、省流量模式不抓。走真頁面的真過場狀態機（open → beginSubmission → preflightAccepted）。
// bridge-hold R4（取代 R3 過場上的白色細線，使用者裁定）：同一刻也讓引擎先載目的地（舞台 prime；眼開著一律、關著只在不省流量時）；
// 影片拿到定格條件 travelHold（眼開著才有）：引擎還在載就不放行，進度條＝引擎進度與下載位元組（90%）取大、只增不減，文字「正在進入 <地名>　NN%」。
// 舞台在這個頁面沒有素材樹，換成記錄呼叫的假舞台（只替換 odinRblStage 這個全域，app.js 的接線照跑）。
async function bridge(app, { eye = true, saveData = false, closed = false, playing = false, arrive = false, to = 'pay_fild01' } = {}) {
  const fixture = createFixture({ realPage: { index: read('index.html'), registry: read('world-tree/registry.generated.mjs') }, services: [] });
  await new Promise(resolve => fixture.server.listen(0, '127.0.0.1', resolve));
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const lists = [];
  try {
    await context.addInitScript(() => {
      window.told = [];
      let pre;
      Object.defineProperty(window, 'roOpeningPreload', { configurable: true, get: () => pre, set: value => { const map = value.map; pre = { ...value, map: (name, urgent) => { window.told.push([name, urgent === true]); return map(name, urgent); }, yieldTo: fn => { window.yieldFn = fn; value.yieldTo(fn); } }; } });
    });
    if (saveData) await context.addInitScript(() => Object.defineProperty(navigator, 'connection', { configurable: true, get: () => ({ saveData: true }) }));
    let release; const held = new Promise(resolve => { release = resolve; });
    await context.route('**/ro/client/rbl/prefetch/*.json', route => { const map = path.basename(new URL(route.request().url()).pathname, '.json'); lists.push(map); return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ schema: 'odin-rbl-prefetch/2', files: map === 'pay_fild01' ? [['data/pay_fild01.rsw', 3000], ['data/texture/p.bmp', 2000]] : [] }) }); });
    await context.route('**/ro/client/rbl/data/**', async route => { await held; return route.fulfill({ contentType: 'application/octet-stream', body: Buffer.alloc(route.request().url().endsWith('.rsw') ? 3000 : 2000) }); });
    if (app) await routePlayerPage(context, app);
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${fixture.server.address().port}/`);
    await page.locator('#selectEnter').waitFor({ state: 'visible' });
    await page.click('#selectEnter');
    await page.waitForFunction(() => !document.getElementById('game').classList.contains('hidden') && document.getElementById('odinEyeToggle') !== null, null, { timeout: 20000 });
    if (eye) for (let i = 0; i < 40 && !(await page.evaluate(() => window.told.some(([, urgent]) => urgent))); i++) { await page.evaluate(() => document.getElementById('odinEyeToggle').click()); await page.waitForFunction(() => window.told.some(([, urgent]) => urgent), null, { timeout: 500 }).catch(() => {}); }
    const before = await page.evaluate(() => window.told.length);
    // 假舞台：記下 prime；mapState／loadPercent 由測試改。眼關著＝odinSightWanted false（app.js 的全域）。
    if (playing) await page.evaluate(() => { window.filmPlays = true; });
    await page.evaluate(isClosed => {
      const fake = window.fakeStage = { primed: [], state: 'loading', percent: 40, prime(name) { this.primed.push(name); }, mapState() { return this.state; }, loadPercent() { return this.percent; } };
      odinRblStage = new Proxy(fake, { get: (target, key) => (key in target ? target[key] : () => undefined) });
      if (isClosed) odinSightWanted = false;
    }, closed);
    // 彩虹橋：確認傳送 → 伺服器受理 → 過場開始（ensureWorldMapTravelPresentation、worldMapTravelPresentation 是 app.js 的全域宣告）。影片交給記錄器（這頁沒有影片素材）。
    const accepted = await page.evaluate(async mapId => {
      const p = await ensureWorldMapTravelPresentation();
      heimdallMedia.play = (destination, hold) => { window.holdArg = hold; if (window.filmPlays) { const o = document.getElementById('worldMapTravelCinematic'); o.classList.remove('hidden'); o.dataset.presentation = 'playing'; } return new Promise(resolve => { window.endFilm = resolve; }); };
      p.open(); p.beginSubmission();
      const stop = heimdallMedia.stop; window.stops = 0; heimdallMedia.stop = () => { window.stops++; return stop(); }; // 過場開始之後才數
      return p.preflightAccepted({ mapId, name: '斐揚原野' });
    }, to);
    // R5：Native 的抵達（正式機確認後 0.03～0.2 s 就到）：眼開著（影片等地圖）不收片，影片播完才算抵達完成；眼關著照舊收片。
    if (arrive) {
      await page.evaluate(() => { const o = document.getElementById('worldMapOverlay'); window.stages = []; new MutationObserver(records => { for (const r of records) window.stages.push(r.oldValue); window.stages.push(o.dataset.travelState); }).observe(o, { attributes: true, attributeOldValue: true, attributeFilter: ['data-travel-state'] }); });
      const seen = await page.evaluate(() => { const ok = worldMapTravelPresentation.authoritativeArrival('pay_fild01', '斐揚原野');
        return { ok, stops: window.stops, waiting: document.getElementById('worldMapOverlay').dataset.travelWaiting ?? null, state: worldMapTravelPresentation.state }; });
      // R5：關注頁面（currentWebInterest）一變，狀態串流就重開、眼的視野跟著重進地圖（約 1 秒黑）。影片等地圖時：地圖還在載不換（重開會讓 Legacy 的載入作廢），
      // 載完就在影片後面換；片尾關世界地圖時關注頁面已經一樣，不再重開。
      const look = () => page.evaluate(() => [window.restarts, currentWebInterest()]);
      await page.evaluate(() => { const r = restartStatePolling; window.restarts = 0; restartStatePolling = (...a) => { window.restarts++; return r(...a); }; document.querySelector('[data-tab="hunt"]')?.classList.add('active'); document.getElementById('worldMapOverlay').classList.remove('hidden'); });
      await page.waitForTimeout(400); const loading = await look();
      await page.evaluate(() => { window.fakeStage.state = 'ready'; }); await page.waitForTimeout(400); const loaded = await look();
      await page.evaluate(() => window.endFilm?.()); await page.waitForTimeout(50);
      return { ...seen, afterFilm: await page.evaluate(() => window.stages.includes('ARRIVED')), interest: { loading, loaded, closed: await look() } };
    }
    // C-1 的 3 秒期限：影片正在播（還沒到 3.5 秒定格）不算卡住，不收；過了期限再看一次。
    if (playing) { await page.waitForTimeout(3300); return { stops: await page.evaluate(() => window.stops), waiting: await page.evaluate(() => document.getElementById('worldMapOverlay').dataset.travelWaiting ?? null) }; }
    assert.equal(accepted, true, 'nonvacuous: 過場開始了');
    const told = await page.evaluate(n => window.told.slice(n), before);
    const primed = await page.evaluate(() => window.fakeStage.primed);
    const passed = await page.evaluate(() => (window.holdArg ? Object.keys(window.holdArg).sort().join() : window.holdArg === null ? null : 'none'));
    // 定格條：直接驅動影片拿到的那一份（hold.paint 就是影片停在 3.5 秒時每格呼叫的）。
    let bar = null;
    if (passed === 'paint,ready') {
      const look = () => page.evaluate(() => { const o = document.getElementById('worldMapTravelCinematic'), s = document.getElementById('worldMapTravelCinematicStatus'), after = getComputedStyle(o, '::after');
        return { on: o.hasAttribute('data-hold'), load: o.style.getPropertyValue('--travel-load'), text: s.textContent, shown: !s.classList.contains('hidden'), bottom: after.bottom, width: after.width, gold: after.backgroundImage.includes('236, 201, 124') }; });
      const step = (fn, arg) => page.evaluate(([f, a]) => { new Function('a', f)(a); window.holdArg.paint(true); }, [fn, arg]);
      bar = { readyWhileLoading: await page.evaluate(() => window.holdArg.ready()) };
      await step('return 0;'); bar.at40 = await look();
      await step('fakeStage.percent = a;', 30); bar.lower = (await look()).load;
      release();
      if (!saveData) await page.waitForFunction(() => window.roOpeningPreload.progress()?.done === true, null, { timeout: 10000 });
      await step('return 0;'); bar.bytes = (await look()).load;
      await step('fakeStage.percent = a;', 100); bar.cap = (await look()).load;
      await step('fakeStage.state = "ready";'); bar.ready = { ...(await look()), readyNow: await page.evaluate(() => window.holdArg.ready()) };
      await page.evaluate(() => window.holdArg.paint(false)); bar.off = await look();
      await page.evaluate(() => { fakeStage.state = 'loading'; fakeStage.percent = 5; }); await step('return 0;'); bar.again = (await look()).load;
      bar.closedHold = await page.evaluate(() => { odinSightWanted = false; return travelHold({ mapId: 'pay_fild01', name: '斐揚原野' }); });
    }
    release();
    // R5：預載讓路的判斷＝舞台 Legacy 正在載地圖（app.js 登入時交給 yieldTo）。
    const yielding = await page.evaluate(() => { const was = window.yieldFn?.(); fakeStage.loading = () => true; return [was, window.yieldFn?.()]; });
    return { told, lists, primed, passed, bar, yielding, name: await page.evaluate(() => mapDisplayName('pay_fild01', '斐揚原野')) };
  } finally { await context.close(); await new Promise(resolve => fixture.server.close(resolve)); }
}
const bridged = async app => {
  const run = await bridge(app);
  // 只看目的地：目前地圖（g8l_hub）的閒置預載在負載下可能晚到這段（07:18 全檔跑過一次），那不是過場交的
  assert.deepEqual(run.told.filter(([name]) => name === 'pay_fild01'), [['pay_fild01', true]], `過場一開始就把目的地交給預載（急件）${JSON.stringify(run.told)}`);
  assert.ok(run.lists.includes('pay_fild01'), `目的地地圖的清單有要 ${run.lists}`);
  assert.deepEqual(run.primed, ['pay_fild01'], `過場一開始引擎就先載目的地 ${JSON.stringify(run.primed)}`);
  assert.equal(run.passed, 'paint,ready', `眼開著：影片拿到定格條件 ${run.passed}`);
  const b = run.bar;
  assert.equal(b.readyWhileLoading, false, '引擎還在載：不放行');
  const { bottom, width, ...at40 } = b.at40;
  assert.deepEqual(at40, { on: true, load: '0.4', text: `正在進入 ${run.name}　40%`, shown: true, gold: true }, `定格時金色進度條、文字＝地名＋引擎進度 ${JSON.stringify(b.at40)}`);
  assert.deepEqual([bottom, width], ['12%', '66%'], '進度條在底部 12%、寬 66%（這頁沒放影片，過場層藏著，算出值是百分比）');
  assert.equal(b.lower, '0.4', '進度只增不減（引擎回報變小也不倒退）');
  assert.equal(b.bytes, '0.9', `下載完而引擎還在載：下載位元組算到 90% ${b.bytes}`);
  assert.equal(b.cap, '0.99', `引擎回報 100% 但還沒載完（onLoad 前）：停在 99% ${b.cap}`);
  assert.deepEqual([b.ready.load, b.ready.text, b.ready.readyNow], ['1', `正在進入 ${run.name}　100%`, true], `引擎載完：100%、放行 ${JSON.stringify(b.ready)}`);
  assert.deepEqual([b.off.on, b.off.shown], [false, false], `續播：進度條與文字收掉 ${JSON.stringify(b.off)}`);
  assert.equal(b.again, '0.9', `下一次定格重新算（目前下載完 90%，不沿用上一次的 100%）${b.again}`);
  assert.equal(b.closedHold, null, '眼關著：影片不等地圖');
  assert.deepEqual(run.yielding, [false, true], `預載讓路跟著舞台 loading() ${JSON.stringify(run.yielding)}`);
};
void test('真頁面：彩虹橋過場一開始就預載目的地地圖、引擎先載、3.5 秒定格的進度條', { timeout: 240000 }, () => bridged(null));
void test('真頁面：彩虹橋——沒開過眼不預載、省流量模式不抓；省流量時開著眼引擎照載、關著眼不載', { timeout: 240000 }, async () => {
  const noEye = await bridge(null, { eye: false });
  assert.deepEqual([noEye.told, noEye.lists.includes('pay_fild01'), noEye.primed, noEye.passed], [[], false, [], null], `沒開過眼：過場不預載、引擎不先載、影片不等 ${JSON.stringify(noEye)}`);
  const saver = await bridge(null, { saveData: true });
  assert.deepEqual([saver.lists.includes('pay_fild01'), saver.primed], [false, ['pay_fild01']], `省流量、眼開著：不預抓，引擎照載（抵達本來就要載）${JSON.stringify(saver)}`);
  const saverClosed = await bridge(null, { saveData: true, closed: true });
  assert.deepEqual([saverClosed.primed, saverClosed.passed], [[], null], `省流量、眼關著：引擎不先載、影片不等 ${JSON.stringify(saverClosed)}`);
});
const notCut = async app => { const run = await bridge(app, { playing: true }); assert.deepEqual(run, { stops: 0, waiting: null }, `影片在播：3 秒期限不收掉過場 ${JSON.stringify(run)}`); };
void test('真頁面：彩虹橋——影片在播時 C-1 的 3 秒期限不收過場（定格在 3.5 秒才到得了）', { timeout: 240000 }, () => notCut(null));
void test('變異 capCutsFilm（3 秒期限照收在播的影片）必須紅', { timeout: 240000 }, () =>
  assert.rejects(() => notCut(swap(APP, 'setTimeout(() => { if (!filmPlaying()) releaseWorldMapTravelBlock(); }, 3000);', 'setTimeout(releaseWorldMapTravelBlock, 3000);')), red('capCutsFilm')));
void test('變異 filmPlayingNever（判不出影片在播）必須紅', { timeout: 240000 }, () =>
  assert.rejects(() => notCut(swap(APP, "return !film.classList.contains('hidden') && film.dataset.presentation === 'playing';", 'return false;')), red('filmPlayingNever')));
// R5：抵達不收「等地圖的影片」（眼開著）；眼關著照舊收片、放鎖。
const arrivalRule = async app => {
  const { interest, ...held } = await bridge(app, { playing: true, arrive: true });
  assert.deepEqual(held, { ok: true, stops: 0, waiting: null, state: 'TELEPORT_CONFIRMED', afterFilm: true }, `眼開著：抵達不收片，影片播完才完成抵達 ${JSON.stringify(held)}`);
  const { loading, loaded, closed: shut } = interest;
  assert.notEqual(loading[1], loaded[1], `nonvacuous：關世界地圖前後關注頁面不同 ${JSON.stringify(interest)}`);
  assert.deepEqual([loading[0], loaded[0], shut[1]], [0, 1, loaded[1]], `眼開著：地圖載完才在影片後換關注頁面（重開串流一次），片尾不再換 ${JSON.stringify(interest)}`);
  const { interest: shutInterest, ...closed } = await bridge(app, { playing: true, arrive: true, closed: true });
  assert.deepEqual([closed.ok, closed.stops, closed.waiting], [true, 0, null], `眼關著：抵達也不收片（使用者 12/15 全域規則：影片播完或玩家按跳過）${JSON.stringify(closed)}`);
  assert.equal(shutInterest.loaded[0], 0, `眼關著：不是等地圖的影片，不在片後面先換關注頁面 ${JSON.stringify(shutInterest)}`);
};
void test('真頁面：彩虹橋——Native 抵達一律不收片（眼開著定格才到得了；眼關著也播完，使用者 12/15）', { timeout: 240000 }, () => arrivalRule(null));
for (const [name, from, to] of [['arrivalCutsHeld', "if (accepted && !travelFilmHeld && $('#worldMapTravelCinematic').classList.contains('hidden')) {", 'if (accepted) {'], ['arrivalCutsClosedEye', " && $('#worldMapTravelCinematic').classList.contains('hidden')) {", ') {'], ['heldNeverSet', 'travelFilmHeld = hold !== null; travelInterestEarly', 'travelInterestEarly'], ['heldAlways', 'travelFilmHeld = hold !== null;', 'travelFilmHeld = true;'],
  ['earlyNever', ' else if (accepted) switchInterestBehindFilm(args[0]);', ''],
  ['earlyWhileLoading', "  if (odinRblStage?.mapState?.(mapId) === 'loading') { setTimeout(switchInterestBehindFilm, 100, mapId); return; }\n", ''],
  ['earlyIgnored', "$('#worldMapOverlay').classList.contains('hidden') || travelInterestEarly)", "$('#worldMapOverlay').classList.contains('hidden'))"]])
  void test(`變異 ${name} 必須紅`, { timeout: 240000 }, () => assert.rejects(() => arrivalRule(swap(APP, from, to)), red(name)));
const BRIDGE_HOOK = '      globalThis.roOpeningPreload?.map(destination.mapId, true);\n';
const PRIME = '      if (odinSightWanted || !globalThis.navigator?.connection?.saveData) odinRblStage?.prime?.(destination.mapId);\n';
void test('變異 bridgeNeverPreloads（過場不預載）必須紅', { timeout: 240000 }, () => assert.rejects(() => bridged(swap(APP, BRIDGE_HOOK, '')), red('bridgeNeverPreloads')));
void test('變異 bridgeNotUrgent（過場預載等閒置）必須紅', { timeout: 240000 }, () =>
  assert.rejects(() => bridged(swap(APP, BRIDGE_HOOK, '      globalThis.roOpeningPreload?.map(destination.mapId);\n')), red('bridgeNotUrgent')));
void test('變異 bridgeUngated（沒開過眼也預載）必須紅', { timeout: 240000 }, () =>
  assert.rejects(async () => { const run = await bridge(swap(APP, "if (accepted && (odinEyeSeen || destination?.mapId === 'g8l_hub')) {", 'if (accepted) {'), { eye: false }); assert.deepEqual(run.told, [], '沒開過眼：過場不預載'); }, red('bridgeUngated')));
void test('變異 yieldNotWired（登入時不交讓路判斷）必須紅', { timeout: 240000 }, () =>
  assert.rejects(() => bridged(swap(APP, '  globalThis.roOpeningPreload?.yieldTo(() => odinRblStage?.loading?.() === true); // R5: Legacy\'s own map requests first\n', '')), red('yieldNotWired')));
void test('變異 bridgeNeverPrimes（引擎不先載）必須紅', { timeout: 240000 }, () => assert.rejects(() => bridged(swap(APP, PRIME, '')), red('bridgeNeverPrimes')));
void test('變異 primeIgnoresSaveData（關著眼省流量也先載）必須紅', { timeout: 240000 }, () =>
  assert.rejects(async () => { const run = await bridge(swap(APP, PRIME, PRIME.replace('odinSightWanted || !globalThis.navigator?.connection?.saveData', 'true')), { saveData: true, closed: true }); assert.deepEqual(run.primed, [], '省流量、眼關著不先載'); }, red('primeIgnoresSaveData')));
void test('變異 primeIgnoresOpenEye（省流量時開著眼也不載）必須紅', { timeout: 240000 }, () =>
  assert.rejects(async () => { const run = await bridge(swap(APP, PRIME, PRIME.replace('odinSightWanted || ', '')), { saveData: true }); assert.deepEqual(run.primed, ['pay_fild01'], '省流量、眼開著照載'); }, red('primeIgnoresOpenEye')));
// R7（使用者 12/08 19:40-19:45）：到世界樹不看開過眼、眼關著也一樣——過場一開始就預載（急件）、引擎先載（含 NPC 解碼）、影片等它載完。
const hubBridge = async app => { const run = await bridge(app, { eye: false, closed: true, to: 'g8l_hub' });
  assert.deepEqual([run.told.filter(([name, urgent]) => name === 'g8l_hub' && urgent), run.primed, run.passed], [[['g8l_hub', true]], ['g8l_hub'], 'paint,ready'], `沒開過眼、眼關著：到世界樹也急件預載、引擎先載、影片等它 ${JSON.stringify(run.told)}`); };
void test('真頁面：彩虹橋到世界樹——沒開過眼、眼關著也預載、引擎先載、影片等它', { timeout: 240000 }, () => hubBridge(null));
for (const [name, from, to] of [['hubBridgeGated', "if (accepted && (odinEyeSeen || destination?.mapId === 'g8l_hub')) {", 'if (accepted && odinEyeSeen) {'],
  ['hubHoldGated', "  if ((!odinEyeSeen || !odinSightWanted) && destination?.mapId !== 'g8l_hub') return null;", '  if (!odinEyeSeen || !odinSightWanted) return null;']]) void test(`變異 ${name} 必須紅`, { timeout: 240000 }, () => assert.rejects(() => hubBridge(swap(APP, from, to)), red(name)));
const HOLD_MUTANTS = {
  holdNotPassed: ['media.play(destination, hold)', 'media.play(destination)'],
  holdWhenClosed: ["  if ((!odinEyeSeen || !odinSightWanted) && destination?.mapId !== 'g8l_hub') return null;", "  if (!odinEyeSeen && destination?.mapId !== 'g8l_hub') return null;"],
  holdIgnoresLoading: ["ready: () => stage.mapState(mapId) !== 'loading'", 'ready: () => true'],
  shareGoesBack: ['travelHoldShare = Math.max(travelHoldShare, loadShare(', 'travelHoldShare = Math.max(0, loadShare('], // D31 r9: anchor text only (paintTravelHold's share is loadShare now, shared with the eye's loading page)
  shareNoBytes: [', Math.floor(bytes * 90));', ');'], // D31 r9: anchor text only
  shareBytesWhole: ['Math.floor(bytes * 90)', 'Math.floor(bytes * 100)'],
  readyNot100: ["loadShare(stage, stage.mapState(mapId) === 'ready')", 'loadShare(stage, false)'], // D31 r9: anchor text only
  doneNot100: ['done ? 100 :', 'false ? 100 :'], // r9: loadShare itself
  engine100Early: ['Math.min(99, Number(stage.loadPercent()) || 0)', '(Number(stage.loadPercent()) || 0)'],
  shareNotReset: ['  if (!on) { travelHoldShare = 0; return; }', '  if (!on) return;'],
  statusStays: ["  status.classList.toggle('hidden', !on);\n", ''],
  noHoldAttr: ["  overlay.toggleAttribute('data-hold', on);\n", ''],
  textWithoutName: ['`正在進入 ${name}　${travelHoldShare}%`', '`正在進入　${travelHoldShare}%`'],
};
for (const [name, [from, to]] of Object.entries(HOLD_MUTANTS))
  void test(`變異 ${name} 必須紅`, { timeout: 240000 }, () => assert.rejects(() => bridged(swap(APP, from, to)), red(name)));
