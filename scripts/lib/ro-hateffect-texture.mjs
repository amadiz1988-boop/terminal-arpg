// W0 hat effects: STR texture -> RTX1 object (straight RGBA8, original size, already keyed).
//
// What roBrowser's texture path does to a STR texture (43c73a22):
//   BMP/PNG/JPG/GIF : browser <img> decode -> canvas -> Texture.removeMagenta()        (Utils/Texture.js:162-176, :52-72)
//                     pixel is cleared to 0,0,0,0 when r>230 && g<20 && b>230
//   TGA             : Loaders/Targa.js getImageData(); 32-bit pixels whose RGB is exactly #FF00FF become 0
//                     (Targa.js case 32). Texture.load() runs NO removeMagenta on TGA (the ArrayBuffer branch, :37-49)
//   upload          : WebGL.texture() redraws into a canvas whose sides are rounded up to a power of two (Utils/WebGL.js:203-216)
// RTX1 keeps the ORIGINAL size; the power-of-two size is only used for the memory account (`dec`).
// Only the formats that occur in the client's hat-effect textures are decoded; anything else is rejected, never guessed.

const check = (condition, message) => { if (!condition) throw new Error(`TEXTURE: ${message}`); };
export const TEXTURE_LIMITS = Object.freeze({ dimMax: 1024 });

// Utils/WebGL.js toPowerOfTwo, verbatim arithmetic.
export const toPowerOfTwo = num => Math.pow(2, Math.ceil(Math.log(num) / Math.log(2)));
export const accountedBytes = (w, h) => toPowerOfTwo(w) * toPowerOfTwo(h) * 4;

/** Utils/Texture.js removeMagenta thresholds. Mutates and returns rgba. */
export function removeMagenta(rgba) {
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i] > 230 && rgba[i + 1] < 20 && rgba[i + 2] > 230) rgba[i] = rgba[i + 1] = rgba[i + 2] = rgba[i + 3] = 0;
  }
  return rgba;
}

function bmp(b) {
  check(b.length >= 54 && b[0] === 0x42 && b[1] === 0x4d, 'BMP header');
  const dataOffset = b.readUInt32LE(10), headerSize = b.readUInt32LE(14);
  check(headerSize === 40, `BMP header size ${headerSize}`);
  const width = b.readInt32LE(18), rawHeight = b.readInt32LE(22), planes = b.readUInt16LE(26), bpp = b.readUInt16LE(28), compression = b.readUInt32LE(30);
  const height = Math.abs(rawHeight);
  check(planes === 1 && compression === 0, 'BMP compression');
  check(bpp === 8 || bpp === 24, `BMP depth ${bpp}`);
  check(width > 0 && height > 0 && width <= TEXTURE_LIMITS.dimMax && height <= TEXTURE_LIMITS.dimMax, 'BMP size');
  let colors = 0, paletteAt = 14 + headerSize;
  if (bpp === 8) {
    colors = b.readUInt32LE(46) || 256;
    check(colors <= 256 && paletteAt + colors * 4 <= b.length, 'BMP palette');
  }
  const stride = Math.floor((width * bpp + 31) / 32) * 4;
  check(dataOffset >= paletteAt && dataOffset + stride * height <= b.length, 'BMP pixel data');
  const rgba = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    const row = dataOffset + (rawHeight > 0 ? height - 1 - y : y) * stride;
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      if (bpp === 24) { const s = row + x * 3; rgba[o] = b[s + 2]; rgba[o + 1] = b[s + 1]; rgba[o + 2] = b[s]; }
      else {
        const index = b[row + x]; check(index < colors, 'BMP palette index');
        const s = paletteAt + index * 4; rgba[o] = b[s + 2]; rgba[o + 1] = b[s + 1]; rgba[o + 2] = b[s];
      }
      rgba[o + 3] = 255;
    }
  }
  return { width, height, rgba };
}

function tga(b) {
  check(b.length >= 18, 'TGA header');
  const idLength = b[0], colorMapType = b[1], imageType = b[2], width = b.readUInt16LE(12), height = b.readUInt16LE(14), depth = b[16], flags = b[17];
  check((imageType === 2 || imageType === 10) && colorMapType === 0, `TGA type ${imageType}`);
  check(depth === 24 || depth === 32, `TGA depth ${depth}`);
  check(width > 0 && height > 0 && width <= TEXTURE_LIMITS.dimMax && height <= TEXTURE_LIMITS.dimMax, 'TGA size');
  const pixelSize = depth >> 3, total = width * height * pixelSize;
  let offset = 18 + idLength;
  check(offset < b.length, 'TGA no data');
  let input;
  if (imageType === 10) {
    input = Buffer.alloc(total);
    let pos = 0;
    while (pos < total) {
      check(offset < b.length, 'TGA RLE truncated');
      const c = b[offset++], count = (c & 0x7f) + 1;
      if (c & 0x80) {
        check(offset + pixelSize <= b.length && pos + count * pixelSize <= total, 'TGA RLE run');
        for (let i = 0; i < count; i++) { b.copy(input, pos, offset, offset + pixelSize); pos += pixelSize; }
        offset += pixelSize;
      } else {
        const n = count * pixelSize;
        check(offset + n <= b.length && pos + n <= total, 'TGA RLE raw');
        b.copy(input, pos, offset, offset + n); pos += n; offset += n;
      }
    }
  } else {
    check(offset + total <= b.length, 'TGA pixel data');
    input = b.subarray(offset, offset + total);
  }
  // Targa.Origin: bit 5 of flags = top, bit 4 = right.
  const origin = (flags & 0x30) >> 4, top = origin === 2 || origin === 3, left = origin === 0 || origin === 2;
  const rgba = Buffer.alloc(width * height * 4);
  let i = 0;
  for (let n = 0; n < height; n++) {
    const y = top ? n : height - 1 - n;
    for (let m = 0; m < width; m++) {
      const x = left ? m : width - 1 - m, o = (y * width + x) * 4;
      const blue = input[i++], green = input[i++], red = input[i++];
      if (depth === 24) { rgba[o] = red; rgba[o + 1] = green; rgba[o + 2] = blue; rgba[o + 3] = 255; continue; }
      const alpha = input[i++];
      // Targa.js case 32: exact #FF00FF (any alpha) is keyed out as a whole pixel.
      if (red === 255 && green === 0 && blue === 255) continue;
      rgba[o] = red; rgba[o + 1] = green; rgba[o + 2] = blue; rgba[o + 3] = alpha;
    }
  }
  return { width, height, rgba };
}

/** @returns {{width:number,height:number,rgba:Buffer,format:'bmp'|'tga'}} the pixels roBrowser would hand to WebGL (before power-of-two resize). */
export function decodeTexture(name, bytes) {
  const b = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  if (ext === 'bmp') { const image = bmp(b); return { ...image, rgba: removeMagenta(image.rgba), format: 'bmp' }; }
  if (ext === 'tga') return { ...tga(b), format: 'tga' };
  throw new Error(`TEXTURE: unsupported format .${ext}`);
}

export function makeRtx(width, height, rgba) {
  check(Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0 && width <= TEXTURE_LIMITS.dimMax && height <= TEXTURE_LIMITS.dimMax, 'RTX1 size');
  check(rgba.length === width * height * 4, 'RTX1 pixel length');
  const json = Buffer.from(JSON.stringify({ v: 1, w: width, h: height })), head = Buffer.alloc(8);
  head.write('RTX1'); head.writeUInt32LE(json.length, 4);
  return Buffer.concat([head, json, rgba]);
}

export function parseRtx(input) {
  const b = Buffer.isBuffer(input) ? input : Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  check(b.length > 9 && b.subarray(0, 4).toString('latin1') === 'RTX1', 'invalid RTX1 header');
  const length = b.readUInt32LE(4);
  check(length > 0 && length <= 64 && 8 + length < b.length, 'RTX1 jsonLen');
  let meta;
  try { meta = JSON.parse(b.subarray(8, 8 + length).toString('utf8')); } catch { throw new Error('TEXTURE: RTX1 JSON'); }
  check(meta && typeof meta === 'object' && Object.keys(meta).length === 3 && meta.v === 1 && Object.hasOwn(meta, 'w') && Object.hasOwn(meta, 'h'), 'RTX1 fields (dependencies are not allowed)');
  const { w, h } = meta;
  check(Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0 && w <= TEXTURE_LIMITS.dimMax && h <= TEXTURE_LIMITS.dimMax, 'RTX1 size');
  check(b.length - 8 - length === w * h * 4, 'RTX1 pixel length');
  return { width: w, height: h, rgba: b.subarray(8 + length) };
}
