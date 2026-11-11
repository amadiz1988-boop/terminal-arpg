// G8L-211 S16-B: sight state events drawn by the eye. Public entries only: rift-core createTimeline (the lane), odin-sight-states createSightStates
// (what the lane tells the eye), odin-sight-view createOdinSightView (what the scene paints), the mounted eye (roOdinEye.mount, fake rAF).
// Every expected value has a Legacy source (roBrowserLegacy 00018f7), cited per case; the colour rule is also checked against the REAL
// EntityState.js setters (lesson 11/07 #604/#605: Legacy function vs our output), skipped with the reason where the snapshot is absent.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import '../ops/ro-stack/dashboard/odin-ground.js';
import { createTimeline } from '../ops/ro-stack/dashboard/rift-viewer/rift-core.js';
import { createSightStates } from '../ops/ro-stack/dashboard/odin-sight-states.mjs';
import { createOdinSightView } from '../ops/ro-stack/dashboard/odin-sight-view.mjs';
import { mountFx } from './lib/odin-fx-fixture.mjs';

const T = globalThis.roOdinStateTables;
const EFFECT = T.effect.bits, HEALTH = T.health.bits;
const KYRIE = 19, OPEN_ENDED = Number.MAX_SAFE_INTEGER;

// ---------- the lane, as odin-sight-link builds it (createTimeline({ states }), tick = due, view, present) ----------
function lane({ selfLv = () => 50, eye = fakeEye() } = {}) {
  let level = selfLv;
  const states = createSightStates({ selfLv: () => level() });
  const tl = createTimeline({ delayMs: 0, states });
  let ss = 0, at = 1000;
  const unit = (id, kd, extra = {}) => ({ e: 'in', at, id, kd, cls: kd === 'mob' ? 1002 : 0, x: 100 + (id % 7), y: 100, dir: 2, st: 0, spd: 150, opt: 0, lv: 7, src: 'sight', ...extra });
  const frame = (k, rest) => tl.ingest({ v: 1, t: 'sight', cid: 9, aid: 3, epoch: 'e', k, ts: at, ...rest }, at);
  const h = {
    tl, states, eye, unit,
    base(extra = {}) { ss = 0; frame('base', { ss: 0, map: 'prt_fild08', self: unit(10, 'pc', extra) }); },
    ev(...ev) { frame('ev', { ss: ++ss, ev: ev.map(event => ({ at, ...event })) }); },
    end() { frame('end', { ss: ++ss, why: 'CLOSE' }); },
    // link.tick: the lane's due and view, then the states of this tick go to the eye
    tick(t = at) { tl.due(t); const view = tl.view(t); states.present(eye, t, view); return view; },
    cue: (id, t = at) => tl.view(t).entities.find(entity => entity.id === id)?.cue,
    setLevel(fn) { level = fn; },
    get at() { return at; }, set at(value) { at = value; },
  };
  return h;
}
function fakeEye() {
  let era = 0, token = 0;
  const calls = [];
  return { calls, bump() { era++; },
    fxEra: () => era,
    effect(id, entity, tick, related, last) {
      calls.push(['effect', id, entity, tick, last === undefined ? null : last]);
      return last === undefined ? 1 : { count: 1, token: ++token };
    },
    stop(t) { calls.push(['stop', t]); return 1; },
    sound(file, entity, tick) { calls.push(['sound', file, entity, tick]); },
    of: kind => calls.filter(call => call[0] === kind),
  };
}
const effects = (eye, id) => eye.of('effect').filter(call => call[1] === id);

// ---------- the scene painter on a recording 2D context ----------
const STAND = [[[0, 0, 40, 40, 20, 40], [40, 0, 40, 40, 20, 40]]]; // two stand frames per direction, 100 ms each
// move and die have their own frames (atlas x 80 and 120: frame 2 and 3), so a pose drawn over a walk or a death shows
const OWN = { move: [[80, 0, 40, 40, 20, 40]], die: [[120, 0, 40, 40, 20, 40]] };
const atlas = { file: 'a.png', actions: Object.fromEntries(['stand', 'move', 'attack', 'hurt', 'die'].map(name => [name, { rects: Array(8).fill(OWN[name] ?? STAND[0]), delayMs: Array(8).fill(100) }])) };
function painter() {
  const made = [];
  const context = owner => ({ owner, draws: [], fills: [], globalAlpha: 1, globalCompositeOperation: 'source-over', fillStyle: '', imageSmoothingEnabled: true,
    save() {}, restore() {}, beginPath() {}, ellipse() {}, arc() {}, fill() {}, stroke() {},
    drawImage(...args) { this.draws.push({ args, alpha: this.globalAlpha }); }, fillRect(...args) { this.fills.push([this.fillStyle, this.globalCompositeOperation, ...args]); } });
  const makeCanvas = (width, height) => { const canvas = { width, height }; canvas.ctx = context(canvas); canvas.getContext = () => canvas.ctx; made.push(canvas); return canvas; };
  const image = { name: 'atlas', width: 80, height: 40 };
  const view = createOdinSightView({ monsterOf: () => atlas, imageOf: () => image, makeCanvas });
  const ctx = context(null);
  let painted = 0;
  const stage = { pxPerCell: 17.5, feet: 18, paintHero: () => { painted++; }, heroShadow: false };
  return { view, ctx, made, image,
    draw(t, sight) { ctx.draws.length = 0; view.draw(ctx, t, sight, stage); return ctx.draws; },
    // the body of one entity this frame: which atlas frame (by its x), through which colour
    body(draws, entity, sight) {
      const scale = 17.5 / 35, x = (entity.x - sight.entities.find(e => e.id === sight.selfId).x) * globalThis.roOdinGround.project(1, 1, 17.5).x - 20 * scale;
      const hit = draws.find(d => d.args.length === 9 && Math.abs(d.args[5] - x) < 1e-6 && d.args[7] === 40 * scale);
      if (!hit) return null;
      if (hit.args[0] === image) return { frame: hit.args[1] / 40, tint: null, alpha: hit.alpha };
      const source = hit.args[0].ctx.draws[0].args;
      return { frame: source[1] / 40, tint: hit.args[0].ctx.fills[0][0], alpha: hit.alpha };
    } };
}

// ---------- F28 body states (EntityState.js:193-298) ----------
test('opt.body freeze: the body turns blue and stops on frame 0; thawing gives back its colour and its animation (EntityState.js:203-211,262-268)', () => {
  const h = lane(), p = painter();
  h.base(); h.ev(h.unit(20, 'mob'));
  let sight = h.tick(); p.draw(1000, sight);
  const playing = [1000, 1100, 1200, 1300].map(t => p.body(p.draw(t, sight = h.tick(t)), sight.entities.find(e => e.id === 20), sight).frame);
  assert.deepEqual(playing, [0, 1, 0, 1], 'standing plays its two frames before the freeze');
  h.ev({ e: 'opt', id: 20, body: 2, health: 0, effect: 0 });
  sight = h.tick();
  const cue = h.cue(20);
  assert.equal(cue.tint, 'rgb(0,102,204)', '_bodyStateColor 0, 0.4, 0.8 (:262-266)');
  assert.deepEqual([cue.pose.play, cue.pose.frame], [false, 0], 'FREEZE2 play:false (:267); a monster has no FREEZE2, so IDLE frame 0 (EntityAction.js:115-117)');
  const frozen = [1350, 1450, 1550, 1650].map(t => p.body(p.draw(t, sight = h.tick(t)), sight.entities.find(e => e.id === 20), sight));
  assert.deepEqual(frozen.map(b => [b.frame, b.tint]), Array(4).fill([0, 'rgb(0,102,204)']), 'stopped on frame 0, multiplied by the freeze colour');
  h.ev({ e: 'opt', id: 20, body: 0, health: 0, effect: 0 });
  sight = h.tick();
  assert.equal(h.cue(20).tint, null, 'white again (:199-202)');
  assert.deepEqual(h.eye.of('sound').map(call => call.slice(1, 3)), [['_frozen_explosion.wav', 20]], 'the thaw sound, at the monster (:211)');
  const thawed = [1700, 1800, 1900].map(t => p.body(p.draw(t, sight = h.tick(t)), sight.entities.find(e => e.id === 20), sight));
  assert.deepEqual(thawed.map(b => [b.frame, b.tint]), [[0, null], [1, null], [0, null]], 'READYFIGHT plays again (:212-213)');
});

test('opt.body stone: dark and the animation stops where it is; it goes on when the stone ends (EntityState.js:225-227,237-241)', () => {
  const h = lane(), p = painter();
  h.base(); h.ev(h.unit(20, 'mob'));
  let sight = h.tick();
  p.draw(1000, sight);
  assert.equal(p.body(p.draw(1100, sight = h.tick(1100)), sight.entities.find(e => e.id === 20), sight).frame, 1, 'frame 1 when the stone comes');
  h.ev({ e: 'opt', id: 20, body: 1, health: 0, effect: 0 });
  sight = h.tick();
  assert.equal(h.cue(20).tint, 'rgb(26,26,26)', '_bodyStateColor 0.1 (:238-240)');
  const still = [1150, 1250, 1350, 1450].map(t => p.body(p.draw(t, sight = h.tick(t)), sight.entities.find(e => e.id === 20), sight).frame);
  assert.deepEqual(still, [1, 1, 1, 1], 'animation.play = false holds the frame it showed');
  h.ev({ e: 'opt', id: 20, body: 0, health: 0, effect: 0 });
  sight = h.tick();
  const going = [1500, 1600].map(t => p.body(p.draw(t, sight = h.tick(t)), sight.entities.find(e => e.id === 20), sight).frame);
  assert.notEqual(going[0], going[1], 'play = true again (:227)');
  assert.equal(h.cue(20).tint, null);
});

test('a health tint multiplies (poison x curse) and a hidden entity draws neither its body nor its shadow (EntityState.js:34-58,375-478; EntityRender.js:129)', () => {
  const h = lane(), p = painter();
  h.base(); h.ev(h.unit(20, 'mob'), h.unit(21, 'mob'));
  h.ev({ e: 'opt', id: 20, body: 0, health: HEALTH.POISON | HEALTH.CURSE, effect: 0 }, { e: 'opt', id: 21, body: 0, health: 0, effect: EFFECT.HIDE });
  const sight = h.tick();
  const color = h.cue(20).color.map(v => Number(v.toFixed(6)));
  assert.deepEqual(color, [0.45, 0.06, 0.08, 1], 'curse x poison channels (:322-324, :336-338)');
  assert.equal(h.cue(20).tint, 'rgb(115,15,20)');
  assert.equal(h.cue(21).visible, false);
  const draws = p.draw(1100, sight);
  const hidden = sight.entities.find(e => e.id === 21), shown = sight.entities.find(e => e.id === 20);
  assert.equal(p.body(draws, hidden, sight), null, 'hidden: no body');
  assert.ok(p.body(draws, shown, sight), 'the poisoned one is drawn');
  // shadows are drawn first, one per visible non-self entity: the hidden one has none
  const shadows = draws.filter(d => d.args[0] !== p.image && !d.args[0].ctx?.fills?.length);
  assert.equal(shadows.length, 1, 'one shadow: the poisoned monster');
});

test('in.virtue tints on entry, in the first frame that shows the entity (Entity.js:756, EntityState.js:118-185,597-601; READY:679)', () => {
  const h = lane(), p = painter();
  h.base(); h.ev(h.unit(20, 'mob', { virtue: 8 }), h.unit(30, 'pc', { virtue: 8 }));
  const sight = h.tick();
  assert.equal(h.cue(20).tint, 'rgb(255,191,191)', 'EXPLOSIONSPIRITS 1, 0.75, 0.75 (:129-132)');
  const draws = p.draw(1000, sight);
  assert.deepEqual(p.body(draws, sight.entities.find(e => e.id === 20), sight), { frame: 0, tint: 'rgb(255,191,191)', alpha: 1 }, 'first frame already tinted');
  const mark = draws.find(d => d.args.length === 5 && d.args[0].ctx?.fills?.[0]?.[0] === 'rgb(255,191,191)');
  assert.ok(mark, 'a player with no body yet: its mark carries the tint (S12 brings the body)');
  const plain = lane(); plain.base(); plain.ev(plain.unit(20, 'mob'));
  plain.tick();
  assert.equal(plain.cue(20).tint, null, 'no virtue, no tint');
});

// ---------- F13 guard (Entity.js:706-709, :2966-2975) ----------
test('sc 19 + a plain zero-damage hit plays guard 336 at hit time + attackMT; on:0 stops the guard (Entity.js:706-711)', () => {
  const h = lane();
  h.base(); h.ev(h.unit(20, 'mob'), h.unit(21, 'mob'));
  h.ev({ e: 'sc', id: 20, type: KYRIE, on: 1 }, { e: 'act', s: 21, t: 20, amo: 400, dmo: 300, dmg: 0, dmg2: 0, div: 1, ty: 0 });
  h.tick(5000);
  assert.deepEqual(effects(h.eye, 336), [['effect', 336, 20, 5400, null]], 'startTick Renderer.tick + attackMT (400), on the target');
  h.ev({ e: 'act', s: 21, t: 20, amo: 400, dmo: 300, dmg: 1, dmg2: 0, div: 1, ty: 0 }, { e: 'act', s: 21, t: 20, amo: 400, dmo: 300, dmg: 0, dmg2: 0, div: 1, ty: 10 });
  h.tick(5100);
  assert.equal(effects(h.eye, 336).length, 1, 'damage, or not action 0: no guard');
  h.ev({ e: 'sc', id: 20, type: KYRIE, on: 0 }, { e: 'act', s: 21, t: 20, amo: 400, dmo: 300, dmg: 0, dmg2: 0, div: 1, ty: 0 });
  h.tick(5200);
  assert.equal(effects(h.eye, 336).length, 1, 'on:0 removed the guard status');
  h.ev({ e: 'act', s: 21, t: 22, amo: 400, dmo: 300, dmg: 0, dmg2: 0, div: 1, ty: 0 });
  h.tick(5300);
  assert.equal(effects(h.eye, 336).length, 1, 'a target not in sight: nothing');
});

test('the attacker attack_speed a guard needs is the one the lane wrote back (Entity.js:620-630; S16-A REPORT :141)', () => {
  const h = lane();
  h.base(); h.ev(h.unit(20, 'mob'), h.unit(21, 'mob'));
  h.ev({ e: 'act', s: 21, t: 20, amo: 700, dmo: 300, dmg: 5, dmg2: 0, div: 1, ty: 0 }); // writes 700 on 21
  h.ev({ e: 'sc', id: 20, type: KYRIE, on: 1 }, { e: 'act', s: 21, t: 20, amo: 0, dmo: 300, dmg: 0, dmg2: 0, div: 1, ty: 0 });
  h.tick(6000);
  assert.deepEqual(effects(h.eye, 336).map(call => call[3]), [6700], 'no amo: the attacker attack_speed written by its last hit');
  assert.equal(h.cue(21).attackSpeed, 700);
});

// ---------- F30 Sight / Ruwach, F32 aura, F31 emotion ----------
test('the Sight bit starts effect 22 for its own run and stops it when the bit clears (Entity.js:2526-2527,2886-2901)', () => {
  const h = lane();
  h.base(); h.ev(h.unit(20, 'mob'));
  h.ev({ e: 'opt', id: 20, body: 0, health: 0, effect: EFFECT.SIGHT });
  h.tick(7000);
  assert.deepEqual(effects(h.eye, 22), [['effect', 22, 20, 7000, { until: OPEN_ENDED }]], 'spam with no endTick: the row duration decides');
  const token = h.eye.calls.indexOf(effects(h.eye, 22)[0]) + 1; // the fake hands out tokens in call order
  h.ev({ e: 'opt', id: 20, body: 0, health: 0, effect: EFFECT.SIGHT | EFFECT.RUWACH });
  h.tick(7100);
  assert.deepEqual(effects(h.eye, 33).map(call => call.slice(1, 3)), [[33, 20]], 'Ruwach 33 is in scope now');
  assert.equal(effects(h.eye, 22).length, 1, 'an unchanged bit does nothing (S16-A deviation 3)');
  h.ev({ e: 'opt', id: 20, body: 0, health: 0, effect: 0 });
  h.tick(7200);
  assert.equal(h.eye.of('stop').length, 2, 'both bits cleared: both stop');
  assert.ok(h.eye.of('stop').some(call => call[1] === token));
});

test('99 aura: in.lv 99 holds EF_LEVEL99_3 (202) persistently, 98 does not; the own level follows the state push (EntityAura.js:28,38,66; Main.js:334)', () => {
  const h = lane({ selfLv: () => 98 });
  h.base(); h.ev(h.unit(20, 'mob', { lv: 99 }), h.unit(21, 'mob', { lv: 98 }));
  h.tick(8000);
  assert.deepEqual(effects(h.eye, 202), [['effect', 202, 20, 8000, { persistent: true }]], 'strength 1: only 202, on the 99 only');
  assert.equal(h.cue(21).state.aura, false);
  h.setLevel(() => 99);
  h.tick(8100);
  assert.deepEqual(effects(h.eye, 202).map(call => call[2]), [20, 10], 'own level 99 from the state push');
  h.setLevel(() => 98);
  h.tick(8200);
  assert.equal(h.eye.of('stop').length, 1, 'own level below 99: the own aura stops');
  h.ev({ e: 'opt', id: 20, body: 0, health: 0, effect: EFFECT.HIDE });
  h.tick(8300);
  assert.equal(h.eye.of('stop').length, 2, 'hidden: no aura (EntityAura.js:66 isVisible)');
});

test('the engine ending every effect (pause, a new map, a fault) places the aura again, not a Sight run (EffectManager.js:451-470; Entity.js:2900)', () => {
  const h = lane();
  h.base(); h.ev(h.unit(20, 'mob', { lv: 99 }), h.unit(21, 'mob'));
  h.ev({ e: 'opt', id: 21, body: 0, health: 0, effect: EFFECT.SIGHT });
  h.tick(9000);
  assert.equal(effects(h.eye, 202).length, 1); assert.equal(effects(h.eye, 22).length, 1);
  h.eye.bump();
  h.tick(9100);
  assert.deepEqual(effects(h.eye, 202).map(call => [call[2], call[3]]), [[20, 9000], [20, 9100]], 'the aura is placed again');
  assert.equal(effects(h.eye, 22).length, 1, 'a Sight run is not replayed');
  assert.deepEqual(h.eye.of('stop'), [], 'the cleared tokens are forgotten, never stopped: the engine ended them');
  h.tick(9200);
  assert.equal(effects(h.eye, 202).length, 2, 'once per clear');
  h.ev({ e: 'opt', id: 21, body: 0, health: 0, effect: 0 });
  h.tick(9300);
  assert.deepEqual(h.eye.of('stop'), [], 'the Sight bit clearing after the clear has no live token to stop');
});

test('emotion: no emotion sprite on this canvas yet, so nothing is drawn and the reason is counted (Entity.js:535-545; S16-A asset rule)', () => {
  const h = lane();
  h.base(); h.ev(h.unit(20, 'mob'));
  h.ev({ e: 'emo', id: 20, emo: 3 }, { e: 'emo', id: 20, emo: 9999 });
  h.tick();
  assert.equal(h.eye.calls.length, 0);
  assert.deepEqual(h.states.diagnostics().skipped, { 'asset-missing': 1, 'unknown-emotion': 1 });
});

// ---------- life of what was placed ----------
test('what an entity holds ends with it: out stops its aura, a base or an end frame stops all, a dropped lane releases (Entity.js onEntityVanish; MapRenderer.js:240)', () => {
  const h = lane();
  h.base(); h.ev(h.unit(20, 'mob', { lv: 99 }), h.unit(21, 'mob', { lv: 99 }));
  h.tick(10000);
  assert.equal(effects(h.eye, 202).length, 2);
  h.ev({ e: 'out', id: 20, why: 0 });
  h.tick(10100);
  assert.deepEqual(h.eye.of('stop'), [['stop', 1]], 'only the leaver');
  h.base(); h.ev(h.unit(21, 'mob', { lv: 99 }));
  h.tick(10200);
  assert.deepEqual(h.eye.of('stop').map(call => call[1]), [1, 2], 'a base ends what the old table held');
  assert.equal(effects(h.eye, 202).length, 3, 'and the entity entering again starts its own');
  h.end();
  h.tick(10300);
  assert.deepEqual(h.eye.of('stop').map(call => call[1]), [1, 2, 3], 'an end frame drops the table: its aura goes');
  const k = lane();
  k.base(); k.ev(k.unit(20, 'mob', { lv: 99 }));
  k.tick(11000);
  k.states.release(k.eye);
  assert.equal(k.eye.of('stop').length, 1, 'the link drops its lane: what it placed ends');
  assert.equal(k.states.diagnostics().held, 0);
});

test('a re-entry of a known entity keeps its aura without a second one (Entity.js:119-120,285)', () => {
  const h = lane();
  h.base(); h.ev(h.unit(20, 'mob', { lv: 99 }));
  h.tick(12000);
  h.ev(h.unit(20, 'mob', { lv: 99 }));
  h.tick(12100);
  assert.equal(effects(h.eye, 202).length, 1, 'aura.isLoaded: no second start');
});

// ---------- the Legacy setters, side by side (EntityState.js recalculateBlendingColor, isVisible) ----------
const LEGACY = `${(process.env.ODIN_LEGACY_ROOT || 'E:/codex-task-data/upstream/roBrowserLegacy').replaceAll('\\', '/')}/src`;
const noLegacy = existsSync(`${LEGACY}/Renderer/Entity/EntityState.js`) ? false : `Legacy differential not run: ${LEGACY} is not on this machine`;
if (noLegacy) console.log(`SKIP ${noLegacy}`);
test('the drawn colour and visibility equal the real Legacy setters for random body / health / effect / virtue sequences', { skip: noLegacy }, async () => {
  globalThis.__odinDrawLegacy = { Sound: { playPosition() {}, play() {} }, Session: { Entity: null }, EffectManager: { spam() {}, remove() {} }, Configs: { getServer: () => null } };
  const stubs = { 'Audio/SoundManager.js': 'export default globalThis.__odinDrawLegacy.Sound;', 'Engine/SessionStorage.js': 'export default globalThis.__odinDrawLegacy.Session;',
    'Renderer/EffectManager.js': 'export default globalThis.__odinDrawLegacy.EffectManager;', 'Core/Configs.js': 'export default globalThis.__odinDrawLegacy.Configs;' };
  const stubUrl = 'odin-draw-legacy-stub:///', srcUrl = pathToFileURL(LEGACY).href;
  registerHooks({
    resolve(specifier, context, next) {
      if (Object.hasOwn(stubs, specifier)) return { url: `${stubUrl}${specifier}`, shortCircuit: true };
      if (/^(DB|Renderer|Engine|Core|Preferences)\//.test(specifier)) return { url: pathToFileURL(`${LEGACY}/${specifier}`).href, shortCircuit: true };
      return next(specifier, context);
    },
    load(url, context, next) {
      if (url.startsWith(stubUrl)) return { format: 'module', source: stubs[url.slice(stubUrl.length)], shortCircuit: true };
      if (url.startsWith(srcUrl)) return { format: 'module', source: readFileSync(fileURLToPath(url), 'utf8'), shortCircuit: true };
      return next(url, context);
    },
  });
  const { default: Init } = await import(pathToFileURL(`${LEGACY}/Renderer/Entity/EntityState.js`).href);
  const host = () => {
    const entity = { attachments: { add() {}, remove() {} }, animation: { play: true }, ACTION: { IDLE: 0, FREEZE2: -1, READYFIGHT: -1, DIE: 4 }, position: [0, 0, 0],
      setAction() {}, costume: 0, _job: 0, objecttype: 1, Camouflage: 0, Stealthfield: 0, Shadowform: 0 };
    Init.call(entity);
    entity._bodyState = 0; entity._healthState = 0; entity._effectState = 0; entity._virtue = 0;
    return entity;
  };
  let seed = 7;
  const rnd = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const bodies = [0, 1, 2, 3, 4, 6], effectBits = [0, EFFECT.SIGHT, EFFECT.HIDE, EFFECT.CLOAK, EFFECT.INVISIBLE, EFFECT.CHASEWALK, EFFECT.RUWACH];
  const virtues = [0, 1, 8, 32, 0x80, 0x800, 0x1000, 0x4000, 8 | 0x800, 0x200];
  const bad = [];
  for (let run = 0; run < 300; run++) {
    const h = lane(), legacy = host();
    h.base();
    const virtue = virtues[rnd(virtues.length)];
    h.ev(h.unit(20, 'mob', { virtue }));
    legacy.virtue = virtue;
    for (let step = 0; step < 12; step++) {
      const body = bodies[rnd(bodies.length)], health = rnd(512), effect = effectBits[rnd(effectBits.length)] | effectBits[rnd(effectBits.length)];
      h.ev({ e: 'opt', id: 20, body, health, effect });
      legacy.bodyState = body; legacy.healthState = health; legacy.effectState = effect;
      h.tick();
      const cue = h.cue(20), want = [...legacy.effectColor];
      const same = cue.color.every((v, c) => Math.abs(v - want[c]) < 1e-6) && cue.visible === legacy.isVisible();
      if (!same) bad.push({ run, step, virtue, body, health, effect, ours: [...cue.color, cue.visible], legacy: [...want, legacy.isVisible()] });
    }
  }
  assert.deepEqual(bad.slice(0, 3), [], `${bad.length} of 3600 states differ`);
});

// ---------- ROBROWSER-MAP rule 4: a closed eye does no frame work ----------
test('closed eye (after its 0.9 s close): no rAF, no tick, no state cue, no draw; the tinted frames and every placed effect are gone', () => {
  const eyeModule = globalThis.roOdinEye;
  let h, k, ticks = 0, presented = 0, link = null;
  const p = painter();
  // The link as app.js composes it: sightFrame -> roOdinSight.tick -> the lane; scene draws the sight view. Built on the open intent, dropped on close.
  globalThis.roOdinEye = { ...eyeModule, mount: options => eyeModule.mount({ ...options,
    onIntent: on => { if (on) { link = lane({ eye: null }); link.base(); link.ev(link.unit(20, 'mob', { lv: 99, virtue: 8 })); } else { link?.states.release(h?.eye); link = null; } },
    sightFrame: t => { ticks++; if (!link) return; link.tl.due(link.at); const view = link.tl.view(link.at); presented++; link.states.present(h.eye, t, view); if (view.entities.length) p.draw(t, view); },
    sightActive: () => link !== null }) };
  try { h = mountFx({ open: false }); } finally { globalThis.roOdinEye = eyeModule; }
  try {
    h.eye.open(false);
    h.step(16); h.step(16);
    assert.ok(presented >= 2 && p.made.length > 0, 'open: the lane is ticked and a tinted frame built');
    k = { ticks, presented, draws: p.ctx.draws.length };
    h.eye.close();
    for (let n = 0; n < 80; n++) h.step(16); // the 0.9 s closing and past it
    assert.equal(h.eye.state().phase, 'closed');
    assert.equal(h.eye.state().running, false, 'no rAF scheduled');
    assert.equal(h.frames.size, 0);
    const after = { ticks, presented };
    for (let n = 0; n < 20; n++) h.step(16);
    assert.deepEqual({ ticks, presented }, after, 'no frame, so no tick and no state work');
    assert.equal(link, null, 'the lane (and its table and states) is dropped with the intent');
    assert.equal(h.stats().active, 0, 'every placed effect is gone');
    assert.ok(k.ticks > 0);
    p.view.close();
    const built = p.made.length;
    const again = lane(); again.base(); again.ev(again.unit(20, 'mob', { virtue: 8 }));
    p.draw(1, again.tick());
    assert.equal(p.made.length, built + 2, 'the tinted frame was released with the eye: it is built again (plus the shadow texture)');
  } finally { h.cleanup(); }
});

// ---------- the two eye entries the states use: sound (EntityState.js Sound.playPosition) and fxEra (the engine's clear count) ----------
test('eye.sound plays through the FX sound outlet only while open, and the sound is withdrawn when the eye closes; eye.fxEra moves on every engine clear', () => {
  const h = mountFx({ open: false });
  try {
    h.eye.sound('_poison.wav', 20, h.now());
    assert.equal(h.sounds.length, 0, 'a closed eye plays no state sound');
    h.eye.open(false); h.step(16);
    const era = h.eye.fxEra();
    assert.equal(era, h.stats().generation, 'fxEra is the engine generation');
    h.eye.sound('_poison.wav', 20, 1234);
    assert.deepEqual(h.sounds.map(s => [s.wav, s.when, s.valid()]), [['_poison.wav', 1234, true]]);
    // the cell the sound is heard from is the entity's (Sound.playPosition at entity.position), asked of the mount's soundCell per view
    const cells = [];
    h.options.playEffect = (wav, when, valid, cell) => cells.push(cell);
    h.options.soundCell = (entity, view) => entity === 20 ? [entity, view] : undefined;
    h.eye.sound('_curse.wav', 20, 1300); h.eye.sound('_curse.wav', 21, 1300);
    assert.deepEqual(cells.map(cell => cell('v')), [[20, 'v'], null], 'the entity\'s cell; none known: null, not undefined');
    h.eye.close();
    assert.equal(h.sounds[0].valid(), false, 'a sound still waiting is dropped once the eye closes');
    for (let n = 0; n < 80; n++) h.step(16);
    h.eye.open(false); h.step(16);
    assert.ok(h.eye.fxEra() > era, `the close cleared the engine: era ${era} -> ${h.eye.fxEra()}`);
    assert.equal(h.eye.fxEra(), h.stats().generation);
  } finally { h.cleanup(); }
});

// ---------- the rest of the colour, pose and visibility rules, each from Legacy ----------
test('virtue QUICKEN takes the blue out; MARIONETTE draws at half alpha and the next body is opaque again (EntityState.js:118-185, EntityRender.js)', () => {
  const V = T.virtue.bits, h = lane(), p = painter();
  h.base(); h.ev(h.unit(20, 'mob', { virtue: V.QUICKEN }), h.unit(21, 'mob', { virtue: V.MARIONETTE }), h.unit(22, 'mob'));
  const sight = h.tick();
  assert.equal(h.cue(20).tint, 'rgb(255,255,0)', 'QUICKEN writes blue 0 (:121-123)');
  assert.deepEqual([h.cue(21).tint, h.cue(21).alpha], ['rgb(255,87,181)', 0.5], 'MARIONETTE 1, 0.34, 0.71, 0.5');
  for (const t of [1000, 1100]) {
    const draws = p.draw(t, sight), of = id => p.body(draws, sight.entities.find(e => e.id === id), sight);
    assert.deepEqual([of(20).alpha, of(21).alpha, of(22).alpha], [1, 0.5, 1], 'the alpha multiplies the one body it belongs to');
    assert.deepEqual(draws.filter(d => d.alpha !== 1).length, 1, 'every other draw (shadows, bodies) is opaque');
  }
});

test('an entity the store does not hold gets no state; an act on an unknown target still writes its attacker\'s attack speed (Entity.js:2521-2524,536-537,630)', () => {
  const h = lane();
  h.base(); h.ev(h.unit(21, 'mob'));
  h.tick();
  const applied = h.states.diagnostics().applied;
  // (an in the store refuses rejects the whole lane frame, rift-core; so "not held" is an id that never entered)
  h.ev({ e: 'opt', id: 41, body: 2, health: 0, effect: 0 }, { e: 'emo', id: 41, emo: 3 }, { e: 'sc', id: 41, type: KYRIE, on: 1 });
  h.tick();
  assert.equal(h.states.diagnostics().applied, applied, 'events for nobody are not run');
  assert.deepEqual(h.eye.calls, [], 'nothing asked of the eye for an entity that is not there');
  h.ev({ e: 'act', s: 21, t: 42, amo: 400, dmo: 300, dmg: 0, dmg2: 0, div: 1, ty: 0 });
  h.tick();
  assert.equal(h.cue(21).attackSpeed, 400, 'srcEntity.attack_speed is written before the target is looked at');
});

test('a stoned entity seen again plays its entry pose (set() starts with IDLE and the pose comes last, Renderer/Entity/Entity.js:234,315-323); dead on entry is the store\'s die', () => {
  const h = lane(), p = painter();
  h.base(); h.ev(h.unit(20, 'mob'));
  let sight = h.tick();
  p.draw(1000, sight); p.draw(1100, sight = h.tick(1100));
  h.ev({ e: 'opt', id: 20, body: 1, health: 0, effect: 0 });
  sight = h.tick(1100);
  assert.deepEqual([1150, 1250].map(t => p.body(p.draw(t, sight = h.tick(t)), sight.entities.find(e => e.id === 20), sight).frame), [1, 1], 'stoned: held');
  h.at = 1300; h.ev(h.unit(20, 'mob'));
  sight = h.tick(1300);
  const frames = [1300, 1400, 1500].map(t => p.body(p.draw(t, sight = h.tick(t)), sight.entities.find(e => e.id === 20), sight));
  assert.deepEqual(frames.map(b => b.frame), [0, 1, 0], 'the entry pose plays (play true), from the in (standAt), not from where the stone held it');
  assert.equal(frames[0].tint, 'rgb(26,26,26)', 'the stone colour stays: the body state did not change');
  h.ev(h.unit(23, 'mob', { st: 1 }));
  h.tick();
  assert.equal(h.cue(23).pose, null, 'DIE is not a state pose: the store poses the death (odin-entities st)');
});

test('an entry\'s stand runs on the store\'s clock from the in (standAt, EntityAction.js:133), not from the first frame that saw it; a frozen body seen again plays', () => {
  const h = lane(), p = painter();
  h.base(); h.ev(h.unit(20, 'mob'));
  let sight;
  const frames = [1100, 1200, 1300].map(t => frameOf(p, h, 20, t, sight = h.tick(t)));
  assert.deepEqual(frames, [1, 0, 1], 'it came in at 1000: 100 ms later it is on frame 1 already');
  assert.equal(h.cue(20).pose.entry, true, 'the in\'s pose is an entry');
  h.at = 1300; h.ev({ e: 'opt', id: 20, body: 2, health: 0, effect: 0 });
  assert.deepEqual([1350, 1450].map(t => frameOf(p, h, 20, t, h.tick(t))), [0, 0], 'frozen: FREEZE2 holds frame 0');
  assert.equal(h.cue(20).pose.entry, false, 'an opt\'s pose is not an entry');
  h.at = 1500; h.ev(h.unit(20, 'mob'));
  assert.deepEqual([1550, 1650].map(t => frameOf(p, h, 20, t, h.tick(t))), [0, 1], 'seen again at 1500: the freeze pose ends with the entry, its stand from 1500');
});

test('the viewer\'s own Clairvoyance draws a hidden entity black, still not isVisible, and hides it again when it ends (Entity.js:2014-2022; EntityRender.js:129 draws while effectColor[3] is not 0)', () => {
  const CLAIRVOYANCE = Number(Object.entries(T.sc.names).find(([, name]) => name === 'CLAIRVOYANCE')[0]);
  const h = lane(), p = painter();
  h.base(); h.ev(h.unit(21, 'mob'), { e: 'opt', id: 21, body: 0, health: 0, effect: EFFECT.HIDE });
  let sight = h.tick();
  assert.equal(h.cue(21).visible, false);
  h.ev({ e: 'sc', id: 10, type: CLAIRVOYANCE, on: 1 });
  sight = h.tick();
  assert.deepEqual([h.cue(21).visible, h.cue(21).tint, h.cue(21).alpha, h.states.diagnostics().intravision], [false, 'rgb(0,0,0)', 1, true],
    'intravision: hide is black at alpha 1; isVisible stays false (EntityState.js:539)');
  assert.equal(p.body(p.draw(1200, sight), sight.entities.find(e => e.id === 21), sight)?.tint, 'rgb(0,0,0)', 'drawn, black');
  h.ev({ e: 'sc', id: 10, type: CLAIRVOYANCE, on: 0 });
  sight = h.tick();
  assert.equal(h.cue(21).visible, false, 'hidden again');
  assert.equal(p.body(p.draw(1300, sight), sight.entities.find(e => e.id === 21), sight), null);
});

test('an attachment\'s stop is counted with no painter; nothing is asked of the eye for it (EntityState.js:300-370 attachments.remove)', () => {
  const h = lane();
  h.base(); h.ev(h.unit(20, 'mob'));
  h.tick();
  h.ev({ e: 'opt', id: 20, body: 0, health: HEALTH.CURSE, effect: 0 }, { e: 'opt', id: 20, body: 0, health: 0, effect: 0 });
  h.tick();
  assert.deepEqual(h.states.diagnostics().skipped, { 'asset-missing': 1, 'no-painter': 1 }, 'curse on: no sprite (asset-missing); curse off: the stop (no-painter)');
  assert.deepEqual(h.eye.of('sound').map(call => call[1]), ['_curse.wav']);
});

test('the queue to the eye holds 4096 items between two frames; the 4097th is dropped and counted', () => {
  const h = lane();
  h.base(); h.ev(h.unit(20, 'mob'));
  h.tick();
  const poison = n => Array.from({ length: n }, () => [{ e: 'opt', id: 20, body: 0, health: HEALTH.POISON, effect: 0 }, { e: 'opt', id: 20, body: 0, health: 0, effect: 0 }]).flat();
  for (const n of [1000, 1000, 1000, 1000, 97]) { h.ev(...poison(n)); h.tl.due(h.at); } // five lane frames, no eye frame between them
  assert.deepEqual([h.states.diagnostics().queued, h.states.diagnostics().dropped], [4096, 1]);
  h.tick();
  assert.equal(h.eye.of('sound').length, 4096, 'each poisoning plays _poison.wav: 4096 reach the eye');
});

test('present before any frame and with no eye does nothing (the lane opens before its base arrives; the eye may not be mounted)', () => {
  const states = createSightStates({ selfLv: () => 99 }), eye = fakeEye();
  states.present(eye, 1, { entities: [] });
  states.present(null, 1, { entities: [] });
  assert.deepEqual(eye.calls, []);
  const h = lane({ eye: null });
  h.base(); h.ev(h.unit(20, 'mob', { lv: 99 }));
  h.tick();
  assert.equal(h.states.diagnostics().queued, 2, 'with no eye nothing is taken: the clear and the aura wait');
});

test('release with no eye forgets what was held and what waits; a stop the engine did not do is not counted', () => {
  const eye = fakeEye();
  const h = lane({ eye });
  h.base(); h.ev(h.unit(20, 'mob', { lv: 99 }));
  h.tick();
  assert.equal(h.states.diagnostics().held, 1);
  h.ev({ e: 'opt', id: 20, body: 0, health: HEALTH.POISON, effect: 0 });
  h.tl.due(h.at);
  h.states.release(null);
  assert.deepEqual([h.states.diagnostics().held, h.states.diagnostics().queued], [0, 0], 'the lane went with no eye: nothing to stop, nothing kept');
  h.states.present(eye, h.at, h.tl.view(h.at));
  assert.deepEqual(eye.of('sound'), [], 'what waited is not placed after the release');
  const dead = { ...fakeEye(), stop: () => 0 };
  const g = lane({ eye: dead });
  g.base(); g.ev(g.unit(20, 'mob', { lv: 99 }));
  g.tick();
  g.states.release(dead);
  assert.deepEqual([g.states.diagnostics().stopped, g.states.diagnostics().held], [0, 0], 'the engine stopped nothing (a token it had already ended)');
});

test('only in / opt / sc / emo / act run the state layer; the own level does nothing once the self is out', () => {
  const h = lane();
  h.base(); h.ev(h.unit(20, 'mob'));
  h.tick();
  const applied = h.states.diagnostics().applied;
  h.ev({ e: 'mv', id: 20, fx: 100, fy: 100, tx: 101, ty: 100, t0: h.at }, { e: 'hp', id: 20, hp: 5, mhp: 10 }, { e: 'stop', id: 20, x: 101, y: 100 });
  h.tick();
  assert.equal(h.states.diagnostics().applied, applied, 'a move, an hp and a stop are not state events');
  h.ev({ e: 'out', id: 10, why: 0 });
  h.tick();
  h.setLevel(() => 99);
  h.tick();
  assert.equal(h.states.diagnostics().applied, applied, 'no self to give the level to');
});

test('an aura that arrives in the same frame as the lane\'s end is placed and then ended with the table (MapRenderer.js:240)', () => {
  const h = lane();
  h.base(); h.ev(h.unit(20, 'mob', { lv: 99 }));
  h.tl.due(h.at); // the lane applied the entry; no eye frame yet
  h.end();
  h.tick();
  assert.equal(effects(h.eye, 202).length, 1);
  assert.deepEqual([h.eye.of('stop').length, h.states.diagnostics().held], [1, 0], 'nothing held on a dropped table');
});

test('the held effects\' book: a stop forgets its token and its record, a new entity on the same id replaces the aura, a one-shot the engine refused is counted as such', () => {
  const h = lane();
  h.base(); h.ev(h.unit(20, 'mob', { lv: 99 }), h.unit(21, 'mob'));
  h.ev({ e: 'opt', id: 21, body: 0, health: 0, effect: EFFECT.SIGHT });
  h.tick();
  assert.equal(h.states.diagnostics().held, 2, 'the aura and the Sight run');
  h.ev({ e: 'opt', id: 21, body: 0, health: 0, effect: 0 });
  h.tick();
  assert.deepEqual([h.eye.of('stop').length, h.states.diagnostics().held], [1, 1], 'the Sight token is stopped and forgotten');
  h.ev({ e: 'out', id: 21, why: 0 });
  h.tick();
  assert.equal(h.eye.of('stop').length, 1, 'its out has nothing left to stop');
  // Entity.js:119 a known GID is set() again; odin-entities makes a new entity when the class changes, so the state starts over: one aura still.
  h.ev({ ...h.unit(20, 'mob', { lv: 99 }), cls: 1003 });
  h.tick();
  assert.deepEqual([effects(h.eye, 202).length, h.eye.of('stop').length, h.states.diagnostics().held], [2, 2, 1], 'the old aura stopped, the new one held');
  // the level drops below 99 on a re-entry: the aura stops and is not placed again by the next engine clear (EntityAura.js:66)
  h.ev({ ...h.unit(20, 'mob', { lv: 98 }), cls: 1003 });
  h.tick();
  assert.deepEqual([h.eye.of('stop').length, h.states.diagnostics().held], [3, 0]);
  h.eye.bump();
  h.tick();
  assert.equal(effects(h.eye, 202).length, 2, 'a stopped aura is not resumed');
  // the guard is a one-shot: an engine that places nothing makes it unplaced, not placed
  const refusing = { ...fakeEye(), effect: () => 0 };
  const g = lane({ eye: refusing });
  g.base(); g.ev(g.unit(20, 'mob'), g.unit(21, 'mob'));
  g.ev({ e: 'sc', id: 20, type: KYRIE, on: 1 }, { e: 'act', s: 21, t: 20, amo: 400, dmo: 300, dmg: 0, dmg2: 0, div: 1, ty: 0 });
  g.tick();
  assert.deepEqual([g.states.diagnostics().placed, g.states.diagnostics().unplaced], [0, 1]);
  const placedBefore = h.states.diagnostics().placed;
  h.ev(h.unit(30, 'mob'), { e: 'sc', id: 30, type: KYRIE, on: 1 }, { e: 'act', s: 20, t: 30, amo: 400, dmo: 300, dmg: 0, dmg2: 0, div: 1, ty: 0 });
  h.tick();
  assert.equal(h.states.diagnostics().placed, placedBefore + 1, 'an engine that placed it: placed');
});

// ---------- the scene's own book of poses and stops (odin-sight-view takePose / pruneStates / forget) ----------
const frameOf = (p, h, id, t, sight) => p.body(p.draw(t, sight), sight.entities.find(e => e.id === id), sight)?.frame;

test('a stopped body keeps the clocks it stopped at while the lane goes on (EntityState.js:241 animation.play = false)', () => {
  const h = lane(), p = painter();
  h.base(); h.ev(h.unit(20, 'mob'));
  let sight = h.tick(1000);
  p.draw(1000, sight);
  h.at = 1100; h.ev({ e: 'opt', id: 20, body: 1, health: 0, effect: 0 });
  sight = h.tick(1100);
  const held = frameOf(p, h, 20, 1150, sight);
  h.at = 1400; h.ev(h.unit(21, 'mob'));
  sight = h.tick(1400);
  assert.deepEqual([1450, 1550, 1650].map(t => frameOf(p, h, 20, t, sight)), [held, held, held], 'the frame it stopped on, with the lane 300 ms on and another body come in');
});

test('a pose a new lane gives again is taken again: the scene forgets the poses of bodies that left and of a closed eye', () => {
  const run = (p, between) => {
    const h = lane();
    h.base(); h.ev(h.unit(20, 'mob'));
    let sight = h.tick(1000); p.draw(1000, sight);
    h.ev({ e: 'opt', id: 20, body: 2, health: 0, effect: 0 }); sight = h.tick(1000); p.draw(1010, sight);
    h.ev({ e: 'opt', id: 20, body: 0, health: 0, effect: 0 }); sight = h.tick(1000);
    const frames = [1300, 1400, 1500].map(t => frameOf(p, h, 20, t, sight));
    between(h);
    return frames;
  };
  for (const [name, between] of [
    ['the body left (out)', h => { h.ev({ e: 'out', id: 20, why: 0 }); return h.tick(3000); }], // past its fade-out
  ]) {
    const p = painter();
    const first = run(p, h => { const empty = between(h); p.draw(1600, empty); });
    const second = run(p, () => {});
    assert.notEqual(first[0], first[1], `${name}: READYFIGHT plays after the thaw`);
    assert.deepEqual(second, first, `${name}: the second lane's same poses (same numbers) are taken again`);
  }
  const p = painter();
  const first = run(p, () => p.view.close());
  assert.deepEqual(run(p, () => {}), first, 'after a closed eye the same poses are taken again');
});

test('a stop a new lane gives again holds its own frame: the scene forgets the stops of bodies that left and of a closed eye', () => {
  const run = (p, at, after) => {
    const h = lane();
    h.base(); h.ev(h.unit(20, 'mob'));
    p.draw(1000, h.tick(1000)); // standAt 1000: the entry stand's clock
    h.ev({ e: 'opt', id: 20, body: 1, health: 0, effect: 0 });
    const frames = [at, at + 100, at + 200].map(t => frameOf(p, h, 20, t, h.tick(t)));
    after(h);
    return frames;
  };
  for (const [name, leave] of [['the body left (out)', (p, h) => { h.ev({ e: 'out', id: 20, why: 0 }); p.draw(2000, h.tick(3000)); }], ['the eye closed', p => p.view.close()]]) {
    const p = painter();
    const first = run(p, 1150, h => leave(p, h)), second = run(p, 1200, () => {});
    assert.deepEqual([first, second], [[1, 1, 1], [0, 0, 0]], `${name}: each lane's stone holds the frame it met`);
  }
});

test('a body that plays on keeps its clock when another body comes in (the scene re-sorts, it does not take the pose again)', () => {
  const h = lane(), p = painter();
  h.base(); h.ev(h.unit(20, 'mob'));
  let sight = h.tick(1000); p.draw(1000, sight);
  h.ev({ e: 'opt', id: 20, body: 2, health: 0, effect: 0 }); sight = h.tick(1000); p.draw(1000, sight);
  h.ev({ e: 'opt', id: 20, body: 0, health: 0, effect: 0 }); sight = h.tick(1000);
  assert.deepEqual([1000, 1100].map(t => frameOf(p, h, 20, t, sight)), [0, 1]);
  h.ev({ e: 'opt', id: 20, body: 1, health: 0, effect: 0 }); sight = h.tick(1000);
  assert.equal(frameOf(p, h, 20, 1100, sight), 1, 'stoned on frame 1');
  h.ev(h.unit(21, 'mob')); sight = h.tick(1000);
  assert.deepEqual([1150, 1250, 1350].map(t => frameOf(p, h, 20, t, sight)), [1, 1, 1], 'a new body in the scene takes nothing again');
  h.ev({ e: 'opt', id: 20, body: 0, health: 0, effect: 0 }); sight = h.tick(1000);
  const played = [1400, 1500].map(t => frameOf(p, h, 20, t, sight));
  h.ev(h.unit(22, 'mob')); sight = h.tick(1000);
  assert.deepEqual([1400, 1500].map(t => frameOf(p, h, 20, t, sight)), played, 'nor a playing one');
});

test('a walk that starts after a pose ends it (EntityWalk.js:478-485, by the server times); a dead body is not posed over (Entity.js:393-397)', () => {
  const h = lane(), p = painter();
  h.base(); h.ev(h.unit(20, 'mob'), h.unit(23, 'mob'));
  let sight = h.tick(1000); p.draw(1000, sight);
  h.ev({ e: 'opt', id: 20, body: 2, health: 0, effect: 0 });
  h.at = 1200; h.ev({ e: 'mv', id: 20, fx: 106, fy: 100, tx: 116, ty: 100, t0: 1200 });
  sight = h.tick(1500);
  assert.equal(frameOf(p, h, 20, 1500, sight), 2, 'walking (move frame), not the freeze pose');
  p.view.onCue({ kind: 'die', entity: 23, t: 1500, occurredAt: '2026-01-01T00:00:00Z' });
  h.ev({ e: 'opt', id: 23, body: 2, health: 0, effect: 0 });
  sight = h.tick(1500);
  assert.equal(frameOf(p, h, 23, 1600, sight), 3, 'the death frame stays');
});

test('the tinted frames: multiplied (SpriteRenderer.color), cached per (frame, colour), and the cache starts over past 256', () => {
  const h = lane(), p = painter();
  h.base(); h.ev(h.unit(20, 'mob'));
  const sight = h.tick();
  const cue = sight.entities.find(e => e.id === 20).cue;
  const paintAs = (css, t) => { cue.tint = css; p.draw(t, sight); };
  paintAs('rgb(1,2,3)', 1000);
  const tinted = p.made.at(-1);
  assert.deepEqual(tinted.ctx.fills[0].slice(0, 2), ['rgb(1,2,3)', 'multiply'], 'the colour multiplies the frame');
  assert.equal(tinted.ctx.globalCompositeOperation, 'destination-in', 'then the frame\'s own alpha cuts it');
  const base = p.made.length;
  paintAs('rgb(1,2,3)', 1000);
  assert.equal(p.made.length, base, 'the same frame and colour: no new canvas');
  for (let n = 1; n < 256; n++) paintAs(`rgb(${n},0,0)`, 1000);
  assert.equal(p.made.length, base + 255, '256 tinted frames held');
  paintAs('rgb(0,9,0)', 1000);
  assert.equal(p.made.length, base + 256, 'the 257th starts the cache over');
  paintAs('rgb(1,2,3)', 1000);
  assert.equal(p.made.length, base + 257, 'so the first is built again');
});

test('hidden: the own hero still casts its shadow (its body is the hero painter\'s); under Clairvoyance a hidden body casts one (EntityRender.js:129,370-383)', () => {
  const CLAIRVOYANCE = Number(Object.entries(T.sc.names).find(([, name]) => name === 'CLAIRVOYANCE')[0]);
  const h = lane(), p = painter();
  h.base(); h.ev(h.unit(21, 'mob'), { e: 'opt', id: 10, body: 0, health: 0, effect: EFFECT.HIDE }, { e: 'opt', id: 21, body: 0, health: 0, effect: EFFECT.HIDE });
  let sight = h.tick();
  const stage = { pxPerCell: 17.5, feet: 18, paintHero() {}, heroShadow: true };
  const shadows = () => { p.ctx.draws.length = 0; p.view.draw(p.ctx, 1100, sight, stage); return p.ctx.draws.filter(d => d.args[0] !== p.image && !d.args[0].ctx?.fills?.length).length; };
  assert.equal(shadows(), 1, 'the hero\'s shadow only');
  h.ev({ e: 'sc', id: 10, type: CLAIRVOYANCE, on: 1 });
  sight = h.tick();
  assert.equal(shadows(), 2, 'the black body has its shadow too');
});

test('a scene with no state layer (a lane built without states) draws as before: no cue, no tint, no pose', () => {
  const tl = createTimeline({ delayMs: 0 }), p = painter();
  const unit = (id, kd) => ({ e: 'in', at: 1000, id, kd, cls: kd === 'mob' ? 1002 : 0, x: 100 + (id % 7), y: 100, dir: 2, st: 0, spd: 150, opt: 0, lv: 7, src: 'sight' });
  tl.ingest({ v: 1, t: 'sight', cid: 9, aid: 3, epoch: 'e', k: 'base', ss: 0, ts: 1000, map: 'prt_fild08', self: unit(10, 'pc') }, 1000);
  tl.ingest({ v: 1, t: 'sight', cid: 9, aid: 3, epoch: 'e', k: 'ev', ss: 1, ts: 1000, ev: [unit(20, 'mob')] }, 1000);
  tl.due(1000);
  const sight = tl.view(1000);
  assert.equal(sight.entities.find(e => e.id === 20).cue, undefined);
  const bodies = [1000, 1100, 1200, 1300].map(t => p.body(p.draw(t, sight), sight.entities.find(e => e.id === 20), sight));
  assert.deepEqual(bodies.map(body => [body.tint, body.alpha]), Array(4).fill([null, 1]), 'drawn from the atlas itself, opaque');
});

test('the scene\'s state book holds only bodies it shows and only what was taken; a closed eye holds nothing (ROBROWSER-MAP rule 4)', () => {
  const h = lane(), p = painter();
  h.base(); h.ev(h.unit(20, 'mob'), h.unit(21, 'mob'));
  let sight = h.tick(1000); p.draw(1000, sight);
  assert.deepEqual(p.view.stats(), { tints: 0, posed: 2, stills: 0 }, 'two entry poses, nothing stopped, nothing tinted');
  h.ev({ e: 'opt', id: 21, body: 1, health: 0, effect: 0 });
  sight = h.tick(1000); p.draw(1100, sight);
  assert.deepEqual(p.view.stats(), { tints: 1, posed: 2, stills: 1 }, 'the stone: one stop, one tinted frame');
  h.ev({ e: 'out', id: 21, why: 0 });
  sight = h.tick(3000); p.draw(3000, sight);
  assert.deepEqual(p.view.stats(), { tints: 1, posed: 1, stills: 0 }, 'the body left: its pose and stop go (the tinted frame stays cached)');
  // a body that comes in dead on the id of one that was posed: no pose of its own, nothing taken over (Entity.js:393-397)
  h.ev({ ...h.unit(20, 'mob', { st: 1 }), cls: 1003 });
  sight = h.tick(3000);
  assert.equal(frameOf(p, h, 20, 3100, sight), 3, 'dead');
  p.view.close();
  assert.deepEqual(p.view.stats(), { tints: 0, posed: 0, stills: 0 }, 'closed: state colours and poses cleared');
});

test('a body that walked and stood, then stopped by a stone, keeps the frame it stopped on while the lane goes on (EntityWalk.js:478-485; EntityState.js:241)', () => {
  const h = lane(), p = painter();
  h.base(); h.ev(h.unit(20, 'mob'));
  let sight = h.tick(1000); p.draw(1000, sight);
  h.at = 1100; h.ev({ e: 'mv', id: 20, fx: 106, fy: 100, tx: 107, ty: 100, t0: 1100 });
  sight = h.tick(1100); p.draw(1100, sight);
  h.at = 1400; h.ev({ e: 'opt', id: 20, body: 1, health: 0, effect: 0 });
  sight = h.tick(1400);
  const held = frameOf(p, h, 20, 1450, sight);
  h.at = 1700; h.ev(h.unit(21, 'mob'));
  sight = h.tick(1700);
  assert.deepEqual([1750, 1850].map(t => frameOf(p, h, 20, t, sight)), [held, held], 'the stand clock it stopped on, not one moved by the lane');
});

test('a translucent state multiplies a fading body (EntityRender.js effectColor[3] x the fade); a player\'s mark takes its alpha; a tinted frame is read from its own corner', () => {
  const V = T.virtue.bits, h = lane(), p = painter();
  h.base(); h.ev(h.unit(20, 'mob', { virtue: V.MARIONETTE }), h.unit(30, 'pc', { virtue: V.MARIONETTE }), h.unit(22, 'mob'));
  let sight = h.tick(1000);
  let draws = p.draw(1000, sight);
  const mark = draws.find(d => d.args.length === 5 && d.args[0].ctx?.fills?.[0]?.[0] === 'rgb(255,87,181)');
  assert.equal(mark.alpha, 0.5, 'the mark at the state alpha');
  assert.equal(draws.filter(d => d.alpha !== 1).length, 2, 'the body and the mark, nothing after them');
  const later = p.draw(1100, sight = h.tick(1100)), body20 = p.body(later, sight.entities.find(e => e.id === 20), sight);
  const tintedBody = later.find(d => d.args.length === 9 && d.args[0] !== p.image);
  assert.deepEqual([body20.frame, ...tintedBody.args.slice(1, 3)], [1, 0, 0], 'stand frame 1 (atlas x 40), tinted: its own canvas, read from 0, 0');
  h.ev({ e: 'out', id: 20, why: 0 });
  sight = h.tick(1500);
  draws = p.draw(1500, sight);
  const fading = sight.entities.find(e => e.id === 20);
  assert.equal(fading.opacity, 0.5, 'half way out');
  assert.equal(p.body(draws, fading, sight).alpha, 0.25, 'the fade times the state alpha');
});
