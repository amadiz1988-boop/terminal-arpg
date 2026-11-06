// G8L-211 S11-B: one frame of Native's sight, drawn the way the client draws it around the player at the world origin.
// Presentation only: no RAF, timer, fetch or DOM read; the shell calls draw with its clock, and cues only record what the next frame shows.
// Legacy 00018f7: scale Renderer/SpriteRenderer.js:96, Renderer/Entity/EntityView.js:270; shadow EntityRender.js:371; order Renderer/EntityManager.js:307,:437;
// motion Engine/MapEngine/Entity.js:700,:870-878,:1474-1476,:2820-2826; end of an action EntityRender.js:1044-1049; walk frames EntityRender.js:894.
import { liveOdinCue, monsterFrame } from './odin-combat-scene.mjs';
import { lookTo } from './odin-entities.js';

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
const STAND_FRAME_MS = 100; // manifest stand delay when a monster's atlas has none (odin-combat-scene monsterFrame)
const SKILL_HOLD_MIN_MS = 400, SKILL_HOLD_MAX_MS = 9999; // DB/Skills/SkillAction.js makeGenericSkillAction, Entity.js:1540 attackMT cap
const WALK_DELAY_BASE = 150; // EntityRender.js:894 delay/150*speed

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
  let turns = [], slots = [], ranks = new Map(), shadow = null, mark = null;

  function forget() {
    motions.clear();
    turns = []; slots = []; ranks = new Map();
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
  // Only a change of row or an arrival or departure reorders (depthOf reads no x); every other frame reuses the last order with this frame's records.
  function ordered(entities) {
    let dirty = entities.length !== slots.length;
    for (let i = 0; !dirty && i < entities.length; i += 1) {
      const rank = ranks.get(entities[i].identity);
      dirty = !rank || rank.y !== entities[i].y;
    }
    if (!dirty) {
      for (const entity of entities) slots[ranks.get(entity.identity).i] = entity;
      return slots;
    }
    slots = [...entities].sort(farFirst);
    ranks = new Map(slots.map((entity, i) => [entity.identity, {i, y:entity.y}]));
    for (const id of motions.keys()) if (!slots.some(entity => entity.id === id)) motions.delete(id);
    return slots;
  }
  // Engine/MapEngine/Entity.js:700 and :1474-1476: both must be on screen, and a skill on itself does not turn.
  function applyTurns(entities) {
    for (const {s, t, skill} of turns) {
      if (skill && s === t) continue;
      const source = entities.find(entity => entity.id === s), target = entities.find(entity => entity.id === t);
      if (source && target) lookTo(source.identity, target.x, target.y, source.x, source.y);
    }
    turns = [];
  }
  // Where the motion ends: next is only taken at the body's last frame (EntityRender.js:1044-1049). An attack or skill delay is absolute from the
  // action (Entity.js:878, SkillAction.js), a hurt delay relative to that last frame (Entity.js:2826, EntityAction.js:82-90).
  function motionEnd(motion, monster, dir) {
    const action = monster?.actions?.[motion.action] ?? monster?.actions?.attack;
    const frames = action?.rects?.[dir]?.length ?? 1;
    const delay = motion.speed || action?.delayMs?.[dir] || STAND_FRAME_MS;
    const tail = (frames - 1) * delay;
    if (motion.action === 'hurt') return motion.t + tail + (motion.next ?? 0);
    return motion.t + Math.max(motion.hold, tail);
  }
  function pose(entity, monster, t, at, dir) {
    const motion = motions.get(entity.id);
    if (motion?.action === 'die') return motion;
    if (entity.action === 'die') return {action:'die', t:entity.deathAt === undefined ? -Infinity : t - (at - entity.deathAt)};
    let idleFrom = 0;
    if (motion) {
      const end = motionEnd(motion, monster, dir);
      if (t < end) return motion;
      idleFrom = end;
    }
    if (entity.walking) return {action:'move', t:0, speed:(monster?.actions?.move?.delayMs?.[dir] ?? 0) / WALK_DELAY_BASE * entity.spd};
    return {action:'stand', t:idleFrom};
  }
  function drawBody(ctx, entity, x, y, scale, t, at) {
    const monster = monsterOf(entity.cls), dir = entity.identity.dir;
    const image = imageOf(monster);
    if (!image) return;
    const rect = monsterFrame(monster, pose(entity, monster, t, at, dir), t, dir) ?? monsterFrame(monster, {action:'stand', t:0}, t, dir);
    if (!rect) return;
    const [sx, sy, w, h, ox, oy] = rect;
    ctx.drawImage(image, sx, sy, w, h, x - ox * scale, y - oy * scale, w * scale, h * scale);
  }
  function drawShadow(ctx, x, y, scale) {
    ctx.drawImage(shadowTexture(), x - SHADOW.rx * scale, y - SHADOW.ry * scale, SHADOW.rx * 2 * scale, SHADOW.ry * 2 * scale);
  }
  function drawMark(ctx, x, y, scale) {
    ctx.drawImage(markTexture(), x - MARK.half * scale, y - (MARK.lift + MARK.half) * scale, MARK.half * 2 * scale, MARK.half * 2 * scale);
  }

  return {
    // The monster's side of ATTACK_ACT. The player's side is the hero's (odin-a0-combat), another PC has no body yet (S12).
    onCue(cue) {
      if (!liveOdinCue(cue)) return;
      const facts = cue.facts;
      if (cue.kind === 'motion' && facts.sk === 'mob') {
        const skill = cue.action === 'skill';
        motions.set(cue.entity, {action:cue.action, t:cue.t, speed:cue.speed,
          hold:skill ? Math.max(Math.min(SKILL_HOLD_MAX_MS, Number(facts.amo) || 0), SKILL_HOLD_MIN_MS) : cue.until ?? 0});
        turns.push({s:facts.s, t:facts.t, skill});
      } else if (cue.kind === 'hurt' && facts.tk === 'mob') {
        if (motions.get(cue.entity)?.action !== 'die') motions.set(cue.entity, {action:'hurt', t:cue.t, next:cue.next});
      } else if (cue.kind === 'die') {
        motions.set(cue.entity, {action:'die', t:cue.t});
      }
    },
    draw(ctx, t, view, {pxPerCell, feet, paintHero, heroShadow}) {
      const entities = view.entities, selfId = view.selfId;
      const self = entities.find(entity => entity.id === selfId);
      if (!self) { paintHero(odinSpriteScale(pxPerCell, null)); return; }
      const list = ordered(entities);
      if (turns.length) applyTurns(entities);
      const screenX = entity => (entity.x - self.x) * pxPerCell, screenY = entity => feet - (entity.y - self.y) * pxPerCell;
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      // All shadows first: a neighbour's never lands on a body (EntityRender.js:372-383 zIndex -1).
      for (const entity of list) {
        if (!odinShadowVisible(entity) || (entity === self && !heroShadow)) continue;
        if (entity.opacity < 1) ctx.globalAlpha = entity.opacity;
        drawShadow(ctx, screenX(entity), screenY(entity), odinSpriteScale(pxPerCell, entity.cls));
        if (entity.opacity < 1) ctx.globalAlpha = 1;
      }
      for (const entity of list) {
        const scale = odinSpriteScale(pxPerCell, entity.cls);
        if (entity === self) { paintHero(scale); continue; }
        if (entity.opacity < 1) ctx.globalAlpha = entity.opacity;
        if (entity.kd === 'mob') drawBody(ctx, entity, screenX(entity), screenY(entity), scale, t, view.at);
        else drawMark(ctx, screenX(entity), screenY(entity), scale);
        if (entity.opacity < 1) ctx.globalAlpha = 1;
      }
      ctx.restore();
    },
    // A new character or session: nobody's motion carries over.
    reset: forget,
    // Closed eye: the pre-composed textures go too (ROBROWSER-MAP rule 4).
    close() {
      forget();
      shadow = null; mark = null;
    },
  };
}
