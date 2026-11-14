import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';

export const RUNTIME_ROOT = 'public/ro/client/ground';
// User directive 2026-11-04: borrow original same-series terrain, never invent it.
// Pinned Native GAT sizes: dic_dun03=240x240, dic_dun02=240x240, dic_dun01=400x256.
export const aliasMap = Object.freeze({ dic_dun03: 'dic_dun02' });
export function resolveGroundSource(map, hasGround, dimensions) {
  if (hasGround(map)) return map;
  const source = aliasMap[map];
  if (!source || !hasGround(source)) return null;
  const targetSize = dimensions[map], sourceSize = dimensions[source];
  if (!targetSize || !sourceSize || targetSize.width !== sourceSize.width || targetSize.height !== sourceSize.height)
    throw Error(`Borrowed ground dimensions differ: ${map} <- ${source}`);
  return source;
}
export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
export const jsonBytes = (value) => Buffer.from(`${JSON.stringify(value)}\n`);
const requireValid = (condition, message) => { if (!condition) throw Error(message); };
// Preserve CP949 bytes for MANIFEST lookup; Unicode decoding is only for diagnostics.
export function assetKey(bytes) {
  return Buffer.from(bytes).map((v) => v === 47 ? 92 : v >= 65 && v <= 90 ? v + 32 : v).toString('hex');
}
const decoder = new TextDecoder('euc-kr', { fatal: true });
// Whether Legacy takes a texture's magenta out when it loads it, by the name the GND gives (the MANIFEST key, data\texture\ and all).
// Core/FileManager.js:388 trims the name and :391-395 takes the extension as the text after /.[^.]+$/'s first character, lowercased (the key is
// lowercase already: assetKey lowers A-Z, and lowering a byte of 128 or more never makes a letter of an extension); :406-413 hands a jpg, jpeg,
// bmp, gif or png over as a blob, which Utils/Texture.js:55-75 draws to a canvas and runs removeMagenta on (:156-176); a tga (:428-430) or any
// other name (:477-479) stays an ArrayBuffer, read by Targa (:41-52) with every pixel kept.
const MAGENTA_EXTENSIONS = new Set(['jpg', 'jpeg', 'bmp', 'gif', 'png']);
export function legacyRemovesMagenta(key) {
  const name = Buffer.from(key, 'hex').toString('latin1').trim();
  return MAGENTA_EXTENSIONS.has(name.match(/.[^.]+$/)[0].slice(1));
}

// RBL b6ee6af55cf9 Loaders/Ground.js:36-53,89-135,173-213. No atlas transform.
export function parseGround(bytes) {
  requireValid(bytes.length >= 26 && bytes.length <= 64 * 2 ** 20, 'GND size invalid');
  requireValid(bytes.toString('ascii', 0, 4) === 'GRGN', 'GND signature invalid');
  requireValid(bytes[4] === 1 && bytes[5] === 7, 'Unsupported GND version (expected 1.7)');
  let offset = 6;
  function take(size) {
    requireValid(Number.isSafeInteger(size) && size >= 0 && offset + size <= bytes.length, 'Truncated GND');
    const start = offset; offset += size; return start;
  }
  const uint = () => bytes.readUInt32LE(take(4));
  const width = uint(), height = uint();
  requireValid(width > 0 && height > 0 && width <= 1024 && height <= 1024, 'GND dimensions invalid');
  const zoom = bytes.readFloatLE(take(4));
  requireValid(Number.isFinite(zoom) && zoom > 0, 'GND zoom invalid');
  const textureCount = uint(), nameLength = uint();
  requireValid(textureCount > 0 && textureCount <= 65536 && nameLength > 0 && nameLength <= 1024, 'GND texture table invalid');
  const textures = [], textureKeys = [];
  for (let index = 0; index < textureCount; index += 1) {
    const name = bytes.subarray(take(nameLength), offset);
    const end = name.indexOf(0);
    const raw = name.subarray(0, end < 0 ? name.length : end);
    const text = decoder.decode(raw).replaceAll('\\', '/');
    requireValid(text && !text.startsWith('/') && !text.includes(':') && text.split('/').every((p) => p && p !== '.' && p !== '..'), 'GND texture path invalid');
    textures.push(text);
    textureKeys.push(assetKey(Buffer.concat([Buffer.from('data\\texture\\'), raw])));
  }
  const lightCount = uint(), lightX = uint(), lightY = uint(), lightSize = uint();
  requireValid(lightX > 0 && lightY > 0 && lightSize > 0, 'GND lightmap dimensions invalid');
  take(lightCount * lightX * lightY * lightSize * 4);
  const tileCount = uint();
  requireValid(tileCount <= 1000000, 'GND tile count invalid');
  const tileStart = take(tileCount * 40), tiles = [];
  for (let index = 0; index < tileCount; index += 1) {
    const p = tileStart + index * 40;
    const uv = Array.from({ length: 8 }, (_, i) => bytes.readFloatLE(p + i * 4));
    requireValid(uv.every(Number.isFinite), 'GND UV must be finite');
    tiles.push([bytes.readUInt16LE(p + 32), ...uv]);
  }
  const start = take(width * height * 28), surfaces = [];
  for (let index = 0; index < width * height; index += 1) {
    const up = bytes.readInt32LE(start + index * 28 + 16);
    requireValid(up < tileCount, 'GND top tile index invalid');
    if (up >= 0) requireValid(tiles[up][0] < textureCount, 'GND top texture index invalid');
    surfaces.push(up < 0 ? -1 : up);
  }
  requireValid(offset === bytes.length, 'GND trailing bytes');
  return { width, height, textures, textureKeys, tiles, surfaces };
}

export const LIGHT_CELL = 8, LIGHT_BYTES = 16 * 2 ** 20;
// The top surfaces' light, in RBL 00018f7's own pixel layouts and nothing else (no heights, no walls):
//  shadow  Loaders/Ground.js:289-326 createShadowmapData, byte for byte: 8x8 intensity per surface, 255 where there is no top.
//  glow    the same placing for the lightmap colour of :244-251 (createLightmapImage reads it per_cell after the intensity).
//  color   :263-284 createTilesColorImage, byte for byte: one RGBA per surface from the tile's B, G, R, A; zero where there is no top.
// bytes are the GND that parseGround accepted as ground: the sections are where :93-94, :123-135 and :146 put them.
export function bakeGroundLight(bytes, ground) {
  const { width, height, surfaces } = ground, cell = LIGHT_CELL, per = cell * cell;
  const header = 26 + bytes.readUInt32LE(18) * bytes.readUInt32LE(22), count = bytes.readUInt32LE(header), start = header + 16;
  requireValid(bytes.readUInt32LE(header + 4) === cell && bytes.readUInt32LE(header + 8) === cell && bytes.readUInt32LE(header + 12) === 1, 'GND lightmap cell must be 8x8x1');
  // What the page accepts (odin-ground.js LIMITS.lightBytes): a map past it would pack and then never draw.
  requireValid(width * height * per * 4 <= LIGHT_BYTES, 'GND light exceeds 16MiB');
  const tileStart = start + count * per * 4 + 4;
  const side = width * cell, shadow = Buffer.alloc(side * height * cell, 255);
  const glow = Buffer.alloc(shadow.length * 3), color = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const up = surfaces[x + y * width];
    if (up < 0) continue;
    // :184-185: the tile's lightmap index, then its colour stored B, G, R, A.
    const tile = tileStart + up * 40, light = bytes.readUInt16LE(tile + 34);
    requireValid(light < count, 'GND top lightmap index invalid');
    const from = start + light * per * 4;
    color.set([bytes[tile + 38], bytes[tile + 37], bytes[tile + 36], bytes[tile + 39]], (x + y * width) * 4);
    for (let j = 0; j < cell; j += 1) for (let i = 0; i < cell; i += 1) {
      const to = x * cell + i + (y * cell + j) * side, at = from + per + (i + j * cell) * 3;
      shadow[to] = bytes[from + i + j * cell];
      glow[to * 3] = bytes[at]; glow[to * 3 + 1] = bytes[at + 1]; glow[to * 3 + 2] = bytes[at + 2];
    }
  }
  return { width: side, height: height * cell, shadow, glow, color };
}

// MapRenderer.js:489-503 onWorldComplete: rotateY(longitude) then rotateX(latitude) of an identity, (0, 1, 0) through it, negated.
// Vendors/gl-matrix.js:3121-3197 on an identity leaves only these products; every step is kept in a Float32Array there, so each is rounded here.
export function lightDirection({ longitude, latitude }) {
  const f = Math.fround, y = (longitude * Math.PI) / 180, x = (latitude * Math.PI) / 180;
  return [-f(f(Math.sin(y)) * Math.sin(x)), -f(Math.cos(x)), -f(f(Math.cos(y)) * Math.sin(x))];
}
// Utils/gl-matrix.js:67-122 vec4.calcNormal, as written: the normals of triangles a b c and c d a, summed and normalized.
function calcNormal(a, b, c, d, out, at) {
  let x = 0, y = 0, z = 0;
  for (const [p, q, r] of [[c, b, a], [a, d, c]]) {
    const x1 = p[0] - q[0], y1 = p[1] - q[1], z1 = p[2] - q[2], x2 = r[0] - q[0], y2 = r[1] - q[1], z2 = r[2] - q[2];
    const x3 = y1 * z2 - z1 * y2, y3 = z1 * x2 - x1 * z2, z3 = x1 * y2 - y1 * x2, dist = x3 * x3 + y3 * y3 + z3 * z3;
    if (dist > 0) { const len = 1 / Math.sqrt(dist); x += x3 * len; y += y3 * len; z += z3 * len; }
  }
  const dist = x * x + y * y + z * z;
  if (dist > 0) { const len = 1 / Math.sqrt(dist); out[at] = x * len; out[at + 1] = y * len; out[at + 2] = z * len; }
}
// Ground.vs:28-29's light weight max(normal . direction, 0) at every corner of the GND grid, (width+1) x (height+1), south row first, from Legacy's own normals:
//  Loaders/Ground.js:350-373 a face normal per top surface from its four heights (:209 read / 5; a Float32 vec3, so rounded), zero where there is no top;
//  :375-413 a corner's normal is the normalized sum of the four surfaces around it found by flat index, as Legacy does: x-1 on the west edge is the
//  previous row's last surface, x+1 on the east edge the next row's first, and an index outside the grid adds nothing (`|| empty_vec`).
// The four corners of a surface (Up Left, Up Right, Bottom Right, Bottom Left of :385-411) are the corners (x,y), (x+1,y), (x+1,y+1), (x,y+1).
// Packed as the difference from the flat floor's weight max(cos(latitude), 0), the one the page used for the whole map, in steps of 1/32767
// around 32768: a flat corner is exactly 32768, so a flat map lights exactly as before (normal (0,-1,0), dot = Float32 cos(latitude)).
export const WEIGHT_STEP = 32767, WEIGHT_ZERO = 32768;
export function bakeGroundWeight(bytes, ground, rsw) {
  const { width, height, surfaces } = ground, f = Math.fround, count = width * height;
  const header = 26 + bytes.readUInt32LE(18) * bytes.readUInt32LE(22), lightmaps = bytes.readUInt32LE(header);
  const tiles = header + 16 + lightmaps * bytes.readUInt32LE(header + 4) * bytes.readUInt32LE(header + 8) * bytes.readUInt32LE(header + 12) * 4;
  const start = tiles + 4 + bytes.readUInt32LE(tiles) * 40, normals = new Float32Array(count * 3);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    if (surfaces[x + y * width] < 0) continue;
    const at = start + (x + y * width) * 28, h = [0, 1, 2, 3].map((k) => f(bytes.readFloatLE(at + k * 4) / 5));
    // Legacy would carry a NaN or an infinity into its normals; no client ground has one (281 maps), and a pack refuses it.
    requireValid(h.every(Number.isFinite), 'GND top heights must be finite');
    calcNormal([x * 2, h[0], y * 2], [(x + 1) * 2, h[1], y * 2], [(x + 1) * 2, h[3], (y + 1) * 2], [x * 2, h[2], (y + 1) * 2], normals, (x + y * width) * 3);
  }
  const direction = lightDirection(rsw), flat = Math.max(Math.cos(rsw.latitude * Math.PI / 180), 0);
  const side = width + 1, codes = new Uint16Array(side * (height + 1));
  for (let cy = 0; cy <= height; cy += 1) for (let cx = 0; cx <= width; cx += 1) {
    let x = 0, y = 0, z = 0;
    // :386-389 order: this surface, west, south-west, south (of the surface whose Up Left corner this is).
    for (const i of [cx + cy * width, cx - 1 + cy * width, cx - 1 + (cy - 1) * width, cx + (cy - 1) * width]) {
      if (i < 0 || i >= count) continue;
      x += normals[i * 3]; y += normals[i * 3 + 1]; z += normals[i * 3 + 2];
    }
    const dist = x * x + y * y + z * z;
    if (dist > 0) { const len = 1 / Math.sqrt(dist); x *= len; y *= len; z *= len; }
    // The mesh keeps the normal in a Float32Array (:773); the shader takes the dot and max(, 0).
    const weight = Math.max(f(x) * direction[0] + f(y) * direction[1] + f(z) * direction[2], 0);
    codes[cx + cy * side] = WEIGHT_ZERO + Math.round((weight - flat) * WEIGHT_STEP);
  }
  return { width: side, height: height + 1, codes };
}
// The weights as an opaque picture: the step count's high byte in red, its low byte in green.
export function weightImage({ width, height, codes }) {
  const rgba = Buffer.alloc(width * height * 4, 255);
  for (let i = 0; i < codes.length; i += 1) { rgba[i * 4] = codes[i] >> 8; rgba[i * 4 + 1] = codes[i] & 255; rgba[i * 4 + 2] = 0; }
  return { width, height, rgba };
}

// Opaque RGBA transports, so a browser decode gives the bytes back with no alpha premultiplication:
// glow as is, shadow as grey, color as its RGB rows followed by its alpha rows as grey.
export function lightImages(light, width, height) {
  const opaque = (pixels, read) => {
    const out = Buffer.alloc(pixels * 4, 255);
    for (let i = 0; i < pixels; i += 1) read(out, i * 4, i);
    return out;
  };
  const texels = light.width * light.height, cells = width * height;
  return {
    glow: { width: light.width, height: light.height, rgba: opaque(texels, (out, at, i) => { out[at] = light.glow[i * 3]; out[at + 1] = light.glow[i * 3 + 1]; out[at + 2] = light.glow[i * 3 + 2]; }) },
    shadow: { width: light.width, height: light.height, rgba: opaque(texels, (out, at, i) => { out[at] = out[at + 1] = out[at + 2] = light.shadow[i]; }) },
    color: { width, height: height * 2, rgba: opaque(cells * 2, (out, at, i) => {
      if (i < cells) { out[at] = light.color[i * 4]; out[at + 1] = light.color[i * 4 + 1]; out[at + 2] = light.color[i * 4 + 2]; }
      else out[at] = out[at + 1] = out[at + 2] = light.color[(i - cells) * 4 + 3];
    }) },
  };
}

// RBL 00018f7 Loaders/World.js:74-80 (defaults), :88-157 (the fields before the light, by version). Water, models and the rest are not read.
export function parseWorldLight(bytes) {
  requireValid(bytes.length >= 6 && bytes.toString('ascii', 0, 4) === 'GRSW', 'RSW signature invalid');
  const version = bytes.readInt8(4) + bytes.readInt8(5) / 10;
  let offset = 6;
  function take(size) {
    requireValid(offset + size <= bytes.length, 'Truncated RSW');
    const start = offset; offset += size; return start;
  }
  if (version >= 2.5) take(4);
  if (version >= 2.2) take(1);
  take(120);
  if (version >= 1.4) take(40);
  if (version < 2.6) {
    if (version >= 1.3) take(4);
    if (version >= 1.8) take(16);
    if (version >= 1.9) take(4);
  }
  const light = { longitude: 45, latitude: 45, diffuse: [1, 1, 1], ambient: [0, 0, 0], opacity: 1 };
  if (version >= 1.5) {
    light.longitude = bytes.readInt32LE(take(4)); light.latitude = bytes.readInt32LE(take(4));
    light.diffuse = [0, 1, 2].map(() => bytes.readFloatLE(take(4)));
    light.ambient = [0, 1, 2].map(() => bytes.readFloatLE(take(4)));
    if (version >= 1.7) light.opacity = bytes.readFloatLE(take(4));
  }
  requireValid([...light.diffuse, ...light.ambient, light.opacity].every(Number.isFinite), 'RSW light must be finite');
  return light;
}

export function verifyAltitude(bytes, ground) {
  requireValid(bytes.length >= 14 && bytes.toString('ascii', 0, 4) === 'GRAT', 'GAT signature invalid');
  requireValid(bytes[4] === 1 && bytes[5] === 2, 'Unsupported GAT version');
  const width = bytes.readUInt32LE(6), height = bytes.readUInt32LE(10);
  requireValid(width === ground.width * 2 && height === ground.height * 2, 'GAT:GND ratio must be 2');
  requireValid(bytes.length === 14 + width * height * 20, 'GAT length invalid');
}

// CSV includes quoted names (and potentially commas). Never infer a GRF priority.
export function parseManifest(bytes) {
  const rows = []; let row = [], value = '', quoted = false;
  const text = bytes.toString('utf8').replace(/^﻿/, '');
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') { value += '"'; i += 1; }
      else quoted = !quoted;
    } else if (!quoted && (c === ',' || c === '\n')) {
      row.push(value.replace(/\r$/, '')); value = '';
      if (c === '\n') { if (row.some(Boolean)) rows.push(row); row = []; }
    } else value += c;
  }
  requireValid(!quoted, 'Unclosed MANIFEST CSV quote');
  if (value || row.length) { row.push(value.replace(/\r$/, '')); rows.push(row); }
  const header = rows.shift();
  requireValid(header?.join(',') === 'cp949_b64,utf8_path,safe_path,source,size,sha256,type,priority,variant,assumed_winner', 'Unexpected MANIFEST header');
  const byKey = new Map();
  for (const c of rows) {
    requireValid(c.length === 10 && /^[0-9a-f]{64}$/.test(c[5]) && /^\d+$/.test(c[4]), 'Invalid MANIFEST row');
    const entry = { key: assetKey(Buffer.from(c[0], 'base64')), logical: c[1], safe: c[2], source: c[3], bytes: Number(c[4]), sha256: c[5] };
    const entries = byKey.get(entry.key) ?? []; entries.push(entry); byKey.set(entry.key, entries);
  }
  return { byKey, rowCount: rows.length };
}

export function selectAsset(byKey, key) {
  const rows = byKey.get(key);
  if (!rows?.length) return null;
  requireValid(new Set(rows.map((r) => `${r.sha256}:${r.bytes}`)).size === 1,
    `Conflicting GRF variants: ${rows[0].logical} (${rows.map((r) => r.source + ':' + r.sha256).join(',')})`);
  return [...rows].sort((a, b) => a.source.localeCompare(b.source, 'en') || a.safe.localeCompare(b.safe, 'en'))[0];
}

export function readAsset(root, row) {
  requireValid(/^[a-z0-9_-]+\.grf$/i.test(row.source), 'Unsafe MANIFEST source');
  const parts = row.safe.replaceAll('\\', '/').split('/');
  requireValid(parts.every((p) => p && p !== '.' && p !== '..' && !p.includes(':')), 'Unsafe MANIFEST safe_path');
  const base = realpathSync(join(root, 'extract', 'raw'));
  const file = realpathSync(join(base, row.source.replace(/\.grf$/i, ''), ...parts));
  const rel = relative(base, file);
  requireValid(rel && !rel.startsWith('..') && !isAbsolute(rel), 'MANIFEST path escapes extract root');
  const bytes = readFileSync(file);
  requireValid(bytes.length === row.bytes && sha256(bytes) === row.sha256, `MANIFEST hash mismatch: ${row.logical}`);
  return { bytes, file };
}

export function compactGround(ground, converted) {
  const textures = [], textureIndexes = new Map(), tiles = [], tileIndexes = new Map();
  const surfaces = ground.surfaces.map((up) => {
    if (up < 0) return -1;
    const tile = ground.tiles[up], texture = converted.get(ground.textureKeys[tile[0]]);
    requireValid(texture, 'Missing converted texture');
    let textureId = textureIndexes.get(texture.path);
    if (textureId === undefined) { textureId = textures.length; textureIndexes.set(texture.path, textureId); textures.push(texture); }
    const definition = [textureId, ...tile.slice(1)];
    const key = JSON.stringify(definition);
    let id = tileIndexes.get(key);
    if (id === undefined) { id = tiles.length; tiles.push(definition); tileIndexes.set(key, id); }
    return id;
  });
  return { version: 1, width: ground.width, height: ground.height, gatRatio: 2, textures, tiles, surfaces };
}
