// G8L-211 雨 R2（g211-gfx-rain，odin-gfx-rain.mjs／odin-rain-audio.mjs）：我們自己的 GPU 雨。
// - 純規則（降級分級、雨量漸變、滴數、陣風、頭上最高面）用表驅動；期望值出處寫在每列（原廠 vendor/rbl/Renderer/Effects/RainWeather.js 行號或工作單）。
// - 著色器在真的 WebGL2（無頭 Chromium、SwiftShader）裡畫：俯視正交鏡頭、深度＝高度（只留某個高度區間），左半邊是 3 格高的屋頂、右半邊是地面，
//   讀回像素驗「屋頂下（高度 0～2.5）沒有任何雨絲、水花」「屋頂上有水花」「地面上有雨絲和水花」。
// - 雨聲：假 AudioContext 驗照原廠 initRainSound 的圖（:507-588）、音量跟雨量、關音效／雨停就關掉。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PUDDLE_GLSL, PUDDLE_LEVEL, PUDDLE_UV, RAIN, RAIN_FS, RAIN_TIERS, RAIN_VS, buildSurface, drizzleLite, gustBurst, heavyRain, puddleMask, rainAlpha, rainDrops, rainTier, rampRain, ringScale, surfaceSteps, installRain } from '../ops/ro-stack/dashboard/odin-gfx-rain.mjs';
import { SEGMENT, SWELL, WEATHER, WEATHER_WEIGHTS, boundary, canRain, climateOf, environment, pool, rainSwell, segmentAt, weatherAt, weatherOfSegment, wetOf } from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
import { LEVEL, puddleTable } from '../ops/ro-stack/dashboard/odin-gfx.mjs';
import { camera, rainCount, rig, runShade } from './lib/odin-gfx-test-rig.mjs';
import { installSmoke, smokeLook } from '../ops/ro-stack/dashboard/odin-gfx-smoke.mjs';
import { RAIN_VOLUME, createRainAudio, thunderSound } from '../ops/ro-stack/dashboard/odin-rain-audio.mjs';
import { THUNDER, THUNDER_FS, THUNDER_VS, boltAlpha, createThunderClock, drawBolt, flashAlpha, installThunder } from '../ops/ro-stack/dashboard/odin-gfx-thunder.mjs';

const PLAN = { tier: 0, target: 1, ...camera({ eye: [5, 48, -35], aspect: 2 }), center: [5, 5], wind: [0, 0], burst: 0, tint: [1, 1, 1], wet: 0, lat: 60 };
const fewer = n => rainCount(PLAN, n);
const rainParts = gl => ({ gl, glState: { blend: [1, 2, 3, 4], program: null, depthMask: true }, WebGL: { createShaderProgram: () => ({}) }, Altitude: { width: 20, height: 40, getCellHeight: () => 0 }, noise: {}, later: f => f(), budgetMs: 1e9 });

void test('odin-gfx-rain: 降級分級 L0～L3——畫面增強第 1～3 級對 L0～L2、效能模式 L3、第 4 級（全部原廠）不畫', () => {
  const rows = [ // [level, performanceMode, tier]（odin-gfx.mjs LEVEL：1 全開、2 關技能光、3 原廠影子、4 全部原廠）
    [1, false, 0], [2, false, 1], [3, false, 2], [4, false, -1],
    [1, true, 3], [2, true, 3], [3, true, 3], [4, true, -1],
    [0, false, -1], [undefined, false, -1], [null, false, -1], [Number.NaN, false, -1], ['', false, -1], [false, false, -1], [5, false, -1],
  ];
  for (const [level, perf, want] of rows) assert.equal(rainTier(level, perf), want, `level ${level} perf ${perf}`);
  const d = RAIN_TIERS.map(t => t.drops);
  assert.deepEqual([...d].sort((a, b) => b - a), d, 'each tier draws fewer drops');
  assert.ok(RAIN_TIERS[0].droplets > RAIN_TIERS[1].droplets && RAIN_TIERS[2].droplets === 0 && RAIN_TIERS[3].droplets === 0, 'bounce droplets go first');
  assert.deepEqual(RAIN_TIERS.map(t => t.puddle), [1, 1, 1, 0]);
  assert.deepEqual(RAIN_TIERS.map(t => t.farRings), [1, 1, 0, 0]);
});

void test('odin-gfx-rain: 雨量漸變——變大每秒 +0.25、變小每秒 −0.15，不越過目標；dt 缺／負／過大都安全', () => {
  const rows = [ // [現在, 目標, dt, 期望]
    [0, 1, 1, 0.25], [0, 1, 4, 0.25], [0, 0.1, 1, 0.1], [0.5, 1, 0.5, 0.625], [1, 0, 1, 0.85], [0.1, 0, 1, 0], [1, 1.6, 1, 1.25], [1.6, 1, 2, 1.45],
    [0.3, 1, 0, 0.3], [0.3, 1, -1, 0.3], [0.3, 1, undefined, 0.3], [0.3, 1, null, 0.3], [0.3, 1, Number.NaN, 0.3],
    [0.3, undefined, 1, 0.15], [0.3, null, 1, 0.15], [0.3, -2, 1, 0.15], [0.3, '', 1, 0.15], [0.3, Number.NaN, 1, 0.15],
  ];
  for (const [now, target, dt, want] of rows) assert.ok(Math.abs(rampRain(now, target, dt) - want) < 1e-9, `${now}→${target} dt ${dt}: ${rampRain(now, target, dt)} ≠ ${want}`);
  let a = 0; for (let i = 0; i < 60; i++) a = rampRain(a, 1, 1 / 15);
  assert.ok(a > 0.99, `from nothing to rain in about 4 s, got ${a} after 4 s`);
});

void test('odin-gfx-rain: 滴數——跟雨量成比例（暴雨 1.6 滿）、陣風最多 +45% 但不超過這一級上限；雨量 0 或不存在的級＝0', () => {
  const rows = [ // [tier, amount, burst, 期望]
    [0, 1.6, 0, 2400], [0, 1, 0, 1000], [0, 0.5, 0, 500], [0, 3, 0, 2400], [0, 1, 1, 1450], [0, 1.6, 1, 2400], [0, 1, -1, 1000],
    [1, 1, 0, 688], [2, 1, 0, 438], [3, 1, 0, 263], [3, 1.6, 0, 630],
    [0, 0, 0, 0], [0, 0.005, 0, 0], [0, -1, 0, 0], [0, Number.NaN, 0, 0], [0, undefined, 0, 0], [-1, 1, 0, 0], [4, 1, 0, 0], [undefined, 1, 0, 0],
  ];
  for (const [tier, amount, burst, want] of rows) assert.equal(rainDrops(tier, amount, burst), want, `tier ${tier} amount ${amount} burst ${burst}`);
});

void test('odin-gfx-rain: 陣風——0～1、平滑；每 10 秒都有一陣（2～4 秒），陣與陣之間是 0', () => {
  for (let k = 0; k < 30; k++) {
    let peak = 0, on = 0;
    for (let t = k * 10; t < k * 10 + 10; t += 0.05) { const g = gustBurst(t); assert.ok(g >= 0 && g <= 1, `${t}: ${g}`); peak = Math.max(peak, g); if (g > 0) on += 0.05; }
    assert.ok(peak > 0.95, `period ${k} has a gust (peak ${peak})`);
    assert.ok(on >= 1.9 && on <= 4.1, `period ${k}: gust lasts ${on.toFixed(2)} s`);
  }
  for (let t = 0; t < 100; t += 0.01) assert.ok(Math.abs(gustBurst(t + 0.01) - gustBurst(t)) < 0.05, `smooth at ${t}`);
});

// 頂點緩衝：Legacy Models.init 每頂點 9 個 float、前 3 個是世界座標（y 往下為正）。tri(...) 回 27 個 float。
const tri = (...p) => p.flatMap(([x, up, z]) => [x, -up, z, 0, 0, 0, 0, 0, 0]);
const quad = (x0, z0, x1, z1, up) => [...tri([x0, up, z0], [x1, up, z0], [x1, up, z1]), ...tri([x0, up, z0], [x1, up, z1], [x0, up, z1])];
const at = (s, W, x, z) => [s[(z * W + x) * 2], s[(z * W + x) * 2 + 1]];

void test('odin-gfx-rain: 頭上最高面——屋頂／樹冠（離地 ≥0.9 格）蓋到的格＝屋頂高度＋旗標；矮裝飾、垂直牆、蓋半張圖的大面不算', () => {
  const W = 10, H = 6, ground = (i, j) => (i === 9 ? 2 : 0.1 * j);
  const buf = new Float32Array([
    ...quad(1, 1, 4, 3, 3.5), // 屋頂：格 1～3 × 1～2，高 3.5
    ...quad(2, 1, 3, 2, 4.2), // 屋頂上更高的煙囪頂：格 2,1 取最高
    ...quad(2, 1, 3, 2, 3.8), // 之後才來、比較矮的面：不蓋掉 4.2
    ...quad(6, 1, 7, 2, 0.5), // 矮台階：離地 0.5（< 0.9）不算
    ...tri([5, 0, 4], [5, 3, 4], [5, 3, 5]), // 垂直的牆：從上面看沒面積
    ...quad(-100, -100, 100, 100, 9), // 天空盒／水面這種蓋半張圖的大面
    ...quad(9, 0, 10, 1, 2.5), // 格 9,0 地面 2：離地 0.5 不算
    ...quad(8, 4, 9, 5, 1.0), // 離地 1.0－0.4＝0.6（j＝4 地面 0.4）不算
    ...quad(0, 5, 1, 6, 1.5), // 格 0,5 地面 0.5、高 1.5：離地 1.0 → 算
  ]);
  const s = buildSurface(W, H, ground, buf);
  const rows = [ // [x, z, 高度, 屋頂]
    [1, 1, 3.5, 1], [3, 2, 3.5, 1], [2, 1, 4.2, 1], [2, 2, 3.5, 1], [0, 1, 0.1, 0], [4, 1, 0.1, 0], [1, 3, 0.3, 0],
    [6, 1, 0.1, 0], [5, 4, 0.4, 0], [9, 0, 2, 0], [8, 4, 0.4, 0], [0, 5, 1.5, 1],
  ];
  for (const [x, z, h, roof] of rows) { const [gh, gr] = at(s, W, x, z); assert.ok(Math.abs(gh - h) < 1e-5 && gr === roof, `cell ${x},${z}: ${gh},${gr} want ${h},${roof}`); }
  // 沒有模型（null／空）＝全是地面
  for (const b of [null, undefined, new Float32Array(0), new Float32Array(26)]) { const g = buildSurface(3, 2, () => 1, b); assert.deepEqual([...g], [1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0]); }
});

void test('odin-gfx-rain: 頭上最高面分片——地面每 16 列、三角形每 slice 個讓出一次，結果和一次做完逐位元相同', () => {
  const W = 40, H = 50, ground = (i, j) => Math.sin(i * 0.3) + 0.2 * j, parts = [];
  for (let k = 0; k < 200; k++) parts.push(...quad(k % 37, (k * 7) % 47, (k % 37) + 2, ((k * 7) % 47) + 2, 3 + 0.2 * j(k)));
  function j(k) { return k % 5; }
  const buf = new Float32Array(parts), whole = buildSurface(W, H, ground, buf);
  const it = surfaceSteps(W, H, ground, buf, 50); let yields = 0, r;
  while (!(r = it.next()).done) yields++;
  assert.deepEqual([...r.value], [...whole]);
  assert.equal(yields, Math.floor(H / 16) + 1 + Math.floor((400 - 1) / 50), 'yield points: every 16 ground rows, after the ground, every 50 triangles');
});

void test('odin-gfx-rain: 落地水花密度明顯多於原廠（原廠畫面內每秒約 3～5 個，R1 PLAN §1.2）', () => {
  // 手機直式、原廠鏡頭（離主角 62 格、往下看 50 度）：水花只撒在看得到的地面（12/25 起），每一處 0.62～0.95 秒換一次地方、落一次。
  const { gl } = fakeGl(), r = installRain({ ...rainParts(gl), now: () => 0 }); r.frame({ ...PLAN, ...camera({ eye: [100, 48, 60] }) });
  const perSec = r.diagnostics().spots / ((0.62 + 0.95) / 2);
  assert.ok(perSec > 10 * 5, `impacts in view per second ${perSec.toFixed(0)}`);
});

void test('odin-gfx-rain: 三層照原廠 LAYERS 的速度（RainWeather.js:52-77，speedTick 每 25 ms ×40＝每秒）；權重遠多近少、加起來 1', () => {
  const vendor = [[0.35, 0.55], [0.55, 0.85], [0.85, 1.25]];
  RAIN.layers.forEach((l, i) => assert.deepEqual(l.speed.map(x => x / 40), vendor[i]));
  assert.deepEqual(RAIN.layers.map(l => l.weight), [0.61, 0.28, 0.11]); // 12/25 遷移（原廠 55/30/15）：近層最大條，雨鋪滿後貼著牆、樹時蓋掉最多點，挪一點給遠層
  assert.ok(RAIN.layers.every((l, i, a) => !i || (l.width[0] > a[i - 1].width[0] && l.alpha > a[i - 1].alpha && l.scale > a[i - 1].scale)), 'near layer: wider, brighter, longer and faster on screen');
  assert.ok(RAIN.layers[2].width[1] * 936 / 844 >= 4, 'near streaks ≥4 px wide on a 432×936 canvas (R10: 1 px could not be seen)'); // 12/25 遷移 5→4：雨鋪滿整個畫面後蓋掉的點不准比以前多，近層收窄兩成
  for (const [k, n] of [['W0', 0.61], ['W1', 0.89]]) assert.match(RAIN_VS, new RegExp(`${k} = ${n.toFixed(4)}`));
  assert.match(RAIN_FS, /\* uG211PTint \* a, a\)/, 'rain is tinted by the time of day (R10)');
});

// ---- 著色器（真的 WebGL2） ----
async function renderRain(cases) {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage();
    page.on('console', m => { if (m.type() === 'error') console.error(m.text()); });
    return await page.evaluate(({ vs, fs, cases }) => {
      const S = 256, cv = document.createElement('canvas'); cv.width = S; cv.height = S;
      const gl = cv.getContext('webgl2', { premultipliedAlpha: true, alpha: true });
      const sh = (type, s) => { const x = gl.createShader(type); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
      const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      gl.useProgram(p); gl.bindVertexArray(gl.createVertexArray());
      const U = n => gl.getUniformLocation(p, n);
      return cases.map(c => {
        const W = 64, H = 4, surf = new Float32Array(W * H * 2); // 左半（x < 32）屋頂 3 格高，右半地面 0；每列一樣（雨的 z 全部夾到這 4 列）
        for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const k = (j * W + i) * 2; surf[k] = i < 32 ? 3 : 0; surf[k + 1] = i < 32 ? 1 : 0; }
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32F, W, H, 0, gl.RG, gl.FLOAT, surf);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, 1, 1, 0, gl.RG, gl.UNSIGNED_BYTE, new Uint8Array([c.noise ?? 0, c.noise ?? 0])); // R4：雲 R＋水窪起伏 G（odin-gfx.mjs puddleTable）
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        // 俯視正交：畫面 x＝(世界 x − 8)/24 − 1（世界 8～56）、畫面 y＝世界 z（−20～24，雨盒 ±22 格全收）；深度＝高度，只留高度窗 [h0, h1] 裡的東西（其餘被裁掉）。
        const a = 1 / 24, b = 2 / 44, U4 = (h0, h1) => { const k = 2 / (h1 - h0); return new Float32Array([a, 0, 0, 0, 0, 0, -k, 0, 0, b, 0, 0, -8 * a - 1, -1 + 20 * b, -1 - h0 * k, 1].map(v => v * 4)); }; // 世界 y 往下為正 → 高度＝−Y；整個乘 4＝每一點都離鏡頭 4 格（雨絲 1～3 格內淡掉）
        gl.uniformMatrix4fv(U('uMV'), false, new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]));
        for (const [n, v] of [['uQ', [32, 8, 2]], ['uH', [22, 9, 22]], ['uO', [0, 0, 0]]]) gl.uniform3fv(U(n), [...v, ...v, ...v]); gl.uniform4fv(U('uG'), [0.55, 0.85, 1].flatMap(w => [32, 2, Math.log2(22), w])); // 雨盒、水花都鋪在世界 x 10～54、高 −1～17
        gl.uniform4f(U('uC'), c.drops, 1.2, 1, 60); gl.uniform2f(U('uV'), S, S); gl.uniform3f(U('uTier'), ...(c.tier ?? [0.6, 1, 0])); gl.uniform2i(U('uGrid'), W, H); gl.uniform1f(U('uWet'), c.wet ?? 0); gl.uniform1f(U('uLite'), c.lite ?? 0);
        gl.uniform1i(U('uSurf'), 0); gl.uniform1i(U('uNoise'), 1); gl.uniform3f(U('uG211PTint'), 1, 1, 1);
        gl.viewport(0, 0, S, S); gl.clearColor(0, 0, 0, 0); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        const count = (h0, h1) => {
          gl.uniformMatrix4fv(U('uP'), false, U4(h0, h1)); const acc = new Uint8Array(S * S);
          for (const t of c.times) {
            gl.clear(gl.COLOR_BUFFER_BIT); gl.uniform4f(U('uT'), t, c.wind ?? 0, 0, c.streak ?? 1);
            gl.drawArrays(gl.TRIANGLES, 0, c.drops * 30); // 雨絲 6＋水花 24
            const px = new Uint8Array(S * S * 4); gl.readPixels(0, 0, S, S, gl.RGBA, gl.UNSIGNED_BYTE, px);
            for (let i = 0; i < S * S; i++) acc[i] = Math.max(acc[i], px[i * 4 + 3]);
          }
          const by = (x0, x1) => { let n = 0; for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const wx = (x + 0.5) / S * 48 + 8; if (wx >= x0 && wx < x1 && acc[y * S + x] > 8) n++; } return n; };
          return [by(12, 30), by(34, 52)]; // [屋頂那半（世界 x 12～30）, 地面那半（34～52）]（邊界 30～34 不算：斜風時落在牆邊的雨）
        };
        const low = count(-0.5, 2.4), top = count(2.9, 3.6), air = count(4, 12);
        return { under: low[0], ground: low[1], roof: top[0], air: air[1], airRoof: air[0] };
      });
    }, { vs: RAIN_VS, fs: RAIN_FS, cases });
  } finally { await browser.close(); }
}

void test('odin-gfx-rain 著色器: 屋簷下不淋雨——屋頂下 0 像素；雨打在屋頂上出水花；空地有雨絲和水花；一次 drawArrays（gl_VertexID）', { timeout: 120000 }, async () => {
  const times = Array.from({ length: 24 }, (_, i) => 10 + i * 0.137);
  const [still, windy, noStreak] = await renderRain([{ drops: 1600, times }, { drops: 1600, times, wind: 6 }, { drops: 1600, times, streak: 0 }]);
  for (const [name, r] of [['still', still], ['windy', windy], ['rings only', noStreak]]) {
    assert.equal(r.under, 0, `${name}: nothing below the roof ${JSON.stringify(r)}`);
    assert.ok(r.roof > 20, `${name}: splashes on the roof ${JSON.stringify(r)}`);
    assert.ok(r.ground > 20, `${name}: splashes on the ground ${JSON.stringify(r)}`);
  }
  assert.ok(still.air > 100 && still.airRoof > 100, `streaks in the air ${JSON.stringify(still)}`);
  assert.equal(noStreak.air, 0, 'streak alpha 0: no streaks, only splashes near the surfaces');
});

// transform feedback 讀回每個頂點的 gl_Position：數每一塊（0 雨絲、1 環、2 水窪第二圈、3／4 水珠；雨絲幾條、水花就幾處）有幾個頂點沒被藏起來（藏起來＝(2,2,2,1)）。
async function visibleParts(cases) {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage();
    return await page.evaluate(({ vs, fs, cases }) => {
      const gl = document.createElement('canvas').getContext('webgl2');
      const sh = (type, s) => { const x = gl.createShader(type); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
      const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
      gl.transformFeedbackVaryings(p, ['gl_Position'], gl.INTERLEAVED_ATTRIBS); gl.linkProgram(p); gl.useProgram(p); gl.bindVertexArray(gl.createVertexArray());
      const U = n => gl.getUniformLocation(p, n);
      return cases.map(c => {
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32F, 1, 1, 0, gl.RG, gl.FLOAT, new Float32Array([c.roof ?? 0, c.roof ?? 0])); // (面高度, 屋頂旗標)：屋頂＝1 格高
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, 1, 1, 0, gl.RG, gl.UNSIGNED_BYTE, new Uint8Array([c.noise, c.noise])); // R4：雲 R＋水窪起伏 G
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        const I = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]); gl.uniformMatrix4fv(U('uMV'), false, I); gl.uniformMatrix4fv(U('uP'), false, I);
        for (const [n, v] of [['uQ', [0, 9, 0]], ['uH', [20, 10, 20]], ['uO', [0, 0, 0]]]) gl.uniform3fv(U(n), [...v, ...v, ...v]); gl.uniform4fv(U('uG'), [0.55, 0.85, 1].flatMap(w => [0, 0, 3, w]));
        gl.uniform4f(U('uC'), c.drops, 0.3, 1, 60); gl.uniform2f(U('uV'), 256, 256); gl.uniform3f(U('uTier'), ...(c.tier ?? [0.6, 1, 0])); gl.uniform2i(U('uGrid'), 1, 1); gl.uniform1f(U('uWet'), c.wet); gl.uniform1f(U('uLite'), c.lite ?? 0);
        gl.uniform1i(U('uSurf'), 0); gl.uniform1i(U('uNoise'), 1);
        const n = c.drops * 30, buf = gl.createBuffer(); gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, buf); gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER, n * 16, gl.STREAM_READ);
        const out = [0, 0, 0, 0, 0, -Infinity]; // 每塊沒藏起來的頂點數；[5]＝水珠頂點最大的 y（單位矩陣下 y＝−高度，見 clipOf）
        for (const t of c.times) {
          gl.uniform4f(U('uT'), t, 0, 0, 1);
          gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, buf); gl.enable(gl.RASTERIZER_DISCARD); gl.beginTransformFeedback(gl.TRIANGLES); gl.drawArrays(gl.TRIANGLES, 0, n); gl.endTransformFeedback(); gl.disable(gl.RASTERIZER_DISCARD);
          const v = new Float32Array(n * 4); gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null); gl.bindBuffer(gl.COPY_READ_BUFFER, buf); gl.getBufferSubData(gl.COPY_READ_BUFFER, 0, v);
          for (let i = 0; i < n; i++) if (!(v[i * 4] === 2 && v[i * 4 + 1] === 2 && v[i * 4 + 2] === 2)) { const k = i < c.drops * 6 ? 0 : 1 + Math.floor((i - c.drops * 6) % 24 / 6); out[k]++; if (k >= 3) out[5] = Math.max(out[5], v[i * 4 + 1]); }
        }
        return out;
      });
    }, { vs: RAIN_VS, fs: RAIN_FS, cases });
  } finally { await browser.close(); }
}

void test('odin-gfx-rain 著色器: 水窪（地面濕＋雜訊圖水窪）裡出雙環、水花比較大；乾地面、屋頂、L3（水窪雙環關）只有單環', { timeout: 120000 }, async () => {
  const times = Array.from({ length: 16 }, (_, i) => 20 + i * 0.111);
  const [dry, puddle] = await renderRain([{ drops: 1600, times, streak: 0, wet: 1, noise: 0 }, { drops: 1600, times, streak: 0, wet: 1, noise: 255 }]);
  // 12/25 遷移：水窪裡只留三成的處數（水窪變大片了，雙環又大又久，蓋到的點不准比乾地多），每一處仍然比較大
  assert.ok(puddle.ground > dry.ground * RAIN.splash.pool * 1.5 && puddle.ground < dry.ground * 1.2, `puddle splashes: fewer, each bigger / doubled: ${dry.ground} → ${puddle.ground}`);
  assert.equal(puddle.roof, dry.roof, 'roofs have no puddles');
  const base = { drops: 400, times, wet: 1, noise: 255 };
  const [pud, dryV, roofV, l3, notWet] = await visibleParts([base, { ...base, noise: 0 }, { ...base, roof: 1 }, { ...base, tier: [0, 0, 0] }, { ...base, wet: 0 }]);
  assert.ok(pud[2] > 0 && pud[1] > 0, `second ring in puddles ${pud}`);
  for (const [name, v] of [['dry ground', dryV], ['roof', roofV], ['L3', l3], ['ground not wet', notWet]]) assert.ok(v[2] === 0 && v[1] > 0, `${name}: one ring only ${v}`);
  assert.ok(pud[3] > 0 && l3[3] === 0 && l3[4] === 0, `droplets on at L0, off at L3 ${pud} / ${l3}`);
  // 水珠落回來就消失，不會掉進地面／屋頂下（頂點只多半個水珠寬 ≤0.02）
  assert.ok(pud[5] <= 0.02 && roofV[3] > 0 && roofV[5] <= -1 + 0.02, `droplets stay above the surface: ground ${pud[5]}, roof ${roofV[5]}`);
});

void test('odin-gfx-rain 著色器: 降級——沒有彈起水珠時落地水花少一截；水窪雙環關掉（L3）時水窪上和乾地一樣是小單環', { timeout: 120000 }, async () => {
  const times = Array.from({ length: 16 }, (_, i) => 30 + i * 0.123), base = { drops: 1600, times, streak: 0, wet: 1, noise: 255 };
  const [l0, noDrop, l3, l3Dry] = await renderRain([{ ...base }, { ...base, tier: [0, 1, 0] }, { ...base, tier: [0, 0, 0] }, { ...base, tier: [0, 0, 0], noise: 0 }]);
  assert.ok(noDrop.ground < l0.ground && noDrop.roof < l0.roof, `no droplets: fewer pixels ${JSON.stringify([l0, noDrop])}`);
  assert.ok(l3.ground === l3Dry.ground && l3.ground > 0, `L3: single small rings only, same as on dry ground ${JSON.stringify([l3, l3Dry])}`); // 12/25 遷移：水窪上的雙環只留三成處數（RAIN.splash.pool），L3 全是小單環、點數反而多一點
});

// ---- installRain（假 gl）：一次 draw call、原廠雨在跑／沒主角／格子還沒建好就不畫 ----
function fakeGl() {
  const calls = [], tex = [];
  const gl = new Proxy({ canvas: { width: 390, height: 844 } }, { get: (o, k) => (k in o ? o[k] : k === 'drawArrays' ? (m, f, n) => calls.push(['draw', m, f, n]) : k === 'texImage2D' ? (...a) => tex.push(a) : k === 'isEnabled' ? () => false
    : k === 'getUniformLocation' ? (p, n) => n : typeof k === 'string' && /^[A-Z0-9_]+$/.test(k) ? k : () => ({})) });
  return { gl, calls, tex };
}
void test('odin-gfx-rain install: 每幀一次 drawArrays（雨絲 6 頂點、落地水花一處 24）；換圖重建頭上最高面（分片、上傳 RG32F）；沒有計畫／沒主角不畫', () => {
  const { gl, calls, tex } = fakeGl(); let t = 0; const later = [];
  const Altitude = { width: 20, height: 40, getCellHeight: () => 0 };
  const r = installRain({ gl, glState: { blend: [1, 2, 3, 4], program: null, depthMask: true }, WebGL: { createShaderProgram: () => ({}) }, Altitude, noise: {}, now: () => t, later: f => later.push(f), budgetMs: 1e9 });
  const plan = PLAN;
  r.onMap(); r.onModels({ buffer: new Float32Array(quad(1, 1, 3, 3, 4)) });
  assert.equal(tex.length, 1, 'surface built and uploaded');
  assert.deepEqual(tex[0].slice(2, 8), ['RG32F', 20, 40, 0, 'RG', 'FLOAT']);
  assert.equal(r.diagnostics().surface.covered, 4);
  assert.equal(r.frame(plan), fewer(1000), 'first frame after the map loads: it is already raining'); const spots = r.diagnostics().spots; assert.ok(spots > 100 && spots <= 500, `splashes ${spots}`); assert.deepEqual(calls.at(-1), ['draw', 'TRIANGLES', 0, fewer(1000) * 6 + spots * 24]);
  t += 1000; assert.equal(r.frame({ ...plan, target: 0.2 }), fewer(rainDrops(0, 0.85)), 'then changes ramp (−0.15/s)');
  t += 3000; r.frame(plan); assert.equal(calls.length, 3, 'one draw call per frame');
  const n = calls.length;
  t += 16; assert.equal(r.frame(null), 0); assert.equal(r.frame({ ...plan, center: null }), 0); assert.equal(r.frame({ ...plan, tier: -1 }), 0);
  assert.equal(calls.length, n, 'no plan / no hero / level 4: no draw');
  r.onMap(); assert.equal(r.diagnostics().grid, null, 'map change drops the old surface'); assert.equal(r.amount(), 0);
  Altitude.width = 0; r.onModels(null); assert.deepEqual(tex.at(-1).slice(2, 5), ['RG32F', 1, 1], 'no terrain data yet: flat 1×1 ground'); assert.deepEqual(r.diagnostics().grid, [1, 1]);
});
void test('odin-gfx-rain install: 不會下雨的圖（沙漠、雪地、室內）不建落點圖——進圖不算、不上傳、不畫；換到會下雨的圖照建；哪些圖會下雨照天氣表', () => {
  const { gl, calls, tex } = fakeGl(), later = []; let map = 'moc_fild12', t = 0; const plan = PLAN;
  const r = installRain({ gl, glState: { blend: [1, 2, 3, 4], program: null, depthMask: true }, WebGL: { createShaderProgram: () => ({}) }, Altitude: { width: 20, height: 40, getCellHeight: () => 0 }, noise: {}, now: () => t, later: f => later.push(f), budgetMs: 1e9, needed: () => canRain(map) });
  for (map of ['moc_fild12', 'xmas_fild01', 'prt_in']) { r.onMap(); r.onModels({ buffer: new Float32Array(quad(1, 1, 3, 3, 4)) }); t += 16; r.frame({ ...plan, target: 0 }); assert.equal(r.surface(), null, map); assert.ok(!r.diagnostics().building); } assert.deepEqual([tex.length, later.length, calls.length], [0, 0, 0], 'nothing computed, uploaded or drawn'); t += 16; r.frame(plan); assert.equal(tex.length, 1, 'unless someone makes it rain there (forced weather)'); tex.length = 0;
  map = 'prt_fild08'; r.onMap(); r.onModels({ buffer: new Float32Array(quad(1, 1, 3, 3, 4)) }); assert.equal(tex.length, 1); assert.deepEqual(r.surface().grid, [20, 40]); assert.equal(r.frame(plan), fewer(1000), 'and it rains there');
  const wet = c => Object.keys(WEATHER_WEIGHTS[c]).some(k => WEATHER[k].rain > 0); assert.deepEqual(Object.keys(WEATHER_WEIGHTS).filter(c => !wet(c)).sort(), ['desert', 'indoor', 'polar', 'snow']); for (const m of ['moc_fild12', 'xmas_fild01', 'prt_in', 'prt_fild08', 'prontera', 'ein_fild08', 'g8l_hub']) assert.equal(canRain(m), wet(climateOf(m)), m);
  for (let k = 0; k < 400; k++) for (const m of ['moc_fild12', 'xmas_fild01']) assert.equal(weatherAt(m, SEGMENT.anchor + k * SEGMENT.every).rain, 0, `${m} ${k}: the schedule never rains there`);
});
void test('odin-gfx-rain install: 頭上最高面分片——每片在預算內讓出、換圖時舊的工作作廢', () => {
  const { gl, tex } = fakeGl(); let t = 0; const later = [];
  const Altitude = { width: 64, height: 64, getCellHeight: () => (t += 0.5, 0) }; // 每查一格「花」0.5 ms
  const r = installRain({ gl, glState: { blend: [], program: null, depthMask: true }, WebGL: { createShaderProgram: () => ({}) }, Altitude, noise: {}, now: () => t, later: f => later.push(f), budgetMs: 12 });
  r.onModels({ buffer: new Float32Array(0) });
  assert.equal(tex.length, 0, 'not done in one go'); assert.ok(later.length === 1 && r.diagnostics().building);
  r.onMap(); r.onModels(null); const stale = later.shift(); stale(); assert.equal(later.length, 1, 'stale job stops (only the new one queued)');
  while (later.length) later.shift()();
  assert.equal(tex.length, 1); const s = r.diagnostics().surface;
  assert.ok(s.slices >= 5 && s.maxSliceMs <= 12 + 0.5 * 64 * 16, `sliced: ${JSON.stringify(s)}`);
});

// ---- 雨聲（假 AudioContext） ----
function fakeAudio() {
  const made = [], log = { closed: 0, started: 0, stopped: 0, drops: 0, gains: [] };
  const node = extra => ({ connect() {}, disconnect() {}, frequency: { value: 0 }, Q: { value: 0 }, gain: { value: 0, setValueAtTime(v) { log.gains.push(['set', v]); }, setTargetAtTime(v) { log.gains.push(['to', v]); }, exponentialRampToValueAtTime() {} }, ...extra });
  class Ctx {
    constructor() { this.sampleRate = 8000; this.currentTime = 0; this.state = 'running'; this.destination = {}; made.push(this); }
    createBuffer(c, n) { const d = new Float32Array(n); return { getChannelData: () => d, length: n }; }
    createBufferSource() { return node({ start() { log.started++; }, stop() { log.stopped++; } }); }
    createBiquadFilter() { const f = node(); (this.filters ??= []).push(f); return f; }
    createGain() { return node(); }
    createOscillator() { const o = node({ start() {}, stop() { log.stopped++; } }); this.osc = o; return o; }
    close() { log.closed++; }
  }
  return { Ctx, made, log };
}
void test('odin-rain-audio: 照原廠雨聲接法（粉紅噪音循環＋2.8 kHz 峰值＋2.2 kHz 低通＋0.18 Hz LFO）；音量＝0.03 × 玩家音量 × 雨量；關音效或雨停就關掉', () => {
  const { Ctx, made, log } = fakeAudio(), sound = { play: true, volume: 0.5 };
  const a = createRainAudio({ sound, AudioCtx: Ctx, random: () => 0.75 });
  a.update(0, 0.016); assert.equal(made.length, 0, 'no rain: no audio');
  a.update(1, 0.016); assert.equal(made.length, 1); assert.ok(a.active());
  const ctx = made[0];
  assert.deepEqual(ctx.filters.slice(0, 2).map(f => [f.type, f.frequency.value]), [['peaking', 2800], ['lowpass', 2200]], 'RainWeather.js:549-558');
  assert.equal(ctx.osc.frequency.value, 0.18, 'wind LFO :562');
  assert.equal(RAIN_VOLUME, 0.03);
  assert.deepEqual(log.gains.filter(g => g[0] === 'to').at(-1), ['to', 0.03 * 0.5 * 1]);
  a.update(0.5, 0.016); assert.deepEqual(log.gains.filter(g => g[0] === 'to').at(-1), ['to', 0.03 * 0.5 * 0.5], 'volume follows the rain');
  const s0 = log.started; a.update(0.5, 1); assert.equal(log.started - s0, 2, 'drip sounds: 4 per second × rain');
  sound.play = false; a.update(1, 0.016); assert.ok(!a.active() && log.closed === 1, 'sound off: closed');
  sound.play = true; a.update(1, 0.016); assert.equal(made.length, 2);
  a.update(0, 0.016); assert.ok(!a.active() && log.closed === 2, 'rain stopped: closed');
  for (const bad of [undefined, null, Number.NaN, -1, '']) { a.update(bad, 0.016); assert.ok(!a.active(), `amount ${bad}`); }
  const none = createRainAudio({ sound, AudioCtx: undefined }); none.update(1, 0.016); assert.ok(!none.active(), 'no Web Audio: silent');
  const broken = createRainAudio({ sound, AudioCtx: class { constructor() { throw new Error('blocked'); } } }); broken.update(1, 0.016); assert.ok(!broken.active(), 'blocked AudioContext: silent');
  const noPref = createRainAudio({ AudioCtx: Ctx }); noPref.update(1, 0.016); assert.ok(!noPref.active(), 'no sound preference: silent');
});

// ==== R3：大雨加密／加亮、廣角水花加大、打雷閃電（照原廠 RainWeather.js） ====
void test('odin-gfx-rain R3: 大雨（雨量 ≥1.4，暴雨 1.6）雨絲加密 1.5 倍、亮 1.3 倍；雨（1）以下不變；1.2～1.4 平滑', () => {
  const bad = [undefined, null, Number.NaN, 0, '', false, 'toString', '__proto__', 'constructor', -1];
  for (const x of bad) { assert.equal(heavyRain(x), 0, `heavy ${String(x)}`); assert.ok(rainAlpha(Number(x) || 0) <= 1, `alpha ${String(x)}`); }
  const rows = [[0.5, 0], [1, 0], [1.2, 0], [1.25, 0.15625], [1.3, 0.5], [1.4, 1], [1.6, 1], [3, 1]]; // [雨量, 大雨程度]（工作單：雨量 ≥ 大雨門檻；WEATHER rain 1／storm 1.6）
  for (const [a, h] of rows) assert.ok(Math.abs(heavyRain(a) - h) < 1e-9, `heavy(${a}) = ${heavyRain(a)}`);
  for (let a = 1.2; a < 1.4; a += 0.01) assert.ok(heavyRain(a + 0.01) >= heavyRain(a) && heavyRain(a + 0.01) - heavyRain(a) < 0.1, `smooth at ${a}`);
  assert.equal(rainDrops(0, 1.6), Math.round(1600 * 1.5), 'storm at L0: 1.5 × the r2 count');
  for (const t of [0, 1, 2, 3]) { assert.equal(rainDrops(t, 1.6), Math.round(RAIN_TIERS[t].drops * 1.5), `tier ${t} storm`); assert.equal(rainDrops(t, 1), Math.min(RAIN_TIERS[t].drops, Math.round(RAIN_TIERS[t].drops / 1.6)), `tier ${t} rain unchanged`); }
  assert.ok(Math.abs(rainAlpha(1.6) - 1.3) < 1e-9 && rainAlpha(1) === 1 && Math.abs(rainAlpha(0.5) - 0.775 * (1 - 0.2 * (1 - 7 / 27))) < 1e-9, 'brighter only when heavy'); // R4 遷移：0.5 落在毛毛雨過渡（drizzleLite(0.5)＝1−(1/3)²(3−2/3)＝20/27），再淡 ×(1−0.2×20/27)
  assert.deepEqual({ ...RAIN.heavy }, { from: 1.2, to: 1.4, drops: 1.5, bright: 1.3 });
});

void test('odin-gfx-rain R3: 水花環廣角加大——Legacy 鏡頭 zoom 125（預設）＝1、325（最遠）＝1.5，中間線性；缺值當近鏡頭', () => {
  const rows = [[125, 1], [100, 1], [65, 1], [225, 1.25], [325, 1.5], [3000, 1.5], [undefined, 1], [null, 1], [Number.NaN, 1], [0, 1], ['', 1], [false, 1], ['toString', 1], ['__proto__', 1], ['constructor', 1]];
  for (const [z, w] of rows) assert.ok(Math.abs(ringScale(z) - w) < 1e-9, `zoom ${String(z)}: ${ringScale(z)}`);
  assert.match(RAIN_VS, /, r2\) \* \(1\.0 \+ uTier\.z\)/, 'ring radius × (1 + extra)');
});

void test('odin-gfx-rain R3 著色器: 廣角（額外放大 0.5）水花環明顯變大；近鏡頭（0）同 r2', { timeout: 120000 }, async () => {
  const times = Array.from({ length: 16 }, (_, i) => 20 + i * 0.111), base = { drops: 1600, times, streak: 0, tier: [0, 0, 0] };
  const [near, wide] = await renderRain([base, { ...base, tier: [0, 0, 0.5] }]);
  assert.ok(wide.ground > near.ground * 1.5 && wide.roof > near.roof * 1.3, `rings ×1.5 radius ${JSON.stringify([near, wide])}`);
  assert.equal(wide.under, 0, 'still nothing under the roof');
});

void test('odin-gfx-thunder: 閃光照原廠 :858-903——單閃 40 ms 亮到 0.6、350 ms 退；連閃先 0.45 在 80 ms 退、停到 160 ms 再單閃一次；閃完 null', () => {
  const single = [[0, 0], [20, 0.3], [40, 0.6], [215, 0.3], [389.9, 0.6 * (1 - 349.9 / 350)], [390, null], [1000, null]];
  for (const [e, a] of single) { const v = flashAlpha(e, false); assert.ok(a === null ? v === null : Math.abs(v - a) < 1e-9, `single ${e}: ${v}`); }
  const double = [[0, 0.45], [40, 0.225], [80, 0], [159, 0], [160, 0], [180, 0.3], [200, 0.6], [375, 0.3], [549.9, 0.6 * (1 - 349.9 / 350)], [550, null]];
  for (const [e, a] of double) { const v = flashAlpha(e, true); assert.ok(a === null ? v === null : Math.abs(v - a) < 1e-9, `double ${e}: ${v}`); }
  for (const e of [-1, undefined, null, Number.NaN, '', 'toString', '__proto__', 'constructor']) assert.equal(flashAlpha(e, false), e === null || e === '' ? 0 : null, `elapsed ${String(e)}`);
  const bolt = [[0, 1], [60, 1], [100, 0.5], [139, 1 / 80], [140, 0], [200, 0], [279, 0], [500, 0], [-1, 0], [undefined, 0], [Number.NaN, 0]];
  for (const [e, a] of bolt) assert.ok(Math.abs(boltAlpha(e) - a) < 1e-9, `bolt ${e}: ${boltAlpha(e)}`);
  assert.deepEqual([...THUNDER.interval, ...THUNDER.dist, THUNDER.double, THUNDER.fadeIn, THUNDER.fadeOut, THUNDER.peak, THUNDER.effectId, THUNDER.effectMs, THUNDER.bolt.lift], [6000, 25000, 15, 55, 0.4, 40, 350, 0.6, 30, 60, 8]);
  assert.deepEqual(THUNDER.bolt.size.map(x => +x.toFixed(4)), [0.5143, 1.0286], 'SpriteRenderer size 18×36 / 175 × xSize 5');
});

const lcg = (seed = 7) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
void test('odin-gfx-thunder 排程: 下雨就打——開雨 6～25 秒後第一次、之後每次間隔 6～25 秒、落點 15～55 格、四成連閃；雨停清掉、再下雨重新等', () => {
  const c = createThunderClock(lcg(11)), strikes = [];
  let t = 0;
  for (; t < 2 * 3600e3; t += 16) { const s = c.update(t, true); if (s) strikes.push(s); }
  assert.ok(strikes[0].at >= 6000 && strikes[0].at <= 25016, `first strike ${strikes[0].at}`);
  const gaps = strikes.slice(1).map((s, i) => s.at - strikes[i].at);
  assert.ok(gaps.every(g => g >= 6000 && g <= 25000 + 550 + 16), `gaps ${Math.min(...gaps)}..${Math.max(...gaps)}`);
  assert.ok(strikes.length > 7200e3 / 16500 * 0.85 && strikes.length < 7200e3 / 15500 * 1.15, `about one per 15.5 s: ${strikes.length}`);
  assert.ok(strikes.every(s => s.dist >= 15 && s.dist <= 55 && s.angle >= 0 && s.angle < 2 * Math.PI));
  const dbl = strikes.filter(s => s.double).length / strikes.length; assert.ok(dbl > 0.33 && dbl < 0.47, `double flashes ${dbl}`);
  assert.equal(c.update(t, false), null); assert.equal(c.current(), null, 'rain stopped: flash cleared');
  let again = null; for (let u = t; !again; u += 16) again = c.update(u, true) && u; assert.ok(again - t >= 6000, `rain again: waits ${again - t} ms`);
  const d = createThunderClock(lcg(3)); d.update(0, true); d.force(100); assert.ok(d.update(100, true), 'forced'); assert.equal(d.update(116, true), null, 'no second strike while flashing'); d.force(120); assert.equal(d.update(130, true), null, 'forced during a flash: waits for it to end (Legacy !isFlashing, :832)'); assert.ok(d.update(700, true), 'then strikes');
  let draws = 0; const counted = lcg(5), off = createThunderClock(() => (draws++, counted()));
  for (let u = 0; u < 60e3; u += 16) assert.equal(off.update(u, false), null, 'no rain: no thunder');
  assert.equal(draws, 0, 'no rain: no work at all (no random draws)');
  const e = createThunderClock(lcg(13)); e.update(0, true); e.force(10); assert.ok(e.update(10, true)); assert.ok(e.current(), 'flashing');
  assert.equal(e.update(26, false), null); assert.equal(e.current(), null, 'rain stops mid-flash: flash gone');
  for (let u = 26; u < 120e3; u += 16) e.update(u, false);
  let back = null; for (let u = 120e3; !back; u += 16) back = e.update(u, true) && u; assert.ok(back - 120e3 >= 6000, `after a long dry spell it waits 6～25 s again: ${back - 120e3}`);
});

function thunderRig({ tier = 0, hero = [100, 100, 0] } = {}) {
  const calls = [], spam = [], made = { tex: 0, canvas: 0, prog: 0 }; let t = 0;
  const rec = k => (...a) => calls.push([k, ...a]);
  const gl = new Proxy({}, { get: (o, k) => (['drawArrays', 'enable', 'disable', 'blendFuncSeparate', 'useProgram', 'uniform4f', 'uniform3f', 'depthMask'].includes(k) ? rec(k === 'drawArrays' ? 'draw' : k)
    : k === 'createTexture' ? () => (made.tex++, {}) : k === 'isEnabled' ? () => true : k === 'getUniformLocation' ? (p, n) => n : /^[A-Z0-9_]+$/.test(String(k)) ? k : () => ({})) });
  const canvas = () => (made.canvas++, { width: 256, height: 512, getContext: () => new Proxy({}, { get: () => () => {} }) });
  const th = installThunder({ gl, glState: { blend: [1, 2, 3, 4], program: 'prev', depthMask: true }, WebGL: { createShaderProgram: () => (made.prog++, {}) }, Altitude: { getCellHeight: (x, y) => x + y }, EffectManager: { spam: p => spam.push(p) }, makeCanvas: canvas, random: lcg(9), now: () => t });
  const frame = (on = true, ms = 16, view = new Float32Array(16)) => { t += ms; return th.frame({ tier: on ? tier : -1, hero, view, proj: view, tick: t }); };
  return { th, calls, spam, made, frame, at: () => t };
}
void test('odin-gfx-thunder install: 打雷＝EffectManager.spam 雷暴特效 30（落點地面高度、60 ms）＋全畫面閃光＋閃電看板；貼圖整局只產生一次；L3 不打', () => {
  const r = thunderRig(); let start = null, strikes = 0, frames = 0; assert.equal(r.made.prog, 1, 'FPS-1：裝的時候（logo 期間）就編好，不等第一次打雷');
  for (let i = 0; i < 225000; i++) {
    const n = r.calls.length, x = r.frame(), c = r.calls.slice(n), draws = c.filter(k => k[0] === 'draw');
    if (x.strike) { start = r.at(); strikes++; }
    const bolt = start === null ? 0 : boltAlpha(r.at() - start), want = (x.flash > 0 ? 1 : 0) + (bolt > 0 ? 1 : 0);
    assert.equal(draws.length, want, `frame ${i}: flash ${x.flash} bolt ${bolt}`);
    if (!draws.length) continue;
    frames++;
    assert.ok(draws.every(d => d[1] === 'TRIANGLES' && d[2] === 0 && d[3] === 6));
    const u4 = c.filter(k => k[0] === 'uniform4f' && k[1] === 'uColor');
    if (x.flash > 0) assert.deepEqual(u4[0].slice(2), [...THUNDER.flash, x.flash], 'flash colour × alpha (:906-911)');
    if (bolt > 0) { assert.deepEqual(u4.at(-1).slice(2), [...THUNDER.bolt.color, bolt]); const p = r.spam.at(-1).position; assert.deepEqual(c.find(k => k[0] === 'uniform3f' && k[1] === 'uAt').slice(2), [p[0] + 0.5, -(p[2] + 8), p[1] + 0.5], 'bolt 8 above the strike (:953)'); }
    const tail = c.slice(c.findLastIndex(k => k[0] === 'draw') + 1);
    assert.deepEqual(tail.find(k => k[0] === 'blendFuncSeparate').slice(1), [1, 2, 3, 4], 'blend restored'); assert.deepEqual(tail.find(k => k[0] === 'useProgram').slice(1), ['prev']);
    assert.deepEqual(tail.find(k => k[0] === 'depthMask').slice(1), [true]); assert.ok(tail.some(k => k[0] === 'enable' && k[1] === 'DEPTH_TEST'), 'depth test back on');
  }
  assert.ok(strikes > 180 && frames > strikes * 20, `strikes in an hour (16 ms frames): ${strikes}, frames drawn ${frames}`);
  assert.equal(r.spam.length, strikes, 'one thunderstorm effect per strike');
  for (const p of r.spam) {
    const d = Math.hypot(p.position[0] - 100, p.position[1] - 100);
    assert.ok(d >= 15 - 1e-9 && d <= 55 + 1e-9, `15～55 cells from the hero: ${d}`);
    assert.equal(p.position[2], p.position[0] + p.position[1], 'height = Altitude.getCellHeight at the strike');
    assert.equal(p.effectId, 30); assert.equal(p.duration, 60); assert.equal(typeof p.startTick, 'number');
  }
  assert.equal(r.made.tex, 1, 'bolt texture made once'); assert.equal(r.made.canvas, 1, 'bolt drawn once'); assert.equal(r.made.prog, 1, 'compiled once');
  const l3 = thunderRig({ tier: 3 }); for (let i = 0; i < 3600; i++) l3.frame(); assert.equal(l3.spam.length, 0, 'L3: no thunder'); assert.equal(l3.made.tex, 0);
  const l2 = thunderRig({ tier: 2 }); l2.frame(); l2.th.force(); assert.ok(l2.frame().strike, 'L2 still thunders');
  const off = thunderRig(); for (let i = 0; i < 3600; i++) off.frame(false); assert.equal(off.spam.length, 0, 'not raining (tier −1): no thunder');
  const lost = thunderRig({ hero: null }); lost.frame(); lost.th.force(); assert.equal(lost.frame().strike, null, 'no hero: no thunder');
  const f = thunderRig(); f.frame(); f.th.force(); assert.ok(f.frame().strike, 'forceThunder: next frame');
  const n = f.calls.length; f.frame(true, 16, null); assert.equal(f.calls.slice(n).filter(k => k[0] === 'draw').length, 0, 'no camera yet: nothing drawn');
  const peak = []; for (let i = 0; i < 40; i++) peak.push(f.frame().flash); assert.ok(Math.max(...peak) <= 0.6 + 1e-9 && Math.max(...peak) > 0.5, `flash peak ${Math.max(...peak)}`);
});

void test('odin-gfx-thunder 貼圖: 照原廠 :262-294 中點位移——白線 3.5 寬、藍光暈 18、從上中 (128,10) 往下到 500 列', () => {
  const ops = [], set = {};
  const ctx = new Proxy({}, { get: (o, k) => (k in set ? set[k] : (...a) => ops.push([k, ...a])), set: (o, k, v) => { set[k] = v; return true; } });
  drawBolt({ width: 256, height: 512, getContext: () => ctx }, lcg(2));
  const moves = ops.filter(o => o[0] === 'moveTo'), lines = ops.filter(o => o[0] === 'lineTo');
  assert.deepEqual(moves[0].slice(1), [128, 10]); assert.equal(lines.at(-1)[2], 500);
  assert.ok(Math.abs(lines.at(-1)[1] - 128) <= 20, 'ends within ±20 of the centre');
  assert.ok(moves.length > 32 && ops.filter(o => o[0] === 'stroke').length === moves.length, `${moves.length} segments`);
  assert.deepEqual([set.strokeStyle, set.lineWidth, set.shadowColor, set.shadowBlur], ['#ffffff', 3.5, '#80bfff', 18]);
});

void test('odin-rain-audio 雷聲: 照原廠 :641-689——延遲 距離×35 ms（50～4000）、低通 350−3×距離（≥80）、音量 0.9×max(0.15, 1−距離/70)×玩家音量；排在音訊時間軸上', () => {
  const rows = [[0, 50, 350, 0.9], [1, 50, 347, 0.9 * (69 / 70)], [15, 525, 305, 0.9 * (55 / 70)], [55, 1925, 185, 0.9 * (15 / 70)], [100, 3500, 80, 0.135], [200, 4000, 80, 0.135],
    [undefined, 50, 350, 0.9], [null, 50, 350, 0.9], [Number.NaN, 50, 350, 0.9], ['', 50, 350, 0.9], [-5, 50, 350, 0.9], ['toString', 50, 350, 0.9]];
  for (const [d, ms, hz, g] of rows) { const s = thunderSound(d); assert.ok(s.delayMs === ms && s.lowpass === hz && Math.abs(s.gain - g) < 1e-9, `${String(d)}: ${JSON.stringify(s)}`); }
  const { Ctx, made, log } = fakeAudio(), sound = { play: true, volume: 0.5 };
  const a = createRainAudio({ sound, AudioCtx: Ctx, random: () => 0.75 });
  assert.equal(a.thunder(30), false, 'no rain sound running: silent (Legacy needs its audioCtx too, :645)');
  a.update(1, 0.016); const ctx = made[0]; ctx.currentTime = 10;
  const starts = []; const src0 = ctx.createBufferSource; ctx.createBufferSource = () => { const n = src0.call(ctx); n.start = at => starts.push(at); return n; };
  log.gains.length = 0; const ramps = []; const g0 = ctx.createGain; ctx.createGain = () => { const g = g0.call(ctx); g.gain.exponentialRampToValueAtTime = (v, at) => ramps.push([v, at]); return g; };
  assert.equal(a.thunder(30), true);
  assert.deepEqual(ramps.at(-1).map(v => +v.toFixed(6)), [0.0025, 13.55], 'fades to 0.005 × volume over 2.5 s (:684)');
  assert.ok(Math.abs(starts[0] - (10 + 1.05)) < 1e-9, `starts after 30 × 35 ms: ${starts[0]}`);
  assert.equal(ctx.filters.at(-1).type, 'lowpass'); assert.equal(ctx.filters.at(-1).frequency.value, 260);
  assert.ok(Math.abs(log.gains.at(-1)[1] - 0.9 * (40 / 70) * 0.5) < 1e-9, `volume ${log.gains.at(-1)[1]}`);
  const made0 = ctx.createBuffer; let buffers = 0; ctx.createBuffer = (...x) => { buffers++; return made0.call(ctx, ...x); };
  assert.ok(a.thunder(50) && a.thunder(10)); assert.equal(buffers, 0, 'rumble noise made once per AudioContext, reused (Legacy remade it each strike)');
  a.update(0, 0.016); a.update(1, 0.016); const ctx2 = made.at(-1); let b2 = 0; const m2 = ctx2.createBuffer; ctx2.createBuffer = (...x) => { b2++; return m2.call(ctx2, ...x); };
  assert.ok(a.thunder(30)); assert.equal(b2, 0, 'new AudioContext after the rain stopped: the same noise again (g211-fps-covered; samples: test-g211-rain-noise)');
  sound.play = false; assert.equal(a.thunder(30), false, 'sound off');
});

void test('odin-gfx-thunder 著色器: 全畫面閃光＝原廠顏色×強度蓋滿；閃電看板只在落點那一塊、畫布第 0 列（閃電起點）朝上', { timeout: 120000 }, async () => {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage();
    const r = await page.evaluate(({ vs, fs }) => {
      const S = 64, cv = document.createElement('canvas'); cv.width = S; cv.height = S;
      const gl = cv.getContext('webgl2', { premultipliedAlpha: true });
      const sh = (type, s) => { const x = gl.createShader(type); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
      const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p); gl.useProgram(p); gl.bindVertexArray(gl.createVertexArray());
      const U = n => gl.getUniformLocation(p, n), read = () => { const px = new Uint8Array(S * S * 4); gl.readPixels(0, 0, S, S, gl.RGBA, gl.UNSIGNED_BYTE, px); return px; };
      gl.viewport(0, 0, S, S); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE); gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT); gl.uniform1i(U('uMode'), 0); gl.uniform4f(U('uColor'), 0.85, 0.92, 1.0, 0.6); gl.drawArrays(gl.TRIANGLES, 0, 6);
      const f = read(), corners = [0, S - 1, S * (S - 1), S * S - 1].map(i => [f[i * 4], f[i * 4 + 1], f[i * 4 + 2]]);
      const tex = gl.createTexture(); gl.activeTexture(gl.TEXTURE12); gl.bindTexture(gl.TEXTURE_2D, tex); // 2×2：第 0 列不透明白、第 1 列透明
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 2, 2, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255, 255, 255, 255, 255, 0, 0, 0, 0, 0, 0, 0, 0]));
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      const I = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
      gl.clear(gl.COLOR_BUFFER_BIT); gl.uniform1i(U('uMode'), 1); gl.uniform1i(U('uTex'), 12); gl.uniformMatrix4fv(U('uMV'), false, I); gl.uniformMatrix4fv(U('uP'), false, I);
      gl.uniform3f(U('uAt'), 0, 0, 0); gl.uniform2f(U('uSize'), 1, 1); gl.uniform4f(U('uColor'), 0.9, 0.95, 1.0, 1); gl.drawArrays(gl.TRIANGLES, 0, 6);
      const b = read(), lit = (x, y) => b[(y * S + x) * 4] > 100; // readPixels 第 0 列在畫面底
      return { corners, top: lit(32, 40), bottom: lit(32, 24), outside: [lit(4, 32), lit(60, 32), lit(32, 4), lit(32, 60)] };
    }, { vs: THUNDER_VS, fs: THUNDER_FS });
    for (const c of r.corners) assert.deepEqual(c.map(v => Math.abs(v - Math.round(255 * 0.6 * [0.85, 0.92, 1][c.indexOf(v)])) <= 2), [true, true, true], `flash covers the screen ${JSON.stringify(r.corners)}`);
    assert.ok(r.top && !r.bottom, `canvas row 0 at the top of the billboard ${JSON.stringify(r)}`);
    assert.deepEqual(r.outside, [false, false, false, false], 'bolt only on its billboard');
  } finally { await browser.close(); }
});

void test('odin-gfx-rain R3 install: 雨絲亮度倍率（uT.w＝rainAlpha）與水花環額外放大（uTier.z＝ringScale−1）照雨量、鏡頭距離送進著色器', () => {
  const u4 = []; let t = 0;
  const gl = new Proxy({ canvas: { width: 390, height: 844 } }, { get: (o, k) => (k in o ? o[k] : k === 'uniform4f' || k === 'uniform3f' ? (l, ...v) => u4.push([l, ...v]) : k === 'isEnabled' ? () => false : k === 'getUniformLocation' ? (p, n) => n : /^[A-Z0-9_]+$/.test(String(k)) ? k : () => ({})) });
  const r = installRain({ gl, glState: { blend: [1, 2, 3, 4], program: null, depthMask: true }, WebGL: { createShaderProgram: () => ({}) }, Altitude: { width: 4, height: 4, getCellHeight: () => 0 }, noise: {}, now: () => t, later: f => f(), budgetMs: 1e9 });
  const last = name => u4.filter(x => x[0] === name).at(-1).slice(1);
  for (const [target, zoom, alpha, extra] of [[1.6, 125, 1.3, 0], [1, 325, 1, 0.5], [0.5, 225, 0.775 * (1 - 0.2 * 20 / 27), 0.25], [1.6, undefined, 1.3, 0]]) {
    r.onMap(); t += 16; r.frame({ ...PLAN, ...camera({ eye: [5, 48, -35] }), target, zoom });
    assert.ok(Math.abs(last('uT')[3] - alpha) < 1e-9, `rain ${target}: streak alpha ×${last('uT')[3]}`);
    assert.ok(Math.abs(last('uTier')[2] - extra) < 1e-9, `zoom ${zoom}: ring extra ${last('uTier')[2]}`);
    assert.equal(r.diagnostics().ring, +(1 + extra).toFixed(2));
  }
  r.onMap(); t += 16; r.frame({ ...PLAN, target: 1.6 }); assert.ok(Math.abs(last('uT')[3] - 1.3 * 1.306) < 1e-9, `landscape: streaks half as thick, three tenths brighter ${last('uT')[3]}`);
});

// ==== R4：雨量三級（毛毛雨／中雨／暴雨）、陣雨漂移、水窪水位、雨天煙囪煙 ====
// 規則一句話：雨量決定雨的樣子與後果——毛毛雨（0.35）細短淡、小環少、不起水窪、不打雷；中雨、暴雨照 R3；同一場雨內雨量在該級 ±25% 慢慢漂；
// 水窪水位隨下雨時間漲、雨停 15 分鐘退；煙囪煙依畫出來的雨量壓淡壓低、往旁邊散，雨夜再壓暗；雨停全部漸變回原樣。
void test('odin-gfx-sky R4: 天氣表多一級毛毛雨（雨量 0.35、霧輕）；temperate drizzle 8／rain 7／storm 3、tropic 同比例 18／15／8，其餘不變；三級都會出現', () => {
  assert.deepEqual({ ...WEATHER.drizzle }, { cloud: 0.82, sunDim: 0.6, rain: 0.35, snow: 0, sand: 0, fog: 0.07, petal: 0, leaf: 0, mist: 0, smog: 0, wind: 0.4 }); // R41 整合：天氣補齊的 W() 每種天氣多 petal／leaf／mist／smog（毛毛雨都是 0）
  assert.equal(WEATHER.rain.rain, 1); assert.equal(WEATHER.storm.rain, 1.6); // 中雨、暴雨不變
  assert.ok(WEATHER.drizzle.fog < WEATHER.rain.fog && WEATHER.drizzle.fog > 0, 'drizzle fog is light');
  assert.deepEqual({ ...WEATHER_WEIGHTS.temperate }, { clear: 58, cloudy: 22, drizzle: 8, rain: 7, fog: 7, storm: 3 });
  assert.deepEqual({ ...WEATHER_WEIGHTS.tropic }, { clear: 44, cloudy: 22, drizzle: 18, rain: 15, storm: 8, fog: 4 });
  for (const c of ['desert', 'snow', 'indoor']) assert.equal(WEATHER_WEIGHTS[c].drizzle, undefined, `${c}: no drizzle`);
  const count = {}, k0 = segmentAt(Date.parse('2026-12-01T00:00:00+08:00'));
  for (let k = k0; k < k0 + 4000; k++) { const w = weatherOfSegment('prontera', k); count[w] = (count[w] ?? 0) + 1; }
  assert.ok(count.drizzle > count.rain && count.rain > count.storm && count.storm > 0, `drizzle > rain > storm ${JSON.stringify(count)}`);
});

void test('odin-gfx-sky R4: 地面濕依雨量（毛毛雨六成）；水窪水位——毛毛雨 0、下雨越久越高（暴雨較快）、雨停 15 分鐘退完；室內 0；強制天氣＝滿水位', () => {
  const rowsWet = [[0, 0], [0.35, 0.35 / 0.6], [0.6, 1], [1, 1], [1.6, 1]];
  for (const [r, w] of rowsWet) assert.ok(Math.abs(wetOf(r) - w) < 1e-9, `wetOf(${r})`);
  const rowsPool = [ // [雨量, 經過 ms, 水位]（PUDDLE：none 0.5、full 1、fillMs 8 分；smooth01）
    [0.35, 60 * 60e3, 0], [0.5, 60 * 60e3, 0], [0.75, Infinity, 0.5], [1, 0, 0], [1, -5, 0], [1, 4 * 60e3, 0.5], [1, 8 * 60e3, 1], [1.6, 2.5 * 60e3, 0.5], [1.6, 5 * 60e3, 1], [1, 2 * 60e3, 0.15625], [1, 6 * 60e3, 0.84375], // 平滑：1/4 處 0.25²×2.5
    [undefined, 1e9, 0], [Number.NaN, 1e9, 0], [1, Number.NaN, 0],
  ];
  for (const [r, e, p] of rowsPool) assert.ok(Math.abs(pool(r, e) - p) < 1e-9, `pool(${r}, ${e}) = ${pool(r, e)}`);
  for (let e = 0; e < 8 * 60e3; e += 30e3) assert.ok(pool(1, e + 30e3) >= pool(1, e) && pool(1.6, e) >= pool(1, e), `grows with time, storm faster (${e})`);
  // 普隆德拉實際排程：找一段中雨／暴雨接不下雨、一段毛毛雨
  const k0 = segmentAt(Date.parse('2026-12-10T00:00:00+08:00'));
  let wet = null, dz = null;
  for (let k = k0; k < k0 + 200 && !(wet && dz); k++) {
    const w = weatherOfSegment('prontera', k), nx = weatherOfSegment('prontera', k + 1);
    if (!wet && WEATHER[w].rain >= 1 && WEATHER[nx].rain === 0 && boundary(k + 1) - boundary(k) >= 8 * 60e3 / WEATHER[w].rain) wet = k;
    if (!dz && w === 'drizzle' && WEATHER[weatherOfSegment('prontera', k - 1)].rain === 0) dz = k;
  }
  assert.ok(wet !== null && dz !== null, 'found segments');
  const s = boundary(wet), e = boundary(wet + 1), at = ms => weatherAt('prontera', ms).puddle;
  assert.equal(at(s), 0, 'rain just started: no puddles yet');
  for (let t = s; t < e - 60e3; t += 60e3) assert.ok(at(t + 60e3) >= at(t), 'rising while it rains');
  assert.ok(Math.abs(at(e - 1) - 1) < 1e-6, 'full after 8 min of rain');
  for (let t = e; t < e + 15 * 60e3; t += 60e3) assert.ok(at(t + 60e3) <= at(t) + 1e-12, 'drying after the rain');
  assert.ok(at(e + 5 * 60e3) > 0.5 && at(e + 15 * 60e3) === 0, `slow dry: ${at(e + 5 * 60e3)} at +5 min, 0 at +15 min`);
  for (let t = boundary(dz); t < boundary(dz + 1); t += 60e3) { assert.equal(at(t), 0, 'drizzle: no puddles'); assert.ok(weatherAt('prontera', t).wet <= 0.35 / 0.6 + 1e-9, 'drizzle: ground ≤ 58% wet'); }
  assert.equal(weatherAt('prt_in', s).puddle, 0, 'indoor map: none');
  const ms = Date.parse('2026-12-09T13:00:00+08:00');
  assert.equal(environment('prt_in', ms, 'storm').weather.puddle, 0, 'indoor: none');
  assert.equal(environment('prontera', ms, 'storm').weather.puddle, 1); assert.equal(environment('prontera', ms, 'rain').weather.puddle, 1); assert.equal(environment('prontera', ms, 'drizzle').weather.puddle, 0);
  assert.equal(environment('prontera', ms, 'clear').weather.puddle, 0);
});

void test('odin-gfx-sky R4: 陣雨——雨量倍率在 0.75～1.25、每 30～90 秒換一次、同一張圖同一刻大家一樣、不同圖不同步', () => {
  const t0 = Date.parse('2026-12-10T15:00:00+08:00'), lens = []; let last = rainSwell('prontera', t0), from = t0, lo = 2, hi = 0;
  for (let t = t0; t < t0 + 3 * 3600e3; t += 500) {
    const v = rainSwell('prontera', t); lo = Math.min(lo, v); hi = Math.max(hi, v);
    assert.ok(v >= 0.75 && v <= 1.25, `range ${v}`); assert.equal(v, rainSwell('prontera', t), 'deterministic');
    if (v !== last) { if (from !== t0) lens.push((t - from) / 1000); from = t; last = v; }
  }
  assert.ok(lens.length > 100 && Math.min(...lens) >= 29.5 && Math.max(...lens) <= 90.5, `windows 30～90 s: ${Math.min(...lens)}～${Math.max(...lens)} (${lens.length})`);
  assert.ok(lo < 0.8 && hi > 1.2, `uses the ±25% range: ${lo}～${hi}`);
  let diff = 0; for (let t = t0; t < t0 + 3600e3; t += 60e3) if (rainSwell('payon', t) !== rainSwell('prontera', t)) diff++;
  assert.ok(diff > 50, 'maps swell independently');
  assert.deepEqual({ ...SWELL }, { every: 60e3, jitter: 15e3, range: 0.25 });
  // 漂移不跳：畫的雨量用 rampRain 走過去（中雨 0.75→1.25 要 2 秒；暴雨 1.2→2.0 約 3.2 秒）
  let a = 0.75; for (let i = 0; i < 60; i++) { const b = rampRain(a, 1.25, 1 / 60); assert.ok(b - a <= 0.25 / 60 + 1e-12); a = b; }
});

void test('odin-gfx-rain R4: 毛毛雨程度（0.35 以下全套、0.8 以上不套、中間平滑）；雨絲透明度再 ×0.8；中雨以上不變', () => {
  const rows = [[0, 1], [0.35, 1], [0.575, 0.5], [0.8, 0], [1, 0], [1.6, 0], [undefined, 1], [null, 1], [Number.NaN, 1], ['', 1], [false, 1], ['toString', 1]];
  for (const [a, v] of rows) assert.ok(Math.abs(drizzleLite(a) - v) < 1e-9, `lite(${String(a)}) = ${drizzleLite(a)}`);
  for (let a = 0.35; a < 0.8; a += 0.01) assert.ok(drizzleLite(a + 0.01) <= drizzleLite(a) && drizzleLite(a) - drizzleLite(a + 0.01) < 0.04, `smooth ${a}`);
  assert.ok(Math.abs(rainAlpha(0.35) - (0.55 + 0.45 * 0.35) * 0.8) < 1e-9, 'drizzle streaks: ×0.8');
  assert.equal(rainAlpha(1), 1); assert.ok(Math.abs(rainAlpha(1.6) - 1.3) < 1e-9);
  assert.deepEqual({ ...RAIN.lite }, { from: 0.35, to: 0.8, width: 0.75, length: 0.6, alpha: 0.8, rings: 0.5 });
  assert.equal(RAIN.thunderMin, 0.6);
  assert.ok(rainDrops(0, 0.35) < rainDrops(0, 1) / 2, 'fewer drops (and so fewer rings) in drizzle');
});

void test('odin-gfx-rain R4: 水窪遮罩——水位 0 沒有；水位漲，淹過的地面起伏越多（從零星小點長成約 17%）；JS 和 GLSL 同一個式子', () => {
  const rows = [[1, 0, 0], [1, -1, 0], [1, Number.NaN, 0], [1, undefined, 0], [1, 1, 1], [0.64, 1, 0], [0.76, 1, 1], [0.7, 1, 0.5], [1, 0.1, 0.4 * 0.216], [0.5, 1, 0], [0.7, 2, puddleMask(0.7, 1)], [0.72, 2, 20 / 27]]; // 水位 >1 當 1（0.72 在 0.64～0.76 的 2/3：smoothstep 20/27）；12/25 遷移：邊緣 0.03 → 0.12（約 1 格由淺到深，使用者：水窪像貼紙）
  for (const [n, p, v] of rows) assert.ok(Math.abs(puddleMask(n, p) - v) < 1e-9, `mask(${n}, ${p}) = ${puddleMask(n, p)}`);
  const T = puddleTable(), area = p => { let s = 0; for (const v of T) s += puddleMask(v / 255, p); return s / T.length; };
  const A = [0.02, 0.1, 0.25, 0.5, 0.75, 1].map(area);
  for (let i = 1; i < A.length; i++) assert.ok(A[i] > A[i - 1], `area grows with the water level ${A.map(x => x.toFixed(3)).join(",")}`);
  assert.ok(A[0] < 0.002 && A.at(-1) > 0.13 && A.at(-1) < 0.22, `few dots at first, ~17% when full ${A.map(x => x.toFixed(3)).join(",")}`);
  assert.equal(PUDDLE_GLSL, 'float g211Pud(float n, float pool) { if (pool <= 0.0) return 0.0; float th = 1.0000 + -0.3600 * min(1.0, pool); return smoothstep(th, th + 0.1200, n) * min(1.0, pool * 4.0); }');
  assert.deepEqual({ ...PUDDLE_LEVEL }, { dry: 1, full: 0.64, edge: 0.12 });
  assert.ok(RAIN_VS.includes(PUDDLE_GLSL) && RAIN_VS.includes(`land * ${PUDDLE_UV}, 0.0).g, uWet)`), 'rain splashes use the same puddle mask (G channel)');
});

void test('odin-gfx-rain R4 著色器: 毛毛雨（uLite 1）小環約少一半、沒有彈起水珠、雨絲短；水位低時起伏不夠高的地方沒有水窪雙環', { timeout: 120000 }, async () => {
  const times = Array.from({ length: 16 }, (_, i) => 20 + i * 0.111), base = { drops: 400, times, wet: 1, noise: 255 };
  const [full, lite, low, lowHigh] = await visibleParts([base, { ...base, lite: 1 }, { ...base, noise: 200, wet: 0.2 }, { ...base, noise: 255, wet: 0.2 }]);
  const ratio = lite[1] / full[1];
  assert.ok(ratio > 0.35 && ratio < 0.65, `rings about half: ${full} / ${lite}`);
  assert.ok(full[3] > 0 && lite[3] === 0 && lite[4] === 0, `no droplets in drizzle ${lite}`);
  assert.ok(low[2] === 0 && lowHigh[2] > 0, `water level 0.2: only the high bumps are puddles ${low} / ${lowHigh}`);
  const [streakFull, streakLite] = await renderRain([{ drops: 1600, times }, { drops: 1600, times, lite: 1 }]);
  // 俯視時雨絲朝下＝看成點，長度看不出來；強風把雨絲吹斜，長短才量得到（實測 ×0.69；只變細 ×0.83、只變短 ×0.80）
  const [windFull, windLite] = await renderRain([{ drops: 1600, times, wind: 40 }, { drops: 1600, times, wind: 40, lite: 1 }]);
  assert.ok(windLite.air < windFull.air * 0.75, `slanted by wind: drizzle streaks both thinner and shorter ${windFull.air} → ${windLite.air}`);
  assert.ok(streakLite.air < streakFull.air * 0.75, `drizzle streaks thinner (×0.75) and shorter (×0.6): area well under ×0.75 ${streakFull.air} → ${streakLite.air}`);
});

void test('odin-gfx-smoke R4: 雨量 → 煙的倍率（毛毛雨濃度 ×0.6、雨 ×0.35、暴雨 ×0.15；上升 ×0.6／0.5／0.4；橫向散開；雨夜壓暗）；沒下雨 null', () => {
  const rows = [ // [雨量, 夜, alpha, rise, spread, bright]
    [0, 0, null], [0.005, 1, null], [undefined, 1, null], [Number.NaN, 0, null], ['', 0, null], [false, 0, null], ['toString', 0, null],
    [0.35, 0, 0.6, 0.6, 1 + 0.8 * 0.4 / 0.6, 1], [1, 0, 0.35, 0.5, 1 + 0.8 * 0.5 / 0.6, 1], [1.6, 0, 0.15, 0.4, 1.8, 1], [2.5, 0, 0.15, 0.4, 1.8, 1],
    [0.175, 0, 0.8, 0.8, 1 + 0.8 * 0.2 / 0.6, 1], [1.3, 0, 0.25, 0.45, 1 + 0.8 * 0.55 / 0.6, 1],
    [1.6, 1, 0.15, 0.4, 1.8, 0.4], [1, 0.5, 0.35, 0.5, 1 + 0.8 * 0.5 / 0.6, 0.7], [0.175, 1, 0.8, 0.8, 1 + 0.8 * 0.2 / 0.6, 0.7], [1, 2, 0.35, 0.5, 1 + 0.8 * 0.5 / 0.6, 0.4], [1, -1, 0.35, 0.5, 1 + 0.8 * 0.5 / 0.6, 1], [1, Number.NaN, 0.35, 0.5, 1 + 0.8 * 0.5 / 0.6, 1],
  ];
  for (const [a, n, ...w] of rows) {
    const L = smokeLook(a, n);
    if (w[0] === null) { assert.equal(L, null, `rain ${String(a)}`); continue; }
    assert.deepEqual([L.alpha, L.rise, L.spread, L.bright].map(x => +x.toFixed(9)), w.map(x => +x.toFixed(9)), `rain ${a} night ${n}`);
  }
  assert.equal(smokeLook(1).bright, 1, 'night defaults to day');
});

// Legacy 真類別：ThreeDEffect＋EffectTable[44]（煙囪煙）載入要 DOM，給最小替身；SpriteRenderer.render 換成記錄這一筆的透明度、顏色、高度、橫向位置。
async function legacySmoke() {
  const keep = { document: globalThis.document, window: globalThis.window, localStorage: globalThis.localStorage };
  const el = () => ({ getContext: () => new Proxy({}, { get: () => () => ({ data: new Uint8Array(4), width: 1 }), set: () => true }), style: {}, appendChild() {}, addEventListener() {}, setAttribute() {}, classList: { add() {} } });
  Object.assign(globalThis, { document: { createElement: el, getElementById: () => null, addEventListener() {}, body: el(), head: el(), querySelector: () => null, documentElement: el() }, window: globalThis, localStorage: { getItem: () => null, setItem() {} } });
  const restore = () => { for (const [k, v] of Object.entries(keep)) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; } };
  try {
    const V = '../ops/ro-stack/dashboard/vendor/rbl/';
    const [T, E, SR] = await Promise.all(['Renderer/Effects/ThreeDEffect.js', 'DB/Effects/EffectTable.js', 'Renderer/SpriteRenderer.js'].map(f => import(V + f).then(m => m.default)));
    const got = []; SR.runWithDepth = (a, b, c, f) => f(); SR.render = () => got.push({ a: SR.color[3], r: SR.color[0], z: SR.position[2], x: SR.position[0] });
    const make = row => { const fx = new T(row, { position: [10, 10, 0], startTick: 0, endTick: 10000, duplicateID: 0 }, { ownerAID: 1 }); fx.textureList = []; fx.ownerEntity = { action: 0, direction: 0 }; // 不經 EntityManager（它會去載精靈檔）
      fx.spriteRessource = { frames: [{ texture: {}, width: 10, height: 10 }], rgba_index: 0, palette: null, old_rgba_index: 0 };
      fx.actRessource = { actions: [{ delay: 100, animations: [{ layers: [{ index: 0, spr_type: 0, scale: [100, 100], color: [1, 1, 1, 1], angle: 0, pos: [0, 0], is_mirror: false }], pos: [] }] }] }; return fx; };
    return { T, E, SR, got, make, restore };
  } catch (e) { restore(); throw e; }
}

void test('odin-gfx-smoke R4 對照 Legacy 真類別: 煙囪煙（EffectTable 44）畫的透明度×倍率、上升高度×倍率、橫向×倍率、雨夜變暗；畫完實例值還原；別的特效、沒下雨照原廠', async () => {
  const { T, E, SR, got, make, restore } = await legacySmoke(), gl = new Proxy({}, { get: (o, k) => (typeof k === 'string' && /^[A-Z_0-9]+$/.test(k) ? k : () => {}) });
  const sprite = E[44][0].spriteName, plain = make(E[44][0]); // EffectTable.js:1960-1965 EF_SMOKE 3D 精靈
  let look = null, s;
  try {
  for (const tick of [2500, 5000, 7000]) plain.render(gl, tick);
  const base = got.splice(0);
  assert.ok(Math.abs(base[0].a - 0.8) < 1e-6, 'Legacy smoke alphaMax 0.8 (SpriteRenderer.color is Float32)'); assert.ok(base[1].z > base[0].z, 'Legacy smoke rises');
  s = installSmoke({ ThreeDEffect: T, sprite, look: () => look });
    const fx = make(E[44][0]), other = make({ ...E[44][0], spriteName: 'other' });
    fx.posxEnd = other.posxEnd = plain.posxEnd; // 橫向終點原廠每個實例亂數（posxEndRand 3），對照時取同一個
    for (const tick of [2500, 5000, 7000]) fx.render(gl, tick);
    got.splice(0).forEach((g, i) => assert.deepEqual(g, base[i], 'no rain: exactly Legacy'));
    look = smokeLook(1.6, 1); // 暴雨、深夜
    const x0 = fx.posxEnd;
    for (const tick of [2500, 5000, 7000]) { fx.render(gl, tick); other.render(gl, tick); }
    const rows = got.splice(0);
    for (let i = 0; i < 3; i++) {
      const ours = rows[2 * i], leg = rows[2 * i + 1];
      assert.ok(Math.abs(ours.a - base[i].a * 0.15) < 1e-6, `alpha ×0.15 ${ours.a} vs ${base[i].a}`);
      assert.ok(Math.abs(ours.z - base[i].z * 0.4) < 1e-5, // SpriteRenderer.position 是 Float32（10 附近 1 ulp ≈ 1e-6，乘倍率後會放大）
         `rise ×0.4 ${ours.z} vs ${base[i].z}`);
      assert.ok(Math.abs((ours.x - 10) - (base[i].x - 10) * 1.8) < 1e-5, `sideways ×1.8 ${ours.x} vs ${base[i].x}`);
      assert.ok(Math.abs(ours.r - 0.4) < 1e-6, `rainy night: darker ${ours.r}`);
      assert.deepEqual(leg, base[i], 'other effects untouched');
    }
    assert.deepEqual([fx.alphaMax, fx.poszEnd, fx.red, fx.green, fx.blue], [plain.alphaMax, plain.poszEnd, 1, 1, 1], 'instance values restored after each draw');
    assert.equal(fx.posxEnd, x0, 'posxEnd restored');
    const draw = SR.render; SR.render = () => { throw new Error('gl lost'); };
    assert.throws(() => fx.render(gl, 5000), /gl lost/); SR.render = draw;
    assert.deepEqual([fx.alphaMax, fx.poszEnd, fx.posxEnd, fx.red], [plain.alphaMax, plain.poszEnd, x0, 1], 'restored even when the Legacy draw throws');
    assert.equal(s.diagnostics().on, true); assert.equal(s.diagnostics().drawn, 4); assert.deepEqual(s.diagnostics().look, { alpha: 0.15, rise: 0.4, spread: 1.8, bright: 0.4 });
  } finally { restore(); /* 包一層留在這支測試的 Legacy 類別上（本檔之後的測試不再用它） */ }
  assert.deepEqual(installSmoke({ ThreeDEffect: null, sprite: 'x', look: () => null }).diagnostics(), { on: false, drawn: 0 }, 'no Legacy class: nothing installed');
  assert.deepEqual(installSmoke({ ThreeDEffect: { prototype: { render() {} } }, sprite: '', look: () => null }).diagnostics(), { on: false, drawn: 0 }, 'no sprite name: nothing installed');
  // 接線（odin-gfx-stage.mjs 要瀏覽器載 Legacy 全套，這裡查原文）：傳的是 EF_SMOKE（EffectConst.js:56＝44）那一列的精靈名
  const dir = new URL('../ops/ro-stack/dashboard/', import.meta.url);
  assert.match(readFileSync(new URL('vendor/rbl/DB/Effects/EffectConst.js', dir), 'utf8'), /\bEF_SMOKE:\s*44,/);
  assert.match(readFileSync(new URL('odin-gfx-stage.mjs', dir), 'utf8'), /smokeSprite: EffectTable\[44\]\?\.\[0\]\?\.spriteName,/);
});

// ---- R41 整合（12/15）：以下從 test-g211-odin-gfx.mjs 原樣搬來（該檔合併後超過 800 行；同屬雨 R3／R4）----
void test('odin-gfx 雷 R3: 下雨時照原廠打雷（spam 雷暴特效 30、帶 Legacy tick、雷聲接上）；原廠 EF_RAIN 在跑、晴天、效能模式（L3）都不打', () => {
  let vendor = false; const spam = [], thunders = [];
  class Ctx { constructor() { this.sampleRate = 100; this.currentTime = 0; this.destination = {}; }
    createBuffer(c, n) { const d = new Float32Array(n); return { getChannelData: () => d }; } close() {}
    createBufferSource() { return this.node(); } createBiquadFilter() { return this.node(); } createGain() { return this.node(); } createOscillator() { return this.node(); }
    node() { return { connect() {}, disconnect() {}, start: at => { if (at > 0) thunders.push(at); }, stop() {}, frequency: {}, Q: {}, gain: { setValueAtTime() {}, setTargetAtTime() {}, exponentialRampToValueAtTime() {} } }; } }
  const EffectManager = { add() {}, render() {}, spam: p => spam.push(p) };
  const doc = globalThis.document; globalThis.document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => {} }) }) }; // 閃電貼圖的 2D 畫布
  try {
  const Camera = { getLatitude: () => 60, zoom: 325 }; // Legacy 鏡頭拉到最遠（廣角）
  const mk = (performanceMode = false) => { const r = rig({ performanceMode, io: { hero: () => ({ position: [50, 50, 0] }), vendorWeather: () => vendor, EffectManager, Camera, sound: { play: true, volume: 1 }, AudioCtx: Ctx } }); r.Ground.init(r.gl, {}); r.gfx.forceTime(Date.parse('2026-12-09T13:00:00+08:00')); return r; };
  const r = mk(), fx = (x = r) => { x.frame(); EffectManager.render(x.gl, null, null, null, 4242, false); };
  r.gfx.forceWeather('rain'); fx(); fx();
  assert.equal(r.gfx.diagnostics().rain.ring, 1.5, 'Camera.zoom 325 (wide): rings ×1.5'); Camera.zoom = 125; fx(); assert.equal(r.gfx.diagnostics().rain.ring, 1, 'default zoom: as r2');
  r.gfx.forceThunder(); fx();
  assert.equal(spam.length, 1, 'forced strike'); assert.equal(spam[0].effectId, 30); assert.equal(spam[0].startTick, 4242, 'Legacy tick from EffectManager.render args[4]');
  assert.equal(thunders.length, 1, 'thunder sound scheduled'); assert.equal(r.gfx.diagnostics().thunder.strikes, 1);
  for (let i = 0; i < 26 * 60; i++) fx(); assert.ok(spam.length >= 2, `rain keeps thundering every 6～25 s: ${spam.length}`);
  vendor = true; const n = spam.length; r.gfx.forceThunder(); for (let i = 0; i < 26 * 60; i++) fx(); assert.equal(spam.length, n, 'Legacy rain running: it thunders itself, ours does not');
  vendor = false; r.gfx.forceWeather('clear'); r.gfx.forceThunder(); for (let i = 0; i < 60; i++) fx(); assert.equal(spam.length, n, 'no rain: no thunder');
  const low = mk(true); low.gfx.forceWeather('storm'); fx(low); low.gfx.forceThunder(); for (let i = 0; i < 26 * 60; i++) fx(low); assert.equal(spam.length, n, 'L3 (performance mode): no thunder');
  } finally { globalThis.document = doc; }
});

// ---- 雨 R4：毛毛雨不打雷、陣雨漂移接到雨、水窪水位與眼睛位置送進地面、煙囪煙外包層接在畫出來的雨量上 ----
void test('odin-gfx 雨 R4: 毛毛雨不打雷（中雨、暴雨照原廠打）；雨量＝該級×陣雨倍率；水窪水位照天氣；地面拿到眼睛位置（modelView 反推）', () => {
  const spam = [], EffectManager = { add() {}, render() {}, spam: p => spam.push(p) };
  const doc = globalThis.document; globalThis.document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => {} }) }) };
  try {
    const ms = Date.parse('2026-12-09T13:00:00+08:00');
    const r = rig({ io: { hero: () => ({ position: [50, 50, 0] }), EffectManager } }); r.Ground.init(r.gl, {}); r.gfx.forceTime(ms);
    const fx = () => { r.frame(); EffectManager.render(r.gl, null, null, null, 1, false); };
    const sw = rainSwell(r.gfx.diagnostics().map, ms);
    r.gfx.forceWeather('drizzle'); fx(); fx();
    assert.ok(Math.abs(r.gfx.diagnostics().rain.amount - 0.35 * sw) < 1e-3, `drizzle amount 0.35 × swell ${r.gfx.diagnostics().rain.amount}`);
    assert.equal(r.gfx.diagnostics().puddle, 0, 'drizzle: no puddles'); assert.ok(r.gfx.diagnostics().rain.lite > 0.9, 'drizzle look');
    const u1 = n => r.u1f.filter(([k]) => k === n).at(-1)?.[1], pud = () => r.u4f.filter(([k]) => k === 'uG211Pud').at(-1)?.[1];
    assert.ok(u1('uLite') > 0.9 && u1('uWet') === 0 && pud()[0] === 0, `drizzle: rain shader gets lite ${u1('uLite')} and water level ${u1('uWet')}; ground level ${pud()}`);
    const rg = r.tex.find(a => a[2] === 'RG8'), T = puddleTable(); // 雜訊貼圖：R＝雲、G＝水窪起伏（雨和地面都讀 G）
    assert.ok(rg && T.every((v, i) => rg.at(-1)[2 * i + 1] === v), 'noise texture G channel = puddleTable');
    r.gfx.forceThunder(); for (let i = 0; i < 30 * 60; i++) fx(); assert.equal(spam.length, 0, 'drizzle: no thunder even when forced, none in 30 s');
    r.gfx.forceWeather('rain'); r.gfx.forceThunder(); fx(); assert.equal(spam.length, 1, 'rain: thunder (Legacy schedule)');
    for (let i = 0; i < 26 * 60; i++) fx(); assert.ok(spam.length >= 2, 'rain keeps thundering');
    r.gfx.forceWeather('storm'); const n = spam.length; r.gfx.forceThunder(); fx(); assert.equal(spam.length, n + 1, 'storm: thunder');
    assert.equal(r.gfx.diagnostics().puddle, 1, 'forced storm: full puddles'); assert.equal(r.gfx.diagnostics().rain.lite, 0);
    assert.ok(u1('uLite') === 0 && u1('uWet') === 1 && pud()[0] === 1, `storm: rain splashes and ground see full puddles ${u1('uLite')} ${u1('uWet')} ${pud()}`);
    r.gfx.forceLevel(LEVEL.LEGACY); fx(); assert.equal(pud()[0], 0, 'level 4 (sky off): ground gets no puddles');
    const mv = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3, 4, 5, 1]); r.u3f.length = 0;
    r.Ground.render(r.gl, mv, new Float32Array(16), null, null, { direction: [-0.5, -0.707, -0.5] });
    assert.deepEqual(r.u3f.filter(([k]) => k === 'uG211Eye').at(-1)[1], [-3, -4, -5], 'eye = −Rᵀt');
    const rot = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, 0, 2, 0, 0, 1]); r.u3f.length = 0; // 繞 y 轉 90°、平移 (2,0,0)
    r.Ground.render(r.gl, rot, new Float32Array(16), null, null, { direction: [-0.5, -0.707, -0.5] });
    const e = r.u3f.filter(([k]) => k === 'uG211Eye').at(-1)[1]; assert.deepEqual(e.map(v => Math.round(v * 1e6) / 1e6 + 0), [0, 0, 2], `rotated eye ${e}`);
  } finally { globalThis.document = doc; }
});

void test('odin-gfx 雨 R4: 煙囪煙外包層跟著畫出來的雨量（漸變）——下雨變淡、雨停慢慢回原廠；畫面增強關、原廠雨在跑、第 4 級都回原廠；別的特效不動', () => {
  const EM = () => ({ add() {}, render() {}, spam() {} }); // 雷會 spam（暴雨照原廠打雷）
  const emR = EM(), emN = EM();
  const doc = globalThis.document; globalThis.document = { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => {} }) }) }; // 閃電貼圖的 2D 畫布
  try {
  let vendor = false; const SPRITE = '\xb1\xbc\xb6\xd2\xbf\xac\xb1\xe2', seen = [];
  class ThreeDEffect { constructor(name) { Object.assign(this, { spriteName: name, alphaMax: 0.8, poszEnd: 20, posxEnd: 2, red: 1, green: 1, blue: 1 }); } render() { seen.push([this.spriteName, this.alphaMax, this.poszEnd, this.posxEnd, this.red]); } }
  const r = rig({ io: { hero: () => ({ position: [50, 50, 0] }), vendorWeather: () => vendor, ThreeDEffect, smokeSprite: SPRITE, EffectManager: emR } }); r.Ground.init(r.gl, {});
  const ms = Date.parse('2026-12-11T23:00:00+08:00'); r.gfx.forceTime(ms); // 12/16 天氣同步：種子改成氣候，換一個陣雨倍率和舊值相近的中午（舊 12/09 1.14；新 12/11 23:00＝遊戲正午 1.13）
  const smoke = new ThreeDEffect(SPRITE), other = new ThreeDEffect('fire'), fx = () => { r.frame(); emR.render(r.gl, null, null, null, 1, false); };
  const draw = () => { seen.length = 0; smoke.render(null, 0); other.render(null, 0); return seen.slice(); };
  r.gfx.forceWeather('clear'); fx(); assert.deepEqual(draw(), [[SPRITE, 0.8, 20, 2, 1], ['fire', 0.8, 20, 2, 1]], 'no rain: Legacy values');
  r.gfx.forceWeather('storm'); for (let i = 0; i < 60 * 8; i++) fx(); // 雨量照 rampRain 每秒 +0.25 漲上去
  const amt = r.gfx.diagnostics().rain.amount, L = smokeLook(amt, 0), [s, o] = draw();
  assert.ok(amt > 1.1, `storm amount ${amt}`);
  assert.deepEqual(s.map(v => (typeof v === 'number' ? +v.toFixed(6) : v)), [SPRITE, +(0.8 * L.alpha).toFixed(6), +(20 * L.rise).toFixed(6), +(2 * L.spread).toFixed(6), 1], 'storm at noon: thinner, lower, wider');
  assert.deepEqual(o, ['fire', 0.8, 20, 2, 1], 'other effects untouched');
  assert.deepEqual([smoke.alphaMax, smoke.poszEnd, smoke.posxEnd], [0.8, 20, 2], 'instance restored');
  r.gfx.forceWeather('clear'); fx(); const a1 = draw()[0][1]; for (let i = 0; i < 120; i++) fx(); const a2 = draw()[0][1];
  assert.ok(a1 < a2 && a2 < 0.8, `rain stops: smoke comes back gradually ${a1} → ${a2}`);
  for (let i = 0; i < 60 * 15; i++) fx(); assert.equal(draw()[0][1], 0.8, 'fully back after the rain ramps out');
  r.gfx.forceWeather('storm'); for (let i = 0; i < 60 * 8; i++) fx(); assert.ok(draw()[0][1] < 0.3, 'storm again');
  r.settings.enabled = false; fx(); assert.equal(draw()[0][1], 0.8, 'setting off: Legacy smoke');
  r.settings.enabled = true; vendor = true; for (let i = 0; i < 60 * 15; i++) fx(); assert.equal(draw()[0][1], 0.8, 'Legacy EF_RAIN running: Legacy smoke');
  vendor = false; for (let i = 0; i < 60; i++) fx(); r.gfx.forceLevel(LEVEL.LEGACY); for (let i = 0; i < 60 * 15; i++) fx(); assert.equal(draw()[0][1], 0.8, 'level 4: Legacy smoke');
  const night = rig({ io: { hero: () => ({ position: [50, 50, 0] }), ThreeDEffect, smokeSprite: SPRITE, EffectManager: emN } }); night.Ground.init(night.gl, {});
  night.gfx.forceTime(Date.parse('2026-12-09T22:00:00+08:00')); night.gfx.forceWeather('rain'); night.frame(); emN.render(night.gl, null, null, null, 1, false); night.frame();
  seen.length = 0; smoke.render(null, 0); assert.ok(seen[0][4] < 0.5, `rainy night: smoke darker, not glowing ${seen[0][4]}`);
  } finally { globalThis.document = doc; }
});

// 畫質平衡器（odin-balance.mjs，使用者 12/22）：雨只減滴數（不停雨，地面濕、水窪、雨聲不變）；點光源（火把、夜燈）只留最近的幾盞、最後一盞漸淡，地面、模型、角色一起，0 就一盞都不送；回到 1 和原來一樣
void test('odin-gfx 平衡器: 雨 ×幾成就畫幾成滴、雨量本身不動；點光源留最近幾盞、0 就沒有燈；回到 1 逐數字相同', () => {
  const knob = { rain: 1, lamps: 1 }, ent = { objecttype: 0, action: 0, ACTION: { IDLE: 0, DIE: 8, SIT: 2 }, position: [10, 20, 0], direction: 4 };
  const r = rig({ io: { hero: () => ent, amount: k => knob[k] ?? 1 } }); r.Ground.init(r.gl, {}); r.gfx.forceTime(Date.parse('2026-12-09T20:00:00+08:00')); r.gfx.forceWeather('rain'); r.advance(1500);
  const see = () => { r.frame(); r.EffectManager.render(r.gl, null, null, null, 0, false); const d = r.gfx.diagnostics(); return { drawn: d.rain.drawn, amount: d.rain.amount, puddle: d.puddle, lights: d.lights }; };
  see(); const full = see(); assert.ok(full.drawn > 300 && full.lights === 1);
  knob.rain = 0.5; const half = see(); assert.ok(Math.abs(half.drawn - full.drawn / 2) <= 1 + Math.abs(half.amount - full.amount) * 1000, `${half.drawn} of ${full.drawn}`); assert.deepEqual([half.puddle, half.lights], [full.puddle, 1]);
  const warm = () => r.gfx.diagnostics().lightList[0].slice(4).reduce((a, b) => a + b), lit = () => r.Ground.getShadowFactor(10, 20), bright = lit(), dark = 0.77; // 0.77：原廠明暗（rig）
  assert.ok(warm() > 0.3 && bright > dark + 0.1); const b = warm(); knob.lamps = 0.25; see(); assert.ok(Math.abs(warm() / b - 1) < 0.1, '最多留 3 盞：只有主角身上這一盞，不變暗（火把會閃，容許一成）'); knob.lamps = 0.2 / 12; see(); assert.ok(Math.abs(warm() / b - 0.2) < 0.1, '只剩 0.2 盞的份：最後一盞淡到兩成'); assert.ok(lit() < bright && lit() > dark, `淡：角色也暗下來 ${lit()} / ${bright}`); knob.lamps = 0; assert.equal(see().lights, 0); assert.ok(Math.abs(lit() - dark) < 1 / 128, '0：沒有燈，照原廠明暗（那一格低位多藏了色相，亮度差不到 1/128：odin-gfx-actor.mjs packTone）');
  knob.rain = knob.lamps = 1; const back = see(); assert.equal(back.lights, 1); assert.ok(Math.abs(back.drawn - full.drawn) <= 1 + Math.abs(back.amount - full.amount) * 1000 && warm() > 0.3);
});

void test('odin-gfx-glsl 雨 R4 水窪: 水位淹過起伏才是水；越斜看倒影越亮（Fresnel，真眼睛位置）；從上面看不是一灘黑影、也不是發亮的貼紙；外圈只泡濕變深', { timeout: 120000 }, async () => {
  const base = { mode: 5, a: 0.8, bake: [255, 255, 128], c: [0.5, 0.45, 0.4], wet: 1 }, high = [0, 255, 0], mid = [0, 200, 0];
  const night = { sun: [0.145, 0.139, 0.139], sky: [0.497, 0.56, 0.705], tint: [0.591, 0.653, 0.805] }, day = { sun: [0.327, 0.282, 0.222], sky: [0.553, 0.585, 0.656] }; // 普隆德拉 12/24 20:27 暴雨、12/22 19:09 下雨時真的送進著色器的數字
  const low = [60, -14, 0.5], flat = [60, -3, 0.5]; // 眼睛：看下去 13 度、3 度
  const cases = [
    { ...base, noise: high, pud: [0, 0, 0, 0] }, // 0 水位 0：沒有水窪（只有濕）
    { ...base, noise: mid, pud: [0.2, 0, 0, 0] }, // 1 水位 0.2、起伏 0.78：還淹不到
    { ...base, noise: high, pud: [0.2, 0, 0, 0] }, // 2 水位 0.2、起伏 1：高處先積水
    { ...base, noise: high, pud: [1, 0, 0, 0] }, // 3 滿水位、俯看
    { ...base, noise: high, pud: [1, 0, 0, 0], eye: flat }, // 4 滿水位、很斜地看
    { ...base, noise: high, pud: [1, 0, 0, 0], sky: [0.02, 0.03, 0.06] }, // 5 夜（天空光很暗）
    { ...base, noise: [0, 178, 0], pud: [1, 0, 0, 0] }, // 6 滿水位的邊（起伏 0.698：半深）
    { ...base, ...night, noise: high }, // 7 夜、濕地
    { ...base, ...night, noise: high, pud: [1, 0, 0, 0] }, // 8 夜、同一處積水（雲影最暗的時候）
    { ...base, noise: high, pud: [1, 0, 0, 0], eye: low }, // 9 滿水位、斜看 13 度
    { ...base, ...night, noise: [255, 255, 0], pud: [1, 0, 0, 0] }, // 10 夜、雲影最亮的時候
    { ...base, ...day, noise: high }, { ...base, ...day, noise: high, pud: [1, 0, 0, 0] }, { ...base, ...day, noise: [255, 255, 0], pud: [1, 0, 0, 0] }, // 11 雨天白天濕地、12 積水（雲影最暗）、13（最亮）
    { ...base, ...day, noise: [0, 178, 0], pud: [1, 0, 0, 0] }, // 14 雨天白天、水邊泡濕的一圈
    { ...base, ...day, noise: [0, 185, 0], pud: [1, 0, 0, 0] }, // 15 剛進水面（淺）
    { ...base, ...day, noise: [0, 156, 0], pud: [1, 0, 0, 0] }, // 16 水邊外面一點
  ];
  const out = await runShade(cases), Y = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2], same = (a, b) => a.every((v, k) => Math.abs(v - b[k]) <= 1 / 255);
  assert.ok(same(out[1], out[0]), `level 0.2 does not reach bump 0.78 ${out[1]} vs ${out[0]}`);
  assert.ok(!same(out[2], out[0]), `level 0.2 floods the highest bumps ${out[2]}`);
  assert.ok(out[3][2] / out[3][0] > out[0][2] / out[0][0] + 0.05, `puddle mirrors the (blue-grey) sky ${out[3]} vs ${out[0]}`);
  assert.ok(Y(out[4]) > Y(out[9]) + 0.05, `grazing view reflects more (Fresnel) ${out[4]} vs ${out[9]}`);
  // 斜看（14.5 度以內）照 12/25 第一次重做的算式，一個數都沒動（中控：「夜裡草原現在那樣就很好，不要動」）：地面 ×0.32＋倒影 (天色 ×0.7×0.9＋0.03)×(0.45＋0.7×斜度³) 壓頂
  for (const [i, eye] of [[4, flat], [9, low]]) { const fr = (1 + eye[1] / Math.hypot(59.5, eye[1])) ** 3, w = [0.38, 0.46, 0.6].map(x => (x * 0.63 + 0.03) * (0.45 + 0.7 * fr)), top = 1 + 0.3 * (w[0] + w[1] + w[2]); w.forEach((x, k) => assert.ok(Math.abs(out[i][k] - (out[0][k] * 0.32 + x / top)) <= 2 / 255, `slanted view unchanged ${out[i]}`)); }
  assert.ok(Y(out[5]) < Y(out[3]) - 0.05, `night sky: dim reflection ${out[5]} vs ${out[3]}`);
  // 12/25 使用者：「水窪很醜」（夜裡一塊發亮的淡藍貼紙、邊緣一刀切）。水面的圈改成只有雨打出來的雙環（odin-gfx-rain.mjs）：以前地面每個像素再算兩層小圈，占水窪一半以上的錢
  assert.ok(Y(out[6]) < Y(out[0]) - 0.02 && Y(out[6]) < Y(out[3]), `the rim is only soaked (darker than the wet ground and than the water) ${out[6]}`);
  // 中控 12/25：「俯看像一灘黑影或油漬」→ 從上面看，水面比旁邊的濕地稍亮、偏冷，雲影飄到最暗最亮都一樣；也不能回到發亮的貼紙（以前夜裡是旁邊的兩倍亮）。深色只留外圈，最多暗一成七（上一版整片暗、最暗三成五）
  for (const [n, wet, ...water] of [['night', 7, 8, 10], ['day', 11, 12, 13]]) for (const i of water) { const r = Y(out[i]) / Y(out[wet]); assert.ok(r > 1.03 && r < 1.5 && out[i][2] / out[i][0] > out[wet][2] / out[wet][0], `${n}: water from above a little brighter and cooler than the wet ground ×${r.toFixed(2)} ${out[i]} vs ${out[wet]}`); }
  assert.ok(Math.abs(Y(out[14]) / Y(out[11]) - 0.83) < 0.02, `the soaked rim is 17% darker ${out[14]} vs ${out[11]}`);
  assert.ok(Y(out[16]) < Y(out[11]) - 0.01 && Y(out[16]) > Y(out[14]) + 0.01, `the soaked rim fades out beyond the water ${out[16]}`);
  assert.ok(Y(out[15]) > Y(out[14]) + 0.02 && Y(out[15]) < Y(out[12]) - 0.02, `shallow water near the edge shows the stones, the deep middle mirrors more sky ${out[15]} vs ${out[12]}`); // 整片一樣亮＝一張貼紙
});
