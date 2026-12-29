#!/usr/bin/env node
// 天空奇觀測試頁的小伺服器：只在本機、只給測試頁用到的程式檔。node scripts/sky-wonders-demo/serve.mjs [埠，預設 8791] [--lan 同一個網路的手機也能開]
import { createReadStream, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = resolve(import.meta.dirname, '../..'), OPEN = ['scripts/sky-wonders-demo', 'ops/ro-stack/dashboard'].map(p => resolve(ROOT, p) + sep), TYPES = { '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };
export function serve(port = 0, host = '127.0.0.1') {
  const server = createServer((req, res) => {
    let file = null; try { file = resolve(ROOT, `.${decodeURIComponent(new URL(req.url, 'http://x').pathname)}`); } catch { /* 壞網址：404 */ }
    const type = file && TYPES[extname(file)];
    if (!type || !OPEN.some(dir => file.startsWith(dir)) || !statSync(file, { throwIfNoEntry: false })?.isFile()) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' }); createReadStream(file).pipe(res);
  });
  return new Promise((ok, fail) => { server.once('error', fail); server.listen(port, host, () => ok({ url: `http://127.0.0.1:${server.address().port}/scripts/sky-wonders-demo/index.html`, close: () => new Promise(done => { server.closeAllConnections(); server.close(done); }) })); });
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2), lan = args.includes('--lan'), port = Number(args.find(a => /^\d+$/.test(a)) ?? 8791);
  console.log((await serve(port, lan ? '0.0.0.0' : '127.0.0.1')).url);
}
