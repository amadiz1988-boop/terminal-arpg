import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync, realpathSync } from 'node:fs';
import { resolve, join, sep, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAppearance, sha256 } from './ro-appearance-pack.mjs';
import { assembleShards } from './ro-appearance-shards.mjs';
import { readAppearance } from './ro-appearance-consumer.mjs';
import { runLuaTables, numericEntries, isLuaTable } from './ro-lua51.mjs';
import { chooseVariant, variantFile, sourceOriginCounts } from './ro-appearance-source.mjs';
import { SHARD as SPRITE_SHARD, buildSpriteShard } from './ro-appearance-weapon-build.mjs';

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

// G1b patch-inventory.py:21-73: Client FROG_NINJA is 두꺼비닌자, not PORING_NOVICE.
// Only inventory-listed paths are candidates; source() still verifies archive precedence and SHA256.
function clientBodyRecord(record, inventory) {
  if (record.jobKey !== 'ninja:cash-mount' || ![...record.files, record.jobSprCandidate ?? ''].some(p => p.includes('노비스포링_'))) return record;
  const fix = path => path?.replace(/노비스포링(?=_)/g, '두꺼비닌자');
  const files = record.files.map(fix), jobSprCandidate = fix(record.jobSprCandidate);
  if (jobSprCandidate) {
    const act = files.find(p => p.endsWith('.act'));
    files.splice(0, files.length, inventory.files[jobSprCandidate] ? jobSprCandidate : record.sharedSprCandidate, act);
  }
  return { ...record, files, jobSprCandidate, complete: files.every(p => inventory.files[p]) };
}

export function inventoryMaps(inventory) {
  const jobMap = {}, hairMap = { M: {}, F: {} };
  for (const record of inventory.categories.body.records) jobMap[record.jobId] = jobKey(record.jobKey);
  // G1's arrays are indexed by raw lookId (including zero). High Client IDs retain their index.
  for (const [sex, key] of [['male', 'M'], ['female', 'F']]) {
    const table = inventory.hairMap?.[sex];
    if (!Array.isArray(table)) throw Error('Inventory requires G1 sex hairMap tables');
    const styles = new Set(inventory.categories.hair.records.filter(r => r.sex === sex).map(r => r.style));
    for (let id = 0; id < table.length; id++) if (styles.has(table[id])) hairMap[key][id] = table[id];
    for (const style of styles) if (style >= table.length) hairMap[key][style] = style;
  }
  return { jobMap, hairMap };
}

// Every player job identity (scripts/data/ro-player-job-universe.json) needs a body record for each of its sexes,
// so jobMap can never silently drop a job the server can send.
export function jobUniverseGaps(universe, inventory) {
  if (universe?.schema !== 'ro-player-job-universe-v1' || !Array.isArray(universe.jobs)) throw Error('Invalid job universe');
  const bodies = inventory.categories.body.records;
  return universe.jobs.flatMap(job => job.sexes.filter(sex => !bodies.some(r => r.jobId === job.id && r.sex === sex && jobKey(r.jobKey) === jobKey(job.key)))
    .map(sex => `${job.id}:${job.key}:${sex}`));
}

export function selectColorAssets(kind, records, inventory, source) {
  if (kind !== 'body' && kind !== 'hair') throw Error('Invalid colored asset kind');
  return records.flatMap(original => {
    const record = clientBodyRecord(original, inventory);
    const palette = inventory.paletteCounts[kind]?.find(p => p.sex === record.sex && (kind === 'body' ? p.jobKey === record.jobKey : p.style === record.style));
    return (palette?.colors ?? [0]).map(color => ({ kind, id: record.style, job: kind === 'body' ? jobKey(record.jobKey) : undefined,
      sex: record.sex, color, key: `${kind}:${record.jobKey ?? record.style}:${record.sex}:${color}`,
      load: () => {
        if (!record.complete) return {};
        const path = color === 0 ? undefined : palette?.externalPalFiles.find(p => p.endsWith(`_${color}.pal`));
        return { spr: source(record.files.find(p => p.endsWith('.spr'))), act: source(record.files.find(p => p.endsWith('.act'))),
          palette: path ? source(path) : undefined, palettePath: path };
      } }));
  });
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
  // U4d: a weapon/shield sprite shard only needs the inventory's fingerprint, not its 150 MB parse.
  const sprite = !args.assemble && SPRITE_SHARD.test(args.shard ?? '');
  const bytes = readFileSync(args.inventory), inventory = sprite ? null : JSON.parse(bytes);
  const metadataBytes = args.metadata ? readFileSync(args.metadata) : null, metadata = metadataBytes ? JSON.parse(metadataBytes) : null;
  const client = metadataBytes ? sha256(`${sha256(bytes)}\n${sha256(metadataBytes)}`) : sha256(bytes);
  const jobs = sprite ? [] : [...new Set(inventory.categories.body.records.map(r => r.jobKey))];
  if (new Set(jobs.map(jobKey)).size !== jobs.length) throw Error('Colliding normalized job keys');
  if (args['job-universe'] && !sprite) {
    const gaps = jobUniverseGaps(JSON.parse(readFileSync(args['job-universe'])), inventory);
    if (gaps.length) throw Error(`JOB_UNIVERSE_UNCOVERED ${gaps.join(' ')}`);
  }
  const store = join(out, 'store'), checkpoints = join(out, 'checkpoints');
  mkdirSync(checkpoints, { recursive: true });
  if (args.assemble) {
    const parts = readdirSync(checkpoints).filter(f => f.endsWith('.json')).sort().map(f => JSON.parse(readFileSync(join(checkpoints, f))));
    if (!parts.length) throw Error('No shard checkpoints');
    const mapInventory = inventory.hairMap ? inventory : metadata?.hairMap ? { ...inventory, hairMap: metadata.hairMap } : null;
    const maps = mapInventory ? inventoryMaps(mapInventory) : {};
    const built = assembleShards({ out: store, parts, client, ...maps });
    const result = { rootRel: built.rootRel, files: built.state.files, bytes: built.state.bytes, written: built.state.written,
      maxRss: process.resourceUsage().maxRSS * 1024, client, parts: parts.length, missing: parts.flatMap(p => p.missing),
      sourceOrigins: sourceOriginCounts(parts),
      oversizeDeferred: parts.flatMap(p => p.oversizeDeferred ?? []),
      skippedLayers: parts.flatMap(p => p.skippedLayers ?? []),
      exceptions: parts.flatMap(p => p.exceptions ?? []), splits: Object.fromEntries(['packs', 'groups', 'directions'].map(k => [k, parts.reduce((sum, p) => sum + (p.splits?.[k] ?? 0), 0)])) };
    await readAppearance(store, built.rootRel, { shardRels: [] });
    writeFileSync(join(out, 'generation.json'), JSON.stringify(result, null, 2) + '\n');
    console.log(JSON.stringify(result)); return result;
  }
  if (!args.raw || !args.shard) throw Error('--raw and --shard required');
  if (sprite) { // U4d weapon/shield sprite shard: sources come from the client tree, not the body/head inventory
    const result = buildSpriteShard({ shard: args.shard, roots: { raw: args.raw, rawKr: args['raw-kr'] }, store, checkpoints, client });
    console.log(JSON.stringify({ ...result, shards: undefined, sources: undefined, sourceHashes: undefined, sourceOrigins: undefined, missing: result.missing.length, skippedLayers: result.skippedLayers.reduce((n, r) => n + r.count, 0) }));
    return result;
  }
  const match = /^head:([1-9][0-9]*)-([1-9][0-9]*)$/.exec(args.shard);
  const hair = /^hair:([1-9][0-9]*)-([1-9][0-9]*)$/.exec(args.shard);
  const js = /^js:([a-z0-9_-]+)-(male|female)$/.exec(args.shard);
  if ((!match && !js && !hair) || ([match, hair].some(m => m && Number(m[1]) > Number(m[2])))) throw Error('Invalid shard selection');
  const records = match ? inventory.categories.head.records.filter(r => r.view >= Number(match[1]) && r.view <= Number(match[2]))
    : hair ? inventory.categories.hair.records.filter(r => r.style >= Number(hair[1]) && r.style <= Number(hair[2]))
    : inventory.categories.robe.records.filter(r => jobKey(r.jobKey) === js[1] && r.sex === js[2]).map(r => clientBodyRecord(r, inventory));
  const bodies = js ? inventory.categories.body.records.filter(r => jobKey(r.jobKey) === js[1] && r.sex === js[2]) : [];
  if (new Set(records.map(r => r.view)).size > 2200) throw Error('CAP_EXCEEDED selected views');
  if (!records.length && !bodies.length) throw Error('Empty shard selection');
  const sources = new Map(), origins = new Map();
  function source(path, optional = false) {
    const row = inventory.files[path]; if (!row) { if (optional) return null; throw Error(`Inventory source missing: ${path}`); }
    const variant = chooseVariant(path, row), file = variantFile({ raw: args.raw, rawKr: args['raw-kr'] }, path, variant);
    const data = readFileSync(file);
    if (sha256(data) !== variant.sha256) throw Error(`Source SHA256 mismatch ${path}`);
    sources.set(path, variant.sha256); origins.set(path, variant.origin ?? 'primary');
    if (sources.size > 4000) throw Error('CAP_EXCEEDED source files');
    return data;
  }
  const assets = js ? [...selectRobeAssets(records, source, records.length ? robeTopLayer(metadata, args.raw, sources) : new Set()), ...selectColorAssets('body', bodies, inventory, source)]
    : hair ? selectColorAssets('hair', records, inventory, source)
    : records.map(record => ({ kind: 'head', id: record.view, sex: record.sex, key: `head:${record.view}:${record.sex}`,
      load: () => record.complete ? { spr: source(record.files.find(f => f.endsWith('.spr'))), act: source(record.files.find(f => f.endsWith('.act'))) } : {} }));
  const built = buildAppearance({ out: store, assets, client, deferIndexes: true, deferOversize: true });
  const result = { client, selection: args.shard, shards: built.shards, sources: built.sources, missing: built.missing,
    oversizeDeferred: built.oversizeDeferred, skippedLayers: built.skippedLayers,
    sourceHashes: [...sources].sort(), sourceOrigins: [...origins].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)), files: built.state.files, bytes: built.state.bytes, written: built.state.written, maxRss: process.resourceUsage().maxRSS * 1024,
    exceptions: built.exceptions, splits: built.splits, selectedAssets: assets.length };
  writeFileSync(join(checkpoints, args.shard.replaceAll(':', '_') + '.json'), JSON.stringify(result) + '\n');
  console.log(JSON.stringify({ ...result, shards: undefined, sources: undefined, sourceHashes: undefined, sourceOrigins: undefined, missing: result.missing.length, skippedLayers: result.skippedLayers.reduce((n, r) => n + r.count, 0) }));
  return result;
}
