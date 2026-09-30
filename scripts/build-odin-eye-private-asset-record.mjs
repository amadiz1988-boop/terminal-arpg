#!/usr/bin/env node
// Records and stages the private runtime assets of 奧丁之眼 (rift viewer).
// They are licensed-client derivatives (data0.grf ACT/SPR) and owner-provided
// reference derivatives, so they never enter public Git. The record lists every
// runtime path with size and SHA-256; the staged bundle mirrors those paths for
// the governed private delivery into Production.
//   node scripts/build-odin-eye-private-asset-record.mjs --assets <checkout with the files> [--stage <empty dir>]
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const option = (name) => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : null; };
const assetRoot = path.resolve(option('--assets') ?? '.');
const stage = option('--stage') ? path.resolve(option('--stage')) : null;
const production = path.resolve('C:/Users/Administrator/ghost-island-production').toLowerCase();
if (stage && (fs.existsSync(stage) || stage.toLowerCase().startsWith(production))) throw new Error('unsafe_or_existing_stage');

const groups = [
  { root: 'public/ro/client/monster-actions', kind: 'AUTHORIZED_CLIENT_DERIVATIVE', generator: 'scripts/extract-ro-monster-actions.ps1 + scripts/build-ro-monster-actions.mjs' },
  { root: 'public/ro/client/rift-actions', kind: 'AUTHORIZED_CLIENT_DERIVATIVE', generator: 'scripts/extract-ro-character-actions.ps1 + scripts/build-ro-rift-character-actions.mjs' },
  { root: 'ops/ro-stack/dashboard/assets/odin-eye', kind: 'USER_PROVIDED_REFERENCE_DERIVATIVE', generator: 'imagegen from owner-provided references; see ops/ro-stack/dashboard/assets/odin-eye/SOURCE.md', only: /^[abc]-closed\.png$/ },
];
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
  entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)]);
const files = [];
for (const group of groups) {
  const absolute = path.join(assetRoot, group.root);
  for (const file of walk(absolute)) {
    const relative = path.relative(assetRoot, file).split(path.sep).join('/');
    if (group.only && !group.only.test(path.basename(file))) continue;
    const bytes = fs.readFileSync(file);
    files.push({ path: relative, size: bytes.length, sha256: sha256(bytes).toUpperCase(), source_kind: group.kind });
  }
}
files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
const tree = sha256(files.map((file) => file.path + '\0' + file.size + '\0' + file.sha256.toLowerCase() + '\n').join(''));
const record = {
  record: 'ODIN_EYE_RIFT_V1_PRIVATE_ASSETS',
  file_count: files.length,
  total_bytes: files.reduce((sum, file) => sum + file.size, 0),
  asset_tree_sha256: tree,
  public_git_tracked: false,
  source_archive: { name: 'data0.grf', sha256: '913402ace1d3c67818b4f070650a07eb157a6d62df9e394d596d59b4c7e6678a' },
  groups: groups.map(({ root, kind, generator }) => ({ root, source_kind: kind, generator, file_count: files.filter((file) => file.path.startsWith(root + '/')).length })),
  runtime_degradation: 'Without these files the eye still opens: monsters show as mist, the character uses the tracked showcase body, the closed eye icon is blank.',
  files,
};
fs.writeFileSync('docs/project-control/odin-eye-rift-v1-private-assets.json', JSON.stringify(record, null, 2) + '\n');
if (stage) {
  for (const file of files) {
    const target = path.join(stage, ...file.path.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(assetRoot, ...file.path.split('/')), target, fs.constants.COPYFILE_EXCL);
    if (sha256(fs.readFileSync(target)).toUpperCase() !== file.sha256) throw new Error('stage_hash_mismatch:' + file.path);
  }
  fs.writeFileSync(path.join(stage, 'odin-eye-rift-v1-private-assets.json'), JSON.stringify(record, null, 2) + '\n');
}
console.log(JSON.stringify({ file_count: record.file_count, total_bytes: record.total_bytes, asset_tree_sha256: tree, stage }));
