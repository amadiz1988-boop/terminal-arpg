// Offline single-character rollback. Never used by dashboard or an online state path.
import { createHash } from 'node:crypto';
import { lstat, open, readFile } from 'node:fs/promises';
import { resolve, dirname, parse } from 'node:path';
import { pathToFileURL } from 'node:url';

const MAX_BYTES = 64 * 1024 * 1024;
const DIRECT = new Set(('char inventory cart_inventory memo skill hotkey char_reg_num char_reg_str global_reg_value sc_data bonus_script quest achievement skillcooldown mercenary_owner mercenary homunculus elemental friends web_character_grants web_quest_runtime web_quest_commit').split(' '));
const PA = new Set(('persistent_agent_state persistent_agent_save_ledger persistent_agent_live_character persistent_agent_live_dialog persistent_agent_live_entity persistent_agent_live_gacha persistent_agent_live_inventory persistent_agent_live_quest persistent_agent_live_quest_sequence persistent_agent_live_refine persistent_agent_live_shop persistent_agent_live_skill persistent_agent_live_status persistent_agent_quest_checkpoint persistent_agent_resident').split(' '));
// rAthena char_delete appends charlog; saving character state never rewinds logs or admin policy.
const AUDIT = new Set(('persistent_agent_command persistent_agent_combat_event persistent_agent_rollout_event persistent_life_event persistent_life_session').split(' '));
const ADMIN = new Set(['persistent_agent_rollout_allowlist', 'character_meta']);
const restorable = rows => Object.fromEntries(Object.entries(rows).filter(([name]) => !AUDIT.has(name) && !ADMIN.has(name)));
// G8L-287 A: rAthena premiumStorage 1..8 (inter_server.yml Storages, Native upgrade_20261216_pa_storage_ext.sql: LIKE storage)
// are account storages exactly like storage; a catalog without them (tables not created yet) is unchanged.
const STORAGE_EXT = Array.from({ length: 8 }, (_, i) => `storage_ext${i + 1}`);
const ACCOUNT_STORAGE = ['storage', ...STORAGE_EXT];
const ACCOUNT = new Set([...ACCOUNT_STORAGE, ...'acc_reg_num acc_reg_str global_acc_reg_num global_acc_reg_str'.split(' ')]);
const INDIRECT = new Set(['pet', 'mail', 'mail_attachments', 'g8l_mail', 'g8l_mail_attachment', 'skill_homunculus', 'skillcooldown_homunculus', 'skillcooldown_mercenary']);
// Explicit schema registration (rAthena main/upgrades + project reference/015 DDL).
// Excluded: shared ownership, authentication, administration or append-only evidence; never restore.
const EXCLUDED = new Set(('guild guild_member guild_expulsion guild_storage_log buyingstores buyingstore_items vendings vending_items party party_bookings character_meta_audit web_admin_quarantine_recovery_events web_voice_messages auction guild_storage vip_storage login user_configs merchant_configs char_configs charlog interlog atcommandlog branchlog cashlog chatlog feedinglog loginlog mvplog npclog picklog zenylog persistent_agent_live_storage persistent_agent_gacha_week account_external_identity web_accounts web_account_activity web_account_flags web_account_roles web_admin_sessions web_automation web_oauth_state web_preferences web_rate_limit_locks web_registration_events web_sessions web_support_session_events web_support_session_action_events web_account_reauth web_character_releases web_social_blocks web_social_voice web_voice_reports g8l_auction_listing g8l_auction_order g8l_auction_order_fill g8l_auction_item_hold g8l_ledger g8l_boundary_intent web_auction_player web_auction_watch web_auction_text_request').split(' '));
// Global world/service definitions, not character state. No prefix/wildcard exemptions.
const GLOBAL = new Set(('barter db_roulette clan clan_alliance guild_alliance guild_castle guild_position guild_skill guild_emblems mapreg market sales ipbanlist item_cash_db item_cash_db2 item_db item_db2 item_db_re item_db2_re mob_db mob_db2 mob_db_re mob_db2_re persistent_agent_rollout_policy persistent_agent_service_config persistent_agent_system_message').split(' '));
const CHAR_COLUMNS = {
  char: ['char_id', 'char_num'], login: ['character_slots'], charlog: ['char_num', 'char_msg'],
  character_meta: ['char_id', 'character_origin', 'character_role'],
  party: ['leader_char'], party_bookings: ['char_id', 'char_name'],
  feedinglog: ['char_id'], mvplog: ['kill_char_id'], picklog: ['char_id'], zenylog: ['char_id'],
  atcommandlog: ['char_id', 'char_name'], branchlog: ['char_id', 'char_name'], cashlog: ['char_id'],
  chatlog: ['src_charid'], npclog: ['char_id', 'char_name'],
  g8l_mail: ['dest_char_id'], g8l_auction_listing: ['seller_char_id', 'buyer_char_id'],
  g8l_auction_order: ['buyer_char_id'], g8l_auction_order_fill: ['seller_char_id'],
  web_sessions: ['effective_char_id'], web_support_session_events: ['effective_char_id'],
  web_support_session_action_events: ['effective_char_id'],
  web_character_releases: ['char_id', 'char_name', 'previous_char_num', 'released_char_num'],
  web_social_blocks: ['blocked_char_id'], web_social_voice: ['char_id'],
  web_voice_reports: ['reporter_char_id', 'sender_char_id'],
};
const EXCLUDED_CHAR = new Set(('guild guild_member guild_expulsion guild_storage_log buyingstores vendings merchant_configs char_configs character_meta_audit web_admin_quarantine_recovery_events web_voice_messages g8l_boundary_intent web_auction_player web_auction_watch web_auction_text_request').split(' '));
const BOUNDARY = { auction: ['seller_id', 'buyer_id'], g8l_auction_listing: ['seller_char_id', 'buyer_char_id'],
  g8l_auction_order: ['buyer_char_id'], g8l_auction_order_fill: ['seller_char_id'], g8l_boundary_intent: ['char_id'], mail: ['send_id'] };
const VALUE_TABLES = new Set([...('inventory cart_inventory storage vip_storage guild_storage mail_attachments auction g8l_auction_listing g8l_mail_attachment g8l_auction_item_hold').split(' '), ...STORAGE_EXT]);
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
const has = (table, name) => table.columns.some(c => c.name === name);
const direct = t => DIRECT.has(t.name) || PA.has(t.name) || AUDIT.has(t.name);
const statistics = rows => Object.fromEntries(Object.entries(rows).map(([name, values]) => [name, { count: values.length, sha256: rowHash(values) }]));
export const selected = (row, conditions = []) => conditions.some(condition =>
  Object.entries(condition).every(([key, values]) => values.includes(row[key])));
// rAthena char_delete joins an egg to its pet with pet_id = card1|card2<<16 where card0 = CARD0_PET (256).
// Live holders of card0..3 in sql-files/main.sql (b2448676): inventory, cart_inventory, storage,
// guild_storage, mail_attachments, auction. guild_storage_log has the columns but is append-only
// evidence (EXCLUDED); it is not a current holder of the egg.
const EGG_HOLDERS = ['inventory', 'cart_inventory', 'storage', 'guild_storage', 'mail_attachments', 'auction', ...STORAGE_EXT];
function eggPetId(row) {
  const lo = Number(text(row.card1)), hi = Number(text(row.card2));
  if (!Number.isSafeInteger(lo) || lo < 0 || lo > 0xffff || !Number.isSafeInteger(hi) || hi < 0 || hi > 0xffff) fail('PET_EGG_OWNER_MISMATCH');
  return enc((hi << 16) | lo);
}

function basePlan(catalog, charId, accountId, includeAccount) {
  return Object.fromEntries(catalog.tables.flatMap(t => direct(t) ? [[t.name, [{ char_id: [enc(charId)] }]]] :
    includeAccount && ACCOUNT.has(t.name) ? [[t.name, [{ account_id: [enc(accountId)] }]]] : []));
}
const classifications = { DIRECT, PA, AUDIT, ADMIN, ACCOUNT, INDIRECT, EXCLUDED, GLOBAL };
function classifyCharacterTable(name) {
  const t = { name };
  if (!DIRECT.has(t.name) && !PA.has(t.name) && !AUDIT.has(t.name) && !ADMIN.has(t.name) && !ACCOUNT.has(t.name) && !INDIRECT.has(t.name) && !EXCLUDED.has(t.name) && !GLOBAL.has(t.name)) fail('UNKNOWN_SCOPE');
  return Object.keys(classifications).find(key => classifications[key].has(name)) ?? 'UNKNOWN';
}
const engineRequired = (t, includeAccount) => direct(t) || INDIRECT.has(t.name) || Boolean(BOUNDARY[t.name]) || VALUE_TABLES.has(t.name) || (includeAccount && ACCOUNT.has(t.name));
function checkCatalog(catalog, includeAccount = false, issues = null) {
  let table;
  const fail = code => {
    if (!issues) throw new Error(code);
    issues.push({ code, ...(table ? { table } : {}) });
  };
  if (!catalog?.tables?.length || catalog.tables.length > 256) return fail('SCHEMA_LIMIT');
  for (const issue of catalog.metadataIssues ?? []) fail(issue.code);
  for (const required of ['char', 'inventory', 'cart_inventory'])
    if (!catalog.tables.some(t => t.name === required)) fail('SCHEMA_REQUIRED');
  for (const [child, parent] of [['mail_attachments', 'mail'], ['g8l_mail_attachment', 'g8l_mail'], ['skill_homunculus', 'homunculus'], ['skillcooldown_homunculus', 'homunculus'], ['skillcooldown_mercenary', 'mercenary']])
    if (catalog.tables.some(t => t.name === child) && !catalog.tables.some(t => t.name === parent)) fail('SCHEMA_REQUIRED');
  for (const t of catalog.tables) {
    table = t.name;
    try { ident(t.name); for (const c of t.columns) ident(c.name); }
    catch (error) { fail(error.message); }
    try { classifyCharacterTable(t.name); } catch (error) { fail(error.message); }
    const declared = CHAR_COLUMNS[t.name] ?? (direct(t) || ADMIN.has(t.name) || t.name === 'pet' || EXCLUDED_CHAR.has(t.name) ? ['char_id'] : []);
    if (t.columns.some(c => /char/i.test(c.name) && !declared.includes(c.name))) fail('UNKNOWN_SCOPE');
    if (direct(t) && !has(t, 'char_id')) fail('UNKNOWN_SCOPE');
    if (!engineRequired(t, includeAccount)) continue;
    if (t.engine !== 'InnoDB') fail('TRANSACTIONAL_ENGINE_REQUIRED');
    if (t.columns.some(c => /GENERATED/i.test(c.extra))) fail('SCHEMA_GENERATED');
  }
  table = undefined;
  if (catalog.triggers?.length) fail('TRIGGER_UNSUPPORTED');
  // No cascades into another character/schema. Keep FOREIGN_KEY_CHECKS enabled.
  for (const fk of catalog.foreign ?? [])
    if (fk.table !== 'mail_attachments' || fk.column !== 'id' || fk.parent !== 'mail' || fk.parentColumn !== 'id' || fk.parentDatabase !== fk.database)
      fail('SCHEMA_FOREIGN_KEY');
}
// Diagnostic and backup paths execute the same validator; only error collection differs.
export function inspectCharacterCatalog(catalog, includeAccount = false) {
  const issues = [];
  checkCatalog(catalog, includeAccount, issues);
  const tables = (catalog?.tables ?? []).map(t => {
    let classification;
    try { classification = classifyCharacterTable(t.name); } catch { classification = 'UNKNOWN'; }
    return { name: t.name, classification, engine: t.engine, engineRequired: engineRequired(t, includeAccount) };
  });
  return { status: issues.length ? 'CATALOG_REJECTED' : 'CATALOG_OK', tables, issues,
    unknownScope: [...new Set(issues.filter(i => i.code === 'UNKNOWN_SCOPE').map(i => i.table))],
    engineMismatches: tables.filter(t => t.engineRequired && t.engine !== 'InnoDB').map(t => ({ table: t.name, engine: t.engine, required: 'InnoDB' })) };
}
function validateRows(catalog, data) {
  if (!data || typeof data !== 'object' || Array.isArray(data) || Buffer.byteLength(json(data)) > MAX_BYTES) fail('SCOPE_LIMIT');
  let count = 0;
  for (const [name, rows] of Object.entries(data)) {
    const table = catalog.tables.find(t => t.name === name);
    if (!table || !Array.isArray(rows) || rows.length > 20000) fail('SCOPE_TABLE');
    count += rows.length;
    for (const r of rows) {
      if (!r || !equal(Object.keys(r).sort(), table.columns.map(c => c.name).sort())) fail('SCOPE_COLUMNS');
      for (const value of Object.values(r))
        if (value !== null && (typeof value !== 'string' || !/^(?:[0-9A-F]{2})*$/.test(value))) fail('HEX_INVALID');
    }
  }
  if (count > 100000) fail('SCOPE_LIMIT');
}
function identity(data, charId, accountId) {
  const chars = (data.char ?? []).filter(r => r.char_id === enc(charId));
  if (chars.length !== 1 || chars[0].account_id !== enc(accountId)) fail('IDENTITY_MISMATCH');
  if (chars[0].online !== enc(0)) fail('ONLINE_NOT_OFFLINE');
  for (const state of data.persistent_agent_state ?? []) {
    if (state.agent_enabled !== enc(0) || text(state.runtime_state) !== 'INACTIVE' ||
      state.runtime_instance_id !== null || !['OPENKORE', 'SERVER_AGENT'].includes(text(state.control_owner)) ||
      !['OPENKORE', 'SERVER_AGENT'].includes(text(state.ownership_state))) fail('PA_RESIDENT_NOT_OFFLINE');
  }
  if ((data.persistent_agent_live_status ?? []).some(r => r.resident !== enc(0)) ||
      (data.persistent_agent_resident ?? []).length) fail('PA_RESIDENT_NOT_OFFLINE');
  if ((data.persistent_agent_command ?? []).some(r => ['ACCEPTED', 'QUEUED', 'RUNNING'].includes(text(r.command_status)))) fail('PENDING_COMMAND');
  return chars[0];
}
// An incubating pet is char_id 0 / account_id 0; the egg is the only owner. Ownership is global:
// before DELETE or INSERT, every live card0=256 row for that pet_id on the six holder tables is
// locked and must be absent, except this backup's own inventory and cart_inventory egg rows.
// Those two are the rows the backup itself is saving; they are excluded by primary key, never by
// account_id, guild_id, or char_id. storage, guild_storage, mail_attachments and auction are never
// excluded, including this account, this guild and this inbox. guild_storage_log stays EXCLUDED.
// main.sql gives none of these tables a card0 index, so the lookup is a locked read of the egg
// predicate inside the same transaction; it is not the unlocked unique_id evidence scan.
function holderKey(table, row) {
  const keys = table.unique?.[0];
  if (!keys?.length || keys.some(key => row[key] === undefined || row[key] === null || row[key] === '')) return null;
  return keys.map(key => row[key]).join('\0');
}
async function assertEggsHeldOnlyHere(db, catalog, data, petIds) {
  if (!petIds.length) return;
  const wanted = new Set(petIds);
  for (const table of EGG_HOLDERS) {
    const holder = catalog.tables.find(t => t.name === table);
    if (!holder || !['card0', 'card1', 'card2'].every(key => has(holder, key))) continue;
    const own = new Set();
    if (table === 'inventory' || table === 'cart_inventory') {
      for (const row of data[table] ?? []) {
        if (row.card0 !== enc(256) || !wanted.has(eggPetId(row))) continue;
        const key = holderKey(holder, row);
        if (key === null) fail('PET_EGG_HELD_ELSEWHERE');
        own.add(key);
      }
    }
    for (const row of await db.findEggs(catalog, table, petIds)) {
      if (row.card0 !== enc(256) || !wanted.has(eggPetId(row))) continue;
      const key = holderKey(holder, row);
      if (key === null || !own.has(key)) fail('PET_EGG_HELD_ELSEWHERE');
    }
  }
}
export function scopes(catalog, data, charId, accountId, includeAccount = false) {
  const cid = enc(charId), aid = enc(accountId), plan = basePlan(catalog, charId, accountId, includeAccount);
  const owned = name => (data[name] ?? []).filter(r => r.char_id === cid);
  const ids = (name, key) => owned(name).map(r => r[key]).filter(v => v && v !== enc(0));
  // Hatched pets stay on char_id. An incubating egg's pet row is char_id 0, so it is a separate OR
  // clause. An account storage egg has no character key, so it stays refused.
  const eggs = ['inventory', 'cart_inventory'].flatMap(owned).filter(r => r.card0 === enc(256));
  if ((includeAccount ? ACCOUNT_STORAGE.flatMap(name => data[name] ?? []) : []).some(r => r.card0 === enc(256))) fail('PET_EGG_ACCOUNT_SCOPE_UNSUPPORTED');
  const incubating = new Set(eggs.map(eggPetId));
  if (data.pet) {
    const eggOnly = [...incubating].filter(id => (data.pet ?? []).some(r => r.pet_id === id && r.account_id === enc(0) && r.char_id === enc(0) && r.incubate === enc(1)) &&
      !(data.pet ?? []).some(r => r.pet_id === id && r.char_id === cid));
    plan.pet = [{ char_id: [cid] }, ...(eggOnly.length ? [{ pet_id: eggOnly, char_id: [enc(0)], account_id: [enc(0)], incubate: [enc(1)] }] : [])];
    // A loaded pet that is not this character's row and not the incubating egg is someone else's.
    const unhatched = r => r.account_id === enc(0) && r.char_id === enc(0) && r.incubate === enc(1);
    if (data.pet.some(r => !unhatched(r) && (r.char_id !== cid || ![enc(0), aid].includes(r.account_id)))) fail('SCOPE_PET_OWNER');
  }
  for (const egg of eggs)
    if (!(data.pet ?? []).some(r => r.pet_id === eggPetId(egg) && r.account_id === enc(0) && r.char_id === enc(0) && r.incubate === enc(1)))
      fail('PET_EGG_OWNER_MISMATCH');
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
  if (data.g8l_mail) plan.g8l_mail = [{ dest_char_id: [cid] }];
  if (data.g8l_mail_attachment) plan.g8l_mail_attachment = [{ mail_id: (data.g8l_mail ?? []).filter(r => r.dest_char_id === cid).map(r => r.mail_id) }];
  for (const [name, conditions] of Object.entries(plan)) for (const r of (data[name] ?? []).filter(r => selected(r, conditions)))
    if ('account_id' in r && r.account_id !== aid && !(name === 'pet' && r.account_id === enc(0) && incubating.has(r.pet_id))) fail('SCOPE_ACCOUNT');
  return plan;
}
function attachedMail(data) {
  return Object.fromEntries([['mail', 'id', 'mail_attachments', 'id'], ['g8l_mail', 'mail_id', 'g8l_mail_attachment', 'mail_id']].map(([name, key, child, foreign]) =>
    [name, (data[name] ?? []).filter(r => (r.zeny && text(r.zeny) !== '0') || (data[child] ?? []).some(c => c[foreign] === r[key])).map(r => r[key]).sort()]));
}
function snapshot(catalog, rows, target, charId, accountId, includeAccount, guards) {
  return { format: 'offline-character-rows-v3', target, charId, accountId, includeAccount,
    schemaVersion: sha(json(catalog)), catalog, rows, tables: statistics(rows), guards };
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
  if (!['backup', 'restore', 'check-catalog'].includes(action) || (action !== 'check-catalog' &&
      (!Number.isSafeInteger(charId) || charId < 1 || !Number.isSafeInteger(accountId) || accountId < 1))) fail('INPUT_IDENTITY');
  if (options.includeAccount !== undefined && typeof options.includeAccount !== 'boolean') fail('INPUT_FLAGS');
  if (!target || !equal(Object.keys(target).sort(), ['database', 'host', 'port', 'user']) ||
      ['host', 'database', 'user'].some(key => typeof target[key] !== 'string') ||
      !/^[A-Za-z0-9_.:-]+$/.test(target.host) || !/^[A-Za-z0-9_]+$/.test(target.database) ||
      !/^[A-Za-z0-9_]+$/.test(target.user) || !Number.isInteger(target.port) || target.port < 1 || target.port > 65535) fail('INPUT_TARGET');
}
export async function runCharacterBackup(options) {
  input(options);
  const { db, target, charId, accountId, file, action } = options;
  const includeAccount = options.includeAccount === true;
  if (action === 'check-catalog') return inspectCharacterCatalog(await db.inspect({ diagnostic: true }), includeAccount);
  let saved;
  if (action === 'restore') {
    if (!/^[a-f0-9]{64}$/.test(options.expectedSha256 ?? '')) fail('HASH_REQUIRED');
    const path = await safePath(file, true);
    if ((await lstat(path)).size > MAX_BYTES) fail('SCOPE_LIMIT');
    const bytes = await readFile(path);
    if (sha(bytes) !== options.expectedSha256) fail('HASH_MISMATCH');
    saved = JSON.parse(bytes);
    if (saved.format !== 'offline-character-rows-v3') fail('SCOPE_FORMAT');
    if (!equal(saved.target, target)) fail('TARGET_MISMATCH');
    if (saved.charId !== charId || saved.accountId !== accountId) fail('IDENTITY_MISMATCH');
    if (saved.includeAccount !== includeAccount) fail('ACCOUNT_OPT_IN_MISMATCH');
    await safePath(options.preimage);
    if (resolve(options.preimage) === resolve(file)) fail('INPUT_PATH');
  } else await safePath(file);
  // Diagnostic collection is the catalog preflight only. Backup and restore never
  // collect metadata issues; they fail here, before any row read.
  if (options.diagnostic === true) fail('DIAGNOSTIC_FORBIDDEN');
  return db.transaction(async () => {
    const catalog = await db.inspect({ diagnostic: false });
    if (catalog && Object.hasOwn(catalog, 'metadataIssues')) fail('DIAGNOSTIC_FORBIDDEN');
    checkCatalog(catalog, includeAccount);
    if (saved && (saved.schemaVersion !== sha(json(catalog)) || !equal(saved.catalog, catalog))) fail('SCHEMA_MISMATCH');
    // Lock identity before the first snapshot read. Native login/save must wait on the same character row.
    await db.scan(catalog, { char: [{ char_id: [enc(charId)] }] }, true);
    if (catalog.tables.some(t => t.name === 'persistent_agent_state'))
      await db.scan(catalog, { persistent_agent_state: [{ char_id: [enc(charId)] }] }, true);
    if (includeAccount) await db.assertAccountOffline(catalog, accountId);
    const data = await db.readScope(catalog, charId, accountId, includeAccount);
    validateRows(catalog, data);
    const currentChar = identity(data, charId, accountId);
    const storagePlan = Object.fromEntries(ACCOUNT_STORAGE.filter(name => catalog.tables.some(t => t.name === name))
      .map(name => [name, [{ account_id: [enc(accountId)] }]]));
    const storage = Object.keys(storagePlan).length ? await db.scan(catalog, storagePlan, true) : {};
    const sharedPlan = {};
    if (catalog.tables.some(t => t.name === 'vip_storage')) sharedPlan.vip_storage = [{ account_id: [enc(accountId)] }];
    if (catalog.tables.some(t => t.name === 'guild_storage')) {
      if (!currentChar.guild_id) fail('SCHEMA_REQUIRED');
      sharedPlan.guild_storage = [{ guild_id: [currentChar.guild_id] }];
    }
    const boundaryPlan = Object.fromEntries(catalog.tables.filter(t => BOUNDARY[t.name]).map(t =>
      [t.name, BOUNDARY[t.name].map(key => ({ [key]: [enc(charId)] }))]));
    const guards = { storage: statistics(storage), sharedStorage: statistics(await db.scan(catalog, sharedPlan, true)),
      boundary: statistics(await db.scan(catalog, boundaryPlan, true)) };
    const current = snapshot(catalog, data, target, charId, accountId, includeAccount, guards);
    if (action === 'backup') return { status: 'BACKED_UP', sha256: await durable(file, current), schemaVersion: current.schemaVersion, tables: current.tables };
    validateRows(catalog, saved.rows);
    const savedPlan = scopes(catalog, saved.rows, charId, accountId, includeAccount);
    if (!equal(Object.keys(saved.rows).sort(), Object.keys(savedPlan).sort())) fail('SCOPE_TABLE');
    for (const [name, rows] of Object.entries(saved.rows))
      if (rows.some(r => !selected(r, savedPlan[name]))) fail('SCOPE_ROW');
    identity(saved.rows, charId, accountId);
    if (!equal(saved.tables, statistics(saved.rows))) fail('TABLE_HASH_MISMATCH');
    if (RELATIONS.some(key => saved.rows.char[0][key] !== currentChar[key])) fail('RELATION_CHANGED');
    // Only CURRENT owned indirect IDs may be deleted. Old IDs now owned by another character
    // are left alone; INSERT constraints detect collisions and roll back the entire transaction.
    // A saved egg's pet has char_id 0, so it is not in the current char_id clause once the egg
    // item itself was cleared. Delete it only while it is still that unowned incubating row.
    const plan = scopes(catalog, data, charId, accountId, includeAccount);
    const savedEggIds = [...new Set(['inventory', 'cart_inventory'].flatMap(name =>
      (saved.rows[name] ?? []).filter(r => r.card0 === enc(256)).map(eggPetId)))];
    await assertEggsHeldOnlyHere(db, catalog, data, savedEggIds);
    const petTable = catalog.tables.find(t => t.name === 'pet');
    const pendingEggs = savedEggIds.filter(id => !(plan.pet ?? []).some(condition => (condition.pet_id ?? []).includes(id)) &&
      !(data.pet ?? []).some(r => r.pet_id === id && r.char_id === enc(charId)));
    if (pendingEggs.length) {
      if (!petTable || !['pet_id', 'char_id', 'account_id', 'incubate'].every(key => has(petTable, key))) fail('PET_EGG_OWNER_MISMATCH');
      plan.pet = [...(plan.pet ?? []), { pet_id: pendingEggs, char_id: [enc(0)], account_id: [enc(0)], incubate: [enc(1)] }];
    }
    const uniqueIds = [...new Set(Object.values(saved.rows).flatMap(rows => rows.map(r => r.unique_id)).filter(id => id && text(id) !== '0'))];
    const locations = await db.findUnique(catalog, uniqueIds);
    for (const [name, rows] of Object.entries(locations))
      if (rows.some(r => !selected(r, plan[name]))) fail('VALUE_MOVED_OUTSIDE_SCOPE');
    if (!includeAccount && !equal(saved.guards?.storage, guards.storage)) fail('STORAGE_CHANGED');
    if (!equal(saved.guards?.sharedStorage, guards.sharedStorage)) fail('SHARED_STORAGE_CHANGED');
    if (!equal(attachedMail(saved.rows), attachedMail(data))) fail('MAIL_ATTACHMENTS_CHANGED');
    if (!equal(saved.guards?.boundary, guards.boundary)) fail('VALUE_BOUNDARY_CHANGED');
    const preimageSha256 = await durable(options.preimage, current);
    const replacement = structuredClone(restorable(saved.rows));
    for (const r of replacement.persistent_agent_state ?? []) if ('revision' in r) {
      const before = (data.persistent_agent_state ?? []).find(c => c.char_id === r.char_id);
      const revisions = [r.revision, before?.revision ?? enc(0)].map(v => {
        if (!/^(0|[1-9][0-9]*)$/.test(text(v))) fail('REVISION_RANGE');
        return BigInt(text(v));
      });
      const next = (revisions[0] > revisions[1] ? revisions[0] : revisions[1]) + 1n;
      if (next > 18446744073709551615n) fail('REVISION_RANGE');
      r.revision = enc(next);
    }
    await db.replace(restorable(plan), replacement);
    const after = await db.readScope(catalog, charId, accountId, includeAccount);
    if (!equal(statistics(restorable(after)), statistics(replacement))) fail('READBACK_MISMATCH');
    // Check metadata again before commit; all accessed tables hold transaction metadata locks.
    if (options.diagnostic === true) fail('DIAGNOSTIC_FORBIDDEN');
    const finalCatalog = await db.inspect({ diagnostic: false });
    if (finalCatalog && Object.hasOwn(finalCatalog, 'metadataIssues')) fail('DIAGNOSTIC_FORBIDDEN');
    if (!equal(catalog, finalCatalog)) fail('SCHEMA_MISMATCH');
    return { status: 'RESTORED', sha256: options.expectedSha256, preimage: resolve(options.preimage), preimageSha256 };
  });
}

function where(conditions) {
  if (!Array.isArray(conditions) || !conditions.length) fail('SCOPE_WHERE_REQUIRED');
  const args = [];
  const clauses = conditions.map(condition => {
    if (!Object.keys(condition).length) fail('SCOPE_WHERE_REQUIRED');
    return Object.entries(condition).map(([column, values]) => {
      args.push(...values);
      return values.length ? `${ident(column)} IN (${values.map(() => 'UNHEX(?)').join(',')})` : 'FALSE';
    }).join(' AND ');
  });
  return { sql: clauses.map(c => `(${c})`).join(' OR '), args };
}
// mysql2 is the existing MariaDB client. Never execute SQL or WHERE clauses from a backup file.
export function mysqlAdapter(connection) {
  const query = async (sql, args = []) => (await connection.query(sql, args))[0];
  const adapter = {
    async inspect(options = {}) {
      const diagnostic = options.diagnostic === true;
      const metadataIssues = [];
      const fail = code => {
        if (!diagnostic) throw new Error(code);
        metadataIssues.push({ code });
      };
      const ts = await query('SELECT TABLE_NAME,ENGINE,TABLE_TYPE FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME');
      if (ts.some(t => t[2] !== 'BASE TABLE')) fail('SCHEMA_VIEW');
      const cols = await query('SELECT TABLE_NAME,COLUMN_NAME,COLUMN_TYPE,EXTRA,COLUMN_DEFAULT,IS_NULLABLE,COLLATION_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME,ORDINAL_POSITION');
      const idx = await query('SELECT TABLE_NAME,INDEX_NAME,COLUMN_NAME,SUB_PART,NON_UNIQUE FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME,INDEX_NAME,SEQ_IN_INDEX');
      if (idx.some(i => i[3] !== null && Number(i[4]) === 0)) fail('SCHEMA_PREFIX_UNIQUE');
      const tables = ts.map(([name, engine]) => ({ name, engine,
        columns: cols.filter(c => c[0] === name).map(c => ({ name: c[1], type: c[2], extra: c[3], default: c[4], nullable: c[5], collation: c[6] })),
        unique: [...new Set(idx.filter(i => i[0] === name && Number(i[4]) === 0).map(i => i[1]))].map(key => idx.filter(i => i[0] === name && i[1] === key).map(i => i[2])),
        indexes: [...new Set(idx.filter(i => i[0] === name && i[3] === null).map(i => i[1]))].map(key => idx.filter(i => i[0] === name && i[1] === key).map(i => i[2])) }));
      const triggers = await query('SELECT TRIGGER_NAME FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE() ORDER BY TRIGGER_NAME');
      const foreign = (await query('SELECT TABLE_SCHEMA,TABLE_NAME,COLUMN_NAME,REFERENCED_TABLE_SCHEMA,REFERENCED_TABLE_NAME,REFERENCED_COLUMN_NAME FROM information_schema.KEY_COLUMN_USAGE WHERE REFERENCED_TABLE_NAME IS NOT NULL AND (TABLE_SCHEMA=DATABASE() OR REFERENCED_TABLE_SCHEMA=DATABASE()) ORDER BY TABLE_SCHEMA,TABLE_NAME,CONSTRAINT_NAME,ORDINAL_POSITION'))
        .map(r => ({ database: r[0], table: r[1], column: r[2], parentDatabase: r[3], parent: r[4], parentColumn: r[5] }));
      return { tables, triggers, foreign, ...(diagnostic ? { metadataIssues } : {}) };
    },
    async transaction(fn) {
      await query('SET SESSION lock_wait_timeout=5');
      await query('SET SESSION innodb_lock_wait_timeout=5');
      await query("SET SESSION sql_mode='STRICT_ALL_TABLES,NO_AUTO_VALUE_ON_ZERO'");
      await query("SET SESSION time_zone='+00:00'");
      await query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      await query('START TRANSACTION');
      try { const result = await fn(); await query('COMMIT'); return result; }
      catch (error) { try { await query('ROLLBACK'); } catch { fail('TRANSACTION_OUTCOME_UNKNOWN'); } throw error; }
    },
    async scan(catalog, plan, lock = false) {
      const data = {};
      let count = 0, bytes = 0;
      for (const [name, conditions] of Object.entries(plan)) {
        const t = catalog.tables.find(t => t.name === name);
        if (!t || conditions.some(c => Object.keys(c).some(k => !has(t, k) || !(t.indexes ?? t.unique ?? []).some(index => index[0] === k)))) fail('SCOPE_INDEX_REQUIRED');
        const predicate = where(conditions);
        const rows = await query(`SELECT ${t.columns.map(c => `HEX(CAST(${ident(c.name)} AS BINARY))`).join(',')} FROM ${ident(name)} WHERE ${predicate.sql} LIMIT 20001${lock ? ' FOR UPDATE' : ''}`, predicate.args);
        count += rows.length; bytes += Buffer.byteLength(JSON.stringify(rows));
        if (rows.length > 20000 || count > 100000 || bytes > MAX_BYTES) fail('SCOPE_LIMIT');
        data[name] = rows.map(r => Object.fromEntries(t.columns.map((c, i) => [c.name, r[i]])));
      }
      return data;
    },
    async assertAccountOffline(catalog, accountId) {
      const plan = { char: [{ account_id: [enc(accountId)] }] };
      if (catalog.tables.some(t => t.name === 'persistent_agent_state')) plan.persistent_agent_state = [{ account_id: [enc(accountId)] }];
      const data = await adapter.scan(catalog, plan, true);
      for (const r of data.char) {
        const cid = Number(text(r.char_id));
        identity(await adapter.readScope(catalog, cid, accountId, false), cid, accountId);
      }
    },
    async readScope(catalog, charId, accountId, includeAccount) {
      const plan = basePlan(catalog, charId, accountId, includeAccount);
      for (const [name, key] of [['pet', 'char_id'], ['mail', 'dest_id'], ['g8l_mail', 'dest_char_id']])
        if (catalog.tables.some(t => t.name === name)) plan[name] = [{ [key]: [enc(charId)] }];
      const data = await adapter.scan(catalog, plan, true);
      const mail = catalog.tables.find(t => t.name === 'mail');
      if (mail && has(mail, 'dest_id') && (mail.indexes ?? mail.unique ?? []).some(index => index[0] === 'dest_id'))
        Object.assign(data, await adapter.scan(catalog, { mail: [{ dest_id: [enc(charId)] }] }, true));
      const eggIds = ['inventory', 'cart_inventory'].flatMap(name => (data[name] ?? []).filter(r => r.card0 === enc(256)).map(eggPetId));
      if (eggIds.length) {
        if (!catalog.tables.some(t => t.name === 'pet')) fail('PET_EGG_OWNER_MISMATCH');
        const eggs = await adapter.scan(catalog, { pet: [{ pet_id: eggIds }] }, true);
        data.pet = [...(data.pet ?? []), ...eggs.pet.filter(r => !(data.pet ?? []).some(owned => owned.pet_id === r.pet_id))];
        // A pet found only through the egg is not this character's char_id row. scopes() must
        // refuse it unless it is the incubating egg (char_id 0). That is SCOPE_PET_OWNER.
        await assertEggsHeldOnlyHere(adapter, catalog, data, eggIds);
      }
      const children = {};
      for (const [name, parent, key] of [['skill_homunculus', 'homunculus', 'homun_id'], ['skillcooldown_homunculus', 'homunculus', 'homun_id'], ['skillcooldown_mercenary', 'mercenary', 'mer_id'], ['mail_attachments', 'mail', 'id'], ['g8l_mail_attachment', 'g8l_mail', 'mail_id']])
        if (catalog.tables.some(t => t.name === name)) children[name] = [{ [key]: (data[parent] ?? []).map(r => r[key]) }];
      Object.assign(data, await adapter.scan(catalog, children, true));
      validateRows(catalog, data);
      identity(data, charId, accountId);
      scopes(catalog, data, charId, accountId, includeAccount);
      return data;
    },
    async findEggs(catalog, table, petIds) {
      const t = catalog.tables.find(entry => entry.name === table);
      if (!t || !EGG_HOLDERS.includes(table) || t.engine !== 'InnoDB') fail('PET_EGG_HELD_ELSEWHERE');
      if (!['card0', 'card1', 'card2'].every(key => has(t, key))) fail('PET_EGG_HELD_ELSEWHERE');
      const lo = [], hi = [];
      for (const id of petIds) {
        const value = Number(text(id));
        if (!Number.isSafeInteger(value) || value < 0 || value > 0xffffffff) fail('PET_EGG_OWNER_MISMATCH');
        lo.push(enc(value & 0xffff));
        hi.push(enc((value >>> 16) & 0xffff));
      }
      const uniqueLo = [...new Set(lo)], uniqueHi = [...new Set(hi)];
      const sql = `SELECT ${t.columns.map(c => `HEX(CAST(${ident(c.name)} AS BINARY))`).join(',')} FROM ${ident(table)} WHERE card0 = UNHEX(?) AND card1 IN (${uniqueLo.map(() => 'UNHEX(?)').join(',')}) AND card2 IN (${uniqueHi.map(() => 'UNHEX(?)').join(',')}) LIMIT 20001 FOR UPDATE`;
      const rows = await query(sql, [enc(256), ...uniqueLo, ...uniqueHi]);
      if (rows.length > 20000 || Buffer.byteLength(json(rows)) > MAX_BYTES) fail('SCOPE_LIMIT');
      return rows.map(r => Object.fromEntries(t.columns.map((c, i) => [c.name, r[i]])));
    },
    async findUnique(catalog, ids) {
      if (!ids.length) return {};
      const data = {};
      for (const t of catalog.tables.filter(t => VALUE_TABLES.has(t.name) && has(t, 'unique_id'))) {
        if (t.engine !== 'InnoDB') fail('TRANSACTIONAL_ENGINE_REQUIRED');
        const predicate = where([{ unique_id: ids }]);
        // Read-only external evidence: source DDL lacks unique_id indexes. Never lock a full scan.
        const rows = await query(`SELECT ${t.columns.map(c => `HEX(CAST(${ident(c.name)} AS BINARY))`).join(',')} FROM ${ident(t.name)} WHERE ${predicate.sql} LIMIT 20001`, predicate.args);
        if (rows.length > 20000 || Buffer.byteLength(json(rows)) > MAX_BYTES) fail('SCOPE_LIMIT');
        data[t.name] = rows.map(r => Object.fromEntries(t.columns.map((c, i) => [c.name, r[i]])));
      }
      return data;
    },
    async replace(plan, rows) {
      const names = Object.keys(plan).sort((a, b) => (a === 'mail_attachments' ? -1 : b === 'mail_attachments' ? 1 : a.localeCompare(b)));
      for (const name of names) {
        const predicate = where(plan[name]);
        await query(`DELETE FROM ${ident(name)} WHERE ${predicate.sql}`, predicate.args);
      }
      for (const name of names.reverse()) for (const row of rows[name])
        await query(`INSERT INTO ${ident(name)} (${Object.keys(row).map(ident).join(',')}) VALUES (${Object.values(row).map(() => 'UNHEX(?)').join(',')})`, Object.values(row));
    },
  };
  return adapter;
}
export function parseArgs(argv) {
  const [mode, ...args] = argv, flags = {};
  const action = mode === '--check-catalog' ? 'check-catalog' : mode;
  const allowed = new Set(['host', 'port', 'database', 'user', 'include-account',
    ...(action === 'check-catalog' ? [] : ['char-id', 'account-id', 'file', 'preimage', 'expected-sha256'])]);
  for (const arg of args) {
    const match = arg === '-IncludeAccount' ? [arg, 'include-account', 'true'] : /^--([a-z][a-z0-9-]*)=(.+)$/.exec(arg);
    if (!match || !allowed.has(match[1]) || Object.hasOwn(flags, match[1])) fail('INPUT_FLAGS');
    flags[match[1]] = match[2];
  }
  if ((action !== 'check-catalog' && !flags.file) || (flags['include-account'] !== undefined && !['true', 'false'].includes(flags['include-account']))) fail('INPUT_FLAGS');
  const options = { action, target: { host: flags.host, port: Number(flags.port), database: flags.database, user: flags.user },
    charId: Number(flags['char-id']), accountId: Number(flags['account-id']), file: flags.file,
    preimage: flags.preimage, expectedSha256: flags['expected-sha256'], includeAccount: flags['include-account'] === 'true' };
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
  const deadline = setTimeout(() => connection.destroy(), 120000);
  try {
    const result = await runCharacterBackup({ ...options, db: mysqlAdapter(connection) });
    console.log(JSON.stringify(result));
    if (result.status === 'CATALOG_REJECTED') process.exitCode = 1;
  }
  finally { clearTimeout(deadline); connection.destroy(); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch(error => {
    const code = /^[A-Z][A-Z0-9_]{0,79}$/.test(error.message) ? error.message :
      ['EEXIST', 'ENOENT'].includes(error.code) ? error.code : 'CLIENT_OR_IO_FAILURE';
    console.error(JSON.stringify({ status: 'FAILED', code, instruction: 'Keep target offline; inspect durable preimage and transaction outcome; no blind retry' }));
    process.exitCode = 1;
  });
