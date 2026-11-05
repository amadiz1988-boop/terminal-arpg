// STR layout and BMP color key follow roBrowserLegacy b6ee6af5 Loaders/Str.js / Utils/Texture.js.
import { decodeFileName } from './rbl-sound-tables.mjs';

export function decodeStr(bytes, texturePath = '') {
  let offset = 0;
  const need = size => { if (offset + size > bytes.length) throw new Error('STR truncated'); };
  const u32 = () => { need(4); const v = bytes.readUInt32LE(offset); offset += 4; return v; };
  const i32 = () => { need(4); const v = bytes.readInt32LE(offset); offset += 4; return v; };
  const f32 = () => { need(4); const v = bytes.readFloatLE(offset); offset += 4; return v; };
  const floats = n => Array.from({ length: n }, f32);
  const count = n => { if (n < 0 || n > 65536) throw new Error('STR invalid count'); return n; };
  need(36);
  if (bytes.toString('ascii', 0, 4) !== 'STRM') throw new Error('STR invalid header');
  offset = 4;
  const version = u32();
  if (version !== 0x94) throw new Error('STR unsupported version');
  const fps = u32(), maxKey = u32(), layernum = count(u32());
  const reserved = [...bytes.subarray(offset, offset + 16)]; offset += 16;
  const layers = Array.from({ length: layernum }, () => {
    const texcnt = count(i32());
    const texname = Array.from({ length: texcnt }, () => {
      need(128);
      const name = decodeFileName(bytes.toString('latin1', offset, offset + 128).split('\0')[0]);
      offset += 128;
      return `data/texture/effect/${texturePath}${name}`.replaceAll('\\', '/');
    });
    const anikeynum = count(i32());
    const animations = Array.from({ length: anikeynum }, () => ({
      frame: i32(), type: u32(), pos: floats(2), uv: floats(8), xy: floats(8),
      aniframe: f32(), anitype: u32(), delay: f32(), angle: f32() / (1024 / 360),
      color: floats(4).map(value => Math.fround(value / 255)),
      srcalpha: u32(), destalpha: u32(), mtpreset: u32(),
    }));
    return { texcnt, texname, anikeynum, animations };
  });
  return { header: 'STRM', version, fps, maxKey, layernum, reserved, layers };
}

export function decodeBmp(bytes) {
  if (bytes.length < 54 || bytes.toString('ascii', 0, 2) !== 'BM') throw new Error('BMP invalid header');
  const start = bytes.readUInt32LE(10), dib = bytes.readUInt32LE(14);
  const width = bytes.readInt32LE(18), signedHeight = bytes.readInt32LE(22), height = Math.abs(signedHeight);
  const bits = bytes.readUInt16LE(28), compression = bytes.readUInt32LE(30);
  if (dib < 40 || width <= 0 || height <= 0 || width * height > 16777216 ||
      ![8, 24, 32].includes(bits) || compression !== 0) throw new Error('BMP unsupported layout');
  const stride = Math.ceil(width * bits / 32) * 4;
  if (start + stride * height > bytes.length) throw new Error('BMP truncated pixels');
  const rgba = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const pixel = start + (signedHeight > 0 ? height - 1 - y : y) * stride + x * bits / 8;
    const source = bits === 8 ? 14 + dib + bytes[pixel] * 4 : pixel;
    if (bits === 8 && source + 4 > start) throw new Error('BMP invalid palette');
    const b = bytes[source], g = bytes[source + 1], r = bytes[source + 2], out = (y * width + x) * 4;
    if (r > 230 && g < 20 && b > 230) continue;
    rgba[out] = r; rgba[out + 1] = g; rgba[out + 2] = b;
    rgba[out + 3] = bits === 32 ? bytes[source + 3] : 255;
  }
  return { width, height, rgba };
}
