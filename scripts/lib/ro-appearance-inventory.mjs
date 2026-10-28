import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync, realpathSync } from 'node:fs';
import { resolve, join, sep, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAppearance, sha256 } from './ro-appearance-pack.mjs';
import { assembleShards } from './ro-appearance-shards.mjs';
import { readAppearance } from './ro-appearance-consumer.mjs';
import { runLuaTables, numericEntries, isLuaTable } from './ro-lua51.mjs';

function physicalPath(value) {
  let parent = resolve(value); const suffix = [];
  while (!existsSync(parent)) {
    const next = dirname(parent); if (next === parent) throw Error('Cannot resolve filesystem root');
    suffix.unshift(basename(parent)); parent = next;
  }
  const path = resolve(realpathSync.native(parent), ...suffix);
  return process.platform === 'win32' ? path.toLowerCase() : path;
}

export function jobKey(key) {
  if (typeof key !== 'string' || !/^[a-z0-9_-]+(?::[a-z0-9-]+)?$/.test(key)) throw Error('Invalid inventory job key');
  return key.replaceAll(':', '_').replaceAll('-', '_');
}

export function selectRobeAssets(records, source, topLayer) {
  return records.map(record => ({ kind: 'robe', id: record.view, job: jobKey(record.jobKey), sex: record.sex,
    key: `robe:${jobKey(record.jobKey)}:${record.view}:${record.sex}`,
    load: () => record.complete ? {
      act: source(record.files.find(f => f.endsWith('.act'))),
      jobSpr: source(record.jobSprCandidate, true), sharedSpr: source(record.sharedSprCandidate, true),
      topLayer: topLayer.has(record.view) ? 1 : 0,
    } : {} }));
}

function robeTopLayer(metadata, raw, sources) {
  const tables = ['spriterobeid.lub', 'spriterobename.lub'].map(name => {
    const input = metadata?.inputs?.lub?.find(r => r.name === name);
    if (!input) throw Error(`--metadata requires original inventory table ${name}`);
    const file = physicalPath(input.file), root = physicalPath(raw);
    if (!file.startsWith(root + sep)) throw Error('LUB input must be inside raw root');
    const bytes = readFileSync(file);
    if (sha256(bytes) !== input.sha256) throw Error(`Source SHA256 mismatch ${name}`);
    sources.set(input.grfPath, input.sha256); return bytes;
  });
  const table = runLuaTables(tables).get('RobeTopLayer');
  if (!isLuaTable(table)) throw Error('Missing Client RobeTopLayer table');
  return new Set(numericEntries(table).map(([, view]) => view));
}

export async function runInventoryBuild(args) {
  for (const key of ['inventory', 'out']) if (!args[key]) throw Error(`--${key} required`);
  const out = resolve(args.out), repo = physicalPath(fileURLToPath(new URL('../..', import.meta.url))), target = physicalPath(out);
  if (target === repo || target.startsWith(repo + sep)) throw Error('Build output must be outside the repository');
  const bytes = readFileSync(args.inventory), inventory = JSON.parse(bytes);
  const metadataBytes = args.metadata ? readFileSync(args.metadata) : null, metadata = metadataBytes ? JSON.parse(metadataBytes) : null;
  const client = metadataBytes ? sha256(`${sha256(bytes)}\n${sha256(metadataBytes)}`) : sha256(bytes);
  const jobs = [...new Set(inventory.categories.body.records.map(r => r.jobKey))];
  if (new Set(jobs.map(jobKey)).size !== jobs.length) throw Error('Colliding normalized job keys');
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
  const js = /^js:([a-z0-9_-]+)-(male|female)$/.exec(args.shard);
  if ((!match && !js) || (match && Number(match[1]) > Number(match[2]))) throw Error('Invalid shard selection');
  const records = match ? inventory.categories.head.records.filter(r => r.view >= Number(match[1]) && r.view <= Number(match[2]))
    : inventory.categories.robe.records.filter(r => jobKey(r.jobKey) === js[1] && r.sex === js[2]);
  if (new Set(records.map(r => r.view)).size > 2200) throw Error('CAP_EXCEEDED selected views');
  if (!records.length) throw Error('Empty shard selection');
  const sources = new Map();
  function source(path, optional = false) {
    const row = inventory.files[path]; if (!row) { if (optional) return null; throw Error(`Inventory source missing: ${path}`); }
    const variant = row.variants[0], file = join(args.raw, variant.source.replace(/\.grf$/, ''), ...variant.safePath.split(/[\\/]/));
    const data = readFileSync(file);
    if (sha256(data) !== variant.sha256) throw Error(`Source SHA256 mismatch ${path}`);
    sources.set(path, variant.sha256);
    if (sources.size > 4000) throw Error('CAP_EXCEEDED source files');
    return data;
  }
  const assets = js ? selectRobeAssets(records, source, robeTopLayer(metadata, args.raw, sources))
    : records.map(record => ({ kind: 'head', id: record.view, sex: record.sex, key: `head:${record.view}:${record.sex}`,
      load: () => record.complete ? { spr: source(record.files.find(f => f.endsWith('.spr'))), act: source(record.files.find(f => f.endsWith('.act'))) } : {} }));
  const built = buildAppearance({ out: store, assets, client, deferIndexes: true });
  const result = { client, selection: args.shard, shards: built.shards, sources: built.sources, missing: built.missing,
    sourceHashes: [...sources].sort(), files: built.state.files, bytes: built.state.bytes, written: built.state.written, maxRss: process.resourceUsage().maxRSS * 1024 };
  writeFileSync(join(checkpoints, args.shard.replaceAll(':', '_') + '.json'), JSON.stringify(result) + '\n');
  console.log(JSON.stringify({ ...result, shards: undefined, sources: undefined, sourceHashes: undefined, missing: result.missing.length }));
  return result;
}
