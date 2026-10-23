// Offline is_test character rows, not an account rollback or deleted-character resurrection.
import { createHash } from 'node:crypto';
import { lstat, open, readFile } from 'node:fs/promises';
import { resolve, dirname, parse } from 'node:path';
import { pathToFileURL } from 'node:url';

const MAX_BYTES = 64 * 1024 * 1024;
const DIRECT = new Set(('char inventory cart_inventory memo skill hotkey char_reg_num char_reg_str sc_data bonus_script quest achievement skillcooldown mercenary_owner mercenary homunculus elemental friends persistent_agent_state character_meta').split(' '));
const GUARDED = new Set(('guild guild_member guild_expulsion guild_storage_log buyingstores vendings party_bookings character_meta_audit persistent_agent_command persistent_agent_combat_event persistent_agent_live_character persistent_agent_live_dialog persistent_agent_live_entity persistent_agent_live_inventory persistent_agent_live_quest persistent_agent_live_quest_sequence persistent_agent_live_refine persistent_agent_live_shop persistent_agent_live_skill persistent_agent_live_status persistent_agent_quest_checkpoint persistent_agent_rollout_allowlist persistent_agent_rollout_event persistent_life_event persistent_life_session web_admin_quarantine_recovery_events web_character_grants web_quest_commit web_quest_runtime web_voice_messages').split(' '));
const INDIRECT = new Set(['pet', 'mail', 'mail_attachments', 'skill_homunculus', 'skillcooldown_homunculus', 'skillcooldown_mercenary']);
const RELATIONS = ['party_id', 'guild_id', 'clan_id', 'partner_id', 'father', 'mother', 'child'];
const fail = code => { throw new Error(code); };
const enc = value => Buffer.from(String(value)).toString('hex').toUpperCase();
const text = value => value === null || value === undefined ? '' : Buffer.from(value, 'hex').toString();
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])])) : value;
const json = value => JSON.stringify(canonical(value));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const equal = (a, b) => json(a) === json(b);
const rowHash = rows => sha(json(rows.map(json).sort()));
const ident = name => /^[a-zA-Z0-9_]+$/.test(name) ? `\`${name}\`` : fail('SCHEMA_IDENTIFIER');
export const selected = (row, conditions = []) => conditions.some(condition =>
  Object.entries(condition).every(([key, values]) => values.includes(row[key])));

function checkCatalog(catalog) {
  if (!catalog?.tables?.length || catalog.tables.length > 256) fail('SCHEMA_LIMIT');
  if (catalog.triggers?.length) fail('TRIGGER_UNSUPPORTED');
  for (const t of catalog.tables) {
    ident(t.name);
    if (!['InnoDB', 'MyISAM'].includes(t.engine)) fail('SCHEMA_ENGINE');
    for (const c of t.columns) ident(c.name);
    if (t.columns.some(c => ['char_id', 'character_id'].includes(c.name)) &&
        !DIRECT.has(t.name) && !GUARDED.has(t.name) && !INDIRECT.has(t.name)) fail('UNKNOWN_SCOPE');
    if ((DIRECT.has(t.name) || INDIRECT.has(t.name)) && t.columns.some(c => /GENERATED/i.test(c.extra))) fail('SCHEMA_GENERATED');
  }
  for (const required of ['char', 'inventory', 'cart_inventory', 'web_account_flags'])
    if (!catalog.tables.some(t => t.name === required)) fail('SCHEMA_REQUIRED');
  // Only the upstream mail cascade is admitted. Never disable FOREIGN_KEY_CHECKS.
  for (const fk of catalog.foreign ?? [])
    if (fk.table !== 'mail_attachments' || fk.column !== 'id' || fk.parent !== 'mail' || fk.parentColumn !== 'id' || fk.parentDatabase !== fk.database)
      fail('SCHEMA_FOREIGN_KEY');
}
function validateRows(catalog, data, partial = false) {
  if (!data || typeof data !== 'object' || Array.isArray(data) || Buffer.byteLength(json(data)) > MAX_BYTES) fail('SCOPE_LIMIT');
  let count = 0;
  for (const [name, rows] of Object.entries(data)) {
    const table = catalog.tables.find(t => t.name === name);
    if (!table || !Array.isArray(rows) || rows.length > 20000) fail('SCOPE_TABLE');
    count += rows.length;
    const columns = table.columns.map(c => c.name).sort();
    for (const r of rows) {
      if (!equal(Object.keys(r).sort(), columns)) fail('SCOPE_COLUMNS');
      for (const value of Object.values(r))
        if (value !== null && (typeof value !== 'string' || !/^(?:[0-9A-F]{2})*$/.test(value))) fail('HEX_INVALID');
    }
  }
  if (count > 100000 || (!partial && !equal(Object.keys(data).sort(), catalog.tables.map(t => t.name).sort()))) fail('SCOPE_TABLE');
}
function identity(data, charId, accountId) {
  const chars = data.char.filter(r => r.char_id === enc(charId));
  if (chars.length !== 1 || chars[0].account_id !== enc(accountId)) fail('IDENTITY_MISMATCH');
  if (data.char.some(r => r.online !== enc(0))) fail('ONLINE_NOT_OFFLINE');
  const flags = data.web_account_flags.filter(r => r.account_id === enc(accountId));
  if (flags.length !== 1 || flags[0].is_test !== enc(1)) fail('IS_TEST_REQUIRED');
  return chars[0];
}
export function scopes(catalog, data, charId, accountId) {
  checkCatalog(catalog);
  const cid = enc(charId), aid = enc(accountId), plan = {};
  for (const t of catalog.tables) if (DIRECT.has(t.name)) plan[t.name] = [{ char_id: [cid] }];
  const owned = name => (data[name] ?? []).filter(r => r.char_id === cid);
  const ids = (name, key) => owned(name).map(r => r[key]).filter(v => v && v !== enc(0));
  const eggIds = ['inventory', 'cart_inventory'].flatMap(owned).filter(r => r.card0 === enc(256))
    .map(r => enc(BigInt(text(r.card1)) | (BigInt(text(r.card2)) << 16n)));
  if (data.pet) {
    plan.pet = [{ char_id: [cid] }, { pet_id: eggIds }];
    for (const r of data.pet.filter(r => selected(r, plan.pet)))
      if (![enc(0), cid].includes(r.char_id) || ![enc(0), aid].includes(r.account_id)) fail('SCOPE_PET_OWNER');
  }
  const pets = (data.pet ?? []).filter(r => selected(r, plan.pet)).map(r => r.pet_id);
  for (const [name, rows] of Object.entries(data)) for (const r of rows) {
    if (r.card0 !== enc(256)) continue;
    const id = enc(BigInt(text(r.card1)) | (BigInt(text(r.card2)) << 16n));
    if (pets.includes(id) && !(['inventory', 'cart_inventory'].includes(name) && r.char_id === cid)) fail('SCOPE_PET_SHARED');
  }
  if (eggIds.some(id => !pets.includes(id))) fail('SCOPE_COMPANION');
  const character = owned('char')[0];
  for (const [link, table, key] of [['homun_id', 'homunculus', 'homun_id'], ['elemental_id', 'elemental', 'ele_id'], ['pet_id', 'pet', 'pet_id']]) {
    const id = character?.[link];
    if (id && id !== enc(0) && !(data[table] ?? []).some(r => r[key] === id && r.char_id === cid)) fail('SCOPE_COMPANION');
  }
  for (const name of ['skill_homunculus', 'skillcooldown_homunculus'])
    if (data[name]) plan[name] = [{ homun_id: ids('homunculus', 'homun_id') }];
  if (data.skillcooldown_mercenary) plan.skillcooldown_mercenary = [{ mer_id: ids('mercenary', 'mer_id') }];
  if (data.mail) plan.mail = [{ dest_id: [cid] }];
  if (data.mail_attachments) plan.mail_attachments = [{ id: (data.mail ?? []).filter(r => r.dest_id === cid).map(r => r.id) }];
  // A row carrying both identities may never belong to a different account.
  for (const [name, conditions] of Object.entries(plan)) for (const r of (data[name] ?? []).filter(r => selected(r, conditions)))
    if ('account_id' in r && r.account_id !== aid && !(name === 'pet' && r.account_id === enc(0))) fail('SCOPE_ACCOUNT');
  return plan;
}
function unique(catalog, data) {
  for (const table of catalog.tables) for (const key of table.unique ?? []) {
    const seen = new Set();
    for (const row of data[table.name] ?? []) {
      if (key.some(k => row[k] === null)) continue;
      const value = json(key.map(k => row[k]));
      if (seen.has(value)) fail('UNIQUE_COLLISION');
      seen.add(value);
    }
  }
}
function snapshot(catalog, data, target, charId, accountId) {
  const plan = scopes(catalog, data, charId, accountId), rows = {}, guards = {};
  for (const t of catalog.tables) {
    if (plan[t.name]) rows[t.name] = data[t.name].filter(r => selected(r, plan[t.name]));
    guards[t.name] = rowHash(data[t.name].filter(r => !selected(r, plan[t.name])));
  }
  return { format: 'offline-character-rows-v1', target, charId, accountId, isTest: true, catalog, rows, guards };
}
async function safePath(file, existing = false) {
  if (typeof file !== 'string' || !file) fail('INPUT_PATH');
  const path = resolve(file), root = parse(path).root;
  let part = existing ? path : dirname(path);
  while (true) {
    if ((await lstat(part)).isSymbolicLink()) fail('LINK_FORBIDDEN');
    if (part === root) break;
    part = dirname(part);
  }
  return path;
}
async function durable(file, value) {
  const path = await safePath(file), bytes = JSON.stringify(value);
  if (Buffer.byteLength(bytes) > MAX_BYTES) fail('SCOPE_LIMIT');
  const handle = await open(path, 'wx', 0o600);
  try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
  return sha(bytes);
}
function input(options) {
  const { target, charId, accountId, action } = options;
  if (options.confirmWritersStopped !== true) fail('WRITERS_NOT_CONFIRMED');
  if (!['backup', 'restore'].includes(action) || !Number.isSafeInteger(charId) || charId < 1 ||
      !Number.isSafeInteger(accountId) || accountId < 1) fail('INPUT_IDENTITY');
  if (!target || !equal(Object.keys(target).sort(), ['database', 'host', 'port', 'user']) ||
      ['host', 'database', 'user'].some(key => typeof target[key] !== 'string') ||
      !/^[A-Za-z0-9_.:-]+$/.test(target.host) || !/^[A-Za-z0-9_]+$/.test(target.database) ||
      !/^[A-Za-z0-9_]+$/.test(target.user) || !Number.isInteger(target.port) || target.port < 1 || target.port > 65535) fail('INPUT_TARGET');
}
export async function runCharacterBackup(options) {
  input(options);
  const { db, target, charId, accountId, file, action } = options;
  let saved;
  if (action === 'restore') {
    if (!/^[a-f0-9]{64}$/.test(options.expectedSha256 ?? '')) fail('HASH_REQUIRED');
    const path = await safePath(file, true);
    if ((await lstat(path)).size > MAX_BYTES) fail('SCOPE_LIMIT');
    const bytes = await readFile(path);
    if (sha(bytes) !== options.expectedSha256) fail('HASH_MISMATCH');
    saved = JSON.parse(bytes);
    if (saved.format !== 'offline-character-rows-v1') fail('SCOPE_FORMAT');
    if (!equal(saved.target, target)) fail('TARGET_MISMATCH');
    if (saved.charId !== charId || saved.accountId !== accountId) fail('IDENTITY_MISMATCH');
    if (saved.isTest !== true) fail('IS_TEST_REQUIRED');
    await safePath(options.preimage);
    if (resolve(options.preimage) === resolve(file)) fail('INPUT_PATH');
  } else await safePath(file);
  return db.locked(async () => {
    const catalog = await db.inspect();
    checkCatalog(catalog);
    if (saved && !equal(saved.catalog, catalog)) fail('SCHEMA_MISMATCH');
    const data = await db.scan(catalog);
    validateRows(catalog, data);
    const currentChar = identity(data, charId, accountId);
    unique(catalog, data);
    const current = snapshot(catalog, data, target, charId, accountId);
    if (action === 'backup') return { status: 'BACKED_UP', sha256: await durable(file, current), tables: Object.keys(current.rows) };
    validateRows(catalog, saved.rows, true);
    // Rebuild scope from bytes, never trust a serialized WHERE clause or table list.
    const onlySaved = Object.fromEntries(catalog.tables.map(t => [t.name, saved.rows[t.name] ?? []]));
    const savedPlan = scopes(catalog, onlySaved, charId, accountId);
    if (!equal(Object.keys(saved.rows).sort(), Object.keys(savedPlan).sort())) fail('SCOPE_TABLE');
    for (const [name, rows] of Object.entries(saved.rows))
      if (rows.some(r => !selected(r, savedPlan[name]))) fail('SCOPE_ROW');
    const savedChar = saved.rows.char;
    if (savedChar.length !== 1 || savedChar[0].account_id !== enc(accountId)) fail('SCOPE_IDENTITY');
    if (savedChar[0].online !== enc(0)) fail('ONLINE_NOT_OFFLINE');
    if (RELATIONS.some(key => savedChar[0][key] !== currentChar[key])) fail('RELATION_CHANGED');
    const plan = scopes(catalog, data, charId, accountId);
    for (const name of Object.keys(plan)) plan[name] = [...plan[name], ...savedPlan[name]];
    const candidate = Object.fromEntries(catalog.tables.map(t => [t.name,
      [...data[t.name].filter(r => !selected(r, plan[t.name])), ...(saved.rows[t.name] ?? [])]]));
    unique(catalog, candidate);
    // Shared rows, inbound friends, outgoing mail, audit/commands and every neighbor are read-only.
    if (!equal(saved.guards, current.guards)) fail('GUARD_DRIFT');
    // Also prevent a malicious rehashed file from widening scope to a current neighbor.
    for (const t of catalog.tables)
      if (rowHash(data[t.name].filter(r => !selected(r, plan[t.name]))) !== current.guards[t.name]) fail('SCOPE_WIDENED');
    await durable(options.preimage, current); // MyISAM needs a durable recovery artifact before the first DELETE.
    try {
      await db.replace(plan, saved.rows);
      const after = await db.scan(catalog);
      const actual = snapshot(catalog, after, target, charId, accountId);
      if (!equal(actual.guards, current.guards) || Object.keys(saved.rows).some(name => rowHash(actual.rows[name]) !== rowHash(saved.rows[name]))) fail('READBACK_MISMATCH');
    } catch {
      await durable(`${options.preimage}.FAILED.json`, { status: 'MANUAL_RECOVERY_REQUIRED', preimage: resolve(options.preimage) }).catch(() => {});
      fail('RESTORE_FAILED_MANUAL_RECOVERY_REQUIRED');
    }
    return { status: 'RESTORED', sha256: options.expectedSha256, preimage: resolve(options.preimage) };
  });
}

// mysql2 is already this repository's MariaDB client. All values are bound HEX strings, never SQL from a file.
export function mysqlAdapter(connection) {
  const query = async (sql, args = []) => (await connection.query(sql, args))[0];
  const adapter = {
    async inspect() {
      const ts = await query('SELECT TABLE_NAME,ENGINE,TABLE_TYPE FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME');
      if (ts.some(t => t[2] !== 'BASE TABLE')) fail('SCHEMA_VIEW');
      const cols = await query('SELECT TABLE_NAME,COLUMN_NAME,COLUMN_TYPE,EXTRA,COLUMN_DEFAULT,IS_NULLABLE,COLLATION_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME,ORDINAL_POSITION');
      const idx = await query('SELECT TABLE_NAME,INDEX_NAME,COLUMN_NAME,SUB_PART FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND NON_UNIQUE=0 ORDER BY TABLE_NAME,INDEX_NAME,SEQ_IN_INDEX');
      if (idx.some(i => i[3] !== null)) fail('SCHEMA_PREFIX_UNIQUE');
      const tables = ts.map(([name, engine]) => ({ name, engine,
        columns: cols.filter(c => c[0] === name).map(c => ({ name: c[1], type: c[2], extra: c[3], default: c[4], nullable: c[5], collation: c[6] })),
        unique: [...new Set(idx.filter(i => i[0] === name).map(i => i[1]))].map(key => idx.filter(i => i[0] === name && i[1] === key).map(i => i[2])) }));
      const triggers = await query('SELECT TRIGGER_NAME FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE() ORDER BY TRIGGER_NAME');
      // Include incoming cross-schema constraints: a cascade must never reach outside this target.
      const foreign = (await query('SELECT TABLE_SCHEMA,TABLE_NAME,COLUMN_NAME,REFERENCED_TABLE_SCHEMA,REFERENCED_TABLE_NAME,REFERENCED_COLUMN_NAME FROM information_schema.KEY_COLUMN_USAGE WHERE REFERENCED_TABLE_NAME IS NOT NULL AND (TABLE_SCHEMA=DATABASE() OR REFERENCED_TABLE_SCHEMA=DATABASE()) ORDER BY TABLE_SCHEMA,TABLE_NAME,CONSTRAINT_NAME,ORDINAL_POSITION'))
        .map(r => ({ database: r[0], table: r[1], column: r[2], parentDatabase: r[3], parent: r[4], parentColumn: r[5] }));
      return { tables, triggers, foreign };
    },
    async locked(fn) {
      const before = await adapter.inspect();
      checkCatalog(before);
      await query('SET SESSION lock_wait_timeout=5');
      await query("SET SESSION sql_mode='STRICT_ALL_TABLES,NO_AUTO_VALUE_ON_ZERO'");
      await query("SET SESSION time_zone='+00:00'");
      await query(`LOCK TABLES ${before.tables.map(t => `${ident(t.name)} WRITE`).join(',')}`);
      try {
        if (!equal(before, await adapter.inspect())) fail('SCHEMA_MISMATCH');
        return await fn();
      } finally { await query('UNLOCK TABLES'); }
    },
    async scan(catalog) {
      const data = {};
      let bytes = 0, count = 0;
      for (const t of catalog.tables) {
        const rows = await query(`SELECT ${t.columns.map(c => `HEX(CAST(${ident(c.name)} AS BINARY))`).join(',')} FROM ${ident(t.name)} LIMIT 20001`);
        count += rows.length; bytes += Buffer.byteLength(JSON.stringify(rows));
        if (rows.length > 20000 || count > 100000 || bytes > MAX_BYTES) fail('SCOPE_LIMIT');
        data[t.name] = rows.map(r => Object.fromEntries(t.columns.map((c, i) => [c.name, r[i]])));
      }
      return data;
    },
    async replace(plan, rows) {
      // Known upstream FK is mail_attachments -> mail. Delete children first, insert parents first.
      const names = Object.keys(plan).sort((a, b) => (a === 'mail_attachments' ? -1 : b === 'mail_attachments' ? 1 : a.localeCompare(b)));
      for (const name of names) {
        const args = [];
        const clauses = plan[name].map(condition => Object.entries(condition).map(([column, values]) => {
          args.push(...values);
          return values.length ? `${ident(column)} IN (${values.map(() => 'UNHEX(?)').join(',')})` : 'FALSE';
        }).join(' AND '));
        await query(`DELETE FROM ${ident(name)} WHERE ${clauses.map(c => `(${c})`).join(' OR ')}`, args);
      }
      for (const name of names.reverse()) for (const row of rows[name])
        await query(`INSERT INTO ${ident(name)} (${Object.keys(row).map(ident).join(',')}) VALUES (${Object.values(row).map(() => 'UNHEX(?)').join(',')})`, Object.values(row));
    },
  };
  return adapter;
}
export function parseArgs(argv) {
  const [action, ...args] = argv, flags = {};
  const allowed = new Set(['host', 'port', 'database', 'user', 'char-id', 'account-id', 'file', 'preimage', 'expected-sha256', 'confirm-writers-stopped']);
  for (const arg of args) {
    const match = /^--([a-z-]+)=(.+)$/.exec(arg);
    if (!match || !allowed.has(match[1]) || Object.hasOwn(flags, match[1])) fail('INPUT_FLAGS');
    flags[match[1]] = match[2];
  }
  if (flags['confirm-writers-stopped'] !== 'true' || !flags.file) fail('INPUT_FLAGS');
  const options = { action, target: { host: flags.host, port: Number(flags.port), database: flags.database, user: flags.user },
    charId: Number(flags['char-id']), accountId: Number(flags['account-id']), file: flags.file,
    preimage: flags.preimage, expectedSha256: flags['expected-sha256'], confirmWritersStopped: true };
  input(options);
  if (action === 'restore' && (!options.preimage || !/^[a-f0-9]{64}$/.test(options.expectedSha256 ?? ''))) fail('INPUT_RESTORE');
  return options;
}
async function main() {
  const options = parseArgs(process.argv.slice(2));
  const password = process.env.RO_DB_PASSWORD;
  if (!password) fail('PASSWORD_ENV_REQUIRED');
  const { default: mysql } = await import('mysql2/promise');
  const connection = await mysql.createConnection({ ...options.target, password, charset: 'utf8mb4', connectTimeout: 5000,
    rowsAsArray: true, dateStrings: true, supportBigNumbers: true, bigNumberStrings: true, multipleStatements: false, flags: ['-LOCAL_FILES'] });
  // A bounded whole-operation deadline destroys only this CLI's own connection. Never retry writes.
  const deadline = setTimeout(() => connection.destroy(), 120000);
  try { console.log(JSON.stringify(await runCharacterBackup({ ...options, db: mysqlAdapter(connection) }))); }
  finally { clearTimeout(deadline); connection.destroy(); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch(error => {
    // Driver diagnostics may contain SQL/credentials. Emit only our constant codes or a generic category.
    const code = /^[A-Z][A-Z0-9_]{0,79}$/.test(error.message) ? error.message :
      ['EEXIST', 'ENOENT'].includes(error.code) ? error.code : 'CLIENT_OR_IO_FAILURE';
    console.error(JSON.stringify({ status: 'FAILED', code, instruction: 'Keep writers stopped; inspect preimage/FAILED marker; no blind retry' }));
    process.exitCode = 1;
  });
