// G8L-211 電腦上水珠全黑（12/29 正式機）：電腦（DPR 不到 2）的畫布有 4 倍取樣，玻璃「疊上去」時從這種畫布縮著 blit、或 blit 到格式不同的貼圖，WebGL 都不准（INVALID_OPERATION），貼圖留全黑，水珠就是黑的。
// 四邊的彎折是同尺寸 blit：出貨的畫布不帶 alpha、格式剛好一樣，所以沒壞（Intel Arc 實測）；畫布實際存成 RGBA 的環境會壞，這裡用帶 alpha 的畫布驗。
// 其他玻璃測試的畫布都寫死 antialias: false，所以抓不到。這一支照出貨的方式開畫布（odin-rbl-context.mjs contextOptions → Legacy Utils/WebGL.js getContext），DPR 1／1.25／1.5／2 各畫雨天、晴天，
// 和同樣大小、沒有多重取樣的畫布同一刻比：沒有 GL 錯誤、沒有多出來的黑點、畫面幾乎一樣。DPR 不到 2 而瀏覽器沒給多重取樣＝沒驗到，直接算紅（不略過）。
import assert from 'node:assert/strict'; import { readFileSync, writeFileSync } from 'node:fs'; import test from 'node:test';
import { GAME_DAY, GAME_EPOCH } from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
const DASH = new URL('../ops/ro-stack/dashboard/', import.meta.url), read = f => readFileSync(new URL(f, DASH), 'utf8'), ORIGIN = 'http://msaa.test', T = h => GAME_EPOCH + (4100 + h / 24) * GAME_DAY;
const contextOptions = new Function(`return ${/contextOptions = (\(dpr[\s\S]*?undefined\));/.exec(read('odin-rbl-context.mjs'))[1]}`)(); // 模組一載入就要整個遊戲，只取這支純函式的原文
const DPRS = [1, 1.25, 1.5, 2], CASES = { 雨天: ['rain', 1], 晴天: ['clear', 0] };
const persp = 1 / Math.tan(0.35), PROJ = [persp * 844 / 390, 0, 0, 0, 0, persp, 0, 0, 0, 0, -1, -1, 0, 0, -2, 0], cam = (() => { const p = 0.45, c = Math.cos(p), s = Math.sin(p); return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, -200, 0, -200, 1]; })();
async function measure(served = {}, dprs = DPRS) {
  const { chromium } = await import('playwright'), browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }), all = {};
  try {
    for (const dpr of dprs) {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: dpr }), page = await ctx.newPage(), errors = []; page.on('pageerror', e => errors.push(String(e))); page.on('console', m => { if (/INVALID_|error/i.test(m.text())) errors.push(m.text().slice(0, 260)); });
      await page.route(`${ORIGIN}/**`, route => { const file = new URL(route.request().url()).pathname.slice(1); if (!file) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><link rel="icon" href="data:,">' }); try { return route.fulfill({ contentType: 'text/javascript', body: served[file] ?? read(file) }); } catch (e) { errors.push(String(e)); return route.fulfill({ status: 404, body: '' }); } });
      await page.goto(`${ORIGIN}/`);
      const out = await page.evaluate(async ({ PROJ, cam, options, noon, CASES }) => {
        const { createShaderProgram, getContext } = await import('/vendor/rbl/Utils/WebGL.js'), { installGlass } = await import('/odin-glass.mjs'), CW = Math.round(390 * devicePixelRatio), CH = Math.round(844 * devicePixelRatio);
        function make(opts) {
          const canvas = document.createElement('canvas'); canvas.width = CW; canvas.height = CH; const gl = getContext(canvas, opts), S = { t: 1000 }, mods = [];
          const Post = { register(m) { mods.push(m); }, clean() {}, beforeRenderPass(g, o) { g.bindFramebuffer(g.FRAMEBUFFER, o?.framebuffer ?? null); g.viewport(0, 0, o?.width ?? CW, o?.height ?? CH); }, afterRenderPass() {}, render(g) { for (const m of mods) if (m.isActive()) m.render(g, null, null); } };
          const glass = installGlass({ gl, PostProcess: Post, Damage: { render() {} }, createProgram: createShaderProgram, map: () => 'prt_fild08', now: () => S.t, clock: () => noon, camera: () => cam, projection: () => PROJ, lamps: () => [], plan: () => 'damp' });
          // 場景：整張都亮（最暗 0.45），沒有任何邊，所以有沒有多重取樣都一樣；畫面上的黑只可能是玻璃畫的
          const p = createShaderProgram(gl, '#version 300 es\nin vec2 aPosition; out vec2 vUv; void main() { vUv = aPosition * 0.5 + 0.5; gl_Position = vec4(aPosition, 0.0, 1.0); }', '#version 300 es\nprecision highp float; in vec2 vUv; out vec4 o; void main() { o = vec4(mix(vec3(0.55, 0.5, 0.45), vec3(0.6, 0.75, 0.95), smoothstep(0.4, 0.8, vUv.y)) + 0.06 * sin(vUv.x * 9.0), 1.0); }');
          const quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
          const frame = dt => { S.t += dt; gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, CW, CH); gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.useProgram(p); gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.enableVertexAttribArray(p.attribute.aPosition); gl.vertexAttribPointer(p.attribute.aPosition, 2, gl.FLOAT, false, 0, 0); gl.drawArrays(gl.TRIANGLES, 0, 6); Post.render(gl); };
          const px = () => { const a = new Uint8Array(CW * CH * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, CW, CH, gl.RGBA, gl.UNSIGNED_BYTE, a); return a; };
          return { gl, canvas, glass, frame, px };
        }
        const A = make(options ?? undefined), B = make({ alpha: false, depth: true, stencil: false, antialias: false, premultipliedAlpha: false, preserveDrawingBuffer: true }), ext = A.gl.getExtension('WEBGL_debug_renderer_info'), out = { samples: [A, B].map(({ gl }) => { gl.bindFramebuffer(gl.FRAMEBUFFER, null); return gl.getContextAttributes().antialias ? gl.getParameter(gl.SAMPLES) : 0; }), card: ext ? A.gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : '', rows: {} };
        const dark = a => { let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.max(a[i], a[i + 1], a[i + 2]) < 24) n++; return n / (a.length / 4) * 100; };
        for (const [name, [weather, wet]] of Object.entries(CASES)) {
          for (const X of [A, B]) { X.glass.force({ ms: noon, weather, wet }); for (let i = 0; i < 30; i++) X.frame(200); }
          const a = A.px(), shot = A.canvas.toDataURL(), b = B.px(), D = A.glass.diagnostics(); let sum = 0; for (let i = 0; i < a.length; i++) if (i % 4 < 3) sum += Math.abs(a[i] - b[i]);
          out.rows[name] = { plan: D.plan, water: D.water?.n ?? 0, dark: [dark(a), dark(b)], mean: sum / (a.length * 0.75), err: [A.gl.getError(), B.gl.getError()], shot };
        }
        return out;
      }, { PROJ, cam, options: contextOptions(dpr, true) ?? null, noon: T(12), CASES });
      await ctx.close(); all[dpr] = { ...out, errors };
    }
    return all;
  } finally { await browser.close(); }
}
function checks(all) {
  const bad = [], ok = (v, m) => { if (!v) bad.push(m); };
  for (const [dpr, r] of Object.entries(all)) {
    ok(dpr >= 2 ? r.samples[0] === 0 : r.samples[0] > 1, `DPR ${dpr}：畫布取樣數 ${r.samples[0]}（${r.card}）${dpr >= 2 ? '，手機應該沒有' : '，這台瀏覽器沒給多重取樣＝沒驗到，不算過'}`); ok(r.samples[1] === 0, `DPR ${dpr}：對照的畫布不該有多重取樣`);
    for (const e of r.errors) bad.push(`DPR ${dpr}：${e}`);
    for (const [name, x] of Object.entries(r.rows)) {
      ok(x.plan === 'direct', `DPR ${dpr} ${name}：走的是 ${x.plan}，不是直接疊在畫布上`); if (name === '雨天') ok(x.water > 20, `DPR ${dpr} ${name}：只有 ${x.water} 顆水`);
      ok(x.err.every(e => e === 0), `DPR ${dpr} ${name}：GL 錯誤 ${x.err}`); ok(x.dark[0] - x.dark[1] < 0.02, `DPR ${dpr} ${name}：全黑的點 ${x.dark[0].toFixed(3)}%，對照 ${x.dark[1].toFixed(3)}%`); ok(x.mean < 1, `DPR ${dpr} ${name}：和對照平均差 ${x.mean.toFixed(3)} 階`);
    }
  }
  return bad;
}
const show = all => Object.entries(all).map(([d, r]) => `DPR ${d}｜取樣 ${r.samples}｜${r.card}｜${Object.entries(r.rows).map(([n, x]) => `${n} ${x.plan} 水 ${x.water}、全黑 ${x.dark.map(v => v.toFixed(3)).join('／')}%、平均差 ${x.mean.toFixed(3)}`).join('；')}｜錯誤 ${r.errors.length}`).join('\n');
const keep = (all, tag) => { if (process.env.MSAA_OUT) for (const [d, r] of Object.entries(all)) for (const [n, x] of Object.entries(r.rows)) writeFileSync(`${process.env.MSAA_OUT}/${tag}-${d}-${n === '雨天' ? 'rain' : 'sun'}.png`, Buffer.from(x.shot.split(',')[1], 'base64')); };
void test('電腦的畫布有多重取樣：水珠與四邊不是黑的，DPR 1／1.25／1.5／2 都和沒有多重取樣的同一刻一樣', { timeout: 600000 }, async () => { const r = await measure(); console.log(show(r)); keep(r, 'ok'); assert.deepEqual(checks(r), []); });
const RGBA = { 'vendor/rbl/Utils/WebGL.js': read('vendor/rbl/Utils/WebGL.js').replace('alpha: false', 'alpha: true') }; // 畫布存成 RGBA
void test('畫布存成 RGBA 也一樣：四邊不是黑的', { timeout: 600000 }, async () => { assert.notEqual(RGBA['vendor/rbl/Utils/WebGL.js'], read('vendor/rbl/Utils/WebGL.js')); const r = await measure(RGBA, [1]); console.log(show(r)); assert.deepEqual(checks(r), []); });
const MUTANTS = { '水珠：照舊從多重取樣的畫布縮著抄': ['odin-glass-water-gl.mjs', 'const many = g.getContextAttributes?.()?.antialias === true', 'const many = false', /雨天：.*全黑/], '四邊：照舊 blit 到格式不同的貼圖': ['odin-glass.mjs', 'many: g.getContextAttributes?.()?.antialias === true', 'many: false', /晴天：全黑/, RGBA] };
void test('兩處各自改回舊寫法都要變紅', { timeout: 600000 }, async () => {
  for (const [name, [file, from, to, want, more]] of Object.entries(MUTANTS)) { const s = read(file); assert.equal(s.split(from).length, 2, `接點：${from}`); const r = await measure({ ...more, [file]: s.replace(from, to) }, [1]), bad = checks(r); keep(r, file === 'odin-glass.mjs' ? 'old-rim' : 'old-drop'); console.log(name, show(r), [...new Set(r[1].errors)].slice(0, 2)); assert.ok(bad.some(m => want.test(m)) && bad.some(m => /INVALID_OPERATION|GL 錯誤 \D*[1-9]/.test(m)), `${name}：${bad.join('\n')}`); }
});
