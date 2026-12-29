// G8L-211 dashboard.mjs 第三輪 S3：職業排行與掛機統計的唯讀查詢，逐字搬自 dashboard.mjs；外部相依從參數傳入。
import { queryEquipmentForCharacters } from './character-query.mjs';
import { parseLifeEventFacts } from './web-observation.mjs';

export function createPlayerStatsRead({
  HttpError, charLookFromColumns, localizedItemName, persistentLifeEventSchemaUnavailable, rankingClassIds, sql,
}) {
const rankingCache = new Map();
// Two ids, one name (third classes): one ranking for both, whichever id is asked for.
const rankingSameJob = Object.freeze({
  // job-table:begin same-name
  4060: 4054,
  4061: 4055,
  4062: 4056,
  4063: 4057,
  4064: 4058,
  4065: 4059,
  4073: 4066,
  4074: 4067,
  4075: 4068,
  4076: 4069,
  4077: 4070,
  4078: 4071,
  4079: 4072,
  // job-table:end same-name
});

const rankingCacheDurationMs = 60000;

// Farm Statistics PA projection source (Farm Stats PA Migration). A
// SERVER_AGENT-owned character has no OpenKore worker text log, so the legacy
// logProjectionSummary() is always empty for it. This reads the authoritative
// farm session (FARM_SESSION_STARTED / FARM_SESSION_STOPPED, boundary =
// start_farm -> stop_farm), the authoritative Event Ledger aggregates and the
// persisted EXP baseline. It never parses a text log, never starts OpenKore and
// creates no second statistics engine.
const farmStatsLootItemName = (itemId) => {
  const name = localizedItemName(Number(itemId));
  return name || `Item #${Number(itemId) || 0}`;
};

async function readNativeFarmStats(characterId) {
  const charId = Number(characterId);
  if (!Number.isSafeInteger(charId) || charId <= 0) return { available: false };
  let startRow;
  let stopRow;
  let killsRaw;
  let deathsRaw;
  let lootRaw;
  try {
    startRow = await sql(
      `SELECT e.event_id,ROUND(UNIX_TIMESTAMP(e.occurred_at)*1000),e.facts,s.status,` +
        `ROUND(UNIX_TIMESTAMP(s.ended_at)*1000),e.session_id FROM persistent_life_event e ` +
        `JOIN persistent_life_session s ON s.session_id=e.session_id ` +
        `WHERE e.char_id=${charId} AND e.event_type='FARM_SESSION_STARTED' ` +
        `ORDER BY e.event_id DESC LIMIT 1;`,
    );
    const start = (startRow ? startRow.split(/\r?\n/) : []).filter(Boolean)[0];
    if (!start) return { available: false };
    const startColumns = start.split('\t');
    const startId = Number(startColumns[0]);
    if (!Number.isSafeInteger(startId) || startId <= 0) return { available: false };
    const startedAt = Number(startColumns[1]);
    const startFacts = parseLifeEventFacts(startColumns[2]);
    const sessionStatus = startColumns[3] || '';
    const sessionEndedAt =
      startColumns[4] && startColumns[4] !== 'NULL' ? Number(startColumns[4]) : null;
    stopRow = await sql(
      `SELECT event_id,ROUND(UNIX_TIMESTAMP(occurred_at)*1000),facts FROM persistent_life_event ` +
        `WHERE char_id=${charId} AND event_type='FARM_SESSION_STOPPED' AND event_id > ${startId} ` +
        `ORDER BY event_id ASC LIMIT 1;`,
    );
    const stop = (stopRow ? stopRow.split(/\r?\n/) : []).filter(Boolean)[0];
    let stopId = 0;
    let stopMs = null;
    let stopFacts = {};
    if (stop) {
      const stopColumns = stop.split('\t');
      stopId = Number(stopColumns[0]) || 0;
      stopMs = stopColumns[1] && stopColumns[1] !== 'NULL' ? Number(stopColumns[1]) : null;
      stopFacts = parseLifeEventFacts(stopColumns[2]);
    }
    const upperBound = stopId ? ` AND event_id <= ${stopId}` : '';
    killsRaw = await sql(
      `SELECT COUNT(*) FROM persistent_life_event WHERE char_id=${charId} ` +
        `AND event_type='MONSTER_KILL' AND event_id >= ${startId}${upperBound};`,
    );
    deathsRaw = await sql(
      `SELECT COUNT(*) FROM persistent_life_event WHERE char_id=${charId} ` +
        `AND event_type='PLAYER_DEATH' AND event_id >= ${startId}${upperBound};`,
    );
    lootRaw = await sql(
      `SELECT CAST(JSON_EXTRACT(facts,'$.itemId') AS UNSIGNED),` +
        `SUM(CAST(JSON_EXTRACT(facts,'$.amount') AS UNSIGNED)) FROM persistent_life_event ` +
        `WHERE char_id=${charId} AND event_type='LOOT_ACQUIRED' ` +
        `AND event_id >= ${startId}${upperBound} GROUP BY 1;`,
    );
    const active = sessionStatus === 'ACTIVE' && !stopId;
    const endedAt = stopMs ?? (sessionStatus === 'ACTIVE' ? null : sessionEndedAt);
    const items = (lootRaw ? lootRaw.split(/\r?\n/) : [])
      .filter(Boolean)
      .map((line) => {
        const columns = line.split('\t');
        return {
          name: farmStatsLootItemName(columns[0]),
          amount: Number(columns[1]) || 0,
        };
      })
      .filter((item) => item.amount > 0)
      .sort((left, right) => right.amount - left.amount);
    return {
      available: true,
      active,
      sessionId: startColumns[5] || null,
      sessionStatus,
      startId,
      stopId: stopId || null,
      startedAt: Number.isFinite(startedAt) ? startedAt : null,
      endedAt: Number.isFinite(endedAt) ? endedAt : null,
      baseExp: Number(startFacts.baseExp ?? 0),
      jobExp: Number(startFacts.jobExp ?? 0),
      endBaseExp: Number.isFinite(Number(stopFacts.baseExp)) ? Number(stopFacts.baseExp) : null,
      endJobExp: Number.isFinite(Number(stopFacts.jobExp)) ? Number(stopFacts.jobExp) : null,
      kills: Math.max(0, Number(String(killsRaw).trim()) || 0),
      deaths: Math.max(0, Number(String(deathsRaw).trim()) || 0),
      items,
    };
  } catch (error) {
    if (persistentLifeEventSchemaUnavailable(error)) return { available: false };
    throw error;
  }
}

async function queryClassRanking(classId) {
  const askedClassId = Number(classId);
  if (!rankingClassIds.has(askedClassId))
    throw new HttpError(400, '尚未開放此職業排行榜');
  const normalizedClassId = rankingSameJob[askedClassId] ?? askedClassId;
  const classIds = [normalizedClassId, ...Object.keys(rankingSameJob).filter((id) => rankingSameJob[id] === normalizedClassId)];
  const now = Date.now();
  const cached = rankingCache.get(normalizedClassId);
  if (cached && now - cached.generatedAt < rankingCacheDurationMs)
    return cached;
  const output = await sql(
    `SELECT c.char_id,c.name,c.class,c.base_level,c.job_level,c.sex,c.hair,c.hair_color,c.clothes_color,c.body,
      c.weapon,c.shield,c.head_top,c.head_mid,c.head_bottom,c.robe
    FROM \`char\` c
    JOIN login l ON l.account_id=c.account_id
    JOIN web_accounts w ON w.account_id=c.account_id
    LEFT JOIN web_account_flags f ON f.account_id=c.account_id
    WHERE c.class IN (${classIds.join(',')})
      AND c.delete_date=0
      AND l.state=0
      AND l.group_id=0
      AND COALESCE(f.is_test,0)=0
    ORDER BY c.base_level DESC,c.job_level DESC,c.base_exp DESC,c.job_exp DESC,c.char_id ASC
    LIMIT 100;`,
  );
  const rows = output ? output.split(/\r?\n/) : [];
  const equipmentByCharacter = await queryEquipmentForCharacters(
    rows.map((line) => Number(line.split('\t')[0])),
  );
  const entries = rows.length
    ? rows.map((line, index) => {
        const row = line.split('\t');
        const charId = Number(row[0]);
        return {
          rank: index + 1,
          name: row[1],
          classId: Number(row[2]),
          baseLevel: Number(row[3]),
          jobLevel: Number(row[4]),
          appearance: {
            sex: row[5] === 'F' ? 'F' : 'M',
            hair: Number(row[6] ?? 1),
            hairColor: Number(row[7] ?? 0),
            clothesColor: Number(row[8] ?? 0),
            body: Number(row[9] ?? 0),
            look: charLookFromColumns({job: Number(row[2]), hair: Number(row[6] ?? 1), weapon: Number(row[10] ?? 0),
              shield: Number(row[11] ?? 0), headTop: Number(row[12] ?? 0), headMid: Number(row[13] ?? 0),
              headBottom: Number(row[14] ?? 0), hairColor: Number(row[7] ?? 0), clothesColor: Number(row[8] ?? 0),
              robe: Number(row[15] ?? 0), sex: row[5], body: Number(row[9] ?? 0)}),
          },
          equipment: equipmentByCharacter.get(charId) ?? [],
        };
      })
    : [];
  const result = { classId: normalizedClassId, generatedAt: now, entries };
  rankingCache.set(normalizedClassId, result);
  return result;
}

return { queryClassRanking, readNativeFarmStats };
}
