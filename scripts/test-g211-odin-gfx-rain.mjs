// G8L-211 雨 R2（g211-gfx-rain，odin-gfx-rain.mjs／odin-rain-audio.mjs）：我們自己的 GPU 雨。
// - 純規則（降級分級、雨量漸變、滴數、陣風、頭上最高面）用表驅動；期望值出處寫在每列（原廠 vendor/rbl/Renderer/Effects/RainWeather.js 行號或工作單）。
// - 著色器在真的 WebGL2（無頭 Chromium、SwiftShader）裡畫：俯視正交鏡頭、深度＝高度（只留某個高度區間），左半邊是 3 格高的屋頂、右半邊是地面，
//   讀回像素驗「屋頂下（高度 0～2.5）沒有任何雨絲、水花」「屋頂上有水花」「地面上有雨絲和水花」。
// - 雨聲：假 AudioContext 驗照原廠 initRainSound 的圖（:507-588）、音量跟雨量、關音效／雨停就關掉。
import assert from 'node:assert/strict';
import test from 'node:test';
import { RAIN, RAIN_FS, RAIN_TIERS, RAIN_VS, buildSurface, gustBurst, rainDrops, rainTier, rampRain, surfaceSteps, installRain } from '../ops/ro-stack/dashboard/odin-gfx-rain.mjs';
import { RAIN_VOLUME, createRainAudio } from '../ops/ro-stack/dashboard/odin-rain-audio.mjs';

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
    [0, 1.6, 0, 1600], [0, 1, 0, 1000], [0, 0.5, 0, 500], [0, 3, 0, 1600], [0, 1, 1, 1450], [0, 1.6, 1, 1600], [0, 1, -1, 1000],
    [1, 1, 0, 688], [2, 1, 0, 438], [3, 1, 0, 263], [3, 1.6, 0, 420],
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
  // 每滴每個週期落地一次、每次落地都出水花環；週期＝落下時間 × (1.12～1.32)。手機直式畫面約 ±12 × ±20 格（R1 §6.2）。
  const view = 24 * 40, n = rainDrops(0, 1, 0); let perSec = 0;
  for (const l of RAIN.layers) {
    const v = (l.speed[0] + l.speed[1]) / 2, top = (l.top[0] + l.top[1]) / 2, P = top / v * 1.22, box = (2 * l.box) ** 2;
    perSec += n * l.weight / P * Math.min(1, view / box);
  }
  assert.ok(perSec > 10 * 5, `impacts in view per second ${perSec.toFixed(0)}`);
});

void test('odin-gfx-rain: 三層照原廠 LAYERS 的權重與速度（RainWeather.js:52-77，speedTick 每 25 ms ×40＝每秒）', () => {
  const vendor = [[0.55, [0.35, 0.55]], [0.3, [0.55, 0.85]], [0.15, [0.85, 1.25]]];
  RAIN.layers.forEach((l, i) => { assert.equal(l.weight, vendor[i][0]); assert.deepEqual(l.speed.map(x => x / 40), vendor[i][1]); });
  assert.ok(RAIN.layers.every((l, i, a) => !i || (l.width[0] > a[i - 1].width[0] && l.alpha > a[i - 1].alpha && l.ring > a[i - 1].ring)), 'near layer: wider, brighter, bigger splash');
  assert.ok(RAIN.layers[2].width[1] * 936 / 844 >= 5, 'near streaks ≥5 px wide on a 432×936 canvas (R10: 1 px could not be seen)');
  for (const [k, n] of [['W0', 0.55], ['W1', 0.85]]) assert.match(RAIN_VS, new RegExp(`${k} = ${n.toFixed(4)}`));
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
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array([c.noise ?? 0]));
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        // 俯視正交：畫面 x＝(世界 x − 8)/24 − 1（世界 8～56）、畫面 y＝世界 z（−20～24，雨盒 ±22 格全收）；深度＝高度，只留高度窗 [h0, h1] 裡的東西（其餘被裁掉）。
        const a = 1 / 24, b = 2 / 44, U4 = (h0, h1) => { const k = 2 / (h1 - h0); return new Float32Array([a, 0, 0, 0, 0, 0, -k, 0, 0, b, 0, 0, -8 * a - 1, -1 + 20 * b, -1 - h0 * k, 1]); }; // 世界 y 往下為正 → 高度＝−Y
        gl.uniformMatrix4fv(U('uMV'), false, new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]));
        gl.uniform4f(U('uC'), 32, 2, 1, 60); gl.uniform2f(U('uV'), S, S); gl.uniform4f(U('uTier'), ...(c.tier ?? [0.6, 1, 1]), 0); gl.uniform2i(U('uGrid'), W, H); gl.uniform1f(U('uWet'), c.wet ?? 0);
        gl.uniform1i(U('uSurf'), 0); gl.uniform1i(U('uNoise'), 1); gl.uniform3f(U('uG211PTint'), 1, 1, 1);
        gl.viewport(0, 0, S, S); gl.clearColor(0, 0, 0, 0); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        const count = (h0, h1) => {
          gl.uniformMatrix4fv(U('uP'), false, U4(h0, h1)); const acc = new Uint8Array(S * S);
          for (const t of c.times) {
            gl.clear(gl.COLOR_BUFFER_BIT); gl.uniform4f(U('uT'), t, c.wind ?? 0, 0, c.streak ?? 1);
            gl.drawArrays(gl.TRIANGLES, 0, c.drops * 30);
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

// transform feedback 讀回每個頂點的 gl_Position：數每一塊（0 雨絲、1 環、2 水窪第二圈、3／4 水珠）有幾個頂點沒被藏起來（藏起來＝(2,2,2,1)）。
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
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array([c.noise]));
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        const I = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]); gl.uniformMatrix4fv(U('uMV'), false, I); gl.uniformMatrix4fv(U('uP'), false, I);
        gl.uniform4f(U('uC'), 0, 0, 1, 60); gl.uniform2f(U('uV'), 256, 256); gl.uniform4f(U('uTier'), ...(c.tier ?? [0.6, 1, 1]), 0); gl.uniform2i(U('uGrid'), 1, 1); gl.uniform1f(U('uWet'), c.wet);
        gl.uniform1i(U('uSurf'), 0); gl.uniform1i(U('uNoise'), 1);
        const n = c.drops * 30, buf = gl.createBuffer(); gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, buf); gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER, n * 16, gl.STREAM_READ);
        const out = [0, 0, 0, 0, 0, -Infinity]; // 每塊沒藏起來的頂點數；[5]＝水珠頂點最大的 y（單位矩陣下 y＝−高度，見 clipOf）
        for (const t of c.times) {
          gl.uniform4f(U('uT'), t, 0, 0, 1);
          gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, buf); gl.enable(gl.RASTERIZER_DISCARD); gl.beginTransformFeedback(gl.TRIANGLES); gl.drawArrays(gl.TRIANGLES, 0, n); gl.endTransformFeedback(); gl.disable(gl.RASTERIZER_DISCARD);
          const v = new Float32Array(n * 4); gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null); gl.bindBuffer(gl.COPY_READ_BUFFER, buf); gl.getBufferSubData(gl.COPY_READ_BUFFER, 0, v);
          for (let i = 0; i < n; i++) if (!(v[i * 4] === 2 && v[i * 4 + 1] === 2 && v[i * 4 + 2] === 2)) { const k = Math.floor((i % 30) / 6); out[k]++; if (k >= 3) out[5] = Math.max(out[5], v[i * 4 + 1]); }
        }
        return out;
      });
    }, { vs: RAIN_VS, fs: RAIN_FS, cases });
  } finally { await browser.close(); }
}

void test('odin-gfx-rain 著色器: 水窪（地面濕＋雜訊圖水窪）裡出雙環、水花比較大；乾地面、屋頂、L3（水窪雙環關）只有單環', { timeout: 120000 }, async () => {
  const times = Array.from({ length: 16 }, (_, i) => 20 + i * 0.111);
  const [dry, puddle] = await renderRain([{ drops: 1600, times, streak: 0, wet: 1, noise: 0 }, { drops: 1600, times, streak: 0, wet: 1, noise: 255 }]);
  assert.ok(puddle.ground > dry.ground * 1.3, `puddle splashes are bigger / doubled: ${dry.ground} → ${puddle.ground}`);
  assert.equal(puddle.roof, dry.roof, 'roofs have no puddles');
  const base = { drops: 400, times, wet: 1, noise: 255 };
  const [pud, dryV, roofV, l3, notWet] = await visibleParts([base, { ...base, noise: 0 }, { ...base, roof: 1 }, { ...base, tier: [0, 0, 0] }, { ...base, wet: 0 }]);
  assert.ok(pud[2] > 0 && pud[1] > 0, `second ring in puddles ${pud}`);
  for (const [name, v] of [['dry ground', dryV], ['roof', roofV], ['L3', l3], ['ground not wet', notWet]]) assert.ok(v[2] === 0 && v[1] > 0, `${name}: one ring only ${v}`);
  assert.ok(pud[3] > 0 && l3[3] === 0 && l3[4] === 0, `droplets on at L0, off at L3 ${pud} / ${l3}`);
  // 水珠落回來就消失，不會掉進地面／屋頂下（頂點只多半個水珠寬 ≤0.02）
  assert.ok(pud[5] <= 0.02 && roofV[3] > 0 && roofV[5] <= -1 + 0.02, `droplets stay above the surface: ground ${pud[5]}, roof ${roofV[5]}`);
});

void test('odin-gfx-rain 著色器: 降級——沒有彈起水珠、遠層不出環時落地水花少一截；水窪雙環關掉（L3）時水窪不再變大', { timeout: 120000 }, async () => {
  const times = Array.from({ length: 16 }, (_, i) => 30 + i * 0.123), base = { drops: 1600, times, streak: 0, wet: 1, noise: 255 };
  const [l0, noDrop, noFar, l3] = await renderRain([{ ...base }, { ...base, tier: [0, 1, 1] }, { ...base, tier: [0.6, 0, 1] }, { ...base, tier: [0, 0, 0] }]);
  assert.ok(noDrop.ground < l0.ground && noDrop.roof < l0.roof, `no droplets: fewer pixels ${JSON.stringify([l0, noDrop])}`);
  assert.ok(noFar.ground < l0.ground * 0.9, `no far-layer rings ${JSON.stringify([l0, noFar])}`);
  assert.ok(l3.ground < noFar.ground * 0.8 && l3.ground > 0, `L3: single small rings only ${JSON.stringify([noFar, l3])}`);
});

// ---- installRain（假 gl）：一次 draw call、原廠雨在跑／沒主角／格子還沒建好就不畫 ----
function fakeGl() {
  const calls = [], tex = [];
  const gl = new Proxy({ canvas: { width: 390, height: 844 } }, { get: (o, k) => (k in o ? o[k] : k === 'drawArrays' ? (m, f, n) => calls.push(['draw', m, f, n]) : k === 'texImage2D' ? (...a) => tex.push(a) : k === 'isEnabled' ? () => false
    : k === 'getUniformLocation' ? (p, n) => n : typeof k === 'string' && /^[A-Z0-9_]+$/.test(k) ? k : () => ({})) });
  return { gl, calls, tex };
}
void test('odin-gfx-rain install: 每幀一次 drawArrays（滴數 × 30 頂點）；換圖重建頭上最高面（分片、上傳 RG32F）；沒有計畫／沒主角不畫', () => {
  const { gl, calls, tex } = fakeGl(); let t = 0; const later = [];
  const Altitude = { width: 20, height: 40, getCellHeight: () => 0 };
  const r = installRain({ gl, glState: { blend: [1, 2, 3, 4], program: null, depthMask: true }, WebGL: { createShaderProgram: () => ({}) }, Altitude, noise: {}, now: () => t, later: f => later.push(f), budgetMs: 1e9 });
  const plan = { tier: 0, target: 1, view: new Float32Array(16), proj: new Float32Array(16), center: [5, 5], wind: [0, 0], burst: 0, tint: [1, 1, 1], wet: 0, lat: 60 };
  r.onMap(); r.onModels({ buffer: new Float32Array(quad(1, 1, 3, 3, 4)) });
  assert.equal(tex.length, 1, 'surface built and uploaded');
  assert.deepEqual(tex[0].slice(2, 8), ['RG32F', 20, 40, 0, 'RG', 'FLOAT']);
  assert.equal(r.diagnostics().surface.covered, 4);
  assert.equal(r.frame(plan), 1000, 'first frame after the map loads: it is already raining'); assert.deepEqual(calls.at(-1), ['draw', 'TRIANGLES', 0, 1000 * 30]);
  t += 1000; assert.equal(r.frame({ ...plan, target: 0.2 }), rainDrops(0, 0.85), 'then changes ramp (−0.15/s)');
  t += 3000; r.frame(plan); assert.equal(calls.length, 3, 'one draw call per frame');
  const n = calls.length;
  t += 16; assert.equal(r.frame(null), 0); assert.equal(r.frame({ ...plan, center: null }), 0); assert.equal(r.frame({ ...plan, tier: -1 }), 0);
  assert.equal(calls.length, n, 'no plan / no hero / level 4: no draw');
  r.onMap(); assert.equal(r.diagnostics().grid, null, 'map change drops the old surface'); assert.equal(r.amount(), 0);
  Altitude.width = 0; r.onModels(null); assert.deepEqual(tex.at(-1).slice(2, 5), ['RG32F', 1, 1], 'no terrain data yet: flat 1×1 ground'); assert.deepEqual(r.diagnostics().grid, [1, 1]);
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
