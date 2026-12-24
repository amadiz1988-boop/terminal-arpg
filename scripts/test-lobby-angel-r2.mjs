// Angel r2 (11/03): registered media are the delivered bytes; the shock cutout and the demon stay as they were.
// Oracles are the read-only delivery files and the fixture's literals, not values derived from the registry under test.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {resolveAuctionAssetRoot} from './lib/auction-asset-root.mjs';
const fixture = JSON.parse(readFileSync(new URL('./fixtures/lobby-angel-r2.json', import.meta.url), 'utf8'));
const record = JSON.parse(readFileSync(new URL('../docs/project-control/world-tree-auction-v1-private-assets.json', import.meta.url), 'utf8'));
const layout = JSON.parse(readFileSync(new URL('../ops/ro-stack/dashboard/lobby-showcase-layout.json', import.meta.url), 'utf8'));
const registrySource = readFileSync(new URL('../ops/ro-stack/dashboard/lobby-npc-registry.mjs', import.meta.url), 'utf8');
const root = resolveAuctionAssetRoot();
const delivery = process.env.G8L_ANGEL_R2_DELIVERY || 'E:/ghost-island-research/runs/2026-11-01-lucifer_angel/out-r2';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const rowOf = name => record.files.find(row => row.path === name);
const manifestRow = record.files.find(row => row.path === 'npcs/lobby-batch25-manifest-r2.json');
const manifestBytes = readFileSync(path.join(root, 'npcs/lobby-batch25-manifest-r2.json'));
const manifest = JSON.parse(manifestBytes);
const oldManifest = JSON.parse(readFileSync(path.join(root, 'npcs/lobby-batch25-manifest.json')));
const entry = (m, id) => m.npcs.find(npc => npc.id === id);

test('the three registered r2 files are exactly the delivered files', () => {
  for (const {delivery: file, path: name} of fixture.media) {
    const want = readFileSync(path.join(delivery, file)), row = rowOf(name);
    assert.ok(row, name + ' is in the inventory');
    assert.deepEqual([row.bytes, row.sha256], [want.length, sha(want)], name + ' row = delivery');
    const got = readFileSync(path.join(root, name));
    assert.equal(sha(got), sha(want), name + ' in the tree = delivery');
  }
});

test('the superseded files remain immutable in the additive tree but are not selected for the angel', () => {
  const angel = entry(manifest, 'lucifer_angel:v1');
  for (const [name, hash] of Object.entries(fixture.oldMedia)) {
    assert.equal(rowOf(name)?.sha256, hash, name + ' retains the main inventory row');
    assert.equal(sha(readFileSync(path.join(root, name))), hash, name + ' is unchanged on disk (tree is add-only)');
    assert.ok(![angel.video, angel.poster, ...angel.reactions.map(reaction => reaction.clip)].includes(name), name + ' is superseded');
  }
  assert.equal(rowOf('npcs/lobby-batch25-manifest.json')?.sha256, fixture.oldManifestSha256);
  assert.equal(sha(readFileSync(path.join(root, 'npcs/lobby-batch25-manifest.json'))), fixture.oldManifestSha256);
});

test('the shock cutout is not replaced and the layout still points at it', () => {
  assert.equal(rowOf('npcs/lucifer_angel/shock-cutout.png')?.sha256, fixture.shockCutoutSha256);
  assert.equal(sha(readFileSync(path.join(root, 'npcs/lucifer_angel/shock-cutout.png'))), fixture.shockCutoutSha256);
  assert.equal(sha(readFileSync(path.join(delivery, 'lucifer_angel-shock-cutout-1536.png'))), fixture.shockCutoutSha256);
  assert.equal(layout.npcs['lucifer_angel:v1'].shockCutout, 'npcs/lucifer_angel/shock-cutout.png');
});

test('the r2 manifest names the r2 files for the angel and is the old manifest otherwise; registry and layout read it', () => {
  const angel = entry(manifest, 'lucifer_angel:v1'), was = entry(oldManifest, 'lucifer_angel:v1');
  assert.equal(angel.video, 'npcs/lucifer_angel/anim-r2.mp4');
  assert.equal(angel.poster, 'npcs/lucifer_angel/poster-r2.jpg');
  assert.deepEqual(angel.reactions, [{clip: 'npcs/lucifer_angel/wobble-bust-shy-r2.mp4'}]);
  assert.deepEqual({...angel, video: was.video, poster: was.poster, reactions: was.reactions}, was);
  assert.deepEqual(manifest.npcs.filter(npc => npc.id !== 'lucifer_angel:v1'), oldManifest.npcs.filter(npc => npc.id !== 'lucifer_angel:v1'));
  assert.deepEqual([manifestRow.bytes, manifestRow.sha256], [manifestBytes.length, sha(manifestBytes)]);
  assert.equal(layout.npcManifestBatch25Sha256, sha(manifestBytes));
  assert.ok(registrySource.includes("'npcs/lobby-batch25-manifest-r2.json'") && !registrySource.includes("'npcs/lobby-batch25-manifest.json'"));
});

test('the chest region still fits the r2 shoot setting (chestCenter), and was not moved', () => {
  const [x0, y0, x1, y1] = layout.npcs['lucifer_angel:v1'].reactions[0].region, [cx, cy] = fixture.chestCenter;
  assert.deepEqual([x0, y0, x1, y1], fixture.chestRegion);
  assert.ok(cx > x0 && cx < x1 && cy > y0 && cy < y1, 'chestCenter inside the region');
});

test('lucifer_demon registration is unchanged (record rows, layout entry, manifest entry)', () => {
  const rows = record.files.filter(row => row.path.startsWith('npcs/lucifer_demon/') && !/\.[0-9a-f]{16}\.mp4$/.test(row.path)); // its slimmed copies are added beside the originals
  assert.equal(rows.length, fixture.demon.recordRowCount);
  assert.equal(sha(rows.map(row => `${row.path}\0${row.bytes}\0${row.sha256}\n`).join('')), fixture.demon.recordRowsDigest);
  assert.equal(sha(JSON.stringify(layout.npcs['lucifer_demon:v1'])), fixture.demon.layoutEntrySha256);
  assert.equal(sha(JSON.stringify(entry(manifest, 'lucifer_demon:v1'))), fixture.demon.manifestEntrySha256);
});
