import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { collect, compare } from './check-private-assets-shared.mjs';

const A = 'a'.repeat(64), B = 'b'.repeat(64), C = 'c'.repeat(64);

test('同一個檔出現在兩份素材紀錄＝重複；只在一份裡出現多次不算', () => {
  const dups = collect([
    ['x-private-assets.json', { files: [{ sha256: A }, { sha256: B }, { sha256: B }] }],
    ['y-private-assets.json', { nested: { obj: [{ sha256: A }] } }],
  ]);
  assert.deepEqual(dups, [{ sha: A, records: ['x-private-assets.json', 'y-private-assets.json'] }]);
});

test('來源檔紀錄（inputs／textureSources）不算正式機上的檔，不算重複', () => {
  const dups = collect([
    ['g-private-assets.json', { inputs: [{ sha256: A }], textureSources: [{ sha256: B }] }],
    ['r-private-assets.json', { files: [{ path: 'x', sha256: A }, { path: 'y', sha256: B }] }],
  ]);
  assert.deepEqual(dups, []);
});

test('標 excluded:true 的列沒放上正式機，不算重複；同一份紀錄裡沒標的照算', () => {
  const dups = collect([
    ['a0-private-assets.json', { deferred: [{ sha256: A, excluded: true }], files: [{ sha256: B }] }],
    ['r-private-assets.json', { files: [{ path: 'x', sha256: A }, { path: 'y', sha256: B }] }],
  ]);
  assert.deepEqual(dups, [{ sha: B, records: ['a0-private-assets.json', 'r-private-assets.json'] }]);
});

test('新增的重複不在基準裡就失敗；基準裡的舊重複放行', () => {
  const dups = [{ sha: A, records: ['x', 'y'] }, { sha: C, records: ['x', 'z'] }];
  assert.deepEqual(compare(dups, [A]).map((d) => d.sha), [C]);
  assert.deepEqual(compare(dups, [A, C]), []);
});

test('目前 repo 的素材紀錄通過守門', () => {
  const r = spawnSync(process.execPath, ['scripts/check-private-assets-shared.mjs'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /PRIVATE_ASSETS_SHARED PASS/);
});
