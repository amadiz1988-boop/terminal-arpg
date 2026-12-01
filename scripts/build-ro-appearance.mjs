// Offline contract build/verification. Client bytes stay outside Git; --selection is a small list of inventory keys.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildAppearance, sha256, GROUPS } from './lib/ro-appearance-pack.mjs';
import { readAppearance } from './lib/ro-appearance-consumer.mjs';
import { inventoryMaps, selectColorAssets, jobKey } from './lib/ro-appearance-inventory.mjs';
import { chooseVariant, variantFile, sourceRecord } from './lib/ro-appearance-source.mjs';

// --raw-v3 is a flag; every other option retains the legacy --key value spelling.
const tokens = process.argv.slice(2), rawV3 = tokens.includes('--raw-v3');
if (rawV3) tokens.splice(tokens.indexOf('--raw-v3'), 1);
const args = Object.fromEntries(Array.from({ length: tokens.length / 2 }, (_, i) => [tokens[i * 2].replace(/^--/, ''), tokens[1 + i * 2]]));
if (rawV3) {
  const { runRawBuild } = await import('./lib/ro-appearance-raw-source.mjs');
  await runRawBuild(args); process.exit(0);
}
if (args.shard || args.assemble) {
  const { runInventoryBuild } = await import('./lib/ro-appearance-inventory.mjs');
  await runInventoryBuild(args); process.exit(0);
}
for (const key of ['inventory', 'raw', 'selection', 'out', 'oracle']) assert(args[key], `--${key} required`);
const inventoryBytes = readFileSync(args.inventory), inventory = JSON.parse(inventoryBytes), selection = JSON.parse(readFileSync(args.selection));
const { decodeAct, decodeSpr } = await import(pathToFileURL(resolve(args.oracle)));
const sourceHashes = new Map(), sourcePaths = [];
function source(path, optional = false) {
  const row = inventory.files[path];
  if (!row) { if (optional) return null; throw new Error(`Inventory source missing: ${path}`); }
  // G1 variants are listed in declared archive precedence order; the second root (--raw-kr) only fills paths the primary root lacks.
  const variant = chooseVariant(path, row), file = variantFile({ raw: args.raw, rawKr: args['raw-kr'] }, path, variant);
  const bytes = readFileSync(file); assert.equal(sha256(bytes), variant.sha256, `Source SHA256: ${path}`);
  sourceHashes.set(path, variant.sha256); sourcePaths.push(sourceRecord(path, variant));
  return bytes;
}
const assets = [];
for (const kind of ['body', 'hair', 'head', 'robe']) for (const record of inventory.categories[kind].records) {
  const spec = selection[kind]; if (!spec) continue;
  if (spec.jobs && !spec.jobs.includes(record.jobKey)) continue;
  if (spec.ids && !spec.ids.includes(record.view ?? record.style)) continue;
  if (spec.sexes && !spec.sexes.includes(record.sex)) continue;
  if (kind === 'body' || kind === 'hair') {
    const selected = selectColorAssets(kind, [record], inventory, source).filter(a => !spec.colors || spec.colors.includes(a.color));
    for (const a of selected) assets.push({ ...a, ...a.load(), load: undefined });
    continue;
  }
  // Same normalization as the inventory shard entry (mount keys carry ':' / '-').
  const base = { kind, id: record.view ?? record.style, job: record.jobKey === undefined ? undefined : jobKey(record.jobKey), sex: record.sex };
  const colors = spec.colors ?? [0];
  const keyFor = color => `${kind}:${record.jobKey ?? ''}:${record.view ?? record.style ?? ''}:${record.sex}:${color}`;
  if (!record.complete) { for (const color of colors) assets.push({ ...base, key: keyFor(color), color }); continue; }
  const act = source(record.files.find(f => f.endsWith('.act')));
  const spr = kind === 'robe' ? null : source(record.files.find(f => f.endsWith('.spr')));
  const extra = kind === 'robe' ? { jobSpr: source(record.jobSprCandidate, true), sharedSpr: source(record.sharedSprCandidate, true), topLayer: 0 } : { spr };
  for (const color of colors) {
    let palette;
    if (color > 0) {
      const p = inventory.paletteCounts[kind]?.find(p => p.sex === record.sex && (kind === 'body' ? p.jobKey === record.jobKey : p.style === record.style));
      const path = p?.externalPalFiles.find(f => f.endsWith(`_${color}.pal`));
      palette = path ? source(path) : undefined;
    }
    assets.push({ ...base, ...extra, key: keyFor(color), act, color, palette });
  }
}
assert(assets.length > 0, 'Empty selection');
const assetsByKey = new Map(assets.map(asset => [asset.key, asset]));
assert.equal(assetsByKey.size, assets.length, 'Duplicate selected asset key');
const client = sha256([...sourceHashes].sort(([a], [b]) => a.localeCompare(b, 'en')).map(([p, h]) => `${p}\t${h}`).join('\n'));
const metadata = args.metadata ? JSON.parse(readFileSync(args.metadata)) : null;
const mapInventory = inventory.hairMap ? inventory : metadata?.hairMap ? { ...inventory, hairMap: metadata.hairMap } : null;
const maps = mapInventory ? inventoryMaps(mapInventory) : {};
const options = { assets, client, jobMap: selection.jobMap ?? maps.jobMap ?? {}, hairMap: selection.hairMap ?? maps.hairMap ?? {} };
const out = resolve(args.out); mkdirSync(out, { recursive: true });
const a = buildAppearance({ ...options, out: join(out, 'store-a') });
assert.deepEqual(a.missing, [], 'Selected acceptance build must not contain missing assets or actions');
const loaded = await readAppearance(join(out, 'store-a'), a.rootRel);
let golden = 0, frames = 0, sourcePixels = 0;
for (const sourceRow of a.sources) {
  const asset = assetsByKey.get(sourceRow.key);
  assert(asset, `Unknown source asset: ${sourceRow.key}`);
  assert.equal(sha256(asset.act), sourceRow.actSha256, `ACT source: ${sourceRow.key}`);
  const original = decodeAct(asset.act), object = loaded.objects.get(sourceRow.obj);
  const spr = asset.kind === 'robe' ? asset.jobSpr ?? asset.sharedSpr : asset.spr;
  assert.equal(sha256(spr), sourceRow.sprSha256, `SPR source: ${sourceRow.key}`);
  // #281 reads 256 four-byte palette entries at the original SPR's tail, for raw and RLE formats.
  // Apply the external PAL to a source copy, never to writer output; RGBA frames stay untouched.
  const originalSprBytes = Buffer.from(spr);
  if (asset.palette) {
    assert.equal(asset.palette.length, 1024, `External PAL size: ${sourceRow.key}`);
    assert(originalSprBytes.length >= 1030 && originalSprBytes.toString('ascii', 0, 2) === 'SP', `SPR palette tail: ${sourceRow.key}`);
    asset.palette.copy(originalSprBytes, originalSprBytes.length - 1024);
  }
  const originalSpr = decodeSpr(originalSprBytes);
  for (const group of sourceRow.groups) for (const d of sourceRow.dir === undefined ? [0, 1, 2, 3, 4, 5, 6, 7] : [sourceRow.dir]) {
    const reference = original.actions[GROUPS[group] + d], actual = object.meta.groups[group].d[sourceRow.dir === undefined ? d : 0];
    assert.equal(actual.f.length, reference.frames.length);
    // ACT <2.2 has no interval table; use #281's default delay converted back to ticks.
    const interval = original.version >= 2.2
      ? asset.act.readFloatLE(asset.act.length - original.actions.length * 4 + (GROUPS[group] + d) * 4)
      : reference.delay / 25;
    assert.equal(actual.iv, interval);
    reference.frames.forEach((frame, i) => {
      const anchor = frame.anchors[0]; assert.deepEqual(actual.f[i].a, anchor ? [anchor.offsetX, anchor.offsetY] : null);
      const marker = frame.layers.findIndex(l => l.spriteIndex < 0);
      assert.equal(actual.f[i].s, marker < 0 ? undefined : frame.layers.slice(0, marker).filter(l => l.spriteIndex >= 0).length);
      const layers = frame.layers.filter(l => l.spriteIndex >= 0); assert.equal(actual.f[i].l.length, layers.length);
      layers.forEach((layer, n) => {
        const l = actual.f[i].l[n];
        assert.deepEqual(l.slice(1, 8), [layer.spriteType, layer.offsetX, layer.offsetY, layer.mirror ? 1 : 0, layer.scaleX, layer.scaleY, layer.rotation]);
        const expected = originalSpr.frames[layer.spriteIndex + (layer.spriteType ? originalSpr.indexedCount : 0)];
        const decoded = object.sprite.frames[l[0] + (l[1] ? object.sprite.indexedCount : 0)];
        assert.deepEqual(decoded, expected); sourcePixels++;
      }); frames++;
    }); golden++;
  }
}
const repeat = buildAppearance({ ...options, out: join(out, 'store-a') }); assert.equal(repeat.state.written, 0);
const b = buildAppearance({ ...options, out: join(out, 'store-b') }); assert.equal(a.rootRel, b.rootRel);
function snapshot(dir) {
  return readdirSync(dir, { withFileTypes: true, recursive: true }).filter(f => f.isFile()).map(f => {
    const file = join(f.parentPath, f.name); assert(file.endsWith('.br'));
    return [file.slice(dir.length).replaceAll('\\', '/'), sha256(readFileSync(file))];
  }).sort(([a], [b]) => a.localeCompare(b, 'en'));
}
const files = snapshot(join(out, 'store-a')); assert.deepEqual(files, snapshot(join(out, 'store-b')));
const result = { pass: true, selection, client, inventorySha256: sha256(inventoryBytes), oracleSha256: sha256(readFileSync(args.oracle)), rootRel: a.rootRel,
  assets: assets.length, entries: a.sources.length, goldenDirections: golden, goldenFrames: frames, goldenLayers: sourcePixels,
  files: a.state.files, bytes: a.state.bytes, uniqueObjects: loaded.objects.size, missing: a.missing, written: repeat.state.written,
  exceptions: a.exceptions, splits: a.splits, deterministic: true, rss: process.memoryUsage().rss, maxRss: process.resourceUsage().maxRSS * 1024, fileHashes: files, sources: sourcePaths };
writeFileSync(join(out, 'build-report.json'), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({ ...result, fileHashes: undefined, sources: undefined }));
