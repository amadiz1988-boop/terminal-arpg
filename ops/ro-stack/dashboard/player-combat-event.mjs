// Shared pure projection. Pushed frames may carry aid=0 and no test-account flag.
const commandIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const PLAYER_COMBAT_EVENT_TYPES = Object.freeze(['COMBAT_HIT','MONSTER_KILL','LOOT_ACQUIRED','MONSTER_ZENY','ATTACK_ACT']);
const uint64Max = 18446744073709551615n;
export function combatCursor(value) {
  // Accept legacy safe integers at the function boundary; never round a BIGINT.
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) value=String(value);
  return typeof value === 'string' && /^(0|[1-9][0-9]{0,19})$/.test(value) && BigInt(value)<=uint64Max ? value : null;
}
const positive = value => Number.isSafeInteger(value) && value > 0;
const nonnegative = value => Number.isSafeInteger(value) && value >= 0;
const sources = {COMBAT_HIT:'rathena.status.damage',MONSTER_KILL:'rathena.mob.dead',LOOT_ACQUIRED:'rathena.inventory.pickup',MONSTER_ZENY:'rathena.mob.drop'};
// ATTACK_ACT (odin-audio DESIGN 4.1) is the ZC_NOTIFY_ACT / ZC_NOTIFY_SKILL packet as Native sends it from
// clif_damage / clif_skill_damage: ids, bl kinds, mob classes, speeds, damages, div, type, skill.
const attackSources = {'rathena.clif.damage':false,'rathena.clif.skill_damage':true};
const blKinds = new Set(['pc','mob','hom','merc','elem','pet','npc']);
const ATTACK_KEYS = ['s','t','sk','tk','sc','tc','amo','dmo','dmg','dmg2','div','ty','skl','lv'];
function validAttackFacts(facts) {
  if (!facts || typeof facts!=='object' || Array.isArray(facts)) return null;
  const f=facts;
  if (!positive(f.s) || !positive(f.t) || !blKinds.has(f.sk) || !blKinds.has(f.tk) ||
      !nonnegative(f.sc) || !nonnegative(f.tc) || (f.sk==='mob')!==(f.sc>0) || (f.tk==='mob')!==(f.tc>0) ||
      !nonnegative(f.amo) || !nonnegative(f.dmo) || !nonnegative(f.dmg) || !nonnegative(f.dmg2) ||
      !positive(f.div) || !Number.isSafeInteger(f.ty) || f.ty<0 || f.ty>13 || !nonnegative(f.skl) || !Number.isSafeInteger(f.lv)) return null;
  return Object.freeze(Object.fromEntries(ATTACK_KEYS.map(k=>[k,f[k]])));
}
// The clean facts of a pushed ATTACK_ACT whose source matches its packet (skill or not), else null.
export function attackActFacts(event) {
  const facts=event?.eventType==='ATTACK_ACT' ? validAttackFacts(event.facts) : null;
  return facts && attackSources[event.source]===(facts.skl>0) ? facts : null;
}
export function projectPlayerCombatEvent(event, lineForEvent, { pushed = false } = {}) {
  if (!event || typeof event.cursor!=='string' || typeof event.producerSequence!=='string' ||
      typeof event.executionEpoch!=='string' || combatCursor(event.cursor)===null || event.cursor==='0' ||
      !commandIdPattern.test(event.runtimeInstanceId ?? '') ||
      combatCursor(event.producerSequence)===null || event.producerSequence==='0' ||
      combatCursor(event.executionEpoch)===null ||
      event.eventId!==`${event.runtimeInstanceId}:${event.producerSequence}` ||
      !(pushed ? nonnegative(event.accountId) : positive(event.accountId)) || !positive(event.charId) || (!pushed && typeof event.isTest!=='boolean') ||
      !PLAYER_COMBAT_EVENT_TYPES.includes(event.eventType) ||
      (event.eventType==='ATTACK_ACT' ? attackSources[event.source]!==(event.facts?.skl>0) : sources[event.eventType]!==event.source) ||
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
  } else if (event.eventType==='ATTACK_ACT') {
    if (!validAttackFacts(facts)) return null;
    keys=ATTACK_KEYS;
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
