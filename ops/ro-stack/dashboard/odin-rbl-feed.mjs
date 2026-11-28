// G8L-211 07 (plan B packet feed): one sight event -> the packet object Legacy's PacketStructure would have parsed -> the handler Legacy itself
// registered through Network.hookPacket (odin-rbl-env/NetworkManager.js `hooks`, EntityEngine at MapEngine/Entity.js:2983-3065). One call per
// event, in the lane's order (rift-core listen): nothing is coalesced, so two packets of a frame are two calls, as ReplaySocket / NetworkManager
// hand each packet over on arrival. No binary encoding: Legacy's handlers read only the parsed fields.
// The registry and the packet names are given (hooks, PACKET): this module never imports the browser-only vendor tree (test-g211-rbl-vendor).
// Field names: Legacy 00018f7 Network/PacketStructure.js (PACKETVER 20211103, LESSONS 11/11 #614): MOVEENTRY11 :12749, STANDENTRY11 :12836,
// NOTIFY_VANISH :4817, NOTIFY_ACT3 :10924. Values: docs/g211/sight-contract.md §6.2.
// Routed now: in / out / act (07's first path: hero, monster, normal attack numbers, critical, hit sound), use (0x11a ZC_USE_SKILL: skill heal),
// rec (0x13d ZC_RECOVERY: HP / SP of the hero; its handler is odin-rbl-recovery.mjs). Every other sight event is an
// interface row still to fill (PENDING): it is counted, never dropped silently and never turned into a snapshot.

// Legacy Renderer/Entity/Entity.js:110,115.
const TYPE = Object.freeze({ pc: 0, mob: 5 });

export const ROUTES = Object.freeze({
  // 0x9fd MOVEENTRY11 when the entity is walking (in.w), 0x9ff STANDENTRY11 otherwise (onEntitySpam -> Entity.set).
  in(event) {
    const pkt = { objecttype: TYPE[event.kd], GID: event.id, AID: event.id, speed: event.spd, effectState: event.opt, job: event.cls, clevel: event.lv };
    if (event.hp !== undefined) pkt.hp = event.hp;
    if (event.mhp !== undefined) pkt.maxhp = event.mhp;
    if (event.nm !== undefined) pkt.name = event.nm;
    if (event.w) {
      pkt.moveStartTime = event.w.t0;
      pkt.MoveData = [event.x, event.y, event.w.tx, event.w.ty];
      return ['NOTIFY_MOVEENTRY11', pkt];
    }
    pkt.PosDir = [event.x, event.y, event.dir];
    pkt.state = event.st;
    return ['NOTIFY_STANDENTRY11', pkt];
  },
  // 0x80 NOTIFY_VANISH: type is rAthena's clr_type (0 out of sight, 1 dead, ...), sight's why (clif.cpp:955-985).
  out: event => ['NOTIFY_VANISH', { GID: event.id, type: event.why }],
  // 0x8c8 NOTIFY_ACT3 (onEntityAction): action is rAthena's e_damage_type (sight ty; 10 = critical), count the hits (div).
  act: event => ['NOTIFY_ACT3', { GID: event.s, targetGID: event.t, startTime: event.at, attackMT: event.amo, attackedMT: event.dmo,
    damage: event.dmg, count: event.div, action: event.ty, leftDamage: event.dmg2 }],
  // ZC_USE_SKILL (onEntityUseSkill, Entity.js:1427-1507): SKID, srcAID, targetAID, and `level`, which for a heal skill is the healed value
  // (Entity.js:1478-1481; sight-contract §6.2 use.val). result 1 is a success (:1503).
  use: event => ['USE_SKILL', { SKID: event.sk, srcAID: event.s, targetAID: event.t, level: event.val, result: event.ok }],
  // ZC_RECOVERY (Main.js:689-717 onRecovery): varID is rAthena's type (HP 5, SP 7, StatusProperty.js:17,19), amount the recovered value.
  rec: event => ['RECOVERY', { varID: event.kind, amount: event.amt }],
});
// The sight events (rift-core / odin-entities fields) whose row is still to be written, each with its Legacy handler (port-eval §2.4).
export const PENDING = Object.freeze(['mv', 'stop', 'skl', 'cast', 'cancel', 'gnd', 'unit', 'unitdel', 'opt', 'sc', 'fx', 'emo', 'hp',
  'look']);

export function createRblFeed({ hooks, PACKET }) {
  if (!hooks || typeof hooks.get !== 'function' || !PACKET?.ZC) throw new TypeError('createRblFeed needs Legacy\'s hook registry and PACKET');
  let closed = false;
  const counts = { fed: 0, unrouted: 0, unhooked: 0, ignored: 0 };
  return {
    // event: a sight event the timeline applied; a base frame comes as (undefined, frame) and is the stage's to apply (map, self).
    feed(event) {
      if (closed) { counts.ignored++; return false; }
      const route = event && Object.hasOwn(ROUTES, event.e) ? ROUTES[event.e] : null;
      if (!route) { if (event) counts.unrouted++; return false; }
      const [name, pkt] = route(event);
      const handler = hooks.get(PACKET.ZC[name]);
      if (typeof handler !== 'function') { counts.unhooked++; return false; }
      handler(pkt);
      counts.fed++;
      return true;
    },
    // The eye closed: nothing more reaches Legacy (its stop / free is the stage's).
    close() { closed = true; },
    diagnostics: () => ({ closed, ...counts }),
  };
}
