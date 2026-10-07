#!/usr/bin/env node
// Read-only inspection of the user-provided private source tree. No staging,
// copying or transcoding. The JSON record contains metadata and hashes only.
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function buildAuctionAssetRecord(root) {
  root = realpathSync(root);
  const manifestBytes = readFileSync(path.join(root, 'manifest.json'));
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  const fail = (reason) => { throw new Error(`AUCTION_ASSETS_${reason}`); };
  const sins = ['pride', 'wrath', 'envy', 'greed', 'lust', 'gluttony', 'sloth'];
  if (manifest.schemaVersion !== 1 || manifest.weekdayTimezone !== 'Asia/Taipei' || manifest.sins?.length !== 7 ||
      manifest.bgm?.tracks?.length !== 7 || manifest.bgm?.cycle?.length !== 7) fail('MANIFEST_INVALID');
  const tracks = manifest.bgm.tracks;
  const ids = tracks.map((track) => track.id);
  if (new Set(ids).size !== 7 || new Set(manifest.bgm.cycle).size !== 7 || manifest.bgm.cycle.some((id) => !ids.includes(id))) fail('CYCLE_INVALID');
  const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
  const files = [];
  const add = (relative, role) => {
    if (typeof relative !== 'string' || path.isAbsolute(relative)) fail('PATH_INVALID');
    const absolute = realpathSync(path.resolve(root, relative));
    const rel = path.relative(root, absolute);
    if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) fail('PATH_ESCAPE');
    const info = statSync(absolute);
    if (!info.isFile() || info.size === 0) fail('EMPTY_FILE');
    files.push({ path: relative.replaceAll('\\', '/'), role, bytes: info.size, sha256: sha(readFileSync(absolute)),
      sourceKind: role === 'bgm' ? 'USER_PROVIDED_AUDIO' : 'USER_PROVIDED_GENERATED_VISUAL' });
  };
  for (const [index, sin] of manifest.sins.entries()) {
    if (sin.weekday !== index + 1 || sin.id !== sins[index] || !ids.includes(sin.bgm) ||
        sin.playOrder?.length !== 7 || new Set(sin.playOrder).size !== 7 || sin.playOrder[0] !== sin.bgm) fail('WEEKDAY_INVALID');
    const start = manifest.bgm.cycle.indexOf(sin.bgm);
    if (sin.playOrder.some((id, i) => id !== manifest.bgm.cycle[(start + i) % 7])) fail('PLAY_ORDER_INVALID');
    add(sin.video, 'video'); add(sin.poster, 'poster');
  }
  for (const track of tracks) {
    if (!Number.isFinite(track.playbackGain) || track.playbackGain <= 0 || track.playbackGain > 1) fail('GAIN_INVALID');
    add(track.file, 'bgm');
  }
  add('manifest.json', 'manifest');
  files.find((file) => file.role === 'manifest').sourceKind = 'USER_PROVIDED_MANIFEST';
  if (new Set(files.map((file) => file.path)).size !== 22) fail('DUPLICATE_PATH');
  files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  return { record: 'WORLD_TREE_AUCTION_V1_PRIVATE_ASSETS', schemaVersion: 1, publicGitTracked: false,
    manifestSha256: sha(manifestBytes), fileCount: files.length, totalBytes: files.reduce((sum, file) => sum + file.bytes, 0),
    assetTreeSha256: sha(files.map((file) => `${file.path}\0${file.bytes}\0${file.sha256}\n`).join('')),
    verification: 'FILE_EXISTENCE_SIZE_SHA256_AND_WEEKDAY_PLAYLIST_ONLY',
    mediaDecode: 'NOT_MEASURED', redistributionLicense: 'NOT_VERIFIED',
    weekdayTimezone: manifest.weekdayTimezone,
    weekdays: manifest.sins.map(({ weekday, id, name, bgm, playOrder }) => ({ weekday, id, name, bgm, playOrder })), files };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const option = (key) => args[args.indexOf(key) + 1];
  if (!args.includes('--assets')) throw new Error('Usage: --assets <private root> [--out <record.json>]');
  const record = buildAuctionAssetRecord(option('--assets'));
  if (args.includes('--out')) writeFileSync(option('--out'), JSON.stringify(record, null, 2) + '\n');
  console.log(JSON.stringify({ fileCount: record.fileCount, totalBytes: record.totalBytes, assetTreeSha256: record.assetTreeSha256 }));
}
