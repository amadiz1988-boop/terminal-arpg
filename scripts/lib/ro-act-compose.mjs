// Pure-JS ACT/SPR frame composition and PNG encoding (no native image
// dependency). Nearest-neighbour, source-over, matching the client layout.
import { deflateSync } from 'node:zlib';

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

export function transformLayer(frame, layer) {
  const flipX = layer.mirror;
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
  for (let y = 0; y < outHeight; y += 1)
    for (let x = 0; x < outWidth; x += 1) {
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
  return { width: outWidth, height: outHeight, rgba: out };
}

// Draws the given ACT layers into an RGBA canvas at (originX, originY).
export function composeLayers(spr, layers, canvas, canvasWidth, canvasHeight, originX, originY, offsetX = 0, offsetY = 0) {
  for (const layer of layers) {
    if (layer.spriteIndex < 0) continue;
    const frame = spr.frames[layer.spriteType ? spr.indexedCount + layer.spriteIndex : layer.spriteIndex];
    if (!frame || !frame.width || !frame.height) continue;
    const image = transformLayer(frame, layer);
    const left = Math.round(originX + layer.offsetX - image.width / 2) + offsetX;
    const top = Math.round(originY + layer.offsetY - image.height / 2) + offsetY;
    for (let y = 0; y < image.height; y += 1) {
      const ty = top + y;
      if (ty < 0 || ty >= canvasHeight) continue;
      for (let x = 0; x < image.width; x += 1) {
        const tx = left + x;
        if (tx < 0 || tx >= canvasWidth) continue;
        const s = (y * image.width + x) * 4;
        const alpha = image.rgba[s + 3] / 255;
        if (!alpha) continue;
        const t = (ty * canvasWidth + tx) * 4;
        const keep = 1 - alpha;
        canvas[t] = image.rgba[s] * alpha + canvas[t] * keep;
        canvas[t + 1] = image.rgba[s + 1] * alpha + canvas[t + 1] * keep;
        canvas[t + 2] = image.rgba[s + 2] * alpha + canvas[t + 2] * keep;
        canvas[t + 3] = Math.min(255, image.rgba[s + 3] + canvas[t + 3] * keep);
      }
    }
  }
}
