import { open, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { etagMatches } from './dashboard/service-entry-media-http.mjs';
import { privateCacheHeaders, runtimeDocUrl } from './gacha-media.mjs';

export const AUCTION_ASSET_PATH = '/api/auction/assets/';
export function auctionAssetHtml(content) {
  return Buffer.from(content.toString().replace(/(<head\b[^>]*>)/i, `$1<meta name="auction-asset-root" content="${AUCTION_ASSET_PATH}">`));
}

export function mediaRange(header, length) {
  if (!header) return { start: 0, end: length - 1, status: 200 };
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, length - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), length - 1) : length - 1;
  return [start, end].every(Number.isSafeInteger) && start >= 0 && start <= end && start < length ? { start, end, status: 206 } : null;
}

// G8L-211 C18: [URL path, first 16 hex of its sha256] of the private media, for the version table asset-sw.js reads (asset-versions.mjs `recorded`): the lobby, the
// auction and the gacha ask by plain name and the worker adds ?v=. The numbered item icons stay out (2,900 rows, 35 KB): the item route points at each with its ?v= (rbl-client-static.mjs).
const recorded = async (url, root) => JSON.parse(await readFile(url, 'utf8')).files.map((file) => [root + file.path, file.sha256.slice(0, 16)]);
export const privateMediaVersions = async () => [...await recorded(runtimeDocUrl('auctionRecord'), AUCTION_ASSET_PATH),
  ...(await recorded(runtimeDocUrl('gachaRecord'), '/api/gacha/assets/')).filter(([path]) => !/item-icons\/\d/.test(path))];

// Same idiom as the service media list in dashboard/service-entry-media-http.mjs: a file's bytes are
// hashed against the record once, and the verified result is remembered by exact file. Here the memory
// is keyed by the file's size + mtime + ctime + inode, so a request whose stat is unchanged never
// hashes (Range and 304 included); any stat change drops the memory and the file is hashed again.
const verified = new Map();
const statKey = (st) => [st.size, st.mtimeMs, st.ctimeMs, st.ino].join(':');
export const auctionFileIo = { open };
const HASH_CHUNK = 1 << 20;
async function hashHandle(handle, size) {
  const hash = createHash('sha256'), chunk = Buffer.allocUnsafe(Math.min(HASH_CHUNK, Math.max(size, 1)));
  for (let at = 0; at < size;) {
    const { bytesRead } = await handle.read(chunk, 0, Math.min(chunk.length, size - at), at);
    if (!bytesRead) break;
    hash.update(chunk.subarray(0, bytesRead)); at += bytesRead;
  }
  return hash.digest('hex');
}
const driftError = () => Object.assign(new Error('AUCTION_PRIVATE_ASSET_DRIFT'), { status: 503 });

// Auth is checked here, before any 304. Explicit private root admission is required;
// no fallback to a user directory or public copy. A file whose stat is unchanged since its size and
// SHA-256 last matched the record is served without hashing; a changed stat (or a changed record)
// is verified again, and a drifted file fails closed with 503 and sends no ETag.
// The ETag is the record sha256 of the bytes verified for that stat. Logged-in only: private, so a
// shared cache never stores the bytes; how long the player's own browser keeps them: privateCacheHeaders.
export async function handleAuctionAssetRequest(request, response, account, relative, root = process.env.G8L_AUCTION_ASSET_ROOT) {
  if (!account) throw Object.assign(new Error('login_required'), { status: 401 });
  return serveAuctionMedia(request, response, relative, root);
}
export async function serveAuctionMedia(request, response, relative, root = process.env.G8L_AUCTION_ASSET_ROOT, io = auctionFileIo) {
  if (!root) throw Object.assign(new Error('AUCTION_PRIVATE_ASSETS_NOT_ADMITTED'), { status: 503 });
  const record = JSON.parse(await readFile(runtimeDocUrl('auctionRecord'), 'utf8'));
  const files = new Map(record.files.map((file) => [file.path, file]));
  const entry = files.get(relative);
  if (!entry) throw Object.assign(new Error('auction_asset_not_found'), { status: 404 });
  const base = await realpath(root), target = await realpath(path.join(base, relative));
  const rel = path.relative(base, target);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw Object.assign(new Error('auction_asset_path_invalid'), { status: 403 });
  const handle = await io.open(target, 'r');
  try {
    const st = await handle.stat();
    const known = verified.get(target);
    if (!known || known.key !== statKey(st) || known.sha256 !== entry.sha256 || st.size !== entry.bytes) {
      verified.delete(target);
      if (st.size !== entry.bytes || await hashHandle(handle, st.size) !== entry.sha256) throw driftError();
      if (statKey(await handle.stat()) !== statKey(st)) throw driftError();
      verified.set(target, { key: statKey(st), sha256: entry.sha256 });
    }
    await respond(request, response, relative, entry, handle, st.size);
  } finally { await handle.close(); }
}
async function respond(request, response, relative, entry, handle, length) {
  const etag = `"${entry.sha256}"`;
  const range = mediaRange(request.headers.range, length);
  const headers = { ...privateCacheHeaders(request, entry, range), ETag: etag, 'Accept-Ranges': 'bytes', 'X-Content-Type-Options': 'nosniff' };
  if (etagMatches(request.headers['if-none-match'], etag)) {
    delete headers['Content-Length'];
    response.writeHead(304, headers); response.end(); return;
  }
  if (!range) { response.writeHead(416, { ...headers, 'Content-Range': `bytes */${length}` }); response.end(); return; }
  const mime = { '.mp4': 'video/mp4', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.json': 'application/json; charset=utf-8' };
  headers['Content-Type'] = mime[path.extname(relative).toLowerCase()] || 'application/octet-stream';
  headers['Content-Length'] = range.end - range.start + 1;
  if (range.status === 206) headers['Content-Range'] = `bytes ${range.start}-${range.end}/${length}`;
  let body;
  if (request.method !== 'HEAD') {
    body = Buffer.allocUnsafe(range.end - range.start + 1);
    for (let got = 0; got < body.length;) {
      const { bytesRead } = await handle.read(body, got, body.length - got, range.start + got);
      if (!bytesRead) throw driftError();
      got += bytesRead;
    }
  }
  response.writeHead(range.status, headers);
  response.end(body);
}
