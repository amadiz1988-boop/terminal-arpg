import { createHash } from 'node:crypto';
import { extname } from 'node:path';
import { petFeatureHtml } from '../pet-feature.mjs';

// Five minutes bounds reuse of existing URLs that are not content-addressed.
export function serveStaticContent(pathname, target, content, response, request, mime, securityHeaders) {
  const extension = extname(target).toLowerCase();
  if (extension === '.html') content = petFeatureHtml(content);
  const cacheableCode = pathname === '/world-tree-v3b.png' ||
    (!pathname.startsWith('/admin/') && !pathname.startsWith('/ro/') &&
      ['.js', '.mjs', '.css'].includes(extension));
  const headers = {
    'content-type': mime[extension] ?? 'application/octet-stream',
    'cache-control': cacheableCode ? 'public, max-age=300, must-revalidate' :
      pathname.startsWith('/ro/') && !pathname.includes('/maps/') ? 'public, max-age=3600' :
        pathname.startsWith('/assets/ui-themes/') ? 'public, max-age=86400' : 'no-store',
    ...securityHeaders,
  };
  // Import maps are inline by HTML specification. Authorize only the generated map's exact bytes.
  if (extension === '.html' && headers['content-security-policy']) {
    const map = content.toString().match(/<script type="importmap" data-dashboard-asset-versions>([\s\S]*?)<\/script>/);
    if (map) {
      const hash = createHash('sha256').update(map[1]).digest('base64');
      headers['content-security-policy'] = headers['content-security-policy'].replace(/(\bscript-src\s+[^;]*)/, `$1 'sha256-${hash}'`);
    }
  }
  if (cacheableCode) {
    headers.etag = 'W/"' + createHash('sha256').update(content).digest('hex') + '"';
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
