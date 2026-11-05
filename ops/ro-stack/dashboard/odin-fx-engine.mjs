// Classic defer entry: data -> gl -> engine -> eye. Reference: pinned RBL b6ee6af55cf9.
(() => {
  'use strict';
  // Eight single critical attacks occupy 96 instances. STR's measured maximum is 50 layers/38 textures.
  // textureBytes: RGBA bytes on the GPU. The whole S9 closure decodes to 27.1 MiB (415 PNG); the worst single STR is
  // 38 textures x 256 KiB = 9.5 MiB. 16 MiB holds that STR plus F11/F12 (50 KiB) and still forces eviction before a
  // long session can hold the whole closure on a phone; upstream has no such cap, it is added here for phone memory.
  // idle/sweep/reclaim: RBL Core/MemoryManager.js:27,37,144 (30 s unused, checked every 10 s, at most 5 per idle period).
  // warmFrames: the eye-open transition (DECISIONS 11/05 13:25); at most one upload per frame, the rest wait for first use.
  const LIMIT = Object.freeze({ instances: 96, textures: 64, layers: 64, lifetime: 5000, cache: 128, dedupe: 128,
    textureBytes: 16 * 1024 * 1024, idle: 30000, sweep: 10000, reclaim: 5, warmFrames: 33 });
  const ZERO = Object.freeze([0, 0, 0]), UP = Object.freeze([0, 0, 1]), AXIS_X = Object.freeze([1, 0, 0]), AXIS_Y = Object.freeze([0, 1, 0]);
  const UV = Object.freeze([0, 0, 1, 0, 0, 1, 1, 1]);
  // 2D/3D blendMode is NOT STR's D3DBLEND numbering (RBL TwoDEffect:679-693).
  const SPRITE_BLEND = [null, 1, 2, 3, 4, 9, 10, 5, 6, 7, 8, 14, 16, 17, 15, 11];
  const clamp = value => Math.max(0, Math.min(1, value));
  const num = (value, fallback = 0) => Number.isFinite(value) ? value : fallback;
  const norm = value => String(value || '').replaceAll('\\', '/').toLowerCase();
  const mix = (a, b, p, smooth) => a + (b - a) * (smooth ? Math.log10(1 + 9 * p) : p);
  const point = p => p && Number.isFinite(p.x) && Number.isFinite(p.y);

  function create(options = {}) {
    const { project = () => null, selfId = () => null, playEffect = () => {}, diagnose = () => {},
      random = Math.random, now = () => globalThis.performance?.now?.() ?? Date.now() } = options;
    const data = options.data ?? globalThis.roOdinFxData ?? { effects: {}, assets: {} };
    const active = [], cache = new Map(), events = new Map(), hits = new Map(), diagnostics = new Set(), anchors = new Map();
    const gl = globalThis.roOdinFxGl?.create({ makeCanvas: options.makeCanvas, diagnose: report, maxBytes: LIMIT.textureBytes });
    // F11/F12 are the only effects S14a triggers. Their files are named by the descriptors, not hand-listed here.
    const warmIds = options.preheat ?? [0, 1];
    // iOS Safari has no requestIdleCallback; a task of its own still keeps the cleanup out of the rAF callback.
    const requestIdle = options.requestIdle ?? globalThis.requestIdleCallback?.bind(globalThis) ??
      (run => setTimeout(() => run({ timeRemaining: () => 1 }), 0));
    const missingByEffect = new Map();
    for (const item of data.missing ?? []) for (const ref of item.refs) {
      const id = ref.split('/')[0];
      if (!missingByEffect.has(id)) missingByEffect.set(id, new Set());
      missingByEffect.get(id).add(item.path);
    }
    const before = [], after = [];
    let destroyed = false, generation = 0, dropped = 0, sequence = 0, frame = -1, width = 1, height = 1;
    let lastTick = null, passMask = 0, began = false, lastSweep = null, warmLeft = LIMIT.warmFrames, warmUrls = null, sweeping = false;
    const enabled = () => !destroyed && !!gl?.enabled;
    function report(code, detail) {
      const key = `${code}:${detail}`;
      if (diagnostics.has(key)) return;
      if (diagnostics.size === LIMIT.dedupe) diagnostics.delete(diagnostics.values().next().value);
      diagnostics.add(key); diagnose(code, detail);
    }
    function remember(map, key) {
      if (map.has(key)) return false;
      if (map.size === LIMIT.dedupe) map.delete(map.keys().next().value);
      map.set(key, true); return true;
    }
    const roll = (lo, hi, integer = false) => {
      const r = clamp(random());
      return integer ? Math.min(hi, Math.floor(lo + r * (hi - lo + 1))) : Number((lo + r * (hi - lo)).toFixed(3));
    };
    const range = (values, integer = false) => roll(values[0], values[1], integer);
    function projectAt(instance, offset) {
      // A held token denotes the initial world position, NOT cached screen coordinates. The host projects it
      // again as the camera moves. Attached effects intentionally omit it and follow the current entity.
      return project(instance.entity, offset, instance.d.attachedEntity ? undefined : instance.held);
    }
    // One projection per anchor per update. The eye's top-down projection is affine, so any offset is a sum of the axes.
    function anchorOf(instance) {
      const key = instance.d.attachedEntity ? instance.entity : instance.held ?? instance.entity;
      let anchor = anchors.get(key);
      if (anchor === undefined) {
        const origin = projectAt(instance, ZERO), x = projectAt(instance, AXIS_X), y = projectAt(instance, AXIS_Y), z = projectAt(instance, UP);
        anchor = point(origin) && point(x) && point(y) && point(z) ? { origin, x, y, z } : null;
        anchors.set(key, anchor);
      }
      return anchor;
    }
    function closeValue(value) { if (typeof value?.close === 'function') value.close(); }
    function removeAsset(entry) {
      cache.delete(entry.key); entry.cancelled = true; entry.controller?.abort(); entry.cancel?.();
      closeValue(entry.value); entry.value = null;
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
    function cached(url, kind) {
      const key = `${kind}:${url}`;
      let entry = cache.get(key);
      if (entry) return entry;
      if (cache.size >= LIMIT.cache) {
        const unused = [...cache.values()].find(item => !item.refs);
        if (!unused) { report('asset-cap', url); return null; }
        removeAsset(unused);
      }
      entry = { key, url, kind, refs: 0, state: 'pending', value: null, cancelled: false, lastUsed: now() };
      cache.set(key, entry);
      const gen = generation;
      // Loaders only publish CPU data. GL upload and ready selection happen exclusively in update().
      Promise.resolve().then(() => {
        if (entry.cancelled) throw new Error('FX cancelled');
        if (kind === 'image') return options.loadImage ? options.loadImage(url) : imageLoad(url, entry);
        if (options.loadJson) return options.loadJson(url);
        entry.controller = new AbortController();
        return globalThis.fetch(url, { signal: entry.controller.signal }).then(response => {
          if (!response.ok) throw new Error(`FX HTTP ${response.status}`);
          return response.json();
        });
      }).then(value => {
        if (destroyed || gen !== generation || entry.cancelled || cache.get(key) !== entry) { closeValue(value); return; }
        entry.value = value; entry.state = 'ready';
      }, () => {
        if (!entry.cancelled && gen === generation) { entry.state = 'failed'; report('asset-load', url); }
      });
      return entry;
    }
    function asset(instance, url, kind) {
      const key = `${kind}:${url}`;
      if (instance.assets.has(key)) return instance.assets.get(key);
      const entry = cached(url, kind);
      if (!entry) { instance.failed = true; return null; }
      entry.refs++; instance.assets.set(key, entry); return entry;
    }
    function texture(instance, name) {
      const url = data.assets?.[norm(name)];
      if (!url) { instance.failed = true; report('missing-asset', norm(name)); return null; }
      if (!instance.images.has(url)) {
        if (instance.images.size >= LIMIT.textures) { instance.failed = true; report('texture-cap', instance.effectId); return null; }
        const entry = asset(instance, url, 'image');
        if (entry) instance.images.set(url, entry);
      }
      return url;
    }
    function release(instance) {
      if (instance.dead) return;
      instance.dead = true; instance.ready = false;
      const tick = now();
      for (const url of instance.gpu.keys()) gl.release(url, tick);
      instance.gpu.clear();
      for (const entry of instance.assets.values()) {
        if (--entry.refs) continue;
        if (entry.state === 'pending') removeAsset(entry); else entry.lastUsed = tick;
      }
      instance.assets.clear(); instance.images.clear();
    }
    function evict() {
      let victim = -1;
      for (let i = 0; i < active.length; i++) {
        const a = active[i], b = active[victim];
        if (!b || (b.relatedToSelf && !a.relatedToSelf) || (a.relatedToSelf === b.relatedToSelf &&
          (a.start < b.start || (a.start === b.start && a.order < b.order)))) victim = i;
      }
      release(active[victim]); active.splice(victim, 1); dropped++;
    }
    // RBL ThreeDEffect:106-205 / TwoDEffect:59-192, sampled once per instance, never per draw pass.
    function axis(d, name, integer) {
      let a = num(d[`${name}Start`]), b = num(d[`${name}End`]);
      if (d[name]) a = b = d[name];
      if (d[`${name}Rand`]) a = b = roll(-d[`${name}Rand`], d[`${name}Rand`], integer);
      if (d[`${name}RandDiff`]) {
        a = roll(-d[`${name}RandDiff`], d[`${name}RandDiff`], integer);
        b = roll(-d[`${name}RandDiff`], d[`${name}RandDiff`], integer);
      }
      for (const end of ['Start', 'End']) if (d[`${name}${end}Rand`]) {
        const radius = d[`${name}${end}Rand`], middle = num(d[`${name}${end}RandMiddle`]);
        const value = roll(middle - radius, middle + radius, integer);
        if (end === 'Start') a = value; else b = value;
      }
      return [a, b];
    }
    function prepareSprite(instance, duplicate, pick) {
      const d = instance.d, is2D = d.type === '2D', s = {};
      for (const name of ['posx', 'posy', 'posz', 'offsetx', 'offsety']) s[name] = axis(d, name, is2D);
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
      if (d.angleRand) angle = range(d.angleRand, is2D);
      if (is2D && d.circlePattern) {
        const r = range(d.circleOuterSizeRand, true), rad = angle * Math.PI / 180;
        s.posx = [Math.sin(rad) * d.circleInnerSize, Math.sin(rad) * r];
        s.posy = [Math.cos(rad) * d.circleInnerSize, Math.cos(rad) * r];
      }
      if (d.sizeRandStartX) sx = range(d.sizeRandStartX, is2D);
      if (d.sizeRandStartY) sy = range(d.sizeRandStartY, is2D);
      if (d.sizeRandEndX) ex = range(d.sizeRandEndX, is2D);
      if (d.sizeRandEndY) ey = range(d.sizeRandEndY, is2D);
      s.sizeX = [sx, ex]; s.sizeY = [sy, ey]; s.angle = angle;
      s.alpha = clamp(clamp(num(d.alphaMax, 1)) + (is2D ? 0 : num(d.alphaMaxDelta) * duplicate));
      s.spark = d.sparkNumber > 0 ? d.sparkNumber : d.sparkNumberRand ? range(d.sparkNumberRand) : 1;
      s.rotateLate = num(d.rotateLate) + num(d.rotateLateDelta) * duplicate;
      instance.sprite = s;
      instance.commands = [command(instance)];
      instance.files = (d.fileList?.length ? d.fileList : [d.file]).map(name => texture(instance, `data/texture/${pick(name)}`));
    }
    function selectStr(instance, pick) {
      const d = instance.d;
      for (const [index, raw] of [d.file, ...(d.fallback || [])].entries()) {
        const name = pick(raw), path = norm(`data/texture/effect/${name}.str`), url = data.assets?.[path];
        if (!url) continue;
        instance.texturePath = norm(index ? raw.slice(0, raw.lastIndexOf('/') + 1) : d.texturePath);
        instance.json = asset(instance, url, 'json'); return;
      }
      instance.failed = true; report('missing-str', instance.effectId);
    }
    function spawn(effectId, entity, startTick = now(), relatedToSelf = false) {
      if (!enabled() || !Number.isFinite(startTick) || startTick + LIMIT.lifetime <= now()) return 0;
      const missing = missingByEffect.get(String(effectId));
      if (missing) {
        for (const path of missing) report('missing-asset', path);
        return 0;
      }
      const definitions = data.effects?.[effectId];
      if (!Array.isArray(definitions)) { report('undefined-effect', effectId); return 0; }
      const origin = project(entity, ZERO);
      if (!point(origin)) return 0; // Never invent an origin for an unknown/despawned actor.
      let created = 0;
      for (const d of definitions) {
        if (d.type !== 'STR' && d.type !== '3D' && !(String(effectId) === '1' && d.type === '2D')) continue;
        // This API has one known actor position, not an invented secondary target (RBL's +/-5 fallback).
        if (d.fromSrc || d.toSrc) { report('secondary-position-required', effectId); continue; }
        const count = Math.min(999, d.duplicate === -1 ? 999 : Math.max(1, num(d.duplicate, 1)));
        for (let n = 0; n < count; n++) {
          const start = startTick + num(d.timeBetweenDupli, 200) * n + num(d.delayStart);
          const hardEnd = startTick + LIMIT.lifetime;
          const duration = d.type !== 'STR' && d.duration > 0 ? d.duration : LIMIT.lifetime;
          const end = Math.min(hardEnd, start + duration);
          if (start >= end || now() >= end) continue;
          if (active.length >= LIMIT.instances) evict();
          const instance = { effectId, entity, relatedToSelf: !!relatedToSelf, start, end, hardEnd, d,
            held: origin.held, order: sequence++, ready: false, dead: false, failed: false,
            assets: new Map(), images: new Map(), gpu: new Map(), commands: [] };
          const choice = d.rand ? Math.round(range(d.rand)) : null;
          const pick = name => String(name).replaceAll('%d', String(choice));
          if (d.type === 'STR') selectStr(instance, pick); else prepareSprite(instance, n, pick);
          if (instance.failed) { release(instance); continue; }
          active.push(instance); created++;
          if (d.wav) {
            const gen = generation, when = startTick + num(d.timeBetweenDupli, 200) * n + num(d.delayWav);
            playEffect(pick(d.wav), when, () => enabled() && gen === generation && !instance.dead && now() < instance.end);
          }
        }
      }
      return created;
    }
    function onCue(cue) {
      const f = cue?.facts;
      if (!enabled() || cue.kind !== 'hit' || !f || f.skl > 0 || f.tk !== 'mob' || !(cue.damage > 0)) return;
      const start = Number.isFinite(cue.t) ? cue.t : now(), related = f.s === selfId() || f.t === selfId();
      // Event ids come from combat-timeline; no wall-clock or packet-arrival approximation.
      if (cue.eventId === undefined || cue.eventId === null) return;
      if (remember(events, cue.eventId)) spawn(0, cue.entity, start, related);
      if ((f.ty === 10 || f.ty === 13) && remember(hits, `${cue.eventId}|${cue.segment}|${cue.hand}|${start}`)) {
        spawn(1, cue.entity, start, related);
      }
    }
    function readyStr(instance) {
      if (instance.str || !instance.json || instance.json.state === 'pending') return;
      if (instance.json.state !== 'ready') { instance.failed = true; return; }
      const binding = instance.json.value?.bindings?.find(item => norm(item.texturePath) === instance.texturePath);
      const str = binding?.str;
      if (!str || !Array.isArray(str.layers) || !(str.fps > 0) || !(str.maxKey >= 0)) {
        instance.failed = true; report('str-binding', instance.effectId); return;
      }
      if (str.layers.length > LIMIT.layers || str.layernum > LIMIT.layers) {
        instance.failed = true; report('layer-cap', instance.effectId); return;
      }
      instance.str = str; instance.end = Math.min(instance.hardEnd, instance.start + str.maxKey / str.fps * 1000);
      instance.materials = str.layers.map(layer => layer.texname.map(name => texture(instance, name)));
      instance.commands = str.layers.map(() => ({ ...command(instance), uv: new Float32Array(8) }));
    }
    function command(owner) { return { owner, quad: new Float32Array(8), color: new Float32Array(4), uv: UV, src: 5, dst: 6, texture: null, visible: false }; }
    function upload(instance, t) {
      for (const [url, entry] of instance.images) {
        if (entry.state === 'failed') { instance.failed = true; return false; }
        if (entry.state !== 'ready') return false;
        if (!instance.gpu.has(url)) {
          const handle = gl.retain(url, entry.value, t);
          if (!handle) { instance.failed = true; return false; }
          instance.gpu.set(url, handle);
        }
      }
      return !instance.failed;
    }
    function quad(out, x, y, w, h, angle) {
      const rad = angle * Math.PI / 180, c = Math.cos(rad), s = Math.sin(rad);
      for (let i = 0; i < 4; i++) {
        const dx = (i % 2 ? 0.5 : -0.5) * w, dy = (i > 1 ? 0.5 : -0.5) * h;
        out[i * 2] = x + dx * c - dy * s; out[i * 2 + 1] = y + dx * s + dy * c;
      }
    }
    function spriteFrame(instance, t) {
      const d = instance.d, s = instance.sprite, p = clamp((t - instance.start) / (instance.end - instance.start));
      const value = name => mix(s[name][0], s[name][1], p, d[`${name}Smooth`]);
      let x = value('posx'), y = value('posy'), z = value('posz');
      const phase = (p * 350 * num(d.nbOfRotation, 1) / 180 - s.rotateLate / 2) * Math.PI;
      if (d.rotatePosX > 0) x = d.rotatePosX * Math.cos(phase) * (d.rotationClockwise ? -1 : 1);
      if (d.rotatePosY > 0) y = d.rotatePosY * Math.sin(phase);
      if (d.retreat) {
        const dx = s.posx[1] - s.posx[0], dy = s.posy[1] - s.posy[0], dist = Math.hypot(dx, dy);
        x = mix(...s.posx, p, false); y = mix(...s.posy, p, false);
        if (dist > 0.001) { x -= dx / dist * Math.sin(p * Math.PI) * d.retreat; y -= dy / dist * Math.sin(p * Math.PI) * d.retreat; }
      }
      z += num(d.arc) * Math.sin(p * Math.PI);
      const anchor = anchorOf(instance);
      if (!anchor) return;
      const { origin, x: ax, y: ay, z: up } = anchor;
      const posX = origin.x + (ax.x - origin.x) * x + (ay.x - origin.x) * y + (up.x - origin.x) * z;
      const posY = origin.y + (ax.y - origin.y) * x + (ay.y - origin.y) * y + (up.y - origin.y) * z;
      const unit = Math.hypot(up.x - origin.x, up.y - origin.y);
      if (!(unit > 0)) return;
      let alpha = s.alpha;
      if (d.fadeIn && p < 0.25) alpha *= p * 4;
      else if (d.fadeOut && p > 0.75) alpha *= (1 - p) * 4;
      else if (d.sparkling) alpha *= (Math.cos(p * 1100 * s.spark * Math.PI / 180) + 1) / 2;
      const cmd = instance.commands[0];
      const angle = d.rotate ? mix(s.angle, num(d.toAngle), p, false) : s.angle;
      // SpriteRenderer:86-93: default xSize/ySize=5 => size/35 world units. Negative size is intentional.
      quad(cmd.quad, posX + value('offsetx') / 35 * unit, posY + value('offsety') / 35 * unit,
        mix(...s.sizeX, p, d.sizeSmooth) / 35 * unit, mix(...s.sizeY, p, d.sizeSmooth) / 35 * unit, angle);
      cmd.color[0] = d.red || 1; cmd.color[1] = d.green || 1; cmd.color[2] = d.blue || 1; cmd.color[3] = clamp(alpha);
      cmd.dst = SPRITE_BLEND[d.blendMode] ?? 6;
      const index = Math.floor((t - instance.start) / Math.max(1, num(d.frameDelay, 10))) % instance.files.length;
      cmd.texture = instance.gpu.get(instance.files[index]); cmd.visible = !!cmd.texture;
    }
    // StrEffect:98-203. A type-1 key is a per-frame DELTA at its paired source frame, not an endpoint.
    function strFrame(instance, t) {
      const str = instance.str, key = (t - instance.start) / 1000 * str.fps;
      const anchor = anchorOf(instance);
      if (!anchor) return;
      const { origin, z: up } = anchor;
      const unit = Math.hypot(up.x - origin.x, up.y - origin.y) / 35;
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
        const v = (name, index) => (index === undefined ? a[name] : a[name][index]) +
          (morph ? (index === undefined ? b[name] : b[name][index]) * delta : 0);
        let aniframe = a.aniframe;
        if (morph) switch (b.anitype) {
          case 1: aniframe += b.aniframe * delta; break;
          case 2: aniframe = Math.min(aniframe + b.delay * delta, layer.texcnt - 1); break;
          case 3: aniframe = (aniframe + b.delay * delta) % layer.texcnt; break;
          case 4: aniframe = (aniframe - b.delay * delta) % layer.texcnt; break;
          default: aniframe = 0;
        }
        const url = instance.materials[l][aniframe | 0];
        if (!url) continue;
        cmd.texture = instance.gpu.get(url); if (!cmd.texture) continue;
        const angle = -v('angle') * Math.PI / 180, c = Math.cos(angle), s = Math.sin(angle);
        // RBL strip order 0,1,3,2; xy stores all X then all Y. Rotate in Y-up, then map to screen Y-down.
        for (let j = 0; j < 4; j++) {
          const n = j === 2 ? 3 : j === 3 ? 2 : j, x = v('xy', n), y = -v('xy', n + 4);
          cmd.uv[j * 2] = v('uv', n * 2); cmd.uv[j * 2 + 1] = v('uv', n * 2 + 1);
          cmd.quad[j * 2] = origin.x + (x * c - y * s + v('pos', 0) - 320) * unit;
          cmd.quad[j * 2 + 1] = origin.y - (x * s + y * c - (v('pos', 1) - 320)) * unit +
            (instance.d.attachedEntity ? 0 : unit * 17.5);
        }
        for (let j = 0; j < 4; j++) cmd.color[j] = v('color', j);
        cmd.src = a.srcalpha; cmd.dst = a.destalpha; cmd.visible = true;
      }
    }
    function warmNext(t) {
      if (!warmUrls) {
        warmUrls = [];
        for (const id of warmIds) for (const d of data.effects?.[id] ?? []) {
          if (d.type === 'STR') continue; // STR textures are named by its JSON, loaded on first use.
          for (const name of d.fileList?.length ? d.fileList : [d.file]) {
            const url = data.assets?.[norm(`data/texture/${name}`)];
            if (url && !warmUrls.includes(url)) { warmUrls.push(url); cached(url, 'image'); }
          }
        }
      }
      for (let n = 0; n < warmUrls.length; n++) {
        const entry = cache.get(`image:${warmUrls[n]}`);
        if (entry?.state === 'pending') continue;
        warmUrls.splice(n--, 1);
        if (entry?.state !== 'ready' || !gl.warm(entry.url, entry.value, t)) continue;
        entry.lastUsed = t;
        return;
      }
    }
    // RBL MemoryManager.clean:144-156. Eligibility is rechecked at removal, so anything used again since the sweep stays.
    function sweep(usedBefore) {
      const gen = generation;
      sweeping = true;
      requestIdle(function chunk(deadline) {
        if (gen !== generation) return; // clear() already released everything.
        let left = LIMIT.reclaim, done = true;
        const allow = () => left > 0 && deadline.timeRemaining() > 0 && !!left--;
        for (const entry of cache.values()) {
          if (entry.refs || entry.state === 'pending' || entry.lastUsed > usedBefore) continue;
          if (!allow()) { done = false; break; }
          removeAsset(entry);
        }
        if (!gl.collect(usedBefore, allow)) done = false;
        if (done) sweeping = false; else requestIdle(chunk);
      });
    }
    function update(t, sceneWidth, sceneHeight) {
      if (!enabled() || !Number.isFinite(t) || lastTick === t) return;
      lastTick = t;
      if (lastSweep === null) lastSweep = t;
      else if (!sweeping && t - lastSweep >= LIMIT.sweep) { lastSweep = t; sweep(t - LIMIT.idle); }
      if (warmLeft > 0) { warmLeft--; warmNext(t); }
      if (!active.length) { gl.wipe(); return; } // Idle: no array rebuilding, at most one final clear.
      width = Math.max(1, num(sceneWidth, 1)); height = Math.max(1, num(sceneHeight, 1));
      before.length = after.length = 0; passMask = 0; began = false; frame++; anchors.clear();
      for (let n = 0; n < active.length;) {
        const i = active[n];
        if (i.d.type === 'STR' && t < i.end) readyStr(i);
        if (i.failed || t >= i.end) { release(i); active.splice(n, 1); continue; }
        i.ready = false;
        for (const cmd of i.commands) cmd.visible = false;
        if (t >= i.start && (i.d.type !== 'STR' || i.str) && upload(i, t)) {
          i.ready = true;
          if (i.str) strFrame(i, t); else spriteFrame(i, t);
          const pass = i.d.renderBeforeEntities ? before : after;
          for (const cmd of i.commands) if (cmd.visible) pass.push(cmd);
        }
        if (i.failed) { release(i); active.splice(n, 1); } else n++;
      }
      if (!gl.enabled) { clear(); return; }
      if (!before.length && !after.length) gl.wipe();
    }
    // Both passes land on the one layer in order: before-entities first, after-entities on top.
    function draw(beforeEntities) {
      if (!enabled()) return;
      const bit = beforeEntities ? 1 : 2, commands = beforeEntities ? before : after;
      if (passMask & bit || !commands.length) return;
      passMask |= bit;
      if (!began && !(began = gl.begin(width, height))) return;
      for (const cmd of commands) if (!cmd.owner.dead) gl.draw(cmd);
    }
    function clear() {
      generation++;
      for (const i of active) release(i);
      active.length = before.length = after.length = 0;
      for (const entry of cache.values()) removeAsset(entry);
      events.clear(); hits.clear(); diagnostics.clear(); anchors.clear(); lastTick = null; passMask = 0; began = false;
      lastSweep = null; sweeping = false; warmLeft = LIMIT.warmFrames; warmUrls = null;
      gl?.clear();
    }
    return { onCue, spawn, update, draw, clear, get canvas() { return gl?.canvas ?? null; },
      destroy() { if (!destroyed) { clear(); destroyed = true; gl?.destroy(); } },
      stats() { return { enabled: enabled(), active: active.length, dropped, evicted: gl?.stats().evicted ?? 0, frame, generation, limits: { ...LIMIT },
        effects: active.map(i => ({ effectId: i.effectId, entity: i.entity, relatedToSelf: i.relatedToSelf,
          start: i.start, end: i.end, ready: i.ready })),
        assets: cache.size, pending: [...cache.values()].filter(e => e.state === 'pending').length,
        assetReferences: [...cache.values()].reduce((sum, e) => sum + e.refs, 0),
        dedupe: { events: events.size, hits: hits.size }, snapshot: { before: before.length, after: after.length },
        gl: gl?.stats() ?? null }; } };
  }
  globalThis.roOdinFxEngine = Object.freeze({ create });
})();
