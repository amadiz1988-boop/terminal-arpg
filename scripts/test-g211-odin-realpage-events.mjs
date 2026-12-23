// G8L-211 07: one-shot sight events reach the picture one by one (no "latest per entity" snapshot in between), and the plan B packet feed hands
// each event to the handler Legacy registered (odin-rbl-env/NetworkManager.js hooks). Expected values are Legacy's: a packet is handled when it
// arrives (Engine/MapEngine/Entity.js:2983-3065, onEntityUseSkill :1511, onEntityCastSkill :1846), so two in a frame are two plays and a cast
// cancelled in the same frame has started; the effect ids are the SkillEffect rows the existing wiring test pins (use 57 -> 70 + 144, cast 271 -> 12;
// a cast with a cast time also draws its ring, 12 on the caster, odin-skill-cues castRing / EffectManager.js:1469-1508).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';
import '../ops/ro-stack/dashboard/odin-skill-tables.generated.js';
import '../ops/ro-stack/dashboard/archive/self-written/odin-ground.js';
import { createOdinCombatView } from '../ops/ro-stack/dashboard/archive/self-written/odin-combat-view.mjs';
import { createOdinSightLink } from '../ops/ro-stack/dashboard/odin-sight-link.mjs';
import { createRblFeed, PENDING, ROUTES } from '../ops/ro-stack/dashboard/odin-rbl-feed.mjs';
import { createRecoveryHandler, installRecovery } from '../ops/ro-stack/dashboard/odin-rbl-recovery.mjs';
import { createTimeline } from '../ops/ro-stack/dashboard/rift-viewer/rift-core.js';
import '../ops/ro-stack/dashboard/odin-fx-data.generated.js';
import { createOwnSkillSound } from '../ops/ro-stack/dashboard/combat-audio.mjs';

const repo = join(import.meta.dirname, '..');
const SERVER = 1_700_000_000_000;
const sceneOf = () => createOdinCombatView({
  timeline: { offset: () => 0, subscribe() { return () => {}; } },
  identity: () => ({ charId: 150160, heroId: 10, session: 'realpage' }),
  now: () => 0,
  hero: { draw() { return false; }, reset() {}, destroy() {} },
  loadMonsters: async () => ({ monsters: {} }),
  loadImage: async () => ({}),
});
function recorder() {
  const calls = [];
  return { calls, eye: { effect(id, actor) { calls.push([id, actor]); return 1; }, stop() { return 1; } } };
}
const entity = (id, kd, x, y, at = SERVER) => ({ e: 'in', at, id, kd, cls: kd === 'mob' ? 1002 : 0, x, y, dir: 2, st: 0, spd: 150, opt: 0, lv: 7, src: 'sight' });
const use = (at = SERVER) => ({ e: 'use', at, s: 10, t: 20, sk: 57, val: 1, ok: 1 });
const cast = (at = SERVER) => ({ e: 'cast', at, s: 10, t: 20, x: 102, y: 101, sk: 271, ms: 500, el: 0 });
const cancel = (at = SERVER) => ({ e: 'cancel', at, id: 10 });
const act = (ty, dmg, at = SERVER) => ({ e: 'act', at, s: 10, t: 20, amo: 400, dmo: 300, dmg, dmg2: 0, div: 1, ty });
const frame = (k, ss, rest) => ({ v: 1, t: 'sight', cid: 99, epoch: 'realpage', k, ss, ts: SERVER, ...rest });
const base = () => frame('base', 0, { map: 'prt_fild08', self: entity(10, 'pc', 100, 100) });

test('the timeline lists every one-shot of a frame in lane order; the entity keeps only the latest (a state)', () => {
  const timeline = createTimeline({ delayMs: 0 });
  assert.equal(timeline.ingest(base(), SERVER), true);
  const events = [entity(20, 'mob', 102, 101), use(), use(), cast(), cancel()];
  assert.equal(timeline.ingest(frame('ev', 1, { ev: events }), SERVER), true);
  timeline.due(SERVER + 50);
  const view = timeline.view(SERVER + 50);
  assert.deepEqual(view.events, [events[1], events[2], events[3]], 'two uses and the cancelled cast, the very objects Native sent');
  assert.equal(timeline.store.get(10).cast, null, 'the state is the latest: the cast was cancelled');
  timeline.due(SERVER + 66);
  assert.deepEqual(timeline.view(SERVER + 66).events, [], 'a list is played once: the next due takes the next frame\'s');
  // A reset (the eye closing) drops a list not yet played.
  timeline.ingest(frame('ev', 2, { ev: [use(SERVER + 60)] }), SERVER);
  timeline.due(SERVER + 70);
  assert.equal(timeline.view(SERVER + 70).events.length, 1);
  timeline.reset();
  assert.deepEqual(timeline.view(SERVER + 70).events, []);
});

test('a new base drops the one-shots of the scene it replaces, applied but not yet taken', () => {
  const timeline = createTimeline({ delayMs: 0 });
  timeline.ingest(base(), SERVER);
  timeline.ingest(frame('ev', 1, { ev: [entity(20, 'mob', 102, 101), use()] }), SERVER);
  timeline.view(SERVER + 10); // a draw applies the use before the lane's tick takes it
  timeline.ingest(frame('base', 0, { epoch: 'realpage-2', ts: SERVER + 20, map: 'prt_fild08', self: entity(10, 'pc', 100, 100, SERVER + 20) }), SERVER + 20);
  timeline.due(SERVER + 30);
  assert.deepEqual(timeline.view(SERVER + 30).events, []);
});

test('the picture plays each listed one-shot: two uses in a frame are two plays, a cast cancelled in its frame still starts', () => {
  const timeline = createTimeline({ delayMs: 0 });
  timeline.ingest(base(), SERVER);
  timeline.ingest(frame('ev', 1, { ev: [entity(20, 'mob', 102, 101), use(), use(), cast(), cancel()] }), SERVER);
  timeline.due(SERVER + 50);
  const view = timeline.view(SERVER + 50);
  const scene = sceneOf(), rec = recorder();
  assert.equal(scene.presentSkillSight({ entities: [], units: [] }, rec.eye, 0), 0); // the open frame (holds what the store had)
  assert.equal(scene.presentSkillSight(view, rec.eye, 1), 6);
  assert.deepEqual(rec.calls, [[70, 20], [144, 10], [70, 20], [144, 10], [12, 10], [12, 10]]);
  assert.equal(scene.presentSkillSight(view, rec.eye, 2), 0, 'the same view asked again plays nothing');
  // A one-shot places nothing on an entity the view does not hold (odin-skill-cues: no context, no drawn effect).
  const lone = sceneOf(), loneRec = recorder();
  lone.presentSkillSight({ entities: [], units: [] }, loneRec.eye, 0);
  assert.equal(lone.presentSkillSight({ entities: [{ id: 10, kd: 'pc', action: 'idle', cls: 0 }], units: [], events: [{ ...use(), t: 99 }] }, loneRec.eye, 1), 0);
  const mob = { id: 20, kd: 'mob', action: 'idle', cls: 1002 };
  assert.equal(lone.presentSkillSight({ entities: [mob], units: [], events: [{ ...cast(), s: 99 }] }, loneRec.eye, 2), 0, 'a cast from no one held');
  // A use is its recipient's: one from a source out of view still plays on the recipient (70 on 20; the caster's 144 has no one to sit on).
  assert.equal(lone.presentSkillSight({ entities: [mob], units: [], events: [{ ...use(), s: 99 }] }, loneRec.eye, 3), 1);
  assert.deepEqual(loneRec.calls, [[70, 20]]);
});

// The real lane (odin-sight-link.mjs) as app.js wires it: its tick hands eye.presentSkills the view it applied; rbl is the packet feed.
// asks: false is the page's own eye since R3 (odin-eye.js: Legacy is the scene): it has no presentSkills.
function lane(t, feed, asks = true) {
  const scene = sceneOf(), rec = recorder(), presented = [];
  // The mounted eye as the state book reads it (odin-eye.js fxEra / effect / stop / sound); its skill present goes to the real scene.
  const eye = { fxEra: () => 0, effect: () => 1, stop: () => 1, sound() {}, presentSkills(view, tick) { presented.push(view); return scene.presentSkillSight(view, rec.eye, tick); } };
  if (!asks) delete eye.presentSkills;
  const link = createOdinSightLink({ charId: () => 0, viewerToken: () => '', ready: () => false, closeView() {}, changed() {}, notify() {}, trace() {},
    commands: undefined, eye: () => eye, rbl: () => feed, mapCellsFetch: () => Promise.resolve(new Response(new Uint8Array(4), { status: 404 })) });
  t.after(() => link.destroy());
  link.setWanted(true);
  link.state({ eye: { on: true } });
  link.frame(base(), 0, '');
  return { link, rec, presented, ev: (ss, ev) => link.frame(frame('ev', ss, { ev }), 0, '') };
}

test('the real lane: a tick presents its own one-shots once, and a closed eye presents and feeds nothing', t => {
  const hooks = new Map(), PACKET = { ZC: { NOTIFY_STANDENTRY11: {}, NOTIFY_MOVEENTRY11: {}, NOTIFY_VANISH: {}, NOTIFY_ACT3: {}, USE_SKILL2: {}, USESKILL_ACK3: {}, DISPEL: {} } };
  const got = [];
  for (const [name, key] of Object.entries(PACKET.ZC)) hooks.set(key, pkt => got.push([name, pkt]));
  const feed = createRblFeed({ hooks, PACKET, hasEntity: id => id === 10 || id === 20 }); // G8L-211 08: an attack is fed when both its ends are drawn
  const { link, rec, ev } = lane(t, feed);
  link.tick(400);
  ev(1, [entity(20, 'mob', 102, 101), use(), use(), cast(), cancel(), act(0, 30), act(10, 90)]);
  link.tick(500);
  assert.deepEqual(rec.calls, [[70, 20], [144, 10], [70, 20], [144, 10], [12, 10], [12, 10]]);
  link.tick(516);
  assert.equal(rec.calls.length, 6, 'the next tick has no list of its own');
  assert.deepEqual(got.map(([name, pkt]) => [name, pkt.GID]), [['NOTIFY_STANDENTRY11', 20], ['USE_SKILL2', undefined], ['USE_SKILL2', undefined], ['USESKILL_ACK3', undefined],
    ['DISPEL', undefined], ['NOTIFY_ACT3', 10], ['NOTIFY_ACT3', 10]], 'cast and cancel reach Legacy in the lane order, between the uses and the attacks');
  assert.deepEqual(got[3], ['USESKILL_ACK3', { AID: 10, targetID: 20, xPos: 102, yPos: 101, SKID: 271, property: 0, delayTime: 500 }]);
  assert.deepEqual(got[4], ['DISPEL', { AID: 10 }]);
  assert.deepEqual(got.slice(5).map(([, pkt]) => [pkt.action, pkt.damage]), [[0, 30], [10, 90]], 'two attacks of a frame are two calls, the critical as 10');
  assert.equal(feed.diagnostics().fed, 7);
  assert.equal(feed.diagnostics().unrouted, 0, 'every event of the frame has a row (the base is for the stage)');
  link.state({ eye: { on: false } });
  ev(2, [act(0, 40)]);
  link.tick(600);
  assert.equal(rec.calls.length, 6);
  assert.equal(got.length, 7);
  link.streamClosed();
  assert.equal(feed.diagnostics().closed, true, 'the session going closes the feed');
  assert.equal(feed.feed(act(0, 1)), false);
});

// g211-fps-main: a view copies a row for every entity in sight. An eye that does not ask for it gets none per frame; what Legacy is fed, what a reader sees and
// when a corpse leaves stay as they were.
test('the real lane with an eye that asks for no view: every event still reaches Legacy on its own tick, a reader sees now, a corpse leaves on time', t => {
  const got = [], feed = { feed: event => { if (event) got.push(event.e); }, close() {} }; // no event: the base
  const { link, ev } = lane(t, feed, false);
  let now = 400; const ticks = n => { for (let i = 0; i < n; i++) link.tick(now += 16); }, seen = () => link.view(now).entities.map(e => [e.id, e.action]);
  ticks(1); ev(1, [entity(20, 'mob', 102, 101)]); ticks(1);
  assert.deepEqual(seen(), [[10, 'idle'], [20, 'idle']], 'what the tick applied, read in the same frame');
  ev(2, [act(0, 30), { e: 'out', at: SERVER, id: 20, why: 1 }]); ticks(1);
  assert.deepEqual(got, ['in', 'act', 'out'], 'each on the tick that applied it');
  ticks(60); assert.deepEqual(seen(), [[10, 'idle'], [20, 'die']], 'a second later the corpse lies there');
  ticks(360); assert.deepEqual(seen(), [[10, 'idle']], 'and five seconds after it died it is gone');
});

test('recovery: HP is a green number and EF_HPTIME, SP a blue number and EF_SPTIME, both on the hero (Main.js:689-717)', () => {
  const calls = [], hero = { GID: 10 };
  const deps = { Damage: { TYPE: { HEAL: 1, SP: 2 }, add: (...a) => calls.push(['num', a[0], a[1].GID, a[2], a[3], a[4]]) },
    EffectManager: { spam: par => calls.push(['fx', par.effectId, par.ownerAID]) }, EffectConst: { EF_HPTIME: 331, EF_SPTIME: 332 },
    Session: { Entity: hero }, Renderer: { tick: 99 } };
  const hooks = new Map(), PACKET = { ZC: { RECOVERY: {} } };
  installRecovery({ hooks, PACKET, ...deps });
  const feed = createRblFeed({ hooks, PACKET });
  assert.equal(feed.feed({ e: 'rec', at: 1, kind: 5, amt: 40 }), true);
  assert.equal(feed.feed({ e: 'rec', at: 1, kind: 7, amt: 9 }), true);
  assert.equal(feed.feed({ e: 'rec', at: 1, kind: 6, amt: 9 }), true, 'a kind Legacy does not draw is its handler no-op');
  assert.deepEqual(calls, [['num', 40, 10, 99, null, 1], ['fx', 331, 10], ['num', 9, 10, 99, null, 3], ['fx', 332, 10]]);
  deps.Session.Entity = null;
  createRecoveryHandler(deps)({ varID: 5, amount: 1 });
  assert.equal(calls.length, 4, 'no hero yet, nothing to attach to');
});

test('feed rows: Legacy\'s parsed packet fields (PacketStructure 00018f7), and every other sight event is a named row still to fill', () => {
  assert.deepEqual(ROUTES.in(entity(20, 'mob', 102, 101)), ['NOTIFY_STANDENTRY11',
    { objecttype: 5, GID: 20, AID: 20, speed: 150, effectState: 0, job: 1002, clevel: 7, PosDir: [102, 101, 2], state: 0 }]);
  assert.deepEqual(ROUTES.in({ ...entity(10, 'pc', 1, 2), hp: 5, mhp: 9, nm: 'a', w: { tx: 4, ty: 5, t0: 77 } }), ['NOTIFY_MOVEENTRY11',
    { objecttype: 0, GID: 10, AID: 10, speed: 150, effectState: 0, job: 0, clevel: 7, hp: 5, maxhp: 9, name: 'a', moveStartTime: 77, MoveData: [1, 2, 4, 5] }]);
  assert.deepEqual(ROUTES.out({ e: 'out', id: 20, why: 1 }), ['NOTIFY_VANISH', { GID: 20, type: 1 }]);
  assert.deepEqual(ROUTES.act({ ...act(10, 90), dmg2: 7, div: 2 }), ['NOTIFY_ACT3',
    { GID: 10, targetGID: 20, startTime: SERVER, attackMT: 400, attackedMT: 300, damage: 90, count: 2, action: 10, leftDamage: 7 }]);
  assert.deepEqual(ROUTES.use(use()), ['USE_SKILL2', { SKID: 57, srcAID: 10, targetAID: 20, level: 1, result: 1 }]);
  assert.deepEqual(ROUTES.slide({ e: 'slide', at: 1, id: 20, x: 99, y: 103 }), ['HIGHJUMP', { AID: 20, xPos: 99, yPos: 103 }]);
  assert.deepEqual(ROUTES.rec({ e: 'rec', at: 1, kind: 5, amt: 40 }), ['RECOVERY', { varID: 5, amount: 40 }]);
  assert.deepEqual(ROUTES.hat({ e: 'hat', at: 1, id: 10, on: 1, ids: [14, 81] }), ['HAT_EFFECT', { GID: 10, enabled: 1, hatEffectIDs: [14, 81] }]);
  assert.deepEqual(ROUTES.hat({ e: 'hat', at: 1, id: 10, on: 0, ids: [14] }), ['HAT_EFFECT', { GID: 10, enabled: 0, hatEffectIDs: [14] }]);
  // Every sight event of the contract is either routed or pending (odin-entities fields), none both.
  const fields = readFileSync(join(repo, 'ops/ro-stack/dashboard/odin-entities.js'), 'utf8').match(/const fields = \{([\s\S]*?)\};/)[1];
  const names = [...fields.matchAll(/(\w+): \[/g)].map(m => m[1]).sort((a, b) => a.localeCompare(b));
  assert.deepEqual([...Object.keys(ROUTES), ...PENDING].sort((a, b) => a.localeCompare(b)), names);
  const feed = createRblFeed({ hooks: new Map(), PACKET: { ZC: {} }, hasEntity: () => true });
  assert.equal(feed.feed(act(0, 1)), false);
  assert.equal(feed.diagnostics().unhooked, 1, 'a route whose handler nobody registered is counted, not thrown');
  assert.equal(feed.feed({ e: 'toString', at: 1 }), false, 'only the table rows of its own route');
  assert.equal(feed.feed(undefined), false);
  assert.deepEqual(feed.diagnostics(), { closed: false, fed: 0, unrouted: 1, unhooked: 1, ignored: 0, unseen: 0 }, 'a base (no event) is not a row');
  assert.throws(() => createRblFeed({ hooks: null, PACKET: { ZC: {} } }), TypeError);
});

// Legacy's own handlers (vendor/rbl, registered by EntityEngine) take the fed packets: hero and monster become Legacy entities, a normal and a
// critical attack reach Damage.add (type null / Damage.TYPE.CRIT, Entity.js:735-741) and the monster's EF_HIT1 (:719-731). CI has no client
// assets (no damage skin, no sprites), so Damage.add's own drawing and its hit sound (Damage.js:616-621, played when the number is drawn) are
// not reached here: the call and its arguments are the contract.
const DASH = join(repo, 'ops/ro-stack/dashboard');
const PAGE = `<!doctype html><meta charset="utf-8"><body><script type="module">
try {
  const R = '/rbl';
  // One after another, the engine first (as the B1 smoke does): Legacy's modules import each other in cycles (EntityManager <-> Entity), and
  // parallel dynamic imports would let one evaluate before its cycle partner exists.
  const load = async urls => { const out = []; for (const url of urls) out.push(await import(url)); return out; };
  const [{ default: EntityEngine }, { hooks }, { default: PACKET }, { default: EntityManager }, { default: Damage }, { default: EffectManager },
    { default: Session }, { default: Entity }, { createRblFeed }, { default: Thread }, { default: Sound }, { default: EffectConst }, { default: Renderer },
    { installRecovery }] = await load([R + '/Engine/MapEngine/Entity.js', R + '/__stubs__/Network/NetworkManager.js',
    R + '/__stubs__/Network/PacketStructure.js', R + '/Renderer/EntityManager.js', R + '/Renderer/Effects/Damage.js', R + '/Renderer/EffectManager.js',
    R + '/Engine/SessionStorage.js', R + '/Renderer/Entity/Entity.js', '/odin-rbl-feed.mjs', R + '/Core/Thread.js', R + '/Audio/SoundManager.js', R + '/DB/Effects/EffectConst.js', R + '/Renderer/Renderer.js',
    '/odin-rbl-recovery.mjs']);
  // The page's own guard (the stage installs it): a cast's sounds are not in this tree, and a wav that cannot be decoded costs only its sound.
  (await import('/odin-rbl-sound-guard.mjs')).installSoundGuard({ prefix: '/nowhere/' });
  Thread.init(); // Engine/GameEngine.js:137: the asset worker Entity.set asks (no assets here: every file is a 404)
  const damage = [], spam = [];
  const add = Damage.add, spamFn = EffectManager.spam;
  Damage.add = function (n, target, tick, weapon, type) { damage.push([n, target?.GID ?? null, type ?? null]); return add.apply(this, arguments); };
  EffectManager.spam = function (par) { spamLog.push(par); spam.push([par?.effectId, par?.ownerAID]); return spamFn.apply(this, arguments); };
  const spamLog = [];
  const sounds = [], playPosition = Sound.playPosition;
  Sound.playPosition = function (file) { sounds.push(file); return playPosition.apply(this, arguments); };
  EntityEngine();
  (await import(R + '/Engine/MapEngine/Skill.js')).default();
  installRecovery({ hooks, PACKET, Damage, EffectManager, EffectConst, Session, Renderer });
  // The stage's part (Engine/MapEngine.js:626-700 onLoad): the hero is Session.Entity, in EntityManager.
  Session.AID = Session.GID = 10;
  Session.Entity = new Entity();
  Session.Entity.set({ objecttype: Entity.TYPE_PC, GID: 10, job: 0, sex: 1, PosDir: [100, 100, 2], speed: 150, clevel: 7 });
  EntityManager.add(Session.Entity);
  const feed = createRblFeed({ hooks, PACKET, hasEntity: id => Boolean(EntityManager.get(id)) });
  const ev = (e, rest) => feed.feed({ e, at: 1, ...rest });
  ev('in', { id: 20, kd: 'mob', cls: 1002, x: 102, y: 101, dir: 2, st: 0, spd: 150, opt: 0, lv: 7, src: 'sight' });
  ev('act', { s: 10, t: 20, amo: 400, dmo: 300, dmg: 30, dmg2: 0, div: 1, ty: 0 });
  ev('act', { s: 10, t: 20, amo: 400, dmo: 300, dmg: 90, dmg2: 0, div: 1, ty: 10 });
  const open = { hero: EntityManager.get(10)?.objecttype, mob: EntityManager.get(20)?.objecttype, damage: damage.slice(), hit1: spam.filter(s => s[1] === 20).length };
  const before = damage.length;
  ev('use', { s: 10, t: 10, sk: 28, val: 120, ok: 1 }); // AL_HEAL: val is the healed value
  ev('rec', { kind: 5, amt: 40 });
  ev('rec', { kind: 7, amt: 9 });
  open.heal = { damage: damage.slice(before), sounds: sounds.slice(), fx: spam.filter(s => s[0] === EffectConst.EF_HPTIME || s[0] === EffectConst.EF_SPTIME),
    types: [Damage.TYPE.HEAL, Damage.TYPE.SP], hero: Session.Entity.GID };
  // G8L-211 08, combat of others: a monster hits another player and that player crits it (neither end is the hero), both numbers are Legacy's on the
  // victim. An attack whose target (or source) Legacy has not drawn is not fed: Legacy's onEntityAction would throw on it (Entity.js:955-969) and the
  // lane would leave the map; here it is counted and the next attack still lands.
  const dress = [0, 3, 1201, 0, 0, 2208, 0, 0, 0, 0, 1, 0];
  ev('in', { id: 40, kd: 'pc', cls: 0, x: 104, y: 100, dir: 2, st: 0, spd: 150, opt: 0, lv: 9, src: 'sight', look: dress });
  ev('in', { id: 41, kd: 'mob', cls: 1002, x: 105, y: 101, dir: 2, st: 0, spd: 150, opt: 0, lv: 7, src: 'sight' });
  const mark = damage.length;
  const others = { fed: [] };
  const hit = (s, t, dmg, ty) => ev('act', { s, t, amo: 400, dmo: 300, dmg, dmg2: 0, div: 1, ty });
  others.fed.push(hit(41, 40, 77, 0), hit(40, 41, 88, 10), hit(40, 999, 50, 0), hit(998, 41, 60, 0), hit(41, 40, 5, 0));
  others.damage = damage.slice(mark);
  // G8L-211 knockback: clif_blown's ZC_HIGHJUMP (0x1ff) reaches Legacy's own onEntityJump (Entity.js:455-468), which puts the entity on the cell. The
  // registered handler is wrapped to see the call and its name, then run as it is.
  const jumpKey = PACKET.ZC.HIGHJUMP, jumpHandler = hooks.get(jumpKey), jumped = [];
  hooks.set(jumpKey, function (pkt) { jumped.push([jumpHandler.name, pkt.AID, pkt.xPos, pkt.yPos]); return jumpHandler(pkt); });
  const slide = { from: Array.from(EntityManager.get(20).position.slice(0, 2)) };
  slide.fed = [ev('slide', { id: 20, x: 99, y: 103 })];
  slide.to = Array.from(EntityManager.get(20).position.slice(0, 2));
  slide.jumped = jumped.slice();
  hooks.set(jumpKey, jumpHandler);
  // Cast life cycle: the bar, the name bubble and the lock-on start with the cast, DISPEL empties them, and a bar past its time removes itself
  // (EntityCast.render, which Legacy's render loop calls: here once, with a matrix the test gives).
  const hero = Session.Entity, bubbles = [], spamBefore = spam.length;
  const dialogSet = hero.dialog.set;
  hero.dialog.set = function (text) { bubbles.push(text); return dialogSet.apply(this, arguments); };
  const cast = { fed: [] };
  cast.fed.push(ev('cast', { s: 10, t: 20, x: 102, y: 101, sk: 19, ms: 2000, el: 3 })); // MG_FIREBOLT, fire
  cast.started = { display: hero.cast.display, delay: hero.cast.delay, bubbles: bubbles.slice(),
    lockon: spam.slice(spamBefore).filter(s => s[0] === EffectConst.EF_LOCKON).map(s => s[1]), fire: spam.slice(spamBefore).some(s => s[0] === EffectConst.EF_BEGINSPELL3) };
  cast.fed.push(ev('cancel', { id: 10 }));
  cast.cancelled = { display: hero.cast.display };
  cast.fed.push(ev('cast', { s: 10, t: 20, x: 102, y: 101, sk: 19, ms: 60, el: 0 }));
  cast.again = hero.cast.display;
  await new Promise(resolve => setTimeout(resolve, 150));
  hero.cast.render(new Float32Array(16));
  cast.ended = { display: hero.cast.display };
  // A status: Vigor (EFST 6xx row of StatusEffectTable) starts its loop effect on the actor and removes it when it ends.
  const VIGOR = (await import(R + '/DB/Status/StatusConst.js')).default.VIGOR;
  const removed = [], remove = EffectManager.remove;
  EffectManager.remove = function (a, aid, id) { removed.push([aid, id]); return remove.apply(this, arguments); };
  const spamAt = spam.length;
  const sc = { fed: [ev('sc', { id: 20, type: VIGOR, on: 1, ms: 30000 })] };
  sc.started = spam.slice(spamAt).map(s => s[1]);
  sc.looped = spamLog.filter(p => p.effectId === 'vigor_buff').map(p => [p.ownerAID, p.persistent]);
  ev('sc', { id: 20, type: VIGOR, on: 0 });
  sc.removed = removed.filter(r => r[1] === 'vigor_buff');
  // The look: a spawn with its tuple dresses the entity, a later tuple changes only the field that differs.
  const tuple = [0, 3, 1201, 0, 0, 2208, 0, 0, 0, 0, 1, 0];
  const look = { fed: [ev('in', { id: 30, kd: 'pc', cls: 0, x: 103, y: 100, dir: 2, st: 0, spd: 150, opt: 0, lv: 7, look: tuple })] };
  const dressed = EntityManager.get(30);
  look.spawn = { head: dressed.head, weapon: dressed.weapon, accessory2: dressed.accessory2, robe: dressed.robe };
  look.fed.push(ev('look', { id: 30, look: tuple }));
  look.fed.push(ev('look', { id: 30, look: [0, 3, 1201, 0, 0, 2208, 0, 0, 0, 7, 1, 0] }));
  look.changed = { head: dressed.head, weapon: dressed.weapon, accessory2: dressed.accessory2, robe: dressed.robe };
  look.lone = ev('look', { id: 20, look: tuple });
  const skillStart = spamLog.length;
  const skill = (sk, div) => ev('skl', { s: 10, t: 20, sk, lv: 4, amo: 400, dmo: 300, dmg: 120, div, ty: 8 });
  skill(19, 4); // SkillEffect.js:132, effects 31 (BoltRain) and 49 (hits)
  skill(84, 3); // SkillEffect.js:217, effects 93 (toSrc) and 94 (rotateToTarget)
  skill(46, 2); // SkillEffect.js:162-167, arrow projectile
  ev('gnd', { s: 10, sk: 21, lv: 5, x: 102, y: 101 }); // SkillEffect.js:138, ground effect selected by level
  ev('in', { id: 50, kd: 'mob', cls: 1781, x: 105, y: 101, dir: 2, st: 0, spd: 150, opt: 0, lv: 70 }); // Drosera
  hit(50, 10, 5, 0);
  const ids = [31, 49, 93, 94, 'ef_arrow_projectile', 'ef_drosera_attack', 30];
  const skills = spamLog.slice(skillStart).filter(p => ids.includes(p.effectId))
    .map(p => [p.effectId, p.ownerAID, p.otherAID, p.hitCount ?? null, p.skillLevel ?? null, p.position ?? null]);
  const damageAtClose = damage.length;
  feed.close();
  ev('act', { s: 10, t: 20, amo: 400, dmo: 300, dmg: 50, dmg2: 0, div: 1, ty: 0 });
  window.__out = { others, slide, cast, sc, look, bubbles, open, skills, damageAtClose, after: damage.length, crit: Damage.TYPE.CRIT, diagnostics: feed.diagnostics() };
} catch (error) { window.__out = { error: String(error?.stack ?? error) }; }
</script>`;

test('browser: Legacy\'s own handlers take the fed packets (hero, monster, normal and critical numbers), a closed feed reaches nothing', { timeout: 120000 }, async () => {
  const server = createServer((req, res) => {
    const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (url === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE); return; }
    const own = url === '/odin-rbl-feed.mjs' || url === '/odin-rbl-recovery.mjs' || url === '/odin-rbl-sound-guard.mjs';
    const file = own ? join(DASH, url) : url.startsWith('/rbl/') ? join(DASH, 'vendor', url) : null;
    if (!file || !/\.m?js$/.test(file) || !file.startsWith(join(DASH, own ? '' : 'vendor/rbl'))) { res.writeHead(404); res.end(); return; }
    try { const body = readFileSync(file); res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(body); } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    // Mutate just the Fire Bolt packet in the test page; reuse the same production assertion.
    if (process.env.ODIN_TEST_DROP_FIRE_BOLT === '1') {
      const source = readFileSync(join(DASH, 'odin-rbl-feed.mjs'), 'utf8');
      const anchor = 'skl: event => [';
      assert.equal(source.split(anchor).length, 2, 'Fire Bolt mutation anchor');
      await page.route('**/odin-rbl-feed.mjs', route => route.fulfill({ contentType: 'text/javascript',
        body: source.replace(anchor, 'skl: event => event.sk === 19 ? null : [') }));
    }
    // Mutate just the slide route (the knockback never reaches Legacy): the same production assertion must go red.
    if (process.env.ODIN_TEST_DROP_SLIDE === '1') {
      const source = readFileSync(join(DASH, 'odin-rbl-feed.mjs'), 'utf8');
      const anchor = 'slide: event => [';
      assert.equal(source.split(anchor).length, 2, 'slide mutation anchor');
      await page.route('**/odin-rbl-feed.mjs', route => route.fulfill({ contentType: 'text/javascript', body: source.replace(anchor, 'slide: event => null && [') }));
    }
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const out = await (await page.waitForFunction(() => window.__out, null, { timeout: 60000 })).jsonValue();
    assert.equal(out.error, undefined, out.error);
    assert.deepEqual(errors, []);
    assert.deepEqual([out.open.hero, out.open.mob], [0, 5], 'hero and monster are Legacy entities');
    assert.deepEqual(out.open.damage, [[30, 20, null], [90, 20, out.crit]], 'a normal number, then a critical one, on the monster');
    assert.deepEqual(out.others.fed, [true, true, false, false, true], 'attacks of others are fed; one with an unseen end is not');
    assert.deepEqual(out.others.damage, [[77, 40, null], [88, 41, out.crit], [5, 40, null]], 'a monster hit on another player, that player critical on the monster');
    assert.equal(out.open.hit1, 2, 'each hit on a monster spams EF_HIT1 on it');
    assert.deepEqual(out.open.heal.damage, [[120, 10, out.open.heal.types[0]], [40, 10, out.open.heal.types[0]], [9, 10, out.open.heal.types[0] | out.open.heal.types[1]]],
      'skill heal, HP and SP numbers on the hero');
    assert.ok(out.open.heal.sounds.includes('_heal_effect.wav'), 'the skill heal plays the original _heal_effect.wav');
    assert.deepEqual(out.open.heal.fx.map(f => f[1]), [10, 10], 'natural HP and SP effects on the hero');
    assert.deepEqual(out.slide, { from: [102, 101], fed: [true], to: [99, 103], jumped: [['onEntityJump', 20, 99, 103]] },
      'a knockback slide goes through Legacy own onEntityJump and the monster stands on the target cell');
    assert.deepEqual(out.cast.fed, [true, true, true]);
    assert.deepEqual(out.cast.started, { display: true, delay: 2000, bubbles: [out.bubbles[0]], lockon: [20], fire: true }, 'bar, bubble, lock-on on the target and the fire aura');
    assert.match(out.bubbles[0], / !!$/, 'the skill name bubble');
    assert.deepEqual(out.cast.cancelled, { display: false }, 'a cancel empties the bar');
    assert.equal(out.cast.again, true);
    assert.deepEqual(out.cast.ended, { display: false }, 'a bar past its time is gone');
    assert.deepEqual(out.sc.fed, [true]);
    assert.deepEqual(out.sc.looped, [[20, true]], 'Vigor (with its duration) starts its loop on the monster');
    assert.deepEqual(out.sc.removed, [[20, 'vigor_buff']], 'its end removes the loop');
    assert.deepEqual(out.look.fed, [true, false, true], 'the spawn dresses, the same tuple again sends nothing, a new robe is one packet');
    assert.equal(out.look.lone, false, 'a look for an entity whose entry had none is not sent');
    assert.deepEqual(out.look.spawn, { head: 3, weapon: 1, accessory2: 2208, robe: 0 });
    assert.deepEqual(out.look.changed, { head: 3, weapon: 1, accessory2: 2208, robe: 7 });
    const calls = id => out.skills.filter(row => row[0] === id);
    assert.deepEqual(calls(31), [[31, 20, 10, 4, null, null]], 'fire bolt: one BoltRain with the packet hit count');
    assert.deepEqual(calls(49), Array(4).fill([49, 20, 10, null, null, null]), 'one fire hit for each hit of the packet');
    assert.deepEqual(calls(93), [[93, 20, 10, null, null, null]], 'Jupitel Thunder can fly between both ends');
    assert.deepEqual(calls(94), Array(3).fill([94, 20, 10, null, null, null]), 'each Jupitel hit still has both ends');
    assert.deepEqual(calls('ef_arrow_projectile'), [['ef_arrow_projectile', 20, 10, 2, null, null]], 'Double Strafe uses the native arrow');
    assert.deepEqual(calls(30), [[30, 10, 10, null, 5, [102, 101, 0]]], 'Thunderstorm uses the ground position and level');
    assert.deepEqual(calls('ef_drosera_attack'), [['ef_drosera_attack', 10, 50, null, null, null]], 'Drosera uses the native special attack');
    assert.equal(out.after, out.damageAtClose, 'a closed feed reaches no handler');
    assert.deepEqual(out.diagnostics.closed, true);
    assert.equal(out.diagnostics.ignored, 1);
    assert.equal(out.diagnostics.unseen, 2, 'the two attacks with an unseen end');
    assert.equal(out.diagnostics.unrouted + out.diagnostics.unhooked, 0);
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

// G8L-211 17: the sound of the player's own skills with the eye closed. Expected files are the effect rows Legacy plays with each skill
// (EffectTable.js wav of the ids odin-skill-cues names; the existing wiring test pins use 57 -> 70 + 144, cast 271 -> 12): no frame loop, no sight.
function ownSounds({ open = false, tables = () => globalThis.roOdinSkillTables, loadTables = async () => {}, loadCues } = {}) {
  const played = [], state = { open };
  const sound = createOwnSkillSound({ selfId: () => 10, closed: () => !state.open, play: (wav, when, valid) => played.push([wav, when, valid()]), now: () => 1000,
    random: () => 0, tables, loadTables, ...(loadCues && { loadCues }) });
  return { sound, played, state, names: () => played.map(([wav]) => wav) };
}
// The skill rows module loads on first use (one import), then every call is synchronous: a test gives it one turn before it looks.
const settle = () => new Promise(resolve => setImmediate(resolve));
async function warmed({ open = false, ...options } = {}) {
  const own = ownSounds(options);
  own.sound.onCue(motion(5)); // a skill with no packet row: it only brings the module in
  await settle();
  assert.equal(own.sound.diagnostics().loaded, true);
  own.played.length = 0;
  own.state.open = open;
  return own;
}
const motion = (sk, rest = {}) => ({ kind: 'motion', eventId: `e${sk}`, t: 5000, facts: { s: 10, t: 20, skl: sk, lv: 1, amo: 400, dmo: 300, dmg: 30, div: 1, ty: 6, ...rest } });
const strike = (sk, rest = {}) => ({ ...motion(sk, rest), kind: 'hit', damage: 30, segment: 0, hand: 0 });

test('own skill sound, damaging skills: a packet rows at its motion cue, each hit rows at the hit, once per event', async () => {
  const { sound, played, names } = await warmed();
  sound.onCue(motion(89)); // Storm Gust: effect 89 (wizard_stormgust) at the packet's attackMT
  assert.deepEqual(played, [['effect/wizard_stormgust', 5400, true]]);
  sound.onCue(motion(89));
  assert.equal(played.length, 1, 'the same event again is not a second sound');
  played.length = 0;
  sound.onCue(strike(89)); // its hit row: effect 51 (_hit_fist3/4, the row's own random)
  assert.deepEqual(played, [['_hit_fist3', 5000, true]]);
  played.length = 0;
  sound.onCue(motion(19, { ty: 6 })); // Fire Bolt: effect 31, the arrow-fire wav is the second row, 200 ms late
  sound.onCue(strike(19));
  assert.deepEqual(played, [['effect/ef_firearrow1', 5200, true], ['effect/ef_firehit', 5000, true]]);
  assert.equal(names().length, 2);
});

test('own skill sound: only the own skill, only with the eye closed, only a skill (a plain hit has its own sounds)', async () => {
  const open = await warmed({ open: true });
  open.sound.onCue(motion(89)); open.sound.onCue(strike(89));
  assert.deepEqual(open.played, [], 'an open eye plays its skills in its own scene');
  const { sound, played } = await warmed();
  sound.onCue(motion(89, { s: 20, t: 10 }));
  sound.onCue(strike(89, { s: 20, t: 10 }));
  sound.onCue(motion(0));
  sound.onCue({ ...strike(89), damage: 0 });
  sound.onCue({ kind: 'hurt', facts: { s: 10, skl: 89 }, eventId: 'x' });
  assert.deepEqual(played, [], 'another player skill, a plain attack, a miss and a hurt cue make no skill sound');
});

test('own skill sound, skills without damage: the viewer own use / cast rows of a frame, nothing else of it', async () => {
  const { sound, played } = await warmed();
  const at = SERVER;
  sound.frame({ k: 'ev', ev: [{ e: 'use', at, s: 10, t: 20, sk: 57, val: 1, ok: 1 }, { e: 'use', at, s: 20, t: 10, sk: 57, val: 1, ok: 1 },
    { e: 'cast', at, s: 10, t: 20, x: 102, y: 101, sk: 271, ms: 500, el: 0 }, { e: 'skl', at, s: 10, t: 20, sk: 89, lv: 1, amo: 400, dmo: 300, dmg: 5, div: 1, ty: 6 },
    { e: 'act', at, s: 10, t: 20, amo: 400, dmo: 300, dmg: 5, dmg2: 0, div: 1, ty: 0 }] });
  assert.deepEqual(played.map(([wav, when]) => [wav, when]), [['effect/knight_brandish_spear', 1000], ['effect/knight_brandish_spear', 1000],
    ['effect/ef_beginspell', 1000], ['effect/ef_beginspell', 1000]], 'own use 57 (effects 70 and 144) and own cast 271 (effect 12 twice: its row and its ring); no one else, no skl, no act');
  played.length = 0;
  sound.frame({ k: 'ev', ev: [{ e: 'use', at, s: 10, t: 20, sk: 57, val: 1, ok: 1 }] });
  assert.deepEqual(played, [], 'a frame replayed says nothing new');
  sound.frame({ k: 'base', self: {} });
  sound.frame(undefined);
  assert.deepEqual(played, []);
  const open = await warmed({ open: true });
  open.sound.frame({ k: 'ev', ev: [{ e: 'use', at: at + 1, s: 10, t: 20, sk: 57, val: 1, ok: 1 }] });
  assert.deepEqual(open.played, [], 'an open eye belongs to the sight lane: no second sound');
});

test('own skill sound: the skill tables are loaded once, when the first own skill needs them, and that skill still sounds', async () => {
  let table = null, loads = 0;
  const saved = globalThis.roOdinSkillTables;
  const { sound, played } = ownSounds({ tables: () => table, loadTables: async () => { loads++; table = saved; } });
  sound.onCue(motion(89));
  sound.frame({ k: 'ev', ev: [{ e: 'use', at: SERVER, s: 10, t: 20, sk: 57, val: 1, ok: 1 }] });
  assert.equal(played.length, 0, 'not before the tables are there');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(loads, 1);
  assert.deepEqual(played.map(([wav]) => wav), ['effect/wizard_stormgust', 'effect/knight_brandish_spear', 'effect/knight_brandish_spear']);
  const failing = ownSounds({ tables: () => null, loadTables: async () => { throw new Error('offline'); } });
  failing.sound.onCue(motion(89));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(failing.played, [], 'a table that cannot load costs only the sound');
});
