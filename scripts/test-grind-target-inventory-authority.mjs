import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dashboardPath = join(root, 'ops', 'ro-stack', 'dashboard.mjs');
const source = readFileSync(dashboardPath, 'utf8');

class HttpError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

const helperStart = source.indexOf('function countAuthoritativeRedPotions');
const helperEnd = source.indexOf('async function saveGrindTarget');
assert.ok(helperStart >= 0 && helperEnd > helperStart, 'grind helpers missing');
const helpers = source.slice(helperStart, helperEnd);
const saveStart = helperEnd;
const saveEnd = source.indexOf('\nasync function allocateStatusPoint', saveStart);
assert.ok(saveEnd > saveStart, 'saveGrindTarget block missing');
const saveGrindTargetSource = source.slice(saveStart, saveEnd);

assert.match(
  saveGrindTargetSource,
  /const redPotions = await authoritativeGrindRedPotions\(account\.characterId\);/,
);
assert.doesNotMatch(saveGrindTargetSource, /snapshot\.inventory/);
assert.match(
  helpers,
  /inventory = await queryInventory\(id\);/,
);
assert.match(saveGrindTargetSource, /await writeJsonAtomic\(targetPath, target\)/);
assert.ok(
  saveGrindTargetSource.indexOf('authoritativeGrindRedPotions') <
    saveGrindTargetSource.indexOf('writeJsonAtomic(targetPath, target)'),
  'inventory authority must run before grind-target persist',
);

const loadHelpers = (queryInventory) =>
  new Function(
    'HttpError',
    'queryInventory',
    `${helpers}\nreturn { countAuthoritativeRedPotions, grindTargetRedPotionShortage, authoritativeGrindRedPotions };`,
  )(HttpError, queryInventory);

const decide = async ({ queryInventory, charId = 150040, min = 20 }) => {
  const { authoritativeGrindRedPotions, grindTargetRedPotionShortage } =
    loadHelpers(queryInventory);
  try {
    const count = await authoritativeGrindRedPotions(charId);
    if (grindTargetRedPotionShortage(count, min)) {
      return { status: 409, error: '紅色藥水不足，請先完成補給後再出發', persist: false, count };
    }
    return { status: 202, persist: true, count };
  } catch (error) {
    return {
      status: error.statusCode ?? 500,
      error: error.message,
      persist: false,
    };
  }
};

const sqlInventory = (count) => async () => [{ itemId: 501, amount: count }];
const failingQuery = async () => {
  throw new Error('MariaDB unavailable');
};

const case1 = await decide({ queryInventory: sqlInventory(100), min: 20 });
assert.equal(case1.status, 202);
assert.equal(case1.persist, true);
assert.equal(case1.count, 100);

const case2 = await decide({ queryInventory: sqlInventory(10), min: 20 });
assert.equal(case2.status, 409);
assert.match(case2.error, /紅色藥水不足/);
assert.equal(case2.persist, false);

const case3 = await decide({ queryInventory: async () => [], min: 20 });
assert.equal(case3.status, 409);
assert.match(case3.error, /紅色藥水不足/);

const case4 = await decide({ queryInventory: sqlInventory(20), min: 20 });
assert.equal(case4.status, 202);
assert.equal(case4.persist, true);

const case5 = await decide({ queryInventory: sqlInventory(21), min: 20 });
assert.equal(case5.status, 202);
assert.equal(case5.persist, true);

const persistDir = mkdtempSync(join(tmpdir(), 'grind-target-authority-'));
try {
  const targetPath = join(persistDir, 'grind-target.json');
  writeFileSync(
    targetPath,
    `${JSON.stringify({ mapId: 'prt_fild00', name: 'A' }, null, 2)}\n`,
    'utf8',
  );
  const accepted = await decide({ queryInventory: sqlInventory(100), min: 20 });
  assert.equal(accepted.persist, true);
  writeFileSync(
    targetPath,
    `${JSON.stringify({ mapId: 'prt_fild08', name: 'B' }, null, 2)}\n`,
    'utf8',
  );
  assert.equal(JSON.parse(readFileSync(targetPath, 'utf8')).mapId, 'prt_fild08');
} finally {
  rmSync(persistDir, { recursive: true, force: true });
}

const case7 = await decide({ queryInventory: failingQuery, min: 20 });
assert.equal(case7.status, 503);
assert.equal(case7.error, '角色背包狀態無法確認');
assert.doesNotMatch(String(case7.error), /紅色藥水不足/);

const missingInventory = await decide({
  queryInventory: async () => undefined,
  min: 20,
});
assert.equal(missingInventory.status, 503);
assert.equal(missingInventory.error, '角色背包狀態無法確認');

const leanEmptyDoesNotZero = loadHelpers(sqlInventory(100));
assert.equal(
  leanEmptyDoesNotZero.countAuthoritativeRedPotions([{ itemId: 501, amount: 100 }]),
  100,
);
assert.throws(
  () => leanEmptyDoesNotZero.countAuthoritativeRedPotions(undefined),
  (error) =>
    error instanceof HttpError &&
    error.statusCode === 503 &&
    error.message === '角色背包狀態無法確認',
);

console.log('GRIND_TARGET_INVENTORY_AUTHORITY_PASS');
