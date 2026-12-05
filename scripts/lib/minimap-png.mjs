// The original client's minimap bitmap (data/texture/유저인터페이스/map/<map>.bmp) as the minimap library's PNG, keyed as Legacy keys every bmp
// it loads (Core/Client.js:282-287 onFileLoaded 'bmp' -> Utils/Texture.js:152-173 removeMagenta: r > 230, g < 20, b > 230 becomes 0,0,0,0);
// every other pixel keeps its exact RGB. row: the client manifest row the bytes must match.
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { decodeBmp } from './odin-fx-codecs.mjs';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
export async function minimapPng(bmp, row) {
  const sourceHash = sha256(bmp);
  if (sourceHash !== row.sha256) throw new Error(`client file differs from its manifest row: ${row.path}`);
  const { width, height, rgba } = decodeBmp(bmp);
  for (let i = 0; i < rgba.length; i += 4) if (rgba[i] > 230 && rgba[i + 1] < 20 && rgba[i + 2] > 230) rgba.fill(0, i, i + 4);
  const png = await sharp(rgba, { raw: { width, height, channels: 4 } }).png().toBuffer();
  return { png, width, height, sourceHash, outputHash: sha256(png) };
}
