import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

export function mediaRange(header, length) {
  if (!header) return { start: 0, end: length - 1, status: 200 };
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, length - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), length - 1) : length - 1;
  return [start, end].every(Number.isSafeInteger) && start >= 0 && start <= end && start < length ? { start, end, status: 206 } : null;
}

// Auth is enforced by the Dashboard route before this function. Explicit private
// root admission is required; no fallback to a user directory or public copy.
export async function serveAuctionMedia(request, response, relative, root = process.env.G8L_AUCTION_ASSET_ROOT) {
  if (!root) throw Object.assign(new Error('AUCTION_PRIVATE_ASSETS_NOT_ADMITTED'), { status: 503 });
  const record = JSON.parse(await readFile(new URL('../../docs/project-control/world-tree-auction-v1-private-assets.json', import.meta.url), 'utf8'));
  const entry = record.files.find((file) => file.path === relative);
  if (!entry) throw Object.assign(new Error('auction_asset_not_found'), { status: 404 });
  const base = await realpath(root), target = await realpath(path.join(base, relative));
  const rel = path.relative(base, target);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw Object.assign(new Error('auction_asset_path_invalid'), { status: 403 });
  const bytes = await readFile(target);
  if (bytes.length !== entry.bytes || createHash('sha256').update(bytes).digest('hex') !== entry.sha256)
    throw Object.assign(new Error('AUCTION_PRIVATE_ASSET_DRIFT'), { status: 503 });
  const range = mediaRange(request.headers.range, bytes.length);
  const headers = { 'Cache-Control': 'private, no-store', 'Accept-Ranges': 'bytes', 'X-Content-Type-Options': 'nosniff' };
  if (!range) { response.writeHead(416, { ...headers, 'Content-Range': `bytes */${bytes.length}` }); response.end(); return; }
  const mime = { '.mp4': 'video/mp4', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.json': 'application/json; charset=utf-8' };
  headers['Content-Type'] = mime[path.extname(relative).toLowerCase()] || 'application/octet-stream';
  headers['Content-Length'] = range.end - range.start + 1;
  if (range.status === 206) headers['Content-Range'] = `bytes ${range.start}-${range.end}/${bytes.length}`;
  response.writeHead(range.status, headers);
  response.end(request.method === 'HEAD' ? undefined : bytes.subarray(range.start, range.end + 1));
}
