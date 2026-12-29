// 氣象測試頁用的最小靜態伺服器（只聽本機）：node tools/weather-lab/serve.mjs [埠]，再開印出來的網址。截圖與測試也用這一支。
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const ALLOW = [join('tools', 'weather-lab') + sep, join('ops', 'ro-stack', 'dashboard', 'odin-gfx-'), join('ops', 'ro-stack', 'dashboard', 'odin-sand-craters.mjs')]; // 只給測試頁與特效模組
const TYPE = { '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8' };
// 無頭 Chromium、軟體繪圖；瀏覽器版本和 playwright 套件對不上時，用 CHROMIUM_PATH 指定執行檔。
export const BROWSER = Object.freeze({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'], ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
export async function serve(port = 0) {
  const server = createServer(async (req, res) => {
    const rel = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^[\\/]+/, ''), type = TYPE[extname(rel)];
    try {
      if (!type || !ALLOW.some(a => rel.startsWith(a))) throw new Error('not served');
      const body = await readFile(join(ROOT, rel));
      res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' }); res.end(body);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise(done => server.listen(port, '127.0.0.1', done));
  return { page: fx => `http://127.0.0.1:${server.address().port}/tools/weather-lab/${fx}.html`, close: () => new Promise(done => { server.close(done); server.closeAllConnections(); }) };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { const { page } = await serve(Number(process.argv[2]) || 8099); console.log(page('seafog')); }
