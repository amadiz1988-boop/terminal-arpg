// G8L-211 asset-cache（使用者 12/08）：遊戲素材的版本表 = 網頁版的 patch 清單。
// 借鏡：原廠客戶端素材存在本機（GRF），patcher 只依清單下載改過的檔；roBrowserLegacy 抓到的遠端檔存進本機 FileSystem，下次先查本機
// （src/Core/FileManager.js:209-235 getFile→onNotFound→getHTTP，:284 FileSystem.saveFile）。網頁上本機那份是 Cache Storage（asset-sw.js），
// 這份表告訴它每個網址目前的內容版本（sha256 前 16 hex）：版本相同就不問伺服器，不同才下載那一個檔。
// 網址帶 ?v=<版本> 且版本＝伺服器上這個檔的內容時，回應改為一年 immutable（g8land-hub public/_headers「網址一定帶 ?v=內容雜湊」同一做法）。
// 表的來源：rbl 樹（Legacy 的原廠檔名）＝ rbl/index.json 已有的 sha（不重算）；其餘 /ro/client/、/assets/ 底下的素材檔＝啟動後背景算一次，
// 之後依 size＋mtime 只重算改過的。名字已帶雜湊的檔（name.<16 hex>.ext、rbl/obj）本身就不變，不進表。
// 登入後才送的私有素材（大廳、拍賣、轉蛋，G8L-211 C18）版本取自它們的紀錄檔（recorded），各自一片（auction／gacha），不混進 256 片：公開頁不必多抓。
// 表切 256 片（key 的 sha256 第一個位元組）：整份約 1 MB（br），一片約 8 KB；改版只換有改動的片。
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { brotliCompressSync, constants } from 'node:zlib';
import { representation } from './appearance-static.mjs';
import { rblKey } from './rbl-client-static.mjs';

export const VERSIONS_PATH = '/ro/asset-versions.json';
export const IMMUTABLE = 'public, max-age=31536000, immutable';
const SHARD_PATH = /^\/ro\/asset-versions\/([0-9a-f]{2}|auction|gacha)\.([0-9a-f]{16})\.json$/;
const PRIVATE = /^\/api\/(auction|gacha)\/assets\//;
// 只有素材格式進表；程式、清單（.json）、頁面照舊自己驗證。
export const VERSIONED_EXT = /\.(?:png|jpe?g|webp|gif|bmp|tga|wav|ogg|mp3|m4a|mp4|webm|spr|act|pal|gnd|gat|rsw|rsm|rsx|str|gr2|imf|bin)$/i; // bin: the map packs (gfx-bake/*.bin, asked with ?v=): left out, they were downloaded again an hour later
// 名字帶自己內容雜湊的檔（static-content.mjs hashedClientFile 同一條規則）。
const SHORT_V = /^[0-9a-f]{12,16}$/;
export const HASHED_NAME = /\.[0-9a-f]{16}\.[a-z0-9.]+$/;
const RBL = '/ro/client/rbl/';

// 網址 → 表裡的 key（null：不是可解碼的網址）。rbl 樹照 rbl-client-static.mjs rblKeyOfPath（Legacy 的名字：小寫 ASCII、cp949 位元組原樣）；
// 其他檔是解碼後的路徑（磁碟上的檔名可能是原字或百分比編碼，見 static-content.mjs decodedClientPath）。asset-sw.js 有同一個函式，測試對照兩邊。
export function assetKey(pathname) {
  let decoded;
  try { decoded = String(pathname).split('/').map(decodeURIComponent).join('/'); } catch { return null; }
  return /^\/ro\/client\/rbl\/(?:data|BGM)\//.test(pathname) ? RBL + rblKey(decoded.slice(RBL.length)) : decoded;
}
export const shardOf = key => PRIVATE.exec(key)?.[1] ?? createHash('sha256').update(key, 'utf8').digest('hex').slice(0, 2);
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const sha16 = text => createHash('sha256').update(text).digest('hex').slice(0, 16);

async function hashFile(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex').slice(0, 16);
}

// 磁碟上的素材檔 → key（不進表回 null）。
function plainKey(prefix, parts) {
  const name = parts.at(-1);
  if (!VERSIONED_EXT.test(name) || HASHED_NAME.test(name)) return null;
  // 檔名已是百分比編碼的（fx 包）網址就是它本身；其他名字照瀏覽器的編碼。
  return assetKey(prefix + parts.map(part => (/%[0-9A-Fa-f]{2}/.test(part) ? part : encodeURIComponent(part))).join('/'));
}

// rblIndex(): rbl-client-static.mjs 已讀進記憶體的 index（{ files: Map<key, sha> }，null＝沒有部署）。
// roots: [{ dir, prefix, skip }] 要掃的素材資料夾；skip(第一層名) 為 true 的子資料夾不掃。
// recorded(): [[key, 版本], ...]，內容由別的路由自己核對的檔（auction-media.mjs privateMediaVersions）；和 scan 同時重讀。
// G8L-211 PK-W5: scanned at boot and on scan() (POST /api/internal/config-reload after a deploy), never on a TTL. A file replaced
// since the scan is not pinned immutable (verify() compares its size/mtime), so a deploy without a reload costs caching, never content.
export function createAssetVersions({ rblIndex, roots, recorded } = {}) {
  const plain = new Map(); // key -> { size, mtimeMs, v, file }
  let built = null, scanning = null, plainVersion = 0, builtFrom = null, listed = [];

  async function walk(dir, parts, root, seen) {
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const next = [...parts, entry.name];
      if (entry.isDirectory()) { if (!(parts.length === 0 && root.skip?.(entry.name))) await walk(join(dir, entry.name), next, root, seen); continue; }
      if (!entry.isFile()) continue;
      const key = plainKey(root.prefix, next);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const file = join(dir, entry.name);
      try {
        const info = await stat(file), prev = plain.get(key);
        if (prev && prev.size === info.size && prev.mtimeMs === info.mtimeMs) continue;
        plain.set(key, { size: info.size, mtimeMs: info.mtimeMs, v: await hashFile(file), file });
        plainVersion++;
      } catch { /* 掃描中被換掉的檔：下一輪再算 */ }
    }
  }
  // 背景掃描：一次一檔、依序，不並行；沒變的檔只 stat。
  function scan() {
    if (scanning) return scanning;
    return (scanning = (async () => {
      const before = JSON.stringify(listed);
      // 紀錄讀不到只少這兩片（那些檔照舊每次問伺服器），不連累公開素材的表。
      listed = await recorded?.().catch(error => { console.warn('ASSET_VERSIONS_RECORD_FAILED ' + String(error?.message).slice(0, 160)); return null; }) ?? listed;
      if (JSON.stringify(listed) !== before) plainVersion++;
      const seen = new Set();
      for (const root of roots ?? []) await walk(root.dir, [], root, seen);
      for (const key of plain.keys()) if (!seen.has(key)) { plain.delete(key); plainVersion++; }
    })().finally(() => { scanning = null; }));
  }

  // 表（只在 rbl index 或掃描結果變了才重建）。
  async function table() {
    const index = await rblIndex?.().catch(() => null) ?? null;
    if (built && builtFrom?.index === index && builtFrom.plainVersion === plainVersion) return built;
    const shards = new Map();
    const put = (key, v) => { const id = shardOf(key); (shards.get(id) ?? shards.set(id, {}).get(id))[key] = v; };
    // mp3 是 <audio> 用 Range 要的、共用的轉到擁有者那份（rbl-client-static.mjs）：不進表。
    for (const [key, sha] of index?.files ?? []) if (!key.endsWith('.mp3')) put(RBL + key, sha.slice(0, 16));
    for (const [key, { v }] of plain) put(key, v);
    for (const [key, v] of listed) if (!HASHED_NAME.test(key)) put(key, v);
    const bodies = new Map(), list = {};
    for (const id of [...shards.keys()].sort(byText)) {
      const body = JSON.stringify(Object.fromEntries(Object.entries(shards.get(id)).sort(([a], [b]) => byText(a, b))));
      const hash = sha16(body);
      list[id] = hash;
      bodies.set(id, { hash, body, br: null });
    }
    const root = JSON.stringify({ schema: 'g8-asset-versions/1', shards: list });
    builtFrom = { index, plainVersion };
    built = { root, etag: `"${sha16(root)}"`, bodies, lookup: shards };
    return built;
  }

  // 這個網址帶的 v 是不是伺服器上這個檔目前的內容。
  async function verify(pathname, v) {
    const key = assetKey(pathname);
    if (key === null) return false;
    // 前 12 碼也算（光影圖、天空、傷害數字的登記檔寫 12 碼）：以前只認 16 碼，那些圖一小時就過期重抓。
    if (!SHORT_V.test(v) || !(await table()).lookup.get(shardOf(key))?.[key]?.startsWith(v)) return false;
    const entry = plain.get(key);
    if (!entry) return true; // the rbl tree: its own index is the truth
    const info = await stat(entry.file).catch(() => null);
    return info !== null && info.size === entry.size && info.mtimeMs === entry.mtimeMs;
  }

  // GET /ro/asset-versions.json（每次驗證，ETag）與 /ro/asset-versions/<片>.<雜湊>.json（不變）。null：不是這裡的網址。
  async function serve(pathname, response, request, securityHeaders) {
    const shard = SHARD_PATH.exec(pathname);
    if (pathname !== VERSIONS_PATH && !shard) return null;
    if (!['GET', 'HEAD'].includes(request.method)) return false;
    const current = await table();
    const head = request.method === 'HEAD';
    if (!shard) {
      const headers = { ...securityHeaders, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-cache', etag: current.etag };
      if (request.headers?.['if-none-match'] === current.etag) { response.writeHead(304, headers); response.end(); return true; }
      response.writeHead(200, { ...headers, 'content-length': Buffer.byteLength(current.root) });
      response.end(head ? undefined : current.root);
      return true;
    }
    const entry = current.bodies.get(shard[1]);
    if (!entry || entry.hash !== shard[2]) return false;
    const br = representation(request.headers?.['accept-encoding']) === 'br';
    if (br) entry.br ??= brotliCompressSync(entry.body, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } });
    const content = br ? entry.br : Buffer.from(entry.body);
    response.writeHead(200, { ...securityHeaders, 'content-type': 'application/json; charset=utf-8', 'cache-control': IMMUTABLE, vary: 'Accept-Encoding',
      'content-length': content.length, ...(br ? { 'content-encoding': 'br' } : {}) });
    response.end(head ? undefined : content);
    return true;
  }

  return { scan, verify, serve, table };
}

// 已驗證的 ?v= 請求：不管後面哪個路由回應（rbl 樹、靜態檔、影音 Range），成功回應一律一年 immutable，並帶 x-asset-v 讓 asset-sw.js 核對。
export function pinImmutable(response, v) {
  const writeHead = response.writeHead;
  response.writeHead = function pinned(status, ...rest) {
    if (status === 200 || status === 206 || status === 304) {
      const headers = rest.find(arg => arg && typeof arg === 'object' && !Array.isArray(arg));
      if (headers) {
        for (const name of Object.keys(headers)) if (name.toLowerCase() === 'cache-control') delete headers[name];
        Object.assign(headers, { 'cache-control': IMMUTABLE, 'x-asset-v': v });
      } else { this.setHeader('cache-control', IMMUTABLE); this.setHeader('x-asset-v', v); }
    }
    return writeHead.call(this, status, ...rest);
  };
}
