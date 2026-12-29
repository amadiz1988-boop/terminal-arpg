// G8L-211 odin-smooth (R2c-R2e): the opening preload. One list (openingPreloadList) of what the player sees first, fetched into the browser's HTTP
// cache while the logo plays (idle-splash.js shows its byte progress on the logo's bar) or, with no logo, once the page is idle. Nothing is
// decoded, no GL is made and nothing is kept in memory: the lobby and Legacy later ask for the same URLs and find them in the cache.
// 借鏡: roBrowserLegacy loads a map behind its loading image with a real progress bar (Renderer/MapRenderer.js:193-232, UI/Background.js:308-331);
// here that download is moved to the time the player looks at the logo and the dashboard. g8land-hub public/splash.js:43-44, :61-67 feeds its
// logo's seat bar from the real preload progress (public/core.js:492); this is the same bar with bytes for the measure, and a percentage.
const RBL = '/ro/client/rbl/';
// the whole list; what does not fit is left to load when it is used. R7 (user 12/08 19:45, every NPC of the World Tree at the logo): 25 -> 50 MB,
// the hub's NPCs are 22 MB (290 TW looks + 6, odin-hub-npcs.mjs) beside its map files, bake and films.
export const BUDGET_BYTES = 50 * 1024 * 1024;
// Files fetched at a time, never more. R5 (12/06): Legacy's own requests come first (R82: six urgent lanes beside Legacy's own six, MapLoader.js:37,
// made the bridge slower). While Legacy loads a map (busy()) no file is started; one under way finishes. The browser's HTTP/1.1 limit is 6
// connections a host and the page's push stream holds one: on HTTP/1.1 two lanes leave Legacy at least three (R82 was measured on 127.0.0.1, HTTP/1.1).
// g211-load-http2 (12/15): the public entry speaks h3/h2 (Caddy protocols h1 h2 h3), one connection carries every request, so there is no connection
// to take: Legacy's own 6 (roBrowserLegacy Loaders/MapLoader.js:37 parallelDownload = 6). Measured on the public line (Fast 4G, CPU 4x, 3 rounds
// alternating): the World Tree map's 41 files 5.0 s on 2 lanes, 2.3 s on 6, 2.1-2.4 s on 8; eye open with Legacy loading the same map 2 vs 6 no change.
export const lanesFor = protocol => protocol === 'http/1.1' ? 2 : 6;
const pageProtocol = () => globalThis.performance?.getEntriesByType?.('navigation')?.[0]?.nextHopProtocol ?? '';
const YIELD_MS = 200;
const OPERABLE_POLL_MS = 500; // how often the logo's end and the run's end are looked at (neither has an event)
const LOBBY_PARTS = new Set(['lobby', 'npc', 'service']); // the logo's run only (web-perf-bisect); 'map' and 'bake' are the map's own
const LIST_SCHEMA = 'odin-rbl-prefetch/2'; // the first-frame part only (scripts/generate-odin-rbl-prefetch.mjs); an older list is not read

// What the lobby shows as a player who has chosen no guardian enters: the registry's default showcase, by the very call the stage makes
// (lobby-stage.mjs DEFAULT, pick('rotate')): its film, poster and cutout. Reading it here also leaves the lobby's manifests in the registry's
// module cache for the stage's own mount. A chosen guardian is left to the stage: its manifest may fail, and the registry gives a selection
// one attempt (tests/ops/lobby-heroes.test.ts). The other showcases' list pictures are the stage's too: it warms them when the list opens.
export async function lobbyMedia(modules = () => Promise.all([import('./lobby-stage.mjs'), import('./lobby-npc-registry.mjs')])) {
  const [{ currentGuardian }, { pick }] = await modules();
  if (currentGuardian() !== null) return [];
  return (await pick('rotate'))?.media ?? [];
}

// ③ the world tree's service NPCs whose film is fixed: merchant, forge, card alchemist (poster, then loop: what the service's <video> asks first). Measured
// on 20 Mbps: 1.0 s from the tap to the first frame, 0.1 s from the cache (g211-odin-smooth logs-r3-services.log). Job change and Kafra draw one of 5 / 11 films
// at random (valkyrie-film.mjs:34, the Kafra manifest): not fetched ahead. Service data is never fetched here, only the films.
export async function serviceMedia(modules = () => Promise.all([import('./krm-frozen-shared.mjs'), import('./card-alchemist-film.mjs'), import('./refine-assets.mjs')])) {
  const [{ MERCHANT_FILM }, { CARD_ALCHEMIST_FILM }, { refineAssets }] = await modules();
  return [MERCHANT_FILM, { src: refineAssets.forgeLoop, poster: refineAssets.forgePoster }, CARD_ALCHEMIST_FILM].flatMap(film => [film.poster, film.src]);
}

// ②b G8L-211 畫面增強 R5: the map's offline-baked light (odin-gfx.mjs loadBake), the manifest and the picture by the very URLs the stage asks
// (odin-gfx-glsl.mjs bakeImageUrl), so the stage finds them in the cache (each picture about 4.8 MB). None when the player turned 畫面增強 off
// (app.js audioPrefs, localStorage ro-audio) or the map has no bake. 12/16: 關／省電／標準 (odin-dof gfxMode); only 關 (or the old false) skips it: 省電 keeps the bake.
export const gfxEnhanceOn = () => { try { const v = JSON.parse(globalThis.localStorage?.getItem('ro-audio') || '{}').gfxEnhance; return v !== false && v !== 'off'; } catch { return true; } };
// 清單拆成一張地圖一筆（odin-gfx-glsl.mjs BAKE_INDEX）：先看索引，再抓這張圖自己的那一筆，網址和舞台問的一樣
async function bakeEntry(map, fetch, { BAKE_INDEX, bakeEntryUrl }) {
  const read = async url => { const r = await fetch(url, { priority: 'low', cache: 'force-cache' }); return r.ok ? r.json() : null; }, url = bakeEntryUrl(await read(BAKE_INDEX), map), entry = url ? await read(url) : null;
  return { entry, urls: [BAKE_INDEX, url].map(u => ({ url: u, bytes: null })) };
}
export async function bakeMedia(map, { fetch = globalThis.fetch, enabled = gfxEnhanceOn, module = () => import('./odin-gfx-glsl.mjs') } = {}) {
  if (!enabled()) return [];
  const glsl = await module(), { bakeImageUrl, covers, worldOf, worldOn, worldUrl, WORLD_PACK } = glsl, { entry, urls } = await bakeEntry(map, fetch, glsl);
  const own = covers(worldOn(), map) ? worldOf(entry) : null; if (own) return [...urls, ...WORLD_PACK.files.map(k => ({ url: worldUrl(own[k]), bytes: own[k].bytes }))]; // 這張圖用世界光影包：舞台抓的是這四個檔，不抓舊的那張
  return entry && typeof entry.file === 'string' && Number.isSafeInteger(entry.bytes) ? [...urls, { url: bakeImageUrl(entry), bytes: entry.bytes }] : [];
}

// 場景貼圖包（odin-map-textures.mjs；預設開，?tex=old 退回）：這張圖有包、裝置收 ASTC → 預載包的檔（有會動的模型是三個），清單裡的地面貼圖就不抓（在包裡；水面照舊），不會新舊各抓一次。沒開就什麼都不問。
let astc = null; // 一台裝置只問一次（場景貼圖包、水面都要問）
const takesAstc = limit => { if (astc === null) { const gl = new OffscreenCanvas(1, 1).getContext('webgl2'); astc = limit(gl) > 0; gl?.getExtension('WEBGL_lose_context')?.loseContext(); } return astc; }, PACKED = /^data\/texture\/(?!.*\/water\d+\.jpg$)/i;
export async function texMedia(map, { fetch = globalThis.fetch, module = () => import('./odin-gfx-glsl.mjs'), able = takesAstc } = {}) {
  const glsl = await module(), { covers, texLimit, texOn, worldUrl } = glsl; if (!covers(texOn(), map) || !able(texLimit)) return [];
  const { texOf } = await import('./odin-map-textures.mjs');
  const tex = texOf((await bakeEntry(map, fetch, glsl)).entry);
  return tex ? [tex.ground, tex.models, tex.anim].filter(Boolean).map(f => ({ url: worldUrl(f), bytes: f.bytes })) : [];
}
// 水面：清單裡有這張圖的 32 張水面小圖時，換成舞台真的會抓的檔（網址一樣）。河、湖、池塘、護城河＝新的水那兩包（odin-fresh.mjs），原廠那 32 張一張都不抓；
//   畫面增強關著、?water=old、海、沼澤、岩漿：照原廠（packedWater）——裝置收 ASTC、有這一種水的包就抓那一個檔。null＝清單照舊
const WATER_JPG = /^data\/texture\/.*\/water(\d+)\d\d\.jpg$/i;
export async function waterMedia(files, { map = null, enabled = gfxEnhanceOn, module = () => import('./odin-gfx-glsl.mjs'), able = takesAstc } = {}) {
  const type = files.map(([path]) => WATER_JPG.exec(path)?.[1]).find(Boolean); if (!type) return null;
  const { BAKE_ROOT, texLimit, texOn } = await module(), astc = able(texLimit);
  if (enabled()) { const [{ FRESH_MAPS }, { freshFiles, waterChoice }] = await Promise.all([import('./odin-fresh-maps.mjs'), import('./odin-water-pack.mjs')]); if (waterChoice() === 'new' && Object.values(FRESH_MAPS).some(maps => maps.split(' ').includes(map))) return freshFiles(astc); }
  const { mendedFile, waterFile } = await import('./odin-map-textures.mjs'), file = astc && texOn() ? waterFile(type, BAKE_ROOT) : mendedFile(type); return file && [file]; // 收不下壓縮的：修過的水種也是一個檔
}
// 新海面（odin-sea.mjs，預設開）：這張圖有海、畫面增強開著、沒退回原廠水 → 海面的三個檔；原廠的水面就不必抓（舞台也不抓：odin-map-textures.mjs packedWater）。網址和舞台問的一樣
export async function seaMedia(map, { enabled = gfxEnhanceOn, module = () => import('./odin-water-pack.mjs'), able = takesAstc } = {}) {
  if (!enabled()) return [];
  const pack = await module(); if (!Object.hasOwn(pack.SEAS, map) || pack.SEAS[map].open || pack.seaChoice() === 'old') return [];
  const astc = able(gl => Number(Boolean(gl) && pack.takesAstc(gl))); return pack.seaFiles(map).map(file => ({ url: pack.waterUrl(file, astc), bytes: null }));
}

// ②a R7 (user 12/08 19:40-19:45): every NPC standing on the World Tree (odin-hub-npcs.mjs, Native's placement), nearest the bridge's arrival first,
// .act then .spr as Legacy's EntityView asks them (Renderer/Entity/EntityView.js:387-388), by the URL its FileManager builds (the names are ASCII).
// Listed in the logo's run only (a player who can enter, ①), whatever map the character is on: every player comes back to the World Tree (user 12/08
// 19:40). A trip there does not list them: the ones in sight are Legacy's own, downloaded and decoded behind the trip (odin-rbl-stage prime), and the
// trip's run stops the logo's, so nothing of the rest is still downloading when the player arrives.
// web-perf-cold (G8L-211 冷快取): not in the default list any more. On a first visit the whole set (295 looks, 22 MB, ~600 small files each paying
// a round trip and the asset table's shard in asset-sw.js) held the logo 92 s on the public line; the looks in sight of the arrival are already
// loaded and decoded behind the logo by the stage's prime (odin-rbl-stage primeLooks / preloadLooks, the logo's hold), the same 21 TW looks a warm
// cache reads; the rest load as they come into sight, as Legacy does (EntityView.js:387-417 on entity entry), and asset-sw.js keeps them for next time.
export async function npcMedia(module = () => import('./odin-hub-npcs.mjs')) {
  const { HUB_NPCS } = await module();
  return HUB_NPCS.npcs.flatMap(([, , , path, spr, act]) => [{ url: `${RBL}${path}.act`, bytes: act }, { url: `${RBL}${path}.spr`, bytes: spr }]);
}

// G8L-211 first-visit (a): Legacy's stage (odin-rbl-bundle/, the file app.js loadOdinRblStage imports, with the worker beside it that its Thread.init starts),
// by the very URLs the page asks (the import's through the import map, the worker's with its own content hash: gen-odin-rbl-bundle.mjs pinWorkers), so the first eye finds them in the HTTP cache.
// bytes = the file as stored (the stream here counts decoded bytes, and a compressed answer has no Content-Length, so a HEAD cannot size it);
// gen-odin-rbl-bundle.mjs --write rewrites this line with the bundle; scripts/test-g211-first-visit.mjs compares it with the files, so a rebuilt bundle cannot leave it stale.
export const STAGE_FILES = Object.freeze([['odin-rbl-bundle/odin-rbl-stage.js', 3873727], ['odin-rbl-bundle/ThreadEventHandler.js?v=48ced2f359a7cf86', 477055]]);
// The page's import goes through the import map (static-content stamps `?v=` on the stage), so ask the URL the import resolves to, or the stage is fetched
// twice (R41 R2c netlog: 3.02 MB with and without `?v=`). Outside a page (Node, no import map) it stays the bare path.
const pageUrl = file => { try { const u = new URL(import.meta.resolve(`./${file}`)); if (/^https?:$/.test(u.protocol)) return u.pathname + u.search; } catch {} return `/${file}`; };
export const stageMedia = () => STAGE_FILES.map(([file, bytes]) => ({ url: pageUrl(file), bytes }));
// The page's own wiring of the list: the stage first (a), and the service films (seen only when a service opens) marked 'late': the logo does not wait for
// them (createOpeningPreload fetches them once the page can be used, at an idle moment). The lobby's own film is not late: the page asks for it itself the moment
// the lobby mounts, so a late copy would be fetched twice (measured: 2.1 MB twice).
export const pageList = options => openingPreloadList({ stage: stageMedia, ...options }).then(items => items.map(item => (item.part === 'service' ? { ...item, part: 'late' } : item)));

// ② the map's own files (openingPreloadList), asked beside the lobby's part.
async function mapPart({ map, tex, water, sea, fetch }) {
  const found = [], add = (url, bytes) => found.push({ url, bytes });
  if (map) try {
    const [pack, ocean, response] = await Promise.all([tex(map, { fetch }).catch(() => []), sea(map).catch(() => []), fetch(`${RBL}prefetch/${encodeURIComponent(map)}.json`)]);
    // Legacy's own order: the three map files before anything else (Loaders/MapLoader.js:229 rsw, :175 gat, :188 gnd), the rest as listed.
    const rank = path => ['.rsw', '.gat', '.gnd'].findIndex(ext => path.toLowerCase().endsWith(ext)) >>> 0;
    const listed = response.ok ? await response.json() : null; if (pack.length && listed?.files) listed.files = listed.files.filter(([path]) => !PACKED.test(path));
    const wet = listed?.files && !ocean.length ? await water(listed.files, { map }).catch(() => null) : null, seas = wet ?? ocean; if (seas.length && listed?.files) listed.files = listed.files.filter(([path]) => !WATER_JPG.test(path)); // 有自己的水（海、淡水、原廠水的包）：原廠那 32 張小圖不抓
    if (listed?.schema === LIST_SCHEMA) for (const [path, bytes] of listed.files.toSorted((a, b) => rank(a[0]) - rank(b[0]))) if (Number.isSafeInteger(bytes) && bytes >= 0) add(RBL + path, bytes);
    for (const file of [...pack, ...seas]) add(file.url, file.bytes);
  } catch { /* a tree deployed before the lists: the first open loads the map, as before */ }
  return found;
}

// The one list, in priority order: [{ url, bytes }] (bytes null: not in a list, asked of the server). ① the lobby (lobbyMedia above; a player
// not logged in has none) ② the map the character stands on: prefetch/<map>.json of the Legacy tree (scripts/generate-odin-rbl-prefetch.mjs:
// its three files and ground textures, each with its size) ②a the World Tree's NPCs (npcMedia) ②b the bake ③ the service NPCs' films (serviceMedia above; R2f: after the map, which saves more per
// eye opening than a film per hub visit). A part that cannot be listed is left out, never guessed.
export async function openingPreloadList({ map = null, lobby = lobbyMedia, services = serviceMedia, bake = bakeMedia, tex = texMedia, water = waterMedia, sea = seaMedia, stage = null, npcs = null, fetch = globalThis.fetch } = {}) {
  const items = [], add = (url, bytes = null, part = 'map') => { if (typeof url === 'string' && url && !items.some(item => item.url === url)) items.push({ url, bytes, part }); };
  // 大廳、地圖、光影同時去問（一段等一段要十幾趟來回，logo 就停在那裡），再照下面的順序收進清單
  const ahead = ask => { const got = ask(); got.catch(() => {}); return () => got; }, askBake = bake;
  if (lobby) lobby = ahead(lobby);
  if (map && bake) bake = ahead(() => askBake(map, { fetch }));
  const mapFiles = mapPart({ map, tex, water, sea, fetch });
  let entered = false; // ③ rides with ①: a player who can enter the lobby (logged in) can walk to the world tree
  if (lobby) try { for (const url of await lobby()) add(url, null, 'lobby'); entered = true; } catch { /* not logged in, or the lobby's tree is not there */ }
  // (a) the stage goes ahead of everything (the first eye needs it before the lobby's films), and only for a player who can enter
  if (entered && stage) try { items.unshift(...(await stage()).filter(item => !items.some(have => have.url === item.url)).map(item => ({ url: item.url, bytes: item.bytes, part: 'stage' }))); } catch { /* no stage listed: it loads when the first eye opens */ }
  for (const file of await mapFiles) add(file.url, file.bytes);
  if (entered && npcs) try { for (const item of await npcs()) add(item.url, item.bytes, 'npc'); } catch { /* not loaded: the NPCs load as they come into sight */ }
  if (map && bake) try { for (const item of await bake(map, { fetch })) add(item.url, item.bytes, 'bake'); } catch { /* no bake deployed: the stage draws Legacy's own light */ }
  if (entered && services) try { for (const url of await services()) add(url, null, 'service'); } catch { /* a service module that did not load: its film loads when it opens */ }
  return items;
}

// saveData: the player asked for less data (navigator.connection.saveData): nothing is fetched and progress() is null.
// now(): true while the logo plays, so the run starts at once; otherwise it waits for an idle moment.
// warm(urls): G8L-211 讀取優化 ③: tells the page's store which files are coming so it can fetch their version shards at once (asset-cache.mjs warmVersions).
// loaded(): settles once the document's own files are in (window load): the page's start is never made to share the line with this.
// busy(): Legacy is loading a map (its requests are under way): no file is started meanwhile.
// cached(url): G8L-211 asset-cache: the file is already in the page's own store (asset-sw.js, asked through asset-cache.mjs roAssetCached): skipped, no request and no revalidation (also no HEAD).
// R1c (使用者 12/06): while the page's remembered eye builds its map (hold), the logo waits for it. web-perf-bisect r2 (使用者 12/09): no time cap on the
// logo any more; it waits for this list and goes only when nothing has moved for a while (idle-splash.js STALL).
export function createOpeningPreload({ store = () => globalThis.localStorage, lanes = lanesFor(pageProtocol()), busy = () => false, cached = url => globalThis.roAssetCached?.(url) ?? false, warm = urls => globalThis.roAssetWarm?.(urls), fetch = globalThis.fetch, list = openingPreloadList, saveData = () => globalThis.navigator?.connection?.saveData === true,
  now = () => false, idle = fn => ('requestIdleCallback' in globalThis ? globalThis.requestIdleCallback(fn, { timeout: 3000 }) : setTimeout(() => fn(), 1500)), budget = BUDGET_BYTES,
  entered = () => { const game = globalThis.document?.getElementById('game'); return !game || game.dataset.hydrationState === 'background-ready'; }, // the player is in and the page has its data (app.js)
  loaded = () => (globalThis.document && globalThis.document.readyState !== 'complete' ? new Promise(resolve => globalThis.addEventListener('load', resolve, { once: true })) : Promise.resolve()) } = {}) {
  const fetched = new Set(); // URLs this page has already put in the cache
  let state = { loaded: 0, total: 0, sized: false, done: false }, run = null, wanted, running, rush = null, lobbyDone = false, held = () => false;
  const later = []; let lateRun = null; // first-visit (b): 'late' files wait here until the page can be used
  // The page can be used: the logo is gone and the latest run has finished (or none was ever started), then one idle moment. Resolves for whoever waits (late files, the Heimdall film).
  const operable = (also = () => true) => new Promise(resolve => {
    const check = () => (!now() && (run === null || state.done) && also() ? idle(resolve) : setTimeout(check, OPERABLE_POLL_MS)?.unref?.()); // unref: a poll never keeps a Node process (tests) alive
    check();
  });
  async function read(url, options, count) {
    // force-cache: a file the browser already holds is not asked for again (no revalidation); whoever uses it later validates it as usual.
    const response = await fetch(url, { cache: 'force-cache', ...options });
    if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
    for (const reader = response.body.getReader(); ;) {
      const { done, value } = await reader.read();
      if (done) break;
      count(value.byteLength);
    }
    fetched.add(url);
  }
  // 舞台那兩個檔（12/23）：頁面一登入就 import（app.js loadOdinRblStage），過一會兒預載也來抓同一個。Chrome 會把同時的兩個請求併成一個，iPhone 的 Safari 不會，每次改版抓兩份 0.9 MB（東京入口的存取紀錄）。
  // 所以兩邊接在同一條下載上，抓完才 import（那時瀏覽器快取裡就有了）。import 也要它，換圖中斷預載時不斷它；進度照樣是真的收到幾個位元組。wires：網址 → { got, tell：誰在數, end }
  // 同一版抓過一次就記下來，下次直接 import、不再先抓：WebKit 裡 import 用過的檔，fetch 拿不到快取，先抓的話每次開頁都整個重抓（實測三次開頁 1-1-1，記下來是 1-0-0）。快取被清掉時 import 自己會抓。
  const wires = new Map();
  function wire(url) {
    let w = wires.get(url);
    if (!w) { w = { got: 0, tell: new Set() }; wires.set(url, w); w.end = read(url, {}, n => { w.got += n; for (const count of w.tell) count(n); }).finally(() => wires.delete(url)); w.end.catch(() => {}); }
    return w;
  }
  const HELD = 'ro-stage-held', version = files => files.map(file => file.url).join(' ');
  const recall = files => { try { if (files.length && store()?.getItem(HELD) === version(files)) for (const file of files) fetched.add(file.url); } catch { /* no storage (private mode, blocked): asked for again */ } };
  const stage = async (files = stageMedia()) => { if (saveData()) return; // 省流量：不先抓，直接 import
    recall(files);
    await Promise.allSettled(files.filter(file => !fetched.has(file.url)).map(file => wire(file.url).end)); // 沒抓到也放行：import 自己再要一次
    try { if (files.every(file => fetched.has(file.url))) store()?.setItem(HELD, version(files)); } catch { /* no storage */ }
  };
  async function pull(item, mine, signal) {
    let got = 0;
    const count = n => { const counted = Math.min(n, item.bytes - got); got += counted; mine.loaded += counted; }; // never more than the list said
    try {
      if (item.part === 'stage') { const w = wire(item.url); count(w.got); w.tell.add(count); await w.end; } else await read(item.url, { priority: 'low', signal }, count);
    } catch { /* a file that failed is asked for again when it is used */ }
    mine.total -= item.bytes - got; // what did not come is no longer owed: the share moves up, never down
  }
  const pause = () => new Promise(resolve => setTimeout(resolve, YIELD_MS));
  async function start(map, urgent = false, logo = false) {
    run?.abort();
    lateRun?.abort();
    wanted = running = map;
    const control = run = new AbortController(), { signal } = control, mine = state = { loaded: 0, total: 0, sized: false, done: false }, withLobby = !lobbyDone && logo; // R7: an urgent run (eye, trip) is the map only. web-perf-bisect (R34 rollback): the lobby part (lobby, World Tree NPCs, films) is the logo's run only; an idle run is the map only too (on a phone line the logo's run had not started when the player reached the World Tree, and the idle run there downloaded all 290 NPCs while the player walked). What did not come loads when it is used (Legacy's own)
    if (urgent) rush = mine;
    try {
      const listing = Promise.resolve(list({ map, lobby: withLobby ? undefined : null, fetch })); listing.catch(() => {}); // 清單只是幾個小檔：不必等整頁載完才問
      await loaded();
      const everything = await listing, listed = everything.filter(item => item.part !== 'late'); recall(listed.filter(item => item.part === 'stage')); const unseen = listed.filter(item => !fetched.has(item.url));
      // first-visit (b): 'late' files are not part of this run (not in the logo's bar, budget or sizing); they wait for operable()
      for (const item of everything) if (item.part === 'late' && !fetched.has(item.url)) later.push(item);
      const stored = await Promise.all(unseen.map(item => cached(item.url))), items = unseen.filter((item, at) => !stored[at]);
      try { void warm(items.map(item => item.url)); } catch { /* no store: each file asks for its own shard */ } // G8L-211 讀取優化 ③: the shards this list needs, fetched side by side now (asset-sw.js warm)
      // A size the list does not carry is the server's own (HEAD Content-Length; these files are served as they are stored).
      await Promise.all(items.filter(item => item.bytes === null).map(async item => {
        try { const response = await fetch(item.url, { method: 'HEAD', priority: 'low', signal }); item.bytes = response.ok ? Number(response.headers.get('content-length')) || -1 : -1; } catch { item.bytes = -1; }
      }));
      const fits = [];
      for (const item of items) if (item.bytes >= 0 && mine.total + item.bytes <= budget) { fits.push(item); mine.total += item.bytes; } // in priority order; one too big is skipped
      mine.sized = true;
      let next = 0;
      await Promise.all(Array.from({ length: lanes }, async () => {
        while (next < fits.length && !signal.aborted) {
          if (busy()) { await pause(); continue; }
          const item = fits[next++];
          // r2: the logo let the player in (stalled line): the lobby part is not fetched behind the play either; the map part goes on
          if (withLobby && LOBBY_PARTS.has(item.part) && !now()) mine.total -= item.bytes; else await pull(item, mine, signal);
        }
      }));
      if (!signal.aborted && listed.some(item => item.part === 'lobby')) lobbyDone = true; // a run with no lobby (not logged in yet) leaves it for the next
    } finally { mine.sized = true; mine.done = true; if (!signal.aborted) void fetchLate(); }
  }
  // Once the page can be used, one file at a time (the eye's own requests come first: busy()); a new run stops it and its end starts it again.
  async function fetchLate() {
    lateRun?.abort();
    if (!later.length) return;
    const control = lateRun = new AbortController(), { signal } = control;
    await operable(entered); // g211-fps-covered: not on the character screen or while the game is being entered (6.4 MB on the same line); a service opened first loads its own film, as ever
    while (!signal.aborted && later.length) {
      while (busy() && !signal.aborted) await pause();
      if (signal.aborted) break;
      const item = later.shift();
      if (fetched.has(item.url)) continue;
      if (await cached(item.url)) continue; // already in the page's own store
      if (item.bytes === null) try { item.bytes = Number((await fetch(item.url, { method: 'HEAD', priority: 'low', signal })).headers.get('content-length')) || -1; } catch { item.bytes = -1; }
      if (item.bytes < 0) continue; // size unknown: the file loads when it is used
      await pull(item, { loaded: 0, total: item.bytes }, signal);
      if (signal.aborted && !fetched.has(item.url)) later.unshift(item); // stopped by a new run: still owed
    }
  }
  // The map to hold in the cache (null: none known). The same map again does nothing; another map stops the run under way (one at a time).
  // urgent: the player has just opened the eye, so not at an idle moment but now.
  function map(name = null, urgent = false) {
    if (saveData()) return;
    if (name === running) { wanted = name; return; } // R7: also calls off an idle run asked for meanwhile (a trip's last push from the old map)
    if (urgent || now()) { void start(name, urgent, !urgent); return; } // !urgent: started while the logo plays (now)
    if (name === wanted) return; // already waiting for its idle moment
    wanted = name;
    idle(() => { if (wanted === name && running !== name && rush?.done !== false) void start(name); }); // R7: never over an urgent run under way
  }
  return {
    map,
    stage, // app.js waits for this before it imports the stage (above)
    // { loaded, total, sized, done } of the latest run, bytes read from the response streams; sized false until the list and its sizes are known.
    // held(): true while the stage builds the map, or { loaded, total } bytes of the work it does behind the logo (r4: NPC looks), added to the bar.
    progress: () => { if (saveData()) return null; const work = held(); return !work ? state : work === true ? { ...state, done: false } : { ...state, loaded: state.loaded + work.loaded, total: state.total + work.total, done: false }; },
    operable, // resolves when the page can be used (see above); the Heimdall film waits for it (app.js)
    yieldTo(fn) { busy = fn; }, // the page's Legacy stage, once it exists (app.js)
    hold(fn) { held = fn; }, // R1c: true while the remembered eye's map is still being built (app.js primeOdinMapEarly)
  };
}

if (globalThis.document) globalThis.roOpeningPreload = createOpeningPreload({ now: () => globalThis.document.getElementById('splash') !== null, list: pageList });
