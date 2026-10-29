// G8L-211 gacha-fill2, needs the private gacha bytes (never in public Git):
//   GACHA_PRIVATE_ASSET_ROOT=<dir containing gods/pools.json and gods/item-icons/> node --test scripts/test-g211-gacha-fill2-private.mjs
// Proves from the real pools.json that all 147 items sit in their machine/tier with the audited name, that
// every icon is a 24x24 PNG matching the Git record, and that the pools.json hash is the one Native pins.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

const root = process.env.GACHA_PRIVATE_ASSET_ROOT;
assert.ok(root, 'GACHA_PRIVATE_ASSET_ROOT is required');
const NATIVE_SOURCE_SHA256 = 'f77a93f0407d208330c582333b22767743f06365fbdb3cf9a10c6de9d67a2e73'; // conf/gacha_*.json sourceSha256
const read = (file) => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const fill = JSON.parse(read('scripts/fixtures/g211-gacha-fill2.json'));
const record = JSON.parse(read('docs/project-control/world-tree-gacha-v1-private-assets.json'));
const recorded = new Map(record.files.map((f) => [f.path, f]));
const poolsBytes = fs.readFileSync(path.join(root, 'gods/pools.json'));
const pools = JSON.parse(poolsBytes);
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

test('pools.json bytes are the recorded ones and the hash Native pins', () => {
  const row = recorded.get('gods/pools.json');
  assert.equal(poolsBytes.length, row.bytes);
  assert.equal(sha(poolsBytes), row.sha256);
  assert.equal(row.sha256, NATIVE_SOURCE_SHA256);
});

test('all 147 items are in their machine/tier (D/E) or shared tier/weight with the audited name', () => {
  const location = new Map();
  for (const [machine, data] of Object.entries(pools.machines).filter(([name]) => name !== 'refine'))
    for (const tier of ['D', 'E']) for (const entry of data[tier]) {
      assert.ok(!location.has(entry.id), `duplicate ${entry.id}`);
      location.set(entry.id, { machine, tier, name: entry.n });
    }
  const shared = new Map(pools.shared.map((entry) => [entry.id, entry]));
  assert.equal(shared.size, 74);
  for (const [id, name, machine, tier, weight] of fill.items) {
    if (machine === 'shared') {
      const entry = shared.get(id);
      assert.ok(entry, `shared ${id}`);
      assert.deepEqual([entry.n, entry.tier, entry.w], [name, tier, weight]);
      assert.match(entry.e, /\p{Script=Han}/u);
      assert.ok(!location.has(id));
    } else assert.deepEqual(location.get(id), { machine, tier, name });
  }
  assert.equal(location.size, 1993 + 557 + 146 + 6); // + the invisible 6, see test-g211-gacha-fill2-invisible-private.mjs
});

test('147 icons: 24x24 PNG, bytes and sha256 equal the Git record', () => {
  for (const [id] of fill.items) {
    const bytes = fs.readFileSync(path.join(root, 'gods/item-icons', `${id}.png`));
    assert.equal(bytes.subarray(1, 4).toString(), 'PNG');
    assert.equal(bytes.readUInt32BE(16), 24, `${id} width`);
    assert.equal(bytes.readUInt32BE(20), 24, `${id} height`);
    const row = recorded.get(`gods/item-icons/${id}.png`);
    assert.equal(bytes.length, row.bytes);
    assert.equal(sha(bytes), row.sha256);
  }
});
