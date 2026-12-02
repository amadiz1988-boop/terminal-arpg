// G8L-211 S11-B: the world on the shipped page in Chromium, from the toggle button and Native's pushes (PLAN §5 tests 1-9, the scale assertion, the monster's side of a fight, M52/M53, M58).
// The atlas is a stand-in of Poring's real sizes (public/ro/client/monster-actions manifest: stand 37x36, foot origin 18,30); its pixels are not what these judge.
import assert from 'node:assert/strict';
import {ATLAS} from '../fixtures/odin-sight-view-case.mjs';
import {epoch} from '../fixtures/g285-combat-frame.mjs';
import {LOOK} from './odin-sight-browser.mjs';

export const HERO = 3, POR = 110000123;
const FRAME_H = 160; // public/ro/client/showcase/manifest.json frameHeight, the player's source frame
const POR_H = 36, ORIGIN_X = 18, ORIGIN_Y = 30;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const hero = () => ({id:HERO,kd:'pc',cls:0,x:170,y:375,dir:0,st:0,spd:150,opt:0,lv:1,look:LOOK,src:'sight'});
const mob = (id, x = 173, y = 375, extra = {}) => ({e:'in',id,at:Date.now(),kd:'mob',cls:1002,x,y,dir:0,st:0,spd:150,opt:0,lv:1,look:LOOK,src:'sight',nm:'Poring',...extra});
const pc = (id, x, y) => ({...mob(id, x, y),kd:'pc',cls:0,nm:'Other'});

// Every drawImage inside one scene draw, in device pixels of the eye's canvas.
const recorder = () => {
  const draw = CanvasRenderingContext2D.prototype.drawImage, out = globalThis.__sceneDraws = [], textures = globalThis.__sceneTextures = new Map();
  CanvasRenderingContext2D.prototype.drawImage = function (image, ...a) {
    if (globalThis.__sightScope() === 'scene') {
      if (image instanceof HTMLCanvasElement) textures.set(`${image.width}x${image.height}`, image);
      const m = this.getTransform();
      out.push({f:globalThis.__sightProbe.work.sceneDraws, src:image.src ?? '', a, sx:m.a, sy:m.d, tx:m.e, ty:m.f, alpha:this.globalAlpha});
      if (out.length > 4000) out.splice(0, 2000);
    }
    return draw.call(this, image, ...a);
  };
};
export async function installWorld(s, {manifest = 'first', image = 'first', stage = true} = {}) {
  const gates = {};
  const waiting = name => new Promise(resolve => { gates[name] = resolve; });
  s.assets = {manifest:0, images:0};
  s.release = name => gates[name]?.();
  const hold = {manifest:manifest === 'later' ? waiting('manifest') : null, image:image === 'later' ? waiting('image') : null};
  await s.page.addInitScript(recorder);
  await s.page.route(/\/ro\/client\/monster-actions\//, async route => {
    const isManifest = route.request().url().endsWith('manifest.json');
    s.assets[isManifest ? 'manifest' : 'images'] += 1;
    const mode = isManifest ? manifest : image;
    if (mode === 'failed') return route.fulfill({status:404, body:'missing'});
    await hold[isManifest ? 'manifest' : 'image'];
    return isManifest ? route.fulfill({json:ATLAS}) : route.fulfill({body:PNG, contentType:'image/png'});
  });
  await s.page.route(/\/ro\/client\/showcase\/.*\.(png|webp)/, route => route.fulfill({body:PNG, contentType:'image/png'}));
  if (stage) s.pushBase = (ss = 0) => s.sight({k:'base', ss, why:'OPEN', map:'prt_fild08', self:hero()});
}
// Native's answer to an on, with the player's own account id as the combat lane knows it.
export async function openWorld(s, entities = []) {
  const before = s.posts.length;
  await s.click();
  await s.waitPosts(before + 1);
  s.receipt(s.posts.at(-1));
  s.eye(true);
  s.pushBase(0);
  if (entities.length) s.ev(1, ...entities);
  await s.waitOpen();
  await s.settled();
}
const parse = row => ({...row, image:row.a.length === 8});
export const lastFrame = s => s.evaluate(() => { const all = globalThis.__sceneDraws, f = all.at(-1)?.f; return all.filter(r => r.f === f); });
export const picture = async s => pictureOf((await lastFrame(s)).map(parse));
function pictureOf(rows) {
  const heroRows = rows.filter(r => r.src.includes('/showcase/'));
  const mobs = rows.filter(r => r.src.includes('/monster-actions/')).map(r => {
    const [sx,, w, h, x, y, dw, dh] = r.a, ctxScale = dw / w;
    return {sx, action:['stand','move','attack','hurt','die'][Math.floor(sx / 1000)], dir:Math.floor(sx % 1000 / 100), frame:sx % 100,
      feetX:(x + ORIGIN_X * ctxScale) * r.sx + r.tx, feetY:(y + ORIGIN_Y * ctxScale) * r.sy + r.ty, deviceH:dh * r.sy, sourceH:h, alpha:r.alpha};
  });
  const textures = rows.filter(r => !r.image && !r.src);
  return {rows, heroRows, mobs, textures, body:heroRows.find(r => r.src.includes('/body-')) ?? heroRows[0] ?? null};
}
// Q3: with the eye open a number is a quad in the eye's GL number layer (damage-fx-gl.mjs), not an element. app.js's one damage view
// (combatCueSinks.damage) tells what its last frame drew; a number is on the player when that frame drew it and its hold, the entity's
// place the eye wrote into it (odin-eye-damage.js trackDamage), is the player's cell on the player's map.
const numberShown = s => s.evaluate(([id, x, y, map]) => combatCueSinks.damage.eyeStats().numbers.some(n =>
  n.entity === id && n.shown && n.hold.known && n.hold.x === x && n.hold.y === y && n.hold.map === map), [HERO, hero().x, hero().y, 'prt_fild08']);
const untilPicture = (s, name, test) => s.until(name, async () => { const p = await picture(s); return test(p) ? p : null; });
// A short action can fall between two looks at a busy page: this reads every frame drawn since `from`, so it answers what was shown, whenever asked.
const untilShown = (s, name, from, test) => s.until(name, async () => {
  const byFrame = new Map();
  for (const row of await s.evaluate(first => globalThis.__sceneDraws.filter(r => r.f >= first), from)) byFrame.set(row.f, [...byFrame.get(row.f) ?? [], parse(row)]);
  for (const rows of byFrame.values()) { const p = pictureOf(rows); if (test(p)) return p; }
  return null;
});
// One ATTACK_ACT on the combat lane, in Native's frame (scripts/fixtures/g285-combat-frame.mjs).
export function pushCombat(s, facts) {
  const atMs = Date.now(), cs = s.combatSeq = (s.combatSeq ?? 0) + 1;
  const shared = {v:1, t:'combat', cid:9, aid:HERO, epoch, ts:atMs + 1};
  if (cs === 1) s.combat({...shared, k:'base', cs:0, replay:0, older:0});
  s.combat({...shared, k:'ev', ev:[{cs, cursor:String(cs), eventId:`${epoch}:${cs}`, producerSequence:String(cs), executionEpoch:'3', eventType:'ATTACK_ACT', map:'prt_fild08', source:facts.skl ? 'rathena.clif.skill_damage' : 'rathena.clif.damage', atMs,
    facts:{s:POR, t:HERO, sk:'mob', tk:'pc', sc:1002, tc:0, amo:300, dmo:200, dmg:37, dmg2:0, div:1, ty:0, skl:0, lv:0, ...facts}}]});
}
const WANT_ABOUT = (actual, expected, label, slack = 0.01) => assert.ok(Math.abs(actual - expected) <= slack, `${label}: ${actual} vs ${expected}`);
const FEET = 18; // odin-eye.js FEET, where the ground centres
const CSS_PER_CELL = 35; // pxPerCell 17.5 x ZM 2 at device scale 1
const work = async s => (await s.probe()).work;
const diff = (after, before) => Object.fromEntries(Object.entries(after).map(([k, v]) => [k, typeof v === 'number' ? v - before[k] : diff(v, before[k])]));
async function perfWindow(s, name, frames, during = null) {
  const before = await work(s);
  let delta;
  await s.until(`${frames} scene frames`, async () => {
    if (during) during();
    delta = diff(await work(s), before);
    return delta.sceneDraws >= frames;
  });
  console.log(`SIM-PERF ${name} ${JSON.stringify({frames:delta.sceneDraws, scene:delta.scene})}`);
  return delta;
}
function assertNoReads(delta) {
  const {scene} = delta;
  assert.deepEqual([scene.pixels, scene.measure, scene.layout, scene.dom, scene.net, scene.timer, scene.raf, scene.parse, scene.encode], [0,0,0,0,0,0,0,0,0], JSON.stringify(scene));
}
function assertTwoPerEntity(delta, entities) {
  const perFrame = delta.scene.image / delta.sceneDraws;
  assert.ok(perFrame >= entities * 2 && perFrame <= entities * 2 + 11, `drawImage per frame ${perFrame} for ${entities} entities (+ the player's layers, at most 11)`);
}

export const VIEW_SCENARIOS = [
  {name: 'scale: on one picture the player and Poring keep the client height ratio within 1px, and the player stands on the world origin', async run(s) {
    await openWorld(s, [mob(POR)]);
    const p = await untilPicture(s, 'player and Poring', v => v.body && v.mobs.length === 1);
    const heroH = p.body.a[7] * p.body.sy, mobH = p.mobs[0].deviceH;
    assert.equal(p.mobs[0].sourceH, POR_H);
    assert.equal(p.body.a[3], FRAME_H);
    assert.ok(Math.abs(heroH / FRAME_H * POR_H - mobH) <= 1, `player ${heroH} on ${FRAME_H}, Poring ${mobH} on ${POR_H}`);
    assert.equal(mobH, POR_H, 'one sprite pixel is one CSS pixel: never the old double size');
    WANT_ABOUT(p.mobs[0].feetX - p.body.tx, 3 * CSS_PER_CELL, 'three cells east');
    WANT_ABOUT(p.mobs[0].feetY, p.body.ty, 'same row');
    const entry = (await work(s)).sceneEntry;
    WANT_ABOUT(p.body.tx, entry.x, 'the player on the world origin');
    WANT_ABOUT(p.body.ty, entry.y + FEET * entry.scale, 'and on the feet row the ground centres on');
  }},
  {name: 'ground: on the page a monster\'s feet are on the ground\'s own cell, north and south of the player, and the row does not move x', async run(s) {
    const cells = [[3, 7], [1, 2], [2, -2]]; // far first
    await openWorld(s, cells.map(([dx, dy], i) => mob(POR + i, 170 + dx, 375 + dy)));
    const p = await untilPicture(s, 'three', v => v.body && v.mobs.length === 3);
    const want = await s.evaluate(rows => rows.map(([dx, dy]) => globalThis.roOdinGround.project(dx, dy, 35)), cells);
    p.mobs.forEach((body, i) => {
      WANT_ABOUT(body.feetX - p.body.tx, want[i].x, `x of ${cells[i]}`);
      WANT_ABOUT(body.feetY - p.body.ty, want[i].y, `y of ${cells[i]}`);
    });
  }},
  {name: 'plan1 and D7: a walk goes from the server start to its end at the server time, walking frames then standing', async run(s) {
    // Slow on purpose: the view's own 300 ms of delay plus a late packet or a stalled page must not swallow a whole walk (review R2 §7).
    await openWorld(s, [mob(POR, 171, 375, {spd:1000})]);
    const start = await untilPicture(s, 'Poring', v => v.body && v.mobs.length === 1);
    const at = Date.now();
    s.ev(2, {e:'mv', id:POR, fx:171, fy:375, tx:175, ty:375, t0:at, at});
    const walking = await untilPicture(s, 'walking', v => v.mobs[0]?.action === 'move');
    assert.equal(walking.mobs[0].dir, 6, 'D6 east');
    assert.ok(walking.mobs[0].feetX >= start.mobs[0].feetX, 'never backwards');
    const end = await untilPicture(s, 'arrived', v => v.mobs[0]?.action === 'stand');
    WANT_ABOUT(end.mobs[0].feetX - end.body.tx, 5 * CSS_PER_CELL, 'the end cell');
    assert.ok(Date.now() - at >= 4 * 1000, 'not before the server time');
    s.ev(3, {e:'mv', id:POR, fx:175, fy:375, tx:175, ty:371, t0:Date.now(), at:Date.now()});
    await untilPicture(s, 'turned south', v => v.mobs[0]?.dir === 0 && v.mobs[0]?.action === 'move');
    s.ev(4, {e:'stop', id:POR, x:175, y:374, at:Date.now()});
    // The walk may already be over on a busy page: only the stop's own cell ends this wait.
    await untilPicture(s, 'stopped one cell south of the player row', v => v.mobs[0]?.action === 'stand' && Math.abs(v.mobs[0].feetY - v.body.ty - CSS_PER_CELL * globalThis.roOdinGround.Y_SCALE) <= 0.01);
  }},
  {name: 'D3 and D4: a long-finished walk and a far start place the monster with no slide', async run(s) {
    await openWorld(s, [mob(POR, 171, 375)]);
    await untilPicture(s, 'Poring', v => v.mobs.length === 1);
    const at = Date.now();
    s.ev(2, {e:'mv', id:POR, fx:200, fy:375, tx:172, ty:375, t0:at - 100000, at});
    const end = await untilPicture(s, 'at the end at once', v => v.mobs[0]?.action === 'stand' && Math.abs(v.mobs[0].feetX - v.body.tx - 2 * CSS_PER_CELL) < 0.01);
    assert.ok(end, 'never walked in from 30 cells away');
  }},
  {name: 'plan4 and plan7 PC: a shadow and a mark, no stand-in body; its corpse keeps the mark and drops the shadow', async run(s) {
    await openWorld(s, [pc(30, 171, 375)]);
    const alive = await untilPicture(s, 'a PC', v => v.textures.length === 2);
    assert.equal(alive.mobs.length, 0);
    s.ev(2, {e:'out', id:30, why:1, at:Date.now()});
    const corpse = await untilPicture(s, 'corpse', v => v.textures.length === 1);
    assert.equal(corpse.mobs.length, 0);
    const sitting = pc(31, 172, 375);
    s.ev(3, {...sitting, st:2});
    await untilPicture(s, 'another PC sitting: one more mark, still no shadow', v => v.textures.length === 2 && v.rows.filter(r => !r.image).every(r => r.a[2] === r.a[3]));
  }},
  {name: 'plan6: far before near on the page', async run(s) {
    await openWorld(s, [mob(POR, 172, 375), mob(POR + 1, 173, 380)]);
    const p = await untilPicture(s, 'two', v => v.mobs.length === 2);
    assert.ok(p.mobs[0].feetY < p.mobs[1].feetY, 'the farther one first');
    const firstBody = p.rows.findIndex(r => r.src.includes('/monster-actions/')), lastShadow = p.rows.map(r => !r.src).lastIndexOf(true);
    assert.ok(lastShadow < firstBody, 'all shadows first');
  }},
  {name: 'plan7 monster: fading out, and a death held 5 s, on the page', async run(s) {
    await openWorld(s, [mob(POR, 171, 375), mob(POR + 1, 172, 375)]);
    await untilPicture(s, 'two', v => v.mobs.length === 2);
    // The fade is the store's own second: stamped ahead so a late delivery cannot miss it, read from every frame drawn so a late look cannot either.
    const drawn = (await work(s)).sceneDraws;
    s.ev(2, {e:'out', id:POR, why:0, at:Date.now() + 2000});
    const fading = await untilShown(s, 'fading', drawn, v => v.mobs.some(m => m.alpha < 1));
    assert.equal(fading.mobs.filter(m => m.alpha === 1).length, 1, 'only that one');
    await untilPicture(s, 'gone', v => v.mobs.length === 1);
    const died = Date.now();
    s.ev(3, {e:'out', id:POR + 1, why:1, at:died});
    const body = await untilPicture(s, 'dying', v => v.mobs[0]?.action === 'die');
    assert.equal(body.textures.length, 0, 'no shadow on a dead monster');
    await untilPicture(s, 'removed', v => v.mobs.length === 0);
    assert.ok(Date.now() - died >= 5000, 'kept 5000 ms');
  }},
  {name: 'clock: on the page a standing monster runs on its own clock, and a corpse reaches its last frame', async run(s) {
    await openWorld(s, [mob(POR, 171, 375)]);
    const from = (await work(s)).sceneDraws;
    await untilShown(s, 'a stand frame past the first', from, v => v.mobs[0]?.action === 'stand' && v.mobs[0].frame > 0);
    s.ev(2, {e:'out', id:POR, why:1, at:Date.now()});
    await untilShown(s, 'its last death frame', from, v => v.mobs[0]?.action === 'die' && v.mobs[0].frame === 2);
  }},
  {name: 'texture: the shadow and the mark, read back in pixels', async run(s) {
    await openWorld(s, [pc(30, 171, 375)]);
    await untilPicture(s, 'a PC', v => v.textures.length === 2);
    const pixel = (size, x, y) => s.evaluate(([key, px, py]) => [...globalThis.__sceneTextures.get(key).getContext('2d').getImageData(px, py, 1, 1).data], [size, x, y]);
    const near = async (size, x, y, want, what, slack = 3) => {
      const got = await pixel(size, x, y);
      assert.ok(got.every((v, i) => Math.abs(v - want[i]) <= slack), `${what}: ${got} vs ${want}`);
    };
    // rgba(0,0,0,.35), whole ellipse: above and below its middle, nothing in the corner.
    await near('40x12', 20, 6, [0, 0, 0, 89], 'shadow, middle');
    await near('40x12', 20, 2, [0, 0, 0, 89], 'shadow, upper half');
    await near('40x12', 20, 9, [0, 0, 0, 89], 'shadow, lower half');
    await near('40x12', 0, 0, [0, 0, 0, 0], 'shadow, corner');
    // #3d6fa8 inside, a ring of rgba(223,240,255,.85) two pixels wide on the radius of 7.
    await near('18x18', 9, 9, [61, 111, 168, 255], 'mark, inside');
    await near('18x18', 16, 9, [223, 240, 255, 217], 'mark, the ring from 6 to 8', 12);
    await near('18x18', 0, 0, [0, 0, 0, 0], 'mark, corner');
  }},
  {name: 'stage: the eye hands the view one stage for all its frames, the right one', transformAsset(path, text) {
    if (path !== '/archive/self-written/odin-combat-view.mjs') return text;
    const anchor = 'function draw(frameCtx,frameT,frameHero,stage=DEFAULT_STAGE) {';
    assert.ok(text.includes(anchor), 'the stage anchor moved');
    return text.replace(anchor, () => `${anchor}(globalThis.__stages ??= new Set()).add(stage);`);
  }, async run(s) {
    await openWorld(s, [mob(POR)]);
    const from = (await work(s)).sceneDraws;
    await s.until('frames', async () => (await work(s)).sceneDraws > from + 10);
    assert.deepEqual(await s.evaluate(() => [...globalThis.__stages].map(stage => ({...stage}))), [{pxPerCell:17.5, feet:18}]);
  }},
  {name: 'table: a 404 costs one request in that open, whatever the frames; the next open asks again, and a skill plays', world: {}, async run(s) {
    let asked = 0;
    await s.page.route(/odin-skill-tables\.generated\.js/, route => { asked += 1; return asked === 1 ? route.fulfill({status:404, body:'missing'}) : route.fallback(); });
    await openWorld(s, [mob(POR, 171, 375)]);
    await s.until('the ask', () => asked >= 1);
    const frames = (await work(s)).sceneDraws;
    await s.until('many frames with no table', async () => (await work(s)).sceneDraws > frames + 30);
    assert.equal(asked, 1, 'one open, one request');
    assert.equal(await s.evaluate(() => globalThis.roOdinSkillTables), undefined);
    await s.click();
    await s.until('closed', async () => (await s.isOpen()) === false);
    await s.until('the eye stopped', async () => (await s.eyeState()).running === false);
    assert.equal(asked, 1, 'closing asks for nothing');
    await openWorld(s, [mob(POR, 171, 375)]);
    await untilPicture(s, 'Poring again', v => v.mobs[0]?.action === 'stand');
    await s.until('the table on the second ask', () => s.evaluate(() => globalThis.roOdinSkillTables !== undefined));
    assert.equal(asked, 2);
    const swung = (await work(s)).sceneDraws;
    pushCombat(s, {skl:5, lv:1, amo:1000, dmg:3, ty:8});
    await untilShown(s, 'the skill plays', swung, v => v.mobs[0]?.action === 'attack');
    assert.deepEqual(s.errors, []);
  }},
  {name: 'rule 4: the skill table comes with an open eye, not with the page', async run(s) {
    const loaded = () => s.evaluate(() => globalThis.roOdinSkillTables !== undefined);
    assert.equal(await loaded(), false, 'the page is up, the eye is shut');
    await openWorld(s, [mob(POR)]);
    await untilPicture(s, 'Poring', v => v.mobs.length === 1);
    await s.until('the table', loaded);
  }},
  {name: 'plan8: the frame\'s reused view dies with the session', async run(s) {
    await openWorld(s, [mob(POR)]);
    await untilPicture(s, 'Poring', v => v.mobs.length === 1);
    const open = await s.evaluate(() => { const t = performance.now(); globalThis.roOdinSight.tick(t); odinDamageView.close(); return globalThis.roOdinSight.view(t).open; });
    assert.equal(open, false);
  }},
  {name: 'plan8: closing stops the world: no more scene draws, the next open loads again', async run(s) {
    await openWorld(s, [mob(POR)]);
    await untilPicture(s, 'Poring', v => v.mobs.length === 1);
    const opened = {...s.assets};
    assert.equal(opened.manifest, 1); assert.equal(opened.images, 1);
    await s.click();
    await s.until('closed', async () => (await s.isOpen()) === false);
    const images = (await work(s)).scene.image;
    await s.until('the eye stopped', async () => (await s.eyeState()).running === false);
    assert.equal((await work(s)).scene.image, images, 'the closing frames paint no world');
    assert.equal((await s.probe()).sceneActive, false);
    await openWorld(s, [mob(POR)]);
    await untilPicture(s, 'Poring again', v => v.mobs.length === 1);
    assert.equal(s.assets.manifest, 1, 'the static manifest stays for the page');
    assert.equal(s.assets.images >= opened.images, true);
    assert.equal((await s.probe()).sceneActive, true);
  }},
  {name: 'interaction: Poring attacking the player turns to it, plays attack, stands after its last frame; the number shows on the player', async run(s) {
    await openWorld(s, [mob(POR, 167, 375)]);
    const before = await untilPicture(s, 'Poring standing', v => v.body && v.mobs[0]?.action === 'stand');
    assert.equal(before.mobs[0].dir, 4, 'PosDir 0 enters facing 4 (Legacy Entity.js:303 set)');
    const swung = (await work(s)).sceneDraws;
    pushCombat(s, {amo:1000});
    const swing = await untilShown(s, 'attacking', swung, v => v.mobs[0]?.action === 'attack');
    assert.equal(swing.mobs[0].dir, 5, 'west of the player: Legacy Entity.js:634-701 lookTo from 4 toward 6 turns the head, the body to 5');
    await untilShown(s, 'its last frame', swung, v => v.mobs[0]?.action === 'attack' && v.mobs[0].frame === 2);
    const after = await untilPicture(s, 'standing again', v => v.mobs[0]?.action === 'stand');
    assert.equal(after.mobs[0].dir, 5, 'keeps facing');
    await s.until('a number on the player', () => numberShown(s));
    const again = (await work(s)).sceneDraws;
    pushCombat(s, {amo:1000});
    await untilShown(s, 'second swing completes the turn', again, v => v.mobs[0]?.action === 'attack' && v.mobs[0].dir === 6);
  }},
  // Review R3 q02: on the page cue.t is the shell's clock and walk.t0 Native's; a walk long over stays on the store, and must not end the attack after it.
  {name: 'interaction: Poring walks one cell, arrives, then attacks the player: the attack plays', async run(s) {
    await openWorld(s, [mob(POR, 166, 375)]);
    await untilPicture(s, 'Poring standing', v => v.body && v.mobs[0]?.action === 'stand');
    const walked = (await work(s)).sceneDraws, at = Date.now();
    s.ev(2, {e:'mv', id:POR, fx:166, fy:375, tx:167, ty:375, t0:at, at});
    await untilShown(s, 'walking', walked, v => v.mobs[0]?.action === 'move');
    await untilPicture(s, 'arrived next to the player', v => v.mobs[0]?.action === 'stand' && Math.abs(v.mobs[0].feetX - v.body.tx + 3 * CSS_PER_CELL) <= 0.01);
    const swung = (await work(s)).sceneDraws;
    pushCombat(s, {amo:1000});
    await untilShown(s, 'attacking after the walk', swung, v => v.mobs[0]?.action === 'attack');
  }},
  {name: 'interaction: the player hitting Poring plays its hurt, then it stands', async run(s) {
    await openWorld(s, [mob(POR, 171, 375)]);
    await untilPicture(s, 'Poring standing', v => v.body && v.mobs[0]?.action === 'stand');
    const hit = (await work(s)).sceneDraws;
    pushCombat(s, {s:HERO, t:POR, sk:'pc', tk:'mob', sc:0, tc:1002, amo:100, dmo:1000});
    const hurt = await untilShown(s, 'hurt', hit, v => v.mobs[0]?.action === 'hurt');
    assert.equal(hurt.mobs[0].dir, 4, 'being hit does not turn it (entered facing 4, Legacy Entity.js:303)');
    await untilPicture(s, 'standing', v => v.mobs[0]?.action === 'stand');
  }},
  {name: 'async manifest later: shadow and player first, the body when it arrives', world: {manifest:'later'}, async run(s) {
    await openWorld(s, [mob(POR)]);
    const early = await untilPicture(s, 'shadow without a body', v => v.body && v.textures.length === 1);
    assert.equal(early.mobs.length, 0);
    pushCombat(s, {amo:50});
    await s.until('the number does not wait', () => numberShown(s));
    s.release('manifest');
    await untilPicture(s, 'body', v => v.mobs.length === 1);
    assert.equal(s.assets.manifest, 1);
  }},
  {name: 'async manifest failed: shadow, player and number stay; one ask per open', world: {manifest:'failed'}, async run(s) {
    await openWorld(s, [mob(POR)]);
    await untilPicture(s, 'shadow', v => v.body && v.textures.length === 1);
    pushCombat(s, {amo:50});
    await s.until('number', () => numberShown(s));
    const frames = (await work(s)).sceneDraws;
    await s.until('more frames', async () => (await work(s)).sceneDraws > frames + 10);
    assert.equal(s.assets.manifest, 1);
    assert.equal((await picture(s)).mobs.length, 0);
    assert.deepEqual(s.errors, []);
  }},
  {name: 'async atlas later: the body when it arrives', world: {image:'later'}, async run(s) {
    await openWorld(s, [mob(POR), mob(POR + 1, 175, 375)]);
    await untilPicture(s, 'shadows', v => v.textures.length === 2 && v.mobs.length === 0);
    await s.until('the atlas asked for', () => s.assets.images >= 1);
    const frames = (await work(s)).sceneDraws;
    await s.until('more frames', async () => (await work(s)).sceneDraws > frames + 5);
    assert.equal(s.assets.images, 1, 'one load per kind, whatever the count');
    assert.equal((await picture(s)).mobs.length, 0, 'no body before its atlas has decoded');
    s.release('image');
    await untilPicture(s, 'bodies', v => v.mobs.length === 2);
    assert.equal(s.assets.images, 1);
  }},
  {name: 'async atlas failed: shadow, player and number stay', world: {image:'failed'}, async run(s) {
    await openWorld(s, [mob(POR)]);
    await untilPicture(s, 'shadow', v => v.body && v.textures.length === 1);
    pushCombat(s, {amo:50});
    await s.until('number', () => numberShown(s));
    assert.equal((await picture(s)).mobs.length, 0);
    assert.deepEqual(s.errors, []);
  }},
  {name: 'sim perf a still scene of 20: two images per entity, no sort, no read; 100 only recorded', countWork: true, async run(s) {
    const crowd = Array.from({length:20}, (_, i) => mob(POR + i, 160 + i, 370 + i % 7));
    await openWorld(s, crowd);
    await untilPicture(s, 'all bodies', v => v.mobs.length === 20 && v.body);
    const still = await perfWindow(s, 'still-20', 30);
    assertNoReads(still);
    assertTwoPerEntity(still, 20);
    assert.equal(still.scene.sorts, 0, 'nobody moved');
    s.ev(2, ...Array.from({length:80}, (_, i) => mob(POR + 100 + i, 150 + i % 40, 350 + i % 30)));
    await untilPicture(s, 'crowd of 100', v => v.mobs.length === 100);
    const crowded = await perfWindow(s, 'still-100-record-only', 30);
    assertNoReads(crowded);
  }},
  {name: 'sim perf 20 walking at one mv a second each: two images per entity, the sort only because they moved, no read', countWork: true, async run(s) {
    const crowd = Array.from({length:20}, (_, i) => mob(POR + i, 160 + i, 370 + i % 7));
    await openWorld(s, crowd);
    await untilPicture(s, 'all bodies', v => v.mobs.length === 20 && v.body);
    let ss = 1, last = 0;
    const walk = () => {
      if (Date.now() - last < 200) return;
      last = Date.now();
      const id = ss % 20;
      // Half of them change row, so the order is always stale: the case the review measured.
      s.ev(++ss, {e:'mv', id:POR + id, fx:160 + id, fy:370 + id % 7, tx:162 + id, ty:370 + id % 7 + (id % 2) * 2, t0:Date.now(), at:Date.now()});
    };
    const delta = await perfWindow(s, 'walking-20', 30, walk);
    assertNoReads({scene:{...delta.scene, parse:0}});
    assertTwoPerEntity(delta, 20);
    assert.ok(delta.scene.sorts <= Math.ceil(delta.sceneDraws / 3), `a sort every third frame (EntityManager.js:437-442): ${delta.scene.sorts} in ${delta.sceneDraws}`);
  }},
  {name: 'sim perf a wave in and out, and fading: no read and no canvas made per event', countWork: true, async run(s) {
    await openWorld(s, Array.from({length:5}, (_, i) => mob(POR + i, 165 + i, 375)));
    await untilPicture(s, 'bodies', v => v.mobs.length === 5 && v.body);
    await perfWindow(s, 'textures-made-once', 5);
    s.ev(2, ...Array.from({length:20}, (_, i) => mob(POR + 200 + i, 160 + i, 370)));
    const wave = await perfWindow(s, 'wave-in-20', 20);
    assertNoReads(wave);
    s.ev(3, ...Array.from({length:20}, (_, i) => ({e:'out', id:POR + 200 + i, why:0, at:Date.now()})));
    const fading = await perfWindow(s, 'wave-out-20-fading', 20);
    assertNoReads(fading);
    s.ev(4, {e:'out', id:POR, why:1, at:Date.now()});
    const dying = await perfWindow(s, 'death', 20);
    assertNoReads(dying);
  }},
];
export {PNG};
