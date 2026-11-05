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
