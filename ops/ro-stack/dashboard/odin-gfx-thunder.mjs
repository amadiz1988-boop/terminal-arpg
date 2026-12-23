// G8L-211 打雷閃電（g211-gfx-rain R3）：使用者看 r2 樣片「原廠下雨有打雷閃電，新版沒有」、「打雷就照原廠的方式就可以了」。
// 照原廠 Legacy vendor/rbl/Renderer/Effects/RainWeather.js 改寫成我們的模組（原廠檔不改），參數全部照原廠：
//   - 間隔 6～25 秒（:44-45 THUNDER_MIN/MAX_INTERVAL；下雨開始後第一次也是 6～25 秒後，:395），下雨就打（不分大小雨）。
//   - 落點：主角周圍 15～55 格、隨機方位，高度取該處地面（:832-850）；四成連閃兩下（:848 random() > 0.6）。
//   - 全畫面閃光：顏色 (0.85, 0.92, 1.0)、一般混色、不測深度蓋滿畫面（:905-938、:475 runWithDepth(false)）。單閃 40 ms 亮到 0.6、350 ms 退；
//     連閃先 0.45 在 80 ms 內退掉、停 80 ms，再照單閃走一次（:858-903）。
//   - 分岔閃電貼圖：256×512 畫布中點位移遞迴、側枝 25%、白線 3.5 寬＋藍色光暈（:253-306）；豎在落點上方 8 格、寬 18 高 36（SpriteRenderer 的
//     size/175×5 → 0.51×1.03 格），前 140 ms 顯示、最後 80 ms 淡掉、顏色 (0.9, 0.95, 1.0)、畫在一切之上（:940-968，zIndex 500）。
//   - 落點同時 EffectManager.spam effectId 30（EF_THUNDERSTORM 雷暴，STR 特效＋自己的音效，DB/Effects/EffectTable.js:1536）、持續 60 ms（:864-870）。
//   - 雷聲：延遲 距離×35 ms（夾 50～4000 ms）、3 秒衰減噪音、低通 max(80, 350 − 3×距離) Hz（越遠越悶）、音量 0.9×max(0.15, 1 − 距離/70)，
//     2.5 秒退到 0.005（:641-689）→ odin-rain-audio.mjs thunder()。
// 和原廠不同的只有兩點（非參數）：閃電貼圖只產生一次快取（原廠每幀 ensureLightningTexture 都 gl.isTexture，:256）；降級 L3（手機撐不住）不打雷。
// 原廠雨（伺服器送 EF_RAIN）在跑時原廠自己會打雷，我們的雨不畫、雷也不打（odin-gfx.mjs rainPlan）。
const NL = JSON.parse('"\\n"'); // a line break the stage bundler does not fold into a literal one (odin-dof.mjs)

export const THUNDER = Object.freeze({
  interval: Object.freeze([6000, 25000]), // ms，:44-45
  dist: Object.freeze([15, 55]), // 格，:836
  double: 0.4, // 連閃兩下的機率，:848
  fadeIn: 40, fadeOut: 350, peak: 0.6, // :46-47、:876-880
  first: Object.freeze({ peak: 0.45, ms: 80, gap: 160 }), // 連閃第一下：80 ms 內從 0.45 退到 0，第 160 ms 起第二下，:860-875
  flash: Object.freeze([0.85, 0.92, 1.0]), // :906-908
  bolt: Object.freeze({ ms: 140, fade: 80, lift: 8, size: Object.freeze([18 / 175 * 5, 36 / 175 * 5]), color: Object.freeze([0.9, 0.95, 1.0]) }), // :944-962、SpriteRenderer.js:98,646
  effectId: 30, effectMs: 60, // :864-870
  tier: 3, // 降級 L3 起不打雷
});

// 閃光透明度（elapsed：這次閃電開始後幾 ms；double：連閃）。閃完回 null。照原廠 :858-903 逐段。
export function flashAlpha(elapsed, double) {
  const T = THUNDER, e = Number(elapsed);
  if (!(e >= 0)) return null;
  let s = e;
  if (double) {
    if (e < T.first.ms) return T.first.peak * (1 - e / T.first.ms);
    if (e < T.first.gap) return 0;
    s = e - T.first.gap;
  }
  if (s < T.fadeIn) return (s / T.fadeIn) * T.peak;
  if (s < T.fadeIn + T.fadeOut) return T.peak * (1 - (s - T.fadeIn) / T.fadeOut);
  return null;
}
// 閃電貼圖透明度：前 140 ms 顯示、最後 80 ms 淡掉（:944-946）。
export function boltAlpha(elapsed) {
  const B = THUNDER.bolt, e = Number(elapsed);
  return e >= 0 && e < B.ms ? Math.min(1, (B.ms - e) / B.fade) : 0;
}

// 分岔閃電貼圖（:253-306 同一個畫法）。makeCanvas(w, h) 回 2D 畫布；只在第一次打雷時畫一次。
export function drawBolt(canvas, random = Math.random) {
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  function seg(x1, y1, x2, y2, d) {
    if (d < 4) {
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3.5; ctx.shadowColor = '#80bfff'; ctx.shadowBlur = 18;
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      return;
    }
    const mx = (x1 + x2) / 2 + (random() - 0.5) * d, my = (y1 + y2) / 2 + (random() - 0.5) * d;
    seg(x1, y1, mx, my, d / 2); seg(mx, my, x2, y2, d / 2);
    if (random() < 0.25 && d > 15) seg(mx, my, mx + (random() - 0.5) * 60, my + random() * 80, d / 2.2); // 側枝
  }
  seg(128, 10, 128 + (random() - 0.5) * 40, 500, 70);
  return canvas;
}

// 打雷排程（純邏輯）：update(t, on) 每幀呼叫，on＝這一刻在下我們的雨而且降級沒到 L3。回這一幀新打的雷（{ dist, angle, double }）或 null。
// 雨停（on＝false）就清掉排程；雨再開始時重新等 6～25 秒（原廠每次開雨都 new 一個，:395）。
export function createThunderClock(random = Math.random) {
  let next = null, strike = null;
  const pick = ([a, b]) => a + random() * (b - a);
  return {
    update(t, on) {
      if (!on) { next = null; strike = null; return null; }
      if (next === null) next = t + pick(THUNDER.interval);
      if (strike && flashAlpha(t - strike.at, strike.double) === null) strike = null; // 閃完才排下一次（原廠 !isFlashing，:832）
      if (strike || t < next) return null;
      strike = { at: t, dist: pick(THUNDER.dist), angle: random() * Math.PI * 2, double: random() > 1 - THUNDER.double };
      next = t + pick(THUNDER.interval);
      return strike;
    },
    current: () => strike,
    force(t) { next = t; }, // 驗收影片用：下一幀就打（之後照常 6～25 秒）
  };
}

const QUAD = 'vec2 q = c == 0 ? vec2(-1.0, -1.0) : c == 1 ? vec2(1.0, -1.0) : c == 2 ? vec2(1.0, 1.0) : c == 3 ? vec2(-1.0, -1.0) : c == 4 ? vec2(1.0, 1.0) : vec2(-1.0, 1.0);';
// uMode 0：全畫面閃光；1：閃電看板（球面看板：落點投到視線空間後直接加寬高，同 SpriteRenderer.vs Project）。
export const THUNDER_VS = [
  '#version 300 es',
  'precision highp float; precision highp int;',
  'uniform mat4 uMV; uniform mat4 uP; uniform vec3 uAt; uniform vec2 uSize; uniform int uMode;',
  'out vec2 vUv;',
  'void main() {',
  '  int c = gl_VertexID % 6;',
  `  ${QUAD}`,
  '  if (uMode == 0) { gl_Position = vec4(q, 0.0, 1.0); vUv = vec2(0.0); return; }',
  '  vec4 v = uMV * vec4(uAt, 1.0); v.xy += q * uSize * 0.5;',
  '  gl_Position = uP * v; vUv = vec2(q.x * 0.5 + 0.5, 0.5 - q.y * 0.5); // 畫布第 0 列（閃電起點）在上',
  '}',
].join(NL);
export const THUNDER_FS = [
  '#version 300 es',
  'precision highp float; precision highp int; in vec2 vUv; out vec4 o; uniform sampler2D uTex; uniform vec4 uColor; uniform int uMode;',
  'void main() {',
  '  vec4 c = uMode == 0 ? vec4(1.0) : texture(uTex, vUv);',
  '  float a = c.a * uColor.a; if (a <= 0.003) discard;',
  '  o = vec4(c.rgb * uColor.rgb * a, a); // 預乘：混色 ONE, ONE_MINUS_SRC_ALPHA ＝ 原廠 SRC_ALPHA, ONE_MINUS_SRC_ALPHA（SpriteRenderer.js:51）',
  '}',
].join(NL);

// gl、glState（odin-gfx trackGlState）、WebGL（Legacy Utils/WebGL.js）、Altitude、EffectManager（Legacy）、makeCanvas(w, h)、random、now。
export function installThunder({ gl, glState, WebGL, Altitude, EffectManager, makeCanvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h }), random = Math.random, now = () => performance.now() }) {
  const clock = createThunderClock(random);
  const prog = WebGL.createShaderProgram.call(WebGL, gl, THUNDER_VS, THUNDER_FS); // 裝的時候（logo 期間）就編，同 odin-gfx-rain.mjs：以前第一次打雷才編，那一下會頓（FPS-1）
  let vao = gl.createVertexArray(), tex = null, at = [0, 0, 0], strikes = 0, made = 0;
  const loc = new Map(), U = name => { if (!loc.has(name)) loc.set(name, gl.getUniformLocation(prog, name)); return loc.get(name); };
  function boltTexture() { // 只產生一次（原廠每幀 isTexture，:256）
    if (tex) return tex;
    tex = gl.createTexture(); made++;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, drawBolt(makeCanvas(256, 512), random));
    for (const [k, x] of [[gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, x);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return tex;
  }
  return {
    contextRestored() { tex = null; vao = gl.createVertexArray(); }, // G8L-211 resume-freeze：換了新的 WebGL 環境（odin-rbl-context.mjs）：閃電貼圖下次重畫，空 VAO 重建；程式由殼重放
    // 每幀（雨畫完之後）：tier＝這一刻我們的雨的降級（沒在下我們的雨＝−1）；hero＝主角實體座標 [x, y, z]；tick＝Legacy Renderer.tick（spam 的 startTick）。回 { strike, flash }。
    frame({ tier, hero, view, proj, tick }) {
      const t = now(), go = Boolean(hero) && tier >= 0 && tier < THUNDER.tier, s = clock.update(t, go);
      if (s) { // 打雷：落點、雷擊特效、雷聲（雷聲由呼叫端接 odin-rain-audio thunder）
        const x = hero[0] + Math.cos(s.angle) * s.dist, y = hero[1] + Math.sin(s.angle) * s.dist;
        at = [x, y, Altitude.getCellHeight(x, y)]; strikes++;
        EffectManager.spam({ effectId: THUNDER.effectId, position: [...at], startTick: tick, duration: THUNDER.effectMs });
      }
      const cur = clock.current();
      if (!cur || !view || !proj) return { strike: s, flash: 0 };
      const e = t - cur.at, fa = flashAlpha(e, cur.double) ?? 0, ba = boltAlpha(e);
      const blend = gl.isEnabled(gl.BLEND), depth = gl.isEnabled(gl.DEPTH_TEST), func = [...glState.blend], prev = glState.program, mask = glState.depthMask;
      gl.useProgram(prog); gl.bindVertexArray(vao); gl.disable(gl.DEPTH_TEST); gl.depthMask(false); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      if (fa > 0) { gl.uniform1i(U('uMode'), 0); gl.uniform4f(U('uColor'), ...THUNDER.flash, fa); gl.drawArrays(gl.TRIANGLES, 0, 6); }
      if (ba > 0) {
        const B = THUNDER.bolt;
        gl.activeTexture(gl.TEXTURE12); gl.bindTexture(gl.TEXTURE_2D, boltTexture()); gl.uniform1i(U('uTex'), 12); gl.activeTexture(gl.TEXTURE0);
        gl.uniform1i(U('uMode'), 1); gl.uniformMatrix4fv(U('uMV'), false, view); gl.uniformMatrix4fv(U('uP'), false, proj);
        gl.uniform3f(U('uAt'), at[0] + 0.5, -(at[2] + B.lift), at[1] + 0.5); gl.uniform2f(U('uSize'), B.size[0], B.size[1]); gl.uniform4f(U('uColor'), ...B.color, ba); // 實體座標 → 世界（SpriteRenderer.vs Project）
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }
      gl.bindVertexArray(null); gl.blendFuncSeparate(...func); gl.useProgram(prev); gl.depthMask(mask); if (depth) gl.enable(gl.DEPTH_TEST); if (!blend) gl.disable(gl.BLEND);
      return { strike: s, flash: fa };
    },
    force: () => clock.force(now()),
    diagnostics: () => ({ strikes, textures: made, flashing: Boolean(clock.current()), at: at.map(v => Math.round(v * 10) / 10) }),
  };
}
