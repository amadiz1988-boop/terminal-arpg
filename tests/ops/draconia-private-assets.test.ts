// Exercises the existing authenticated private-media handler; no new media route or production reads.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync, mkdtempSync, mkdirSync, copyFileSync, writeFileSync, rmSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {it} from 'vitest';
import {handleAuctionAssetRequest} from '../../ops/ro-stack/auction-media.mjs';
import {validateManifest} from '../../scripts/materialize-web-runtime-assets.mjs';
type Inventory = typeof import('../../docs/project-control/world-tree-auction-v1-private-assets.json');
const record: Inventory = JSON.parse(readFileSync(new URL('../../docs/project-control/world-tree-auction-v1-private-assets.json', import.meta.url), 'utf8'));
const root = (await import('../../scripts/lib/auction-asset-root.mjs')).resolveAuctionAssetRoot();
const sha = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
const out = () => ({status: 0, headers: {} as Record<string, string>, body: undefined as Buffer | undefined, writeHead(status: number, headers: Record<string, string>) { this.status = status; this.headers = headers; }, end(body?: Buffer) { this.body = body; }});
const isBreakout = (row: Inventory['files'][number]) => /-shock-cutout-v[34]\.png$/.test(row.path);
const added = record.files.filter(row => row.path.startsWith('npcs/') || isBreakout(row));
// 10/30 package (Draconia v4, Dracolina, the v3 chest-tap clip, and their own manifest npcs/draconia-manifest-r4.json): new rows only, nothing existing is touched. The older groups below stay
// pinned on the 42-row tree they were written for, so every older hash still has to hold with the new rows left out.
// 11/02 package (the 25-character lobby batch: six files each and its own manifest npcs/lobby-batch25-manifest.json): new rows only again; the ids are the delivery's batch.json.
const BATCH_IDS = ['freyja', 'skadi', 'idunn', 'hel', 'amaterasu', 'benzaiten', 'change', 'zhinu', 'isis', 'bastet', 'sekhmet', 'hathor', 'maat', 'nephthys', 'anubis', 'horus', 'lubu', 'zhuge', 'nobunaga', 'honda', 'gilgamesh', 'pandora', 'pandora_dark', 'lucifer_angel', 'lucifer_demon'];
const isBatchPackage = (row: Inventory['files'][number]) => ['npcs/lobby-batch25-manifest.json', 'npcs/lobby-batch25-manifest-r2.json'].includes(row.path) || BATCH_IDS.some(id => row.path.startsWith(`npcs/${id}/`));
// 11/02 batch 2 (七大罪 x7 on new material: five files each and its own manifest npcs/lobby-batch2-manifest.json): new rows only again.
const BATCH2_IDS = ['pride', 'wrath', 'envy', 'greed', 'lust', 'gluttony', 'sloth'];
const isBatch2Package = (row: Inventory['files'][number]) => row.path === 'npcs/lobby-batch2-manifest.json' || BATCH2_IDS.some(id => row.path.startsWith(`npcs/${id}/`));
// 11/03 lobby list thumbnails (88x56 WebP derived from the posters by scripts/gen-lobby-thumbs.mjs): new rows only, no existing row is touched.
const isThumbPackage = (row: Inventory['files'][number]) => row.path.startsWith('npcs/thumbs/');
const LUCKY_IDS = ['lg_bishamonten', 'lg_daikokuten', 'lg_fukurokuju', 'lg_benzaiten', 'lg_ebisu', 'lg_jurojin', 'lg_hotei', 'lg_zerofuku'];
const isLuckyPackage = (row: Inventory['files'][number]) => row.path === 'npcs/lobby-lucky-gods-manifest.json' || LUCKY_IDS.some(id => row.path.startsWith(`npcs/${id}/`));
// 12/05 town explore loading screens (11 user-licensed JPEGs, loading/): new rows only again.
// 12/05 R3: 14 landscape loading screens (l01-l05, l07-l09, l17-l22; hold/ l06, l10-l16 never) and the list with each picture's size, new rows only.
const LOADING_ROWS = [...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(n => `c${String(n).padStart(2, '0')}`), ...[1, 2, 3, 4, 5, 7, 8, 9, 17, 18, 19, 20, 21, 22].map(n => `l${String(n).padStart(2, '0')}`)]
  .map(id => `loading/loading-${id}.jpg`).concat('loading/loading-manifest.json');
const isLoadingPackage = (row: Inventory['files'][number]) => LOADING_ROWS.includes(row.path);
// 12/24 re-encoded films: a new row beside each original (anim.mp4 -> anim.<16 hex>.mp4), named by layout.films; the originals stay.
const isSlimFilm = (row: Inventory['files'][number]) => /\.[0-9a-f]{16}\.mp4$/.test(row.path);
const isNewPackage = (row: Inventory['files'][number]) => isLoadingPackage(row) || isSlimFilm(row) || isThumbPackage(row) || /^npcs\/(makeup-v4|dracolina)\//.test(row.path) || row.path === 'npcs/makeup-v3/wobble-bust-shy.mp4' || row.path === 'npcs/draconia-manifest-r4.json' || isBatchPackage(row) || isBatch2Package(row) || isLuckyPackage(row) || row.path === 'npcs/lobby-heroes-manifest.json' || /^npcs\/hero_(odin|qinshihuang|tesla|kojiro|satan|shakya)\//.test(row.path) || row.path === 'npcs/lobby-xian-manifest.json' || row.path.startsWith('npcs/blueberry/') || row.path === 'npcs/lobby-guifei-manifest.json' || row.path.startsWith('npcs/guifei/') || row.path === 'npcs/lobby-xian-manifest-r2.json' || row.path.startsWith('npcs/strawberry/') || row.path.startsWith('npcs/grape/');
const before = record.files.filter(row => !isNewPackage(row));
const addedBefore = before.filter(row => row.path.startsWith('npcs/') || isBreakout(row));

it('inventory preserves original 22, r1 31 and r2 40 rows and admits exactly two r3 cutouts with exact bytes/hash', () => {
  const r1 = before.filter(row => !isBreakout(row));
  const r2 = before.filter(row => !row.path.endsWith('-shock-cutout-v4.png'));
  const original = r1.filter(row => !row.path.startsWith('npcs/'));
  assert.equal(r2.length, 40);
  assert.equal(sha(r2.map(row => `${row.path}\0${row.bytes}\0${row.sha256}\n`).join('')), '1723b9205cdaea94fc152a7de98af10b91ceecb94314a1c6ff2456c1833c220f');
  assert.equal(original.length, 22); assert.equal(r1.length, 31); assert.equal(before.length, 42); assert.equal(record.fileCount, 486); assert.equal(record.files.length, 486); assert.equal(record.files.filter(isNewPackage).length, 444); assert.deepEqual(record.files.filter(row => row.path.startsWith('loading/')).map(row => row.path).sort(), [...LOADING_ROWS].sort()); assert.equal(addedBefore.length, 20); assert.equal(added.length, 432);
  assert.equal(sha(r1.map(row => `${row.path}\0${row.bytes}\0${row.sha256}\n`).join('')), '083c6a7eaba8485a4718d693f347f76aa967a2409b139dff2395726e0e64744d');
  assert.equal(record.files.filter(isBreakout).length, 11);
  assert.equal(record.files.find(row => row.path === 'npcs/draconia-manifest-r4.json')?.sha256, 'eb38fbe98868d44c64dc28dc6b59f3177be819affe231741c87a6a6ec3354010');
  assert.equal(sha(original.map(row => `${row.path}\0${row.bytes}\0${row.sha256}\n`).join('')), '67f45d8dd6640620b4723bb404eaa2bae132cf0564794070c0d390679c4b1cc1');
  assert.equal(record.manifestSha256, '83efbf99ca436e9753f80fd2dae12167efd624f1ddb293d02e269efbc11e31d7');
  for (const row of record.files) { const bytes = readFileSync(join(root, row.path)); assert.equal(bytes.length, row.bytes, row.path); assert.equal(sha(bytes), row.sha256, row.path); }
  assert.equal(record.totalBytes, 818669781);
  assert.equal(sha(record.files.map(row => `${row.path}\0${row.bytes}\0${row.sha256}\n`).join('')), record.assetTreeSha256);
  assert.ok(added.every(row => !/gen\.py|film\.py|check|greet/.test(row.path)));
});

it('every layout.films entry has its original and its re-encoded row, the name is the bytes, and it is smaller', () => {
  const films = (JSON.parse(readFileSync(new URL('../../ops/ro-stack/dashboard/lobby-showcase-layout.json', import.meta.url), 'utf8')) as {films: Record<string, string>}).films;
  const rows = new Map(record.files.map(row => [row.path, row]));
  for (const [path, hash] of Object.entries(films)) {
    const old = rows.get(path), slim = rows.get(path.replace(/\.mp4$/, `.${hash}.mp4`));
    assert.ok(old && slim, path); assert.ok(slim.sha256.startsWith(hash), path); assert.ok(slim.bytes < old.bytes * 0.86, path);
  }
  assert.equal(record.files.filter(isSlimFilm).length, Object.keys(films).length);
});

it('the materializer admits the new content-addressed private package without weakening provenance', () => {
  const prefix = `.local/ro-stack/private-assets/auction/${record.assetTreeSha256}/`;
  const assets = record.files.map(row => {
    const extension = /\.[^.]+$/.exec(row.path);
    assert.ok(extension, `${row.path}: inventory asset has an extension`);
    return {relative_path: prefix + row.path, size: row.bytes, sha256: row.sha256, extension: extension[0], required_for_web_runtime: true, source_class: 'PRIVATE_PACKAGE_REQUIRED', source_provenance: {kind: 'AUCTION_PRIVATE_RECORD_V1'}};
  });
  const tree = sha(assets.map(row => `${row.relative_path}\0${row.size}\0${row.sha256}\n`).join(''));
  const manifest = {schema_version: 1, assets, asset_count: assets.length, package_required_asset_count: assets.length, source_class_counts: {AUTHORIZED_CLIENT_SOURCE: 0, PRIVATE_PACKAGE_REQUIRED: assets.length}, expected_package_tree_sha256: tree};
  assert.equal(validateManifest(manifest), tree);
  const wrong = structuredClone(manifest); wrong.assets[0].source_provenance.kind = 'UNVERIFIED';
  assert.throws(() => validateManifest(wrong), /auction_asset_identity/);
});

it.each(added.map(row => [row.path, row] as const))('%s keeps login, private no-cache, strong ETag and Range on the existing route', async (name, row) => {
  const req = {method: 'GET', headers: {}};
  await assert.rejects(handleAuctionAssetRequest(req, out(), null, name, root), error => typeof error === 'object' && error !== null && 'status' in error && error.status === 401);
  const response = out(); await handleAuctionAssetRequest(req, response, {id: 1}, name, root);
  assert.equal(response.status, 200); assert.equal(response.headers['Cache-Control'], isSlimFilm(row) ? 'private, max-age=31536000, immutable' : 'private, no-cache', 'a film named by its own bytes is kept a year (G8L-211 C18); a plain name without ?v= validates'); assert.equal(response.headers.ETag, `"${row.sha256}"`); assert.ok(response.body, 'successful asset response has a body'); assert.equal(response.body.length, row.bytes);
  const cached = out(); await handleAuctionAssetRequest({method: 'GET', headers: {'if-none-match': `W/"${row.sha256}"`}}, cached, {id: 1}, name, root);
  assert.equal(cached.status, 304); assert.equal(cached.body, undefined);
  const range = out(); await handleAuctionAssetRequest({method: 'GET', headers: {range: 'bytes=0-31'}}, range, {id: 1}, name, root);
  assert.equal(range.status, 206); assert.ok(range.body, 'partial asset response has a body'); assert.equal(range.body.length, 32); assert.equal(range.headers['Content-Range'], `bytes 0-31/${row.bytes}`);
});

it('changed Draconia bytes fail closed with 503, not a false 304', async () => {
  const temp = mkdtempSync(join(process.env.G211_TEST_TMP_ROOT || resolve('..'), 'draconia-drift-'));
  try {
    const name = 'npcs/draconia-manifest.json', file = join(temp, name); mkdirSync(dirname(file), {recursive: true}); copyFileSync(join(root, name), file);
    const first = out(); await handleAuctionAssetRequest({method: 'GET', headers: {}}, first, {id: 1}, name, temp);
    writeFileSync(file, 'changed');
    await assert.rejects(handleAuctionAssetRequest({method: 'GET', headers: {'if-none-match': first.headers.ETag}}, out(), {id: 1}, name, temp), error => typeof error === 'object' && error !== null && 'status' in error && error.status === 503);
  } finally { rmSync(temp, {recursive: true, force: true}); }
});
