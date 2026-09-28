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

// Player-facing facts only. Target acquisition, attack intent and retry events
// remain in the diagnostic ledger and never become inferred combat outcomes.
export const PLAYER_COMBAT_EVENT_TYPES = Object.freeze([
  'MONSTER_HIT', 'MONSTER_KILL', 'LOOT_ACQUIRED', 'PLAYER_DEATH',
  'MAP_CHANGED', 'FLY_WING_RELOCATED', 'NPC_INTERACTION',
  'SESSION_STARTED', 'SESSION_ENDED',
]);

export function projectPlayerCombatEvent(event, lineForEvent) {
  if (!Number.isSafeInteger(event?.eventId) || event.eventId <= 0 ||
      !timestampPattern.test(event.at ?? '') ||
      !PLAYER_COMBAT_EVENT_TYPES.includes(event.eventType)) return null;
  const facts = event.facts;
  if (!facts || typeof facts !== 'object' || Array.isArray(facts)) return null;
  const positive = value => Number.isSafeInteger(value) && value > 0;
  if (event.eventType.startsWith('MONSTER_') && !positive(facts.mobId)) return null;
  if (event.eventType === 'MONSTER_HIT') {
    if (!positive(facts.damage)) return null;
    if ('hpBefore' in facts || 'hpAfter' in facts) {
      if (!positive(facts.hpBefore) || !Number.isSafeInteger(facts.hpAfter) ||
          facts.hpAfter < 0 || facts.hpBefore - facts.hpAfter !== facts.damage) return null;
    }
  }
  if (event.eventType === 'LOOT_ACQUIRED' &&
      (!positive(facts.itemId) || !positive(facts.amount))) return null;
  const line = event.eventType === 'PLAYER_DEATH' ? 'You have died' : lineForEvent(event);
  return typeof line === 'string' && line ? {
    id: `native:${event.eventId}`, eventId: event.eventId,
    eventType: event.eventType, at: event.at, line,
  } : null;
}

// Initial history is bounded; incremental pages are oldest-unseen first so a
// burst cannot drop facts. The cursor advances over rejected/malformed rows too.
export async function readPlayerCombatEvents(sql, account, requestedEventId, limit, lineForEvent) {
  const accountId = Number(account?.accountId), charId = Number(account?.characterId);
  const hasCursor = Number.isSafeInteger(requestedEventId) && requestedEventId >= 0;
  const empty = { available: false, events: [], lines: [], cursor: 0, reset: true };
  if (!Number.isSafeInteger(accountId) || accountId <= 0 ||
      !Number.isSafeInteger(charId) || charId <= 0) return empty;
  const boundedLimit = Math.max(1, Math.min(100, Math.trunc(Number(limit)) || 100));
  const types = PLAYER_COMBAT_EVENT_TYPES.map(type => `'${type}'`).join(',');
  const after = hasCursor ? ` AND e.event_id > ${requestedEventId}` : '';
  const output = await sql(
    'SELECT e.event_id,e.event_type,e.map,e.facts,' +
    "DATE_FORMAT(e.occurred_at,'%Y-%m-%d %H:%i:%s.%f') " +
    'FROM persistent_life_event e ' +
    'JOIN `char` ch ON ch.char_id=e.char_id AND ch.account_id=' + accountId + ' ' +
    'JOIN persistent_agent_state s ON s.char_id=ch.char_id AND s.account_id=ch.account_id ' +
    `WHERE e.char_id=${charId} AND e.event_type IN (${types})${after} ` +
    `ORDER BY e.event_id ${hasCursor ? 'ASC' : 'DESC'} LIMIT ${boundedLimit};`,
  );
  const rows = (output ? output.split(/\r?\n/) : []).filter(Boolean).map(line => {
    const [id, eventType, map, rawFacts, at] = line.split('\t');
    let facts = null;
    try { facts = JSON.parse(rawFacts); } catch {}
    return { eventId: Number(id), eventType, map: map === 'NULL' ? '' : map, facts, at };
  }).filter(event => Number.isSafeInteger(event.eventId) && event.eventId > 0)
    .sort((a, b) => a.eventId - b.eventId);
  const cursor = rows.reduce((maximum, event) => Math.max(maximum, event.eventId),
    hasCursor ? requestedEventId : 0);
  const events = rows.filter(event => !hasCursor || event.eventId > requestedEventId)
    .map(event => projectPlayerCombatEvent(event, lineForEvent)).filter(Boolean);
  return { available: true, events, lines: events.map(event => event.line), cursor, reset: !hasCursor };
}
