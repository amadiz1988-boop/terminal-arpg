// Oracle: the user-approved 2026-11-04 delivery SHA256.txt, not the inventory under test.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {it} from 'vitest';
import accepted from '../fixtures/lobby-lucky-gods-assets.json';
import record from '../../docs/project-control/world-tree-auction-v1-private-assets.json';
const root = process.env.G8L_AUCTION_ASSET_ROOT || 'C:/Users/Administrator/Pictures/ROIMG/auction-sins';
const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex');
it('all 41 approved lucky-god media files retain delivery size/hash on the authenticated inventory path', () => {
  assert.equal(accepted.files.length, 41);
  for (const expected of accepted.files) {
    const actual = record.files.find(row => row.path === expected.path);
    assert.ok(actual, expected.path + ' is registered');
    assert.equal(actual.sha256, expected.sha256, expected.path);
    assert.equal(actual.bytes, expected.bytes, expected.path);
    const bytes = readFileSync(join(root, expected.path));
    assert.equal(bytes.length, expected.bytes, expected.path);
    assert.equal(sha(bytes), expected.sha256, expected.path);
  }
});
it('the immutable lucky manifest is the accepted draft, with only Ebisu using a cutout', () => {
  const bytes = readFileSync(join(root, 'npcs/lobby-lucky-gods-manifest.json'));
  assert.equal(sha(bytes), accepted.manifestSha256);
  const npcs = JSON.parse(readFileSync(join(root, 'npcs/lobby-lucky-gods-manifest.json'), 'utf8')).npcs;
  assert.equal(npcs.length, 8);
  assert.deepEqual(npcs.filter((npc: {shockCutout?: string}) => npc.shockCutout).map((npc: {id: string}) => npc.id), ['lg_ebisu:v1']);
  assert.ok(record.files.every(row => !/lg_ebisu-.*-r4\.|jurojin-shock-cut|lg_jurojin\/shock-cut/.test(row.path)));
});
