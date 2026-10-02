// Backfill rAthena's native 48 starting status points (CI-824, user decision
// 2026-10-02) for characters created under the retired "Lv.1 = 0" Web rule.
//
// Default is a read-only dry run. Writing requires --execute together with
// --confirm <eligible count> from a fresh dry run. Only offline characters
// (char.online=0) are written: a resident map-server session saves status_point
// back and would overwrite a direct SQL change. Each character is granted once
// (web_character_grants 'renewal_start_status_points_48').
//
// Usage: node scripts/backfill-start-status-points.mjs --root <ro-stack root> [--execute --confirm N]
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

function argument(name) {
  const index = process.argv.indexOf(name);
  return index > 0 ? process.argv[index + 1] : undefined;
}

async function main() {
  const root = argument('--root');
  if (!root) throw new Error('Usage: --root <ro-stack root> [--execute --confirm N]');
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
    const summary = { mode: execute ? 'EXECUTE' : 'DRY_RUN', characters: rows.length, byStatus: {}, eligibleOffline: [], skippedOnline: [], written: [], failed: [] };
    for (const row of rows) {
      const result = classifyCharacter(row, table);
      summary.byStatus[result.status] = (summary.byStatus[result.status] ?? 0) + 1;
      if (result.status !== 'MISSING_48') continue;
      (Number(row.online) === 0 ? summary.eligibleOffline : summary.skippedOnline).push(Number(row.char_id));
    }
    if (execute) {
      const confirm = Number(argument('--confirm'));
      if (confirm !== summary.eligibleOffline.length)
        throw new Error('--confirm must equal the current eligible offline count ' + summary.eligibleOffline.length);
      for (const charId of summary.eligibleOffline) {
        await db.beginTransaction();
        try {
          await db.query('INSERT INTO web_character_grants (char_id,grant_key,granted_at) VALUES (?,?,?)', [charId, GRANT_KEY, Date.now()]);
          const [update] = await db.query(
            'UPDATE ' + '\x60char\x60' + ' SET status_point=status_point+? WHERE char_id=? AND online=0',
            [START_POINTS, charId],
          );
          if (update.affectedRows !== 1) throw new Error('character came online');
          await db.commit();
          summary.written.push(charId);
        } catch (error) {
          await db.rollback();
          summary.failed.push({ charId, reason: error.code ?? error.message });
        }
      }
    }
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
