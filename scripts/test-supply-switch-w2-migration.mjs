// PLAN supply-switch-removal §3.3–3.4 / §6.4: W2 cleanup, read-only N2 gate and guarded rollback.
// DB is a deterministic persistence adapter, NOT a MariaDB rehearsal. Config dispatch uses the real CLI.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as migration from '../ops/ro-stack/migrations/supply-switch-removal.mjs';
import { defaultCanonicalConfig } from '../ops/ro-stack/dashboard/config-schema.mjs';
import { canonicalConfigPath, loadCanonicalConfig } from '../ops/ro-stack/dashboard/config-storage.mjs';
import { nativeSupplyPolicy } from '../ops/ro-stack/persistent-agent/native-supply-policy.mjs';

// PLAN §2 W15 / §6.1 W2: no legacy switch in commands; canonical reads no longer migrate in memory.
test('W2 projection omits enabled for clean and stale inputs, preserving service switches', () => {
  for (const enabled of [undefined, true, false]) {
    const config = defaultCanonicalConfig(5);
    if (enabled !== undefined) config.supply.enabled = enabled;
    const projected = nativeSupplyPolicy(config);
    assert.equal(Object.hasOwn(projected, 'enabled'), false);
    assert.deepEqual([projected.storageEnabled, projected.sellEnabled, projected.buyEnabled], [true, false, true]);
    assert.deepEqual(projected.buyRules, [{ itemId: 501, minAmount: 10, maxAmount: 100 }]);
  }
});

test('W2 canonical read preserves saved bytes, values and revision without the W1 safety net', { timeout: 60_000 }, async () => {
  await mkdir(fileURLToPath(new URL('../../scratch-migration/', import.meta.url)), { recursive: true });
  const root = await mkdtemp(fileURLToPath(new URL('../../scratch-migration/read-', import.meta.url)));
  try {
    for (const enabled of [true, false]) {
      const config = defaultCanonicalConfig(5); config.supply.enabled = enabled;
      const path = canonicalConfigPath(root, 11, enabled ? 23 : 22);
      await mkdir(join(path, '..'), { recursive: true });
      const bytes = JSON.stringify(config, null, 2) + '\r\n';
      await writeFile(path, bytes);
      const loaded = await loadCanonicalConfig({ instancesRoot: root, accountId: 11, characterId: enabled ? 23 : 22 });
      assert.deepEqual(loaded.config, config);
      assert.equal(await readFile(path, 'utf8'), bytes);
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});

const cliPath = fileURLToPath(new URL('../ops/ro-stack/migrations/supply-switch-removal.mjs', import.meta.url));
const scratch = fileURLToPath(new URL('../../scratch-migration/', import.meta.url));
const NOW = '2026-10-27T01:00:00.000Z';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const opts = { timeout: 60_000 };
const policy = enabled => ({ enabled, buyEnabled: true, withdrawEnabled: true, storageEnabled: true,
  sellEnabled: false, weightTriggerPercent: 80, buyRules: [{ itemId: 645, maxAmount: 20 }] });
const row = (charId, root) => ({ charId, revision: charId * 10,
  targetRules: typeof root === 'string' || root === null ? root : JSON.stringify(root, null, 2) + '\r\n' });
const rows = () => [
  row(1, { supplyPolicy: policy(true), farmMap: 'prt_fild08' }),
  row(2, { supplyPolicy: policy(false) }),
  row(3, { _pendingFarmSwitch: { supplyPolicy: policy(true), destMap: 'prt_fild08' } }),
  row(4, { _pendingFarmSwitch: { supplyPolicy: policy(false) } }),
  row(5, { supplyPolicy: policy(true), _pendingFarmSwitch: { supplyPolicy: policy(false), destMap: 'hub' } }),
  row(6, { supplyPolicy: policy(false), _pendingFarmSwitch: { supplyPolicy: policy(true) } }),
  row(7, { farmMap: 'clean' }), row(8, null), row(9, '{"supplyPolicy":'),
  row(10, { supplyPolicy: { enabled: false, buyEnabled: true } }),
];

function memoryDb(source, { race, failAt } = {}) {
  const table = new Map(source.map(value => [value.charId, { ...value }]));
  const backups = new Map();
  const calls = [];
  const db = {
    table, backups, calls,
    async listRows() { return [...table.values()].map(value => ({ ...value })); },
    async readRow(id) { const value = table.get(id); return value && { ...value }; },
    async createBackup(name, values) {
      calls.push('backup');
      assert.equal(backups.has(name), false, 'backup cannot overwrite');
      backups.set(name, values.map(value => ({ charId: value.charId, revisionBefore: value.revision,
        targetRulesBefore: value.targetRules, revisionAfter: null, afterSha256: null })));
    },
    async readBackup(name) { return structuredClone(backups.get(name) ?? []); },
    async recordAfter(name, id, revisionAfter, afterSha256) {
      calls.push('recordAfter');
      Object.assign(backups.get(name).find(value => value.charId === id), { revisionAfter, afterSha256 });
    },
    async updateCas(id, revision, text) {
      calls.push('update');
      if (failAt === id) throw new Error('INJECTED_FAILURE');
      race?.(table, id);
      const value = table.get(id);
      if (!value || value.revision !== revision) return false;
      value.targetRules = text; value.revision++;
      return true;
    },
    async transaction(fn) {
      calls.push('transaction');
      const before = structuredClone([...table]);
      const beforeBackups = structuredClone([...backups]);
      try { return await fn(db); }
      catch (error) {
        table.clear(); before.forEach(([key, value]) => table.set(key, value));
        backups.clear(); beforeBackups.forEach(([key, value]) => backups.set(key, value));
        throw error;
      }
    },
  };
  return db;
}
const runDb = (db, options = {}) => migration.runDbMigration({ db, stripTrue: true, backupName: 'bak_w2', now: NOW, ...options });

test('W2 rewrite refuses unsafe exponent numbers instead of rounding unrelated data', () => {
  for (const number of ['9007199254740993e0', '1e400', '-9007199254740993.0', '9007199254740991.1', '1e-400', '0.10000000000000001']) {
    const text = `{"supplyPolicy":{"enabled":true},"cookie":${number}}`;
    assert.deepEqual(migration.convertTargetRules(text, { stripTrue: true }), { changed: false, text, skipped: 'UNSAFE_INTEGER' });
  }
});

test('W2 duplicate JSON keys cannot pass N2 check or be rewritten with last-key-wins semantics', async () => {
  for (const text of [
    '{"supplyPolicy":{"enabled":true},"supplyPolicy":{}}',
    '{"_pendingFarmSwitch":{"supplyPolicy":{"enabled":false},"supplyPolicy":{}}}',
    '{"supplyPolicy":{"enabled":true},"supply\\u0050olicy":{}}',
  ]) {
    assert.deepEqual(migration.convertTargetRules(text, { stripTrue: true }), { changed: false, text, skipped: 'DUPLICATE_KEY' });
    const checked = await runDb(memoryDb([row(1, text)]), { check: true });
    assert.equal(checked.n2Gate, 'BLOCKED');
    assert.deepEqual(checked.skipped, [{ charId: 1, reason: 'DUPLICATE_KEY' }]);
  }
});

test('W2 numeric safety examines number tokens, not safe 16-digit values or numeric strings', () => {
  for (const literal of ['1000000000000000', '9007199254740991', '"1234567890123456"', '"9007199254740993e0"']) {
    const text = `{"supplyPolicy":{"enabled":true},"cookie":${literal}}`;
    const converted = migration.convertTargetRules(text, { stripTrue: true });
    assert.equal(converted.changed, true);
    assert.equal(converted.skipped, null);
    assert.deepEqual(JSON.parse(converted.text), { supplyPolicy: {}, cookie: JSON.parse(literal) });
  }
});

test('W2 JSON safeguards cover config check/write and accept unambiguous escaped strings, arrays and safe numbers', opts, async () => {
  await mkdir(scratch, { recursive: true });
  const root = await mkdtemp(join(scratch, 'json-safety-'));
  try {
    const folder = join(root, 'player_1', 'config');
    await mkdir(folder, { recursive: true });
    const documents = [
      '{"supply":{"enabled":true},"supply":{}}',
      '{"supply":{"enabled":true},"cookie":9007199254740993e0}',
    ];
    for (const [index, text] of documents.entries()) await writeFile(join(folder, `character_${index}.json`), text);
    const checked = await migration.runConfigMigration({ instancesRoot: root, check: true });
    assert.equal(checked.n2Gate, 'BLOCKED');
    assert.equal(checked.enabledKeys, 1);
    assert.deepEqual(checked.skipped.map(entry => entry.reason), ['DUPLICATE_KEY']);
    const rewritten = await migration.runConfigMigration({ instancesRoot: root, execute: true, backupRoot: join(root, 'backup') });
    assert.deepEqual(rewritten.skipped.map(entry => entry.reason), ['DUPLICATE_KEY', 'UNSAFE_INTEGER']);
    assert.equal(rewritten.converted, 0);
    for (const [index, text] of documents.entries()) assert.equal(await readFile(join(folder, `character_${index}.json`), 'utf8'), text);
    assert.equal((await readdir(root)).includes('backup'), false);
    const valid = JSON.stringify({ supplyPolicy: { enabled: true }, values: [{ key: 1 }, { key: 2 }], note: '"key":{}\\', amount: 0.125 });
    const converted = migration.convertTargetRules(valid, { stripTrue: true });
    assert.equal(converted.changed, true);
    assert.deepEqual(JSON.parse(converted.text), { ...JSON.parse(valid), supplyPolicy: {} });
    const exponent = migration.convertTargetRules('{"supplyPolicy":{"enabled":true},"amount":1.25e2}', { stripTrue: true });
    assert.equal(JSON.parse(exponent.text).amount, 125);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('W2 DB strip: true/false, current/pending-only/mixed; false disables buying/withdraw first; unrelated values preserved', opts, async () => {
  const source = rows(); const db = memoryDb(source);
  const result = await runDb(db, { execute: true });
  assert.equal(result.converted, 7);
  assert.equal(db.calls.filter(call => call === 'transaction').length, 1);
  for (const id of [1, 2, 3, 4, 5, 6, 10]) {
    const original = JSON.parse(source.find(value => value.charId === id).targetRules);
    const expected = structuredClone(original);
    for (const value of [expected.supplyPolicy, expected._pendingFarmSwitch?.supplyPolicy]) {
      if (!value) continue;
      if (value.enabled === false) { value.buyEnabled = false; if (Object.hasOwn(value, 'withdrawEnabled')) value.withdrawEnabled = false; }
      delete value.enabled;
    }
    assert.deepEqual(JSON.parse(db.table.get(id).targetRules), expected, `char ${id}`);
    assert.equal(db.table.get(id).revision, id * 10 + 1);
  }
  for (const id of [7, 8, 9]) assert.deepEqual(db.table.get(id), source.find(value => value.charId === id));
  assert.ok(result.skipped.some(value => value.charId === 9 && value.reason === 'INVALID_JSON'));
  const backup = await db.readBackup('bak_w2');
  assert.equal(backup.length, 7);
  for (const entry of backup) {
    assert.equal(entry.targetRulesBefore, source.find(value => value.charId === entry.charId).targetRules);
    assert.equal(entry.afterSha256, sha(db.table.get(entry.charId).targetRules));
  }
  const before = db.calls.length;
  assert.equal((await runDb(db, { execute: true, backupName: 'bak_second' })).toConvert, 0);
  assert.equal(db.calls.length, before, 'idempotent: no transaction or backup');
});

test('W2 DB dry-run is zero writes, backup DDL and transaction included; NULL/broken/nonboolean never crash', opts, async () => {
  const db = memoryDb([...rows(), row(11, { supplyPolicy: policy('true') })]);
  const before = structuredClone([...db.table]);
  const result = await runDb(db);
  assert.equal(result.mode, 'DRY_RUN');
  assert.equal(result.toConvert, 7);
  assert.deepEqual(db.calls, []);
  assert.deepEqual([...db.table], before);
  assert.equal(db.backups.size, 0);
  assert.ok(result.skipped.some(value => value.charId === 11 && value.reason === 'NOT_BOOLEAN'));
});

test('W2 DB strip uses CAS: a changed row is skipped; transaction failure leaves no partial changes', opts, async () => {
  const db = memoryDb(rows(), { race: (table, id) => { if (id === 1) table.get(id).revision++; } });
  const result = await runDb(db, { execute: true });
  assert.equal(result.converted, 6);
  assert.ok(result.skipped.some(value => value.charId === 1 && value.reason === 'REVISION_CHANGED'));
  assert.equal(JSON.parse(db.table.get(1).targetRules).supplyPolicy.enabled, true);
  assert.equal((await db.readBackup('bak_w2')).find(value => value.charId === 1).revisionAfter, null);
  const failing = memoryDb(rows(), { failAt: 3 });
  const before = structuredClone([...failing.table]);
  await assert.rejects(runDb(failing, { execute: true }), /INJECTED_FAILURE/);
  assert.deepEqual([...failing.table], before);
  assert.ok((await failing.readBackup('bak_w2')).every(value => value.revisionAfter === null));
});

test('W2 DB rollback restores original bytes, keeps revision forward, protects changed content OR revision; dry rollback writes zero', opts, async () => {
  const source = rows().slice(0, 3); const db = memoryDb(source);
  await runDb(db, { execute: true });
  db.table.get(2).revision++;
  db.table.get(3).targetRules += ' ';
  const edited = structuredClone([...db.table]);
  const count = db.calls.length;
  const dry = await migration.rollbackDb({ db, backupName: 'bak_w2' });
  assert.equal(dry.restorable, 1);
  assert.equal(db.calls.length, count);
  assert.deepEqual([...db.table], edited);
  const result = await migration.rollbackDb({ db, backupName: 'bak_w2', execute: true });
  assert.equal(result.restored, 1);
  assert.deepEqual(result.modified.map(value => [value.charId, value.reason]), [[2, 'MODIFIED_SINCE'], [3, 'MODIFIED_SINCE']]);
  assert.equal(db.table.get(1).targetRules, source[0].targetRules);
  assert.equal(db.table.get(1).revision, 12);
  for (const id of [2, 3]) assert.deepEqual(db.table.get(id), new Map(edited).get(id));
});

test('W2 DB check counts keys (not truthiness), both paths and escaped keys; invalid JSON blocks gate; no writes even with execute', opts, async () => {
  const db = memoryDb([
    row(1, { supplyPolicy: policy(true), _pendingFarmSwitch: { supplyPolicy: policy(false) } }),
    row(2, { supplyPolicy: policy(null) }), row(3, { _pendingFarmSwitch: { supplyPolicy: policy('false') } }),
    row(4, '{"supplyPolicy":{"enabl\\u0065d":0}}'), row(5, null), row(6, '{broken'),
  ]);
  const before = structuredClone([...db.table]);
  const report = await runDb(db, { check: true, execute: true, backupName: undefined });
  assert.equal(report.mode, 'CHECK');
  assert.equal(report.enabledKeys, 5);
  assert.equal(report.enabledRecords, 4);
  assert.equal(report.n2Gate, 'BLOCKED');
  assert.deepEqual(db.calls, []);
  assert.deepEqual([...db.table], before);
  const clean = await runDb(memoryDb([row(1, { supplyPolicy: { buyEnabled: false } }), row(2, null)]), { check: true, backupName: undefined });
  assert.equal(clean.enabledKeys, 0);
  assert.equal(clean.n2Gate, 'PASS');
  const broken = await runDb(memoryDb([row(1, '{bad')]), { check: true, backupName: undefined });
  assert.equal(broken.enabledKeys, 0);
  assert.equal(broken.n2Gate, 'BLOCKED', 'zero known keys is not proof when a document is unreadable');
});

test('W2 mysql adapter check enumerates all documents, including escaped policy keys, without SQL writes', opts, async () => {
  const statements = [];
  const connection = { async query(sql) {
    statements.push(sql);
    // Model the real prefilter: escaped JSON property names have no literal supplyPolicy substring.
    const values = [{ charId: 1, revision: 1, targetRules: '{"supplyPolic\\u0079":{"enabled":true}}' },
      { charId: 2, revision: 1, targetRules: null }];
    return [/\bLIKE\b/i.test(sql) ? values.filter(value => value.targetRules?.includes('supplyPolicy')) : values];
  } };
  const db = await migration.mysqlAdapter(connection);
  const report = await runDb(db, { check: true, backupName: undefined });
  assert.equal(report.enabledKeys, 1);
  assert.equal(report.n2Gate, 'BLOCKED');
  assert.equal(statements.length, 1);
  assert.ok(statements.every(sql => /^SELECT\b/.test(sql)));
});

async function tree(root) {
  const output = {};
  async function walk(folder) {
    for (const item of await readdir(folder, { withFileTypes: true })) {
      const path = join(folder, item.name);
      if (item.isDirectory()) await walk(path);
      else { const info = await stat(path); output[relative(root, path)] = { sha: sha(await readFile(path)), mtimeMs: info.mtimeMs }; }
    }
  }
  await walk(root); return output;
}
async function fixture() {
  await mkdir(scratch, { recursive: true });
  const root = await mkdtemp(join(scratch, 'w2-'));
  const paths = {};
  const originals = {};
  for (const [id, enabled] of [[1, false], [2, true], [3, undefined], [4, null], [5, 'true']]) {
    const config = { revision: 7, combat: { huntSafety: { hp: 31 } }, supply: { weightTriggerPercent: 70,
      services: { buy: { rules: [{ item: '501', maxAmount: 100 }, { item: '645', maxAmount: 20 }] },
        withdraw: { rules: [{ item: '657', maxAmount: 4 }] }, storage: { enabled: false } },
      potionWeights: { rules: [{ itemId: 501, weightPercent: 30 }, { itemId: 645, weightPercent: 5 }] } } };
    if (enabled !== undefined) config.supply.enabled = enabled;
    paths[id] = join(root, `player_${id}`, 'config', `character_${id}.json`);
    await mkdir(join(paths[id], '..'), { recursive: true });
    originals[id] = Buffer.from(JSON.stringify(config, null, '\t') + '\r\n');
    await writeFile(paths[id], originals[id]);
  }
  for (const [id, text] of [[6, 'null\n'], [7, '{broken']]) {
    paths[id] = join(root, `player_${id}`, 'config', `character_${id}.json`);
    await mkdir(join(paths[id], '..'), { recursive: true });
    originals[id] = Buffer.from(text); await writeFile(paths[id], originals[id]);
  }
  for (const path of Object.values(paths)) await utimes(path, new Date('2026-01-01Z'), new Date('2026-01-01Z'));
  return { root, paths, originals, cleanup: () => rm(root, { recursive: true, force: true }) };
}
function cli(fx, ...args) {
  const hook = process.env.W2_MIGRATION_HOOK;
  const result = spawnSync(process.execPath, ['--max-old-space-size=2048', ...(hook ? ['--import', hook] : []),
    cliPath, '--target=config', `--instances-root=${fx.root}`, ...args],
  { encoding: 'utf8', timeout: 60_000, windowsHide: true });
  assert.ifError(result.error);
  return result;
}
function cliReport(fx, ...args) {
  const result = cli(fx, ...args);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test('W2 config real CLI check counts true/false/nonboolean keys, not backup files; remains read-only and gate explicit', opts, async () => {
  const fx = await fixture();
  try {
    const before = await tree(fx.root);
    const report = cliReport(fx, '--check');
    assert.equal(report.mode, 'CHECK');
    assert.equal(report.enabledKeys, 4);
    assert.equal(report.enabledRecords, 4);
    assert.equal(report.n2Gate, 'BLOCKED');
    assert.ok(report.skipped.some(value => value.reason === 'INVALID_JSON'));
    assert.deepEqual(await tree(fx.root), before);
    await rm(fx.paths[7]);
    const executed = cliReport(fx, '--strip-true', '--execute', `--backup-root=${join(fx.root, '_backup', 'w2')}`);
    assert.equal(executed.converted, 4);
    const clean = cliReport(fx, '--check');
    assert.equal(clean.enabledKeys, 0);
    assert.equal(clean.n2Gate, 'PASS', 'backups and JSON null do not produce false positives');
  } finally { await fx.cleanup(); }
});

test('W2 config real CLI strip dry-run: zero writes/mtime changes/backup creation; false uses shared conversion semantics', opts, async () => {
  const fx = await fixture();
  try {
    const before = await tree(fx.root);
    const dry = cliReport(fx, '--strip-true', '--dry-run');
    assert.equal(dry.mode, 'DRY_RUN'); assert.equal(dry.toConvert, 4); assert.equal(dry.converted, 0);
    assert.deepEqual(await tree(fx.root), before);
    const backup = join(fx.root, '_backup', 'w2');
    const result = cliReport(fx, '--strip-true', '--execute', `--backup-root=${backup}`);
    assert.equal(result.converted, 4);
    const off = JSON.parse(await readFile(fx.paths[1], 'utf8'));
    assert.equal(Object.hasOwn(off.supply, 'enabled'), false);
    assert.deepEqual(off.supply.services.buy.rules.map(value => value.disabled), [true, true]);
    assert.deepEqual(off.supply.services.withdraw.rules.map(value => value.disabled), [true]);
    assert.deepEqual(off.supply.potionWeights.rules.map(value => value.weightPercent), [0, 0]);
    assert.equal(off.supply.services.storage.enabled, false); assert.equal(off.supply.weightTriggerPercent, 70);
    assert.deepEqual(off.combat, JSON.parse(fx.originals[1]).combat); assert.equal(off.revision, 8);
    for (const id of [2, 4, 5]) {
      const expected = JSON.parse(fx.originals[id]); expected.revision++; delete expected.supply.enabled;
      assert.deepEqual(JSON.parse(await readFile(fx.paths[id], 'utf8')), expected);
    }
    for (const id of [3, 6, 7]) assert.deepEqual(await readFile(fx.paths[id]), fx.originals[id]);
    const manifest = JSON.parse(await readFile(join(backup, 'manifest.json'), 'utf8'));
    assert.equal(manifest.entries.length, 4);
    for (const entry of manifest.entries) {
      assert.equal(sha(await readFile(join(backup, 'files', entry.relativePath))), entry.beforeSha256);
      assert.equal(sha(await readFile(join(fx.root, entry.relativePath))), entry.afterSha256);
      assert.deepEqual([entry.beforeRevision, entry.afterRevision], [7, 8]);
    }
    const snapshot = await tree(fx.root);
    assert.equal(cliReport(fx, '--strip-true', '--execute', `--backup-root=${join(fx.root, '_backup', 'again')}`).toConvert, 0);
    assert.deepEqual(await tree(fx.root), snapshot);
  } finally { await fx.cleanup(); }
});

test('W2 config real CLI rollback: exact original bytes, player-modified file protected, dry rollback zero writes', opts, async () => {
  const fx = await fixture();
  try {
    const backup = join(fx.root, '_backup', 'w2');
    cliReport(fx, '--strip-true', '--execute', `--backup-root=${backup}`);
    const player = Buffer.from('{"revision":99,"supply":{"weightTriggerPercent":61}}\r\n');
    await writeFile(fx.paths[2], player);
    const before = await tree(fx.root);
    const dry = cliReport(fx, `--rollback=${backup}`, '--dry-run');
    assert.equal(dry.restorable, 3); assert.equal(dry.restored, 0);
    assert.deepEqual(await tree(fx.root), before);
    const report = cliReport(fx, `--rollback=${backup}`, '--execute');
    assert.equal(report.restored, 3);
    assert.deepEqual(report.modified.map(value => value.reason), ['MODIFIED_SINCE']);
    assert.deepEqual(await readFile(fx.paths[2]), player);
    for (const id of [1, 4, 5]) assert.deepEqual(await readFile(fx.paths[id]), fx.originals[id]);
    assert.equal(cliReport(fx, `--rollback=${backup}`, '--execute').restored, 0);
  } finally { await fx.cleanup(); }
});

test('W2 config CAS and check API: changed bytes not overwritten; check overrides execute without creating backups', opts, async () => {
  const fx = await fixture();
  try {
    const before = await tree(fx.root);
    const check = await migration.runConfigMigration({ instancesRoot: fx.root, check: true, execute: true });
    assert.equal(check.mode, 'CHECK'); assert.equal(check.enabledKeys, 4);
    assert.deepEqual(await tree(fx.root), before);
    const player = Buffer.from('{"revision":99,"supply":{"enabled":false}}');
    const result = await migration.runConfigMigration({ instancesRoot: fx.root, stripTrue: true, execute: true,
      backupRoot: join(fx.root, '_backup', 'cas'), now: NOW,
      beforeWrite: async path => { if (path === fx.paths[1]) await writeFile(path, player); } });
    assert.equal(result.converted, 3);
    assert.ok(result.skipped.some(value => value.reason === 'CHANGED_DURING_RUN'));
    assert.deepEqual(await readFile(fx.paths[1]), player);
  } finally { await fx.cleanup(); }
});

test('W2 CLI rejects dry-run+execute (any order/value), check+execute and conflicting actions before any write', opts, async () => {
  const fx = await fixture();
  try {
    const before = await tree(fx.root);
    for (const flags of [
      ['--dry-run', '--execute'], ['--execute', '--dry-run'], ['--dry-run=false', '--execute'],
      ['--check', '--execute'], ['--check', '--rollback=/none'], ['--strip-true', '--restore-enabled'],
      ['--strip-true', '--rollback=/none'],
    ]) {
      const result = cli(fx, ...flags);
      assert.equal(result.status, 2, `${flags}: ${result.stdout} ${result.stderr}`);
      assert.equal(typeof JSON.parse(result.stderr).error, 'string');
      assert.deepEqual(await tree(fx.root), before);
    }
  } finally { await fx.cleanup(); }
});

// Review r4 M1: W2 removed the read safety net, so the config gate must pass before W2 goes live.
const runbookUrl = new URL('../docs/project-control/g211-supply-switch-w2-runbook.md', import.meta.url);
function deployOrder(text) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex(line => line.startsWith('## 部署順序'));
  assert.ok(start >= 0, 'deployment order section missing');
  const end = lines.findIndex((line, index) => index > start && line.startsWith('## '));
  const section = lines.slice(start, end < 0 ? undefined : end);
  const configCheck = section.findIndex(line => line.includes('--target=config') && line.includes('--check'));
  const w2Live = section.findIndex(line => /^\d+\.\s+\*\*W2 上線\*\*/.test(line));
  return { configCheck, w2Live };
}

test('W2 runbook deployment order puts the config check before W2 goes live', async () => {
  const { configCheck, w2Live } = deployOrder(await readFile(runbookUrl, 'utf8'));
  assert.ok(configCheck >= 0, 'config --check step missing');
  assert.ok(w2Live >= 0, 'W2 go-live step missing');
  assert.ok(configCheck < w2Live, `config --check (line ${configCheck}) must precede W2 go-live (line ${w2Live})`);
});

test('W2 CLI warns on stderr that --strip-true is a no-op for the config target, and stays quiet without it', opts, async () => {
  const fx = await fixture();
  try {
    const flagged = cli(fx, '--strip-true', '--dry-run');
    assert.equal(flagged.status, 0, flagged.stderr);
    assert.match(JSON.parse(flagged.stderr).warning, /^STRIP_TRUE_NOOP_FOR_CONFIG/);
    const plain = cli(fx, '--dry-run');
    assert.equal(plain.status, 0, plain.stderr);
    assert.equal(plain.stderr, '');
  } finally { await fx.cleanup(); }
});
