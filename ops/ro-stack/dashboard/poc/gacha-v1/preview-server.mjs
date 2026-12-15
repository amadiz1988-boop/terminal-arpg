// World Tree Gacha V1 isolated preview. Read-only static server on 127.0.0.1.
// Private art (videos, frames, costume icons) is read from GACHA_ASSET_ROOT and never committed.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {getItemIconFiles, getItemNames, getRoAssetPublicSnapshot} from '../../../ro-asset-resolver.mjs';
import {serveGachaMedia} from '../../../gacha-media.mjs';
import {createRblClientStatic} from '../../rbl-client-static.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../../../..');
const assetRoot = path.resolve(process.env.GACHA_ASSET_ROOT || 'C:/Users/Administrator/Pictures/ROIMG');
const serveRbl = createRblClientStatic({ publicRoot: process.env.GACHA_PREVIEW_PUBLIC_ROOT || path.join(repo, 'public'), itemIcons: getItemIconFiles });
const roots = {
  '/gods/': path.join(assetRoot, 'gacha-lucky-gods'),
  '/exchange/': path.join(assetRoot, 'hunt-exchange-zerofuku'),
};
// Card synthesis reel effect (private BBOnline payload, same env as scripts/card-synthesis-browser-fixture.mjs).
// Without it the preview draws run without the effect and its sounds.
if (process.env.BB_CARD_SYNTHESIS_ROOT) roots['/ro/client/effects/bbonline-card-synthesis/'] = path.resolve(process.env.BB_CARD_SYNTHESIS_ROOT);
// World Tree (g8l_hub) playlist, same order as dashboard app.js mapMusicPlaylists; original bytes, read-only.
const BGM = ['Let It Out_320k.mp3', 'HIORIYITAI.mp3', 'LiSA - 炎 _ THE FIRST TAKE_320k.mp3', 'Superfly 『愛をこめて花束を』Music Video_320k.mp3', 'Superfly『Beautiful』Music Video_320k.mp3'];
const types = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.mp4': 'video/mp4', '.jpg': 'image/jpeg', '.png': 'image/png', '.mp3': 'audio/mpeg', '.wav': 'audio/wav'};
function resolve(urlPath) {
  if (['/ro-asset-resolver.js', '/kafra-contract.mjs', '/card-synthesis-effects.mjs', '/audio-prefs.mjs', '/service-push.mjs', '/skill-family.js', '/state-delta.js', '/command-tracking.js', '/state-delta-commands.js', '/state-write.mjs', '/command-outcome.mjs', '/reason-text.generated.mjs', '/command-wait.mjs', '/http-read.mjs', '/command-post.mjs', '/item-name.mjs'].includes(urlPath))
    return [path.resolve(here, '../..'), path.resolve(here, '../..', urlPath.slice(1))];
  const bgm = /^\/bgm\/(\d)\.mp3$/.exec(urlPath);
  if (bgm && BGM[Number(bgm[1])]) return [assetRoot, path.join(assetRoot, BGM[Number(bgm[1])])];
  for (const [prefix, root] of Object.entries(roots)) if (urlPath.startsWith(prefix)) return [root, path.join(root, urlPath.slice(prefix.length))];
  const file = urlPath === '/' ? 'index.html' : urlPath.slice(1);
  return [here, path.join(here, file)];
}
http.createServer(async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
  const pathname = new URL(req.url, 'http://x').pathname;
  if (pathname === '/api/ro-assets') {
    res.writeHead(200, {'Content-Type': types['.json']});
    return res.end(req.method === 'HEAD' ? undefined : JSON.stringify(getRoAssetPublicSnapshot()));
  }
  if (pathname === '/api/ro-item-names') {
    res.writeHead(200, {'Content-Type': types['.json']});
    return res.end(JSON.stringify(getItemNames((new URL(req.url, 'http://x').searchParams.get('ids') ?? '').split(',').filter(Boolean))));
  }
  // Match the real Dashboard routes and validate the same allowlisted material (dashboard.mjs:8476).
  const itemMedia = /^\/api\/gacha\/assets\/(gods\/item-icons\/\d+\.png)$/.exec(pathname);
  if (itemMedia) {
    try { await serveGachaMedia(req, res, itemMedia[1], process.env.GACHA_PRIVATE_ASSET_ROOT); }
    catch (error) { res.writeHead(error.status || 503); res.end(); }
    return;
  }
  const rbl = await serveRbl(pathname, res, req, {});
  if (rbl === true) return;
  if (rbl === false) { res.writeHead(404); return res.end(); }
  let decoded;
  try { decoded = decodeURIComponent(pathname); } catch { res.writeHead(400); return res.end(); }
  const [root, file] = resolve(decoded);
  if (!file.startsWith(root) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end(); }
  const size = fs.statSync(file).size, type = types[path.extname(file).toLowerCase()] || 'application/octet-stream', range = req.headers.range;
  if (range) {
    const [a, b] = range.replace('bytes=', '').split('-'), start = Number(a), end = b ? Number(b) : size - 1;
    res.writeHead(206, {'Content-Type': type, 'Content-Range': 'bytes ' + start + '-' + end + '/' + size, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1});
    return fs.createReadStream(file, {start, end}).pipe(res);
  }
  res.writeHead(200, {'Content-Type': type, 'Content-Length': size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store'});
  fs.createReadStream(file).pipe(res);
}).listen(Number(process.env.GACHA_PREVIEW_PORT || 8798), '127.0.0.1', function () {
  console.log('http://127.0.0.1:' + this.address().port + '/check.html');
});
