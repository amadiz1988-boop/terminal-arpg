// Small SPR/ACT writers for K6a tests: the byte layouts RBL Loaders/Sprite.js:47-171 and Loaders/Action.js:35-171 read.
// They exist so a machine without the private client files still compares real loaders on known bytes.
function writer() {
  const out = [];
  const put = (size, fn) => { const b = new DataView(new ArrayBuffer(size)); fn(b); out.push(new Uint8Array(b.buffer)); };
  return { u8: v => put(1, b => b.setUint8(0, v)), u16: v => put(2, b => b.setUint16(0, v, true)), i16: v => put(2, b => b.setInt16(0, v, true)),
    u32: v => put(4, b => b.setUint32(0, v, true)), i32: v => put(4, b => b.setInt32(0, v, true)), f32: v => put(4, b => b.setFloat32(0, v, true)),
    raw: bytes => out.push(Uint8Array.from(bytes)),
    done() { const all = new Uint8Array(out.reduce((n, b) => n + b.length, 0)); let at = 0; for (const b of out) { all.set(b, at); at += b.length; } return all; } };
}
// indexed: [{ width, height, pixels: index per pixel, rle?: the encoded bytes as written }]; rgba: [{ width, height, abgr: 4 bytes per pixel, bottom row first }].
// version 1.0 (no palette), 1.1 (no RGBA count), 2.0 (raw), 2.1 (RLE). count: { indexed, rgba } writes other counts than the lists (a lying header).
export function sprBytes({ version = 2.1, indexed = [], rgba = [], count = {}, palette = Array.from({ length: 256 }, (_, i) => [i, 255 - i, (i * 7) & 255, 0]) }) {
  const w = writer(), minor = Math.round((version % 1) * 10), major = Math.floor(version);
  w.raw([83, 80, minor, major]); w.u16(count.indexed ?? indexed.length); if (version > 1.1) w.u16(count.rgba ?? rgba.length);
  for (const frame of indexed) {
    w.u16(frame.width); w.u16(frame.height);
    if (version < 2.1) { w.raw(frame.pixels); continue; }
    if (frame.rle) { w.u16(frame.rle.length); w.raw(frame.rle); continue; }
    const rle = [];
    for (let i = 0; i < frame.pixels.length;) {
      if (frame.pixels[i]) { rle.push(frame.pixels[i++]); continue; }
      let run = 0;
      while (i < frame.pixels.length && !frame.pixels[i] && run < 255) { run++; i++; }
      rle.push(0, run);
    }
    w.u16(rle.length); w.raw(rle);
  }
  for (const frame of rgba) { w.i16(frame.width); w.i16(frame.height); w.raw(frame.abgr); }
  if (version > 1.0) w.raw(palette.flat());
  return w.done();
}
// actions: [{ animations: [[layer, ...], ...], delay }]; layer: { x, y, index, mirror, color: [r,g,b,a] 0-255, sx, sy, angle, type }.
// anchors / sounds: the counts written (anchors per animation, 2.3+; sounds 2.1+), with their bytes when the count is not negative and bytes is not false.
export function actBytes({ version = 2.4, actions, anchors = 1, sounds = 1, bytes = true, layerCount }) {
  const w = writer(), minor = Math.round((version % 1) * 10), major = Math.floor(version);
  w.raw([65, 67, minor, major]); w.u16(actions.length); w.raw(new Array(10).fill(0));
  for (const action of actions) {
    w.u32(action.animations.length);
    for (const layers of action.animations) {
      w.raw(new Array(32).fill(0)); w.u32(layerCount ?? layers.length);
      for (const l of layers) {
        w.i32(l.x); w.i32(l.y); w.i32(l.index); w.i32(l.mirror ? 1 : 0);
        if (version >= 2.0) {
          w.raw(l.color ?? [255, 255, 255, 255]); w.f32(l.sx ?? 1);
          if (version > 2.3) w.f32(l.sy ?? l.sx ?? 1);
          w.i32(l.angle ?? 0); w.i32(l.type ?? 0);
          if (version >= 2.5) { w.i32(0); w.i32(0); }
        }
      }
      if (version >= 2.0) w.i32(-1);
      if (version >= 2.3) { w.i32(anchors); if (bytes) for (let n = 0; n < anchors; n++) { w.i32(0); w.i32(3); w.i32(-4); w.i32(0); } }
    }
  }
  if (version >= 2.1) { w.i32(sounds); if (bytes) for (let n = 0; n < sounds; n++) w.raw(new Array(40).fill(65)); }
  if (version >= 2.2) for (const action of actions) w.f32((action.delay ?? 150) / 25);
  return w.done();
}
// A file with odd sizes, a run of clear pixels, mirrored / scaled / turned / tinted layers and an RGBA layer (type 1).
export function sampleSprite(seed = 1, { version = 2.1, act = 2.4, delays = [75, 100] } = {}) {
  const frame = (width, height, k) => ({ width, height, pixels: Array.from({ length: width * height }, (_, i) => (i * k + seed) % 5 === 0 ? 0 : (i * k + seed) % 251) });
  const indexed = [frame(5, 7, 3), frame(17, 9, 5), frame(32, 33, 7)];
  const rgba = [{ width: 6, height: 3, abgr: Array.from({ length: 72 }, (_, i) => (i % 4 === 0 ? (i % 8 ? 200 : 0) : (i * 13 + seed) & 255)) }];
  const layer = (index, extra = {}) => ({ x: 3 * index - 4, y: -5 * index + seed, index, mirror: false, color: [255, 200, 128, 230], sx: 1, sy: 1, angle: 0, type: 0, ...extra });
  const actions = [
    { delay: delays[0], animations: [[layer(0)], [layer(1, { mirror: true, angle: 30 }), layer(0, { sx: 1.5, sy: 0.5 })], [layer(2, { color: [10, 20, 30, 128] }), layer(-1), layer(-1, { type: 1 }), layer(0, { type: 1, angle: -45 })], [layer(7)]] },
    { delay: delays[1], animations: [[layer(1, { x: 0, y: 0 })]] },
  ];
  return { spr: sprBytes({ version, indexed, rgba }), act: actBytes({ version: act, actions }) };
}
