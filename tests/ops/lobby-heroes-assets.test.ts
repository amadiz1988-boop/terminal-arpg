// Independent oracles captured from both approved deliveries, never from the inventory under test.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {it} from 'vitest';
import accepted from '../fixtures/lobby-heroes-assets.json';
import record from '../../docs/project-control/world-tree-auction-v1-private-assets.json';
import layout from '../../ops/ro-stack/dashboard/lobby-showcase-layout.json';
import faceOracle from '../fixtures/lobby-face-measurements.json';
import {assertPortraitFace} from '../fixtures/lobby-face-framing.mjs';
// Independent delivered-frame measurements, inverse-transformed through the unchanged camera.
const calibratedShock: Record<string, number[]> = {
  'hero_odin:v1': [0.6056, 0.2196],
  'hero_qinshihuang:v1': [0.4983, 0.1312],
  'hero_tesla:v1': [0.5691, 0.375],
  'hero_kojiro:v1': [0.6769, 0.2695],
  'hero_satan:v1': [0.5324, 0.2743],
  'hero_shakya:v1': [0.6319, 0.199],
};
const root = (await import('../../scripts/lib/auction-asset-root.mjs')).resolveAuctionAssetRoot();
const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const approvedNpcs = accepted.manifestDrafts.flatMap(draft => draft.npcs);
it('all 30 approved hero media files have both deliveries bytes and SHA on the pinned authenticated inventory path', () => {
  assert.equal(accepted.files.length, 30);
  assert.equal(new Set(accepted.files.map(row => row.path)).size, 30);
  assert.deepEqual(accepted.files.map(row => row.path).sort(), approvedNpcs.flatMap(npc => [npc.video, npc.idle, npc.poster, npc.shock, ...npc.reactions.map(reaction => reaction.clip)]).sort());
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
it('both independent draft snapshots retain their original approved delivery SHA proofs', () => {
  assert.equal(accepted.manifestDrafts.length, 2);
  assert.deepEqual(accepted.manifestDrafts.map(draft => draft.npcs.length), [4, 2]);
  // Deliveries used pretty JSON, CRLF and no trailing newline. Restore that representation to verify every captured field against the original SHA, including property order.
  const hashes = accepted.manifestDrafts.map(draft => sha(Buffer.from(JSON.stringify(draft, null, 2).replaceAll('\n', '\r\n'))));
  assert.deepEqual(hashes, [accepted.manifestSha256, accepted.secondDelivery.manifestSha256]);
  assert.deepEqual(layout.heroesDeliveryProofs, [
    {source: accepted.source, checksumSha256: accepted.checksumSha256, manifestSha256: accepted.manifestSha256},
    {source: accepted.secondDelivery.source, checksumSha256: accepted.secondDelivery.checksumSha256, manifestSha256: accepted.secondDelivery.manifestSha256},
  ]);
});
it('the six-hero manifest composes both complete approved drafts in order, with exact focus, chest and no cutouts', () => {
  const file = 'npcs/lobby-heroes-manifest.json', bytes = readFileSync(join(root, file));
  assert.equal(sha(bytes), accepted.composedManifestSha256);
  const row = record.files.find(row => row.path === file);
  assert.equal(row?.sha256, accepted.composedManifestSha256);
  assert.equal(row?.bytes, bytes.length);
  assert.equal(layout.npcManifestHeroesSha256, accepted.composedManifestSha256);
  assert.notEqual(sha(bytes), accepted.manifestSha256, 'the composition is not an exact-byte copy of the first draft');
  const manifest = JSON.parse(new TextDecoder().decode(bytes));
  assert.deepEqual(manifest, {npcs: approvedNpcs}, 'all draft fields and the original first-four order/values are retained');
  const npcs = manifest.npcs as Array<{id: 'hero_odin:v1' | 'hero_qinshihuang:v1' | 'hero_tesla:v1' | 'hero_kojiro:v1' | 'hero_satan:v1' | 'hero_shakya:v1'; idle: string; shock: string; idleSubject: number[]; shockSubject: number[]; chestCenter: number[]; reactions: Array<{region: number[]}>; shockCutout?: string}>;
  assert.equal(npcs.length, 6);
  assert.deepEqual(layout.lobbyGroups.find(group => group.id === 'heroes')?.members, approvedNpcs.map(npc => npc.id));
  for (const npc of npcs) {
    assert.equal(npc.shockCutout, undefined);
    assert.deepEqual(layout.npcs[npc.id].idle.point, npc.idleSubject);
    assert.deepEqual(layout.npcs[npc.id].shock.point, calibratedShock[npc.id] ?? npc.shockSubject);
    assert.equal(layout.npcs[npc.id].idle.sourceSha256, accepted.files.find(row => row.path === npc.idle)?.sha256);
    assert.equal(layout.npcs[npc.id].shock.sourceSha256, accepted.files.find(row => row.path === npc.shock)?.sha256);
    const [x, y] = npc.chestCenter, [left, top, right, bottom] = npc.reactions[0].region;
    assert.ok(x > left && x < right && y > top && y < bottom);
  }
});

it.each(Object.keys(calibratedShock))('rejects restoring %s shock to the unmeasured delivery subject in memory', id => {
  const sample = faceOracle.samples.find(row => row.id === id && row.segment === 'shock');
  const approved = approvedNpcs.find(npc => npc.id === id);
  assert.ok(sample && approved);
  assertPortraitFace(layout, sample);
  const mutant = structuredClone(layout);
  const entry = mutant.npcs[id as keyof typeof mutant.npcs] as {shock: {point: number[]}};
  entry.shock.point = [...approved.shockSubject];
  assert.throws(() => assertPortraitFace(mutant, sample), /outside|exceeds/);
});
