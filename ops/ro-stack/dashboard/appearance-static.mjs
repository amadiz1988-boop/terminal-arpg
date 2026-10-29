import { open } from 'node:fs/promises';
import { join } from 'node:path';

const prefix = '/ro/client/appearance/';
const namespace = /^\/ro\/client\/appearance(?:\/|$)/i;
const names = /^(?:root\.[0-9a-f]{16}\.json|shard\/(?:js-[a-z0-9_-]+-(?:male|female)|(?:hair|head)-[0-9]+-[0-9]+)\.[0-9a-f]{16}\.json|obj\/[0-9a-f]{16}\.rap)$/;

export function isAppearanceStaticPath(pathname) {
  return pathname.startsWith(prefix) && names.test(pathname.slice(prefix.length));
}

// null means another static namespace; false means reserved but absent/invalid.
// Never let an appearance miss fall through to identity files or other views.
export async function serveAppearanceStatic(pathname, publicRoot, response, request, securityHeaders) {
  const rawPath = String(request.url ?? '').split('?')[0];
  if (!namespace.test(pathname) && !namespace.test(rawPath.replaceAll('\\', '/'))) return null;
  if (!isAppearanceStaticPath(pathname) || rawPath !== pathname || !['GET', 'HEAD'].includes(request.method)) return false;
  const encodedMax = pathname.includes('/obj/') ? 524288 : pathname.includes('/shard/') ? 8192 : 16384;
  let file;
  try {
    file = await open(join(publicRoot, pathname.slice(1) + '.br'), 'r');
    const { size } = await file.stat();
    if (size > encodedMax) return false;
    // Bounded even if a concurrently replaced file grows after stat.
    const buffer = Buffer.alloc(encodedMax + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await file.read(buffer, length, buffer.length - length, length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length > encodedMax) return false;
    const content = buffer.subarray(0, length);
    response.writeHead(200, {
      ...securityHeaders,
      'content-type': pathname.endsWith('.json') ? 'application/json; charset=utf-8' : 'application/octet-stream',
      'content-encoding': 'br',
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
