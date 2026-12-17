// G8L-211 天氣補齊（g211-gfx-weather）：雪、櫻花、落葉、貼地霧團、工業霧、空拍機天空、煙火（晴天晚上偶爾放）。
// - 圖→天氣候選表：Legacy 地圖天氣表（xmas 下雪、einbroch 工業霧）＋台服常識（天津崑崙洛陽櫻花、斐揚休格楓葉、尼芙菲姆濃霧）。
// - 煙火排程：只在台北時間日落後～23:00、這張圖晴天（開場收場同一段、不在過渡中）才放；同一張圖同一刻大家同一場（地圖名＋時間種子）。
// - 著色器在真的 WebGL2（無頭 Chromium、SwiftShader）裡畫，讀回像素：有量才有東西、顏色對、煙火炸在指定的畫面位置。
// - 接線：一幀一次 drawArrays；原廠同一種天氣在跑時不疊；原廠雲霧 effectID／effectId 大小寫 bug 外包修。
import assert from 'node:assert/strict';
import test from 'node:test';
import { FIREWORKS, SEGMENT, WEATHER, WEATHER_WEIGHTS, climateOf, environment, fireworkBursts, fireworksAt, fireworksShow, leavesNow, sunTimes, weatherAt } from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
import { FIREWORK, FIREWORK_FS, FIREWORK_VS, FLAKES, FLAKE_FS, FLAKE_VS, KINDS, MAX_BURSTS, SNOW_LAYERS, SPARK_REACH, WEATHER_TIERS, activeBursts, burstAnchor, fixCloudEffectId, flakeCounts, installWeather, ramp, skyLookOf, weatherTier } from '../ops/ro-stack/dashboard/odin-gfx-weather.mjs';
import { CLOUDS, DEFAULT_LOOK, SKY_SHADERS, setSkyLook, skyLook } from '../ops/ro-stack/dashboard/odin-sky.mjs';
import { installGfx } from '../ops/ro-stack/dashboard/odin-gfx.mjs';
import groundVs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Map/Ground.vs.raw.js';
import groundFs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Map/Ground.fs.raw.js';
import modelsFs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Effects/Shaders/GLSL/Models.fs.raw.js';
import modelsVs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Effects/Shaders/GLSL/Models.vs.raw.js';
import spriteFs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/SpriteBatch.fs.raw.js';

const tw = (date, hm) => Date.parse(`${date}T${hm}:00+08:00`);
const twHour = ms => ((ms + 8 * 3600e3) % 86400e3) / 3600e3;
const ODD = [null, undefined, 0, '', false, 'toString', '__proto__', 'constructor', 'hasOwnProperty'];

void test('落葉頻率（使用者 12/17「楓葉出現頻率很高」）：場景零星落葉約五分之一的天氣段才飄、同氣候同一段一致；落葉天只剩一成左右', () => {
  const N = 4000, ks = Array.from({ length: N }, (_, k) => k), share = map => ks.filter(k => leavesNow(map, k)).length / N;
  for (const map of ['prt_fild08', 'payon']) assert.ok(share(map) > 0.15 && share(map) < 0.25, `${map} ${share(map)}`);
  assert.ok(ks.every(k => leavesNow('prt_fild08', k) === leavesNow('prt_fild05', k)));
  const w = WEATHER_WEIGHTS.autumn; assert.ok(w.leaves / Object.values(w).reduce((a, b) => a + b) < 0.1);
});

// ---- 圖→天氣候選表 ----
void test('weather: 圖→天氣候選表（Legacy 地圖表＋台服常識）；奇怪的輸入一律當室內', () => {
  const want = { xmas: 'polar', xmas_fild01: 'polar', einbroch: 'industrial', ein_fild01: 'industrial', einbech: 'industrial', niflheim: 'misty', nif_fild01: 'misty', glast_01: 'misty',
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
void test('fireworks: 只在台北日落後～23:00、這張圖晴天時放；每場 30～60 秒；約每 1～3 小時（晴夜時段）一場', () => {
  const from = tw('2026-12-01', '00:00'), days = 60;
  for (const map of ['prontera', 'payon', 'amatsu', 'geffen', 'alberta', 'einbroch']) {
    const shows = [];
    for (let k = Math.floor((from - SEGMENT.anchor) / FIREWORKS.slotMs), end = k + days * 24; k < end; k++) { const s = fireworksShow(map, k); if (s) shows.push(s); }
    for (const s of shows) {
      const dur = s.end - s.start, h0 = twHour(s.start), h1 = twHour(s.end);
      assert.ok(dur >= FIREWORKS.minMs && dur <= FIREWORKS.maxMs, `${map} 長度 ${dur}`);
      assert.ok(s.start >= sunTimes(s.start).sunset, `${map} 日落後 ${new Date(s.start).toISOString()}`);
      assert.ok(h1 <= 23 && h0 >= 16, `${map} 23:00 前 ${h0.toFixed(2)}～${h1.toFixed(2)}`);
      const a = weatherAt(map, s.start), b = weatherAt(map, s.end);
      assert.ok(a.kind === 'clear' && b.kind === 'clear' && a.blend === 1 && a.segment === b.segment, `${map} 晴天整場`);
      for (const ms of [s.start, s.start + dur / 2, s.end - 1]) assert.deepEqual(fireworksAt(map, ms), s, '正在放');
      assert.equal(fireworksAt(map, s.end), null); assert.equal(fireworksAt(map, s.start - 1), null);
    }
    if (map === 'einbroch') { assert.ok(shows.length < days, '工業霧圖少很多（晴天只佔 14%）'); continue; }
    let clearNight = 0; // 晴天夜晚（日落～23:00）總時數
    for (let t = from; t < from + days * 86400e3; t += 5 * 60e3) { const h = twHour(t); if (t >= sunTimes(t).sunset && h < 23 && weatherAt(map, t).kind === 'clear') clearNight += 5 / 60; }
    const every = clearNight / shows.length;
    assert.ok(shows.length >= 20 && every >= 1 && every <= 3, `${map} ${shows.length} 場、晴夜每 ${every.toFixed(2)} 小時一場`);
  }
  for (const map of ['xmas', 'prt_in', 'payon_in01', null, undefined, '']) for (let k = 0; k < 24 * 10; k++) assert.equal(fireworksShow(map, Math.floor((from - SEGMENT.anchor) / FIREWORKS.slotMs) + k), null, `${map} 不放（室內、只下雪的圖）`);
  assert.equal(fireworksAt('prontera', tw('2026-12-10', '12:00')), null, '白天不放');
});

void test('fireworks: 同一張圖同一刻大家看到同一場、同樣的每一發；不同圖不同場', () => {
  const k0 = Math.floor((tw('2026-12-01', '18:00') - SEGMENT.anchor) / FIREWORKS.slotMs);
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
  const at = (map, hm, kind) => environment(map, tw('2026-12-10', hm), kind), sun = [0.5, -0.5, 0.7];
  const lum = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const day = skyLookOf(at('prontera', '12:00', 'clear'), sun), dusk = skyLookOf(at('prontera', '17:05', 'clear'), sun), night = skyLookOf(at('prontera', '21:00', 'clear'), sun);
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
  const draws = [], on = new Set(), tex = [], u2i = [], u4f = [];
  let program = null;
  const fns = {
    useProgram: p => { program = p; }, uniform2i: (l, ...v) => { u2i.push([l?.n, v]); }, uniform4f: (l, ...v) => { u4f.push([l?.n, v]); }, drawArrays: (mode, first, count) => { draws.push({ program, mode, first, count }); }, enable: k => on.add(k), disable: k => on.delete(k), isEnabled: k => on.has(k),
    getUniformLocation: (p, n) => ({ n }), createTexture: () => ({ id: tex.length }), texImage2D: (...a) => tex.push(a), createVertexArray: () => ({}),
  };
  const gl = new Proxy({ canvas: { width: 390, height: 844 } }, { get: (o, k) => (k in o ? o[k] : k in fns ? fns[k] : typeof k === 'string' && /^[A-Z0-9_]+$/.test(k) ? k : () => {}) });
  return { gl, draws, on, tex, u2i, u4f };
}
function weatherRig() {
  const f = fakeGl(), WebGL = { createShaderProgram: (g, vs, fs) => ({ vs, fs }) };
  let t = 0, cells = 0;
  const Altitude = { width: 300, height: 300, getCellHeight: () => { cells++; return 0; } };
  const w = installWeather({ gl: f.gl, glState: { blend: ['ONE', 'ZERO', 'ONE', 'ZERO'], program: 'prev', depthMask: true }, WebGL, Altitude, noise: {}, now: () => t });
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
  assert.deepEqual(r.w.diagnostics().counts, [900, 900 + 65, 900 + 65 + 49, 900 + 65 + 49 + 7]);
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
function gfxRig(map, vendor = {}, Camera = null) {
  const f = fakeGl(), WebGL = { createShaderProgram: (g, vs, fs) => ({ vs, fs, uniform: {}, attribute: { aPosition: 0 } }) };
  let t = 1000, rain = false;
  const Ground = { init() {}, render() {}, getShadowFactor: () => 0.77 }, EffectManager = { add() {}, render() {} };
  const gfx = installGfx({ gl: f.gl, WebGL, Ground, EffectManager, EntityManager: { forEach() {} }, Entity: { prototype: {} }, Altitude: { width: 300, height: 300, getCellHeight: () => 0 }, Camera,
    PostProcess: { register(m, g) { m.init(g); }, clean() {}, beforeRenderPass() {}, afterRenderPass() {} }, GraphicsSettings: { performanceMode: false }, MapRenderer: { currentMap: `${map}.gat` },
    sources: { groundVs, groundFs, modelsVs, modelsFs, spriteFs }, now: () => t, fetchJson: async () => ({ maps: {} }), hero: () => ({ position: [100, 100] }), vendorWeather: () => rain });
  gfx.useVendorFx(() => vendor); Ground.init(f.gl, {}); // 進圖（mapName 在這時候定）
  const frame = (fog = null) => { t += 16.7; Ground.render(f.gl, CAMS.god.view, CAMS.god.proj, null, fog, { direction: [-0.5, -0.707, -0.5] }); EffectManager.render(f.gl, null, null, null, 0, false); };
  const ours = () => f.draws.filter(d => d.program?.vs?.includes?.('uniform ivec4 uN;') || d.program?.vs?.includes?.('uB2['));
  return { ...f, gfx, frame, ours, setRain: v => { rain = v; } };
}

void test('odin-gfx 接線：每圖天氣畫我們的 GPU 雪／花／葉；原廠同一種在跑就不疊；室內不畫', () => {
  for (const [map, kind, idx] of [['xmas', 'snow', 0], ['amatsu', 'sakura', 1], ['payon', 'leaves', 2]]) {
    const r = gfxRig(map); r.gfx.forceTime(tw('2026-12-10', '12:00')); r.gfx.forceWeather(kind); r.frame();
    const c = r.gfx.diagnostics().weather.counts;
    assert.ok(c[idx] > (idx ? c[idx - 1] : 0), `${map} ${kind} ${c.join(',')}`);
    assert.equal(r.ours().length, 1, '一幀一次');
  }
  for (const { vendor, kind } of [{ vendor: { snow: true }, kind: 'snow' }, { vendor: { sakura: true }, kind: 'sakura' }, { vendor: { sakura: true }, kind: 'leaves' }, { vendor: { cloud: true }, kind: 'fog' }]) {
    const r = gfxRig('prontera', vendor); r.gfx.forceTime(tw('2026-12-10', '12:00')); r.gfx.forceWeather(kind); r.frame();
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
  const k0 = Math.floor((tw('2026-12-01', '18:00') - SEGMENT.anchor) / FIREWORKS.slotMs);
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
async function inChrome(fn, arg) {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try { const page = await browser.newPage(); return await page.evaluate(fn, arg); } finally { await browser.close(); }
}
// 畫一張 130×280（手機直式比例）讀回：亮的像素數、平均顏色（亮的那些）、亮像素重心（NDC）。
function renderCases({ vs, fs, cases, view, proj }) {
  const W = 130, H = 280, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const gl = cv.getContext('webgl2');
  const sh = (type, s) => { const x = gl.createShader(type); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
  const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  gl.useProgram(p); gl.bindVertexArray(gl.createVertexArray());
  const U = n => gl.getUniformLocation(p, n);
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
  assert.ok(petal.n > 60 && petal.mean[0] > petal.mean[1] + 0.05 && petal.mean[0] > petal.mean[2], `櫻花粉紅 ${petal.n} ${petal.mean}`);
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
// ---- 1. 空拍機抬頭的雲：一朵朵有邊界的雲團，沒有直條、直線切邊；中午看得出藍天白雲 ----
function renderSky({ vertex, fragment, shots }) {
  const W = 120, H = 260, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const gl = cv.getContext('webgl2');
  const sh = (type, s) => { const x = gl.createShader(type); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
  const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, vertex)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fragment)); gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  gl.useProgram(p); const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const at = gl.getAttribLocation(p, 'aPos'); gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
  const U = n => gl.getUniformLocation(p, n); gl.viewport(0, 0, W, H);
  return shots.map(({ toWorld, ray, look, time }) => {
    gl.uniform4f(U('uRay'), ...ray); gl.uniformMatrix3fv(U('uToWorld'), false, toWorld); gl.uniform1f(U('uTime'), time); gl.uniform3f(U('uHaze'), 0.62, 0.74, 0.8);
    gl.uniform3f(U('uSun'), ...look.sun); gl.uniform3f(U('uZenith'), ...look.zenith); gl.uniform3f(U('uHorizon'), ...look.horizon);
    gl.uniform4f(U('uLook'), look.cover, look.night, look.sunVisible, look.cloud); gl.uniform3f(U('uGlow'), ...look.glow);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const px = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return { W, H, px: Array.from(px) };
  });
}
const skyShot = (yaw, look, time = 40, zenith = false) => { // 空拍機抬頭 20°（手機直式），odin-sky draw 同一套 uRay／uToWorld；zenith：正上方廣角（雲平面的格線在畫面上是水平／垂直線）
  const y = yaw * Math.PI / 180, eye = [100, -20, 100], at = zenith ? [100, -21, 100] : [100 + Math.sin(y), -20 - Math.tan(20 * Math.PI / 180), 100 + Math.cos(y)];
  const v = zenith ? lookAt(eye, at, [0, 0, 1]) : lookAt(eye, at), P = perspective(zenith ? 2.0 : 0.9, 120 / 260, 1, 800), toWorld = Array.from({ length: 9 });
  for (let row = 0; row < 3; row++) for (let col = 0; col < 3; col++) toWorld[col * 3 + row] = v[row * 4 + col];
  return { toWorld, ray: [1 / P[0], 1 / P[5], P[8] / P[0], P[9] / P[5]], look, time };
};
// 雲＝白（中午）：亮、不偏藍。回遮罩、覆蓋率、連通塊（4 鄰）。
function cloudMask({ W, H, px }, isCloud) {
  const m = new Uint8Array(W * H); let n = 0;
  for (let i = 0; i < W * H; i++) if (isCloud(px[i * 4] / 255, px[i * 4 + 1] / 255, px[i * 4 + 2] / 255)) { m[i] = 1; n++; }
  const seen = new Uint8Array(W * H), blobs = [];
  for (let i = 0; i < W * H; i++) if (m[i] && !seen[i]) {
    const st = [i]; seen[i] = 1; let size = 0, y0 = H, y1 = -1, x0 = W, x1 = -1;
    while (st.length) { const k = st.pop(), x = k % W, y = (k / W) | 0; size++; y0 = Math.min(y0, y); y1 = Math.max(y1, y); x0 = Math.min(x0, x); x1 = Math.max(x1, x);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const X = x + dx, Y = y + dy, j = Y * W + X; if (X >= 0 && Y >= 0 && X < W && Y < H && m[j] && !seen[j]) { seen[j] = 1; st.push(j); } } }
    blobs.push({ size, y0, y1, x0, x1 });
  }
  return { m, cover: n / (W * H), blobs };
}
const whiteCloud = (r, g, b) => r > 0.82 && g > 0.82 && b - r < 0.12;

void test('R2 sky: 雲是一朵朵有邊界的雲團——沒有上下貫穿的直條；中午看得出藍天白雲；陰天更多；黃昏粉橘不發褐；夜裡淡（真的 WebGL2）', { timeout: 120000 }, async () => {
  const at = (hm, kind) => environment('prontera', tw('2026-12-10', hm), kind), sun = [0.5, -0.5, 0.7];
  const dark = l => ({ ...l, zenith: [0, 0, 0], horizon: [0, 0, 0], sunVisible: 0, glow: [0, 0, 0], cloud: 1 }); // 天空塗黑：只剩雲（看邊緣、霧帶、切邊）
  const noon = skyLookOf(at('12:00', 'clear'), sun), dusk = skyLookOf(at('17:05', 'clear'), sun), night = skyLookOf(at('21:00', 'clear'), sun), grey = skyLookOf(at('12:00', 'cloudy'), sun);
  const yaws = [0, 60, 120, 180, 240, 300];
  const shots = [...yaws.map(y => skyShot(y, noon)), ...yaws.map(y => skyShot(y, grey)), ...yaws.map(y => skyShot(y, dusk)), ...yaws.map(y => skyShot(y, night)), skyShot(0, noon, 41.5), ...[0, 100, 200, 300].map(t => skyShot(0, dark(noon), t, true)), ...[0, 100, 200, 300].map(t => skyShot(0, dark(grey), t, true))];
  const out = await inChrome(renderSky, { ...SKY_SHADERS, shots });
  const N = yaws.length, noonM = out.slice(0, N).map(o => cloudMask(o, whiteCloud)), greyM = out.slice(N, 2 * N).map(o => cloudMask(o, (r, g, b) => r > 0.55 && Math.abs(r - b) < 0.12 && Math.abs(r - g) < 0.08));
  const cover = noonM.reduce((s, m) => s + m.cover, 0) / N;
  assert.ok(cover > 0.08 && cover < 0.55, `中午晴天：看得出白雲也看得出藍天（白雲佔 ${(cover * 100).toFixed(1)}%）`);
  const blobs = noonM.flatMap(m => m.blobs.filter(b => b.size >= 12));
  assert.ok(blobs.length >= 4, `一朵一朵（${blobs.length} 朵）`);
  for (const [i, m] of noonM.entries()) for (const b of m.blobs) assert.ok(b.y1 - b.y0 < 260 * 0.8, `yaw ${yaws[i]}：沒有上下貫穿畫面的直條（高 ${b.y1 - b.y0}）`);
  for (const [i, m] of noonM.entries()) for (let x = 0; x < 120; x++) { // 直線切邊：同一欄上下連續 40 格以上都是雲的邊（左右一邊是雲、一邊不是）
    let run = 0, best = 0;
    for (let y = 0; y < 260; y++) { const k = y * 120 + x, edge = x > 0 && x < 119 && m.m[k] !== m.m[k + 1] && m.m[k - 1] === m.m[k]; run = edge ? run + 1 : 0; best = Math.max(best, run); }
    assert.ok(best < 40, `yaw ${yaws[i]} 第 ${x} 欄：直線切邊 ${best} 格`);
  }
  const gcover = greyM.reduce((s, m) => s + m.cover, 0) / N;
  assert.ok(gcover > cover * 1.6, `陰天雲更多（${gcover.toFixed(3)} > 1.6 × ${cover.toFixed(3)}）`);
  const zen = out.slice(4 * N + 1), v = (o, i) => Math.max(o.px[i * 4], o.px[i * 4 + 1], o.px[i * 4 + 2]) / 255;
  for (const [i, o] of zen.entries()) { // 正上方（雲平面的格線在畫面上是水平／垂直線）：亮度不准沿著一條垂直線跳（雲團沿 x 排，跨的是 x 格線；水平的平底是積雲本來的樣子）
    const W = 120, H = 260; let best = 0;
    for (let x = 0; x < W - 1; x++) { let run = 0; for (let y = 0; y < H; y++) { run = Math.abs(v(o, y * W + x) - v(o, y * W + x + 1)) > 0.3 ? run + 1 : 0; best = Math.max(best, run); } }
    assert.ok(best < 12, `正上方第 ${i} 張：直線切邊 ${best} 像素（雲團圓弧端最多 10；只看自己那格時被格線切成 11～15）`);
  }
  for (const o of zen.slice(0, 4)) { // 晴天：雲外是乾淨的天空（雲團外沒有霧帶）
    let any = 0, core = 0; for (let i = 0; i < 120 * 260; i++) { const x = v(o, i); if (x > 0.04) any++; if (x > 0.6) core++; }
    assert.ok(any < core * 1.3 + 50, `雲外沒有霧帶（有畫到 ${any}、雲心 ${core}；正常約 1.2 倍，雲團外也長雲時約 1.45 倍）`);
  }
  // 黃昏／夜裡：雲的位置跟中午一樣（同一時刻），取中午雲心（最白）那些像素看顏色
  const lum = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const core = (shot, mask, j) => { const { px } = shot, acc = [0, 0, 0]; let n = 0; for (let i = 0; i < mask.m.length; i++) if (mask.m[i] && out[j].px[i * 4] > 240) { for (let c = 0; c < 3; c++) acc[c] += px[i * 4 + c] / 255; n++; } return n ? acc.map(v => v / n) : null; };
  const duskCore = noonM.map((m, j) => core(out[2 * N + j], m, j)).filter(Boolean), nightAll = noonM.map((m, j) => core(out[3 * N + j], m, j)), nightCore = nightAll.filter(Boolean);
  assert.ok(duskCore.length >= 3 && nightCore.length >= 3);
  for (const c of duskCore) assert.ok(c[0] >= c[2] && lum(...c) > 0.5, `黃昏雲亮面偏粉橘、不發褐 ${c.map(v => v.toFixed(2))}`);
  for (const c of nightCore) assert.ok(lum(...c) < 0.3, `夜裡雲暗淡 ${c.map(v => v.toFixed(2))}`);
  const nightSky = noonM.map((m, j) => { const { px } = out[3 * N + j], acc = [0, 0, 0]; let n = 0; for (let i = 0; i < m.m.length; i++) if (!m.m[i] && out[j].px[i * 4 + 2] > 0) { for (let c = 0; c < 3; c++) acc[c] += px[i * 4 + c] / 255; n++; } return acc.map(v => v / n); });
  for (const [j, c] of nightAll.entries()) if (c) assert.ok(Math.abs(lum(...c) - lum(...nightSky[j])) < 0.06, `夜裡雲淡淡的（跟夜空亮度差 ${(lum(...c) - lum(...nightSky[j])).toFixed(3)}）`);
  assert.notDeepEqual(out[4 * N].px, out[0].px, '雲會飄');
  assert.ok(CLOUDS.chance > 0 && CLOUDS.chance < 1);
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
    r.gfx.forceTime(tw('2026-12-10', '12:00')); r.gfx.forceWeather(kind); r.frame(fog); r.frame(fog); return { fog }; };
  const smog = fogOf('smog'), thick = fogOf('fog');
  assert.ok(smog.fog.exist && smog.fog.near < 1 && Math.abs(smog.fog.far - 150) < 1, `霧起訖 ${smog.fog.near}～${smog.fog.far}`);
  assert.ok(smog.fog.color[0] > smog.fog.color[2] + 0.05, `霧色灰褐 ${[...smog.fog.color].map(v => v.toFixed(2)).join(', ')}`);
  assert.ok(Math.abs(thick.fog.near - 24) < 1 && Math.abs(thick.fog.far - 150) < 1, `濃霧照舊 ${thick.fog.near}～${thick.fog.far}`);
  assert.equal(WEATHER.smog.fog, 1);
});

void test('地下水道、螞蟻洞等代號沒有 _dun 的洞穴也算室內：沒有天氣（使用者 12/17 地下水道起霧）', () => {
  for (const m of ['prt_sewb1', 'prt_sewb4', 'anthell01', 'orcsdun02', 'moc_pryd01', 'moc_prydb1', 'gl_prison1', 'gl_sew01', 'gl_knt02', 'treasure01', 'iz_d04_i', 'prt_mz03_i', 'tur_d04ia', 'abbey02', 'abyss_03', 'juperos_01', 'ra_san03', 'thor_v01'])
    assert.equal(climateOf(m), 'indoor', m);
  for (const m of ['prt_fild08', 'mjolnir_01', 'glast_01', 'gl_chyard', 'moc_ruins', 'rachel', 'thor_camp', 'izlude', 'izlu2dun', 'prontera', 'mid_camp', 'moc_fild01']) assert.notEqual(climateOf(m), 'indoor', m);
});
void test('起霧＋鏡頭拉到最遠不會整片白：霧的起訖跟著鏡頭往後推，主角身上的霧和預設鏡頭一樣濃（使用者 12/17）', () => {
  const heroFog = zoom => { const r = gfxRig('prt_fild08', {}, { zoom, getLatitude: () => 60 }), fog = { exist: false, use: false, near: 400, far: 700, color: new Float32Array([0.5, 0.5, 0.5]) };
    r.gfx.forceTime(tw('2026-12-10', '12:00')); r.gfx.forceWeather('fog'); r.frame(fog); r.frame(fog); return (zoom / 2 - fog.near) / (fog.far - fog.near); }; // Camera.js:538 距離＝zoom/2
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
  assert.deepEqual([...FLAKES.petal.size], [0.11, 0.155], '花瓣尺寸＝r3 的 1/4（使用者 12/10 R4）');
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
  const U = n => gl.getUniformLocation(p, n);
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
