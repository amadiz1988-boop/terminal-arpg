import { LIMITS, GROUPS, check, parseJson, storePath, validateAppearanceRoot, validateAppearanceShard, inspectAppearancePack } from './appearance-pack.mjs';

const PRIORITY = Object.freeze({ paperdoll: 5, creator: 4, selection: 3, ranking: 2, odin: 1 });
const MAX_NEEDS = 1024, MAX_OBJECTS = 512, MAX_FAILURES = 128, MAX_SHARDS = 96;
function normalize(key) {
  check(key && ['body', 'hair', 'head', 'robe', 'weapon', 'shield'].includes(key.kind), 'invalid asset kind');
  check(['male', 'female'].includes(key.sex) && Object.hasOwn(GROUPS, key.group), 'invalid sex/group');
  const sprite = key.kind === 'weapon' || key.kind === 'shield'; // U4d: id = suffix slug, job = shard key (sprite dir + class)
  check(key.kind === 'body' || sprite ? typeof key.id === 'string' && /^[a-z0-9_-]+$/.test(key.id) : Number.isSafeInteger(key.id) && key.id > 0, 'invalid asset id');
  check(key.job === undefined || typeof key.job === 'string' && /^[a-z0-9_-]+$/.test(key.job), 'invalid asset job');
  check(!sprite || key.job !== undefined, 'sprite asset needs a job');
  const color = ['body', 'hair'].includes(key.kind) ? key.color ?? 0 : 0;
  check(Number.isSafeInteger(color) && color >= 0 && (key.dir === undefined || Number.isInteger(key.dir) && key.dir >= 0 && key.dir < 8), 'invalid color/direction');
  return { kind: key.kind, id: key.id, sex: key.sex, job: key.kind === 'robe' || sprite ? key.job : undefined, color, group: key.group, dir: key.dir };
}
export function assetKey(key) { const k = normalize(key); return JSON.stringify([k.kind, k.id, k.sex, k.job ?? null, k.color, k.group, k.dir ?? null]); }
const missing = code => ({ status: 'missing', diagnosticCode: code, missing: true });

/** One cache and one decoded-byte ledger per browser. No consumer means no network or decode.
 * A decode factory borrows frame.rgba until its result settles; it must not retain
 * that CPU buffer afterward. The loader clears RGBA and closes the returned image.
 * @param {{rootUrl:string, expectedRoot?:string, fetch?:(url:string,init?:RequestInit)=>Promise<Response>, decode?:(frame:{width:number,height:number,rgba:Uint8ClampedArray})=>unknown, budgetBytes?:number}} options
 */
export function createAppearanceLoader({ rootUrl, expectedRoot = rootUrl, fetch: fetchFn = globalThis.fetch, decode, budgetBytes = 96 * 1048576 } = {}) {
  check(typeof rootUrl === 'string' && typeof fetchFn === 'function', 'rootUrl/fetch required');
  check(Number.isSafeInteger(budgetBytes) && budgetBytes > 0 && budgetBytes <= 96 * 1048576, 'invalid memory budget');
  const base = new URL(rootUrl, globalThis.location?.href ?? 'https://appearance.invalid/');
  storePath(base.pathname.split('/').pop(), 'root');
  const consumers = new Map(), objects = new Map(), shards = new Map(), views = new Map(), failures = new Map(), listeners = new Set(), queue = [];
  let root, descriptors, rootTask, rootEncoded = 0, absent = false, logged = false, active = 0, peakActive = 0, decodedBytes = 0, reservedBytes = 0, clock = 0;
  const alive = s => consumers.get(s.consumer) === s;
  const wanted = (s, key) => alive(s) && s.needs.has(key) && !s.rejected.has(key);
  const emit = (type, event) => { for (const l of Array.from(listeners)) { try { l[type]?.(event); } catch { /* observer cannot break accounting */ } } };
  const boundedSet = (map, key, value, max) => { map.delete(key); map.set(key, value); while (map.size > max) map.delete(map.keys().next().value); };
  const publish = (s, key, value) => { if (wanted(s, key)) { boundedSet(views, key, value, MAX_OBJECTS + MAX_FAILURES); emit('changed', { consumer: s.consumer, generation: s.generation, key, value }); } };
  function markAbsent(error) {
    absent = true;
    if (!logged) { logged = true; console.warn('Appearance generation absent:', error.message); }
    for (const s of consumers.values()) for (const key of s.needs.keys()) publish(s, key, missing('APPEARANCE_ABSENT'));
    for (const o of Array.from(objects.values())) evict(o);
  }
  function pump() {
    queue.sort((a, b) => b.priority() - a.priority());
    while (active < 6 && queue.length) {
      const task = queue.shift();
      if (!task.live() || absent) { task.resolve(undefined); continue; }
      active++; peakActive = Math.max(peakActive, active);
      void Promise.resolve().then(task.run).then(task.resolve, task.reject).finally(() => { active--; pump(); });
    }
  }
  function schedule(run, live, priority) {
    check(queue.length < MAX_NEEDS * 5 + MAX_SHARDS, 'network queue budget exceeded');
    return new Promise((resolve, reject) => { queue.push({ run, live, priority, resolve, reject }); pump(); });
  }
  async function fetchBytes(url, encodedMax, rawMax, live, priority, expectedEnc, signal) {
    return schedule(async () => {
      if (!live()) return undefined;
      const response = await fetchFn(url, signal ? { signal } : undefined);
      check(typeof response.body?.getReader === 'function', 'streaming response required'); const reader = response.body.getReader(), chunks = []; let length = 0;
      try {
        if (!live() || signal?.aborted || absent) { await reader.cancel(); return undefined; }
        check(response.ok, `HTTP ${response.status}`);
        const coding = response.headers.get('content-encoding')?.trim().toLowerCase() ?? 'identity';
        check(coding === 'br' || coding === 'identity', 'unsupported Content-Encoding');
        const header = response.headers.get('content-length');
        check(header !== null && /^\d+$/.test(header), 'Content-Length required');
        const contentLength = Number(header);
        check(Number.isSafeInteger(contentLength) && contentLength > 0, 'invalid Content-Length');
        // Fetch decodes br but retains its encoded Content-Length. Identity length is raw;
        // only object refs supply a trusted br size. Indexes must use br, not invented metadata.
        check(coding === 'br' || expectedEnc !== undefined, 'Brotli required for index encoded accounting');
        const enc = coding === 'br' ? contentLength : expectedEnc;
        check(Number.isSafeInteger(enc) && enc > 0 && enc <= encodedMax, 'encoded budget exceeded');
        if (expectedEnc !== undefined) check(enc === expectedEnc, 'encoded bytes mismatch');
        if (coding === 'identity') check(contentLength <= rawMax, 'raw response budget exceeded');
        for (;;) {
          if (!live() || signal?.aborted || absent) { await reader.cancel(); return undefined; }
          const { value, done } = await reader.read(); if (done) break;
          length += value.byteLength; check(length <= rawMax && (coding === 'br' || length <= contentLength), 'raw response budget exceeded'); chunks.push(value);
        }
        if (coding === 'identity') check(length === contentLength, 'raw bytes mismatch');
        const bytes = new Uint8Array(length); let offset = 0; for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
        return { bytes, enc };
      } catch (error) { await reader.cancel().catch(() => {}); throw error; } finally { reader.releaseLock(); }
    }, live, priority);
  }
  function loadRoot() {
    if (root) return Promise.resolve(root);
    if (!rootTask) {
      const task = { controller: new AbortController(), done: false }; rootTask = task;
      task.promise = (async () => {
        check(rootUrl === expectedRoot, 'root generation mismatch');
        const file = await fetchBytes(base.href, 16384, 4 * 1048576, () => rootTask === task && consumers.size > 0, () => 6, undefined, task.controller.signal);
        if (!file || task.controller.signal.aborted || rootTask !== task) return undefined;
        const value = parseJson(file.bytes); descriptors = validateAppearanceRoot(value); root = value; rootEncoded = file.enc; return root;
      })().catch(error => { if (!task.controller.signal.aborted && rootTask === task) markAbsent(error); return undefined; }).finally(() => {
        task.done = true; if (rootTask === task && !root) rootTask = undefined;
      });
    }
    return rootTask.promise;
  }
  function shardFor(k) {
    if (k.kind === 'body' || k.kind === 'robe') return root.shards.jobsex[`${k.kind === 'body' ? k.id : k.job}-${k.sex}`];
    if (k.kind === 'weapon' || k.kind === 'shield') return root.shards[k.kind]?.[`${k.job}-${k.sex}`];
    return root.shards[k.kind]?.find(([, lo, hi]) => k.id >= lo && k.id <= hi)?.[0];
  }
  const shardWanted = rel => [...consumers.values()].some(s => [...s.needs].some(([key, k]) => wanted(s, key) && shardFor(k) === rel));
  function pruneIndexes() {
    // Detach before abort: a new request must never inherit the cancelled promise,
    // and the old task's completion must never remove a replacement task.
    if (!consumers.size && rootTask && !rootTask.done) { const task = rootTask; rootTask = undefined; task.controller.abort(); }
    for (const [rel, row] of shards) if (!row.done && !shardWanted(rel)) { shards.delete(rel); row.controller.abort(); }
  }
  function loadShard(rel) {
    if (shards.has(rel)) { const row = shards.get(rel); shards.delete(rel); shards.set(rel, row); return row.promise; }
    const row = { done: false, controller: new AbortController() }; shards.set(rel, row);
    row.promise = (async () => {
      const file = await fetchBytes(new URL(rel, base).href, ['weapon', 'shield'].includes(descriptors.get(rel)?.kind) ? 32768 : 8192, 4 * 1048576, () => shards.get(rel) === row && shardWanted(rel), () => 6, undefined, row.controller.signal);
      if (!file || row.controller.signal.aborted || shards.get(rel) !== row) { if (shards.get(rel) === row) shards.delete(rel); return undefined; }
      const value = parseJson(file.bytes); validateAppearanceShard(value, descriptors.get(rel), root.limits); return { shard: value, enc: file.enc };
    })().catch(error => { if (!row.controller.signal.aborted && shards.get(rel) === row) markAbsent(error); return undefined; }).finally(() => { row.done = true; });
    if (shards.size > MAX_SHARDS) for (const [key, value] of shards) if (value.done && key !== rel) { shards.delete(key); if (shards.size <= MAX_SHARDS) break; }
    return row.promise;
  }
  function selection(k, shard) {
    const sprite = k.kind === 'weapon' || k.kind === 'shield';
    const entry = sprite ? shard.entries[k.id]?.[k.group] : k.kind === 'body' ? shard.body[k.color]?.[k.group] : k.kind === 'hair' ? shard.entries[`${k.id}-${k.sex}`]?.[k.color]?.[k.group] : k.kind === 'robe' ? shard.robe[k.id] : shard.entries[k.id]?.[k.sex];
    if (!entry) {
      const colorExists = sprite ? shard.entries[k.id] : k.kind === 'body' ? shard.body[k.color] : k.kind === 'hair' ? shard.entries[`${k.id}-${k.sex}`]?.[k.color] : undefined;
      return { error: colorExists ? 'ACTION_MISSING' : 'MISSING_RO_ASSET' };
    }
    const names = entry.groups ? Object.keys(GROUPS).filter(g => entry.groups.includes(GROUPS[g])) : [k.group];
    if (!names.includes(k.group)) return { error: 'ACTION_MISSING' };
    if (!entry.objects) return { entry, refs: [{ entry, names }] };
    if (entry.objects[k.group]) return { entry, refs: [{ entry: entry.objects[k.group], names: [k.group] }] };
    const dirs = k.dir === undefined ? Array.from({ length: 8 }, (_, d) => d) : [k.dir];
    return { entry, refs: dirs.map(dir => ({ entry: entry.objects[`${k.group}|${dir}`], names: [k.group], dir })) };
  }
  const hasPins = o => [...o.pins].some(([s, keys]) => alive(s) && [...keys].some(k => wanted(s, k)));
  const objectPriority = o => Math.max(0, ...[...o.pins].filter(([s, keys]) => alive(s) && [...keys].some(k => wanted(s, k))).map(([s]) => PRIORITY[s.consumer]));
  function evict(o) {
    if (objects.get(o.rel) !== o) return;
    objects.delete(o.rel); o.cancelled = true;
    if (o.status === 'ready') { decodedBytes -= o.entry.dec; for (const image of o.object.images ?? []) { try { image?.close?.(); } catch { /* debit is unconditional */ } } }
    else if (!o.decoding) { reservedBytes -= o.reserved; o.reserved = 0; } // A pending image factory still owns these pixels.
    o.controller?.abort();
    for (const [key, value] of views) if (value.objects?.includes(o.object)) views.delete(key);
  }
  function rejectNeed(s, key) {
    if (!wanted(s, key)) return;
    s.rejected.add(key); boundedSet(views, key, missing('MEMORY_BUDGET'), MAX_OBJECTS + MAX_FAILURES);
    for (const o of objects.values()) o.pins.get(s)?.delete(key);
    emit('dropped', { consumer: s.consumer, generation: s.generation, key, diagnosticCode: 'MEMORY_BUDGET' });
  }
  function admit(bytes, s) {
    for (const o of Array.from(objects.values()).filter(o => !hasPins(o)).sort((a, b) => a.used - b.used)) {
      if (decodedBytes + reservedBytes + bytes <= budgetBytes && objects.size < MAX_OBJECTS) break;
      evict(o);
    }
    while (decodedBytes + reservedBytes + bytes > budgetBytes || objects.size >= MAX_OBJECTS) {
      const victim = [...objects.values()].filter(o => objectPriority(o) < PRIORITY[s.consumer]).sort((a, b) => objectPriority(a) - objectPriority(b) || a.used - b.used)[0];
      if (!victim) return false;
      for (const [owner, keys] of Array.from(victim.pins)) for (const key of Array.from(keys)) rejectNeed(owner, key);
      evict(victim);
    }
    return true;
  }
  function bind(object, ref) {
    check(object.dec === ref.entry.dec, 'decoded bytes mismatch');
    const names = Object.keys(object.meta.groups).sort((a, b) => a.localeCompare(b)); check(names.length === ref.names.length && names.every((g, i) => g === [...ref.names].sort((a, b) => a.localeCompare(b))[i]), 'reference groups mismatch');
    check(ref.dir === undefined ? object.meta.v === 1 : object.meta.v === 2 && object.meta.dir === ref.dir && object.meta.group === ref.names[0], 'reference direction mismatch');
  }
  function loadObject(s, key, ref) {
    const { entry } = ref, rel = entry.obj;
    let o = objects.get(rel);
    if (o) check(o.entry.enc === entry.enc && o.entry.dec === entry.dec, 'conflicting object accounting');
    if (!o) {
      if (failures.has(rel)) return Promise.resolve(undefined);
      if (!admit(entry.dec, s)) { rejectNeed(s, key); return Promise.resolve(undefined); }
      o = { rel, entry, reserved: entry.dec, pins: new Map(), used: ++clock, status: 'loading', cancelled: false, controller: new AbortController() };
      reservedBytes += entry.dec; objects.set(rel, o);
    }
    if (!o.pins.has(s)) o.pins.set(s, new Set()); o.pins.get(s).add(key); o.used = ++clock;
    if (!o.promise) o.promise = (async () => {
      const file = await fetchBytes(new URL(rel, base).href, ref.dir === undefined || root.limits.objEncMax < LIMITS.objEncMax ? root.limits.objEncMax : 524288, 64 * 1048576,
        () => !o.cancelled && hasPins(o), () => objectPriority(o), entry.enc, o.controller.signal);
      if (!file || o.cancelled || !hasPins(o) || absent) { evict(o); return undefined; }
      const inspected = inspectAppearancePack(file.bytes, root.limits); bind(inspected, ref);
      if (!hasPins(o) || o.cancelled || absent) { evict(o); return undefined; }
      if (decode) {
        // CPU RGBA and copying image factories can overlap. Reserve their full upper
        // bound BEFORE allocating either; successful factories relinquish frame.rgba.
        const owner = [...o.pins.keys()].filter(alive).sort((a, b) => PRIORITY[b.consumer] - PRIORITY[a.consumer])[0];
        if (!owner || !admit(entry.dec, owner)) {
          for (const [owner, keys] of o.pins) for (const key of Array.from(keys)) rejectNeed(owner, key);
          evict(o); return undefined;
        }
        o.reserved += entry.dec; reservedBytes += entry.dec;
      }
      o.decoding = true;
      const object = inspected.decode();
      try {
        if (decode) {
          object.images = [];
          for (const frame of object.sprite.frames) {
            if (!hasPins(o) || o.cancelled || absent) break;
            object.images.push(await decode(frame)); frame.rgba = null;
          }
        }
        if (!hasPins(o) || o.cancelled || absent) { evict(o); return undefined; }
        o.object = object; o.status = 'ready'; o.decoding = false;
        reservedBytes -= o.reserved; o.reserved = 0; decodedBytes += entry.dec; return object;
      } finally {
        if (o.status !== 'ready') {
          for (const frame of object.sprite.frames) frame.rgba = null;
          for (const image of object.images ?? []) { try { image?.close?.(); } catch { /* finish all partial-image cleanup */ } }
        }
      }
    })().catch(error => { if (!o.cancelled) boundedSet(failures, rel, error.message, MAX_FAILURES); evict(o); return undefined; }).finally(() => {
      if (o.cancelled && o.decoding) { reservedBytes -= o.reserved; o.reserved = 0; o.decoding = false; }
    });
    return o.promise.then(object => { if (object && !o.cancelled) { bind(object, ref); return object; } return undefined; });
  }
  function unpin(s) {
    for (const o of Array.from(objects.values())) { o.pins.delete(s); if (o.status !== 'ready' && !hasPins(o)) evict(o); }
    pruneIndexes(); pump();
  }
  function release(consumer) {
    const s = consumers.get(consumer); if (!s) return;
    consumers.delete(consumer); unpin(s);
  }
  async function request(consumer, needs, generation) {
    check(Object.hasOwn(PRIORITY, consumer), 'invalid consumer'); check(Array.isArray(needs) && needs.length <= MAX_NEEDS, 'needs budget exceeded');
    const normalized = new Map(needs.map(n => { const k = normalize(n); return [assetKey(k), k]; }));
    const old = consumers.get(consumer);
    // Admission metadata is bounded for the entire consumer lifetime, not just one generation.
    // Never forget a refusal (and thereby accidentally retry it) to make room for another key.
    check(new Set([...(old?.rejected ?? []), ...normalized.keys()]).size <= MAX_NEEDS, 'consumer lifetime needs budget exceeded; release required');
    if (old && old.generation === generation && normalized.size === old.needs.size && [...normalized.keys()].every(k => old.needs.has(k))) return old.promise;
    // Rejections survive changes within one consumer lifetime; release explicitly opens admission again.
    const rejected = old?.rejected ?? new Set();
    // Install replacement interest atomically before pruning the previous generation.
    const s = { consumer, generation, needs: normalized, rejected }; consumers.set(consumer, s);
    if (old) unpin(old);
    s.promise = (async () => {
      if (absent || !await loadRoot()) return;
      if (!alive(s) || absent) return;
      const rels = [...new Set([...normalized.values()].map(shardFor).filter(Boolean))];
      const loaded = await Promise.all(rels.map(loadShard));
      if (!alive(s) || absent) return;
      check(rootEncoded + loaded.reduce((sum, row) => sum + (row?.enc ?? 0), 0) <= 65536, 'root + shards encoded budget exceeded');
      const selected = new Map(rels.map((rel, i) => [rel, loaded[i]?.shard]));
      // All selected shards finish before any selected object is scheduled.
      const jobs = [...normalized].sort(([, a], [, b]) => Number(['weapon', 'shield'].includes(a.kind)) - Number(['weapon', 'shield'].includes(b.kind)));
      await Promise.all(jobs.map(async ([key, k]) => {
        if (!wanted(s, key)) return;
        const shard = selected.get(shardFor(k)); if (!shard) { publish(s, key, missing('MISSING_RO_ASSET')); return; }
        const plan = selection(k, shard); if (plan.error) { publish(s, key, missing(plan.error)); return; }
        try {
          const result = await Promise.all(plan.refs.map(ref => loadObject(s, key, ref)));
          if (!wanted(s, key) || absent) return;
          if (result.some(o => !o)) { publish(s, key, missing('INVALID_RO_ASSET')); return; }
          publish(s, key, { status: 'ready', entry: plan.entry, objects: result, profile: root.profile });
        } catch { publish(s, key, missing('INVALID_RO_ASSET')); }
      }));
    })().catch(error => { if (alive(s)) markAbsent(error); });
    return s.promise;
  }
  /**
   * @param {((event:{consumer:string,generation:unknown,key:string,value?:unknown,diagnosticCode?:string})=>void)|undefined} changed
   * @param {(event:{consumer:string,generation:unknown,key:string,diagnosticCode:string})=>void} [dropped]
   */
  function subscribe(changed, dropped) { const l = { changed, dropped }; listeners.add(l); return () => listeners.delete(l); }
  return { request, release, subscribe, peek(key) {
    if (absent) return missing('APPEARANCE_ABSENT');
    const value = views.get(typeof key === 'string' ? key : assetKey(key));
    if (value?.objects) for (const o of objects.values()) if (value.objects.includes(o.object)) o.used = ++clock;
    return value;
  }, snapshot() {
    return { decodedBytes, reservedBytes, totalBytes: decodedBytes + reservedBytes, budgetBytes, objects: objects.size, failures: failures.size, shards: shards.size, views: views.size, inFlight: active, queued: queue.length, peakInFlight: peakActive, consumers: consumers.size, absent, root };
  } };
}
