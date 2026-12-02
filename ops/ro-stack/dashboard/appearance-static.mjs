import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { brotliDecompress } from 'node:zlib';
import { promisify } from 'node:util';
import { rawEncodedLimit, RAW_DECODED_LIMITS } from './appearance-raw-schema.mjs';

const decompress = promisify(brotliDecompress);

const prefix = '/ro/client/appearance/';
const namespace = /^\/ro\/client\/appearance(?:\/|$)/i;
const names = /^(?:root\.[0-9a-f]{16}\.json|shard\/(?:js-[a-z0-9_-]+-(?:male|female)|(?:hair|head)-[0-9]+-[0-9]+|(?:weapon|shield)-[a-z0-9_-]+-(?:male|female)|r-(?:js-[a-z0-9_-]+-(?:male|female)|hair|head|(?:weapon|shield|trail)-[a-z0-9_-]+-(?:male|female)))\.[0-9a-f]{16}\.json|obj\/[0-9a-f]{16}\.rap|raw\/[0-9a-f]{16}\.(?:spr|act|pal))$/;

export function isAppearanceStaticPath(pathname) {
  return pathname.startsWith(prefix) && names.test(pathname.slice(prefix.length));
}

export function representation(header) {
  const qualities = new Map();
  for (const part of String(header ?? '').toLowerCase().split(',')) {
    const [coding, ...parameters] = part.trim().split(';');
    if (!coding) continue;
    const q = parameters.find(value => value.trim().startsWith('q='))?.trim().slice(2);
    qualities.set(coding, q === undefined ? 1 : /^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/.test(q) ? Number(q) : 0);
  }
  const br = qualities.get('br') ?? qualities.get('*') ?? 0;
  const identity = qualities.get('identity') ?? (qualities.get('*') === 0 ? 0 : 1);
  if (br > 0 && (!qualities.has('identity') || br >= identity)) return 'br';
  return identity > 0 ? 'identity' : null;
}

// null means another static namespace; false means reserved but absent/invalid.
// Never let an appearance miss fall through to identity files or other views.
export async function serveAppearanceStatic(pathname, publicRoot, response, request, securityHeaders) {
  const rawPath = String(request.url ?? '').split('?')[0];
  if (!namespace.test(pathname) && !namespace.test(rawPath.replaceAll('\\', '/'))) return null;
  if (!isAppearanceStaticPath(pathname) || rawPath !== pathname || !['GET', 'HEAD'].includes(request.method)) return false;
  // U4d: weapon/shield shards hold one reference per suffix x group (32 KiB, same as the loader and the reference reader).
  const encodedMax = pathname.includes('/obj/') ? 524288 : /\/shard\/(?:weapon|shield)-/.test(pathname) ? 32768 : pathname.includes('/shard/') ? 8192 : 16384;
  const raw = /\/raw\/([0-9a-f]{16})\.(spr|act|pal)$/.exec(pathname);
  const limit = raw ? rawEncodedLimit(raw[1],raw[2]) : encodedMax;
  let file;
  try {
    file = await open(join(publicRoot, pathname.slice(1) + '.br'), 'r');
    const info = await file.stat();
    if (!info.isFile() || info.size > limit) return false;
    // Bounded even if a concurrently replaced file grows after stat.
    const buffer = Buffer.alloc(limit + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await file.read(buffer, length, buffer.length - length, length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length > limit) return false;
    const selected = representation(request.headers['accept-encoding']);
    if (!selected) {
      response.writeHead(406, { ...securityHeaders, vary: 'Accept-Encoding', 'cache-control': 'no-store' });
      response.end();
      return true;
    }
    // Match the producer reference reader's raw limits (not its decoded-pixel account).
    const maxOutputLength = raw ? RAW_DECODED_LIMITS[raw[2]] : pathname.includes('/obj/') ? 64 * 1024 * 1024 : 4 * 1024 * 1024;
    const stored = buffer.subarray(0, length);
    const content = selected === 'br' ? stored : await decompress(stored, { maxOutputLength });
    response.writeHead(200, {
      ...securityHeaders,
      'content-type': pathname.endsWith('.json') ? 'application/json; charset=utf-8' : 'application/octet-stream',
      ...(selected === 'br' ? { 'content-encoding': 'br' } : {}),
      'content-length': content.length,
      'cache-control': 'public, max-age=31536000, immutable',
      vary: 'Accept-Encoding',
    });
    response.end(request.method === 'HEAD' ? undefined : content);
    return true;
  } catch {
    return false;
  } finally {
    await file?.close();
  }
}
