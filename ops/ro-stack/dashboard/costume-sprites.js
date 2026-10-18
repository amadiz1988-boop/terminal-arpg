// G8L-211 W-LOOK: costume paperdoll art loader (classic script, globalThis.CostumeSprites). DESIGN g211-costume-paperdoll
// v5 §3.2.3. Pure of DOM; fetch and Image are injected (the default instance takes the page's), so it runs under node:vm.
//
// Static files (W-ASSET produces them; served by the existing /ro/ static path, no route of their own):
//   /ro/client/costume/index.json = {schema:'ro-costume-paperdoll-index-v1', assetSetSha256,
//     head:{"<view>":"head/<name>.<hex16>.json"}, robe:{"<view>":{"<job>-<sex>":"robe/<name>.<hex16>.json"}}}
//   View json = {schema:'ro-costume-paperdoll-view-v1', kind:'head'|'robe', view, bytes (decoded size of its PNGs),
//     layers:{<key>:{<action>:{src, backSrc?, frontSrc?, frontDirections?, frameCounts, anchors, delay}}}}
//     key: head = 'male'|'female' (one json per View), robe = '<job>-<sex>' (one json per View and key). An action entry
//     has the shape of a showcase manifest layer entry; a robe entry with a single src carries frontDirections (the
//     directions it is drawn in front of the body). Every file name is <name>.<first 16 lowercase hex of its SHA-256>.<ext>.
//
// Entry points (查和載分開): peek() only looks (no fetch, no Image, no LRU/pin change); request(consumer, needs) is the only
// loader (consumers: paperdoll / ranking / selection); release(consumer) unpins. The index is read once, on the first
// request that needs a View; 404, network error or another schema = 'absent' for this page load (0 retries), and the doll
// keeps today's drawing. Bounds: 64 Views and 96 MB decoded (provisional, S0 decides), the least recently requested
// unpinned View is dropped first; pinned Views are never dropped and, with the pins over the cap, a new View is not loaded
// (a load failure, logged once). 6 loads in flight, 128 queued tasks; overflow fails the oldest queued View, keeping
// newer work. Eviction removes queued work immediately; drops carry lost=true and a counter. Failures: 0 retries,
// newest 128 kept. No timer, no polling: changed(keys) on settled PNGs or terminal View failure (and index ready);
// evicted(urls) when a View leaves the cache. This legacy loader will be replaced by the A-CORE adapter.
(function (root) {
  'use strict';
  const BASE = '/ro/client/costume/';
  const INDEX_SCHEMA = 'ro-costume-paperdoll-index-v1';
  const VIEW_SCHEMA = 'ro-costume-paperdoll-view-v1';
  const KINDS = new Set(['head', 'robe']);
  const CONSUMERS = new Set(['paperdoll', 'ranking', 'selection']);

  function create({
    fetch = (...args) => root.fetch(...args), Image = null, base = BASE,
    maxViews = 64, maxBytes = 96 * 1024 * 1024, maxInFlight = 6, maxFailures = 128, maxQueued = 128,
    log = (code, detail) => root.console?.debug?.(code, detail),
  } = {}) {
    if (!Number.isSafeInteger(maxQueued) || maxQueued < 1) throw new Error('QUEUE_LIMIT');
    const makeImage = () => (Image ? new Image() : new root.Image());
    let indexState = 'idle', index = null;
    let listener = { changed() {}, evicted() {} };
    const entries = new Map(); // fileKey -> entry; Map order = least recently requested first
    const failures = new Map(); // fileKey or fileKey|key|action -> reason
    const pins = new Map(); // consumer -> Set(fileKey)
    const wants = new Map(); // consumer -> normalized needs (replayed once the index is ready)
    const queue = [];
    let inFlight = 0, dropped = 0;

    const fileKeyOf = (kind, view, key) => (kind === 'head' ? `head:${view}` : `robe:${view}:${key}`);
    const fileOf = (kind, view, key) => (kind === 'head' ? index?.head?.[view] : index?.robe?.[view]?.[key]);
    const pinned = (fileKey) => [...pins.values()].some((set) => set.has(fileKey));
    const totalBytes = () => [...entries.values()].reduce((sum, entry) => sum + entry.bytes, 0);
    function fail(key, reason) {
      if (failures.has(key)) return;
      failures.set(key, reason);
      if (failures.size > maxFailures) failures.delete(failures.keys().next().value);
      log('COSTUME_ASSET_FAILED', { key, reason });
    }
    function dropQueued(entry, reason) {
      let count = 0;
      for (let i = queue.length - 1; i >= 0; i -= 1) {
        if (queue[i].entry === entry) { queue.splice(i, 1); count += 1; }
      }
      if (count) {
        dropped += count;
        log('COSTUME_QUEUE_DROPPED', { key: entry.fileKey, reason, count, lost: true });
      }
    }
    function evict(fileKey, reason = 'EVICTED') {
      const entry = entries.get(fileKey);
      if (!entry) return;
      entries.delete(fileKey);
      dropQueued(entry, reason);
      const urls = [...entry.parts.values()].flatMap((part) => part.urls);
      if (urls.length) listener.evicted(urls);
    }
    function rejectEntry(entry, reason) {
      if (entries.get(entry.fileKey) !== entry) return; // late failure from an evicted generation
      evict(entry.fileKey, reason);
      fail(entry.fileKey, reason);
      listener.changed([`${entry.kind}:${entry.view}`]);
    }
    function enqueue(task) {
      while (queue.length >= maxQueued) rejectEntry(queue[0].entry, 'QUEUE_LIMIT');
      if (entries.get(task.entry.fileKey) !== task.entry) return;
      queue.push(task);
    }
    // Drop least recently requested unpinned Views until `fits()`; false when only pinned Views are left.
    function makeRoom(fits, keep) {
      for (const fileKey of [...entries.keys()]) {
        if (fits()) return true;
        if (fileKey !== keep && !pinned(fileKey)) evict(fileKey);
      }
      return fits();
    }
    function normalize(needs) {
      const out = [];
      for (const need of Array.isArray(needs) ? needs : []) {
        const view = Number(need?.view);
        if (!KINDS.has(need?.kind) || !Number.isSafeInteger(view) || view <= 0 || typeof need.key !== 'string') continue;
        const actions = (Array.isArray(need.actions) ? need.actions : ['stand']).filter((action) => typeof action === 'string');
        out.push({ kind: need.kind, view, key: need.key, actions });
      }
      return out;
    }
    function settledParts(entry) {
      return [...entry.wanted].every((part) => entry.parts.get(part)?.state === 'loaded' || failures.has(`${entry.fileKey}|${part}`)
        || !entry.json?.layers?.[part.split('|')[0]]?.[part.split('|')[1]]);
    }
    function maybeNotify(entry) {
      if (entries.get(entry.fileKey) !== entry || entry.notified || !entry.json || !settledParts(entry)) return;
      entry.notified = true;
      listener.changed([`${entry.kind}:${entry.view}`]);
    }
    function ensurePart(entry, part) {
      if (entries.get(entry.fileKey) !== entry || entry.parts.has(part) || failures.has(`${entry.fileKey}|${part}`)) return;
      const [key, action] = part.split('|');
      const asset = entry.json.layers?.[key]?.[action];
      if (!asset) return;
      const urls = [...new Set([asset.src, asset.backSrc, asset.frontSrc].filter((url) => typeof url === 'string' && url))];
      if (!urls.length) { fail(`${entry.fileKey}|${part}`, 'NO_SHEET'); return; } // settled: peek says missing
      const record = { state: 'loading', left: urls.length, urls, images: [] };
      entry.parts.set(part, record);
      entry.notified = false;
      for (const url of urls) enqueue({ type: 'png', entry, part, record, url });
    }
    function schedule(needs) {
      for (const need of needs) {
        const file = fileOf(need.kind, need.view, need.key);
        if (typeof file !== 'string' || !file) continue; // not in the index: peek says missing
        const fileKey = fileKeyOf(need.kind, need.view, need.key);
        if (failures.has(fileKey)) continue; // 0 automatic retry
        let entry = entries.get(fileKey);
        if (entry) { entries.delete(fileKey); entries.set(fileKey, entry); } // most recently requested
        else {
          if (!makeRoom(() => entries.size < maxViews, null)) { fail(fileKey, 'OVER_LIMIT'); continue; }
          entry = { fileKey, kind: need.kind, view: need.view, url: base + file, json: null, bytes: 0, parts: new Map(), wanted: new Set(), notified: false };
          entries.set(fileKey, entry);
          enqueue({ type: 'json', entry });
        }
        for (const action of need.actions) {
          const part = `${need.key}|${action}`;
          entry.wanted.add(part);
          if (entry.json) ensurePart(entry, part);
        }
        maybeNotify(entry);
      }
      pump();
    }
    function finish() { inFlight -= 1; pump(); }
    function loadJson(entry) {
      inFlight += 1;
      Promise.resolve().then(() => fetch(entry.url)).then((response) => {
        if (!response?.ok) throw new Error(`HTTP_${response?.status}`);
        return response.json();
      }).then((json) => {
        if (entries.get(entry.fileKey) !== entry) return;
        if (json?.schema !== VIEW_SCHEMA || json.kind !== entry.kind || Number(json.view) !== entry.view || !json.layers || typeof json.layers !== 'object')
          throw new Error('VIEW_SCHEMA');
        entry.json = json;
        entry.bytes = Math.max(0, Number(json.bytes) || 0);
        if (!makeRoom(() => totalBytes() <= maxBytes, entry.fileKey)) { rejectEntry(entry, 'OVER_LIMIT'); return; }
        for (const part of entry.wanted) ensurePart(entry, part);
        maybeNotify(entry);
      }).catch((error) => {
        rejectEntry(entry, String(error?.message ?? error));
      }).finally(finish);
    }
    function loadPng(entry, task) {
      const part = task.record;
      inFlight += 1;
      const image = makeImage();
      let done = false;
      const settle = (ok) => {
        if (done) return;
        done = true;
        image.onload = image.onerror = null;
        if (entries.get(entry.fileKey) === entry && entry.parts.get(task.part) === part) {
          if (!ok) { entry.parts.delete(task.part); fail(`${entry.fileKey}|${task.part}`, 'PNG'); }
          else { part.images.push(image); part.left -= 1; if (part.left === 0) part.state = 'loaded'; }
          maybeNotify(entry);
        }
        finish();
      };
      image.onload = () => settle(true);
      image.onerror = () => settle(false);
      image.src = task.url;
    }
    function pump() {
      while (inFlight < maxInFlight && queue.length) {
        const task = queue.shift();
        const { entry } = task;
        // Evicted while queued (a later request made a new entry with its own task) or a part that was replaced: dropped.
        if (entries.get(entry.fileKey) !== entry || (task.type === 'png' && entry.parts.get(task.part) !== task.record)) continue;
        if (task.type === 'json') loadJson(entry);
        else loadPng(entry, task);
      }
    }
    function loadIndex() {
      indexState = 'loading';
      Promise.resolve().then(() => fetch(`${base}index.json`)).then((response) => {
        if (!response?.ok) throw new Error(`HTTP_${response?.status}`);
        return response.json();
      }).then((json) => {
        if (json?.schema !== INDEX_SCHEMA || !json.head || typeof json.head !== 'object' || (json.robe && typeof json.robe !== 'object'))
          throw new Error('INDEX_SCHEMA');
        index = { head: json.head, robe: json.robe ?? {} };
        indexState = 'ready';
        listener.changed(['index']);
        for (const needs of wants.values()) schedule(needs);
      }).catch((error) => {
        indexState = 'absent';
        index = null;
        log('COSTUME_INDEX_ABSENT', { reason: String(error?.message ?? error) });
      });
    }

    return Object.freeze({
      indexState: () => indexState,
      peek(kind, view, key, action) {
        if (indexState !== 'ready') return { state: 'absent' };
        if (!fileOf(kind, view, key)) return { state: 'missing' };
        const fileKey = fileKeyOf(kind, view, key);
        if (failures.has(fileKey)) return { state: 'missing' };
        const entry = entries.get(fileKey);
        if (!entry?.json) return { state: 'loading' };
        const asset = entry.json.layers?.[key]?.[action];
        if (!asset) return { state: 'missing' };
        const part = `${key}|${action}`;
        if (failures.has(`${fileKey}|${part}`)) return { state: 'missing' };
        if (entry.parts.get(part)?.state !== 'loaded') return { state: 'loading' };
        return { state: 'ready', src: asset.src ?? asset.frontSrc ?? asset.backSrc, asset };
      },
      request(consumer, needs) {
        if (!CONSUMERS.has(consumer)) return;
        const list = normalize(needs);
        pins.set(consumer, new Set(list.map((need) => fileKeyOf(need.kind, need.view, need.key))));
        wants.set(consumer, list);
        if (!list.length) return;
        if (indexState === 'idle') loadIndex();
        if (indexState === 'ready') schedule(list);
      },
      release(consumer) { pins.delete(consumer); wants.delete(consumer); },
      setListener({ changed, evicted } = {}) {
        listener = { changed: typeof changed === 'function' ? changed : () => {}, evicted: typeof evicted === 'function' ? evicted : () => {} };
      },
      stats: () => ({ indexState, views: entries.size, bytes: totalBytes(), inFlight, queued: queue.length, dropped,
        failures: [...failures.keys()], order: [...entries.keys()] }),
    });
  }

  root.CostumeSprites = Object.freeze({ ...create(), create });
})(globalThis);
