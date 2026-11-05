#!/usr/bin/env node
// Exact private-byte record, like build-gacha-private-asset-record.mjs; never copies licensed assets.
// node scripts/build-ro-monster-private-asset-record.mjs --source <monster-actions-dir> [--execute|--check] [--out <record>]
// Default: dry run. --execute writes only the JSON record. --check is read-only and exits 1 on drift.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {assertDeployablePath} from '../ops/ro-stack/local-ingest-policy.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export function buildMonsterAssetRecord(source) {
  assertDeployablePath(source);
  const manifestBytes = fs.readFileSync(path.join(source, 'manifest.json'));
  const manifest = JSON.parse(manifestBytes);
  if (manifest.schemaVersion !== 1 || !manifest.monsters || !Object.keys(manifest.monsters).length)
    throw Error('MONSTER_MANIFEST_INVALID');
  const names = ['manifest.json'];
  for (const [id, monster] of Object.entries(manifest.monsters)) {
    if (String(monster.mobId) !== id || !/^[a-z0-9_]+\.png$/.test(monster.file) || names.includes(monster.file))
      throw Error('MONSTER_MANIFEST_PATH_INVALID');
    const bytes = fs.readFileSync(path.join(source, monster.file));
    if (sha256(bytes) !== monster.sha256) throw Error('MONSTER_ATLAS_HASH_MISMATCH:' + monster.file);
    names.push(monster.file);
  }
  const actual = fs.readdirSync(source).sort();
  names.sort();
  if (JSON.stringify(actual) !== JSON.stringify(names)) throw Error('MONSTER_ASSET_FILESET_MISMATCH');
  const files = names.map(name => {
    const file = path.join(source, name);
    if (!fs.lstatSync(file).isFile()) throw Error('MONSTER_ASSET_REGULAR_FILE_REQUIRED:' + name);
    const bytes = name === 'manifest.json' ? manifestBytes : fs.readFileSync(file);
    return {path: name, bytes: bytes.length, sha256: sha256(bytes)};
  });
  return {schema: 'odin-monster-actions-private-assets/1',
    source: 'Authorized RO Client ACT/SPR derivatives. Private licensed bytes; not for public Git.',
    sourceRecord: 'e4902ed2183847be731eb8a9ede8fdfd28b40547:docs/project-control/odin-eye-rift-v1-private-assets.json#monster-actions',
    generators: ['scripts/extract-ro-monster-actions.ps1', 'scripts/build-ro-monster-actions.mjs'],
    sourceArchive: manifest.sourceArchive,
    publicRoot: '/ro/client/monster-actions/',
    relativeRoot: 'public/ro/client/monster-actions',
    fileCount: files.length, pngCount: files.length - 1,
    totalBytes: files.reduce((sum, file) => sum + file.bytes, 0),
    // Same NUL-delimited tree format as materialize-web-runtime-assets.mjs, paths relative to this tree.
    assetTreeSha256: sha256(files.map(file => `${file.path}\0${file.bytes}\0${file.sha256}\n`).join('')),
    files};
}

function main(args) {
  const values = {}, modes = new Set();
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    if (key === '--execute' || key === '--check') {modes.add(key); continue;}
    if (!['--source', '--out'].includes(key) || !args[i + 1] || args[i + 1].startsWith('--')) throw Error('MONSTER_RECORD_USAGE');
    values[key] = args[++i];
  }
  if (modes.size > 1) throw Error('MONSTER_RECORD_MODE_CONFLICT');
  const source = path.resolve(values['--source'] || path.join(repo, 'public/ro/client/monster-actions'));
  const out = path.resolve(values['--out'] || path.join(repo, 'docs/project-control/odin-monster-actions-v1-private-assets.json'));
  assertDeployablePath(out);
  // Source assets (including ROIMG) are immutable. Only a separate JSON record may be written.
  if (modes.has('--execute') && (path.relative(source, out) === '' ||
      (!path.relative(source, out).startsWith('..') && !path.isAbsolute(path.relative(source, out)))))
    throw Error('MONSTER_RECORD_SOURCE_WRITE_FORBIDDEN');
  const record = buildMonsterAssetRecord(source), bytes = JSON.stringify(record, null, 1) + '\n';
  if (modes.has('--check') && fs.readFileSync(out, 'utf8').replaceAll('\r\n', '\n') !== bytes) throw Error('MONSTER_ASSET_RECORD_STALE');
  if (modes.has('--execute')) fs.writeFileSync(out, bytes);
  console.log(JSON.stringify({mode: modes.has('--check') ? 'CHECK' : modes.has('--execute') ? 'EXECUTE' : 'DRY_RUN',
    fileCount: record.fileCount, pngCount: record.pngCount, totalBytes: record.totalBytes, assetTreeSha256: record.assetTreeSha256, out}));
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {main(process.argv.slice(2));} catch (error) {console.error(error.message); process.exitCode = 1;}
}
