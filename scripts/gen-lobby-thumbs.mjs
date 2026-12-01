#!/usr/bin/env node
// Small list pictures for the lobby 眾神殿 list, derived from the private posters (the lobby list showed a 1280x854, 260 KB poster in a 44x28 row).
//   node scripts/gen-lobby-thumbs.mjs --check [--root <tree>]            read-only; exit 1 when the layout, the record or the files are stale
//   node scripts/gen-lobby-thumbs.mjs --write --src <ROIMG tree> --out-parent <dir>
//        derives npcs/thumbs/<id>.webp for every showcase poster, adds only those files to a NEW content-addressed tree <out-parent>/<tree sha>/
//        (the source tree is only read; posters are never overwritten), then rewrites layout.thumbs, the private record and the three tree pins.
// A thumbnail is 2x the row (88x56), cover-cropped, WebP, and must stay at or under MAX_BYTES. Nothing here is per-character: every manifest npc with a poster gets one.
import {createHash} from 'node:crypto';
import {constants, copyFileSync, existsSync, linkSync, mkdirSync, readFileSync, statfsSync, writeFileSync} from 'node:fs';
import {evaluate} from './storage-budget-guard.mjs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';

export const MAX_BYTES = 8192, WIDTH = 88, HEIGHT = 56, QUALITY = 70;
export const THUMB_DIR = 'npcs/thumbs/';
export const MANIFESTS = ['npcs/draconia-manifest.json', 'npcs/draconia-manifest-r4.json', 'npcs/lobby-batch25-manifest.json', 'npcs/lobby-batch2-manifest.json', 'npcs/lobby-lucky-gods-manifest.json', 'npcs/lobby-heroes-manifest.json', 'npcs/lobby-xian-manifest-r2.json', 'npcs/lobby-guifei-manifest.json'];
const REPO = fileURLToPath(new URL('..', import.meta.url));
const RECORD = 'docs/project-control/world-tree-auction-v1-private-assets.json';
const LAYOUT = 'ops/ro-stack/dashboard/lobby-showcase-layout.json';
const PINS = ['ops/ro-stack/dashboard-service.ps1', 'ops/ro-stack/stack.config.psd1', 'scripts/materialize-web-runtime-assets.mjs'];
const DEFAULT_ROOT = (await import('./lib/auction-asset-root.mjs')).resolveAuctionAssetRoot();
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const treeSha = files => sha(files.map(row => `${row.path}\0${row.bytes}\0${row.sha256}\n`).join(''));
const readJson = file => JSON.parse(readFileSync(file, 'utf8'));
// Canonical Web ids may retain an immutable source's physical thumbnail name.
export const thumbPath = id => THUMB_DIR + (readJson(join(REPO, LAYOUT)).sources?.[id]?.id ?? id).replace(/[^A-Za-z0-9_-]/g, '-') + '.webp';

// Every showcase the lobby can list: {id, poster}; duplicate manifest ids are dropped, as in the registry.
export function posters(root) {
  const seen = new Map();
  const sourceIds = new Map(Object.entries(readJson(join(REPO, LAYOUT)).sources ?? {}).map(([id, source]) => [source.id, id]));
  for (const file of MANIFESTS) {
    if (!existsSync(join(root, file))) continue;
    for (const npc of readJson(join(root, file)).npcs ?? []) if (typeof npc?.id === 'string' && typeof npc.poster === 'string') seen.set(npc.id, seen.has(npc.id) ? null : npc.poster);
  }
  return [...seen].filter(([, poster]) => poster).map(([sourceId, poster]) => {
    const id = sourceIds.get(sourceId) ?? sourceId;
    return {id, poster, thumb: thumbPath(id)};
  });
}

async function derive(root, poster) {
  const {default: sharp} = await import('sharp');
  return sharp(readFileSync(join(root, poster))).resize(WIDTH, HEIGHT, {fit: 'cover', position: 'attention'}).webp({quality: QUALITY, effort: 6}).toBuffer();
}

// The pins name the admitted tree (path, sha) and its row count in the PowerShell service, the stack config and the materializer.
function repin(text, record) {
  return text
    .replace(/(private-assets\/auction\/)[0-9a-f]{64}/g, (_, head) => head + record.assetTreeSha256)
    .replace(/(assetTreeSha256\s*(?:-cne\s*|!==\s*)')[0-9a-f]{64}/g, (_, head) => head + record.assetTreeSha256)
    .replace(/(fileCount\s*(?:-ne\s*|!==\s*))\d+/g, (_, head) => head + record.fileCount)
    .replace(/(\.Count -ne |files\.length!==)\d+/g, (_, head) => head + record.fileCount);
}

// The layout is edited as text so the rest of the file keeps its hand-kept number formatting (0.0, 1.0).
function withThumbs(text, thumbs) {
  const lines = Object.entries(thumbs).map(([id, path]) => '  ' + JSON.stringify(id) + ': ' + JSON.stringify(path));
  return text.replace(/,\n "thumbs": \{[^}]*\}/, '').replace(/\n\}\n$/, ',\n "thumbs": {\n' + lines.join(',\n') + '\n }\n}\n');
}

export async function build(src) {
  const record = readJson(join(REPO, RECORD));
  const rows = [], thumbs = {}, prior = new Map(record.files.map(row => [row.path, row]));
  for (const item of posters(src)) {
    const bytes = await derive(src, item.poster);
    if (bytes.length > MAX_BYTES) throw new Error(`${item.id}: thumbnail ${bytes.length} bytes is over ${MAX_BYTES}`);
    const old = prior.get(item.thumb);
    if (old && (old.bytes !== bytes.length || old.sha256 !== sha(bytes))) throw new Error(`${item.thumb}: immutable thumbnail differs; use a new source/version path`);
    rows.push({...old, path: item.thumb, bytes: bytes.length, sha256: sha(bytes), role: 'thumb', sourceKind: 'DERIVED_FROM_POSTER', data: bytes});
    thumbs[item.id] = item.thumb;
  }
  // Keep all admitted rows, including historical media/thumbs; this producer only adds new paths.
  const files = [...record.files, ...rows.filter(row => !prior.has(row.path)).map(({data: _data, ...row}) => row)].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const next = {...record, fileCount: files.length, totalBytes: files.reduce((sum, row) => sum + row.bytes, 0), assetTreeSha256: treeSha(files), files};
  return {record: next, thumbs, rows};
}

// Problems with the tree at `root` against the committed record/layout/pins (empty = fine). `regen` also re-derives and compares bytes.
export async function check(root, {regen = true} = {}) {
  const problems = [], record = readJson(join(REPO, RECORD)), layout = readJson(join(REPO, LAYOUT));
  const want = posters(root);
  const rows = new Map(record.files.map(row => [row.path, row]));
  for (const item of want) {
    if (layout.thumbs?.[item.id] !== item.thumb) problems.push(`layout.thumbs[${item.id}] is not ${item.thumb}`);
    const row = rows.get(item.thumb);
    if (!row) { problems.push(`record has no row for ${item.thumb}`); continue; }
    if (!existsSync(join(root, item.thumb))) { problems.push(`missing file ${item.thumb}`); continue; }
    const bytes = readFileSync(join(root, item.thumb));
    if (bytes.length !== row.bytes || sha(bytes) !== row.sha256) problems.push(`${item.thumb} differs from its record row`);
    if (bytes.length > MAX_BYTES) problems.push(`${item.thumb} is ${bytes.length} bytes, over ${MAX_BYTES}`);
    if (regen && !(await derive(root, item.poster).then(fresh => fresh.equals(bytes), () => true))) problems.push(`${item.thumb} is not what the poster derives to now`);
  }
  const wanted = new Set(want.map(item => item.thumb));
  for (const path of rows.keys()) if (path.startsWith(THUMB_DIR) && !wanted.has(path)) problems.push(`record row ${path} has no poster`);
  for (const id of Object.keys(layout.thumbs ?? {})) if (!want.some(item => item.id === id)) problems.push(`layout.thumbs[${id}] has no manifest npc`);
  if (treeSha(record.files) !== record.assetTreeSha256 || record.fileCount !== record.files.length) problems.push('record tree sha / fileCount does not match its rows');
  for (const pin of PINS) if (repin(readFileSync(join(REPO, pin), 'utf8'), record) !== readFileSync(join(REPO, pin), 'utf8')) problems.push(`${pin} pins another tree`);
  return problems;
}

async function main() {
  const {values} = parseArgs({options: {check: {type: 'boolean'}, write: {type: 'boolean'}, root: {type: 'string'}, src: {type: 'string'}, 'out-parent': {type: 'string'}, 'no-regen': {type: 'boolean'}}});
  if (values.write) {
    const src = values.src ?? DEFAULT_ROOT, parent = values['out-parent'];
    if (!parent) throw new Error('--write needs --out-parent');
    const {record, thumbs, rows} = await build(src);
    const out = join(parent, record.assetTreeSha256);
    const derived = new Map(rows.map(row => [row.path, row.data]));
    // Validate before any copy, including existing destinations: never silently accept or overwrite different bytes.
    const matches = (bytes, row) => bytes.length === row.bytes && sha(bytes) === row.sha256;
    for (const row of record.files) {
      if (!matches(derived.get(row.path) ?? readFileSync(join(src, row.path)), row)) throw new Error(`${row.path}: source differs from inventory`);
      if (existsSync(join(out, row.path)) && !matches(readFileSync(join(out, row.path)), row)) throw new Error(`${row.path}: immutable destination differs`);
    }
    let ancestor = parent;
    while (!existsSync(ancestor)) ancestor = dirname(ancestor);
    const disk = statfsSync(ancestor);
    const capacity = evaluate({schema: 'storage-plan-v1', operation: 'worktree', owner: 'gen-lobby-thumbs', scope: 'NON_PRODUCTION', outputRoot: out,
      freeBytes: disk.bavail * disk.bsize, extraBytes: 0, existingReuseChecked: true, files: record.files.filter(row => !existsSync(join(out, row.path)))});
    console.error(JSON.stringify({storagePreflight: capacity}));
    if (capacity.result !== 'PASS') throw new Error('storage-budget-guard blocked thumbnail tree');
    for (const row of record.files) {
      const target = join(out, row.path);
      if (existsSync(target)) continue;
      mkdirSync(dirname(target), {recursive: true});
      const made = derived.get(row.path);
      if (made) writeFileSync(target, made, {flag: 'wx'});
      else try { linkSync(join(src, row.path), target); } catch { copyFileSync(join(src, row.path), target, constants.COPYFILE_EXCL); }
    }
    writeFileSync(join(REPO, RECORD), JSON.stringify(record, null, 2) + '\n');
    writeFileSync(join(REPO, LAYOUT), withThumbs(readFileSync(join(REPO, LAYOUT), 'utf8'), thumbs));
    for (const pin of PINS) writeFileSync(join(REPO, pin), repin(readFileSync(join(REPO, pin), 'utf8'), record));
    console.log(JSON.stringify({tree: out, assetTreeSha256: record.assetTreeSha256, fileCount: record.fileCount, thumbs: rows.length, thumbBytes: rows.reduce((sum, row) => sum + row.bytes, 0)}));
    return;
  }
  const problems = await check(values.root ?? DEFAULT_ROOT, {regen: !values['no-regen']});
  if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
  console.log('lobby thumbs: up to date');
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch(error => { console.error(error.message); process.exit(1); });
