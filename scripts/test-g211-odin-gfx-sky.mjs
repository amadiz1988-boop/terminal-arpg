// G8L-211 畫面增強 R6（第二段）：日夜、天氣、火把／夜燈、風擺頂點表、場景清單的純規則。
// - 太陽：台北日出日落和外部天文表對照（sunrisesunset.io／中央氣象署同日數字，差 ≤5 分鐘）。
// - 天氣：每段 20～60 分鐘、相鄰段不同、晴天最多、室內沒有天氣、同一時刻同一張圖結果固定（大家看到同一個天氣）。
// - 夜晚亮度（R10 使用者 12/10：晚上要明顯變暗，取代 12/08 的 65% 底線）：場景約正午 30～40%、角色較亮；雨夜不再被拉回。
// - 伺服器時刻優先於裝置時鐘（app.js state SSE full 的 ts）。
// - 點光源上限、頂點表只標有分類的貼圖、場景分類用原廠 RSM 韓文名。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { GAME_DAY, GAME_EPOCH, gameDay, gameHour, gameSun, SEGMENT, WEATHER, boundary, climateOf, environment, rainSwell, segmentAt, serverNow, sunTimes, timeOfDay, weatherAt, weatherOfSegment, windowsLit, nightSeed } from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
import { GFX, modelNight, overcast, pickLights, lightAt, vertexTable, torchAmount, torchOffset, shadowAlpha, flicker, WIN_COLS } from '../ops/ro-stack/dashboard/odin-gfx.mjs';
import { glassWet } from '../ops/ro-stack/dashboard/odin-glass.mjs';
import { CLASS, MAX_LIGHTS, injectModelsVs, injectAnimated } from '../ops/ro-stack/dashboard/odin-gfx-glsl.mjs';
import { HOUSE_LIGHT, TOWN_LIGHT, classOf, dedupeLights, isLampGlass, lampGlassOf, sceneOf, townStyle, windowRects, windowsWanted, windowsOf } from './bake-odin-gfx-scene.mjs';
import modelsVs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Effects/Shaders/GLSL/Models.vs.raw.js';
import animFs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Map/AnimatedModels.fs.raw.js';
import { playerPageSource } from './lib/player-page-source.mjs';

// 遊戲時刻（12/17：一天＝現實 2 小時）：第 day 個遊戲日的 hm → 現實 ms
const gt = (day, hm) => { const [h, m] = hm.split(':').map(Number); return GAME_EPOCH + (day + (h + m / 60) / 24) * GAME_DAY; };
const tw = (date, hm) => Date.parse(`${date}T${hm}:00+08:00`);
const hm = ms => new Date(ms + 8 * 3600e3).toISOString().slice(11, 16);
const minutes = s => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
const lines = s => s.split('\n').map(l => l.trim()).filter(Boolean);
const keepsOriginal = (before, after, replaced = []) => { const out = new Set(lines(after)); for (const l of lines(before)) if (!replaced.includes(l)) assert.ok(out.has(l), `original line kept: ${l}`); };

void test('sky: 台北日出日落對照天文表（差 ≤5 分鐘）', () => {
  // 對照值：sunrisesunset.io Taipei（2026 同日）
  for (const [date, rise, set] of [['2026-12-22', '06:33', '17:07'], ['2026-06-21', '05:05', '18:46'], ['2026-03-20', '05:59', '18:06'], ['2026-11-30', '06:20', '17:04']]) {
    const t = sunTimes(tw(date, '12:00'));
    assert.ok(Math.abs(minutes(hm(t.sunrise)) - minutes(rise)) <= 5, `${date} sunrise ${hm(t.sunrise)} vs ${rise}`);
    assert.ok(Math.abs(minutes(hm(t.sunset)) - minutes(set)) <= 5, `${date} sunset ${hm(t.sunset)} vs ${set}`);
  }
});

void test('sky 12/17: 遊戲一天＝現實 2 小時，白天晚上各約 1 小時、每天一樣（不隨季節），不跳動', () => {
  const at = ms => gameSun(ms).elev > -0.833;
  for (const from of [GAME_EPOCH, tw('2026-06-21', '10:00'), tw('2026-12-17', '16:00')]) {
    let day = 0; for (let i = 0; i < 120; i++) day += at(from + i * 60e3);
    assert.ok(day >= 59 && day <= 62, `白天 ${day} 分鐘`);
  }
  const span = { dawn: 0, day: 0, dusk: 0, night: 0 }; // 使用者 12/17：黎明、黃昏各 20 分鐘
  for (let i = 0; i < 7200; i++) { const { elev, az } = gameSun(GAME_EPOCH + i * 1000); span[elev <= -14 ? 'night' : elev >= 26 ? 'day' : az < 180 ? 'dawn' : 'dusk'] += 1 / 60; }
  for (const [k, want] of Object.entries({ dawn: 20, day: 33, dusk: 20, night: 47 })) assert.ok(Math.abs(span[k] - want) <= 1.5, `${k} ${span[k].toFixed(1)} 分鐘`);
  assert.equal(gameHour(gt(5, '12:00')), 12); assert.equal(gameDay(gt(5, '23:59')), 5); assert.equal(gameDay(gt(6, '00:00')), 6);
  assert.ok(gameSun(gt(9, '12:00')).elev > 60 && gameSun(gt(9, '00:00')).elev < -60);
  for (let t = GAME_EPOCH, prev = gameSun(t).elev; t < GAME_EPOCH + 2 * GAME_DAY; t += 1000) { const e = gameSun(t).elev; assert.ok(Math.abs(e - prev) < 0.6, '每秒轉動不到 0.6 度，跨日不跳'); prev = e; }
});

void test('sky: 時段 — 正午不變色（全 1）、夜晚 night=1 偏藍、晨昏偏暖', () => {
  const noon = timeOfDay(60), night = timeOfDay(-30), dusk = timeOfDay(1);
  for (const k of ['sun', 'sky', 'tint', 'sprite']) assert.deepEqual(noon[k], [1, 1, 1], k);
  assert.equal(noon.night, 0); assert.equal(night.night, 1);
  assert.ok(night.sun[2] > night.sun[0] && night.sky[2] > night.sky[0], 'moonlight is blue');
  assert.ok(dusk.sun[0] > dusk.sun[2], 'dusk is warm');
});

void test('sky: 天氣段 20～60 分鐘、相鄰段不同、晴天最多、結果固定', () => {
  const count = {}, k0 = segmentAt(tw('2026-12-01', '00:00'));
  for (let k = k0; k < k0 + 3000; k++) {
    const len = (boundary(k + 1) - boundary(k)) / 60e3;
    assert.ok(len >= 20 && len <= 60, `segment ${k} ${len} min`);
    const w = weatherOfSegment('prontera', k);
    assert.notEqual(w, weatherOfSegment('prontera', k + 1), `segments ${k}/${k + 1}`);
    count[w] = (count[w] ?? 0) + 1;
  }
  const top = Object.entries(count).sort((a, b) => b[1] - a[1])[0][0];
  assert.equal(top, 'clear', JSON.stringify(count));
  const ms = tw('2026-12-09', '15:10');
  assert.equal(segmentAt(ms) >= 0 && ms >= boundary(segmentAt(ms)) && ms < boundary(segmentAt(ms) + 1), true);
  assert.deepEqual(weatherAt('prontera', ms), weatherAt('prontera', ms), 'same server time + map = same weather for everyone');
  assert.ok(SEGMENT.every - SEGMENT.jitter * 2 >= 20 * 60e3 && SEGMENT.every + SEGMENT.jitter * 2 <= 60 * 60e3);
});

// 12/16 天氣同步（使用者 22:39 核准）：同一種氣候的地圖，同一時刻天氣、陣雨強弱、風向相同（種子＝氣候，不是地圖名）；各氣候權重表不變。
void test('sky 12/16: 同氣候地圖同一刻天氣／陣雨／風向相同（g8l_hub＝prt_fild08，500 個時刻）；不同氣候不全同；同一段仍不連續重複', () => {
  assert.equal(climateOf('g8l_hub'), climateOf('prt_fild08'));
  const t0 = tw('2026-12-01', '00:00'), step = 30 * 86400e3 / 500 + 7919; // 30 天裡 500 個不整齊的時刻
  const pick = (map, ms) => { const w = weatherAt(map, ms); return { kind: w.kind, rain: w.rain, swell: rainSwell(map, ms), windDir: w.windDir, glass: glassWet(map, ms) }; };
  let rainy = 0, diffClimate = 0;
  for (let i = 0; i < 500; i++) {
    const ms = t0 + i * step, a = pick('g8l_hub', ms);
    assert.deepEqual(pick('prt_fild08', ms), a, `t=${new Date(ms).toISOString()}`);
    if (a.rain > 0) rainy++;
    const o = pick('morocc', ms); if (o.kind !== a.kind || o.swell !== a.swell || o.windDir[0] !== a.windDir[0]) diffClimate++;
  }
  assert.ok(rainy > 0, 'the sample has rain');
  assert.ok(diffClimate > 0, 'another climate is not the same');
  const k0 = segmentAt(t0);
  for (let k = k0; k < k0 + 500; k++) assert.notEqual(weatherOfSegment('prt_fild08', k), weatherOfSegment('prt_fild08', k + 1), `segments ${k}/${k + 1}`);
});

void test('sky: 室內不下雨、不受日夜影響（正午、無風、乾）；氣候分類', () => {
  for (const map of ['prt_in', 'prt_church', 'payon_in01', 'prt_maze01']) {
    const e = environment(map, gt(9, '23:30'), 'storm');
    assert.equal(e.indoor, true, map); assert.equal(e.tod.night, 0); assert.equal(e.weather.rain, 0); assert.equal(e.wind, 0); assert.equal(e.weather.wet, 0);
  }
  assert.equal(climateOf('morocc'), 'desert'); assert.equal(climateOf('lutie'), 'snow'); assert.equal(climateOf('prontera'), 'temperate');
});

void test('sky R10: 雨夜照樣被雲雨壓暗（不再為 65% 底線拉回）；強制天氣走同一條', () => {
  const night = environment('prontera', gt(9, '23:30'), 'rain'), noon = environment('prontera', gt(9, '12:00'), 'rain');
  assert.ok(Math.abs(noon.weather.sunDim - WEATHER.rain.sunDim) < 0.02, 'noon rain keeps its dimming');
  assert.ok(Math.abs(night.weather.sunDim - WEATHER.rain.sunDim) < 0.02, `night rain sunDim ${night.weather.sunDim}`);
  assert.equal(night.weather.kind, 'rain'); assert.equal(night.weather.wet, 1);
});

void test('sky: 伺服器時刻優先於裝置時鐘；沒收到才回 null', () => {
  assert.equal(serverNow({ serverMs: 1_000_000, localMs: 500 }, 800), 1_000_300);
  assert.equal(serverNow(undefined, 800), null);
  assert.equal(serverNow({ serverMs: NaN, localMs: 0 }, 800), null);
  const app = playerPageSource();
  assert.match(app, /if \(result === 'full' \|\| result === 'applied'\) serverClock\(data\.ts\);/);
  const gfx = readFileSync(new URL('../ops/ro-stack/dashboard/odin-gfx.mjs', import.meta.url), 'utf8');
  assert.match(gfx, /const clockMs = \(\) => forcedTime \?\? serverNow\(\) \?\? Date\.now\(\);/);
});

void test('sky: 亮窗 — 白天 0、入夜 75%、深夜部分熄燈；同一晚種子固定', () => {
  assert.equal(windowsLit(gt(9, '12:00'), 0), 0);
  assert.equal(windowsLit(gt(9, '20:00'), 1), 0.75);
  assert.ok(windowsLit(gt(10, '02:00'), 1) < 0.45);
  assert.equal(nightSeed(gt(9, '19:00')), nightSeed(gt(10, '04:00')), 'same night');
  assert.notEqual(nightSeed(gt(9, '19:00')), nightSeed(gt(10, '19:00')));
});

void test('gfx: 點光源 — 主角火把半徑 5～6 格、其他玩家較暗且有上限、總數 ≤ MAX_LIGHTS', () => {
  assert.ok(Math.abs(GFX.torch.radius - 5.5 * 0.6) < 0.05 && Math.abs(GFX.torch.otherRadius - 4.5 * 0.6) < 0.05, 'R10: 火把半徑縮到 R9 的 60%');
  const others = Array.from({ length: 20 }, (_, i) => ({ x: i, y: 0, z: 0 })), mapLights = Array.from({ length: 40 }, (_, i) => [i, -3, 1, 8, 1, 0.7, 0.4]);
  const l = pickLights({ hero: { x: 0, y: 0, z: 0 }, others, mapLights, torch: 1, night: 1, t: 3 });
  assert.equal(l.length, MAX_LIGHTS);
  assert.equal(l.filter(x => x[3] === GFX.torch.otherRadius).length, GFX.torch.others);
  assert.ok(l[1][4] < l[0][4], 'other players dimmer');
  assert.deepEqual(pickLights({ hero: { x: 0, y: 0, z: 0 }, others, mapLights, torch: 0, night: 0 }), [], 'noon: none');
  assert.deepEqual(pickLights({ hero: { x: 0, y: 0, z: 0 }, others, mapLights, torch: 1, night: 1, t: 3, share: 1 }), l, 'share 1 changes nothing');
  assert.equal(torchAmount({ indoor: true }), 1);
  const gloom = (night, torch) => torchAmount({ tod: { night }, weather: { sunDim: 0.4, torch } }); assert.ok(gloom(0) > 0.4 && gloom(0, 0.08) < 0.04 && gloom(1, 0.08) === 1, '龍捲風的烏雲下火把幾乎看不見，夜裡照常');
  assert.ok(lightAt([[0, 0, 0, 5, 1, 1, 1]], 0, 0, 0) > 0.99 && lightAt([[0, 0, 0, 5, 1, 1, 1]], 6, 0, 0) === 0);
});

// 使用者 12/23：平衡器收到第 4 級時夜裡整個場景變黑。最低一級留最近的 3 盞，主角身邊照樣亮
void test('odin-gfx-sky: 畫質平衡器少畫幾盞燈（share）＝留最近的，主角腳下的亮度接近全開；慢慢少、走路換燈都不跳', () => {
  const lamp = (x, z, r = 12) => [x, -2, z, r, 1, 0.8, 0.5], hall = Array.from({ length: 24 }, (_, i) => lamp(6 * Math.cos(i * 2.4) * Math.sqrt(i + 1), 6 * Math.sin(i * 2.4) * Math.sqrt(i + 1))), at = (x, share, mapLights = hall) => pickLights({ hero: { x, y: 0, z: 0 }, mapLights, night: 1, t: 1, share }), foot = (x, share) => lightAt(at(x, share), x, 0, 0);
  assert.equal(at(0, 1).length, 12); assert.equal(at(0, 0.25).length, 3); assert.deepEqual(at(0, 0.25).map(l => l[0]), at(0, 1).slice(0, 3).map(l => l[0]), '最近的 3 盞'); assert.ok(foot(0, 0.25) > foot(0, 1) * 0.6, `主角腳下 ${foot(0, 0.25)}，全開 ${foot(0, 1)}`);
  const lum = list => list.reduce((a, l) => a + l[4], 0); for (let s = 1; s > 0.25; s -= 0.01) assert.ok(Math.abs(lum(at(0, s)) - lum(at(0, s - 0.01))) < 1, `少到 ${s.toFixed(2)}：一次最多少十分之一盞多一點`);
  let was = null, worst = 0; for (let x = -20; x <= 20; x += 0.05) { const now = foot(x, 0.25); if (was !== null) worst = Math.max(worst, Math.abs(now - was)); was = now; } assert.ok(worst < 0.03, `走 0.05 格，腳下最多變 ${worst}`);
  assert.equal(at(0, 0.25, [lamp(3, 0), lamp(0, 4)]).length, 2, '本來就沒幾盞：全留'); assert.ok(lum(at(0, 0.25, [lamp(3, 0), lamp(0, 4)])) > lum(at(0, 1, [lamp(3, 0), lamp(0, 4)])) * 0.999, '也不變暗');
});
void test('gfx: 頂點表 — 只標場景清單裡的貼圖；高度只給會擺的；其他 0（＝原廠）', () => {
  const buf = new Float32Array(4 * 9); [0, 1, 2, 3].forEach(i => { buf[i * 9 + 1] = -i; });
  const infos = [{ filename: 'data\\texture\\tree.bmp', vertOffset: 0, vertCount: 2 }, { filename: 'data/texture/house.bmp', vertOffset: 2, vertCount: 1 }, { filename: 'data\\texture\\rock.bmp', vertOffset: 3, vertCount: 1 }];
  const { data, win, winRows } = vertexTable(buf, infos, { sway: ['tree.bmp'], building: ['house.bmp'], lamp: [], windows: { 'house.bmp': [[0.25, 0.5, 0.5, 1]], 'rock.bmp': [[0, 0, 1, 1]] } }, () => 0, 8);
  assert.deepEqual(Array.from(data.subarray(0, 16)), [0, CLASS.SWAY, 0, 0, 4, CLASS.SWAY, 0, 0, 1, CLASS.BUILDING, 1, 0, 0, 0, 0, 0], 'house gets window row 1 and segment id 1; rock (not a building) gets nothing');
  assert.equal(winRows, 1); assert.deepEqual(Array.from(win.subarray(0, 8)), [64, 128, 128, 255, 0, 0, 0, 0]);
  assert.equal(win.length, WIN_COLS * 4);
  const none = vertexTable(buf, infos, { building: ['house.bmp'] }, () => 0, 8);
  assert.equal(none.data[8], 0, 'no windows list = row 0 (no lit windows)'); assert.equal(none.winRows, 1);
});

// 合成貼圖：亮牆上兩扇暗窗（一扇被窗格分成四片）、一條碰邊的暗縫、一個太小的暗點、一塊鮮豔貨物
function synth(w = 128, h = 128) {
  const px = new Uint8Array(w * h * 4);
  const fill = (x0, y0, x1, y1, c) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) px.set([...c, 255], (y * w + x) * 4); };
  fill(0, 0, w, h, [200, 180, 140]);
  fill(20, 20, 30, 34, [30, 30, 35]); fill(32, 20, 42, 34, [30, 30, 35]); fill(20, 36, 30, 50, [30, 30, 35]); fill(32, 36, 42, 50, [30, 30, 35]); // 四片窗格（中間 2px 窗框）
  fill(70, 60, 84, 80, [25, 40, 60]);
  fill(0, 100, 128, 104, [20, 20, 20]); // 碰邊的暗縫
  fill(100, 20, 102, 22, [10, 10, 10]); // 太小
  fill(90, 84, 104, 96, [200, 40, 30]); // 鮮豔（不暗、不冷 → 本來就不是候選）
  return px;
}
void test('scene: windowRects — 窗格合成一扇、碰邊／太小不算、矩形是貼圖座標', () => {
  const r = windowRects(synth(), 128, 128);
  assert.equal(r.length, 2);
  assert.deepEqual(r[0], [0.156, 0.156, 0.328, 0.391], 'four panes merged into one window');
  assert.deepEqual(r[1], [0.547, 0.469, 0.656, 0.625]);
  assert.deepEqual(windowRects(synth(), 128, 128, undefined, 'pron-roof.bmp'), [], 'name skip list (human check)');
  const dark = synth(); for (let i = 0; i < dark.length; i += 4) dark.set([60, 50, 40], i);
  assert.deepEqual(windowRects(dark, 128, 128), [], 'dark texture (roof tiles) = no windows');
  const keyed = new Uint8Array(128 * 128 * 4); for (let i = 0; i < keyed.length; i += 4) keyed.set([255, 0, 255, 255], i);
  assert.deepEqual(windowRects(keyed, 128, 128), [], 'all magenta (transparent) = no windows');
});
void test('scene R8: 人工排除名單 — 藝術審查 R7-B2 表上 20 張普隆德拉貼圖不給窗，同城標對的照舊', () => {
  const P = 'ÇÁ·ÐÅ×¶ó\\'; // 原廠 GRF 路徑前綴（manifest 裡的鍵）
  const bad = ['pron_min02_01', 'pron_min02_02', 'pron_min02_03', 'pron_min03_01', 'pron_min03_02', 'prontrade_01', 'prontrade_03', 'prontrade_04',
    'al-hou-w1', 'al-hou-w2', 'al-hou-w3', 'al-hou-w4', 'pron-tradew2', 'wepon-wall-3', 'pron-ctwr3', 'wepon-wall-2', 'pron-house-5', 'pron-tl4'];
  for (const n of bad) assert.deepEqual(windowRects(synth(), 128, 128, undefined, `${P}${n}.bmp`), [], n);
  for (const n of ['pron-ch1.bmp', 'pron-ch4.bmp']) assert.deepEqual(windowRects(synth(), 128, 128, undefined, n), [], n); // 根目錄貼圖（無前綴）
  for (const n of [`${P}pron_min04_01.bmp`, `${P}prontrade_02.bmp`, `${P}al-hou-sw1.bmp`, `${P}wepon-wall-1.bmp`, `${P}pron-house-4.bmp`, `${P}pron-tl1.bmp`, 'pron-ch3.bmp', 'pron-ch10.bmp', `${P}xpron-ch1.bmp`])
    assert.equal(windowRects(synth(), 128, 128, undefined, n).length, 2, `kept: ${n}`);
});
void test('sky R9: 清晨和黃昏分得出 — 上午偏冷偏淡（淡金帶青）、下午橘紅；深夜與正午兩組相同；太陽在東半邊＝上午', () => {
  const rb = c => c[0] / c[2];
  for (const e of [-3, 1, 5]) {
    const am = timeOfDay(e, true), pm = timeOfDay(e, false);
    assert.ok(rb(am.sun) < rb(pm.sun) - (e > 0 ? 0.1 : 0.03), `sun e=${e} ${am.sun} vs ${pm.sun}`); // 日出前兩組都偏藍，差距小
    assert.ok(am.sky[1] > am.sky[0] && am.sky[2] > am.sky[0] && am.tint[2] >= am.tint[0], `morning sky/tint lean cyan e=${e} ${am.sky}`);
    assert.ok(rb(pm.tint) > rb(am.tint), `dusk tint redder e=${e}`);
    assert.ok(am.rim[2] > pm.rim[2], `morning rim paler e=${e}`);
  }
  for (const e of [-30, -14, 26, 60]) assert.deepEqual(timeOfDay(e, true), timeOfDay(e, false), `same at e=${e}`);
  assert.deepEqual(timeOfDay(1), timeOfDay(1, false), 'default = afternoon set (R8 behaviour)');
  const dawn = environment('prontera', gt(9, '06:10'), 'clear'), dusk = environment('prontera', gt(9, '17:55'), 'clear');
  assert.ok(dawn.sun.az < 180 && dusk.sun.az > 180);
  assert.deepEqual(dawn.tod, timeOfDay(dawn.sun.elev, true)); assert.deepEqual(dusk.tod, timeOfDay(dusk.sun.elev, false));
  assert.ok(rb(dusk.tod.tint) > rb(dawn.tod.tint) + 0.05, `清晨 vs 黃昏 tint ${dawn.tod.tint} / ${dusk.tod.tint}`);
  assert.ok(dawn.tod.night < 0.3, 'dawn torch/lamps already fading');
});

void test('gfx R9: 火把像火把 — 暖橘、顏色除掉時段色、光心偏右手、閃動 0.5～2 Hz 比燈深', () => {
  const T = GFX.torch, [r, g, b] = T.color;
  assert.ok(r === 1 && g <= 0.6 && b <= 0.25, `warm orange, not pale yellow ${String(T.color)}`);
  assert.ok(T.gain < 1.3, 'below the R8 1.3 that clipped into a white disc');
  const night = [0.8, 0.86, 1.0], l = pickLights({ hero: { x: 0, y: 0, z: 0 }, torch: 1, t: 0.3, tint: night })[0], f = 1 + (flicker(0.3, 0) - 1) * T.flickerDepth;
  assert.ok(Math.abs(flicker(0.3, 0) - 1) > 0.01, 'sample a moment that flickers');
  [r, g, b].forEach((c, i) => assert.ok(Math.abs(l[4 + i] - c / night[i] * T.gain * f) < 1e-9, `channel ${i} divided by the night tint`));
  assert.ok(Math.abs(l[4] * night[0] / (l[6] * night[2]) - r / b) < 1e-9, 'after the scene tint it is the torch colour again');
  const noTint = pickLights({ hero: { x: 0, y: 0, z: 0 }, torch: 1, t: 0.3 })[0]; assert.ok(Math.abs(noTint[4] - r * T.gain * f) < 1e-9, 'no tint given = plain colour');
  // 右手（RO 方向 0 南、2 西、4 北、6 東；Legacy EntityWalk.js:139）
  const close = (a, b2) => a.every((x, i) => Math.abs(x - b2[i]) < 1e-9);
  const [h, fw] = T.hand;
  assert.ok(close(torchOffset(4), [h, fw]), `facing north: right = east ${String(torchOffset(4))}`);
  assert.ok(close(torchOffset(0), [-h, -fw]), 'facing south: right = west');
  assert.ok(close(torchOffset(6), [fw, -h]), 'facing east: right = south');
  assert.ok(close(torchOffset(2), [-fw, h]), 'facing west: right = north');
  assert.ok(close(torchOffset(undefined), torchOffset(0)) && close(torchOffset('x'), torchOffset(0)), 'unknown direction = south');
  assert.ok(Math.hypot(...torchOffset(3)) < 1, 'only slightly off centre');
  let lo = Infinity, hi = -Infinity; for (let t = 0; t < 30; t += 0.01) { const v = flicker(t, 0); lo = Math.min(lo, v); hi = Math.max(hi, v); }
  assert.ok(hi - 1 <= 0.085 && 1 - lo <= 0.085, `lamp flicker within ±8.5% (${lo}, ${hi})`);
  assert.ok(T.flickerDepth > 1 && (hi - 1) * T.flickerDepth <= 0.13, 'torch flickers deeper than lamps but ≤ ±13%');
  const others = pickLights({ hero: { x: 0, y: 0, z: 0 }, others: [{ x: 1, y: 0, z: 0 }], torch: 1, t: 0 });
  assert.ok(others[1][4] < others[0][4] && others[1][3] === T.otherRadius, 'other players dimmer');
});

void test('gfx R9: 影子在火把／夜燈光裡淡掉（藝術審查 L2）', () => {
  assert.equal(shadowAlpha([], 0, 0, 0), GFX.shadow, 'no light = full shadow');
  const torch = [[0, -1.6, 0, 5.5, 1.1, 0.55, 0.2]];
  assert.ok(shadowAlpha(torch, 0, -1, 0) <= 0.35, `under the torch ${shadowAlpha(torch, 0, -1, 0)}`);
  assert.equal(shadowAlpha(torch, 8, -1, 0), GFX.shadow, 'outside the radius = full shadow');
  const mid = shadowAlpha(torch, 3.5, -1, 0); assert.ok(mid > shadowAlpha(torch, 0, -1, 0) && mid < GFX.shadow, `fades with distance ${mid}`);
  assert.equal(Math.round(mid * 10) / 10, mid, 'quantised to 0.1 (flicker does not rewrite meshes every frame)');
  assert.ok(shadowAlpha(torch, 0, -1, 0) >= GFX.shadow * 0.2 - 1e-9, 'never fully removed');
});

void test('scene R9: 沙漠城／燈籠城每棟房屋正面一盞暖光；其他城不加；重複光源合併；夢羅克 4 張標不準的窗排除', () => {
  const house = rsm('a\\민가.rsm'), lamp = rsm('a\\가로등.rsm');
  const boxless = rsm('a\\민가2.rsm');
  const raw = { rsm: { [boxless]: { tex: ['wall2.bmp'] }, [house]: { tex: ['wall.bmp'], box: { min: [-40, -20, -20], max: [40, 0, 40] } }, [lamp]: { tex: ['lamp.bmp'], box: { min: [0, -10, 0], max: [0, 0, 0] } } },
    inst: [{ f: boxless, x: 60, y: 0, z: 60, s: [1, 1, 1] }, { f: house, x: 100, y: 0, z: 50, s: [0.2, 0.2, 0.2] }, { f: lamp, x: 10, y: 0, z: 20, s: [1, 1, 1] }, { f: lamp, x: 10.5, y: 0, z: 20.5, s: [1, 1, 1] }], lights: [] };
  const desert = sceneOf('morocc', raw).lights, half = 60 / 2 * 0.2; // 短邊 60（z，x 是 80）× 縮放；沒有外框的房屋不放
  assert.equal(townStyle('morocc'), 'desert'); assert.equal(townStyle('moc_fild01'), 'default', 'fields stay default'); assert.equal(townStyle('morocc_in'), 'default'); assert.equal(townStyle('veins'), 'desert');
  const H = desert.filter(l => l[3] === HOUSE_LIGHT.radius);
  assert.equal(H.length, 1);
  assert.deepEqual(H[0].slice(0, 3), [100, -HOUSE_LIGHT.height, 50 - half - HOUSE_LIGHT.out], 'in front (south, camera side) of the wall');
  assert.deepEqual(H[0].slice(4), TOWN_LIGHT.desert.map(c => Math.round(c * HOUSE_LIGHT.gain * 100) / 100));
  assert.equal(sceneOf('payon', raw).lights.filter(l => l[3] === HOUSE_LIGHT.radius).length, 1, 'lantern towns too');
  for (const m of ['prontera', 'g8l_hub', 'geffen', 'prt_fild08']) assert.equal(sceneOf(m, raw).lights.filter(l => l[3] === HOUSE_LIGHT.radius).length, 0, m);
  assert.equal(sceneOf('prontera', raw).lights.length, 1, 'two lamps 0.7 apart = one light');
  assert.equal(dedupeLights([[0, 0, 0, 8, 1, 1, 1], [1.6, 0, 0, 8, 1, 1, 1]]).length, 2, '1.6 apart kept');
  assert.equal(dedupeLights([[0, 0, 0, 8, 1, 1, 1], [1, 0, 0, 8, 0.5, 1, 1]]).length, 2, 'different colour kept');
  assert.equal(dedupeLights([[0, 0, 0, 8, 1, 1, 1], [0, 5, 1, 8, 1, 1, 1]]).length, 1, 'height ignored (same spot on the map)');
  const P = '¸ð·ÎÄÚ\\';
  for (const n of ['moh2-r', 'mo-shop2', 'mo-house-wall1', 'mo-house-wall2']) assert.deepEqual(windowRects(synth(), 128, 128, undefined, `${P}${n}.bmp`), [], n);
  for (const n of ['moh2-w1', 'mo-house-wall3', 'mo-shop1', 'moh2-rr', 'mo-house-wall12']) assert.equal(windowRects(synth(), 128, 128, undefined, `${P}${n}.bmp`).length, 2, `kept: ${n}`);
});

void test('scene/gfx R7: 燈罩玻璃 —整張偏白低彩度才算；頂點表把燈罩標 1、其他燈的貼圖 0', () => {
  const tex = c => { const px = new Uint8Array(64 * 64 * 4); for (let i = 0; i < px.length; i += 4) px.set([...c, 255], i); return px; };
  assert.equal(isLampGlass(tex([235, 230, 215]), 64, 64), true, 'white shade');
  assert.equal(isLampGlass(tex([200, 170, 120]), 64, 64), false, 'beige stone (not bright enough share)');
  assert.equal(isLampGlass(tex([240, 200, 150]), 64, 64), false, 'bright warm wood (saturated)');
  assert.equal(isLampGlass(tex([255, 0, 255]), 64, 64), false, 'all transparent');
  const b64 = px => ({ w: 64, h: 64, b64: Buffer.from(px).toString('base64') });
  assert.deepEqual(lampGlassOf(['shade.bmp', 'pole.bmp', 'gone.bmp'], { 'shade.bmp': b64(tex([235, 230, 215])), 'pole.bmp': b64(tex([90, 80, 70])) }), ['shade.bmp']);
  const buf = new Float32Array(2 * 9), infos = [{ filename: 'data/texture/shade.bmp', vertOffset: 0, vertCount: 1 }, { filename: 'data/texture/pole.bmp', vertOffset: 1, vertCount: 1 }];
  const { data } = vertexTable(buf, infos, { lamp: ['shade.bmp', 'pole.bmp'], lampGlass: ['shade.bmp'] }, () => 0, 4);
  assert.deepEqual(Array.from(data.subarray(0, 8)), [1, CLASS.LAMP, 0, 0, 0, CLASS.LAMP, 1, 0]);
});
void test('scene R7: windowRects 每一道篩選各一個例子', () => {
  const W = 128, wall = [200, 180, 140];
  const make = (blocks, base = wall) => { const px = new Uint8Array(W * W * 4); for (let i = 0; i < px.length; i += 4) px.set([...base, 255], i);
    for (const [x0, y0, x1, y1, c] of blocks) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) px.set(c.length === 4 ? c : [...c, 255], (y * W + x) * 4); return px; };
  const n = (blocks, base) => windowRects(make(blocks, base), W, W).length, dark = [30, 30, 35];
  assert.equal(n([[40, 40, 54, 60, dark]]), 1, 'baseline: one window');
  assert.equal(n([[40, 40, 54, 60, [5, 5, 5]]], [60, 50, 40]), 0, 'dark texture (wall median < 0.3) = no windows even with darker blocks');
  assert.equal(n([[40, 40, 54, 60, [0, 0, 0, 0]]]), 0, 'transparent pixels are not glass');
  assert.equal(n([[20, 40, 38, 76, dark], [40, 40, 58, 76, dark]]), 2, 'two big neighbours: the merge would be too big, keep both');
  assert.equal(n([[40, 40, 43, 52, dark]]), 0, 'too thin (3 px)');
  assert.equal(n([[30, 40, 70, 46, dark]]), 0, 'too long (aspect)');
  assert.equal(n([[40, 40, 54, 60, dark], [41, 41, 53, 59, [190, 170, 130]]]), 0, 'mostly empty inside (fill)');
  assert.equal(n([[0, 60, 12, 76, dark]]), 0, 'touches the texture edge');
  assert.equal(n([[40, 40, 54, 60, [120, 20, 10]]]), 0, 'saturated warm dark = goods, not glass');
  assert.equal(n([[34, 34, 60, 66, [90, 80, 70]], [40, 40, 54, 60, [60, 60, 60]]]), 0, 'surroundings not brighter than the window');
  const panes = windowRects(make([[40, 40, 46, 60, dark], [48, 40, 54, 60, dark]]), W, W);
  assert.equal(panes.length, 1, 'panes 2 px apart merge'); assert.equal(windowRects(make([[40, 40, 46, 60, dark], [49, 40, 55, 60, dark]]), W, W).length, 2, 'panes 3 px apart stay separate');
  assert.equal(isLampGlass(make([], [170, 170, 170]), W, W), false, 'grey but no bright pixels = not a shade');
});
void test('scene: windowsWanted／windowsOf — 燈籠城與世界樹不做窗', () => {
  assert.equal(windowsWanted('prontera'), true); assert.equal(windowsWanted('morocc'), true);
  assert.equal(windowsWanted('payon'), false); assert.equal(windowsWanted('g8l_hub'), false);
  const tex = { 'a.bmp': { w: 128, h: 128, b64: Buffer.from(synth()).toString('base64') } };
  assert.equal(windowsOf('prontera', ['a.bmp', 'missing.bmp'], tex)['a.bmp'].length, 2);
  assert.deepEqual(windowsOf('payon', ['a.bmp'], tex), {});
});

// CP949 編碼器（Node 只有解碼）：把兩位元組韓文區全部解一次反查
const CP949 = new Map();
{ const d = new TextDecoder('euc-kr'); for (let a = 0xb0; a <= 0xc8; a++) for (let b = 0xa1; b <= 0xfe; b++) CP949.set(d.decode(Uint8Array.of(a, b)), String.fromCharCode(a, b)); }
const rsm = s => [...s].map(c => CP949.get(c) ?? c).join(''); // 和 Legacy readBinaryString 讀到的 latin1 字串一樣

void test('scene: 用原廠 RSM 韓文名分類 — 樹會擺、房屋／石頭／樹墩不擺、燈另外收', () => {
  assert.equal(classOf(rsm('프론테라\\나무01.rsm')), 'sway');
  assert.equal(classOf(rsm('프론테라\\민가01.rsm')), 'building');
  assert.equal(classOf(rsm('필드\\바위01.rsm')), 'other');
  assert.equal(classOf(rsm('필드\\나무등걸.rsm')), 'other', 'tree stump does not sway');
  assert.equal(classOf(rsm('프론테라\\가로등.rsm')), 'lamp');
  const raw = { rsm: { [rsm('a\\나무.rsm')]: { tex: ['leaf.bmp', 'wall.bmp'] }, [rsm('a\\민가.rsm')]: { tex: ['wall.bmp'] }, [rsm('a\\가로등.rsm')]: { tex: ['lamp.bmp'], box: { min: [0, -10, 0], max: [0, 0, 0] } } },
    inst: [{ f: rsm('a\\가로등.rsm'), x: 10, y: 0, z: 20, s: [1, 1, 1] }], lights: [] };
  const s = sceneOf('prontera', raw);
  assert.deepEqual(s.sway, ['leaf.bmp']); assert.deepEqual(s.building, ['wall.bmp'], 'shared with a house = does not sway'); assert.deepEqual(s.lamp, ['lamp.bmp']);
  assert.deepEqual(s.lights[0].slice(0, 4), [10, -3.5, 20, 8], 'lamp light at most 3.5 above ground');
  assert.equal(townStyle('payon'), 'lantern'); assert.equal(townStyle('prontera'), 'default');
});

void test('glsl: 模型頂點／前景動畫模型注入 — 原文全留', () => {
  const pos = 'gl_Position     = uProjectionMat * uModelViewMat * vec4( aPosition, 1.0);', vs = injectModelsVs(modelsVs); assert.ok(vs); keepsOriginal(modelsVs, vs, [pos]);
  assert.ok(vs.includes('vec4( g211Sway(aPosition), 1.0);'), 'only the position goes through sway');
  assert.match(vs, /if \(uG211VtxOn < 0\.5\) return p;|uG211VtxOn/, 'off switch');
  const a = injectAnimated(animFs); assert.ok(a); keepsOriginal(animFs, a);
});

void test('sky R10: 夜晚場景明顯變暗、偏藍；角色比場景亮；清晨 06:40／黃昏不變', () => {
  const Y = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2], n = timeOfDay(-30);
  const scene = Y(n.tint) * Y(n.sun);
  assert.ok(Y(n.tint) >= 0.3 && Y(n.tint) <= 0.5, `night tint luma ${Y(n.tint)}`);
  assert.ok(scene <= 0.3, `night scene (tint × moon) ${scene}`);
  assert.ok(n.tint[2] / n.tint[0] >= 1.6, 'cold moonlight');
  assert.ok(Y(n.sprite) >= 0.65 && Y(n.sprite) <= 0.8 && Y(n.sprite) > Y(n.tint) + 0.2, `sprites readable but still night ${Y(n.sprite)}`);
  assert.deepEqual(timeOfDay(1.8, true).tint.map(x => +x.toFixed(4)), [0.946, 1, 1.027].map(x => +x.toFixed(4)), 'R9 dawn 06:40 unchanged');
  assert.deepEqual(timeOfDay(2, false).tint.map(x => +x.toFixed(4)), timeOfDay(2).tint.map(x => +x.toFixed(4)));
  const dusk = timeOfDay(2); assert.ok(Math.abs(dusk.tint[0] - (0.99 + (1.01 - 0.99) / 8)) < 1e-9, 'R9 dusk unchanged');
});

void test('gfx R10: 夜燈也除掉時段色（夜裡不跟著場景變暗）', () => {
  const tint = [0.36, 0.43, 0.64], lamp = [5, -3, 5, 8, 1, 0.7, 0.4];
  const l = pickLights({ hero: { x: 0, y: 0, z: 0 }, mapLights: [lamp], torch: 0, night: 1, t: 2, tint })[0], f = flicker(2, 5 * 0.37 + 5 * 0.11) * GFX.lampGain;
  [4, 5, 6].forEach((k, i) => assert.ok(Math.abs(l[k] - lamp[k] * f / tint[i]) < 1e-9, `channel ${i}`));
  const plain = pickLights({ hero: { x: 0, y: 0, z: 0 }, mapLights: [lamp], torch: 0, night: 1, t: 2 })[0];
  assert.ok(Math.abs(plain[4] - lamp[4] * f) < 1e-9, 'no tint = unchanged');
});

void test('gfx R10: 模型夜裡多壓一截（和地面月光同暗），晨昏幾乎不變', () => {
  assert.equal(modelNight(0), 1);
  assert.ok(Math.abs(modelNight(1) - 0.62) < 1e-9);
  assert.ok(modelNight(0.135) > 0.99, 'dawn 06:40 ~ unchanged');
  assert.ok(modelNight(0.5) < modelNight(0.3) && modelNight(0.3) < 1);
});

void test('gfx R10 雨: 陰雨降飽和的量跟雲量走——晴 0、陰天中間、雨／暴風最多；夜裡降到 40%', () => {
  const at = (kind, night = 0) => overcast({ weather: WEATHER[kind], tod: { night } });
  assert.equal(at('clear'), 0);
  assert.ok(at('cloudy') > 0.3 && at('cloudy') < at('rain'), `cloudy ${at('cloudy')}`);
  assert.ok(Math.abs(at('rain') - 0.55) < 1e-9 && Math.abs(at('storm') - 0.55) < 1e-9);
  assert.ok(Math.abs(at('rain', 1) - 0.22) < 1e-9, 'night: picture is already dark blue');
  assert.ok(at('sand') === 0, 'desert sand storm keeps its colour');
});
