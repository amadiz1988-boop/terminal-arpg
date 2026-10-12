// Composes original RO emotion.act/spr actions into raw RGBA frames for the pet builder.
// Usage: node scripts/compose-ro-emotion-frames.mjs [dir] <actIndex...>
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { decodeAct, decodeSpr } from './lib/ro-client-image.mjs';

const dir = process.argv[2] ?? 'tmp/ro-emotion';
const wanted = process.argv.slice(3).map(Number);
if (!wanted.length || wanted.some((value) => !Number.isInteger(value))) throw new Error('ACT indexes required');
const actBytes = fs.readFileSync(path.join(dir, 'emotion.act'));
const sprBytes = fs.readFileSync(path.join(dir, 'emotion.spr'));
const act = decodeAct(actBytes);
const spr = decodeSpr(sprBytes);
const size = 160;
const origin = size / 2;
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

function drawLayer(pixels, layer) {
  if (layer.spriteIndex < 0) return;
  const frame = spr.frames[layer.spriteType ? spr.indexedCount + layer.spriteIndex : layer.spriteIndex];
  if (!frame) throw new Error('Missing SPR frame');
  const mirror = layer.mirror !== layer.scaleX < 0;
  const sx = Math.abs(layer.scaleX) || 1;
  const sy = Math.abs(layer.scaleY) || 1;
  const angle = ((layer.rotation || 0) * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const halfW = (frame.width * sx) / 2;
  const halfH = (frame.height * sy) / 2;
  const reach = Math.ceil(Math.hypot(halfW, halfH)) + 1;
  const cx = origin + layer.offsetX;
  const cy = origin + layer.offsetY;
  for (let y = Math.floor(cy - reach); y <= cy + reach; y++) {
    for (let x = Math.floor(cx - reach); x <= cx + reach; x++) {
      if (x < 0 || y < 0 || x >= size || y >= size) continue;
      const rx = x + 0.5 - cx;
      const ry = y + 0.5 - cy;
      const lx = rx * cos + ry * sin + halfW;
      const ly = -rx * sin + ry * cos + halfH;
      let u = Math.floor(lx / sx);
      const v = Math.floor(ly / sy);
      if (u < 0 || v < 0 || u >= frame.width || v >= frame.height) continue;
      if (mirror) u = frame.width - 1 - u;
      const si = (v * frame.width + u) * 4;
      const alpha = (frame.rgba[si + 3] * layer.color[3]) / 255;
      if (!alpha) continue;
      const di = (y * size + x) * 4;
      const a = alpha / 255;
      for (let c = 0; c < 3; c++) {
        pixels[di + c] = Math.round(((frame.rgba[si + c] * layer.color[c]) / 255) * a + pixels[di + c] * (1 - a));
      }
      pixels[di + 3] = Math.min(255, Math.round(alpha + pixels[di + 3] * (1 - a)));
    }
  }
}

const buffers = [];
const index = [];
let offset = 0;
for (const actionIndex of wanted) {
  const action = act.actions[actionIndex];
  if (!action?.frames?.length) throw new Error('Missing emotion action ' + actionIndex);
  const offsets = [];
  for (const frame of action.frames) {
    const pixels = Buffer.alloc(size * size * 4);
    for (const layer of frame.layers) drawLayer(pixels, layer);
    buffers.push(pixels);
    offsets.push(offset);
    offset += pixels.length;
  }
  index.push({ action: actionIndex, delay: action.delay, frames: offsets.length, offsets });
}
fs.writeFileSync(path.join(dir, 'frames.raw'), Buffer.concat(buffers));
const meta = { size, origin, actSha256: sha256(actBytes), sprSha256: sha256(sprBytes), actCount: act.actions.length, index };
fs.writeFileSync(path.join(dir, 'frames.json'), JSON.stringify(meta, null, 1) + '\n');
console.log('RO_EMOTION_FRAMES actions=' + index.map((item) => item.action + ':' + item.frames).join(','));
