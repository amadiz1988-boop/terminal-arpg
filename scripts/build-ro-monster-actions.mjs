#!/usr/bin/env node
// Builds native-scale monster action atlases from the ACT/SPR pairs extracted by
// scripts/extract-ro-monster-actions.ps1. Pixels keep their original client size
// (35 sprite pixels = 1 map cell in roBrowserLegacy SpriteRenderer), so monsters
// and characters share one scale. No resizing, trimming-to-fit or redrawing.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { decodeAct, decodeSpr } from './lib/ro-client-image.mjs';

const root = process.cwd();
const sourceDir = process.env.RO_MONSTER_ACTION_SOURCE_DIR ?? path.join(root, 'tmp', 'ro-monster-actions');
const monsterManifestPath = path.join(root, 'public', 'ro', 'client', 'monsters', 'manifest.json');
const outputDir = path.join(root, 'public', 'ro', 'client', 'monster-actions');
const RAW = 512;
const ORIGIN = RAW / 2;
const GROUPS = { stand: 0, move: 1, attack: 2, hurt: 3, die: 4 };
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

// ---- minimal PNG writer (RGBA8, filter 0) --------------------------------------
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}
export function encodePng(width, height, rgba) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1)
    rgba.copy(rows, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---- ACT layer composition (nearest neighbour, source-over) ---------------------
function transformLayer(frame, layer) {
  const flipX = layer.mirror !== layer.scaleX < 0;
  const flipY = layer.scaleY < 0;
  const width = Math.max(1, Math.round(frame.width * Math.abs(layer.scaleX)));
  const height = Math.max(1, Math.round(frame.height * Math.abs(layer.scaleY)));
  const angle = ((layer.rotation % 360) + 360) % 360;
  const radians = (angle * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const outWidth = angle ? Math.ceil(Math.abs(width * cos) + Math.abs(height * sin)) : width;
  const outHeight = angle ? Math.ceil(Math.abs(width * sin) + Math.abs(height * cos)) : height;
  const out = Buffer.alloc(outWidth * outHeight * 4);
  const [cr, cg, cb, ca] = layer.color;
  for (let y = 0; y < outHeight; y += 1) {
    for (let x = 0; x < outWidth; x += 1) {
      // Inverse-map the output pixel into the scaled, flipped source.
      const dx = x + 0.5 - outWidth / 2;
      const dy = y + 0.5 - outHeight / 2;
      const ux = dx * cos + dy * sin + width / 2;
      const uy = -dx * sin + dy * cos + height / 2;
      if (ux < 0 || uy < 0 || ux >= width || uy >= height) continue;
      let sx = Math.floor((ux * frame.width) / width);
      let sy = Math.floor((uy * frame.height) / height);
      if (flipX) sx = frame.width - 1 - sx;
      if (flipY) sy = frame.height - 1 - sy;
      const s = (sy * frame.width + sx) * 4;
      const t = (y * outWidth + x) * 4;
      out[t] = (frame.rgba[s] * cr) / 255;
      out[t + 1] = (frame.rgba[s + 1] * cg) / 255;
      out[t + 2] = (frame.rgba[s + 2] * cb) / 255;
      out[t + 3] = (frame.rgba[s + 3] * ca) / 255;
    }
  }
  return { width: outWidth, height: outHeight, rgba: out };
}

function composeFrame(spr, actFrame) {
  const canvas = Buffer.alloc(RAW * RAW * 4);
  for (const layer of actFrame.layers) {
    if (layer.spriteIndex < 0) continue;
    const frame = spr.frames[layer.spriteType ? spr.indexedCount + layer.spriteIndex : layer.spriteIndex];
    if (!frame || !frame.width || !frame.height) continue;
    const image = transformLayer(frame, layer);
    const left = Math.round(ORIGIN + layer.offsetX - image.width / 2);
    const top = Math.round(ORIGIN + layer.offsetY - image.height / 2);
    for (let y = 0; y < image.height; y += 1) {
      const ty = top + y;
      if (ty < 0 || ty >= RAW) continue;
      for (let x = 0; x < image.width; x += 1) {
        const tx = left + x;
        if (tx < 0 || tx >= RAW) continue;
        const s = (y * image.width + x) * 4;
        const alpha = image.rgba[s + 3] / 255;
        if (!alpha) continue;
        const t = (ty * RAW + tx) * 4;
        const keep = 1 - alpha;
        canvas[t] = image.rgba[s] * alpha + canvas[t] * keep;
        canvas[t + 1] = image.rgba[s + 1] * alpha + canvas[t + 1] * keep;
        canvas[t + 2] = image.rgba[s + 2] * alpha + canvas[t + 2] * keep;
        canvas[t + 3] = Math.min(255, image.rgba[s + 3] + canvas[t + 3] * keep);
      }
    }
  }
  return canvas;
}

function frameBounds(pixels) {
  const box = { left: RAW, top: RAW, right: -1, bottom: -1 };
  for (let y = 0; y < RAW; y += 1)
    for (let x = 0; x < RAW; x += 1) {
      if (!pixels[(y * RAW + x) * 4 + 3]) continue;
      if (x < box.left) box.left = x;
      if (y < box.top) box.top = y;
      if (x > box.right) box.right = x;
      if (y > box.bottom) box.bottom = y;
    }
  return box.right < box.left ? null : box;
}

// Shelf packing of tightly cropped frames. Each rect keeps its own origin, so
// splash particles in one frame never inflate the others.
function pack(frames) {
  // Keep both atlas sides well under browser image limits.
  const area = frames.reduce((sum, frame) => sum + (frame.width + 1) * (frame.height + 1), 0);
  const widest = Math.max(...frames.map((frame) => frame.width));
  const maxWidth = Math.max(widest, Math.min(8192, Math.max(1024, Math.ceil(Math.sqrt(area) * 1.15))));
  const order = [...frames].sort((a, b) => b.height - a.height);
  let x = 0;
  let y = 0;
  let shelf = 0;
  let width = 0;
  for (const frame of order) {
    if (x + frame.width > maxWidth) {
      x = 0;
      y += shelf + 1;
      shelf = 0;
    }
    frame.x = x;
    frame.y = y;
    x += frame.width + 1;
    shelf = Math.max(shelf, frame.height);
    width = Math.max(width, x);
  }
  return { width: Math.max(1, width), height: Math.max(1, y + shelf) };
}

function buildMonster(entry) {
  const actBytes = fs.readFileSync(path.join(sourceDir, entry.key + '.act'));
  const sprBytes = fs.readFileSync(path.join(sourceDir, entry.key + '.spr'));
  if (sha256(actBytes) !== entry.source.actSha256 || sha256(sprBytes) !== entry.source.sprSha256)
    throw new Error(entry.key + ' ACT/SPR hash does not match the monster manifest');
  const act = decodeAct(actBytes);
  const spr = decodeSpr(sprBytes);
  const actions = {};
  const cropped = [];
  for (const [name, group] of Object.entries(GROUPS)) {
    const directional = act.actions.slice(group * 8, group * 8 + 8);
    if (directional.length !== 8 || directional.some((action) => !action.frames.length)) continue;
    actions[name] = {
      delayMs: directional.map((action) => action.delay),
      frames: directional.map((action) =>
        action.frames.map((frame) => {
          const pixels = composeFrame(spr, frame);
          const box = frameBounds(pixels);
          if (!box) return null;
          const record = { width: box.right - box.left + 1, height: box.bottom - box.top + 1, box, pixels };
          cropped.push(record);
          return record;
        }),
      ),
    };
  }
  if (!actions.stand) throw new Error(entry.key + ' has no stand action');
  if (!cropped.length) throw new Error(entry.key + ' renders blank');
  const size = pack(cropped);
  const atlas = Buffer.alloc(size.width * size.height * 4);
  for (const frame of cropped)
    for (let y = 0; y < frame.height; y += 1)
      frame.pixels.copy(
        atlas,
        ((frame.y + y) * size.width + frame.x) * 4,
        ((frame.box.top + y) * RAW + frame.box.left) * 4,
        ((frame.box.top + y) * RAW + frame.box.left + frame.width) * 4,
      );
  const png = encodePng(size.width, size.height, atlas);
  const file = entry.key + '.png';
  fs.writeFileSync(path.join(outputDir, file), png);
  // rect = [x, y, width, height, originX, originY]; origin is the foot point.
  const frames = {};
  for (const [name, action] of Object.entries(actions))
    frames[name] = {
      delayMs: action.delayMs,
      rects: action.frames.map((list) =>
        list.map((frame) => (frame ? [frame.x, frame.y, frame.width, frame.height, ORIGIN - frame.box.left, ORIGIN - frame.box.top] : null)),
      ),
    };
  return {
    key: entry.key,
    mobId: entry.mobId,
    zhHantName: entry.zhHantName,
    file,
    atlas: size,
    actions: frames,
    sha256: sha256(png),
    source: { act: entry.source.act, spr: entry.source.spr, actSha256: entry.source.actSha256, sprSha256: entry.source.sprSha256 },
  };
}

const monsters = JSON.parse(fs.readFileSync(monsterManifestPath, 'utf8'));
fs.rmSync(outputDir, { recursive: true, force: true });
fs.mkdirSync(outputDir, { recursive: true });
const built = {};
const failures = [];
for (const entry of Object.values(monsters)) {
  if (!entry?.source?.act || !Number.isSafeInteger(entry.mobId)) continue;
  try {
    const result = buildMonster(entry);
    built[entry.mobId] = { key: result.key, mobId: result.mobId, zhHantName: result.zhHantName, file: result.file, atlas: result.atlas, actions: result.actions, sha256: result.sha256, source: result.source };
  } catch (error) {
    failures.push({ key: entry.key, error: error.message });
  }
}
const manifest = {
  schemaVersion: 1,
  taskId: 'RIFT_VIEWER_NATIVE_MONSTER_ACTIONS_V1',
  generatedAt: new Date().toISOString(),
  sourceArchive: { name: 'data0.grf', sha256: '913402ace1d3c67818b4f070650a07eb157a6d62df9e394d596d59b4c7e6678a' },
  scale: { spritePixelsPerCell: 35, reference: 'roBrowserLegacy 6470972 src/Renderer/SpriteRenderer.js: size / 175 * xSize(5)' },
  conversion: 'ACT/SPR layer composition at native pixel size; per-frame crop with foot origin; shelf-packed atlas; no resize',
  directions: ['S', 'SW', 'W', 'NW', 'N', 'NE', 'E', 'SE'],
  monsters: built,
  failures,
};
fs.writeFileSync(path.join(outputDir, 'manifest.json'), JSON.stringify(manifest) + '\n');
console.log('RO_MONSTER_ACTIONS_BUILT count=' + Object.keys(built).length + ' failures=' + failures.length);
if (failures.length) console.log(JSON.stringify(failures, null, 2));
