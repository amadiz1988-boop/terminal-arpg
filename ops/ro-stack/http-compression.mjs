import compression from 'compression';
import { isAppearanceStaticPath } from './dashboard/appearance-static.mjs';

// Only non-gameplay, readonly HTTP text. In particular SSE and other API streams
// never enter a compressor: their write/flush/backpressure semantics stay intact.
export const compressReadonly = compression({
  filter(request, response) {
    if (!['GET', 'HEAD'].includes(request.method)) return false;
    const path = String(request.url ?? '').split('?')[0];
    // Appearance owns its negotiated bytes and Content-Length, including identity.
    if (isAppearanceStaticPath(path)) return false;
    if (path.startsWith('/api/') ? path !== '/api/ro-assets' :
      path !== '/' && !/\.(?:html|m?js|css|json|svg|txt|xml)$/i.test(path)) return false;
    if (String(response.getHeader('content-type') ?? '').split(';')[0].trim() === 'text/event-stream' ||
      response.hasHeader('content-range')) return false;
    return compression.filter(request, response);
  },
});
