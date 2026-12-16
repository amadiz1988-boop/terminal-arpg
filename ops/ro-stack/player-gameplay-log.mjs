import { parseLifeEventFacts } from './web-observation.mjs';

const commandLines = Object.freeze({
  claim_agent: '角色控制已確認',
  start_farm: '掛機啟動指令已確認',
  stop_farm: '掛機停止指令已確認',
  start_navigation: '尋路指令已確認',
  world_map_teleport: '傳送指令已確認',
});
const commandActions = Object.keys(commandLines);
const timestampPattern = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{6}$/;
const commandIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function parseCursor(cursor) {
  const [at, id, extra] = String(cursor ?? '').split('|');
  return !extra && timestampPattern.test(at ?? '') && commandIdPattern.test(id ?? '')
    ? { at, id: id.toLowerCase() }
    : null;
}

function confirmedCommand(row) {
  const [id, action, status, confirmedAt] = row.split('\t');
  if (!commandIdPattern.test(id ?? '') || status !== 'CONFIRMED' ||
      !timestampPattern.test(confirmedAt ?? '') || !commandLines[action]) return null;
  return { id: id.toLowerCase(), at: confirmedAt, line: commandLines[action] };
}

// Bind the selected character to both its account and PA state account.
// A command receipt describes confirmation, never inferred game outcome.
export async function readPlayerGameplayCommands(sql, account, requestedCursor, limit = 24) {
  const accountId = Number(account?.accountId);
  const charId = Number(account?.characterId);
  if (!Number.isSafeInteger(accountId) || accountId <= 0 ||
      !Number.isSafeInteger(charId) || charId <= 0) return { cursor: null, events: [] };
  const cursor = parseCursor(requestedCursor);
  const boundedLimit = Math.max(1, Math.min(24, Math.trunc(Number(limit)) || 24));
  const after = cursor
    ? ` AND (c.confirmed_at > '${cursor.at}' OR ` +
      `(c.confirmed_at = '${cursor.at}' AND c.command_id > '${cursor.id}'))`
    : '';
  const output = await sql(
    `SELECT c.command_id,c.action,c.command_status,` +
      `DATE_FORMAT(c.confirmed_at,'%Y-%m-%d %H:%i:%s.%f') ` +
      `FROM persistent_agent_command c ` +
      `JOIN \`char\` ch ON ch.char_id=c.char_id AND ch.account_id=${accountId} ` +
      `JOIN persistent_agent_state s ON s.char_id=ch.char_id AND s.account_id=ch.account_id ` +
      `WHERE c.char_id=${charId} AND c.command_status='CONFIRMED' ` +
      `AND c.confirmed_at IS NOT NULL ` +
      `AND c.action IN (${commandActions.map((action) => `'${action}'`).join(',')})` +
      after +
      ` ORDER BY c.confirmed_at ${cursor ? 'ASC' : 'DESC'},` +
      `c.command_id ${cursor ? 'ASC' : 'DESC'} LIMIT ${boundedLimit};`,
  );
  const events = (output ? output.split(/\r?\n/) : [])
    .filter(Boolean).map(confirmedCommand).filter(Boolean);
  if (!cursor) events.reverse();
  const newest = events.at(-1);
  return {
    cursor: newest ? `${newest.at}|${newest.id}` : cursor ? `${cursor.at}|${cursor.id}` : null,
    events,
  };
}

export function playerGameplayLiveStatus(row, account, maxAgeMs = 15_000) {
  if (!row || Number(row.accountId) !== Number(account?.accountId) ||
      Number(row.charId) !== Number(account?.characterId) ||
      row.controlOwner !== 'SERVER_AGENT' ||
      row.ownershipState !== 'SERVER_AGENT' || !row.resident ||
      !Number.isFinite(Number(row.ageMs)) || Number(row.ageMs) < 0 ||
      Number(row.ageMs) > maxAgeMs || !row.updatedAt) return null;
  const line = row.runtimePhase === 'AUTO_FARM' && row.agentMode === 'AUTO_FARM'
    ? '目前正在掛機'
    : row.runtimePhase === 'IDLE' && row.agentMode === 'PERSISTENT_IDLE'
      ? '角色目前待命中'
      : null;
  return line ? {
    key: `${row.runtimePhase}|${row.agentMode}`,
    at: String(row.updatedAt),
    line,
  } : null;
}

// Pushed combat frames still project through these helpers. This module no longer
// reads persistent_agent_combat_event.
export { PLAYER_COMBAT_EVENT_TYPES, combatCursor, projectPlayerCombatEvent } from './dashboard/player-combat-event.mjs';

// G8L-211 W2 M1: the PL1-A diary projection below moved verbatim from dashboard.mjs. dashboard.mjs calls
// createPersistentLifeDiary once at boot to hand over the helpers it owns (SQL runner, item and map names).
let sql, escapeSql, localizedItemName, mapRoutingIndex, resolveMonsterDisplayName;
export function createPersistentLifeDiary(deps) {
  ({ sql, escapeSql, localizedItemName, mapRoutingIndex, resolveMonsterDisplayName } = deps);
  return { readPersistentLifeDiary, persistentLifeFactsFromHex };
}

// PL1-A factual diary projection. This is a read model over the authoritative
// Persistent Life tables; it does not create lifecycle facts or narrative text.
const persistentLifeEventTypes = new Set([
  'SESSION_STARTED',
  'SESSION_ENDED',
  'FARM_SESSION_STARTED',
  'FARM_SESSION_STOPPED',
  'MONSTER_KILL',
  'LOOT_ACQUIRED',
  'MAP_CHANGED',
  'NPC_INTERACTION',
  'PLAYER_DEATH',
]);
const persistentLifeEmptyCounts = () => ({
  total: 0,
  kills: 0,
  loot: 0,
  npcInteractions: 0,
  mapChanges: 0,
  deaths: 0,
});
const persistentLifeProjectionLimit = 120;
const persistentLifeHighlightLimit = 5;

function persistentLifeSchemaUnavailable(error) {
  return /persistent_life_(?:session|event).*(?:doesn't exist|does not exist)|Unknown table/i.test(
    String(error?.message ?? error),
  );
}

function persistentLifeMapLabel(mapId) {
  const id = String(mapId ?? '').trim();
  if (!id) return '';
  return String(mapRoutingIndex.maps?.[id]?.name ?? id);
}

function persistentLifeEventLabel(event) {
  const facts = event.facts ?? {};
  const map = persistentLifeMapLabel(event.map || facts.map);
  switch (event.eventType) {
    case 'SESSION_STARTED':
      return '角色開始活動';
    case 'SESSION_ENDED':
      return '角色結束活動';
    case 'FARM_SESSION_STARTED':
      return '開始自動狩獵';
    case 'FARM_SESSION_STOPPED':
      return '結束自動狩獵';
    case 'MONSTER_KILL': {
      const mobId = Number(facts.mobId);
      const name = Number.isSafeInteger(mobId) && mobId > 0
        ? resolveMonsterDisplayName({ mobId })
        : '';
      return name ? `擊敗${name}` : '擊敗怪物';
    }
    case 'LOOT_ACQUIRED': {
      const itemId = Number(facts.itemId);
      const name = Number.isSafeInteger(itemId) && itemId > 0
        ? localizedItemName(itemId, facts.itemName)
        : '取得物品';
      return `取得${name}`;
    }
    case 'MAP_CHANGED':
      return map ? `移動至${map}` : '地圖變更';
    case 'NPC_INTERACTION': {
      const npc = String(facts.npc ?? facts.npcName ?? '').trim();
      return npc ? `與${npc}互動` : 'NPC 互動';
    }
    case 'PLAYER_DEATH':
      return '角色死亡';
    default:
      return '';
  }
}

function persistentLifeFactsFromHex(hex) {
  const value = String(hex ?? '').trim();
  if (!value) return {};
  if (value.length > 8192) return {};
  return parseLifeEventFacts(Buffer.from(value, 'hex').toString('utf8'));
}

function persistentLifeEventOrder(left, right) {
  return left.sequence - right.sequence || left.eventId - right.eventId;
}

function projectPersistentLifeEvent(row, sessionId) {
  const event = {
    eventId: Number(row[0]),
    sequence: Number(row[1]),
    occurredAt: row[2] || null,
    eventType: row[3] || '',
    map: row[4] || null,
    facts: persistentLifeFactsFromHex(row[5]),
    importance: Number(row[6] ?? 0),
    source: row[7] || '',
    sessionId,
  };
  if (!persistentLifeEventTypes.has(event.eventType)) return null;
  const label = persistentLifeEventLabel(event);
  if (!label) return null;
  return {
    eventId: event.eventId,
    sequence: event.sequence,
    occurredAt: event.occurredAt,
    eventType: event.eventType,
    map: event.map,
    facts: event.facts,
    source: event.source,
    label,
    importance: event.importance,
  };
}

function persistentLifeEmptyProjection() {
  return {
    available: true,
    session: null,
    counts: persistentLifeEmptyCounts(),
    highlights: [],
    events: [],
  };
}

async function readPersistentLifeDiary(account, charId) {
  const accountId = Number(account.accountId);
  const id = Number(charId);
  try {
    const sessionOutput = await sql(
      `SELECT session_id,status,DATE_FORMAT(started_at,'%Y-%m-%d %H:%i:%s.%f'),` +
        `COALESCE(DATE_FORMAT(ended_at,'%Y-%m-%d %H:%i:%s.%f'),'') AS ended_at,` +
        `COALESCE(start_map,''),COALESCE(end_map,''),event_count,` +
        `IF(seen_at IS NULL,0,1),` +
        `DATE_FORMAT(seen_at,'%Y-%m-%d %H:%i:%s.%f') AS seen_at ` +
        `FROM persistent_life_session ` +
        `WHERE char_id=${id} AND account_id=${accountId} ` +
        `AND status IN ('ACTIVE','COMPLETED','INTERRUPTED') ` +
        `ORDER BY IF(status='ACTIVE',0,1),started_at DESC,session_id DESC LIMIT 1;`,
    );
    if (!sessionOutput) return persistentLifeEmptyProjection();
    const sessionRow = sessionOutput.split('\t');
    const sessionId = sessionRow[0];
    const eventOutput = await sql(
      `SELECT event_id,sequence,DATE_FORMAT(occurred_at,'%Y-%m-%d %H:%i:%s.%f'),` +
        `event_type,COALESCE(map,''),HEX(COALESCE(facts,'')),importance,source ` +
        `FROM persistent_life_event e JOIN persistent_life_session s ` +
        `ON s.session_id=e.session_id AND s.char_id=e.char_id ` +
        `WHERE e.session_id='${escapeSql(sessionId)}' AND e.char_id=${id} ` +
        `AND ((s.seen_at IS NULL AND e.occurred_at>=s.started_at) ` +
        `OR (s.seen_at IS NOT NULL AND e.occurred_at>s.seen_at)) ` +
        `ORDER BY sequence ASC,event_id ASC LIMIT ${persistentLifeProjectionLimit};`,
    );
    const seenSequences = new Set();
    const events = (eventOutput ? eventOutput.split(/\r?\n/) : [])
      .filter(Boolean)
      .map((line) => projectPersistentLifeEvent(line.split('\t'), sessionId))
      .filter((event) => {
        if (!event || seenSequences.has(event.sequence)) return false;
        seenSequences.add(event.sequence);
        return true;
      })
      .sort(persistentLifeEventOrder);
    const counts = events.reduce((result, event) => {
      result.total += 1;
      if (event.eventType === 'MONSTER_KILL') result.kills += 1;
      if (event.eventType === 'LOOT_ACQUIRED') result.loot += 1;
      if (event.eventType === 'NPC_INTERACTION') result.npcInteractions += 1;
      if (event.eventType === 'MAP_CHANGED') result.mapChanges += 1;
      if (event.eventType === 'PLAYER_DEATH') result.deaths += 1;
      return result;
    }, persistentLifeEmptyCounts());
    const highlights = events
      .slice()
      .sort((left, right) => right.importance - left.importance || persistentLifeEventOrder(left, right))
      .slice(0, persistentLifeHighlightLimit)
      .sort(persistentLifeEventOrder)
      .map(({ importance, ...event }) => event);
    // An ACTIVE session remains the current lifecycle owner, but an empty
    // acknowledgement window must not reopen an already-read Diary.
    if (events.length === 0 && sessionRow[1] === 'ACTIVE')
      return persistentLifeEmptyProjection();
    return {
      available: true,
      session: {
        sessionId,
        status: sessionRow[1],
        startedAt: sessionRow[2] || null,
        endedAt: sessionRow[3] || null,
        startMap: sessionRow[4] || null,
        endMap: sessionRow[5] || null,
        eventCount: Number(sessionRow[6] ?? 0),
        seen: events.length === 0 ? sessionRow[7] === '1' : false,
      },
      counts,
      highlights,
      events: events.map(({ importance, ...event }) => event),
    };
  } catch (error) {
    if (persistentLifeSchemaUnavailable(error))
      return { ...persistentLifeEmptyProjection(), available: false };
    throw error;
  }
}
