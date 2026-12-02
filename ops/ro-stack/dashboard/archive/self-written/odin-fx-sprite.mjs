// Classic defer entry: data -> gl -> sprite -> engine -> eye. SPR effect rows: RBL Renderer/EffectManager.js:791-793 'SPR' -> spamSprite (:184-229),
// which hands the row to Renderer/Entity/EntityAttachments.js. Line numbers are the local roBrowserLegacy checkout 00018f7.
(() => {
  'use strict';
  // RBL has no layer ceiling. 64 is the ACT layer cap the appearance loader already enforces (appearance-raw-binary.mjs inspectRawAct); the closure's largest frame has 23.
  // A file past it is refused at load, never cut while drawing. 2048 frames is that loader's SPR cap; 4096 px is the atlas edge every WebGL2 device must support.
  const LIMIT = Object.freeze({ layers: 64, frames: 2048, actions: 1024, animations: 4096, atlas: 4096 });
  const FLOATS = 8, CORNERS = 6, BATCH = LIMIT.layers * CORNERS * FLOATS;
  // RBL EntityAttachments.js:82-83 'data/sprite/\xc0\xcc\xc6\xd1\xc6\xae/' is CP949 for the folder the asset record keys as Unicode.
  const FOLDER = 'data/sprite/이팩트/';
  const paths = new WeakMap();

  function reader(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let pos = 0;
    const take = n => { if (!(n >= 0) || pos + n > bytes.length) throw new Error('FX sprite truncated'); const at = pos; pos += n; return at; };
    return { get pos() { return pos; }, skip: n => { take(n); }, u8: () => view.getUint8(take(1)), u16: () => view.getUint16(take(2), true),
      i16: () => view.getInt16(take(2), true), u32: () => view.getUint32(take(4), true), i32: () => view.getInt32(take(4), true),
      f32: () => view.getFloat32(take(4), true), bytes: n => bytes.subarray(take(n), pos) };
  }
  const bytesOf = value => value instanceof Uint8Array ? value : new Uint8Array(value);
  // RBL Loaders/Sprite.js:47-171: version is minor / 10 + major; RLE (2.1+) writes a run of zeros, '0 0' being two of them.
  function readSpr(bytes) {
    const r = reader(bytes);
    if (r.u8() !== 83 || r.u8() !== 80) throw new Error('FX sprite SPR header');
    const version = r.u8() / 10 + r.u8(), indexed = r.u16(), rgba = version > 1.1 ? r.u16() : 0, frames = [];
    if (indexed + rgba > LIMIT.frames) throw new Error('FX sprite frame count');
    for (let i = 0; i < indexed; i++) {
      const width = r.u16(), height = r.u16(), size = width * height;
      if (version < 2.1) { frames.push({ indexed: true, width, height, data: r.bytes(size) }); continue; }
      const data = new Uint8Array(size), end = r.u16() + r.pos;
      for (let index = 0; r.pos < end;) {
        const c = r.u8();
        data[index++] = c;
        if (c) continue;
        const count = r.u8();
        if (!count) data[index++] = count; else for (let j = 1; j < count; j++) data[index++] = c;
      }
      frames.push({ indexed: true, width, height, data });
    }
    for (let i = 0; i < rgba; i++) { const width = r.i16(), height = r.i16(); frames.push({ indexed: false, width, height, data: r.bytes(width * height * 4) }); }
    return { frames, indexed, palette: version > 1.0 ? bytes.subarray(bytes.length - 1024) : null };
  }
  // RBL Loaders/Action.js:35-171 (delay default 150 at :88, 'delay * 25' at :60; scale Y is scale X up to 2.3 at :134).
  function readAct(bytes) {
    const r = reader(bytes);
    if (r.u8() !== 65 || r.u8() !== 67) throw new Error('FX sprite ACT header');
    const version = r.u8() / 10 + r.u8(), count = r.u16(), actions = [];
    if (count > LIMIT.actions) throw new Error('FX sprite action count');
    r.skip(10);
    for (let a = 0; a < count; a++) {
      const total = r.u32(), animations = [];
      if (total > LIMIT.animations) throw new Error('FX sprite animation count');
      for (let n = 0; n < total; n++) {
        r.skip(32);
        const many = r.u32(), layers = [];
        if (many > LIMIT.layers) throw new Error('FX sprite layer count');
        for (let l = 0; l < many; l++) {
          const layer = { x: r.i32(), y: r.i32(), index: r.i32(), mirror: r.i32(), r: 1, g: 1, b: 1, a: 1, sx: 1, sy: 1, angle: 0, type: 0 };
          if (version >= 2.0) {
            layer.r = r.u8() / 255; layer.g = r.u8() / 255; layer.b = r.u8() / 255; layer.a = r.u8() / 255;
            layer.sx = r.f32(); layer.sy = version <= 2.3 ? layer.sx : r.f32(); layer.angle = r.i32(); layer.type = r.i32();
            if (version >= 2.5) r.skip(8);
          }
          layers.push(layer);
        }
        if (version >= 2.0) r.skip(4);
        if (version >= 2.3) { const anchors = r.i32(); if (anchors < 0 || anchors > LIMIT.layers) throw new Error('FX sprite anchors'); r.skip(anchors * 16); }
        animations.push(layers);
      }
      actions.push({ animations, delay: 150 });
    }
    if (version >= 2.1) {
      const sounds = r.i32();
      if (sounds < 0 || sounds > LIMIT.actions) throw new Error('FX sprite sounds');
      r.skip(sounds * 40);
      if (version >= 2.2) for (const action of actions) action.delay = r.f32() * 25;
    }
    return actions;
  }
  // RBL Core/FileManager.js:442-449 to_rgba -> Loaders/Sprite.js:212-321 switchToRGBA (index 0 clear, every other index opaque, :196) and :507-758 compile
  // (each frame centred in its power-of-two box). Not in RBL: the frames are packed into one atlas, as Renderer/SpriteAtlas.js packs sprite files, so one
  // effect is one draw (Renderer/SpriteBatch.js). A 1 px clear gutter keeps LINEAR sampling inside a frame, where RBL's own texture clamps to its edge.
  function pack(spr) {
    const boxes = spr.frames.map(f => ({ w: f.width > 0 ? 2 ** Math.ceil(Math.log2(f.width)) : 0, h: f.height > 0 ? 2 ** Math.ceil(Math.log2(f.height)) : 0 }));
    let width = 256;
    while (boxes.some(box => box.w + 2 > width)) width *= 2;
    for (;;) {
      let x = 0, y = 0, shelf = 0;
      for (const box of boxes) {
        if (x + box.w + 2 > width) { x = 0; y += shelf; shelf = 0; }
        box.x = x + 1; box.y = y + 1; x += box.w + 2; shelf = Math.max(shelf, box.h + 2);
      }
      const height = Math.max(1, y + shelf);
      if (height <= width || width >= LIMIT.atlas) {
        if (width > LIMIT.atlas || height > LIMIT.atlas) throw new Error('FX sprite atlas size');
        return { width, height, boxes };
      }
      width *= 2;
    }
  }
  function decode(sprBytes, actBytes) {
    const spr = readSpr(bytesOf(sprBytes)), actions = readAct(bytesOf(actBytes));
    if (!actions.length) throw new Error('FX sprite has no action');
    const { width, height, boxes } = pack(spr), rgba = new Uint8Array(width * height * 4), pal = spr.palette;
    if (spr.indexed && !pal) throw new Error('FX sprite palette');
    const frames = spr.frames.map((f, i) => {
      const box = boxes[i], left = box.x + Math.floor((box.w - f.width) / 2), top = box.y + Math.floor((box.h - f.height) / 2);
      for (let y = 0; y < f.height; y++) for (let x = 0; x < f.width; x++) {
        const out = ((top + y) * width + left + x) * 4;
        if (f.indexed) {
          const c = f.data[y * f.width + x];
          if (c) { rgba[out] = pal[c * 4]; rgba[out + 1] = pal[c * 4 + 1]; rgba[out + 2] = pal[c * 4 + 2]; rgba[out + 3] = 255; }
        } else {
          const at = ((f.height - y - 1) * f.width + x) * 4, a = f.data[at];
          if (a) { rgba[out] = f.data[at + 3]; rgba[out + 1] = f.data[at + 2]; rgba[out + 2] = f.data[at + 1]; rgba[out + 3] = a; }
        }
      }
      return { w: box.w, h: box.h, u0: box.x / width, v0: box.y / height, u1: (box.x + box.w) / width, v1: (box.y + box.h) / height };
    });
    // old_rgba_index (Loaders/Sprite.js:756): an ACT layer of type 1 names an RGBA frame counted after the indexed ones.
    return { width, height, rgba, frames, rgbaBase: spr.indexed, actions };
  }
  const fetchBytes = url => globalThis.fetch(url).then(response => {
    if (!response.ok) throw new Error(`FX HTTP ${response.status}`);
    return response.arrayBuffer();
  });
  // Both files load once per SPR (RBL EntityAttachments.js:111-119 waits for the .spr, Client.loadFile caches both), outside any frame.
  function load(sprUrl, actUrl, loadBinary = fetchBytes) {
    return Promise.all([loadBinary(sprUrl), loadBinary(actUrl)]).then(([spr, act]) => decode(spr, act));
  }
  // The pair of record keys a row reads, worked out once per row so a spawn builds no string.
  function pathsOf(d) {
    let found = paths.get(d);
    if (!found) paths.set(d, found = { spr: `${FOLDER}${d.file}.spr`.toLowerCase(), act: `${FOLDER}${d.file}.act`.toLowerCase() });
    return found;
  }
  // RBL Renderer/Effects/TwoDEffect.js:22-36 twoDAlpha: the factor its millisecond fades (:68-69) give at age ms of a span, or -1 when neither applies
  // (its quarter fades, :29-32, are the engine's own fadeIn/fadeOut, shared with 3D rows). :35 clamps the result, so a fade past its span is 0, not -1.
  function fade(d, age, span) {
    if (d.fadeInMs > 0 && age < d.fadeInMs) return age / d.fadeInMs;
    if (d.fadeOutStartMs >= 0 && age > d.fadeOutStartMs) return Math.max(0, (span - age) / Math.max(span - d.fadeOutStartMs, 1));
    return -1;
  }
  // TwoDEffect.js:42-48 twoDPulse; phase is the instance's roll in 0..359 (:438).
  function pulse(d, phase, age) {
    const by = d.sizePulse;
    return by ? 1 + by.amount * Math.sin((phase + age / (1000 / 60) * by.degPerTick) * Math.PI / 180) : 1;
  }
  // RBL Renderer/Entity/EntityAttachments.js:239-352 renderAttachment for a spamSprite attachment. Returns true when the attachment is gone
  // before this draw (:324-325); an attachment that ends on this draw (:335-337) draws, and the next call returns true.
  // spamSprite always passes a 'frame' key, so :55 turns direction off and the action is the row's frame (:307-309). repeat is :214.
  // origin is the owner's screen anchor, or null when the frame runs out of view (the animation still advances, as RBL's clock does).
  function draw(instance, t, origin, cell, repeat) {
    const d = instance.d, cmd = instance.commands[0], entry = instance.files[0], spr = entry?.value;
    cmd.visible = false; cmd.count = 0;
    if (cmd.done || !spr) return true;
    if (cmd.begin < 0) cmd.begin = t; // :114 startTick is when the file is ready, not the packet's tick.
    if (cmd.begin > t) return false; // :241 a clock before the start draws nothing yet and keeps the attachment.
    const action = spr.actions[(d.frame || 0) % spr.actions.length], animations = action.animations;
    if (!animations.length) return true;
    const elapsed = Math.max(0, t - cmd.begin), step = Math.floor(elapsed / Math.max(1, d.delayFrame || action.delay || 100));
    let animation;
    if (repeat) {
      if (d.duration > 0 && elapsed >= d.duration) return true;
      animation = step % animations.length;
    } else {
      animation = Math.min(step, animations.length - 1);
      if (animation === animations.length - 1 && !d.stopAtEnd) cmd.done = true;
    }
    if (!origin) return false;
    // :62-70,:299-305: xOffset/yOffset, else a head row sits 100 px up. ACT y grows down the screen, as the eye's does.
    const offset = d.xOffset || d.yOffset, px = offset ? (d.xOffset | 0) : 0, py = offset ? (d.yOffset | 0) : d.head ? -100 : 0;
    const layers = animations[animation], unit = cell / 35, out = cmd.batch;
    let n = 0;
    for (let l = 0; l < layers.length; l++) {
      const layer = layers[l];
      if (layer.index < 0) continue; // EntityRender.js:1068-1070
      const box = spr.frames[layer.index + (layer.type === 1 ? spr.rgbaBase : 0)]; // :1077-1092
      if (!box) continue;
      // :1094-1124: box size times scale, negative when mirrored; SpriteRenderer.js:84-99 (rotateZ(-angle), size / 175 * xSize 5) with its .vs:57-58 offset.
      const w = (layer.mirror ? -box.w : box.w) * layer.sx * unit, h = box.h * layer.sy * unit;
      const x = origin.x + (layer.x + px) * unit, y = origin.y + (layer.y + py) * unit;
      const rad = layer.angle * Math.PI / 180, c = Math.cos(rad), s = Math.sin(rad);
      for (let k = 0; k < CORNERS; k++) {
        const corner = k < 3 ? k : k - 2, dx = (corner % 2 ? 0.5 : -0.5) * w, dy = (corner > 1 ? 0.5 : -0.5) * h, at = (n * CORNERS + k) * FLOATS;
        out[at] = x + dx * c - dy * s; out[at + 1] = y + dx * s + dy * c;
        out[at + 2] = corner % 2 ? box.u1 : box.u0; out[at + 3] = corner > 1 ? box.v1 : box.v0;
        out[at + 4] = layer.r; out[at + 5] = layer.g; out[at + 6] = layer.b; out[at + 7] = layer.a;
      }
      n++;
    }
    cmd.count = n; cmd.texture = entry.texture; cmd.src = 5; cmd.dst = 6; cmd.visible = n > 0 && !!cmd.texture;
    return false;
  }
  // The engine's side of a SPR row. host: the engine's own data, report, command, textureEntry, gl, active list, clock and cell size; nothing here
  // owns a texture or an instance. acts: an atlas URL (the .spr) to its .act URL, filled where a row is placed.
  function attach({ data, report, command, textureEntry, gl, active, now, cell, loadBinary }) {
    const acts = new Map();
    return {
      owns: url => acts.has(url),
      load: url => load(url, acts.get(url), loadBinary),
      // RBL Renderer/EffectManager.js:184-229 spamSprite: drawn from when it is added (it never reads Inst.startTick) until its animation ends; on its owner
      // a row that is not stackable replaces the last one with its uid (EntityAttachments.js:49-51; uid = effect id and duplicate, EffectManager.js:206-207).
      prepare(instance) {
        const d = instance.d, where = pathsOf(d), spr = data.assets?.[where.spr], act = data.assets?.[where.act], cmd = command(instance, 0);
        instance.commandCount = 1; instance.start = now(); instance.end = instance.hardEnd; cmd.begin = -1; cmd.done = false;
        if (!spr || !act) { report('missing-asset', spr ? where.act : where.spr); return false; }
        if (!gl?.batch(BATCH)) return false;
        if (instance.attached && !d.stackable) for (let n = 0; n < active.length; n++) {
          const other = active[n];
          if (other.entity === instance.entity && other.effectId === instance.effectId && other.duplicate === instance.duplicate && other.d.type === 'SPR') other.failed = true;
        }
        cmd.batch ??= new Float32Array(BATCH); acts.set(spr, act);
        instance.files[instance.fileCount++] = textureEntry(instance, spr);
        return true; // a texture cap hit inside textureEntry marks the instance failed itself
      },
      // A row repeats when it says so or its caller holds it persistent (EntityAttachments.js:214 repeat: effect.repeat || Inst.persistent).
      frame: (instance, t, origin) => draw(instance, t, origin, cell, !!instance.d.repeat || instance.cycle > 0),
    };
  }
  globalThis.roOdinFxSprite = Object.freeze({ LIMIT, FLOATS, CORNERS, BATCH, decode, load, paths: pathsOf, fade, pulse, draw, attach });
})();
