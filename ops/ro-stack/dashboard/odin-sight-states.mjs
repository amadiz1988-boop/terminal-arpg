// G8L-211 S16-B: Native's sight state events through the S16-A data layer (odin-state-cues.mjs) onto the open eye.
// It runs inside the sight lane: rift-core's advance applies an event, then this (PLAN §2.3: the existing eye's rAF, the existing session).
// The lane exists only while the eye is wanted (odin-sight-link.mjs builds it on the open intent and drops it on close), so a closed eye
// parses, keeps and draws none of this, and the tables load with the lane, not with the page (ROBROWSER-MAP rule 4).
//
// Per entity the state rides on the store's own entity object as `entity.cue` (no second table): the S16-A state, the colour product
// (EntityState.js:34-58 recalculateBlendingColor: body x health x effect x virtue), visibility (:375 updateEffectState, isVisible), a pose a
// setter asked for and whether the animation is stopped. odin-sight-view.mjs reads those while it draws.
// What has a start and an end on screen (effects, sounds) is queued per event and handed to the eye by present(), once, in the frame that
// applied the event: eye.effect / eye.stop / eye.sound (PLAN §2.3 calls 1 and 2). Nothing here runs per frame but present()'s two reads.
//
// Legacy 00018f7 chain (lesson M71): Native sight events (clif_sight.inc) -> the client packets of PACKETVER 20211103 (PacketRegister.js)
// -> Engine/MapEngine/Entity.js handlers -> the setters:
//   in  0x9fd / 0x9fe / 0x9ff NOTIFY_MOVE/NEW/STANDENTRY11 (:746-748, PacketStructure.js:12749-12877) -> onEntitySpam :119-120
//   opt 0x229 STATE_CHANGE3 (:311) -> onEntityOptionChange :2520      sc  0x983 MSG_STATE_CHANGE4 (:669) / 0x196 MSG_STATE_CHANGE (:216) -> onEntityStatusChange :1978
//   emo 0xc0 EMOTION (:77) -> onEntityEmotion :535                    act 0x8c8 NOTIFY_ACT3 (:651) -> onEntityAction :590-711
//   out 0x80 NOTIFY_VANISH (:34) -> onEntityVanish :293-370
import './odin-state-tables.generated.js';
import { stateCues } from './odin-state-cues.mjs';

const NO_ASSETS = Object.freeze(new Set()); // diagnostics only: this lane draws no sprite (the eye's picture is Legacy's own handlers, odin-eye.js); head attachments and emotions are drawn by Legacy from the rbl tree, so 'asset-missing' here is not a missing asset
const MAX_QUEUED = 4096; // the lane's own queue cap (rift-core maxQueued)
// EffectManager.spam with no endTick (Entity.js:2900): the row's own duration decides (EffectManager.js:750-755), a stop ends it sooner.
const OPEN_ENDED = Number.MAX_SAFE_INTEGER;

function blankCue() {
  return { state: null, color: [1, 1, 1, 1], tint: null, alpha: 1, visible: true, pose: null, still: 0, held: null, attackSpeed: undefined };
}

// The colour the sprite is multiplied by. tint is the css of the rgb part, null when white (nothing to do); alpha multiplies opacity.
function paint(cue) {
  const { body, health, effect, virtue } = cue.state.layers, color = cue.color;
  for (let c = 0; c < 4; c++) color[c] = body[c] * health[c] * effect[c] * virtue[c];
  const white = color[0] === 1 && color[1] === 1 && color[2] === 1;
  cue.tint = white ? null : `rgb(${Math.round(color[0] * 255)},${Math.round(color[1] * 255)},${Math.round(color[2] * 255)})`;
  cue.alpha = color[3];
}

// sight: Session intravision, off until the viewer's own Clairvoyance turns it on (Entity.js:2014-2022); the link is the one caller.
export function createSightStates({ selfLv = () => null } = {}) {
  let store = null, seq = 0, lastEra = null, lastLv, sight = false;
  // `${actor}:${key}` -> { token: the eye's token of a held effect, loop: it has no end of its own, pc: its owner is a player }
  const queue = [], tokens = new Map();
  const counts = { applied: 0, placed: 0, unplaced: 0, stopped: 0, dropped: 0, skipped: {} };

  const context = () => ({ selfId: store.selfId, selfLv: selfLv(), intravision: sight, assets: NO_ASSETS,
    known: id => store.get(id) !== undefined, attackSpeedOf: id => store.get(id)?.cue?.attackSpeed });

  function enqueue(item) {
    if (queue.length >= MAX_QUEUED) { counts.dropped++; return; }
    queue.push(item);
  }
  // One event's cues: what is the entity's goes on its cue, what has a life on screen is queued for present(). The entity is the store's
  // (apply skips one the store does not hold; an act on an unknown target gets no cues from S16-A, odin-state-cues.mjs guard()).
  function take(entity, result, at, entry) {
    for (const cue of result.cues) {
      if (cue.kind === 'tint') continue; // the colour is the product of the state's layers, painted below
      else if (cue.kind === 'visibility') entity.cue.visible = cue.visible;
      // TYPE_MOB has IDLE WALK ATTACK HURT DIE only, every other name is -1 and plays as IDLE (EntityAction.js:115-117,222-229); DIE belongs
      // to the store's own st / out (odin-entities.js), the one source of a death.
      // An entry's pose (IDLE or SIT, frame 0, playing: Entity.js:234) is the setAction the store already keeps, standAt = the in's at (odin-entities.js).
      else if (cue.kind === 'action') { if (cue.action !== 'DIE') { entity.cue.pose = { n: ++seq, frame: cue.frame, play: cue.play !== false, repeat: cue.repeat !== false, at, entry }; entity.cue.still = 0; } }
      // EntityState.js:241 animation.play = false stops the body on the frame it shows; true lets it go on (:227).
      else if (cue.kind === 'animation') entity.cue.still = cue.play ? 0 : ++seq;
      else if (cue.kind === 'intravision') sight = cue.value;
      else if (!cue.draw) counts.skipped[cue.reason] = (counts.skipped[cue.reason] ?? 0) + 1;
      else if (cue.kind === 'effect' || cue.kind === 'sound') enqueue({ cue, at, pc: entity?.kd === 'pc' }); // the cue's actor is the entity
      else counts.skipped['no-painter'] = (counts.skipped['no-painter'] ?? 0) + 1; // an attachment's stop: no SPR attachment is drawn on this canvas yet
    }
    if (entity) paint(entity.cue);
  }
  function run(event, entity, at) {
    const result = stateCues(event, entity?.cue?.state ?? null, context());
    if (entity) (entity.cue ??= blankCue()).state = result.state;
    // Entity.js:630 srcEntity.attack_speed, whatever the target (S16-A REPORT :141); S16-A names a source only when the store knows it.
    if (result.attackSpeed) store.get(result.attackSpeed.id).cue.attackSpeed = result.attackSpeed.value;
    take(entity, result, at, event.e === 'in');
    counts.applied++;
  }
  // Entity.js:2014-2022: the viewer's own Clairvoyance rewrites every entity's effectState. Rare, so this walks the table.
  function refreshAll(at) {
    for (const row of store.values(at)) run({ e: 'refresh', id: row.id }, row.identity, at); // every stored entity entered through in: it has a state
  }

  return {
    // rift-core advance: after the store applied `event` (or a base frame). The base is Legacy's map load: every effect ends (MapRenderer.js:240).
    apply(event, lane, frame) {
      store = lane;
      if (frame) {
        enqueue({ clear: true });
        run({ ...frame.self, e: 'in' }, store.get(frame.self.id), frame.ts); // rift-core takes no base whose self the store would refuse (ingest)
        return;
      }
      const e = event.e;
      // The vanish reason (out.why = Entity.VT, Renderer/Entity/Entity.js:129-134) decides what ends: see vanish() below.
      if (e === 'out') { enqueue({ actor: event.id, why: event.why }); return; }
      if (e !== 'in' && e !== 'opt' && e !== 'sc' && e !== 'emo' && e !== 'act') return;
      const entity = store.get(e === 'act' ? event.t : event.id);
      // EntityManager.get null: onEntityOptionChange / onEntityEmotion / onEntityStatusChange return (Entity.js:2521-2524,536-537,1979); an in the
      // store refused has no entity either. An act still writes its source's attack speed (Entity.js:630, before the target is looked at).
      if (!entity && e !== 'act') return;
      const before = sight;
      run(event, entity, event.at);
      if (sight !== before) refreshAll(event.at);
    },
    // Called from the eye's frame through the lane's tick: hands this frame's cues to the eye. No eye (not mounted), nothing is taken.
    present(eye, t, view) {
      if (!eye || !store) return;
      const era = eye.fxEra(); // the mounted eye always answers (odin-eye.js fxEra, 0 with no engine)
      // The engine cleared (pause, a new map, a fault): every held instance is gone. What is still on is placed again.
      if (era !== lastEra) { lastEra = era; tokens.clear(); resume(view, t); }
      const lv = selfLv();
      if (lv !== lastLv) {
        lastLv = lv;
        const self = store.get(store.selfId);
        if (self) run({ e: 'lv', id: store.selfId, lv }, self, t); // Main.js:334-335 the own clevel; EntityAura.js:66 gate
      }
      // place() never queues, so the queue is walked in place and emptied after: no array per frame.
      for (let n = 0; n < queue.length; n++) place(eye, queue[n], t);
      queue.length = 0;
      // After what this frame placed: rift-core dropped its table without a base (an end frame, a rejected or over-budget lane), so Legacy's
      // entities and their effects go with it. Nothing held, nothing to walk.
      if (store.map === null) stopAll(eye, null);
    },
    // The lane closed or is dropped while the eye may still be open: what this lane placed ends now (Legacy frees with its map, MapRenderer.js:240).
    release(eye) { queue.length = 0; if (eye) stopAll(eye, null); tokens.clear(); },
    diagnostics: () => ({ ...counts, skipped: { ...counts.skipped }, queued: queue.length, held: tokens.size, intravision: sight }),
  };

  // What is on now and held (the 99 aura): placed again from the entities' own record, after the engine ended them. The frame's view, not a new one.
  // A Sight / Ruwach run is not placed again: Legacy spams it once for its row's duration (Entity.js:2900), so a cleared one stays ended.
  function resume(view, t) {
    for (const row of view.entities) { // present() is always handed the frame's view (link.tick: session.view(t))
      const held = row.identity.cue.held; // every stored entity came in through an in (or the base self): run() gave it its cue
      if (held) for (const key of Object.keys(held)) enqueue({ cue: held[key], at: t, pc: row.identity.kd === 'pc' });
    }
  }
  function stopAll(eye, prefix) {
    for (const [key, held] of tokens) if (prefix === null || key.startsWith(prefix)) { counts.stopped += eye.stop(held.token) > 0 ? 1 : 0; tokens.delete(key); }
  }
  // Legacy onEntityVanish (Engine/MapEngine/Entity.js:328-370) is a switch that falls through: EXIT / TELEPORT (:329-330) run on into
  // OUTOFSIGHT, whose EffectManager.remove(null, GID, null) ends every effect of the entity (:352-353); DEAD (:365-369) ends only a non-PC's
  // aura (EntityAura.js:105-110), a PC keeps its effects on its corpse (the store keeps a PC corpse drawn, removeAt Infinity, odin-entities.js);
  // TRICKDEAD has no case and ends none. Entity.clean() (Renderer/Entity/Entity.js:443-453) only frees the aura flag (EntityAura.js:115-118).
  // A non-PC's DEAD ends its loops: the only loop is the 99 aura, what Legacy's aura.remove ends. TRICKDEAD ending the loop is ours (declared
  // deviation): Native sends CLR_TRICKDEAD only from unit_refresh (unit.cpp:3977-3982), clif_clearunit_area and right after it clif_spawn of
  // the same id, so an in of the same entity follows at once. Kept as in Legacy, that in's start would replace the aura under the same key
  // (place: "a start replaces the one of the same key"); stopped here, the in starts it again: the eye gets one stop and one start either way,
  // and one aura stays. Stopping it also bounds a 4 with no in after it (none in Native today): our engine draws an attached instance only on
  // an entity in the frame's view (odin-fx-engine.mjs projectAt / anchorOf) and holds at most 96 instances (evict), where Legacy draws one at
  // the position it holds by reference (EffectManager.js:683-705, a persistent one for ever :286-298). A Sight run, an end of its own, is left.
  function vanish(eye, actor, why) {
    const prefix = `${actor}:`;
    // EffectManager.remove(null, GID) (EffectManager.js:1712-1716) also ends what this lane did not place: the engine's own rows of the entity,
    // a skill packet's row still ahead of its tick among them (K1, Entity.js:1714,1734). An eye without an engine has nothing to end.
    if (why !== 1 && why !== 4) eye.forget?.(actor);
    if (why !== 1 && why !== 4) { stopAll(eye, prefix); return; }
    for (const [key, held] of tokens) if (key.startsWith(prefix) && held.loop && !(why === 1 && held.pc)) {
      counts.stopped += eye.stop(held.token) > 0 ? 1 : 0; tokens.delete(key);
    }
  }
  function place(eye, item, t) {
    if (item.clear) { stopAll(eye, null); return; }
    if (item.actor !== undefined && !item.cue) { vanish(eye, item.actor, item.why); return; }
    const cue = item.cue, slot = `${cue.actor}:${cue.key}`;
    if (cue.kind === 'sound') { eye.sound?.(cue.file, cue.actor, t); return; }
    const owner = store.get(cue.actor); // undefined once out took it (a start queued in the same frame as its out)
    if (cue.op === 'stop') {
      const held = tokens.get(slot);
      if (held !== undefined) { counts.stopped += eye.stop(held.token) > 0 ? 1 : 0; tokens.delete(slot); }
      if (owner?.cue?.held) delete owner.cue.held[cue.key];
      return;
    }
    if (cue.oneShot) {
      // Entity.js:706-711 startTick = Renderer.tick + attackMT for the guard; the spawns of a status start now.
      const count = eye.effect(cue.effectId, cue.actor, t + (cue.delayMs ?? 0));
      if (count > 0) counts.placed++; else counts.unplaced++;
      return;
    }
    // A start replaces the one of the same key (a re-entry, a resume): never two of one aura on one entity.
    const old = tokens.get(slot);
    if (old !== undefined) { eye.stop(old.token); tokens.delete(slot); }
    // EntityAura.js persistent aura; addStateEffect (Entity.js:2886-2901) spams once with no end, the row's duration decides.
    const life = cue.persistent || cue.source === 'aura99' ? { persistent: true } : { until: OPEN_ENDED };
    const placed = eye.effect(cue.effectId, cue.actor, t, false, life);
    if (placed?.token) { tokens.set(slot, { token: placed.token, loop: life.persistent === true, pc: item.pc }); counts.placed++; } else counts.unplaced++;
    if (owner && life.persistent) (owner.cue.held ??= {})[cue.key] = cue; // a resume writes the same record again
  }
}
