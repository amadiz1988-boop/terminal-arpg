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
      `c.command_id ${cursor ? 'ASC' : 'DESC'} LIMIT ${cursor ? boundedLimit : 1};`,
  );
  const events = (output ? output.split(/\r?\n/) : [])
    .filter(Boolean).map(confirmedCommand).filter(Boolean);
  const newest = events.at(-1);
  return {
    // An empty ledger still needs a baseline so its first future receipt is
    // delivered as a delta. This floor is scoped to the selected character.
    cursor: newest ? `${newest.at}|${newest.id}` : cursor ? `${cursor.at}|${cursor.id}`
      : '1970-01-01 00:00:00.000000|00000000-0000-0000-0000-000000000000',
    events: cursor ? events : [],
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

// Native Combat Observation Outlet V1. Life enrollment and diary rows are never
// read here. Fixed schema: combat-outlet-native-contract.json (G8L-25).
export const PLAYER_COMBAT_EVENT_TYPES = Object.freeze(['COMBAT_HIT','MONSTER_KILL','LOOT_ACQUIRED','MONSTER_ZENY']);
const uint64Max = 18446744073709551615n;
export function combatCursor(value) {
  // Accept legacy safe integers at the function boundary; never round a BIGINT.
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) value=String(value);
  return typeof value === 'string' && /^(0|[1-9][0-9]{0,19})$/.test(value) && BigInt(value)<=uint64Max ? value : null;
}
// HTTP cursor namespace fences old Life IDs and future schema versions.
export function decodePlayerCombatCursor(value) {
  return typeof value==='string' && value.startsWith('combat:v1:') ? combatCursor(value.slice(10)) : null;
}
export function encodePlayerCombatCursor(value) {
  const cursor=combatCursor(value);
  if(cursor===null)throw new TypeError('INVALID_COMBAT_CURSOR');
  return `combat:v1:${cursor}`;
}
const positive = value => Number.isSafeInteger(value) && value > 0;
const nonnegative = value => Number.isSafeInteger(value) && value >= 0;
const sources = {COMBAT_HIT:'rathena.status.damage',MONSTER_KILL:'rathena.mob.dead',LOOT_ACQUIRED:'rathena.inventory.pickup',MONSTER_ZENY:'rathena.mob.drop'};
export function projectPlayerCombatEvent(event, lineForEvent) {
  if (!event || typeof event.cursor!=='string' || typeof event.producerSequence!=='string' ||
      typeof event.executionEpoch!=='string' || combatCursor(event.cursor)===null || event.cursor==='0' ||
      !commandIdPattern.test(event.runtimeInstanceId ?? '') ||
      combatCursor(event.producerSequence)===null || event.producerSequence==='0' ||
      combatCursor(event.executionEpoch)===null ||
      event.eventId!==`${event.runtimeInstanceId}:${event.producerSequence}` ||
      !positive(event.accountId) || !positive(event.charId) || typeof event.isTest!=='boolean' ||
      !PLAYER_COMBAT_EVENT_TYPES.includes(event.eventType) || sources[event.eventType]!==event.source ||
      !/^[a-zA-Z0-9_@-]{1,31}$/.test(event.map ?? '') ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(event.occurredAt ?? '')) return null;
  const date=new Date(event.occurredAt);
  if (!Number.isFinite(date.getTime()) || date.toISOString()!==event.occurredAt) return null;
  const facts=event.facts;
  if (!facts || typeof facts!=='object' || Array.isArray(facts)) return null;
  let keys;
  if (event.eventType==='COMBAT_HIT') {
    if (!positive(facts.mobId) || !positive(facts.entityId) || !positive(facts.sourceEntityId) ||
        !positive(facts.damage) || !positive(facts.hpBefore) || !nonnegative(facts.hpAfter) ||
        facts.hpBefore-facts.hpAfter!==facts.damage || !nonnegative(facts.skillId) ||
        facts.attribution!=='RATHENA_SOURCE_MASTER' || facts.evidenceKind!=='STATUS_DAMAGE_APPLIED') return null;
    keys=['mobId','entityId','sourceEntityId','damage','hpBefore','hpAfter','skillId','attribution','evidenceKind'];
  } else if (event.eventType==='MONSTER_KILL') {
    if (!positive(facts.mobId) || !positive(facts.entityId) ||
        facts.attribution!=='RATHENA_FINAL_KILL_CREDIT' || facts.evidenceKind!=='MOB_DEAD_FINAL') return null;
    keys=['mobId','entityId','attribution','evidenceKind'];
  } else if (event.eventType==='MONSTER_ZENY') {
    if (!positive(facts.mobId) || !positive(facts.entityId) || !positive(facts.amount) ||
        facts.attribution!=='SINGLE_DROP_OWNER_DIRECT_CREDIT_V1' || facts.evidenceKind!=='MOB_DROP_ZENY_CREDITED') return null;
    keys=['mobId','entityId','amount','attribution','evidenceKind'];
  } else {
    if (!positive(facts.itemId) || !positive(facts.amount) || !nonnegative(facts.floorId) ||
        facts.evidenceKind!=='PA_PICKUP_INVENTORY_CONFIRMED') return null;
    keys=['itemId','amount','floorId','evidenceKind'];
  }
  const cleanFacts=Object.fromEntries(keys.map(k=>[k,facts[k]]));
  // The frozen text formatter understands MONSTER_HIT; this is a display adapter
  // only. Wire metadata retains Native's COMBAT_HIT and exact attribution.
  const line=lineForEvent({...event,facts:cleanFacts,eventType:event.eventType==='COMBAT_HIT'?'MONSTER_HIT':event.eventType});
  return typeof line==='string' && line ? {
    id:`combat:${event.eventId}`,eventId:event.eventId,cursor:event.cursor,
    accountId:event.accountId,charId:event.charId,runtimeInstanceId:event.runtimeInstanceId,
    producerSequence:event.producerSequence,executionEpoch:event.executionEpoch,
    eventType:event.eventType,occurredAt:event.occurredAt,
    at:event.occurredAt.replace('T',' ').replace('Z','000'),
    map:event.map,source:event.source,isTest:event.isTest,facts:cleanFacts,line,
  } : null;
}

export async function readPlayerCombatEvents(sql, account, requestedCursor, limit, lineForEvent) {
  const accountId=Number(account?.accountId),charId=Number(account?.characterId);
  const previous=combatCursor(requestedCursor),hasCursor=previous!==null;
  const empty={available:false,events:[],lines:[],cursor:previous ?? '0',reset:!hasCursor};
  if (!positive(accountId) || !positive(charId) || accountId>4294967295 || charId>4294967295) return empty;
  // Ownership is checked BEFORE touching the outlet, and rechecked in the data
  // query to fence a transfer between these two read-only statements.
  const owner=await sql(`SELECT ch.char_id FROM \`char\` ch JOIN persistent_agent_state s ON s.char_id=ch.char_id AND s.account_id=ch.account_id WHERE ch.char_id=${charId} AND ch.account_id=${accountId} LIMIT 1;`);
  if (String(owner ?? '').trim()!==String(charId)) return empty;
  const boundedLimit=Math.max(1,Math.min(200,Math.trunc(Number(limit))||100));
  const output=await sql(
    'SELECT e.cursor,e.event_id,e.account_id,e.char_id,e.runtime_instance_id,e.producer_sequence,e.execution_epoch,'+
    "DATE_FORMAT(e.occurred_at,'%Y-%m-%d %H:%i:%s.%f'),e.event_type,e.map,e.source,e.is_test,HEX(e.facts) "+
    'FROM (SELECT c.* FROM persistent_agent_combat_event c '+
    `JOIN \`char\` ch ON ch.char_id=c.char_id AND ch.account_id=${accountId} `+
    'JOIN persistent_agent_state s ON s.char_id=ch.char_id AND s.account_id=ch.account_id '+
    `WHERE c.account_id=${accountId} AND c.char_id=${charId} ORDER BY c.cursor DESC LIMIT 5000) e `+
    'WHERE e.occurred_at >= UTC_TIMESTAMP(3) - INTERVAL 2 HOUR AND e.occurred_at <= UTC_TIMESTAMP(3) '+
    `AND e.cursor > ${previous ?? '0'} ORDER BY e.cursor DESC LIMIT ${boundedLimit + (hasCursor ? 1 : 0)};`);
  const rows=(output?output.split(/\r?\n/):[]).filter(Boolean).map(line=>{
    const fields=line.split('\t');
    if(fields.length!==13)return null;
    const [cursor,eventId,aid,cid,runtimeInstanceId,producerSequence,executionEpoch,at,eventType,map,source,test,factsHex]=fields;
    // Malformed cursors or foreign rows must not advance this character's cursor.
    if(combatCursor(cursor)===null || cursor==='0' || Number(aid)!==accountId || Number(cid)!==charId)return null;
    let facts=null;
    try{if(/^(?:[0-9a-f]{2})+$/i.test(factsHex))facts=JSON.parse(Buffer.from(factsHex,'hex').toString('utf8'));}catch{}
    const occurredAt=timestampPattern.test(at)&&at.endsWith('000')?at.slice(0,23).replace(' ','T')+'Z':null;
    return {cursor,eventId,accountId,charId,runtimeInstanceId,producerSequence,executionEpoch,occurredAt,eventType,map,source,isTest:test==='0'?false:test==='1'?true:null,facts};
  }).filter(Boolean).sort((a,b)=>BigInt(a.cursor)<BigInt(b.cursor)?-1:BigInt(a.cursor)>BigInt(b.cursor)?1:0);
  // Keep a bounded latest tail, including after a long absence. One extra row
  // detects catch-up so historical hits never replay as live effects.
  const reset = !hasCursor || rows.length > boundedLimit;
  let cursor=previous ?? '0';const events=[],seen=new Set();
  for(const row of rows.slice(-boundedLimit)){
    if(BigInt(row.cursor)<=BigInt(cursor))continue;
    cursor=row.cursor;
    const event=projectPlayerCombatEvent(row,lineForEvent);
    if(event&&!seen.has(event.eventId)){seen.add(event.eventId);events.push(event);}
  }
  return {available:true,events,lines:events.map(e=>e.line),cursor,reset};
}
