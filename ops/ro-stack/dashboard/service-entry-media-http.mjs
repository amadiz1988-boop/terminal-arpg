import {HEIMDALL_ASSETS} from './service-entry-heimdall.mjs';
import {createHash} from 'node:crypto';
// Kafra Jensen films and posters use content-hash names; the name must match the bytes.
const KAFRA_FILM = /^\/assets\/ui-themes\/kafra\/JENSEN\/jensen-[a-z0-9]+\.([0-9a-f]{16})\.(mp4|jpg|wav)$/;
const KAFRA_TYPES = {mp4:'video/mp4', jpg:'image/jpeg', wav:'audio/wav'};
const kafraDigests = new Map();
function kafraFilmAsset(pathname, content) {
  const match = KAFRA_FILM.exec(pathname);
  if (!match) return null;
  let sha256 = kafraDigests.get(pathname);
  if (!sha256) { sha256 = createHash('sha256').update(content).digest('hex'); kafraDigests.set(pathname, sha256); }
  if (!sha256.startsWith(match[1])) return null;
  return {sha256, video: match[2] === 'mp4', type: KAFRA_TYPES[match[2]]};
}
// Exact immutable names only. Asset admission verifies bytes before promotion.
export function serveServiceEntryMedia(pathname, content, response, request = {}, securityHeaders = {}) {
  const heimdall = Object.values(HEIMDALL_ASSETS).find(a => a.url === pathname);
  const kafra = heimdall ? null : kafraFilmAsset(pathname, content);
  const asset = heimdall ?? kafra;
  if (!asset) return false;
  const video = heimdall ? pathname === HEIMDALL_ASSETS.video.url : kafra.video;
  const etag = `"${asset.sha256}"`;
  const headers = {...securityHeaders, 'content-type':kafra ? kafra.type : video ? 'video/mp4' : 'image/webp',
    'content-length':content.length, 'cache-control':'public, max-age=31536000, immutable',
    'x-content-type-options':'nosniff', etag, ...(video ? {'accept-ranges':'bytes'} : {})};
  if (request.headers?.['if-none-match'] === etag) {
    delete headers['content-length']; response.writeHead(304,headers); response.end(); return true;
  }
  const range = request.headers?.range;
  if (video && range && request.method !== 'HEAD' &&
      (!request.headers['if-range'] || request.headers['if-range'] === etag)) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    let start = 0, end = content.length - 1;
    if (match) {
      if (match[1]) {start=Number(match[1]); if(match[2])end=Math.min(Number(match[2]),end);}
      else if (match[2]) start=Math.max(0,content.length-Number(match[2]));
    }
    if (!match || (!match[1] && !match[2]) || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
        start < 0 || start >= content.length || end < start) {
      response.writeHead(416,{...headers,'content-length':0,'content-range':`bytes */${content.length}`}); response.end(); return true;
    }
    response.writeHead(206,{...headers,'content-length':end-start+1,'content-range':`bytes ${start}-${end}/${content.length}`});
    response.end(content.subarray(start,end+1)); return true;
  }
  response.writeHead(200,headers); response.end(request.method === 'HEAD' ? undefined : content); return true;
}
