// G8L-211 U4d: published v3 root + weapon/shield shard pointers = the new root. The published jobsex/hair/head shards, every
// published object and the raw array stay byte-identical (same pointers); only `shards.weapon`, `shards.shield` and `assetSet` change.
import { brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib';
import { sha256 } from './ro-appearance-pack.mjs';
import { validateAppearanceRoot, validateAppearanceShard } from '../../ops/ro-stack/dashboard/appearance-pack.mjs';
import { rawCheck } from '../../ops/ro-stack/dashboard/appearance-raw-schema.mjs';

const encode = bytes => brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } });
export const readStoredJson = encoded => JSON.parse(brotliDecompressSync(encoded, { maxOutputLength: 4 * 1024 * 1024 }).toString('utf8'));

// Every shard path and object path a root's RAP shards reference (what root.assetSet fingerprints; raw shards are not part of it).
export function referencedPaths(root, readShard) {
  const descriptors = validateAppearanceRoot(root), paths = new Set(descriptors.keys());
  for (const [rel, descriptor] of descriptors) for (const { entry } of validateAppearanceShard(readShard(rel), descriptor, root.limits)) paths.add(entry.obj);
  return paths;
}

export function composeSpriteRoot({ published, sprite, publishedPaths, spritePaths }) {
  rawCheck(published?.schema === 'ro-appearance-root-v3', 'published root must be v3');
  rawCheck(published.shards.weapon === null && published.shards.shield === null, 'published root already carries sprite shards');
  rawCheck(sprite?.shards?.weapon && sprite.shards.shield && Object.keys(sprite.shards.weapon).length > 0 && Object.keys(sprite.shards.shield).length > 0, 'sprite root needs weapon and shield shards');
  rawCheck(sprite.client === published.client && sprite.generator === published.generator, 'sprite root built from different client inputs');
  rawCheck(['jobsex', 'hair', 'head'].every(k => JSON.stringify(sprite.shards[k]) === JSON.stringify(k === 'jobsex' ? {} : [])), 'sprite root must carry only weapon/shield shards');
  const assetSet = sha256([...new Set([...publishedPaths, ...spritePaths])].sort().join('\n'));
  const root = { ...published, assetSet, shards: { ...published.shards, weapon: sprite.shards.weapon, shield: sprite.shards.shield } };
  validateAppearanceRoot(root);
  const bytes = Buffer.from(JSON.stringify(root)), rootRel = `root.${sha256(bytes).slice(0, 16)}.json`, encoded = encode(bytes);
  rawCheck(encoded.length <= 16384, 'encoded budget root');
  return { root, rootRel, bytes, encoded };
}
