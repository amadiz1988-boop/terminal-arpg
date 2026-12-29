import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, extname, join, normalize, relative, isAbsolute } from 'node:path';
import { petFeatureHtml } from '../pet-feature.mjs';
import { auctionAssetHtml } from '../auction-media.mjs';
import { isAppearanceStaticPath, representation } from './appearance-static.mjs';

const readonlyCatalogs = new Set(['/skill-tree-layouts.json', '/skill-ui-assets.json']);
// Data under a name that stays the same from release to release (/ro/data/, every /ro/client/ .json): validated on each use. The entry's cache kept the last release's
// for up to an hour (R127F, the residents' portraits). By rule, not by list, so a file added later cannot be forgotten. A name that carries its content's hash is not one.
const hashedName = /(?:^|[/._-])[0-9a-f]{12,64}\.[a-z0-9.]+$|^\/ro\/client\/gfx-bake\/m\/[^/]+\.[0-9a-f]{8}\.json$/;
export const isUnversionedData = pathname => (pathname.startsWith('/ro/data/') || (pathname.startsWith('/ro/client/') && pathname.endsWith('.json'))) &&
  !pathname.includes('/maps/') && !hashedName.test(pathname);

// A client file whose name carries its own content hash never changes under that name: name.<16 hex of sha256>.ext (card art, town service,
// item icons) and the rbl tree's obj/<sha256>.bin(.br) (scripts/generate-odin-rbl-assets.mjs).
const hashedClientFile = /^\/ro\/client\/(?:(?:[^?#]*\/)?[^/]+\.[0-9a-f]{16}\.[a-z0-9]+|rbl\/obj\/[0-9a-f]{64}\.bin(?:\.br)?)$/;
// Pet animations are not hash-named: a day, then revalidated by ETag (serveStaticContent).
export const isPetAsset = pathname => pathname.startsWith('/assets/pets/') && pathname.endsWith('.webp');

export function staticCacheControl(pathname, cacheableCode = false, catalog = false) {
  if (isAppearanceStaticPath(pathname) || hashedClientFile.test(pathname) || /^\/ro\/(?:audio\/npc-fixed\/[0-9a-f]{64}\.ogg|data\/town-tap\.[0-9a-f]{64}\.json)$/.test(pathname)) return 'public, max-age=31536000, immutable';
  if (isPetAsset(pathname)) return 'public, max-age=86400';
  return catalog ? 'public, max-age=0, must-revalidate' : cacheableCode ? 'public, max-age=300, must-revalidate' :
    pathname.startsWith('/ro/') && !pathname.includes('/maps/') ? 'public, max-age=3600' :
      pathname.startsWith('/assets/ui-themes/') ? 'public, max-age=86400' : 'no-store';
}

// 開場 logo（使用者 12/26：「剛開始開場的時候是不是卡住了」）：樣式、程式和 logo 圖直接寫進首頁，第一個回應到了就畫得出來，不必再等別的檔。
// index.html 裡仍是兩個外部標籤（測試與沒經過這裡的伺服器照舊能用）；少任何一個檔就原樣送出。CSP 只放行這兩段的雜湊。
export function inlineSplash(html, dir) {
  if (!html.includes('/idle-splash.js')) return { html, allow: {} };
  const allow = {}, text = file => readFileSync(join(dir, file), 'utf8').replaceAll('\r\n', '\n');
  const put = (tag, body) => { allow[tag] = `'sha256-${createHash('sha256').update(body).digest('base64')}'`; return `<${tag}>${body}</${tag}>`; };
  try {
    const logo = `data:image/webp;base64,${readFileSync(join(dir, 'app-icon/idle-splash.webp')).toString('base64')}`;
    const css = text('idle-splash.css'), js = text('idle-splash.js').replace(/"\/app-icon\/idle-splash\.webp[^"]*"/, () => `"${logo}"`);
    const out = html.replace(/<link rel="stylesheet" href="\/idle-splash\.css[^"]*" ?\/?>/, () => put('style', css))
      .replace(/<script src="\/idle-splash\.js[^"]*"><\/script>/, () => put('script', js));
    return { html: out, allow };
  } catch { return { html, allow: {} }; }
}

// Five minutes bounds the reuse of code asked with its version (?v=, scripts/gen-dashboard-asset-versions.mjs). Code asked without one validates on reuse, as the
// unversioned catalogs do: a worker's file and what it imports (an import map does not reach a worker) would else be the last release's under a new page for five
// minutes (g211-fps-main 12/24: a new stage with an old worker never left its loading picture; appearance-raw-worker.mjs is asked the same way).
export function serveStaticContent(pathname, target, content, response, request, mime, securityHeaders) {
  const extension = extname(target).toLowerCase();
  if (extension === '.html') content = auctionAssetHtml(petFeatureHtml(content));
  const cacheableCode =
    (!pathname.startsWith('/admin/') && !pathname.startsWith('/ro/') &&
      ['.js', '.mjs', '.css'].includes(extension));
  const catalog = readonlyCatalogs.has(pathname) || isUnversionedData(pathname) || (cacheableCode && !/[?&]v=[0-9a-f]{16}(?:&|$)/.test(request.url ?? ''));
  const headers = {
    'content-type': mime[extension] ?? 'application/octet-stream',
    'cache-control': staticCacheControl(pathname, cacheableCode, catalog),
    ...securityHeaders,
  };
  // Import maps are inline by HTML specification. Authorize only the generated map's exact bytes.
  if (extension === '.html') {
    const splash = inlineSplash(content.toString(), dirname(target)); content = splash.html;
    if (headers['content-security-policy']) for (const [tag, hash] of Object.entries(splash.allow))
      headers['content-security-policy'] = headers['content-security-policy'].replace(new RegExp(`(\\b${tag}-src\\s+[^;]*)`), `$1 ${hash}`);
  }
  if (extension === '.html' && headers['content-security-policy']) {
    const map = content.toString().match(/<script type="importmap" data-dashboard-asset-versions>([\s\S]*?)<\/script>/);
    if (map) {
      const hash = createHash('sha256').update(map[1]).digest('base64');
      headers['content-security-policy'] = headers['content-security-policy'].replace(/(\bscript-src\s+[^;]*)/, `$1 'sha256-${hash}'`);
    }
  }
  if (cacheableCode || catalog || isPetAsset(pathname)) {
    const sha = createHash('sha256').update(content).digest('hex'), asked = /[?&]v=([0-9a-f]{16})(?:&|$)/.exec(request.url ?? '')?.[1];
    // 要的正是這一份內容（封版網址的 v 就是它的雜湊）：一年不必再問。對不上（剛換版、舊頁面）照舊五分鐘。同 asset-versions.mjs verify／pinImmutable
    if (cacheableCode && sha.startsWith(asked)) headers['cache-control'] = 'public, max-age=31536000, immutable';
    headers.etag = 'W/"' + sha + '"';
    const matches = String(request.headers['if-none-match'] ?? '').split(',')
      .some(tag => tag.trim() === '*' || tag.trim().replace(/^W\//, '') === headers.etag.slice(2));
    if (['GET', 'HEAD'].includes(request.method) && matches) {
      response.writeHead(304, headers); response.end(); return true;
    }
  }
  response.writeHead(200, headers);
  response.end(request.method === 'HEAD' ? undefined : content);
  return true;
}

// G8L-211 asset-speed: a client file's pre-compressed variant <file>.br (scripts/precompress-static.mjs), offered as the appearance packs offer
// theirs (appearance-static.mjs representation; rbl-client-static.mjs for the rbl tree). Only the binary client formats a build compresses:
// text is compressed on the fly (http-compression.mjs), png / jpg / mp3 do not shrink (a wav has a .br only when it saves a tenth). null: not this route (serveFile answers it as
// before, also when no .br is deployed); true: answered. A file that has a .br is answered here for every client, with Vary, so a shared cache
// never hands one client's representation to another.
// bgm-loop R2: a client file with a name that is not ASCII. sfxpack keeps the client's own name on disk (_hit_권총.wav, scripts/lib/odin-sfxpack.mjs
// outputName), the fx pack its percent-encoded spelling (scripts/lib/odin-fx-pack.mjs:20); the URL of either arrives encoded. The encoded spelling is
// the file first, this decoded name second (static servers decode the path, as Node's `send` does). null: no second name — not a client file,
// nothing encoded, a malformed escape, a name still encoded after one decoding, or one that would leave its folder ('.', '..', a backslash).
export function decodedClientPath(pathname) {
  if (!pathname.startsWith('/ro/client/') || !pathname.includes('%')) return null;
  let decoded;
  try { decoded = decodeURIComponent(pathname); } catch { return null; }
  if (decoded.includes('%') || decoded.includes('\\') || decoded.split('/').some(part => part === '.' || part === '..')) return null;
  return decoded;
}

export const PRECOMPRESSED_EXT = /\.(?:spr|act|pal|tga|bmp|gnd|gat|rsw|rsm|str|wav)$/i;
const TYPES = { '.bmp': 'image/bmp', '.wav': 'audio/wav' };
export async function servePrecompressedStatic(pathname, publicRoot, response, request, securityHeaders) {
  if (!pathname.startsWith('/ro/client/') || !PRECOMPRESSED_EXT.test(pathname) || !['GET', 'HEAD'].includes(request.method)) return null;
  const target = normalize(join(publicRoot, pathname.slice(1))), rel = relative(publicRoot, target);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return null;
  const packed = await readFile(`${target}.br`).catch(() => null);
  if (!packed) { const decoded = decodedClientPath(pathname); return decoded ? servePrecompressedStatic(decoded, publicRoot, response, request, securityHeaders) : null; }
  const selected = representation(request.headers?.['accept-encoding']);
  const content = selected === 'br' ? packed : await readFile(target).catch(() => null);
  if (!content) return null;
  response.writeHead(200, {
    ...securityHeaders,
    'content-type': TYPES[extname(pathname).toLowerCase()] ?? 'application/octet-stream',
    ...(selected === 'br' ? { 'content-encoding': 'br' } : {}),
    'content-length': content.length,
    'cache-control': staticCacheControl(pathname),
    vary: 'Accept-Encoding',
  });
  response.end(request.method === 'HEAD' ? undefined : content);
  return true;
}
