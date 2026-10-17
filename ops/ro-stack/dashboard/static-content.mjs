import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import { basename, extname, isAbsolute, relative, sep } from 'node:path';
import { pipeline } from 'node:stream';
import { petFeatureHtml } from '../pet-feature.mjs';

// G8L-211 P-STATIC: static bytes live in memory, bounded and least-recently-used first out.
// A file is re-checked (one stat, no read) at most once per revalidate window when requested;
// it is re-read only when its size, mtime or inode changed. Nothing runs while nobody asks.
// HTML, JS and CSS are re-checked on every request: a deploy swaps index.html and the scripts its
// new ?v= names together, and a script served stale under a new ?v= would stick for max-age=300.
const STATIC_CACHE_MAX_BYTES = 128 * 1024 * 1024;
const STATIC_CACHE_MAX_ENTRY_BYTES = 16 * 1024 * 1024;
const STATIC_REVALIDATE_MS = 1000;
const ALWAYS_REVALIDATE = new Set(['.html', '.js', '.mjs', '.css']);
const IMMUTABLE = 'public, max-age=31536000, immutable';
// Content-addressed names carry a sha256 hex prefix: name.<hash>.ext (e.g. heimdall-idle.06cd03910777.webp).
const HASHED_NAME = /\.([0-9a-f]{8,64})\.[a-z0-9]+$/;

const defaultFs = { readFile, stat, realpath, createReadStream };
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
  const entries = new Map(), loading = new Map(), realBases = new Map();
  let bytes = 0;
  // A served root's real path, once per root (dashboard.mjs has three); a failure is not remembered.
  const realBase = base => {
    let pending = realBases.get(base);
    if (!pending) {
      pending = fs.realpath(base);
      realBases.set(base, pending);
      pending.catch(() => realBases.delete(base));
    }
    return pending;
  };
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
    // Where the bytes really are (junctions and symlinks followed, 8.3 names expanded), taken again
    // whenever the file changed. Only a caller that names its root uses it (see load).
    const real = fs.realpath ? await fs.realpath(target) : null;
    const transform = transforms[extname(target).toLowerCase()];
    const meta = { diskSize: info.size, mtimeMs: info.mtimeMs, ino: info.ino, real, lastModified: transform ? null : info.mtime.toUTCString() };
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
  async function entryFor(target) {
    const entry = entries.get(target);
    const window = ALWAYS_REVALIDATE.has(extname(target).toLowerCase()) ? 0 : revalidateMs;
    if (entry && now() - entry.checkedAt < window) {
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
  }
  return {
    // With `base` (the root the target was resolved under) the real file must lie inside the real root,
    // or the load fails; the result then carries `admin` from the real path, so a junction or symlink
    // that leads into admin/ is gated like /admin/ itself (rv-275 m2).
    async load(target, base) {
      const entry = await entryFor(target);
      if (base === undefined) return entry;
      if (!entry.real) throw Object.assign(Error('real path unavailable'), { code: 'EREALPATH' });
      const rel = relative(await realBase(base), entry.real);
      if (!rel || rel.startsWith('..') || isAbsolute(rel))
        throw Object.assign(Error('outside the served root'), { code: 'EOUTSIDE' });
      return { ...entry, admin: isAdminPath('/' + rel.split(sep).join('/')) };
    },
    stats: () => ({ entries: entries.size, bytes, loading: loading.size }),
  };
}

// rv-275 B1: one decoded, normalized path for the admin gate, the file and the cache policy.
// Decoded once (%2e, %2f, %5c and the rest); \ is a separator as on Windows; empty and . segments go,
// .. pops (never above the root). Anything a filesystem could read as another name is refused, not
// guessed at: a % left after decoding (double encoding), control or format characters, : (NTFS
// streams, drives), * ? " < > |, a segment that starts or ends with a space or ends with a dot (NTFS
// strips them), an 8.3 short name (ADMIN~1), a Windows device name, and a first segment that is not
// plain ASCII (look-alikes such as a dotless i). null = refuse.
const MAX_STATIC_PATH = 2048, MAX_STATIC_SEGMENT = 255;
const REFUSED_CHARACTERS = /[%:*?"<>|\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const REFUSED_SEGMENT = /^\s|[\s.]$|~\d+(\.|$)|^(con|prn|aux|nul|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3]|conin\$|conout\$|clock\$)\s*(\.|$)/i;
export function resolveStaticPath(pathname) {
  const raw = String(pathname ?? '');
  if (!raw.startsWith('/') || raw.length > MAX_STATIC_PATH) return null;
  let decoded;
  try { decoded = decodeURIComponent(raw); } catch { return null; }
  if (REFUSED_CHARACTERS.test(decoded)) return null;
  const segments = [];
  for (const segment of decoded.split(/[\\/]/)) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') { if (!segments.length) return null; segments.pop(); continue; }
    if (segment.length > MAX_STATIC_SEGMENT || REFUSED_SEGMENT.test(segment)) return null;
    segments.push(segment);
  }
  if (segments.length && !/^[\x21-\x7e]+$/.test(segments[0])) return null;
  return { path: '/' + segments.join('/'), admin: segments[0]?.toLowerCase() === 'admin' };
}

// A path that cannot be resolved counts as admin: gated and never cached (fail closed).
export function isAdminPath(pathname) {
  return resolveStaticPath(pathname)?.admin ?? true;
}

function cachePolicy(pathname, extension, file) {
  if (file.admin || isAdminPath(pathname)) return 'no-store';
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
