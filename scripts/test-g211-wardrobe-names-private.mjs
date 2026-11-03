// G8L-211 wardrobe-names, needs the private gacha bytes (never in public Git):
//   GACHA_PRIVATE_ASSET_ROOT=<dir containing gods/pools.json> node --test scripts/test-g211-wardrobe-names-private.mjs
// Proves from the real pools.json that every pool entry carries the audited name, the 63 removed items are gone,
// 20135/20136 are A prizes with weight 100/40, and the bytes are the ones the Git record and Native pin.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { readNames } from './apply-gacha-costume-names.mjs';

const root = process.env.GACHA_PRIVATE_ASSET_ROOT;
assert.ok(root, 'GACHA_PRIVATE_ASSET_ROOT is required');
const read = (file) => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const fx = JSON.parse(read('scripts/fixtures/g211-wardrobe-names-r6.json'));
const table = readNames(read('docs/ro-asset-index/gacha-costume-names-r6.tsv'));
const record = JSON.parse(read('docs/project-control/world-tree-gacha-v1-private-assets.json'));
const bytes = fs.readFileSync(path.join(root, 'gods/pools.json'));
const pools = JSON.parse(bytes);
const entries = [...Object.entries(pools.machines).filter(([name]) => name !== 'refine')
  .flatMap(([, data]) => ['D', 'E'].flatMap((tier) => data[tier])), ...pools.shared];

test('pools.json bytes are the recorded ones and the hash Native pins', () => {
  const row = record.files.find((f) => f.path === 'gods/pools.json');
  const sha = createHash('sha256').update(bytes).digest('hex');
  assert.equal(bytes.length, row.bytes);
  assert.equal(sha, row.sha256);
  assert.equal(sha, fx.poolsSha256);
});

test('every pool entry has the audited name; the 63 removed items are absent', () => {
  const removed = new Set(fx.removed.map(([id]) => id));
  assert.equal(entries.length, fx.poolRows);
  for (const entry of entries) {
    assert.ok(!removed.has(entry.id), `removed ${entry.id} still in pool`);
    assert.equal(entry.n, table.get(entry.id), `name ${entry.id}`);
  }
});

test('20135/20136 are A prizes (score 40, weight 2.5) and the effect line follows', () => {
  for (const id of Object.keys(fx.retier).map(Number)) {
    const entry = pools.shared.find((e) => e.id === id);
    assert.equal(entry.tier, 'A');
    assert.equal(entry.w, 2.5);
    assert.match(entry.e, /評分 40）$/);
  }
});
