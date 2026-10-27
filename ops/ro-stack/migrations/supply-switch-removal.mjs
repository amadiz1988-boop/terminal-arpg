#!/usr/bin/env node
// G8L-211 PR-W1: one-off conversion "supply switch OFF -> every consumable at 0%" (PLAN supply-switch-removal §3).
//
//   Config files (Dashboard STOPPED):
//     node ops/ro-stack/migrations/supply-switch-removal.mjs --target=config --instances-root=<dir> [--execute] [--backup-root=<dir>]
//     node ops/ro-stack/migrations/supply-switch-removal.mjs --target=config --instances-root=<dir> --rollback=<backup dir> [--execute]
//     node ops/ro-stack/migrations/supply-switch-removal.mjs --target=config --instances-root=<dir> --restore-enabled [--execute]   (W1 -> old Web rollback: puts supply.enabled:true back)
//   persistent_agent_state.target_rules (map-server STOPPED; password only from env RO_DB_PASSWORD):
//     node ops/ro-stack/migrations/supply-switch-removal.mjs --target=db --host=H --port=P --database=D --user=U [--execute] [--backup-table=NAME]
//     node ops/ro-stack/migrations/supply-switch-removal.mjs --target=db --host=H --port=P --database=D --user=U --rollback --backup-table=NAME [--execute]
//
// Every mode is a DRY RUN unless --execute is given. There is no default database location: the host, port,
// database and user must be named, so a forgotten flag can never reach a production port by accident.
// Backup first (original bytes / original rows), then change; a rollback restores only what still equals the
// post-migration content, and lists (never overwrites) anything a player or Native changed since.
// W2: --strip-true removes both boolean values from both DB policy paths; false first disables purchases.
// --target=config --strip-true retains the shared W1 conversion (true/other values only lose the key).
// --check is read-only: enabledKeys counts ALL values, n2Gate is PASS only with zero keys and no unreadable JSON.
// N2 admission requires BOTH config and DB reports to PASS (PLAN §3.4 / §6.4), before 2026-11-15.
// Keep rollback backups until 7 days after W2/N2 deployment; do not retire this script before that window.
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { convertSupplySwitch } from '../dashboard/supply-switch-migration.mjs';

const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const NAME_RE = /^[a-z0-9_]{1,64}$/;
const POLICY_PATHS = [['supplyPolicy'], ['_pendingFarmSwitch', 'supplyPolicy']];
const hasKey = (value) => isRecord(value) && Object.hasOwn(value, 'enabled');

// Compare decimal values without converting their exponent/mantissa through a floating-point number.
function decimalIdentity(source) {
  const [, sign, whole, fraction = '', exponent = '0'] = source.match(/^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/);
  const digits = (whole + fraction).replace(/^0+/, '');
  if (!digits) return '0';
  const significant = digits.replace(/0+$/, '');
  return `${sign}${significant}e${BigInt(exponent) - BigInt(fraction.length) + BigInt(digits.length - significant.length)}`;
}

function parseDocument(text, forWrite = false) {
  text = String(text);
  const root = JSON.parse(text, (_key, value, context) => {
    if (forWrite && typeof value === 'number' && (!Number.isFinite(value)
      || (Number.isInteger(value) && !Number.isSafeInteger(value))
      || decimalIdentity(context.source) !== decimalIdentity(JSON.stringify(value)))) {
      throw Object.assign(new Error('UNSAFE_INTEGER'), { code: 'UNSAFE_INTEGER' });
    }
    return value;
  });
  // JSON.parse validates syntax; this scan only detects repeated decoded object keys.
  // Reject ambiguity rather than trusting JS's last-key-wins vs MariaDB's first-key-wins.
  const scopes = [];
  const colon = /\s*:/y;
  for (const token of text.matchAll(/"(?:[^"\\]|\\.)*"|[{}\[\]]/g)) {
    const value = token[0];
    if (value === '{' || value === '[') scopes.push(value === '{' ? new Set() : null);
    else if (value === '}' || value === ']') scopes.pop();
    else {
      colon.lastIndex = token.index + value.length;
      if (!colon.test(text)) continue;
      const key = JSON.parse(value);
      const keys = scopes.at(-1);
      if (keys.has(key)) throw Object.assign(new Error('DUPLICATE_KEY'), { code: 'DUPLICATE_KEY' });
      keys.add(key);
    }
  }
  return root;
}
const parseReason = (error) => ['DUPLICATE_KEY', 'UNSAFE_INTEGER'].includes(error.code) ? error.code : 'INVALID_JSON';

// Key existence, not value truthiness/type: even enabled:null or "false" blocks N2.
const checkReport = (target) => ({ target, mode: 'CHECK', scanned: 0, enabledKeys: 0, enabledRecords: 0, skipped: [], n2Gate: 'BLOCKED' });
function countKeys(report, policies) {
  const count = policies.filter(hasKey).length;
  report.enabledKeys += count;
  if (count) report.enabledRecords++;
}
function finishCheck(report) {
  report.n2Gate = report.enabledKeys === 0 && report.skipped.every((entry) => entry.reason === 'NULL_DOCUMENT') ? 'PASS' : 'BLOCKED';
  return report;
}

// ---- config files ---------------------------------------------------------------------------------------------
async function atomicWrite(path, bytes) {
  await mkdir(dirname(path), { recursive: true });
  const temp = `${path}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(temp, bytes);
  await rename(temp, path);
}

async function configFiles(instancesRoot, strict = false) {
  const files = [];
  const accounts = await readdir(instancesRoot, { withFileTypes: true }).catch((error) => { if (strict) throw error; return []; });
  for (const account of accounts.filter((entry) => entry.isDirectory() && /^player_[0-9]+$/.test(entry.name))) {
    const folder = join(instancesRoot, account.name, 'config');
    const entries = await readdir(folder, { withFileTypes: true }).catch((error) => {
      if (strict && error.code !== 'ENOENT') throw error;
      return [];
    });
    for (const entry of entries.filter((item) => item.isFile() && /^character_[0-9]+\.json$/.test(item.name)))
      files.push(join(folder, entry.name));
  }
  return files.sort();
}

async function checkConfigs(instancesRoot) {
  const report = checkReport('config');
  // Discovery failures must fail closed, never become an empty/PASS inventory.
  for (const path of await configFiles(instancesRoot, true)) {
    report.scanned++;
    const relativePath = relative(instancesRoot, path).replaceAll('\\', '/');
    let bytes;
    try { bytes = await readFile(path, 'utf8'); }
    catch { report.skipped.push({ relativePath, reason: 'READ_FAILED' }); continue; }
    let config;
    try { config = parseDocument(bytes); }
    catch (error) { report.skipped.push({ relativePath, reason: parseReason(error) }); continue; }
    if (config === null) report.skipped.push({ relativePath, reason: 'NULL_DOCUMENT' });
    countKeys(report, [config?.supply]);
  }
  return finishCheck(report);
}

// One pass over every character config: `plan(config)` returns { next, converted } for a file to change, or null.
// Same safety for both passes: backup of the original bytes + manifest first, re-read compare before the write.
async function configPass({ instancesRoot, execute, backupRoot, now, beforeWrite, kind, plan }) {
  const report = { target: 'config', mode: execute ? 'EXECUTE' : 'DRY_RUN', scanned: 0, toConvert: 0, toOff: 0, converted: 0,
    skipped: [], backupRoot: execute ? backupRoot : null };
  const entries = [];
  for (const path of await configFiles(instancesRoot)) {
    report.scanned++;
    const relativePath = relative(instancesRoot, path).replaceAll('\\', '/');
    const bytes = await readFile(path);
    let config;
    try { config = parseDocument(bytes.toString('utf8'), true); } catch (error) { report.skipped.push({ relativePath, reason: parseReason(error) }); continue; }
    const step = plan(config);
    if (!step) continue;
    const { next, converted } = step;
    report.toConvert++;
    if (converted) report.toOff++;
    if (!execute) continue;
    if (!backupRoot) throw new Error('BACKUP_ROOT_REQUIRED');
    await beforeWrite?.(path);
    if (sha256(await readFile(path)) !== sha256(bytes)) { report.skipped.push({ relativePath, reason: 'CHANGED_DURING_RUN' }); continue; }
    const after = Buffer.from(`${JSON.stringify(next, null, 2)}\n`, 'utf8');
    await atomicWrite(join(backupRoot, 'files', relativePath), bytes); // backup before the first change
    await atomicWrite(path, after);
    entries.push({ relativePath, beforeSha256: sha256(bytes), afterSha256: sha256(after),
      beforeRevision: config.revision, afterRevision: next.revision, converted });
    report.converted++;
  }
  if (execute && entries.length) {
    await atomicWrite(join(backupRoot, 'manifest.json'), Buffer.from(`${JSON.stringify({ kind, at: now, entries }, null, 2)}\n`, 'utf8'));
  }
  return report;
}

export function runConfigMigration({ instancesRoot, execute = false, backupRoot, now = new Date().toISOString(), beforeWrite, check = false } = {}) {
  if (check) return checkConfigs(instancesRoot); // precedence also protects callers outside the CLI
  return configPass({ instancesRoot, execute, backupRoot, now, beforeWrite, kind: 'supply-switch-removal-config',
    plan: (config) => {
      if (!hasKey(config?.supply)) return null;
      const { config: next, converted } = convertSupplySwitch(config, { at: now });
      return { next, converted };
    } });
}

// Review M1: a W1 -> old Web rollback. A file W1 saved (or created) has no supply.enabled and the old Web refuses
// to load it. Put supply.enabled:true back (the purchase rows are already disabled / 0%, so behaviour is unchanged:
// return and store, buy nothing). Same backup + manifest + dry run; the manifest can be undone with --rollback.
export function runRestoreEnabled({ instancesRoot, execute = false, backupRoot, now = new Date().toISOString(), beforeWrite } = {}) {
  return configPass({ instancesRoot, execute, backupRoot, now, beforeWrite, kind: 'supply-switch-restore-enabled',
    plan: (config) => {
      if (!isRecord(config) || !isRecord(config.supply) || Object.hasOwn(config.supply, 'enabled')) return null;
      const next = JSON.parse(JSON.stringify(config));
      next.supply.enabled = true;
      next.migration = { ...(isRecord(next.migration) ? next.migration : {}), supplyEnabledRestore: { at: now } };
      if (Number.isSafeInteger(next.revision)) next.revision += 1;
      return { next, converted: false };
    } });
}

export async function rollbackConfigs({ instancesRoot, backupDir, execute = false } = {}) {
  const manifest = JSON.parse(await readFile(join(backupDir, 'manifest.json'), 'utf8'));
  const report = { target: 'config', mode: execute ? 'EXECUTE' : 'DRY_RUN', restorable: 0, restored: 0, modified: [] };
  for (const entry of manifest.entries) {
    const path = join(instancesRoot, entry.relativePath);
    const current = await readFile(path).catch(() => null);
    if (!current) { report.modified.push({ relativePath: entry.relativePath, reason: 'MISSING' }); continue; }
    if (sha256(current) === entry.beforeSha256) continue; // already the original
    if (sha256(current) !== entry.afterSha256) { report.modified.push({ relativePath: entry.relativePath, reason: 'MODIFIED_SINCE' }); continue; }
    const original = await readFile(join(backupDir, 'files', entry.relativePath));
    if (sha256(original) !== entry.beforeSha256) { report.modified.push({ relativePath: entry.relativePath, reason: 'BACKUP_CORRUPT' }); continue; }
    report.restorable++;
    if (!execute) continue;
    await atomicWrite(path, original);
    report.restored++;
  }
  return report;
}

// ---- persistent_agent_state.target_rules ----------------------------------------------------------------------
// Text -> { changed, text, skipped }. enabled:false becomes enabled:true + buyEnabled:false (+ withdrawEnabled:false
// when the key exists), which both the old and the new Native read as "return and store, buy nothing".
export function convertTargetRules(text, { stripTrue = false } = {}) {
  const keep = (skipped = null) => ({ changed: false, text, skipped });
  let root;
  try { root = parseDocument(text, true); } catch (error) { return keep(parseReason(error)); }
  if (!isRecord(root)) return keep();
  let changed = false;
  for (const path of POLICY_PATHS) {
    const holder = path.length === 1 ? root : root[path[0]];
    const policy = holder?.[path.at(-1)];
    if (!hasKey(policy)) continue;
    if (typeof policy.enabled !== 'boolean') return keep('NOT_BOOLEAN');
    if (!policy.enabled) {
      policy.buyEnabled = false;
      if (Object.hasOwn(policy, 'withdrawEnabled')) policy.withdrawEnabled = false;
    } else if (!stripTrue) continue;
    if (stripTrue) delete policy.enabled;
    else policy.enabled = true; // W1 compatibility: old Native still requires the key
    changed = true;
  }
  return changed ? { changed: true, text: JSON.stringify(root), skipped: null } : keep();
}

async function checkDb(db) {
  const report = checkReport('db');
  for (const row of await db.listRows({ all: true })) {
    report.scanned++;
    if (row.targetRules === null) { report.skipped.push({ charId: row.charId, reason: 'NULL_DOCUMENT' }); continue; }
    let root;
    try { root = parseDocument(row.targetRules); }
    catch (error) { report.skipped.push({ charId: row.charId, reason: parseReason(error) }); continue; }
    countKeys(report, [root?.supplyPolicy, root?._pendingFarmSwitch?.supplyPolicy]);
  }
  return finishCheck(report);
}

export async function runDbMigration({ db, execute = false, backupName, now = new Date().toISOString(), stripTrue = false, check = false } = {}) {
  if (check) return checkDb(db); // SELECT only; no backup name, DDL, transaction or UPDATE required
  if (!NAME_RE.test(backupName ?? '')) throw new Error('BACKUP_NAME_INVALID');
  const report = { target: 'db', mode: execute ? 'EXECUTE' : 'DRY_RUN', scanned: 0, toConvert: 0, converted: 0, skipped: [], backupName: execute ? backupName : null, at: now };
  const plan = [];
  for (const row of await db.listRows({ all: stripTrue })) {
    report.scanned++;
    const result = convertTargetRules(row.targetRules, { stripTrue });
    if (result.skipped) { report.skipped.push({ charId: row.charId, reason: result.skipped }); continue; }
    if (result.changed) plan.push({ row, text: result.text });
  }
  report.toConvert = plan.length;
  if (!execute || !plan.length) return report;
  await db.createBackup(backupName, plan.map((item) => item.row)); // refuses to overwrite an existing backup
  await db.transaction(async (tx) => {
    for (const { row, text } of plan) {
      if (!(await tx.updateCas(row.charId, row.revision, text))) { report.skipped.push({ charId: row.charId, reason: 'REVISION_CHANGED' }); continue; }
      await tx.recordAfter(backupName, row.charId, row.revision + 1, sha256(text));
      report.converted++;
    }
  });
  return report;
}

export async function rollbackDb({ db, backupName, execute = false } = {}) {
  if (!NAME_RE.test(backupName ?? '')) throw new Error('BACKUP_NAME_INVALID');
  const report = { target: 'db', mode: execute ? 'EXECUTE' : 'DRY_RUN', restorable: 0, restored: 0, modified: [] };
  const restorable = [];
  for (const entry of (await db.readBackup(backupName)).filter((row) => row.revisionAfter !== null)) {
    const current = await db.readRow(entry.charId);
    if (!current) { report.modified.push({ charId: entry.charId, reason: 'MISSING' }); continue; }
    if (current.revision !== entry.revisionAfter || sha256(current.targetRules ?? '') !== entry.afterSha256) {
      report.modified.push({ charId: entry.charId, reason: 'MODIFIED_SINCE' }); continue;
    }
    restorable.push({ entry, current });
  }
  report.restorable = restorable.length;
  if (!execute || !restorable.length) return report;
  await db.transaction(async (tx) => {
    for (const { entry, current } of restorable) {
      // The revision keeps moving forward; only the content goes back.
      if (await tx.updateCas(entry.charId, current.revision, entry.targetRulesBefore)) report.restored++;
      else report.modified.push({ charId: entry.charId, reason: 'REVISION_CHANGED' });
    }
  });
  return report;
}

// MariaDB adapter (mysql2). Same operations as the in-memory adapter used by the tests.
export async function mysqlAdapter(connection, backupTable) {
  const table = 'persistent_agent_state';
  const guard = (name) => { if (!NAME_RE.test(name)) throw new Error('BACKUP_NAME_INVALID'); return `\`${name}\``; };
  const adapter = {
    async listRows({ all = false } = {}) {
      // W2/check cannot prefilter by a literal substring: valid JSON keys can use Unicode escapes.
      const where = all ? '' : " WHERE target_rules IS NOT NULL AND target_rules LIKE '%supplyPolicy%'";
      const [rows] = await connection.query(`SELECT char_id AS charId, revision, target_rules AS targetRules FROM ${table}${where}`);
      return rows.map((row) => ({ charId: Number(row.charId), revision: Number(row.revision), targetRules: row.targetRules === null ? null : String(row.targetRules) }));
    },
    async readRow(charId) {
      const [[row]] = await connection.query(`SELECT char_id AS charId, revision, target_rules AS targetRules FROM ${table} WHERE char_id=?`, [charId]);
      return row ? { charId: Number(row.charId), revision: Number(row.revision), targetRules: row.targetRules === null ? null : String(row.targetRules) } : null;
    },
    async createBackup(name, rows) {
      const bak = guard(name);
      await connection.query(`CREATE TABLE ${bak} (char_id INT UNSIGNED NOT NULL PRIMARY KEY, revision_before BIGINT UNSIGNED NOT NULL, target_rules_before LONGTEXT NULL, revision_after BIGINT UNSIGNED NULL, after_sha256 CHAR(64) NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
      for (const row of rows) await connection.query(`INSERT INTO ${bak} (char_id, revision_before, target_rules_before) VALUES (?,?,?)`, [row.charId, row.revision, row.targetRules]);
    },
    async recordAfter(name, charId, revisionAfter, afterSha256) {
      await connection.query(`UPDATE ${guard(name)} SET revision_after=?, after_sha256=? WHERE char_id=?`, [revisionAfter, afterSha256, charId]);
    },
    async readBackup(name) {
      const [rows] = await connection.query(`SELECT char_id, revision_before, target_rules_before, revision_after, after_sha256 FROM ${guard(name)} ORDER BY char_id`);
      return rows.map((row) => ({ charId: Number(row.char_id), revisionBefore: Number(row.revision_before), targetRulesBefore: row.target_rules_before,
        revisionAfter: row.revision_after === null ? null : Number(row.revision_after), afterSha256: row.after_sha256 }));
    },
    async updateCas(charId, expectedRevision, text) {
      const [result] = await connection.query(`UPDATE ${table} SET target_rules=?, revision=revision+1 WHERE char_id=? AND revision=?`, [text, charId, expectedRevision]);
      return result.affectedRows === 1;
    },
    async transaction(fn) {
      await connection.beginTransaction();
      try { const value = await fn(adapter); await connection.commit(); return value; }
      catch (error) { await connection.rollback(); throw error; }
    },
  };
  if (backupTable) guard(backupTable);
  return adapter;
}

// ---- CLI --------------------------------------------------------------------------------------------------------
export function parseCli(argv) {
  const flags = new Map(argv.map((arg) => { const [key, ...rest] = arg.replace(/^--/, '').split('='); return [key, rest.length ? rest.join('=') : true]; }));
  const target = flags.get('target');
  if (!['config', 'db'].includes(target)) throw new Error('TARGET_REQUIRED');
  if (flags.has('dry-run') && flags.has('execute')) throw new Error('DRY_RUN_NO_EXECUTE');
  const options = { target, execute: flags.get('execute') === true, rollback: flags.get('rollback') ?? false,
    restoreEnabled: flags.get('restore-enabled') === true, stripTrue: flags.get('strip-true') === true, check: flags.get('check') === true };
  for (const key of ['execute', 'dry-run', 'restore-enabled', 'strip-true', 'check']) {
    if (flags.has(key) && flags.get(key) !== true) throw new Error(`BOOLEAN_FLAG_REQUIRED: ${key}`);
  }
  if (options.restoreEnabled && target !== 'config') throw new Error('RESTORE_ENABLED_CONFIG_ONLY');
  if (options.restoreEnabled && options.rollback) throw new Error('RESTORE_ENABLED_NO_ROLLBACK');
  if (options.check && (options.execute || options.rollback || options.restoreEnabled)) throw new Error('CHECK_READ_ONLY');
  if (options.stripTrue && (options.restoreEnabled || options.rollback)) throw new Error('STRIP_TRUE_NO_RESTORE_OR_ROLLBACK');
  if (target === 'config') {
    // Review m5: the config pass always strips (shared conversion); the flag is accepted but changes nothing.
    if (options.stripTrue) console.error(JSON.stringify({ warning: 'STRIP_TRUE_NOOP_FOR_CONFIG: config target always strips; flag has no effect' }));
    if (typeof flags.get('instances-root') !== 'string') throw new Error('INSTANCES_ROOT_REQUIRED');
    return { ...options, instancesRoot: flags.get('instances-root'), backupRoot: typeof flags.get('backup-root') === 'string' ? flags.get('backup-root') : null };
  }
  for (const key of ['host', 'port', 'database', 'user']) if (typeof flags.get(key) !== 'string') throw new Error('DB_CONNECTION_REQUIRED');
  const port = Number(flags.get('port'));
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('DB_CONNECTION_REQUIRED');
  const backupTable = typeof flags.get('backup-table') === 'string' ? flags.get('backup-table') : null;
  if (backupTable !== null && !NAME_RE.test(backupTable)) throw new Error('BACKUP_NAME_INVALID');
  return { ...options, host: flags.get('host'), port, database: flags.get('database'), user: flags.get('user'), backupTable };
}

async function main() {
  const options = parseCli(process.argv.slice(2));
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  let report;
  if (options.target === 'config') {
    const backupRoot = options.backupRoot ?? join(options.instancesRoot, '_backup', `supply-switch-${options.restoreEnabled ? 'restore-enabled-' : ''}${stamp}`);
    const pass = options.restoreEnabled ? runRestoreEnabled : runConfigMigration;
    report = options.rollback
      ? await rollbackConfigs({ instancesRoot: options.instancesRoot, backupDir: options.rollback, execute: options.execute })
      : await pass({ instancesRoot: options.instancesRoot, execute: options.execute, backupRoot, check: options.check });
  } else {
    const password = process.env.RO_DB_PASSWORD;
    if (!password) throw new Error('NO_DB_PASSWORD: set RO_DB_PASSWORD');
    const { default: mysql } = await import('mysql2/promise');
    const connection = await mysql.createConnection({ host: options.host, port: options.port, user: options.user, password, database: options.database });
    try {
      const backupName = options.backupTable ?? `persistent_agent_state_bak_supply_switch_${stamp.slice(0, 8)}`;
      const db = await mysqlAdapter(connection, backupName);
      console.log(JSON.stringify({ target: 'db', host: options.host, port: options.port, database: options.database, backupName, execute: options.execute }));
      report = options.rollback ? await rollbackDb({ db, backupName, execute: options.execute })
        : await runDbMigration({ db, execute: options.execute, backupName, stripTrue: options.stripTrue, check: options.check });
    } finally { await connection.end(); }
  }
  console.log(JSON.stringify(report, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => { console.error(JSON.stringify({ error: error.message })); process.exitCode = 2; });
}
