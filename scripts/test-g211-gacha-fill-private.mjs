// G8L-211 gacha-fill, needs the private gacha bytes (never in public Git):
//   GACHA_PRIVATE_ASSET_ROOT=<dir containing gods/pools.json and gods/item-icons/> node --test scripts/test-g211-gacha-fill-private.mjs
// Proves from the real pools.json that all 600 items sit in their machine/tier with the audited name, that
// every icon is a 24x24 PNG matching the Git record, and that the pools.json hash is the one Native pins.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

const root = process.env.GACHA_PRIVATE_ASSET_ROOT;
assert.ok(root, 'GACHA_PRIVATE_ASSET_ROOT is required');
const read = (file) => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const fill = JSON.parse(read('scripts/fixtures/g211-gacha-fill.json'));
const second = ['g211-gacha-fill2', 'g211-gacha-fill2-invisible'].flatMap((n) => JSON.parse(read(`scripts/fixtures/${n}.json`)).items); // gacha-fill2 (pool v3) on top of this batch
const record = JSON.parse(read('docs/project-control/world-tree-gacha-v1-private-assets.json'));
const recorded = new Map(record.files.map((f) => [f.path, f]));
const poolsBytes = fs.readFileSync(path.join(root, 'gods/pools.json'));
const pools = JSON.parse(poolsBytes);
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

test('pools.json bytes are the recorded ones', () => {
  const row = recorded.get('gods/pools.json');
  assert.equal(poolsBytes.length, row.bytes);
  assert.equal(sha(poolsBytes), row.sha256);
});

test('all 600 items are in their machine/tier (D/E) or shared tier/weight with the audited name', () => {
  const location = new Map();
  for (const [machine, data] of Object.entries(pools.machines).filter(([name]) => name !== 'refine'))
    for (const tier of ['D', 'E']) for (const entry of data[tier]) {
      assert.ok(!location.has(entry.id), `duplicate ${entry.id}`);
      location.set(entry.id, { machine, tier, name: entry.n });
    }
  const shared = new Map(pools.shared.map((entry) => [entry.id, entry]));
  assert.equal(shared.size, 73 + second.filter((r) => r[2] === 'shared').length);
  for (const [id, name, machine, tier, weight] of fill.items) {
    if (machine === 'shared') {
      const entry = shared.get(id);
      assert.ok(entry, `shared ${id}`);
      assert.deepEqual([entry.n, entry.tier, entry.w], [name, tier, weight]);
      assert.match(entry.e, /\p{Script=Han}/u);
      assert.ok(!location.has(id));
    } else assert.deepEqual(location.get(id), { machine, tier, name });
  }
  const total = [...location.keys()].length;
  assert.equal(total, 1992 + 556 + second.filter((r) => r[2] !== 'shared').length);
});

test('600 icons: 24x24 PNG, bytes and sha256 equal the Git record', () => {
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
