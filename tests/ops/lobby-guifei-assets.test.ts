// Independent oracle: tests/fixtures/lobby-guifei-assets.json was captured from the delivery folder, never from the inventory under test.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {it} from 'vitest';
import accepted from '../fixtures/lobby-guifei-assets.json';
import faceOracle from '../fixtures/lobby-face-measurements.json';
import record from '../../docs/project-control/world-tree-auction-v1-private-assets.json';
import layoutJson from '../../ops/ro-stack/dashboard/lobby-showcase-layout.json';
import {assertPortraitFace} from '../fixtures/lobby-face-framing.mjs';

const root = (await import('../../scripts/lib/auction-asset-root.mjs')).resolveAuctionAssetRoot();
const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const ID = 'guifei:v1', FILE = 'npcs/lobby-guifei-manifest.json';
type Entry = {idle: {face: number[]; sourceSha256: string}; shock: {face: number[]; sourceSha256: string}};
const layout = layoutJson as unknown as {npcs: Record<string, Entry>; lobbyGroups: Array<{id: string; label: string; members: string[]}>; displayNames: Record<string, string>; thumbs: Record<string, string>; npcManifestGuifeiSha256: string};
const animSha = accepted.files.find(row => row.path === 'npcs/guifei/anim.mp4')!.sha256;

it('the four delivered media files keep their delivery bytes and SHA in the inventory and the pinned tree', () => {
  assert.deepEqual(accepted.files.map(row => row.path), ['npcs/guifei/anim.mp4', 'npcs/guifei/poster.jpg', 'npcs/guifei/react-chest.mp4', 'npcs/guifei/react-hip.mp4']);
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
  assert.equal(layout.npcManifestGuifeiSha256, sha(bytes));
  assert.deepEqual(JSON.parse(new TextDecoder().decode(bytes)), {npcs: [{
    id: ID, name: '楊貴妃', video: 'npcs/guifei/anim.mp4', poster: 'npcs/guifei/poster.jpg',
    reactions: accepted.reactions,
    timeline: {idleEnd: 6.04, shockAt: 12.08, shockHit: 12.26, returnAt: 18.3},
    idleFocus: [0.325, 0.2025], shockFocus: [0.49, 0.18], idlePan: 0.79,
    fxTheme: {main: [255, 228, 225], accent: [255, 244, 222]},
  }]});
  assert.deepEqual(accepted.timeline, {idleEnd: 6.04, shockAt: 12.08, shockHit: 12.26, returnAt: 18.3}, 'delivery draft timeline');
});

it('the layout puts 楊貴妃 first in 東方 with the others in their old order, the delivered face boxes and generated thumbnail', () => {
  assert.deepEqual(layout.lobbyGroups.find(group => group.id === 'east'), {id: 'east', label: '東方', members: [ID, 'amaterasu:v1', 'otohime:v1', 'change:v1', 'zhinu:v1']});
  assert.equal(layout.displayNames[ID], '楊貴妃');
  assert.deepEqual(layout.npcs[ID], {idle: {face: accepted.faces.idle, sourceSha256: animSha}, shock: {face: accepted.faces.shock, sourceSha256: animSha}});
  assert.equal(layout.thumbs[ID], 'npcs/thumbs/guifei-v1.webp');
  assert.ok(record.files.some(row => row.path === layout.thumbs[ID] && row.sourceKind === 'DERIVED_FROM_POSTER'));
});

it.each(['idle', 'shock'] as const)('rejects a %s face box moved off the measured face in memory', segment => {
  const sample = faceOracle.samples.find(row => row.id === ID && row.segment === segment);
  assert.ok(sample);
  assertPortraitFace(layout, sample);
  const mutant = structuredClone(layout);
  mutant.npcs[ID][segment].face = [0.8, 0.6, 0.9, 0.7];
  assert.throws(() => assertPortraitFace(mutant, sample), /outside|exceeds/);
});
