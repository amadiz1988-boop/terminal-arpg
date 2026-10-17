import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { pipeline } from 'node:stream';
import { petFeatureHtml } from '../pet-feature.mjs';

// G8L-211 P-STATIC: static bytes live in memory, bounded and least-recently-used first out.
// A file is re-checked (one stat, no read) at most once per revalidate window when requested;
// it is re-read only when its size, mtime or inode changed. Nothing runs while nobody asks.
const STATIC_CACHE_MAX_BYTES = 128 * 1024 * 1024;
const STATIC_CACHE_MAX_ENTRY_BYTES = 16 * 1024 * 1024;
const STATIC_REVALIDATE_MS = 1000;
const IMMUTABLE = 'public, max-age=31536000, immutable';
// Content-addressed names carry a sha256 hex prefix: name.<hash>.ext (e.g. heimdall-idle.06cd03910777.webp).
const HASHED_NAME = /\.([0-9a-f]{8,64})\.[a-z0-9]+$/;

const defaultFs = { readFile, stat, createReadStream };
const transforms = { '.html': content => petFeatureHtml(content) };

export function fileFromBytes(target, content, info = {}) {
  const sha256 = createHash('sha256').update(content).digest('hex');
  const hashed = HASHED_NAME.exec(basename(target));
  return { target, content, size: content.length, sha256, etag: `"${sha256}"`,
    lastModified: info.lastModified ?? null, mtimeMs: info.mtimeMs ?? 0, ino: info.ino ?? 0,
    immutable: Boolean(hashed && sha256.startsWith(hashed[1])) };
}

export function createStaticFileCache({ fs = defaultFs, maxBytes = STATIC_CACHE_MAX_BYTES,
  maxEntryBytes = STATIC_CACHE_MAX_ENTRY_BYTES, revalidateMs = STATIC_REVALIDATE_MS, now = Date.now } = {}) {
  const entries = new Map(), loading = new Map();
  let bytes = 0;
  const forget = target => {
    const entry = entries.get(target);
    if (entry) { entries.delete(target); bytes -= entry.content?.length ?? 0; }
  };
  const remember = (target, entry) => {
    forget(target);
    if (!entry.content) return;
    entries.set(target, entry); bytes += entry.content.length;
    for (const [key, old] of entries) {
      if (bytes <= maxBytes) break;
      entries.delete(key); bytes -= old.content.length;
    }
  };
  const same = (entry, info) => entry.diskSize === info.size && entry.mtimeMs === info.mtimeMs && entry.ino === info.ino;
  async function read(target, previous) {
    const info = await fs.stat(target);
    if (!info.isFile()) throw Object.assign(Error('not a file'), { code: 'EISDIR' });
    if (previous && same(previous, info)) {
      previous.checkedAt = now(); remember(target, previous); return previous;
    }
    const transform = transforms[extname(target).toLowerCase()];
    const meta = { diskSize: info.size, mtimeMs: info.mtimeMs, ino: info.ino, lastModified: transform ? null : info.mtime.toUTCString() };
    if (info.size > maxEntryBytes && !transform) {
      // Over the per-file cap: stream from disk, validated by size and mtime, never held whole.
      forget(target);
      return { target, content: null, size: info.size, sha256: null, etag: `W/"${info.size.toString(16)}-${Math.floor(info.mtimeMs).toString(16)}"`,
        ...meta, immutable: false, stream: (start, end) => fs.createReadStream(target, { start, end }) };
    }
    let content = await fs.readFile(target);
    if (transform) content = transform(content);
    const entry = { ...fileFromBytes(target, content, meta), ...meta, checkedAt: now() };
    if (content.length <= maxEntryBytes) remember(target, entry); else forget(target);
    return entry;
  }
  return {
    async load(target) {
      const entry = entries.get(target);
      if (entry && now() - entry.checkedAt < revalidateMs) {
        entries.delete(target); entries.set(target, entry);
        return entry;
      }
      let pending = loading.get(target);
      if (!pending) {
        pending = read(target, entry).catch(error => { forget(target); throw error; })
          .finally(() => loading.delete(target));
        loading.set(target, pending);
      }
      return await pending;
    },
    stats: () => ({ entries: entries.size, bytes, loading: loading.size }),
  };
}

// NTFS opens the admin directory for /ADMIN/, /admin./, /admin / and /admin::$INDEX_ALLOCATION/ alike,
// so the gate and the cache policy compare the first segment the way the filesystem resolves it.
export function isAdminPath(pathname) {
  const first = String(pathname).split('/')[1] ?? '';
  return first.split(':')[0].replace(/[. ]+$/, '').toLowerCase() === 'admin';
}

function cachePolicy(pathname, extension, file) {
  if (isAdminPath(pathname)) return 'no-store';
  if (file.immutable) return IMMUTABLE;
  if (pathname === '/world-tree-v3b.png' || (!pathname.startsWith('/ro/') && ['.js', '.mjs', '.css'].includes(extension)))
    return 'public, max-age=300, must-revalidate';
  if (extension === '.mp4') return 'public, max-age=86400';
  if (extension === '.html') return 'no-cache';
  if (pathname.startsWith('/ro/')) return pathname.includes('/maps/') ? 'no-cache' : 'public, max-age=3600';
  if (pathname.startsWith('/assets/ui-themes/')) return 'public, max-age=86400';
  return 'no-cache';
}

function notModified(file, request) {
  if (!['GET', 'HEAD'].includes(request.method)) return false;
  const tags = request.headers['if-none-match'];
  if (tags !== undefined) {
    const own = file.etag.replace(/^W\//, '');
    return String(tags).split(',').some(tag => tag.trim() === '*' || tag.trim().replace(/^W\//, '') === own);
  }
  const since = Date.parse(request.headers['if-modified-since'] ?? '');
  return Boolean(file.lastModified) && Number.isFinite(since) && Math.floor(file.mtimeMs / 1000) * 1000 <= since;
}

function send(file, response, request, status, headers, start = 0, end = file.size - 1) {
  response.writeHead(status, { ...headers, 'content-length': end - start + 1 });
  if (request.method === 'HEAD') { response.end(); return true; }
  if (file.content) { response.end(file.content.subarray(start, end + 1)); return true; }
  // A file changed or failed mid-stream: the promised length cannot be met, so close the
  // connection instead of letting keep-alive reuse it, and leave a trace (client aborts stay quiet).
  // The short check runs on the source's 'end', before pipeline ends the response: once the response
  // finishes, Node detaches the socket and a later destroy() no longer reaches it.
  const stream = file.stream(start, end), length = end - start + 1;
  let sent = 0, short = false;
  const cut = code => {
    if (short) return; short = true;
    console.warn('G211_STATIC_STREAM_SHORT', file.target, `${sent}/${length}`, code);
    response.destroy();
  };
  stream.on('data', chunk => { sent += chunk.length; });
  stream.once('end', () => { if (sent !== length) cut('SHORT'); });
  pipeline(stream, response, error => {
    if (error && !short && error.code !== 'ERR_STREAM_PREMATURE_CLOSE') cut(error.code ?? 'ERROR');
  });
  return true;
}

// `file` comes from createStaticFileCache().load() (or fileFromBytes for a fixed buffer).
export function serveStaticContent(pathname, file, response, request, mime, securityHeaders) {
  const extension = extname(file.target).toLowerCase();
  const policy = cachePolicy(pathname, extension, file);
  const headers = { 'content-type': mime[extension] ?? 'application/octet-stream', 'cache-control': policy,
    ...securityHeaders };
  if (policy !== 'no-store') {
    headers.etag = file.etag;
    if (file.lastModified) headers['last-modified'] = file.lastModified;
    if (notModified(file, request)) { response.writeHead(304, headers); response.end(); return true; }
  }
  return send(file, response, request, 200, headers);
}

// Theme films are served in byte ranges; iOS Safari requires 206 for video. A cached film answers
// from memory; an over-cap film streams only the requested bytes.
export function serveStaticRange(pathname, file, response, request, mime, securityHeaders) {
  const headers = { 'content-type': mime['.mp4'], 'accept-ranges': 'bytes',
    'cache-control': cachePolicy(pathname, '.mp4', file), etag: file.etag,
    ...(file.lastModified ? { 'last-modified': file.lastModified } : {}), ...securityHeaders };
  const range = String(request?.headers?.range ?? '').trim();
  const ifRange = request?.headers?.['if-range'];
  const match = /^bytes=(\d*)-(\d*)$/.exec(range);
  if (!range && notModified(file, request)) { response.writeHead(304, headers); response.end(); return true; }
  // If-Range needs a strong validator (RFC 9110 13.1.5); a weak ETag never satisfies it.
  const rangeValid = !ifRange || (!file.etag.startsWith('W/') && ifRange === file.etag) ||
    (Boolean(file.lastModified) && ifRange === file.lastModified);
  if (!match || (!match[1] && !match[2]) || !rangeValid)
    return send(file, response, request, 200, headers);
  const size = file.size;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (!(start <= end && start < size)) {
    response.writeHead(416, { ...headers, 'content-range': `bytes */${size}` });
    response.end();
    return true;
  }
  return send(file, response, request, 206, { ...headers, 'content-range': `bytes ${start}-${end}/${size}` }, start, end);
}
