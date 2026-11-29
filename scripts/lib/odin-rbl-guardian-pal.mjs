// G8L-211 gap 20: the custom body palette of a guardian, made the way the 11/02 roster preview made it
// (ghost-island-research runs/2026-11-02-paperdoll/roster/render.py custom_pal, with recolor.py ramps/coverage): the clothes' colour groups of
// the job's own original palettes are re-tinted to the guardian's three colours, keeping the light and shade. A derived palette, not a new sprite.
// The sprite and action files are read with Legacy's own layouts (vendor/rbl/Loaders/Sprite.js load, Action.js load/readLayers).

const u16 = (b, o) => b.readUInt16LE(o);

// SPR: { palette: Buffer(1024, RGBA), frames: [{ width, height, data }] } (indexed frames only; the RGBA frames follow them).
export function readSpr(bytes) {
  if (bytes.toString('latin1', 0, 2) !== 'SP') throw new Error('not a SPR');
  const version = bytes[2] / 10 + bytes[3];
  const indexed = u16(bytes, 4);
  let at = 6;
  if (version > 1.1) at += 2; // rgba count
  const frames = [];
  for (let i = 0; i < indexed; i++) {
    const width = u16(bytes, at), height = u16(bytes, at + 2);
    at += 4;
    const data = Buffer.alloc(width * height);
    if (version < 2.1) {
      bytes.copy(data, 0, at, at + data.length);
      at += data.length;
    } else {
      const end = u16(bytes, at) + at + 2;
      at += 2;
      let index = 0;
      while (at < end) {
        const c = bytes[at++];
        data[index++] = c;
        if (c) continue;
        const count = bytes[at++];
        if (!count) data[index++] = 0;
        else for (let j = 1; j < count; ++j) data[index++] = 0;
      }
    }
    frames.push({ width, height, data });
  }
  if (!(version > 1.0)) throw new Error('SPR without a palette');
  return { palette: bytes.subarray(bytes.length - 1024), frames };
}

// ACT: the layers of the first action's first motion (stand, facing the camera), as render.py's layers(part, action 0, frame 0).
export function readFirstLayers(bytes) {
  if (bytes.toString('latin1', 0, 2) !== 'AC') throw new Error('not an ACT');
  const version = bytes[2] / 10 + bytes[3];
  const actions = u16(bytes, 4);
  if (!actions) throw new Error('ACT without actions');
  let at = 6 + 10;
  const motions = bytes.readUInt32LE(at);
  if (!motions) throw new Error('ACT without motions');
  at += 4 + 32;
  const count = bytes.readUInt32LE(at);
  at += 4;
  const layers = [];
  for (let i = 0; i < count; i++) {
    const layer = { index: bytes.readInt32LE(at + 8), scale: [1, 1], type: 0 };
    at += 16;
    if (version >= 2.0) {
      at += 4;
      layer.scale[0] = bytes.readFloatLE(at);
      at += 4;
      layer.scale[1] = layer.scale[0];
      if (version > 2.3) { layer.scale[1] = bytes.readFloatLE(at); at += 4; }
      at += 4; // angle
      layer.type = bytes.readInt32LE(at);
      at += 4;
      if (version >= 2.5) at += 8;
    }
    layers.push(layer);
  }
  return layers;
}

const hex = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
const lum = c => (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255;
const clampByte = v => Math.min(255, Math.trunc(v));

// render.py shade(t, l): the target colour t at the light l, keeping t's own light as the middle.
function shade(t, l) {
  const lt = Math.max(lum(t), 0.05);
  if (l <= lt) { const k = l / lt; return t.map(v => Math.trunc(v * k)); }
  const k = (l - lt) / (1 - lt + 1e-6);
  return t.map(v => clampByte(v + (255 - v) * k));
}

// Python colorsys.rgb_to_hsv.
function rgbToHsv(r, g, b) {
  const maxc = Math.max(r, g, b), minc = Math.min(r, g, b), v = maxc;
  if (minc === maxc) return [0, 0, v];
  const s = (maxc - minc) / maxc, d = maxc - minc;
  const rc = (maxc - r) / d, gc = (maxc - g) / d, bc = (maxc - b) / d;
  let h = r === maxc ? bc - gc : g === maxc ? 2 + rc - bc : 4 + gc - rc;
  h = (h / 6) % 1;
  return [h < 0 ? h + 1 : h, s, v];
}

// recolor.py ramps(job): the palette indices that differ between the job's own palettes, as runs inside one 8-entry row.
function ramps(pals) {
  const varying = [];
  for (let i = 1; i < 256; i++) if (new Set(pals.map(p => p.readUIntBE(i * 4, 3))).size > 1) varying.push(i);
  const groups = [];
  let current = [];
  for (const i of varying) {
    const last = current[current.length - 1];
    if (current.length && (i !== last + 1 || Math.trunc(i / 8) !== Math.trunc(last / 8))) { groups.push(current); current = []; }
    current.push(i);
  }
  if (current.length) groups.push(current);
  return groups;
}

// recolor.py coverage(job, groups): how many pixels of the stand frame use each group (by the first palette index of a colour, as recolor does).
function coverage(spr, layers, groups) {
  const embedded = i => spr.palette.readUIntBE(i * 4, 3);
  const first = new Map();
  for (let i = 1; i < 256; i++) if (!first.has(embedded(i))) first.set(embedded(i), i);
  const counts = new Map();
  for (const layer of layers) {
    if (layer.index < 0) continue;
    if (layer.type !== 0) throw new Error('a body layer that is not indexed');
    if (layer.scale[0] !== 1 || layer.scale[1] !== 1) throw new Error('a scaled body layer');
    const frame = spr.frames[layer.index];
    if (!frame) continue;
    for (const px of frame.data) {
      if (!px) continue;
      const i = first.get(embedded(px));
      counts.set(i, (counts.get(i) ?? 0) + 1);
    }
  }
  return groups.map(group => group.reduce((sum, i) => sum + (counts.get(i) ?? 0), 0));
}

// render.py custom_pal(job, colors): `pals` are the job's original palette files (Buffers of 1024), `colors` the "#rrggbb" main, second and accent.
// Returns the 1024-byte palette: the sprite's own with the clothes groups tinted.
export function guardianPalette({ spr, layers, pals, colors }) {
  const groups = ramps(pals);
  const cov = coverage(spr, layers, groups);
  const out = Buffer.from(spr.palette);
  const emb = i => [spr.palette[i * 4], spr.palette[i * 4 + 1], spr.palette[i * 4 + 2]];
  const targets = colors.map(hex);
  const classes = new Map();
  const keyOf = group => {
    const [r, g, b] = [0, 1, 2].map(j => group.reduce((sum, i) => sum + emb(i)[j], 0) / group.length / 255);
    const [h, s, v] = rgbToHsv(r, g, b);
    return s < 0.18 ? `n${v > 0.55 ? 1 : 0}` : `h${Math.trunc(h * 12 + 0.5) % 12}`;
  };
  groups.forEach((group, k) => { if (cov[k]) { const key = keyOf(group); (classes.get(key) ?? classes.set(key, []).get(key)).push(k); } });
  const order = [...classes.keys()].sort((a, b) => classes.get(b).reduce((s, k) => s + cov[k], 0) - classes.get(a).reduce((s, k) => s + cov[k], 0));
  order.forEach((key, rank) => {
    const target = targets[rank] ?? targets[0];
    for (const k of classes.get(key)) {
      const group = groups[k], lights = group.map(i => lum(emb(i)));
      const mean = lights.reduce((a, b) => a + b, 0) / lights.length || 0.5;
      group.forEach((i, n) => {
        const rgb = shade(target, Math.min(1, lights[n] / mean * lum(target)));
        out[i * 4] = rgb[0]; out[i * 4 + 1] = rgb[1]; out[i * 4 + 2] = rgb[2];
      });
    }
  });
  return out;
}
