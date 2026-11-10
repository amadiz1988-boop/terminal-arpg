// G8L-211 S11-B (M36): every decision of the code this package wrote, deleted and changed, must turn the public tests red. Mutants live in memory (C8).
// A ✖ under a mutant is that mutant being caught, not a new red; this file's own verdict is the only result.
import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import os from 'node:os';
import {after, test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {closeSharedBrowser, openSightPage} from './lib/odin-sight-browser.mjs';
import {VIEW_SCENARIOS, installWorld} from './lib/odin-sight-view-scenarios.mjs';
import {REVIEW_NODE_MUTANTS, REVIEW_BROWSER_MUTANTS, REVIEW_EQUIVALENT} from './fixtures/odin-sight-view-review-mutants.mjs';

const dash = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const hook = new URL('./fixtures/odin-sight-view-mutation-hook.mjs', import.meta.url).href;
const firstKill = new URL('./fixtures/odin-sight-view-first-kill.mjs', import.meta.url).href;
const targets = ['./test-odin-sight-view.mjs', './test-odin-sight-view-interaction.mjs', './test-odin-sight-view-legacy-rules.mjs', './test-odin-sight-view-survivors.mjs', './test-odin-sight-view-review-r2.mjs'].map(file => fileURLToPath(new URL(file, import.meta.url)));
const VIEW = 'odin-sight-view.mjs', STORE = 'odin-entities.js', COMBAT = 'odin-combat-view.mjs', SCENE = 'odin-combat-scene.mjs', A0 = 'odin-a0-combat.mjs';
// [what changes, file, anchor, replacement]
// Not mutated, proved equivalent: lookTo's last `entity.headDir = 0` (Entity.js:691-692 as is; only reached with head already 0).
const NODE_MUTANTS = [
  // scale
  ['baby: delete', VIEW, `* (BABY.has(cls) ? BABY_SCALE : 1)`, ``],
  ['baby: everyone', VIEW, `BABY.has(cls) ? BABY_SCALE : 1`, `BABY_SCALE`],
  ['scale: one to one', VIEW, `return pxPerCell / SPRITE_PX_PER_CELL *`, `return 1 *`],
  // shadow rule
  ['shadow: dead keep it', VIEW, `entity.action !== 'die' && `, ``],
  ['shadow: dead inverted', VIEW, `entity.action !== 'die' && `, `entity.action === 'die' && `],
  ['shadow: sitting keep it', VIEW, `entity.action !== 'sit' && `, ``],
  ['shadow: sitting inverted', VIEW, `entity.action !== 'sit' && `, `entity.action === 'sit' && `],
  ['shadow: warp keeps it', VIEW, ` && entity.cls !== NO_SHADOW_CLASS`, ``],
  ['shadow: wrong class', VIEW, `const NO_SHADOW_CLASS = 45;`, `const NO_SHADOW_CLASS = 46;`],
  ['shadow: self always', VIEW, `(entity === self && !heroShadow)`, `false`],
  ['shadow: self never', VIEW, `(entity === self && !heroShadow)`, `entity === self`],
  ['shadow: size', VIEW, `const SHADOW = {rx:20,ry:6,`, `const SHADOW = {rx:40,ry:6,`],
  // order
  ['order: near first', VIEW, `depthOf(b) - depthOf(a)`, `depthOf(a) - depthOf(b)`],
  ['order: tie break gone', VIEW, `entity.y + (entity.id % 100) / 1000`, `entity.y`],
  ['order: tie break reversed', VIEW, `entity.y + (entity.id % 100) / 1000`, `entity.y - (entity.id % 100) / 1000`],
  ['order: count not watched', VIEW, `let dirty = entities.length < slots.length;`, `let dirty = false;`],
  ['order: motions of the departed kept', VIEW, `for (const id of motions.keys()) if (!slots.some(entity => entity.id === id)) motions.delete(id);`, ``],
  ['order: every motion dropped', VIEW, `if (!slots.some(entity => entity.id === id)) motions.delete(id);`, `motions.delete(id);`],
  // textures
  ['texture: shadow every time', VIEW, `if (shadow) return shadow;`, ``],
  ['texture: mark every time', VIEW, `if (mark) return mark;`, ``],
  ['texture: shadow needs a context', VIEW, `if (g) { g.fillStyle = SHADOW.fill;`, `{ g.fillStyle = SHADOW.fill;`],
  ['texture: mark needs a context', VIEW, `if (g) { g.fillStyle = MARK.fill;`, `{ g.fillStyle = MARK.fill;`],
  // body
  ['body: no atlas guard', VIEW, `if (!image) return;`, ``],
  ['body: missing action vanishes', VIEW, ` ?? monsterFrame(monster, {action:'stand', t:0}, t, dir);`, `;`],
  ['body: not scaled offset', VIEW, `x - ox * scale, y - oy * scale, w * scale, h * scale`, `x - ox, y - oy, w * scale, h * scale`],
  ['body: not scaled size', VIEW, `x - ox * scale, y - oy * scale, w * scale, h * scale`, `x - ox * scale, y - oy * scale, w, h`],
  // draw
  ['draw: x not from the player', VIEW, `(entity.x - self.x) * cell.x`, `entity.x * cell.x`],
  ['draw: y not flipped', VIEW, `feet + (entity.y - self.y) * cell.y`, `feet - (entity.y - self.y) * cell.y`],
  ['draw: no feet', VIEW, `feet + (entity.y - self.y) * cell.y`, `(entity.y - self.y) * cell.y`],
  ['draw: body fade lost', VIEW, `        if (entity.opacity < 1) ctx.globalAlpha = entity.opacity;\n        if (entity.kd === 'mob')`, `        if (entity.kd === 'mob')`],
  ['draw: shadow fade lost', VIEW, `        if (entity.opacity < 1) ctx.globalAlpha = entity.opacity;\n        drawShadow`, `        drawShadow`],
  ['draw: body fade leaks', VIEW, `else drawMark(ctx, screenX(entity), screenY(entity), scale);\n        if (entity.opacity < 1) ctx.globalAlpha = 1;`, `else drawMark(ctx, screenX(entity), screenY(entity), scale);`],
  ['draw: shadow fade leaks', VIEW, `odinSpriteScale(pxPerCell, entity.cls));\n        if (entity.opacity < 1) ctx.globalAlpha = 1;`, `odinSpriteScale(pxPerCell, entity.cls));`],
  ['draw: player out of turn', VIEW, `if (entity === self) { paintHero(scale); continue; }`, `if (entity === self) continue;`],
  ['draw: pc as monster', VIEW, `if (entity.kd === 'mob') drawBody`, `if (true) drawBody`],
  ['draw: monster as pc', VIEW, `if (entity.kd === 'mob') drawBody`, `if (false) drawBody`],
  // cues
  ['cue: dead cue accepted', VIEW, `if (!liveOdinCue(cue)) return;`, ``],
  ['cue: late accepted', SCENE, ` && !cue.late`, ``],
  ['cue: historical accepted', SCENE, ` && !cue.historical`, ``],
  ['cue: bad time accepted', SCENE, `Number.isFinite(cue?.t) && `, ``],
  ['cue: bad occurrence accepted', SCENE, ` && Number.isFinite(Date.parse(cue.occurredAt))`, ``],
  ['cue: any hurt', VIEW, `cue.kind === 'hurt' && facts.tk === 'mob'`, `cue.kind === 'hurt'`],
  ['cue: no hurt', VIEW, `cue.kind === 'hurt' && facts.tk === 'mob'`, `false`],
  // lifecycle of this view
  ["close: forgets nothing","odin-sight-view.mjs","      forget();\n",""],
  ['close: shadow kept', VIEW, `shadow = null; mark = null;`, `mark = null;`],
  // store
  ['walk: east is west', STORE, `(-Math.atan2(dy, dx) / (Math.PI / 4) + 6)`, `(Math.atan2(dy, dx) / (Math.PI / 4) + 6)`],
  ['walk: no wrap', STORE, `% 8 + 8) % 8) % 8;`, `) % 8);`],
  ['walk: floor, not round', STORE, `Math.round(((-Math.atan2`, `Math.floor(((-Math.atan2`],
  ['walk: eight stays eight', STORE, `+ 8) % 8) % 8;`, `+ 8) % 8);`],
  ['walk: keeps the packet dir', STORE, `if (tx !== fx || ty !== fy) { entity.dir = walkDirection(tx - fx, ty - fy); entity.headDir = 0; }`, ``],
  ['walk: own cell turns', STORE, `if (tx !== fx || ty !== fy) {`, `{`],
  ['walk: x only', STORE, `if (tx !== fx || ty !== fy) {`, `if (tx !== fx) {`],
  ['walk: y only', STORE, `if (tx !== fx || ty !== fy) {`, `if (ty !== fy) {`],
  ['walk: head stays turned', STORE, `entity.dir = walkDirection(tx - fx, ty - fy); entity.headDir = 0;`, `entity.dir = walkDirection(tx - fx, ty - fy);`],
  ['walking: always', STORE, `walking: k < 1, walked`, `walking: true, walked`],
  ['walking: never', STORE, `walking: k < 1, walked`, `walking: false, walked`],
  ['walking: at the end too', STORE, `walking: k < 1, walked`, `walking: k <= 1, walked`],
  ['look: no rounding', STORE, `const x = Math.round(toX - fromX), y = Math.round(toY - fromY);`, `const x = toX - fromX, y = toY - fromY;`],
  ['look: table east', STORE, `(y >= 1 ? 5 : y === 0 ? 6 : 7)`, `(y >= 1 ? 7 : y === 0 ? 6 : 5)`],
  ['look: table north', STORE, `x === 0 ? (y >= 1 ? 4 : 0)`, `x === 0 ? (y >= 1 ? 0 : 4)`],
  ['look: table west', STORE, `(y >= 1 ? 3 : y === 0 ? 2 : 1)`, `(y >= 1 ? 1 : y === 0 ? 2 : 3)`],
  ['look: same direction keeps the head', STORE, `if (entity.dir === dir) { entity.headDir = 0; return; }`, `if (entity.dir === dir) return;`],
  ['look: same direction falls through', STORE, `if (entity.dir === dir) { entity.headDir = 0; return; }`, ``],
  ['look: finish with head 2 gone', STORE, `(turn === -3 && head === 2) || `, ``],
  ['look: finish with head 1 gone', STORE, ` || (turn === 3 && head === 1)`, ``],
  ['look: finish keeps the head', STORE, `{ entity.dir = dir; entity.headDir = 0; }\n  else if (turn >= -3`, `{ entity.dir = dir; }\n  else if (turn >= -3`],
  ['look: left lag gone', STORE, `else if (turn >= -3 && turn <= -1) { entity.dir = (dir + 9) % 8; entity.headDir = 2; }`, `else if (turn >= -3 && turn <= -1) { entity.dir = dir; entity.headDir = 2; }`],
  ['look: left head gone', STORE, `entity.dir = (dir + 9) % 8; entity.headDir = 2; }`, `entity.dir = (dir + 9) % 8; }`],
  ['look: left range', STORE, `turn >= -3 && turn <= -1`, `turn >= -2 && turn <= -1`],
  ['look: right lag gone', STORE, `else if (turn >= 1 && turn <= 3) { entity.dir = (dir + 7) % 8; entity.headDir = 1; }`, `else if (turn >= 1 && turn <= 3) { entity.dir = dir; entity.headDir = 1; }`],
  ['look: right head gone', STORE, `entity.dir = (dir + 7) % 8; entity.headDir = 1; }`, `entity.dir = (dir + 7) % 8; }`],
  ['look: right range', STORE, `turn >= 1 && turn <= 3`, `turn >= 1 && turn <= 2`],
  ['look: opposite head 2', STORE, `else if (head === 2) entity.dir = (dir + 9) % 8;\n`, ``],
  ['look: opposite head 1', STORE, `else if (head === 1) entity.dir = (dir + 7) % 8;\n`, ``],
  // combat view
  ['view: world never drawn', COMBAT, `    if(view) {\n      seen=view.entities;`, `    if(false) {\n      seen=view.entities;`],
  ['view: no remembered positions', COMBAT, `      seen=view.entities;\n`, ``],
  ['view: player has no own shadow', COMBAT, `sightStage.heroShadow=hero?.ready?.()===true`, `sightStage.heroShadow=false`],
  ['view: player always has one', COMBAT, `sightStage.heroShadow=hero?.ready?.()===true`, `sightStage.heroShadow=true`],
  ['view: the old scale on the schematic spot', COMBAT, `stage.pxPerCell-ox*scale,stage.feet-oy*scale,w*scale,height*scale`, `stage.pxPerCell-ox,stage.feet-oy,w,height`],
  ['view: player off the origin', COMBAT, `const position={x:0,y:0,scale:1},`, `const position={x:-19,y:0,scale:1},`],
  ['view: player scale dropped', COMBAT, `    position.scale=scale;\n`, ``],
  ['view: cues not for the world', COMBAT, `    world.onCue(cue);\n`, ``],
  ['view: motions outlive a character', COMBAT, `hero?.reset();world.reset();seen=null;`, `hero?.reset();seen=null;`],
  ['view: positions outlive a close', COMBAT, `hero?.reset();world.reset();seen=null;`, `hero?.reset();world.reset();`],
  ['view: sight positions unused', COMBAT, `positionOf:id => seenAt(id) ?? heroOptions.positionOf?.(id) ?? null`, `positionOf:id => heroOptions.positionOf?.(id) ?? null`],
  ['view: page positions unused', COMBAT, `positionOf:id => seenAt(id) ?? heroOptions.positionOf?.(id) ?? null`, `positionOf:id => seenAt(id) ?? null`],
  ['view: position x only', COMBAT, `return entity?{x:entity.x,y:entity.y}:null;`, `return entity?{x:entity.x,y:0}:null;`],
  ["manifest: failure remembered","odin-combat-view.mjs","() => {manifestTask=null;}","() => {}"],
  ["manifest: asked every open","odin-combat-view.mjs","(manifestTask??=Promise","(manifestTask=Promise"],
  ["close: atlases kept","odin-combat-view.mjs","activeSince=Infinity;images.clear();world.close();","activeSince=Infinity;world.close();"],
  ["close: world kept","odin-combat-view.mjs","activeSince=Infinity;images.clear();world.close();","activeSince=Infinity;images.clear();"],
  ['atlas: any path', COMBAT, `if(!monster?.file || !/^[a-z0-9_-]+\\.png$/i.test(monster.file))return null;`, `if(!monster?.file)return null;`],
  ['atlas: eviction back', COMBAT, `const record={image:null};images.set(url,record);\n`, `const record={image:null};images.set(url,record);if(images.size>8)images.delete(images.keys().next().value);\n`],
  // shared code touched
  ["a0: ready before its snapshot","odin-a0-combat.mjs","ready:() => snapshot!==null","ready:() => true"],
  ['a0: scale fixed', A0, `{scale:.5,action,dir:direction,frame,...position}`, `{action,dir:direction,frame,...position,scale:.5}`],
  // R1: the review's survivors, by its id
  ['v06 baby: last id', VIEW, `4242,4244]`, `4242]`],
  ['v07 baby: row start', VIEW, `4096,4097,`, `4097,`],
  ['v22 order: tie bigger than a row', VIEW, `(entity.id % 100) / 1000`, `(entity.id % 100) / 10`],
  ['v51 turn: self skipped', VIEW, `for (const {s, t} of turns) {`, `for (const {s, t} of turns) { if (s === t) continue;`],
  ['v61 end: frames default', VIEW, `action?.rects?.[dir]?.length ?? 1;`, `action?.rects?.[dir]?.length ?? 4;`],
  ['v64 end: fallback delay', VIEW, `const STAND_FRAME_MS = 100;`, `const STAND_FRAME_MS = 70;`],
  ['v77 pose: no time of death', VIEW, `entity.deathAt === undefined ? -Infinity :`, `entity.deathAt === undefined ? 0 :`],
  ['v85 frame: walk delay default', SCENE, `(action.delayMs?.[dir] || 1))%frames`, `(action.delayMs?.[dir] || 100))%frames`],
  ['v92 body: no rect', VIEW, `    if (!rect) return;\n`, ``],
  ['v100 mark: x not scaled', VIEW, `x - MARK.half * scale`, `x - MARK.half`],
  ['v101 mark: no lift', VIEW, `(MARK.lift + MARK.half) * scale`, `MARK.half * scale`],
  ['v118 cue: no amo', VIEW, `Number(facts.amo) || 0)`, `Number(facts.amo))`],
  ['v135 draw: no save', VIEW, `      ctx.save();\n`, ``],
  ['v136 draw: smoothing kept', VIEW, `      ctx.imageSmoothingEnabled = false;\n`, ``],
  ['v137 draw: no restore', VIEW, `      ctx.restore();\n`, ``],
  ['v153 close: mark kept', VIEW, `shadow = null; mark = null;`, `shadow = null;`],
  ['e09 look: x floors', STORE, `const x = Math.round(toX - fromX), y`, `const x = Math.floor(toX - fromX), y`],
  ['e10 look: y floors', STORE, `y = Math.round(toY - fromY);`, `y = Math.floor(toY - fromY);`],
  ['c13 atlas: capitals refused', COMBAT, `/^[a-z0-9_-]+\\.png$/i`, `/^[a-z0-9_-]+\\.png$/`],
  ['c15 view: feet fixed', COMBAT, `position.y=stage.feet;`, `position.y=18;`],
  ['c17 view: empty lane is schematic', COMBAT, `    if(view) {\n      seen=view.entities;`, `    if(view?.entities?.length) {\n      seen=view.entities;`],
  ['s06 stage: hero off the origin', SCENE, `hero:{x:0,y:18}`, `hero:{x:-19,y:18}`],
  // MAJOR 1: turning
  ['turn: a skill queues one', VIEW, `          return;\n        }\n        motions.set(cue.entity, {action:cue.action,`, `          turns.push({s:facts.s, t:facts.t});\n          return;\n        }\n        motions.set(cue.entity, {action:cue.action,`],
  ['turn: a plain attack queues none', VIEW, `        turns.push({s:facts.s, t:facts.t});\n`, ``],
  ['turn: unseen pair', VIEW, `if (source && target) lookTo(`, `lookTo(`],
  ['turn: unseen target', VIEW, `if (source && target) lookTo(`, `if (source) lookTo(`],
  ['turn: unseen source', VIEW, `if (source && target) lookTo(`, `if (target) lookTo(`],
  ['turn: repeated each frame', VIEW, `    turns.length = 0;\n  }\n  // Where`, `  }\n  // Where`],
  ['turn: from the walk start, not where it is', VIEW, `target.y, source.x, source.y);`, `target.y, source.identity.x, source.identity.y);`],
  ['turn: not applied', VIEW, `      applyTurns(entities);\n`, ``],
  ['turn: carried over a blocked lane', VIEW, `if (!self || !cell) { turns.length = 0; paintHero`, `if (!self || !cell) { paintHero`],
  ['draw: nobody home still draws', VIEW, `if (!self || !cell) { turns.length = 0; paintHero(odinSpriteScale(pxPerCell, null)); return; }`, ``],
  ['draw: nobody home no player', VIEW, `if (!self || !cell) { turns.length = 0; paintHero(odinSpriteScale(pxPerCell, null)); return; }`, `if (!self || !cell) return;`],
  // R2: the ground's projection, the one camera. Each line alone; the old hand-written Y is what most of them put back.
  ['ground: Y_SCALE gone', VIEW, `screenY = entity => feet + (entity.y - self.y) * cell.y`, `screenY = entity => feet - (entity.y - self.y) * cell.x`],
  ['ground: the call deleted, flat', VIEW, `const cell = globalThis.roOdinGround?.project(1, 1, pxPerCell);`, `const cell = {x:pxPerCell, y:-pxPerCell};`],
  ['ground: the call deleted, a second copy of the tilt', VIEW, `const cell = globalThis.roOdinGround?.project(1, 1, pxPerCell);`, `const cell = {x:pxPerCell, y:-pxPerCell * 0.766044443};`],
  ['ground: the stage scale not passed', VIEW, `roOdinGround?.project(1, 1, pxPerCell)`, `roOdinGround?.project(1, 1)`],
  ['ground: y of the wrong cell', VIEW, `roOdinGround?.project(1, 1, pxPerCell)`, `roOdinGround?.project(1, 0, pxPerCell)`],
  ['ground: x of the wrong cell', VIEW, `roOdinGround?.project(1, 1, pxPerCell)`, `roOdinGround?.project(0, 1, pxPerCell)`],
  ['ground: x hand-written', VIEW, `screenX = entity => (entity.x - self.x) * cell.x`, `screenX = entity => (entity.x - self.x) * pxPerCell`],
  ['ground: y sign', VIEW, `feet + (entity.y - self.y) * cell.y`, `feet + (self.y - entity.y) * cell.y`],
  ['ground: throws without it', VIEW, `globalThis.roOdinGround?.project(`, `globalThis.roOdinGround.project(`],
  ['ground: no guard', VIEW, `if (!self || !cell) {`, `if (!self) {`],
  ['ground: no self guard', VIEW, `if (!self || !cell) {`, `if (!cell) {`],
  ['ground: without it nothing at all', VIEW, `if (!self || !cell) { turns.length = 0; paintHero(odinSpriteScale(pxPerCell, null)); return; }`, `if (!cell) return;\n      if (!self) { turns.length = 0; paintHero(odinSpriteScale(pxPerCell, null)); return; }`],
  ['ground: a turn kept while it is missing', VIEW, `if (!self || !cell) { turns.length = 0; paintHero`, `if (!cell) { paintHero(odinSpriteScale(pxPerCell, null)); return; }\n      if (!self) { turns.length = 0; paintHero`],
  ['ground: brought by the view at boot', VIEW, `const SPRITE_PX_PER_CELL = 35;`, `import './odin-ground.js';\nconst SPRITE_PX_PER_CELL = 35;`],
  ['ground: only the body moves, the shadow keeps the old y', VIEW, `drawShadow(ctx, screenX(entity), screenY(entity),`, `drawShadow(ctx, screenX(entity), feet - (entity.y - self.y) * pxPerCell,`],
  ['ground: only the shadow moves, the body keeps the old y', VIEW, `drawBody(ctx, entity, screenX(entity), screenY(entity),`, `drawBody(ctx, entity, screenX(entity), feet - (entity.y - self.y) * pxPerCell,`],
  ['ground: the mark keeps the old y', VIEW, `else drawMark(ctx, screenX(entity), screenY(entity), scale);`, `else drawMark(ctx, screenX(entity), feet - (entity.y - self.y) * pxPerCell, scale);`],
  ['ground: the sprite squashed with it', VIEW, `y - oy * scale, w * scale, h * scale);`, `y - oy * scale, w * scale, h * scale * 0.766044443);`],
  ['ground: the module\'s own tilt changed', 'odin-ground.js', `const Y_SCALE = 0.766044443`, `const Y_SCALE = 1`],
  // MAJOR 2: the skill's action
  ['skill: every name is attack', VIEW, `name === 'ATTACK' ? 'attack' : 'stand'`, `'attack'`],
  ['skill: every name is stand', VIEW, `name === 'ATTACK' ? 'attack' : 'stand'`, `'stand'`],
  ['skill: table ignored', VIEW, `Object.hasOwn(tables.actionFormOf, skill) ? tables.actionFormOf[skill] : tables.actionFormDefault`, `tables.actionFormDefault`],
  ['skill: unlisted is nothing', VIEW, `Object.hasOwn(tables.actionFormOf, skill) ? tables.actionFormOf[skill] : tables.actionFormDefault`, `tables.actionFormOf[skill] ?? null`],
  ['skill: false is the default', VIEW, `return index === null ? null : tables.actionForms[index];`, `return tables.actionForms[index ?? tables.actionFormDefault];`],
  ['table: at boot', VIEW, `const SPRITE_PX_PER_CELL = 35;`, `import './odin-skill-tables.generated.js';\nconst SPRITE_PX_PER_CELL = 35;`],
  ['table: never asked', VIEW, `      askSkillTables();\n`, ``],
  ['table: a cue before it throws', VIEW, `  if (!tables) return null;\n`, ``],
  ['table: failing to load is unhandled', VIEW, `import('./odin-skill-tables.generated.js').catch(() => { skillTablesFailed = true; });`, `import('./odin-skill-tables.generated.js');`],
  ['skill: speed lost', VIEW, `return {action:mobAction(action), t, speed, repeat,`, `return {action:mobAction(action), t, repeat,`],
  ['skill: repeat lost', VIEW, `t, speed, repeat, play, frame, length, hold`, `t, speed, play, frame, length, hold`],
  ['skill: play lost', VIEW, `t, speed, repeat, play, frame, length, hold`, `t, speed, repeat, frame, length, hold`],
  ['skill: frame lost', VIEW, `t, speed, repeat, play, frame, length, hold`, `t, speed, repeat, play, length, hold`],
  ['skill: length lost', VIEW, `t, speed, repeat, play, frame, length, hold`, `t, speed, repeat, play, frame, hold`],
  ['skill: hold not attackMT', VIEW, `hold:next === 'attackMT' ? chain.attackHold : next,`, `hold:next,`],
  ['skill: fixed hold lost', VIEW, `hold:next === 'attackMT' ? chain.attackHold : next,`, `hold:chain.attackHold,`],
  ['skill: dead may swing', VIEW, `const form = motions.get(cue.entity)?.action === 'die' ? null : skillForm(cue.skill);`, `const form = skillForm(cue.skill);`],
  ['skill: nothing still set', VIEW, `if (form) motions.set(cue.entity, skillStep(`, `motions.set(cue.entity, skillStep(`],
  ['skill: floor', VIEW, `const SKILL_HOLD_MIN_MS = 400,`, `const SKILL_HOLD_MIN_MS = 300,`],
  ['skill: cap', VIEW, `SKILL_HOLD_MAX_MS = 9999;`, `SKILL_HOLD_MAX_MS = 99999;`],
  ['skill: not told apart', VIEW, `if (cue.action === 'skill') {`, `if (false) {`],
  ['skill: everything is one', VIEW, `if (cue.action === 'skill') {`, `if (true) {`],
  // end of a motion
  ['end: repeat ends', VIEW, `if (motion.repeat || motion.play === false) return Infinity;`, `if (motion.play === false) return Infinity;`],
  ['end: frozen ends', VIEW, `if (motion.repeat || motion.play === false) return Infinity;`, `if (motion.repeat) return Infinity;`],
  ['end: no attack fallback', VIEW, `monster?.actions?.[motion.action] ?? monster?.actions?.attack`, `monster?.actions?.[motion.action]`],
  ['end: frames ignored', VIEW, `const tail = (frames - 1) * delay;`, `const tail = 0;`],
  ['end: one more frame', VIEW, `const tail = (frames - 1) * delay;`, `const tail = frames * delay;`],
  ['end: cue speed ignored', VIEW, `const delay = motion.speed || action?.delayMs?.[dir] || STAND_FRAME_MS;`, `const delay = action?.delayMs?.[dir] || STAND_FRAME_MS;`],
  ['end: atlas delay ignored', VIEW, `const delay = motion.speed || action?.delayMs?.[dir] || STAND_FRAME_MS;`, `const delay = motion.speed || STAND_FRAME_MS;`],
  ['end: hurt as attack', VIEW, `if (motion.action === 'hurt') return motion.t + tail + (motion.next ?? 0);`, ``],
  ['end: hurt delay absolute', VIEW, `return motion.t + tail + (motion.next ?? 0);`, `return motion.t + Math.max(tail, motion.next ?? 0);`],
  ['end: hurt no next is not zero', VIEW, `(motion.next ?? 0)`, `(motion.next ?? 500)`],
  ['end: attack cut by attackMT', VIEW, `return motion.t + Math.max(motion.hold, tail);`, `return motion.t + motion.hold;`],
  ['end: attack ignores attackMT', VIEW, `return motion.t + Math.max(motion.hold, tail);`, `return motion.t + tail;`],
  // the chain
  ['chain: one step ends it', VIEW, `motion = next && !next.repeat ?`, `motion = false ?`],
  ['chain: repeat step taken', VIEW, `motion = next && !next.repeat ?`, `motion = next ?`],
  ['chain: step not kept', VIEW, `      motions.set(entity.id, motion);\n    }\n    return motion;`, `    }\n    return motion;`],
  ['chain: past its end', VIEW, `if (t < end) return motion;`, `return motion;`],
  ['chain: one tick long', VIEW, `if (t < end) return motion;`, `if (t <= end) return motion;`],
  ['chain: next starts at the wrong time', VIEW, `skillStep(motion.chain, motion.i + 1, end)`, `skillStep(motion.chain, motion.i + 1, t)`],
  ['chain: rest starts now', VIEW, `{rest:true, t:end}`, `{rest:true, t}`],
  ['chain: next forgets when the skill began', VIEW, `hold:next === 'attackMT' ? chain.attackHold : next, chain, i, from:chain.from}`, `hold:next === 'attackMT' ? chain.attackHold : next, chain, i}`],
  ['chain: a plain motion has no chain', VIEW, `motion.chain?.form[motion.i + 1]`, `motion.chain.form[motion.i + 1]`],
  ['chain: one step a frame', VIEW, `while (!motion.rest) {`, `if (!motion.rest) {`],
  // pose
  ['pose: a body with no motion, walk read', VIEW, `if (motion && entity.identity.walk?.t0 >= motion.from) {`, `if (entity.identity.walk?.t0 >= motion.from) {`],
  ['pose: a body with no motion, played', VIEW, `    if (motion) {
      motion = played`, `    {
      motion = played`],
  ['pose: cue death ignored', VIEW, `if (motion?.action === 'die' && (entity.deathAt === undefined || motion.t <= t - (at - entity.deathAt))) return motion;`, ``],
  ['pose: a later death replays the corpse', VIEW, `if (motion?.action === 'die' && (entity.deathAt === undefined || motion.t <= t - (at - entity.deathAt))) return motion;`, `if (motion?.action === 'die') return motion;`],
  ['pose: cue death only with no sight death', VIEW, `(entity.deathAt === undefined || motion.t <= t - (at - entity.deathAt))`, `entity.deathAt === undefined`],
  ['pose: cue death only on a corpse', VIEW, `(entity.deathAt === undefined || motion.t <= t - (at - entity.deathAt))`, `(motion.t <= t - (at - entity.deathAt))`],
  ['pose: sight death ignored', VIEW, `if (entity.action === 'die') return {action:'die', t:entity.deathAt === undefined ? -Infinity : t - (at - entity.deathAt)};`, ``],
  ['pose: corpse replays its death', VIEW, `t:entity.deathAt === undefined ? -Infinity : t - (at - entity.deathAt)`, `t:entity.deathAt === undefined ? t : t - (at - entity.deathAt)`],
  ['pose: death not from its time', VIEW, `t:entity.deathAt === undefined ? -Infinity : t - (at - entity.deathAt)`, `t:-Infinity`],
  ['pose: a new walk does not end an action', VIEW, `    if (motion && entity.identity.walk?.t0 >= motion.from) { motions.delete(entity.id); motion = null; }\n`, ``],
  ['pose: any walk ends an action', VIEW, `if (motion && entity.identity.walk?.t0 >= motion.from) {`, `if (motion && entity.identity.walk) {`],
  ['pose: a walk of the same instant does not', VIEW, `entity.identity.walk?.t0 >= motion.from`, `entity.identity.walk?.t0 > motion.from`],
  ['pose: only an older walk ends it', VIEW, `entity.identity.walk?.t0 >= motion.from`, `entity.identity.walk?.t0 <= motion.from`],
  ['pose: no walk throws', VIEW, `entity.identity.walk?.t0`, `entity.identity.walk.t0`],
  ['pose: the motion lives on though ended', VIEW, `{ motions.delete(entity.id); motion = null; }`, `{ motion = null; }`],
  ['pose: a motion ended but still drawn', VIEW, `{ motions.delete(entity.id); motion = null; }`, `{ motions.delete(entity.id); }`],
  ['pose: action past a new walk stays', VIEW, `{ motions.delete(entity.id); motion = null; }`, `{ motion = null; }`],
  ['pose: a rest is played', VIEW, `      if (!motion.rest) return motion;\n`, `      return motion;\n`],
  ['pose: walk not shown', VIEW, `if (entity.walking) return`, `if (false) return`],
  ['pose: walk always', VIEW, `if (entity.walking) return`, `if (true) return`],
  ['pose: walk by the clock', VIEW, `{action:'move', t:0, dist:entity.walked}`, `{action:'move', t:0}`],
  ['pose: stand ignores its action', VIEW, `Math.max(motion?.t ?? -Infinity, t - (at - entity.standAt))`, `t - (at - entity.standAt)`],
  ['pose: stand ignores its own clock', VIEW, `Math.max(motion?.t ?? -Infinity, t - (at - entity.standAt))`, `motion?.t ?? 0`],
  // MAJOR 3: walk frames
  ['frame: no row guard', SCENE, `  if (!frames) return null;
`, ``],
  ['frame: a skill with no row of its own', SCENE, `(motion.action==='skill' ? monster?.actions?.attack : null)`, `null`],
  ['frame: anything takes the attack row', SCENE, `(motion.action==='skill' ? monster?.actions?.attack : null)`, `monster?.actions?.attack`],
  ['frame: before it began', SCENE, `Math.floor(Math.max(0,t-motion.t)/`, `Math.floor((t-motion.t)/`],
  ['frame: delay floor', SCENE, `/Math.max(1,motion.speed || action.delayMs?.[dir] || 100))`, `/(motion.speed || action.delayMs?.[dir] || 100))`],
  ['frame: speed ignored', SCENE, `/Math.max(1,motion.speed || action`, `/Math.max(1,action`],
  ['frame: atlas delay ignored', SCENE, `motion.speed || action.delayMs?.[dir] || 100))`, `motion.speed || 100))`],
  ['frame: delay default', SCENE, `action.delayMs?.[dir] || 100))`, `action.delayMs?.[dir] || 70))`],
  ['frame: a walk read wrong is undefined', SCENE, `%frames.length] ?? null;
  const count`, `%frames.length];
  const count`],
  ['frame: a clock read wrong is undefined', SCENE, `%frames.length] ?? null;
}`, `%frames.length];
}`],
  ['frame: distance ignored', SCENE, `  if (motion.dist!==undefined) return frames[`, `  if (false) return frames[`],
  ['frame: every motion by distance', SCENE, `if (motion.dist!==undefined) return`, `if (true) return`],
  ['frame: constant', SCENE, `const WALK_DIST_TO_MOTION=4.6*0.37*4*25;`, `const WALK_DIST_TO_MOTION=150;`],
  ['frame: no wrap', SCENE, `/(action.delayMs?.[dir] || 1))%frames.length]`, `/(action.delayMs?.[dir] || 1))]`],
  ['frame: stand does not loop', SCENE, `const repeat=motion.repeat ?? motion.action==='stand';`, `const repeat=motion.repeat ?? false;`],
  ['frame: repeat flag ignored', SCENE, `const repeat=motion.repeat ?? motion`, `const repeat=motion`],
  ['frame: play ignored', SCENE, `const n=motion.play===false?0:Math.floor(`, `const n=Math.floor(`],
  ['frame: slice length ignored', SCENE, `const count=motion.length || frames.length;`, `const count=frames.length;`],
  ['frame: slice start ignored', SCENE, `+(motion.frame || 0))%frames.length]`, `)%frames.length]`],
  ['frame: row not wrapped', SCENE, `+(motion.frame || 0))%frames.length]`, `+(motion.frame || 0))]`],
  ['frame: held frame over', SCENE, `Math.min(n,count-1)`, `Math.min(n,count)`],
  ['store: no walk guard', STORE, `  if (!w) return { x: entity.x, y: entity.y, walking: false };
`, ``],
  ['store: a walk with no length walks', STORE, `duration > 0 ? clamp((at - w.t0) / duration) : 1`, `duration > 0 ? clamp((at - w.t0) / duration) : 0`],
  ['store: a walk with no length divides', STORE, `duration > 0 ? clamp((at - w.t0) / duration) : 1`, `clamp((at - w.t0) / duration)`],
  ['store: mobs do not catch up', STORE, `entity.kd === 'mob' ? Math.max(t0, at - entity.spd) : t0`, `t0`],
  ['store: everyone catches up', STORE, `entity.kd === 'mob' ? Math.max(t0, at - entity.spd) : t0`, `Math.max(t0, at - entity.spd)`],
  ['store: a mob catches up all of it', STORE, `Math.max(t0, at - entity.spd) : t0`, `t0 : t0`],
  ['store: walked lost', STORE, `walked: w.walked + cells * k, standAt`, `standAt`],
  ['store: walked is k', STORE, `walked: w.walked + cells * k,`, `walked: w.walked + k,`],
  ['store: walked ignores the route before', STORE, `walked: w.walked + cells * k,`, `walked: cells * k,`],
  ['store: diagonal one cell', STORE, `const cells = Math.max(Math.abs(dx), Math.abs(dy)) + diagonal * 0.414;`, `const cells = Math.max(Math.abs(dx), Math.abs(dy));`],
  ['store: new route keeps the distance', STORE, `walked: before?.walking ? before.walked : 0`, `walked: before ? before.walked : 0`],
  ['store: route mid-walk starts over', STORE, `walked: before?.walking ? before.walked : 0`, `walked: 0`],
  ['store: distance read after moving', STORE, `const before = entity.walk ? position(entity, at) : null;`, `const before = null;`],
  ['store: arrival keeps the old stand', STORE, `standAt: w.t0 + duration`, `standAt: entity.standAt`],
  ['store: stand clock from the start', STORE, `standAt: w.t0 + duration`, `standAt: w.t0`],
  ['store: coming in does not start it', STORE, `    entity.standAt = event.at;\n`, ``],
  ['store: a stop does not start it', STORE, `entity.walk = null; entity.standAt = event.at; break;`, `entity.walk = null; break;`],
  // MAJOR 4: a used id
  ['body: every comer is new', VIEW, `        if (slotOf.has(entity.identity)) continue;\n`, ``],
  ['body: a corpse is a new body', VIEW, `if (entity.out === undefined) {`, `{`],
  ['body: no birth', VIEW, `          born.set(entity.id, entity.at);\n`, ``],
  ['body: old motion kept', VIEW, `          if (motions.get(entity.id)?.from < entity.at) motions.delete(entity.id);\n`, ``],
  ['body: any motion dropped', VIEW, `if (motions.get(entity.id)?.from < entity.at) motions.delete(entity.id);`, `motions.delete(entity.id);`],
  ['body: old motion bound by <=', VIEW, `motions.get(entity.id)?.from < entity.at`, `motions.get(entity.id)?.from <= entity.at`],
  ['body: birth outlives the body', VIEW, `      for (const id of born.keys()) if (!slots.some(entity => entity.id === id)) born.delete(id);\n`, ``],
  ['body: a late cue lands', VIEW, `      if (from < born.get(cue.entity)) return;\n`, ``],
  ['body: a cue of the same moment is dropped', VIEW, `if (from < born.get(cue.entity)) return;`, `if (from <= born.get(cue.entity)) return;`],
  ['body: skill loses its time', VIEW, `skillStep({form, from, attackHold`, `skillStep({form, attackHold`],
  ['body: attack loses its time', VIEW, `hold:cue.until ?? 0, from});`, `hold:cue.until ?? 0});`],
  ['body: hurt loses its time', VIEW, `next:cue.next, from});`, `next:cue.next});`],
  ['body: death loses its time', VIEW, `{action:'die', t:cue.t, from}`, `{action:'die', t:cue.t}`],
  // MAJOR 5: the order
  ['order: sorts every frame', VIEW, `let dirty = entities.length < slots.length;`, `let dirty = true;`],
  ['order: new identity not watched', VIEW, `if (slot === undefined) { dirty = true; break; }`, `if (slot === undefined) continue;`],
  ['order: y not watched', VIEW, `      if (slots[slot].y !== entity.y) moved = true;\n`, ``],
  ['order: x watched instead', VIEW, `if (slots[slot].y !== entity.y) moved = true;`, `if (slots[slot].x !== entity.x) moved = true;`],
  ['order: y always moved', VIEW, `if (slots[slot].y !== entity.y) moved = true;`, `moved = true;`],
  ['order: stale records', VIEW, `      slots[slot] = entity;\n`, ``],
  ['order: frames not counted', VIEW, `    framesSinceSort += 1;\n`, ``],
  ['order: sorted each frame it moved', VIEW, `else if (moved && framesSinceSort >= SORT_EVERY_FRAMES) sortSlots();`, `else if (moved) sortSlots();`],
  ['order: sorted still', VIEW, `else if (moved && framesSinceSort >= SORT_EVERY_FRAMES) sortSlots();`, `else if (framesSinceSort >= SORT_EVERY_FRAMES) sortSlots();`],
  ['order: never again', VIEW, ` else if (moved && framesSinceSort >= SORT_EVERY_FRAMES) sortSlots();`, ``],
  ['order: period', VIEW, `const SORT_EVERY_FRAMES = 3;`, `const SORT_EVERY_FRAMES = 4;`],
  ['order: comparison off by one', VIEW, `framesSinceSort >= SORT_EVERY_FRAMES`, `framesSinceSort > SORT_EVERY_FRAMES`],
  ['order: places not kept', VIEW, `    for (let i = 0; i < slots.length; i += 1) slotOf.set(slots[i].identity, i);\n`, ``],
  ['order: frame count not reset', VIEW, `framesSinceSort = 0; moved = false;`, `moved = false;`],
  ['order: moved not reset', VIEW, `framesSinceSort = 0; moved = false;`, `framesSinceSort = 0;`],
  ['order: old slots kept', VIEW, `      slots.length = kept;\n`, ``],
  ['order: old places kept', VIEW, `      slotOf.clear();\n      sortSlots();`, `      sortSlots();`],
  // cues
  ['cue: any swing', VIEW, `cue.kind === 'motion' && facts.sk === 'mob'`, `cue.kind === 'motion'`],
  ['cue: no swing', VIEW, `cue.kind === 'motion' && facts.sk === 'mob'`, `false`],
  ['cue: hurt over death', VIEW, `if (motions.get(cue.entity)?.action !== 'die') motions.set(`, `motions.set(`],
  ['cue: no death', VIEW, `} else if (cue.kind === 'die') {`, `} else if (false) {`],
  ['cue: attack hold lost', VIEW, `speed:cue.speed, hold:cue.until ?? 0`, `speed:cue.speed, hold:0`],
  ['cue: no until', VIEW, `hold:cue.until ?? 0`, `hold:cue.until ?? 100`],
  // MINOR 2: the shadow
  ['shadow: a die cue keeps it', VIEW, ` || motions.get(entity.id)?.action === 'die' || `, ` || `],
  ['shadow: any motion takes it', VIEW, `motions.get(entity.id)?.action === 'die' ||`, `motions.has(entity.id) ||`],
  // forget
  ['forget: places kept', VIEW, `motions.clear(); born.clear(); slotOf.clear();`, `motions.clear(); born.clear();`],
  ['reset: does nothing', VIEW, `reset: forget,`, `reset() {},`],
  ['forget: motions kept', VIEW, `motions.clear(); born.clear(); slotOf.clear();`, `born.clear(); slotOf.clear();`],
  ['forget: births kept', VIEW, `motions.clear(); born.clear(); slotOf.clear();`, `motions.clear(); slotOf.clear();`],
  ['forget: turns kept', VIEW, `turns.length = 0; slots.length = 0;`, `slots.length = 0;`],
  // the generated table of a monster, as the tests read it: changing what the generator wrote changes a picture
  ['table: DEFAULT is not SKILL', 'odin-skill-tables.generated.js', `"actionFormDefault": 3`, `"actionFormDefault": 0`],
  ...REVIEW_NODE_MUTANTS,
];
// Decisions only the page can show: the shell's stage and composition.
const scenario = name => VIEW_SCENARIOS.find(row => row.name.startsWith(name));
const BROWSER_MUTANTS = [
  ['app: no sight lane given', '/app.js', `sight: t => globalThis.roOdinSight?.view(t), identity:`, `identity:`, 'scale'],
  ['eye: scale from the old CELL', '/odin-eye.js', `{ pxPerCell: 35 / ZM, feet: FEET }`, `{ pxPerCell: CELL, feet: FEET }`, 'scale'],
  ['eye: feet lost', '/odin-eye.js', `{ pxPerCell: 35 / ZM, feet: FEET }`, `{ pxPerCell: 35 / ZM, feet: 0 }`, 'scale'],
  ['core: no time in the view', '/rift-viewer/rift-core.js', `selfId: store.selfId, at, entities`, `selfId: store.selfId, entities`, 'plan7 monster'],
  ['link: reused view outlives its session', '/odin-sight-link.mjs', `  function destroySession() {\n    seen = null;\n`, `  function destroySession() {\n`, 'plan8: the frame'],
  ['table: fetched at boot', '/odin-sight-view.mjs', `const SPRITE_PX_PER_CELL = 35;`, `import './odin-skill-tables.generated.js';\nconst SPRITE_PX_PER_CELL = 35;`, 'rule 4: the skill table'],
  ['ground: on the page, Y_SCALE gone', '/odin-sight-view.mjs', `screenY = entity => feet + (entity.y - self.y) * cell.y`, `screenY = entity => feet - (entity.y - self.y) * cell.x`, 'ground: on the page'],
  ['table: never fetched', '/odin-sight-view.mjs', `      askSkillTables();\n`, ``, 'rule 4: the skill table'],
  ['view: atlas drawn before it is ready', '/odin-combat-view.mjs', `const image=new Image();image.src=url;return image.decode().then(() => image);`, `const image=new Image();image.src=url;return image;`, 'async atlas later'],
  ...REVIEW_BROWSER_MUTANTS,
];

function runNode([, file, anchor, replacement]) {
  const env = {...process.env, ODIN_VIEW_MUTANT: JSON.stringify([file, anchor, replacement])};
  delete env.NODE_TEST_CONTEXT;
  return new Promise(resolve => {
    const child = spawn(process.execPath, ['--max-old-space-size=1024', '--import', hook, '--test', '--test-isolation=none', '--test-timeout=20000', `--test-reporter=${firstKill}`, '--test-reporter-destination=stdout', ...targets], {windowsHide: true, env, stdio: ['ignore', 'pipe', 'pipe']});
    try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch {}
    let output = '', signal = null;
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    const timer = setTimeout(() => { signal = 'TIMEOUT'; child.kill(); }, 120000);
    child.on('close', status => { clearTimeout(timer); resolve({status, output, signal}); });
  });
}
async function runBrowser([, file, anchor, replacement, name]) {
  const row = scenario(name);
  assert.ok(row, `MUTATION_TOOL_ERROR no scenario ${name}`);
  let served = 0;
  const transformAsset = (path, source) => {
    const text = row.transformAsset ? row.transformAsset(path, source) : source;
    if (path !== file) return text;
    assert.ok(text.includes(anchor), `MUTATION_TOOL_ERROR anchor missing at serve: ${anchor}`);
    served += 1;
    return text.replace(anchor, () => replacement);
  };
  const session = await openSightPage({...row, transformAsset});
  try {
    await installWorld(session, row.world);
    await session.enter(row);
    await row.run(session);
    assert.deepEqual(session.errors, []);
    return {caught: false, served, why: 'stayed green'};
  } catch (error) {
    return {caught: true, served, why: String(error.message).split('\n')[0].slice(0, 120)};
  } finally {
    await session.close().catch(() => {});
  }
}
after(closeSharedBrowser);
const shard = process.env.ODIN_VIEW_MUTANT_ONLY ? new RegExp(process.env.ODIN_VIEW_MUTANT_ONLY) : null;
test('every anchor is live and unique', () => {
  for (const [guard, file, anchor] of NODE_MUTANTS) assert.equal(readFileSync(new URL(file, dash), 'utf8').split(anchor).length, 2, `MUTATION_TOOL_ERROR ${guard}`);
  for (const [guard, file, anchor] of BROWSER_MUTANTS) assert.equal(readFileSync(new URL('.' + file, dash), 'utf8').split(anchor).length, 2, `MUTATION_TOOL_ERROR ${guard}`);
  // Not run, and still pinned: a changed line means its proof is old (M36).
  for (const [guard, file, anchor] of REVIEW_EQUIVALENT) assert.equal(readFileSync(new URL(file, dash), 'utf8').split(anchor).length, 2, `MUTATION_TOOL_ERROR ${guard}`);
});
test('every decision mutated in the public Node tests is caught', {timeout: 1200000}, async () => {
  // Against a red baseline every mutant would read as caught.
  const env = {...process.env};
  delete env.NODE_TEST_CONTEXT;
  const base = spawnSync(process.execPath, ['--max-old-space-size=1024', '--test', '--test-timeout=20000', ...targets], {encoding: 'utf8', timeout: 180000, windowsHide: true, env});
  assert.equal(base.status, 0, `baseline red: ${base.stdout.slice(-400)}`);
  const bad = [];
  const queue = NODE_MUTANTS.filter(row => !shard || shard.test(row[0]));
  await Promise.all([1, 2].map(async () => {
    for (let mutant = queue.shift(); mutant; mutant = queue.shift()) {
      const {status, output, signal} = await runNode(mutant);
      const tool = /MUTATION_TOOL_ERROR|SyntaxError/.test(output) || !output.includes('MUTATION_APPLIED');
      const verdict = signal ? 'TIMEOUT' : tool ? 'TOOL_ERROR' : status === 1 ? 'CAUGHT' : 'SURVIVED';
      console.log(`${verdict} | ${mutant[0]} | ${mutant[1]} | rc=${status}${verdict === 'CAUGHT' ? ` | ${/^FIRST_KILL .*$/m.exec(output)?.[0] ?? 'FIRST_KILL ?'}` : ''}`);
      if (verdict !== 'CAUGHT') bad.push(`${verdict} ${mutant[0]}`);
    }
  }));
  assert.deepEqual(bad, []);
});
test('every decision mutated in the page is caught', {timeout: 1200000}, async () => {
  const bad = [];
  const queue = BROWSER_MUTANTS.filter(row => !shard || shard.test(row[0]));
  await Promise.all([1, 2].map(async () => {
    for (let mutant = queue.shift(); mutant; mutant = queue.shift()) {
      const result = await runBrowser(mutant);
      console.log(`${result.caught ? 'CAUGHT' : 'SURVIVED'} | ${mutant[0]} | ${mutant[4]} | ${result.why}`);
      if (!result.caught) bad.push(`survived ${mutant[0]}: ${result.why}`);
      else if (!result.served) bad.push(`MUTATION_TOOL_ERROR ${mutant[0]}: never served`);
    }
  }));
  assert.deepEqual(bad, []);
});
