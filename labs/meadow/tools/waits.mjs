// 數「頂點要排隊等」的次數：這一格剛畫的圖，同一格的頂點就去讀，手機顯示晶片照文件說就得等前面的像素畫完才能開始排頂點。
// 注意：實機量過，把等的次數降到 0 反而每格慢 4 毫秒，所以這個數字只能參考，不能當省多少（報告第十五節）。
// 用法：node tools/waits.mjs <scene> [多加的網址參數，例如 cam=62.5,50,15]　走 60 格，印出每格平均幾次、是誰讀了哪張圖
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
const load = () => { for (const at of [import.meta.url, '/usr/lib/node_modules/', '/opt/node22/lib/node_modules/']) try { return createRequire(at)('playwright'); } catch { } return createRequire('/')('playwright'); };
const [dir, more = ''] = process.argv.slice(2), TYPE = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png' };
const server = http.createServer((q, r) => { const f = path.join(dir, new URL(q.url, 'http://x').pathname); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': TYPE[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(r); }).listen(0);
const hook = () => {
  const G = WebGL2RenderingContext.prototype, W = window.__w = { drawn: new Set(), hits: {}, reads: 0, names: new Map() }, src = new Map(), parts = new Map(), fbTex = new Map(), vert = new Map(), units = []; let cur = null, fb = null, unit = 0;
  const wrap = (n, f) => { const o = G[n]; G[n] = function (...a) { f.call(this, ...a); return o.apply(this, a); }; };
  wrap('shaderSource', (s, t) => src.set(s, t)); wrap('attachShader', (p, s) => (parts.get(p) ?? parts.set(p, []).get(p)).push(s)); wrap('useProgram', p => { cur = p; });
  wrap('activeTexture', u => { unit = u - 33984; }); wrap('bindTexture', (k, t) => { units[unit] = t; }); wrap('bindFramebuffer', function (k, f) { if (k !== this.READ_FRAMEBUFFER) fb = f; }); wrap('framebufferTexture2D', (k, a, t, tex) => (fbTex.get(fb) ?? fbTex.set(fb, []).get(fb)).push(tex));
  /** 只有頂點程式讀的貼圖（頂點有宣告、像素程式沒有） */
  const vertexOnly = (gl, p) => { if (!vert.has(p)) { const has = (s, n) => new RegExp(`uniform[^;]*sampler[^;]*\\b${n}\\b`).test(s), [v, f] = parts.get(p).sort((a, b) => gl.getShaderParameter(b, gl.SHADER_TYPE) - gl.getShaderParameter(a, gl.SHADER_TYPE)).map(s => src.get(s)), out = []; for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const n = gl.getActiveUniform(p, i).name; if (has(v, n) && !has(f, n)) out.push([n, gl.getUniformLocation(p, n)]); } vert.set(p, out); } return vert.get(p); };
  const draw = function () { for (const t of fbTex.get(fb) ?? []) W.drawn.add(t); for (const [n, at] of vertexOnly(this, cur)) { W.reads++; if (W.drawn.has(units[this.getUniform(cur, at)])) { const k = `${window.__meadow.names.get(cur)}←${n}`; W.hits[k] = (W.hits[k] ?? 0) + 1; } } };
  for (const n of ['drawElementsInstanced', 'drawElements', 'drawArrays', 'drawArraysInstanced']) wrap(n, draw);
  const ext = G.getExtension; G.getExtension = function (n) { const e = ext.call(this, n), gl = this; return n === 'WEBGL_multi_draw' && e ? { multiDrawElementsInstancedWEBGL(...a) { draw.call(gl); e.multiDrawElementsInstancedWEBGL(...a); } } : e; };
};
const w = await load().chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] }), p = await w.newPage({ viewport: { width: 393, height: 852 }, deviceScaleFactor: .4 }); p.on('pageerror', e => console.log('壞了', String(e))); await p.addInitScript(hook);
await p.goto(`http://localhost:${server.address().port}/index.html?lite=1&hold&t=4&clean${more && '&' + more}`); await p.waitForFunction(() => window.__meadow?.ready, null, { timeout: 60000 });
const got = await p.evaluate(async () => { const S = __meadow, W = __w, go = () => { W.drawn.clear(); S.man.yaw += .2 / 60; S.step(1 / 60); }; S.stick.y = -1; for (let i = 0; i < 8; i++) go(); W.hits = {}; W.reads = 0; let bad = 0; for (let i = 0; i < 60; i++) { const n = Object.values(W.hits).reduce((a, v) => a + v, 0); go(); if (Object.values(W.hits).reduce((a, v) => a + v, 0) > n) bad++; } return { 要排隊的格數: `${bad}／60`, 頂點讀圖次數: W.reads, 當格就讀: W.hits }; });
console.log(JSON.stringify(got)); await w.close(); server.close();
