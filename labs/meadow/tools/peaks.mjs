// 最重一格：固定走法各跑 60 格（每格 1/60 秒），逐格記「影子送幾個頂點、挑草看了幾叢、上傳幾位元組、整格幾個頂點」，列出最重的那格和平均。
// 用法：node tools/peaks.mjs <scene>　（舊版沒有挑草計數就印 -）
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
const load = () => { for (const at of [import.meta.url, '/usr/lib/node_modules/', '/opt/node22/lib/node_modules/']) try { return createRequire(at)('playwright'); } catch { } return createRequire('/')('playwright'); };
const dir = process.argv[2], more = process.argv[3] ? '&' + process.argv[3] : '', TYPE = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png' };
const server = http.createServer((q, r) => { const f = path.join(dir, new URL(q.url, 'http://x').pathname); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': TYPE[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(r); }).listen(0);
const hook = () => {
  const G = WebGL2RenderingContext.prototype, C = window.__c = { shade: 0, all: 0, sent: 0, calls: 0, names: null }, ix = new Map(), elOf = new Map(), memo = new Map(); let vao = null, cur = null; const wrap = (n, f) => { const o = G[n]; G[n] = function (...a) { return f.call(this, o, ...a); }; };
  wrap('useProgram', function (o, p) { cur = p; o.call(this, p); }); wrap('bindVertexArray', function (o, v) { vao = v; o.call(this, v); }); wrap('bindBuffer', function (o, k, b) { if (k === this.ELEMENT_ARRAY_BUFFER) elOf.set(vao, b); o.call(this, k, b); });
  wrap('bufferData', function (o, k, d, ...r) { if (k === this.ELEMENT_ARRAY_BUFFER) { ix.set(elOf.get(vao), d.slice()); memo.delete(elOf.get(vao)); } o.call(this, k, d, ...r); });
  wrap('bufferSubData', function (o, k, at, d, from = 0, n = 0) { C.sent += n ? n * d.BYTES_PER_ELEMENT : d.byteLength; if (k === this.ELEMENT_ARRAY_BUFFER) { const b = elOf.get(vao), t = ix.get(b); t.set(d.subarray(from, n ? from + n : undefined), at / t.BYTES_PER_ELEMENT); memo.delete(b); } o.call(this, k, at, d, from, n); });
  wrap('texSubImage2D', function (o, ...a) { if (a.length === 9) C.sent += a[4] * a[5] * 16; o.call(this, ...a); });
  const add = (off, n, c) => { const b = elOf.get(vao), t = ix.get(b); if (!t || !c) return; let m = memo.get(b); if (!m) memo.set(b, m = new Map()); const k = off + ':' + n; if (!m.has(k)) m.set(k, new Set(t.subarray(off / t.BYTES_PER_ELEMENT, off / t.BYTES_PER_ELEMENT + n)).size); const v = m.get(k) * c; C.all += v; if (C.names?.get(cur)?.includes('投影')) C.shade += v; };
  wrap('drawElementsInstanced', function (o, mode, n, type, off, c) { C.calls++; add(off, n, c); o.call(this, mode, n, type, off, c); });
  wrap('getExtension', function (o, n) { const e = o.call(this, n); return n === 'WEBGL_multi_draw' && e ? { multiDrawElementsInstancedWEBGL(...a) { C.calls++; for (let i = 0; i < a[8]; i++) add(a[4][i], a[1][i], a[6][i]); e.multiDrawElementsInstancedWEBGL(...a); } } : e; });
};
const b = await load().chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const run = async ([name, go, turn]) => {
  const p = await b.newPage({ viewport: { width: 393, height: 852 }, deviceScaleFactor: .1 }); await p.addInitScript(hook); p.on('pageerror', e => console.log('壞了', String(e))); await p.goto(`http://localhost:${server.address().port}/index.html?lite=1&hold&t=4&clean&x=-4&z=9&yaw=.9${more}`); await p.waitForFunction(() => window.__meadow?.ready || window.__bad?.length, null, { timeout: 60000 });
  const rows = await p.evaluate(({ go, turn }) => { const S = __meadow, C = __c, out = []; C.names = S.names; S.stick.y = go; for (let i = 0; i < 30; i++) S.step(1 / 60); for (let i = 0; i < 60; i++) { S.man.yaw += turn / 60; C.shade = C.all = C.sent = C.calls = 0; const l = S.looked?.() ?? NaN; S.step(1 / 60); out.push([C.shade, (S.looked?.() ?? NaN) - l, C.sent, C.all, C.calls]); } return out; }, { go, turn }); await p.close();
  const col = k => rows.map(r => r[k]), most = k => Math.max(...col(k)), mean = k => Math.round(col(k).reduce((a, v) => a + v, 0) / 60); return `${name}\n  最重一格　影子頂點 ${most(0)}　挑草 ${most(1)} 叢　上傳 ${most(2)}　整格頂點 ${most(3)}　呼叫 ${most(4)}\n  平均　　　影子頂點 ${mean(0)}　挑草 ${mean(1)} 叢　上傳 ${mean(2)}　整格頂點 ${mean(3)}　呼叫 ${mean(4)}`;
};
console.log((await Promise.all([['站著', 0, 0], ['直走', -1, 0], ['邊走邊轉（每秒 60 度）', -1, Math.PI / 3], ['站著突然快轉（每秒 180 度）', 0, Math.PI]].map(run))).join('\n')); await b.close(); server.close();
