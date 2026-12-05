// G8L-211 asset-speed: the pre-compressed transfer variant <file>.br of a static client file, made once at build time and sent to a client
// that takes br (rbl-client-static.mjs, static-content.mjs servePrecompressedStatic, appearance-static.mjs). Borrowed from the original
// client, whose GRF stores each file zlib-compressed for the reader to inflate (roBrowserLegacy src/Loaders/GameFile.js:180-181); on the
// Web the browser inflates a Content-Encoding: br response itself. Brotli quality 5 as the appearance packs (scripts/lib/ro-appearance-raw-build.mjs).
import { brotliCompressSync, constants as zlib } from 'node:zlib';

// A variant is kept only when it saves at least a tenth (12/06 asset-speed: "br 小於原檔 90% 才留"): jpg / wav / mp3 gain ~1.1x, not worth a file.
export const KEEP_RATIO = 0.9;
export const brotli = bytes => brotliCompressSync(bytes, { params: { [zlib.BROTLI_PARAM_QUALITY]: 5, [zlib.BROTLI_PARAM_SIZE_HINT]: bytes.length } });
export const keepBrotli = (raw, packed) => raw.length > 0 && packed.length < raw.length * KEEP_RATIO;
// The .br to write for these bytes, or null when it would not save a tenth.
export function brotliVariant(bytes) {
  const packed = brotli(bytes);
  return keepBrotli(bytes, packed) ? packed : null;
}
