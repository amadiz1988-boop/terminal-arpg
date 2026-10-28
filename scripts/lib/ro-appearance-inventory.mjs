import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { resolve, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAppearance, sha256 } from './ro-appearance-pack.mjs';
import { assembleShards } from './ro-appearance-shards.mjs';
import { readAppearance } from './ro-appearance-consumer.mjs';

export async function runInventoryBuild(args) {
  for (const key of ['inventory', 'out']) if (!args[key]) throw Error(`--${key} required`);
  const out = resolve(args.out), repo = resolve(fileURLToPath(new URL('../..', import.meta.url)));
  if (out === repo || out.startsWith(repo + sep)) throw Error('Build output must be outside the repository');
  const bytes = readFileSync(args.inventory), inventory = JSON.parse(bytes), client = sha256(bytes);
  const store = join(out, 'store'), checkpoints = join(out, 'checkpoints');
  mkdirSync(checkpoints, { recursive: true });
  if (args.assemble) {
    const parts = readdirSync(checkpoints).filter(f => f.endsWith('.json')).sort().map(f => JSON.parse(readFileSync(join(checkpoints, f))));
    if (!parts.length) throw Error('No shard checkpoints');
    const built = assembleShards({ out: store, parts, client });
    const result = { rootRel: built.rootRel, files: built.state.files, bytes: built.state.bytes, written: built.state.written,
      maxRss: process.resourceUsage().maxRSS * 1024, client, parts: parts.length, missing: parts.flatMap(p => p.missing) };
    await readAppearance(store, built.rootRel, { shardRels: [] });
    writeFileSync(join(out, 'generation.json'), JSON.stringify(result, null, 2) + '\n');
    console.log(JSON.stringify(result)); return result;
  }
  if (!args.raw || !args.shard) throw Error('--raw and --shard required');
  const match = /^head:([1-9][0-9]*)-([1-9][0-9]*)$/.exec(args.shard);
  if (!match || Number(match[1]) > Number(match[2])) throw Error('Invalid shard selection');
  const lo = Number(match[1]), hi = Number(match[2]);
  const records = inventory.categories.head.records.filter(r => r.view >= lo && r.view <= hi);
  if (new Set(records.map(r => r.view)).size > 2200) throw Error('CAP_EXCEEDED selected views');
  if (!records.length) throw Error('Empty shard selection');
  const sources = new Map();
  function source(path) {
    const row = inventory.files[path]; if (!row) throw Error(`Inventory source missing: ${path}`);
    const variant = row.variants[0], file = join(args.raw, variant.source.replace(/\.grf$/, ''), ...variant.safePath.split(/[\\/]/));
    const data = readFileSync(file);
    if (sha256(data) !== variant.sha256) throw Error(`Source SHA256 mismatch ${path}`);
    sources.set(path, variant.sha256);
    if (sources.size > 4000) throw Error('CAP_EXCEEDED source files');
    return data;
  }
  const assets = records.map(record => ({ kind: 'head', id: record.view, sex: record.sex, key: `head:${record.view}:${record.sex}`,
    load: () => record.complete ? { spr: source(record.files.find(f => f.endsWith('.spr'))), act: source(record.files.find(f => f.endsWith('.act'))) } : {} }));
  const built = buildAppearance({ out: store, assets, client, deferIndexes: true });
  const result = { client, selection: args.shard, shards: built.shards, sources: built.sources, missing: built.missing,
    sourceHashes: [...sources].sort(), files: built.state.files, bytes: built.state.bytes, written: built.state.written, maxRss: process.resourceUsage().maxRSS * 1024 };
  writeFileSync(join(checkpoints, args.shard.replaceAll(':', '_') + '.json'), JSON.stringify(result) + '\n');
  console.log(JSON.stringify({ ...result, shards: undefined, sources: undefined, sourceHashes: undefined, missing: result.missing.length }));
  return result;
}
