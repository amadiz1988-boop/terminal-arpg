// G8L-211 odin-smooth (R2c-R2e): the opening preload. One list (openingPreloadList) of what the player sees first, fetched into the browser's HTTP
// cache while the logo plays (idle-splash.js shows its byte progress on the logo's bar) or, with no logo, once the page is idle. Nothing is
// decoded, no GL is made and nothing is kept in memory: the lobby and Legacy later ask for the same URLs and find them in the cache.
// 借鏡: roBrowserLegacy loads a map behind its loading image with a real progress bar (Renderer/MapRenderer.js:193-232, UI/Background.js:308-331);
// here that download is moved to the time the player looks at the logo and the dashboard. g8land-hub public/splash.js:43-44, :61-67 feeds its
// logo's seat bar from the real preload progress (public/core.js:492); this is the same bar with bytes for the measure, and a percentage.
const RBL = '/ro/client/rbl/';
export const BUDGET_BYTES = 25 * 1024 * 1024; // the whole list; what does not fit is left to load when it is used
const LANES = 2; // files fetched at a time: measured, more than two take the line from the lobby's own first requests when the player enters at once

// What the lobby shows as a player who has chosen no guardian enters: the registry's default showcase, by the very call the stage makes
// (lobby-stage.mjs DEFAULT, pick('rotate')): its film, poster and cutout. Reading it here also leaves the lobby's manifests in the registry's
// module cache for the stage's own mount. A chosen guardian is left to the stage: its manifest may fail, and the registry gives a selection
// one attempt (tests/ops/lobby-heroes.test.ts). The other showcases' list pictures are the stage's too: it warms them when the list opens.
export async function lobbyMedia(modules = () => Promise.all([import('./lobby-stage.mjs'), import('./lobby-npc-registry.mjs')])) {
  const [{ currentGuardian }, { pick }] = await modules();
  if (currentGuardian() !== null) return [];
  return (await pick('rotate'))?.media ?? [];
}

// The one list, in priority order: [{ url, bytes }] (bytes null: not in a list, asked of the server). ① the lobby (lobbyMedia above; a player
// not logged in has none) ② the map the character stands on: prefetch/<map>.json of the Legacy tree (scripts/generate-odin-rbl-prefetch.mjs:
// its three files, textures and models, each with its size). A part that cannot be listed is left out, never guessed.
export async function openingPreloadList({ map = null, lobby = lobbyMedia, fetch = globalThis.fetch } = {}) {
  const items = [], add = (url, bytes = null) => { if (typeof url === 'string' && url && !items.some(item => item.url === url)) items.push({ url, bytes }); };
  if (lobby) try { for (const url of await lobby()) add(url); } catch { /* not logged in, or the lobby's tree is not there */ }
  if (map) try {
    const response = await fetch(`${RBL}prefetch/${encodeURIComponent(map)}.json`);
    if (response.ok) for (const [path, bytes] of (await response.json()).files) if (Number.isSafeInteger(bytes) && bytes >= 0) add(RBL + path, bytes);
  } catch { /* a tree deployed before the lists: the first open loads the map, as before */ }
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
  async function start(map) {
    run?.abort();
    wanted = running = map;
    const control = run = new AbortController(), { signal } = control, mine = state = { loaded: 0, total: 0, sized: false, done: false }, withLobby = !lobbyDone;
    try {
      await loaded();
      const items = (await list({ map, lobby: withLobby ? undefined : null, fetch })).filter(item => !fetched.has(item.url));
      // A size the list does not carry is the server's own (HEAD Content-Length; these files are served as they are stored).
      await Promise.all(items.filter(item => item.bytes === null).map(async item => {
        try { const response = await fetch(item.url, { method: 'HEAD', priority: 'low', signal }); item.bytes = response.ok ? Number(response.headers.get('content-length')) || -1 : -1; } catch { item.bytes = -1; }
      }));
      const fits = [];
      for (const item of items) if (item.bytes >= 0 && mine.total + item.bytes <= budget) { fits.push(item); mine.total += item.bytes; } // in priority order; one too big is skipped
      mine.sized = true;
      let next = 0;
      await Promise.all(Array.from({ length: LANES }, async () => { while (next < fits.length && !signal.aborted) await pull(fits[next++], mine, signal); }));
      if (!signal.aborted && withLobby) lobbyDone = true;
    } finally { mine.sized = true; mine.done = true; }
  }
  // The map to hold in the cache (null: none known). The same map again does nothing; another map stops the run under way (one at a time).
  // urgent: the player has just opened the eye, so not at an idle moment but now.
  function map(name = null, urgent = false) {
    if (saveData() || name === running) return;
    if (urgent || now()) { void start(name); return; }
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
