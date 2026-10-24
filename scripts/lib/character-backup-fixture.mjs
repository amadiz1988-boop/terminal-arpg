// In-process SQL fixture, not a MariaDB/rAthena service. Production runs the real mysql2 adapter.
import { DatabaseSync } from 'node:sqlite';
import { mysqlAdapter } from '../../ops/ro-stack/character-backup.mjs';

export const target = { host: 'fixture.invalid', port: 3307, database: 'fixture', user: 'fixture' };
export const hex = value => value === null ? null : Buffer.from(String(value)).toString('hex').toUpperCase();
export const row = value => Object.fromEntries(Object.entries(value).map(([k, v]) => [k, hex(v)]));
export function fixture() {
  const sql = new DatabaseSync(':memory:');
  sql.function('UNHEX', value => value === null ? null : Buffer.from(value, 'hex').toString());
  // MariaDB HEX(NULL) is NULL; SQLite's builtin returns an empty string instead.
  sql.function('HEX', value => value === null ? null : Buffer.from(value).toString('hex').toUpperCase());
  const initial = {
    char: [{ char_id: '101', account_id: '10', online: '0', name: '角色A', zeny: '9007199254740993', homun_id: '0', party_id: '0' },
      { char_id: '102', account_id: '10', online: '1', name: '角色B', zeny: '5', homun_id: '0', party_id: '0' }],
    inventory: [{ id: '1', char_id: '101', card0: '0', card1: '0', card2: '0', value: 'A\n\0\\' },
      { id: '2', char_id: '102', card0: '0', card1: '0', card2: '0', value: 'B' }],
    cart_inventory: [{ id: '3', char_id: '101', value: null }],
    skill: [{ char_id: '101', id: '7', lv: '2' }, { char_id: '102', id: '7', lv: '3' }],
    persistent_agent_state: [{ char_id: '101', account_id: '10', agent_enabled: '0', control_owner: 'OPENKORE', ownership_state: 'OPENKORE', runtime_state: 'INACTIVE', runtime_instance_id: null },
      { char_id: '102', account_id: '10', agent_enabled: '1', control_owner: 'SERVER_AGENT', ownership_state: 'SERVER_AGENT', runtime_state: 'ACTIVE', runtime_instance_id: 'other' }],
    persistent_agent_command: [{ command_id: 'a', char_id: '101', command_status: 'CONFIRMED' }, { command_id: 'b', char_id: '102', command_status: 'ACCEPTED' }],
    storage: [{ id: '4', account_id: '10', value: 'shared' }],
    acc_reg_num: [{ account_id: '10', key: '#count', index: '0', value: '7' }],
    login: [{ account_id: '10', user_pass: 'never-export' }],
  };
  const keys = { char: ['char_id'], inventory: ['id'], cart_inventory: ['id'], skill: ['char_id', 'id'],
    persistent_agent_state: ['char_id'], persistent_agent_command: ['command_id'], storage: ['id'], acc_reg_num: ['account_id', 'key', 'index'], login: ['account_id'] };
  const tables = [];
  function add(name, rows, primary = ['char_id']) {
    const columns = Object.keys(rows[0]).map(name => ({ name, type: 'text', extra: '', nullable: 'YES' }));
    sql.exec(`CREATE TABLE \`${name}\` (${columns.map(c => `\`${c.name}\` TEXT`).join(',')}, PRIMARY KEY (${primary.map(k => `\`${k}\``).join(',')}))`);
    const indexes = [primary];
    for (const key of ['char_id', 'account_id']) if (columns.some(c => c.name === key) && primary[0] !== key) {
      sql.exec(`CREATE INDEX \`ix_${name}_${key}\` ON \`${name}\` (\`${key}\`)`); indexes.push([key]);
    }
    for (const r of rows) sql.prepare(`INSERT INTO \`${name}\` VALUES (${columns.map(() => '?').join(',')})`).run(...Object.values(r));
    tables.push({ name, engine: 'InnoDB', columns, unique: [primary], indexes });
  }
  for (const [name, rows] of Object.entries(initial)) add(name, rows, keys[name]);
  const queries = [];
  const connection = { async query(source, args = []) {
    queries.push({ sql: source, args });
    if (source.startsWith('SET ')) return [[]];
    const query = source.replace(/ FOR UPDATE$/, '').replaceAll(' AS BINARY)', ' AS BLOB)');
    if (query === 'START TRANSACTION') { sql.exec('BEGIN'); return [[]]; }
    if (['COMMIT', 'ROLLBACK'].includes(query)) { sql.exec(query); return [[]]; }
    const statement = sql.prepare(query);
    if (query.startsWith('SELECT ')) { statement.setReturnArrays(true); return [statement.all(...args)]; }
    return [statement.run(...args)];
  } };
  const db = mysqlAdapter(connection);
  const catalog = { tables, triggers: [], foreign: [] };
  db.inspect = async (options = {}) => {
    void options.diagnostic;
    return structuredClone(catalog);
  };
  const all = name => sql.prepare(`SELECT * FROM \`${name}\` ORDER BY ${tables.find(t => t.name === name).unique[0].map(k => `\`${k}\``).join(',')}`).all().map(r => ({ ...r }));
  return { db, sql, catalog, queries, add, all, close: () => sql.close() };
}
