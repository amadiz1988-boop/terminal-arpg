// 氣象互動測試頁的最小靜態伺服器（只聽本機）：node tools/weather-interact/serve.mjs [埠]，再開印出來的網址。截圖與測試也用這一支。
import { createServer } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const ROOT = fileURLToPath(new URL('../../', import.meta.url)), TYPE = { '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const ALLOW = [join('tools', 'weather-interact') + sep, join('ops', 'ro-stack', 'dashboard', 'odin-')]; // 只給測試頁與畫面模組
export const BROWSER = Object.freeze({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }); // 沒有顯示卡的機器：軟體繪圖
export async function serve(port = 0) {
  const server = createServer(async (req, res) => {
    const rel = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^[\\/]+/, ''), type = TYPE[extname(rel)];
    try { if (!type || !ALLOW.some(a => rel.startsWith(a))) throw new Error('not served'); const body = await readFile(join(ROOT, rel)); res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' }); res.end(body); } catch { res.writeHead(404); res.end(); }
  });
  await new Promise(done => server.listen(port, '127.0.0.1', done));
  return { page: name => `http://127.0.0.1:${server.address().port}/tools/weather-interact/${name}.html`, close: () => new Promise(done => { server.close(done); server.closeAllConnections(); }) };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { const { page } = await serve(Number(process.argv[2]) || 8098); for (const f of await readdir(new URL('.', import.meta.url))) if (f.endsWith('.html')) console.log(page(f.slice(0, -5))); }
