// Independent oracle captured from the approved delivery SHA256.txt, not from the record under test.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {it} from 'vitest';
import accepted from '../fixtures/lobby-heroes-assets.json';
import record from '../../docs/project-control/world-tree-auction-v1-private-assets.json';
import layout from '../../ops/ro-stack/dashboard/lobby-showcase-layout.json';
const root = (await import('../../scripts/lib/auction-asset-root.mjs')).resolveAuctionAssetRoot();
const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex');
it('all 20 approved hero media files have the delivery bytes and SHA on the pinned authenticated inventory path', () => {
  assert.equal(accepted.files.length, 20);
  for (const expected of accepted.files) {
    const row = record.files.find(item => item.path === expected.path);
    assert.ok(row, expected.path + ' is registered');
    assert.equal(row.sha256, expected.sha256, expected.path);
    assert.equal(row.bytes, expected.bytes, expected.path);
    const bytes = readFileSync(join(root, expected.path));
    assert.equal(bytes.length, expected.bytes, expected.path);
    assert.equal(sha(bytes), expected.sha256, expected.path);
  }
});
it('the four-hero manifest is the immutable approved draft, with exact focus, chest and no cutouts', () => {
  const file = 'npcs/lobby-heroes-manifest.json', bytes = readFileSync(join(root, file));
  assert.equal(sha(bytes), accepted.manifestSha256);
  assert.equal(record.files.find(row => row.path === file)?.sha256, accepted.manifestSha256);
  const npcs = JSON.parse(new TextDecoder().decode(bytes)).npcs as Array<{id: 'hero_odin:v1' | 'hero_qinshihuang:v1' | 'hero_tesla:v1' | 'hero_kojiro:v1'; idleSubject: number[]; shockSubject: number[]; chestCenter: number[]; reactions: Array<{region: number[]}>; shockCutout?: string}>;
  assert.equal(npcs.length, 4);
  for (const npc of npcs) {
    assert.equal(npc.shockCutout, undefined);
    assert.deepEqual(layout.npcs[npc.id].idle.point, npc.idleSubject);
    assert.deepEqual(layout.npcs[npc.id].shock.point, npc.shockSubject);
    const [x, y] = npc.chestCenter, [left, top, right, bottom] = npc.reactions[0].region;
    assert.ok(x > left && x < right && y > top && y < bottom);
  }
});
