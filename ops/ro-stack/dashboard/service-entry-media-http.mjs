import {SERVICE_HEIMDALL_MEDIA} from './service-entry-heimdall.mjs';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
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

// Logged-in media (gacha, auction). Each request still reads the file and digests it, so a swapped
// file fails closed. The counter moves only when the cached ETag string differs; the bytes themselves
// are not kept. Startup hashing of the whole root was measured and rejected: auction's 22 files are 51.9 MB.
const privateEtags = new Map();
export const privateMediaStats = {hashes: 0};
export async function privateMediaEtag(root, relative, files) {
  const row = files.get(relative);
  if (!row) return undefined;
  const bytes = await readFile(join(root, relative));
  const key = root + '\0' + relative;
  const etag = privateEtags.get(key);
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (etag !== `"${digest}"`) privateMediaStats.hashes += 1;
  if (bytes.length !== row.bytes || digest !== row.sha256) { privateEtags.delete(key); return null; }
  privateEtags.set(key, `"${digest}"`);
  return {etag: `"${digest}"`, bytes};
}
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
  const listed = verified.get(pathname);
  const heimdall = listed ? null : SERVICE_HEIMDALL_MEDIA.find(a => a.url === pathname);
  const kafra = listed || heimdall ? null : kafraFilmAsset(pathname, content);
  const asset = listed ?? heimdall ?? kafra;
  if (!asset) return false;
  const video = listed ? listed.type === 'video/mp4' : heimdall ? pathname.endsWith('.mp4') : kafra.video;
  const etag = `"${asset.sha256}"`;
  const headers = {...securityHeaders, 'content-type':listed ? listed.type : kafra ? kafra.type : video ? 'video/mp4' : 'image/webp',
    'content-length':content.length, 'cache-control':'public, max-age=31536000, immutable',
    'x-content-type-options':'nosniff', etag, ...(video ? {'accept-ranges':'bytes'} : {})};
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
