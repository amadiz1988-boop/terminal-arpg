// G8L-211 測試工具 P1（DESIGN v3 §3.2-3）：既有帳號角色盤點只讀、分類正確、正式機要明確旗標。
//   node --test scripts/test-g211-test-prefix-inventory.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const inventory = await import('./g211-test-prefix-inventory.mjs');
const registry = JSON.parse(readFileSync('docs/project-control/canonical-test-fixtures.json', 'utf8'));

test('盤點只有 SELECT，沒有任何寫入或上鎖', () => {
  for (const [name, statement] of Object.entries(inventory.QUERIES)) {
    assert.match(statement, /^SELECT\b/, name);
    assert.doesNotMatch(statement, /\b(INSERT|UPDATE|DELETE|REPLACE|ALTER|DROP|CREATE|TRUNCATE|GRANT)\b|FOR UPDATE|LOCK IN SHARE MODE/i, name);
    assert.match(statement, /LIMIT \d+$/, `${name} 要有上限`);
  }
  const script = readFileSync('scripts/g211-test-prefix-inventory.mjs', 'utf8');
  assert.match(script, /START TRANSACTION READ ONLY/);
  assert.doesNotMatch(script, /console\.log\([^)]*password/i, '不得印出密碼');
});

test('前綴帳號分類：canonical、保護名單、有無真人跡象、is_test=0', () => {
  const rows = [
    { account_id: 2000164, userid: 'jobtest_su', group_id: 99, state: 0, is_test: 1, external_identities: 0, releases: 0, char_ids: '150106' },
    { account_id: 2000102, userid: 'jobtest_cr1', group_id: 0, state: 0, is_test: 0, external_identities: 1, releases: 0, char_ids: '150069' },
    { account_id: 3000001, userid: 'jobtest_t184_a', group_id: 0, state: 0, is_test: 1, external_identities: 0, releases: 0, char_ids: '160001' },
    { account_id: 3000002, userid: 'gate2_real', group_id: 0, state: 0, is_test: 1, external_identities: 1, releases: 0, char_ids: '160002' },
    { account_id: 3000003, userid: 'jobtest_rel', group_id: 0, state: 0, is_test: 1, external_identities: 0, releases: 1, char_ids: null },
    { account_id: 3000004, userid: 'gate2_plain', group_id: 0, state: 0, is_test: 0, external_identities: 0, releases: 0, char_ids: '' },
  ];
  const result = inventory.buildInventory({ prefixAccounts: rows, accountNames: [], characterNames: [] }, registry);
  assert.deepEqual(result.prefixAccounts.rows.map((r) => r.class),
    ['CANONICAL', 'PROTECTED_REAL', 'TEST_NO_SIGNS', 'TEST_REAL_SIGNS', 'TEST_REAL_SIGNS', 'NOT_TEST']);
  assert.deepEqual(result.prefixAccounts.needsReview.map((r) => r.accountId), [2000102, 3000002, 3000003, 3000004]);
  assert.deepEqual(result.prefixAccounts.rows[2].charIds, [160001]);
  assert.equal(result.ledgerAvailable, false);
});

test('既有名稱命中新規則只列出，不分是否測試帳號', () => {
  const result = inventory.buildInventory({
    prefixAccounts: [],
    accountNames: [{ account_id: 1, userid: 'gm_abc', is_test: 0 }, { account_id: 2, userid: 'Sigma', is_test: 0 }],
    characterNames: [{ char_id: 9, account_id: 1, name: '測試員', is_test: 1 }, { char_id: 10, account_id: 2, name: 'Contest', is_test: 0 }],
  }, registry);
  assert.deepEqual(result.reservedNameHits.accounts.map((r) => r.userid), ['gm_abc']);
  assert.deepEqual(result.reservedNameHits.characters.map((r) => [r.name, r.word]), [['測試員', '測試']]);
  assert.deepEqual(result.reservedNameHits.scanned, { accounts: 2, characters: 2 });
});

test('正式機（3307 或 ragnarok）沒有 --production-readonly 一律拒絕', () => {
  assert.throws(() => inventory.assertTarget({ port: 3307, database: 'g8l_test_x' }), /INVENTORY_PRODUCTION_REQUIRES_FLAG/);
  assert.throws(() => inventory.assertTarget({ port: 3308, database: 'ragnarok' }), /INVENTORY_PRODUCTION_REQUIRES_FLAG/);
  assert.doesNotThrow(() => inventory.assertTarget({ port: 3308, database: 'g8l_test_x' }));
  assert.doesNotThrow(() => inventory.assertTarget({ port: 3307, database: 'ragnarok', productionReadonly: true }));
});
