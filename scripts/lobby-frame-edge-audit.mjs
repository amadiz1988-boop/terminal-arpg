#!/usr/bin/env node
// G8L-211 manual audit. No product/test/asset changes, no production config/runtime.
// node scripts/lobby-frame-edge-audit.mjs --mode original --image <original.png> --out <evidence>
// node scripts/lobby-frame-edge-audit.mjs --mode alpha --asset-root <private-tree> --out <evidence>
// node scripts/lobby-frame-edge-audit.mjs --mode capture --asset-root <private-tree> --out <evidence> --phase before --base <sha> [--start 0 --limit 10] [--only change:v1,pride]
// Repeat capture with --phase after, SAME base/inputs/detector; then --mode compare --out <evidence>.
// rc: 0 measured (NOT product PASS); 1 incomplete/error; compare 2 nonzero after, 0 all covered/compatible/zero.
import fs from 'node:fs/promises';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {execFileSync} from 'node:child_process';
import {detector, json, csv, sha, alphaScan, originalScan} from './lib/lobby-frame-edge-scan.mjs';

const {values: args} = parseArgs({options: Object.fromEntries(['mode', 'image', 'out', 'asset-root', 'phase', 'base', 'start', 'limit', 'only'].map(name => [name, {type: 'string'}]))});
const repo = path.resolve(import.meta.dirname, '..'), out = path.resolve(args.out ?? '.');
const git = (...argv) => execFileSync('git', ['-C', repo, ...argv], {encoding: 'utf8'}).trim();
const head = git('rev-parse', 'HEAD'), base = args.base ?? head;
const assetRoot = path.resolve(args['asset-root'] ?? process.env.G8L_AUCTION_ASSET_ROOT ?? '.');
const manifestFiles = ['manifest.json', 'npcs/draconia-manifest.json', 'npcs/draconia-manifest-r4.json', 'npcs/lobby-batch25-manifest-r2.json', 'npcs/lobby-batch2-manifest.json', 'npcs/lobby-lucky-gods-manifest.json'];
const readJson = async file => JSON.parse(await fs.readFile(file, 'utf8'));
const toolFiles = ['scripts/lobby-frame-edge-audit.mjs', 'scripts/lib/lobby-frame-edge-scan.mjs', 'scripts/lib/lobby-frame-edge-browser.mjs'];
const sourceFiles = ['index.html', 'app.js', 'film-stage.mjs', 'lobby-stage.mjs', 'lobby-stage.css', 'lobby-npc-registry.mjs'];
const sourceHashes = await Promise.all(sourceFiles.map(async file => ({file, sha256: sha(await fs.readFile(path.join(repo, 'ops/ro-stack/dashboard', file)))})));
const detectorHash = sha(await fs.readFile(path.join(repo, toolFiles[1])));
await fs.mkdir(out, {recursive: true});

async function inventory() {
  if (!args['asset-root'] && !process.env.G8L_AUCTION_ASSET_ROOT) throw Error('EXPLICIT_ASSET_ROOT_REQUIRED');
  const layoutFile = path.join(repo, 'ops/ro-stack/dashboard/lobby-showcase-layout.json'), layout = await readJson(layoutFile);
  const manifests = await Promise.all(manifestFiles.map(async file => ({file, sha256: sha(await fs.readFile(path.join(assetRoot, file))), value: await readJson(path.join(assetRoot, file))})));
  const entries = [];
  for (const group of ['sins', 'npcs']) for (const [id, entry] of Object.entries(layout[group])) {
    if (!entry.shockCutout) continue;
    const found = manifests.flatMap(({file, value}) => (group === 'sins' ? value.sins ?? [] : value.npcs ?? []).filter(item => (item.id === 'benzaiten:v1' ? 'otohime:v1' : item.id) === id).map(item => ({item, file, sharedTimeline: value.timeline})));
    if (found.length !== 1) throw Error(`MANIFEST_MATCH ${id} ${found.length}`);
    const {item, file, sharedTimeline} = found[0], absoluteCutout = path.resolve(assetRoot, entry.shockCutout);
    if (!absoluteCutout.startsWith(assetRoot + path.sep)) throw Error('CUTOUT_PATH_ESCAPE');
    await fs.access(absoluteCutout); await fs.access(path.join(assetRoot, item.video));
    const inputHashes = {cutoutSha256: sha(await fs.readFile(absoluteCutout)), videoSha256: sha(await fs.readFile(path.join(assetRoot, item.video)))};
    entries.push({id, group, head, name: layout.displayNames?.[id] ?? item.name, cutout: entry.shockCutout, absoluteCutout, video: item.video, poster: item.poster, manifest: file, timeline: item.timeline ?? sharedTimeline, layout: entry, inputHashes});
  }
  const value = {head, base, detector, detectorHash, sourceHashes, toolHashes: await Promise.all(toolFiles.map(async file => ({file, sha256: sha(await fs.readFile(path.join(repo, file)))}))), layoutSha256: sha(await fs.readFile(layoutFile)), assetRoot,
    expectedInPrompt: 47, actual: entries.length, counts: {sins: entries.filter(e => e.group === 'sins').length, npcs: entries.filter(e => e.group === 'npcs').length},
    manifestHashes: manifests.map(({value: _value, ...rest}) => rest), entries, note: 'Inventory is authoritative for this checked-out layout, not the prompt count. Legacy sins use the real optional-manifest fallback menu during capture.'};
  await json(path.join(out, 'inventory-' + (args.phase ?? args.mode) + '.json'), value); return value;
}

async function records(phase) {
  const dir = path.join(out, phase), files = await fs.readdir(dir).catch(() => []);
  return Promise.all(files.filter(file => file.endsWith('.json')).map(file => readJson(path.join(dir, file))));
}
async function summarize(phase, inv) {
  const all = await records(phase), rows = all.map(row => ({id: row.id, safe: row.safe, status: row.status, head: row.head, base: row.base, presentedTime: row.presented?.mediaTime, standardEdges: row.standard?.edges.length, filmEdges: row.film?.edges.length, scale: row.geometry?.scale, cutoutVisible: row.cutoutVisible, pageErrors: row.pageErrors?.join(';'), missingAssets: row.missingAssets?.join(';'), error: row.error}));
  await csv(path.join(out, phase + '-summary.csv'), rows);
  await csv(path.join(out, phase + '-lines.csv'), all.flatMap(row => ['standard', 'film'].flatMap(channel => (row[channel]?.edges ?? []).map(edge => ({id: row.id, safe: row.safe, channel, ...edge})))));
  const complete = inv.entries.every(e => all.some(r => r.id === e.id && r.safe && r.status === 'measured'));
  const cleanRuntime = all.every(r => r.status === 'measured' && !r.pageErrors.length && !r.missingAssets.length);
  await json(path.join(out, phase + '-summary.json'), {head, base, detector, detectorHash, expected: inv.actual, captured: all.filter(r => r.safe && r.status === 'measured').length, complete, cleanRuntime, rows});
  console.log(JSON.stringify({phase, complete, cleanRuntime, expected: inv.actual, rows: rows.length}));
  return {complete, cleanRuntime};
}

async function compare() {
  const before = await records('before'), after = await records('after');
  const inv = await readJson(path.join(out, 'inventory-before.json'));
  const rows = inv.entries.map(entry => {
    const b = before.find(row => row.id === entry.id && row.safe), a = after.find(row => row.id === entry.id && row.safe);
    const compatible = b?.status === 'measured' && a?.status === 'measured' && b.detectorHash === detectorHash && a.detectorHash === detectorHash && b.base === a.base && b.assets.videoSha256 === a.assets.videoSha256 && b.assets.cutoutSha256 === a.assets.cutoutSha256 && Math.abs(b.presented.mediaTime - a.presented.mediaTime) < 0.035;
    const coversStage = row => { const v = row?.geometry?.video, s = row?.geometry?.stage; return !!v && v.x <= s.x + 0.1 && v.y <= s.y + 0.1 && v.right >= s.right - 0.1 && v.bottom >= s.bottom - 0.1; };
    return {id: entry.id, before: b?.film?.edges.length, after: a?.film?.edges.length, beforeStandard: b?.standard?.edges.length, afterStandard: a?.standard?.edges.length, compatible: !!compatible, afterRuntimeClean: !!a && !a.pageErrors?.length && !a.missingAssets?.length, afterCutoutVisible: a?.cutoutVisible, beforeCoversStage: coversStage(b), afterCoversStage: coversStage(a)};
  });
  const afterInventory = await readJson(path.join(out, 'inventory-after.json'));
  const sameDetector = inv.detectorHash === afterInventory.detectorHash && inv.detectorHash === detectorHash;
  const sameLayout = inv.layoutSha256 === afterInventory.layoutSha256;
  const sameTool = JSON.stringify(inv.toolHashes) === JSON.stringify(afterInventory.toolHashes);
  const noSafe = after.find(row => row.id === 'change:v1' && !row.safe);
  const noSafeComplete = noSafe?.status === 'measured' && noSafe.detectorHash === detectorHash && noSafe.cutoutVisible && noSafe.film.edges.length === 0 && !noSafe.pageErrors.length && !noSafe.missingAssets.length;
  const passed = sameDetector && sameLayout && sameTool && noSafeComplete && rows.length === afterInventory.actual && rows.every(row => row.compatible && row.after === 0 && row.afterRuntimeClean && row.afterCutoutVisible && row.afterCoversStage);
  await csv(path.join(out, 'comparison.csv'), rows); await json(path.join(out, 'comparison.json'), {passed: !!passed, sameDetector, sameLayout, sameTool, noSafeComplete: !!noSafeComplete, detector, rows, note: 'No natural/alpha/UI-free line exemptions. Nonzero after never yields PASS. Full video coverage is independently required because occlusion/low contrast can cause pixel false negatives.'});
  console.log(JSON.stringify({passed: !!passed, sameDetector, sameLayout, sameTool, noSafeComplete: !!noSafeComplete, rows: rows.length})); process.exitCode = passed ? 0 : 2;
}

try {
  if (args.mode === 'original') {
    if (!args.image) throw Error('--image required');
    await originalScan(path.resolve(args.image), out);
  } else if (args.mode === 'compare') await compare();
  else if (['alpha', 'inventory', 'capture'].includes(args.mode)) {
    const inv = await inventory(); console.log(JSON.stringify({head, base, inventory: inv.actual, counts: inv.counts}));
    if (args.mode === 'alpha') console.log(JSON.stringify(await alphaScan(inv.entries, out)));
    if (args.mode === 'capture') {
      if (!['before', 'after'].includes(args.phase)) throw Error('--phase before|after required');
      const start = Number(args.start ?? 0), limit = Number(args.limit ?? inv.actual);
      const entries = inv.entries.filter(e => !args.only || args.only.split(',').includes(e.id)).slice(start, start + limit);
      if (!entries.length) throw Error('EMPTY_CAPTURE_SELECTION');
      const fingerprint = sha(JSON.stringify({head, base, layout: inv.layoutSha256, toolHashes: inv.toolHashes, sourceHashes, manifestHashes: inv.manifestHashes, inputs: inv.entries.map(e => e.inputHashes), assetRoot, detector}));
      const {capture} = await import('./lib/lobby-frame-edge-browser.mjs');
      await capture(entries, {repo, assetRoot, out, phase: args.phase, base, fingerprint, detectorHash, sourceHashes});
      const summary = await summarize(args.phase, inv);
      const chosen = await records(args.phase);
      if (!summary.cleanRuntime || entries.some(e => !chosen.some(r => r.id === e.id && r.safe && r.status === 'measured'))) process.exitCode = 1;
      // An intentionally partial chunk can finish rc0; summary.complete must be true for coverage.
    }
  } else throw Error('--mode original|inventory|alpha|capture|compare required');
} catch (error) { console.error(error.stack); process.exitCode = 1; }
