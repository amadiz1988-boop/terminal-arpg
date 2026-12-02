// G8L-211 gacha-pull-18: 18 + 7 costumes that cannot be drawn leave the pool (poolVersion v5, v6). Tracked files only.
// The Native side (conf/gacha_*.json, probabilities) is pinned by Native tools/pa-command-contract/test-gacha-pool-clean.py.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { readPool } from './generate-gacha-costume-index.mjs';
import { GACHA_POLICY } from '../ops/ro-stack/dashboard/poc/gacha-v1/gacha-client.mjs';
import * as gacha from '../ops/ro-stack/gacha-transaction.mjs';

const IDS = [20540, 20571, 31089, 31602, 410051, 410485, 410487, 420195, 18741, 18742, 18744, 19871, 20209, 20535, 31056, 31957, 400149, 480286];
const V5_IDS = [20571, 410485];
const HATFX_IDS = [20625, 20626, 410315, 420351, 480458, 410329, 480664]; // R2 (A4 gacha-hatfx.md)
const ALL = [...IDS, ...HATFX_IDS];
const read = (file) => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const list = JSON.parse(read('docs/project-control/gacha-pulled-for-assets.json'));
const draw = (poolVersion) => ({ commandId: '00000000-0000-4000-8000-000000000001', expectedRevision: 7, machineId: 'refine', drawCount: 1, poolVersion, inventoryGeneration: 9 });

test('record lists exactly the 25 ids with a reason, the missing paths and a put-back condition', () => {
  assert.deepEqual(list.items.map((e) => e.itemId).sort((a, b) => a - b), [...ALL].sort((a, b) => a - b));
  assert.equal(list.poolVersionAfter, 'g8l125-pools-v6');
  for (const e of list.items) {
    assert.ok(e.zhName || e.enName, `${e.itemId} name`);
    assert.ok(e.missingPaths.length > 0 && e.missingReason && e.restoreCondition, `${e.itemId} fields`);
    assert.ok(['g8l125-pools-v4', 'g8l125-pools-v5', 'g8l125-pools-v6'].includes(e.removedInPoolVersion));
  }
  assert.deepEqual(list.items.filter((e) => e.removedInPoolVersion === 'g8l125-pools-v5').map((e) => e.itemId).sort((a, b) => a - b), V5_IDS);
  assert.deepEqual(list.items.filter((e) => e.removedInPoolVersion === 'g8l125-pools-v6').map((e) => e.itemId).sort((a, b) => a - b), [...HATFX_IDS].sort((a, b) => a - b));
  for (const e of list.items.filter((x) => HATFX_IDS.includes(x.itemId))) assert.match(e.missingReason, /hat effect/, `${e.itemId} reason`);
});

test('none of the 25 is in the tracked pool table, and the others are untouched', () => {
  const pool = new Map(readPool(read('docs/ro-asset-index/gacha-costume-pool.tsv')));
  for (const id of ALL) assert.equal(pool.has(id), false, `${id} still in pool table`);
  assert.equal(pool.size, 2767);
});

test('poolVersion is v6 everywhere the Web decides, v4 and v5 are refused (GACHA_POOL_VERSION_INVALID)', () => {
  assert.equal(GACHA_POLICY.poolVersion, 'g8l125-pools-v6');
  assert.equal(gacha.normalizeGachaIntent('service_gacha_draw', draw('g8l125-pools-v6')).payload.poolVersion, 'g8l125-pools-v6');
  assert.throws(() => gacha.normalizeGachaIntent('service_gacha_draw', draw('g8l125-pools-v4')), (e) => /GACHA_POOL_VERSION_INVALID/.test(String(e.code ?? e.reason ?? e.message)));
  assert.throws(() => gacha.normalizeGachaIntent('service_gacha_draw', draw('g8l125-pools-v5')), (e) => /GACHA_POOL_VERSION_INVALID/.test(String(e.code ?? e.reason ?? e.message)));
  const record = JSON.parse(read('docs/project-control/world-tree-gacha-v1-private-assets.json'));
  assert.equal(record.files.find((f) => f.path === 'gods/pools.json').sha256, '1ac2f29a7f11470a20114f07d1ad29148ff71a552adeaea93a4e8c22682fb722');
});
