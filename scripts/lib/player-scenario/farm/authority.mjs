// Read-only authority access for AUTO_FARM validation.
//
// 1. SELECT-only SQL against the canonical MariaDB (combat outlet, life ledger,
//    character row). Every statement is guarded; no write path exists here.
// 2. Native map-server log windows. Lines carry no timestamp, so a window is
//    the byte range appended after the window opened.
import { spawnSync } from 'node:child_process';
import { existsSync, openSync, readSync, closeSync, fstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const DEFAULT_RUNTIME_ROOT = 'C:/Users/Administrator/ghost-island-production/ro-stack/.local/ro-stack';

const WRITE_KEYWORDS = /\b(INSERT|UPDATE|DELETE|REPLACE|DROP|ALTER|CREATE|GRANT|REVOKE|TRUNCATE|CALL|LOCK|UNLOCK|SET|HANDLER|LOAD|RENAME|OPTIMIZE|REPAIR)\b/i;
const CHAR_TABLE = '\x60char\x60';

export function assertReadOnlySelect(query) {
  const text = String(query ?? '').trim().replace(/;\s*$/, '');
  if (!/^SELECT\s/i.test(text)) throw new Error('READ_ONLY_SELECT_REQUIRED');
  if (text.includes(';')) throw new Error('SINGLE_STATEMENT_REQUIRED');
  if (WRITE_KEYWORDS.test(text.replace(/'[^']*'/g, "''"))) throw new Error('WRITE_KEYWORD_REJECTED');
  if (/\bINTO\s+(OUTFILE|DUMPFILE)\b/i.test(text)) throw new Error('FILE_EXPORT_REJECTED');
  return text;
}

function mariadbClient() {
  const base = 'C:/Program Files';
  const dir = existsSync(base)
    ? readdirSync(base).filter((name) => /^MariaDB [0-9]/.test(name)).sort().reverse()[0]
    : null;
  return dir ? join(base, dir, 'bin', 'mariadb.exe') : null;
}

export function createSqlReader(options = {}) {
  const runtimeRoot = options.runtimeRoot ?? process.env.RO_RUNTIME_ROOT ?? DEFAULT_RUNTIME_ROOT;
  const secretsPath = options.secretsPath ?? join(runtimeRoot, 'secrets.json');
  const client = options.client ?? mariadbClient();
  const database = options.database ?? 'ragnarok';
  const port = String(options.port ?? process.env.RO_DB_PORT ?? 3307);
  const user = options.user ?? 'rathena_local';
  return {
    available() {
      return Boolean(client && existsSync(client) && existsSync(secretsPath));
    },
    select(query) {
      const statement = assertReadOnlySelect(query);
      if (!client || !existsSync(secretsPath)) throw new Error('READ_ONLY_SQL_UNAVAILABLE');
      const secrets = JSON.parse(readFileSync(secretsPath, 'utf8'));
      const result = spawnSync(client, ['--ssl=OFF', '--protocol=tcp', '-h', '127.0.0.1', '-P', port,
        '-u', user, '-D', database, '--batch', '--raw', '--skip-column-names', '-e', statement], {
        encoding: 'utf8', timeout: 10_000, windowsHide: true,
        env: { ...process.env, MYSQL_PWD: secrets.databasePassword },
      });
      if (result.status !== 0) throw new Error('READ_ONLY_SQL_FAILED:' + String(result.stderr ?? '').slice(0, 200));
      return String(result.stdout ?? '').split(/\r?\n/).filter(Boolean).map((line) => line.split('\t'));
    },
  };
}

function intOrThrow(value, label) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number <= 0) throw new Error('INVALID_' + label);
  return number;
}

export function parseFacts(value) {
  try {
    const parsed = JSON.parse(String(value ?? ''));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

// Combat outlet reader (persistent_agent_combat_event). occurred_at is written
// with UTC_TIMESTAMP(3), so it is read back as UTC epoch milliseconds.
export function createAuthorityReader(sqlReader) {
  const utcMs = (column) => "ROUND(UNIX_TIMESTAMP(CONVERT_TZ(" + column + ",'+00:00',@@session.time_zone))*1000)";
  const selectCombat = (charId, whereTail) => sqlReader.select(
    'SELECT event_id,runtime_instance_id,producer_sequence,execution_epoch,' + utcMs('occurred_at') + ',' +
    'event_type,map,source,is_test,facts FROM persistent_agent_combat_event ' +
    'WHERE char_id=' + intOrThrow(charId, 'CHAR_ID') + ' ' + whereTail);
  const rowToEvent = (row) => ({
    eventId: row[0],
    runtimeInstanceId: row[1],
    sequence: Number(row[2]),
    epoch: Number(row[3]),
    occurredAt: Number(row[4]),
    type: row[5],
    map: row[6],
    source: row[7],
    isTest: row[8] === '1',
    facts: parseFacts(row[9]),
  });
  const utcFloor = (ms) => "CONVERT_TZ(FROM_UNIXTIME(" + Math.floor(ms / 1000) + "),@@session.time_zone,'+00:00')";
  return {
    dbNowMs() {
      const [row] = sqlReader.select('SELECT ROUND(UNIX_TIMESTAMP(NOW(3))*1000)');
      return Number(row?.[0]);
    },
    // Opens a window at the authority clock. Ids already present at the second
    // boundary are remembered so an old fact can never leak into the window.
    openCombatWindow(charId) {
      const openedAt = this.dbNowMs();
      const boundary = selectCombat(charId,
        'AND occurred_at >= ' + utcFloor(openedAt) + ' ORDER BY occurred_at,event_id LIMIT 500')
        .map((row) => row[0]);
      return { charId: Number(charId), openedAt, boundaryIds: [...boundary] };
    },
    readCombatWindow(window, limit = 2000) {
      const boundary = new Set(window.boundaryIds ?? []);
      const rows = selectCombat(window.charId,
        'AND occurred_at >= ' + utcFloor(window.openedAt) + ' ' +
        'ORDER BY occurred_at,runtime_instance_id,producer_sequence LIMIT ' + Math.min(5000, Number(limit)));
      return rows.map(rowToEvent)
        .filter((event) => !boundary.has(event.eventId) && event.occurredAt >= window.openedAt);
    },
    readLifeEvents(charId, sinceMs, types = ['PLAYER_DEATH', 'MAP_CHANGED', 'FARM_SESSION_STARTED', 'FARM_SESSION_STOPPED']) {
      const list = types.filter((type) => /^[A-Z_]+$/.test(type)).map((type) => "'" + type + "'").join(',');
      return sqlReader.select(
        "SELECT event_id,ROUND(UNIX_TIMESTAMP(occurred_at)*1000),event_type,COALESCE(map,''),COALESCE(facts,'') " +
        'FROM persistent_life_event WHERE char_id=' + intOrThrow(charId, 'CHAR_ID') +
        ' AND event_type IN (' + list + ') AND occurred_at >= FROM_UNIXTIME(' + Math.floor(sinceMs / 1000) + ') ' +
        'ORDER BY event_id LIMIT 500')
        .map((row) => ({ eventId: Number(row[0]), occurredAt: Number(row[1]), type: row[2], map: row[3], facts: parseFacts(row[4]) }));
    },
    readCharacter(charId) {
      const [row] = sqlReader.select(
        'SELECT c.char_id,c.account_id,c.name,c.base_level,c.job_level,c.class,c.zeny,c.last_map,c.save_map,' +
        'c.hp,c.max_hp,COALESCE(f.is_test,0) FROM ' + CHAR_TABLE + ' c LEFT JOIN web_account_flags f ON f.account_id=c.account_id ' +
        'WHERE c.char_id=' + intOrThrow(charId, 'CHAR_ID') + ' LIMIT 1');
      if (!row) return null;
      return { charId: Number(row[0]), accountId: Number(row[1]), name: row[2], baseLevel: Number(row[3]),
        jobLevel: Number(row[4]), classId: Number(row[5]), zeny: Number(row[6]), lastMap: row[7], saveMap: row[8],
        hp: Number(row[9]), maxHp: Number(row[10]), isTest: row[11] === '1' };
    },
    readAgentState(charId) {
      const rows = sqlReader.select(
        "SELECT control_owner,ownership_state,runtime_state,COALESCE(runtime_instance_id,''),revision,agent_mode " +
        'FROM persistent_agent_state WHERE char_id=' + intOrThrow(charId, 'CHAR_ID') + ' LIMIT 5');
      return rows.map((row) => ({ controlOwner: row[0], ownershipState: row[1], runtimeState: row[2],
        runtimeInstanceId: row[3], revision: Number(row[4]), agentMode: row[5] }));
    },
  };
}

// ---------------------------------------------------------------------------
// Native map-server log window.
export function latestMapLog(logDir) {
  if (!existsSync(logDir)) return null;
  const files = readdirSync(logDir).filter((name) => /-map\.out\.log$/.test(name))
    .map((name) => ({ path: join(logDir, name), mtime: statSync(join(logDir, name)).mtimeMs }))
    .sort((left, right) => right.mtime - left.mtime);
  return files[0]?.path ?? null;
}

function fileLength(path) {
  const fd = openSync(path, 'r');
  try { return fstatSync(fd).size; } finally { closeSync(fd); }
}

export function openLogWindow(logDir = join(DEFAULT_RUNTIME_ROOT, 'logs')) {
  const path = latestMapLog(logDir);
  if (!path) return { available: false, reason: 'MAP_LOG_UNAVAILABLE' };
  return { available: true, path, offset: fileLength(path) };
}

export function readLogWindow(window, maxBytes = 4 * 1024 * 1024) {
  if (!window?.available) return { available: false, lines: [], rotated: false };
  const length = fileLength(window.path);
  if (length < window.offset) return { available: true, lines: [], rotated: true };
  const size = Math.min(maxBytes, length - window.offset);
  const buffer = Buffer.alloc(size);
  const fd = openSync(window.path, 'r');
  try { readSync(fd, buffer, 0, size, window.offset); } finally { closeSync(fd); }
  return { available: true, lines: buffer.toString('utf8').split(/\r?\n/).filter(Boolean),
    rotated: false, truncated: size < length - window.offset };
}

const NATIVE_PATTERNS = Object.freeze([
  ['ATTACK', /AUTO_FARM_ATTACK cid=(\d+) target=(\d+)/],
  ['KILL', /AUTO_FARM_KILL cid=(\d+) kills=(\d+)/],
  ['TARGET_LOST', /AUTO_FARM_TARGET_LOST cid=(\d+) target=(\d+) reason=([A-Z_]+)/],
  ['TARGET_INVALIDATED', /AUTO_FARM_TARGET_INVALIDATED cid=(\d+) target=(\d+) reason=([A-Z_]+)/],
  ['LOOT_PICKED', /LOOT_PICKED cid=(\d+) floor_id=(\d+) item=(\d+) amount=(\d+)/],
  ['LOOT_SKIPPED', /LOOT_SKIPPED cid=(\d+) floor_id=(\d+) item=(\d+) reason=([A-Z_]+)/],
  ['NO_TARGET', /AUTO_FARM_NO_TARGET[A-Z_]* cid=(\d+)/],
  ['COMBAT_RESOURCE_BLOCKED', /COMBAT_RESOURCE_BLOCKED cid=(\d+) reason=([A-Z_]+)/],
  ['DEATH', /(?:PLAYER_DEATH|DEATH_RECOVERY[A-Z_]*|CHARACTER_DIED)[^c]*cid=(\d+)/],
  ['SUPPLY', /(SUPPLY_[A-Z_]+) (?:aid=\d+ )?cid=(\d+)/],
  ['QUARANTINE', /QUARANTIN[A-Z_]*[^c]*cid=(\d+)/],
]);

export function parseNativeLines(lines, charId) {
  const id = String(charId);
  const events = [];
  lines.forEach((line, index) => {
    for (const [kind, pattern] of NATIVE_PATTERNS) {
      const match = line.match(pattern);
      if (!match) continue;
      const cid = kind === 'SUPPLY' ? match[2] : match[1];
      if (cid !== id) break;
      const event = { kind, index, line: line.slice(0, 240) };
      if (kind === 'ATTACK') event.targetId = Number(match[2]);
      if (kind === 'KILL') event.kills = Number(match[2]);
      if (kind === 'TARGET_LOST' || kind === 'TARGET_INVALIDATED') {
        event.targetId = Number(match[2]);
        event.reason = match[3];
      }
      if (kind === 'LOOT_PICKED') Object.assign(event, { floorId: Number(match[2]), itemId: Number(match[3]), amount: Number(match[4]) });
      if (kind === 'LOOT_SKIPPED') Object.assign(event, { floorId: Number(match[2]), itemId: Number(match[3]), reason: match[4] });
      if (kind === 'COMBAT_RESOURCE_BLOCKED') event.reason = match[2];
      if (kind === 'SUPPLY') event.stage = match[1];
      events.push(event);
      break;
    }
  });
  return events;
}
