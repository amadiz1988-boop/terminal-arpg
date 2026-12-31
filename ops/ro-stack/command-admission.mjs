// G8L-211 W-HUNT-a (P-ASYNC-5 §3.3, audit 5-6): ONE admission function for command-table rows, the Web's clif_parse
// half: check the body -> the session capability cache (memory, M5) -> the map catalogue (memory, only a map that does not
// exist is refused) -> build the payload -> one INSERT (enqueue) -> 202 + the command view. Everything else (busy, supply,
// cooldown, level, Zeny, bag, already farming, next destination) is decided by Native and pushed as the command result / arv.
// No world decision, file write, wait for Native, Web fence or trip table. Town only copies the pushed revision. A resend is idempotent through the
// commandId + payload hash of the one INSERT. W-GATE adds rows here; it does not write a second admission (MASTER-PLAN :305).
import { SERVER_AGENT } from './session-capability-cache.mjs';

const MAP_ID = /^[a-z0-9_]{1,31}$/;
const COMMAND_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const INTENT_VERSION = 2;
// Hunt / v2 farm do not compare revision. Town DOES use it to replace a BLOCKED farm switch
// (Native persistent_agent.cpp:13663,14360-14368); only town copies the current pushed revision.
export const UNCOMPARED_REVISION = 0;
export const HUB_MAP = 'g8l_hub';

// The command-table rows this function admits, and the Native action each one becomes.
export const ADMITTED_ROWS = Object.freeze({ 'farm.start': 'hunt', 'hunt.target': 'world_map_teleport', 'travel.town': 'world_map_teleport',
  'stat.allocate': 'allocate_stat_point', 'skill.allocate': 'allocate_skill_point' });

// Only intent shape; points, caps and the skill tree belong to rAthena.
export function allocationPayload(action, body) {
  if (action === 'allocate_stat_point') {
    const stat = String(body?.stat ?? '').toLowerCase();
    if (!['str', 'agi', 'vit', 'int', 'dex', 'luk'].includes(stat)) return null;
    if (body?.amount === undefined) return { stat };
    return Number.isSafeInteger(body.amount) && body.amount >= 1 && body.amount <= 100 ? { stat, amount: body.amount } : null;
  }
  if (action === 'allocate_skill_point') {
    const skillId = Number(body?.skillId);
    return Number.isSafeInteger(skillId) && skillId > 0 && skillId <= 65535 ? { skillId } : null;
  }
  return null;
}

// deps:
//   capabilities.read(account) -> {controller, resident, rolloutAllowed, rolloutReason} | null   (session-capability-cache.mjs)
//   mapRow(kind, mapId) -> {landing?:{x,y}, townTeleportAvailable?} | null                        (memory map catalogue)
//   farmProfile(account) -> object   the player's farm settings without a map (player config, 0 SQL)
//   currentRevision(account) -> integer | null   town only; copy the healthy accepted mirror's rev, never wait/read SQL
//   weatherView(eventId, mapId) -> {x,y} | null   the standing place of a weather event that is on now (town only, memory)
//   storyTarget(account, kind) -> {map,x,y,here} | null   手札的蝴蝶翅膀：剛剛說出名字、也拿到翅膀的那一位在哪，伺服器自己算（town only）
//   enqueue(account, charId, {action, commandId, expectedRevision}, payload) -> command view   (the one INSERT)
//   refuse(status, code, mark) -> Error   nothing was written; mark 'invalid' = the body alone (a resend may trust it), 'refused' = memory state
export function createCommandAdmission({ capabilities, mapRow, farmProfile, currentRevision, enqueue, refuse, weatherView = () => null, storyTarget = async () => null,
  allocateStat, allocateSkill }) {
  const allocationRows = {
    'stat.allocate': { status: 400, message: '無效的能力值', field: 'stat', enqueue: allocateStat },
    'skill.allocate': { status: 400, message: '無效的技能', field: 'skillId', enqueue: allocateSkill },
  };
  const commandIdOf = (body) => {
    const commandId = body?.commandId ?? null, requestId = body?.requestId ?? null;
    if (commandId !== null && requestId !== null && String(commandId).toLowerCase() !== String(requestId).toLowerCase())
      throw refuse(409, 'idempotency_conflict', 'invalid');
    const id = String(commandId ?? requestId ?? '').toLowerCase();
    if (!COMMAND_ID.test(id)) throw refuse(422, 'invalid_command_id', 'invalid');
    return id;
  };
  const mapOf = (body) => {
    const mapId = String(body?.mapId ?? '').trim();
    if (!MAP_ID.test(mapId)) throw refuse(422, 'invalid_destination', 'invalid');
    return mapId;
  };
  async function admitCommandRow(row, account, body) {
    const action = ADMITTED_ROWS[row?.id];
    if (!action) throw refuse(404, 'command_not_registered', 'invalid');
    // These rows retain their handler's mirror routing and queue's identity/UUID contract.
    // C2: neither rollout nor resident is an allocation policy. Do not apply the hunt template.
    const allocation = allocationRows[row.id];
    if (allocation) {
      const payload = allocationPayload(action, body);
      if (!payload) throw refuse(allocation.status, allocation.message, 'invalid');
      return allocation.enqueue(account, payload[allocation.field], body);
    }
    const charId = Number(account?.characterId);
    if (!Number.isSafeInteger(charId) || charId <= 0) throw refuse(409, 'CHARACTER_REQUIRED', 'refused');
    // Body first: a malformed press costs nothing, not even a cache look.
    const commandId = commandIdOf(body);
    const storyGo = row.id === 'travel.town' && body?.storyGo !== undefined ? body.storyGo : null;
    if (storyGo !== null) { // 網頁只說「我要飛」（主線／支線）；座標、人物編號、地圖都不收，送了就拒絕
      const extra = ['mapId', 'x', 'y', 'npc', 'spot', 'cast', 'weatherEvent', 'view', 'preservePendingTeleport'].filter(k => body[k] !== undefined);
      if ((storyGo !== 'main' && storyGo !== 'side') || extra.length) throw refuse(422, 'invalid_destination', 'invalid');
    }
    const mapId = row.id === 'farm.start' || storyGo ? null : mapOf(body);
    const preserveTrip = row.id === 'travel.town' && body?.preservePendingTeleport === true;
    if (preserveTrip && mapId !== HUB_MAP) throw refuse(409, 'WORLD_MAP_DESTINATION_UNAVAILABLE', 'invalid');
    const capability = capabilities.read(account);
    if (!capability) throw refuse(503, 'PLAYER_STATE_UNAVAILABLE', 'refused');
    if (capability.controller !== SERVER_AGENT) throw refuse(409, 'SERVER_AGENT_REQUIRED', 'refused');
    if (!capability.rolloutAllowed) throw refuse(403, capability.rolloutReason ?? 'rollout_disabled', 'refused');
    let payload;
    if (row.id === 'farm.start') payload = { intentVersion: INTENT_VERSION, farmProfile: await farmProfile(account) };
    else if (row.id === 'hunt.target') {
      if (!mapRow('farm', mapId)) throw refuse(409, 'WORLD_MAP_DESTINATION_UNAVAILABLE', 'refused');
      payload = { targetMap: mapId, kind: 'farm', anchorX: 0, anchorY: 0, intentVersion: INTENT_VERSION,
        farmProfile: await farmProfile(account) };
    } else if (storyGo) {
      const target = await storyTarget(account, storyGo);
      if (!target) throw refuse(409, 'STORY_GO_NONE', 'refused'); // 沒走完三步、換了下一位、還沒開放、人不在場
      payload = { targetMap: target.map, kind: 'town', anchorX: target.x, anchorY: target.y, intentVersion: INTENT_VERSION, ...(target.here && { storyGo: true }) }; // storyGo：同一張圖也飛（Native 要認得才會開）
    } else {
      const town = mapRow(body?.view === true ? 'view' : 'town', mapId); // 觀賞區要明說：prt_fild05 同時是城鎮目的地
      if (!town || town.townTeleportAvailable === false) throw refuse(409, 'WORLD_MAP_DESTINATION_UNAVAILABLE', 'refused');
      const view = body?.weatherEvent === undefined ? null : weatherView(String(body.weatherEvent), mapId);
      if (view === null && body?.weatherEvent !== undefined) throw refuse(409, 'WEATHER_EVENT_OVER', 'refused');
      // 沒有 MF_TOWN 的城鎮（夢羅克、莫斯科等）Native 只接受卡普拉存點當落點，觀賞點不是存點會回 TOWN_DESTINATION_REQUIRED（2026-12-31 夢羅克血月）；這種城鎮退回存點落點，事件照樣飛得到。觀賞區（view: true）是伺服器自己的複製圖，照觀賞點落
      const anchorOk = !view || body?.view === true || town.townFlag !== false || town.saveDestinations?.some(p => p.x === view.x && p.y === view.y);
      const landing = anchorOk ? view ?? town.landing : town.landing;
      payload = { targetMap: town.targetMap ?? mapId, kind: 'town', anchorX: Number(landing?.x ?? 0), anchorY: Number(landing?.y ?? 0),
        intentVersion: INTENT_VERSION, ...(preserveTrip ? { preserveTrip: true } : {}) };
    }
    const expectedRevision = row.id === 'travel.town' ? currentRevision(account) : UNCOMPARED_REVISION;
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)
      throw refuse(503, 'PLAYER_STATE_UNAVAILABLE', 'refused');
    const command = await enqueue(account, charId, { action, commandId, expectedRevision }, payload);
    return { executor: SERVER_AGENT, command };
  }
  return { admitCommandRow };
}

// The farm profile Native expects (P-ASYNC-5 §2.2): survival and death recovery,
// with skill from the player's own combat profile, without the map.
export const HUNT_FARM_BASE = Object.freeze({ skillEnabled: undefined, skillId: 0, survivalEnabled: true,
  deathRecoveryEnabled: true });
export function withoutMap(rules) {
  const { targetMap: _map, ...profile } = rules ?? {};
  return profile;
}
