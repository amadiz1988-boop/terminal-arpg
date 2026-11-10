// Independent oracle: tests/fixtures/lobby-xian-assets.json and lobby-xian-fruits-assets.json were captured from the delivery folders, never from the inventory under test.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {it} from 'vitest';
import accepted from '../fixtures/lobby-xian-assets.json';
import fruits from '../fixtures/lobby-xian-fruits-assets.json';
import faceOracle from '../fixtures/lobby-face-measurements.json';
import record from '../../docs/project-control/world-tree-auction-v1-private-assets.json';
import layoutJson from '../../ops/ro-stack/dashboard/lobby-showcase-layout.json';
import {assertPortraitFace} from '../fixtures/lobby-face-framing.mjs';

const root = (await import('../../scripts/lib/auction-asset-root.mjs')).resolveAuctionAssetRoot();
const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const ID = 'blueberry:v1', FILE = 'npcs/lobby-xian-manifest-r2.json', OLD_FILE = 'npcs/lobby-xian-manifest.json';
const FRUITS = Object.keys(fruits) as Array<keyof typeof fruits>;
const centre = (box: number[]) => [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2].map(value => +value.toFixed(5));
type Entry = {idle: {face: number[]; sourceSha256: string}; shock: {face: number[]; sourceSha256: string}};
const layout = layoutJson as unknown as {npcs: Record<string, Entry>; lobbyGroups: Array<{id: string; label: string; members: string[]}>; displayNames: Record<string, string>; thumbs: Record<string, string>; npcManifestXianSha256: string};
const animSha = accepted.files.find(row => row.path === 'npcs/blueberry/anim.mp4')!.sha256;

it('the four delivered media files keep their delivery bytes and SHA in the inventory and the pinned tree', () => {
  assert.deepEqual(accepted.files.map(row => row.path), ['npcs/blueberry/anim.mp4', 'npcs/blueberry/poster.jpg', 'npcs/blueberry/react-chest.mp4', 'npcs/blueberry/react-hip.mp4']);
  for (const expected of accepted.files) {
    const row = record.files.find(item => item.path === expected.path);
    assert.ok(row, expected.path + ' is registered');
    assert.deepEqual([row.bytes, row.sha256, row.sourceKind], [expected.bytes, expected.sha256, 'USER_PROVIDED_NPC_MEDIA'], expected.path);
    const bytes = readFileSync(join(root, expected.path));
    assert.deepEqual([bytes.length, sha(bytes)], [expected.bytes, expected.sha256], expected.path);
  }
});

it('the manifest holds exactly the approved entry, pinned by the inventory and the layout', () => {
  const bytes = readFileSync(join(root, FILE)), row = record.files.find(item => item.path === FILE);
  assert.deepEqual([row?.bytes, row?.sha256, row?.sourceKind], [bytes.length, sha(bytes), 'PROJECT_AUTHORED_NPC_MANIFEST']);
  assert.equal(layout.npcManifestXianSha256, sha(bytes));
  assert.deepEqual(JSON.parse(new TextDecoder().decode(bytes)), {npcs: [{
    id: ID, name: '藍莓仙', video: 'npcs/blueberry/anim.mp4', poster: 'npcs/blueberry/poster.jpg',
    reactions: accepted.reactions,
    timeline: {shockAt: 12.08, shockHit: 12.26, returnAt: 18.3, idleEnd: 6.04},
    idleFocus: [0.322, 0.218], shockFocus: [0.502, 0.204], idlePan: 0.65,
    fxTheme: {main: [210, 225, 255], accent: [255, 240, 220]},
  }, {
    id: 'strawberry:v1', name: '草莓仙', video: 'npcs/strawberry/anim.mp4', poster: 'npcs/strawberry/poster.jpg',
    reactions: fruits['strawberry:v1'].reactions,
    timeline: {idleEnd: 6.04, shockAt: 12.08, shockHit: 12.26, returnAt: 18.3},
    idleFocus: centre(fruits['strawberry:v1'].faces.idle), shockFocus: centre(fruits['strawberry:v1'].faces.shock), idlePan: 0.2,
    fxTheme: {main: [255, 220, 228], accent: [255, 244, 236]}, sourceSha256: fruits['strawberry:v1'].files[0].sha256,
  }, {
    id: 'grape:v1', name: '葡萄仙', video: 'npcs/grape/anim.mp4', poster: 'npcs/grape/poster.jpg',
    reactions: fruits['grape:v1'].reactions,
    timeline: {idleEnd: 6.04, shockAt: 12.08, shockHit: 12.26, returnAt: 18.3},
    idleFocus: centre(fruits['grape:v1'].faces.idle), shockFocus: centre(fruits['grape:v1'].faces.shock), idlePan: 0.83,
    fxTheme: {main: [234, 222, 255], accent: [248, 240, 255]}, sourceSha256: fruits['grape:v1'].files[0].sha256,
  }]});
  assert.deepEqual(accepted.timeline, {idleEnd: 6.04, shockAt: 12.08, shockHit: 12.26, returnAt: 18.3}, 'delivery draft timeline');
});

it('the layout lists 仙人 first among the cultures, with the delivered face boxes and generated thumbnail', () => {
  assert.deepEqual(layout.lobbyGroups[0], {id: 'xian', label: '仙人', members: ['strawberry:v1', 'grape:v1', ID]});
  assert.equal(layout.displayNames[ID], '藍莓仙');
  assert.deepEqual(layout.npcs[ID], {idle: {face: accepted.faces.idle, sourceSha256: animSha}, shock: {face: accepted.faces.shock, sourceSha256: animSha}});
  assert.equal(layout.thumbs[ID], 'npcs/thumbs/blueberry-v1.webp');
  assert.ok(record.files.some(row => row.path === layout.thumbs[ID] && row.sourceKind === 'DERIVED_FROM_POSTER'));
});

it.each(([ID, ...FRUITS] as string[]).flatMap(id => (['idle', 'shock'] as const).map(segment => [id, segment] as const)))('rejects a %s %s face box moved off the measured face in memory', (id, segment) => {
  const sample = faceOracle.samples.find(row => row.id === id && row.segment === segment);
  assert.ok(sample);
  assertPortraitFace(layout, sample);
  const mutant = structuredClone(layout);
  mutant.npcs[id][segment].face = [0.8, 0.6, 0.9, 0.7];
  assert.throws(() => assertPortraitFace(mutant, sample), /outside|exceeds/);
});

it.each(FRUITS)('%s: the three delivered media files keep their delivery bytes and SHA in the inventory and the pinned tree', id => {
  assert.equal(fruits[id].files.length, 3);
  for (const expected of fruits[id].files) {
    const row = record.files.find(item => item.path === expected.path);
    assert.ok(row, expected.path + ' is registered');
    assert.deepEqual([row.bytes, row.sha256, row.sourceKind], [expected.bytes, expected.sha256, 'USER_PROVIDED_NPC_MEDIA'], expected.path);
    const bytes = readFileSync(join(root, expected.path));
    assert.deepEqual([bytes.length, sha(bytes)], [expected.bytes, expected.sha256], expected.path);
  }
});

it.each(FRUITS)('%s: the layout has the delivered face boxes, display name and generated thumbnail', id => {
  const animFile = fruits[id].files[0].sha256, thumb = 'npcs/thumbs/' + id.replace(':', '-') + '.webp';
  assert.equal(layout.displayNames[id], fruits[id].name);
  assert.deepEqual(layout.npcs[id], {idle: {face: fruits[id].faces.idle, sourceSha256: animFile}, shock: {face: fruits[id].faces.shock, sourceSha256: animFile}});
  assert.equal(layout.thumbs[id], thumb);
  assert.ok(record.files.some(row => row.path === thumb && row.sourceKind === 'DERIVED_FROM_POSTER'));
});

it('the first 仙人 manifest stays in the tree unchanged and r2 repeats its 藍莓仙 entry', () => {
  const old = readFileSync(join(root, OLD_FILE)), row = record.files.find(item => item.path === OLD_FILE);
  assert.deepEqual([row?.bytes, row?.sha256], [old.length, 'dc7ab7718bca014a96c1f281eb8f560ebacb1e02bddb273b944439072e4e0b8e']);
  assert.equal(sha(old), row?.sha256);
  assert.deepEqual(JSON.parse(readFileSync(join(root, FILE), 'utf8')).npcs[0], JSON.parse(new TextDecoder().decode(old)).npcs[0]);
});
