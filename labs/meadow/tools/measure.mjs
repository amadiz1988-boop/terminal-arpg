// 量測：不報毫秒，只數算得出來的量。
// 用法：node tools/measure.mjs <scene 資料夾> <輸出資料夾> [場景名,場景名…] [額外網址參數] [--shots 只拍圖]
// 每個場景：拍一張實際畫面（png），再用「計數版」著色器重畫一次，數每個像素被算了幾次。
//  · 層數＝有輸出顏色的片段次數 ÷ 畫面像素（4 倍取樣下，一個三角形碰到像素的任何一個取樣點就算一次；靠 OES_sample_variables）
//  · 「葉片算過」＝通過深度測試、真的跑了片段程式的次數，含鏤空處算完才丟掉的（一片一片畫，深度照實更新）
//  · 「不擋」＝關掉深度測試後的層數，等於完全沒有遮擋剔除時的上限
//  · 「亂數」＝[現算幾個格角, 查小圖幾次]，平均每個畫面像素
//  · 「影子」＝讀影子圖（或算好的地面影子）幾次，平均每個畫面像素；只對手機版準（完整版有兩張影子圖）
//  · 頂點次數＝索引去重後的頂點數 × 實例數（假設頂點快取完美，是下限）
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
const load = () => { for (const at of [import.meta.url, '/usr/lib/node_modules/', '/opt/node22/lib/node_modules/']) try { return createRequire(at)('playwright'); } catch { } return createRequire('/')('playwright'); };
const args = process.argv.slice(2), shotsOnly = args.includes('--shots'), [dir, out, names = 'path,gold,boulder,clearing,first,walk', more = ''] = args.filter(a => a !== '--shots');
const VIEW = { path: 'still=path', gold: 'still=gold', boulder: 'still=boulder', clearing: 'still=clearing', first: 'still=first', flowers: 'still=flowers', walk: 'clean', under: 'clean&x=-9&z=-8&yaw=2.4', stone: 'clean&x=9.6&z=11.2&yaw=.1', 'top-road': 'clean&cam=17.65,50,50', 'top-tree': 'clean&x=-9&z=-6&yaw=.6&cam=17.65,50,50', 'top-stone': 'clean&x=9.6&z=11.2&yaw=.1&cam=17.65,50,50', 'top-real': 'clean&cam=62.5,50,15', 'real-tree': 'clean&x=-9&z=-6&yaw=.6&cam=62.5,50,15', 'real-stone': 'clean&x=9.6&z=11.2&yaw=.1&cam=62.5,50,15' };
for (const n of names.split(',')) if (!VIEW[n]) throw new Error(`沒有「${n}」這個位置，有的是：${Object.keys(VIEW).join('、')}`);
const TYPE = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png' }; let sent = {};
const server = http.createServer((q, r) => { const f = path.join(dir, new URL(q.url, 'http://x').pathname); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); } sent[path.basename(f)] = fs.statSync(f).size; r.writeHead(200, { 'content-type': TYPE[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(r); }).listen(0);

/** 在頁面裡先跑：攔 WebGL，記程式名字、每次畫多少，並能切到「計數版」 */
const hook = () => {
  const G = WebGL2RenderingContext.prototype, M = window.__m = { mode: 0, only: null, log: [], buf: 0, ix: new Map(), tw: new Map() }; let cur = null, el = null, vao = null, elOf = new Map(), srcOf = new Map(), twin = new Map(), fbo = null;
  const wrap = (n, f) => { const o = G[n]; G[n] = function (...a) { return f.call(this, o, ...a); }; };
  wrap('shaderSource', function (o, s, t) { srcOf.set(s, t); o.call(this, s, t); });
  const parts = new Map(); wrap('attachShader', function (o, p, s) { (parts.get(p) ?? parts.set(p, []).get(p)).push(s); o.call(this, p, s); });
  wrap('useProgram', function (o, p) { cur = p; o.call(this, p); });
  wrap('bindVertexArray', function (o, v) { vao = v; o.call(this, v); });
  wrap('bindBuffer', function (o, k, b) { if (k === this.ELEMENT_ARRAY_BUFFER) elOf.set(vao, b); if (k === this.ARRAY_BUFFER) el = b; o.call(this, k, b); });
  wrap('bufferData', function (o, k, d, ...r) { M.buf += d.byteLength ?? d; if (k === this.ELEMENT_ARRAY_BUFFER) M.ix.set(elOf.get(vao), d.slice?.() ?? d); o.call(this, k, d, ...r); });
  const uniq = new Map(); wrap('bufferSubData', function (o, k, at, d, from = 0, n = 0) { if (k === this.ELEMENT_ARRAY_BUFFER) { const ix = M.ix.get(elOf.get(vao)); ix.set(d.subarray(from, n ? from + n : undefined), at / ix.BYTES_PER_ELEMENT); uniq.delete(ix); } o.call(this, k, at, d, from, n); });
  /** 一次呼叫畫好幾段的，照樣一段一段記 */
  wrap('getExtension', function (o, n) { const e = o.call(this, n); if (n !== 'WEBGL_multi_draw' || !e) return e; const gl = this; return { multiDrawElementsInstancedWEBGL(...a) { const [mode, ns, , type, froms, , cs, , many] = a, go = () => e.multiDrawElementsInstancedWEBGL(...a); if (M.mode === 0) { let t = 0, v = 0; const ix = M.ix.get(elOf.get(vao)); for (let i = 0; i < many; i++) if (cs[i]) { t += ns[i] / 3 * cs[i]; v += verts(ix, froms[i], ns[i]) * cs[i]; } M.log.push([M.names(cur), t, v]); return go(); } M.count(gl, go, 0); } }; });
  wrap('bindFramebuffer', function (o, k, f) { if (k !== this.READ_FRAMEBUFFER) fbo = f; o.call(this, k, f); });
  /** 計數版：原本的片段程式照跑（該丟的照丟），最後改寫成 1（4 倍取樣時換算成整個像素一次） */
  const count = (gl, p, keep = false, noise = false) => {
    const key = noise ? 'noise' : keep ? 'keep' : 'real'; let t = twin.get(p)?.[key]; if (t) return t; const [v, f] = parts.get(p), src = keep ? srcOf.get(f).replace(/\bdiscard\b/g, '') : srcOf.get(f); t = gl.createProgram();
    const s = src.replace('#version 300 es', '#version 300 es\n#extension GL_OES_sample_variables : require').replace(/void main\(\)/, 'void realMain()') + '\nvoid main() { realMain(); int m = gl_SampleMaskIn[0], n = (m & 1) + ((m >> 1) & 1) + ((m >> 2) & 1) + ((m >> 3) & 1); fragColor = vec4(uMany / float(max(n, 1))' + (noise ? ' * vec3(nHash, nSeek, nShade)' : ', 0.0, 0.0') + ', 1.0); }';
    const fs2 = gl.createShader(gl.FRAGMENT_SHADER); srcSet.call(gl, fs2, (noise ? s.replace('float hash1(vec2 p) {', 'float hash1(vec2 p) { nHash += 1.0;').replace('float seek(vec2 p) {', 'float seek(vec2 p) { nSeek += 1.0;').replace('float sceneShade(vec3 at) {', 'float sceneShade(vec3 at) { nShade += 6.0;').replace(/textureLod\(uPlot, .*?, 0\.0\)\.r/, '(nShade += 1.0, $&)').replace('s = min(s, WIDE(uShadeMan, p, e));', 'nShade += 6.0; $&') : s).replace('layout(location = 0)', 'uniform float uMany; float nHash = 0.0, nSeek = 0.0, nShade = 0.0;\nlayout(location = 0)')); gl.compileShader(fs2); if (!gl.getShaderParameter(fs2, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(fs2));
    attach.call(gl, t, v); attach.call(gl, t, fs2); for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_ATTRIBUTES); i++) { const a = gl.getActiveAttrib(p, i), l = gl.getAttribLocation(p, a.name); if (l >= 0) gl.bindAttribLocation(t, l, a.name); } gl.linkProgram(t); if (!gl.getProgramParameter(t, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(t));
    const U = []; for (let i = 0; i < gl.getProgramParameter(t, gl.ACTIVE_UNIFORMS); i++) { const u = gl.getActiveUniform(t, i); if (!u.name.startsWith('gl_')) for (let k = 0; k < u.size; k++) { const n = u.name.replace('[0]', `[${k}]`); U.push([gl.getUniformLocation(t, n), gl.getUniformLocation(p, n), u.type, n]); } } t = { p: t, U }; (twin.get(p) ?? twin.set(p, {}).get(p))[key] = t; return t;
  };
  const srcSet = WebGL2RenderingContext.prototype.shaderSource, attach = WebGL2RenderingContext.prototype.attachShader;
  const verts = (ix, off, n) => { const k = off + ':' + n; let m = uniq.get(ix); if (!m) uniq.set(ix, m = new Map()); if (!m.has(k)) m.set(k, new Set(ix.subarray(off / ix.BYTES_PER_ELEMENT, off / ix.BYTES_PER_ELEMENT + n)).size); return m.get(k); };
  M.names = p => M.nameOf?.get(p) ?? '?';
  wrap('drawElementsInstanced', function (o, mode, n, type, off, c) {
    const gl = this, name = M.names(cur), ix = M.ix.get(elOf.get(vao)); if (M.mode === 0) { M.log.push([name, n / 3 * c, ix ? verts(ix, off, n) * c : 0]); return o.call(gl, mode, n, type, off, c); }
    M.count(gl, () => o.call(gl, mode, n, type, off, c), c, [mode, n, type, off]);
  });
  M.count = (gl, go, c, args) => {
    if (!M.scene || fbo !== M.scene) return go(); // 只數主畫面
    const name = M.names(cur), on = M.only === null || M.only.includes(name), was = cur, one = M.mode === 3 && on && args, t = count(gl, was, false, M.mode === 4), [mode, n, type, off] = args ?? [];
    const fill = (t, many) => { useP.call(gl, t.p); for (const [l, from, ty, nm] of t.U) { if (nm === 'uMany') { gl.uniform1f(l, many); continue; } const v = gl.getUniform(was, from); if (ty === gl.FLOAT) gl.uniform1f(l, v); else if (ty === gl.FLOAT_VEC2) gl.uniform2fv(l, v); else if (ty === gl.FLOAT_VEC3) gl.uniform3fv(l, v); else if (ty === gl.FLOAT_VEC4) gl.uniform4fv(l, v); else if (ty === gl.FLOAT_MAT4) gl.uniformMatrix4fv(l, false, v); else gl.uniform1i(l, v); } };
    const blend = gl.isEnabled(gl.BLEND), depth = gl.isEnabled(gl.DEPTH_TEST), a2c = gl.isEnabled(gl.SAMPLE_ALPHA_TO_COVERAGE); gl.enable(gl.BLEND); const f = [gl.BLEND_SRC_RGB, gl.BLEND_DST_RGB, gl.BLEND_SRC_ALPHA, gl.BLEND_DST_ALPHA].map(k => gl.getParameter(k)); gl.blendFunc(gl.ONE, gl.ONE); if (M.mode === 2) gl.disable(gl.DEPTH_TEST);
    if (one) { // 一片一片來：先數（不丟、不寫深度），再照原樣畫一次更新深度
      const base = gl.getExtension('WEBGL_draw_instanced_base_vertex_base_instance'), k = count(gl, was, true); fill(k, 4); fill(t, 0);
      for (let i = 0; i < c; i++) { useP.call(gl, k.p); gl.depthMask(false); base.drawElementsInstancedBaseVertexBaseInstanceWEBGL(mode, n, type, off, 1, 0, i); useP.call(gl, t.p); gl.depthMask(true); base.drawElementsInstancedBaseVertexBaseInstanceWEBGL(mode, n, type, off, 1, 0, i); }
    } else { fill(t, on ? 4 : 0); go(); }
    void a2c; blend || gl.disable(gl.BLEND); gl.blendFuncSeparate(...f); if (depth) gl.enable(gl.DEPTH_TEST); useP.call(gl, was);
  };
  const useP = Object.getOwnPropertyDescriptor(G, 'useProgram').value;
  /** 讀回主畫面那張的平均 */
  M.sum = (gl, T, c = 0) => { gl.bindFramebuffer(gl.FRAMEBUFFER, T.fb); const d = new Float32Array(T.w * T.h * 4); gl.readPixels(0, 0, T.w, T.h, gl.RGBA, gl.FLOAT, d); let s = 0, most = 0; const a = new Float32Array(T.w * T.h); for (let i = 0; i < a.length; i++) { a[i] = d[i * 4 + c]; s += a[i]; most = Math.max(most, a[i]); } return { mean: s / a.length, most, a }; };
};
const CHROME = ['--enable-webgl-draft-extensions', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
fs.mkdirSync(out, { recursive: true }); const b = await load().chromium.launch({ args: CHROME }), result = {};
for (const name of names.split(',')) {
  const p = await b.newPage({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 3 }); await p.addInitScript(hook); p.on('pageerror', e => console.log('壞了', String(e))); await p.goto(`http://localhost:${server.address().port}/index.html?lite=1&hold&t=4&${VIEW[name]}&${more}`); await p.waitForFunction(() => window.__meadow?.ready || window.__bad?.length, null, { timeout: 120000 }); const bad = await p.evaluate(() => window.__bad); if (bad) { console.log(name, bad.join('\n').slice(0, 2000)); process.exit(1); }
  const r = await p.evaluate(async ({ shotsOnly }) => {
    const M = __m, S = __meadow, gl = S.gl; gl.getExtension('OES_sample_variables'); M.nameOf = S.names; for (let i = 0; i < 2; i++) S.step(0); M.log.length = 0; S.fresh?.(); S.step(0); /* 影子隔幾格才畫，這裡量有畫的那一格 */
    const c = gl.canvas, w = c.width, h = c.height, px = new Uint8Array(w * h * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px); const o = document.createElement('canvas'); o.width = w; o.height = h; const im = new ImageData(w, h); for (let y = 0; y < h; y++) im.data.set(px.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4); for (let i = 3; i < im.data.length; i += 4) im.data[i] = 255; o.getContext('2d').putImageData(im, 0, 0); const png = o.toDataURL('image/png').split(',')[1];
    const by = {}; for (const [n, t, v] of M.log) { const q = by[n] ??= { draws: 0, tris: 0, verts: 0 }; q.draws++; q.tris += t; q.verts += v; } const info = S.info(); info.bufMb = +(M.buf / 1048576).toFixed(2); if (shotsOnly) return { png, by, info };
    const T = S.scene(); M.scene = T.ms; const layers = {}, pass = {}; const clear = gl.clearColor; gl.clearColor = () => clear.call(gl, 0, 0, 0, 0);
    const GROUP = { 全部: null, 葉片: ['葉片'], 草: ['近草', '遠草', '短草', '山坡草'], 地面: ['地面'] }; M.mode = 1; for (const [k, v] of Object.entries(GROUP)) { M.only = v; S.step(0); const s = M.sum(gl, T); layers[k] = +s.mean.toFixed(4); if (!v) layers['最多'] = +s.most.toFixed(1); }
    M.mode = 3; M.only = ['葉片']; S.step(0); layers['葉片算過'] = +M.sum(gl, T).mean.toFixed(4); M.mode = 2; S.step(0); pass['葉片'] = +M.sum(gl, T).mean.toFixed(4); M.mode = 4; for (const [k, v] of [['全部', null], ['地面', ['地面']]]) { M.only = v; S.step(0); layers['亂數・' + k] = [0, 1].map(c => +M.sum(gl, T, c).mean.toFixed(2)); layers['影子・' + k] = +M.sum(gl, T, 2).mean.toFixed(2); } M.mode = 0; gl.clearColor = clear; return { png, by, info, layers, pass };
  }, { shotsOnly }); fs.writeFileSync(path.join(out, name + '.png'), Buffer.from(r.png, 'base64')); delete r.png; result[name] = r; await p.close();
}
await b.close(); server.close(); result.download = { files: sent, total: Object.values(sent).reduce((a, v) => a + v, 0) }; fs.writeFileSync(path.join(out, 'numbers.json'), JSON.stringify(result, null, 1));
for (const [n, r] of Object.entries(result)) if (r.info) console.log(n, '繪製', r.info.draws, '三角形', r.info.tris, '頂點', Object.values(r.by).reduce((a, v) => a + v.verts, 0), '記憶體', r.info.mb, '頂點資料MB', r.info.bufMb, r.layers ? '層數 ' + JSON.stringify(r.layers) + ' 不擋 ' + JSON.stringify(r.pass) : ''); console.log('下載', result.download.total);
