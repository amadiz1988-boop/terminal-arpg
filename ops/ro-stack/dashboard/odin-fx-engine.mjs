// Classic defer entry: data -> gl -> engine -> eye. Data pinned to RBL b6ee6af55cf9; code comments cite line numbers checked in the local roBrowserLegacy checkout 00018f7.
(() => {
  'use strict';
  // Eight single critical attacks occupy 96 instances. STR's measured maximum is 50 layers/38 textures. textureBytes: RGBA bytes on the GPU. The whole S9 closure decodes to 27.1 MiB (415 PNG); the worst single STR is
  // 38 textures x 256 KiB = 9.5 MiB. 16 MiB holds that STR plus F11/F12 (50 KiB) and still forces eviction before a long session can hold the whole closure on a phone; upstream has no such cap, it is added here for phone memory.
  // idle/sweep/reclaim: RBL Core/MemoryManager.js:27,37,144 (30 s unused, checked every 10 s, at most 5 per idle period).
  // loadAttempts (agents-connection rule 10; not in RBL, which keeps a failure until cleaned): requests per URL per eye session. A re-request happens when a hit asks for the file after its back-off (30 s, then 60 s) or after an idle sweep dropped the failed entry. Exhausted: stays failed (asset-load-exhausted) until close, context loss or destroy.
  // loadDeadline (LESSONS #568; RBL Core/MemoryItem.js:80-87 waits forever): a load still unanswered after 60 s counts as a failed attempt (asset-load-timeout). Checked on the 10 s sweep, so at most 70 s. Longer than the page's boundedAsset 12 s because nothing waits on it (frames skip the effect) and up to 38 STR textures share the browser's connections.
  // cullCells (RBL Renderer/EffectManager.js:534-560 skips effects beyond a view distance; they still expire): how far past the scene edge an anchor stops drawing. The largest STR quad spans about 18 cells.
  const LIMIT = Object.freeze({ instances: 96, textures: 64, layers: 64, lifetime: 5000, cache: 128, dedupe: 128,
    textureBytes: 16 * 1024 * 1024, cullCells: 20, idle: 30000, sweep: 10000, reclaim: 5, loadAttempts: 3, loadDeadline: 60000 });
  const ZERO = Object.freeze([0, 0, 0]);
  // RBL Effects/Cylinder.js:326 tilts by Camera.angle[0] - 180 and Camera.js:275 keeps 240 by default. The eye's camera never turns, so hcRad (:338) stays 0.
  const TILT = 60, TILT_SIN = Math.sin(TILT * Math.PI / 180), TILT_COS = Math.cos(TILT * Math.PI / 180);
  // Property names are built once: a template string per roll is a string rebuild and a megamorphic lookup per instance.
  const AXES = Object.freeze(['posx', 'posy', 'posz', 'offsetx', 'offsety'].map(name => Object.freeze({ name, start: `${name}Start`, end: `${name}End`,
    rand: `${name}Rand`, diff: `${name}RandDiff`, startRand: `${name}StartRand`, endRand: `${name}EndRand`,
    startMiddle: `${name}StartRandMiddle`, endMiddle: `${name}EndRandMiddle` })));
  const UV = Object.freeze([0, 0, 1, 0, 0, 1, 1, 1]);
  // 2D/3D blendMode is NOT STR's D3DBLEND numbering (RBL Renderer/Effects/TwoDEffect.js:488-489 reads blendMode[], filled at :711-725).
  const SPRITE_BLEND = [null, 1, 2, 3, 4, 9, 10, 5, 6, 7, 8, 14, 16, 17, 15, 11];
  const clamp = value => Math.max(0, Math.min(1, value));
  const num = (value, fallback = 0) => Number.isFinite(value) ? value : fallback;
  const norm = value => String(value || '').replaceAll('\\', '/').toLowerCase();
  const pickName = (name, choice) => { const text = String(name); return text.includes('%d') ? text.replaceAll('%d', String(choice)) : text; };
  // A sprite frame's numbers live in the instance's own Float64Array `work` (0-2 position, 3-4 offset, 5-6 size, 15 progress): nothing is passed or returned as a double between calls (PLAN X1; a static rule, V8 boxing is not measured).
  function mixInto(w, k, pair, smooth) { w[k] = pair[0] + (pair[1] - pair[0]) * (smooth ? Math.log10(1 + 9 * w[15]) : w[15]); }
  const point = p => p && Number.isFinite(p.x) && Number.isFinite(p.y);
  // gl-matrix mat4.rotateX/Y/Z on the upper 3x3 (RBL Effects/Cylinder.js:315-349): columns a and b of three vec4 columns, in place, no allocation.
  function turn(m, a, b, degrees) {
    const rad = degrees * Math.PI / 180, c = Math.cos(rad), s = Math.sin(rad);
    for (let i = 0; i < 3; i++) {
      const x = m[a * 4 + i], y = m[b * 4 + i];
      m[a * 4 + i] = x * c + y * s; m[b * 4 + i] = y * c - x * s;
    }
  }

  function create(options = {}) {
    // projectInto(out, entity, offset, held): a frame's lookup written into the caller's { x, y } (null: nowhere); alive(): the host's own part of "may this sound still play".
    const { project = () => null, cell = 1, selfId = () => null, playEffect = () => {}, soundCell = () => null, diagnose = () => {}, alive = () => true,
      random = Math.random, now = () => globalThis.performance?.now?.() ?? Date.now() } = options;
    const projectInto = options.projectInto ?? ((out, entity, offset, held) => { const p = project(entity, offset, held, true); if (!p) return null; out.x = p.x; out.y = p.y; return out; });
    const data = options.data ?? globalThis.roOdinFxData ?? { effects: {}, assets: {} };
    const active = [], free = [], kinds = new Map(), cache = new Map(), failures = new Map(), events = new Map(), hits = new Map(), diagnostics = new Set(), anchorKeys = [], anchorPoints = [], anchorSpots = [];
    const gl = globalThis.roOdinFxGl?.create({ makeCanvas: options.makeCanvas, diagnose: report, maxBytes: LIMIT.textureBytes,
      pinned: key => cache.get(key)?.refs > 0, onEvict: key => { const entry = cache.get(key); if (entry) removeAsset(entry); },
      onLost: () => { reset(); if (wanted) report('context-lost', 'webgl2'); }, onRestored: () => { if (wanted) preload(); } }), sprites = globalThis.roOdinFxSprite?.attach({ data, report, command, textureEntry, gl, active, now, cell, loadBinary: options.loadBinary });
    // F11/F12 are the only effects S14a triggers. Their files are named by the descriptors, not hand-listed here.
    const warmIds = options.preheat ?? [0, 1];
    // iOS Safari has no requestIdleCallback; a task of its own still keeps the cleanup out of the rAF callback.
    const requestIdle = options.requestIdle ?? globalThis.requestIdleCallback?.bind(globalThis) ??
      (run => setTimeout(() => run({ timeRemaining: () => 1 }), 0));
    const missingByEffect = new Map(), missingFiles = new Set();
    for (const item of data.missing ?? []) for (const ref of item.refs) {
      const id = Number(ref.split('/')[0]); // a number key: a cue looks it up with no String(effectId)
      if (!missingByEffect.has(id)) missingByEffect.set(id, new Set());
      missingByEffect.get(id).add(item.path);
      missingFiles.add(item.path);
    }
    // A missing wav is found by the name its row writes, worked out once here: a cue does no string work for it (RBL EffectManager.js:738 hands Sound.play the name as is).
    const missingWavs = new Set();
    if ([...missingFiles].some(path => path.startsWith('data/wav/'))) for (const rows of Object.values(data.effects ?? {})) for (const d of rows ?? []) {
      if (!d?.wav) continue;
      const first = d.rand ? Math.round(d.rand[0]) : null, last = d.rand ? Math.round(d.rand[1]) : null;
      for (let choice = first; ; choice++) {
        const name = pickName(d.wav, choice);
        if (missingFiles.has(norm(`data/wav/${name}.wav`))) missingWavs.add(name);
        if (choice === null || choice >= last) break;
      }
    }
    const before = [], after = [];
    let destroyed = false, wanted = false, halted = false, generation = 0, dropped = 0, sequence = 0, tokens = 0, frame = -1, width = 1, height = 1, beforeCount = 0, afterCount = 0, anchorCount = 0;
    let heldBase = null, heldToken = null, updating = false, closes = 0;
    let lastTick = null, passMask = 0, began = false, lastSweep = null, preloaded = false, sweeping = false;
    const enabled = () => !destroyed && !halted && !!gl?.enabled;
    function report(code, detail) {
      const key = `${code}:${detail}`;
      if (diagnostics.has(key)) return;
      if (diagnostics.size === LIMIT.dedupe) diagnostics.delete(diagnostics.values().next().value);
      diagnostics.add(key);
      // A broken reporter must not take a frame or a cue down with it.
      try { diagnose(code, detail); } catch (error) { globalThis.console?.warn?.('Odin FX diagnose failed', code, error); }
    }
    // Dedupe without a key string: one list per event id, four numbers per play (kind 0 F11, 1 packet, 2 skill row, 3 F12; segment, hand, start). The map keeps the newest LIMIT.dedupe ids. Returns true: new (and now kept); false: seen before. peek: only ask, keep nothing.
    function remember(map, id, kind, segment, hand, start, peek = false) {
      let list = map.get(id);
      if (list) for (let n = 0; n < list.length; n += 4) if (list[n] === kind && list[n + 1] === segment && list[n + 2] === hand && list[n + 3] === start) return false;
      if (peek) return true;
      if (!list) { if (map.size === LIMIT.dedupe) map.delete(map.keys().next().value); map.set(id, list = []); }
      list.push(kind, segment, hand, start); return true;
    }
    const roll = (lo, hi, integer = false) => {
      const r = clamp(random());
      return integer ? Math.min(hi, Math.floor(lo + r * (hi - lo + 1))) : Math.round((lo + r * (hi - lo)) * 1000) / 1000;
    };
    const range = (values, integer = false) => roll(values[0], values[1], integer);
    function projectAt(out, instance, offset) {
      // A held token denotes the initial world position, NOT cached screen coordinates. The host projects it
      // again as the camera moves. Attached effects intentionally omit it and follow the current entity. A frame's lookup is written into the anchor's own { x, y }, nothing built (RBL Effects/Cylinder.js:116 reads the position it keeps).
      return projectInto(out, instance.entity, offset, instance.attached ? undefined : instance.held);
    }
    // One lookup per anchor per update, no per-point CPU projection (RBL sends the world position as a uniform: Renderer/SpriteRenderer.js:57; EffectManager.js:517-523 only reads it per effect for the distance cull). The top-down view has fixed axes: +x = cell right, +y and +z = cell up. Every hit holds its own world position and only the camera moves, so one lookup per frame places them all; each hit would otherwise cost a lookup per frame for its whole life.
    function anchorOf(instance) {
      const held = instance.attached ? null : instance.held, key = held ?? instance.entity;
      for (let n = 0; n < anchorCount; n++) if (anchorKeys[n] === key) return anchorPoints[n];
      let anchor = anchorSpots[anchorCount] ??= { x: 0, y: 0, held: undefined };
      if (held && heldToken && held.map === heldToken.map) {
        anchor.x = heldBase.x + (held.x - heldToken.x) * cell; anchor.y = heldBase.y - (held.y - heldToken.y) * cell;
      } else {
        if (!projectAt(anchor, instance, ZERO)) anchor = null;
        else if (held) { heldBase = anchor; heldToken = held; }
      }
      anchorKeys[anchorCount] = key; anchorPoints[anchorCount++] = anchor;
      return anchor;
    }
    // Effects that keep running while out of view (expiry is in update); the view is the scene, not RBL's circle round the player.
    function inView(origin) {
      const margin = LIMIT.cullCells * cell;
      return origin.x >= -margin && origin.x <= width + margin && origin.y >= -margin && origin.y <= height + margin;
    }
    function closeValue(value) { if (typeof value?.close === 'function') value.close(); }
    function stopRequest(entry) {
      entry.controller?.abort(); entry.controller = null;
      entry.cancel?.(); entry.cancel = null;
    }
    function removeAsset(entry) {
      cache.delete(entry.key); entry.cancelled = true; stopRequest(entry);
      closeValue(entry.value); entry.value = null; entry.texture = null;
      if (entry.kind === 'image') gl.drop(entry.url);
    }
    function imageLoad(url, entry) {
      return new Promise((resolve, reject) => {
        const image = new globalThis.Image();
        const finish = fn => value => { image.onload = image.onerror = null; entry.cancel = null; fn(value); };
        image.onload = finish(() => resolve(image)); image.onerror = finish(() => reject(new Error('FX image load')));
        entry.cancel = () => { image.onload = image.onerror = null; image.src = ''; reject(new Error('FX cancelled')); };
        image.src = url;
      });
    }
    // Images key on the URL itself so a spawn builds no string; a JSON URL cannot collide with it.
    const assetKey = (url, kind) => kind === 'image' ? url : `${kind}:${url}`;
    function cached(url, kind) {
      const key = assetKey(url, kind);
      let entry = cache.get(key);
      if (entry) {
        if (entry.state === 'failed' && now() >= entry.retryAfter) load(entry);
        return entry;
      }
      if (cache.size >= LIMIT.cache) {
        const unused = [...cache.values()].find(item => !item.refs);
        if (!unused) { report('asset-cap', url); return null; }
        removeAsset(unused);
      }
      entry = { key, url, kind, refs: 0, state: 'pending', value: null, texture: null, cancelled: false, lastUsed: now(), retryAfter: 0, attempt: 0, deadline: 0 };
      cache.set(key, entry);
      if ((failures.get(key) ?? 0) >= LIMIT.loadAttempts) { entry.state = 'failed'; entry.retryAfter = Infinity; return entry; }
      load(entry);
      return entry;
    }
    function load(entry) {
      const { key, url, kind } = entry, attempt = ++entry.attempt;
      // A removal (every reset removes all) or a later attempt makes this answer nobody's: a timed-out request can still answer.
      const current = () => !entry.cancelled && attempt === entry.attempt;
      entry.state = 'pending'; entry.deadline = now() + LIMIT.loadDeadline;
      closeValue(entry.value); entry.value = null;
      Promise.resolve().then(() => {
        if (!current()) throw new Error('FX cancelled');
        if (kind === 'image') return sprites?.owns(url) ? sprites.load(url) : options.loadImage ? options.loadImage(url) : imageLoad(url, entry);
        if (options.loadJson) return options.loadJson(url);
        entry.controller = new AbortController();
        return globalThis.fetch(url, { signal: entry.controller.signal }).then(response => {
          if (!response.ok) throw new Error(`FX HTTP ${response.status}`);
          return response.json();
        });
      }).then(value => {
        if (!current()) { closeValue(value); return; }
        entry.value = value; entry.state = 'ready'; entry.lastUsed = now();
        // RBL Utils/WebGL.js:187-211 uploads in the image's load callback and frames only read ready (Renderer/Effects/TwoDEffect.js:462-469). gl reports its own refusal.
        if (kind === 'image' && !gl.warm(url, value, entry.lastUsed)) { loadFailed(entry); return; }
        failures.delete(key);
        publish(entry);
      }, () => {
        if (current()) { report('asset-load', url); loadFailed(entry); }
      });
    }
    // RBL Core/MemoryItem.js:80-87 keeps the failure; the bounded re-request is added here. retryAfter stands in for lastUsed in the sweep's 30 s test.
    function loadFailed(entry) {
      const attempts = (failures.get(entry.key) ?? 0) + 1;
      if (!failures.has(entry.key) && failures.size === LIMIT.cache) failures.delete(failures.keys().next().value);
      failures.set(entry.key, attempts);
      entry.state = 'failed';
      if (attempts >= LIMIT.loadAttempts) { entry.retryAfter = Infinity; report('asset-load-exhausted', entry.url); }
      else entry.retryAfter = now() + LIMIT.idle * 2 ** (attempts - 1);
      publish(entry);
    }
    function timedOut(entry) {
      entry.attempt++; stopRequest(entry);
      report('asset-load-timeout', entry.url); loadFailed(entry);
    }
    // RBL Renderer/Effects/StrEffect.js:278-296 loads at construction, :332-337 render only reads the file cache. A STR's JSON resolves outside any frame, so does its texture list.
    function publish(entry) {
      if (entry.kind !== 'json') return;
      for (let n = 0; n < active.length; n++) if (active[n].json === entry) readyStr(active[n]);
    }
    function acquire(instance, url, kind) {
      const entry = cached(url, kind);
      if (!entry) { instance.failed = true; return null; }
      entry.refs++; return entry;
    }
    // RBL Core/MemoryManager.js:56-69, Core/MemoryItem.js:80-87: a load outlives the effect that asked for it and stays cached for the idle sweep. Only close, context loss and destroy cancel it.
    function letGo(entry, tick) { entry.refs--; entry.lastUsed = tick; }
    function texture(instance, name) {
      const url = data.assets?.[norm(name)];
      if (!url) { instance.failed = true; report('missing-asset', norm(name)); return null; }
      return textureEntry(instance, url);
    }
    function textureEntry(instance, url) {
      for (let n = 0; n < instance.imageCount; n++) if (instance.images[n].url === url) return instance.images[n];
      if (instance.imageCount >= LIMIT.textures) { instance.failed = true; report('texture-cap', instance.effectId); return null; }
      const entry = acquire(instance, url, 'image');
      if (entry) instance.images[instance.imageCount++] = entry;
      return entry;
    }
    // No Map per instance: Map.clear allocates a new table, and these lists are at most LIMIT.textures long.
    function release(instance) {
      if (instance.dead) return;
      instance.dead = true; instance.ready = false;
      const tick = now();
      for (let n = 0; n < instance.retained; n++) gl.release(instance.images[n].url, tick);
      for (let n = 0; n < instance.imageCount; n++) { letGo(instance.images[n], tick); instance.images[n] = null; }
      if (instance.json) letGo(instance.json, tick);
      instance.imageCount = instance.retained = 0;
    }
    function blankInstance() {
      const instance = { effectId: 0, entity: null, soundAt: null, relatedToSelf: false, start: 0, end: 0, hardEnd: 0, d: null, held: null, order: -1, token: 0, cycle: 0, duplicate: 0, attached: false, mesh: null,
        ready: false, dead: true, failed: false, uploaded: false, str: null, json: null, materials: null, texturePath: '', choice: null, candidate: 0,
        images: [], imageCount: 0, retained: 0, files: [], fileCount: 0, commands: [], commandCount: 0,
        sprite: { posx: new Float64Array(2), posy: new Float64Array(2), posz: new Float64Array(2), offsetx: new Float64Array(2), offsety: new Float64Array(2),
          sizeX: new Float64Array(2), sizeY: new Float64Array(2), angle: 0, alpha: 1, spark: 1, rotateLate: 0, retreatX: 0, retreatY: 0, pulse: 0 }, work: new Float64Array(16) };
      command(instance, 0);
      return instance;
    }
    function resetInstance(i) {
      i.ready = i.failed = i.uploaded = false; i.str = i.json = i.materials = i.d = i.held = i.entity = i.soundAt = null; i.texturePath = ''; i.token = 0;
      for (let n = 0; n < i.fileCount; n++) i.files[n] = null;
      i.fileCount = i.commandCount = 0;
    }
    // Not in RBL (Renderer/EffectManager.js:828,832 `new TwoDEffect`/`new ThreeDEffect` for every effect): added here for phone GC. `dead` stays true while pooled.
    function retire(instance) {
      release(instance);
      resetInstance(instance);
      free.push(instance);
    }
    function evict() {
      if (updating) return; // RBL has no cap, and its render loop only appends (EffectManager.js:578) and splices the effect it stands on (:584): here too, a sound inside update only adds, and update trims when it ends.
      let victim = -1;
      for (let i = 0; i < active.length; i++) {
        const a = active[i], b = active[victim];
        // A held effect has no later cue to bring it back (RBL has no cap to follow), so a burst of hits gives way first.
        if (!b || (b.token && !a.token) || (!b.token === !a.token && ((b.relatedToSelf && !a.relatedToSelf) || (a.relatedToSelf === b.relatedToSelf &&
          (a.start < b.start || (a.start === b.start && a.order < b.order)))))) victim = i;
      }
      report('evict', active[victim].effectId);
      retire(active[victim]);
      for (let n = victim + 1; n < active.length; n++) active[n - 1] = active[n];
      active.length--; dropped++;
    }
    // RBL Renderer/Effects/ThreeDEffect.js:81-456 (randBetween :139,:188) / TwoDEffect.js:53-460 constructors, sampled once per instance, never per draw pass.
    function axis(plan, integer, out) {
      let a = plan.start, b = plan.end;
      if (plan.fixed) a = b = plan.fixed;
      if (plan.rand) a = b = roll(-plan.rand, plan.rand, integer);
      if (plan.diff) {
        a = roll(-plan.diff, plan.diff, integer);
        b = roll(-plan.diff, plan.diff, integer);
      }
      if (plan.startRand) a = roll(plan.startMiddle - plan.startRand, plan.startMiddle + plan.startRand, integer);
      if (plan.endRand) b = roll(plan.endMiddle - plan.endRand, plan.endMiddle + plan.endRand, integer);
      out[0] = a; out[1] = b;
    }
    // Built once per effect definition, as RBL inits each effect class once (Renderer/EffectManager.js:508-511). Cache key of a binding: this kind + its file name;
    // the file path resolves to a URL on every spawn, so a changed asset URL takes effect at the next spawn. Holds no GL handle: textures are shared by URL in gl.
    function kindOf(d) {
      let kind = kinds.get(d);
      if (kind) return kind;
      // RBL Effects/Cylinder.js:193 names its one texture under effect/.
      const names = d.type === 'CYLINDER' ? [`effect/${d.textureName}.tga`] : (d.fileList?.length ? d.fileList : [d.file]).map(String);
      kind = { axes: AXES.map(keys => ({ out: keys.name, fixed: d[keys.name], start: num(d[keys.start]), end: num(d[keys.end]), rand: d[keys.rand], diff: d[keys.diff],
        startRand: d[keys.startRand], startMiddle: num(d[keys.startMiddle]), endRand: d[keys.endRand], endMiddle: num(d[keys.endMiddle]) })),
      names, paths: names.map(name => name.includes('%d') ? null : norm(`data/texture/${name}`)) };
      kinds.set(d, kind);
      return kind;
    }
    function prepareSprite(instance, duplicate, choice) {
      const d = instance.d, is2D = d.type === '2D', s = instance.sprite, kind = kindOf(d);
      for (let n = 0; n < kind.axes.length; n++) axis(kind.axes[n], is2D, s[kind.axes[n].out]);
      let sx = d.size || 1, sy = sx, ex = sx, ey = sy;
      if (!is2D && d.sizeDelta) sx = sy = ex = ey = sx + d.sizeDelta * duplicate;
      if (d.sizeStart) sx = sy = d.sizeStart;
      if (d.sizeEnd) ex = ey = d.sizeEnd;
      if (d.sizeX) sx = ex = d.sizeX;
      if (d.sizeY) sy = ey = d.sizeY;
      sx = d.sizeStartX || sx; sy = d.sizeStartY || sy; ex = d.sizeEndX || ex; ey = d.sizeEndY || ey;
      if (d.sizeRand) sx = sy = ex = ey = (is2D ? 100 : d.size) + roll(-d.sizeRand, d.sizeRand, is2D);
      if (d.sizeRandX) sx = ex = roll((d.sizeRandXMiddle || 100) - d.sizeRandX, (d.sizeRandXMiddle || 100) + d.sizeRandX, is2D);
      if (d.sizeRandY) sy = ey = roll((d.sizeRandYMiddle || 100) - d.sizeRandY, (d.sizeRandYMiddle || 100) + d.sizeRandY, is2D);
      let angle = num(d.angle) + (is2D ? num(d.angleDelta) * duplicate : 0);
      if (is2D && d.rotateToTarget) angle += 90 - Math.atan2(s.posy[1] - s.posy[0], s.posx[1] - s.posx[0]) * 180 / Math.PI; if (d.angleRand) angle = range(d.angleRand, is2D); // TwoDEffect.js:405-414
      if (is2D && d.circlePattern) {
        const r = range(d.circleOuterSizeRand, true), rad = angle * Math.PI / 180;
        s.posx[0] = Math.sin(rad) * d.circleInnerSize; s.posx[1] = Math.sin(rad) * r;
        s.posy[0] = Math.cos(rad) * d.circleInnerSize; s.posy[1] = Math.cos(rad) * r;
      }
      if (d.sizeRandStartX) sx = range(d.sizeRandStartX, is2D);
      if (d.sizeRandStartY) sy = range(d.sizeRandStartY, is2D);
      if (d.sizeRandEndX) ex = range(d.sizeRandEndX, is2D);
      if (d.sizeRandEndY) ey = range(d.sizeRandEndY, is2D);
      s.sizeX[0] = sx; s.sizeX[1] = ex; s.sizeY[0] = sy; s.sizeY[1] = ey; s.angle = angle;
      s.alpha = clamp(clamp(num(d.alphaMax, 1)) + (is2D ? 0 : num(d.alphaMaxDelta) * duplicate));
      s.spark = d.sparkNumber > 0 ? d.sparkNumber : d.sparkNumberRand ? range(d.sparkNumberRand) : 1;
      s.rotateLate = num(d.rotateLate) + num(d.rotateLateDelta) * duplicate; s.pulse = is2D && d.sizePulse ? roll(0, 359, true) : 0; // TwoDEffect.js:437-438
      s.retreatX = s.retreatY = 0;
      if (d.retreat) {
        const dx = s.posx[1] - s.posx[0], dy = s.posy[1] - s.posy[0], squared = dx * dx + dy * dy;
        if (squared > 0.000001) { const dist = Math.sqrt(squared); s.retreatX = dx / dist * d.retreat; s.retreatY = dy / dist * d.retreat; }
      }
      command(instance, 0); instance.commandCount = 1;
      for (let n = 0; n < kind.paths.length; n++) instance.files[instance.fileCount++] = spriteTexture(instance, kind, n, choice);
    }
    // RBL Effects/Cylinder.js:188-195 init: the mesh is built once per shape here at spawn (no per-frame buffer), the texture loads as any other. angleZRandom: :143-145, once per instance.
    function prepareCylinder(instance, choice) {
      const d = instance.d, total = num(d.totalCircleSides, 20);
      const cmd = command(instance, 0); instance.commandCount = 1;
      cmd.shape ??= new Float32Array(4); cmd.turn ??= new Float32Array(12); // Only a cylinder draws with them; the pooled command keeps them.
      instance.sprite.angle = Math.floor(clamp(random()) * num(d.angleZRandom));
      instance.files[instance.fileCount++] = spriteTexture(instance, kindOf(d), 0, choice);
      instance.mesh = gl.mesh(total, num(d.circleSides, total), num(d.repeatTextureX, 1));
      if (!instance.mesh) instance.failed = true;
    }
    function spriteTexture(instance, kind, n, choice) {
      const path = kind.paths[n] ?? norm(`data/texture/${pickName(kind.names[n], choice)}`), url = data.assets?.[path];
      if (!url) { instance.failed = true; report('missing-asset', path); return null; }
      return textureEntry(instance, url);
    }
    // RBL Renderer/Effects/StrEffect.js:278-296: a failed file moves on to the next fallback; only when they run out is the effect removed.
    function selectStr(instance, choice, from = 0) {
      const d = instance.d, names = [d.file, ...(d.fallback || [])];
      instance.choice = choice;
      for (let index = from; index < names.length; index++) {
        const raw = names[index], name = pickName(raw, choice), path = norm(`data/texture/effect/${name}.str`), url = data.assets?.[path];
        if (!url) continue;
        instance.candidate = index;
        instance.texturePath = norm(index ? raw.slice(0, raw.lastIndexOf('/') + 1) : d.texturePath);
        instance.json = acquire(instance, url, 'json');
        if (instance.json) readyStr(instance);
        return;
      }
      instance.failed = true; report('missing-str', instance.effectId);
    }
    const mapOf = held => held?.map?.name ?? held?.map; // A sight hold keeps one object per visit, the old path a name.
    // RBL Renderer/EffectManager.js:725-741: the sound is scheduled with the effect and knows nothing of its textures or lifetime. cellOf is the sound's source cell (S17) or a function of the sound's sight snapshot, read once by the output.
    // The validity function is made once per era (closes) and shared by every sound of it: a sound builds no closure of its own. The host's alive() says whether the eye is open and visible.
    let validEra = -1, validNow = null;
    function validity() { if (validEra !== closes) { const era = validEra = closes; validNow = () => alive() && enabled() && era === closes; } return validNow; }
    function sound(d, when, choice, cellOf) {
      const name = pickName(d.wav, choice);
      // RBL EffectManager.js:738 hands the name to Sound.play, which fails alone: the effect still draws.
      if (missingWavs.has(name)) return;
      // RBL EffectManager.js:735 keeps no uid and its free (:451-470) leaves Events alone, so a sound still waiting plays across a new map. Closing is this eye's own rule (ROBROWSER-MAP 4): closed means silent.
      playEffect(name, when, validity(), cellOf);
    }
    // until/persistent are RBL's Inst.endTick/persistent (EffectManager.js:266-267,286-298,716-721): a row's own duration still wins (:750-755), the instance's life fills the rest.
    // groundCell: a ground effect's [x, y]; without it the sound follows the entity.
    function place(effectId, entity, startTick, relatedToSelf, position, token, until, persistent, groundCell) {
      const bounded = Number.isFinite(until), expiry = bounded ? until : persistent ? Infinity : startTick + LIMIT.lifetime;
      if (!enabled() || !Number.isFinite(startTick) || expiry <= now()) return 0;
      const cellOf = groundCell ?? (view => soundCell(entity, view));
      const missing = missingByEffect.get(Number(effectId));
      if (missing) for (const path of missing) report('missing-asset', path);
      const definitions = data.effects?.[effectId];
      if (!Array.isArray(definitions)) { report('undefined-effect', effectId); return 0; }
      const origin = position === undefined ? project(entity, ZERO) : position;
      if (!point(origin)) return 0; // Never invent an origin for an unknown/despawned actor.
      let created = 0;
      for (let k = 0; k < definitions.length; k++) {
        const d = definitions[k];
        const typed = d.type === 'STR' || d.type === '3D' || d.type === 'CYLINDER' || d.type === '2D' || d.type === 'SPR';
        if (!typed && !d.wav) continue;
        // This API has one known actor position, not an invented secondary target (RBL's +/-5 fallback, Renderer/EffectManager.js:695-696).
        const secondary = !!(d.fromSrc || d.toSrc) && d.type !== '2D' && d.type !== 'SPR'; // Only ThreeDEffect.js:285,304 reads them: TwoDEffect and spamSprite draw at the owner.
        if (secondary && (typed || d.type === undefined)) report('secondary-position-required', effectId);
        const drawn = typed && !secondary;
        const count = Math.min(999, d.duplicate === -1 ? 999 : Math.max(1, num(d.duplicate, 1)));
        // RBL EffectManager.js:716-721: a row's repeat overrides the caller. A call with no token can never be stopped, so it never loops.
        const loops = !!token && !!(d.repeat ?? persistent);
        for (let n = 0; n < count; n++) {
          const choice = d.rand ? Math.round(range(d.rand)) : null;
          const start = startTick + num(d.timeBetweenDupli, 200) * n + num(d.delayStart);
          const hardEnd = bounded ? until : loops ? Infinity : startTick + LIMIT.lifetime;
          const duration = d.type !== 'STR' && d.duration > 0 ? (d.durationRand ? range(d.durationRand, true) : d.duration) : bounded ? until - start : LIMIT.lifetime;
          const end = Math.min(hardEnd, start + duration);
          // RBL EffectManager.js:725-742 plays the sound before the type switch at :791: a row this API cannot draw, or whose life is already over, still sounds.
          if (!drawn || start >= end || now() > (loops ? hardEnd : end)) {
            if (d.wav) sound(d, start - num(d.delayStart) + num(d.delayWav), choice, cellOf);
            continue;
          }
          if (active.length >= LIMIT.instances) evict();
          const instance = free.pop() ?? blankInstance();
          instance.failed = false; instance.effectId = effectId; instance.entity = entity; instance.soundAt = cellOf; instance.relatedToSelf = !!relatedToSelf; instance.start = start; instance.end = end;
          instance.hardEnd = hardEnd; instance.d = d; instance.held = origin.held; instance.order = sequence++; instance.dead = false;
          instance.token = token; instance.cycle = loops ? duration : 0; instance.duplicate = n; instance.attached = !!d.attachedEntity && entity !== null;
          try {
            if (d.wav) sound(d, startTick + num(d.timeBetweenDupli, 200) * n + num(d.delayWav), choice, cellOf);
            if (d.type === 'STR') selectStr(instance, choice); else if (d.type === 'CYLINDER') prepareCylinder(instance, choice); else if (d.type === 'SPR') { if (!sprites?.prepare(instance)) instance.failed = true; } else prepareSprite(instance, n, choice);
          } catch (error) { retire(instance); throw error; } // The pool and its references survive a broken cue.
          if (instance.failed) { retire(instance); continue; }
          active.push(instance); created++;
        }
      }
      return created;
    }
    function spawn(effectId, entity, startTick = now(), relatedToSelf = false, position, groundCell) {
      return place(effectId, entity, startTick, relatedToSelf, position, 0, undefined, false, groundCell);
    }
    // A token names one call's instances until they end. Tokens are never reused, so a stale one stops nothing.
    function hold(effectId, entity, startTick, relatedToSelf, position, until, persistent, groundCell) {
      const token = ++tokens;
      let count;
      // A later row that throws leaves its caller with no token: nothing could ever stop the rows already placed.
      try { count = place(effectId, entity, startTick, relatedToSelf, position, token, until, persistent, groundCell); } catch (error) { stop(token); throw error; }
      return { count, token: count ? token : null };
    }
    // RBL Renderer/EffectManager.js:366-367 clears persistent before removing. Here the instance goes at once, so the next frame draws nothing and its references are back.
    function stop(token) {
      if (!(token > 0)) return 0;
      if (updating) return stopInUpdate(token);
      let kept = 0;
      const total = active.length;
      for (let n = 0; n < total; n++) {
        const i = active[n];
        if (i.token === token) retire(i); else active[kept++] = i;
      }
      active.length = kept;
      return total - kept;
    }
    // A sound played from inside update can ask for a stop; the loop running over the list retires it, at the check right after the replay.
    function stopInUpdate(token) {
      let found = 0;
      for (let n = 0; n < active.length; n++) if (active[n].token === token && !active[n].failed && !active[n].dead) { active[n].failed = true; found++; }
      return found;
    }
    // Legacy onEntityVanish (Entity.js:352-353) -> EffectManager.remove(null, GID) (EffectManager.js:1712-1716): what the entity owns ends, begun or still ahead of its start (a packet row). Marked as stopInUpdate marks: the next update retires it before it draws.
    function forget(entity) { if (entity !== null && entity !== undefined) for (let n = 0; n < active.length; n++) if (active[n].entity === entity) active[n].failed = true; }
    // RBL Renderer/EffectManager.js:286-298: the next run is timed from the original schedule, not from the frame that noticed. Each run is RBL's re-spam (:322):
    // an unattached row starts where its owner is now (:687,:705), and the sound's file and the row's random values roll again (:728-732, Effects/Cylinder.js:144).
    function replay(instance, t) {
      const d = instance.d, gen = generation;
      instance.start += instance.cycle * Math.floor((t - instance.start) / instance.cycle);
      instance.end = Math.min(instance.hardEnd, instance.start + instance.cycle);
      const origin = project(instance.entity, ZERO);
      if (point(origin)) instance.held = origin.held; // An owner out of sight keeps the last place, as RBL's owner object keeps its position.
      const choice = d.rand ? Math.round(range(d.rand)) : null;
      // The effect outlives its sound here: one bad sound must not turn FX off for the session.
      if (d.wav) { try { sound(d, instance.start + num(d.delayWav), choice, instance.soundAt); } catch (error) { cueFailed(error); } }
      if (gen !== generation || d.type === 'STR') return; // A closed eye has nothing to prepare for; a STR keeps the file it loaded, its JSON is not fetched again inside a frame.
      instance.fileCount = 0; instance.uploaded = false;
      if (d.type === 'CYLINDER') prepareCylinder(instance, choice); else prepareSprite(instance, instance.duplicate, choice);
    }
    // EffectManager.js:1313-1376 spamSkillHit. The combat scene installs the row function (skillHitCues); this script cannot import it.
    // A basic hit never enters here: skl > 0 returns before the F11/F12 path below. null means the table is not loaded yet: do not remember.
    let skillHits = null;
    function setSkillHits(fn) { skillHits = typeof fn === 'function' ? fn : null; }
    function playSkillHit(cue, f) {
      if (typeof skillHits !== 'function') return;
      const rows = skillHits(f, cue.damage, cue.segment ?? 0);
      if (rows == null) return;
      if (cue.eventId === undefined || cue.eventId === null) return;
      if (!remember(events, cue.eventId, 2, cue.segment ?? 0, 0, 0)) return;
      const start = Number.isFinite(cue.t) ? cue.t : now(), related = f.s === selfId() || f.t === selfId();
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const actor = row.on === 'target' ? cue.entity : f.s;
        for (let n = 0; n < row.count; n++) spawn(row.effectId, actor, start, related);
      }
    }
    let skillPacket = null; // Entity.js:1714,1728,1733-1734 spamSkillBeforeHit/Damage/Release/spamSkill: a packet's own rows once, at its motion cue (Renderer.tick). Hit rows: playSkillHit.
    const inSight = id => point(project(id, ZERO));
    function setSkillPacket(fn) { skillPacket = typeof fn === 'function' ? fn : null; }
    function playSkillPacket(cue) {
      const packet = cue.facts, id = cue.eventId;
      if (!enabled() || !packet || !(packet.skl > 0) || skillPacket === null || id == null || !remember(events, id, 1, 0, 0, 0, true)) return;
      const list = skillPacket(packet, inSight, random);
      if (list == null || !remember(events, id, 1, 0, 0, 0)) return; // null: the table is not loaded yet, and the packet stays unremembered.
      const at = Number.isFinite(cue.t) ? cue.t : now(), mine = packet.s === selfId() || packet.t === selfId();
      for (const item of list) for (let k = 0; k < item.count; k++) spawn(item.effectId, item.actor, at + item.at + item.step * k, mine);
    }
    function onCue(cue) {
      const f = cue?.facts;
      if (cue?.kind === 'motion') playSkillPacket(cue);
      if (!enabled() || cue.kind !== 'hit' || !f) return;
      if (f.skl > 0) { if (cue.damage > 0) playSkillHit(cue, f); return; }
      // Damage.js:339-398 anchors a miss on the attacker (Entity.js:705); HIT2 is spammed before its zero-damage return (Damage.js:421), HIT1 only for damage > 0 (Entity.js:719-731).
      if ((cue.damage > 0 ? f.tk : cue.entity === f.s ? f.sk : f.tk) !== 'mob') return;
      const start = Number.isFinite(cue.t) ? cue.t : now(), related = f.s === selfId() || f.t === selfId();
      // Event ids come from combat-timeline; no wall-clock or packet-arrival approximation.
      if (cue.eventId === undefined || cue.eventId === null) return;
      // F11 and F12 of one hit share one world position, so they are one anchor.
      let origin;
      if (cue.damage > 0 && remember(events, cue.eventId, 0, 0, 0, 0)) spawn(0, cue.entity, start, related, origin = project(cue.entity, ZERO));
      if ((f.ty === 10 || f.ty === 13) && remember(hits, cue.eventId, 3, cue.segment, cue.hand, start)) {
        spawn(1, cue.entity, start, related, origin === undefined ? project(cue.entity, ZERO) : origin);
      }
    }
    function readyStr(instance) {
      if (instance.str || !instance.json || instance.json.state === 'pending') return;
      if (instance.json.state !== 'ready') {
        letGo(instance.json, now()); instance.json = null;
        selectStr(instance, instance.choice, instance.candidate + 1);
        return;
      }
      const binding = instance.json.value?.bindings?.find(item => norm(item.texturePath) === instance.texturePath);
      const str = binding?.str;
      if (!str || !Array.isArray(str.layers) || !(str.fps > 0) || !(str.maxKey >= 0) || !str.layers.every(layer => Array.isArray(layer?.texname) && Array.isArray(layer.animations))) {
        instance.failed = true; report('str-binding', instance.effectId); return;
      }
      if (str.layers.length > LIMIT.layers || str.layernum > LIMIT.layers) {
        instance.failed = true; report('layer-cap', instance.effectId); return;
      }
      const length = str.maxKey / str.fps * 1000;
      instance.str = str; instance.end = Math.min(instance.hardEnd, instance.start + length);
      if (instance.cycle) instance.cycle = length;
      instance.materials = str.layers.map(layer => layer.texname.map(name => texture(instance, name)));
      for (let l = 0; l < str.layers.length; l++) command(instance, l);
      instance.commandCount = str.layers.length;
    }
    // Preallocated per pooled instance (RBL Renderer/Effects/StrEffect.js:34-44, Renderer/SpriteRenderer.js:474-484 keep their scratch arrays).
    function command(owner, index) {
      const cmd = owner.commands[index] ??= { owner, quad: new Float32Array(8), color: new Float32Array(4), strUv: new Float32Array(8), uv: UV, src: 5, dst: 6, texture: null, visible: false,
        mesh: null, x: 0, y: 0, shape: null, turn: null, repeat: false, batch: null, count: 0, begin: -1, done: false };
      cmd.uv = UV; cmd.src = 5; cmd.dst = 6; cmd.texture = null; cmd.visible = false; cmd.mesh = null; cmd.count = 0;
      return cmd;
    }
    // Frames only take a reference on what the load callback already uploaded; no GL resource is created here.
    function attach(instance) {
      if (instance.uploaded) return true; // An effect's file list never grows after readyStr, and retained textures are never evicted.
      for (; instance.retained < instance.imageCount; instance.retained++) {
        const entry = instance.images[instance.retained];
        if (entry.state === 'failed') { instance.failed = true; return false; }
        if (entry.state !== 'ready') return false;
        const handle = gl.retain(entry.url);
        if (!handle) { instance.failed = true; return false; }
        entry.texture = handle; // A retained reference keeps this handle valid, so the entry is the one place frames read it.
      }
      instance.uploaded = !instance.failed;
      return instance.uploaded;
    }
    function quad(out, v) { // v: x, y, width, height, angle in work[0..4]
      const rad = v[4] * Math.PI / 180, c = Math.cos(rad), s = Math.sin(rad);
      for (let i = 0; i < 4; i++) {
        const dx = (i % 2 ? 0.5 : -0.5) * v[2], dy = (i > 1 ? 0.5 : -0.5) * v[3];
        out[i * 2] = v[0] + dx * c - dy * s; out[i * 2 + 1] = v[1] + dx * s + dy * c;
      }
    }
    function spriteFrame(instance, t) {
      const d = instance.d, s = instance.sprite, w = instance.work, p = w[15] = Math.max(0, Math.min(1, (t - instance.start) / (instance.end - instance.start)));
      mixInto(w, 0, s.posx, d.posxSmooth); mixInto(w, 1, s.posy, d.posySmooth); mixInto(w, 2, s.posz, d.poszSmooth);
      let x = w[0], y = w[1], z = w[2];
      const phase = (p * 350 * (Number.isFinite(d.nbOfRotation) ? d.nbOfRotation : 1) / 180 - s.rotateLate / 2) * Math.PI;
      if (d.rotatePosX > 0) x = d.rotatePosX * Math.cos(phase) * (d.rotationClockwise ? -1 : 1);
      if (d.rotatePosY > 0) y = d.rotatePosY * Math.sin(phase);
      if (d.retreat) {
        const back = Math.sin(p * Math.PI);
        mixInto(w, 0, s.posx, false); mixInto(w, 1, s.posy, false);
        x = w[0] - s.retreatX * back; y = w[1] - s.retreatY * back;
      }
      z += (Number.isFinite(d.arc) ? d.arc : 0) * Math.sin(p * Math.PI);
      const origin = anchorOf(instance);
      if (!origin || !inView(origin)) return;
      const posX = origin.x + cell * x, posY = origin.y - cell * (y + z);
      let alpha = s.alpha;
      if (d.fadeIn && p < 0.25) alpha *= p * 4;
      else if (d.fadeOut && p > 0.75) alpha *= (1 - p) * 4;
      else if (d.sparkling) alpha *= (Math.cos(p * 1100 * s.spark * Math.PI / 180) + 1) / 2;
      const twoD = d.type === '2D' ? globalThis.roOdinFxSprite : null, fade = twoD?.fade(d, t - instance.start, instance.end - instance.start) ?? -1, pulse = twoD?.pulse(d, s.pulse, t - instance.start) ?? 1; if (fade >= 0) alpha = s.alpha * fade; // TwoDEffect.js:22-36,42-48 (odin-fx-sprite.mjs): millisecond fades come before quarter fades; a size may pulse.
      const cmd = instance.commands[0];
      const angle = d.rotate ? s.angle + ((Number.isFinite(d.toAngle) ? d.toAngle : 0) - s.angle) * p : s.angle;
      // Renderer/SpriteRenderer.js:96-99 with xSize/ySize 5 (:646,:651): default => size/35 world units. Negative size is intentional.
      mixInto(w, 3, s.offsetx, d.offsetxSmooth); mixInto(w, 4, s.offsety, d.offsetySmooth); mixInto(w, 5, s.sizeX, d.sizeSmooth); mixInto(w, 6, s.sizeY, d.sizeSmooth);
      w[0] = posX + w[3] / 35 * cell; w[1] = posY + w[4] / 35 * cell; w[2] = w[5] / 35 * cell * pulse; w[3] = w[6] / 35 * cell * pulse; w[4] = angle;
      quad(cmd.quad, w);
      cmd.color[0] = d.red || 1; cmd.color[1] = d.green || 1; cmd.color[2] = d.blue || 1; cmd.color[3] = Math.max(0, Math.min(1, alpha));
      cmd.dst = SPRITE_BLEND[d.blendMode] ?? 6;
      const file = instance.files[Math.floor((t - instance.start) / Math.max(1, Number.isFinite(d.frameDelay) ? d.frameDelay : 10)) % instance.fileCount];
      cmd.texture = file ? file.texture : null; cmd.visible = !!cmd.texture;
    }
    // RBL Effects/Cylinder.js:210-306 size, fade and blend, :310-349 rotation and position; duration is this instance's own life. zIndex is not followed: the layer has no depth buffer.
    function cylinderFrame(instance, t) {
      const origin = anchorOf(instance);
      if (!origin || !inView(origin)) return;
      const d = instance.d, cmd = instance.commands[0], age = t - instance.start, span = instance.end - instance.start, p = age / span;
      const grow = span > 1000 ? Math.min(1, age / 1000) : p, swell = 1 - Math.abs(2 * p - 1), m = cmd.turn;
      let height = d.height, top = d.topSize, bottom = d.bottomSize;
      switch (d.animation) {
        case 1: height *= grow; break;
        case 2: top *= grow; break;
        case 3: height *= swell; top *= 1 - p; bottom *= 1 - p; break;
        case 4: top *= p; bottom *= p; break;
        case 5: height *= swell; break;
        default:
      }
      m.fill(0); m[0] = m[5] = m[10] = 1;
      if (d.rotate) turn(m, 2, 0, t / 4);
      turn(m, 1, 2, num(d.angleX));
      // A row that turns with its source has only the source's facing to add (:164-167, direction 0 here: the eye carries no facing).
      turn(m, 2, 0, num(d.angleY) + (d.rotateWithSource ? 180 : 0));
      turn(m, 0, 1, instance.sprite.angle);
      const posX = num(d.posX), posY = num(d.posY), posZ = num(d.posZ);
      let lift = posY + posZ;
      if (d.fixedPerspective) {
        turn(m, 1, 2, TILT);
        // RBL Effects/Cylinder.js:331-346: with no posZ there is no tilt to work out and `magic` stays posY.
        lift = posZ ? posZ * TILT_COS - posY * TILT_SIN + (posX || posY ? (posY + posZ) * TILT_SIN : 0) : posY;
      }
      cmd.x = origin.x + cell * posX; cmd.y = origin.y - cell * lift;
      cmd.shape[0] = bottom; cmd.shape[1] = top; cmd.shape[2] = height; cmd.shape[3] = cell;
      cmd.color[0] = num(d.red, 1); cmd.color[1] = num(d.green, 1); cmd.color[2] = num(d.blue, 1);
      cmd.color[3] = (d.alphaMax > 0 ? d.alphaMax : 1) * (d.fade ? Math.min(1, 4 * p, 4 * (1 - p)) : 1);
      cmd.dst = SPRITE_BLEND[d.blendMode] ?? 6; // The same table as RBL's Cylinder.init :389-403.
      cmd.repeat = d.repeatTextureX > 1;
      cmd.mesh = instance.mesh;
      cmd.texture = instance.files[0]?.texture ?? null; cmd.visible = !!cmd.texture;
    }
    // Renderer/Effects/StrEffect.js:156-164,178,201-217. A type-1 key is a per-frame DELTA at its paired source frame, not an endpoint.
    function strFrame(instance, t) {
      const str = instance.str, key = (t - instance.start) / 1000 * str.fps;
      const origin = anchorOf(instance);
      if (!origin || !inView(origin)) return;
      const unit = cell / 35;
      for (let l = 0; l < str.layers.length; l++) {
        const layer = str.layers[l], keys = layer.animations, cmd = instance.commands[l];
        let from = -1, to = -1, last = 0, source = 0;
        for (let k = 0; k < keys.length; k++) {
          const a = keys[k];
          if (a.frame <= key) { if (a.type === 0) from = k; if (a.type === 1) to = k; }
          last = Math.max(last, a.frame); if (a.type === 0) source = Math.max(source, a.frame);
        }
        if (from < 0 || (to < 0 && last < key)) continue;
        const a = keys[from], b = keys[to], delta = key - a.frame;
        const morph = to === from + 1 && b.frame === a.frame;
        if (!morph && b && source <= a.frame) continue;
        // Every value is a + by * weight; with no morph the weight is 0 and `by` is never meaningful.
        const by = morph ? b : a, weight = morph ? delta : 0;
        let aniframe = a.aniframe;
        if (morph) switch (b.anitype) {
          case 1: aniframe += b.aniframe * delta; break;
          case 2: aniframe = Math.min(aniframe + b.delay * delta, layer.texcnt - 1); break;
          case 3: aniframe = (aniframe + b.delay * delta) % layer.texcnt; break;
          case 4: aniframe = (aniframe - b.delay * delta) % layer.texcnt; break;
          default: aniframe = 0;
        }
        const material = instance.materials[l][aniframe | 0];
        if (!material) continue;
        cmd.texture = material.texture; if (!cmd.texture) continue;
        cmd.uv = cmd.strUv;
        const angle = -(a.angle + by.angle * weight) * Math.PI / 180, c = Math.cos(angle), s = Math.sin(angle);
        const posX = a.pos[0] + by.pos[0] * weight - 320, posY = a.pos[1] + by.pos[1] * weight - 320;
        // RBL strip order 0,1,3,2 (Renderer/Effects/StrEffect.js:497-504); xy stores all X then all Y. Rotate in Y-up, then map to screen Y-down.
        for (let j = 0; j < 4; j++) {
          const n = j === 2 ? 3 : j === 3 ? 2 : j, x = a.xy[n] + by.xy[n] * weight, y = -(a.xy[n + 4] + by.xy[n + 4] * weight);
          cmd.uv[j * 2] = a.uv[n * 2] + by.uv[n * 2] * weight; cmd.uv[j * 2 + 1] = a.uv[n * 2 + 1] + by.uv[n * 2 + 1] * weight;
          cmd.quad[j * 2] = origin.x + (x * c - y * s + posX) * unit;
          cmd.quad[j * 2 + 1] = origin.y - (x * s + y * c - posY) * unit +
            (instance.d.attachedEntity ? 0 : unit * 17.5);
        }
        for (let j = 0; j < 4; j++) cmd.color[j] = a.color[j] + by.color[j] * weight;
        cmd.src = a.srcalpha; cmd.dst = a.destalpha; cmd.visible = true;
      }
    }
    // The eye calls this outside any frame when it opens. Earlier than RBL, added here so a cue frame never builds GL state: RBL builds each effect class's GL state in render
    // (Renderer/EffectManager.js:508-511) and frees it when the class has no effect left (:592-596); this keeps it until the eye closes. Files load as at construction (Effects/StrEffect.js:278-296).
    function preload() {
      wanted = true; halted = false;
      if (destroyed || preloaded || !gl?.prepare()) return;
      preloaded = true;
      while (free.length < LIMIT.instances) free.push(blankInstance());
      for (const id of warmIds) for (const d of data.effects?.[id] ?? []) {
        if (d.type === 'STR') continue; // STR textures are named by its JSON, loaded on first use.
        for (const path of kindOf(d).paths) {
          const url = path && data.assets?.[path];
          if (url) cached(url, 'image');
        }
      }
    }
    // RBL Core/MemoryManager.js:126,144-149 (clean/cleanChunk). Eligibility is rechecked at removal, so anything used again since the sweep stays.
    function sweep(usedBefore) {
      const gen = generation;
      sweeping = true;
      requestIdle(function chunk(deadline) {
        if (gen !== generation) return; // clear() already released everything.
        const tick = now();
        for (const entry of cache.values()) if (entry.state === 'pending' && tick >= entry.deadline) timedOut(entry);
        let left = LIMIT.reclaim, done = true;
        const allow = () => left > 0 && deadline.timeRemaining() > 0 && !!left--;
        for (const entry of cache.values()) {
          if (entry.refs || entry.state === 'pending' || entry.lastUsed > usedBefore || entry.retryAfter > usedBefore) continue;
          if (!allow()) { done = false; break; }
          removeAsset(entry);
        }
        if (done) sweeping = false; else requestIdle(chunk);
      });
    }
    // RBL EffectManager.js:547, Effects/Cylinder.js:370, ThreeDEffect.js:891: an effect still draws at its end tick and goes on the first tick past it. Effects/StrEffect.js:390 ends a STR at its last key.
    function over(instance, t, end) { return instance.d.type === 'STR' ? t >= end : t > end; }
    function update(t, sceneWidth, sceneHeight) {
      if (!enabled() || !Number.isFinite(t) || lastTick === t) return;
      lastTick = t;
      if (lastSweep === null) lastSweep = t;
      else if (!sweeping && t - lastSweep >= LIMIT.sweep) { lastSweep = t; sweep(t - LIMIT.idle); }
      if (!active.length) { gl.wipe(); return; } // Idle: no array rebuilding, at most one final clear.
      width = Math.max(1, num(sceneWidth, 1)); height = Math.max(1, num(sceneHeight, 1));
      beforeCount = afterCount = 0; passMask = 0; began = false; frame++; anchorCount = 0;
      heldToken = heldBase = null;
      let kept = 0;
      const gen = generation, listed = active.length;
      updating = true;
      for (let n = 0; n < active.length; n++) {
        const i = active[n];
        if (i.failed || over(i, t, i.end)) {
          // RBL EffectManager.js:294,:301: a run only starts while repeatEnd is past its start; an effect at its very last tick has no next run.
          if (i.failed || !i.cycle || t >= i.hardEnd) { retire(i); continue; }
          replay(i, t);
          if (gen !== generation) return; // Its sound closed the eye: the list is already empty and the flag is down.
        }
        i.ready = false;
        for (let c = 0; c < i.commandCount; c++) i.commands[c].visible = false;
        if (t >= i.start && (i.d.type !== 'STR' || i.str) && attach(i)) {
          i.ready = true;
          if (i.str) strFrame(i, t); else if (i.d.type === 'CYLINDER') cylinderFrame(i, t); else if (i.d.type === 'SPR') { const o = anchorOf(i); if (sprites.frame(i, t, o && inView(o) ? o : null)) i.failed = true; } else spriteFrame(i, t);
          for (let c = 0; c < i.commandCount; c++) {
            if (!i.commands[c].visible) continue;
            if (i.d.renderBeforeEntities) before[beforeCount++] = i.commands[c]; else after[afterCount++] = i.commands[c];
          }
        }
        if (i.failed) { retire(i); continue; }
        active[kept++] = i;
      }
      const placed = active.length > listed;
      updating = false;
      active.length = kept;
      if (placed) while (active.length > LIMIT.instances) evict();
      if (!beforeCount && !afterCount) gl.wipe();
    }
    // Both passes land on the one layer in order: before-entities first, after-entities on top.
    function draw(beforeEntities) {
      if (!enabled()) return;
      const bit = beforeEntities ? 1 : 2, commands = beforeEntities ? before : after, count = beforeEntities ? beforeCount : afterCount;
      if (passMask & bit || !count) return;
      passMask |= bit;
      if (!began && !(began = gl.begin(width, height))) return;
      for (let n = 0; n < count; n++) if (!commands[n].owner.dead) gl.draw(commands[n]);
    }
    // free is RBL EffectManager.free (MapRenderer.js:238-240) for a new sight base: the same release, but a sound already waiting is RBL's Events (:735) and still plays. Closing is clear: closed means silent.
    function clear(keepSounds = false) { wanted = false; reset(keepSounds); gl?.shrink(); }
    // RBL Renderer/MapRenderer.js:240,288 -> EffectManager.js:451-470: a new map ends every effect, persistent or not. Files and GL programs stay (Core/MemoryManager.js keeps files across maps). RBL frees before any packet of the new map; the eye sees the change a frame late, so an effect already placed on the new map stays. Files are not the map's: RBL's idle clean (Core/MemoryManager.js:111-160) has no map hook, so a sweep in progress goes on.
    function leaveMap(map) {
      let kept = 0;
      for (let n = 0; n < active.length; n++) {
        const i = active[n];
        if (mapOf(i.held) === map) active[kept++] = i; else retire(i);
      }
      active.length = kept; beforeCount = afterCount = 0;
    }
    // One bad frame must not stop the eye or its numbers: FX stays off until the eye next opens or resumes, so a fault cannot repeat every frame.
    function fail(error) { report('frame-error', error?.message); halted = true; clear(); }
    // RBL Renderer/EffectManager.js has no try/catch to follow. One bad cue costs only that cue: the next hit plays as usual.
    function cueFailed(error) { report('frame-error', error?.message); }
    // Also the context-lost path: every handle is already gone and CPU copies reload fresh on restore (RBL Renderer/Renderer.js:190-197).
    function reset(keepSounds = false) {
      generation++; updating = false;
      if (!keepSounds) closes++;
      for (const i of active) release(i);
      active.length = before.length = after.length = free.length = 0;
      beforeCount = afterCount = anchorCount = anchorKeys.length = anchorPoints.length = 0;
      for (const entry of cache.values()) removeAsset(entry);
      events.clear(); hits.clear(); diagnostics.clear(); failures.clear(); lastTick = null; passMask = 0; began = false;
      lastSweep = null; sweeping = false; preloaded = false;
      gl?.clear();
    }
    return { onCue, setSkillHits, setSkillPacket, spawn, hold, stop, forget, leaveMap, busy: () => active.length > 0, era: () => generation, update, draw, clear: () => clear(), free: () => clear(true), fail, cueFailed, preload, get canvas() { return gl?.canvas ?? null; },
      destroy() { if (!destroyed) { clear(); destroyed = true; gl?.destroy(); } },
      stats() { return { enabled: enabled(), active: active.length, free: free.length, dropped, evicted: gl?.stats().evicted ?? 0, frame, generation, limits: { ...LIMIT },
        effects: active.map(i => ({ effectId: i.effectId, entity: i.entity, relatedToSelf: i.relatedToSelf,
          start: i.start, end: i.end, ready: i.ready })),
        assets: cache.size, failures: failures.size, pending: [...cache.values()].filter(e => e.state === 'pending').length,
        assetReferences: [...cache.values()].reduce((sum, e) => sum + e.refs, 0),
        dedupe: { events: events.size, hits: hits.size }, snapshot: { before: beforeCount, after: afterCount },
        gl: gl?.stats() ?? null }; } };
  }
  globalThis.roOdinFxEngine = Object.freeze({ create });
})();
