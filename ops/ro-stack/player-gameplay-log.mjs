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

// Native Combat Observation Outlet V1 projection, shared with the push LOG. Combat
// rows reach the Web only by push (W-COMBAT-0DB); nothing here reads the DB table.
export { PLAYER_COMBAT_EVENT_TYPES, combatCursor, decodePlayerCombatCursor, encodePlayerCombatCursor, projectPlayerCombatEvent } from './dashboard/player-combat-event.mjs';
