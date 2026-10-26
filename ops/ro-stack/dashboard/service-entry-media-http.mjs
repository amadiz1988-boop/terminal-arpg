import {serviceMediaMatches} from './service-media-list.mjs';
// Immutable only for a hashed name on the one public service-media list, and only
// while the bytes still start with that name's hex. Unhashed names return false
// so serveFile keeps the ordinary max-age=86400 response.
const VIDEO = new Set(['video/mp4']);
export function serveServiceEntryMedia(pathname, content, response, request = {}, securityHeaders = {}) {
  const asset = serviceMediaMatches(pathname, content);
  if (!asset) return false;
  const video = VIDEO.has(asset.type);
  const etag = `"${asset.sha256}"`;
  const headers = {...securityHeaders, 'content-type': asset.type, 'content-length': content.length,
    'cache-control':'public, max-age=31536000, immutable', 'x-content-type-options':'nosniff', etag,
    ...(video ? {'accept-ranges': 'bytes'} : {})};
  if (request.headers?.['if-none-match'] === etag) {
    delete headers['content-length']; response.writeHead(304, headers); response.end(); return true;
  }
  const range = request.headers?.range;
  if (video && range && request.method !== 'HEAD' &&
      (!request.headers['if-range'] || request.headers['if-range'] === etag)) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    let start = 0, end = content.length - 1;
    if (match) {
      if (match[1]) { start = Number(match[1]); if (match[2]) end = Math.min(Number(match[2]), end); }
      else if (match[2]) start = Math.max(0, content.length - Number(match[2]));
    }
    if (!match || (!match[1] && !match[2]) || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
        start < 0 || start >= content.length || end < start) {
      response.writeHead(416, {...headers, 'content-length': 0, 'content-range': `bytes */${content.length}`}); response.end(); return true;
    }
    response.writeHead(206, {...headers, 'content-length': end - start + 1, 'content-range': `bytes ${start}-${end}/${content.length}`});
    response.end(content.subarray(start, end + 1)); return true;
  }
  response.writeHead(200, headers); response.end(request.method === 'HEAD' ? undefined : content); return true;
}
