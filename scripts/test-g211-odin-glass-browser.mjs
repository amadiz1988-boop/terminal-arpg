// G8L-211 畫面增強 第三段「鏡頭玻璃層」G1：在真的 Chromium（WebGL2，SwiftShader）上，用 Legacy 自己的 PostProcess（prepare／render／beforeRenderPass）
// 和 WebGL.createShaderProgram 跑出貨的 odin-glass.mjs：
// - 著色器在手機同級的 GLSL ES 3.00 編得過、連得起來（安裝時就建好）；
// - 下雨時畫面邊緣被水滴改變；水滴場中央角色區不減量（使用者 12/10「水滴完全隨機、不避開角色」，中控裁定 D31 只改這一條）；
// - 傷害數字（Legacy 的 Damage.render，在後製之前畫）不被玻璃改到：同一幀玻璃開／關，那一塊像素完全相同（PLAN §5「UI 文字不受影響」）；
// - 乾玻璃（晴天）不跑後製：畫面和沒有玻璃層逐像素相同（PLAN §0 成本 0）；
// - 擦／轉（使用者 12/09 ①）：odin-explore 的 wipe(x, y) 回 true 時那根手指不轉鏡頭，false 時照原廠（Mobile.js:349，超過 10 px 才轉）。
// G2（PLAN §3、§5；使用者 12/09 ②④、12/10 想改點 2）：
// - 雨後（陰天）靜止水點在亮的石板路上也看得出：亮底上，邊緣區「看得出的點」比例要夠（G1 的暗邊／亮點強度只有一半左右）；
// - 起霧：邊緣變、主角那一圈不變（霧 0%）；清晨光暈：太陽那側（右上）變亮、主角那一圈的變化比邊緣小很多（亮霧 30%、鬼影 0%）；
// - 傷害數字在清晨光暈下也不被改到；晴朗夜晚（溫帶）＝不跑、逐像素原樣。
// r4（使用者 12/10）：雨後靜止水點大小不均（大小差 3 倍以上）；第二段的落葉／花瓣陣風變時不瞬移。
// r5（使用者 12/10）：花瓣速度約原版 1/2、下落為主、偶爾一陣快平時慢、不原地漂、不亂竄。
// 每條規則下面都有變異，各自要讓某一條變紅。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const DASH = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const SOURCE = readFileSync(new URL('odin-glass.mjs', DASH), 'utf8'), EXPLORE = readFileSync(new URL('odin-explore.mjs', DASH), 'utf8'), GLSL = readFileSync(new URL('odin-glass-glsl.mjs', DASH), 'utf8');
const GFX_GLSL = readFileSync(new URL('odin-gfx-glsl.mjs', DASH), 'utf8');
const ORIGIN = 'http://glass.test', CW = 120, CH = 200, BW = 360, BH = 600, T = h => Date.parse(`2026-12-10T${h}:00+08:00`);

async function measure(glassSource = SOURCE, exploreSource = EXPLORE, glslSource = GLSL, gfxGlslSource = GFX_GLSL) {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage({ viewport: { width: 400, height: 700 } });
    const errors = []; page.on('pageerror', e => errors.push(String(e)));
    await page.route(`${ORIGIN}/**`, route => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html class="odin-fs"><body style="margin:0"><canvas></canvas><section id="win" style="position:absolute;left:0;top:0;width:400px;height:700px"><div class="console" style="position:absolute;inset:0"></div></section></body></html>' });
      if (path === '/odin-glass.mjs') return route.fulfill({ contentType: 'text/javascript', body: glassSource });
      if (path === '/odin-explore.mjs') return route.fulfill({ contentType: 'text/javascript', body: exploreSource });
      if (path === '/odin-glass-glsl.mjs') return route.fulfill({ contentType: 'text/javascript', body: glslSource });
      if (path === '/odin-gfx-glsl.mjs') return route.fulfill({ contentType: 'text/javascript', body: gfxGlslSource });
      try { return route.fulfill({ contentType: 'text/javascript', body: readFileSync(new URL(`.${path}`, DASH)) }); } catch { return route.fulfill({ status: 404, body: '' }); }
    });
    await page.goto(`${ORIGIN}/`);
    const out = await page.evaluate(async ({ CW, CH, BW, BH, HEARTFELT_STATIC, MS }) => {
      const { installGlass } = await import('/odin-glass.mjs');
      const { default: PostProcess } = await import('/vendor/rbl/Renderer/Effects/PostProcess.js');
      const { createShaderProgram } = await import('/vendor/rbl/Utils/WebGL.js');
      const canvas = document.querySelector('canvas'); canvas.width = CW; canvas.height = CH;
      const gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true });
      // 傷害數字的替身：在「目前綁著的畫布」畫一塊洋紅（Legacy 的 Damage.render 也是畫進當下的目標）
      const BOX = [6, 160, 30, 30]; // 畫面邊緣（怪物在邊上也會跳數字；邊緣的水滴最多）
      const Damage = { render() { gl.enable(gl.SCISSOR_TEST); gl.scissor(...BOX); gl.clearColor(1, 0, 1, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.disable(gl.SCISSOR_TEST); } };
      let on = true, heroAt = [0.5, 0.5];
      const glass = installGlass({ gl, PostProcess, Damage, createProgram: createShaderProgram, enabled: () => on, map: () => 'prontera', now: () => 37300, hero: () => heroAt, clock: () => MS.night });
      const scene = createShaderProgram(gl, '#version 300 es\nin vec2 aPosition; out vec2 vUv; void main() { vUv = aPosition * 0.5 + 0.5; gl_Position = vec4(aPosition, 0.0, 1.0); }',
        '#version 300 es\nprecision highp float; in vec2 vUv; out vec4 o; uniform float uBright; void main() { vec2 c = floor(vUv * vec2(12.0, 20.0)); float k = mod(c.x + c.y, 2.0);' +
        ' vec3 a = vec3(0.2 + 0.6 * k, 0.3 + 0.5 * vUv.y, 0.8 - 0.6 * vUv.x); vec3 b = vec3(0.86, 0.84, 0.8) - 0.05 * k;' + // uBright：亮石板路（淺灰、紋路淡）
        ' o = vec4(mix(a, b, uBright), 1.0); }');
      let bright = 0;
      const quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
      const frame = () => { // Legacy 的一幀（MapRenderer.js：prepare → 場景 → Damage.render :406 → PostProcess.render :427）
        PostProcess.prepare(gl);
        gl.useProgram(scene); gl.uniform1f(scene.uniform.uBright, bright); gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.enableVertexAttribArray(scene.attribute.aPosition); gl.vertexAttribPointer(scene.attribute.aPosition, 2, gl.FLOAT, false, 0, 0); gl.drawArrays(gl.TRIANGLES, 0, 6);
        Damage.render(); PostProcess.render(gl);
        const px = new Uint8Array(CW * CH * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, CW, CH, gl.RGBA, gl.UNSIGNED_BYTE, px); return px;
      };
      const shot = (o, w, ms = MS.night, wet = w === 'rain' ? 1 : 0, b = 0) => { on = o; bright = b; glass.force({ ms, weather: w, wet }); frame(); frame(); return { px: Array.from(frame()), active: glass.diagnostics().active }; };
      const res = { off: shot(false, 'rain'), rain: shot(true, 'rain'), dry: shot(true, 'clear'), box: BOX,
        brightOff: shot(false, 'cloudy', MS.night, 1, 1), after: shot(true, 'cloudy', MS.night, 1, 1), // 雨後陰天、亮石板路
        fog: shot(true, 'fog', MS.noon), dawn: shot(true, 'clear', MS.dawn) };
      heroAt = [0.1, 0.5]; res.fogLeft = shot(true, 'fog', MS.noon); res.offLeft = shot(false, 'fog', MS.noon); heroAt = [0.5, 0.5]; // 主角走到畫面左邊（鏡頭導演）：主角那一圈也不起霧
      // 斜流（想改點 4）：直接畫水滴場 60×100，同一時刻 uSlant 0／0.5
      const { DROPS_FS, GLASS_VS } = await import('/odin-glass-glsl.mjs');
      let dp = createShaderProgram(gl, GLASS_VS, DROPS_FS); const fbT = gl.createTexture(), fb = gl.createFramebuffer();
      gl.bindTexture(gl.TEXTURE_2D, fbT); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 60, 100, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, fbT, 0);
      const field = (slant, rain, wet) => { gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.viewport(0, 0, 60, 100); gl.useProgram(dp); const u = dp.uniform;
        gl.uniform1f(u.uTime, 37.3); gl.uniform1f(u.uRain, rain); gl.uniform1f(u.uWet, wet); gl.uniform1f(u.uAspect, 0.6); gl.uniform1f(u.uScale, 1.35); gl.uniform1f(u.uCenter, 0.5); gl.uniform2f(u.uHero, 0.5, 0.5); gl.uniform1f(u.uSlant, slant);
        gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.enableVertexAttribArray(dp.attribute.aPosition); gl.vertexAttribPointer(dp.attribute.aPosition, 2, gl.FLOAT, false, 0, 0); gl.drawArrays(gl.TRIANGLES, 0, 6);
        const px = new Uint8Array(60 * 100 * 4); gl.readPixels(0, 0, 60, 100, gl.RGBA, gl.UNSIGNED_BYTE, px); gl.bindFramebuffer(gl.FRAMEBUFFER, null); return Array.from(px); };
      res.slant = { rain0: field(0, 1, 1), rain5: field(0.5, 1, 1), still0: field(0, 0, 1), still5: field(0.5, 0, 1) };
      // 大張水滴場（BW×BH，水點夠大才量得出大小）：中央不減量（雨中，四個時刻）、雨後水點大小（只留 R＞0.12 的二值圖）
      const big = (w, h) => { const t = gl.createTexture(), f = gl.createFramebuffer(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); return f; };
      const bigFb = big(BW, BH);
      const bigField = (time, rain, wet) => { gl.bindFramebuffer(gl.FRAMEBUFFER, bigFb); gl.viewport(0, 0, BW, BH); gl.useProgram(dp); const u = dp.uniform;
        gl.uniform1f(u.uTime, time); gl.uniform1f(u.uRain, rain); gl.uniform1f(u.uWet, wet); gl.uniform1f(u.uAspect, BW / BH); gl.uniform1f(u.uScale, 1.35); gl.uniform1f(u.uCenter, 0.5); gl.uniform2f(u.uHero, 0.5, 0.5); gl.uniform1f(u.uSlant, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.enableVertexAttribArray(dp.attribute.aPosition); gl.vertexAttribPointer(dp.attribute.aPosition, 2, gl.FLOAT, false, 0, 0); gl.drawArrays(gl.TRIANGLES, 0, 6);
        const px = new Uint8Array(BW * BH * 4); gl.readPixels(0, 0, BW, BH, gl.RGBA, gl.UNSIGNED_BYTE, px); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        const m = new Uint8Array(BW * BH); for (let i = 0; i < m.length; i++) m[i] = px[i * 4] > 30 ? 1 : 0; return Array.from(m); }; // R＞0.12：合成時暗邊從 0.05 開始，看起來的水點大小以這一圈為準
      res.big = { rain: [37.3, 51.7, 63.1, 80.9].map(x => bigField(x, 1, 1)), still: bigField(37.3, 0, 1) };
      // 雨中水滴照 Heartfelt 原式（使用者 12/10 點 3「水滴大小維持現狀」）：把 StaticDrops 換回原式（HEARTFELT_STATIC）畫同一刻，要逐像素相同
      const rainNow = [51.7, 63.1].map(x => bigField(x, 1, 1)), i0 = DROPS_FS.indexOf('float StaticDrops'), i1 = DROPS_FS.indexOf('void main() {');
      const ref = createShaderProgram(gl, GLASS_VS, DROPS_FS.slice(0, i0) + HEARTFELT_STATIC + DROPS_FS.slice(i1)), keep = dp; dp = ref;
      res.heartfelt = { ours: rainNow, ref: [51.7, 63.1].map(x => bigField(x, 1, 1)) }; dp = keep;
      // 第二段的落葉／花瓣（odin-gfx-glsl PARTICLE_VS／FS，種類 4 花瓣）：每顆單獨畫到手機比例的畫布，量重心；t＝2000 秒（開了半小時）
      const { PARTICLE_VS, PARTICLE_FS, PARTICLE } = await import('/odin-gfx-glsl.mjs');
      const pp = createShaderProgram(gl, PARTICLE_VS, PARTICLE_FS), pvao = gl.createVertexArray(), PW = 195, PH = 422, pfb = big(PW, PH); // 手機 390×844 的一半（r5：48 秒軌跡要畫近千次，省時間）
      const at = (i, time, wx) => { gl.bindFramebuffer(gl.FRAMEBUFFER, pfb); gl.viewport(0, 0, PW, PH); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.disable(gl.BLEND);
        gl.useProgram(pp); gl.bindVertexArray(pvao); gl.uniform4f(gl.getUniformLocation(pp, 'uG211P'), time, PARTICLE.petal, PW / PH, wx); gl.uniform1f(gl.getUniformLocation(pp, 'uG211A'), 1);
        const tint = gl.getUniformLocation(pp, 'uG211PTint'); if (tint) gl.uniform3f(tint, 1, 1, 1); // R9 分支加的時段色（main 上沒有）
        gl.drawArrays(gl.TRIANGLES, i * 6, 6); gl.bindVertexArray(null);
        const px = new Uint8Array(PW * PH * 4); gl.readPixels(0, 0, PW, PH, gl.RGBA, gl.UNSIGNED_BYTE, px); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        let s = 0, sx = 0, sy = 0; for (let y = 0; y < PH; y++) for (let x = 0; x < PW; x++) { const a = px[(y * PW + x) * 4 + 3]; if (a) { s += a; sx += a * x; sy += a * y; } }
        return s ? [sx / s / PW * 2 - 1, sy / s / PH * 2 - 1] : null; }; // 重心（clip 座標）；不在畫面上＝null
      res.petals = [];
      for (let i = 0; i < 9; i++) { // r5：每 0.5 秒一點、48 秒（約 6 陣風）的軌跡；同一幀只換風（陣風每幀最多變約 0.0035）
        const path = []; for (let j = 0; j <= 96; j++) path.push(at(i, 2000 + j * 0.5, 0.3));
        res.petals.push({ path, a: at(i, 2000 + 1 / 60, 0.3), gust: at(i, 2000 + 1 / 60, 0.3035) }); }
      // 擦／轉：odin-explore 的鏡頭拖曳
      const { createOdinExplore } = await import('/odin-explore.mjs');
      const looks = []; let wipe = false;
      createOdinExplore({ win: document.getElementById('win'), charId: () => 7, viewerToken: () => 't', storage: null, look: (x, y) => looks.push(x === null ? null : [x, y]), wipe: () => wipe,
        post: () => Promise.resolve({}), commands: { subscribe() { return () => {}; } } });
      window.__wipe = v => { wipe = v; looks.length = 0; };
      window.__looks = () => looks.slice();
      return res;
    }, { CW, CH, BW, BH, HEARTFELT_STATIC, MS: { night: T('23:00'), noon: T('12:00'), dawn: T('06:50') } });
    const drag = async wipe => { // 右半邊（不是搖桿區）、離邊 >20 px：按下、拖 60 px、放開
      await page.evaluate(v => window.__wipe(v), wipe);
      await page.mouse.move(300, 300); await page.mouse.down(); await page.mouse.move(330, 300, { steps: 3 }); await page.mouse.move(360, 300, { steps: 3 }); await page.mouse.up();
      return page.evaluate(() => window.__looks());
    };
    out.turnFree = await drag(false); out.turnWipe = await drag(true);
    out.errors = errors;
    return out;
  } finally { await browser.close(); }
}

// 區域平均差（0～255）：fn(x, y) 為真的像素，a 和 b 的 RGB 平均絕對差
const diff = (a, b, fn) => { let s = 0, n = 0; for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) if (fn(x, y)) { const i = (y * CW + x) * 4; s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); n++; } return s / n / 3; };
const centre = (x, y) => Math.hypot((x / CW - 0.5) * (CW / CH), (y / CH - 0.5) * 1.25) < 0.1;
const edge = (x, y) => Math.hypot((x / CW - 0.5) * (CW / CH), (y / CH - 0.5) * 1.25) > 0.32;
const rim = (x, y) => Math.min(x, CW - 1 - x, y, CH - 1 - y) < 8; // 畫面最外 8 px（霧最厚）
const lum = (px, fn) => { let s = 0, n = 0; for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) if (fn(x, y)) { const i = (y * CW + x) * 4; s += px[i] + px[i + 1] + px[i + 2]; n++; } return s / n / 3; };
// 看得出的水點：邊緣區裡，玻璃開／關亮度差超過 24（0～255）的像素比例（暗邊、亮點、透鏡；亮石板路上平均差會被小幅折射稀釋，所以數「看得出」的點）
const marks = (a, b, fn) => { let k = 0, n = 0; for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) if (fn(x, y)) { const i = (y * CW + x) * 4; n++; if (Math.abs((a[i] + a[i + 1] + a[i + 2]) - (b[i] + b[i + 1] + b[i + 2])) / 3 > 24) k++; } return k / n; };
// 鬼影圓（使用者 ④）：清晨太陽在 uv (0.84, 0.9)（12/10 方案 b，移進畫面內），第 5 顆（沿太陽→中心 1.9 倍、半徑 0.06）落在 uv (0.19, 0.14)（亮霧弱、在主角圈外）
const ghostSpot = (x, y) => Math.hypot((x / CW - 0.193) * (CW / CH), y / CH - 0.14) < 0.04, GHOST_MIN = 30; // 實測（r4）：有鬼影 47.0、沒鬼影（只剩亮霧）16.6
// 大張水滴場：主角那一圈（中心半徑 0.15，長寬比校正）和全畫面「有水點的像素比例」（四個時刻合計）
const bigCentre = maps => { let c = 0, cn = 0, a = 0, an = 0; for (const m of maps) for (let y = 0; y < BH; y++) for (let x = 0; x < BW; x++) { const v = m[y * BW + x]; a += v; an++; if (Math.hypot((x / BW - 0.5) * (BW / BH), y / BH - 0.5) < 0.15) { c += v; cn++; } } return { centre: c / cn, all: a / an }; };
// 雨後水點的大小：二值圖的連通塊（4 鄰），等面積直徑的 p90／p10（貼邊的不算）；中控 12/10「大小差 3 倍以上」
const SIZE_SPREAD = 3; const TINY_MAX = 0.25;
// 直徑 ≤1.2 px 的小點比例上限：使用者 12/10「很多均勻的小黑點，像髒污斑點」。實測：全亮或沒有 0.147、隨機亮度 0.337（小點 313 顆）
// Heartfelt（BigWIngs，https://www.shadertoy.com/view/ltffzl）的 StaticDrops 原式（多一個不用的 frozen 參數，才能原地替換）
const HEARTFELT_STATIC = 'float StaticDrops(vec2 uv, float t, float frozen) { uv *= 40.; vec2 id = floor(uv); uv = fract(uv) - .5; vec3 n = N13(id.x * 107.45 + id.y * 3543.654); vec2 p = (n.xy - .5) * .7; float d = length(uv - p); float fade = Saw(.025, fract(t + n.z)); return S(.3, 0., d) * fract(n.z * 10.) * fade; }';
const mapDiff = (a, b) => a.reduce((n, v, i) => n + (v !== b[i] ? 1 : 0), 0);
function sizes(m) {
  const seen = new Uint8Array(m.length), d = [];
  for (let i = 0; i < m.length; i++) if (m[i] && !seen[i]) {
    let n = 0, edge = false; const st = [i]; seen[i] = 1;
    while (st.length) { const j = st.pop(), x = j % BW, y = (j - x) / BW; n++; if (x === 0 || y === 0 || x === BW - 1 || y === BH - 1) edge = true;
      for (const k of [x > 0 ? j - 1 : -1, x < BW - 1 ? j + 1 : -1, y > 0 ? j - BW : -1, y < BH - 1 ? j + BW : -1]) if (k >= 0 && m[k] && !seen[k]) { seen[k] = 1; st.push(k); } }
    if (!edge) d.push(2 * Math.sqrt(n / Math.PI));
  }
  d.sort((a, b) => a - b); const q = f => d[Math.min(d.length - 1, Math.floor(d.length * f))];
  return { n: d.length, spread: d.length ? q(0.9) / q(0.1) : 0, p10: q(0.1), p90: q(0.9), tiny: d.filter(v => v <= 1.2).length / Math.max(1, d.length) };
}
// 花瓣（r5，使用者 12/10：r3「像蒼蠅」、r4「慢動作」→ 速度約原版 1/2，下落為主、偶爾一陣快、平時慢，不原地漂、不亂竄）。
// 每 0.5 秒一步（畫面上下出界回到另一邊的 2.2 個 clip 扣掉），速度單位 clip／秒。出處：原版往下 0.05～0.09＋晃動 0.04（粒子座標，×2.2＝clip）：
// 往下平均的一半＝0.055～0.099（r4 是 0.039、r3 0.154）；最快不超過原版的正常上限（0.09＋0.04）×2.2＝0.29。快慢以「這片花瓣自己的平均速度」為 1。
const PETAL_FALL = [0.055, 0.1], PETAL_MAX = 0.29, PETAL_JUMP = 0.003;
function petalMotion(list) {
  const w = d => d - 2.2 * Math.round(d / 2.2), falls = [], norm = [];
  let max = 0, minFall = Infinity, jump = 0;
  for (const p of list) {
    const st = [];
    for (let j = 1; j < p.path.length; j++) { const a = p.path[j - 1], b = p.path[j]; if (a && b) st.push([w(b[0] - a[0]) / 0.5, w(b[1] - a[1]) / 0.5]); }
    if (st.length < 10) continue;
    const sp = st.map(([x, y]) => Math.hypot(x, y)), mean = sp.reduce((a, v) => a + v, 0) / sp.length;
    for (const [, y] of st) { falls.push(-y); minFall = Math.min(minFall, -y); }
    for (const v of sp) { norm.push(v / mean); max = Math.max(max, v); }
    if (p.a && p.gust) jump = Math.max(jump, Math.hypot(p.gust[0] - p.a[0], p.gust[1] - p.a[1]));
  }
  norm.sort((a, b) => a - b); const q = f => norm[Math.min(norm.length - 1, Math.floor(norm.length * f))] ?? 0;
  return { n: falls.length, fall: falls.reduce((a, v) => a + v, 0) / Math.max(1, falls.length), minFall, max, median: q(0.5), p95: q(0.95), fast: norm.filter(v => v > 1.5).length / Math.max(1, norm.length), jump };
}
const AFTER_MIN = 0.024; // 亮石板路上雨後靜止水點「看得出的點」比例下限：12/10 暗邊加深後 0.037、G1 原強度 0.016（REPORT 有兩次量測）
function check(r) {
  const bad = [];
  if (r.errors.length) bad.push(`page errors: ${r.errors[0]}`);
  const [bx, by, bw, bh] = r.box, inBox = (x, y) => x >= bx && x < bx + bw && y >= by && y < by + bh;
  const e = diff(r.rain.px, r.off.px, edge), c = diff(r.rain.px, r.off.px, (x, y) => centre(x, y) && !inBox(x, y));
  if (!r.rain.active) bad.push('rain: the glass is not active');
  if (!(e > 3)) bad.push(`rain: the edge is not changed by the drops (${e.toFixed(2)})`);
  if (!(c > 0)) bad.push(`rain: no drops in the centre at all (${c.toFixed(2)})`);
  const bc = bigCentre(r.big.rain);
  if (!(bc.centre >= bc.all * 0.75)) bad.push(`rain: the drop field is thinner around the hero (centre ${bc.centre.toFixed(4)} all ${bc.all.toFixed(4)}; 使用者 12/10：完全隨機)`);
  const hf = r.heartfelt.ours.reduce((n, m, i) => n + mapDiff(m, r.heartfelt.ref[i]), 0);
  if (!(hf <= 20)) bad.push(`rain: the drops differ from Heartfelt (${hf} px of ${2 * BW * BH})`);
  const sz = sizes(r.big.still);
  if (!(sz.spread >= SIZE_SPREAD)) bad.push(`after rain: the still drops are all about one size (p90/p10 diameter ${sz.spread.toFixed(2)} < ${SIZE_SPREAD}; n ${sz.n})`);
  if (!(sz.tiny <= TINY_MAX)) bad.push(`after rain: too many tiny specks (${sz.tiny.toFixed(3)} > ${TINY_MAX}; looks like dirt, not drops)`);
  const pm = petalMotion(r.petals);
  if (!(pm.n >= 200)) bad.push(`petals: too few steps on screen to measure (${pm.n})`);
  if (!(pm.fall >= PETAL_FALL[0] && pm.fall <= PETAL_FALL[1])) bad.push(`petals: average fall ${pm.fall.toFixed(4)} clip/s is not about half the original (${PETAL_FALL.join("～")})`);
  if (!(pm.minFall >= 0.012)) bad.push(`petals: hover or rise (slowest fall ${pm.minFall.toFixed(4)} clip/s < 0.012)`);
  if (!(pm.max <= PETAL_MAX)) bad.push(`petals: dart about (${pm.max.toFixed(4)} clip/s > ${PETAL_MAX})`);
  if (!(pm.median <= 0.85 && pm.p95 >= 1.8)) bad.push(`petals: no gusts (usual ${pm.median.toFixed(2)} > 0.85 or fastest 5% ${pm.p95.toFixed(2)} < 1.8 × own average)`);
  if (!(pm.fast >= 0.04 && pm.fast <= 0.4)) bad.push(`petals: fast ${(pm.fast * 100).toFixed(1)}% of the time (want now and then: 4～40%)`);
  if (!(pm.jump <= PETAL_JUMP)) bad.push(`petals: a small gust moves them (${pm.jump.toFixed(4)} clip in one frame > ${PETAL_JUMP})`);
  const d = diff(r.rain.px, r.off.px, inBox);
  if (d !== 0) bad.push(`rain: the damage numbers' box changed (${d.toFixed(2)})`);
  if (r.dry.active) bad.push('dry: the glass pass runs');
  if (diff(r.dry.px, r.off.px, () => true) !== 0) bad.push('dry: the picture differs from no glass');
  // G2
  const after = marks(r.after.px, r.brightOff.px, edge);
  if (!(after > AFTER_MIN)) bad.push(`after rain on bright stone: the still drops are hard to see (${after.toFixed(4)} ≤ ${AFTER_MIN})`);
  const fe = diff(r.fog.px, r.off.px, rim), fc = diff(r.fog.px, r.off.px, (x, y) => centre(x, y) && !inBox(x, y));
  if (!(fe > 8)) bad.push(`fog: the edge is not misted (${fe.toFixed(2)})`);
  if (!(fc < 1)) bad.push(`fog: the hero's circle is misted (${fc.toFixed(2)})`);
  const nearHero = (x, y) => Math.hypot((x / CW - 0.1) * (CW / CH), (y / CH - 0.5) * 1.25) < 0.08, fl = diff(r.fogLeft.px, r.offLeft.px, nearHero);
  if (!(fl < 3)) bad.push(`fog: the hero at the left edge is misted (${fl.toFixed(2)})`);
  const tr = (x, y) => x > CW * 0.7 && y > CH * 0.85; // 畫面右上（readPixels 從下往上數：y 大＝上面）
  const sun = lum(r.dawn.px, tr) - lum(r.off.px, tr);
  if (!(sun > 30)) bad.push(`dawn: the sun side is not brighter (${sun.toFixed(2)})`);
  const gh = lum(r.dawn.px, ghostSpot) - lum(r.off.px, ghostSpot);
  if (!(gh > GHOST_MIN)) bad.push(`dawn: no ghost disc on the sun→centre line (${gh.toFixed(2)})`);
  const de = diff(r.dawn.px, r.off.px, edge), dc = diff(r.dawn.px, r.off.px, (x, y) => centre(x, y) && !inBox(x, y));
  if (!(dc < de * 0.5)) bad.push(`dawn: the hero's circle is not spared (centre ${dc.toFixed(2)} edge ${de.toFixed(2)})`);
  if (!r.dawn.active) bad.push('dawn: the glass is not active');
  const db = diff(r.dawn.px, r.off.px, inBox);
  if (db !== 0) bad.push(`dawn: the damage numbers' box changed (${db.toFixed(2)})`);
  const fd = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;
  if (!(fd(r.slant.rain0, r.slant.rain5) > 1)) bad.push(`slant: the sliding drops do not lean (${fd(r.slant.rain0, r.slant.rain5).toFixed(2)})`);
  if (fd(r.slant.still0, r.slant.still5) !== 0) bad.push('slant: the still drops after the rain moved');
  if (!r.turnFree.some(p => p !== null)) bad.push('wipe false: the drag did not turn the camera');
  if (r.turnWipe.some(p => p !== null)) bad.push('wipe true: the drag turned the camera');
  return bad;
}

void test('odin-glass G1＋G2：真 WebGL 上編得過；下雨邊緣有水滴、中央不減量；雨後水點大小不均；花瓣約原版一半速度、陣風一陣一陣、不漂不竄、風變不瞬移；雨後亮路看得出水點；霧在邊緣；清晨光暈在太陽側、中央少；傷害數字不被改；晴夜逐像素原樣；wipe 時不轉鏡頭', { timeout: 180000 }, async t => {
  const r = await measure();
  t.diagnostic(`edge ${diff(r.rain.px, r.off.px, edge).toFixed(2)} centre ${diff(r.rain.px, r.off.px, centre).toFixed(2)} looks free ${r.turnFree.length} wipe ${r.turnWipe.length}`);
  t.diagnostic(`big centre ${JSON.stringify(bigCentre(r.big.rain))} still sizes ${JSON.stringify(sizes(r.big.still))} petals ${JSON.stringify(petalMotion(r.petals))}`);
  t.diagnostic(`after(bright) ${diff(r.after.px, r.brightOff.px, edge).toFixed(2)} marks ${marks(r.after.px, r.brightOff.px, edge).toFixed(4)} fog rim ${diff(r.fog.px, r.off.px, rim).toFixed(2)} fog centre ${diff(r.fog.px, r.off.px, centre).toFixed(2)} fog hero-left ${diff(r.fogLeft.px, r.offLeft.px, (x, y) => Math.hypot((x / CW - 0.1) * (CW / CH), (y / CH - 0.5) * 1.25) < 0.08).toFixed(2)} dawn edge ${diff(r.dawn.px, r.off.px, edge).toFixed(2)} dawn centre ${diff(r.dawn.px, r.off.px, centre).toFixed(2)} dawn ghost ${(lum(r.dawn.px, ghostSpot) - lum(r.off.px, ghostSpot)).toFixed(2)} dawn sun side ${(lum(r.dawn.px, (x, y) => x > CW * 0.7 && y > CH * 0.85) - lum(r.off.px, (x, y) => x > CW * 0.7 && y > CH * 0.85)).toFixed(2)}`);
  assert.deepEqual(check(r), []);
});

// 每個變異：odin-glass.mjs／odin-explore.mjs 裡一段原文換掉（原文必須剛好出現一次），要讓上面某一條變紅。
const MUTANTS = {
  damageNotDeferred: ['glass', 'if (active && registered) { deferred = args; return undefined; }', ''],
  centreReduced: ['glsl', "'  float c = S(.3, 1., s + m1.x + m2.x);',", "'  float c = S(.3, 1., (s + m1.x + m2.x) * mix(0.5, 1.0, S(0.13, 0.30, length((vUv - 0.5) * vec2(uAspect, 1.25)))));',"],
  stillOneSize: ['glsl', 'mix(.1, .38, pow(fract(n.y * 31.7), 2.))', '.3'],
  sizesInRain: ['glsl', 'float r = mix(.3, mix(.1, .38, pow(fract(n.y * 31.7), 2.)), frozen);', 'float r = mix(.1, .38, pow(fract(n.y * 31.7), 2.));'],
  stillRandomBrightness: ['glsl', 'step(.7, fract(n.z * 10.))', 'fract(n.z * 10.)'],
  petalFast: ['gfxglsl', 'float m = 0.025 + 0.02 * r3,', 'float m = 0.05 + 0.04 * r3,'],
  petalR4Slow: ['gfxglsl', 'float m = 0.025 + 0.02 * r3,', 'float m = 0.0125 + 0.01 * r3,'],
  petalWindInSpeed: ['gfxglsl', 'v = vec2(0.01 * (r2 - 0.5), -0.7 * m);', 'v = vec2(0.01 * (r2 - 0.5) + wx * 0.03, -0.7 * m);'],
  petalWobbleInSpeed: ['gfxglsl', 'v = vec2(0.01 * (r2 - 0.5), -0.7 * m);', 'v = vec2(0.01 * (r2 - 0.5), -0.7 * m + 0.006 * sin(t * 0.575 + f * 3.0));'],
  petalNoGust: ['gfxglsl', '- 2.4 * m * (n + s); }', '- 2.4 * m * u; }'],
  petalGustLost: ['gfxglsl', '- 2.4 * m * (n + s); }', '- 2.4 * m * s; }'],
  petalNoBase: ['gfxglsl', 'v = vec2(0.01 * (r2 - 0.5), -0.7 * m);', 'v = vec2(0.01 * (r2 - 0.5), 0.0);'],
  petalSharpGust: ['gfxglsl', 'w = 0.25 + 0.15 * h(n + 0.5)', 'w = 0.04 + 0.15 * h(n + 0.5)'],
  petalGustAllTime: ['gfxglsl', 's = smoothstep(a0, a0 + w, fract(u))', 's = smoothstep(0.0, 1.0, fract(u))'],
  petalGustInWind: ['gfxglsl', 'wx * (0.05 + 0.06 * b)', 'wx * (0.05 + 6.0 * (n + s))'],
  petalWobbleFast: ['gfxglsl', '0.036 * sin(t * 0.55 + f)', '0.036 * sin(t * 4.4 + f)'],
  dryStillRuns: ['glass', '&& params.on &&', '&&'],
  wipeIgnored: ['explore', '    if (wipe(event.clientX, event.clientY)) return; // the glass\'s finger: no turn\n', ''],
  wipeAlways: ['explore', 'if (wipe(event.clientX, event.clientY)) return;', 'if (true) return;'],
  stillRimNotStronger: ['glsl', '(0.18 + 0.32 * still) * rim', '0.18 * rim'],
  fogInCentre: ['glsl', "* (1.0 - smoothstep(0.0, 0.4, trail) * 0.85) * edge;", "* (1.0 - smoothstep(0.0, 0.4, trail) * 0.85);"],
  fogOff: ['glsl', 'if (uFog > 0.001) {', 'if (false) {'],
  flareCentreNotSpared: ['glsl', 'col += add * uK * mix(0.3, 1.0, edge);', 'col += add * uK;'],
  flareOff: ['glsl', 'if (uFlare > 0.001) {', 'if (false) {'],
  slantIgnored: ['glsl', "'  vec2 sl = vec2(uv.x + uv.y * uSlant, uv.y);'", "'  vec2 sl = uv + 0.0 * uSlant;'"],
  slantOnStill: ['glsl', "float s = StaticDrops(uv, t, frozen)", "float s = StaticDrops(uv + vec2(uv.y * uSlant, 0.0), t, frozen)"],
  ghostOff: ['glsl', 'add += g * uGhost * 0.3 * edge; }', '}'],
  ghostNotSent: ['glass', "['uGhost', p.ghost]", "['uGhost', 0]"],
  flareNotSent: ['glass', "['uFlare', p.flare]", "['uFlare', 0]"],
  dryNightRuns: ['glass', "out.on = rain > 0.005 || w > 0.005 || fog > 0.02 || out.sheen > 0.02;", 'out.on = true;'],
};
void test('odin-glass G1＋G2：每個變異都讓某一條變紅', { timeout: 900000 }, async t => {
  for (const [name, [file, from, to]] of Object.entries(MUTANTS)) {
    const src = { glass: SOURCE, explore: EXPLORE, glsl: GLSL, gfxglsl: GFX_GLSL }[file];
    assert.equal(src.split(from).length - 1, 1, `${name}: its text is in the file once`);
    const m = src.replace(from, to);
    const r = await measure(file === 'glass' ? m : SOURCE, file === 'explore' ? m : EXPLORE, file === 'glsl' ? m : GLSL, file === 'gfxglsl' ? m : GFX_GLSL);
    const bad = check(r); assert.ok(bad.length > 0, `${name}: survived`); t.diagnostic(`${name}: red (${bad.length}) ${bad[0]}`);
  }
});
