// G8L-211 飛到氣象現場看、看完一鍵回去繼續狩獵（odin-weather-live.mjs＋app.js 彩虹橋）：真瀏覽器、真的遊戲頁；角色狀態、伺服器回覆與私有素材是假的。
// 要守的：掛機中先問一次；送出去的只有「哪張圖、哪件事」；到了才出現回去的鈕；按下去走原本的掛機那條路、回原本那張圖；去不了要說原因；開關缺一個就零請求、零節點。
// WEATHER_SHOTS=資料夾：另存截圖；WEATHER_PUBLIC=本機公開素材夾：截圖用真的大地圖。
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { eventsAt } from '../ops/ro-stack/dashboard/odin-weather-events.mjs';
import { VIEW_SPOTS } from '../ops/ro-stack/view-spots.mjs';
import { createDashboardFixture } from './lib/dashboard-browser-fixture.mjs';
import { PUSH_A, openPage } from './lib/top-bar-browser-checks.mjs';

const SHOTS = process.env.WEATHER_SHOTS, ASSETS = process.env.WEATHER_PUBLIC, MIN = 60e3, TALL = { width: 390, height: 844, mobile: true, insets: { top: 47, bottom: 34, left: 0, right: 0 } };
const info = JSON.parse(readFileSync(new URL('../public/ro/data/map-info.json', import.meta.url), 'utf8')), HOME = 'pay_fild01', field = m => /_fild\d/.test(m);
const summaries = Object.fromEntries([...new Set(info.worldMap.regions.flatMap(r => r.mapIds))].filter(id => info.maps[id]).map(id => [id, info.maps[id]])), townIds = new Set(info.worldMap.regions.filter(r => r.labelKind === 'town').flatMap(r => r.mapIds)); for (const t of ['prontera', 'geffen', 'izlude']) townIds.add(t);
const towns = [...townIds].filter(id => summaries[id]).map(map => ({ map, name: summaries[map].name, kind: 'town', buttonState: 'AVAILABLE', townTeleportAvailable: true })), maps = Object.values(summaries).filter(m => !townIds.has(m.id)).map(m => ({ map: m.id, name: m.name, farmSelectionAvailable: true, buttonState: 'AVAILABLE', minLevel: 1, cost: 0, cooldownSeconds: 0 }));
const viewSpots = Object.keys(VIEW_SPOTS).map(map => ({ map, name: summaries[map].name, kind: 'view', buttonState: 'AVAILABLE', townTeleportAvailable: true, cost: 0 }));
const DATA = { maps, towns, viewSpots, cooldownSeconds: 60, player: { currentMap: HOME, phase: 'AUTO_FARM', savedTown: { map: 'prontera', name: '普隆德拉' }, savedTownSetupRequired: false }, worldMap: { ...info.worldMap, maps: summaries }, destinationList: { towns, wild: maps, caves: [] } };
// CITY、SEEN＝城鎮、有觀賞區的野外各一件正在進行的事；排程裡找不到就紅，不准空轉（12/30：每張野外都有觀賞區之後，原本找「沒有觀賞區的野外」的迴圈永遠停不下來）
const live = ok => { for (let t = Date.UTC(2026, 11, 29), end = t + 60 * 24 * 60 * MIN; t < end; t += 5 * MIN) { const e = eventsAt(t, 0).current.find(x => ok(x) && t > x.phases.peak && t < x.phases.fade - 3 * MIN); if (e) return [t, e]; } throw Error('排程 60 天內沒有這種事件'); };
const [AT, CITY] = live(e => townIds.has(e.map)), [SEEN_AT, SEEN] = live(e => field(e.map) && VIEW_SPOTS[e.map]);

let fixture; before(async () => { fixture = await createDashboardFixture(); if (SHOTS) mkdirSync(SHOTS, { recursive: true }); }); after(async () => { await fixture?.close(); });
async function game(script, { query = '', capabilities = { weather: { on: 3 } }, hunting = true, refuse = null, at = AT } = {}) {
  const browser = { newPage: o => fixture.browser.newPage({ ...o, serviceWorkers: 'block', ...(SHOTS && { deviceScaleFactor: 2 }) }) }, // 素材快取（asset-sw.js）接管後，下面的假素材就攔不到
     page = await openPage(browser, fixture.server, TALL), all = [];
  if (ASSETS) await page.route('**/ro/client/**', route => { const p = new URL(route.request().url()).pathname, f = [join(ASSETS, p), join(import.meta.dirname, '../public', p)].find(existsSync); return f ? route.fulfill({ path: f }) : route.fulfill({ status: 404, body: '' }); });
  page.on('request', r => all.push(new URL(r.url()).pathname));
  try {
    await page.evaluate(([p, data, at, home, hunting, query, capabilities, refuse]) => {
      history.replaceState(null, '', `/${query}`); setCharacterHeader(p.c, p.derived); document.querySelector('#game .tabs > button[data-tab="hunt"]').click(); globalThis.roServerTime = { serverMs: at, localMs: performance.now() }; window.sent = [];
      window.push = (map, phase) => { lastState = { ...(lastState ?? {}), character: { ...(lastState?.character ?? {}), charId: 7, map }, derived: { ...p.derived, ...(lastState?.derived ?? {}), map, phase, runtimePhase: phase, grindMap: home, tpAt: 0 } }; settlePushedStateWaiters(); };
      const real = window.fetch, reply = (json, status = 200) => new Response(JSON.stringify(json), { status, headers: { 'content-type': 'application/json' } }); // 假伺服器：只有 /api/ 不出門
      window.fetch = async (input, options) => {
        const url = new URL(input?.url ?? input, location.href).pathname; if (!url.startsWith('/api/')) return real(input, options);
        if (url === '/api/farm-map-availability') return reply({ ...data, player: { ...data.player, ...pushedPlayerView() } }); if ((options?.method ?? 'GET') === 'GET') return reply({});
        const body = JSON.parse(options?.body ?? '{}'); window.sent.push([url, body]); return refuse ? reply({ error: refuse, code: refuse, admission: 'refused' }, 409) : reply({ reason: 'WORLD_MAP_TELEPORT_QUEUED', targetMap: body.mapId, command: { commandId: body.commandId, charId: 7, status: 'QUEUED' } });
      };
      { const say = worldMapRefusalText; worldMapRefusalText = e => { window.why = String(e?.stack ?? e); return say(e); }; } gameEntryBootstrap = { character: { accountId: 7, charId: 7 } }; /* 進場資料：沒有它，送出紀錄存不下來、不會送 */ connectionLock = null; document.getElementById('connectionLock')?.remove(); /* 沒有真的推送連線：斷線鎖會擋下送出 */ push(home, hunting ? 'AUTO_FARM' : 'IDLE'); chatCapabilities = capabilities; applyWeather();
    }, [PUSH_A, DATA, at, HOME, hunting, query, capabilities, refuse]);
    await script({ page, all, shot: name => (SHOTS ? page.screenshot({ path: join(SHOTS, name) }) : null) }); assert.deepEqual(page.errors, [], '頁面沒有錯');
  } finally { await page.close(); }
}
const ready = page => page.waitForFunction(() => odinWeather !== null), pin = e => `.weather-pin[aria-label="${e.placeName}・${e.name}"]`;
// 像玩家一樣：標記被標題列或下面的清單蓋住就先拖地圖，再點
const tapPin = async (page, e) => {
  for (let i = 0; i < 6; i++) {
    const at = await page.evaluate(s => { const p = document.querySelector(s), r = p.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2; return { x, y, free: document.elementFromPoint(x, y)?.closest('.weather-pin') === p }; }, pin(e));
    if (at.free) { await page.mouse.click(at.x, at.y); await page.waitForSelector('.weather-card', { timeout: 3000 }); return; }
    const dx = Math.max(-120, Math.min(120, 195 - at.x)), dy = Math.max(-90, Math.min(90, 190 - at.y)); await page.mouse.move(300 - Math.max(0, dx), 200 - dy / 2); await page.mouse.down(); await page.mouse.move(300 - Math.max(0, dx) + dx, 200 + dy / 2, { steps: 8 }); await page.mouse.up(); await page.waitForTimeout(400);
  }
  assert.fail(`點不到 ${e.name}`);
};
const sent = (page, n) => page.waitForFunction(k => window.sent.length === k, n, { timeout: 8000 }).catch(async () => assert.fail(`沒送出：${await page.evaluate(() => JSON.stringify([window.sent, window.why, document.querySelector('#worldMapStatus')?.textContent, document.querySelector('#worldMapNotice')?.textContent]))}`));
const bridge = async page => { await ready(page); await page.evaluate(() => openWorldMap()); await page.waitForSelector('.weather-pin'); };

void test('掛機中：大地圖小頭像 → 點了才出文字 → 先問一次 → 到了才有回去的鈕 → 回原本那張圖掛機', async () => {
  await game(async ({ page, shot }) => {
    await bridge(page); assert.equal(await page.locator('.weather-card').count(), 0); await page.waitForTimeout(600); await shot('map-1-標記.png');
    const where = await page.evaluate(([label, map]) => { const p = document.querySelector(label), c = [...document.querySelectorAll('.rainbow-cell')].find(x => x.dataset.mapIds.split(' ').includes(map)); const a = p.getBoundingClientRect(), b = c.getBoundingClientRect(); return { dx: a.left + a.width / 2 - b.left - b.width / 2, dy: a.top + a.height / 2 - b.top - b.height / 2, state: p.dataset.state, w: a.width }; }, [pin(CITY), CITY.map]);
    assert.ok(Math.abs(where.dx) < 60 && Math.abs(where.dy) < 60, `標記離那一格 ${where.dx}, ${where.dy}`); assert.equal(where.state, 'live');
    await tapPin(page, CITY); assert.match(await page.textContent('.weather-card'), new RegExp(`${CITY.name}.*正在進行`)); assert.ok(await page.locator('.weather-card .wn-face').count() === 1); { const at = await page.evaluate(s => [document.querySelector(s).getBoundingClientRect().bottom, document.querySelector('.weather-card').getBoundingClientRect().top], pin(CITY)); assert.ok(at[0] < at[1], `標記要在小卡上方 ${at}`); } await page.waitForTimeout(600); await shot('map-2-點開.png'); await page.click('.weather-card button:first-child');
    await page.waitForSelector('#worldMapConfirm:not(.hidden)'); assert.equal(await page.textContent('#worldMapConfirmTitle'), '暫停狩獵飛過去？'); assert.deepEqual(await page.evaluate(() => window.sent), []); await shot('fly-1-先問一次.png');
    await page.click('#worldMapConfirmSubmit'); await sent(page, 1); const [url, body] = (await page.evaluate(() => window.sent))[0]; assert.equal(url, '/api/world-map-teleport'); assert.deepEqual([body.mapId, body.weatherEvent, Object.keys(body).length], [CITY.map, CITY.id, 4]);
    await page.waitForTimeout(400); await shot('fly-2-過場.png'); assert.equal(await page.locator('.weather-back').count(), 0, '還沒到'); await page.evaluate(m => push(m, 'IDLE'), CITY.map); await page.waitForSelector('.weather-back'); await page.waitForFunction(() => document.querySelector('#worldMapOverlay').classList.contains('hidden'), null, { timeout: 30000 }); await page.waitForTimeout(700); await shot('fly-3-到了.png');
    { const [toast, back] = await page.evaluate(() => (document.querySelector('#worldMapArrivalToast').textContent = '已抵達 盧恩 米德加茲王國 首都普隆德拉', ['#worldMapArrivalToast', '.weather-back']).map(s => { const r = document.querySelector(s).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, h: r.height }; })); assert.ok(toast.h > 50, `最長的地名折成兩行時也要讓開 ${toast.h}`); assert.ok(back.bottom <= toast.top, `按鈕被提示蓋住：${JSON.stringify([toast, back])}`); }
    await page.click('.weather-back button:first-child'); await page.waitForFunction(() => window.sent.length === 2, null, { timeout: 15000 }); const back = (await page.evaluate(() => window.sent))[1]; assert.deepEqual([back[0], back[1].mapId], ['/api/grind-target', HOME]); await page.waitForTimeout(300); await shot('fly-4-回去.png');
    await page.evaluate(m => push(m, 'AUTO_FARM'), HOME); await page.waitForFunction(() => !document.querySelector('.weather-back')); assert.equal(await page.evaluate(() => localStorage.getItem('g8l-weather-home')), null);
  });
});
void test('沒在掛機：不說暫停、到了沒有回去的鈕；伺服器說結束了要看得懂', async () => {
  await game(async ({ page }) => { await bridge(page); await tapPin(page, CITY); await page.click('.weather-card button:first-child'); await page.waitForSelector('#worldMapConfirm:not(.hidden)'); assert.match(await page.textContent('#worldMapConfirmTitle'), /^飛到/); await page.click('#worldMapConfirmSubmit'); await sent(page, 1); await page.evaluate(m => push(m, 'IDLE'), CITY.map); await page.waitForTimeout(500); assert.equal(await page.locator('.weather-back').count(), 0); }, { hunting: false });
  await game(async ({ page }) => { await bridge(page); await tapPin(page, CITY); await page.click('.weather-card button:first-child'); await page.click('#worldMapConfirmSubmit'); await page.waitForFunction(() => /已經結束/.test(document.querySelector('#worldMapNotice').textContent)); assert.equal(await page.locator('.weather-back').count(), 0); }, { refuse: 'WEATHER_EVENT_OVER' });
});
void test('有觀賞區的野外：飛過去送的是那張圖和那件事；進了觀賞區才算到、才有回去的鈕', async () => {
  await game(async ({ page, shot }) => {
    await bridge(page); await tapPin(page, SEEN); await page.click('.weather-card button:first-child'); await page.waitForSelector('#worldMapConfirm:not(.hidden)'); await shot('fly-5-野外先問.png'); await page.click('#worldMapConfirmSubmit'); await sent(page, 1);
    const [url, body] = (await page.evaluate(() => window.sent))[0]; assert.deepEqual([url, body.mapId, body.weatherEvent], ['/api/world-map-teleport', SEEN.map, SEEN.id]);
    await page.evaluate(m => { odinExploreField = { viewSpot: true }; push(m, 'IDLE'); }, SEEN.map); await page.waitForSelector('.weather-back'); await shot('fly-6-野外到了.png');
  }, { at: SEEN_AT });
});
void test('加排一場：開著的頁面不用重新整理就播、大地圖有標記；取消就收掉', async () => {
  const at = AT + 12 * MIN, o = { id: 'otest1', kind: 'meteors', place: '斐揚', spot: 0, at, peak: at, minutes: 15, strength: 1 }, push = (page, orders) => page.evaluate(x => { chatCapabilities = { weather: { on: 3, ...x && { orders: x } } }; applyWeather(); }, orders);
  await game(async ({ page, shot }) => {
    await ready(page); await page.evaluate(ms => { globalThis.roServerTime = { serverMs: ms, localMs: performance.now() }; }, at + 2.5 * MIN); await push(page, [o]); await page.waitForSelector('.weather-news[data-notice="otest1:now"]:not([hidden])', { timeout: 20000 }); assert.match(await page.textContent('.weather-news'), /斐揚上空流星活動頻繁/); await shot('order-1-播報.png');
    await page.evaluate(() => openWorldMap()); await page.waitForSelector('.weather-pin[aria-label="斐揚・流星雨"]'); await page.evaluate(() => document.querySelector('#worldMapOverlay').classList.add('hidden'));
    await push(page, null); await page.waitForFunction(() => !document.querySelector('.weather-news[data-notice^="otest1"]:not([hidden])'), null, { timeout: 5000 }); assert.equal(await page.evaluate(() => roWeather.marks('payon').length), 0, '小地圖也收掉');
  });
});
void test('去看風景、搭船的居民跟著航班開關：試搭只有帶 ?ships=1 的頁面有；只開天氣沒有', async () => {
  for (const [ships, query, weather, want] of [['try', '?ships=1', false, true], [true, '', false, true], ['try', '', true, false], [undefined, '?ships=1', true, false]]) await game(async ({ page, all }) => {
    await page.evaluate(() => { odinSightWanted = true; applyWeather(); }); if (want) for (let i = 0; i < 200 && !all.some(p => p.includes('odin-sight-on')); i++) await page.waitForTimeout(100); else await page.waitForTimeout(1500); // 不看 performance 的清單：滿 250 筆就不再記
    assert.equal(all.some(p => p.includes('odin-sight-on')), want, `${ships} ${query}`);
  }, { query, capabilities: { ...weather && { weather: { on: 3 } }, ...ships && { ships: { on: ships } } } });
});
void test('開關缺一個：零個氣象請求、零節點，大地圖和以前一樣', async () => {
  for (const o of [{ query: '?weatherart=0' }, { capabilities: {} }]) await game(async ({ page, all }) => {
    await page.evaluate(() => openWorldMap()); await page.waitForSelector('.rainbow-cell'); await page.waitForTimeout(800); assert.deepEqual(all.filter(p => /weather|sky-wonders|gfx-funnel|dustwall/.test(p)), []); assert.equal(await page.evaluate(() => document.querySelectorAll('[class*="weather"]').length), 0);
  }, o);
});
