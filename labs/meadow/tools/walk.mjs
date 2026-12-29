// 邊走邊轉的前後圖：兩個版本走同一段路，固定幾格各拍一張，檢查「隔幾格才重算」的東西會不會露餡。
// 用法：node tools/walk.mjs <前 scene> <後 scene> <輸出資料夾> [多加的網址參數，例如 cam=62.5,50,15] [轉速幾倍]
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
const load = () => { for (const at of [import.meta.url, '/usr/lib/node_modules/', '/opt/node22/lib/node_modules/']) try { return createRequire(at)('playwright'); } catch { } return createRequire('/')('playwright'); };
const [a, b, out, more = '', fast = 1] = process.argv.slice(2), TYPE = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png' };
const run = async (dir, to) => {
  const server = http.createServer((q, r) => { const f = path.join(dir, new URL(q.url, 'http://x').pathname); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': TYPE[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(r); }).listen(0);
  fs.mkdirSync(to, { recursive: true }); const w = await load().chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] }), p = await w.newPage({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 1.6 }); p.on('pageerror', e => console.log('壞了', String(e)));
  for (const [name, x, z, yaw, turn] of [['draw', -4, 9, .9, .012], ['wood', -7, -4, 2.2, -.01]]) {
    await p.goto(`http://localhost:${server.address().port}/index.html?lite=1&hold&t=4&clean&x=${x}&z=${z}&yaw=${yaw}${more && '&' + more}`); await p.waitForFunction(() => window.__meadow?.ready || window.__bad?.length, null, { timeout: 120000 });
    for (let k = 0; k < 4; k++) { const png = await p.evaluate(({ turn }) => { const S = __meadow, gl = S.gl; S.stick.y = -1; for (let i = 0; i < 9; i++) { S.man.yaw += turn; S.step(1 / 30); } const c = gl.canvas, w = c.width, h = c.height, d = new Uint8Array(w * h * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, d); const o = document.createElement('canvas'), m = new ImageData(w, h); o.width = w; o.height = h; for (let y = 0; y < h; y++) m.data.set(d.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4); for (let i = 3; i < m.data.length; i += 4) m.data[i] = 255; o.getContext('2d').putImageData(m, 0, 0); return o.toDataURL('image/png').split(',')[1]; }, { turn: turn * fast }); fs.writeFileSync(path.join(to, `${name}${k}.png`), Buffer.from(png, 'base64')); }
  } await w.close(); server.close();
};
await Promise.all([run(a, path.join(out, 'a')), run(b, path.join(out, 'b'))]);
