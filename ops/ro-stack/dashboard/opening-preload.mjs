// G8L-211 odin-smooth (R2c-R2e): the opening preload. One list (openingPreloadList) of what the player sees first, fetched into the browser's HTTP
// cache while the logo plays (idle-splash.js shows its byte progress on the logo's bar) or, with no logo, once the page is idle. Nothing is
// decoded, no GL is made and nothing is kept in memory: the lobby and Legacy later ask for the same URLs and find them in the cache.
// 借鏡: roBrowserLegacy loads a map behind its loading image with a real progress bar (Renderer/MapRenderer.js:193-232, UI/Background.js:308-331);
// here that download is moved to the time the player looks at the logo and the dashboard. g8land-hub public/splash.js:43-44, :61-67 feeds its
// logo's seat bar from the real preload progress (public/core.js:492); this is the same bar with bytes for the measure, and a percentage.
const RBL = '/ro/client/rbl/';
export const BUDGET_BYTES = 25 * 1024 * 1024; // the whole list; what does not fit is left to load when it is used
const LANES = 2; // files fetched at a time: measured, more than two take the line from the lobby's own first requests when the player enters at once
const URGENT_LANES = 6; // a player waiting on this map (the eye pressed, the Heimdall film playing): the line is the map's; two lanes left it idle (R3 bridge measure)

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

// The one list, in priority order: [{ url, bytes }] (bytes null: not in a list, asked of the server). ① the lobby (lobbyMedia above; a player
// not logged in has none) ② the map the character stands on: prefetch/<map>.json of the Legacy tree (scripts/generate-odin-rbl-prefetch.mjs:
// its three files, textures and models, each with its size) ③ the service NPCs' films (serviceMedia above; R2f: after the map, which saves more per
// eye opening than a film per hub visit). A part that cannot be listed is left out, never guessed.
export async function openingPreloadList({ map = null, lobby = lobbyMedia, services = serviceMedia, fetch = globalThis.fetch } = {}) {
  const items = [], add = (url, bytes = null, part = 'map') => { if (typeof url === 'string' && url && !items.some(item => item.url === url)) items.push({ url, bytes, part }); };
  let entered = false; // ③ rides with ①: a player who can enter the lobby (logged in) can walk to the world tree
  if (lobby) try { for (const url of await lobby()) add(url, null, 'lobby'); entered = true; } catch { /* not logged in, or the lobby's tree is not there */ }
  if (map) try {
    const response = await fetch(`${RBL}prefetch/${encodeURIComponent(map)}.json`);
    // Legacy's own order: the three map files before anything else (Loaders/MapLoader.js:229 rsw, :175 gat, :188 gnd), the rest as listed.
    const rank = path => ['.rsw', '.gat', '.gnd'].findIndex(ext => path.toLowerCase().endsWith(ext)) >>> 0;
    if (response.ok) for (const [path, bytes] of (await response.json()).files.toSorted((a, b) => rank(a[0]) - rank(b[0]))) if (Number.isSafeInteger(bytes) && bytes >= 0) add(RBL + path, bytes);
  } catch { /* a tree deployed before the lists: the first open loads the map, as before */ }
  if (entered && services) try { for (const url of await services()) add(url, null, 'service'); } catch { /* a service module that did not load: its film loads when it opens */ }
  return items;
}

// saveData: the player asked for less data (navigator.connection.saveData): nothing is fetched and progress() is null.
// now(): true while the logo plays, so the run starts at once; otherwise it waits for an idle moment.
// loaded(): settles once the document's own files are in (window load): the page's start is never made to share the line with this.
export function createOpeningPreload({ fetch = globalThis.fetch, list = openingPreloadList, saveData = () => globalThis.navigator?.connection?.saveData === true,
  now = () => false, idle = fn => ('requestIdleCallback' in globalThis ? globalThis.requestIdleCallback(fn, { timeout: 3000 }) : setTimeout(() => fn(), 1500)), budget = BUDGET_BYTES,
  loaded = () => (globalThis.document && globalThis.document.readyState !== 'complete' ? new Promise(resolve => globalThis.addEventListener('load', resolve, { once: true })) : Promise.resolve()) } = {}) {
  const fetched = new Set(); // URLs this page has already put in the cache
  let state = { loaded: 0, total: 0, sized: false, done: false }, run = null, wanted, running, lobbyDone = false;
  async function pull(item, mine, signal) {
    let got = 0;
    try {
      // force-cache: a file the browser already holds is not asked for again (no revalidation); whoever uses it later validates it as usual.
      const response = await fetch(item.url, { priority: 'low', cache: 'force-cache', signal });
      if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
      for (const reader = response.body.getReader(); ;) {
        const { done, value } = await reader.read();
        if (done) break;
        const counted = Math.min(value.byteLength, item.bytes - got); // never more than the list said
        got += counted; mine.loaded += counted;
      }
      fetched.add(item.url);
    } catch { /* a file that failed is asked for again when it is used */ }
    mine.total -= item.bytes - got; // what did not come is no longer owed: the share moves up, never down
  }
  async function start(map, lanes = LANES) {
    run?.abort();
    wanted = running = map;
    const control = run = new AbortController(), { signal } = control, mine = state = { loaded: 0, total: 0, sized: false, done: false }, withLobby = !lobbyDone;
    try {
      await loaded();
      const listed = await list({ map, lobby: withLobby ? undefined : null, fetch }), items = listed.filter(item => !fetched.has(item.url));
      // A size the list does not carry is the server's own (HEAD Content-Length; these files are served as they are stored).
      await Promise.all(items.filter(item => item.bytes === null).map(async item => {
        try { const response = await fetch(item.url, { method: 'HEAD', priority: 'low', signal }); item.bytes = response.ok ? Number(response.headers.get('content-length')) || -1 : -1; } catch { item.bytes = -1; }
      }));
      const fits = [];
      for (const item of items) if (item.bytes >= 0 && mine.total + item.bytes <= budget) { fits.push(item); mine.total += item.bytes; } // in priority order; one too big is skipped
      mine.sized = true;
      let next = 0;
      await Promise.all(Array.from({ length: lanes }, async () => { while (next < fits.length && !signal.aborted) await pull(fits[next++], mine, signal); }));
      if (!signal.aborted && listed.some(item => item.part === 'lobby')) lobbyDone = true; // a run with no lobby (not logged in yet) leaves it for the next
    } finally { mine.sized = true; mine.done = true; }
  }
  // The map to hold in the cache (null: none known). The same map again does nothing; another map stops the run under way (one at a time).
  // urgent: the player has just opened the eye, so not at an idle moment but now.
  function map(name = null, urgent = false) {
    if (saveData() || name === running) return;
    if (urgent || now()) { void start(name, urgent ? URGENT_LANES : LANES); return; }
    if (name === wanted) return; // already waiting for its idle moment
    wanted = name;
    idle(() => { if (wanted === name && running !== name) void start(name); });
  }
  return {
    map,
    // { loaded, total, sized, done } of the latest run, bytes read from the response streams; sized false until the list and its sizes are known.
    progress: () => (saveData() ? null : state),
  };
}

if (globalThis.document) globalThis.roOpeningPreload = createOpeningPreload({ now: () => globalThis.document.getElementById('splash') !== null });
