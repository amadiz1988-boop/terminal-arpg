import {createHash} from 'node:crypto';
// Kafra Jensen films and posters use content-hash names; the name must match the bytes.
const KAFRA_FILM = /^\/assets\/ui-themes\/kafra\/JENSEN\/jensen-[a-z0-9]+\.([0-9a-f]{16})\.(mp4|jpg|wav)$/;
const KAFRA_TYPES = {mp4:'video/mp4', jpg:'image/jpeg', wav:'audio/wav'};
// Exact manifest file names whose bytes matched the manifest sha256 when the server started. Nothing else is listed.
const verified = new Map();
const HASH_NAME = /\.([0-9a-f]{12}|[0-9a-f]{16})\.[a-z0-9]+$/;
export function verifyServiceMedia(rows, readBytes, log = () => {}) {
  for (const row of rows) {
    if (!row.hashed || row.cache !== 'public-immutable') continue;
    const prefix = HASH_NAME.exec(row.file)?.[1];
    let why = prefix ? '' : 'no hash in name';
    if (!why) {
      try {
        const bytes = readBytes(row.file);
        const sha256 = createHash('sha256').update(bytes).digest('hex');
        if (sha256 !== row.sha256 || !sha256.startsWith(prefix)) why = 'sha256 differs from manifest or file name';
        else if (bytes.length !== row.bytes) why = 'size differs from manifest';
      } catch { why = 'unreadable'; }
    }
    if (why) log('SERVICE_MEDIA_NOT_IMMUTABLE ' + row.file + ' (' + why + ')');
    else verified.set('/' + row.file, {sha256: row.sha256, type: row.type});
  }
  return verified.size;
}
export const isVerifiedServiceMedia = pathname => verified.has(pathname);
// RFC 9110 §13.1.2: If-None-Match is a list or "*", compared weakly. Shared with the private media routes.
export const etagMatches = (header, etag) => String(header ?? '').split(',').some(item => item.trim() === '*' || item.trim().replace(/^W\//, '') === etag);

const kafraDigests = new Map();
function kafraFilmAsset(pathname, content) {
  const match = KAFRA_FILM.exec(pathname);
  if (!match) return null;
  let sha256 = kafraDigests.get(pathname);
  if (!sha256) { sha256 = createHash('sha256').update(content).digest('hex'); kafraDigests.set(pathname, sha256); }
  if (!sha256.startsWith(match[1])) return null;
  return {sha256, video: match[2] === 'mp4', type: KAFRA_TYPES[match[2]]};
}
function immutableMediaHeaders(asset, size, securityHeaders, video) {
  return {...securityHeaders, 'content-type': asset.type,
    'content-length': size, 'cache-control':'public, max-age=31536000, immutable',
    'x-content-type-options':'nosniff', etag: `"${asset.sha256}"`, ...(video ? {'accept-ranges':'bytes'} : {})};
}
export function verifiedServiceMediaHeaders(pathname, size, securityHeaders = {}) {
  const asset = verified.get(pathname);
  return asset ? immutableMediaHeaders(asset, size, securityHeaders, asset.type === 'video/mp4') : null;
}
// Exact immutable names only (Heimdall included): the startup-verified list or a hash-named Kafra film.
export function serveServiceEntryMedia(pathname, content, response, request = {}, securityHeaders = {}) {
  const listed = verified.get(pathname);
  const kafra = listed ? null : kafraFilmAsset(pathname, content);
  const asset = listed ?? kafra;
  if (!asset) return false;
  const video = listed ? listed.type === 'video/mp4' : kafra.video;
  const etag = `"${asset.sha256}"`;
  const headers = immutableMediaHeaders(asset, content.length, securityHeaders, video);
  if (etagMatches(request.headers?.['if-none-match'], etag)) {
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
