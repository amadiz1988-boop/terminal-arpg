// Original STR fixtures for the hat-effect player tests (no client files): each case is written both as a Gravity STR file
// (what roBrowser's Loaders/Str.js reads) and as the W0 RFX1 meta (file values, delay +Infinity as null).
const f = Math.fround;

/** One key row in RFX1 field order; floats are rounded to float32 so the STR bytes and the JSON hold the same value. */
// Source keys (type 0) default to a 32 px white square at (320,320); delta keys (type 1) default to no change.
export function key({ frame, type = 0, pos = type ? [0, 0] : [320, 320], uv = type ? Array(8).fill(0) : [0, 0, 1, 0, 0, 1, 1, 1],
  xy = type ? Array(8).fill(0) : [-16, 16, -16, 16, -16, -16, 16, 16], aniframe = 0, anitype = 0, delay = 0, angle = 0,
  color = type ? [0, 0, 0, 0] : [255, 255, 255, 255], src = 5, dst = 6, mtpreset = 0 }) {
  return [frame, type, ...pos.map(f), ...uv.map(f), ...xy.map(f), f(aniframe), anitype, f(delay), f(angle), ...color.map(f), src, dst, mtpreset];
}

export function strBytes({ fps, maxKey, textures, layers }) {
  const parts = [];
  const head = Buffer.alloc(36);
  head.write('STRM', 0, 'latin1'); head.writeUInt32LE(0x94, 4); head.writeUInt32LE(fps, 8); head.writeUInt32LE(maxKey >>> 0, 12);
  head.writeUInt32LE(layers.length, 16);
  parts.push(head);
  for (const layer of layers) {
    const names = Buffer.alloc(4 + layer.t.length * 128);
    names.writeInt32LE(layer.t.length, 0);
    layer.t.forEach((t, i) => names.write(textures[t], 4 + i * 128, 'latin1'));
    parts.push(names);
    const keys = Buffer.alloc(4 + layer.k.length * 124);
    keys.writeInt32LE(layer.k.length, 0);
    layer.k.forEach((row, n) => {
      let o = 4 + n * 124;
      row.forEach((v, i) => {
        const int = i === 0 ? 'i32' : [1, 21, 28, 29, 30].includes(i) ? 'u32' : 'f32';
        if (int === 'i32') keys.writeInt32LE(v, o); else if (int === 'u32') keys.writeUInt32LE(v, o); else keys.writeFloatLE(v ?? Infinity, o);
        o += 4;
      });
    });
    parts.push(keys);
  }
  return Buffer.concat(parts);
}

export function rfxMeta({ fps, maxKey, textures, layers }) {
  const lastKey = Math.max(0, ...layers.flatMap(l => l.k.map(r => r[0])));
  return { v: 1, fps, maxKey, lastKey, textures, layers: layers.map(l => ({ t: l.t, k: l.k.map(r => r.map((v, i) => (i === 22 && v === Infinity ? null : v))) })) };
}

const square = (half, dx = 0, dy = 0) => [-half + dx, half + dx, -half + dx, half + dx, -half + dy, -half + dy, half + dy, half + dy];

/** Cases for the structural comparison: every branch of calculateAnimation, the clock and the attachment layout. */
export function structureCases() {
  const textures = ['a.bmp', 'b.bmp', 'c.tga', 'd.bmp', 'e.bmp'];
  const morph = {
    name: 'morph-anitypes', fps: 24, maxKey: 48, textures, xOffset: 3, yOffset: -2, xSize: 7, ySize: 5,
    layers: [
      { t: [0, 1, 2, 3], k: [ // repeat (3) then stop at end (2)
        key({ frame: 0, pos: [300, 330], xy: square(32), color: [255, 200, 120, 255], src: 5, dst: 7, angle: 10 }),
        key({ frame: 0, type: 1, pos: [1.5, -0.75], xy: [-0.5, 0.5, -0.25, 0.25, -0.5, -0.5, 0.75, 0.75], aniframe: 0.5, anitype: 3, delay: 0.37, angle: 12.8, color: [-2, 1, 3, -4] }),
        key({ frame: 20, pos: [330, 300], xy: square(24, 4, -3), aniframe: 1, color: [200, 255, 255, 230], src: 5, dst: 6 }),
        key({ frame: 20, type: 1, pos: [-1, 0.5], aniframe: 0.25, anitype: 2, delay: 0.3, angle: -6.4, color: [1, -1, 0, -2] }),
        key({ frame: 34, pos: [320, 320], xy: square(20), aniframe: 2.75, src: 5, dst: 7 }),
      ] },
      { t: [1, 2, 3], k: [ // reverse (4), normal (1) and the default branch
        key({ frame: 2, pos: [310, 340], xy: [-20, 30, -12, 18, -25, -15, 22, 28], aniframe: 2, src: 5, dst: 6, angle: -40 }),
        key({ frame: 2, type: 1, pos: [0.6, 0.2], xy: [0.1, -0.2, 0.3, 0.05, 0, 0.2, -0.1, 0.15], anitype: 4, delay: 0.35, angle: 3.2, color: [0, -3, -5, -1] }),
        key({ frame: 16, pos: [325, 318], xy: square(18), aniframe: 0.5, src: 5, dst: 6 }),
        key({ frame: 16, type: 1, aniframe: 0.11, anitype: 1, delay: 0.5 }),
        key({ frame: 28, pos: [315, 322], xy: square(14), aniframe: 1, src: 5, dst: 7 }),
        key({ frame: 28, type: 1, pos: [0.25, 0.25], aniframe: 0.2, anitype: 7, delay: 0.4 }),
        key({ frame: 40, pos: [318, 321], xy: square(10), aniframe: 2, src: 5, dst: 6 }),
      ] },
      { t: [], k: [key({ frame: 0 })] }, // no texture: skipped
      { t: [4], k: [ // starts late; delta not adjacent to its source -> static frames
        key({ frame: 10, pos: [340, 280], xy: square(12), src: 5, dst: 7 }),
        key({ frame: 12, type: 1, pos: [3, 3] }),
        key({ frame: 22, pos: [300, 300], xy: square(9), src: 5, dst: 6 }),
      ] },
      { t: [0, 1], k: [ // a source with a later delta of the same frame but not adjacent
        key({ frame: 4, xy: square(8), aniframe: 1 }),
        key({ frame: 6, xy: square(6) }),
        key({ frame: 4, type: 1, pos: [1, 1] }),
      ] },
      { t: [2, 3], k: [ // +Infinity delay (client delta keys) with repeat/stop -> NaN/Infinity frames
        key({ frame: 0, xy: square(10), src: 5, dst: 7 }),
        key({ frame: 0, type: 1, anitype: 3, delay: Infinity, pos: [0.5, 0] }),
        key({ frame: 24, xy: square(11) }),
        key({ frame: 24, type: 1, anitype: 2, delay: Infinity }),
      ] },
    ],
  };
  const blank = {
    name: 'blank-reset', fps: 60, maxKey: 90, textures, xOffset: 0, yOffset: 5, xSize: 5, ySize: 5,
    layers: [
      { t: [0, 1], k: [key({ frame: 0, xy: square(16), src: 5, dst: 7 }), key({ frame: 0, type: 1, pos: [2, -1], aniframe: 0.05, anitype: 1 }), key({ frame: 30, xy: square(12) })] },
      { t: [2], k: [key({ frame: 5, xy: square(20), src: 5, dst: 6 }), key({ frame: 5, type: 1, pos: [-1, 1], color: [0, 0, 0, -3] }), key({ frame: 40, xy: square(20), color: [255, 255, 255, 0] })] },
    ],
  };
  const unlooped = { ...blank, name: 'maxkey-zero', maxKey: 0 };
  const corrupt = { ...blank, name: 'maxkey-corrupt', maxKey: 0x6d617246 }; // 'Fram' read as u32, like toto.str
  const shortLoop = { ...morph, name: 'maxkey-short', fps: 60, maxKey: 17 };
  const blends = {
    name: 'blend-table', fps: 30, maxKey: 15, textures, xOffset: -4, yOffset: 1, xSize: 4, ySize: 6,
    layers: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15].map((src, i) => ({
      t: [i % 5], k: [key({ frame: 0, pos: [320 + i, 320 - i], xy: square(4 + i), src, dst: 16 - src }), key({ frame: 0, type: 1, pos: [0.3, 0.1], angle: 1.5 })],
    })),
  };
  return [morph, blank, unlooped, corrupt, shortLoop, blends];
}

/**
 * Sample ticks: key index 0 .. 2 x loop length, every 1/60 s. Loop length = maxKey, or one past the last key when maxKey is 0
 * or corrupt-large (roBrowser never loops those).
 */
export function sampleTicks(spec, startTick) {
  const lastKey = Math.max(...spec.layers.flatMap(l => l.k.map(r => r[0])));
  const span = spec.maxKey > 0 && spec.maxKey <= 100000 ? spec.maxKey : lastKey + 1;
  const count = Math.ceil((2 * span / spec.fps) * 60);
  return Array.from({ length: count + 1 }, (_, n) => startTick + (n * 1000) / 60);
}
