// G8L-211：會隨上線改的名單（居民的臉、各城招呼、行程）。手機裡還留著舊版（以前的標頭：一小時內不問）時，重新整理就要拿到新的；沒變只回 304，不整份重抓。真的瀏覽器快取＋產品自己的載入程式。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { serveStaticContent } from '../ops/ro-stack/dashboard/static-content.mjs';

const read = f => readFileSync(new URL(`../ops/ro-stack/dashboard/${f}`, import.meta.url), 'utf8');
const FACES = '/ro/data/town-faces.json', LOCALS = '/ro/data/town-locals/geffen.json', ID = 'geffen:97:1,1';

test('名單改了、舊快取還在：重新整理就是新的；沒改就只問一聲（304）', { timeout: 60000 }, async t => {
  const loadFaces = /fetch\('\/ro\/data\/town-faces\.json'[^)]*\)/.exec(read('app.js'))[0]; // 產品那一行
  let old = true, name = '舊', log = [];
  const server = createServer((q, r) => {
    const path = q.url.split('?')[0];
    if (path === '/') { r.setHeader('content-type', 'text/html'); return r.end('<!doctype html>'); }
    if (/\.m?js$/.test(path)) { r.setHeader('content-type', 'text/javascript'); r.setHeader('cache-control', 'no-store'); return r.end(read(path.slice(1))); }
    if (path !== FACES && path !== LOCALS) { r.statusCode = 404; return r.end(); }
    const body = Buffer.from(JSON.stringify({ [ID]: { name } })); r.on('finish', () => log.push(`${path} ${r.statusCode}`));
    if (old) { r.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'public, max-age=3600' }); return r.end(body); }
    return serveStaticContent(path, path, body, r, q, { '.json': 'application/json' }, {});
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const browser = await chromium.launch(); t.after(async () => { await browser.close(); server.closeAllConnections(); server.close(); });
  const page = await browser.newPage(), names = () => page.evaluate(async ([line, id]) => {
    const { townLines } = await import('/odin-greet-bar.mjs'), find = townLines(); const faces = await (0, eval)(line).then(r => r.json());
    for (let n = 0; n < 100 && !find(id); n++) await new Promise(k => setTimeout(k, 20)); return [faces[id].name, find(id)?.name];
  }, [loadFaces, ID]);
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.evaluate(urls => Promise.all(urls.map(u => fetch(u).then(r => r.text()))), [FACES, LOCALS]); // 上線前：舊標頭的那份進了快取
  old = false; name = '新'; await page.reload(); assert.deepEqual(await names(), ['新', '新']);
  log = []; await page.reload(); assert.deepEqual(await names(), ['新', '新']); assert.deepEqual(log.toSorted(), [`${FACES} 304`, `${LOCALS} 304`]);
  log = []; name = '更新'; await page.reload(); assert.deepEqual(await names(), ['更新', '更新']); assert.deepEqual(log.toSorted(), [`${FACES} 200`, `${LOCALS} 200`]);
});
