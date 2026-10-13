import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { TEST_PREFIX, TEST_ROLES, testIdentity } from './account-pool.mjs';

const productionDatabase = 'ragnarok';
const fields = new Set(['class', 'base_level', 'job_level', 'str', 'agi', 'vit', 'int', 'dex',
  'luk', 'hp', 'max_hp', 'sp', 'max_sp', 'status_point', 'skill_point', 'zeny',
  'last_map', 'last_x', 'last_y', 'save_map', 'save_x', 'save_y']);
const tables = ['char', 'inventory', 'skill'];

export async function productionWriteGate(root) {
  const dir = path.join(root, '.local/ro-stack');
  let state, lease = null;
  try { state = JSON.parse(await readFile(path.join(dir, 'production-deployment-state.json'), 'utf8')); }
  catch { throw new Error('PRODUCTION_STATE_UNAVAILABLE'); }
  try { lease = JSON.parse(await readFile(path.join(dir, 'production-deployment-lease/lease.json'), 'utf8')); }
  catch (e) { if (e.code !== 'ENOENT') throw new Error('PRODUCTION_LEASE_UNREADABLE'); }
  if (lease && !['RELEASED', 'CLOSED', 'EXPIRED'].includes(lease.status))
    throw new Error('PRODUCTION_LEASE_ACTIVE');
  if (state.pending_krm_transaction || state.pending_first_promotion ||
      state.deployment_lease !== 'RELEASED' || /FINALIZ|EXECUT|PROMOT/i.test(state.status ?? ''))
    throw new Error('PRODUCTION_FINALIZE_OR_LEASE_ACTIVE');
  // No absence-of-evidence assumption: read the current transaction's durable journal.
  if (!state.last_deploy_receipt) throw new Error('PRODUCTION_FINALIZE_AUTHORITY_UNCONFIRMED');
  const receiptPath = path.resolve(root, state.last_deploy_receipt);
  if (!receiptPath.startsWith(path.resolve(root) + path.sep)) throw new Error('RECEIPT_PATH_REJECTED');
  const receipt = JSON.parse(await readFile(receiptPath, 'utf8'));
  if (!['FINALIZED', 'COMPLETED', 'PASS', 'SUCCESS', 'PROMOTED'].includes(receipt.status ?? receipt.result))
    throw new Error('PRODUCTION_FINALIZE_AUTHORITY_UNCONFIRMED');
  const journal = JSON.parse(await readFile(path.join(path.dirname(receiptPath), 'journal.json'), 'utf8'));
  if (journal.status !== 'FINALIZED' || journal.transaction_id !== receipt.transaction_id)
    throw new Error('PRODUCTION_FINALIZE_AUTHORITY_UNCONFIRMED');
  return { state, receipt, journal };
}

/** @param {{database: string, connectHost?: string}} actual
 * @param {{production?: boolean, isolatedDatabase?: string}} options */
export function assertDatabaseTarget(actual, { production = false, isolatedDatabase } = {}) {
  if (!actual?.database) throw new Error('DB_TARGET_UNCONFIRMED');
  if (production) {
    if (actual.database !== productionDatabase || !['127.0.0.1', 'localhost'].includes(actual.connectHost))
      throw new Error('CANONICAL_PRODUCTION_TARGET_REQUIRED');
  } else if (!isolatedDatabase || !/^g8l_test_[a-z0-9_]+$/i.test(isolatedDatabase) ||
      actual.database !== isolatedDatabase || actual.database === productionDatabase) {
    throw new Error('NON_PRODUCTION_TARGET_REQUIRED');
  }
}

export function validateScenario(scenario = {}) {
  const char = scenario.character ?? {};
  for (const [key, value] of Object.entries(char)) {
    if (!fields.has(key)) throw new Error(`FIXTURE_FIELD_REJECTED:${key}`);
    if (key.endsWith('_map')) {
      if (!/^[a-z0-9_]{1,11}$/.test(value)) throw new Error('FIXTURE_MAP_INVALID');
    } else if (!Number.isSafeInteger(value) || value < 0 || value > 2_147_483_647)
      throw new Error(`FIXTURE_VALUE_INVALID:${key}`);
  }
  for (const item of scenario.items ?? []) {
    if (!Number.isSafeInteger(item.id) || item.id < 1 || !Number.isSafeInteger(item.amount) ||
        item.amount < 1 || item.amount > 30000 || !Number.isSafeInteger(item.equip ?? 0) || (item.equip ?? 0) < 0)
      throw new Error('FIXTURE_ITEM_INVALID');
  }
  for (const skill of scenario.skills ?? []) {
    if (!Number.isSafeInteger(skill.id) || skill.id < 1 || !Number.isSafeInteger(skill.level) ||
        skill.level < 1 || skill.level > 100) throw new Error('FIXTURE_SKILL_INVALID');
  }
  if (scenario.immune) throw new Error('IMMUNITY_REQUIRES_NATIVE_GM_TRANSPORT');
  return scenario;
}

// No DDL, no game rule modifications. SQL only prepares offline, explicitly flagged fixtures.
// Every write is parameterized, rechecks admission, and is preceded by the caller's durable audit.
export function sqlFixtureAdapter(db, options = {}) {
  const { execute = false, password, isolatedDatabase, production = false, productionRoot,
    beforeProductionWrite, verifyProductionIsolation, onWrite } = options;
  let identity = {};
  const setIdentity = row => { identity = { accountId: row.accountId, charId: row.charId,
    username: row.username, characterName: row.characterName }; };
  const query = async (sql, values = []) => (await db.execute(sql, values))[0];
  async function admission() {
    if (!execute) throw new Error('DRY_RUN_WRITE_REJECTED');
    const [actual] = await query('SELECT DATABASE() AS database');
    assertDatabaseTarget({ ...actual, connectHost: options.host }, { production, isolatedDatabase });
    if (production) {
      await productionWriteGate(productionRoot);
      if (!verifyProductionIsolation || !await verifyProductionIsolation())
        throw new Error('PRODUCTION_ISOLATION_UNPROVEN');
    }
  }
  async function write(sql, values) {
    await admission();
    if (production) {
      if (!beforeProductionWrite) throw new Error('CONTROL_LOG_PRODWRITE_REQUIRED');
      await beforeProductionWrite({ statement: sql, target: 'TEST_ONLY', identity, valuesOmitted: true });
      await productionWriteGate(productionRoot); // gate again after logging/network latency
    }
    const result = await query(sql, values);
    if (production) onWrite?.();
    return result;
  }
  async function eligible(row) {
    identity = { accountId: row.accountId, charId: row.charId, username: row.username, characterName: row.characterName };
    if (!testIdentity(row)) throw new Error('NON_TEST_ACCOUNT_REJECTED');
    const [actual] = await query('SELECT l.userid,l.group_id,c.name,c.online,f.is_test FROM login l ' +
      'JOIN `char` c ON c.account_id=l.account_id JOIN web_account_flags f ON f.account_id=l.account_id ' +
      'WHERE l.account_id=? AND c.char_id=?', [row.accountId, row.charId]);
    if (!actual || actual.userid !== row.username || actual.name !== row.characterName ||
        Number(actual.group_id) !== row.groupId || Number(actual.is_test) !== 1)
      throw new Error('FIXTURE_DB_IDENTITY_MISMATCH');
    if (Number(actual.online) !== 0) throw new Error('CHARACTER_ONLINE');
    // Resident headless PA can be alive while char.online=0. Never overwrite its state.
    const [resident] = await query('SELECT COUNT(*) AS n FROM persistent_agent_state WHERE char_id=? AND agent_enabled=1', [row.charId]);
    if (Number(resident.n) !== 0) throw new Error('CHARACTER_RESIDENT');
  }
  async function restore(row, baseline) {
    await eligible(row);
    // An unchanged fixture is already clean; readback avoids unnecessary SQL/audit/network work.
    if (JSON.stringify(await snapshot(row)) === JSON.stringify(baseline)) return;
    for (const table of tables) {
      const keys = Object.keys(baseline[table][0] ?? {}).filter(k => k !== 'char_id');
      if (table === 'char') {
        const selected = keys.filter(k => fields.has(k));
        if (selected.length) await write('UPDATE `char` SET ' + selected.map(k => `\`${k}\`=?`).join(',') +
          ' WHERE char_id=? AND account_id=?', [...selected.map(k => baseline.char[0][k]), row.charId, row.accountId]);
      } else {
        await write(`DELETE FROM \`${table}\` WHERE char_id=?`, [row.charId]);
        for (const saved of baseline[table]) {
          const columns = Object.keys(saved);
          if (columns.some(k => !/^[a-z_0-9]+$/.test(k))) throw new Error('SNAPSHOT_COLUMN_REJECTED');
          await write(`INSERT INTO \`${table}\` (${columns.map(k => `\`${k}\``).join(',')}) VALUES (${columns.map(() => '?').join(',')})`,
            columns.map(k => saved[k]));
        }
      }
    }
    const after = await snapshot(row);
    if (JSON.stringify(after) !== JSON.stringify(baseline)) throw new Error('RESET_READBACK_MISMATCH');
  }
  async function snapshot(row) {
    await eligible(row);
    const snapshot = {};
    for (const table of tables) snapshot[table] = await query(`SELECT * FROM \`${table}\` WHERE char_id=? ORDER BY ${table === 'char' ? 'char_id' : 'id'}`, [row.charId]);
    return snapshot;
  }
  return {
    async discoverIdle(role, excluded) {
      const candidates = await query('SELECT l.account_id AS accountId,c.char_id AS charId,l.userid AS username,' +
        'c.name AS characterName,l.group_id AS groupId FROM login l JOIN `char` c ON c.account_id=l.account_id ' +
        'JOIN web_account_flags f ON f.account_id=l.account_id LEFT JOIN persistent_agent_state s ON s.char_id=c.char_id ' +
        'WHERE l.userid LIKE ? AND c.name LIKE ? AND f.is_test=1 AND l.group_id=? AND c.online=0 ' +
        'AND COALESCE(s.agent_enabled,0)=0 ORDER BY l.account_id,c.char_id LIMIT 100',
      [TEST_PREFIX + '%', TEST_PREFIX + '%', TEST_ROLES[role]]);
      const candidate = candidates.find(r => !excluded.includes(Number(r.accountId)));
      if (!candidate) return null;
      return { ...candidate, accountId: Number(candidate.accountId), charId: Number(candidate.charId),
        groupId: Number(candidate.groupId), role, isTest: true };
    },
    async create(identity) {
      if (!testIdentity(identity) || identity.username.length > 23 || identity.characterName.length > 23)
        throw new Error('TEST_NAME_REQUIRED');
      if (!password || password.length > 32) throw new Error('TEST_PASSWORD_ENV_REQUIRED');
      // Keep audit metadata separate from password-bearing bound parameters.
      setIdentity(identity);
      await admission();
      const [lock] = await query("SELECT GET_LOCK('g8l184_fixture_provision',0) AS acquired");
      if (Number(lock.acquired) !== 1) throw new Error('DB_FIXTURE_POOL_BUSY');
      let accountId, charId;
      try {
        const existing = await query('SELECT account_id FROM login WHERE userid=?', [identity.username]);
        if (existing.length) throw new Error('ACCOUNT_NAME_EXISTS');
        const login = await write('INSERT INTO login (userid,user_pass,sex,email,group_id,character_slots) VALUES (?,?,\'M\',\'\',?,1)',
          [identity.username, password, TEST_ROLES[identity.role]]);
        accountId = Number(login.insertId);
        setIdentity({ ...identity, accountId });
        await write('INSERT INTO web_account_flags (account_id,is_test,updated_at) VALUES (?,1,?)', [accountId, Date.now()]);
        const character = await write('INSERT INTO `char` (account_id,char_num,name,sex,last_map,save_map,hp,max_hp) VALUES (?,0,?,\'M\',\'new_1-1\',\'new_1-1\',40,40)',
          [accountId, identity.characterName]);
        charId = Number(character.insertId);
        setIdentity({ ...identity, accountId, charId });
        const row = { ...identity, accountId, charId };
        await eligible(row);
        return row;
      } catch (e) {
        // rAthena schemas can be MyISAM: compensate exact newly-created IDs.
        try {
          if (charId) await write('DELETE FROM `char` WHERE char_id=? AND account_id=?', [charId, accountId]);
          if (accountId) {
            await write('DELETE FROM web_account_flags WHERE account_id=?', [accountId]);
            await write('DELETE FROM login WHERE account_id=? AND userid=?', [accountId, identity.username]);
          }
        } catch (cleanup) { throw new AggregateError([e, cleanup], 'PROVISION_CLEANUP_FAILED'); }
        throw e;
      } finally { await query("SELECT RELEASE_LOCK('g8l184_fixture_provision')"); }
    },
    assertOffline: eligible, snapshot, restore,
    async configure(row, scenario) {
      validateScenario(scenario);
      await eligible(row);
      const char = scenario.character ?? {};
      const columns = Object.keys(char);
      if (columns.length) await write('UPDATE `char` SET ' + columns.map(k => `\`${k}\`=?`).join(',') +
        ' WHERE char_id=? AND account_id=?', [...columns.map(k => char[k]), row.charId, row.accountId]);
      for (const item of scenario.items ?? []) await write('INSERT INTO inventory (char_id,nameid,amount,equip,identify) VALUES (?,?,?,?,1)',
        [row.charId, item.id, item.amount, item.equip ?? 0]);
      for (const skill of scenario.skills ?? []) await write('INSERT INTO skill (char_id,id,lv,flag) VALUES (?,?,?,0) ON DUPLICATE KEY UPDATE lv=VALUES(lv)',
        [row.charId, skill.id, skill.level]);
    },
  };
}

export function testBroadcastRecipients(rows) {
  if (rows.some(r => !testIdentity(r))) throw new Error('REAL_PLAYER_BROADCAST_REJECTED');
  return rows.map(r => r.charId);
}

export const SUPPLY_RETURN_FIXTURE = Object.freeze({
  testType: 'DIAGNOSTIC', triggerHpPercent: 60, // scenario condition, no product policy change
  immune: false, character: { base_level: 30, job_level: 10, hp: 600, max_hp: 1000 },
  items: [], expectedStages: ['SUPPLY_PAUSE', 'SUPPLY_RETURN', 'SUPPLY_SERVICE', 'SUPPLY_ROUTE_BACK', 'AUTO_FARM'],
  coreBehavior: 'G8L-182 must run the existing player supply path; setup never synthesizes these stages',
});
