// Shared helpers for g211 measurement scripts. Secrets are kept in memory only, never logged.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import mysql from 'mysql2/promise';

export const SECRETS_DIR = process.env.RO_SECRETS_DIR ?? 'C:\\Users\\Administrator\\.ro-secrets';
export const RUNTIME_DIR = process.env.RO_RUNTIME_DIR ?? 'C:\\Users\\Administrator\\ghost-island-production\\ro-stack\\.local\\ro-stack';
// Roster and run outputs live outside Git: E:codex-task-datag211-latency (override with G211_DATA_DIR).
export const DATA_DIR = process.env.G211_DATA_DIR ?? 'E:\codex-task-data\g211-latency';
export const ROSTER_PATH = join(DATA_DIR, 'roster.json');
export async function readRosterText() {
  try { return await readFile(ROSTER_PATH, 'utf8'); }
  catch { throw new Error(`ROSTER_MISSING: ${ROSTER_PATH} not found. Copy roster.example.json there and fill in real test account/character IDs (never commit it).`); }
}
export const FORBIDDEN_CHAR_IDS = new Set([150075]);

export function parseArgs(argv = process.argv.slice(2)) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const [k, v] = a.slice(2).split('=');
    out[k] = v ?? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'true');
  }
  return out;
}

function parseEnv(text) {
  const o = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) o[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return o;
}

// Returns candidate test credentials [{label, username, password}] (label is non-secret).
export async function loadCandidateAccounts() {
  const list = [];
  try {
    const env = parseEnv(await readFile(join(SECRETS_DIR, 'test-player.env'), 'utf8'));
    if (env.RO_TEST_PLAYER_USERNAME) list.push({ label: 'test-player.env:TEST_PLAYER', username: env.RO_TEST_PLAYER_USERNAME, password: env.RO_TEST_PLAYER_PASSWORD });
    if (env.RO_QA_USERNAME) list.push({ label: 'test-player.env:QA', username: env.RO_QA_USERNAME, password: env.RO_QA_PASSWORD });
  } catch {}
  try {
    const j = JSON.parse(await readFile(join(SECRETS_DIR, 'test-accounts-20261015.json'), 'utf8'));
    (j.accounts ?? []).forEach((a, i) => list.push({ label: `test-accounts-20261015.json[${i}]`, username: a.username, password: a.password }));
  } catch {}
  return list;
}

export async function openDb() {
  const secrets = JSON.parse(await readFile(join(RUNTIME_DIR, 'secrets.json'), 'utf8'));
  return mysql.createPool({
    host: process.env.RO_DB_HOST ?? '127.0.0.1',
    port: Number(process.env.RO_DB_PORT ?? 3307),
    user: process.env.RO_DB_USER ?? 'rathena_local',
    password: process.env.RO_DB_PASSWORD ?? secrets.databasePassword,
    database: process.env.RO_DB_NAME ?? 'ragnarok',
    connectionLimit: 2,
  });
}

// Read-only guard: only SELECT/SHOW statements allowed.
export async function select(db, sql, params = []) {
  if (!/^\s*(SELECT|SHOW)\b/i.test(sql)) throw new Error('read-only guard: non-SELECT refused');
  const [rows] = await db.query(sql, params);
  return rows;
}

// Resolves account by username; returns {accountId, isTest, chars:[{char_id,name,hp,max_hp,online,last_map}]}
export async function inspectAccount(db, username) {
  const acc = await select(db, 'SELECT account_id FROM login WHERE userid=? LIMIT 1', [username]);
  if (!acc.length) return null;
  const accountId = acc[0].account_id;
  const f = await select(db, 'SELECT is_test FROM web_account_flags WHERE account_id=? LIMIT 1', [accountId]);
  if (Number(f[0]?.is_test) !== 1) return { accountId, isTest: f.length ? Number(f[0].is_test) : null, chars: [] };
  const chars = await select(db, 'SELECT char_id,name,hp,max_hp,sp,base_exp,zeny,online,last_map,last_x,last_y FROM `char` WHERE account_id=?', [accountId]);
  return { accountId, isTest: f.length ? Number(f[0].is_test) : null, chars };
}

export function pct(arr, p) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))];
}
export const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
export const round = (v, d = 2) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);
