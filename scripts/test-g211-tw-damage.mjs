// G8L-211 TW damage numbers (user 12/16: a TalesWeaver monster hit shows TalesWeaver's numbers, an RO monster's stay RO, default style;
// R1: TW's own critical burst, miss and block; R2: the splash's skill packets too, the TW monster list is the generator's).
// Expected values and where they come from (TalesWeaver Godot client, read-only PCK, E:/codex-task-data/g211-tw-extract/index.tsv):
// - rootPosition: Scripts/game_ui_scripts/damage_native.gd:189-200, mode 1 stack 0, evaluated by hand below (t = ms/33/25, z0 = h/2).
// - criticalPose: Scripts/world_scripts/combat_popups.gd:168-170 (x 1 -> 1.5 by 80 ms, -> 0.2 by 160 ms, fade 160-210 ms).
// - lifetimes: damage_preview.gd:81 min(826, 957) for mode 1; combat_popups.gd:152 critical 0.21 s, :154 miss 1 s.
// - per packet: world_damage.gd:94 at most 6 hits per target (classic), :95 only the first critical gets the burst, :98 delay 0 (all together).
// - miss: combat_popups.gd:18 100 ms apart on one entity, :63 at most 20 there; world_damage.gd:87 on the attacker (Legacy: Entity.js:716).
// - digits: Resources_D2a/82249.d2a pattern 2 ticks (tools/build_atlas.py output, docs/project-control/odin-tw-damage-v1-private-assets.json).
// The fake Legacy below calls Damage.add the way Engine/MapEngine/Entity.js:716-741 (NOTIFY_ACT) and :1696 (NOTIFY_SKILL) do.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { ASK_CAP, RETRY_MS, CRIT_CAP, DIGIT_FRAMES, MISS_CAP, PER_PACKET, TW_DAMAGE_ON, TW_DAMAGE_SHA256, TW_DAMAGE_URL, TW_RECTS, criticalPose, installTwDamage, rootPosition, twMobIds }
  from '../ops/ro-stack/dashboard/odin-tw-damage.mjs';
import { readTwMobs, readTwNpcs, TW_MOB_RANGES } from './lib/odin-rbl-tw.mjs';

const repo = new URL('..', import.meta.url), root = fileURLToPath(repo);
const TYPE = { HEAL: 1, MISS: 2, DAMAGE: 4, ENEMY: 8, COMBO: 16, COMBO_FINAL: 32, SP: 64, CRIT: 128, LUCKY: 256, ENDURE: 512, COMBO_B: 1024 }; // Damage.js:686-698
const ZC = { NOTIFY_ACT: 1, NOTIFY_ACT2: 2, NOTIFY_ACT3: 3, NOTIFY_ACT_POSITION: 4, NOTIFY_SKILL: 5, NOTIFY_SKILL2: 6, NOTIFY_SKILL_POSITION: 7 };
const TW_MOB = 3931, RO_MOB = 1002, PC = 1, MOB = 5;
class Entity { static TYPE_PC = PC; constructor(GID, type, job) { Object.assign(this, { GID, objecttype: type, _job: job, position: [GID, 0, 0], isGuard: false }); } }

function rig({ enabled = () => true } = {}) {
  const clock = { t: 0 };
  const legacy = [], draws = [], sounds = [], loads = [], rendered = [], entities = new Map();
  const Damage = { TYPE, add(...args) { legacy.push(args); }, render(...args) { rendered.push(args); }, free() { legacy.push(['free']); } };
  const SpriteRenderer = { position: new Float32Array(3), size: new Float32Array(2), offset: new Float32Array(2), color: new Float32Array(4), image: {},
    scale: 1, bind3DContext() {}, unbind() {}, runWithDepth(_a, _b, _c, fn) { this.size[0] *= this.scale; this.size[1] *= this.scale; fn(); },
    render() { draws.push({ tex: this.image.texture, pos: [...this.position], size: [...this.size], off: [...this.offset], alpha: this.color[3] }); } };
  const EntityManager = { add(e) { entities.set(e.GID, e); }, get: id => entities.get(id) };
  let resolve, reject;
  const load = () => { loads.push(1); return new Promise((y, n) => { resolve = y; reject = n; }); };
  const tw = installTwDamage({ Damage, SpriteRenderer, EntityManager, Sound: { playPosition: (f, p) => sounds.push([f, p]) }, DB: { getWeaponHitSound: w => `hit${w}.wav` },
    isTw: e => e?.objecttype === MOB && e._job === TW_MOB, load, upload: (_gl, image) => `T:${image}`, enabled, rand: () => 0, now: () => clock.t });
  const hooks = new Map();
  // Legacy's handlers, the calls Entity.js makes (miss on the attacker, critical type, leftDamage / multi-hit as more adds).
  const act = pkt => { const src = entities.get(pkt.GID), dst = entities.get(pkt.targetGID), target = pkt.damage ? dst : src, type = pkt.action === 10 ? TYPE.CRIT : null;
    for (let i = 0; i < (pkt.count ?? 1); i++) Damage.add(pkt.damage, target, pkt.tick + i * 200, 1, type); };
  const skill = pkt => { const dst = entities.get(pkt.targetID); if (pkt.damage) for (let i = 0; i < pkt.count; i++) Damage.add(pkt.damage / pkt.count, dst, pkt.tick + i * 200, 1); };
  for (const name of ['NOTIFY_ACT', 'NOTIFY_ACT2', 'NOTIFY_ACT3', 'NOTIFY_ACT_POSITION']) hooks.set(ZC[name], act);
  for (const name of ['NOTIFY_SKILL', 'NOTIFY_SKILL2', 'NOTIFY_SKILL_POSITION']) hooks.set(ZC[name], skill);
  tw.hook(hooks, { ZC });
  const spawn = (GID, type, job) => { const e = new Entity(GID, type, job); EntityManager.add(e); return e; };
  const ready = async () => { resolve(Object.fromEntries(Object.keys(TW_RECTS).map(k => [k, k]))); await new Promise(r => setImmediate(r)); };
  const frame = tick => { draws.length = 0; Damage.render('gl', 'mv', 'pj', 'fog', tick); return draws.slice(); };
  return { clock, Damage, SpriteRenderer, hooks, tw, legacy, draws, sounds, loads, rendered, spawn, ready, frame, fail: () => reject(new Error('x')), hit: (name, pkt) => hooks.get(ZC[name])(pkt) };
}
const texOf = draws => draws.map(d => d.tex);

void test('rootPosition is damage_native.gd root_position mode 1: from half the height, out by the radius, back down to the foot line', () => {
  assert.deepEqual(rootPosition(0, 100, 60, 130), [0, -50]); // t 0: x 0, z z0 = 50
  // ms 412.5: t = 0.5 -> x = 2*.5*.5*60 + .25*120 = 60, z = .25*50 + .5*180 = 102.5 -> 102; screen (30, -15 - 102)
  assert.deepEqual(rootPosition(412.5, 100, 60, 130), [30, -117]);
  assert.deepEqual(rootPosition(825, 100, 60, 130), [60, -30]); // t 1: x 120, z 0 -> (60, -30)
  assert.deepEqual(rootPosition(0, 1000, 60, 130), [0, -200]); // z0 = min(h, 400) / 2
});

void test('criticalPose is combat_popups.gd _draw: wide to 1.5, narrow to 0.2, then up and out', () => {
  const near = (a, b) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-9, `${a} vs ${b}`));
  near(criticalPose(0), [1, 1, 1]); near(criticalPose(0.04), [1.25, 1, 1]); near(criticalPose(0.12), [0.85, 1, 1]);
  near(criticalPose(0.185), [0.2, 1.5, 0.5]); near(criticalPose(0.21), [0.2, 2, 0]);
});

void test('twMobIds: the scope npc rows in the monster range are exactly readTwMobs (the generator merges both into tables.npc)', () => {
  const npc = { ...readTwNpcs(root), ...readTwMobs(root) };
  assert.deepEqual([...twMobIds(npc)].sort(), Object.keys(readTwMobs(root)).map(Number).sort());
  assert.deepEqual([...twMobIds({ 1000: 'a', 1001: 'b', 3999: 'c', 4000: 'd', 19000: 'e' })], [1001, 3999]);
  // R5 (12/17): batch 2 on takes Legacy's second monster range; 20834-20851 is not a monster in Legacy, 20020 / 22301 are outside
  assert.deepEqual([...twMobIds({ 20020: 'a', 20021: 'b', 20833: 'c', 20834: 'd', 20851: 'e', 20852: 'f', 22300: 'g', 22301: 'h' })], [20021, 20833, 20852, 22300]);
  assert.deepEqual([...twMobIds(Object.fromEntries(TW_MOB_RANGES.flat().map((id) => [id, 'x'])))], TW_MOB_RANGES.flat(), 'the same ranges as readTwMobs');
  assert.equal(twMobIds(undefined).size, 0);
});

void test('a hit on a TW monster: TW digits (one quad per digit, 14 px apart), not Legacy; the same hit on an RO monster stays Legacy', async () => {
  const r = rig(); const pc = r.spawn(1, PC, 0), tw = r.spawn(2, MOB, TW_MOB), ro = r.spawn(3, MOB, RO_MOB);
  assert.equal(r.loads.length, 1, 'asked once, when the TW monster entered');
  await r.ready();
  r.hit('NOTIFY_ACT3', { GID: 1, targetGID: 2, damage: 37, action: 0, tick: 1000 });
  r.hit('NOTIFY_ACT3', { GID: 1, targetGID: 3, damage: 52, action: 0, tick: 1000 });
  assert.equal(r.legacy.length, 1); assert.equal(r.legacy[0][1], ro);
  const f = r.frame(1000);
  assert.deepEqual(texOf(f), ['T:d3', 'T:d7']);
  const [x0, y0, w0, h0] = DIGIT_FRAMES[3][0], [x1] = DIGIT_FRAMES[7][0], [rx, ry] = rootPosition(0, 100, 40, 80);
  assert.deepEqual(f[0].size, [w0, h0]); assert.deepEqual(f[0].off, [rx + x0 + w0 / 2, ry + y0 + h0 / 2]);
  assert.equal(f[1].off[0] - DIGIT_FRAMES[7][0][2] / 2 - x1, rx + 14);
  assert.deepEqual(f[0].pos, [...tw.position]);
  assert.deepEqual(r.sounds, [['hit1.wav', tw.position]], 'the weapon hit sound plays once, on its first frame (Damage.js:616-623)');
  r.frame(1100); assert.equal(r.sounds.length, 1);
  assert.equal(r.frame(1000 + 825).length, 2); assert.equal(r.frame(1000 + 826).length, 0, 'gone at 826 ms');
  assert.equal(r.rendered.length, 4, 'Legacy render still runs every frame'); void pc;
});

void test('digit frames step every 33 ms and hold the last frame', async () => {
  const r = rig(); r.spawn(1, PC, 0); r.spawn(2, MOB, TW_MOB); await r.ready();
  r.hit('NOTIFY_ACT', { GID: 1, targetGID: 2, damage: 8, action: 0, tick: 0 });
  for (const [ms, step] of [[32, 0], [33, 1], [99, 3], [330, 10], [800, 10]]) assert.deepEqual(r.frame(ms)[0].size, DIGIT_FRAMES[8][step].slice(2), `ms ${ms}`);
});

void test('miss: the attacker misses a TW monster -> TW miss on the attacker, rising 100 px/s over 1 s; a guarding target -> block', async () => {
  const r = rig(); r.spawn(1, PC, 0); const tw = r.spawn(2, MOB, TW_MOB); await r.ready();
  r.hit('NOTIFY_ACT', { GID: 1, targetGID: 2, damage: 0, action: 0, tick: 0 });
  r.hit('NOTIFY_ACT', { GID: 1, targetGID: 2, damage: 0, action: 0, tick: 0 });
  assert.equal(r.legacy.length, 0);
  let f = r.frame(0);
  assert.deepEqual(texOf(f), ['T:miss'], 'the second waits 100 ms');
  assert.deepEqual(f[0].pos, [1, 0, 0]); assert.deepEqual(f[0].off, [0, -100]); // centred on the head (combat_popups.gd:163 pivot .5) assert.equal(f[0].alpha, 1);
  f = r.frame(500); assert.equal(f.length, 2); assert.deepEqual(f[0].off, [0, -100 - 50]); assert.equal(f[0].alpha, 0.5);
  assert.equal(r.frame(1000).length, 1, 'first gone at 1 s'); assert.equal(r.frame(1100).length, 0);
  tw.isGuard = true;
  r.hit('NOTIFY_ACT', { GID: 1, targetGID: 2, damage: 0, action: 0, tick: 5000 });
  assert.deepEqual(texOf(r.frame(5000)), ['T:block']);
});

void test('miss cap: at most 20 TW misses live on one entity', async () => {
  const r = rig(); r.spawn(1, PC, 0); r.spawn(2, MOB, TW_MOB); await r.ready();
  for (let i = 0; i < 25; i++) r.hit('NOTIFY_ACT', { GID: 1, targetGID: 2, damage: 0, action: 0, tick: 0 });
  assert.equal(r.tw.stats().live, MISS_CAP); assert.equal(r.tw.stats().dropped, 5);
});

void test('a TW monster hitting the player, or missing it: Legacy numbers', async () => {
  const r = rig(); r.spawn(1, PC, 0); r.spawn(2, MOB, TW_MOB); await r.ready();
  r.hit('NOTIFY_ACT', { GID: 2, targetGID: 1, damage: 12, action: 0, tick: 0 });
  r.hit('NOTIFY_ACT', { GID: 2, targetGID: 1, damage: 0, action: 0, tick: 0 });
  assert.equal(r.legacy.length, 2); assert.equal(r.frame(0).length, 0);
});

void test('critical on a TW monster: one TW burst at the number start, 210 ms, no Legacy critical; an RO critical stays Legacy only', async () => {
  const r = rig(); r.spawn(1, PC, 0); r.spawn(2, MOB, TW_MOB); r.spawn(3, MOB, RO_MOB); await r.ready();
  r.hit('NOTIFY_ACT', { GID: 1, targetGID: 2, damage: 5, action: 10, count: 2, tick: 0 });
  assert.equal(r.legacy.length, 0);
  let f = r.frame(0);
  assert.deepEqual(texOf(f), ['T:d5', 'T:critical', 'T:d5'], 'two hits, one burst (world_damage.gd:95), all start together');
  const [, , w, h] = TW_RECTS.critical;
  assert.deepEqual(f[1].size, [w, h]); assert.deepEqual(f[1].off, [0, -50]);
  f = r.frame(40); assert.deepEqual(f[1].size, [w * 1.25, h]);
  assert.equal(r.frame(185)[1].alpha, 0.5);
  assert.deepEqual(texOf(r.frame(210)), ['T:d5', 'T:d5']);
  r.hit('NOTIFY_ACT', { GID: 1, targetGID: 3, damage: 5, action: 10, tick: 0 });
  assert.equal(r.legacy.length, 1); assert.equal(r.legacy[0][4], TYPE.CRIT);
});

void test('critical cap: at most 64 bursts at once (combat_popups.gd:72)', async () => {
  const r = rig(); r.spawn(1, PC, 0); for (let g = 10; g < 80; g++) r.spawn(g, MOB, TW_MOB); await r.ready();
  for (let g = 10; g < 80; g++) r.hit('NOTIFY_ACT', { GID: 1, targetGID: g, damage: 5, action: 10, tick: 0 });
  assert.equal(texOf(r.frame(0)).filter(t => t === 'T:critical').length, CRIT_CAP);
});

void test('multi-hit: at most 6 per packet on a TW monster, all at the first hit time; an add outside a packet stays Legacy', async () => {
  const r = rig(); r.spawn(1, PC, 0); const tw = r.spawn(2, MOB, TW_MOB); await r.ready();
  r.hit('NOTIFY_SKILL', { AID: 1, targetID: 2, damage: 8, count: 8, tick: 0 });
  assert.equal(r.frame(0).length, PER_PACKET, '6 one-digit hits drawn at once');
  assert.equal(r.tw.stats().dropped, 2);
  r.Damage.add(30, tw, 0, 1); // outside any packet handler (e.g. odin-rbl-recovery): Legacy
  assert.equal(r.legacy.length, 1);
});

void test('combo / heal / SP types inside a TW packet stay Legacy', async () => {
  const r = rig(); r.spawn(1, PC, 0); const tw = r.spawn(2, MOB, TW_MOB); await r.ready();
  const types = [TYPE.COMBO, TYPE.COMBO | TYPE.COMBO_FINAL, TYPE.COMBO_B, TYPE.HEAL, TYPE.HEAL | TYPE.SP, TYPE.LUCKY];
  r.hooks.set(ZC.NOTIFY_ACT2, () => { for (const t of types) r.Damage.add(9, tw, 0, 1, t); r.Damage.add(9, tw, 0, 1, TYPE.CRIT); });
  r.tw.hook(r.hooks, { ZC });
  r.hit('NOTIFY_ACT2', { GID: 1, targetGID: 2 });
  assert.deepEqual(r.legacy.map(a => a[4]), types);
  assert.deepEqual(texOf(r.frame(0)), ['T:d9', 'T:critical']);
});

void test('splash: the normal-attack splash skill packets (skill 0) on ten TW monsters all show TW numbers, side by side', async () => {
  const r = rig(); r.spawn(1, PC, 0); for (let g = 10; g < 20; g++) r.spawn(g, MOB, TW_MOB); await r.ready();
  for (let g = 10; g < 20; g++) r.hit('NOTIFY_SKILL', { AID: 1, targetID: g, SKID: 0, damage: 123, count: 1, tick: 0 });
  const f = r.frame(0);
  assert.equal(f.length, 30); assert.equal(r.legacy.length, 0);
  assert.equal(new Set(f.map(d => d.pos[0])).size, 10, 'each on its own monster');
});

void test('before the atlas is decoded every number is Legacy; a failed load is asked again 30 s later by a TW monster, at most 3 times', async () => {
  const r = rig(); r.spawn(1, PC, 0); r.spawn(2, MOB, TW_MOB);
  r.hit('NOTIFY_ACT', { GID: 1, targetGID: 2, damage: 7, action: 10, tick: 0 });
  r.hit('NOTIFY_ACT', { GID: 1, targetGID: 2, damage: 0, action: 0, tick: 0 });
  assert.equal(r.legacy.length, 2); assert.equal(r.frame(0).length, 0); assert.equal(r.loads.length, 1, 'one ask while it is in flight');
  const fail = async () => { r.fail(); await new Promise(x => setImmediate(x)); };
  await fail(); r.clock.t = RETRY_MS - 1;
  r.hit('NOTIFY_ACT', { GID: 1, targetGID: 2, damage: 7, action: 0, tick: 0 }); r.spawn(3, MOB, TW_MOB);
  assert.equal(r.loads.length, 1, 'not before 30 s');
  r.clock.t = RETRY_MS; r.spawn(4, MOB, TW_MOB); assert.equal(r.loads.length, 2, 'a TW monster entering asks again');
  await fail(); r.clock.t += RETRY_MS; r.hit('NOTIFY_ACT', { GID: 1, targetGID: 2, damage: 7, action: 0, tick: 0 }); assert.equal(r.loads.length, ASK_CAP, 'a TW hit asks again');
  await fail(); r.clock.t += RETRY_MS * 10; r.spawn(5, MOB, TW_MOB); r.hit('NOTIFY_ACT', { GID: 1, targetGID: 2, damage: 7, action: 0, tick: 0 });
  assert.equal(r.loads.length, ASK_CAP, 'never a fourth time'); assert.equal(r.legacy.length, 5, 'Legacy all along');
});

void test('no TW monster on the map: nothing is asked', () => {
  const r = rig(); r.spawn(1, PC, 0); r.spawn(3, MOB, RO_MOB);
  r.hit('NOTIFY_ACT', { GID: 1, targetGID: 3, damage: 7, action: 0, tick: 0 });
  assert.equal(r.loads.length, 0);
});

void test('the switch off: every number is Legacy, nothing is asked', () => {
  const r = rig({ enabled: () => false }); r.spawn(1, PC, 0); r.spawn(2, MOB, TW_MOB);
  r.hit('NOTIFY_ACT', { GID: 1, targetGID: 2, damage: 7, action: 10, tick: 0 });
  assert.equal(r.loads.length, 0); assert.equal(r.legacy.length, 1);
  assert.equal(TW_DAMAGE_ON, true, 'shipped on');
});

void test('the switch turned off after the atlas is in: the next packets are Legacy again', async () => {
  let on = true; const r = rig({ enabled: () => on }); r.spawn(1, PC, 0); r.spawn(2, MOB, TW_MOB); await r.ready();
  r.hit('NOTIFY_ACT', { GID: 1, targetGID: 2, damage: 7, action: 0, tick: 0 }); assert.equal(r.legacy.length, 0);
  on = false; r.hit('NOTIFY_ACT', { GID: 1, targetGID: 2, damage: 7, action: 0, tick: 0 }); assert.equal(r.legacy.length, 1);
});

void test('a close view (odin-cinema-stage scales the size in runWithDepth): the quads keep their shape and their place scales with them', async () => {
  const r = rig(); r.spawn(1, PC, 0); r.spawn(2, MOB, TW_MOB); await r.ready();
  r.hit('NOTIFY_ACT', { GID: 1, targetGID: 2, damage: 40, action: 0, tick: 0 });
  const full = r.frame(100); r.SpriteRenderer.scale = 0.5; const half = r.frame(100);
  half.forEach((d, i) => { assert.deepEqual(d.size, full[i].size.map(v => v / 2)); assert.deepEqual(d.off, full[i].off.map(v => v / 2)); });
});

void test('Damage.free (map left, eye closed) drops the TW numbers too', async () => {
  const r = rig(); r.spawn(1, PC, 0); r.spawn(2, MOB, TW_MOB); await r.ready();
  r.hit('NOTIFY_ACT', { GID: 1, targetGID: 2, damage: 40, action: 0, tick: 0 });
  r.Damage.free('gl'); assert.deepEqual(r.legacy, [['free']]); assert.equal(r.frame(0).length, 0);
});

void test('the atlas: the private-asset record names it with its sha256, the page asks it with that hash (?v=)', () => {
  const record = JSON.parse(readFileSync(new URL('docs/project-control/odin-tw-damage-v1-private-assets.json', repo), 'utf8'));
  const [file] = record.files;
  assert.equal(record.runtimeDir, 'public/ro/client/damage'); assert.equal(file.path, 'tw-damage.png'); assert.equal(file.sha256, TW_DAMAGE_SHA256);
  assert.equal(TW_DAMAGE_URL, `/ro/client/damage/tw-damage.png?v=${TW_DAMAGE_SHA256.slice(0, 12)}`);
  assert.deepEqual(record.rects, TW_RECTS);
  assert.deepEqual(record.digits.map(frames => frames.slice(0, 11).map(f => f.slice(0, 4))), DIGIT_FRAMES.map(frames => frames.map(f => [...f])));
});

void test('the stage installs it before the cinema (so a close view and the glass wrap it) and hooks it after Legacy registered its handlers', () => {
  const src = readFileSync(new URL('ops/ro-stack/dashboard/odin-rbl-stage.mjs', repo), 'utf8');
  assert.ok(src.indexOf('twDamage = installTwDamage(') < src.indexOf('immersive = (hunt = installHunt('));
  assert.ok(src.indexOf('SkillEngine();') < src.indexOf('twDamage?.hook(hooks, PACKET)'));
});
