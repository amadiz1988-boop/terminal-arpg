// PR-W1 fix3（review2 小註）：本 PR 新增的行不帶 CR、遷移腳本的模板字串用 \n 而不是真的換行。
//   - dashboard.mjs 本來就 CRLF／LF 混用，所以不能整檔檢查；這裡只釘本 PR 新增的行（用行內文字當錨點，不用行號）。
//   - 變異測試用 W1_HYGIENE_ROOT 指到被改過的副本根目錄（要有 ops/ro-stack/...）；工作樹不動。
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = process.env.W1_HYGIENE_ROOT ? resolve(process.env.W1_HYGIENE_ROOT) : fileURLToPath(new URL('..', import.meta.url));
const read = (file) => readFileSync(join(root, file), 'utf8');

// 本 PR 在 dashboard.mjs 新增或改過的行（review2 小註列出的範圍＋fix1 的 supply 設定列／讀取）
const ANCHORS = [
  "// W1 fix2 (D7=D): over the weight line after the Hub services",
  "'STORAGE_FULL', 'INVENTORY_FULL_NO_STORAGE', 'INVENTORY_FULL_NOTHING_STORABLE'].includes(restore.reason)",
  "['storageAuto', settings.store ? 1 : 0],",
  "['sellAuto', settings.sell ? 1 : 0],",
  '\\tdisabled ${settings.buy ? 0 : 1}',
  '// G8L-211 review m1: a tab opened before the supply switch was removed',
  '// module prints body.error as-is (and appends details[].path)',
  '// details carry a code only.',
  "if (admission.unsupportedPaths.includes('supply.enabled')) {",
  "new HttpError(422, '頁面版本過舊，請重新整理')",
  "stale.details = [{ code: 'CONFIG_PAGE_STALE' }];",
  'throw stale;',
  'const [session, rawSnapshot, world, grindTarget] =',
  'const [session, derived, world, grindTarget] =',
  '// G8L-211: the supply form and its fetch are gone from the player page',
  '// no longer exists, so the character-scoped SERVER_AGENT branch is removed',
  '// writer below remains; its removal goes with supply-cycle.json',
];

test('dashboard.mjs：本 PR 新增的行不帶 CR（git diff --check 不報 trailing whitespace）', () => {
  const lines = (read('ops/ro-stack/dashboard.mjs') + '\n' + read('ops/ro-stack/player-settings.mjs') + '\n' + read('ops/ro-stack/state-route.mjs')).split('\n');
  for (const anchor of ANCHORS) {
    const hits = lines.filter((line) => line.includes(anchor));
    assert.ok(hits.length >= 1, `找不到錨點：${anchor}`);
    for (const line of hits) assert.ok(!line.endsWith('\r'), `帶 CR：${anchor}`);
  }
});

test('遷移腳本：JSON 檔案結尾的換行寫成 \\n，不是模板字串裡的真換行', () => {
  const source = read('ops/ro-stack/migrations/supply-switch-removal.mjs').replaceAll('\r\n', '\n');
  assert.ok(!/\$\{JSON\.stringify\([^`]*\)\}\n`/.test(source), '模板字串裡有真的換行');
  assert.equal(source.split('null, 2)}\\n`').length - 1, 2, 'after 與 manifest 兩處都是 \\n');
});
