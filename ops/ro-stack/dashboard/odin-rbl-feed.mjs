// G8L-211 07 (plan B packet feed): one sight event -> the packet object Legacy's PacketStructure would have parsed -> the handler Legacy itself
// registered through Network.hookPacket (odin-rbl-env/NetworkManager.js `hooks`, EntityEngine at MapEngine/Entity.js:2983-3065). One call per
// event, in the lane's order (rift-core listen): nothing is coalesced, so two packets of a frame are two calls, as ReplaySocket / NetworkManager
// hand each packet over on arrival. No binary encoding: Legacy's handlers read only the parsed fields.
// The registry and the packet names are given (hooks, PACKET): this module never imports the browser-only vendor tree (test-g211-rbl-vendor).
// Field names: Legacy 00018f7 Network/PacketStructure.js (PACKETVER 20211103, LESSONS 11/11 #614): MOVEENTRY11 :12749, STANDENTRY11 :12836,
// NOTIFY_VANISH :4817, NOTIFY_ACT3 :10924. Values: docs/g211/sight-contract.md §6.2.
// Rows still missing a translation are counted (PENDING), not turned into snapshots.

// Legacy Renderer/Entity/Entity.js:110,115-120 (rAthena clif_bl_type: an NPC is NPC_TYPE 6; G8L-211 M1: pet 7, homunculus 8, mercenary 9, elemental 10).
const TYPE = Object.freeze({ pc: 0, mob: 5, npc: 6, pet: 7, hom: 8, mer: 9, elem: 10 });
// G8L-211 M1: ZC_PET_ACT data (Legacy Pet.js:284-307 onPetAction): below 5000 an emotion (data / 10), from 5000 a talk id. The talk is a
// chat bubble (M3), so only an emotion reaches Legacy's handler.
const PET_TALK = 5000;
// G8L-211 H4: an NPC's size (Native in.sz, nd->size) reaches the original client right after its entry as EF_BABYBODY2 / EF_GIANTBODY2
// (rAthena clif_getareachar_unit / clif_spawn, SZ_MEDIUM 1 / SZ_BIG 2); Legacy's EffectTable 421 / 423 set the entity's xSize / ySize.
const SIZE_EFFECT = Object.freeze({ 1: 421, 2: 423 });
const NEW_ENTRY = 'NOTIFY_NEWENTRY11';

// sight-contract §6.2 look[12] -> the ZC_SPRITE_CHANGE2 type (rAthena look_type, Legacy onEntityViewChange Entity.js:1270-1409); weapon (2) and
// shield (3) travel together as type 2, value + value2. Sex (10) is the entry's (Legacy has no view change for it).
const LOOK_TYPE = Object.freeze({ 0: 0, 1: 1, 4: 3, 5: 4, 6: 5, 7: 6, 8: 7, 9: 12, 11: 13 });
// clif_sight.inc hands the whole tuple each time (not which field changed); Legacy's handler takes one field per packet, so only a field that
// differs from what this feed last gave that entity is sent (a weapon change also refreshes its aura / followers, Entity.js:1355-1363).
function lookPackets(id, tuple, looks) {
  const old = looks.get(id);
  looks.set(id, [...tuple]);
  const out = [];
  for (const [i, type] of Object.entries(LOOK_TYPE)) if (tuple[i] !== old[i]) out.push(['SPRITE_CHANGE2', { GID: id, type, value: tuple[i] }]);
  if (tuple[2] !== old[2] || tuple[3] !== old[3]) out.push(['SPRITE_CHANGE2', { GID: id, type: 2, value: tuple[2], value2: tuple[3] }]);
  return out;
}

// The appearance fields of a parsed STANDENTRY11 / MOVEENTRY11, also used when the stage builds Session.Entity.
export function entryLook([job, head, weapon, shield, accessory, accessory2, accessory3, headpalette, bodypalette, robe, sex]) {
  return { job, sex, head, weapon, shield, accessory, accessory2, accessory3, headpalette, bodypalette, robe };
}

export const ROUTES = Object.freeze({
  // 0x9fd MOVEENTRY11 when the entity is walking (in.w), 0x9ff STANDENTRY11 otherwise (onEntitySpam -> Entity.set).
  in(event, ctx) {
    const pkt = { objecttype: TYPE[event.kd], GID: event.id, AID: event.id, speed: event.spd, effectState: event.opt, job: event.cls, clevel: event.lv };
    if (event.hp !== undefined) pkt.hp = event.hp;
    if (event.mhp !== undefined) pkt.maxhp = event.mhp;
    if (event.nm !== undefined) pkt.name = event.nm;
    // The guild (Native in.gu / gev = the entry packet's GUID / GEmblemVer, clif_sight.inc entry): Entity.set keeps both, and the entry handler asks
    // for the emblem by them (Engine/MapEngine/Entity.js:275-282). No guild, no field: Legacy draws no emblem for GUID 0.
    if (Number.isSafeInteger(event.gu) && event.gu > 0) Object.assign(pkt, { GUID: event.gu, GEmblemVer: Number.isSafeInteger(event.gev) ? event.gev : 0 });
    if (event.w) {
      pkt.moveStartTime = event.w.t0;
      pkt.MoveData = [event.x, event.y, event.w.tx, event.w.ty];
      return sized(withLook(['NOTIFY_MOVEENTRY11', pkt]));
    }
    pkt.PosDir = [event.x, event.y, event.dir];
    pkt.state = event.st;
    // A spawn (clif_spawn, 0x9fe NEWENTRY11: Native's `src: 'spawn'`) is the packet Legacy answers with the entry effect (onEntitySpam, Entity.js:225-236,
    // `instanceof NOTIFY_NEWENTRY*`); an entity that was already there (0x9ff STANDENTRY11) gets none.
    return sized(withLook([event.src === 'spawn' ? NEW_ENTRY : 'NOTIFY_STANDENTRY11', pkt]));
    // An entry that carries its look (spawn) dresses the entity as Legacy's entry packets do (Entity.set reads sex, head, weapon, shield, accessories,
    // palettes, robe); the body, which set() has no key for, follows as a view change.
    function withLook(entry) {
      const look = event.look;
      if (!look || !ctx?.looks) return entry;
      Object.assign(entry[1], entryLook(look));
      ctx.looks.set(event.id, [...look.slice(0, 11), 0]);
      return [entry, ...lookPackets(event.id, look, ctx.looks)];
    }
    // The size effect follows the entry (and its look), as the original sends it after the unit (an NPC only: sight's in.sz).
    function sized(out) {
      if (event.kd !== 'npc' || !Object.hasOwn(SIZE_EFFECT, event.sz)) return out;
      return [...(Array.isArray(out[0]) ? out : [out]), ['NOTIFY_EFFECT2', { AID: event.id, effectID: SIZE_EFFECT[event.sz] }]];
    }
  },
  // clif_sight.inc emits mv for an already visible entity, or the viewer's own walk ACK.
  mv(event, { selfId, hasEntity }) {
    const motion = { moveStartTime: event.t0, MoveData: [event.fx, event.fy, event.tx, event.ty] };
    if (event.id === selfId()) return ['NOTIFY_PLAYERMOVE', motion];
    if (!hasEntity(event.id)) return null; // unlike the full 0x9fd packet, mv does not carry an entity entry
    const pkt = { GID: event.id };
    if (Number.isSafeInteger(event.spd) && event.spd > 0) pkt.speed = event.spd;
    return ['NOTIFY_MOVE', { ...pkt, ...motion }];
  },
  stop: event => ['STOPMOVE', { AID: event.id, xPos: event.x, yPos: event.y }],
  // 0x1ff ZC_HIGHJUMP (onEntityJump, Entity.js:455-468): clif_slide, the instant relocation of a knockback / backslide (clif_blown sends it, then the
  // 0x88 STOPMOVE above). Legacy resets the route and sets the cell; the packet has no direction, so none is made up (sight-contract: no invented field).
  slide: event => ['HIGHJUMP', { AID: event.id, xPos: event.x, yPos: event.y }],
  hp: event => ['NOTIFY_MONSTER_HP', { AID: event.id, hp: event.hp, maxhp: event.mhp }],
  // Skill units are not actors. 0x09ca uses the server's visible unit kind, not a skill ID.
  unit: event => ['SKILL_ENTRY5', { AID: event.id, creatorAID: event.src, xPos: event.x, yPos: event.y, job: event.kind,
    range: event.range, level: event.lv }],
  unitdel: event => ['SKILL_DISAPPEAR', { AID: event.id }],
  // G8L-211 H3 floor items (Legacy ItemEngine, Engine/MapEngine/Item.js:39-66; PacketStructure ITAID/ITID/IsIdentified/xPos/yPos/subX/subY/count):
  // a landing (clif_dropflooritem, src fall) is 0xadd ITEM_FALL_ENTRY3 with its drop effect (onItemSpamInGround), an item already on the ground
  // (clif_getareachar_item, src sight) 0x9d ITEM_ENTRY (onItemExistInGround), a pickup / expiry / leaving sight 0xa1 ITEM_DISAPPEAR.
  item(event) {
    const pkt = { ITAID: event.id, ITID: event.nid, IsIdentified: event.idf, xPos: event.x, yPos: event.y, subX: event.sx, subY: event.sy, count: event.n };
    if (event.src !== 'fall') return ['ITEM_ENTRY', pkt];
    return ['ITEM_FALL_ENTRY3', { ...pkt, showdropeffect: event.eff ?? 0, dropeffectmode: event.mode ?? 0 }];
  },
  itemdel: event => ['ITEM_DISAPPEAR', { ITAID: event.id }],
  // G8L-211 M1 pets (Legacy PetEngine, Engine/MapEngine/Pet.js): 0x1aa ZC_PET_ACT (clif_pet_emotion) -> onPetAction; 0x1a4 ZC_CHANGESTATE_PET
  // (clif_send_petdata: 3 the worn accessory, 4 a performance; PacketStructure type, GID, data) -> onPetInformationUpdate.
  petact: event => (event.v < PET_TALK ? ['PET_ACT', { GID: event.id, data: event.v }] : null),
  petstate: event => ['CHANGESTATE_PET', { type: event.ty, GID: event.id, data: event.v }],
  // 0x80 NOTIFY_VANISH: type is rAthena's clr_type (0 out of sight, 1 dead, ...), sight's why (clif.cpp:955-985).
  out(event, ctx) { ctx?.looks?.delete(event.id); return ['NOTIFY_VANISH', { GID: event.id, type: event.why }]; },
  // 0x8c8 NOTIFY_ACT3 (onEntityAction): action is rAthena's e_damage_type (sight ty; 10 = critical), count the hits (div).
  // G8L-211 08 (combat of others): Legacy's session only gets an attack whose both ends it has drawn, and onEntityAction trusts that: it returns for an
  // unseen source but reads dstEntity unguarded for a bow (Entity.js:654), a damaging hit's chat line (:955-969). clif_sight.inc sends act when EITHER end
  // is a character of the world, so an end outside this view is normal here and would throw inside the lane's apply step, which leaves Legacy's map
  // for the whole session (odin-rbl-stage feed). Such an act stays unseen (diagnostics.unseen), as it would never have reached Legacy's client.
  act(event, ctx) {
    // Pickup / sit / stand (e_damage_type 1-3, clif_sitting / clif_takeitem) act on the source alone: the target is an item or 0, and Legacy's
    // cases 1-3 (:909-943) read dstEntity only when it exists. Every other type is a hit: both ends, as above.
    const own = event.ty >= 1 && event.ty <= 3;
    if (ctx && !(ctx.hasEntity(event.s) && (own || ctx.hasEntity(event.t)))) { ctx.counts.unseen++; return null; }
    return ['NOTIFY_ACT3', { GID: event.s, targetGID: event.t, startTime: event.at, attackMT: event.amo, attackedMT: event.dmo,
      damage: event.dmg, count: event.div, action: event.ty, leftDamage: event.dmg2 }];
  },
  skl: event => ['NOTIFY_SKILL2', { AID: event.s, targetID: event.t, SKID: event.sk, level: event.lv, startTime: event.at,
    attackMT: event.amo, attackedMT: event.dmo, damage: event.dmg, count: event.div, action: event.ty }],
  gnd: event => ['NOTIFY_GROUNDSKILL', { AID: event.s, SKID: event.sk, level: event.lv, xPos: event.x, yPos: event.y, startTime: event.at }],
  opt: event => ['STATE_CHANGE3', { AID: event.id, bodyState: event.body, healthState: event.health, effectState: event.effect }],
  fx: event => ['NOTIFY_EFFECT2', { AID: event.id, effectID: event.ef }],
  emo: event => ['EMOTION', { GID: event.id, type: event.emo }],
  // 0x19b ZC_NOTIFY_EFFECT (onSpecialEffect, Skill.js:63-86): clif_misceffect's type, not an effect id; Legacy's own table turns it into the effect
  // (0 base level up, 1 job level up, 2 refine fail, 3 refine ok, 5 / 6 pharmacy ok / fail, 7-9 super novice / taekwon level up).
  misc: event => ['NOTIFY_EFFECT', { AID: event.id, effectID: event.ty }],
  // 0x10c ZC_MVP (onEntityMvpReward, Entity.js:2782-2788): the MVP reward effect on the character that got it (clif_mvp_effect).
  mvp: event => ['MVP', { AID: event.id }],
  // 0xa3b ZC_HAT_EFFECT (onHatEffects, Entity.js:2907-2965; PacketStructure.js:14007-14020 GID, enabled, hatEffectIDs): clif_hat_effects sends the whole set on
  // entering sight / spawn (enabled 1), the script `hateffect` one id on or off (clif_hat_effect_single). Legacy adds the effects of an enabled packet
  // (already present ones are skipped) and removes those of a disabled one, so the event's on is the packet's enabled.
  hat: event => ['HAT_EFFECT', { GID: event.id, enabled: event.on ? 1 : 0, hatEffectIDs: event.ids }],
  // 0x09cb USE_SKILL2 (PACKETVER 20211103) carries the 32-bit `level`, also used for the healed amount (Entity.js:1478-1481).
  use: event => ['USE_SKILL2', { SKID: event.sk, srcAID: event.s, targetAID: event.t, level: event.val, result: event.ok }],
  // ZC_RECOVERY (Main.js:689-717 onRecovery): varID is rAthena's type (HP 5, SP 7, StatusProperty.js:17,19), amount the recovered value.
  rec: event => ['RECOVERY', { varID: event.kind, amount: event.amt }],
  // 0xb41 ZC_USESKILL_ACK3 (onEntityCastSkill, Entity.js:1758-1955: cast bar, cast aura, skill-name bubble, lock-on): srcId, dstId (0 = none), target
  // cell, skill, delay, element (clif.cpp:5956-6005; clif_sight.inc:362-374). Native keeps no isDisposable: left out, not made up.
  cast: event => ['USESKILL_ACK3', { AID: event.s, targetID: event.t, xPos: event.x, yPos: event.y, SKID: event.sk, property: event.el, delayTime: event.ms }],
  // 0x1c8 ZC_DISPEL (onEntityCastCancel, Entity.js:1941-1955): empties the cast bar and removes the cast loops.
  cancel: event => ['DISPEL', { AID: event.id }],
  // 0x196 MSG_STATE_CHANGE without a duration, 0x43f MSG_STATE_CHANGE2 with one (onEntityStatusChange, Entity.js:1976-2380; clif.cpp:6487-6587).
  // index is the EFST id; the body poses (stone, freeze) are `opt`'s. val is read by a few statuses; 0 when the server has none.
  sc(event) {
    const pkt = { index: event.type, AID: event.id, state: event.on };
    if (event.ms === undefined) return ['MSG_STATE_CHANGE', pkt];
    return ['MSG_STATE_CHANGE2', { ...pkt, RemainMS: event.ms, val: [event.v1 ?? 0, event.v2 ?? 0, event.v3 ?? 0] }];
  },
  // The 12-tuple as per-field ZC_SPRITE_CHANGE2 packets; nothing changed is no packet. An entity whose entry came without a look has no sex
  // for Legacy to name its hair sprite (DB.getHeadPath), so its changes are not sent (no entry look, no baseline).
  look(event, ctx) {
    if (!ctx.looks.has(event.id)) return null;
    const list = lookPackets(event.id, event.look, ctx.looks);
    return list.length ? list : null;
  },
});
// Every sight event has a row; the list of rows still to write is empty (the contract test keeps ROUTES + PENDING = the store's fields).
export const PENDING = Object.freeze([]);

// G8L-211 hub-jawaii (user 12/02): g8l_hub is our own 40x32 server map shown on a window of Legacy's yggdrasil01 (scope.json mapShift, odin-rbl-assets payloadOf).
// Native's cells are hub cells; Legacy's map is yggdrasil01's: hub (x, y) is yggdrasil01 (x + dx, y + dy). Every coordinate that enters Legacy goes through
// here, once: the sight events below (feed), the hero's entry (odin-rbl-stage enter). The original client has no such step (a copy map has the
// original's size and coordinates, resnametable.txt -> MapLoader.js:292-296), see REPORT 原廠對照.
export const shiftOf = (table, map) => {
  const row = table?.[map]; // a prototype name (toString, __proto__) answers a function / object that has no integer dx
  return Number.isInteger(row?.dx) && Number.isInteger(row?.dy) ? { dx: row.dx, dy: row.dy } : null;
};
export const toClient = (shift, x, y) => (shift ? [x + shift.dx, y + shift.dy] : [x, y]);
export const toServer = (shift, x, y) => (shift ? [x - shift.dx, y - shift.dy] : [x, y]);
// Where each sight event carries cells: [object key ('' = the event itself), x key, y key]. Every ROUTES key has a row (an event without a cell: []);
// the contract test keeps that, so a new event with a cell cannot reach Legacy unshifted.
export const COORDS = Object.freeze({
  in: [['', 'x', 'y'], ['w', 'tx', 'ty']], mv: [['', 'fx', 'fy'], ['', 'tx', 'ty']], stop: [['', 'x', 'y']], slide: [['', 'x', 'y']],
  unit: [['', 'x', 'y']], gnd: [['', 'x', 'y']], cast: [['', 'x', 'y']], item: [['', 'x', 'y']],
  hp: [], unitdel: [], itemdel: [], out: [], act: [], skl: [], opt: [], fx: [], emo: [], misc: [], mvp: [], use: [], rec: [], cancel: [], sc: [], look: [],
  petact: [], petstate: [],
});
// The event with its cells moved into the client's map (a copy; the lane's own event is never touched), or the event itself when nothing moves.
export function shiftEvent(event, shift) {
  const rows = shift && event && Object.hasOwn(COORDS, event.e) ? COORDS[event.e] : [];
  if (!rows.length) return event;
  const out = { ...event };
  for (const [key, xk, yk] of rows) {
    const src = key ? event[key] : event;
    if (!src || !Number.isFinite(src[xk]) || !Number.isFinite(src[yk])) continue;
    const dst = key ? (out[key] = { ...src }) : out;
    [dst[xk], dst[yk]] = toClient(shift, src[xk], src[yk]);
  }
  return out;
}

export function createRblFeed({ hooks, PACKET, selfId = () => null, hasEntity = () => false, shift = () => null }) {
  if (!hooks || typeof hooks.get !== 'function' || !PACKET?.ZC) throw new TypeError('createRblFeed needs Legacy\'s hook registry and PACKET');
  let closed = false;
  const counts = { fed: 0, unrouted: 0, unhooked: 0, ignored: 0, unseen: 0 };
  const context = { selfId, hasEntity, looks: new Map(), counts }; // looks: the last tuple given per entity (ROUTES.look)
  // Legacy tells a spawn entry from a sight entry by `pkt instanceof PACKET.ZC.NOTIFY_NEWENTRY*` (Entity.js:225-236). PACKET is the environment shell here
  // (no class behind the name), so the name answers instanceof for the packets this feed made as spawns, and for no others.
  const spawned = new WeakSet();
  const entryKind = PACKET.ZC[NEW_ENTRY];
  if (typeof entryKind === 'function') entryKind[Symbol.hasInstance] = pkt => spawned.has(pkt);
  return {
    // event: a sight event the timeline applied; a base frame comes as (undefined, frame) and is the stage's to apply (map, self).
    feed(raw) {
      if (closed) { counts.ignored++; return false; }
      const event = shiftEvent(raw, shift());
      const route = event && Object.hasOwn(ROUTES, event.e) ? ROUTES[event.e] : null;
      if (!route) { if (event) counts.unrouted++; return false; }
      const packet = route(event, context);
      if (!packet) return false;
      // One event is one packet, or a list of them (an entry with its look, a look of several fields), handed over in order.
      let fed = false;
      for (const [name, pkt] of Array.isArray(packet[0]) ? packet : [packet]) {
        const handler = hooks.get(PACKET.ZC[name]);
        if (typeof handler !== 'function') { counts.unhooked++; continue; }
        if (name === NEW_ENTRY) spawned.add(pkt);
        handler(pkt);
        counts.fed++;
        fed = true;
      }
      return fed;
    },
    // The eye closed: nothing more reaches Legacy (its stop / free is the stage's).
    close() { closed = true; },
    diagnostics: () => ({ closed, ...counts }),
  };
}
