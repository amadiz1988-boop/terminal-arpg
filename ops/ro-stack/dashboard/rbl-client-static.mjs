// G8L-211 plan B (B2): the raw client tree Legacy reads, served as Legacy's remote client serves it — Legacy asks for
// remoteClient + "data/..." (vendor/rbl/Core/FileManager.js:248-262, each path segment encodeURIComponent'd) and gets the client file's bytes.
// The tree is content addressed (public/ro/client/rbl/obj/<sha256>.bin, deploy-211 admits .bin since #622) with one index from Legacy's name to
// the file (scripts/generate-odin-rbl-assets.mjs): Legacy's names are cp949 bytes read as latin1 characters (the GRF's own bytes), which neither
// Git, the deploy plan nor the Windows file system can hold as file names.
// null = not this namespace; false = ours but absent (a 404, never another file); true = answered. Server only (dashboard.mjs).
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { representation } from './appearance-static.mjs';

export const RBL_DATA_PREFIX = '/ro/client/rbl/data/';
export const RBL_INDEX_PATH = 'ro/client/rbl/index.json';
// BGM/ is the one other folder Legacy asks (Audio/BGM.js: Client.loadFile(`BGM/${filename}`)); its mp3 are the tree's shared rows (index.shared).
const namespace = /^\/ro\/client\/rbl\/(data|BGM)\//;
const SHA = /^[0-9a-f]{64}$/;

// Legacy's file name as the index keys it: '/' separators, ASCII lower case (GRF names are case blind; the cp949 bytes stay as they are).
export const rblKey = name => String(name).replaceAll('\\', '/').replace(/[A-Z]/g, c => c.toLowerCase());

// The request path back to Legacy's name (null: not this namespace, or not decodable). The name only looks up the index: no request path ever
// becomes a file path; the file is the index's sha.
export function rblKeyOfPath(pathname) {
  if (!namespace.test(pathname)) return null;
  try { return rblKey(pathname.slice('/ro/client/rbl/'.length).split('/').map(decodeURIComponent).join('/')); } catch { return null; }
}

const TYPES = { '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.bmp': 'image/bmp', '.jpg': 'image/jpeg', '.tga': 'application/octet-stream' };

// Legacy FileManager.js:246-300 uses the original resource key. DOM callers can use its immutable PNG variant.
const itemPngPath = /^\/ro\/client\/rbl\/item\/([0-9a-f]{64})\.png$/u;
const itemIdPath = /^\/ro\/client\/rbl\/item\/([1-9]\d{0,15})\.png$/u;
export function createRblClientStatic({ publicRoot, itemIcons }) {
  let cached = null; // { mtimeMs, files: Map<key, sha>, shared: Map<sha, url under /ro/client/> }
  async function index() {
    const file = join(publicRoot, RBL_INDEX_PATH);
    let info;
    try { info = await stat(file); } catch { return null; }
    if (cached?.mtimeMs === info.mtimeMs) return cached;
    const parsed = JSON.parse(await readFile(file, 'utf8'));
    const files = new Map();
    for (const [key, sha] of Object.entries(parsed.files ?? {})) if (SHA.test(sha)) files.set(rblKey(key), sha);
    // 素材共用：index.shared 記 sha -> 擁有者那份的網址（sfx／damage／fx）；只收 /ro/client/ 底下、沒有 . 或 .. 段的路徑，其餘當沒有。
    const shared = new Map();
    for (const [sha, url] of Object.entries(parsed.shared ?? {})) {
      if (SHA.test(sha) && typeof url === 'string' && url.startsWith('/ro/client/') && !url.split('/').some(part => part === '..' || part === '.')) shared.set(sha, url);
    }
    cached = { mtimeMs: info.mtimeMs, files, shared };
    return cached;
  }
  // asset-versions.mjs 的版本表直接讀這份（不重讀、不重算 sha）。
  serveRblClient.index = index;
  return serveRblClient;
  async function serveRblClient(pathname, response, request, securityHeaders) {
    const byId = itemIdPath.exec(pathname)?.[1];
    let png = itemPngPath.exec(pathname)?.[1];
    if (!byId && !png && !namespace.test(pathname)) return null;
    if (!['GET', 'HEAD'].includes(request.method)) return false;
    const key = rblKeyOfPath(pathname); // null (undecodable) is in no index
    let content, sha, encoded = false;
    try {
      // Keep the content hash lookup in one server-side table. The client only needs the IDs it can show.
      if (byId) {
        const target = itemIcons?.().paths.get(Number(byId));
        const privateIcon = target?.startsWith('/api/gacha/assets/');
        if (privateIcon || target?.startsWith('/ro/client/fx/')) {
          // A private picture is asked by the hash of its bytes, so a pointer kept a day never shows wrong bytes: an old hash is answered with the current file.
          const v = privateIcon && itemIcons().privateVersions?.get(target);
          response.writeHead(302, { ...securityHeaders, location: v ? `${target}?v=${v}` : target, 'cache-control': privateIcon ? 'private, max-age=86400' : 'public, max-age=60' });
          response.end();
          return true;
        }
        png = itemPngPath.exec(target)?.[1];
        if (!png) return false;
      }
      const tree = png ? null : await index();
      sha = png ? (itemIcons?.().pngShas.has(png) ? png : null) : tree?.files.get(key);
      if (!sha && key?.includes('/item/') && key.endsWith('.bmp')) sha = itemIcons?.().assets.get(key)?.bmpSha;
      if (!sha) return false;
      const url = tree?.shared.get(sha);
      // An <audio> element asks for an mp3 in byte ranges (iOS Safari needs them): the owner's route (dashboard.mjs serveMediaRange) answers those, so a shared mp3 is only pointed there.
      if (url && key.endsWith('.mp3')) { response.writeHead(302, { ...securityHeaders, location: url, 'cache-control': 'public, max-age=86400' }); response.end(); return true; }
      // G8L-211 A1 (plan B.5): obj/<sha>.bin.br is the same bytes brotli'd (scripts/generate-odin-rbl-assets.mjs); a client that takes br gets it,
      // as the appearance packs are served (appearance-static.mjs). A format already compressed has none: the .bin itself.
      if (!png && !url && representation(request.headers?.['accept-encoding']) === 'br') {
        content = await readFile(join(publicRoot, 'ro/client/rbl/obj', `${sha}.bin.br`)).catch(() => null);
        encoded = content !== null;
      }
      content ??= await readFile(url ? join(publicRoot, url.slice(1)) : join(publicRoot, 'ro/client/rbl/obj', `${sha}.bin`));
    } catch { return false; }
    const etag = `"${sha}${encoded ? '.br' : ''}"`; // a representation of its own (RFC 9110 8.8.3)
    const headers = { ...securityHeaders, 'content-type': png ? 'image/png' : TYPES[key.slice(key.lastIndexOf('.'))] ?? 'application/octet-stream',
      'cache-control': byId ? 'public, max-age=60, must-revalidate' : png ? 'public, max-age=31536000, immutable' : 'public, max-age=86400', etag, vary: 'Accept-Encoding', ...(encoded ? { 'content-encoding': 'br' } : {}) };
    if (request.headers?.['if-none-match'] === etag) { response.writeHead(304, headers); response.end(); return true; }
    response.writeHead(200, { ...headers, 'content-length': content.length });
    response.end(request.method === 'HEAD' ? undefined : content);
    return true;
  }
}
