// G8L-211 天氣補齊（g211-gfx-weather）：雪、櫻花、落葉、貼地霧團、工業霧、空拍機天空、煙火（晴天晚上偶爾放）。
// - 圖→天氣候選表：Legacy 地圖天氣表（xmas 下雪、einbroch 工業霧）＋台服常識（天津崑崙洛陽櫻花、斐揚休格楓葉、尼芙菲姆濃霧）。
// - 煙火排程：只在台北時間日落後～23:00、這張圖晴天（開場收場同一段、不在過渡中）才放；同一張圖同一刻大家同一場（地圖名＋時間種子）。
// - 著色器在真的 WebGL2（無頭 Chromium、SwiftShader）裡畫，讀回像素：有量才有東西、顏色對、煙火炸在指定的畫面位置。
// - 接線：一幀一次 drawArrays；原廠同一種天氣在跑時不疊；原廠雲霧 effectID／effectId 大小寫 bug 外包修。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { after } from 'node:test';
import { GAME_DAY, GAME_EPOCH, GAME_SUNSET, gameDay, gameHour, FIREWORKS, SEGMENT, WEATHER, WEATHER_WEIGHTS, climateOf, environment, fireworkBursts, fireworksAt, fireworksShow, leavesNow, weatherAt, caveNebula, nightOf, setSkyCave, wildNebula } from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
import { cellTable } from '../ops/ro-stack/dashboard/odin-gfx-foliage.mjs'; import { FIREWORK, FIREWORK_FS, FIREWORK_VS, FLAKES, FLAKE_FS, FLAKE_VS, KINDS, MAX_BURSTS, SNOW_LAYERS, SPARK_REACH, WEATHER_TIERS, activeBursts, burstAnchor, fixCloudEffectId, flakeCounts, installWeather, ramp, skyLookOf, weatherTier } from '../ops/ro-stack/dashboard/odin-gfx-weather.mjs';
import { DEFAULT_LOOK, PHOTO, SKY_PHOTOS, createSky, photoOf, setAir, setHorizon, setSkyLook, skyAir, skyline, skyLook, skyPhotoUrl } from '../ops/ro-stack/dashboard/odin-sky.mjs';
import { installGfx } from '../ops/ro-stack/dashboard/odin-gfx.mjs';
import { injectGround, voidCells } from '../ops/ro-stack/dashboard/odin-gfx-glsl.mjs';
import groundVs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Map/Ground.vs.raw.js';
import groundFs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Map/Ground.fs.raw.js';
import modelsFs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Effects/Shaders/GLSL/Models.fs.raw.js';
import modelsVs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Effects/Shaders/GLSL/Models.vs.raw.js';
import spriteFs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/SpriteBatch.fs.raw.js';
import { BAKE_INDEX } from '../ops/ro-stack/dashboard/odin-gfx-glsl.mjs';
const bakeJson = maps => async url => (url === BAKE_INDEX ? { maps: Object.fromEntries(Object.keys(maps).map(m => [m, m])) } : maps[/\/m\/(.+)\.json$/.exec(url)[1]]); // 假的光影清單：索引，再來是那張圖自己的一筆

// 遊戲時刻（12/17：一天＝現實 2 小時）：第 day 個遊戲日的 hm → 現實 ms
const gt = (day, hm) => { const [h, m] = hm.split(':').map(Number); return GAME_EPOCH + (day + (h + m / 60) / 24) * GAME_DAY; };
const tw = (date, hm) => Date.parse(`${date}T${hm}:00+08:00`);
const twHour = ms => ((ms + 8 * 3600e3) % 86400e3) / 3600e3;
const ODD = [null, undefined, 0, '', false, 'toString', '__proto__', 'constructor', 'hasOwnProperty'];

void test('落葉頻率（使用者 12/17「楓葉出現頻率很高」）：場景零星落葉約五分之一的天氣段才飄、同氣候同一段一致；落葉天只剩一成左右', () => {
  const N = 4000, ks = Array.from({ length: N }, (_, k) => k), share = map => ks.filter(k => leavesNow(map, k)).length / N;
  for (const map of ['prt_fild08', 'payon']) assert.ok(share(map) > 0.15 && share(map) < 0.25, `${map} ${share(map)}`);
  assert.ok(ks.every(k => leavesNow('prt_fild08', k) === leavesNow('prt_fild05', k)));
  for (const map of ['g8l_hub', 'splendide', 'prontera', 'geffen', 'izlude', 'morocc', ...ODD]) assert.equal(share(map), 0, `${map}：城鎮不飄零星落葉（使用者 12/23）`);
  const w = WEATHER_WEIGHTS.autumn; assert.ok(w.leaves / Object.values(w).reduce((a, b) => a + b) < 0.1);
});

// ---- 圖→天氣候選表 ----
void test('weather: 圖→天氣候選表（Legacy 地圖表＋台服常識）；奇怪的輸入一律當室內', () => {
  const want = { xmas: 'polar', xmas_fild01: 'polar', einbroch: 'industrial', ein_fild01: 'industrial', einbech: 'industrial', niflheim: 'misty', nif_fild01: 'misty', glast_01: 'indoor',
    amatsu: 'blossom', ama_fild01: 'blossom', gonryun: 'blossom', louyang: 'blossom', payon: 'autumn', pay_fild04: 'autumn', pay_arche: 'autumn', hugel: 'autumn', hu_fild01: 'autumn',
    prontera: 'temperate', morocc: 'desert', rachel: 'snow', comodo: 'tropic', payon_in01: 'indoor', ein_dun01: 'indoor', ama_in01: 'indoor', 'PAYON.gat': 'autumn' };
  for (const [map, c] of Object.entries(want)) assert.equal(climateOf(map.replace(/\.gat$/, '')), c, map);
  for (const x of ODD) assert.ok(['indoor', 'temperate'].includes(climateOf(x)), String(x));
  for (const x of [null, undefined, '']) assert.equal(climateOf(x), 'indoor');
  assert.deepEqual(WEATHER_WEIGHTS.polar, { snow: 1 }, 'Legacy WeatherEffect.js:34 xmas 整張圖固定下雪');
  for (const [c, kind] of [['blossom', 'sakura'], ['autumn', 'leaves'], ['industrial', 'smog'], ['misty', 'fog']]) {
    const w = WEATHER_WEIGHTS[c];
    assert.ok(w[kind] > 0, `${c} 有 ${kind}`);
    for (const k of Object.keys(w)) assert.ok(WEATHER[k], `${c}.${k} 是已知天氣`);
  }
  assert.ok(WEATHER_WEIGHTS.blossom.clear > WEATHER_WEIGHTS.blossom.sakura && WEATHER_WEIGHTS.autumn.clear > WEATHER_WEIGHTS.autumn.leaves, '晴天仍最多');
  const keys = Object.keys(WEATHER.clear).sort();
  for (const [k, w] of Object.entries(WEATHER)) assert.deepEqual(Object.keys(w).sort(), keys, `${k} 每個欄位都有（沒有 undefined 混進著色器）`);
  assert.equal(WEATHER.sakura.petal, 1); assert.equal(WEATHER.leaves.leaf, 1); assert.equal(WEATHER.smog.smog, 1);
  for (const k of ['clear', 'cloudy', 'rain', 'storm', 'snow', 'sand']) assert.equal(WEATHER[k].petal + WEATHER[k].leaf + WEATHER[k].mist + WEATHER[k].smog, 0, `${k} 不帶新粒子`);
  for (const k of Object.keys(WEATHER)) assert.equal(WEATHER[k].mist, 0, `${k} 不畫貼地霧團（使用者 12/17：白色網斑不自然）`);
});

void test('weather: 每圖隨機天氣真的會輪到櫻花／落葉／工業霧／濃霧；xmas 永遠下雪', () => {
  const seen = (map, kind) => { let n = 0; for (let h = 0; h < 24 * 30; h++) if (weatherAt(map, SEGMENT.anchor + h * 3600e3).kind === kind) n++; return n / (24 * 30); };
  for (const [map, kind, lo, hi] of [['amatsu', 'sakura', 0.12, 0.4], ['payon', 'leaves', 0.12, 0.4], ['einbroch', 'smog', 0.25, 0.6], ['niflheim', 'fog', 0.2, 0.55]]) {
    const r = seen(map, kind);
    assert.ok(r >= lo && r <= hi, `${map} ${kind} ${r.toFixed(2)}`);
  }
  assert.equal(seen('xmas', 'snow'), 1);
  assert.equal(seen('prontera', 'sakura') + seen('prontera', 'leaves') + seen('prontera', 'smog'), 0, '溫帶圖不會出現新天氣');
});

// ---- 煙火排程 ----
void test('fireworks: 只在遊戲時刻日落後～23:00、這張圖晴天時放；每場 30～60 秒；每個遊戲晚上最多一場', () => {
  const from = tw('2026-12-01', '00:00'), days = 60;
  for (const map of ['prontera', 'payon', 'amatsu', 'geffen', 'alberta', 'einbroch']) {
    const shows = [];
    for (let k = gameDay(from), end = k + days * 12; k < end; k++) { const s = fireworksShow(map, k); if (s) shows.push(s); }
    for (const s of shows) {
      const dur = s.end - s.start, h0 = gameHour(s.start), h1 = gameHour(s.end);
      assert.ok(dur >= FIREWORKS.minMs && dur <= FIREWORKS.maxMs, `${map} 長度 ${dur}`);
      assert.ok(h0 >= GAME_SUNSET, `${map} 日落後 ${h0}`);
      assert.ok(h1 <= 23, `${map} 23:00 前 ${h0.toFixed(2)}～${h1.toFixed(2)}`);
      const a = weatherAt(map, s.start), b = weatherAt(map, s.end);
      assert.ok(a.kind === 'clear' && b.kind === 'clear' && a.blend === 1 && a.segment === b.segment, `${map} 晴天整場`);
      for (const ms of [s.start, s.start + dur / 2, s.end - 1]) assert.deepEqual(fireworksAt(map, ms), s, '正在放');
      assert.equal(fireworksAt(map, s.end), null); assert.equal(fireworksAt(map, s.start - 1), null);
    }
    if (map === 'einbroch') { assert.ok(shows.length < days * 2.5, '工業霧圖少很多（晴天只佔 14%；720 個晚上）'); continue; }
    assert.ok(shows.length >= days && shows.length <= days * 12 * 0.5, `${map} ${days} 天 ${shows.length} 場：偶爾才有`);
  }
  for (const map of ['xmas', 'prt_in', 'payon_in01', null, undefined, '']) for (let k = 0; k < 24 * 10; k++) assert.equal(fireworksShow(map, gameDay(from) + k), null, `${map} 不放（室內、只下雪的圖）`);
  assert.equal(fireworksAt('prontera', gt(10, '12:00')), null, '白天不放');
});

void test('fireworks: 同一張圖同一刻大家看到同一場、同樣的每一發；不同圖不同場', () => {
  const k0 = gameDay(tw('2026-12-01', '18:00'));
  let a = null; for (let k = k0; !a && k < k0 + 24 * 30; k++) a = fireworksShow('prontera', k);
  assert.ok(a);
  assert.deepEqual(fireworksShow('prontera', a.slot), a);
  assert.deepEqual(fireworkBursts(a), fireworkBursts({ ...a }));
  let other = 0; for (let k = k0; k < k0 + 24 * 30; k++) { const p = fireworksShow('prontera', k), g = fireworksShow('geffen', k); if (p && g && p.start !== g.start) other++; }
  assert.ok(other > 0, '不同圖不同時刻');
});

void test('fireworks: 每一發的時刻、畫面位置、高度、顏色；最後 6 秒連發收尾', () => {
  const show = { map: 'prontera', slot: 123, start: 1e12, end: 1e12 + 45e3 }, list = fireworkBursts(show);
  assert.ok(list.length >= 20 && list.length <= 45, `${list.length} 發`);
  assert.equal(list[0].at, show.start);
  list.forEach((b, i) => {
    assert.equal(b.j, i);
    assert.ok(b.at < show.end - 2500, '最後一發也來得及炸完');
    assert.ok(b.sx >= -0.3 && b.sx <= 0.3 && b.sy >= 0.68 && b.sy <= 0.72, '畫面上半部、左右不貼邊（R2 中控 12/10 第 2 條：放大後炸開中心上移，下緣不壓主角）');
    assert.ok(b.height >= 11 && b.height <= 18 && b.scale >= 0.7 && b.scale <= 1.1);
    for (const c of [b.color, b.color2]) assert.ok(Number.isInteger(c) && c >= 0 && c < 5, '原廠 5 色');
    if (i) { const gap = b.at - list[i - 1].at; assert.ok(gap >= 449 && gap <= FIREWORKS.every * 1.4 * 1000 + 1, `間隔 ${gap}`); }
  });
  const tail = list.filter(b => b.at > show.end - FIREWORKS.finaleMs - 2500);
  assert.ok(tail.length >= 8, '收尾連發');
  for (let i = 2; i < tail.length; i++) assert.ok(Math.abs(tail[i].at - tail[i - 1].at - 450) < 1);
  assert.deepEqual(fireworkBursts({ ...show, end: show.start + 2000 }), [], '太短的一場沒有發');
});

void test('fireworks: activeBursts 只取升空中／炸開中的，最多 MAX_BURSTS 發', () => {
  const b = j => ({ j, at: j * 1000, height: 14 }), all = Array.from({ length: 30 }, (_, j) => b(j)), asc = 14 / FIREWORK.rise, life = FIREWORK.life * 1.2;
  assert.deepEqual(activeBursts(all, 0).map(x => x.j), [0]);
  assert.deepEqual(activeBursts(all, 5000).map(x => [x.j, x.t]), [0, 1, 2, 3, 4, 5].map(j => [j, 5 - j]).filter(([, t]) => t <= asc + life));
  assert.deepEqual(activeBursts(all, 5000).map(x => x.j), [2, 3, 4, 5], '升 1.56 秒＋炸 1.8 秒內');
  assert.ok(activeBursts(all, 5000).every(x => x.t >= 0 && x.t <= asc + life));
  assert.equal(activeBursts(all.map(x => ({ ...x, at: 0 })), 100).length, MAX_BURSTS);
  for (const x of [null, undefined, []]) assert.deepEqual(activeBursts(x, 0), []);
  assert.deepEqual(activeBursts(all, -1), []);
});

// ---- 鏡頭：炸開點落在畫面上的指定位置（god view、空拍機抬頭都在畫面裡） ----
const sub = (a, b) => a.map((x, i) => x - b[i]), norm = v => { const n = Math.hypot(...v); return v.map(x => x / n); }, cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
function lookAt(eye, at, up = [0, -1, 0]) { // gl-matrix 同式（column-major）；世界 y 往下（Legacy）
  const z = norm(sub(eye, at)), x = norm(cross(up, z)), y = cross(z, x);
  return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1]);
}
function perspective(fovy, aspect, near, far, shiftY = 0) { const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far); return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, shiftY, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]); }
const mul = (m, v) => [0, 1, 2, 3].map(r => m[r] * v[0] + m[4 + r] * v[1] + m[8 + r] * v[2] + m[12 + r] * v[3]);
const ndcOf = (view, proj, x, up, z) => { const c = mul(proj, mul(view, [x, -up, z, 1])); return [c[0] / c[3], c[1] / c[3], c[3]]; };
const CAMS = {
  god: { view: lookAt([100, -38, 132], [100, 0, 100]), proj: perspective(0.6, 390 / 844, 1, 800, -0.1) }, // RO 的斜上方鏡頭（手機直式）
  look: { view: lookAt([100, -6, 110], [100, -20, 70]), proj: perspective(0.9, 390 / 844, 1, 800) }, // 空拍機抬頭
};

void test('fireworks: burstAnchor 讓炸開點投影回畫面 (sx, sy)；高度＝地面＋height（距離在 35～70 格內時）', () => {
  for (const [name, cam] of Object.entries(CAMS)) for (const [sx, sy] of [[0, 0.3], [-0.5, 0.12], [0.5, 0.62], [0.2, 0.45]]) for (const H of [11, 18]) {
    const a = burstAnchor(cam.view, cam.proj, sx, sy, 0, H), top = a[2] + a[3];
    const [nx, ny, w] = ndcOf(cam.view, cam.proj, a[0], top, a[1]);
    assert.ok(w > 0 && Math.abs(nx - sx) < 1e-3 && Math.abs(ny - sy) < 1e-3, `${name} (${sx},${sy}) -> (${nx.toFixed(3)},${ny.toFixed(3)})`);
    assert.ok(a[3] >= 4 && a[2] <= 0, '火箭從地面（或更低）升上去，至少升 4 格');
    const D = Math.hypot(a[0] - (name === 'god' ? 100 : 100), top - (name === 'god' ? 38 : 6), a[1] - (name === 'god' ? 132 : 110));
    assert.ok(D >= 35 - 1e-3 && D <= 70 + 1e-3, `${name} 距離 ${D.toFixed(1)}`);
    if (D > 35.01 && D < 69.99) assert.ok(Math.abs(top - H) < 1e-3, `${name} 高度 ${top}`);
  }
  const flat = burstAnchor(lookAt([0, -5, 0], [0, -5, -10]), CAMS.look.proj, 0, 0, 0, 14); // 視線水平：找不到那個高度 → 取最遠
  assert.ok(flat.every(Number.isFinite));
  assert.ok(Math.abs(Math.hypot(flat[0], flat[1]) - 70) < 1e-3);
  assert.deepEqual(burstAnchor([...CAMS.god.view], [...CAMS.god.proj], 0, 0.3, 0, 14), burstAnchor(CAMS.god.view, CAMS.god.proj, 0, 0.3, 0, 14), '一般陣列與 Float32Array 同結果');
});

// ---- 量、分級、雲霧 bug ----
void test('weather: 分級（同 #841 雨）、量漸變、每種畫幾顆', () => {
  for (const [lv, perf, want] of [[1, false, 0], [2, false, 1], [3, false, 2], [4, false, -1], [1, true, 3], [3, true, 3], [4, true, -1], [0, false, -1], [NaN, false, -1], [undefined, false, -1], [null, true, -1], ['2', false, 1]]) assert.equal(weatherTier(lv, perf), want, `${lv} ${perf}`);
  for (const k of [...KINDS, 'sparks']) for (let i = 1; i < 4; i++) assert.ok(WEATHER_TIERS[i][k] <= WEATHER_TIERS[i - 1][k], `${k} 越降越少`);
  assert.equal(WEATHER_TIERS[3].mist, 0, '最低級不畫霧團（大片半透明最吃填充率）');
  assert.equal(ramp(0, 1, 1), 0.2); assert.equal(ramp(1, 0, 1), 0.8); assert.equal(ramp(0.5, 0.55, 1), 0.55); assert.equal(ramp(0.5, 0.45, 1), 0.45);
  assert.equal(ramp(0, 1, 100), 0.2, 'dt 上限 1 秒（切頁回來不跳）');
  for (const [target, dt] of [[NaN, 1], [-1, 1], [1, NaN], [1, -5], [undefined, undefined]]) { const r = ramp(0.3, target, dt); assert.ok(Number.isFinite(r) && r >= 0 && r <= 1, `${target} ${dt}`); }
  assert.deepEqual(flakeCounts(0, { snow: 1 }), [900, 900, 900, 900]);
  assert.deepEqual(flakeCounts(1, { snow: 0.5, petal: 1, leaf: 0, mist: 1 }), [320, 540, 540, 566]);
  assert.deepEqual(flakeCounts(0, { snow: 0.005, petal: 2, leaf: -1, mist: NaN }), [0, 320, 320, 320], '太少不畫、超過 1 當 1、負數與 NaN 當 0');
  for (const t of [-1, 4, NaN, undefined]) assert.deepEqual(flakeCounts(t, { snow: 1 }), [0, 0, 0, 0]);
  for (const x of [null, undefined, {}, 'x']) assert.deepEqual(flakeCounts(0, x), [0, 0, 0, 0]);
});

void test('weather: 原廠雲霧 effectID／effectId 大小寫 bug 外包一層修（不改原廠檔、只修一次、不蓋原本有的值）', () => {
  // eslint-disable-next-line typescript/unbound-method -- 比對函式本身：外包前後是不是同一個
  const seen = [], Cloud = { startOrRestart: function (p) { seen.push([this, p.Inst.effectId]); return 'r'; } }, orig = Cloud.startOrRestart;
  assert.equal(fixCloudEffectId(Cloud), orig);
  // eslint-disable-next-line typescript/unbound-method -- 比對函式本身：外包前後是不是同一個
  assert.notEqual(Cloud.startOrRestart, orig);
  assert.equal(Cloud.startOrRestart({ Inst: { effectID: 233 } }), 'r');
  assert.equal(Cloud.startOrRestart({ Inst: { effectID: 233, effectId: 516 } }), 'r');
  Cloud.startOrRestart({ Inst: {} });
  assert.deepEqual(seen.map(s => s[1]), [233, 516, undefined]);
  assert.ok(seen.every(s => s[0] === Cloud), 'this 照原廠');
  // eslint-disable-next-line typescript/unbound-method -- 比對函式本身：外包前後是不是同一個
  const once = Cloud.startOrRestart;
  fixCloudEffectId(Cloud);
  // eslint-disable-next-line typescript/unbound-method -- 比對函式本身：外包前後是不是同一個
  assert.equal(Cloud.startOrRestart, once, '第二次不再包');
  const bare = { startOrRestart: () => 1 }; fixCloudEffectId(bare);
  for (const x of [undefined, null, {}, { Inst: null }]) assert.equal(bare.startOrRestart(x), 1, '沒有 Inst 也照原廠呼叫');
  for (const x of [null, undefined, {}, { startOrRestart: 1 }]) assert.doesNotThrow(() => fixCloudEffectId(x));
});

// ---- 空拍機的天空 ----
void test('sky: 抬頭看到的天空跟時段與天氣（白天藍、黃昏橘、夜裡深藍有星星月亮、陰天灰、工業霧灰褐）', () => {
  const at = (map, hm, kind) => environment(map, gt(10, hm), kind), sun = [0.5, -0.5, 0.7];
  const lum = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const day = skyLookOf(at('prontera', '12:00', 'clear'), sun), dusk = skyLookOf(at('prontera', '17:57', 'clear'), sun), night = skyLookOf(at('prontera', '21:00', 'clear'), sun);
  const cloudy = skyLookOf(at('prontera', '12:00', 'rain'), sun), smog = skyLookOf(at('einbroch', '12:00', 'smog'), sun);
  assert.ok(day.zenith[2] > day.zenith[0] * 3 && day.night === 0 && day.sunVisible === 1 && day.cover === 0, `白天藍 ${day.zenith}`);
  assert.ok(dusk.glow[0] > 0.3 && dusk.horizon[0] > dusk.horizon[2], `黃昏天邊橘 ${dusk.horizon}`);
  assert.ok(dusk.cloud < day.cloud * 0.8, `黃昏雲變暗 ${dusk.cloud}`);
  assert.ok(night.night === 1 && lum(night.zenith) < lum(day.zenith) * 0.2 && night.sunVisible === 0, '夜裡深藍、太陽不畫（星星月亮看 night）');
  assert.ok(cloudy.cover > 0.8 && cloudy.zenith[2] - cloudy.zenith[0] < (day.zenith[2] - day.zenith[0]) * 0.4, `陰雨天灰 ${cloudy.zenith}`);
  assert.ok(smog.zenith[0] > smog.zenith[2], `工業霧偏灰褐（原廠 PROFILE 233）${smog.zenith}`);
  assert.equal(skyLookOf(at('prt_in', '12:00', 'clear'), sun), null, '室內：原本的晴天');
  assert.equal(skyLookOf(null, sun), null);
  for (const s of [day, dusk, night, cloudy, smog]) for (const k of ['sun', 'zenith', 'horizon', 'glow']) assert.ok(s[k].length === 3 && s[k].every(v => Number.isFinite(v) && v >= -1 && v <= 1.01), k);
  setSkyLook(night); assert.equal(skyLook(), night);
  setSkyLook(null); assert.equal(skyLook(), DEFAULT_LOOK, '沒有畫面增強＝原本的晴天藍天白雲');
});

// ---- installWeather：假 gl ----
function fakeGl() {
  const draws = [], on = new Set(), tex = [], u2i = [], u4f = [], u1f = [], put = {}; // put：其他 uniform 最後一次的值
  let program = null;
  const fns = {
    useProgram: p => { program = p; }, uniform2i: (l, ...v) => { u2i.push([l?.n, v]); }, uniform4f: (l, ...v) => { u4f.push([l?.n, v]); }, uniform1f: (l, v) => { u1f.push([l?.n, v]); }, uniform4fv: (l, v) => { put[l?.n] = [...v]; }, drawArrays: (mode, first, count) => { draws.push({ program, mode, first, count }); }, enable: k => on.add(k), disable: k => on.delete(k), isEnabled: k => on.has(k),
    getUniformLocation: (p, n) => ({ n }), createTexture: () => ({ id: tex.length }), texImage2D: (...a) => tex.push(a), createVertexArray: () => ({}),
  };
  const gl = new Proxy({ canvas: { width: 390, height: 844 } }, { get: (o, k) => (k in o ? o[k] : k in fns ? fns[k] : typeof k === 'string' && /^[A-Z0-9_]+$/.test(k) ? k : () => {}) });
  return { gl, draws, on, tex, u2i, u4f, u1f, put };
}
function weatherRig() {
  const f = fakeGl(), WebGL = { createShaderProgram: (g, vs, fs) => ({ vs, fs }) };
  let t = 0, cells = 0;
  const Altitude = { width: 300, height: 300, getCellHeight: () => { cells++; return 0; } };
  const w = installWeather({ gl: f.gl, glState: { blend: ['ONE', 'ZERO', 'ONE', 'ZERO'], program: 'prev', depthMask: true }, WebGL, Altitude, noise: {}, now: () => t, foliage: { want: () => ({}), bind() {}, free() {} } });
  const plan = (o = {}) => ({ tier: 0, target: { snow: 1 }, view: CAMS.god.view, proj: CAMS.god.proj, center: [100, 100], wind: [0, 0], fireworks: null, ...o });
  return { ...f, w, plan, step: ms => { t += ms; }, cells: () => cells };
}

void test('installWeather: 雪花櫻花落葉霧團一幀一次 drawArrays、煙火一次；沒有量不畫；狀態還給 Legacy', () => {
  const r = weatherRig();
  assert.equal(r.w.frame(r.plan()), 900, '進圖第一幀就是那一刻的量');
  assert.equal(r.draws.length, 1);
  assert.equal(r.draws[0].count, 900 * 6);
  assert.match(r.draws[0].program.vs, /uniform ivec4 uN;/);
  assert.deepEqual([r.on.has('BLEND'), r.on.has('DEPTH_TEST')], [false, false], 'BLEND／DEPTH_TEST 還原');
  r.step(16); r.w.frame(r.plan({ target: { snow: 1, petal: 1, leaf: 1, mist: 1 } }));
  assert.deepEqual(r.w.diagnostics().counts, [900, 900, 900, 900], '新加的種類從 0 慢慢長出來（16 ms 還不到 1 顆）');
  r.step(1000); r.w.frame(r.plan({ target: { snow: 1, petal: 1, leaf: 1, mist: 1 } }));
  assert.deepEqual(r.w.diagnostics().counts, [900, 900 + 65, 900 + 65 + 85, 900 + 65 + 85 + 7]);
  r.draws.length = 0; r.step(1000); assert.equal(r.w.frame(null), 0); assert.equal(r.draws.length, 0, 'plan＝null 不畫');
  assert.equal(r.w.amounts().snow, 0.8, '量照樣往 0 走');
  r.draws.length = 0; r.w.frame(r.plan({ view: null })); assert.equal(r.draws.length, 0, '還沒有鏡頭不畫');
  r.draws.length = 0; r.w.frame(r.plan({ tier: -1 })); assert.equal(r.draws.length, 0, '第 4 級（原廠）不畫');
  const q = weatherRig(); q.w.frame(q.plan({ target: {} })); assert.equal(q.draws.length, 0, '沒有量不畫');
});

void test('installWeather: 地面高度表 64×64 只在換圖或走遠（>16 格）才重建', () => {
  const r = weatherRig();
  r.w.frame(r.plan());
  assert.equal(r.w.diagnostics().heightRebuilds, 1);
  for (let i = 0; i < 30; i++) { r.step(16); r.w.frame(r.plan({ center: [100 + i * 0.5, 100] })); }
  assert.equal(r.w.diagnostics().heightRebuilds, 1, '走 15 格內不重建');
  r.w.frame(r.plan({ center: [120, 100] }));
  assert.equal(r.w.diagnostics().heightRebuilds, 2);
  r.w.onMap(); r.w.frame(r.plan({ center: [120, 100] }));
  assert.equal(r.w.diagnostics().heightRebuilds, 3, '換圖重建');
  assert.ok(r.tex.every(a => a[3] === 64 && a[4] === 64));
});

void test('installWeather: 煙火每幀一次 drawArrays；發射點升空時跟著鏡頭、炸開後固定在世界上', () => {
  const r = weatherRig(), show = { map: 'prontera', slot: 7, start: 0, end: 40e3 }, bursts = fireworkBursts(show);
  const fw = nowMs => ({ show, bursts, nowMs });
  r.w.frame(r.plan({ target: {}, fireworks: fw(200) }));
  assert.equal(r.draws.length, 1);
  assert.equal(r.draws[0].count, 1 * (WEATHER_TIERS[0].sparks + 1) * 6);
  assert.match(r.draws[0].program.vs, /uB2\[8\]/);
  const asc = bursts[0].height / FIREWORK.rise;
  r.w.frame(r.plan({ target: {}, fireworks: fw(asc * 1000 + 300) })); const at = r.w.diagnostics().fireworks[0].slice(0, 2);
  r.w.frame(r.plan({ target: {}, view: CAMS.look.view, proj: CAMS.look.proj, fireworks: fw(asc * 1000 + 400) }));
  assert.deepEqual(r.w.diagnostics().fireworks[0].slice(0, 2), at, '炸開後換鏡頭：還在原地');
  const g = weatherRig(); g.w.frame(g.plan({ target: {}, fireworks: fw(100) })); const a0 = g.w.diagnostics().fireworks[0].slice(0, 2);
  g.w.frame(g.plan({ target: {}, view: CAMS.look.view, proj: CAMS.look.proj, fireworks: fw(150) }));
  assert.notDeepEqual(g.w.diagnostics().fireworks[0].slice(0, 2), a0, '升空中換鏡頭：跟著到新畫面');
  r.draws.length = 0; r.w.frame(r.plan({ target: {}, fireworks: fw(50e3) })); assert.equal(r.draws.length, 0, '空中沒有的時刻不畫');
  r.draws.length = 0; r.w.frame(r.plan({ target: {}, tier: 3, fireworks: fw(200) })); assert.equal(r.w.diagnostics().sparks, WEATHER_TIERS[3].sparks, '降級少畫');
  assert.deepEqual(r.u2i.at(-1), ['uCount', [1, WEATHER_TIERS[3].sparks]], '著色器拿到的每發火花數＝這一級');
  assert.equal(r.draws[0].count, (WEATHER_TIERS[3].sparks + 1) * 6);
});

// ---- 接線：installGfx ----
function gfxRig(map, vendor = {}, Camera = null, install = installGfx) {
  const f = fakeGl(), WebGL = { createShaderProgram: (g, vs, fs) => ({ vs, fs, uniform: {}, attribute: { aPosition: 0 } }) };
  let t = 1000, rain = false;
  const Ground = { init() {}, render() {}, getShadowFactor: () => 0.77 }, EffectManager = { add() {}, render() {} };
  const gfx = install({ gl: f.gl, WebGL, Ground, EffectManager, EntityManager: { forEach() {} }, Entity: { prototype: {} }, Altitude: { width: 300, height: 300, getCellHeight: () => 0 }, Camera,
    PostProcess: { register(m, g) { m.init(g); }, clean() {}, beforeRenderPass() {}, afterRenderPass() {} }, GraphicsSettings: { performanceMode: false }, MapRenderer: { currentMap: `${map}.gat` },
    sources: { groundVs, groundFs, modelsVs, modelsFs, spriteFs }, now: () => t, fetchJson: bakeJson({}), hero: () => ({ position: [100, 100] }), vendorWeather: () => rain });
  gfx.useVendorFx(() => vendor); Ground.init(f.gl, { textures: Array(12).fill(''), g211Void: [3, 7] }); // 進圖（mapName 在這時候定）
  const frame = (fog = null, view = CAMS.god.view) => { t += 16.7; Ground.render(f.gl, view, CAMS.god.proj, null, fog, { direction: [-0.5, -0.707, -0.5] }); EffectManager.render(f.gl, null, null, null, 0, false); };
  const ours = () => f.draws.filter(d => d.program?.vs?.includes?.('uniform ivec4 uN;') || d.program?.vs?.includes?.('uB2['));
  return { ...f, WebGL, gfx, frame, ours, setRain: v => { rain = v; } };
}

void test('odin-gfx 接線（cave-nebula）：換圖算好的洞穴（含 enclosed）沒有天氣、天空是那張洞穴星雲；野外晚上帶今晚那張；建築室內照舊', () => {
  const ms = gt(5, '21:00'), sky = map => { // 第 5 晚：prt_fild08 和第 0 晚不同張（odin-gfx 傳的是 nightOf(時鐘)）
    const r = gfxRig(map); r.gfx.forceTime(ms); r.gfx.forceWeather('rain'); r.frame(); r.frame(); return { env: r.gfx.diagnostics().env, look: skyLook() }; };
  setSkyCave('prt_fild08', true); const shut = sky('prt_fild08');
  assert.equal(shut.env.weather, 'clear', 'enclosed 洞穴不下雨'); assert.deepEqual([shut.look.cave, shut.look.nebula], [true, caveNebula('prt_fild08')]);
  setSkyCave('', false); const wet = sky('prt_fild08');
  assert.equal(wet.env.weather, 'rain'); assert.equal(wet.look.cave, undefined); assert.equal(wet.look.nebula, wildNebula('prt_fild08', nightOf(ms)), '野外：今晚那張（雨夜由 photoOf 照舊用雲）'); assert.notEqual(wet.look.nebula, wildNebula('prt_fild08', 0));
  assert.equal(sky('gef_dun00').look.cave, true, '地下城名＝洞穴');
  setSkyCave('prt_in', false); assert.equal(sky('prt_in').look, DEFAULT_LOOK, '建築室內（hunt-stage 用 DB.isIndoor 算成不是洞穴）：原本的晴天'); setSkyCave('', false);
  setSkyLook(null);
});
void test('odin-gfx 接線：每圖天氣畫我們的 GPU 雪／花／葉；原廠同一種在跑就不疊；室內不畫', () => {
  for (const [map, kind, idx] of [['xmas', 'snow', 0], ['amatsu', 'sakura', 1], ['payon', 'leaves', 2]]) {
    const r = gfxRig(map); r.gfx.foliage.want = () => ({}); r.gfx.forceTime(gt(10, '12:00')); r.gfx.forceWeather(kind); r.frame();
    const c = r.gfx.diagnostics().weather.counts;
    assert.ok(c[idx] > (idx ? c[idx - 1] : 0), `${map} ${kind} ${c.join(',')}`);
    assert.equal(r.ours().length, 1, '一幀一次');
  }
  for (const { vendor, kind } of [{ vendor: { snow: true }, kind: 'snow' }, { vendor: { sakura: true }, kind: 'sakura' }, { vendor: { sakura: true }, kind: 'leaves' }, { vendor: { cloud: true }, kind: 'fog' }]) {
    const r = gfxRig('prontera', vendor); r.gfx.forceTime(gt(10, '12:00')); r.gfx.forceWeather(kind); r.frame();
    assert.deepEqual(r.gfx.diagnostics().weather.counts, [0, 0, 0, 0], `原廠 ${Object.keys(vendor).join(',')} 在跑，不疊 ${kind}`);
  }
  const rain = gfxRig('xmas'); rain.setRain(true); rain.gfx.forceWeather('snow'); rain.frame();
  assert.equal(rain.gfx.diagnostics().weather.counts[0], 0, '伺服器送了原廠雨雪（地圖旗標）時不疊');
  const fog = gfxRig('niflheim'); fog.gfx.forceWeather('fog'); fog.frame(); assert.equal(fog.ours().length, 0, '霧天不畫霧團（使用者 12/17）');
  const indoor = gfxRig('prt_in'); indoor.gfx.forceWeather('snow'); indoor.frame();
  assert.equal(indoor.ours().length, 0, '室內不畫');
  const low = gfxRig('xmas'); low.gfx.forceLevel(4); low.gfx.forceWeather('snow'); low.frame();
  assert.equal(low.ours().length, 0, '第 4 級＝全部原廠');
});

void test('odin-gfx 接線：晴天晚上排到的那一場自動放；原廠煙火在跑就不疊；forceFireworks 驗收用', () => {
  const k0 = gameDay(tw('2026-12-01', '18:00'));
  let s = null; for (let k = k0; !s && k < k0 + 24 * 30; k++) s = fireworksShow('prontera', k);
  const r = gfxRig('prontera'); r.gfx.forceTime(s.start + 300); r.frame();
  assert.deepEqual(r.gfx.diagnostics().weather.show, { start: s.start, end: s.end, bursts: fireworkBursts(s).length });
  assert.equal(r.gfx.diagnostics().weather.bursts, 1);
  const v = gfxRig('prontera', { pokjuk: true }); v.gfx.forceTime(s.start + 300); v.frame();
  assert.equal(v.gfx.diagnostics().weather.bursts, 0, '原廠煙火在跑');
  const l4 = gfxRig('prontera'); l4.gfx.forceLevel(4); l4.gfx.forceTime(s.start + 300); l4.frame();
  assert.equal(l4.gfx.diagnostics().weather.show, null, '第 4 級（全部原廠）連排程都不算');
  const off = gfxRig('prontera'); off.gfx.forceTime(s.start - 60e3); off.frame();
  assert.equal(off.gfx.diagnostics().weather.show, null);
  off.gfx.forceFireworks(20); off.frame();
  assert.equal(off.gfx.diagnostics().weather.bursts, 1, '驗收用強制放');
  off.gfx.forceFireworks(0); off.frame(); off.frame();
  assert.equal(off.gfx.diagnostics().weather.bursts, 0);
});

// ---- 著色器：真的 WebGL2（SwiftShader） ----
let chrome = null; // 整支測試共用一個瀏覽器、每次開新分頁（以前每次開關一個）
async function inChrome(fn, arg) { if (arg.fs === FLAKE_FS) arg = { ...arg, leaf: [...LEAF_TEST] }; chrome ??= import('playwright').then(({ chromium }) => chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }));
  const page = await (await chrome).newPage(); try { return await page.evaluate(fn, arg); } finally { await page.close(); }
}
after(async () => { await (await chrome)?.close(); });
const LEAF_TEST = cellTable([...Array.from({ length: 24 }, (_, i) => [i % 8 * 128, Math.floor(i / 8) * 128, 128, 0.09]), ...Array.from({ length: 10 }, (_, i) => [i % 5 * 64, 384 + Math.floor(i / 5) * 64, 64, 0.015]), [320, 384, 128, 0.029], [448, 384, 128, 0.029], ...Array.from({ length: 14 }, (_, i) => [576 + i % 7 * 64, 384 + Math.floor(i / 7) * 64, 64, 0.015])]); // 圖集是私有的：測試用一張同樣排法的假圖（葉橘、花瓣淡粉的橢圓）
// 畫一張 130×280（手機直式比例）讀回：亮的像素數、平均顏色（亮的那些）、亮像素重心（NDC）。
function renderCases({ vs, fs, cases, view, proj, leaf }) {
  const W = 130, H = 280, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const gl = cv.getContext('webgl2');
  const sh = (type, s) => { const x = gl.createShader(type); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
  const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  gl.useProgram(p); gl.bindVertexArray(gl.createVertexArray());
  if (leaf) { const c = document.createElement('canvas'); c.width = 1024; c.height = 512; const x = c.getContext('2d'); for (let i = 0; i < 50; i++) { const [u, v, w] = leaf.slice(i * 4), r = w * 512; x.fillStyle = i < 24 ? 'rgb(214,128,48)' : 'rgb(247,222,230)'; x.beginPath(); x.ellipse(u * 1024 + r, v * 512 + r, r * 0.8, r * 0.95, 0, 0, 7); x.fill(); } gl.activeTexture(gl.TEXTURE11); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c); gl.generateMipmap(gl.TEXTURE_2D); gl.uniform1i(gl.getUniformLocation(p, 'uLeaf'), 11); gl.uniform4fv(gl.getUniformLocation(p, 'uCell'), new Float32Array(leaf)); } const U = n => gl.getUniformLocation(p, n);
  const hTex = gl.createTexture(); gl.activeTexture(gl.TEXTURE12); gl.bindTexture(gl.TEXTURE_2D, hTex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, 64, 64, 0, gl.RED, gl.FLOAT, new Float32Array(4096));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  const nTex = gl.createTexture(); gl.activeTexture(gl.TEXTURE13); gl.bindTexture(gl.TEXTURE_2D, nTex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.viewport(0, 0, W, H); gl.enable(gl.BLEND);
  return cases.map(c => {
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniformMatrix4fv(U('uMV'), false, view); gl.uniformMatrix4fv(U('uP'), false, proj);
    for (const [name, kind, v] of c.u) gl[`uniform${kind}`](U(name), ...v);
    if (c.flakes) { gl.uniform1i(U('uH'), 12); gl.uniform1i(U('uNoise'), 13); gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE); } else gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE);
    gl.drawArrays(gl.TRIANGLES, 0, c.verts);
    const px = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const sum = [0, 0, 0]; let n = 0, cx = 0, cy = 0;
    for (let i = 0; i < W * H; i++) { const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2]; if (r + g + b > 24) { n++; sum[0] += r; sum[1] += g; sum[2] += b; cx += (i % W + 0.5) / W * 2 - 1; cy += (Math.floor(i / W) + 0.5) / H * 2 - 1; } }
    let hash = 0; for (let i = 0; i < px.length; i += 97) hash = (hash * 31 + px[i]) | 0;
    return { n, mean: sum.map(s => (n ? s / n / 255 : 0)), c: n ? [cx / n, cy / n] : null, hash };
  });
}
const flakeCase = (counts, t = 20) => ({ flakes: true, verts: counts[3] * 6, u: [['uT', '4f', [t, 0, 0, 0]], ['uC', '4f', [100.5, 100.5, 0, 0]], ['uN', '4i', counts], ['uHO', '2f', [68, 68]], ['uTint', '3f', [1, 1, 1]], ['uMist', '4f', [0.8, 0.8, 0.8, 0.5]]] });

void test('glsl: 雪／櫻花／落葉／霧團在真的 WebGL2 畫出來；顏色對；沒有量不畫；同一時刻同一張圖', { timeout: 120000 }, async () => {
  const cam = { view: [...lookAt([100.5, -14, 116], [100.5, -1, 100.5])], proj: [...perspective(0.9, 130 / 280, 0.5, 400)] };
  const out = await inChrome(renderCases, { vs: FLAKE_VS, fs: FLAKE_FS, ...cam, cases: [
    flakeCase([0, 0, 0, 0]), flakeCase([900, 900, 900, 900]), flakeCase([0, 320, 320, 320]), flakeCase([0, 0, 240, 240]), flakeCase([0, 0, 0, 36]),
    flakeCase([900, 900, 900, 900]), flakeCase([900, 900, 900, 900], 21),
  ] });
  const [none, snow, petal, leaf, mist, again, later] = out;
  assert.equal(none.n, 0);
  assert.ok(snow.n > 150, `雪 ${snow.n}`); assert.ok(Math.abs(snow.mean[0] - snow.mean[2]) < 0.08, `雪白 ${snow.mean}`);
  assert.ok(petal.n > 60 && Math.abs(petal.mean[0] / petal.mean[1] - 247 / 222) < 0.03 && Math.abs(petal.mean[0] / petal.mean[2] - 247 / 230) < 0.03, `櫻花照圖的顏色、沒有染 ${petal.n} ${petal.mean}`);
  assert.ok(leaf.n > 40 && leaf.mean[0] > leaf.mean[1] && leaf.mean[1] > leaf.mean[2] + 0.05, `楓葉橘紅 ${leaf.n} ${leaf.mean}`);
  assert.ok(mist.n > 500, `霧團大片 ${mist.n}`);
  assert.equal(again.hash, snow.hash, '同一時刻同一張圖（大家看到一樣）');
  assert.notEqual(later.hash, snow.hash, '會動');
});

void test('glsl: 煙火在真的 WebGL2 畫出來——升空只有火箭、炸開在指定的畫面位置、原廠顏色、炸完就沒了', { timeout: 120000 }, async () => {
  const cam = CAMS.god, sx = 0.2, sy = 0.35, H = 14, a = burstAnchor(cam.view, cam.proj, sx, sy, 0, H), asc = a[3] / FIREWORK.rise;
  const fwCase = (t, color = 1, count = 1) => ({ verts: count * (151) * 6, u: [['uB', '4fv', [[a[0], a[1], a[2], t, 0, 0, 0, 0]]], ['uB2', '4fv', [[a[3], color + color * 8, 1, 3, 0, 0, 0, 0]]], ['uCount', '2i', [count, 150]], ['uV', '3f', [130, 280, 280 / 844]]] });
  const out = await inChrome(renderCases, { vs: FIREWORK_VS, fs: FIREWORK_FS, view: [...cam.view], proj: [...cam.proj], cases: [
    fwCase(asc * 0.5), fwCase(asc + 0.25), fwCase(asc + 0.25, 0), fwCase(asc + 0.25, 2), fwCase(asc + FIREWORK.life * 1.25), fwCase(asc + 0.25, 1, 0),
  ] });
  const [rocket, red, blue, green, gone, none] = out;
  assert.ok(rocket.n > 0 && rocket.n < 40, `升空中只有火箭 ${rocket.n}`);
  assert.ok(red.n > 150, `炸開 ${red.n}`);
  assert.ok(Math.hypot(red.c[0] - sx, red.c[1] - sy) < 0.2, `炸在畫面 (${sx},${sy})：重心 ${red.c}`);
  assert.ok(red.mean[0] > red.mean[2] + 0.1, `紅 ${red.mean}`); assert.ok(blue.mean[2] > blue.mean[0] + 0.1, `藍 ${blue.mean}`); assert.ok(green.mean[1] > green.mean[0] + 0.1, `綠 ${green.mean}`);
  assert.equal(gone.n, 0, '炸完就沒了');
  assert.equal(none.n, 0);
});

// ======== R2（中控 12/10 自看 summary-2s／fireworks-1s 打回的四點）========
// ---- 1. 空拍機抬頭的天空：照片天空（使用者 12/17「天空很假」→ 真實全景照，取代 R2 的程式畫雲）----
// 真的 createSky 在真的 WebGL2 裡畫（模組原文用 data: URL 載進頁面），照片用合成全景（顏色編碼 u、v），讀回像素。
const SKY_SRC = readFileSync(new URL('../ops/ro-stack/dashboard/odin-sky.mjs', import.meta.url), 'utf8');
async function skyRun({ src, patterns, steps }) {
  const W = 120, H = 260, mod = await import(`data:text/javascript;base64,${btoa(unescape(encodeURIComponent(src)))}`);
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const gl = cv.getContext('webgl2'); let made = 0, freed = 0;
  const ct = gl.createTexture.bind(gl), dt = gl.deleteTexture.bind(gl); gl.createTexture = () => { made++; return ct(); }; gl.deleteTexture = t => { freed++; return dt(t); };
  const pano = kind => { // 256×64 合成全景：grad＝R、B 繞 u 一圈（無縫）、G＝v；solid＝單色；dot＝黑底、(u, 0.7) 一個白點
    const c = document.createElement('canvas'); c.width = 256; c.height = 64; const x = c.getContext('2d'), img = x.createImageData(256, 64);
    for (let y = 0; y < 64; y++) for (let i = 0; i < 256; i++) {
      const u = (i + 0.5) / 256, v = (y + 0.5) / 64, k = (y * 256 + i) * 4; let p;
      if (kind.type === 'grad') p = [128 + 100 * Math.sin(2 * Math.PI * u), v * 255, 128 + 100 * Math.cos(2 * Math.PI * u)];
      else if (kind.type === 'dot') { const du = Math.abs(((u - kind.u + 1.5) % 1) - 0.5) * 4, dv = v - 0.7; p = Math.hypot(du, dv) < 0.08 ? [255, 255, 255] : [0, 0, 0]; } else p = kind.rgb;
      img.data.set([...p, 255], k);
    }
    x.putImageData(img, 0, 0); return createImageBitmap(c);
  };
  const urls = [], sky = mod.createSky({ small: () => false, load: url => {
    urls.push(url); const file = url.split('/').pop().split(/[-.]4k|\.webp/)[0], kind = Object.keys(mod.SKY_PHOTOS).find(k => mod.SKY_PHOTOS[k].file === file), p = patterns[kind];
    return p === 'fail' ? Promise.reject(new Error('HTTP 404')) : p === 'hang' ? new Promise(() => {}) : pano(p);
  } });
  gl.viewport(0, 0, W, H); const out = [];
  for (const s of steps) {
    mod.setSkyLook(s.look); mod.setSkyAir(s.air ?? null); sky.draw(gl, s.mv, s.proj, s.tick, [0.5, 0.6, 0.7]);
    let px = null; if (s.read) { px = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px); px = Array.from(px); }
    if (s.flush) await new Promise(r => setTimeout(r, 30));
    out.push({ px, diag: sky.diagnostics(), made, freed, rim: mod.skyAir(s.mv), sun: mod.photoSun() });
  }
  return { W, H, out, urls };
}
const skyCam = (yaw, pitch = 30) => { // 從 (100, -20, 100) 往水平角 yaw、仰角 pitch 看（世界 y 往下）；手機直式 120×260
  const y = yaw * Math.PI / 180, p = pitch * Math.PI / 180, eye = [100, -20, 100];
  return { mv: [...lookAt(eye, [100 + Math.sin(y) * Math.cos(p), -20 - Math.sin(p), 100 + Math.cos(y) * Math.cos(p)])], proj: [...perspective(0.9, 120 / 260, 1, 800)] };
};
const sunAt = az => [Math.sin(az * Math.PI / 180) * Math.cos(0.47), -Math.sin(0.47), Math.cos(az * Math.PI / 180) * Math.cos(0.47)]; // 仰角 27°（白點的 v＝0.7）
const lookWith = (o = {}) => ({ ...DEFAULT_LOOK, ...o });
const T = 1200e3; // 讀圖的時刻＝PHOTO.period 的整數倍：飄移 sin＝0
// 上傳：一幀一條，PHOTO.strips 幀傳完（最後一幀開始混）
const upSteps = (look, cam, tick, last = {}) => Array.from({ length: PHOTO.strips }, (_, i) => ({ look, tick, ...cam, ...(i === PHOTO.strips - 1 ? last : {}) }));
// 看完 kind 的一套步驟：開始下載 → 下載、切條 → 逐幀上傳、開始混 → 混完（T）讀圖
const showSteps = (look, cam, t0 = T - 7000) => [{ look, tick: t0, ...cam, flush: true }, ...upSteps(look, cam, t0 + 1), { look, tick: T, ...cam, read: true }];
const pxAt = (r, W, x, y) => { const k = ((r.H ?? 260) - 1 - y) * W + x; return [r.px[k * 4], r.px[k * 4 + 1], r.px[k * 4 + 2]]; }; // y 從畫面上緣算
const decodeU = c => (Math.atan2(c[0] - 128, c[2] - 128) / (2 * Math.PI) + 1) % 1; // 8 位元量化：單次讀約 ±0.0015
const du = (a, b) => Math.abs(((a - b + 1.5) % 1) - 0.5);

void test('photo sky: photoOf 只看 setSkyLook 的 look（陰雨＞黃昏＞夜＞多雲＞晴）；網址帶 sha 前 12 碼；4k／2048 都 ≤400 KB；奇怪輸入＝晴', () => {
  const at = (hm, kind, map = 'prontera') => skyLookOf(environment(map, gt(10, hm), kind), [0.5, -0.5, 0.7]);
  assert.equal(photoOf(at('12:00', 'clear')), 'clear'); assert.equal(photoOf(at('17:57', 'clear')), 'dusk'); assert.equal(photoOf(at('21:00', 'clear')), 'night'); assert.equal(photoOf(at('18:50', 'clear')), 'night'); assert.equal(photoOf(at('16:00', 'clear')), 'clear');
  assert.equal(photoOf(at('12:00', 'rain')), 'overcast'); assert.equal(photoOf(at('21:00', 'rain')), 'overcast', '雨夜：陰天照片壓暗（不出月亮）');
  const L = o => lookWith(o);
  assert.equal(photoOf(L({ cover: 0.32 })), 'clear'); assert.equal(photoOf(L({ cover: 0.33 })), 'cloudy'); assert.equal(photoOf(L({ cover: 0.66 })), 'cloudy'); assert.equal(photoOf(L({ cover: 0.67 })), 'overcast');
  assert.equal(photoOf(L({ night: 0.49 })), 'clear'); assert.equal(photoOf(L({ night: 0.5 })), 'night'); assert.equal(photoOf(L({ night: 0.5, cover: 0.67 })), 'overcast');
  assert.equal(photoOf(L({ glow: [0.29, 0, 0] })), 'clear'); assert.equal(photoOf(L({ glow: [0.3, 0, 0] })), 'dusk'); assert.equal(photoOf(L({ glow: [0.3, 0, 0], night: 0.5 })), 'night'); assert.equal(photoOf(L({ glow: [0.3, 0, 0], cover: 0.5 })), 'dusk'); assert.equal(photoOf(L({ glow: [0.6, 0, 0], night: 0.6 })), 'dusk', '日落後紅還比夜深'); assert.equal(photoOf(L({ glow: [0.6, 0, 0], night: 0.61 })), 'night');
  for (const x of [...ODD, {}, [], { cover: 'x', night: null, glow: null }]) assert.equal(photoOf(x), 'clear', `奇怪輸入 ${String(x)}`);
  assert.deepEqual(Object.keys(SKY_PHOTOS).sort(), ['clear', 'cloudy', 'dusk', 'night', 'overcast']);
  for (const [k, p] of Object.entries(SKY_PHOTOS)) for (const [small, f] of [[false, p.big], [true, p.small]]) {
    assert.match(f.sha256, /^[0-9a-f]{64}$/); assert.ok(f.bytes > 0 && f.bytes <= 400 * 1024, `${k} ${f.bytes} B ≤ 400 KB`);
    assert.equal(skyPhotoUrl(k, small), `/ro/client/sky/${p.file}${small ? '' : '-4k'}.webp?v=${f.sha256.slice(0, 12)}`);
    assert.ok(p.sun >= 0 && p.sun < 1);
  }
  assert.ok(PHOTO.fade > 0 && PHOTO.retry >= 30000 && PHOTO.drift > 0 && PHOTO.drift <= 0.02, '雲慢慢擺、太陽不跑遠');
  assert.ok(PHOTO.night.every(g => g > 0.2 && g < 0.45), '夜景壓到約 0.3');
});

void test('photo sky: 沒畫天空就不下載；畫了才下載同一張一次；效能模式或顯示卡收不下 4096 用 2048 版', () => {
  const asked = []; createSky({ load: url => { asked.push(url); return new Promise(() => {}); } });
  assert.deepEqual(asked, [], '只建不畫（沉浸沒開）：不下載');
  const fakeGl = max => new Proxy({ getParameter: () => max, createVertexArray: () => ({}), getShaderParameter: () => true, getProgramParameter: () => true, getUniformLocation: () => ({}), getAttribLocation: () => 0, isContextLost: () => false }, { get: (o, k) => (k in o ? o[k] : typeof k === 'string' && /^[A-Z_0-9]+$/.test(k) ? 1 : () => ({})) });
  const run = (max, small) => { const urls = []; const s = createSky({ small: () => small, load: url => { urls.push(url); return new Promise(() => {}); } }); const gl = fakeGl(max); for (let i = 0; i < 5; i++) s.draw(gl, new Float32Array(16), new Float32Array(16).fill(1), i * 1000); return urls; };
  setSkyLook(null);
  assert.deepEqual(run(8192, false), [skyPhotoUrl('clear', false)], '畫了五幀：只抓一次');
  assert.deepEqual(run(8192, true), [skyPhotoUrl('clear', true)], '效能模式：2048 版');
  assert.deepEqual(run(2048, false), [skyPhotoUrl('clear', true)], '顯示卡最大 2048：2048 版');
});

void test('photo sky: 真的 WebGL2——上緣取到照片、方位對 uSun、地平線與 u 的接縫看不出來、照片有太陽就不疊程式太陽（chromium）', { timeout: 120000 }, async () => {
  const sun = sunAt(40), look = lookWith({ sun }), grad = { type: 'grad' };
  const cams = [skyCam(40, 30), skyCam(130, 50), skyCam(180, 20), skyCam(180, 0)];
  const steps = [...showSteps(look, cams[0]), ...cams.slice(1).map(c => ({ look, tick: T, ...c, read: true })), { look, tick: T + PHOTO.period * 250, ...cams[0], read: true }];
  const { W, out, urls } = await inChrome(skyRun, { src: SKY_SRC, patterns: { clear: grad }, steps });
  assert.deepEqual(urls, [skyPhotoUrl('clear', false)]);
  const shots = out.filter(o => o.px).map(o => ({ ...o, H: 260 }));
  for (const [i, [yaw, pitch]] of [[40, 30], [130, 50]].entries()) { // 畫面中央：照片的 (u, v)
    const c = pxAt(shots[i], W, 60, 130), wantU = (yaw / 360 + SKY_PHOTOS.clear.sun - 40 / 360 + 1) % 1, wantV = 1 - pitch / 90;
    assert.ok(du(decodeU(c), wantU) < 0.01, `yaw ${yaw}：u ${decodeU(c).toFixed(3)}≈${wantU.toFixed(3)}（照片的太陽轉到 uSun 方位）`);
    assert.ok(Math.abs(c[1] / 255 - wantV) < 0.02, `pitch ${pitch}：v ${(c[1] / 255).toFixed(3)}≈${wantV.toFixed(3)}`);
    const top = pxAt(shots[i], W, 60, 0); assert.ok(top[1] / 255 < wantV - 0.05 && Math.hypot(top[0] - 128, top[2] - 128) > 80, `上緣也是照片（越往上 v 越小）${top}`);
  }
  const seam = shots[2]; let worst = 0; // 看 u 的 0／1 交界（水平角 180°－太陽換算後）：左右相鄰像素差
  for (let y = 0; y < 260; y++) for (let x = 0; x < W - 1; x++) { const a = pxAt(seam, W, x, y), b = pxAt(seam, W, x + 1, y); worst = Math.max(worst, ...a.map((v, j) => Math.abs(v - b[j]))); }
  const seamU = (180 / 360 + SKY_PHOTOS.clear.sun - 40 / 360) % 1; // 畫面中央的 u；交界在 u＝0（±0.07 內就在畫面裡）
  assert.ok(du(seamU, 0) < 0.03, `u 的 0／1 交界和 atan 的 ±180° 交界都在畫面裡（中央 u ${seamU.toFixed(3)}）`);
  assert.ok(worst <= 6, `左右相鄰最大差 ${worst}（無縫）`);
  const drift = decodeU(pxAt(shots[4], W, 60, 130)) - decodeU(pxAt(shots[0], W, 60, 130));
  assert.ok(Math.abs(drift) < 0.003, `12/29 起雲自己飄、照片不再整張左右擺：四分之一週期後移了 ${drift.toFixed(4)}`);
  const flat = shots[3]; let jump = 0, hz = -1; // 平視：地平線在中央；照片底列→霧色是連續的
  for (let y = 100; y < 160; y++) { const a = pxAt(flat, W, 60, y), b = pxAt(flat, W, 60, y + 1); const d = Math.max(...a.map((v, j) => Math.abs(v - b[j]))); if (d > jump) { jump = d; hz = y; } }
  assert.ok(jump <= 6, `地平線上下相鄰最大差 ${jump}（第 ${hz} 列）`);
  assert.ok(Math.abs(pxAt(flat, W, 60, 259)[0] - 128) < 30 && Math.abs(pxAt(flat, W, 60, 259)[1] - 153) < 30, `下緣是地圖霧色 ${pxAt(flat, W, 60, 259)}`);
  // 照片有太陽：正對 uSun 看，畫面＝照片（黑底白點），沒有疊程式太陽；下載不到時才有程式太陽
  const dot = { type: 'dot', u: SKY_PHOTOS.clear.sun }, cam = skyCam(40, 27);
  const withPhoto = (await inChrome(skyRun, { src: SKY_SRC, patterns: { clear: dot }, steps: showSteps(look, cam) })).out.at(-1);
  const c = pxAt(withPhoto, W, 60, 130); assert.ok(c.every(v => v > 200), `照片的白點在 uSun 方位 ${c}`);
  const off = pxAt(withPhoto, W, 60, 60); assert.ok(Math.max(...off) < 30, `白點旁邊是照片的黑，沒有程式太陽的光暈 ${off}`);
  // photoSun（玻璃的光暈對準它，使用者 12/24）：不管過多久，照它說的方位看過去，照片的太陽都在正中央（12/29 起雲自己飄、太陽釘住，不再整張左右擺）；沒有照片時＝真的位置
  const far = T + PHOTO.period * 250, first = await inChrome(skyRun, { src: SKY_SRC, patterns: { clear: dot }, steps: [...showSteps(look, cam), { look, tick: far, ...cam }] }), turned = first.out.at(-1).sun;
  assert.deepEqual([first.out[0].sun.up, first.out[0].sun.k], [null, 1], '還沒有照片：漸層的太陽在真的位置'); assert.ok(turned.k === 1 && turned.up > 40 && turned.up < 55 && Math.abs(turned.turn) < 1e-9, JSON.stringify(turned));
  const aimed = (await inChrome(skyRun, { src: SKY_SRC, patterns: { clear: dot }, steps: [...showSteps(look, cam), { look, tick: far, ...skyCam(40 + turned.turn, 27), read: true }] })).out.at(-1), row = Array.from({ length: 120 }, (_, x) => (pxAt(aimed, W, x, 130)[0] > 128 ? x : -1)).filter(x => x >= 0); assert.ok(row.length > 3 && Math.abs((row[0] + row.at(-1)) / 2 - 59.5) <= 1.5, `飄走的太陽在正中央：第 ${row[0]}～${row.at(-1)} 行`);
  const side = (await inChrome(skyRun, { src: SKY_SRC, patterns: { clear: dot }, steps: showSteps(look, skyCam(130, 27)) })).out.at(-1);
  assert.ok(Math.max(...pxAt(side, W, 60, 130)) < 30, '別的方位沒有太陽');
});

void test('photo sky: 真的 WebGL2——混合到一半、下載失敗只畫漸層不畫雲、換 20 次天氣貼圖建立刪除平衡且最多兩張（chromium）', { timeout: 120000 }, async () => {
  const red = { type: 'solid', rgb: [255, 0, 0] }, blue = { type: 'solid', rgb: [0, 0, 255] }, cam = skyCam(0, 40);
  const clear = lookWith(), grey = lookWith({ cover: 0.8 });
  const half = T + 1 + PHOTO.fade * 500;
  const steps = [...showSteps(clear, cam), { look: grey, tick: T, ...cam, flush: true }, ...upSteps(grey, cam, T + 1, { read: true }), { look: grey, tick: half, ...cam, read: true }, { look: grey, tick: T + 1 + PHOTO.fade * 1000, ...cam, read: true }];
  const mixRun = await inChrome(skyRun, { src: SKY_SRC, patterns: { clear: red, overcast: blue }, steps });
  const [fullA, start, mid, fullB] = mixRun.out.filter(o => o.px).map(o => pxAt({ ...o, H: 260 }, mixRun.W, 60, 130));
  assert.deepEqual(fullA, [255, 0, 0]); assert.deepEqual(start, [255, 0, 0], '剛下載好：還是舊的');
  const suns = mixRun.out.filter(o => o.px).map(o => o.sun); assert.ok(suns[0].k === 1 && suns[0].up !== null && suns[2].k < 0.02 && suns[3].k === 1 && suns[3].up === null, `換照片：光暈中途淡到沒有，再換成新的那個 ${JSON.stringify(suns)}`);
  assert.ok(Math.abs(mid[0] - 128) <= 3 && Math.abs(mid[2] - 128) <= 3 && mid[1] === 0, `混合到一半 ${mid}`);
  assert.deepEqual(fullB, [0, 0, 255]);
  const mixDiag = mixRun.out.map(o => o.diag);
  const up = mixDiag.slice(PHOTO.strips + 3, 2 * PHOTO.strips + 3); // showSteps（strips＋2 步）、換陰天那一步之後的上傳幀
  assert.ok(up.slice(0, -1).every(d => d.alive === 2 && d.incoming === null && d.loading === 'overcast'), '上傳中：新貼圖已建、還沒開始混（舊的照畫）');
  assert.equal(up.at(-1).incoming, 'overcast', '最後一條傳完才開始混'); assert.equal(up.at(-1).alive, 2, '混合中兩張'); assert.equal(mixDiag.at(-1).alive, 1, '混完刪掉舊的'); assert.equal(mixRun.out.at(-1).made - mixRun.out.at(-1).freed, 1, '顯示卡上真的剩一張');
  // 下載失敗：只畫漸層（和還沒載完一樣、不畫雲），沒有建貼圖；60 秒內不再抓
  const failSteps = [{ look: clear, tick: T - 7000, ...cam, flush: true }, { look: clear, tick: T, ...cam, read: true }, { look: clear, tick: T - 7000 + PHOTO.retry - 1, ...cam }, { look: clear, tick: T - 7000 + PHOTO.retry, ...cam, flush: true }];
  const fail = await inChrome(skyRun, { src: SKY_SRC, patterns: { clear: 'fail' }, steps: failSteps }), hang = await inChrome(skyRun, { src: SKY_SRC, patterns: { clear: 'hang' }, steps: [{ look: clear, tick: T, ...cam, read: true }] });
  assert.deepEqual(fail.out[1].px, hang.out[0].px, '下載失敗＝沒載完：同一張漸層');
  assert.equal(fail.out.at(-1).made, 0, '沒建貼圖'); assert.equal(fail.urls.length, 2, `失敗後 ${PHOTO.retry / 1000} 秒才再試一次`);
  const g = { ...fail.out[1], H: 260 }; let worst = 0, white = 0;
  for (let y = 0; y < 260; y++) for (let x = 0; x < fail.W - 1; x++) { const a = pxAt(g, fail.W, x, y), b = pxAt(g, fail.W, x + 1, y); worst = Math.max(worst, ...a.map((v, j) => Math.abs(v - b[j]))); if (a[0] > 200 && a[1] > 200 && a[2] > 200) white++; }
  assert.ok(worst <= 3 && white === 0, `漸層：沒有雲（左右最大差 ${worst}、白 ${white}）`);
  const top = pxAt(g, fail.W, 60, 0); assert.ok(top[2] > top[0] + 60, `晴天藍 ${top}`);
  // 換 20 次天氣（晴→陰→晴…）：每次下載、混完；任何時候顯示卡上最多兩張，最後剩一張
  const cycle = []; let t = 0;
  for (let i = 0; i < 20; i++) { const l = i % 2 ? grey : clear; cycle.push({ look: l, tick: t, ...cam, flush: true }, ...upSteps(l, cam, t + 1), { look: l, tick: t + 1 + PHOTO.fade * 500, ...cam }, { look: l, tick: t + 2 + PHOTO.fade * 1000, ...cam }); t += 10000; }
  const rep = await inChrome(skyRun, { src: SKY_SRC, patterns: { clear: red, overcast: blue }, steps: cycle });
  for (const o of rep.out) { assert.ok(o.made - o.freed <= 2, `顯示卡上 ${o.made - o.freed} 張`); assert.equal(o.diag.alive, o.made - o.freed); }
  const end = rep.out.at(-1); assert.equal(end.made, 20); assert.equal(end.freed, 19); assert.equal(rep.urls.length, 20, '換天氣才抓');
  // 混合中第二張用它自己的方位（陰天照片的太陽轉到 uSun）：晴＝全黑、陰＝黑底白點，正對 uSun 看，一半時白點半亮
  const black = { type: 'solid', rgb: [0, 0, 0] }, look27 = lookWith({ sun: sunAt(40) }), grey27 = lookWith({ sun: sunAt(40), cover: 0.8 }), c27 = skyCam(40, 27);
  const twoRun = await inChrome(skyRun, { src: SKY_SRC, patterns: { clear: black, overcast: { type: 'dot', u: SKY_PHOTOS.overcast.sun } }, steps: [...showSteps(look27, c27), { look: grey27, tick: T, ...c27, flush: true }, ...upSteps(grey27, c27, T + 1), { look: grey27, tick: half, ...c27, read: true }] });
  const halfDot = pxAt({ ...twoRun.out.at(-1), H: 260 }, twoRun.W, 60, 130); assert.ok(halfDot.every(v => Math.abs(v - 128) <= 4), `第二張的白點在 uSun 方位、半亮 ${halfDot}`);
  // 夜裡壓暗（PHOTO.night）：白色照片在夜深＝PHOTO.night×255，白天不變
  const allWhite = { type: 'solid', rgb: [255, 255, 255] }, nightLook = lookWith({ night: 1 }), dayLook = lookWith({ cover: 0.8 });
  const [dark, day] = await Promise.all([[nightLook, 'night'], [dayLook, 'overcast']].map(([l, k]) => inChrome(skyRun, { src: SKY_SRC, patterns: { [k]: allWhite }, steps: showSteps(l, cam) })));
  const dk = pxAt({ ...dark.out.at(-1), H: 260 }, dark.W, 60, 130); assert.ok(dk.every((v, j) => Math.abs(v - PHOTO.night[j] * 255) <= 2), `夜景壓到約 0.3：${dk}`);
  assert.deepEqual(pxAt({ ...day.out.at(-1), H: 260 }, day.W, 60, 130), [255, 255, 255], '白天照片原色');
});

// ---- 2. 煙火：大小依畫面比例（俯視、抬頭一樣大，至少主角 2 倍），炸在上半部不壓主角；抬頭時整場都看得到 ----
void test('R2 fireworks: burstAnchor 的大小倍率讓炸開半徑在畫面上＝FIREWORK.ndc（俯視、抬頭、遠近都一樣）', () => {
  for (const [name, cam] of Object.entries(CAMS)) for (const [sx, sy] of [[0, 0.68], [0.3, 0.72], [-0.3, 0.7]]) for (const H of [11, 18]) {
    const a = burstAnchor(cam.view, cam.proj, sx, sy, 0, H), top = a[2] + a[3], v = cam.view, R = SPARK_REACH * a[4];
    const up = [v[1], -v[5], v[9]]; // 鏡頭的上方向（世界、往上為正的 y）
    const [, y0] = ndcOf(v, cam.proj, a[0], top, a[1]), [, y1] = ndcOf(v, cam.proj, a[0] + up[0] * R, top + up[1] * R, a[1] + up[2] * R);
    assert.ok(Math.abs(Math.abs(y1 - y0) - FIREWORK.ndc) < 0.03, `${name} (${sx},${sy}) H${H}：半徑 ${Math.abs(y1 - y0).toFixed(3)}`);
  }
  for (const x of [0.2, 0.6]) { const a = burstAnchor(CAMS.god.view, CAMS.god.proj, 0, 0.7, 0, 14, 35, 70, x), b = burstAnchor(CAMS.god.view, CAMS.god.proj, 0, 0.7, 0, 14); assert.ok(Math.abs(a[4] / b[4] - x / FIREWORK.ndc) < 1e-6, 'ndc 參數成比例'); }
  assert.ok(FIREWORK.ndc >= 0.25, '直徑至少畫面高度 1/4（手機俯視主角約 0.25 NDC 高 → 至少 2 倍）');
});

void test('R2 fireworks: 真的 WebGL2——俯視、抬頭炸開後都夠大夠亮、整個壽命看得到；俯視時下緣在主角頭頂之上', { timeout: 120000 }, async () => {
  const show = { map: 'prontera', slot: 7, start: 0, end: 40e3 }, bursts = fireworkBursts(show);
  const head = ndcOf(CAMS.god.view, CAMS.god.proj, 100, 2.5, 100)[1]; // 主角（100, 100）頭頂約 2.5 格
  const cases = [], meta = [];
  for (const [name, cam] of Object.entries(CAMS)) for (const b of bursts.slice(0, 4)) {
    const a = burstAnchor(cam.view, cam.proj, b.sx, b.sy, 0, b.height), asc = a[3] / FIREWORK.rise;
    for (const te of [0.03, 0.3, 0.9, 1.3]) { cases.push({ verts: 151 * 6, u: [['uB', '4fv', [[a[0], a[1], a[2], asc + te, 0, 0, 0, 0]]], ['uB2', '4fv', [[a[3], b.color + b.color2 * 8, b.scale * a[4], b.j, 0, 0, 0, 0]]], ['uCount', '2i', [1, 150]], ['uV', '3f', [130, 280, 280 / 844]]], view: [...cam.view], proj: [...cam.proj] }); meta.push({ name, te, b }); }
  }
  const out = [];
  for (const [name, cam] of Object.entries(CAMS)) out.push(...await inChrome(renderExtent, { vs: FIREWORK_VS, fs: FIREWORK_FS, view: [...cam.view], proj: [...cam.proj], cases: cases.filter((c, i) => meta[i].name === name) }));
  for (const [i, o] of out.entries()) {
    const { name, te, b } = meta[i];
    assert.ok(o.n > (te < 0.1 ? 150 : 60), `${name} 炸開後 ${te} 秒看得到（${o.n} 像素；剛炸開那一下靠閃光）`);
    if (te === 0.9) assert.ok((o.y1 - o.y0) / 2 > 0.25, `${name} 炸開 0.9 秒半徑 ${((o.y1 - o.y0) / 2).toFixed(2)}（主角約 0.25 NDC 高，直徑至少 2 倍）`);
    if (name === 'god' && te <= 0.9) assert.ok(o.y0 > head, `俯視 sy=${b.sy.toFixed(2)}：炸開下緣 ${o.y0.toFixed(2)} 在主角頭頂 ${head.toFixed(2)} 之上`);
  }
});
// renderCases 的變形：回亮像素的上下緣（NDC）
function renderExtent(arg) {
  const W = 130, H = 280, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const gl = cv.getContext('webgl2');
  const sh = (type, s) => { const x = gl.createShader(type); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
  const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, arg.vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, arg.fs)); gl.linkProgram(p);
  gl.useProgram(p); gl.bindVertexArray(gl.createVertexArray()); gl.viewport(0, 0, W, H); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE);
  const U = n => gl.getUniformLocation(p, n);
  return arg.cases.map(c => {
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniformMatrix4fv(U('uMV'), false, arg.view); gl.uniformMatrix4fv(U('uP'), false, arg.proj);
    for (const [name, kind, v] of c.u) gl[`uniform${kind}`](U(name), ...v);
    gl.drawArrays(gl.TRIANGLES, 0, c.verts);
    const px = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let n = 0, y0 = 9, y1 = -9, cy = 0;
    for (let i = 0; i < W * H; i++) if (px[i * 4] + px[i * 4 + 1] + px[i * 4 + 2] > 60) { n++; const y = (Math.floor(i / W) + 0.5) / H * 2 - 1; y0 = Math.min(y0, y); y1 = Math.max(y1, y); cy += y; }
    return { n, y0, y1, cy: cy / Math.max(n, 1) };
  });
}

void test('R2 fireworks: 放大時重力跟著放大——整朵等比例變大（下垂量也加倍），不會越大越不垂', { timeout: 120000 }, async () => {
  const b = fireworkBursts({ map: 'prontera', slot: 7, start: 0, end: 40e3 })[0], cam = CAMS.god, a = burstAnchor(cam.view, cam.proj, b.sx, b.sy, 0, b.height), asc = a[3] / FIREWORK.rise;
  const c = ndcOf(cam.view, cam.proj, a[0], a[2] + a[3], a[1])[1]; // 炸開點在畫面上的高度
  const at = s => ({ verts: 151 * 6, u: [['uB', '4fv', [[a[0], a[1], a[2], asc + 1.3, 0, 0, 0, 0]]], ['uB2', '4fv', [[a[3], b.color + b.color2 * 8, s, b.j, 0, 0, 0, 0]]], ['uCount', '2i', [1, 150]], ['uV', '3f', [130, 280, 280 / 844]]] });
  const [small, big] = await inChrome(renderExtent, { vs: FIREWORK_VS, fs: FIREWORK_FS, view: [...cam.view], proj: [...cam.proj], cases: [at(a[4] * 0.5), at(a[4])] });
  const drop = o => c - o.cy, k = drop(big) / drop(small);
  assert.ok(drop(small) > 0.01, `炸開 1.3 秒火花往下垂（${drop(small).toFixed(3)}）`);
  assert.ok(k > 1.6 && k < 2.4, `大小 2 倍，下垂量也約 2 倍（${k.toFixed(2)}）`);
});

void test('R2 fireworks: 存活時間照這一發實際升多高算（抬頭鏡頭炸開點常被推高，不能炸開 0.3 秒就剔掉）', () => {
  const b = { j: 0, at: 0, height: 14 }, asc = 28 / FIREWORK.rise;
  assert.equal(activeBursts([b], (asc + 1.2) * 1000, MAX_BURSTS, () => 28).length, 1, '照實際 28 格：炸開 1.2 秒還在');
  assert.equal(activeBursts([b], (asc + 1.2) * 1000).length, 0, '沒給就照排程高度（14 格早就結束）');
  assert.equal(activeBursts([b], (asc + FIREWORK.life * 1.2 + 0.05) * 1000, MAX_BURSTS, () => 28).length, 0, '照實際高度也會結束');
  const r = weatherRig(), show = { map: 'prontera', slot: 7, start: 0, end: 40e3 }, bursts = fireworkBursts(show), cam = { view: CAMS.look.view, proj: CAMS.look.proj };
  const fw = nowMs => ({ show, bursts, nowMs });
  r.w.frame(r.plan({ target: {}, ...cam, fireworks: fw(100) }));
  const H = r.w.diagnostics().fireworks[0][4];
  assert.ok(H > bursts[0].height + 5, `抬頭鏡頭：炸開點被推高（${H} > ${bursts[0].height}）`);
  r.w.frame(r.plan({ target: {}, ...cam, fireworks: fw((H / FIREWORK.rise + 1.0) * 1000) }));
  const first = r.w.diagnostics().fireworks[0];
  assert.ok(first && first[4] === H && Math.abs(first[3] - (H / FIREWORK.rise + 1.0)) < 0.02, `第 0 發炸開 1 秒後還在畫 ${JSON.stringify(first)}`);
  const want = bursts[0].scale * burstAnchor(cam.view, cam.proj, bursts[0].sx, bursts[0].sy, 0, bursts[0].height)[4];
  assert.ok(Math.abs(first[5] - want) < 0.002, `畫的大小＝排程倍率 × 畫面比例倍率（${first[5]} ≈ ${want.toFixed(3)}，排程 ${bursts[0].scale.toFixed(3)}）`);
});

// ---- 3. 工業霧：照原廠 cloud3（灰褐、0.78），俯視鏡頭看得出 ----
void test('R2 smog: 工業霧＝原廠 cloud3 灰褐、Legacy 霧起點拉到 0（濃霧不變）', () => {
  const fogOf = kind => { const r = gfxRig('einbroch'), fog = { exist: false, use: false, near: 400, far: 700, color: new Float32Array([0.5, 0.5, 0.5]) };
    r.gfx.forceTime(gt(10, '12:00')); r.gfx.forceWeather(kind); r.frame(fog); r.frame(fog); return { fog }; };
  const smog = fogOf('smog'), thick = fogOf('fog');
  assert.ok(smog.fog.exist && smog.fog.near < 1 && Math.abs(smog.fog.far - 150) < 1, `霧起訖 ${smog.fog.near}～${smog.fog.far}`);
  assert.ok(smog.fog.color[0] > smog.fog.color[2] + 0.05, `霧色灰褐 ${[...smog.fog.color].map(v => v.toFixed(2)).join(', ')}`);
  assert.ok(Math.abs(thick.fog.near - 24) < 1 && Math.abs(thick.fog.far - 150) < 1, `濃霧照舊 ${thick.fog.near}～${thick.fog.far}`);
  assert.equal(WEATHER.smog.fog, 1);
});

void test('地下水道、螞蟻洞等代號沒有 _dun 的洞穴也算室內：沒有天氣（使用者 12/17 地下水道起霧）', () => {
  for (const m of ['prt_sewb1', 'prt_sewb4', 'anthell01', 'orcsdun02', 'moc_pryd01', 'moc_prydb1', 'gl_prison1', 'gl_sew01', 'gl_knt02', 'treasure01', 'iz_d04_i', 'prt_mz03_i', 'tur_d04ia', 'abbey02', 'abyss_03', 'juperos_01', 'ra_san03', 'thor_v01', 'glast_01', 'gl_chyard'])
    assert.equal(climateOf(m), 'indoor', m);
  for (const m of ['prt_fild08', 'mjolnir_01', 'moc_ruins', 'rachel', 'thor_camp', 'izlude', 'izlu2dun', 'prontera', 'mid_camp', 'moc_fild01']) assert.notEqual(climateOf(m), 'indoor', m);
});
void test('起霧＋鏡頭拉到最遠不會整片白：霧的起訖跟著鏡頭往後推，主角身上的霧和預設鏡頭一樣濃（使用者 12/17）', () => {
  const heroFog = zoom => { const r = gfxRig('prt_fild08', {}, { zoom, getLatitude: () => 60 }), fog = { exist: false, use: false, near: 400, far: 700, color: new Float32Array([0.5, 0.5, 0.5]) };
    r.gfx.forceTime(gt(10, '12:00')); r.gfx.forceWeather('fog'); r.frame(fog); r.frame(fog); return (zoom / 2 - fog.near) / (fog.far - fog.near); }; // Camera.js:538 距離＝zoom/2
  assert.ok(Math.abs(heroFog(325) - heroFog(125)) < 0.01 && heroFog(325) < 0.4, `${heroFog(325)} vs ${heroFog(125)}`);
  assert.ok(heroFog(65) < heroFog(125), '拉近不變濃');
});

// ---- 4. 雪的遠近層次、櫻花看得出花瓣 ----
void test('R2 snow: 遠小清、近大糊（SNOW_LAYERS 表＋真的 WebGL2 畫出實心小點與半透明大糊團）；櫻花放大', { timeout: 120000 }, async () => {
  assert.equal(SNOW_LAYERS.at(-1)[0], 1);
  for (let i = 1; i < SNOW_LAYERS.length; i++) {
    const [p0, , hi0, s0] = SNOW_LAYERS[i - 1], [p1, lo1, hi1, s1] = SNOW_LAYERS[i];
    assert.ok(p1 > p0 && lo1 >= hi0 && hi1 > hi0 && s1 > s0, `第 ${i} 層比前一層大、比較糊`);
  }
  assert.ok(SNOW_LAYERS.at(-1)[1] >= SNOW_LAYERS[0][2] * 3, '近的至少是遠的 3 倍大');
  assert.equal(SNOW_LAYERS[0][3], 0, '最遠一層清楚');
  assert.deepEqual([...FLAKES.petal.size], [0.077, 0.109], '花瓣看起來和使用者 12/10 R4 定的一樣大');
  const cam = { view: [...lookAt([100.5, -14, 116], [100.5, -1, 100.5])], proj: [...perspective(0.9, 130 / 280, 0.5, 400)] };
  const out = await inChrome(renderHist, { vs: FLAKE_VS, fs: FLAKE_FS, ...cam, cases: [flakeCase([900, 900, 900, 900]), flakeCase([0, 320, 320, 320])] });
  const [snow, petal] = out;
  assert.ok(snow.crisp > 60, `遠的：實心亮點 ${snow.crisp}`);
  assert.ok(snow.soft > snow.crisp * 5, `近的：半透明糊團面積遠大於實心點 ${snow.soft} vs ${snow.crisp}（正常約 9 倍；近層不糊、不分層大小、不分層透明度都掉到 3 倍以下）`);
  assert.ok(snow.lit > 1300, `近層夠多：有畫到 ${snow.lit}（正常約 1600；近層比例反了約 1000）`);
  assert.ok(petal.lit > 60 && petal.lit < 300, `花瓣縮 1/4 後的像素數（${petal.lit}；正常約 101，r3 尺寸約 1600）`);
});
// 讀回亮度直方：crisp＝很亮（實心）、soft＝半透明（糊）、lit＝有畫到
function renderHist(arg) {
  const W = 130, H = 280, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const gl = cv.getContext('webgl2');
  const sh = (type, s) => { const x = gl.createShader(type); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
  const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, arg.vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, arg.fs)); gl.linkProgram(p);
  gl.useProgram(p); gl.bindVertexArray(gl.createVertexArray()); gl.viewport(0, 0, W, H);
  if (arg.leaf) { const c = document.createElement('canvas'); c.width = 1024; c.height = 512; const x = c.getContext('2d'); for (let i = 0; i < 50; i++) { const [u, v, w] = arg.leaf.slice(i * 4), r = w * 512; x.fillStyle = i < 24 ? 'rgb(214,128,48)' : 'rgb(247,222,230)'; x.beginPath(); x.ellipse(u * 1024 + r, v * 512 + r, r * 0.8, r * 0.95, 0, 0, 7); x.fill(); } gl.activeTexture(gl.TEXTURE11); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c); gl.generateMipmap(gl.TEXTURE_2D); gl.uniform1i(gl.getUniformLocation(p, 'uLeaf'), 11); gl.uniform4fv(gl.getUniformLocation(p, 'uCell'), new Float32Array(arg.leaf)); } const U = n => gl.getUniformLocation(p, n);
  const hTex = gl.createTexture(); gl.activeTexture(gl.TEXTURE12); gl.bindTexture(gl.TEXTURE_2D, hTex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, 64, 64, 0, gl.RED, gl.FLOAT, new Float32Array(4096));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  const nTex = gl.createTexture(); gl.activeTexture(gl.TEXTURE13); gl.bindTexture(gl.TEXTURE_2D, nTex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
  return arg.cases.map(c => {
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniformMatrix4fv(U('uMV'), false, arg.view); gl.uniformMatrix4fv(U('uP'), false, arg.proj); gl.uniform1i(U('uH'), 12); gl.uniform1i(U('uNoise'), 13);
    for (const [name, kind, v] of c.u) gl[`uniform${kind}`](U(name), ...v);
    gl.drawArrays(gl.TRIANGLES, 0, c.verts);
    const px = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let crisp = 0, soft = 0, lit = 0;
    for (let i = 0; i < W * H; i++) { const v = Math.max(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]); if (v > 8) lit++; if (v > 200) crisp++; else if (v > 8 && v < 140) soft++; }
    return { crisp, soft, lit };
  });
}

// ---- 5. 空氣（camera-polish 2，使用者 12/22 參考片）：狩獵沉浸時遠處淡進天空，用原廠的霧，只換顏色與距離；一般俯視、室內、洞穴一點都不動 ----
const dataUrl = s => `data:text/javascript;base64,${Buffer.from(s).toString('base64')}`, DASH_URL = new URL('../ops/ro-stack/dashboard/', import.meta.url), r3 = v => +v.toFixed(3);
const swapOnce = (s, from, to) => { if (s.split(from).length !== 2) throw new Error(`變異錨點要剛好一處：${from}`); return s.replace(from, () => to); }; // 不用 assert：survivors 會把斷言錯誤當成抓到了，錨點過期就變成假綠
const survivors = async (list, run) => { const alive = []; for (const [name, from, to] of list) { try { await run(from, to); alive.push(name); } catch (e) { if (!(e instanceof assert.AssertionError)) throw e; } } return alive; };
const airOf = createSky => { const f = fakeGl(); Object.assign(f.gl, { getShaderParameter: () => true, getProgramParameter: () => true, getParameter: () => 8192, isContextLost: () => false, getAttribLocation: () => 0 }); // 天空那邊拿到的空氣 [r, g, b, 淡到多高]
  createSky({ load: () => new Promise(() => {}) }).draw(f.gl, CAMS.god.view, CAMS.god.proj, 0, [0.5, 0.6, 0.7]); return f.u4f.filter(([n]) => n === 'uAir').at(-1)[1].map(r3); };
function airRules({ installGfx: install, setAir, createSky, skyAir, setHorizon, skyline }) {
  const own = (exist = true) => ({ exist, use: true, near: 40, far: 90, color: new Float32Array([0.25, 0.5, 0.75]) }), flat = f => [f.exist, ...[f.near, f.far, ...f.color].map(r3)], none = [0, 0, 0, 0];
  const run = (map, kind, { on = true, view = CAMS.god.view, level = 0, fog = own(), horizon = false } = {}) => { const r = gfxRig(map, {}, null, install); r.WebGL.createShaderProgram(r.gl, groundVs, groundFs); r.gfx.forceTime(gt(10, '12:00')); r.gfx.forceWeather(kind); if (level) r.gfx.forceLevel(level);
    try { setAir(on); setHorizon(horizon); r.frame(fog, view); r.frame(fog, view); return { r, fog, air: airOf(createSky), sky: skyAir(view).map(r3), line: skyline(view)?.map(r3) ?? null, edge: r.u1f.filter(([n]) => n === 'uG211Air').at(-1)[1] }; } finally { setAir(false); setHorizon(false); } };
  const off = run('prt_fild08', 'clear', { on: false }); assert.deepEqual([flat(off.fog), off.air, off.edge], [flat(own()), none, 0], '一般俯視：這張圖原本的霧一個字都不動'); assert.deepEqual(off.r.put.uG211Blank, voidCells([3, 7], 12), '地面拿到純黑地磚在圖集哪裡');
  for (const level of [0, 4]) { const day = run('prt_fild08', 'clear', { level }); assert.deepEqual([flat(day.fog), day.air, day.edge], [[true, 30 + 38, 190 + 38, ...day.sky], [...day.sky, 0.12], 1], `鏡頭高 38 格：30～190 格各往外推 38，顏色＝天空的地平線（第 ${level} 級${level ? '：畫面增強關了也有' : ''}）`); }
  assert.deepEqual(flat(run('prt_fild08', 'clear', { view: CAMS.look.view }).fog).slice(1, 3), [36, 196], '貼地（高 6 格）：霧近一點');
  const back = run('prt_fild08', 'clear', { fog: own(false) }); assert.equal(back.fog.exist, true); back.r.frame(back.fog); assert.deepEqual([flat(back.fog), airOf(createSky)], [flat(own(false)), none], '離開沉浸：還原（原本沒有霧的圖也是）');
  const thick = run('prt_fild08', 'fog'); assert.deepEqual([flat(thick.fog), thick.air], [[true, 24 + 38, 150 + 38, ...thick.sky], [...thick.sky, 0.52]], '霧天：霧照舊那麼濃（跟著鏡頭往外推），顏色還是天空的，天空淡得更高');
  const sand = run('moc_fild01', 'sand'); assert.deepEqual([[...sand.fog.color].map(r3), sand.air.slice(0, 3)], [[0.8, 0.68, 0.5], [0.8, 0.68, 0.5]], '沙塵：用沙色，天空低處一起染');
  const smog = run('einbroch', 'smog'); assert.ok(smog.air[0] > smog.air[2] + 0.05, `工業霧：灰褐 ${smog.air}`); assert.deepEqual([...smog.fog.color].map(r3), smog.air.slice(0, 3)); const wet = horizon => run('alberta', 'rain', { on: false, horizon, fog: own(false) }), tour = wet(true), above = wet(false); assert.deepEqual([[...tour.fog.color].map(r3), tour.air], [tour.line, none], '城鎮空拍機下雨：雨霧的顏色＝天邊（不然海面鋪到地平線那裡一條橫線）'); assert.deepEqual([above.line, [...above.fog.color].map(r3)], [null, [0.8, 0.82, 0.86]], '一般俯視下雨：雨霧照舊'); assert.deepEqual([tour.edge, above.edge], [1, 0], '空拍機看得到天邊：地圖的邊也淡（不然最外圈黑地磚一條黑線）；俯視不淡'); const fair = (o = {}) => run('alberta', 'clear', { on: false, horizon: true, fog: own(false), ...o }), noon = fair(); assert.deepEqual([flat(noon.fog), noon.edge], [[true, 1e4, 2e4, ...noon.line], 1], '晴天沒有霧的圖：霧放在看不到的遠處，只讓地圖的邊淡'); assert.deepEqual([flat(fair({ horizon: false }).fog), flat(fair({ fog: own() }).fog)], [flat(own(false)), flat(own())], '俯視、自己有霧的圖：照舊'); assert.deepEqual([[...run('moc_fild01', 'sand', { on: false, horizon: true, fog: own(false) }).fog.color].map(r3)], [[0.8, 0.68, 0.5]], '沙塵：還是沙色');
  for (const map of ['prt_in', 'gef_dun00']) { const r = run(map, 'clear'); assert.deepEqual([flat(r.fog), r.air], [flat(own()), none], `${map}：室內、洞穴沒有天空，照原本的`); }
}
void test('camera-polish 2 空氣：只有狩獵沉浸才有、跟著鏡頭高度往外推、顏色＝天空的地平線、天空低處同色、離開就還原；沙塵與工業霧用自己的顏色；室內洞穴不加（附變異）', async () => {
  airRules({ installGfx, setAir, createSky, skyAir, setHorizon, skyline });
  const [gfxSrc, skySrc] = ['odin-gfx.mjs', 'odin-sky.mjs'].map(f => readFileSync(new URL(f, DASH_URL), 'utf8').replaceAll('\r\n', '\n')), abs = (s, sky) => dataUrl(s.replace(/from '\.\/([\w-]+\.mjs)'/g, (_, f) => `from ${JSON.stringify(sky && f === 'odin-sky.mjs' ? sky : new URL(f, DASH_URL).href)}`));
  const load = async (gfx, sky) => { const url = abs(sky); return { ...await import(abs(gfx, url)), ...await import(url) }; }; // 兩個檔吃同一份天空
  assert.deepEqual(await survivors([
    ['一般俯視也加', 'on = airOn && env && !env.indoor;', 'on = env && !env.indoor;'], ['室內洞穴也加', 'on = airOn && env && !env.indoor;', 'on = airOn && env;'], ['不跟高度往外推', 'near: AIR.near + high, far: AIR.far + high', 'near: AIR.near, far: AIR.far'],
    ['霧天的濃霧不跟高度', 'const back = sky ? sky.high :', 'const back = sky ? 0 :'], ['離開不還原', 'if (fogged) { fogged = false;', 'if (false) { fogged = false;'], ['離開後天空還留著', 'if (!on) setSkyAir(null);', ''], ['顏色不是天空的', 'fog.color.set(sky?.rgb ?? (', 'fog.color.set(('],
    ['沙塵工業霧也用天空色', 'col, Math.max(sd, sm))', 'col, 0)'], ['天空低處不同色', 'setSkyAir({ rgb, top: AIR.top + AIR.fogTop * fog });', ''], ['霧天天空淡得一樣低', 'top: AIR.top + AIR.fogTop * fog', 'top: AIR.top'], ['地圖邊的修正沒開', 'gl.uniform1f, edged(fog) ? 1 : 0);', 'gl.uniform1f, 0);'], ['空拍機的地圖邊沒淡', 'airOn || Boolean(horizon && look.cave !== true && fog?.use && fog.exist)', 'airOn'], ['俯視的地圖邊也淡', 'Boolean(horizon && look.cave !== true', 'Boolean(look.cave !== true'], ['晴天的地圖邊沒淡', '&& !env.indoor && skyline(m); if (rim)', '&& !env.indoor && skyline(m); if (false)'], ['自己有霧的圖也被蓋掉', '&& !on && !fogBase.exist && env', '&& !on && env'], ['空拍機的雨霧是固定淺灰', 'if (!on) { const far = skyline(m);', 'if (!on) { const far = null;'], ['俯視的雨霧也跟天空', 'if (!horizon || look.cave === true) return null;', ''], ['沙塵也變天空色', 'col[i] = far[i] + (col[i] - far[i]) * Math.max(sd, sm);', 'col[i] = far[i];'], ['純黑地磚認錯張數', '_data?.textures?.length || 1);', '1);'],
  ], async (from, to) => airRules(gfxSrc.includes(from) ? await load(swapOnce(gfxSrc, from, to), skySrc) : await load(gfxSrc, swapOnce(skySrc, from, to)))), [], '變異全被抓到');
});

async function skyAirRules(src) {
  const look = lookWith({ sun: sunAt(40) }), flat = skyCam(40, 0), air = { rgb: [0.2, 0.4, 0.8], top: 0.3 }, rgb = [51, 102, 204], rim = SKY_PHOTOS.clear.rim, yawOf = u => (u - SKY_PHOTOS.clear.sun) * 360 + 40, step = (o = {}) => ({ look, tick: T, ...flat, read: true, ...o });
  const { W, out } = await inChrome(skyRun, { src, patterns: { clear: { type: 'grad' }, night: { type: 'grad' } }, steps: [{ look, tick: 0, ...flat }, ...showSteps(look, flat), step({ air }), step(), ...[0.5 / 16, 5.5 / 16, 0].map(u => ({ look, tick: T, ...skyCam(yawOf(u), -10) })), ...[air, null].map(a => step({ look: { ...look, cave: true }, air: a }))] });
  const [plain, misty, again, cave, bare] = out.filter(o => o.px).map(o => ({ ...o, H: 260 })), at = (o, x, y) => pxAt(o, W, x, y), off = (a, b) => Math.max(...a.map((v, j) => Math.abs(v - b[j]))), differ = (a, b) => a.px.reduce((n, v, i) => n + (v !== b.px[i] ? 1 : 0), 0); // 數不一樣的位元組：整張圖丟給 deepEqual，不一樣時光算差異就把記憶體吃光
  assert.equal(differ(again, plain), 0, '沒有空氣（null）：逐像素和以前一樣');
  for (const y of [132, 170, 259]) for (const x of [3, 60, 116]) assert.ok(off(at(misty, x, y), rgb) <= 1, `地平線以下整片是空氣色：(${x},${y}) ${at(misty, x, y)}`);
  for (const y of [0, 40, 80, 110, 126]) { const h = Math.sin(Math.atan((1 - (y + 0.5) / 130) * Math.tan(0.45))), s = Math.min(1, h / 0.3), k = s * s * (3 - 2 * s), want = rgb.map((c, j) => c + (at(plain, 60, y)[j] - c) * k); assert.ok(off(at(misty, 60, y), want) <= 3, `仰角正弦 ${h.toFixed(2)}：${at(misty, 60, y)} 應為 ${want.map(Math.round)}（往上淡回照片）`); }
  assert.equal(differ(cave, bare), 0, '洞穴的星雲不淡（上下都是）');
  const seen = out.map(o => o.rim), near = (a, b, what) => assert.ok(Math.max(...a.map((v, j) => Math.abs(v - b[j]))) < 0.004, `${what}：${a.map(r3)} 應為 ${b.map(r3)}`), n = seen.length - 5;
  near(seen[0], look.horizon, '照片還沒載完：漸層的地平線色'); near(seen[n], rim[0], '朝照片第 0 格的方位'); near(seen[n + 1], rim[5], '第 5 格'); near(seen[n + 2], rim[0].map((v, j) => (v + rim[15][j]) / 2), '0／1 交界：兩格的平均');
  const dark = lookWith({ sun: sunAt(40), night: 1 }), night = (await inChrome(skyRun, { src, patterns: { night: { type: 'grad' } }, steps: showSteps(dark, flat) })).out.at(-1).rim, u = SKY_PHOTOS.night.sun * 16 - 0.5, i = Math.floor(u);
  near(night, [0, 1, 2].map(j => (SKY_PHOTOS.night.rim[i][j] * (1 - u + i) + SKY_PHOTOS.night.rim[i + 1][j] * (u - i)) * PHOTO.night[j]), '夜裡跟照片一起壓暗');
}
void test('camera-polish 2 天空的空氣：真的 WebGL2——地平線以下整片同一個顏色、往上淡回照片、null 逐像素照舊、洞穴不淡；skyAir＝鏡頭朝的方位照片地平線的顏色（附變異）', { timeout: 240000 }, async () => {
  await skyAirRules(SKY_SRC);
  assert.deepEqual(await survivors([
    ['地平線以下沒有空氣', 'if (uAir.a > 0.0) { color = vec4(uAir.rgb, 1.0); return; }', ''], ['天空低處不淡', 'uAir.a > 0.0 ? mix(uAir.rgb, s, smoothstep(0.0, uAir.a, h)) : s', 's'], ['洞穴也淡', 'air && look.cave !== true ?', 'air ?'],
    ['方位反了', 'Math.atan2(-mv[2], -mv[10])', 'Math.atan2(mv[2], mv[10])'], ['不跟照片轉', 'rimAt(b.rim, u + b.off)', 'rimAt(b.rim, u)'], ['夜裡不壓暗', '* rims[k][c] * b.gain[c]', '* rims[k][c]'], ['沒照片時是黑的', 'h * rest));', '0));'], ['格與格之間不內插', '(x - i)); };', '0); };'],
  ], (from, to) => skyAirRules(swapOnce(SKY_SRC, from, to))), [], '變異全被抓到');
});

// 地圖的邊（injectGround 的 AIR_EDGE）：真的把注入後的整支地面著色器跑起來（一點＝一塊地磚），和原廠原文同樣輸入比。
function groundPoint({ list, cases }) {
  const gl = document.createElement('canvas').getContext('webgl2'), sh = (type, s) => { const x = gl.createShader(type); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
  const tex = (unit, px) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(px)); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); };
  gl.viewport(0, 0, 1, 1);
  return list.map(({ vs, fs }) => { const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); gl.useProgram(p);
    const U = n => gl.getUniformLocation(p, n), A = (n, ...v) => { const i = gl.getAttribLocation(p, n); if (i >= 0) gl.vertexAttrib4f(i, ...v, ...[0, 0, 0, 1].slice(v.length)); }, pos = gl.getAttribLocation(p, 'aPosition'); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), gl.STATIC_DRAW); gl.enableVertexAttribArray(pos); gl.vertexAttribPointer(pos, 3, gl.FLOAT, false, 0, 0);
    return cases.map(c => { tex(0, c.px); tex(1, c.tile); gl.uniform1i(U('uDiffuse'), 0); gl.uniform1i(U('uTileColor'), 1); A('aTextureCoord', ...c.uv); A('aTileColorCoord', ...(c.wall ? [0, 0] : [0.5, 0.5]));
      gl.uniformMatrix4fv(U('uModelViewMat'), false, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]); gl.uniformMatrix4fv(U('uProjectionMat'), false, [c.d, 0, 0, 0, 0, c.d, 0, 0, 0, 0, 1, 0, 0, 0, c.d * 0.9998, c.d]); // 深度＝視窗 z × w ≈ d
      gl.uniform3f(U('uLightAmbient'), 1, 1, 1); gl.uniform3f(U('uLightEnv'), 1, 1, 1); gl.uniform1i(U('uFogUse'), 1); gl.uniform1f(U('uFogNear'), 30); gl.uniform1f(U('uFogFar'), 190); gl.uniform3f(U('uFogColor'), 0.2, 0.4, 0.8); gl.uniform1f(U('uG211Air'), c.air ?? 0); gl.uniform4fv(U('uG211Blank[0]'), [0, 0, 0.5, 1, 2, 2, 2, 2]); gl.uniform1f(U('uG211Deep'), c.deep ?? 0); gl.clearColor(1, 0, 1, 1); gl.clear(gl.COLOR_BUFFER_BIT); // 沒畫到＝桃紅
      gl.drawArrays(gl.TRIANGLES, 0, 3); const out = new Uint8Array(4); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, out); return [...out]; }); });
}
async function edgeRules(edit = s => s) {
  const { vs, fs } = injectGround(groundVs, groundFs), BLACK = [0, 0, 0, 255], WHITE = [255, 255, 255, 255], HALF = [128, 64, 32, 128], GRASS = [200, 180, 90, 255], VOID = [0.25, 0.5], LAND = [0.75, 0.5], tiles = [[BLACK, WHITE, VOID], [BLACK, WHITE, LAND], [GRASS, HALF, LAND], [GRASS, WHITE, LAND]];
  const cases = [10, 36, 60, 110, 250].flatMap(d => [...tiles.map(([px, tile, uv]) => ({ px, tile, uv, d })), ...[[0, false], [77, false], [160, false], [0, true]].map(([v, wall]) => ({ px: GRASS, tile: [v, v, v, 255], uv: LAND, d, wall }))]), // 後四種：格色塗黑、塗暗（0.3）、塗灰（0.63），以及側牆（沒有格色）
    [was, top, air] = await inChrome(groundPoint, { list: [{ vs: groundVs, fs: groundFs }, { vs, fs: edit(fs) }], cases }).then(async ([a, b]) => [a, b, (await inChrome(groundPoint, { list: [{ vs, fs: edit(fs) }], cases: cases.map(c => ({ ...c, air: 1 })) }))[0]]);
  assert.deepEqual(top, was, '一般俯視（uG211Air＝0）：每一種地磚、每一個距離都和原廠逐像素相同');
  const smooth = (a, b, x) => { const s = Math.min(1, Math.max(0, (x - a) / (b - a))); return s * s * (3 - 2 * s); }, fog = [51, 102, 204], near = (got, want, what) => assert.ok(got.every((v, j) => Math.abs(v - want[j]) <= 2), `${what}：${got} 應為 ${want.map(Math.round)}`);
  cases.forEach((c, i) => { const isVoid = c.uv === VOID, paint = c.wall ? 1 : Math.max(...c.tile.slice(0, 3)) / 255, k = Math.max(smooth(30, 190, c.d), (isVoid ? 1 : 1 - smooth(0, 0.6, paint)) * smooth(12, 60, c.d)), base = c.tile === HALF ? [200, 180 / 2, 90 / 4] : c.px.slice(0, 3).map((v, j) => (c.wall ? v : v * c.tile[j] / 255)); // 半透明的格色 (128, 64, 32, 128) 除回透明度＝(255, 128, 64)
    near(air[i], [...base.map((v, j) => v + (fog[j] - v) * k), 255], `平視、${c.d} 格外、格色 ${paint.toFixed(2)} 的${isVoid ? '純黑地磚' : c.tile === HALF ? '地圖邊' : c.px === BLACK ? '黑色的地' : '草地'}`); });
}
async function caveRules(edit = s => s) { // 洞穴俯瞰：幾乎全黑的地面不畫（露出後面的星雲），越高門檻越高；其他一點都不動
  const { vs, fs } = injectGround(groundVs, groundFs), WHITE = [255, 255, 255, 255], levels = [0, 6, 8, 10, 16, 20, 60, 200], cases = [0, 0.5, 1].flatMap(deep => levels.map(v => ({ px: [v, v, v, 255], tile: WHITE, uv: [0.75, 0.5], d: 10, deep }))), GONE = [255, 0, 255, 255];
  const [was, got] = await inChrome(groundPoint, { list: [{ vs: groundVs, fs: groundFs }, { vs, fs: edit(fs) }], cases }); cases.forEach((c, i) => assert.deepEqual(got[i], c.px[0] / 255 < 0.07 * c.deep ? GONE : was[i], `飛 ${c.deep}、亮度 ${c.px[0]}：${got[i]}`));
}
void test('camera-polish 6 洞穴俯瞰的死黑：真的 WebGL2 跑整支地面著色器——飛起來之後幾乎全黑的地面不畫、其他和原廠逐像素相同；沒飛＝和原廠一樣（附變異）', { timeout: 240000 }, async () => {
  await caveRules();
  assert.deepEqual(await survivors([['黑的照畫', 'if (max(fragColor.r, max(fragColor.g, fragColor.b)) < 0.07 * uG211Deep) discard;', ''], ['沒飛也不畫', '< 0.07 * uG211Deep) discard;', '< 0.07) discard;'], ['暗的也不畫', '< 0.07 * uG211Deep) discard;', '< 0.3 * uG211Deep) discard;'], ['只看紅色', 'max(fragColor.r, max(fragColor.g, fragColor.b)) < 0.07', 'fragColor.a - 1.0 < 0.07']], (from, to) => caveRules(s => swapOnce(s, from, to))), [], '變異全被抓到');
});

void test('camera-polish 2 地圖的邊：真的 WebGL2 跑整支地面著色器——俯視和原廠逐像素相同；平視時純黑地磚與格色塗黑的地在 12～60 格外淡成空氣色、地圖邊的半透明格色不疊出黑線（附變異）', { timeout: 240000 }, async () => {
  await edgeRules();
  assert.deepEqual(await survivors([
    ['純黑地磚不淡', 'g211Blank(vTextureCoord.st) ? 1.0 : ', ''], ['俯視也淡', 'if (uG211Air > 0.5) fogFactor', 'fogFactor'], ['塗黑的不淡', 'g211Paint(g211Tile.rgb)) *', '0.0) *'], ['側牆也當塗黑', 'vTileColorCoord.st == vec2(0.0) ? 0.0 : ', ''], ['塗灰的也淡', 'smoothstep(0.0, 0.6, max(c.r', 'smoothstep(0.0, 1.0, max(c.r'], ['近的也淡', '.rgb)) * smoothstep(12.0, 60.0, depth)', '.rgb))'], ['認錯地磚', 'all(lessThan(uv, uG211Blank[i].zw))', 'true'],
    ['地圖邊還是黑線', 'if (uG211Air > 0.5) fragColor = vec4(fragColor.rgb / max(fragColor.a, 0.1), 1.0);', ''], ['俯視也改地圖邊', 'if (uG211Air > 0.5) fragColor = vec4(', 'fragColor = vec4('],
  ], (from, to) => edgeRules(s => swapOnce(s, from, to))), [], '變異全被抓到');
});
