// G8L-211 gacha-fill2 invisible 6, needs the private gacha bytes (never in public Git):
//   GACHA_PRIVATE_ASSET_ROOT=<dir containing gods/pools.json and gods/item-icons/> node --test scripts/test-g211-gacha-fill2-invisible-private.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

const root = process.env.GACHA_PRIVATE_ASSET_ROOT;
assert.ok(root, 'GACHA_PRIVATE_ASSET_ROOT is required');
const read = (file) => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const fill = JSON.parse(read('scripts/fixtures/g211-gacha-fill2-invisible.json'));
const record = JSON.parse(read('docs/project-control/world-tree-gacha-v1-private-assets.json'));
const recorded = new Map(record.files.map((f) => [f.path, f]));
const pools = JSON.parse(fs.readFileSync(path.join(root, 'gods/pools.json')));
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

test('the six sit in their machine at E tier with the audited name', () => {
  for (const [id, name, machine, tier] of fill.items) {
    const hits = ['D', 'E'].flatMap((t) => pools.machines[machine][t].filter((e) => e.id === id).map((e) => [t, e.n]));
    assert.deepEqual(hits, [[tier, name]], `${id} in ${machine}`);
    assert.ok(!pools.shared.some((e) => e.id === id));
  }
});

test('six icons: 24x24 PNG, bytes and sha256 equal the Git record', () => {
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
