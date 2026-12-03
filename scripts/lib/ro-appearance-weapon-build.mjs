// G8L-211 U4d: `--shard weapon:<key>|shield:<key>` of scripts/build-ro-appearance.mjs. One checkpoint per (sprite dir, class, sex); the
// assemble step (ro-appearance-shards.mjs) merges them into root.shards.weapon / root.shards.shield.
// Source files come straight from the client tree (weapons are not in the body/head inventory); every source SHA-256 is recorded.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildAppearance, makePack } from './ro-appearance-pack.mjs';
import { buildSpriteTable, spriteGroups, spriteRel, suffixId } from './ro-weapon-sprite.mjs';
import { locatePair, readPair } from './ro-weapon-source.mjs';

export const SHARD = /^(weapon|shield):([a-z0-9_-]+-(?:male|female))$/;
const repoJson = path => JSON.parse(readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8'));
export const loadSpriteTable = () => buildSpriteTable(repoJson('docs/ro-asset-index/weapon-action.json'), repoJson('docs/ro-asset-index/weapon-sprite.json'));

// Every (kind, key) that has at least one source pair: the shard list a full build iterates.
export function listSpriteShards(roots, table = loadSpriteTable()) {
  return spriteGroups(table).filter(g => g.suffixes.some(s => locatePair(roots, spriteRel(g, s)))).map(g => `${g.kind}:${g.key}`);
}

export function buildSpriteShard({ shard, roots, store, checkpoints, client, table = loadSpriteTable() }) {
  const [, kind, key] = SHARD.exec(shard) ?? [];
  const group = spriteGroups(table).find(g => g.kind === kind && g.key === key);
  if (!group) throw Error(`Unknown sprite shard ${shard}`);
  const sourceHashes = new Map(), origins = new Map();
  const assets = [], rejected = [];
  for (const suffix of group.suffixes) {
    const pair = locatePair(roots, spriteRel(group, suffix));
    if (!pair) continue;
    const { spr, act, sprSha256, actSha256 } = readPair(pair);
    const rel = spriteRel(group, suffix);
    // A source the strict SPR reader rejects (4 rifle-trail files carry 16 KB after the last frame) is reported, never repaired or replaced.
    try { makePack(spr, act, ['stand']); } catch (error) {
      if (error.message !== 'SPR trailing bytes') throw error;
      rejected.push({ key: `${kind}:${key}:${suffixId(suffix)}`, code: 'SOURCE_INVALID', reason: error.message, path: rel, sprSha256 }); continue;
    }
    sourceHashes.set(`${rel}.spr`, sprSha256); sourceHashes.set(`${rel}.act`, actSha256); origins.set(rel, pair.origin);
    // job = shard key without sex; the writer re-joins `${job}-${sex}` into the key the root pointer uses.
    assets.push({ kind, id: suffixId(suffix), job: key.replace(/-(male|female)$/, ''), sex: group.sex, key: `${kind}:${key}:${suffixId(suffix)}`, spr, act });
  }
  if (!assets.length) throw Error(`Empty sprite shard ${shard}`); // a shard whose every source was rejected is a build error, not an empty family
  const built = buildAppearance({ out: store, assets, client, deferIndexes: true, deferOversize: true });
  const result = { client, selection: shard, shards: built.shards, sources: built.sources, missing: [...built.missing, ...rejected],
    oversizeDeferred: built.oversizeDeferred, skippedLayers: built.skippedLayers,
    sourceHashes: [...sourceHashes].sort(), sourceOrigins: [...origins].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    files: built.state.files, bytes: built.state.bytes, written: built.state.written, maxRss: process.resourceUsage().maxRSS * 1024,
    exceptions: built.exceptions, splits: built.splits, selectedAssets: assets.length };
  writeFileSync(join(checkpoints, shard.replaceAll(':', '_') + '.json'), JSON.stringify(result) + '\n');
  return result;
}
