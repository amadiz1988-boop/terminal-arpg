import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export function parseSecretJson(text) {
  try { return JSON.parse(text); }
  catch { throw Error('SECRET_DB_CONFIG_INVALID'); }
}

export function loadSecrets() {
  const root = fs.realpathSync(path.join(os.homedir(), '.ro-secrets'));
  const read = name => {
    const file = fs.realpathSync(path.join(root, name));
    if (!file.startsWith(root + path.sep)) throw Error('SECRET_OUTSIDE_ROOT');
    return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  };
  const fields = {};
  for (const line of read('test-player.env').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    let value = m[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    fields[m[1]] = value;
  }
  const db = parseSecretJson(read('db-backup.json'));
  const values = {
    RO_ACCEPT_USERNAME: fields.RO_TEST_PLAYER_USERNAME,
    RO_ACCEPT_PASSWORD: fields.RO_TEST_PLAYER_PASSWORD,
    RO_ACCEPT_DB_USER: db.databaseUser,
    RO_ACCEPT_DB_PASSWORD: db.databasePassword,
    RO_ACCEPT_DB_HOST: db.databaseHost,
    RO_ACCEPT_DB_PORT: String(db.databasePort),
    RO_ACCEPT_DB_NAME: db.databaseName,
  };
  for (const [key, value] of Object.entries(values)) {
    if (typeof value !== 'string' || !value) throw Error(`SECRET_FIELD_MISSING:${key}`);
    process.env[key] = value;
  }
  if (process.env.RO_ACCEPT_DB_USER !== 'ro_backup') throw Error('RO_BACKUP_REQUIRED');
  return { username: values.RO_ACCEPT_USERNAME, password: values.RO_ACCEPT_PASSWORD,
    sensitive: [values.RO_ACCEPT_USERNAME, values.RO_ACCEPT_PASSWORD, values.RO_ACCEPT_DB_PASSWORD] };
}

export function redactor(values) {
  const secrets = [...new Set(values.filter(v => typeof v === 'string' && v.length > 0))]
    .flatMap(v => [v, encodeURIComponent(v), JSON.stringify(v).slice(1, -1)]).sort((a, b) => b.length - a.length);
  return value => {
    let result = String(value ?? '');
    for (const secret of secrets) result = result.split(secret).join('[REDACTED]');
    return result.replace(/((?:password|token|authorization|cookie)\s*[:=]\s*)[^\s,;]+/gi, '$1[REDACTED]');
  };
}

export const TEST_CHARACTER_SQL = 'SELECT l.account_id,c.char_id,l.group_id,f.is_test FROM login l ' +
  'JOIN `char` c ON c.account_id=l.account_id LEFT JOIN web_account_flags f ON f.account_id=l.account_id ' +
  'WHERE l.userid=?';

export function verifyRow(rows, charId) {
  const row = rows[0];
  if (rows.length !== 1 || Number(row?.is_test) !== 1 || Number(row?.group_id) !== 0 ||
      !Number.isSafeInteger(Number(row?.char_id)) || Number(row?.char_id) <= 0 ||
      (charId !== undefined && Number(row?.char_id) !== charId))
    throw Error('STEP_0_NON_TEST_OR_IDENTITY_MISMATCH');
  return { accountId: Number(row.account_id), characterId: Number(row.char_id), is_test: 1, groupId: 0 };
}

export async function verifyTestCharacter(credentials) {
  const { default: mysql } = await import('mysql2/promise');
  let connection;
  try {
    connection = await mysql.createConnection({
      user: process.env.RO_ACCEPT_DB_USER, password: process.env.RO_ACCEPT_DB_PASSWORD,
      host: process.env.RO_ACCEPT_DB_HOST, port: Number(process.env.RO_ACCEPT_DB_PORT),
      database: process.env.RO_ACCEPT_DB_NAME, connectTimeout: 10000, multipleStatements: false,
    });
    const [rows] = await connection.execute({ sql: TEST_CHARACTER_SQL, timeout: 10000 }, [credentials.username]);
    return verifyRow(rows, credentials.charId);
  } catch (error) {
    // Driver messages can contain account/host details. Preserve only its stable code.
    throw Error(error.message === 'STEP_0_NON_TEST_OR_IDENTITY_MISMATCH' ? error.message : `READ_ONLY_SELECT_FAILED:${error.code ?? 'DB_ERROR'}`);
  } finally { if (connection) await connection.end(); }
}
