// G8L-108: new characters start just outside Prontera's South Gate and enter the existing
// authoritative Auto Farm there. The tile is the rAthena destination of the South Gate warp
// (npc/warps/cities/prontera.txt, loaded in Renewal through npc/re/scripts_main.conf).
// Proof lives in scripts/test-south-gate-spawn-source.mjs against the canonical Native files.
export const SOUTH_GATE_SPAWN = Object.freeze({map: 'prt_fild08', x: 170, y: 375});
export const SOUTH_GATE_FARM_MAP = SOUTH_GATE_SPAWN.map;
export const SOUTH_GATE_WARP_SOURCE = Object.freeze({file: 'npc/warps/cities/prontera.txt', name: 'prt001',
  from: {map: 'prontera', x: 156, y: 22}});
// G112: spawn remains South Gate; respawn and supply use World Tree Hub.
export const SOUTH_GATE_SAVE_POINT = Object.freeze({map: 'g8l_hub', x: 19, y: 16});
export const SOUTH_GATE_SAVE_SOURCE = Object.freeze({file: 'src/map/persistent_agent_service_hub.hpp'});
// Marks a character whose first entry should start Auto Farm exactly once (web_character_grants).
export const DIRECT_FARM_GRANT = 'g8l108_direct_autofarm';
export const DIRECT_FARM_DONE_GRANT = 'g8l108_direct_autofarm_done';
// G8L-260: item ID, amount, inventory.equip (2 = right hand, 16 = armor, 0 = backpack).
export const STARTER_ITEMS = Object.freeze([[1201, 1, 2], [2301, 1, 16], [501, 88, 0], [601, 8, 0], [602, 8, 0]]);

const sqlText = value => String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
// One SQL batch for a new character. No first-job target or onboarding state is written,
// so no novice quest, AUTO_QUEST or auto first-job path can select this character.
// statusPoints: rAthena Renewal start_status_points (48, db/re/statpoint.yml Level 1).
export function newCharacterSql({accountId, name, hair, hairColor, sex, now, statusPoints = 48, escape = sqlText}) {
  const aid = Number(accountId);
  if (!Number.isSafeInteger(aid) || aid <= 0) throw Error('ACCOUNT_INVALID');
  const safeSex = sex === 'F' ? 'F' : 'M', s = SOUTH_GATE_SPAWN, p = SOUTH_GATE_SAVE_POINT;
  const hairId = Math.max(1, Math.min(42, Number(hair) || 1)), color = Math.max(0, Math.min(8, Number(hairColor) || 0));
  const points = Math.max(0, Math.trunc(Number(statusPoints) || 0));
  const own = `FROM \`char\` WHERE account_id=${aid} AND char_num=0`;
  return [
    `UPDATE login SET sex='${safeSex}' WHERE account_id=${aid};`,
    `INSERT INTO \`char\` (account_id,char_num,name,class,base_level,job_level,str,agi,vit,\`int\`,dex,luk,max_hp,hp,max_sp,sp,status_point,skill_point,hair,hair_color,last_map,last_x,last_y,save_map,save_x,save_y,sex,zeny)`
      + ` VALUES (${aid},0,'${escape(name)}',0,1,1,1,1,1,1,1,1,40,40,11,11,${points},0,${hairId},${color},'${s.map}',${s.x},${s.y},'${p.map}',${p.x},${p.y},'${safeSex}',8888);`,
    ...STARTER_ITEMS.map(([item, amount, equip]) =>
      `INSERT INTO inventory (char_id,nameid,amount,equip,identify) SELECT char_id,${item},${amount},${equip},1 ${own};`),
    `INSERT IGNORE INTO web_character_grants (char_id,grant_key,granted_at) SELECT char_id,'renewal_novice_kafra_tickets',${Number(now)} ${own};`,
    `INSERT IGNORE INTO web_character_grants (char_id,grant_key,granted_at) SELECT char_id,'${DIRECT_FARM_GRANT}',${Number(now)} ${own};`,
  ];
}

// Direct Auto Farm means: once claim_agent has made SERVER_AGENT resident, the existing
// world-map farm activation (start_farm with canonical rules) runs on the spawn field once.
// The player may take over first; a different map or mode is never overridden.
export function directAutoFarmDecision(controller) {
  if (!controller?.available || controller.controller !== 'SERVER_AGENT' ||
      controller.ownershipState !== 'SERVER_AGENT' || controller.agentEnabled !== true) return 'WAIT_SERVER_AGENT';
  const live = controller.liveStatus;
  if (!live?.fresh || live.resident !== true || !live.map) return 'WAIT_RESIDENT';
  if (controller.agentMode === 'AUTO_FARM') return 'DONE_FARMING';
  if (controller.agentMode !== 'PERSISTENT_IDLE') return 'DONE_PLAYER_CONTROL';
  if (live.map !== SOUTH_GATE_FARM_MAP) return 'DONE_PLAYER_MOVED';
  return 'START';
}

// One bounded reconciliation pass. Effects are injected so the Dashboard keeps its canonical
// controller read, world-map farm activation and command ledger; this owns no second engine.
export function createDirectAutoFarm({listPending, readController, startFarm, markDone,
  now = () => Date.now(), retryMs = 5000, maxAttempts = 5, log = () => {}}) {
  const state = new Map(), running = new Set();
  return async function reconcile() {
    for (const {charId, accountId} of await listPending()) {
      const entry = state.get(charId) ?? {attempts: 0, nextAt: 0};
      if (running.has(charId) || entry.attempts >= maxAttempts || now() < entry.nextAt) continue;
      running.add(charId);
      try {
        const account = {accountId, characterId: charId};
        const controller = await readController(account);
        const decision = directAutoFarmDecision(controller);
        if (decision.startsWith('DONE')) { await markDone(account, decision); state.delete(charId); continue; }
        if (decision !== 'START') continue;
        try { await startFarm(account, controller); entry.nextAt = now() + retryMs; }
        catch (error) {
          // An activation already in flight is the same logical start; never count it as a failure.
          if (error?.message !== 'farm_relocation_in_progress') {
            entry.attempts += 1; log(charId, error?.message ?? String(error), entry.attempts);
          }
          entry.nextAt = now() + retryMs;
        }
        state.set(charId, entry);
      } finally { running.delete(charId); }
    }
  };
}

// rAthena map.cpp map_gat2cell: gat 0/2/3/4/6 walkable, 1 and 5 are not.
export const WALKABLE_GAT = Object.freeze(new Set([0, 2, 3, 4, 6]));

export function parseMapCache(bytes) {
  const maps = new Map();
  if (bytes.length < 8) return maps;
  const count = bytes.readUInt16LE(4);
  let offset = 8;
  for (let i = 0; i < count && offset + 20 <= bytes.length; i++) {
    const name = bytes.subarray(offset, offset + 12).toString('ascii').replace(/\0.*$/, '');
    const width = bytes.readInt16LE(offset + 12), height = bytes.readInt16LE(offset + 14);
    const length = bytes.readInt32LE(offset + 16), start = offset + 20, end = start + length;
    if (!name || width <= 0 || height <= 0 || length <= 0 || end > bytes.length) break;
    maps.set(name, {width, height, compressed: bytes.subarray(start, end)});
    offset = end;
  }
  return maps;
}

// rAthena script warp line: "<map>,<x>,<y>,<dir>\twarp\t<name>\t<spanx>,<spany>,<dest>,<dx>,<dy>"
export function parseWarps(text) {
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^([a-z0-9_@-]+),(\d+),(\d+),\d+\twarp2?\t([^\t]+)\t(\d+),(\d+),([a-z0-9_@-]+),(\d+),(\d+)/i.exec(line);
    if (m) out.push({map: m[1], x: +m[2], y: +m[3], name: m[4], spanX: +m[5], spanY: +m[6], dest: m[7], dx: +m[8], dy: +m[9]});
  }
  return out;
}
export const insideWarpTrigger = (w, x, y) => Math.abs(x - w.x) <= w.spanX && Math.abs(y - w.y) <= w.spanY;
