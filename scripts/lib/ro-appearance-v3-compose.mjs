// G8L-211 U4c: v3 root = new v2 root + the already-published raw descriptor array (same shape as ro-appearance-raw-build.mjs `{ ...base, schema: v3, raw }`).
// Raw shards depend only on original-file hashes, never on RAP content, so the 255 raw shards and 30,660 raw files stay byte-identical.
import { brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib';
import { sha256 } from './ro-appearance-pack.mjs';
import { validateAppearanceRoot } from '../../ops/ro-stack/dashboard/appearance-pack.mjs';
import { rawCheck } from '../../ops/ro-stack/dashboard/appearance-raw-schema.mjs';

const encode = bytes => brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } });
export const readRootJson = encoded => JSON.parse(brotliDecompressSync(encoded, { maxOutputLength: 1024 * 1024 }).toString('utf8'));

export function composeV3Root(newV2, oldV3) {
  rawCheck(newV2?.schema === 'ro-appearance-root-v2', 'new base root must be v2');
  rawCheck(oldV3?.schema === 'ro-appearance-root-v3', 'published root must be v3');
  const root = { ...newV2, schema: 'ro-appearance-root-v3', raw: oldV3.raw };
  validateAppearanceRoot(root);
  const bytes = Buffer.from(JSON.stringify(root)), rootRel = `root.${sha256(bytes).slice(0, 16)}.json`;
  const encoded = encode(bytes);
  rawCheck(encoded.length <= 16384, 'encoded budget root');
  return { root, rootRel, bytes, encoded };
}
