// G8L-211 畫面增強 第三段「鏡頭玻璃層」G1：在真的 Chromium（WebGL2，SwiftShader）上，用 Legacy 自己的 PostProcess（prepare／render／beforeRenderPass）
// 和 WebGL.createShaderProgram 跑出貨的 odin-glass.mjs：
// - 著色器在手機同級的 GLSL ES 3.00 編得過、連得起來（安裝時就建好）；
// - 下雨時畫面被水珠改變；主角那一圈水珠比較少（R7「近鏡頭與沉浸時水珠不可以太密到看不見主角：主角周圍 30% 清楚」），主角走到哪、那一圈跟到哪；
// - 傷害數字（Legacy 的 Damage.render，在後製之前畫）不被玻璃改到：同一幀玻璃開／關，那一塊像素完全相同（PLAN §5「UI 文字不受影響」）；
// - 乾玻璃（晴天）不跑後製：畫面和沒有玻璃層逐像素相同（PLAN §0 成本 0）；
// - 擦／轉（使用者 12/09 ①）：odin-explore 的 wipe(x, y) 回 true 時那根手指不轉鏡頭，false 時照原廠（Mobile.js:349，超過 10 px 才轉）。
// G2（PLAN §3、§5；使用者 12/09 ②④、12/10 想改點 2）：
// - 雨後（陰天）的水點在亮的石板路上也看得出：亮底上，邊緣區「看得出的點」比例要夠；
// - 起霧：邊緣變、主角那一圈明顯較淡；清晨晴天：面向太陽四周有亮光、太陽在背後兩側乾淨（12/25），主角那一圈的變化比邊緣小很多；
// - 傷害數字在清晨光暈下也不被改到。
// R7 真實水珠（2026-12-23 使用者；規格 ADD-R2.txt R2-1～4、STUDY.md，中控 12/23 看樣張的兩輪意見）：
// - 每顆是真的透鏡：裡面的風景上下顛倒（下半是上面的天、上半是下面的地），顏色取自當下的天空（中控：「不可混中性灰」）；上緣全反射＝暗、下緣亮；大顆邊緣一點點色散（省電級沒有）；
// - 太陽的亮點在反方向那一側的邊緣、小（中控：「不在正中央」）；太陽被擋住＝沒有；影子＋聚光落在水滴旁邊，亮的天空前幾乎沒有；
// - 沒有光源的暗部平均亮度與不開玻璃相差 <3%（ADD-R2 第 4 點）；夜裡的燈在霧裡散成暖色光暈，被燈照亮的地板不算燈；綠紫鬼影圓沒有了（R5）。
// R41 整合：螢幕花葉（odin-gfx-glsl PARTICLE_VS 種類 3／4）已由天氣補齊（b1298075e）退休、改世界座標批次（odin-gfx-weather.mjs，測試在 test-g211-odin-gfx-weather.mjs），
// 這裡的花瓣軌跡量測與 11 個花瓣變異一併移除；水滴、雨後水點、擦拭、霧、光暈等玻璃本體照舊。
// 每條規則下面都有變異，各自要讓某一條變紅。
import { GAME_DAY, GAME_EPOCH } from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const DASH = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const read = f => readFileSync(new URL(f, DASH), 'utf8'), FILES = { glass: 'odin-glass.mjs', explore: 'odin-explore.mjs', glsl: 'odin-glass-glsl.mjs', water: 'odin-glass-water.mjs', watergl: 'odin-glass-water-gl.mjs' };
const ORIGIN = 'http://glass.test', CW = 120, CH = 200, BW = 270, BH = 600, T = h => { const [a, b] = h.split(':').map(Number); return GAME_EPOCH + (4100 + (a + b / 60) / 24) * GAME_DAY; };

// 像素圖打包成字串傳回來（一張 65 萬個數字，一個個傳會吃掉幾百 MB）
const unpack = v => (typeof v === 'string' && v.startsWith('px:') ? new Uint8Array(Buffer.from(v.slice(3), 'base64')) : Array.isArray(v) ? v.map(unpack) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, unpack(x)])) : v);
async function measure(served = {}, part = 'all') { // served：檔名 → 改過的原始碼（變異）；part：只量整片玻璃（glass）或單獨一顆水滴（drop）
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage({ viewport: { width: 400, height: 700 } });
    const errors = []; page.on('pageerror', e => errors.push(String(e)));
    await page.route(`${ORIGIN}/**`, route => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html class="odin-fs"><body style="margin:0"><canvas></canvas><section id="win" style="position:absolute;left:0;top:0;width:400px;height:700px"><div class="console" style="position:absolute;inset:0"></div></section></body></html>' });
      if (served[path.slice(1)] !== undefined) return route.fulfill({ contentType: 'text/javascript', body: served[path.slice(1)] });
      try { return route.fulfill({ contentType: 'text/javascript', body: readFileSync(new URL(`.${path}`, DASH)) }); } catch { return route.fulfill({ status: 404, body: '' }); }
    });
    await page.goto(`${ORIGIN}/`);
    const out = unpack(await page.evaluate(async ({ CW, CH, BW, BH, MS, part }) => {
      const pack = a => { let s = ''; for (let i = 0; i < a.length; i += 32768) s += String.fromCharCode(...a.subarray(i, i + 32768)); return `px:${btoa(s)}`; };
      const { cameraFrame, installGlass, lightOnGlass } = await import('/odin-glass.mjs'), { gameSun, sunVector } = await import('/odin-gfx-sky.mjs');
      const { default: PostProcess } = await import('/vendor/rbl/Renderer/Effects/PostProcess.js');
      const { createShaderProgram } = await import('/vendor/rbl/Utils/WebGL.js');
      const canvas = document.querySelector('canvas'); canvas.width = CW; canvas.height = CH;
      const gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true });
      // 傷害數字的替身：在「目前綁著的畫布」畫一塊洋紅（Legacy 的 Damage.render 也是畫進當下的目標）
      const BOX = [6, 160, 30, 30]; // 畫面邊緣（怪物在邊上也會跳數字；邊緣的水滴最多）
      const Damage = { render() { gl.enable(gl.SCISSOR_TEST); gl.scissor(...BOX); gl.clearColor(1, 0, 1, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.disable(gl.SCISSOR_TEST); } };
      let on = true, heroAt = [0.5, 0.5], tick = 37300, cam = null; const proj = [5.24, 0, 0, 0, 0, 2.414, 0, 0, 0, 0, -1.002, -1, 0, 0, -2, 0];
      const glass = installGlass({ gl, PostProcess, Damage, createProgram: createShaderProgram, enabled: () => on, map: () => 'prontera', now: () => tick, hero: () => heroAt, camera: () => cam, projection: () => proj, clock: () => MS.night });
      const scene = createShaderProgram(gl, '#version 300 es\nin vec2 aPosition; out vec2 vUv; void main() { vUv = aPosition * 0.5 + 0.5; gl_Position = vec4(aPosition, 0.0, 1.0); }',
        '#version 300 es\nprecision highp float; in vec2 vUv; out vec4 o; uniform float uBright; void main() { vec2 c = floor(vUv * vec2(12.0, 20.0)); float k = mod(c.x + c.y, 2.0);' +
        ' vec3 a = vec3(0.2 + 0.6 * k, 0.3 + 0.5 * vUv.y, 0.8 - 0.6 * vUv.x); vec3 b = vec3(0.86, 0.84, 0.8) - 0.05 * k;' + // uBright：亮石板路（淺灰、紋路淡）
        ' vec3 d = vec3(0.10, 0.13, 0.20) * (0.7 + 0.6 * fract(sin(dot(c, vec2(12.9, 78.2))) * 437.5));' + // uBright 2：夜裡沒有燈的暗地（ADD-R2 第 4 點）
        ' o = vec4(uBright > 1.5 ? d : mix(a, b, uBright), 1.0); }');
      let bright = 0;
      const quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
      const frame = () => { // Legacy 的一幀（MapRenderer.js：prepare → 場景 → Damage.render :406 → PostProcess.render :427）
        PostProcess.prepare(gl);
        gl.useProgram(scene); gl.uniform1f(scene.uniform.uBright, bright); gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.enableVertexAttribArray(scene.attribute.aPosition); gl.vertexAttribPointer(scene.attribute.aPosition, 2, gl.FLOAT, false, 0, 0); gl.drawArrays(gl.TRIANGLES, 0, 6);
        Damage.render(); PostProcess.render(gl);
        const px = new Uint8Array(canvas.width * canvas.height * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, px); return px;
      };
      const shot = (o, w, ms = MS.night, wet = w === 'rain' ? 1 : 0, b = 0) => { on = o; bright = b; glass.force({ ms, weather: w, wet }); frame(); frame(); return { px: pack(frame()), active: glass.diagnostics().active }; };
      let res = {}; if (part !== 'drop') { res = { off: shot(false, 'rain'), rain: shot(true, 'rain'), dry: shot(true, 'clear'), box: BOX,
        fog: shot(true, 'fog', MS.noon), dawn: shot(true, 'clear', MS.dawn) };
      heroAt = [0.1, 0.5]; res.fogLeft = shot(true, 'fog', MS.noon); res.offLeft = shot(false, 'fog', MS.noon); heroAt = [0.5 + 0.21 * CH / CW, 0.616]; res.dryOnPane = shot(true, 'clear'); heroAt = [0.5, 0.5]; // 主角走到畫面左邊（鏡頭導演）：主角那一圈也不起霧
      // R7：暗部不變灰不變亮（雨夜、沒有燈的暗地，四個時刻平均）；主角那一圈水珠比較少、跟著主角走
      const many = (o, w, ms, wet, b2) => { const out1 = []; for (let i = 0; i < 4; i++) { on = o; bright = b2; glass.force({ ms, weather: w, wet }); for (let k = 0; k < 2; k++) { tick += 500; frame(); } out1.push(pack(frame())); } return out1; };
      res.dark = { on: many(true, 'rain', MS.night, 1, 2), off: many(false, 'rain', MS.night, 1, 2) };
      heroAt = [0.5, 0.5]; res.rainMid = many(true, 'rain', MS.noon, 1, 1); heroAt = [0.12, 0.5]; res.rainLeft = many(true, 'rain', MS.noon, 1, 1); heroAt = [0.5, 0.5]; res.rainOff = many(false, 'rain', MS.noon, 1, 1);
      // 清晨平視正對著太陽、主角剛好站在太陽前面：太陽四周有亮霧、主角那一圈少很多
      { const sun = gameSun(MS.dawn), a = sun.az * Math.PI / 180, right = [Math.cos(a), 0, -Math.sin(a)], fwd = [Math.sin(a), 0, Math.cos(a)]; cam = [right[0], 0, -fwd[0], 0, right[1], -1, 0, 0, right[2], 0, -fwd[2], 0, 0, 0, 0, 1]; heroAt = lightOnGlass(cameraFrame(cam), sunVector(sun.elev, sun.az), proj).at; res.sunAt = heroAt; res.facing = shot(true, 'clear', MS.dawn); res.facingOff = shot(false, 'clear', MS.dawn); cam = null; heroAt = [0.5, 0.5]; } }
      // R7：單獨一顆大水滴（BW×BH，半徑 0.1＝60 px）畫在指定的景上：裡面看到什麼、邊緣、亮點、影子
      const { createWaterLayer } = await import('/odin-glass-water-gl.mjs'), { GLASS_VS } = await import('/odin-glass-glsl.mjs');
      canvas.width = BW; canvas.height = BH; const size = [BW / BH, 1], sceneTex = gl.createTexture(); if (part !== 'drop') res.brightOff = shot(false, 'cloudy', MS.night, 1, 1); if (part !== 'drop') res.after = [1, 2, 3, 4, 5].map(() => { shot(true, 'clear'); return shot(true, 'cloudy', MS.night, 1, 1); }); // 雨後陰天、亮石板路；乾了再濕＝水珠換一種排法，量五種
      if (part !== 'glass') {
      const fill = p => { gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.enableVertexAttribArray(p.attribute.aPosition); gl.vertexAttribPointer(p.attribute.aPosition, 2, gl.FLOAT, false, 0, 0); gl.drawArrays(gl.TRIANGLES, 0, 6); };
      const layer = createWaterLayer({ gl, createProgram: createShaderProgram, fill }), copy = createShaderProgram(gl, GLASS_VS, '#version 300 es\nprecision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uT; void main() { o = texture(uT, vUv); }');
      const one = (paint, o = {}) => { // paint(u, v)：景的顏色 0～1；o：draw 的參數；回那一張的像素
        const px = new Uint8Array(BW * BH * 4); for (let y = 0; y < BH; y++) for (let x = 0; x < BW; x++) { const c = paint((x + 0.5) / BW, (y + 0.5) / BH); for (let k = 0; k < 3; k++) px[(y * BW + x) * 4 + k] = c[k] * 255; px[(y * BW + x) * 4 + 3] = 255; }
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, sceneTex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, BW, BH, 0, gl.RGBA, gl.UNSIGNED_BYTE, px); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
        gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); layer.shrink(gl, sceneTex, BW, BH, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, BW, BH); gl.useProgram(copy); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, sceneTex); gl.uniform1i(copy.uniform.uT, 0); fill(copy);
        const [dx, dy, r] = o.drop ?? [0.225, 0.5, 0.1]; layer.data.fill(0); layer.data.set([dx, dy, r, 0.06], 0); layer.data.set([0, 1, 0, 0], layer.cap * 4);
        layer.draw(gl, { n: 1, beads: 0, size, px: 1 / BH, fine: 1, hero: [9, 9], spare: 1, wipe: null, k: 1, up: [0, 1, 0], sun: [0, 0, 1], sunAt: [0.5, 0.5], sunCol: [0, 0, 0], sky: [0.4, 0.45, 0.5], skyIn: 1, lamp: [0, 0, 0], glow: null, glowMax: 3, veil: 0, cast: 0, time: 0, wet: 1, dense: 1, pushed: 0, life: 0, ...o });
        const out2 = new Uint8Array(BW * BH * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, BW, BH, gl.RGBA, gl.UNSIGNED_BYTE, out2); return pack(out2); };
      const land = (_u, v) => (v > 0.5 ? [1, 0.62, 0.42] : [0.12, 0.2, 0.08]), grey = () => [0.5, 0.5, 0.5], split = u => (u > 0.5 ? [0.95, 0.95, 0.95] : [0.05, 0.05, 0.05]), dim = () => [0.10, 0.10, 0.12], sky = () => [0.86, 0.9, 0.96];
      const l3 = v => { const n = Math.hypot(...v); return v.map(x => x / n); }, sun = { sun: l3([0.35, 0.35, 1]), sunAt: [0.95, 0.9], sunCol: [1, 0.9, 0.7] }, dark1 = (u, v) => (u > 0.8 && v > 0.75 ? [1, 1, 1] : [0.10, 0.10, 0.12]), blocked = dim;
      const turned = f => { const x = gl.getExtension('WEBGL_provoking_vertex'); if (!x) return null; layer.corner(true); x.provokingVertexWEBGL(x.FIRST_VERTEX_CONVENTION_WEBGL); try { return f(); } finally { x.provokingVertexWEBGL(x.LAST_VERTEX_CONVENTION_WEBGL); layer.corner(false); } }; // 瀏覽器改拿三角形第一個角的值（phone-lab ?ab=corner）
      res.one = { land: one(land), landLite: one(split, { fine: 0 }), grey: one(grey), split: one(split), sun: one(dark1, sun), noSun: one(dark1), sunHidden: one(blocked, sun), hidden0: one(blocked), castDark: one(dark1, { ...sun, cast: 2.2, drop: [0.25, 0.55, 0.05] }), castDark0: one(dark1, { ...sun, drop: [0.25, 0.55, 0.05] }), castSky: one(sky, { ...sun, cast: 2.2, drop: [0.25, 0.55, 0.05] }), castSky0: one(sky, { ...sun, drop: [0.25, 0.55, 0.05] }),
        streaks: one((u, v) => (v > 0.94 && Math.floor(u * 45) % 2 ? [0.95, 0.95, 0.95] : [0.2, 0.25, 0.15]), { skyIn: 0, sky: [0, 0, 0], drop: [0.225, 0.97, 0.1] }), skyLow: one(dim, { skyIn: 0, sky: [0.5, 0.5, 0.5], drop: [0.225, 0.15, 0.1] }), skyHigh: one(dim, { skyIn: 0, sky: [0.5, 0.5, 0.5], drop: [0.225, 0.85, 0.1] }),
        beads: one(dim, { n: 0, beads: 5600, time: 100 }), beadsFirst: turned(() => one(dim, { n: 0, beads: 5600, time: 100 })), beadsSave: one(dim, { n: 0, beads: 5600, share: 0.43, time: 100 }), beads0: one(dim, { n: 0 }) };
      // R7：夜裡的燈在霧裡散成暖色光暈；一樣亮但不夠黃的地板不算燈
      const { HAZE_FS } = await import('/odin-glass-water-gl.mjs'), hz = createShaderProgram(gl, GLASS_VS, HAZE_FS), lamp = c => { const px = new Uint8Array(BW * BH * 4); for (let y = 0; y < BH; y++) for (let x = 0; x < BW; x++) { const inLamp = Math.abs(x / BW - 0.5) * size[0] < 0.03 && Math.abs(y / BH - 0.6) < 0.045, v = inLamp ? c : [0.10, 0.13, 0.22]; for (let k = 0; k < 3; k++) px[(y * BW + x) * 4 + k] = v[k] * 255; px[(y * BW + x) * 4 + 3] = 255; }
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, sceneTex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, BW, BH, 0, gl.RGBA, gl.UNSIGNED_BYTE, px); const t = layer.shrink(gl, sceneTex, BW, BH, 1); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, BW, BH); gl.useProgram(hz); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(hz.uniform.uS, 0); gl.uniform3f(hz.uniform.uLampC, 1.5, 0.93, 0.4); fill(hz);
        const o2 = new Uint8Array(BW * BH * 4); gl.readPixels(0, 0, BW, BH, gl.RGBA, gl.UNSIGNED_BYTE, o2); return pack(o2); };
      res.lamp = { on: lamp([0.74, 0.73, 0.55]), floor: lamp([0.80, 0.66, 0.56]) };
      }
      // 擦／轉：odin-explore 的鏡頭拖曳
      const { createOdinExplore } = await import('/odin-explore.mjs');
      const looks = []; let wipe = false;
      createOdinExplore({ win: document.getElementById('win'), charId: () => 7, viewerToken: () => 't', storage: null, look: (x, y) => looks.push(x === null ? null : [x, y]), wipe: () => wipe,
        post: () => Promise.resolve({}), commands: { subscribe() { return () => {}; } } });
      window.__wipe = v => { wipe = v; looks.length = 0; };
      window.__looks = () => looks.slice();
      return res;
    }, { CW, CH, BW, BH, part, MS: { night: T('23:00'), noon: T('12:00'), dawn: T('06:25') } }));
    const drag = async wipe => { // 右半邊（不是搖桿區）、離邊 >20 px：按下、拖 60 px、放開
      await page.evaluate(v => window.__wipe(v), wipe);
      await page.mouse.move(300, 300); await page.mouse.down(); await page.mouse.move(330, 300, { steps: 3 }); await page.mouse.move(360, 300, { steps: 3 }); await page.mouse.up();
      return page.evaluate(() => window.__looks());
    };
    if (part !== 'drop') { out.turnFree = await drag(false); out.turnWipe = await drag(true); }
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
const marks = (a, b, fn, w = CW, h = CH) => { let k = 0, n = 0; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (fn(x, y)) { const i = (y * w + x) * 4; n++; if (Math.abs((a[i] + a[i + 1] + a[i + 2]) - (b[i] + b[i + 1] + b[i + 2])) / 3 > 24) k++; } return k / n; };
// 單獨一顆水滴（中心 cx, cy、半徑 r，都是畫布高的比例）裡某一塊的平均色：fn(dx, dy)＝離中心幾個半徑
const inDrop = (px, fn, [cx, cy, r] = [0.225, 0.5, 0.1]) => { const s = [0, 0, 0]; let n = 0; for (let y = 0; y < BH; y++) for (let x = 0; x < BW; x++) { const dx = ((x + 0.5) / BH - cx) / r, dy = ((y + 0.5) / BH - cy) / r; if (!fn(dx, dy)) continue; const i = (y * BW + x) * 4; for (let k = 0; k < 3; k++) s[k] += px[i + k]; n++; } return s.map(v => v / Math.max(1, n)); };
const L3 = c => (c[0] + c[1] + c[2]) / 3;
const outer = (x, y, w, h) => Math.hypot(x / w * 2 - 1, y / h * 2 - 1) > 0.9; // 畫面四周那一圈（使用者 12/24：中間吹乾淨、水減半，所以只在四周量）
const stillDrops = r => r.after.reduce((s, a) => s + marks(a.px, r.brightOff.px, (x, y) => outer(x, y, BW, BH), BW, BH), 0) / r.after.length;
const AFTER_MIN = 0.009; // 亮石板路上雨後水點「看得出的點」比例下限。R7：量的畫布放大到 270×600（120×200 時一顆不到一個像素）。12/24 使用者要水減半：同一圈實量 舊 0.0228 → 新 0.0099，下限取舊的四成
function check(r) {
  const bad = [];
  if (r.errors.length) bad.push(`page errors: ${r.errors[0]}`);
  if (r.one) checkDrop(r, bad); if (r.rain) checkGlass(r, bad); return bad;
}
function checkGlass(r, bad) {
  const [bx, by, bw, bh] = r.box, inBox = (x, y) => x >= bx && x < bx + bw && y >= by && y < by + bh;
  const e = diff(r.rain.px, r.off.px, edge), c = diff(r.rain.px, r.off.px, (x, y) => centre(x, y) && !inBox(x, y));
  if (!r.rain.active) bad.push('rain: the glass is not active');
  if (!(e > 3)) bad.push(`rain: the edge is not changed by the drops (${e.toFixed(2)})`);
  if (!(c > 0)) bad.push(`rain: no drops in the centre at all (${c.toFixed(2)})`);
  // 四周那一圈的下限 0.0095＝舊玻璃同一圈 0.0197 的一半（12/24 水減半；新玻璃實量 0.0125）。R7：主角那一圈看得出的水珠不到外面的一半；主角走到左邊，清楚的那一圈跟過去
  const drops = (list, off, cx) => { const near = (x, y) => Math.hypot((x / CW - cx) * (CW / CH), y / CH - 0.5) < 0.11, far = (x, y) => outer(x, y, CW, CH) && Math.hypot((x / CW - cx) * (CW / CH), y / CH - 0.5) > 0.36, m = fn => list.reduce((s, px, i) => s + marks(px, off[i], fn), 0) / list.length; return [m(near), m(far)]; };
  const mid = drops(r.rainMid, r.rainOff, 0.5), left = drops(r.rainLeft, r.rainOff, 0.12);
  if (!(mid[1] > 0.0095 && mid[0] < mid[1] * 0.5)) bad.push(`rain: the hero is not kept clear (marks ${mid[0].toFixed(3)} near, ${mid[1].toFixed(3)} away)`);
  if (!(left[0] < left[1] * 0.2)) bad.push(`rain: the clear place does not follow the hero (marks ${left[0].toFixed(3)} near, ${left[1].toFixed(3)} away)`);
  // ADD-R2 第 4 點：沒有光源的暗部，平均亮度與不開玻璃相差 <3%
  { const m = list => list.reduce((s, px) => s + lum(px, (x, y) => !inBox(x, y)), 0) / list.length, on1 = m(r.dark.on), off1 = m(r.dark.off); if (!(Math.abs(on1 / off1 - 1) < 0.03)) bad.push(`dark: the wet glass changes the unlit dark from ${off1.toFixed(2)} to ${on1.toFixed(2)} (${((on1 / off1 - 1) * 100).toFixed(1)}%, want within 3%)`); }
  const d = diff(r.rain.px, r.off.px, inBox);
  if (d !== 0) bad.push(`rain: the damage numbers' box changed (${d.toFixed(2)})`);
  // 使用者 12/17：乾玻璃淡淡看得到斜反光（夜裡也有），主角那一圈不蓋
  if (!r.dry.active) bad.push('dry: the glass pass does not run');
  const dryAll = diff(r.dry.px, r.off.px, () => true), dryHero = diff(r.dryOnPane.px, r.off.px, (x, y) => Math.hypot((x / CW - 0.5) * (CW / CH) - 0.21, (y / CH - 0.616) * 1.25) < 0.12); // 主角剛好走到斜反光底下
  if (!(dryAll > 0.2 && dryAll < 8)) bad.push(`dry: the pane is invisible or too strong (${dryAll.toFixed(2)})`);
  if (dryHero !== 0) bad.push(`dry: the pane covers the hero (${dryHero.toFixed(2)})`);
  // G2
  const after = stillDrops(r);
  if (!(after > AFTER_MIN)) bad.push(`after rain on bright stone: the still drops are hard to see (${after.toFixed(4)} ≤ ${AFTER_MIN})`);
  const fe = diff(r.fog.px, r.off.px, rim), fc = diff(r.fog.px, r.off.px, (x, y) => centre(x, y) && !inBox(x, y));
  if (!(fe > 8)) bad.push(`fog: the edge is not misted (${fe.toFixed(2)})`);
  // R2（使用者 12/17：霧天整片起霧、角色周圍明顯較淡）：主角那圈不再是 0，改驗「明顯較淡」＝≤ 邊緣霧的 25%（R6 實量 14%）
  if (!(fc < fe * 0.25)) bad.push(`fog: the hero's circle is not clearly lighter than the edge (${fc.toFixed(2)} of ${fe.toFixed(2)})`);
  const nearHero = (x, y) => Math.hypot((x / CW - 0.1) * (CW / CH), (y / CH - 0.5) * 1.25) < 0.08, fl = diff(r.fogLeft.px, r.offLeft.px, nearHero);
  if (!(fl < fe * 0.25)) bad.push(`fog: the hero at the left edge is not clearly lighter than the edge (${fl.toFixed(2)} of ${fe.toFixed(2)}; R6 實量 11%)`);
  const side = f => (x, y) => (f > 0 ? x > CW * 0.85 : x < CW * 0.15) && y > CH * 0.3 && y < CH * 0.95, add1 = f => lum(r.dawn.px, side(f)) - lum(r.off.px, side(f)); // 清晨晴天、鏡頭朝北（太陽在背後）：四周乾淨（使用者 12/25「大晴天，擋風玻璃四周卻有霧氣」；原本這裡量到的右側變亮就是那層霧）。面向太陽的光暈看下面 facing
  if (!(Math.abs(add1(1)) < 1 && Math.abs(add1(-1)) < 1)) bad.push(`clear dawn, the sun behind: the sides are misted (right ${add1(1).toFixed(1)}, left ${add1(-1).toFixed(1)})`);
  const de = diff(r.dawn.px, r.off.px, edge), dc = diff(r.dawn.px, r.off.px, (x, y) => centre(x, y) && !inBox(x, y));
  if (!(dc < de * 0.5)) bad.push(`dawn: the hero's circle is not spared (centre ${dc.toFixed(2)} edge ${de.toFixed(2)})`);
  if (!r.dawn.active) bad.push('dawn: the glass is not active');
  const db = diff(r.dawn.px, r.off.px, inBox);
  if (db !== 0) bad.push(`dawn: the damage numbers' box changed (${db.toFixed(2)})`);
  if (!r.turnFree.some(p => p !== null)) bad.push('wipe false: the drag did not turn the camera');
  if (r.turnWipe.some(p => p !== null)) bad.push('wipe true: the drag turned the camera');
  { const far = (lo, hi) => (x, y) => { const d1 = Math.hypot((x / CW - r.sunAt[0]) * (CW / CH), y / CH - r.sunAt[1]); return d1 >= lo && d1 < hi && !inBox(x, y); }, add = fn => lum(r.facing.px, fn) - lum(r.facingOff.px, fn), hero = add(far(0, 0.06)), ring = add(far(0.20, 0.26)), away = add(far(0.5, 0.6)); r.facingSaid = [hero, ring, away];
    if (!(ring > 30 && ring > away + 5)) bad.push(`facing the sun: no light around it (+${ring.toFixed(1)}, far away +${away.toFixed(1)})`); if (!(hero < ring)) bad.push(`facing the sun: the hero is not spared (+${hero.toFixed(1)}, around +${ring.toFixed(1)})`); }
}
// R7：單獨一顆水滴、細水珠、燈火
function checkDrop(r, bad) {
  // 上下顛倒：下半看到上面的橘色天、上半看到下面的深綠地；顏色是天的顏色，不是灰
  { const o = r.one, low = inDrop(o.land, (x, y) => Math.hypot(x, y) < 0.8 && y < -0.35), high = inDrop(o.land, (x, y) => Math.hypot(x, y) < 0.8 && y > 0.35);
    if (!(L3(low) > 2.2 * L3(high))) bad.push(`drop: the picture inside is not upside down (low ${low.map(Math.round)}, high ${high.map(Math.round)})`);
    if (!(low[0] > 200 && low[0] / low[2] > 1.7)) bad.push(`drop: its bright half is not the colour of the sky (${low.map(Math.round)}, sky 255,158,107)`);
    const body = L3(inDrop(o.grey, (x, y) => Math.hypot(x, y) < 0.4)), rimOf = s => { let m = 255; for (let d = 0.7; d < 1.3; d += 0.016) m = Math.min(m, L3(inDrop(o.grey, (x, y) => Math.abs(x) < 0.12 && s * y > d && s * y < d + 0.02))); return m; }, top = rimOf(1), bottom = rimOf(-1); // 沿著正中間往上、往下找最暗的一格（水滴是蛋形，邊不在剛好 1 倍半徑）
    if (!(top < body * 0.65 && bottom > body * 0.85)) bad.push(`drop: the rim is not dark above and clear below (top ${top.toFixed(0)}, bottom ${bottom.toFixed(0)}, middle ${body.toFixed(0)})`);
    const fringe = px => { let m = 0; for (let y = 0; y < BH; y++) for (let x = 0; x < BW; x++) { const i = (y * BW + x) * 4; if (Math.hypot((x + 0.5) / BH - 0.225, (y + 0.5) / BH - 0.5) < 0.098) m = Math.max(m, Math.abs(px[i] - px[i + 2])); } return m; };
    if (!(fringe(o.split) > 15 && fringe(o.landLite) <= 3)) bad.push(`drop: colour fringe ${fringe(o.split)} on the standard level, ${fringe(o.landLite)} on the light one (want > 15 and none)`);
    // 太陽（右上、在前面）：亮點在左下的邊緣，小
    const spot = (a, b, of = 0) => { let sx = 0, sy = 0, n = 0, top = 110; if (of) { let m = 0; for (let i = 0; i < a.length; i += 4) m = Math.max(m, a[i] - b[i]); top = m * of; } for (let y = 0; y < BH; y++) for (let x = 0; x < BW; x++) { const dx = ((x + 0.5) / BH - 0.225) / 0.1, dy = ((y + 0.5) / BH - 0.5) / 0.1, i = (y * BW + x) * 4; if (Math.hypot(dx, dy) < 1 && a[i] - b[i] > top) { sx += dx; sy += dy; n++; } } return { x: sx / n, y: sy / n, n: n / (Math.PI * 3600) }; }, g = spot(o.sun, o.noSun, 0.9), h = spot(o.sunHidden, o.hidden0);
    if (!(g.n > 0.002 && g.n < 0.04 && g.x < -0.25 && g.y < -0.25 && Math.hypot(g.x, g.y) > 0.55)) bad.push(`drop: the sun's spot is not a small one at the far edge (${JSON.stringify(g)})`);
    if (!(h.n < 0.001)) bad.push(`drop: a sun behind a wall still sparkles (${h.n.toFixed(4)} of the drop)`);
    // 影子＋聚光：落在水滴左下方的旁邊；暗的地方看得到，亮的天空前幾乎沒有
    const beside = (px, base) => { let up = 0, down = 0, where = 0; for (let y = 0; y < BH; y++) for (let x = 0; x < BW; x++) { const dx = ((x + 0.5) / BH - 0.25) / 0.05, dy = ((y + 0.5) / BH - 0.55) / 0.05, i = (y * BW + x) * 4, v = (px[i] + px[i + 1] + px[i + 2] - base[i] - base[i + 1] - base[i + 2]) / 3; if (Math.hypot(dx, dy) < 1.05 || Math.hypot(dx, dy) > 3.2) continue; if (v > up) { up = v; where = Math.hypot(dx, dy); } down = Math.min(down, v); } return [up, down, where]; }, D = beside(o.castDark, o.castDark0), S = beside(o.castSky, o.castSky0);
    if (!(D[0] > 12 && D[1] < -2 && D[2] > 1.3 && D[2] < 2.4)) bad.push(`drop: no light and shadow beside it on the dark ground (brightest +${D[0].toFixed(0)} at ${D[2].toFixed(2)} radii, darkest ${D[1].toFixed(0)})`);
    if (!(S[1] > -14)) bad.push(`drop: its shadow dirties the bright sky (${S[1].toFixed(0)})`);
    // 俯視（畫面裡沒有天）：畫面外上方只取糊的，最上緣的雨絲不會在水滴裡拉成直紋；水滴下緣接得到天光，畫面下方的也有
    { const at = [0.225, 0.97, 0.1], cols = Array.from({ length: 24 }, (_, i) => L3(inDrop(o.streaks, (x, y) => x > -0.6 + i * 0.05 && x < -0.55 + i * 0.05 && y < -0.45 && y > -0.8, at))), wave = cols.slice(1).reduce((s, v, i) => s + Math.abs(v - cols[i]), 0) / 23, low1 = c => L3(inDrop(c === 0.15 ? o.skyLow : o.skyHigh, (x, y) => Math.abs(x) < 0.4 && y < -0.5 && y > -0.85, [0.225, c, 0.1]));
      if (!(wave < 12)) bad.push(`looking down: the top of the picture is drawn out into stripes in the drop (${wave.toFixed(1)} from column to column)`); if (!(low1(0.15) > 40 && low1(0.15) > low1(0.85) * 0.4)) bad.push(`looking down: a drop low on the picture has no light on its lower side (${low1(0.15).toFixed(0)}, high on the picture ${low1(0.85).toFixed(0)})`); r.said2 = { wave: +wave.toFixed(2), low: [low1(0.15), low1(0.85)].map(Math.round) }; }
    // 省電（畫幾成）：留下的細水珠和標準的同一批、同樣的位置，上半下半一樣稀（疊在別顆下面的，少了上面那顆才露出來：容 4%）
    const seen1 = px => { const m = new Set(); for (let i = 0; i < px.length; i += 4) if (Math.abs(px[i] + px[i + 1] + px[i + 2] - o.beads0[i] - o.beads0[i + 1] - o.beads0[i + 2]) > 24) m.add(i / 4); return m; }, all = seen1(o.beads), few = seen1(o.beadsSave), moved = [...few].filter(i => !all.has(i)).length, half = m => [...m].filter(i => i >= BW * BH / 2).length;
    if (!o.beadsFirst || o.beadsFirst.some((v, i) => v !== o.beads[i])) bad.push(`beads: not the same picture when the browser takes the first corner of a triangle (${o.beadsFirst ? seen1(o.beadsFirst).size : 'no such switch'}; ${all.size} otherwise)`);
    if (!(all.size > 1200 && moved < few.size * 0.04)) bad.push(`beads: with fewer of them the others move (${moved} pixels of ${few.size} are new; ${all.size} on the standard level)`);
    if (!(Math.abs(few.size / all.size - 0.43) < 0.1 && Math.abs(half(few) / few.size - half(all) / all.size) < 0.08)) bad.push(`beads: not thinned evenly (${few.size} of ${all.size}; upper half ${(half(few) / few.size).toFixed(2)}, was ${(half(all) / all.size).toFixed(2)})`);
    r.said = { beads: [all.size, few.size, moved], low: low.map(Math.round), high: high.map(Math.round), rim: [top, bottom, body].map(Math.round), fringe: [fringe(o.split), fringe(o.landLite)], spot: g, hidden: h.n, beside: D.map(v => +v.toFixed(2)), sky: S.map(v => +v.toFixed(2)) }; }
  // 夜裡的燈：旁邊一圈是暖色的光；一樣亮的地板沒有
  { const ring = px => { const s = [0, 0, 0]; let n = 0; for (let y = 0; y < BH; y++) for (let x = 0; x < BW; x++) { const d1 = Math.hypot((x / BW - 0.5) * (BW / BH), y / BH - 0.6); if (d1 < 0.09 || d1 > 0.13) continue; const i = (y * BW + x) * 4; for (let k = 0; k < 3; k++) s[k] += px[i + k]; n++; } return s.map(v => v / n); }, a = ring(r.lamp.on), f = ring(r.lamp.floor);
    if (!(a[0] > a[2] * 1.3 && L3(a) > 1.8 * L3(f))) bad.push(`night: the lamp has no warm halo in the mist (${a.map(Math.round)}; a lit floor ${f.map(Math.round)})`); r.said.lamp = [a.map(Math.round), f.map(Math.round)]; }
}

void test('odin-glass G1＋G2＋R7：真 WebGL 上編得過；水滴裡上下顛倒、顏色取自天空、上暗下亮、色散、亮點在反側邊緣、影子只在暗處；主角周圍清楚且跟著走；暗部不變灰；燈火暖色光暈；霧在邊緣；清晨晴天四周乾淨、面向太陽有光暈；傷害數字不被改；wipe 時不轉鏡頭', { timeout: 180000 }, async t => {
  const r = await measure();
  t.diagnostic(`edge ${diff(r.rain.px, r.off.px, edge).toFixed(2)} centre ${diff(r.rain.px, r.off.px, centre).toFixed(2)} looks free ${r.turnFree.length} wipe ${r.turnWipe.length}`);
  t.diagnostic(`after(bright) marks ${stillDrops(r).toFixed(4)} fog rim ${diff(r.fog.px, r.off.px, rim).toFixed(2)} fog centre ${diff(r.fog.px, r.off.px, centre).toFixed(2)} fog hero-left ${diff(r.fogLeft.px, r.offLeft.px, (x, y) => Math.hypot((x / CW - 0.1) * (CW / CH), (y / CH - 0.5) * 1.25) < 0.08).toFixed(2)} dawn edge ${diff(r.dawn.px, r.off.px, edge).toFixed(2)} dawn centre ${diff(r.dawn.px, r.off.px, centre).toFixed(2)} dawn sun side ${(lum(r.dawn.px, (x, y) => x > CW * 0.7 && y > CH * 0.85) - lum(r.off.px, (x, y) => x > CW * 0.7 && y > CH * 0.85)).toFixed(2)}`);
  const bad = check(r); t.diagnostic(`R7 ${JSON.stringify({ ...r.said, ...r.said2, facing: r.facingSaid })}`); assert.deepEqual(bad, []);
});

// 每個變異：FILES 裡一段原文換掉（原文必須剛好出現一次），要讓上面某一條變紅。最後的 'drop'＝只量單獨一顆水滴那一半。
const MUTANTS = {
  damageNotDeferred: ['glass', 'if (active && registered) { deferred = args; return undefined; }', ''],
  mistOnClearDawn: ['glass', '0.3 * dawn * gloom', '0.3 * dawn'],
  paneOff: ['glass', 'const dry = p.pane > 0.001,', 'const dry = false,'], // 12/22：斜帶改成環境倒影（光圖），下面兩條同步換錨點
  paneOnHero: ['glsl', 'add = L.rgb * uSheen * edge; }', 'add = L.rgb * uSheen; }'],
  paneNotSent: ['glass', 'g.uniform1f(m.uPane, K.pane);', 'g.uniform1f(m.uPane, 0);'],
  wipeIgnored: ['explore', 'rubber = wipe(event.clientX, event.clientY);', 'rubber = false;'],
  wipeAlways: ['explore', 'rubber = wipe(event.clientX, event.clientY);', 'rubber = true;'],
  fogInCentre: ['glsl', '(uFilm + uMist * 0.95) * mix(0.12, 1.0, wind)', '(uFilm + uMist * 0.95)'],
  fogOff: ['glsl', 'if (uFog + uFilm + uMist + uGlowOn > 0.001) {', 'if (false) {'],
  flareCentreNotSpared: ['glsl', ' * uK * mix(0.3, 1.0, edge);', ' * uK;'],
  flareOff: ['glsl', 'if (uFlare > 0.001) add +=', 'if (false) add +='],
  flareNotSent: ['glass', "['uFlare', p.flare * (1 - p.wet)]", "['uFlare', 0]"],
  dryNightStops: ['glass', ' || out.pane > 0.02;', ';'],
  // R7 真實水珠
  notUpsideDown: ['watergl', 'm = refract(V, -N, 1.333);', 'm = refract(V, vec3(N.xy, -N.z), 1.333);', 'drop'],
  greySky: ['watergl', 'c = mix(c, uSky, (1.0 - uSkyIn) * smoothstep(1.0, 1.4, u.y)', 'c = mix(c, uSky, smoothstep(0.5, 0.9, u.y)', 'drop'],
  stripes: ['watergl', 'l + 3.5 * smoothstep(0.97, 1.12, u.y))', 'l)', 'drop'],
  darkBelow: ['watergl', 'smoothstep(0.02, 0.27, d.y - V.y)', 'smoothstep(0.02, 0.27, d.y)', 'drop'],
  noRim: ['watergl', 'mix(0.66, 0.81, smoothstep(-0.7, 0.75,', 'mix(0.45, 0.45, smoothstep(-0.7, 0.75,', 'drop'],
  rimAllRound: ['watergl', 'mix(0.66, 0.81, smoothstep(-0.7, 0.75,', 'mix(0.81, 0.81, smoothstep(-0.7, 0.75,', 'drop'],
  noFringe: ['watergl', '{ col.r = env(refract(V, -N, 1.333 - 0.009 * uFine)).r; col.b = env(refract(V, -N, 1.333 + 0.012 * uFine)).b; }', '{ }', 'drop'],
  fringeOnLite: ['watergl', 'if (uFine > 0.01 && k.x > 0.0058) { col.r = env(refract(V, -N, 1.333 - 0.009 * uFine)).r;', 'if (k.x > 0.0058) { col.r = env(refract(V, -N, 1.324)).r;', 'drop'],
  thinBottomUp: ['watergl', 'uint(nth) * 7919U %', 'uint(nth) %', 'drop'],
  thinMoves: ['watergl', 'Math.sqrt(beads * o.size[0] / o.size[1])', 'Math.sqrt(beads * share * o.size[0] / o.size[1])', 'drop'],
  cornerStays: ['watergl', "BEAD_VS.replace('if (corner < 2) return;', 'if (corner > 0) return;')", 'BEAD_VS', 'drop'],
  spotInMiddle: ['watergl', '-to * max(0.70, min(0.88,', '-to * min(0.20, min(0.88,', 'drop'],
  spotThroughWalls: ['watergl', 'return uSunC.r <= 0.0 || uSd.z < 0.05 ||', 'return uSunC.r <= 0.0 || uSd.z < 2.0 ||', 'drop'],
  noCast: ['watergl', '&& o.cast > 0)', '&& false)', 'drop'],
  castUnderDrop: ['watergl', 'clamp(l, R * 1.45, 0.06)', '0.0', 'drop'],
  castDirtiesSky: ['watergl', '0.26 * sh * dim * dim)', '0.5 * sh)', 'drop'],
  dropsOnHero: ['watergl', 'R = mix(A.z, min(A.z, 0.0072) * (1.0 - smoothstep(uHero.z - 0.08, uHero.z, B.x)), hero);', 'R = A.z;'],
  heroPlaceFixed: ['glass', 'hero: h, spare: GLASS.spare,', 'hero: [0.5, 0.5], spare: GLASS.spare,'],
  darkLifted: ['glsl', 'lin = lin * t1 + texture(uHaze, vUv).rgb * (1.0 - t1);', 'lin = lin * t1 + (texture(uHaze, vUv).rgb + 0.04) * (1.0 - t1);'],
  lampsNoHalo: ['watergl', 'if (uLampC.r > 0.0) f +=', 'if (false) f +=', 'drop'],
  floorIsLamp: ['watergl', ' * max((1.0 - smoothstep(0.09, 0.15, c.r - c.g)), (1.0 - smoothstep(0.30, 0.45, c.b / max(c.r, 0.01))));', ';', 'drop'],
};
// 省力玻璃（12/24 FPS-L1，預設）全畫面不走 COMP_FS：只改到舊合成那幾行的變異在新玻璃上不會紅，退回舊玻璃（lean＝false）再驗一次。新舊畫面一樣由 test-g211-odin-glass-lean.mjs 逐點比
const oldPane = served => { const f = 'odin-glass.mjs', k = 'lean = () => true })', s = served[f] ?? read(f); assert.equal(s.split(k).length, 2, 'the lean switch is in odin-glass.mjs once'); return { ...served, [f]: s.replace(k, 'lean = () => false })') }; };
void test('odin-glass G1＋G2＋R7：每個變異都讓某一條變紅', { timeout: 1500000 }, async t => {
  const survived = [];
  for (const [name, [file, from, to, only]] of Object.entries(MUTANTS)) {
    if (process.env.GLASS_MUTANTS && !process.env.GLASS_MUTANTS.split(',').includes(name)) continue; // 分段跑（同 test-g211-odin-glass-wipe.mjs）；沒設＝全部
    const src = read(FILES[file]); assert.equal(src.split(from).length - 1, 1, `${name}: its text is in the file once`);
    const served = { [FILES[file]]: src.replace(from, () => to) }; let bad = check(await measure(served, only ?? 'glass')); if (!bad.length) bad = check(await measure(oldPane(served), only ?? 'glass')); if (bad.length) t.diagnostic(`${name}: red (${bad.length}) ${bad[0]}`); else survived.push(name);
  }
  assert.deepEqual(survived, [], 'survived');
});
