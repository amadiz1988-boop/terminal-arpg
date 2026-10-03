// Backfill rAthena's native 48 starting status points (CI-824, user decision
// 2026-10-02) for characters created under the retired "Lv.1 = 0" Web rule.
//
// Default is a read-only dry run that prints the exact candidate set: every eligible
// character with its current status_point and the target value, plus a candidate-set
// SHA-256. Writing requires --execute with --confirm-set <that sha> from a fresh dry run
// and --authorization <governed release id>; a changed database yields a different set
// and is refused. Only offline characters (char.online=0) are written: a resident
// map-server session saves status_point back and would overwrite a direct SQL change.
// Each write is a compare-and-set (status_point must still equal the dry-run value) and
// records the one-time grant 'renewal_start_status_points_48' in the same transaction,
// so a rerun never applies twice. Every write is read back after commit.
//
// Eligible = normal (non-transcendent) class, not yet granted, offline, and
// spent stat cost + status_point <= statpoint[base_level] - 48 (the 48 was never given).
//
// Usage: node scripts/backfill-start-status-points.mjs --root <ro-stack root>
//        [--execute --confirm-set <sha256> --authorization <id>]
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const GRANT_KEY = 'renewal_start_status_points_48';
export const START_POINTS = 48;

export function statCost(value) {
  let total = 0;
  for (let x = 1; x < value; x += 1) total += Math.floor((x - 1) / 10) + 2;
  return total;
}

export function parseStatpointTable(...yamlTexts) {
  const table = new Map();
  for (const text of yamlTexts)
    for (const match of String(text ?? '').matchAll(/Level:\s*(\d+)\s+Points:\s*(\d+)/g))
      table.set(Number(match[1]), Number(match[2]));
  return table;
}

// Transcendent and 4th classes receive extra reset points in rAthena; they are
// reported and never touched by this tool.
export function isNormalClass(classId) {
  return Number(classId) < 4001;
}

export function classifyCharacter(row, table) {
  const native = table.get(Number(row.base_level));
  if (native === undefined) return { status: 'UNKNOWN_LEVEL' };
  if (!isNormalClass(row.class)) return { status: 'SKIP_TRANSCENDENT', native };
  const spent = ['str', 'agi', 'vit', 'int', 'dex', 'luk'].reduce((sum, key) => sum + statCost(Number(row[key])), 0);
  const total = spent + Number(row.status_point);
  if (row.granted) return { status: 'ALREADY_GRANTED', total, native };
  if (total <= native - START_POINTS) return { status: 'MISSING_48', total, native };
  if (total >= native) return { status: total > native ? 'ABOVE_NATIVE' : 'ALREADY_NATIVE', total, native };
  return { status: 'PARTIAL', total, native };
}

// Deterministic plan from one read snapshot: candidates sorted by char_id.
export function planBackfill(rows, table) {
  const byStatus = {}, candidates = [], skippedOnline = [];
  for (const row of rows) {
    const result = classifyCharacter(row, table);
    byStatus[result.status] = (byStatus[result.status] ?? 0) + 1;
    if (result.status !== 'MISSING_48') continue;
    const entry = { charId: Number(row.char_id), baseLevel: Number(row.base_level), statusPoint: Number(row.status_point),
      targetStatusPoint: Number(row.status_point) + START_POINTS, spentPlusStatus: result.total, nativeTotal: result.native };
    (Number(row.online) === 0 ? candidates : skippedOnline).push(entry);
  }
  candidates.sort((a, b) => a.charId - b.charId);
  skippedOnline.sort((a, b) => a.charId - b.charId);
  const candidateSetSha256 = createHash('sha256').update(JSON.stringify({ grant: GRANT_KEY,
    candidates: candidates.map(c => [c.charId, c.statusPoint, c.targetStatusPoint]) })).digest('hex');
  return { characters: rows.length, byStatus, candidates, skippedOnline, candidateSetSha256 };
}

// Compare-and-set writes with a same-transaction grant, then a full readback.
export async function executeBackfill(db, plan, { confirmSet, authorization, now = Date.now } = {}) {
  if (!authorization || !/^[A-Za-z0-9._:-]{6,128}$/.test(String(authorization)))
    throw new Error('--authorization <governed release id> is required');
  if (confirmSet !== plan.candidateSetSha256)
    throw new Error('--confirm-set must equal the current candidate set ' + plan.candidateSetSha256);
  const written = [], failed = [];
  for (const c of plan.candidates) {
    await db.beginTransaction();
    try {
      await db.query('INSERT INTO web_character_grants (char_id,grant_key,granted_at) VALUES (?,?,?)', [c.charId, GRANT_KEY, now()]);
      const [update] = await db.query('UPDATE \x60char\x60 SET status_point=? WHERE char_id=? AND online=0 AND status_point=?',
        [c.targetStatusPoint, c.charId, c.statusPoint]);
      if (update.affectedRows !== 1) throw new Error('STATE_CHANGED_OR_ONLINE');
      await db.commit();
      written.push(c.charId);
    } catch (error) {
      await db.rollback();
      failed.push({ charId: c.charId, reason: error.code ?? error.message });
    }
  }
  const readback = [];
  for (const c of plan.candidates.filter(x => written.includes(x.charId))) {
    const [[row]] = await db.query('SELECT c.status_point,(g.char_id IS NOT NULL) AS granted FROM \x60char\x60 c LEFT JOIN web_character_grants g ON g.char_id=c.char_id AND g.grant_key=? WHERE c.char_id=?', [GRANT_KEY, c.charId]);
    readback.push({ charId: c.charId, expected: c.targetStatusPoint, statusPoint: Number(row?.status_point), granted: Boolean(Number(row?.granted)),
      ok: Number(row?.status_point) === c.targetStatusPoint && Boolean(Number(row?.granted)) });
  }
  return { authorization, written, failed, readback, readbackOk: readback.every(r => r.ok) && failed.length === 0 };
}

function argument(name) {
  const index = process.argv.indexOf(name);
  return index > 0 ? process.argv[index + 1] : undefined;
}

async function main() {
  const root = argument('--root');
  if (!root) throw new Error('Usage: --root <ro-stack root> [--execute --confirm-set <sha256> --authorization <id>]');
  const execute = process.argv.includes('--execute');
  const runtime = join(root, '.local', 'ro-stack');
  const rathena = join(runtime, 'rathena');
  const table = parseStatpointTable(
    readFileSync(join(rathena, 'db', 're', 'statpoint.yml'), 'utf8'),
    existsSync(join(rathena, 'db', 'import', 'statpoint.yml'))
      ? readFileSync(join(rathena, 'db', 'import', 'statpoint.yml'), 'utf8')
      : '',
  );
  if (table.get(1) !== START_POINTS) throw new Error('statpoint.yml Level 1 is not ' + START_POINTS);
  const secrets = JSON.parse(readFileSync(join(runtime, 'secrets.json'), 'utf8'));
  const mysql = createRequire(join(root, 'package.json'))('mysql2/promise');
  const db = await mysql.createConnection({
    host: process.env.RO_DB_HOST ?? '127.0.0.1',
    port: Number(process.env.RO_DB_PORT ?? 3307),
    user: process.env.RO_DB_USER ?? 'rathena_local',
    password: process.env.RO_DB_PASSWORD ?? secrets.databasePassword,
    database: process.env.RO_DB_NAME ?? 'ragnarok',
  });
  try {
    if (!execute) await db.query('SET SESSION TRANSACTION READ ONLY');
    const [rows] = await db.query(
      "SELECT c.char_id,c.class,c.base_level,c.str,c.agi,c.vit,c.int,c.dex,c.luk,c.status_point,c.online,(g.char_id IS NOT NULL) AS granted FROM " +
        '\x60char\x60' +
        " c LEFT JOIN web_character_grants g ON g.char_id=c.char_id AND g.grant_key=?",
      [GRANT_KEY],
    );
    const plan = planBackfill(rows, table);
    const summary = { mode: execute ? 'EXECUTE' : 'DRY_RUN', ...plan };
    if (execute)
      summary.execution = await executeBackfill(db, plan, { confirmSet: argument('--confirm-set'), authorization: argument('--authorization') });
    console.log(JSON.stringify(summary, null, 1));
  } finally {
    await db.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
