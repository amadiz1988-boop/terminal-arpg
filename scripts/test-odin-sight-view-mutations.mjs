// G8L-211 S11-B (M36): every decision of the code this package wrote, deleted and changed, must turn the public tests red. Mutants live in memory (C8).
// A ✖ under a mutant is that mutant being caught, not a new red; this file's own verdict is the only result.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {after, test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {closeSharedBrowser, openSightPage} from './lib/odin-sight-browser.mjs';
import {VIEW_SCENARIOS, installWorld} from './lib/odin-sight-view-scenarios.mjs';

const dash = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const hook = new URL('./fixtures/odin-sight-view-mutation-hook.mjs', import.meta.url).href;
const targets = ['./test-odin-sight-view.mjs', './test-odin-sight-view-interaction.mjs'].map(file => fileURLToPath(new URL(file, import.meta.url)));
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
  ['order: sorts every frame', VIEW, `let dirty = entities.length !== slots.length;`, `let dirty = true;`],
  ['order: count not watched', VIEW, `let dirty = entities.length !== slots.length;`, `let dirty = false;`],
  ["order: new identity not watched","odin-sight-view.mjs","dirty = !rank || rank.y !== entities[i].y;","dirty = !!rank && rank.y !== entities[i].y;"],
  ["order: y not watched","odin-sight-view.mjs","dirty = !rank || rank.y !== entities[i].y;","dirty = !rank;"],
  ['order: stale records', VIEW, `for (const entity of entities) slots[ranks.get(entity.identity).i] = entity;`, ``],
  ['order: motions of the departed kept', VIEW, `for (const id of motions.keys()) if (!slots.some(entity => entity.id === id)) motions.delete(id);`, ``],
  ['order: every motion dropped', VIEW, `if (!slots.some(entity => entity.id === id)) motions.delete(id);`, `motions.delete(id);`],
  // textures
  ['texture: shadow every time', VIEW, `if (shadow) return shadow;`, ``],
  ['texture: mark every time', VIEW, `if (mark) return mark;`, ``],
  ['texture: shadow needs a context', VIEW, `if (g) { g.fillStyle = SHADOW.fill;`, `{ g.fillStyle = SHADOW.fill;`],
  ['texture: mark needs a context', VIEW, `if (g) { g.fillStyle = MARK.fill;`, `{ g.fillStyle = MARK.fill;`],
  // turning
  ['turn: self skill turns', VIEW, `if (skill && s === t) continue;`, ``],
  ['turn: never on skills', VIEW, `if (skill && s === t) continue;`, `if (skill) continue;`],
  ['turn: unseen pair', VIEW, `if (source && target) lookTo(`, `lookTo(`],
  ['turn: unseen target', VIEW, `if (source && target) lookTo(`, `if (source) lookTo(`],
  ['turn: unseen source', VIEW, `if (source && target) lookTo(`, `if (target) lookTo(`],
  ['turn: repeated each frame', VIEW, `      if (source && target) lookTo(source.identity, target.x, target.y, source.x, source.y);\n    }\n    turns = [];`, `      if (source && target) lookTo(source.identity, target.x, target.y, source.x, source.y);\n    }`],
  ["turn: from the walk start, not where it is","odin-sight-view.mjs","target.y, source.x, source.y);","target.y, source.identity.x, source.identity.y);"],
  ['turn: not applied', VIEW, `if (turns.length) applyTurns(entities);`, ``],
  // end of a motion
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
  // pose
  ['pose: cue death ignored', VIEW, `if (motion?.action === 'die') return motion;`, ``],
  ['pose: sight death ignored', VIEW, `if (entity.action === 'die') return {action:'die', t:entity.deathAt === undefined ? -Infinity : t - (at - entity.deathAt)};`, ``],
  ['pose: corpse replays its death', VIEW, `t:entity.deathAt === undefined ? -Infinity : t - (at - entity.deathAt)`, `t:entity.deathAt === undefined ? t : t - (at - entity.deathAt)`],
  ['pose: death not from its time', VIEW, `t:entity.deathAt === undefined ? -Infinity : t - (at - entity.deathAt)`, `t:-Infinity`],
  ['pose: motion past its end', VIEW, `if (t < end) return motion;`, `return motion;`],
  ['pose: motion one tick long', VIEW, `if (t < end) return motion;`, `if (t <= end) return motion;`],
  ['pose: stand does not start over', VIEW, `idleFrom = end;`, ``],
  ['pose: walk not shown', VIEW, `if (entity.walking) return`, `if (false) return`],
  ['pose: walk always', VIEW, `if (entity.walking) return`, `if (true) return`],
  ['pose: walk speed ignored', VIEW, `/ WALK_DELAY_BASE * entity.spd`, ``],
  ['pose: walk base', VIEW, `const WALK_DELAY_BASE = 150;`, `const WALK_DELAY_BASE = 100;`],
  // body
  ['body: no atlas guard', VIEW, `if (!image) return;`, ``],
  ['body: missing action vanishes', VIEW, ` ?? monsterFrame(monster, {action:'stand', t:0}, t, dir);`, `;`],
  ['body: not scaled offset', VIEW, `x - ox * scale, y - oy * scale, w * scale, h * scale`, `x - ox, y - oy, w * scale, h * scale`],
  ['body: not scaled size', VIEW, `x - ox * scale, y - oy * scale, w * scale, h * scale`, `x - ox * scale, y - oy * scale, w, h`],
  // draw
  ['draw: nobody home still draws', VIEW, `if (!self) { paintHero(odinSpriteScale(pxPerCell, null)); return; }`, ``],
  ['draw: nobody home no player', VIEW, `if (!self) { paintHero(odinSpriteScale(pxPerCell, null)); return; }`, `if (!self) return;`],
  ['draw: x not from the player', VIEW, `(entity.x - self.x) * pxPerCell`, `entity.x * pxPerCell`],
  ['draw: y not flipped', VIEW, `feet - (entity.y - self.y) * pxPerCell`, `feet + (entity.y - self.y) * pxPerCell`],
  ['draw: no feet', VIEW, `feet - (entity.y - self.y) * pxPerCell`, `(self.y - entity.y) * pxPerCell`],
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
  ['cue: any swing', VIEW, `cue.kind === 'motion' && facts.sk === 'mob'`, `cue.kind === 'motion'`],
  ['cue: no swing', VIEW, `cue.kind === 'motion' && facts.sk === 'mob'`, `false`],
  ['cue: any hurt', VIEW, `cue.kind === 'hurt' && facts.tk === 'mob'`, `cue.kind === 'hurt'`],
  ['cue: no hurt', VIEW, `cue.kind === 'hurt' && facts.tk === 'mob'`, `false`],
  ['cue: hurt over death', VIEW, `if (motions.get(cue.entity)?.action !== 'die') motions.set(`, `motions.set(`],
  ['cue: no death', VIEW, `} else if (cue.kind === 'die') {`, `} else if (false) {`],
  ['cue: hold floor', VIEW, `const SKILL_HOLD_MIN_MS = 400,`, `const SKILL_HOLD_MIN_MS = 0,`],
  ['cue: hold cap', VIEW, `SKILL_HOLD_MAX_MS = 9999;`, `SKILL_HOLD_MAX_MS = 99999;`],
  ['cue: skill as attack hold', VIEW, `hold:skill ? Math.max(Math.min(SKILL_HOLD_MAX_MS, Number(facts.amo) || 0), SKILL_HOLD_MIN_MS) : cue.until ?? 0`, `hold:cue.until ?? 0`],
  ['cue: attack hold lost', VIEW, `: cue.until ?? 0`, `: 0`],
  ['cue: no until', VIEW, `: cue.until ?? 0`, `: cue.until ?? 100`],
  ['cue: no turn queued', VIEW, `turns.push({s:facts.s, t:facts.t, skill});`, ``],
  // lifecycle of this view
  ["forget: motions kept","odin-sight-view.mjs","    motions.clear();\n",""],
  ["forget: turns kept","odin-sight-view.mjs","    turns = []; slots = []; ranks = new Map();\n","    slots = []; ranks = new Map();\n"],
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
  ['walking: always', STORE, `walking: k < 1 };`, `walking: true };`],
  ['walking: never', STORE, `walking: k < 1 };`, `walking: false };`],
  ['walking: at the end too', STORE, `walking: k < 1 };`, `walking: k <= 1 };`],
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
  ['view: player has no own shadow', COMBAT, `heroShadow:hero?.ready?.()===true`, `heroShadow:false`],
  ['view: player always has one', COMBAT, `heroShadow:hero?.ready?.()===true`, `heroShadow:true`],
  ['view: the old scale on the schematic spot', COMBAT, `stage.pxPerCell-ox*scale,stage.feet-oy*scale,w*scale,height*scale`, `stage.pxPerCell-ox,stage.feet-oy,w,height`],
  ['view: player off the origin', COMBAT, `const position={x:0,y:stage.feet,scale};`, `const position={x:-19,y:stage.feet,scale};`],
  ['view: player scale dropped', COMBAT, `const position={x:0,y:stage.feet,scale};`, `const position={x:0,y:stage.feet};`],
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
  ['frame: walk does not loop', SCENE, `motion.action==='stand' || motion.action==='move'?`, `motion.action==='stand'?`],
  ["a0: ready before its snapshot","odin-a0-combat.mjs","ready:() => snapshot!==null","ready:() => true"],
  ['a0: scale fixed', A0, `{scale:.5,action,dir:direction,frame,...position}`, `{action,dir:direction,frame,...position,scale:.5}`],
];
// Decisions only the page can show: the shell's stage and composition.
const scenario = name => VIEW_SCENARIOS.find(row => row.name.startsWith(name));
const BROWSER_MUTANTS = [
  ['app: no sight lane given', '/app.js', `sight: t => globalThis.roOdinSight?.view(t),`, ``, 'scale'],
  ['eye: scale from the old CELL', '/odin-eye.js', `{ pxPerCell: 35 / ZM, feet: FEET }`, `{ pxPerCell: CELL, feet: FEET }`, 'scale'],
  ['eye: feet lost', '/odin-eye.js', `{ pxPerCell: 35 / ZM, feet: FEET }`, `{ pxPerCell: 35 / ZM, feet: 0 }`, 'scale'],
  ['core: no time in the view', '/rift-viewer/rift-core.js', `selfId: store.selfId, at, entities`, `selfId: store.selfId, entities`, 'plan7 monster'],
  ['link: reused view outlives its session', '/odin-sight-link.mjs', `  function destroySession() {\n    seen = null;\n`, `  function destroySession() {\n`, 'plan8: the frame'],
  ['view: atlas drawn before it is ready', '/odin-combat-view.mjs', `const image=new Image();image.src=url;return image.decode().then(() => image);`, `const image=new Image();image.src=url;return image;`, 'async atlas later'],
];

function runNode([, file, anchor, replacement]) {
  const env = {...process.env, ODIN_VIEW_MUTANT: JSON.stringify([file, anchor, replacement])};
  delete env.NODE_TEST_CONTEXT;
  const result = spawnSync(process.execPath, ['--max-old-space-size=1024', '--import', hook, '--test', '--test-timeout=20000', ...targets], {encoding: 'utf8', timeout: 60000, windowsHide: true, env});
  return {status: result.status, output: result.stdout + result.stderr, signal: result.signal};
}
async function runBrowser([, file, anchor, replacement, name]) {
  const row = scenario(name);
  assert.ok(row, `MUTATION_TOOL_ERROR no scenario ${name}`);
  let served = 0;
  const transformAsset = (path, text) => {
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
});
test('every decision mutated in the public Node tests is caught', {timeout: 580000}, async () => {
  // Against a red baseline every mutant would read as caught.
  const env = {...process.env};
  delete env.NODE_TEST_CONTEXT;
  const base = spawnSync(process.execPath, ['--max-old-space-size=1024', '--test', '--test-timeout=20000', ...targets], {encoding: 'utf8', timeout: 60000, windowsHide: true, env});
  assert.equal(base.status, 0, `baseline red: ${base.stdout.slice(-400)}`);
  const bad = [];
  for (const mutant of NODE_MUTANTS.filter(row => !shard || shard.test(row[0]))) {
    const {status, output, signal} = runNode(mutant);
    const tool = /MUTATION_TOOL_ERROR|SyntaxError/.test(output) || !output.includes('MUTATION_APPLIED');
    const verdict = tool ? 'TOOL_ERROR' : status === 1 ? 'CAUGHT' : 'SURVIVED';
    console.log(`${verdict} | ${mutant[0]} | ${mutant[1]} | rc=${status}${signal ? ` ${signal}` : ''}`);
    if (verdict !== 'CAUGHT') bad.push(`${verdict} ${mutant[0]}`);
  }
  assert.deepEqual(bad, []);
});
test('every decision mutated in the page is caught', {timeout: 580000}, async () => {
  const bad = [];
  const queue = BROWSER_MUTANTS.filter(row => !shard || shard.test(row[0]));
  await Promise.all([1, 2, 3].map(async () => {
    for (let mutant = queue.shift(); mutant; mutant = queue.shift()) {
      const result = await runBrowser(mutant);
      console.log(`${result.caught ? 'CAUGHT' : 'SURVIVED'} | ${mutant[0]} | ${mutant[4]} | ${result.why}`);
      if (!result.caught) bad.push(`survived ${mutant[0]}: ${result.why}`);
      else if (!result.served) bad.push(`MUTATION_TOOL_ERROR ${mutant[0]}: never served`);
    }
  }));
  assert.deepEqual(bad, []);
});
