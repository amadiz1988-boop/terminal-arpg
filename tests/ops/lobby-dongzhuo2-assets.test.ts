// Independent oracle: tests/fixtures/lobby-dongzhuo2-assets.json was captured from the delivery folder, never from the inventory under test; the conversions are worked by hand in the comments.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {it} from 'vitest';
import accepted from '../fixtures/lobby-dongzhuo2-assets.json';
import record from '../../docs/project-control/world-tree-auction-v1-private-assets.json';
import layoutJson from '../../ops/ro-stack/dashboard/lobby-showcase-layout.json';

const root = (await import('../../scripts/lib/auction-asset-root.mjs')).resolveAuctionAssetRoot();
const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const ID = 'dongzhuo2:v1', FILE = 'npcs/lobby-dongzhuo2-manifest.json';
const layout = layoutJson as unknown as {npcs: Record<string, unknown>; lobbyGroups: Array<{id: string; label: string; members: string[]}>; displayNames: Record<string, string>; thumbs: Record<string, string>; npcManifestDongzhuo2Sha256: string};
const animSha = accepted.files.find(row => row.path === 'npcs/dongzhuo2/anim.mp4')!.sha256;

it('the four delivered media files keep their delivery bytes and SHA in the inventory and the pinned tree', () => {
  assert.deepEqual(accepted.files.map(row => row.path), ['npcs/dongzhuo2/anim.mp4', 'npcs/dongzhuo2/poster.jpg', 'npcs/dongzhuo2/react-chest-wide.mp4', 'npcs/dongzhuo2/react-hip-wide.mp4']);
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
  assert.equal(layout.npcManifestDongzhuo2Sha256, sha(bytes));
  assert.deepEqual(JSON.parse(new TextDecoder().decode(bytes)), {npcs: [{
    id: ID, name: '董卓', video: 'npcs/dongzhuo2/anim.mp4', poster: 'npcs/dongzhuo2/poster.jpg', sourceSha256: animSha,
    regionsSpace: 'wide', idleCamera: {sourceWidth: 2432, from: 0.1202, span: 0.1763, until: 6.04, ease: 'smoothstep'}, shockAudio: true,
    reactions: [
      {clip: 'npcs/dongzhuo2/react-chest-wide.mp4', region: [0.241, 0.601, 0.374, 0.768], startAt: 0},
      {clip: 'npcs/dongzhuo2/react-hip-wide.mp4', region: [0.485, 0.251, 0.703, 0.398], startAt: 0},
    ],
    timeline: {idleEnd: 6.04, shockAt: 12.08, shockHit: 12.26, returnAt: 18.3},
    // The idle face box [0.2, 0.28] of the wide picture, on the film at t = 0: (0.2 - 0.1202) and (0.28 - 0.1202) times 2432 / 1080 are 0.1797 and 0.3598 to four places, their middle 0.26975; y is the middle of 0.386 to 0.479. The shock box is in film fractions already.
    idleFocus: [0.26975, 0.4325], shockFocus: [0.5, 0.155], idlePan: 0,
    fxTheme: {main: [255, 222, 205], accent: [255, 236, 196]},
  }]});
  assert.deepEqual(accepted.regions, {chest: [0.241, 0.601, 0.374, 0.768], hip: [0.485, 0.251, 0.703, 0.398]}, 'delivery draft regions');
  assert.deepEqual(accepted.idleCamera, {sourceWidth: 2432, from: 0.1202, span: 0.1763, until: 6.04, ease: 'smoothstep'}, 'delivery draft camera');
  assert.deepEqual(accepted.timeline, {idleEnd: 6.04, shockAt: 12.08, shockHit: 12.26, returnAt: 18.3}, 'delivery draft timeline');
  assert.deepEqual(accepted.faces, {idle_wide: [0.2, 0.386, 0.28, 0.479], shock_end: [0.41, 0.08, 0.59, 0.23]}, 'delivery draft faces');
});

it('the layout puts 董卓 first in 三國 with the others in their old order, with the generated thumbnail', () => {
  assert.deepEqual(layout.lobbyGroups.find(group => group.id === 'three-kingdoms'), {id: 'three-kingdoms', label: '三國', members: [ID, 'lubu:v1', 'zhuge:v1']});
  assert.equal(layout.displayNames[ID], '董卓');
  assert.equal(layout.thumbs[ID], 'npcs/thumbs/dongzhuo2-v1.webp');
  assert.ok(record.files.some(row => row.path === layout.thumbs[ID] && row.sourceKind === 'DERIVED_FROM_POSTER'));
  assert.equal(layout.npcs[ID], undefined, 'framed from the manifest focus points: the panned idle face is outside the band layout.npcs samples are held to');
});
