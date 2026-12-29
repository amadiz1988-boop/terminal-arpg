// G8L-211 飛到氣象現場看、看完一鍵回去繼續狩獵（odin-weather-live.mjs＋app.js 彩虹橋）：真瀏覽器、真的遊戲頁；角色狀態、伺服器回覆與私有素材是假的。
// 要守的：掛機中先問一次；送出去的只有「哪張圖、哪件事」；到了才出現回去的鈕；按下去走原本的掛機那條路、回原本那張圖；去不了要說原因；開關缺一個就零請求、零節點。
// WEATHER_SHOTS=資料夾：另存截圖；WEATHER_PUBLIC=本機公開素材夾：截圖用真的大地圖。
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { eventsAt } from '../ops/ro-stack/dashboard/odin-weather-events.mjs';
import { createDashboardFixture } from './lib/dashboard-browser-fixture.mjs';
import { PUSH_A, openPage } from './lib/top-bar-browser-checks.mjs';

const SHOTS = process.env.WEATHER_SHOTS, ASSETS = process.env.WEATHER_PUBLIC, MIN = 60e3, TALL = { width: 390, height: 844, mobile: true, insets: { top: 47, bottom: 34, left: 0, right: 0 } };
const info = JSON.parse(readFileSync(new URL('../public/ro/data/map-info.json', import.meta.url), 'utf8')), HOME = 'pay_fild01', field = m => /_fild\d/.test(m);
const summaries = Object.fromEntries([...new Set(info.worldMap.regions.flatMap(r => r.mapIds))].filter(id => info.maps[id]).map(id => [id, info.maps[id]])), townIds = new Set(info.worldMap.regions.filter(r => r.labelKind === 'town').flatMap(r => r.mapIds)); for (const t of ['prontera', 'geffen', 'izlude']) townIds.add(t);
const towns = [...townIds].filter(id => summaries[id]).map(map => ({ map, name: summaries[map].name, kind: 'town', buttonState: 'AVAILABLE', townTeleportAvailable: true })), maps = Object.values(summaries).filter(m => !townIds.has(m.id)).map(m => ({ map: m.id, name: m.name, farmSelectionAvailable: true, buttonState: 'AVAILABLE', minLevel: 1, cost: 0, cooldownSeconds: 0 }));
const DATA = { maps, towns, cooldownSeconds: 60, player: { currentMap: HOME, phase: 'AUTO_FARM', savedTown: { map: 'prontera', name: '普隆德拉' }, savedTownSetupRequired: false }, worldMap: { ...info.worldMap, maps: summaries }, destinationList: { towns, wild: maps, caves: [] } };
// 同一刻有城鎮也有野外、都在進行中（大地圖截圖用）；CITY、WILD＝那一刻的兩件事
let AT = 0, CITY, WILD; for (let t = Date.UTC(2026, 11, 29); !AT; t += 5 * MIN) { const live = eventsAt(t, 0).current.filter(e => t > e.phases.peak && t < e.phases.fade - 3 * MIN); CITY = live.find(e => townIds.has(e.map)); WILD = live.find(e => field(e.map)); if (CITY && WILD) AT = t; }

let fixture; before(async () => { fixture = await createDashboardFixture(); if (SHOTS) mkdirSync(SHOTS, { recursive: true }); }); after(async () => { await fixture?.close(); });
async function game(script, { query = '?weatherart=1', capabilities = { weather: { on: true } }, hunting = true, refuse = null } = {}) {
  const browser = SHOTS ? { newPage: o => fixture.browser.newPage({ ...o, deviceScaleFactor: 2 }) } : fixture.browser, page = await openPage(browser, fixture.server, TALL), all = [];
  if (ASSETS) await page.route('**/ro/client/**', route => { const p = new URL(route.request().url()).pathname, f = [join(ASSETS, p), join(import.meta.dirname, '../public', p)].find(existsSync); return f ? route.fulfill({ path: f }) : route.fulfill({ status: 404, body: '' }); });
  page.on('request', r => all.push(new URL(r.url()).pathname));
  try {
    await page.evaluate(([p, data, at, home, hunting, query, capabilities, refuse]) => {
      history.replaceState(null, '', `/${query}`); setCharacterHeader(p.c, p.derived); document.querySelector('#game .tabs > button[data-tab="hunt"]').click(); globalThis.roServerTime = { serverMs: at, localMs: performance.now() }; window.sent = [];
      window.push = (map, phase) => { lastState = { ...(lastState ?? {}), character: { ...(lastState?.character ?? {}), charId: 7, map }, derived: { ...p.derived, ...(lastState?.derived ?? {}), map, phase, runtimePhase: phase, grindMap: home, tpAt: 0 } }; settlePushedStateWaiters(); };
      window.api = async (url, options) => { if (url === '/api/farm-map-availability') return structuredClone({ ...data, player: { ...data.player, ...pushedPlayerView() } }); const body = JSON.parse(options?.body ?? '{}'); window.sent.push([url, body]); if (refuse) throw Object.assign(new Error(refuse), { status: 409, code: refuse, admission: 'refused' }); return { reason: 'WORLD_MAP_TELEPORT_QUEUED', targetMap: body.mapId, command: { commandId: body.commandId, charId: 7, status: 'QUEUED' } }; };
      push(home, hunting ? 'AUTO_FARM' : 'IDLE'); chatCapabilities = capabilities; applyWeather();
    }, [PUSH_A, DATA, AT, HOME, hunting, query, capabilities, refuse]);
    await script({ page, all, shot: name => (SHOTS ? page.screenshot({ path: join(SHOTS, name) }) : null) }); assert.deepEqual(page.errors, [], '頁面沒有錯');
  } finally { await page.close(); }
}
const ready = page => page.waitForFunction(() => odinWeather !== null), pin = e => `.weather-pin[aria-label="${e.placeName}・${e.name}"]`;
const bridge = async page => { await ready(page); await page.evaluate(() => openWorldMap()); await page.waitForSelector('.weather-pin'); };

void test('掛機中：大地圖小頭像 → 點了才出文字 → 先問一次 → 到了才有回去的鈕 → 回原本那張圖掛機', async () => {
  await game(async ({ page, shot }) => {
    await bridge(page); assert.equal(await page.locator('.weather-card').count(), 0); await page.waitForTimeout(600); await shot('map-1-標記.png');
    const where = await page.evaluate(([label, map]) => { const p = document.querySelector(label), c = [...document.querySelectorAll('.rainbow-cell')].find(x => x.dataset.mapIds.split(' ').includes(map)); const a = p.getBoundingClientRect(), b = c.getBoundingClientRect(); return { dx: a.left + a.width / 2 - b.left - b.width / 2, dy: a.top + a.height / 2 - b.top - b.height / 2, state: p.dataset.state, w: a.width }; }, [pin(CITY), CITY.map]);
    assert.ok(Math.abs(where.dx) < 60 && Math.abs(where.dy) < 60, `標記離那一格 ${where.dx}, ${where.dy}`); assert.equal(where.state, 'live');
    await page.click(pin(CITY)); assert.match(await page.textContent('.weather-card'), new RegExp(`${CITY.name}.*進行中`)); await shot('map-2-點開.png'); await page.click('.weather-card button:first-child');
    await page.waitForSelector('#worldMapConfirm:not(.hidden)'); assert.equal(await page.textContent('#worldMapConfirmTitle'), '暫停狩獵飛過去？'); assert.deepEqual(await page.evaluate(() => window.sent), []); await shot('fly-1-先問一次.png');
    await page.click('#worldMapConfirmSubmit'); await page.waitForFunction(() => window.sent.length === 1); const [url, body] = (await page.evaluate(() => window.sent))[0]; assert.equal(url, '/api/world-map-teleport'); assert.deepEqual([body.mapId, body.weatherEvent, Object.keys(body).length], [CITY.map, CITY.id, 4]);
    await page.waitForTimeout(400); await shot('fly-2-過場.png'); assert.equal(await page.locator('.weather-back').count(), 0, '還沒到'); await page.evaluate(m => push(m, 'IDLE'), CITY.map); await page.waitForSelector('.weather-back'); await page.waitForFunction(() => document.querySelector('#worldMapOverlay').classList.contains('hidden'), null, { timeout: 30000 }); await page.waitForTimeout(500); await shot('fly-3-到了.png');
    await page.click('.weather-back button:first-child'); await page.waitForFunction(() => window.sent.length === 2, null, { timeout: 15000 }); const back = (await page.evaluate(() => window.sent))[1]; assert.deepEqual([back[0], back[1].mapId], ['/api/grind-target', HOME]); await page.waitForTimeout(300); await shot('fly-4-回去.png');
    await page.evaluate(m => push(m, 'AUTO_FARM'), HOME); await page.waitForFunction(() => !document.querySelector('.weather-back')); assert.equal(await page.evaluate(() => localStorage.getItem('g8l-weather-home')), null);
  });
});
void test('沒在掛機：不說暫停、到了沒有回去的鈕；野外＝去那裡狩獵；伺服器說結束了要看得懂', async () => {
  await game(async ({ page }) => { await bridge(page); await page.click(pin(CITY)); await page.click('.weather-card button:first-child'); await page.waitForSelector('#worldMapConfirm:not(.hidden)'); assert.match(await page.textContent('#worldMapConfirmTitle'), /^飛到/); await page.click('#worldMapConfirmSubmit'); await page.waitForFunction(() => window.sent.length === 1); await page.evaluate(m => push(m, 'IDLE'), CITY.map); await page.waitForTimeout(500); assert.equal(await page.locator('.weather-back').count(), 0); }, { hunting: false });
  await game(async ({ page, shot }) => { await bridge(page); await page.click(pin(WILD)); assert.match(await page.textContent('.weather-card'), /去那裡狩獵/); await page.click('.weather-card button:first-child'); await page.waitForSelector('#worldMapConfirm:not(.hidden)'); await shot('field-去那裡狩獵.png'); await page.click('#worldMapConfirmSubmit'); await page.waitForFunction(() => window.sent.length === 1); assert.deepEqual(await page.evaluate(() => [window.sent[0][0], window.sent[0][1].mapId]), ['/api/grind-target', WILD.map]); });
  await game(async ({ page }) => { await bridge(page); await page.click(pin(CITY)); await page.click('.weather-card button:first-child'); await page.click('#worldMapConfirmSubmit'); await page.waitForFunction(() => /已經結束/.test(document.querySelector('#worldMapNotice').textContent)); assert.equal(await page.locator('.weather-back').count(), 0); }, { refuse: 'WEATHER_EVENT_OVER' });
});
void test('開關缺一個：零個氣象請求、零節點，大地圖和以前一樣', async () => {
  for (const o of [{ query: '' }, { capabilities: {} }]) await game(async ({ page, all }) => {
    await page.evaluate(() => openWorldMap()); await page.waitForSelector('.rainbow-cell'); await page.waitForTimeout(800); assert.deepEqual(all.filter(p => /weather|sky-wonders|gfx-funnel|dustwall/.test(p)), []); assert.equal(await page.evaluate(() => document.querySelectorAll('[class*="weather"]').length), 0);
  }, o);
});
