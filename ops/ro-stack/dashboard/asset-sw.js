'use strict';
// G8L-211 asset-cache（使用者 12/08：「載過的為什麼不能快取久一點…玩家想清除就讓他自己清」）：遊戲素材的本機永久存放。
// 借鏡：roBrowserLegacy 先查本機、沒有才抓遠端、抓到就存（src/Core/FileManager.js:209-235、:284 FileSystem.saveFile）；它用的
// webkitRequestFileSystem 已廢、Safari 沒有，這裡用 Cache Storage。版本照原廠 patcher 的清單做：伺服器的版本表（asset-versions.mjs，
// /ro/asset-versions.json＋256 片）說每個素材網址目前的內容版本，本機那份版本相同就直接給，不發請求、不驗證；不同才下載那一個檔
// （網址帶 ?v=<版本>，伺服器驗證後回一年 immutable 並帶 x-asset-v）。Workbox CacheFirst（雜湊網址）＋ workbox-range-requests 同一做法。
// 只管 /ro/client/、/assets/ 底下的素材（表裡有的、或名字帶雜湊的），和登入後才送的私有素材（大廳、拍賣、轉蛋：/api/auction/assets/、/api/gacha/assets/）；其他 API、頁面、程式、清單一律不碰。
// 私有素材非經過這裡不可（G8L-211 C18）：WebKit 對「被接管的頁面、這支卻沒接手」的請求完全不用 HTTP 快取，標頭寫 immutable 也每次開頁重抓（12/25 實測，和 iPhone 紀錄相同）。
// 停用開關：把這支換成只 unregister 的版本（瀏覽器每次開頁都會不經 HTTP 快取檢查這支有沒有更新）。
const CACHE = 'g8-assets-1', META = 'g8-asset-versions-1';
const ROOT = '/ro/asset-versions.json';
// 紙娃娃（appearance/）不經這裡：載入器要核對 br 與 Content-Length（appearance-loader.mjs），存進本機的那份沒有這兩個檔頭，第二次開頁就整組失敗；
// 它的檔名都帶雜湊、伺服器回一年 immutable，瀏覽器自己的 HTTP 快取就夠。
const SCOPE = /^\/(?:ro\/client\/(?!appearance\/)|assets\/|api\/(?:auction|gacha)\/assets\/)/;
const PRIVATE = /^\/api\/(auction|gacha)\/assets\//;
const HASHED = /\.[0-9a-f]{16}\.[a-z0-9.]+$|^\/ro\/client\/rbl\/obj\/[0-9a-f]{64}\.bin$|^\/ro\/client\/gfx-bake\/(?:index\.[0-9a-f]{12}|m\/[^/]+\.[0-9a-f]{8})\.json$/; // 光影清單也帶內容雜湊（gen-gfx-bake-index.mjs）：預載、舞台、背景執行緒同時要也只抓一次
const RBL = '/ro/client/rbl/';
const WITH_V = /^\?v=([0-9a-f]{12,16})$/; // 頁面自己帶內容版本的（光影圖、天空、傷害數字）：和版本表相同才由這裡給
// 帶內容版本的程式與樣式（封版首頁的 ?v=）：只代抓，不另存。不接手的話 iPhone 每次開頁整批重抓（同上，204 個檔 1.29 MB）；代抓就會用它自己的 HTTP 快取（伺服器回一年 immutable）。
const CODE = /^\/(?!(?:admin|api|ro)\/)[^?]+\.(?:m?js|css)\?v=[0-9a-f]{16}$/;
const AUDIO = /\.(?:mp3|m4a|ogg)$/i;

// asset-versions.mjs assetKey 的同一個函式（測試對照兩邊）。
function assetKey(pathname) {
  let decoded;
  try { decoded = String(pathname).split('/').map(decodeURIComponent).join('/'); } catch { return null; }
  return /^\/ro\/client\/rbl\/(?:data|BGM)\//.test(pathname)
    ? RBL + decoded.slice(RBL.length).replaceAll('\\', '/').replace(/[A-Z]/g, c => c.toLowerCase()) : decoded;
}
async function shardOf(key) {
  const own = PRIVATE.exec(key);
  if (own) return own[1];
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key)));
  return digest[0].toString(16).padStart(2, '0');
}

// 版本表的根：每次開頁（導覽）問一次伺服器（no-cache：沒變只回 304）；離線或失敗用上次存的。
let rootLoad = null;
const shards = new Map(); // 片網址 -> Promise<{ key: v }>
function loadRoot() {
  rootLoad = (async () => {
    const meta = await caches.open(META);
    const stored = await meta.match(ROOT).then(response => response?.json()).catch(() => null);
    try {
      const response = await fetch(ROOT, { cache: 'no-cache', credentials: 'same-origin' });
      const fresh = response.ok ? await response.clone().json() : null;
      if (fresh?.shards && typeof fresh.shards === 'object') {
        await meta.put(ROOT, response);
        if (stored?.shards && JSON.stringify(stored.shards) !== JSON.stringify(fresh.shards)) void sweep(stored, fresh).catch(() => {});
        return fresh;
      }
    } catch { /* 離線 */ }
    return stored?.shards ? stored : null;
  })();
  return rootLoad;
}
function shard(root, id) {
  const hash = root.shards[id];
  if (typeof hash !== 'string') return Promise.resolve(null);
  const url = `/ro/asset-versions/${id}.${hash}.json`;
  if (!shards.has(url)) shards.set(url, (async () => {
    const meta = await caches.open(META);
    let response = await meta.match(url);
    if (!response) {
      response = await fetch(url, { credentials: 'same-origin' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      await meta.put(url, response.clone());
    }
    return response.json();
  })().catch(() => { shards.delete(url); return null; }));
  return shards.get(url);
}
// G8L-211 讀取優化 ③（中控 12/15 選 C）：頁面（開場預載）把這次要載的素材路徑交來，這裡先併發取它們會用到的版本片（只取用得到的、去重、
// 同一片已在飛的共用 shard() 的 promise），之後那些檔的 versionOf 不必再各自串列等一次來回。原廠 patcher 是一次拿整份清單；本專案整份約 1 MB，
// 冷快取只取這張圖用得到的片。缺片／失敗：什麼都不做，versionOf 照舊自己取。
const WARM_LANES = 4, WARM_MAX = 5000;
async function warm(paths) {
  const root = await (rootLoad ?? loadRoot());
  if (!root) return;
  const ids = new Set();
  for (const pathname of paths.slice(0, WARM_MAX)) {
    if (!SCOPE.test(pathname) || HASHED.test(pathname)) continue;
    const key = assetKey(pathname);
    if (key) ids.add(await shardOf(key));
  }
  const queue = [...ids];
  await Promise.all(Array.from({ length: WARM_LANES }, async () => { while (queue.length) await shard(root, queue.shift()); }));
}
async function versionOf(pathname) {
  const root = await (rootLoad ?? loadRoot());
  const key = root && assetKey(pathname);
  if (!key) return null;
  const table = await shard(root, await shardOf(key));
  return table && Object.hasOwn(table, key) && typeof table[key] === 'string' ? table[key] : null;
}

// 本機那份給 Range 請求（<video>/<audio>；iOS Safari 一定要 206）：dashboard.mjs serveMediaRange 同一套切法。film：還在下載的那份（openLive），邊下邊切。
async function ranged(hit, request, film = null) {
  const range = /^bytes=(\d*)-(\d*)$/.exec((request.headers.get('range') ?? '').trim());
  if (!range || (!range[1] && !range[2])) return hit;
  const blob = film ?? await hit.blob(), size = blob.size;
  const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
  const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
  const headers = new Headers(hit.headers);
  if (!(start <= end && start < size)) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
  headers.set('content-range', `bytes ${start}-${end}/${size}`);
  headers.set('content-length', String(end - start + 1));
  return new Response(blob.slice(start, end + 1), { status: 206, headers });
}
// 存進本機：本體已解壓，去掉 content-encoding／content-length。
function storable(response) {
  const headers = new Headers(response.headers);
  headers.delete('content-encoding'); headers.delete('content-length'); headers.delete('content-range');
  return new Response(response.body, { status: 200, headers });
}
// 回 { response, stored }：回應馬上可以交給頁面（開場進度條照收到的位元組走，不等整檔存完才一次跳），stored 是存好（或放棄）的時候。
async function download(cache, pathname, v, signal) {
  const response = await fetch(v ? `${pathname}?v=${v}` : pathname, { credentials: 'same-origin', signal });
  // 只存伺服器確認是這個版本的（x-asset-v）；名字帶雜湊的本身就是版本。
  const ok = response.status === 200 && !response.redirected && (v ? response.headers.get('x-asset-v') === v : true);
  return { response, stored: ok ? cache.put(pathname, storable(response.clone())).catch(() => {}) : Promise.resolve() };
}

// R41 R2c（冷快取 netlog：01-title.mp3、transfer-wave.mp4 各下載兩份）：媒體元素從頭要（bytes=0-）時，向伺服器要 ?v= 那份從頭串流給它，
// 同一份順手整檔存進本機；這段期間同一檔的整檔請求（開場預載）等它存好，不另抓一份。中途要的段（bytes=N-）照舊走網路。
const filling = new Map(); // pathname -> 這次整檔存好（或放棄）時 resolve
async function streamAndKeep(event, cache, pathname, v) {
  let release; const kept = new Promise(resolve => { release = resolve; });
  filling.set(pathname, kept); event.waitUntil(kept);
  void kept.then(() => { if (filling.get(pathname) === kept) filling.delete(pathname); });
  try {
    const response = await fetch(v ? `${pathname}?v=${v}` : pathname, { credentials: 'same-origin', headers: { range: 'bytes=0-' } });
    const span = /^bytes 0-([0-9]+)[/]([0-9]+)$/.exec(response.headers.get('content-range') ?? '');
    const whole = (response.status === 200 || (response.status === 206 && span && Number(span[1]) + 1 === Number(span[2])))
      && !response.redirected && (v ? response.headers.get('x-asset-v') === v : true);
    if (whole) cache.put(pathname, storable(response.clone())).catch(() => {}).then(release);
    else { release(); if (AUDIO.test(pathname)) event.waitUntil(download(cache, pathname, v).then(got => got.stored).catch(() => {})); }
    return response;
  } catch (error) { release(); throw error; }
}

// G8L-211 C18：iPhone 的 <video>／<audio> 先問 bytes=0-1、再問 bytes=0-<結尾>，WebKit 的 HTTP 快取又不收影音，以前這兩段都直接走網路，每次開頁整支重抓。
// 現在同一檔的各段共用一次整檔下載：邊下邊給（不必等整支），下完存進本機，下次全部從本機切。
const live = new Map(); // pathname -> Promise<film>，存好就拿掉
function openLive(event, cache, pathname, v) {
  const opened = (async () => {
    const response = await fetch(v ? `${pathname}?v=${v}` : pathname, { credentials: 'same-origin' });
    const size = Number(response.headers.get('content-length'));
    if (response.status !== 200 || response.redirected || !(size > 0) || (v && response.headers.get('x-asset-v') !== v)) throw new Error(`HTTP ${response.status}`);
    let [mine, rest] = response.body.tee(); // rest 沒有人讀，只留著給之後的段再分
    return { size, headers: storable(new Response(null, { headers: response.headers })).headers,
      stored: cache.put(pathname, storable(new Response(mine, { headers: response.headers }))).catch(() => {}),
      slice(from, to) { [mine, rest] = rest.tee(); return cut(mine, from, to); } };
  })();
  const kept = opened.then(film => film.stored.then(() => { live.delete(pathname); }), () => { live.delete(pathname); });
  live.set(pathname, opened);
  filling.set(pathname, kept); event.waitUntil(kept);
  void kept.then(() => { if (filling.get(pathname) === kept) filling.delete(pathname); });
  return opened;
}
// 串流裡 [from, to) 那一段（和 Blob.slice 同樣的兩個數字）。
function cut(stream, from, to) {
  const reader = stream.getReader();
  let at = 0;
  return new ReadableStream({
    async pull(controller) {
      for (let sent = false; !sent;) {
        const { done, value } = await reader.read();
        if (done) { controller.close(); return; }
        const skip = Math.max(0, from - at);
        if (skip < value.length) { controller.enqueue(value.subarray(skip, to - at)); sent = true; }
        at += value.length;
        if (at >= to) { controller.close(); void reader.cancel(); return; }
      }
    },
    cancel() { void reader.cancel(); },
  });
}

// 地圖包（一張圖中位 3.7 MB、最大 31 MB）只留最近去過的 12 張，久沒去的整張刪掉。順序是 PACKS 裡條目的先後，用到就移到最後。
const PACK = /^\/ro\/client\/gfx-bake\/(?:m\/)?(?!index\.)([^./]+)\.(?:[^/]+\.[a-z0-9]+|webp|png)$/, PACKS = 'g8-map-packs-1', PACKS_MAX = 12;
let packLast = null, packTurn = Promise.resolve();
function usedPack(pathname) {
  const map = PACK.exec(pathname)?.[1];
  if (!map || map === packLast) return packTurn;
  packLast = map;
  packTurn = packTurn.then(async () => {
    const order = await caches.open(PACKS), key = `/${map}`;
    await order.delete(key); await order.put(key, new Response(''));
    const old = (await order.keys()).slice(0, -PACKS_MAX);
    if (!old.length) return;
    const gone = new Set(old.map(request => new URL(request.url).pathname.slice(1))), cache = await caches.open(CACHE);
    for (const request of await cache.keys()) if (gone.has(PACK.exec(new URL(request.url).pathname)?.[1])) await cache.delete(request);
    for (const request of old) await order.delete(request);
  }).catch(() => {});
  return packTurn;
}

// Chrome 核對同一支影音前後段的來源：網路回應有網址、本機切的段（ranged）沒有，擱一陣子再播就對不上，整支中止（錯誤碼 2）。
// 所以分段的回應一律由這裡自己組：狀態、標頭、邊下邊給都不變，只是不帶網址。本來就沒有網址的（本機切的、openLive）原樣交出。
function own(response) {
  if (!response.url || (response.status !== 200 && response.status !== 206)) return response;
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers: response.headers });
}

async function answer(event, url) {
  const { request } = event, pathname = url.pathname;
  event.waitUntil(usedPack(pathname));
  try {
    const hashed = HASHED.test(pathname);
    if (!hashed && !PRIVATE.test(pathname) && pathname.endsWith('.json')) return await fetch(request); // 公開的清單不在版本表裡，不必先花一趟去查
    const v = hashed ? null : await versionOf(pathname);
    if (!hashed && !v?.startsWith(WITH_V.exec(url.search)?.[1] ?? '')) return await fetch(request); // 表裡沒有、或頁面要的不是表上這一版：照舊走網路
    const cache = await caches.open(CACHE);
    const hit = await cache.match(pathname);
    if (hit && (hashed || hit.headers.get('x-asset-v') === v)) return await ranged(hit, request);
    if (request.headers.has('range')) {
      const range = request.headers.get('range').trim();
      const bounded = /^bytes=0-\d+$/.test(range);
      if (bounded && !live.has(pathname) && filling.has(pathname)) { // 開場預載正在抓整檔：等它存好
        await filling.get(pathname);
        const stored = await cache.match(pathname);
        if (stored) return await ranged(stored, request);
      }
      if (bounded || live.has(pathname)) {
        const film = await (live.get(pathname) ?? openLive(event, cache, pathname, v));
        return await ranged(new Response(null, { headers: film.headers }), request, film);
      }
      if (/^bytes=0-$/.test(request.headers.get('range').trim())) return await streamAndKeep(event, cache, pathname, v);
      // 媒體元素只要一段：這次照舊走網路，音樂另在背景整首存一次，下次就從本機給。
      if (AUDIO.test(pathname)) event.waitUntil(download(cache, pathname, v).then(got => got.stored).catch(() => {}));
      return await fetch(request);
    }
    const pending = filling.get(pathname);
    if (pending) { await pending; const kept = await cache.match(pathname); if (kept) return kept; }
    // 同一檔同時要兩次（開場預載和舞台）：後到的等先到的存好，不另抓一份。先到的失敗或被取消：後到的自己抓。
    let release; const kept = new Promise(resolve => { release = resolve; });
    filling.set(pathname, kept); event.waitUntil(kept);
    const finish = () => { if (filling.get(pathname) === kept) filling.delete(pathname); release(); };
    try { const { response, stored } = await download(cache, pathname, v, request.signal); void stored.then(finish); return response; }
    catch (error) { finish(); throw error; }
  } catch {
    return fetch(request);
  }
}

// 版本表換了：只看有變的片，本機版本不在新表裡的條目才刪；名字帶雜湊的同名舊版（去掉雜湊後同名）只留最後存的那份。
async function sweep(before, after) {
  const changed = new Set(Object.keys({ ...before.shards, ...after.shards }).filter(id => before.shards[id] !== after.shards[id]));
  const cache = await caches.open(CACHE), latest = new Map();
  for (const request of await cache.keys()) {
    const pathname = new URL(request.url).pathname;
    if (HASHED.test(pathname)) {
      const name = pathname.replace(/\.[0-9a-f]{16}(\.[a-z0-9.]+)$|\.[0-9a-f]{8,12}(\.json)$/, '$1$2');
      if (latest.has(name)) await cache.delete(latest.get(name));
      latest.set(name, request);
      continue;
    }
    const key = assetKey(pathname), id = key && await shardOf(key);
    if (!id || !changed.has(id)) continue;
    const table = await shard(after, id), hit = await cache.match(request);
    if (table && hit && table[key] !== hit.headers.get('x-asset-v')) await cache.delete(request);
  }
  const meta = await caches.open(META), keep = new Set(Object.entries(after.shards).map(([id, hash]) => `/ro/asset-versions/${id}.${hash}.json`));
  for (const request of await meta.keys()) {
    const pathname = new URL(request.url).pathname;
    if (pathname !== ROOT && !keep.has(pathname)) { await meta.delete(request); shards.delete(pathname); }
  }
}

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('message', event => {
  const data = event.data;
  if (data?.type === 'warm-versions' && Array.isArray(data.paths)) event.waitUntil(warm(data.paths).catch(() => {}));
});
self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.mode === 'navigate') { event.waitUntil(loadRoot().catch(() => null)); return; }
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin === self.location.origin && CODE.test(url.pathname + url.search)) { event.respondWith(fetch(request)); return; }
  if (url.origin !== self.location.origin || (url.search && !WITH_V.test(url.search)) || !SCOPE.test(url.pathname)) return;
  event.respondWith(request.headers.has('range') ? answer(event, url).then(own) : answer(event, url));
});
