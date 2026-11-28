// G8L-211 S11-B: one frame of Native's sight, drawn the way the client draws it around the player at the world origin.
// Presentation only: no RAF, timer, fetch or DOM read; the shell calls draw with its clock, and cues only record what the next frame shows.
// Legacy 00018f7: scale Renderer/SpriteRenderer.js:96, Renderer/Entity/EntityView.js:270; shadow EntityRender.js:371; order Renderer/EntityManager.js:307,:437-442;
// motion Engine/MapEngine/Entity.js:700,:870-878,:2820-2826; skill Entity.js:1547,:1600-1616 (ZC_NOTIFY_SKILL, hook :3035-3036); end of an action EntityRender.js:1044-1049;
// walk frames EntityRender.js:979-1017 (odin-combat-scene monsterFrame); a reused GID Entity.js:393-397;
// ground and entities on one camera MapRenderer.js:328 (Map/Ground.js:76,:83, EntityRender.js:92): here that camera is odin-ground.js project, the sprite itself stays a billboard.
// G8L-211 P1: the facing and action of every entity are its own Legacy Entity's (odin-entities.js OdinEntity, vendor/robrowser-legacy): a cue
// calls that entity's ported handler. This module imports none of it: it is part of the page's boot graph (odin-combat-view), the port is not.
import { liveOdinCue, monsterFrame } from './odin-combat-scene.mjs';
import { skillCues } from './odin-skill-cues.mjs';

const SPRITE_PX_PER_CELL = 35; // SpriteRenderer.js:96 size/175*xSize, xSize=5
const BABY_SCALE = 0.8; // EntityView.js:270 xSize 4 of 5
// DB/Jobs/BabyTable.js as numbers.
const BABY = new Set([4023,4024,4025,4026,4027,4028,4029,4030,4031,4032,4033,4034,4035,4036,4037,4038,4039,4040,4041,4042,4043,4044,4045,
  4096,4097,4098,4099,4100,4101,4102,4103,4104,4105,4106,4107,4108,4109,4110,
  4158,4159,4160,4161,4162,4163,4164,4165,4166,4167,4168,4169,4170,4171,4172,4173,4174,4175,4176,4177,4178,4179,4180,4181,4182,
  4191,4193,4194,4195,4196,4205,4206,4207,4208,4209,4210,4220,4222,4223,4224,4225,4226,4227,4228,4229,4238,4241,4242,4244]);
const NO_SHADOW_CLASS = 45; // EntityRender.js:371 warp
// Case added by this project until S11-C brings shadow.spr: one pre-composed ellipse, the size the shell's player has always stood on (sprite px).
const SHADOW = {rx:20,ry:6,fill:'rgba(0,0,0,.35)'};
// The standing mark of a PC with no body yet (S12): the shell's marker in sprite px, same colours (10/15 ruling: position only, no stand-in look).
const MARK = {half:9,lift:6,r:7,width:2,fill:'#3d6fa8',stroke:'rgba(223,240,255,.85)'};
const MARK_RECT = [0, 0, MARK.half * 2, MARK.half * 2];
// S16-B: a state colour (entity.cue, odin-sight-states.mjs) multiplies the sprite as Legacy's SpriteRenderer.color does (EntityState.js:34-58,
// EntityRender.js). A 2D canvas has no per-draw colour, so each (frame, colour) is multiplied once into its own canvas and drawn from there after.
const TINTS_MAX = 256; // past this many tinted frames the cache starts over (a miss costs one frame's build, never a wrong colour)
const STAND_FRAME_MS = 100; // manifest stand delay when a monster's atlas has none (odin-combat-scene monsterFrame)
const SKILL_HOLD_MIN_MS = 400, SKILL_HOLD_MAX_MS = 9999; // DB/Skills/SkillAction.js makeAttackSkillAction, Entity.js:1569 attackMT cap
const SORT_EVERY_FRAMES = 3; // EntityManager.js:437-442
// The whole table comes with the first frame of an open eye, not with the page (ROBROWSER-MAP rule 4). Before it is here no body is drawn yet, so a skill cue plays nothing.
// Asked once per open: a failure is that open's and the next open asks again, as the manifest does (odin-combat-view.mjs); a frame never asks twice.
let skillTablesAsked = false, skillTablesFailed = false;
function askSkillTables() {
  if (skillTablesAsked) return;
  skillTablesAsked = true;
  import('./odin-skill-tables.generated.js').catch(() => { skillTablesFailed = true; });
}
// TYPE_MOB has only IDLE, WALK, ATTACK, HURT and DIE (EntityAction.js:222-229). Every other action a skill names is -1, and setAction plays -1 as IDLE (:115-117).
const mobAction = name => name === 'ATTACK' ? 'attack' : 'stand';
// Entity.js:1602-1616: a listed skill's own action, false for none (null here), anything else DEFAULT.
const skillForm = skill => {
  const tables = globalThis.roOdinSkillTables;
  if (!tables) return null;
  const index = Object.hasOwn(tables.actionFormOf, skill) ? tables.actionFormOf[skill] : tables.actionFormDefault;
  return index === null ? null : tables.actionForms[index];
};
// One step of the chain, as motionEnd and monsterFrame read it. Only a first step has a delay on its next (SkillAction.js next.delay = tick + hold), so it counts from the skill; a last step never ends, so it needs none.
function skillStep(chain, i, t) {
  const {action, speed, repeat, play, frame, length} = chain.form[i], next = chain.form[i + 1]?.hold;
  return {action:mobAction(action), t, speed, repeat, play, frame, length, hold:next === 'attackMT' ? chain.attackHold : next, chain, i, from:chain.from};
}

export function odinSpriteScale(pxPerCell, cls) {
  return pxPerCell / SPRITE_PX_PER_CELL * (BABY.has(cls) ? BABY_SCALE : 1);
}
export function odinShadowVisible(entity) {
  return entity.action !== 'die' && entity.action !== 'sit' && entity.cls !== NO_SHADOW_CLASS;
}
// EntityManager.js:307: depth plus GID%100/1000 breaks ties; the far one comes first. World y is the depth of this top-down stage.
const depthOf = entity => entity.y + (entity.id % 100) / 1000;
const farFirst = (a, b) => depthOf(b) - depthOf(a);
const defaultCanvas = (width, height) => Object.assign(globalThis.document.createElement('canvas'), {width, height});

export function createOdinSightView({monsterOf, imageOf, makeCanvas = defaultCanvas}) {
  const motions = new Map(); // entity id -> the cue action it is playing, the entity's own setAction (EntityAction.js:130-145)
  const born = new Map(); // entity id -> when the body now holding that id came in; Legacy keeps this in the object itself (Entity.js:393-397)
  const slots = [], slotOf = new Map(); // entity's identity -> its place in slots
  // The row each slot's entity stood on at the last sort: the store's row is the same object every frame (odin-entities values), so the
  // y to compare with is kept here. moved latches until the next sort, which takes them all again, so a frame need not.
  const slotY = [];
  const here = new Map(); // only while rebuilding: identity -> this frame's copy
  let framesSinceSort = 0, moved = false, shadow = null, mark = null, present = null; // present: the last drawn frame's entities
  const posed = new Map(), stills = new Map(); // entity id -> the state pose taken (its n); the stop it is held at ([n, t, at])
  let tints = new WeakMap(), tintCount = 0, marking = null;
  // Skill events already applied by the store, seen once (M52: the table runs when the event object changes, not per frame).
  const castSeen = new Map(), useSeen = new Map(), gndSeen = new Map(), unitSeen = new Map();
  const deadIds = [];
  let unitGen = 0, holdSkills = true, skillEye = null;
  // G8L-211 07: the lane's list of one-shots (view.events, rift-core) played last; a view asked for twice does not play its list twice.
  let listedSeen = null;

  function stopForgotten(rec) { if (skillEye) stopHeld(skillEye, rec); }
  function forget() {
    // EffectManager.js:902 removes the uid before a new zone, and a new character rebuilds MapEngine.
    // Stop the tokens this eye still holds, then drop the maps so the next present creates what is in view.
    unitSeen.forEach(stopForgotten);
    motions.clear(); born.clear(); slotOf.clear(); posed.clear(); stills.clear();
    castSeen.clear(); useSeen.clear(); gndSeen.clear(); unitSeen.clear(); deadIds.length = 0;
    holdSkills = true; listedSeen = null;
    slots.length = 0; present = null;
  }
  function entityContext(view, id) {
    const entities = view.entities;
    if (!entities) return null;
    for (let i = 0; i < entities.length; i++) {
      const row = entities[i];
      if (row.id === id) return { kd: row.kd, action: row.action, cls: row.cls };
    }
    return null;
  }
  // EffectManager.spam's position / persistent arguments (eye.effect's last object). Motion is not drawn (P3).
  function placeCue(cue, eye, t, tokens) {
    if (!cue.draw) return 0;
    if (cue.slot === 'motionEffect') return 0;
    const kind = cue.kind;
    if (kind !== 'effect' && kind !== 'ring' && kind !== 'lockon' && kind !== 'groundSample' && kind !== 'groundUnit') return 0;
    const positioned = Number.isFinite(cue.x) && Number.isFinite(cue.y);
    let last = null;
    if (positioned || cue.persistent) {
      last = {};
      if (positioned) last.position = { x: cue.x, y: cue.y };
      if (cue.persistent) last.persistent = true;
    }
    const times = cue.count > 0 ? cue.count : 1;
    let calls = 0;
    for (let n = 0; n < times; n++) {
      const placed = eye.effect(cue.effectId, cue.actor, t, false, last);
      calls++;
      if (tokens && cue.persistent && placed && placed.token) tokens.push(placed.token);
    }
    return calls;
  }
  function playEvent(event, view, eye, t, tokens) {
    const list = skillCues(event, { entity: id => entityContext(view, id) });
    let calls = 0;
    for (let i = 0; i < list.length; i++) calls += placeCue(list[i], eye, t, tokens);
    return calls;
  }
  function note(map, id, event) {
    map.set(id, event && event.e ? event : null);
  }
  function watch(map, id, event, view, eye, t) {
    const next = event && event.e ? event : null;
    const prev = map.has(id) ? map.get(id) : undefined;
    if (prev === next || (prev === undefined && next === null)) return 0;
    map.set(id, next);
    if (!next) return 0;
    return playEvent(next, view, eye, t, null);
  }
  // G8L-211 07: each listed cast / use / gnd plays once, in lane order, as Legacy plays each packet (onEntityCastSkill :1846, onEntityUseSkill
  // :1511, Skill.js onSkillToGround): two of a frame both play and a cast cancelled in the same frame still starts. Only an event whose entity
  // the store holds plays (the store keeps a use on its recipient t, a cast / gnd on its source s). The rows' latest then count as seen.
  function playListed(listed, view, eye, t) {
    if (listed === listedSeen) return 0;
    listedSeen = listed;
    let calls = 0;
    for (let i = 0; i < listed.length; i++) {
      const event = listed[i];
      if (entityContext(view, event.e === 'use' ? event.t : event.s) !== null) calls += playEvent(event, view, eye, t, null);
    }
    const entities = view.entities;
    if (entities) for (let i = 0; i < entities.length; i++) {
      const row = entities[i];
      note(castSeen, row.id, row.cast);
      note(useSeen, row.id, row.use);
      note(gndSeen, row.id, row.gnd);
    }
    return calls;
  }
  function watchUnit(event, view, eye, t) {
    const rec = unitSeen.get(event.id);
    if (rec && rec.event === event) { rec.gen = unitGen; return 0; }
    if (rec) stopHeld(eye, rec);
    const tokens = [];
    const calls = playEvent(event, view, eye, t, tokens);
    unitSeen.set(event.id, { event, tokens, gen: unitGen });
    return calls;
  }
  function stopHeld(eye, rec) {
    const tokens = rec.tokens;
    for (let i = 0; i < tokens.length; i++) if (typeof eye.stop === 'function') eye.stop(tokens[i]);
  }
  function collectDead(rec, id) { if (rec.gen !== unitGen) deadIds.push(id); }
  function endUnits(eye) {
    deadIds.length = 0;
    unitSeen.forEach(collectDead);
    let stopped = 0;
    for (let i = 0; i < deadIds.length; i++) {
      const id = deadIds[i], rec = unitSeen.get(id);
      stopHeld(eye, rec);
      unitSeen.delete(id);
      stopped++;
    }
    return stopped;
  }

  function shadowTexture() {
    if (shadow) return shadow;
    shadow = makeCanvas(SHADOW.rx * 2, SHADOW.ry * 2);
    const g = shadow.getContext('2d');
    if (g) { g.fillStyle = SHADOW.fill; g.beginPath(); g.ellipse(SHADOW.rx, SHADOW.ry, SHADOW.rx, SHADOW.ry, 0, 0, Math.PI * 2); g.fill(); }
    return shadow;
  }
  function markTexture() {
    if (mark) return mark;
    mark = makeCanvas(MARK.half * 2, MARK.half * 2);
    const g = mark.getContext('2d');
    if (g) { g.fillStyle = MARK.fill; g.strokeStyle = MARK.stroke; g.lineWidth = MARK.width; g.beginPath(); g.arc(MARK.half, MARK.half, MARK.r, 0, Math.PI * 2); g.fill(); g.stroke(); }
    return mark;
  }
  function sortSlots() {
    slots.sort(farFirst);
    for (let i = 0; i < slots.length; i += 1) { slotOf.set(slots[i].identity, i); slotY[i] = slots[i].y; }
    framesSinceSort = 0; moved = false;
  }
  // An arrival or departure sorts at once; a change of row at most every third frame, in place (EntityManager.js:437-442). Legacy also sorts a still scene:
  // case added by this project, it skips that sort, since a stable sort of the same depths gives the same order.
  // More entities than slots always shows as an unknown identity below: identities are unique (the store's own objects), so only fewer needs the count.
  function ordered(entities) {
    framesSinceSort += 1;
    let dirty = entities.length < slots.length;
    for (let i = 0; i < entities.length; i += 1) {
      const entity = entities[i], slot = slotOf.get(entity.identity);
      if (slot === undefined) { dirty = true; break; }
      if (slotY[slot] !== entity.y) moved = true;
      slots[slot] = entity;
    }
    if (dirty) {
      // Legacy's own list, not a new one: who left is taken out, who came in goes last (EntityManager.js:157-161), so a tie stays where the last sort left it.
      for (let i = 0; i < entities.length; i += 1) here.set(entities[i].identity, entities[i]);
      let kept = 0;
      for (let i = 0; i < slots.length; i += 1) {
        const entity = here.get(slots[i].identity);
        if (entity) slots[kept++] = entity;
      }
      slots.length = kept;
      here.clear();
      for (let i = 0; i < entities.length; i += 1) {
        const entity = entities[i];
        if (slotOf.has(entity.identity)) continue;
        // A body that came in on a used id (rAthena's respawn, mob.cpp:1096-1100) takes nothing from the one before it. A corpse is no new body.
        if (entity.out === undefined) {
          born.set(entity.id, entity.at);
          if (motions.get(entity.id)?.from < entity.at) motions.delete(entity.id);
        }
        slots.push(entity);
      }
      slotOf.clear();
      sortSlots();
      for (const id of motions.keys()) if (!slots.some(entity => entity.id === id)) motions.delete(id);
      for (const id of born.keys()) if (!slots.some(entity => entity.id === id)) born.delete(id);
      pruneStates();
    } else if (moved && framesSinceSort >= SORT_EVERY_FRAMES) sortSlots();
    return slots;
  }
  // EntityManager.get (Engine/MapEngine/Entity.js:591-596) over the last frame's sight: null when sight does not hold it.
  const onScreen = id => present?.find(entity => entity.id === id)?.identity ?? null;
  // Where the motion ends: next is only taken at the body's last frame (EntityRender.js:1044-1049). An attack or skill delay is absolute from the
  // action (Entity.js:878, SkillAction.js), a hurt delay relative to that last frame (Entity.js:2826, EntityAction.js:82-90).
  // A step that repeats or does not play never reaches its next (EntityRender.js:976-983, :1020): only another setAction ends it.
  function motionEnd(motion, monster, dir) {
    if (motion.repeat || motion.play === false) return Infinity;
    const action = monster?.actions?.[motion.action] ?? monster?.actions?.attack;
    const frames = action?.rects?.[dir]?.length ?? 1;
    const delay = motion.speed || action?.delayMs?.[dir] || STAND_FRAME_MS;
    const tail = (frames - 1) * delay;
    if (motion.action === 'hurt') return motion.t + tail + (motion.next ?? 0);
    return motion.t + Math.max(motion.hold, tail);
  }
  // The chain this motion has reached at t; what is left when it is over is a rest, the time it began being all the stand clock needs.
  function played(entity, motion, monster, t, dir) {
    while (!motion.rest) {
      const end = motionEnd(motion, monster, dir);
      if (t < end) return motion;
      const next = motion.chain?.form[motion.i + 1];
      motion = next && !next.repeat ? skillStep(motion.chain, motion.i + 1, end) : {rest:true, t:end};
      motions.set(entity.id, motion);
    }
    return motion;
  }
  function pose(entity, monster, t, at, dir) {
    let motion = motions.get(entity.id);
    // A corpse dies once: a death after its own is the next body's on this id (Entity.js:393-397).
    if (motion?.action === 'die' && (entity.deathAt === undefined || motion.t <= t - (at - entity.deathAt))) return motion;
    if (entity.action === 'die') return {action:'die', t:entity.deathAt === undefined ? -Infinity : t - (at - entity.deathAt)};
    // A walk that began with or after this action is a setAction of its own (EntityWalk.js:478-485). By the server's times, not by which lane brought it first.
    if (motion && entity.identity.walkFrom >= motion.from) { motions.delete(entity.id); motion = null; }
    if (motion) {
      motion = played(entity, motion, monster, t, dir);
      if (!motion.rest) return motion;
    }
    if (entity.walking) return {action:'move', t:0, dist:entity.walked};
    // Each body's own animation clock (EntityAction.js:133 anim.tick): since it came in, stopped walking or ended its last action.
    return {action:'stand', t:Math.max(motion?.t ?? -Infinity, t - (at - entity.standAt))};
  }
  function drawBody(ctx, entity, x, y, scale, t, at) {
    const monster = monsterOf(entity.cls), dir = entity.identity.dir;
    const image = imageOf(monster);
    if (!image) return;
    const cue = entity.cue;
    if (cue) takePose(entity, cue, t, at);
    // EntityState.js:241 animation.play = false: the body stays on the frame it showed when it stopped (stone), both clocks held.
    const held = cue?.still ? stills.get(entity.id) : null;
    if (held) { t = held[1]; at = held[2]; }
    const rect = monsterFrame(monster, pose(entity, monster, t, at, dir), t, dir) ?? monsterFrame(monster, {action:'stand', t:0}, t, dir);
    if (!rect) return;
    const [sx, sy, w, h, ox, oy] = rect;
    // A tinted frame is its own canvas, drawn from its corner; the state's alpha multiplies what the loop set (EntityRender.js effectColor[3]).
    const source = cue?.tint ? tinted(image, rect, cue.tint) : image, before = ctx.globalAlpha;
    if (cue && cue.alpha !== 1) ctx.globalAlpha = before * cue.alpha;
    ctx.drawImage(source, source === image ? sx : 0, source === image ? sy : 0, w, h, x - ox * scale, y - oy * scale, w * scale, h * scale);
    ctx.globalAlpha = before;
  }
  // A setter's setAction (odin-sight-states take), once per pose as a cue's action is (EntityAction.js:130-145): FREEZE2 play false holds
  // frame 0, READYFIGHT and an entry's pose play IDLE again. An animation's stop is taken here too, at this frame's two clocks.
  function takePose(entity, cue, t, at) {
    const p = cue.pose;
    if (p && posed.get(entity.id) !== p.n) {
      posed.set(entity.id, p.n);
      // An entry's plain stand runs on the store's own clock (standAt), not from the first frame that saw it; an older pose ends with it.
      if (p.entry) motions.delete(entity.id);
      else if (motions.get(entity.id)?.action !== 'die') motions.set(entity.id, {action:'stand', t, play:p.play, frame:p.frame, repeat:p.repeat, hold:0, from:p.at});
    }
    if (cue.still && stills.get(entity.id)?.[0] !== cue.still) stills.set(entity.id, [cue.still, t, at]);
  }
  function pruneStates() {
    for (const id of posed.keys()) if (!slots.some(entity => entity.id === id)) posed.delete(id);
    for (const id of stills.keys()) if (!slots.some(entity => entity.id === id)) stills.delete(id);
  }
  // The frame times the colour (SpriteRenderer.color): multiply darkens each channel, destination-in gives back the sprite's own alpha.
  function tinted(image, rect, css) {
    let byRect = tints.get(image);
    if (!byRect) tints.set(image, byRect = new WeakMap());
    let byColor = byRect.get(rect);
    if (!byColor) byRect.set(rect, byColor = new Map());
    let canvas = byColor.get(css);
    if (canvas) return canvas;
    if (tintCount >= TINTS_MAX) { tints = new WeakMap(); tintCount = 0; tints.set(image, byRect = new WeakMap()); byRect.set(rect, byColor = new Map()); }
    const [sx, sy, w, h] = rect;
    canvas = makeCanvas(w, h);
    const g = canvas.getContext('2d');
    if (g) {
      g.drawImage(image, sx, sy, w, h, 0, 0, w, h);
      g.globalCompositeOperation = 'multiply'; g.fillStyle = css; g.fillRect(0, 0, w, h);
      g.globalCompositeOperation = 'destination-in'; g.drawImage(image, sx, sy, w, h, 0, 0, w, h);
    }
    byColor.set(css, canvas); tintCount++;
    return canvas;
  }
  function drawShadow(ctx, x, y, scale) {
    ctx.drawImage(shadowTexture(), x - SHADOW.rx * scale, y - SHADOW.ry * scale, SHADOW.rx * 2 * scale, SHADOW.ry * 2 * scale);
  }
  // drawMark draws `marking` (set by the body loop): a player with no body yet still shows its state colour and alpha.
  function drawMark(ctx, x, y, scale) {
    const cue = marking?.cue, image = cue?.tint ? tinted(markTexture(), MARK_RECT, cue.tint) : markTexture(), before = ctx.globalAlpha;
    if (cue && cue.alpha !== 1) ctx.globalAlpha = before * cue.alpha;
    ctx.drawImage(image, x - MARK.half * scale, y - (MARK.lift + MARK.half) * scale, MARK.half * 2 * scale, MARK.half * 2 * scale);
    ctx.globalAlpha = before;
  }

  return {
    // The monster's side of ATTACK_ACT. The player's side is the hero's (odin-a0-combat), another PC has no body yet (S12).
    onCue(cue) {
      if (!liveOdinCue(cue)) return;
      const facts = cue.facts;
      // Legacy's delayed hurt and death close over the old object: what began before this body came in is not this body's.
      const from = Date.parse(cue.occurredAt);
      if (from < born.get(cue.entity)) return;
      // Every kind alike (Entity.js:590-700): the source's own Legacy entity turns to a target on screen and takes the attack's setAction;
      // a skill takes no turn (onEntityUseSkillToAttack:1547-1741); the hurt is the target's impendingAttack (:2817-2834).
      if (cue.kind === 'motion') {
        const source = onScreen(cue.entity), target = onScreen(facts.t);
        if (cue.action === 'skill') source?.odinSkill?.(target, cue);
        else source?.odinAttack?.(target, cue);
      } else if (cue.kind === 'hurt') onScreen(cue.entity)?.odinHurt?.(cue);
      if (cue.kind === 'motion' && facts.sk === 'mob') {
        if (cue.action === 'skill') {
          // Entity.js:1600: a dead one takes no skill action. Its SIT half is always true of a monster: ACTION.SIT is -1 and setAction never leaves -1 (EntityAction.js:115-117).
          const form = motions.get(cue.entity)?.action === 'die' ? null : skillForm(cue.skill);
          if (form) motions.set(cue.entity, skillStep({form, from, attackHold:Math.max(Math.min(SKILL_HOLD_MAX_MS, Number(facts.amo) || 0), SKILL_HOLD_MIN_MS)}, 0, cue.t));
          return;
        }
        motions.set(cue.entity, {action:cue.action, t:cue.t, speed:cue.speed, hold:cue.until ?? 0, from});
      } else if (cue.kind === 'hurt' && facts.tk === 'mob') {
        if (motions.get(cue.entity)?.action !== 'die') motions.set(cue.entity, {action:'hurt', t:cue.t, next:cue.next, from});
      } else if (cue.kind === 'die') {
        motions.set(cue.entity, {action:'die', t:cue.t, from});
      }
    },
    draw(ctx, t, view, {pxPerCell, feet, paintHero, heroShadow}) {
      askSkillTables();
      const entities = view.entities, selfId = view.selfId;
      const self = entities.find(entity => entity.id === selfId);
      // The ground's own projection, read per frame from its classic script (index.html, before the eye): importing it here would make it part of app.js's boot import (ROBROWSER-MAP rule 4).
      // It is linear, so one call covers every entity with no object per entity. No ground, no sight: there is no scale to stand on, and no second copy of it here.
      const cell = globalThis.roOdinGround?.project(1, 1, pxPerCell);
      present = entities; // in sight is on screen (EntityManager holds what sight holds), drawn or not
      if (!self || !cell) { paintHero(odinSpriteScale(pxPerCell, null), self?.identity ?? null); return; }
      const list = ordered(entities);
      const screenX = entity => (entity.x - self.x) * cell.x, screenY = entity => feet + (entity.y - self.y) * cell.y;
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      // All shadows first: a neighbour's never lands on a body (EntityRender.js:372-383 zIndex -1).
      for (const entity of list) {
        // The die cue is already action === DIE (EntityRender.js:371), before sight's own out.
        if (!odinShadowVisible(entity) || motions.get(entity.id)?.action === 'die' || (entity === self && !heroShadow)) continue;
        // EntityRender.js:129 renders an entity, its shadow included (:370-383), only while effectColor[3] is not 0: a hidden one has neither.
        // Not isVisible (EntityState.js:539, aura and AI only): the viewer's Clairvoyance shows a hidden body black at alpha 1.
        if (entity !== self && entity.cue?.alpha === 0) continue;
        if (entity.opacity < 1) ctx.globalAlpha = entity.opacity;
        drawShadow(ctx, screenX(entity), screenY(entity), odinSpriteScale(pxPerCell, entity.cls));
        if (entity.opacity < 1) ctx.globalAlpha = 1;
      }
      for (const entity of list) {
        const scale = odinSpriteScale(pxPerCell, entity.cls);
        if (entity === self) { paintHero(scale, self.identity); continue; }
        if (entity.cue?.alpha === 0) continue; // EntityRender.js:129: no body while effectColor[3] is 0
        marking = entity;
        if (entity.opacity < 1) ctx.globalAlpha = entity.opacity;
        if (entity.kd === 'mob') drawBody(ctx, entity, screenX(entity), screenY(entity), scale, t, view.at);
        else drawMark(ctx, screenX(entity), screenY(entity), scale);
        if (entity.opacity < 1) ctx.globalAlpha = 1;
      }
      marking = null;
      ctx.restore();
    },
    // A new character or session: nobody's motion carries over. Persistent units stop on the eye armed for this present.
    // Only an eye that can stop replaces the held one, so a present without one still leaves forget the eye that placed the units.
    armSkillEye(eye) { if (eye && typeof eye.stop === 'function') skillEye = eye; },
    reset: forget,
    // S16-B: what the state book holds (tinted frames, poses and stops taken): all 0 once the eye closed.
    // Sight events the store already applied (cast / use / gnd / unit). Called once a frame; skillCues runs only when the event object changes.
    // Legacy plays cast/use/ground when the packet arrives (Entity.js onEntityCastSkill / onEntityUseSkill / Skill.js:142), not when the
    // screen opens onto a store that already holds them. The first present after open or forget only records those three.
    // A skill unit is created when its packet arrives (Entity.js:1524-1525 onSkillAppear → EffectManager.spamSkillZone).
    // spamSkillZone removes that uid first (EffectManager.js:902). Disappear is Entity.js:1533-1536 onSkillDisapear.
    presentSkillSight(view, eye, t) {
      if (!view || !eye || typeof eye.effect !== 'function') return 0;
      askSkillTables(); // Present needs the table before it releases the hold. Draw asks on its own.
      if (!globalThis.roOdinSkillTables) return 0;
      let calls = 0;
      const holding = holdSkills;
      if (holding) holdSkills = false;
      if (Array.isArray(view.events)) calls += playListed(view.events, view, eye, t);
      const entities = view.entities;
      if (entities) for (let i = 0; i < entities.length; i++) {
        const row = entities[i];
        if (holding) {
          note(castSeen, row.id, row.cast);
          note(useSeen, row.id, row.use);
          note(gndSeen, row.id, row.gnd);
        } else {
          calls += watch(castSeen, row.id, row.cast, view, eye, t);
          calls += watch(useSeen, row.id, row.use, view, eye, t);
          calls += watch(gndSeen, row.id, row.gnd, view, eye, t);
        }
      }
      unitGen++;
      const units = view.units;
      if (units) for (let i = 0; i < units.length; i++) calls += watchUnit(units[i], view, eye, t);
      if (unitSeen.size) endUnits(eye);
      return calls;
    },
    stats: () => ({ tints: tintCount, posed: posed.size, stills: stills.size }),
    // Closed eye: the pre-composed textures go too (ROBROWSER-MAP rule 4).
    close() {
      forget();
      shadow = null; mark = null; tints = new WeakMap(); tintCount = 0; // the tinted frames go with the eye (ROBROWSER-MAP rule 4)
      if (skillTablesFailed) { skillTablesAsked = false; skillTablesFailed = false; }
    },
  };
}
