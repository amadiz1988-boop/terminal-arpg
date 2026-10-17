// G8L-211 測試工具 P1（DESIGN v3 §3.2-3）：既有帳號角色盤點，只讀，交中控。
//  1. jobtest_／gate2_ 前綴的帳號：is_test、是否 canonical、有無真人跡象（外部登入綁定、角色 release 紀錄）。
//  2. 既有帳號名／角色名中，會被新保留字規則擋下的（只列出影響，不改任何資料；規則只管新註冊與建角）。
// 一律 SELECT，連線設成唯讀交易；不印密碼。ledger（P4）尚未上線，故「不在 ledger」對全部成立。
//
//   node scripts/g211-test-prefix-inventory.mjs --print-sql
//   node scripts/g211-test-prefix-inventory.mjs --port 3308 --user <u> --database g8l_test_x --out <dir>
//     密碼取自環境變數 RO_DB_PASSWORD，或 --secrets <json 檔>（databasePassword 欄）。
//   正式機（3307／ragnarok）只由中控執行，且必須加 --production-readonly。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { reservedNameHit } from '../ops/ro-stack/reserved-name-guard.mjs';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
export const PRODUCTION_PORTS = Object.freeze([3307]);
// 設計 §2.1-3 保護名單（真人）；只用來標記，絕不寫。
export const PROTECTED_REAL_ACCOUNTS = Object.freeze(new Map([[2000102, 150069], [2000111, 150075]]));
export const ROW_LIMIT = 200000;

export const QUERIES = Object.freeze({
  prefixAccounts: 'SELECT l.account_id, l.userid, l.group_id, l.state, COALESCE(f.is_test,0) AS is_test, ' +
    '(SELECT COUNT(*) FROM account_external_identity e WHERE e.account_id=l.account_id) AS external_identities, ' +
    '(SELECT COUNT(*) FROM web_character_releases r WHERE r.account_id=l.account_id) AS releases, ' +
    '(SELECT GROUP_CONCAT(c.char_id ORDER BY c.char_id) FROM `char` c WHERE c.account_id=l.account_id) AS char_ids ' +
    "FROM login l LEFT JOIN web_account_flags f ON f.account_id=l.account_id " +
    "WHERE l.userid LIKE 'jobtest\\_%' OR l.userid LIKE 'gate2\\_%' ORDER BY l.account_id LIMIT " + ROW_LIMIT,
  accountNames: 'SELECT l.account_id, l.userid, COALESCE(f.is_test,0) AS is_test FROM login l ' +
    'LEFT JOIN web_account_flags f ON f.account_id=l.account_id ORDER BY l.account_id LIMIT ' + ROW_LIMIT,
  characterNames: 'SELECT c.char_id, c.account_id, c.name, COALESCE(f.is_test,0) AS is_test FROM `char` c ' +
    'LEFT JOIN web_account_flags f ON f.account_id=c.account_id ORDER BY c.char_id LIMIT ' + ROW_LIMIT,
});

export function canonicalAccounts(registry) {
  return new Map((registry?.identities ?? []).map((i) => [Number(i.accountId), i.logicalRole]));
}

export function classifyPrefixAccount(row, canonical) {
  const accountId = Number(row.account_id);
  if (PROTECTED_REAL_ACCOUNTS.has(accountId)) return 'PROTECTED_REAL';
  if (canonical.has(accountId)) return 'CANONICAL';
  const signs = Number(row.external_identities) > 0 || Number(row.releases) > 0;
  if (Number(row.is_test) !== 1) return signs ? 'NOT_TEST_REAL_SIGNS' : 'NOT_TEST';
  return signs ? 'TEST_REAL_SIGNS' : 'TEST_NO_SIGNS';
}

export function buildInventory({ prefixAccounts, accountNames, characterNames }, registry) {
  const canonical = canonicalAccounts(registry);
  const prefix = prefixAccounts.map((row) => ({
    accountId: Number(row.account_id), userid: String(row.userid), groupId: Number(row.group_id),
    state: Number(row.state), isTest: Number(row.is_test), externalIdentities: Number(row.external_identities),
    releases: Number(row.releases), charIds: row.char_ids ? String(row.char_ids).split(',').map(Number) : [],
    class: classifyPrefixAccount(row, canonical),
  }));
  const hits = (rows, nameKey) => rows.flatMap((row) => {
    const hit = reservedNameHit(String(row[nameKey]));
    return hit ? [{ ...Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === 'bigint' ? Number(v) : v])),
      word: hit.word, rule: hit.rule }] : [];
  });
  const counts = {};
  for (const entry of prefix) counts[entry.class] = (counts[entry.class] ?? 0) + 1;
  return {
    ledgerAvailable: false,
    truncated: [prefixAccounts, accountNames, characterNames].some((rows) => rows.length >= ROW_LIMIT),
    prefixAccounts: { total: prefix.length, counts, needsReview: prefix.filter((p) => !['TEST_NO_SIGNS', 'CANONICAL'].includes(p.class)), rows: prefix },
    reservedNameHits: {
      accounts: hits(accountNames, 'userid'),
      characters: hits(characterNames, 'name'),
      scanned: { accounts: accountNames.length, characters: characterNames.length },
    },
  };
}

export function assertTarget({ port, database, productionReadonly }) {
  if (!Number.isSafeInteger(port) || port <= 0) throw new Error('INVENTORY_PORT_REQUIRED');
  if (!database) throw new Error('INVENTORY_DATABASE_REQUIRED');
  if (PRODUCTION_PORTS.includes(port) || database === 'ragnarok') {
    if (!productionReadonly) throw new Error('INVENTORY_PRODUCTION_REQUIRES_FLAG');
  }
}

async function main(argv) {
  const arg = (name, fallback) => { const i = argv.indexOf('--' + name); return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback; };
  if (argv.includes('--print-sql')) {
    for (const [name, statement] of Object.entries(QUERIES)) console.log(`-- ${name}\n${statement};\n`);
    return;
  }
  const target = { port: Number(arg('port', '')), database: arg('database', ''), productionReadonly: argv.includes('--production-readonly') };
  assertTarget(target);
  const secrets = arg('secrets', '');
  const password = process.env.RO_DB_PASSWORD ?? (secrets ? JSON.parse(readFileSync(secrets, 'utf8')).databasePassword : '');
  const { default: mysql } = await import('mysql2/promise');
  const connection = await mysql.createConnection({ host: arg('host', '127.0.0.1'), port: target.port, user: arg('user', ''),
    password, database: target.database, charset: 'utf8mb4', supportBigNumbers: true });
  const rows = {};
  try {
    await connection.query('SET SESSION TRANSACTION READ ONLY');
    await connection.query('START TRANSACTION READ ONLY');
    for (const [name, statement] of Object.entries(QUERIES)) {
      if (!/^SELECT\b/.test(statement) || /\bFOR UPDATE\b|\bLOCK IN SHARE MODE\b/i.test(statement)) throw new Error('INVENTORY_NOT_READ_ONLY');
      [rows[name]] = await connection.query(statement);
    }
    await connection.query('ROLLBACK');
  } finally {
    await connection.end().catch(() => {});
  }
  const registry = JSON.parse(readFileSync(join(root, 'docs/project-control/canonical-test-fixtures.json'), 'utf8'));
  const inventory = { target: { host: arg('host', '127.0.0.1'), port: target.port, database: target.database },
    generatedAt: new Date().toISOString(), ...buildInventory(rows, registry) };
  const out = arg('out', '');
  if (out) {
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, 'test-prefix-inventory.json'), JSON.stringify(inventory, null, 2) + '\n');
  }
  console.log(JSON.stringify({ prefixAccounts: { total: inventory.prefixAccounts.total, counts: inventory.prefixAccounts.counts,
    needsReview: inventory.prefixAccounts.needsReview.length }, reservedNameHits: {
    accounts: inventory.reservedNameHits.accounts.length, characters: inventory.reservedNameHits.characters.length,
    scanned: inventory.reservedNameHits.scanned }, truncated: inventory.truncated, ledgerAvailable: false }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => { console.error(error.message); process.exit(1); });
}
