// G8L-211 asset-cache（使用者 12/08）：遊戲素材長期快取。規則（出處：g211-asset-cache prompt 1～3）：
//   伺服器：素材網址帶 ?v=<內容 sha256 前 16 hex> 且等於伺服器上這個檔目前的內容 → 一年 immutable（＋x-asset-v）；不符或沒帶 → 原本的標頭。
//     版本表 /ro/asset-versions.json（每次驗證、ETag）＋256 片（不變網址）；rbl 樹取 index 的 sha，其他素材檔背景算、改了（size/mtime）才重算；
//     名字已帶雜湊的檔、清單／程式不進表。
//   Service Worker：本機那份版本相同 → 直接給（0 請求）；不同或沒有 → 只抓那一個（?v=），伺服器確認版本才存；Range 從本機切 206；
//     表裡沒有、API、頁面、帶查詢字串的不攔；版本表換了只刪本機版本不在新表的條目，名字帶雜湊的同名舊版只留最新。
//   頁面：開場預載跳過已在本機的檔（不發 GET、不發 HEAD）；清除按鈕刪掉兩個快取；註冊時要求 storage.persist。
// 變異都在記憶體改原始碼（SW 以文字載入 vm；伺服器模組以 data: URL 載入改過的原始碼）。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { createHash, webcrypto } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createOpeningPreload } from '../ops/ro-stack/dashboard/opening-preload.mjs';
import { clearAssetCache, cachedAsset, registerAssetCache, warmVersions, ASSET_CACHES } from '../ops/ro-stack/dashboard/asset-cache.mjs';

const DASH = path.resolve(import.meta.dirname, '../ops/ro-stack/dashboard');
const read = file => fs.readFileSync(path.join(DASH, file), 'utf8').replaceAll('\r\n', '\n');
const SW = read('asset-sw.js'), VERSIONS = read('asset-versions.mjs');
const swap = (source, from, to) => { assert.equal(source.split(from).length, 2, `mutation anchor: ${from}`); return source.replace(from, () => to); };
// asset-versions.mjs 的相對 import 換成絕對網址，才能從 data: URL 載入（變異用）。
const loadVersions = (source = VERSIONS) => import(`data:text/javascript;base64,${Buffer.from(source
  .replace("'./appearance-static.mjs'", `'${pathToFileURL(path.join(DASH, 'appearance-static.mjs')).href}'`)
  .replace("'./rbl-client-static.mjs'", `'${pathToFileURL(path.join(DASH, 'rbl-client-static.mjs')).href}'`)).toString('base64')}`);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
// sweep() 在背景跑、每個檔算一次雜湊（執行緒池，機器忙時會慢）：還有雜湊在算就重數，30 輪都沒有才算停了。
let digesting = 0;
const countedCrypto = { subtle: { digest: async (...args) => { digesting += 1; try { return await webcrypto.subtle.digest(...args); } finally { digesting -= 1; } } } };
const settle = async () => { for (let idle = 0; idle < 30; idle = digesting ? 0 : idle + 1) await new Promise(resolve => setImmediate(resolve)); };

// 假的 http response：記下 writeHead／setHeader／end。
function fakeResponse() {
  const res = { status: 0, headers: {}, body: undefined, set: {} };
  res.setHeader = (name, value) => { res.set[name] = value; };
  res.writeHead = (status, headers) => { res.status = status; res.headers = { ...res.set, ...headers }; };
  res.end = body => { res.body = body; };
  return res;
}
const get = (url, headers = {}) => ({ method: 'GET', headers, url });

// 一棵假的素材樹：/ro/client 底下的一般素材、帶雜湊名的檔、清單；/assets 底下的圖；rbl 樹的 index。
function tree() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'g211-asset-cache-'));
  const put = (rel, text) => { const file = path.join(dir, rel); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };
  put('client/npcs/freyja/anim.mp4', 'film-1');
  put('client/sfx/_hit_권총.wav', 'sound');
  put('client/fx/%ED%95%9C.wav', 'encoded');
  put('client/items/icon.0123456789abcdef.png', 'hashed');
  put('client/npcs/manifest.json', '{}');
  put('client/gfx-bake/g8l_hub.t2-models.bin', 'map-pack');
  put('client/rbl/obj/x.bin', 'not scanned');
  put('client/rbl/data/zz.spr', 'only the index names the rbl tree');
  put('assets/ui-themes/rainbow-bridge/art.49fd488c8954.webp', 'art');
  const files = new Map([['data/sprite/a.spr', sha('spr')], ['data/texture/±â.bmp', sha('bmp')], ['bgm/01.mp3', sha('mp3')]]);
  const index = { files };
  return { dir, put, index, roots: [{ dir: path.join(dir, 'client'), prefix: '/ro/client/', skip: name => name === 'rbl' }, { dir: path.join(dir, 'assets'), prefix: '/assets/' }] };
}

async function server(mod, t = tree(), extra = {}) {
  const versions = mod.createAssetVersions({ rblIndex: async () => t.index, roots: t.roots, ...extra });
  await versions.scan();
  return { t, versions };
}

// ── 伺服器：版本表與 ?v= ─────────────────────────────────────────────
async function serverRules(mod) {
  const { t, versions } = await server(mod);
  const v = text => sha(text).slice(0, 16);
  // ?v= 等於內容 → true；其他一律 false。
  assert.equal(await versions.verify('/ro/client/npcs/freyja/anim.mp4', v('film-1')), true, 'plain file at its version');
  assert.equal(await versions.verify('/ro/client/npcs/freyja/anim.mp4', v('film-2')), false, 'another version');
  assert.equal(await versions.verify('/ro/client/npcs/freyja/anim.mp4', v('film-1').toUpperCase()), false, 'upper case is not a version');
  assert.equal(await versions.verify('/ro/client/npcs/freyja/anim.mp4', v('film-1').slice(0, 12)), true, 'the 12-character version our manifests write');
  assert.equal(await versions.verify('/ro/client/npcs/freyja/anim.mp4', v('film-1').slice(0, 11)), false, 'too short');
  assert.equal(await versions.verify('/ro/client/npcs/freyja/anim.mp4', v('film-2').slice(0, 12)), false, 'another short version');
  for (const bad of [undefined, null, '', '0', 'toString', '__proto__', 'constructor', false, 0]) assert.equal(await versions.verify('/ro/client/npcs/freyja/anim.mp4', bad), false, `v=${String(bad)}`);
  assert.equal(await versions.verify('/ro/client/sfx/other.wav', v('sound')), false, 'another name');
  assert.equal(await versions.verify(`/ro/client/sfx/${encodeURIComponent('_hit_권총.wav')}`, v('sound')), true, 'raw non-ASCII name, encoded URL');
  assert.equal(await versions.verify(`/ro/client/fx/${encodeURIComponent('한.wav')}`, v('encoded')), true, 'percent-encoded file name, encoded URL');
  assert.equal(await versions.verify('/ro/client/fx/%E0%A4%A.wav', v('encoded')), false, 'malformed escape');
  // rbl 樹：Legacy 的名字（大小寫不分、cp949 位元組當 latin1），版本＝index 的 sha 前 16。
  assert.equal(await versions.verify('/ro/client/rbl/data/SPRITE/A.SPR', sha('spr').slice(0, 16)), true, 'rbl name is case blind');
  assert.equal(await versions.verify(`/ro/client/rbl/data/texture/${encodeURIComponent('±â')}.bmp`, sha('bmp').slice(0, 16)), true, 'rbl cp949 name');
  assert.equal(await versions.verify('/ro/client/rbl/BGM/01.mp3', sha('mp3').slice(0, 16)), false, 'rbl mp3 is not versioned (Range, shared)');
  assert.equal(await versions.verify('/ro/client/rbl/data/sprite/none.spr', sha('spr').slice(0, 16)), false, 'absent rbl name');
  assert.equal(await versions.verify('/ro/client/rbl/data/zz.spr', v('only the index names the rbl tree')), false, 'rbl folder is not scanned');
  // 不進表：名字帶雜湊、清單、rbl 底下被略過的資料夾。12 hex 的名字不算雜湊名，進表。
  assert.equal(await versions.verify('/ro/client/items/icon.0123456789abcdef.png', v('hashed')), false, 'hash-named file');
  assert.equal(await versions.verify('/ro/client/npcs/manifest.json', v('{}')), false, 'catalog');
  assert.equal(await versions.verify('/ro/client/gfx-bake/g8l_hub.t2-models.bin', v('map-pack').slice(0, 12)), true, 'a map pack: a year, not an hour (12/29: the World Tree, 10.6 MB again on each trip)');
  assert.equal(await versions.verify('/assets/ui-themes/rainbow-bridge/art.49fd488c8954.webp', v('art')), true, '/assets media');
  // 版本表：根每次驗證（no-cache＋ETag，304）；片網址不變（immutable），舊雜湊 404。
  const root = fakeResponse();
  assert.equal(await versions.serve('/ro/asset-versions.json', root, get(), { 'x-sec': '1' }), true);
  assert.equal(root.status, 200); assert.equal(root.headers['cache-control'], 'no-cache'); assert.equal(root.headers['x-sec'], '1');
  const list = JSON.parse(root.body);
  assert.equal(list.schema, 'g8-asset-versions/1');
  const again = fakeResponse();
  await versions.serve('/ro/asset-versions.json', again, get('', { 'if-none-match': root.headers.etag }), {});
  assert.equal(again.status, 304, 'unchanged root is a 304');
  const key = '/ro/client/npcs/freyja/anim.mp4', id = mod.shardOf(key);
  const piece = fakeResponse();
  assert.equal(await versions.serve(`/ro/asset-versions/${id}.${list.shards[id]}.json`, piece, get(), {}), true);
  assert.equal(piece.status, 200); assert.equal(piece.headers['cache-control'], mod.IMMUTABLE);
  assert.equal(JSON.parse(piece.body)[key], v('film-1'));
  const br = fakeResponse();
  await versions.serve(`/ro/asset-versions/${id}.${list.shards[id]}.json`, br, get('', { 'accept-encoding': 'gzip, br' }), {});
  assert.equal(br.headers['content-encoding'], 'br');
  assert.equal(await versions.serve(`/ro/asset-versions/${id}.0000000000000000.json`, fakeResponse(), get(), {}), false, 'stale shard is a 404');
  assert.equal(await versions.serve('/ro/asset-versions.json', fakeResponse(), { method: 'POST', headers: {} }, {}), false, 'POST');
  assert.equal(await versions.serve('/ro/client/npcs/freyja/anim.mp4', fakeResponse(), get(), {}), null, 'not this route');
  // 同名檔改內容：重掃後版本跟著變，舊版本不再驗證通過（網址一定變）；刪掉的檔離開表。
  await new Promise(resolve => setTimeout(resolve, 20));
  t.put('client/npcs/freyja/anim.mp4', 'film-2-longer');
  fs.unlinkSync(path.join(t.dir, 'client/sfx/_hit_권총.wav')); // rmSync silently keeps a non-ASCII name on Windows (Node 24)
  // G8L-211 PK-W5: before the explicit rescan the table still names the old version, but the replaced / deleted file is not pinned to it
  assert.equal(await versions.verify(key, v('film-1')), false, 'replaced since the scan: not pinned to the old version');
  assert.equal(await versions.verify(`/ro/client/sfx/${encodeURIComponent('_hit_권총.wav')}`, v('sound')), false, 'deleted since the scan: not pinned');
  await versions.scan();
  assert.equal(await versions.verify(key, v('film-1')), false, 'old version after change');
  assert.equal(await versions.verify(key, v('film-2-longer')), true, 'new version after change');
  assert.equal(await versions.verify(`/ro/client/sfx/${encodeURIComponent('_hit_권총.wav')}`, v('sound')), false, 'deleted file');
  const after = fakeResponse();
  await versions.serve('/ro/asset-versions.json', after, get('', { 'if-none-match': root.headers.etag }), {});
  assert.equal(after.status, 200, 'changed table is a new root');
  const gone = '/ro/client/sfx/_hit_권총.wav', goneShard = mod.shardOf(gone), goneHash = JSON.parse(after.body).shards[goneShard];
  if (goneHash) { const piece = fakeResponse(); await versions.serve(`/ro/asset-versions/${goneShard}.${goneHash}.json`, piece, get(), {}); assert.equal(JSON.parse(piece.body)[gone], undefined, 'a deleted file leaves the table on the rescan'); }
  const changed = Object.keys(list.shards).filter(s => JSON.parse(after.body).shards[s] !== list.shards[s]);
  assert.ok(changed.includes(id) && changed.length <= 2, `only the changed shards move: ${changed.join(",")}`);
  fs.rmSync(t.dir, { recursive: true, force: true });
}

// 已驗證的 ?v=：不管哪個路由回應，200／206／304 都是一年 immutable＋x-asset-v；其他狀態不動。
function pinRules(mod) {
  for (const status of [200, 206, 304]) {
    const res = fakeResponse(); mod.pinImmutable(res, 'abcdef0123456789');
    res.writeHead(status, { 'Cache-Control': 'public, max-age=86400', etag: '"x"' });
    assert.equal(res.headers['cache-control'], mod.IMMUTABLE, `status ${status}`); assert.equal(res.headers['Cache-Control'], undefined);
    assert.equal(res.headers['x-asset-v'], 'abcdef0123456789'); assert.equal(res.headers.etag, '"x"');
  }
  const bare = fakeResponse(); mod.pinImmutable(bare, 'abcdef0123456789'); bare.writeHead(200);
  assert.equal(bare.headers['cache-control'], mod.IMMUTABLE, 'writeHead without headers');
  for (const status of [302, 404, 416]) {
    const res = fakeResponse(); mod.pinImmutable(res, 'abcdef0123456789'); res.writeHead(status, { 'cache-control': 'no-store' });
    assert.equal(res.headers['cache-control'], 'no-store', `status ${status}`); assert.equal(res.headers['x-asset-v'], undefined);
  }
}

// ── Service Worker（vm 裡跑真的 asset-sw.js，假的 caches／fetch）────────────
const ORIGIN = 'https://play.example';
function fakeCaches() {
  const stores = new Map();
  const keyOf = request => { const url = new URL(typeof request === 'string' ? request : request.url, ORIGIN); return url.pathname + url.search; };
  const open = async name => {
    if (!stores.has(name)) stores.set(name, new Map());
    const store = stores.get(name);
    return {
      match: async request => { const hit = store.get(keyOf(request)); return hit ? hit.clone() : undefined; },
      put: async (request, response) => { const bytes = new Uint8Array(await response.arrayBuffer()); store.delete(keyOf(request)); store.set(keyOf(request), new Response(bytes, { status: response.status, headers: response.headers })); },
      delete: async request => store.delete(keyOf(request)),
      keys: async () => [...store.keys()].map(key => new Request(ORIGIN + key)),
    };
  };
  return { stores, open, delete: async name => stores.delete(name), match: async () => undefined };
}
function swWorld(net, source = SW, hold = null) {
  const handlers = {}, calls = [], caches = fakeCaches();
  const fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url, ORIGIN);
    const range = typeof input === 'string' ? init.headers?.range : input.headers?.get?.('range');
    calls.push({ path: url.pathname + url.search, cache: init.cache, range: range ?? null });
    if (hold) await hold(url);
    const answer = net(url, range);
    return answer instanceof Response ? answer : new Response(null, { status: 404 });
  };
  const self = { addEventListener: (type, fn) => { handlers[type] = fn; }, location: { origin: ORIGIN }, skipWaiting() {}, clients: { claim: async () => {} } };
  runInNewContext(source, { self, caches, fetch, crypto: countedCrypto, TextEncoder, ReadableStream, Response, Request, Headers, URL, Uint8Array, JSON, Object, Map, Set, Promise, String, Number, Math, Error, decodeURIComponent, console });
  const waits = [];
  async function request(pathname, { mode = 'cors', method = 'GET', range = null } = {}) {
    const headers = new Headers(range ? { range } : {});
    let responded = Promise.resolve(null);
    const event = { request: { url: ORIGIN + pathname, method, mode, headers, signal: undefined }, respondWith: p => { responded = p; }, waitUntil: p => waits.push(p) };
    handlers.fetch(event);
    await Promise.all(waits.splice(0)); // the navigation's root load
    const response = await responded;
    await Promise.all(waits.splice(0)); await settle();
    return response;
  }
  function raw(pathname, range) {
    let responded = null;
    handlers.fetch({ request: { url: ORIGIN + pathname, method: 'GET', mode: 'no-cors', headers: new Headers(range ? { range } : {}), signal: undefined }, respondWith: p => { responded = p; }, waitUntil: p => waits.push(p) });
    return responded;
  }
  const stored = async () => { await Promise.all(waits.splice(0)); await settle(); };
  async function message(data) { await handlers.message({ data, waitUntil: p => waits.push(p) }); await Promise.all(waits.splice(0)); await settle(); }
  return { request, raw, stored, calls, caches, handlers, message };
}
// 一台假的伺服器：table = { key: 內容 }，版本＝內容的 sha 前 16；?v= 對才帶 x-asset-v。
function fakeServer(contents, { untracked = new Set(), redirected = new Set() } = {}) {
  const table = () => { const shards = {}; for (const [key, text] of Object.entries(contents)) { if (untracked.has(key)) continue; const id = /^\/api\/(auction|gacha)\/assets\//.exec(key)?.[1] ?? createHash('sha256').update(key, 'utf8').digest('hex').slice(0, 2); (shards[id] ??= {})[key] = sha(text).slice(0, 16); } return shards; };
  const shardHash = body => sha(JSON.stringify(body)).slice(0, 16);
  return (url, range) => {
    const shards = table();
    if (url.pathname === '/ro/asset-versions.json') return Response.json({ schema: 'g8-asset-versions/1', shards: Object.fromEntries(Object.entries(shards).map(([id, body]) => [id, shardHash(body)])) });
    const piece = /^\/ro\/asset-versions\/([0-9a-f]{2}|auction|gacha)\.([0-9a-f]{16})\.json$/.exec(url.pathname);
    if (piece) return shards[piece[1]] && shardHash(shards[piece[1]]) === piece[2] ? Response.json(shards[piece[1]]) : null;
    const decoded = decodeURIComponent(url.pathname), key = decoded.startsWith('/ro/client/rbl/') ? decoded.toLowerCase() : decoded, text = contents[key];
    if (text === undefined) return null;
    const v = url.searchParams.get('v'), ok = v === sha(text).slice(0, 16);
    if (range) { const [, a, b] = /bytes=(\d+)-(\d*)/.exec(range), part = text.slice(Number(a), b ? Number(b) + 1 : undefined); // 同 asset-versions.mjs:145：?v= 對的 206 也帶 x-asset-v
      return new Response(part, { status: 206, headers: { 'content-range': `bytes ${a}-${Number(a) + part.length - 1}/${text.length}`, ...(ok ? { 'x-asset-v': v } : {}) } }); }
    const response = new Response(text, { status: 200, headers: { 'content-type': 'application/octet-stream', 'content-encoding': 'br', 'content-length': String(Buffer.byteLength(text)), ...(ok ? { 'x-asset-v': v } : {}) } });
    if (redirected.has(key)) Object.defineProperty(response, 'redirected', { value: true });
    return response;
  };
}
const assetCalls = calls => calls.filter(call => !call.path.startsWith('/ro/asset-versions'));

async function swRules(source = SW) {
  const contents = { '/ro/client/npcs/freyja/anim.mp4': 'film-1-bytes', '/ro/client/rbl/data/sprite/a.spr': 'spr', '/ro/client/hashed/icon.0123456789abcdef.png': 'h1' };
  const untracked = new Set(['/ro/client/npcs/untracked.png']), redirected = new Set(['/ro/client/npcs/moved.png']);
  contents['/ro/client/npcs/untracked.png'] = 'u'; contents['/ro/client/npcs/moved.png'] = 'm';
  const world = swWorld(fakeServer(contents, { untracked, redirected }), source);
  await world.request('/', { mode: 'navigate' });
  // 第一次：本機沒有 → 只抓那一個檔、帶 ?v=，伺服器確認版本才存。
  const first = await world.request('/ro/client/npcs/freyja/anim.mp4');
  assert.equal(await first.text(), 'film-1-bytes');
  const v1 = sha('film-1-bytes').slice(0, 16);
  assert.deepEqual(assetCalls(world.calls).map(call => call.path), [`/ro/client/npcs/freyja/anim.mp4?v=${v1}`], 'first load downloads once, by version');
  // 第二次（含「隔天」：HTTP 快取清了，Cache Storage 還在）：0 個素材請求。
  world.calls.length = 0;
  await world.request('/', { mode: 'navigate' });
  const second = await world.request('/ro/client/npcs/freyja/anim.mp4');
  assert.equal(await second.text(), 'film-1-bytes');
  assert.equal(second.headers.get('content-encoding'), null, 'stored body is decoded: no content-encoding');
  assert.deepEqual(assetCalls(world.calls), [], 'second load: no asset request');
  assert.equal(world.calls.filter(call => call.path === '/ro/asset-versions.json').every(call => call.cache === 'no-cache'), true, 'root is revalidated');
  // Range（<video>）從本機切 206。
  const part = await world.request('/ro/client/npcs/freyja/anim.mp4', { range: 'bytes=2-5' });
  assert.equal(part.status, 206); assert.equal(await part.text(), 'lm-1'); assert.equal(part.headers.get('content-range'), 'bytes 2-5/12');
  const tail = await world.request('/ro/client/npcs/freyja/anim.mp4', { range: 'bytes=-5' });
  assert.equal(await tail.text(), 'bytes'); assert.equal(tail.headers.get('content-range'), 'bytes 7-11/12');
  const open = await world.request('/ro/client/npcs/freyja/anim.mp4', { range: 'bytes=10-' });
  assert.equal(await open.text(), 'es');
  const over = await world.request('/ro/client/npcs/freyja/anim.mp4', { range: 'bytes=10-50' });
  assert.equal(over.headers.get('content-range'), 'bytes 10-11/12', 'end clamped to the size');
  const bad = await world.request('/ro/client/npcs/freyja/anim.mp4', { range: 'bytes=40-50' });
  assert.equal(bad.status, 416); assert.equal(bad.headers.get('content-range'), 'bytes */12');
  assert.deepEqual(assetCalls(world.calls), [], 'ranges from the store: no request');
  // 名字帶雜湊的檔：不查表、存了就不再問。
  await world.request('/ro/client/hashed/icon.0123456789abcdef.png');
  world.calls.length = 0;
  await world.request('/ro/client/hashed/icon.0123456789abcdef.png');
  assert.deepEqual(assetCalls(world.calls), [], 'hash-named file from the store');
  // rbl 樹（Legacy 的名字、大寫網址）同一份。
  await world.request('/ro/client/rbl/data/SPRITE/A.SPR');
  world.calls.length = 0;
  assert.equal(await (await world.request('/ro/client/rbl/data/SPRITE/A.SPR')).text(), 'spr'); // Legacy asks one spelling
  assert.deepEqual(assetCalls(world.calls), [], 'rbl name from the store');
  // 不攔：API、頁面、程式、帶查詢字串、表裡沒有的（照舊走網路、不存）。
  for (const pathname of ['/api/session', '/app.js', '/ro/client/npcs/freyja/anim.mp4?x=1', '/ro/data/skill-trees.json',
    '/ro/client/appearance/root.0123456789abcdef.json', '/ro/client/appearance/obj/0123456789abcdef.rap']) assert.equal(await world.request(pathname), null, `not intercepted: ${pathname}`);
  assert.equal(await world.request('/ro/client/npcs/freyja/anim.mp4', { method: 'POST' }), null, 'POST');
  // 帶內容版本的程式與樣式：接手代抓（WebKit 才用得到自己的 HTTP 快取），原網址、一次、不另存；沒帶版本、後台的不接手。
  for (const url of ['/app.js?v=0123456789abcdef', '/world-tree/core.mjs?v=0123456789abcdef', '/styles.css?v=0123456789abcdef']) {
    world.calls.length = 0; assert.ok(await world.request(url), `program fetched here: ${url}`); assert.equal(world.calls.length, 1, url);
    assert.equal(world.caches.stores.get('g8-assets-1').has(url.split('?')[0]), false, `not stored: ${url}`);
  }
  for (const url of ['/app.js?v=old', '/admin/server-ops.js?v=0123456789abcdef', '/api/x.js?v=0123456789abcdef']) assert.equal(await world.request(url), null, `not intercepted: ${url}`);
  world.calls.length = 0;
  const absent = await world.request('/ro/client/npcs/none.mp4');
  assert.equal(absent.status, 404); assert.deepEqual(assetCalls(world.calls).map(call => call.path), ['/ro/client/npcs/none.mp4'], 'not in the table: as before');
  assert.equal(world.caches.stores.get('g8-assets-1').has('/ro/client/npcs/none.mp4'), false);
  assert.equal(await (await world.request('/ro/client/npcs/untracked.png')).text(), 'u');
  assert.equal(world.caches.stores.get('g8-assets-1').has('/ro/client/npcs/untracked.png'), false, 'not in the table: not stored');
  assert.equal(await (await world.request('/ro/client/npcs/moved.png')).text(), 'm');
  assert.equal(world.caches.stores.get('g8-assets-1').has('/ro/client/npcs/moved.png'), false, 'a redirected answer is not stored');
  // 本機有舊版本（沒被清到）：版本不同就重抓，不拿舊的給。
  world.caches.stores.get('g8-assets-1').set('/ro/client/npcs/freyja/anim.mp4', new Response('stale', { headers: { 'x-asset-v': '0000000000000000' } }));
  assert.equal(await (await world.request('/ro/client/npcs/freyja/anim.mp4')).text(), 'film-1-bytes', 'stale entry is not served');
  // 改版：只有改動的那一個檔重新下載；版本不在新表的本機條目被刪，沒變的留著。
  contents['/ro/client/npcs/freyja/anim.mp4'] = 'film-2-bytes';
  delete contents['/ro/client/rbl/data/sprite/a.spr'];
  contents['/ro/client/hashed/icon.fedcba9876543210.png'] = 'h2';
  world.calls.length = 0;
  await world.request('/', { mode: 'navigate' });
  await settle();
  const store = world.caches.stores.get('g8-assets-1');
  assert.equal(store.has('/ro/client/rbl/data/sprite/a.spr'), false, 'an entry whose version left the table is dropped');
  assert.equal(store.has('/ro/client/npcs/freyja/anim.mp4'), false, 'an entry with an old version is dropped');
  assert.equal(store.has('/ro/client/hashed/icon.0123456789abcdef.png'), true, 'hash-named entry stays');
  assert.equal(await (await world.request('/ro/client/npcs/freyja/anim.mp4')).text(), 'film-2-bytes');
  assert.deepEqual(assetCalls(world.calls).map(call => call.path), [`/ro/client/npcs/freyja/anim.mp4?v=${sha('film-2-bytes').slice(0, 16)}`], 'only the changed file');
  // 名字帶雜湊的同名新版存進來後，下一次換表時舊版被刪。
  await world.request('/ro/client/hashed/icon.fedcba9876543210.png');
  contents['/ro/client/other.png'] = 'o';
  await world.request('/', { mode: 'navigate' }); await settle();
  assert.equal(store.has('/ro/client/hashed/icon.0123456789abcdef.png'), false, 'older hash-named version dropped');
  assert.equal(store.has('/ro/client/hashed/icon.fedcba9876543210.png'), true, 'newest hash-named version kept');
  // 伺服器沒確認版本（部署換檔的空檔）：給頁面但不存。
  const racing = swWorld((url, range) => { const r = fakeServer(contents)(url, range); if (r && url.searchParams.has('v')) r.headers.delete('x-asset-v'); return r; }, source);
  await racing.request('/', { mode: 'navigate' });
  assert.equal(await (await racing.request('/ro/client/other.png')).text(), 'o');
  assert.equal(racing.caches.stores.get('g8-assets-1')?.has('/ro/client/other.png') ?? false, false, 'unconfirmed version is not stored');
  // 離線：用上次存的表與本機檔。
  const offline = swWorld(fakeServer(contents), source);
  await offline.request('/', { mode: 'navigate' }); await offline.request('/ro/client/other.png');
  let down = false; const live = fakeServer(contents);
  const again = swWorld((url, range) => (down ? (() => { throw new TypeError('offline'); })() : live(url, range)), source);
  await again.request('/', { mode: 'navigate' }); await again.request('/ro/client/other.png');
  down = true;
  await again.request('/', { mode: 'navigate' });
  assert.equal(await (await again.request('/ro/client/other.png')).text(), 'o', 'offline: stored table and file');
  // 音樂只要一段：這次走網路，背景整首存一次。
  contents['/ro/client/bgm/track.mp3'] = 'music-bytes';
  const music = swWorld(fakeServer(contents), source);
  await music.request('/', { mode: 'navigate' });
  assert.equal((await music.request('/ro/client/bgm/track.mp3', { range: 'bytes=0-' })).status, 206);
  assert.equal(music.caches.stores.get('g8-assets-1').has('/ro/client/bgm/track.mp3'), true, 'audio stored whole in the background');
  // R41 R2c：從頭要（bytes=0-）只抓一份 ?v=：串流給元素、同一份存進本機（206 存成 200、不帶 content-range）；同時來的整檔請求等它，不另抓。
  const trackCalls = music.calls.filter(call => call.path.startsWith('/ro/client/bgm/track.mp3'));
  assert.equal(trackCalls.length, 1, 'one download for the stream and the store'); assert.match(trackCalls[0].path, /[?]v=/);
  const kept = music.caches.stores.get('g8-assets-1').get('/ro/client/bgm/track.mp3');
  assert.equal(kept.status, 200); assert.equal(kept.headers.get('content-range'), null); assert.equal(await kept.clone().text(), 'music-bytes');
  contents['/ro/client/npcs/film.mp4'] = 'film-bytes!';
  const film = swWorld(fakeServer(contents), source, url => (url.pathname === '/ro/client/npcs/film.mp4' ? new Promise(resolve => setTimeout(resolve, 30)) : null));
  await film.request('/', { mode: 'navigate' });
  const [played, listed] = await Promise.all([film.request('/ro/client/npcs/film.mp4', { range: 'bytes=0-' }), film.request('/ro/client/npcs/film.mp4')]);
  assert.equal(played.status, 206); assert.equal(await played.text(), 'film-bytes!'); assert.equal(await listed.text(), 'film-bytes!');
  assert.equal(film.calls.filter(call => call.path.startsWith('/ro/client/npcs/film.mp4')).length, 1, 'the preload waits for the stream\'s copy');
  // 伺服器沒確認版本、只回一部分、或轉址：串流照給，不存這份；音樂改在背景整首抓一次存（原本的做法）。
  for (const [name, bend] of [['unconfirmed', r => { r.headers.delete('x-asset-v'); return r; }],
    ['partial', r => new Response('musi', { status: 206, headers: { 'content-range': 'bytes 0-3/11', 'x-asset-v': r.headers.get('x-asset-v') } })],
    ['redirected', r => Object.defineProperty(r, 'redirected', { value: true })]]) {
    const odd = swWorld((url, range) => { const r = fakeServer(contents)(url, range); return r && range && url.pathname === '/ro/client/bgm/track.mp3' ? bend(r) : r; }, source);
    await odd.request('/', { mode: 'navigate' });
    assert.equal((await odd.request('/ro/client/bgm/track.mp3', { range: 'bytes=0-' })).status, 206);
    assert.equal(odd.calls.filter(call => call.path.startsWith('/ro/client/bgm/track.mp3')).length, 2, `${name}: the stream is not kept, the whole track is fetched`);
    assert.equal(await odd.caches.stores.get('g8-assets-1').get('/ro/client/bgm/track.mp3').clone().text(), 'music-bytes', `${name}: the stored copy is the whole confirmed track`);
  }
  // 整檔請求邊下邊交給頁面（開場進度條照收到的位元組走），不等整檔下載、存完；公開清單不先查版本表。
  { const film = '/ro/client/npcs/freyja/anim.mp4', base = fakeServer({ [film]: 'film-1' }); let body;
    const slow = swWorld((url, range) => { const answer = base(url, range); if (url.pathname !== film) return answer;
      return new Response(new ReadableStream({ start(c) { body = c; c.enqueue(new TextEncoder().encode('film')); } }), { status: 200, headers: answer.headers }); }, source);
    const early = await Promise.race([slow.raw(film), new Promise(resolve => { setTimeout(resolve, 2000, null); })]);
    assert.ok(early, 'the first bytes reach the page before the last ones are here');
    const reader = early.body.getReader(); assert.equal(new TextDecoder().decode((await reader.read()).value), 'film');
    body.enqueue(new TextEncoder().encode('-1')); body.close(); assert.equal(new TextDecoder().decode((await reader.read()).value), '-1'); await slow.stored();
    slow.calls.length = 0; assert.equal(await (await slow.request(film)).text(), 'film-1'); assert.deepEqual(assetCalls(slow.calls), [], 'and it was stored');
    const lists = swWorld(base, source); await lists.request('/ro/client/npcs/manifest.json');
    assert.deepEqual(lists.calls.map(call => call.path), ['/ro/client/npcs/manifest.json'], 'a public list: one request, no table'); }
  // 頁面自己帶內容版本的網址（光影圖、天空、傷害數字：sha256 前 12 碼）：同時要兩次只抓一份，之後由本機給；不是表上這一版、或別的查詢字串照舊走網路。
  const PIC = '/ro/client/gfx-bake/hub.webp'; contents[PIC] = 'bake-bytes';
  const short = sha('bake-bytes').slice(0, 12), asked = world => world.calls.filter(call => call.path.startsWith(PIC));
  const bake = swWorld(fakeServer(contents), source, url => (url.pathname === PIC ? new Promise(resolve => setTimeout(resolve, 30)) : null));
  await bake.request('/', { mode: 'navigate' });
  const twice = await Promise.all([bake.request(`${PIC}?v=${short}`), bake.request(`${PIC}?v=${short}`)]);
  assert.deepEqual(await Promise.all(twice.map(r => r.text())), ['bake-bytes', 'bake-bytes']);
  assert.equal(asked(bake).length, 1, 'two at once: one download');
  assert.equal(await (await bake.request(`${PIC}?v=${short}`)).text(), 'bake-bytes'); assert.equal(asked(bake).length, 1, 'then from the store');
  assert.ok(await bake.request(`${PIC}?v=${'0'.repeat(12)}`)); assert.equal(asked(bake).length, 2, 'another version is asked of the network');
  // 光影清單（名字帶內容雜湊：m/<場景>.<8 碼>.json、index.<12 碼>.json）：預載兩次、舞台、背景執行緒、進場同時要也只抓一份，不查版本表，之後都由本機給；改版後舊的那份換表時刪掉。
  const LIST = '/ro/client/gfx-bake/m/g8l_hub.0a5484e3.json', INDEX = '/ro/client/gfx-bake/index.2001c79635f4.json'; contents[LIST] = '{"a":1}'; contents[INDEX] = '{"i":1}';
  const five = swWorld(fakeServer(contents), source, url => (url.pathname === LIST ? new Promise(resolve => setTimeout(resolve, 30)) : null));
  await five.request('/', { mode: 'navigate' });
  assert.deepEqual(await Promise.all((await Promise.all(Array.from({ length: 5 }, () => five.request(LIST)))).map(r => r.text())), Array(5).fill('{"a":1}'));
  await five.request(INDEX); await five.request(INDEX); await five.request(LIST);
  assert.deepEqual(assetCalls(five.calls).map(call => call.path), [LIST, INDEX], 'five at once: one download, then from the store');
  const NEXT = LIST.replace('0a5484e3', 'dd13f70a'); contents[NEXT] = '{"a":2}';
  assert.equal(await (await five.request(NEXT)).text(), '{"a":2}'); contents['/ro/client/another.png'] = 'n';
  await five.request('/', { mode: 'navigate' }); await settle();
  assert.deepEqual([LIST, NEXT, INDEX].map(key => five.caches.stores.get('g8-assets-1').has(key)), [false, true, true], 'the older list of the same map is dropped');
  // 地圖包只留最近去過的 12 張：去第 14 張時最久沒去的兩張整張刪掉（清單也刪），中間又去過的留著；別的素材不動；存滿（put 失敗）照樣給頁面。
  const mapFiles = n => ['m/map#.0123abcd.json', 'map#.webp', 'map#.t2-models.bin'].map(file => `/ro/client/gfx-bake/${file.replace('#', n)}`), other = ['/ro/client/other.png', '/ro/client/gfx-bake/water-caustic.bin'];
  for (const file of [...other, ...Array.from({ length: 14 }, (_, i) => mapFiles(i + 1)).flat()]) contents[file] ??= file;
  const trips = swWorld(fakeServer(contents), source); await trips.request('/', { mode: 'navigate' });
  for (const file of [...other, ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 13, 14].flatMap(mapFiles)]) await trips.request(file);
  assert.deepEqual([...trips.caches.stores.get('g8-assets-1').keys()].toSorted(), [...other, ...[1, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14].flatMap(mapFiles)].toSorted(), 'the 12 maps visited last, whole; other media and the shared water stay');
  const full = swWorld(fakeServer(contents), source), openStore = full.caches.open; full.caches.open = async name => ({ ...await openStore(name), ...(name === 'g8-asset-versions-1' ? {} : { put: async () => { throw new DOMException('full', 'QuotaExceededError'); } }) });
  await full.request('/', { mode: 'navigate' }); assert.equal(await (await full.request(mapFiles(1)[2])).text(), mapFiles(1)[2], 'a full device still shows the map');
  // 中途的段（bytes=N-）照舊走網路，不存。
  const mid = swWorld(fakeServer(contents), source);
  await mid.request('/', { mode: 'navigate' });
  assert.equal(await (await mid.request('/ro/client/npcs/film.mp4', { range: 'bytes=5-' })).text(), 'bytes!');
  assert.equal(mid.caches.stores.get('g8-assets-1')?.has('/ro/client/npcs/film.mp4') ?? false, false, 'a middle range is not stored');
  assert.equal(await (await mid.request('/ro/client/bgm/track.mp3', { range: 'bytes=6-' })).text(), 'bytes');
  assert.equal(mid.caches.stores.get('g8-assets-1').has('/ro/client/bgm/track.mp3'), true, 'music asked from the middle: stored whole in the background');
}

// 讀取優化 ③（C）：頁面交來這次要載的路徑，SW 先併發取它們用得到的版本片（去重、有上限的併發），之後每個檔不再各自等一次片；壞輸入不報錯、不取。
async function warmRules(source = SW) {
  const names = Array.from({ length: 40 }, (_, i) => `/ro/client/rbl/data/sprite/f${i}.spr`);
  const contents = Object.fromEntries(names.map(name => [name, name]));
  contents['/ro/client/hashed/icon.0123456789abcdef.png'] = 'h';
  for (const key of ['/api/session', '7', 'null']) contents[key] = 'x'; // these keys exist in the table: only the page's scope check keeps them out
  let inflight = 0, peak = 0;
  const hold = async url => { if (!url.pathname.startsWith('/ro/asset-versions/')) return; peak = Math.max(peak, ++inflight); await settle(); inflight--; };
  const world = swWorld(fakeServer(contents), source, hold);
  await world.request('/', { mode: 'navigate' });
  const pieces = () => world.calls.filter(call => /^\/ro\/asset-versions\/[0-9a-f]{2}\./.test(call.path)).map(call => call.path);
  const ids = new Set(await Promise.all(names.map(async name => createHash('sha256').update(name, 'utf8').digest('hex').slice(0, 2))));
  world.calls.length = 0;
  await world.message({ type: 'warm-versions', paths: [...names.map(name => name.toUpperCase().replace('/RO/CLIENT/RBL/DATA/SPRITE/', '/ro/client/rbl/data/SPRITE/')), ...names, '/api/session', '/ro/client/hashed/icon.0123456789abcdef.png', 7, null] });
  assert.equal(pieces().length, ids.size, 'one request for each distinct shard the list needs, none for out-of-scope, hash-named or bad entries');
  assert.equal(new Set(pieces()).size, ids.size, 'no shard twice');
  assert.equal(peak > 1 && peak <= 4, true, `shards fetched side by side, at most 4 at once (peak ${peak})`);
  assert.equal(world.calls.some(call => call.path.startsWith('/ro/client/')), false, 'warming downloads no asset');
  // 之後用這些檔：不再取片，只下載檔本身。
  world.calls.length = 0;
  assert.equal(await (await world.request(names[3])).text(), names[3]);
  assert.deepEqual(world.calls.map(call => call.path.split('?')[0]), [names[3]], 'the file asks no shard of its own');
  // 一個請求同時來（暖身還在飛）：同一片共用，不重複取。
  const twice = swWorld(fakeServer(contents), source, hold);
  await twice.request('/', { mode: 'navigate' }); twice.calls.length = 0;
  await Promise.all([twice.message({ type: 'warm-versions', paths: names }), twice.request(names[0]), twice.message({ type: 'warm-versions', paths: names })]);
  assert.equal(twice.calls.filter(call => call.path.startsWith('/ro/asset-versions/')).length, ids.size, 'in-flight shards are shared');
  // 只有不合格的項目、或不是這個訊息：一片都不取。
  const idle = swWorld(fakeServer(contents), source, hold);
  await idle.request('/', { mode: 'navigate' }); idle.calls.length = 0;
  await idle.message({ type: 'warm-versions', paths: ['/api/session', '/ro/client/hashed/icon.0123456789abcdef.png', 7, null, '/ro/client/%E0%A4%A'] });
  await idle.message({ type: 'other', paths: names });
  assert.deepEqual(idle.calls, [], 'out-of-scope, hash-named, non-string, malformed entries and other messages ask for no shard');
  // 不是這個訊息、沒有路徑、片取不到：不報錯，檔照舊自己處理。
  for (const data of [undefined, { type: 'other', paths: names }, { type: 'warm-versions' }, { type: 'warm-versions', paths: 'x' }]) await world.message(data);
  const broken = swWorld((url, range) => (url.pathname.startsWith('/ro/asset-versions/') && url.pathname !== '/ro/asset-versions.json' ? null : fakeServer(contents)(url, range)), source);
  await broken.request('/', { mode: 'navigate' });
  await broken.message({ type: 'warm-versions', paths: names });
  assert.equal((await broken.request(names[1])).status, 200, 'shards unavailable: the file still comes as before');
  // 根表沒有（離線第一次）：不取。
  const dead = swWorld(() => { throw new TypeError('offline'); }, source);
  await dead.message({ type: 'warm-versions', paths: names });
  assert.equal(dead.calls.length > 0, true); // only the root was tried
  assert.equal(dead.calls.every(call => call.path === '/ro/asset-versions.json'), true, 'no root: no shard asked');
}

// SW 與伺服器的 key 一致（同一張表才查得到）。
async function keyParity(mod, source = SW) {
  const context = { self: { addEventListener() {}, location: { origin: ORIGIN } }, caches: fakeCaches(), crypto: countedCrypto, TextEncoder, URL, decodeURIComponent, String };
  runInNewContext(`${source}\n;globalThis.__key = assetKey; globalThis.__shard = shardOf;`, context);
  for (const pathname of ['/ro/client/npcs/a b/x.png', '/ro/client/npcs/a%20b/x.png', `/ro/client/rbl/data/Texture/${encodeURIComponent('±â')}/A.BMP`, '/ro/client/rbl/BGM/01.MP3',
    `/ro/client/sfx/${encodeURIComponent('_hit_권총.wav')}`, '/ro/client/fx/%2541.wav', '/ro/client/bad/%E0%A4%A.png', '/assets/ui-themes/X.PNG', '/ro/client/rbl/data/a%5Cb.spr', '/api/auction/assets/My%20Song.mp3', '/api/gacha/assets/hub/god-1.webp', '/api/other/assets/x.png']) {
    const key = mod.assetKey(pathname);
    assert.equal(context.__key(pathname), key, `assetKey ${pathname}`);
    if (key !== null) assert.equal(await context.__shard(key), mod.shardOf(key), `shardOf ${pathname}`);
  }
}

// G8L-211 C18：大廳、拍賣、轉蛋的私有素材（/api/auction/assets/、/api/gacha/assets/）走同一套：網址由 SW 帶上內容版本，本機有就 0 請求。
// iPhone 的 <video>／<audio> 先問 bytes=0-1、再問 bytes=0-<結尾>：兩段共用一次整檔下載、邊下邊給，存好後都從本機切。
const LOBBY = '/api/auction/assets/', GACHA = '/api/gacha/assets/';
async function privateRules(source = SW) {
  const contents = { [LOBBY + 'npcs/a.png']: 'cutout', [LOBBY + 'manifest.json']: '{"sins":[]}', [LOBBY + 'My Song_320k.mp3']: 'song-bytes', [GACHA + 'gods/films/god.mp4']: 'god-film-bytes', '/assets/ui-themes/kafra.mp4': 'kafra-film', '/ro/client/other.png': 'o' };
  const untracked = new Set([GACHA + 'gods/item-icons/5911.png']); contents[GACHA + 'gods/item-icons/5911.png'] = 'icon';
  const v = key => sha(contents[key]).slice(0, 16), store = world => world.caches.stores.get('g8-assets-1');
  const world = swWorld(fakeServer(contents, { untracked }), source);
  await world.request('/', { mode: 'navigate' });
  // 圖與清單：第一次各抓一次、帶 ?v=；第二次 0 請求。
  for (const key of [LOBBY + 'npcs/a.png', LOBBY + 'manifest.json']) assert.equal(await (await world.request(key)).text(), contents[key]);
  assert.deepEqual(assetCalls(world.calls).map(call => call.path), [LOBBY + 'npcs/a.png?v=' + v(LOBBY + 'npcs/a.png'), LOBBY + 'manifest.json?v=' + v(LOBBY + 'manifest.json')], 'each once, by its version');
  assert.deepEqual(world.calls.filter(call => call.path.startsWith('/ro/asset-versions/')).map(call => call.path.split('/').at(-1).split('.')[0]), ['auction'], 'the private files of one tree are one shard');
  world.calls.length = 0;
  await world.request('/', { mode: 'navigate' });
  for (const key of [LOBBY + 'npcs/a.png', LOBBY + 'manifest.json']) assert.equal(await (await world.request(key)).text(), contents[key]);
  assert.deepEqual(assetCalls(world.calls), [], 'second time: no private request');
  // 表裡沒有的（編號道具圖示）與其他 API：照舊。
  assert.equal(await (await world.request(GACHA + 'gods/item-icons/5911.png')).text(), 'icon');
  assert.equal(store(world).has(GACHA + 'gods/item-icons/5911.png'), false, 'not in the table: not stored');
  for (const other of ['/api/auction/snapshot', '/api/gacha', '/api/auction/assetsx/a.png']) assert.equal(await world.request(other), null, `not intercepted: ${other}`);
  // iPhone 的影音問法：公開、私有、名字有空格的都一樣，一次下載。
  for (const key of [GACHA + 'gods/films/god.mp4', '/assets/ui-themes/kafra.mp4', LOBBY + 'My Song_320k.mp3']) {
    const url = encodeURI(key), size = contents[key].length;
    world.calls.length = 0;
    const [probe, whole] = await Promise.all([world.raw(url, 'bytes=0-1'), world.raw(url, `bytes=0-${size - 1}`)]);
    assert.equal(probe.status, 206); assert.equal(await probe.text(), contents[key].slice(0, 2)); assert.equal(probe.headers.get('content-range'), `bytes 0-1/${size}`); assert.equal(probe.headers.get('content-length'), '2');
    assert.equal(probe.headers.get('content-encoding'), null, `${key}: the body is already decoded`);
    assert.equal(whole.status, 206); assert.equal(await whole.text(), contents[key]); assert.equal(whole.headers.get('content-range'), `bytes 0-${size - 1}/${size}`);
    await world.stored();
    assert.deepEqual(assetCalls(world.calls).map(call => [call.path, call.range]), [[`${url}?v=${v(key)}`, null]], `${key}: one whole download for both`);
    world.calls.length = 0;
    assert.equal(await (await world.request(url, { range: 'bytes=0-1' })).text(), contents[key].slice(0, 2));
    assert.equal(await (await world.request(url, { range: `bytes=0-${size - 1}` })).text(), contents[key]);
    assert.deepEqual(assetCalls(world.calls), [], `${key}: from the store`);
  }
  // 邊下邊給：檔還沒下完，開頭那一段已經到；中途的段接同一份下載；整檔的請求等它存好。
  const FILM = '/ro/client/npcs/long.mp4', text = 'first-half|second-half'; contents[FILM] = text;
  let push; const plain = fakeServer(contents);
  const slow = swWorld((url, range) => { const answer = plain(url, range); if (url.pathname !== FILM || range) return answer;
    return new Response(new ReadableStream({ start(controller) { push = part => (part === null ? controller.close() : controller.enqueue(new TextEncoder().encode(part))); } }), { headers: answer.headers }); }, source);
  await slow.request('/', { mode: 'navigate' }); slow.calls.length = 0;
  const probing = slow.raw(FILM, 'bytes=0-1'); await settle(); push('first-');
  assert.equal(await (await probing).text(), 'fi', 'the first bytes come before the file is whole');
  const all = await slow.raw(FILM, `bytes=0-${text.length - 1}`), middle = await slow.raw(FILM, 'bytes=11-16'), open = await slow.raw(FILM, 'bytes=0-');
  const listed = slow.raw(FILM, null); await settle(); // it has asked what it asks before the rest of the film comes
  push('half|sec'); push('ond-half'); push(null);
  assert.equal(await all.text(), text); assert.equal(await middle.text(), 'second'); assert.equal(await open.text(), text);
  await slow.stored(); assert.equal(await (await listed).text(), text);
  assert.equal(slow.calls.filter(call => call.path.startsWith(FILM)).length, 1, 'every range asked meanwhile shares the one download');
  assert.equal(await store(slow).get(FILM).clone().text(), text, 'stored whole');
  // 開場預載正在抓整檔：影片等它存好，不另抓一份；預載被取消就自己抓。
  const eager = swWorld(plain, source, url => (url.pathname === FILM ? new Promise(resolve => setTimeout(resolve, 30)) : null));
  await eager.request('/', { mode: 'navigate' }); eager.calls.length = 0;
  const [preloaded, played] = await Promise.all([eager.request(FILM), eager.raw(FILM, 'bytes=0-1')]);
  assert.equal(await preloaded.text(), text); assert.equal(await played.text(), 'fi');
  assert.equal(eager.calls.filter(call => call.path.startsWith(FILM)).length, 1, 'the film waits for the preload\'s copy');
  let cancelled = true; const dropped = swWorld((url, range) => { if (url.pathname === FILM && cancelled) { cancelled = false; throw new TypeError('aborted'); } return plain(url, range); }, source, url => (url.pathname === FILM ? new Promise(resolve => setTimeout(resolve, 10)) : null));
  await dropped.request('/', { mode: 'navigate' });
  const [, after] = await Promise.all([dropped.request(FILM).catch(() => null), dropped.raw(FILM, 'bytes=0-1')]);
  assert.equal(await after.text(), 'fi', 'a cancelled preload does not stop the film'); await dropped.stored();
  assert.equal(store(dropped).has(FILM), true, 'and the film keeps its own copy');
  // 沒登入（401）、伺服器沒確認版本、轉址、沒說大小：照舊把伺服器的回答給頁面，不存；下一次重新來。
  for (const [name, bend, status] of [['signed out', () => new Response('{"error":"login"}', { status: 401 }), 401], ['unconfirmed', r => { r.headers.delete('x-asset-v'); return r; }, 206],
    ['redirected', r => Object.defineProperty(r, 'redirected', { value: true }), 206], ['no size', r => { r.headers.delete('content-length'); return r; }, 206]]) {
    let bad = true; const odd = swWorld((url, range) => { const r = plain(url, range); return bad && r && url.pathname === GACHA + 'gods/films/god.mp4' ? bend(r) : r; }, source);
    await odd.request('/', { mode: 'navigate' });
    const answer = await odd.request(GACHA + 'gods/films/god.mp4', { range: 'bytes=0-1' });
    assert.equal(answer.status, status, name); assert.equal(store(odd)?.has(GACHA + 'gods/films/god.mp4') ?? false, false, `${name}: not stored`);
    bad = false;
    assert.equal(await (await odd.request(GACHA + 'gods/films/god.mp4', { range: 'bytes=0-1' })).text(), 'go');
    assert.equal(store(odd).has(GACHA + 'gods/films/god.mp4'), true, `${name}: stored once it is right again`);
  }
  // 檔名帶雜湊的影片沒有版本可對：沒登入的回答照樣不能存。
  const NAMED = LOBBY + 'npcs/anim.0123456789abcdef.mp4', out = swWorld(url => (url.pathname === NAMED ? new Response('no', { status: 401, headers: { 'content-length': '2' } }) : plain(url)), source);
  await out.request('/', { mode: 'navigate' });
  assert.equal((await out.request(NAMED, { range: 'bytes=0-1' })).status, 401); assert.equal(store(out)?.has(NAMED) ?? false, false, 'a refusal is not stored under a hashed name');
  // 影片換了內容：下一次的段是新的，不是記憶體裡那份舊的。
  const GOD = GACHA + 'gods/films/god.mp4'; contents[GOD] = 'NEW-film-bytes';
  await world.request('/', { mode: 'navigate' }); await settle();
  assert.equal(await (await world.request(GOD, { range: 'bytes=0-2' })).text(), 'NEW', 'a finished download is let go');
  // 改版：別的片變了，私有的留著；自己的版本變了，那一個檔重抓。
  contents['/ro/client/other.png'] = 'o2';
  await world.request('/', { mode: 'navigate' }); await settle();
  assert.equal(store(world).has(LOBBY + 'npcs/a.png'), true, 'another shard moved: private files stay');
  contents[LOBBY + 'npcs/a.png'] = 'cutout-2';
  await world.request('/', { mode: 'navigate' }); await settle(); world.calls.length = 0;
  assert.equal(store(world).has(LOBBY + 'npcs/a.png'), false, 'the replaced file leaves'); assert.equal(store(world).has(LOBBY + 'manifest.json'), true, 'its neighbours stay');
  assert.equal(await (await world.request(LOBBY + 'npcs/a.png')).text(), 'cutout-2');
  assert.deepEqual(assetCalls(world.calls).map(call => call.path), [LOBBY + 'npcs/a.png?v=' + v(LOBBY + 'npcs/a.png')], 'new content, new URL');
}

// 版本表的私有那兩片：來自兩份紀錄（recorded），各自一片；名字帶雜湊的不列；紀錄換了，重掃後跟著換。
async function recordedRules(mod) {
  let rows = [[LOBBY + 'npcs/a.png', 'a'.repeat(16)], [LOBBY + 'npcs/anim.0123456789abcdef.mp4', '0123456789abcdef'], [GACHA + 'hub/god-1.webp', 'b'.repeat(16)]];
  const { t, versions } = await server(mod, tree(), { recorded: async () => rows });
  const ask = async pathname => { const res = fakeResponse(); return await versions.serve(pathname, res, get(), {}) ? res : null; };
  const root = JSON.parse((await ask('/ro/asset-versions.json')).body), piece = async (list, id) => JSON.parse((await ask(`/ro/asset-versions/${id}.${list.shards[id]}.json`)).body);
  assert.deepEqual(await piece(root, 'auction'), { [LOBBY + 'npcs/a.png']: 'a'.repeat(16) }, 'a hash-named file is its own version'); assert.deepEqual(await piece(root, 'gacha'), { [GACHA + 'hub/god-1.webp']: 'b'.repeat(16) });
  assert.equal(await ask(`/ro/asset-versions/other.${root.shards.auction}.json`), null);
  rows = [[LOBBY + 'npcs/a.png', 'c'.repeat(16)], rows[2]];
  await versions.scan();
  const next = JSON.parse((await ask('/ro/asset-versions.json')).body);
  assert.deepEqual(await piece(next, 'auction'), { [LOBBY + 'npcs/a.png']: 'c'.repeat(16) }); assert.equal(next.shards.gacha, root.shards.gacha, 'only the changed tree moves');
  fs.rmSync(t.dir, { recursive: true, force: true });
  const lost = await server(mod, tree(), { recorded: async () => { throw new Error('record missing'); } }).catch(error => assert.fail(`the scan stopped: ${error.message}`));
  assert.equal(await lost.versions.verify('/ro/client/npcs/freyja/anim.mp4', sha('film-1').slice(0, 16)), true, 'a record that cannot be read costs only its own files');
  fs.rmSync(lost.t.dir, { recursive: true, force: true });
}

test('the real records fill the private shards: every plain-named file but the numbered item icons, by its own bytes', { timeout: 30_000 }, async () => {
  const { privateMediaVersions } = await import('../ops/ro-stack/auction-media.mjs'), rows = new Map(await privateMediaVersions());
  for (const [file, root] of [['world-tree-auction-v1-private-assets.json', LOBBY], ['world-tree-gacha-v1-private-assets.json', GACHA]])
    for (const row of JSON.parse(fs.readFileSync(path.resolve(DASH, '../../../docs/project-control', file), 'utf8')).files)
      assert.equal(rows.get(root + row.path), /item-icons\/\d/.test(row.path) ? undefined : row.sha256.slice(0, 16), row.path);
});

test('server: ?v= equal to the current content is immutable; the version table follows changes (asset-versions.mjs)', { timeout: 60_000 }, async () => {
  const mod = await import('../ops/ro-stack/dashboard/asset-versions.mjs');
  await serverRules(mod);
  await recordedRules(mod);
  pinRules(mod);
});

test('service worker: same version from the store with no request, changed file only, ranges, eviction (asset-sw.js)', { timeout: 60_000 }, async () => {
  await swRules();
});

test('service worker: the lobby, auction and gacha files, and the way an iPhone asks for a film (asset-sw.js)', { timeout: 60_000 }, async () => { await privateRules(); });

test('service worker: the page-listed files\' version shards are fetched side by side once (warm-versions)', { timeout: 60_000 }, async () => { await warmRules(); });
// Chrome 中止同一支影音前後段來源不同的播放：網路回應有網址，本機切的段沒有。交給 <video>／<audio> 的每一段都不帶網址，其餘照伺服器的。
async function oneSourceRules(source = SW) {
  const FILM = '/ro/client/npcs/film.mp4', NAMED = '/assets/ui-themes/merchant-trump/loop.0123456789abcdef.mp4', text = 'film-bytes!', base = fakeServer({ [FILM]: text, [NAMED]: text });
  const asIfFetched = (response, url) => Object.defineProperty(response, 'url', { value: url.href });
  for (const file of [FILM, NAMED]) {
    let body, answers = 0;
    const world = swWorld((url, range) => { const answer = base(url, range); if (url.pathname !== file) return answer;
      answers++; if (range !== 'bytes=0-') return asIfFetched(answer, url);
      return asIfFetched(new Response(new ReadableStream({ start(c) { body = c; c.enqueue(new TextEncoder().encode('film-')); } }), { status: 206, statusText: 'Partial Content', headers: { ...Object.fromEntries(answer.headers), etag: '"e"' } }), url); }, source);
    await world.request('/', { mode: 'navigate' });
    const first = await Promise.race([world.raw(file, 'bytes=0-'), new Promise(resolve => { setTimeout(resolve, 2000, null); })]);
    assert.ok(first, 'the first bytes reach the element before the last ones are here');
    assert.equal(first.url, '', 'the first piece carries no network address');
    assert.equal(first.status, 206); assert.equal(first.statusText, 'Partial Content'); assert.equal(first.headers.get('content-range'), `bytes 0-${text.length - 1}/${text.length}`);
    assert.equal(first.headers.get('etag'), '"e"'); if (file === FILM) assert.equal(first.headers.get('x-asset-v'), sha(text).slice(0, 16));
    const reader = first.body.getReader(); assert.equal(new TextDecoder().decode((await reader.read()).value), 'film-');
    const jumped = await world.raw(file, 'bytes=5-'); // asked while the rest still comes in: this one goes to the network
    assert.equal(jumped.url, '', 'a later piece from the network looks the same'); assert.equal(await jumped.text(), 'bytes!');
    body.enqueue(new TextEncoder().encode('bytes!')); body.close(); assert.equal(new TextDecoder().decode((await reader.read()).value), 'bytes!');
    await world.stored(); answers = 0;
    const later = await world.request(file, { range: 'bytes=5-' }); // 擱一陣子再播：從本機切
    assert.equal(later.url, first.url, 'the pieces before and after the pause have one source'); assert.equal(await later.text(), 'bytes!'); assert.equal(answers, 0, 'the whole file came down once');
  }
  // 沒登入之類的回答不動；不是分段的請求也不動（頁面會看它的網址）。
  const refused = asIfFetched(new Response('{"error":"login"}', { status: 401 }), new URL(ORIGIN + NAMED)), out = swWorld((url, range) => (url.pathname === NAMED ? refused : base(url, range)), source);
  await out.request('/', { mode: 'navigate' }); assert.equal(await out.raw(NAMED, 'bytes=0-'), refused);
  const plain = swWorld((url, range) => { const answer = base(url, range); return url.pathname === NAMED ? asIfFetched(answer, url) : answer; }, source);
  await plain.request('/', { mode: 'navigate' }); assert.notEqual((await plain.raw(NAMED)).url, '');
}
test('service worker: every piece of a film or song has one source, before and after a pause (asset-sw.js)', { timeout: 60_000 }, async () => { await oneSourceRules(); });
test('service worker and server name a URL the same way', { timeout: 30_000 }, async () => {
  await keyParity(await import('../ops/ro-stack/dashboard/asset-versions.mjs'));
});

test('real rbl route + pinImmutable: a verified ?v= is a year, an unversioned request keeps a day', { timeout: 30_000 }, async () => {
  const { createRblClientStatic } = await import('../ops/ro-stack/dashboard/rbl-client-static.mjs');
  const mod = await import('../ops/ro-stack/dashboard/asset-versions.mjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'g211-asset-rbl-'));
  const bytes = Buffer.from('legacy sprite'), hash = sha(bytes);
  fs.mkdirSync(path.join(root, 'ro/client/rbl/obj'), { recursive: true });
  fs.writeFileSync(path.join(root, 'ro/client/rbl/obj', `${hash}.bin`), bytes);
  fs.writeFileSync(path.join(root, 'ro/client/rbl/index.json'), JSON.stringify({ files: { 'data/sprite/a.spr': hash } }));
  try {
    const serve = createRblClientStatic({ publicRoot: root });
    const versions = mod.createAssetVersions({ rblIndex: serve.index, roots: [] });
    const ask = async (search) => {
      const url = new URL(`http://x/ro/client/rbl/data/sprite/a.spr${search}`), res = fakeResponse();
      const v = url.searchParams.get('v');
      if (v && await versions.verify(url.pathname, v)) mod.pinImmutable(res, v);
      assert.equal(await serve(url.pathname, res, get(), {}), true);
      return res;
    };
    const pinned = await ask(`?v=${hash.slice(0, 16)}`);
    assert.equal(pinned.headers['cache-control'], mod.IMMUTABLE); assert.equal(pinned.headers['x-asset-v'], hash.slice(0, 16));
    assert.equal(Buffer.compare(pinned.body, bytes), 0);
    assert.equal((await ask('')).headers['cache-control'], 'public, max-age=86400', 'unversioned: as before');
    assert.equal((await ask('?v=0000000000000000')).headers['cache-control'], 'public, max-age=86400', 'wrong version: as before');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

async function preloadRules(createOpeningPreload) {
  const calls = [];
  const fetch = async (url, init = {}) => { calls.push(`${init.method ?? 'GET'} ${url}`); return new Response('abcd', { headers: { 'content-length': '4' } }); };
  const list = async () => [{ url: '/ro/client/npcs/a.mp4', bytes: null, part: 'lobby' }, { url: '/ro/client/rbl/data/b.spr', bytes: 4, part: 'map' }, { url: '/ro/client/npcs/c.jpg', bytes: null, part: 'lobby' }];
  const stored = new Set(['/ro/client/npcs/a.mp4', '/ro/client/rbl/data/b.spr']);
  const preload = createOpeningPreload({ fetch, list, cached: async url => stored.has(url), now: () => true, loaded: () => Promise.resolve(), saveData: () => false });
  preload.map('prontera');
  for (let i = 0; i < 50 && !preload.progress().done; i++) await settle();
  assert.deepEqual(calls, ['HEAD /ro/client/npcs/c.jpg', 'GET /ro/client/npcs/c.jpg'], 'only the file not in the store');
  // 預設的 cached 讀 asset-cache.mjs 掛的 roAssetCached；沒有（SW 不支援）就照舊。
  const plainCalls = [];
  const plain = createOpeningPreload({ fetch: async url => { plainCalls.push(url); return new Response('abcd', { headers: { 'content-length': '4' } }); }, list, now: () => true, loaded: () => Promise.resolve(), saveData: () => false });
  plain.map('prontera');
  for (let i = 0; i < 50 && !plain.progress().done; i++) await settle();
  assert.equal(new Set(plainCalls).size, 3, 'no store: everything as before');
  globalThis.roAssetCached = async url => stored.has(url);
  const viaPage = [];
  const paged = createOpeningPreload({ fetch: async url => { viaPage.push(url); return new Response('abcd', { headers: { 'content-length': '4' } }); }, list, now: () => true, loaded: () => Promise.resolve(), saveData: () => false });
  paged.map('prontera');
  for (let i = 0; i < 50 && !paged.progress().done; i++) await settle();
  delete globalThis.roAssetCached;
  assert.deepEqual([...new Set(viaPage)], ['/ro/client/npcs/c.jpg'], 'default asks asset-cache.mjs roAssetCached');
  // 讀取優化 ③：沒在本機的檔的網址，在開始下載前交給 roAssetWarm（SW 先併發取版本片）；它壞了也不影響下載。
  const told = [], order = [];
  globalThis.roAssetWarm = urls => { told.push(urls); order.push('warm'); };
  const warmed = createOpeningPreload({ fetch: async url => { order.push(`GET ${url}`); return new Response('abcd', { headers: { 'content-length': '4' } }); }, list, cached: async url => stored.has(url), now: () => true, loaded: () => Promise.resolve(), saveData: () => false });
  warmed.map('prontera');
  for (let i = 0; i < 50 && !warmed.progress().done; i++) await settle();
  assert.deepEqual(told, [['/ro/client/npcs/c.jpg']], 'only files not in the store are announced, once');
  assert.equal(order[0], 'warm', 'announced before the first download');
  globalThis.roAssetWarm = () => { throw new Error('boom'); };
  const hurt = [];
  const sturdy = createOpeningPreload({ fetch: async url => { hurt.push(url); return new Response('abcd', { headers: { 'content-length': '4' } }); }, list, now: () => true, loaded: () => Promise.resolve(), saveData: () => false });
  sturdy.map('prontera');
  for (let i = 0; i < 50 && !sturdy.progress().done; i++) await settle();
  delete globalThis.roAssetWarm;
  assert.equal(new Set(hurt).size, 3, 'a failing warm does not stop the downloads');
}

test('page: the opening preload skips files already in the store (no GET, no HEAD); clear deletes both caches; persist is asked', { timeout: 30_000 }, async () => {
  await preloadRules(createOpeningPreload);
  // cachedAsset 看不含查詢字串的路徑。
  const deleted = [], matched = [];
  const storage = { open: async () => ({ match: async key => { matched.push(key); return key === '/ro/client/npcs/a.mp4' ? new Response('') : undefined; } }), delete: async name => { deleted.push(name); return true; } };
  assert.equal(await cachedAsset('/ro/client/npcs/a.mp4?x=1', storage), true);
  assert.equal(await cachedAsset('/ro/client/npcs/c.jpg', storage), false);
  assert.equal(await cachedAsset('/x', undefined), false, 'no Cache Storage');
  assert.deepEqual(matched, ['/ro/client/npcs/a.mp4', '/ro/client/npcs/c.jpg']);
  await clearAssetCache(storage);
  assert.deepEqual(deleted.toSorted(byText), [...ASSET_CACHES].toSorted(byText));
  const asked = [];
  const nav = { storage: { persist: async () => { asked.push('persist'); return true; } }, serviceWorker: { register: async url => { asked.push(url); return {}; } } };
  await registerAssetCache(nav);
  assert.deepEqual(asked.toSorted(byText), ['/asset-sw.js', 'persist']);
  assert.equal(registerAssetCache({}), null, 'no service worker support: nothing');
  const posted = [];
  const ready = { serviceWorker: { ready: Promise.resolve({ active: { postMessage: data => posted.push(data) } }) } };
  assert.equal(await warmVersions(['/ro/client/a.spr?x=1', 'https://h/ro/client/a.spr', '/ro/client/b.spr'], ready, 'https://h/'), true);
  assert.deepEqual(posted, [{ type: 'warm-versions', paths: ['/ro/client/a.spr', '/ro/client/b.spr'] }], 'paths, no query, no duplicates');
  assert.equal(await warmVersions([], ready), false, 'nothing to say: no message');
  assert.equal(await warmVersions(['/x'], {}), false, 'no service worker: nothing');
  assert.equal(await warmVersions(['/x'], { serviceWorker: { ready: Promise.reject(new Error('x')) } }), false, 'failure is quiet');
});

// ── 變異：每個判斷點刪掉或改條件，測試必須轉紅 ─────────────────────────
const SW_MUTANTS = [
  ['map packs: light left behind', '|webp|png)$/, PACKS', ')$/, PACKS'], ['map packs never dropped', '.slice(0, -PACKS_MAX)', '.slice(0, 0)'],
  ['map packs dropped by first visit', 'await order.delete(key); await order.put(key', 'if (!await order.match(key)) await order.put(key'], ['dropped map keeps its files', 'if (gone.has(PACK.exec(', 'if (!gone.has(PACK.exec('],
  ['same version served without request', "if (hit && (hashed || hit.headers.get('x-asset-v') === v)) return await ranged(hit, request);", ''],
  ['version check dropped', "hit.headers.get('x-asset-v') === v)) return await ranged", "true)) return await ranged"],
  ['store without server confirmation', "const ok = response.status === 200 && !response.redirected && (v ? response.headers.get('x-asset-v') === v : true)", 'const ok = response.status === 200 && !response.redirected && true'],
  ['download without ?v=', 'fetch(v ? `${pathname}?v=${v}` : pathname, { credentials: \'same-origin\', signal })', 'fetch(pathname, { credentials: \'same-origin\', signal })'],
  ['stream without ?v=', 'fetch(v ? `${pathname}?v=${v}` : pathname, { credentials: \'same-origin\', headers', 'fetch(pathname, { credentials: \'same-origin\', headers'],
  ['not in table still cached', "if (!hashed && !v?.startsWith(WITH_V.exec(url.search)?.[1] ?? '')) return await fetch(request);", ''],
  ['no range slicing', "if (!range || (!range[1] && !range[2])) return hit;", 'return hit;'],
  ['suffix range', 'Math.max(0, size - Number(range[2]))', '0'],
  ['range end clamp', 'Math.min(Number(range[2]), size - 1)', 'Number(range[2])'],
  ['416 check', 'if (!(start <= end && start < size))', 'if (false)'],
  ['encoding kept', "headers.delete('content-encoding');", ''],
  ['root not revalidated', "{ cache: 'no-cache', credentials: 'same-origin' }", "{ credentials: 'same-origin' }"],
  ['offline fallback', 'return stored?.shards ? stored : null;', 'return null;'],
  ['sweep skipped', 'void sweep(stored, fresh).catch(() => {});', ''],
  ['sweep keeps old versions', "if (table && hit && table[key] !== hit.headers.get('x-asset-v')) await cache.delete(request);", ''],
  ['hashed old versions kept', 'if (latest.has(name)) await cache.delete(latest.get(name));', ''],
  ['query strings intercepted', '|| (url.search && !WITH_V.test(url.search)) ||', '||'],
  ['programs left alone', 'CODE.test(url.pathname + url.search)', 'false'], ['admin programs taken', '(?!(?:admin|api|ro)\\/)', '(?!(?:api|ro)\\/)'],
  ['paper doll stored', '(?!appearance\\/)', ''],
  ['scope widened', "if (url.origin !== self.location.origin || (url.search && !WITH_V.test(url.search)) || !SCOPE.test(url.pathname)) return;", "if (url.origin !== self.location.origin || url.search) return;"],
  ['POST intercepted', "if (request.method !== 'GET') return;", ''],
  ['hashed regex', 'const HASHED = /\\.[0-9a-f]{16}\\.[a-z0-9.]+$|', 'const HASHED = /\\.[0-9a-f]{99}\\.[a-z0-9.]+$|'],
  ['baked light lists asked each time', '|^\\/ro\\/client\\/gfx-bake\\/(?:index', '|^\\/none\\/(?:index'], ['old baked light lists kept', '|\\.[0-9a-f]{8,12}(\\.json)$/', '/'],
  ['audio not stored', 'if (AUDIO.test(pathname)) event.waitUntil(download(cache, pathname, v).then(got => got.stored).catch(() => {}));\n      return await fetch(request);', 'return await fetch(request);'],
  ['stream fallback not stored', "else { release(); if (AUDIO.test(pathname)) event.waitUntil(download(cache, pathname, v).then(got => got.stored).catch(() => {})); }", 'else release();'],
  ['whole file before the first byte', 'void stored.then(finish); return response;', 'await stored; finish(); return response;'],
  ['public list asks the table', "if (!hashed && !PRIVATE.test(pathname) && pathname.endsWith('.json')) return await fetch(request);", ''],
  ['pieces from two sources', "request.headers.has('range') ? answer(event, url).then(own) : answer(event, url)", 'answer(event, url)'],
  ['first piece only', 'if (!response.url || ', "if (!response.url || !(response.headers.get('content-range') ?? '').startsWith('bytes 0-') || "],
  ['headers dropped', 'statusText: response.statusText, headers: response.headers }', 'statusText: response.statusText }'],
  ['refusal rebuilt', '(response.status !== 200 && response.status !== 206)', 'false'],
  ['every answer rebuilt', "request.headers.has('range') ? answer(event, url).then(own) : answer(event, url)", 'answer(event, url).then(own)'],
  ['stream not kept', "if (/^bytes=0-$/.test(request.headers.get('range').trim())) return await streamAndKeep(event, cache, pathname, v);", ''],
  ['stream kept unconfirmed', "&& !response.redirected && (v ? response.headers.get('x-asset-v') === v : true);\n    if (whole)", "&& true;\n    if (whole)"],
  ['partial 206 kept', 'Number(span[1]) + 1 === Number(span[2])', 'true'],
  ['middle range kept', '/^bytes=0-$/.test(', '/^bytes=[0-9]+-$/.test('],
  ['content-range kept', " headers.delete('content-range');", ''],
  ['?v= not taken', '(url.search && !WITH_V.test(url.search))', 'url.search'],
  ['?v= not compared', "!v?.startsWith(WITH_V.exec(url.search)?.[1] ?? '')", '!v'],
  ['two at once: two downloads', 'filling.set(pathname, kept); event.waitUntil(kept);\n    const finish', 'event.waitUntil(kept);\n    const finish'],
  ['preload does not wait', 'if (pending) { await pending;', 'if (false) { await pending;'],
  ['rbl key case', ".replace(/[A-Z]/g, c => c.toLowerCase())", ''],
  ['redirect stored', 'response.status === 200 && !response.redirected', 'response.status === 200'],
  ['stream redirect kept', '      && !response.redirected && (v ?', '      && (v ?'],
  ['warm message type', "data?.type === 'warm-versions' && Array.isArray(data.paths)", 'Array.isArray(data?.paths)'],
  ['warm scope', "if (!SCOPE.test(pathname) || HASHED.test(pathname)) continue;", "if (HASHED.test(pathname)) continue;"],
  ['warm hashed', "if (!SCOPE.test(pathname) || HASHED.test(pathname)) continue;", "if (!SCOPE.test(pathname)) continue;"],
  ['warm no dedupe', 'const ids = new Set();\n  for (const pathname of paths', 'const ids = [];\n  for (const pathname of paths'],
  ['warm serial', 'Array.from({ length: WARM_LANES }', 'Array.from({ length: 1 }'],
  ['warm lanes unbounded', 'Array.from({ length: WARM_LANES }', 'Array.from({ length: 99 }'],
  ['warm key null', 'if (key) ids.add(await shardOf(key));', 'ids.add(await shardOf(key));'],
  ['private files not taken', '|api\\/(?:auction|gacha)\\/assets\\/)/;', ')/;'],
  ['private shard', 'if (own) return own[1];', ''],
  ['iPhone range not kept', 'const bounded = /^bytes=0-\\d+$/.test(range);', 'const bounded = false;'],
  ['each range its own download', 'live.get(pathname) ?? openLive(', 'openLive('],
  ['a middle range leaves the live download', 'if (bounded || live.has(pathname)) {', 'if (bounded) {'],
  ['film does not wait for the preload', 'if (bounded && !live.has(pathname) && filling.has(pathname)) {', 'if (false) {'],
  ['film waits for its own download', 'if (bounded && !live.has(pathname) && filling.has(pathname)) {', 'if (bounded && filling.has(pathname)) {'],
  ['cancelled preload: no answer', 'if (stored) return await ranged(stored, request);', 'return await ranged(stored, request);'],
  ['live kept without confirmation', " || (v && response.headers.get('x-asset-v') !== v)) throw", ') throw'],
  ['live kept on any status', 'if (response.status !== 200 || response.redirected ||', 'if (response.redirected ||'],
  ['live kept after a redirect', 'if (response.status !== 200 || response.redirected ||', 'if (response.status !== 200 ||'],
  ['live without a size', '|| !(size > 0) ', ''],
  ['live without ?v=', "fetch(v ? `${pathname}?v=${v}` : pathname, { credentials: 'same-origin' })", "fetch(pathname, { credentials: 'same-origin' })"],
  ['a failed download stays', '}), () => { live.delete(pathname); });', '}), () => {});'],
  ['a finished download stays', 'film.stored.then(() => { live.delete(pathname); })', 'film.stored'],
  ['whole request does not wait for the live one', '  filling.set(pathname, kept); event.waitUntil(kept);\n  void kept.then(() => { if (filling.get(pathname) === kept) filling.delete(pathname); });\n  return opened;', '  event.waitUntil(kept);\n  return opened;'],
  ['slice start', 'Math.max(0, from - at)', '0'],
  ['slice end', 'value.subarray(skip, to - at)', 'value.subarray(skip)'],
  ['slice never ends', 'if (at >= to) {', 'if (false) {'],
  ['live headers keep the encoding', 'headers: storable(new Response(null, { headers: response.headers })).headers', 'headers: response.headers'],
];
const SERVER_MUTANTS = [
  ['verify ignores value', '?.[key]?.startsWith(v)) return false;', '?.[key]) return false;'],
  ['any short prefix is verified', '!SHORT_V.test(v) || ', ''],
  // G8L-211 PK-W5: no TTL rescan, so a file replaced since the scan must not be pinned to its old version
  ['verify ignores a replaced file', 'return info !== null && info.size === entry.size && info.mtimeMs === entry.mtimeMs;', 'return true;'],
  ['hashed names in table', '|| HASHED_NAME.test(name)', ''],
  ['hashed private names in table', 'if (!HASHED_NAME.test(key)) put(key, v);', 'put(key, v);'],
  ['private rows not read', 'listed = await recorded?.()', 'listed = await undefined?.()'],
  ['a lost record stops the scan', "return null; }) ?? listed;", "throw error; }) ?? listed;"],
  ['private rows never change', 'if (JSON.stringify(listed) !== before) plainVersion++;', ''],
  ['private shard name', 'PRIVATE.exec(key)?.[1] ?? ', ''],
  ['private shard path', '([0-9a-f]{2}|auction|gacha)', '([0-9a-f]{2})'],
  ['catalogs in table', 'if (!VERSIONED_EXT.test(name) || ', 'if ('],
  ['map packs not in table', '|gr2|imf|bin)', '|gr2|imf)'],
  ['mp3 in table', "if (!key.endsWith('.mp3')) put(", 'put('],
  ['unchanged rehash skip wrong', 'if (prev && prev.size === info.size && prev.mtimeMs === info.mtimeMs) continue;', 'if (prev) continue;'],
  ['deleted kept', 'for (const key of plain.keys()) if (!seen.has(key)) { plain.delete(key); plainVersion++; }', ''],
  ['table never rebuilt', 'builtFrom.plainVersion === plainVersion) return built;', 'true) return built;'],
  ['root 304', "if (request.headers?.['if-none-match'] === current.etag)", 'if (false)'],
  ['root cache policy', "'cache-control': 'no-cache', etag", "'cache-control': IMMUTABLE, etag"],
  ['stale shard served', 'if (!entry || entry.hash !== shard[2]) return false;', 'if (!entry) return false;'],
  ['shard br', "if (br) entry.br ??=", 'if (false) entry.br ??='],
  ['POST answered', "if (!['GET', 'HEAD'].includes(request.method)) return false;", ''],
  ['pin all statuses', 'if (status === 200 || status === 206 || status === 304) {', 'if (true) {'],
  ['pin keeps old header', "for (const name of Object.keys(headers)) if (name.toLowerCase() === 'cache-control') delete headers[name];", ''],
  ['pin without headers object', "else { this.setHeader('cache-control', IMMUTABLE); this.setHeader('x-asset-v', v); }", ''],
  ['rbl key', 'RBL + rblKey(decoded.slice(RBL.length)) : decoded', 'decoded : decoded'],
  ['skip folder', "if (!(parts.length === 0 && root.skip?.(entry.name)))", 'if (true)'],
  ['encoded disk name', '(/%[0-9A-Fa-f]{2}/.test(part) ? part : encodeURIComponent(part))', 'encodeURIComponent(part)'],
  ['malformed escape', 'catch { return null; }\n  return /^', 'catch { decoded = pathname; }\n  return /^'],
];
// A mutant that leaves a request unanswered for ever is caught too: eight seconds (the whole file's rules take under three) count as a failed assertion.
const answered = run => { let timer; return Promise.race([run(), new Promise((_, reject) => { timer = setTimeout(() => reject(new assert.AssertionError({ message: 'a request was never answered' })), 8000); })]).finally(() => clearTimeout(timer)); };
test('mutants: every decision in asset-sw.js and asset-versions.mjs is held by a test', { timeout: 300_000 }, async () => {
  const survived = [];
  for (const [name, from, to] of SW_MUTANTS) {
    const source = swap(SW, from, to);
    const mod = await import('../ops/ro-stack/dashboard/asset-versions.mjs');
    try { await swRules(source); await answered(() => privateRules(source)); await answered(() => oneSourceRules(source)); await warmRules(source); await keyParity(mod, source); survived.push(`sw: ${name}`); } catch (error) { if (!(error instanceof assert.AssertionError) && !(error instanceof TypeError)) survived.push(`sw: ${name} (${error.message})`); }
  }
  for (const [name, from, to] of SERVER_MUTANTS) {
    let mod;
    try { mod = await loadVersions(swap(VERSIONS, from, to)); } catch (error) { if (error instanceof assert.AssertionError) throw error; continue; }
    try { await serverRules(mod); await recordedRules(mod); pinRules(mod); await keyParity(mod); survived.push(`server: ${name}`); } catch (error) { if (!(error instanceof assert.AssertionError) && !(error instanceof TypeError)) survived.push(`server: ${name} (${error.message})`); }
  }
  const PRELOAD = read('opening-preload.mjs');
  for (const [name, from, to] of [['preload skip dropped', 'items = unseen.filter((item, at) => !stored[at]);', 'items = unseen;'], ['preload default', 'cached = url => globalThis.roAssetCached?.(url) ?? false,', 'cached = () => false,'], ['preload warm dropped', 'try { void warm(items.map(item => item.url)); }', 'try { }'], ['preload warm all', 'warm(items.map(item => item.url))', 'warm(unseen.map(item => item.url))'], ['preload warm default', 'warm = urls => globalThis.roAssetWarm?.(urls),', 'warm = () => {},']]) {
    const { createOpeningPreload: mutated } = await import(`data:text/javascript;base64,${Buffer.from(swap(PRELOAD, from, to)).toString('base64')}`);
    try { await preloadRules(mutated); survived.push(`preload: ${name}`); } catch (error) { if (!(error instanceof assert.AssertionError)) survived.push(`preload: ${name} (${error.message})`); }
  }
  console.log(`asset-cache mutants: ${SW_MUTANTS.length + SERVER_MUTANTS.length}, survived ${survived.length}`);
  assert.deepEqual(survived, []);
});
