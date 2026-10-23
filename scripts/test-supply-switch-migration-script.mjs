// G8L-211 PR-W1: one-off data conversion "supply switch OFF -> every consumable at 0%".
// The config side runs on real files in a temp instances tree; the DB side runs the script's own logic against an
// in-memory adapter that implements the same compare-and-set rules as the MariaDB adapter (UPDATE ... WHERE
// char_id=? AND revision=?, revision+1, one transaction). The MariaDB adapter itself is rehearsed on the test DB
// (127.0.0.1:3308, own schema) - see the PR report; nothing here touches 3307 or any real file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultCanonicalConfig, defaultConfigRow, validateCanonicalConfig } from '../ops/ro-stack/dashboard/config-schema.mjs';
import { canonicalConfigPath } from '../ops/ro-stack/dashboard/config-storage.mjs';

const script = () => import('../ops/ro-stack/migrations/supply-switch-removal.mjs');
const sha = (value) => createHash('sha256').update(value).digest('hex');
const NOW = '2026-10-20T08:00:00.000Z';

function offConfig(revision = 3, makeDefault = defaultCanonicalConfig) {
  const config = makeDefault(revision);
  config.supply.enabled = false;
  config.supply.services.buy.rules = [
    { ...defaultConfigRow('buy'), item: '501', minAmount: 10, maxAmount: 100 },
    { ...defaultConfigRow('buy'), item: '645', minAmount: 0, maxAmount: 20 },
  ];
  config.supply.potionWeights = { version: 1, rules: [{ itemId: 501, weightPercent: 30 }, { itemId: 645, weightPercent: 5 }] };
  config.supply.services.withdraw.enabled = true;
  config.supply.services.withdraw.rules = [{ ...defaultConfigRow('withdraw'), item: '501', minAmount: 0, maxAmount: 30 }];
  return config;
}
const onConfig = (revision = 7, makeDefault = defaultCanonicalConfig) => ({ ...makeDefault(revision), supply: { ...makeDefault(revision).supply, enabled: true } });

async function tree(root) {
  const out = {};
  async function walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await walk(path);
      else out[relative(root, path).replaceAll('\\', '/')] = sha(await readFile(path));
    }
  }
  await walk(root);
  return out;
}

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'supply-switch-script-'));
  const write = async (account, character, value, raw) => {
    const path = canonicalConfigPath(root, account, character);
    await mkdir(join(path, '..'), { recursive: true });
    await writeFile(path, raw ?? JSON.stringify(value, null, 2) + '\n');
    return path;
  };
  const paths = {
    off: await write(1001, 5001, offConfig(3)),
    on: await write(1002, 5002, onConfig(7)),
    clean: await write(1003, 5003, defaultCanonicalConfig(2)),
    broken: await write(1004, 5004, null, '{ not json'),
  };
  await mkdir(join(root, 'player_1005'), { recursive: true }); // account without a config folder
  await writeFile(join(root, 'player_1005', 'supply-cycle.json'), '{"enabled":false}\n'); // legacy file: converted when first read
  return { root, paths, cleanup: () => rm(root, { recursive: true, force: true }) };
}

test('設定檔 dry-run：只列清單，0 寫入（沒有備份資料夾、檔案位元組與修改時間都不變）', async () => {
  const { runConfigMigration } = await script();
  const fx = await fixture();
  try {
    const old = new Date('2026-01-01T00:00:00Z');
    for (const path of Object.values(fx.paths)) await utimes(path, old, old);
    const before = await tree(fx.root);
    const report = await runConfigMigration({ instancesRoot: fx.root, execute: false, now: NOW });
    assert.equal(report.mode, 'DRY_RUN');
    assert.equal(report.scanned, 4);
    assert.equal(report.toConvert, 2, '待轉數：enabled:false 與 enabled:true 各一');
    assert.equal(report.toOff, 1);
    assert.deepEqual(report.skipped.map((row) => [row.reason]), [['INVALID_JSON']]);
    assert.deepEqual(await tree(fx.root), before);
    for (const path of Object.values(fx.paths)) assert.equal((await stat(path)).mtimeMs, old.getTime());
  } finally { await fx.cleanup(); }
});

test('設定檔 execute：先備份原始位元組＋manifest，再原子寫入；乾淨檔案不動；第二次 0 變更', async () => {
  const { runConfigMigration } = await script();
  const fx = await fixture();
  try {
    const originals = Object.fromEntries(await Promise.all(Object.entries(fx.paths).map(async ([key, path]) => [key, await readFile(path)])));
    const backupRoot = join(fx.root, '_backup', 'supply-switch-test');
    const report = await runConfigMigration({ instancesRoot: fx.root, execute: true, backupRoot, now: NOW });
    assert.equal(report.mode, 'EXECUTE');
    assert.equal(report.converted, 2);
    // 備份：原始位元組
    const manifest = JSON.parse(await readFile(join(backupRoot, 'manifest.json'), 'utf8'));
    assert.equal(manifest.entries.length, 2);
    for (const entry of manifest.entries) {
      assert.equal(sha(await readFile(join(backupRoot, 'files', entry.relativePath))), entry.beforeSha256);
      assert.equal(sha(await readFile(join(fx.root, entry.relativePath))), entry.afterSha256);
    }
    const offEntry = manifest.entries.find((entry) => entry.relativePath.includes('character_5001'));
    assert.deepEqual([offEntry.beforeRevision, offEntry.afterRevision, offEntry.converted], [3, 4, true]);
    assert.deepEqual(await readFile(join(backupRoot, 'files', offEntry.relativePath)), originals.off);
    // 轉換結果
    const off = JSON.parse(await readFile(fx.paths.off, 'utf8'));
    assert.equal(Object.hasOwn(off.supply, 'enabled'), false);
    assert.deepEqual(off.supply.services.buy.rules.map((row) => row.disabled), [true, true]);
    assert.deepEqual(off.supply.potionWeights.rules.map((row) => row.weightPercent), [0, 0]);
    assert.deepEqual(off.supply.services.withdraw.rules.map((row) => row.disabled), [true]);
    assert.deepEqual(off.migration.supplySwitchRemoval, { at: NOW, from: false });
    assert.equal(off.revision, 4);
    assert.deepEqual(validateCanonicalConfig(off), []);
    const on = JSON.parse(await readFile(fx.paths.on, 'utf8'));
    assert.equal(Object.hasOwn(on.supply, 'enabled'), false);
    assert.equal(on.revision, 8);
    assert.deepEqual(on.supply.services.buy.rules, onConfig().supply.services.buy.rules, '開啟的人購買設定不變');
    // 不動：乾淨檔、壞檔
    assert.deepEqual(await readFile(fx.paths.clean), originals.clean);
    assert.deepEqual(await readFile(fx.paths.broken), originals.broken);
    // 第二次：0 變更、不產生新備份
    const again = await runConfigMigration({ instancesRoot: fx.root, execute: true, backupRoot: join(fx.root, '_backup', 'second'), now: NOW });
    assert.equal(again.toConvert, 0);
    assert.equal(again.converted, 0);
    await assert.rejects(stat(join(fx.root, '_backup', 'second', 'manifest.json')));
  } finally { await fx.cleanup(); }
});

test('設定檔 execute：寫入前檔案被玩家改過 → 跳過並列出，不覆蓋、不中斷其他檔', async () => {
  const { runConfigMigration } = await script();
  const fx = await fixture();
  try {
    const backupRoot = join(fx.root, '_backup', 'race');
    const report = await runConfigMigration({ instancesRoot: fx.root, execute: true, backupRoot, now: NOW,
      beforeWrite: async (path) => { if (path.includes('character_5001')) await writeFile(path, JSON.stringify({ ...offConfig(3), revision: 9 }, null, 2) + '\n'); } });
    assert.equal(report.converted, 1);
    assert.deepEqual(report.skipped.filter((row) => row.reason === 'CHANGED_DURING_RUN').map((row) => row.relativePath.includes('character_5001')), [true]);
    assert.equal(JSON.parse(await readFile(fx.paths.off, 'utf8')).revision, 9, '玩家的版本沒被蓋掉');
    assert.equal(JSON.parse(await readFile(fx.paths.off, 'utf8')).supply.enabled, false);
    const manifest = JSON.parse(await readFile(join(backupRoot, 'manifest.json'), 'utf8'));
    assert.equal(manifest.entries.length, 1, 'manifest 只列真的改了的檔案');
  } finally { await fx.cleanup(); }
});

test('設定檔 rollback：還原成備份的位元組；被玩家改過的列出清單、不覆蓋', async () => {
  const { runConfigMigration, rollbackConfigs } = await script();
  const fx = await fixture();
  try {
    const originals = { off: await readFile(fx.paths.off), on: await readFile(fx.paths.on) };
    const backupRoot = join(fx.root, '_backup', 'rb');
    await runConfigMigration({ instancesRoot: fx.root, execute: true, backupRoot, now: NOW });
    // 玩家在轉換後改了 on 這份
    const edited = JSON.parse(await readFile(fx.paths.on, 'utf8'));
    edited.supply.weightTriggerPercent = 61; edited.revision += 1;
    await writeFile(fx.paths.on, JSON.stringify(edited, null, 2) + '\n');
    const editedBytes = await readFile(fx.paths.on);
    const dry = await rollbackConfigs({ instancesRoot: fx.root, backupDir: backupRoot, execute: false });
    assert.deepEqual([dry.restorable, dry.modified.length], [1, 1]);
    assert.equal((await readFile(fx.paths.off)).equals(originals.off), false, 'dry-run 不還原');
    const report = await rollbackConfigs({ instancesRoot: fx.root, backupDir: backupRoot, execute: true });
    assert.equal(report.restored, 1);
    assert.deepEqual(report.modified.map((row) => row.reason), ['MODIFIED_SINCE']);
    assert.deepEqual(await readFile(fx.paths.off), originals.off, '位元組相同');
    assert.deepEqual(await readFile(fx.paths.on), editedBytes, '被改過的不覆蓋');
    const again = await rollbackConfigs({ instancesRoot: fx.root, backupDir: backupRoot, execute: true });
    assert.equal(again.restored, 0, '還原後再跑 0 變更');
  } finally { await fx.cleanup(); }
});

// ---- DB side -------------------------------------------------------------------------------------------------
function memoryDb(rows, { failOnUpdate = 0, beforeUpdate } = {}) {
  const table = new Map(rows.map((row) => [row.charId, { ...row }]));
  const backups = new Map();
  let updates = 0;
  let snapshot = null;
  const db = {
    writes: 0,
    async listRows() { return [...table.values()].filter((row) => row.targetRules !== null).map((row) => ({ ...row })); },
    async readRow(charId) { const row = table.get(charId); return row ? { ...row } : null; },
    async createBackup(name, source) {
      if (backups.has(name)) throw new Error('BACKUP_EXISTS');
      db.writes++;
      backups.set(name, new Map(source.map((row) => [row.charId, { charId: row.charId, revisionBefore: row.revision,
        targetRulesBefore: row.targetRules, revisionAfter: null, afterSha256: null }])));
    },
    async recordAfter(name, charId, revisionAfter, afterSha256) { Object.assign(backups.get(name).get(charId), { revisionAfter, afterSha256 }); },
    async readBackup(name) { return [...(backups.get(name) ?? new Map()).values()].map((row) => ({ ...row })); },
    async updateCas(charId, expectedRevision, text) {
      updates++;
      if (beforeUpdate) beforeUpdate(table, charId, updates);
      if (failOnUpdate && updates === failOnUpdate) throw new Error('INJECTED_UPDATE_FAILURE');
      const row = table.get(charId);
      if (!row || row.revision !== expectedRevision) return false;
      db.writes++;
      row.targetRules = text; row.revision += 1;
      return true;
    },
    async transaction(fn) {
      snapshot = new Map([...table].map(([key, row]) => [key, { ...row }]));
      try { return await fn(db); }
      catch (error) { table.clear(); for (const [key, row] of snapshot) table.set(key, row); throw error; }
    },
    table,
    backups,
  };
  return db;
}
const policy = (extra = {}) => ({ enabled: true, storageEnabled: true, sellEnabled: false, buyEnabled: true, withdrawEnabled: true,
  weightTriggerPercent: 80, inventorySlotTrigger: 95, buyRules: [{ itemId: 501, minAmount: 10, maxAmount: 100 }], ...extra });
const rules = (supplyPolicy, pending) => JSON.stringify({ supplyPolicy, ...(pending ? { _pendingFarmSwitch: { destMap: 'prt_fild08', supplyPolicy: pending } } : {}), farmMap: 'prt_fild08' });
const dbRows = () => [
  { charId: 1, revision: 10, targetRules: rules(policy({ enabled: false })) },
  { charId: 2, revision: 20, targetRules: rules(policy({ enabled: false, withdrawEnabled: undefined }), policy({ enabled: false })) },
  { charId: 3, revision: 30, targetRules: rules(policy({ enabled: true })) },
  { charId: 4, revision: 40, targetRules: JSON.stringify({ farmMap: 'prt_fild08' }) },
  { charId: 5, revision: 50, targetRules: null },
  { charId: 6, revision: 60, targetRules: '{"supplyPolicy": {"enabled": false' },
  { charId: 7, revision: 70, targetRules: rules(policy({ enabled: 'false' })) },
];

test('DB dry-run：只列清單，0 寫入（沒有備份表、沒有 UPDATE）', async () => {
  const { runDbMigration } = await script();
  const db = memoryDb(dbRows());
  const before = JSON.stringify([...db.table.values()]);
  const report = await runDbMigration({ db, execute: false, backupName: 'bak_test', now: NOW });
  assert.equal(report.mode, 'DRY_RUN');
  assert.equal(report.toConvert, 2);
  assert.deepEqual(report.skipped.map((row) => [row.charId, row.reason]), [[6, 'INVALID_JSON'], [7, 'NOT_BOOLEAN']]);
  assert.equal(db.writes, 0);
  assert.equal(JSON.stringify([...db.table.values()]), before);
  assert.equal(db.backups.size, 0);
});

test('DB execute：supplyPolicy 與 _pendingFarmSwitch.supplyPolicy 的 enabled:false → enabled:true＋不買；其他鍵與其他列不動；revision+1；留備份', async () => {
  const { runDbMigration } = await script();
  const db = memoryDb(dbRows());
  const original = new Map([...db.table].map(([key, row]) => [key, { ...row }]));
  const report = await runDbMigration({ db, execute: true, backupName: 'bak_test', now: NOW });
  assert.equal(report.converted, 2);
  const row1 = JSON.parse(db.table.get(1).targetRules);
  assert.deepEqual(row1.supplyPolicy, policy({ enabled: true, buyEnabled: false, withdrawEnabled: false }));
  assert.equal(row1.farmMap, 'prt_fild08');
  assert.equal(db.table.get(1).revision, 11);
  const row2 = JSON.parse(db.table.get(2).targetRules);
  assert.equal(row2.supplyPolicy.enabled, true);
  assert.equal(row2.supplyPolicy.buyEnabled, false);
  assert.equal(Object.hasOwn(row2.supplyPolicy, 'withdrawEnabled'), false, '原本沒有 withdrawEnabled 就不新增');
  assert.deepEqual(row2._pendingFarmSwitch.supplyPolicy, policy({ enabled: true, buyEnabled: false, withdrawEnabled: false }));
  assert.equal(row2._pendingFarmSwitch.destMap, 'prt_fild08');
  for (const charId of [3, 4, 5, 6, 7]) assert.deepEqual(db.table.get(charId), original.get(charId), `row ${charId} 不動`);
  const backup = await db.readBackup('bak_test');
  assert.deepEqual(backup.map((row) => [row.charId, row.revisionBefore, row.revisionAfter]), [[1, 10, 11], [2, 20, 21]]);
  assert.equal(backup[0].targetRulesBefore, original.get(1).targetRules, '備份是原文');
  assert.equal(backup[0].afterSha256, sha(db.table.get(1).targetRules));
  // 冪等
  const again = await runDbMigration({ db, execute: true, backupName: 'bak_test_2', now: NOW });
  assert.equal(again.toConvert, 0);
  assert.equal(db.backups.has('bak_test_2'), false);
});

test('DB execute：CAS 衝突（跑到一半版本被改）→ 該列跳過並列出，其他列照轉', async () => {
  const { runDbMigration } = await script();
  const db = memoryDb(dbRows(), { beforeUpdate: (table, charId) => { if (charId === 1) table.get(1).revision += 5; } });
  const report = await runDbMigration({ db, execute: true, backupName: 'bak_cas', now: NOW });
  assert.equal(report.converted, 1);
  assert.deepEqual(report.skipped.filter((row) => row.reason === 'REVISION_CHANGED').map((row) => row.charId), [1]);
  assert.equal(JSON.parse(db.table.get(1).targetRules).supplyPolicy.enabled, false, '被改過的列原樣保留');
  assert.equal(JSON.parse(db.table.get(2).targetRules).supplyPolicy.enabled, true);
  assert.deepEqual((await db.readBackup('bak_cas')).filter((row) => row.revisionAfter !== null).map((row) => row.charId), [2], '備份只記真的改了的列的改後版本');
});

test('DB execute：一個 transaction——中途失敗全部還原，不留半套', async () => {
  const { runDbMigration } = await script();
  const db = memoryDb(dbRows(), { failOnUpdate: 2 });
  const before = JSON.stringify([...db.table.values()]);
  await assert.rejects(runDbMigration({ db, execute: true, backupName: 'bak_fail', now: NOW }), /INJECTED_UPDATE_FAILURE/);
  assert.equal(JSON.stringify([...db.table.values()]), before);
});

test('DB rollback：還原成備份原文（位元組相同），revision 繼續往前；被改過的不覆蓋', async () => {
  const { runDbMigration, rollbackDb } = await script();
  const db = memoryDb(dbRows());
  const original = new Map([...db.table].map(([key, row]) => [key, { ...row }]));
  await runDbMigration({ db, execute: true, backupName: 'bak_rb', now: NOW });
  db.table.get(2).revision += 1; // Native 在轉換後又寫了這一列
  db.table.get(2).targetRules = db.table.get(2).targetRules.replace('"farmMap"', '"farmMap2"');
  const dry = await rollbackDb({ db, backupName: 'bak_rb', execute: false });
  assert.deepEqual([dry.restorable, dry.modified.length], [1, 1]);
  assert.equal(db.table.get(1).targetRules === original.get(1).targetRules, false);
  const report = await rollbackDb({ db, backupName: 'bak_rb', execute: true });
  assert.equal(report.restored, 1);
  assert.deepEqual(report.modified.map((row) => [row.charId, row.reason]), [[2, 'MODIFIED_SINCE']]);
  assert.equal(db.table.get(1).targetRules, original.get(1).targetRules, '位元組相同');
  assert.equal(db.table.get(1).revision, 12, 'revision 不倒退：改後 11 再 +1');
  assert.ok(db.table.get(2).targetRules.includes('farmMap2'), '被改過的不覆蓋');
  const again = await rollbackDb({ db, backupName: 'bak_rb', execute: true });
  assert.equal(again.restored, 0);
});

test('DB 轉換後的政策與舊 enabled:false 原文語意等價：都是「負重回城存倉、不買、不提領」', async () => {
  const { convertTargetRules } = await script();
  const original = rules(policy({ enabled: false }));
  const converted = JSON.parse(convertTargetRules(original).text).supplyPolicy;
  // 舊 Native 讀 enabled:false：整個補給關閉（不回城、不買、不提領）；新規則下的等價表示是「買／提領關閉、其他不變」
  assert.deepEqual(converted, { ...JSON.parse(original).supplyPolicy, enabled: true, buyEnabled: false, withdrawEnabled: false });
  assert.deepEqual(convertTargetRules(rules(policy())), { changed: false, text: rules(policy()), skipped: null }, 'enabled:true 的列原文不動');
});

test('DB 轉換保護：16 位以上整數會被 JavaScript 讀壞 → 跳過並列出，不改', async () => {
  const { convertTargetRules } = await script();
  const text = rules(policy({ enabled: false })).replace('"farmMap"', '"cookie":12345678901234567890,"farmMap"');
  const result = convertTargetRules(text);
  assert.equal(result.changed, false);
  assert.equal(result.skipped, 'UNSAFE_INTEGER');
});

test('CLI 參數：沒指定目標資料庫位置就拒絕，不預設連到任何埠（避免誤打正式 DB）', async () => {
  const { parseCli } = await script();
  assert.throws(() => parseCli(['--target=db']), /DB_CONNECTION_REQUIRED/);
  assert.throws(() => parseCli(['--target=config']), /INSTANCES_ROOT_REQUIRED/);
  assert.throws(() => parseCli(['--target=other']), /TARGET_REQUIRED/);
  assert.equal(parseCli(['--target=config', '--instances-root=/x']).execute, false, '預設 dry-run');
  const db = parseCli(['--target=db', '--host=127.0.0.1', '--port=3308', '--database=rehearsal', '--user=u', '--execute']);
  assert.deepEqual([db.execute, db.port], [true, 3308]);
  assert.throws(() => parseCli(['--target=db', '--host=127.0.0.1', '--port=3308', '--database=x', '--user=u', '--backup-table=drop table x']), /BACKUP_NAME_INVALID/);
});

// ---- fix1 (review M1 / m5) -------------------------------------------------------------------------------------
// M1: a file that W1 saved (or created) has no supply.enabled; the OLD Web (origin/main a91d7cba6) refuses to load it.
// --restore-enabled puts supply.enabled:true back so a W1 -> old-Web rollback never leaves a character unable to hunt.
const oldSchema = () => import('./fixtures/main-config-schema-a91d7cba6.mjs');

test('storage-free M1: current defaultCanonicalConfig(1) restores to a valid old-Web config', async () => {
  const { runRestoreEnabled } = await script();
  const { validateCanonicalConfig: oldValidate } = await oldSchema();
  const root = await mkdtemp(join(tmpdir(), 'storage-free-restore-'));
  try {
    const path = canonicalConfigPath(root, 2001, 6001);
    const config = defaultCanonicalConfig(1);
    await mkdir(join(path, '..'), { recursive: true });
    await writeFile(path, JSON.stringify(config) + '\n');
    assert.ok(oldValidate(config).some(error => error.path === 'supply.enabled'));
    const report = await runRestoreEnabled({ instancesRoot: root, execute: true,
      backupRoot: join(root, '_backup', 'current-default'), now: NOW });
    assert.equal(report.converted, 1);
    const restored = JSON.parse(await readFile(path, 'utf8'));
    const postErrors = oldValidate(restored);
    console.log(`storage-free current defaults: converted=${report.converted} postErrors=${JSON.stringify(postErrors)}`);
    assert.deepEqual(postErrors, [], 'current defaults, not just historical fixtures, must survive W1 rollback');
    assert.equal(restored.supply.services.storage.minZeny, 0);
    assert.equal(restored.revision, 2);
    const again = await runRestoreEnabled({ instancesRoot: root, execute: true,
      backupRoot: join(root, '_backup', 'second'), now: NOW });
    assert.equal(again.converted, 0);
  } finally { await rm(root, { recursive: true, force: true }); }
});

async function w1SavedFixture() {
  // Reproduce W1-era files with their pinned schema, not today's free-storage schema.
  const { defaultCanonicalConfig: historicalDefault } = await oldSchema();
  const { convertSupplySwitch } = await import('../ops/ro-stack/dashboard/supply-switch-migration.mjs');
  const root = await mkdtemp(join(tmpdir(), 'supply-restore-'));
  const write = async (account, character, value, raw) => {
    const path = canonicalConfigPath(root, account, character);
    await mkdir(join(path, '..'), { recursive: true });
    await writeFile(path, raw ?? JSON.stringify(value, null, 2) + '\n');
    return path;
  };
  const w1Saved = convertSupplySwitch(offConfig(3, historicalDefault), { at: NOW }).config; // converted by W1, then re-saved by the player
  w1Saved.supply.weightTriggerPercent = 55; w1Saved.revision += 1;
  const w1New = historicalDefault(1); // character created while W1 was live: never had the key
  delete w1New.supply.enabled;
  const paths = {
    saved: await write(2001, 6001, w1Saved),
    created: await write(2002, 6002, w1New),
    stillOn: await write(2003, 6003, onConfig(7, historicalDefault)), // not yet converted by the W1 script: already valid for the old Web
    stillOff: await write(2004, 6004, offConfig(9, historicalDefault)), // enabled:false, valid for the old Web, must stay false
    broken: await write(2005, 6005, null, '{ not json'),
  };
  return { root, paths, cleanup: () => rm(root, { recursive: true, force: true }) };
}
const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'));

test('M1 還原 supply.enabled：W1 存過／新建的檔，舊 Web（main）的 validateCanonicalConfig 原本驗證失敗，還原後通過', async () => {
  const { runRestoreEnabled } = await script();
  const { validateCanonicalConfig: oldValidate } = await oldSchema();
  const fx = await w1SavedFixture();
  try {
    for (const key of ['saved', 'created']) {
      const errors = oldValidate(await readJson(fx.paths[key]));
      assert.ok(errors.some((error) => error.path === 'supply.enabled'), `${key}: 舊 Web 驗證要因 supply.enabled 失敗，才證明還原有必要`);
    }
    const backupRoot = join(fx.root, '_backup', 'restore-test');
    const report = await runRestoreEnabled({ instancesRoot: fx.root, execute: true, backupRoot, now: NOW });
    assert.equal(report.converted, 2);
    for (const key of ['saved', 'created']) {
      const config = await readJson(fx.paths[key]);
      assert.equal(config.supply.enabled, true);
      assert.deepEqual(oldValidate(config), [], `${key}: 還原後舊 Web 驗證通過`);
    }
    const saved = await readJson(fx.paths.saved);
    assert.equal(saved.revision, 6, 'revision +1（W1 轉換 3→4、玩家存檔 →5、還原 →6）');
    assert.equal(saved.supply.weightTriggerPercent, 55, '玩家在 W1 期間改的值不動');
    assert.deepEqual(saved.supply.services.buy.rules.map((row) => row.disabled), [true, true], '買的列維持停用＝0%，行為與 W1 相同');
    assert.deepEqual(saved.supply.potionWeights.rules.map((row) => row.weightPercent), [0, 0]);
    assert.equal(saved.migration.supplyEnabledRestore.at, NOW);
    // 已有鍵的檔、壞檔：不動
    assert.equal((await readJson(fx.paths.stillOff)).supply.enabled, false, 'enabled:false 不被改成 true');
    assert.equal((await readJson(fx.paths.stillOn)).revision, 7);
    assert.equal(await readFile(fx.paths.broken, 'utf8'), '{ not json');
    assert.deepEqual(report.skipped.map((row) => row.reason), ['INVALID_JSON']);
  } finally { await fx.cleanup(); }
});

test('M1 還原：dry-run 0 寫入；execute 先備份原始位元組＋manifest；第二次 0 變更（冪等）', async () => {
  const { runRestoreEnabled } = await script();
  const fx = await w1SavedFixture();
  try {
    const old = new Date('2026-01-01T00:00:00Z');
    for (const path of Object.values(fx.paths)) await utimes(path, old, old);
    const before = await tree(fx.root);
    const dry = await runRestoreEnabled({ instancesRoot: fx.root, execute: false, now: NOW });
    assert.equal(dry.mode, 'DRY_RUN');
    assert.equal(dry.toConvert, 2);
    assert.deepEqual(await tree(fx.root), before, 'dry-run 沒有任何檔案變動（也沒有備份資料夾）');
    for (const path of Object.values(fx.paths)) assert.equal((await stat(path)).mtimeMs, old.getTime());

    const originalSaved = await readFile(fx.paths.saved);
    const backupRoot = join(fx.root, '_backup', 'restore-exec');
    await runRestoreEnabled({ instancesRoot: fx.root, execute: true, backupRoot, now: NOW });
    const manifest = await readJson(join(backupRoot, 'manifest.json'));
    assert.equal(manifest.kind, 'supply-switch-restore-enabled');
    assert.equal(manifest.entries.length, 2);
    for (const entry of manifest.entries) {
      assert.equal(sha(await readFile(join(backupRoot, 'files', entry.relativePath))), entry.beforeSha256);
      assert.equal(sha(await readFile(join(fx.root, entry.relativePath))), entry.afterSha256);
    }
    const savedEntry = manifest.entries.find((entry) => entry.relativePath.includes('character_6001'));
    assert.deepEqual(await readFile(join(backupRoot, 'files', savedEntry.relativePath)), originalSaved);
    assert.deepEqual([savedEntry.beforeRevision, savedEntry.afterRevision], [5, 6]);

    const afterOnce = await tree(fx.root);
    const again = await runRestoreEnabled({ instancesRoot: fx.root, execute: true, backupRoot: join(fx.root, '_backup', 'restore-second'), now: NOW });
    assert.equal(again.toConvert, 0);
    assert.equal(again.converted, 0);
    assert.deepEqual(await tree(fx.root), afterOnce, '第二次沒有任何變動');
  } finally { await fx.cleanup(); }
});

test('M1 還原：寫入前被玩家改過 → 跳過不覆蓋、其他檔照做', async () => {
  const { runRestoreEnabled } = await script();
  const fx = await w1SavedFixture();
  try {
    const racing = await runRestoreEnabled({ instancesRoot: fx.root, execute: true, backupRoot: join(fx.root, '_backup', 'race'), now: NOW,
      beforeWrite: async (path) => { if (path.includes('character_6001')) await writeFile(path, JSON.stringify({ ...(await readJson(path)), revision: 40 }, null, 2) + '\n'); } });
    assert.equal(racing.converted, 1);
    assert.deepEqual(racing.skipped.filter((row) => row.reason === 'CHANGED_DURING_RUN').map((row) => row.relativePath.includes('character_6001')), [true]);
    const saved = await readJson(fx.paths.saved);
    assert.equal(saved.revision, 40, '玩家的版本沒被蓋掉');
    assert.equal(Object.hasOwn(saved.supply, 'enabled'), false);
    assert.equal((await readJson(fx.paths.created)).supply.enabled, true, '其他檔照還原');
  } finally { await fx.cleanup(); }
});

test('M1 還原本身可用 --rollback 倒回：位元組相同；還原後被玩家改過的不覆蓋', async () => {
  const { runRestoreEnabled, rollbackConfigs } = await script();
  const fx = await w1SavedFixture();
  try {
    const originals = { saved: await readFile(fx.paths.saved), created: await readFile(fx.paths.created) };
    const backupRoot = join(fx.root, '_backup', 'rb');
    await runRestoreEnabled({ instancesRoot: fx.root, execute: true, backupRoot, now: NOW });
    const edited = await readJson(fx.paths.saved); edited.supply.weightTriggerPercent = 61; edited.revision += 1;
    await writeFile(fx.paths.saved, JSON.stringify(edited, null, 2) + '\n');
    const report = await rollbackConfigs({ instancesRoot: fx.root, backupDir: backupRoot, execute: true });
    assert.equal(report.restored, 1);
    assert.deepEqual(report.modified.map((row) => row.reason), ['MODIFIED_SINCE']);
    assert.deepEqual(await readFile(fx.paths.created), originals.created, '位元組相同');
    assert.equal((await readJson(fx.paths.saved)).supply.weightTriggerPercent, 61, '被改過的不覆蓋');
  } finally { await fx.cleanup(); }
});

test('M1 CLI：--restore-enabled 只接受 --target=config，不與 --rollback 併用', async () => {
  const { parseCli } = await script();
  assert.equal(parseCli(['--target=config', '--instances-root=/x', '--restore-enabled']).restoreEnabled, true);
  assert.equal(parseCli(['--target=config', '--instances-root=/x']).restoreEnabled, false);
  assert.throws(() => parseCli(['--target=db', '--host=h', '--port=1', '--database=d', '--user=u', '--restore-enabled']), /RESTORE_ENABLED_CONFIG_ONLY/);
  assert.throws(() => parseCli(['--target=config', '--instances-root=/x', '--restore-enabled', '--rollback=/b']), /RESTORE_ENABLED_NO_ROLLBACK/);
});

// ---- fix3 (review2 m-D): the CLI's own dispatch (main()), run as a real child process on a temp instances tree ---------------
// runRestoreEnabled/runConfigMigration are tested directly above; this pins which one the CLI flag picks: on the day of a rollback,
// `--restore-enabled --execute` that quietly ran the forward conversion would leave every file that needs the key untouched.
// W1_CLI_SCRIPT: mutation runs point at an edited copy that sits next to the real script (its relative imports keep working).
const cliPath = process.env.W1_CLI_SCRIPT ? resolve(process.env.W1_CLI_SCRIPT) : fileURLToPath(new URL('../ops/ro-stack/migrations/supply-switch-removal.mjs', import.meta.url));
const cli = (...args) => spawnSync(process.execPath, ['--max-old-space-size=2048', cliPath, ...args], { encoding: 'utf8', timeout: 60_000 });
const cliJson = (result) => { assert.equal(result.status, 0, result.stderr); return JSON.parse(result.stdout); };

test('m-D CLI --restore-enabled：dry-run 0 寫入；execute 寫出 kind＝supply-switch-restore-enabled 的 manifest、補回 supply.enabled、冪等', async () => {
  const fx = await w1SavedFixture();
  try {
    const before = await tree(fx.root);
    const dry = cliJson(cli('--target=config', `--instances-root=${fx.root}`, '--restore-enabled'));
    assert.equal(dry.mode, 'DRY_RUN');
    assert.equal(dry.toConvert, 2, '只有「沒有 supply.enabled」的兩個檔');
    assert.equal(dry.backupRoot, null);
    assert.deepEqual(await tree(fx.root), before, 'dry-run 沒有任何檔案變動（也沒有備份資料夾）');

    const backupRoot = join(fx.root, '_backup', 'cli-restore');
    const exec = cliJson(cli('--target=config', `--instances-root=${fx.root}`, '--restore-enabled', '--execute', `--backup-root=${backupRoot}`));
    assert.equal(exec.mode, 'EXECUTE');
    assert.equal(exec.converted, 2);
    const manifest = await readJson(join(backupRoot, 'manifest.json'));
    assert.equal(manifest.kind, 'supply-switch-restore-enabled');
    assert.equal(manifest.entries.length, 2);
    for (const key of ['saved', 'created']) assert.equal((await readJson(fx.paths[key])).supply.enabled, true, key);
    assert.equal((await readJson(fx.paths.stillOff)).supply.enabled, false, 'enabled:false 不被改成 true');
    assert.equal((await readJson(fx.paths.stillOn)).revision, 7);

    const afterOnce = await tree(fx.root);
    const again = cliJson(cli('--target=config', `--instances-root=${fx.root}`, '--restore-enabled', '--execute', `--backup-root=${join(fx.root, '_backup', 'cli-second')}`));
    assert.equal(again.toConvert, 0);
    assert.deepEqual(await tree(fx.root), afterOnce, '第二次沒有任何變動');
  } finally { await fx.cleanup(); }
});

test('m-D CLI：沒給 --restore-enabled 走正向轉換（manifest kind＝supply-switch-removal-config，不補 supply.enabled）；兩個旗標選的是不同的流程', async () => {
  const fx = await w1SavedFixture();
  try {
    const backupRoot = join(fx.root, '_backup', 'cli-forward');
    const exec = cliJson(cli('--target=config', `--instances-root=${fx.root}`, '--execute', `--backup-root=${backupRoot}`));
    assert.equal(exec.mode, 'EXECUTE');
    assert.equal((await readJson(join(backupRoot, 'manifest.json'))).kind, 'supply-switch-removal-config');
    assert.equal(Object.hasOwn((await readJson(fx.paths.created)).supply, 'enabled'), false, '正向轉換不會補回 supply.enabled');
  } finally { await fx.cleanup(); }
});

test('m-D CLI --restore-enabled：沒給 --backup-root 時預設備份資料夾名帶 restore-enabled；--rollback 可倒回（位元組相同）', async () => {
  const fx = await w1SavedFixture();
  try {
    const originals = Object.fromEntries(await Promise.all(['saved', 'created'].map(async (key) => [key, await readFile(fx.paths[key])])));
    cliJson(cli('--target=config', `--instances-root=${fx.root}`, '--restore-enabled', '--execute'));
    const folders = (await readdir(join(fx.root, '_backup'))).filter((name) => name.startsWith('supply-switch-restore-enabled-'));
    assert.equal(folders.length, 1, `預設備份資料夾：${folders}`);
    const backupDir = join(fx.root, '_backup', folders[0]);
    assert.equal((await readJson(join(backupDir, 'manifest.json'))).kind, 'supply-switch-restore-enabled');
    const rollback = cliJson(cli('--target=config', `--instances-root=${fx.root}`, `--rollback=${backupDir}`, '--execute'));
    assert.equal(rollback.restored, 2);
    for (const key of ['saved', 'created']) assert.deepEqual(await readFile(fx.paths[key]), originals[key], `${key} 位元組相同`);
  } finally { await fx.cleanup(); }
});

test('m-D CLI：--restore-enabled 與 --rollback 併用、或搭配 --target=db → 結束碼 2、輸出 JSON 錯誤、不改任何檔', async () => {
  const fx = await w1SavedFixture();
  try {
    const before = await tree(fx.root);
    const both = cli('--target=config', `--instances-root=${fx.root}`, '--restore-enabled', '--rollback=/nowhere', '--execute');
    assert.equal(both.status, 2);
    assert.equal(JSON.parse(both.stderr).error, 'RESTORE_ENABLED_NO_ROLLBACK');
    const db = cli('--target=db', '--host=127.0.0.1', '--port=3308', '--database=x', '--user=u', '--restore-enabled');
    assert.equal(db.status, 2);
    assert.equal(JSON.parse(db.stderr).error, 'RESTORE_ENABLED_CONFIG_ONLY');
    assert.deepEqual(await tree(fx.root), before);
  } finally { await fx.cleanup(); }
});

test('m5 DB rollback：內容相同、revision 不同（Native 用同樣內容重寫過）→ MODIFIED_SINCE，不覆蓋', async () => {
  const { runDbMigration, rollbackDb } = await script();
  const db = memoryDb(dbRows());
  await runDbMigration({ db, execute: true, backupName: 'bak_rev', now: NOW });
  const converted = db.table.get(1).targetRules;
  db.table.get(1).revision += 1; // 同樣的內容，只有版本往前（Native 重寫了一次）
  assert.equal(db.table.get(1).targetRules, converted);
  const report = await rollbackDb({ db, backupName: 'bak_rev', execute: true });
  assert.deepEqual(report.modified.map((row) => [row.charId, row.reason]), [[1, 'MODIFIED_SINCE']]);
  assert.equal(report.restored, 1, '只有 row 2 倒回');
  assert.equal(db.table.get(1).targetRules, converted, 'revision 被推進過的列不覆蓋');
});
