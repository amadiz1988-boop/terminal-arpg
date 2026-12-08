// G8L-211 odin-audio W2 (DESIGN §1, §4.2, §5): the combat sound exit against roBrowserLegacy b6ee6af5.
// Expected values are written here from the RBL files (path:line in each comment) or parsed from the pinned RBL
// bytes by a line reader that shares no code with the generator; nothing is computed with the product's functions.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  COMBAT_AUDIO, createCombatAudio, createEntitySound, createSoundOutput, distanceVolume,
} from '../ops/ro-stack/dashboard/combat-audio.mjs';
import {
  JOB_HIT_SOUNDS, RBL_SOUND_TABLES_SHA, WEAPON_HIT_SOUNDS, WEAPON_SWING_SOUNDS, WEAPON_TYPE_EXPANSION,
} from '../ops/ro-stack/dashboard/combat-sound-tables.mjs';
import { createLookAssets } from '../ops/ro-stack/dashboard/ro-look-assets.mjs';
import { generate } from './generate-combat-sound-tables.mjs';

const rblFile = name => readFileSync(new URL(`./fixtures/rbl-b6ee6af5/${name}`, import.meta.url), 'latin1');
const plain = table => JSON.parse(JSON.stringify(table));
const flush = () => new Promise(resolve => setImmediate(resolve));

// ---- 1. tables, row by row ------------------------------------------------------------------------------------
const S = 'attack_sword.wav', MACE = 'attack_mace.wav', FIST = 'attack_fist.wav';
const EXPECT_SWING = { // RBL src/DB/Items/WeaponSoundTable.js:15-46
  0: [FIST], 1: ['attack_short_sword.wav', 'attack_short_sword_.wav'], 2: [S], 3: ['attack_twohand_sword.wav'],
  4: ['attack_spear.wav'], 5: ['attack_spear.wav'], 6: ['attack_axe.wav'], 7: ['attack_axe.wav'], 8: [MACE], 9: [MACE],
  10: ['attack_rod.wav'], 11: ['attack_bow1.wav', 'attack_bow2.wav'], 12: [FIST], 13: [MACE], 14: ['attack_whip.wav'],
  15: ['attack_book.wav'], 16: ['attack_katar.wav'], 17: [], 18: [], 19: [], 20: [], 21: [], 22: [S],
  23: ['attack_rod.wav'], 24: [FIST], 25: [MACE], 26: [MACE], 27: [MACE], 28: [MACE], 29: [MACE], 30: [MACE], 103: [FIST],
};
const HS = '_hit_sword.wav', HM = '_hit_mace.wav', HA = '_hit_axe.wav';
const EXPECT_HIT = { // RBL src/DB/Items/WeaponHitSoundTable.js:15-46 (guns: CP949 bytes b1c7c3d1 ... decoded below)
  0: ['_hit_fist1.wav', '_hit_fist2.wav', '_hit_fist3.wav', '_hit_fist4.wav'], 1: [HS], 2: [HS], 3: [HS],
  4: ['_hit_spear.wav'], 5: ['_hit_spear.wav'], 6: [HA], 7: [HA], 8: [HM], 9: [HM], 10: ['_hit_rod.wav'],
  11: ['_hit_arrow.wav'], 12: ['_HIT_FIST2.wav'], 13: [HM], 14: [HM], 15: [HM], 16: [HM],
  17: ['_hit_권총.wav'], 18: ['_hit_라이플.wav'], 19: ['_hit_개틀링한발.wav'], 20: ['_hit_샷건.wav'], 21: ['_hit_그레네이드런쳐.wav'],
  22: [HM], 23: ['_hit_rod.wav'], 24: ['_hit_fist4.wav'], 25: [HS], 26: [HS], 27: [HA], 28: [HS], 29: [HS], 30: [HS], 103: [HM],
};

test('tables: every weapon swing row equals the RBL row', () => assert.deepEqual(plain(WEAPON_SWING_SOUNDS), EXPECT_SWING));
test('tables: every weapon hit row equals the RBL row (short sword is _hit_sword.wav, decision q4)', () => {
  assert.deepEqual(plain(WEAPON_HIT_SOUNDS), EXPECT_HIT);
  assert.deepEqual(WEAPON_HIT_SOUNDS[1], [HS]);
  assert.deepEqual(WEAPON_SWING_SOUNDS[1], ['attack_short_sword.wav', 'attack_short_sword_.wav']);
});
test('tables: the gun hit names are the CP949 bytes of the RBL source', () => {
  const korean = hex => new TextDecoder('euc-kr').decode(Buffer.from(hex, 'hex'));
  assert.equal(WEAPON_HIT_SOUNDS[17][0], `_hit_${korean('b1c7c3d1')}.wav`); // WeaponHitSoundTable.js:32
  assert.equal(WEAPON_HIT_SOUNDS[18][0], `_hit_${korean('b6f3c0ccc7c3')}.wav`); // :33
  assert.equal(WEAPON_HIT_SOUNDS[19][0], `_hit_${korean('b0b3c6b2b8b5c7d1b9df')}.wav`); // :34
  assert.equal(WEAPON_HIT_SOUNDS[20][0], `_hit_${korean('bca6b0c7')}.wav`); // :35
  assert.equal(WEAPON_HIT_SOUNDS[21][0], `_hit_${korean('b1d7b7b9b3d7c0ccb5e5b7b1c3c4')}.wav`); // :36
});

// A line reader over the pinned bytes: `Table[Prefix.NAME] = ['a', 'b'];` and `duplicateEntry(JobId.A, JobId.B, ...)`.
function readTable(file, prefix, numbers) {
  const table = {}, text = rblFile(file);
  for (const [, key, list] of text.matchAll(new RegExp(`\\w+\\[${prefix}\\.(\\w+)\\]\\s*=\\s*\\[([^\\]]*)\\]`, 'g')))
    table[numbers[key]] = [...list.matchAll(/'((?:[^'\\]|\\.)*)'/g)].map(m => m[1].replace(/\\x([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))));
  for (const [, args] of text.matchAll(/duplicateEntry\(([^)]*)\)/g)) {
    const [from, ...to] = args.split(',').map(a => numbers[a.trim().replace(`${prefix}.`, '')]);
    for (const id of to) table[id] = table[from];
  }
  return table;
}
const numbersOf = file => Object.fromEntries([...rblFile(file).matchAll(/^\s*(\w+):\s*(\d+)/gm)].map(m => [m[1], Number(m[2])]));
const decode = name => /[\x80-\xff]/.test(name) ? new TextDecoder('euc-kr').decode(Buffer.from(name, 'latin1')) : name;
const decoded = table => Object.fromEntries(Object.entries(table).map(([id, list]) => [id, list.map(decode)]));

test('tables: all rows of all four RBL tables match a second reading of the pinned bytes', () => {
  const types = numbersOf('WeaponType.js'), jobs = numbersOf('JobConst.js');
  assert.deepEqual(plain(WEAPON_SWING_SOUNDS), decoded(readTable('WeaponSoundTable.js', 'WeaponType', types)));
  assert.deepEqual(plain(WEAPON_HIT_SOUNDS), decoded(readTable('WeaponHitSoundTable.js', 'WeaponType', types)));
  const jobRows = readTable('JobHitSoundTable.js', 'JobId', jobs);
  assert.ok(Object.keys(jobRows).length > 200);
  assert.deepEqual(plain(JOB_HIT_SOUNDS), decoded(jobRows));
  const expansion = Object.fromEntries([...rblFile('WeaponTypeExpansion.js').matchAll(/\[WeaponType\.(\w+)\]\s*=\s*WeaponType\.(\w+)/g)]
    .map(([, from, to]) => [types[from], types[to] ?? null]));
  assert.deepEqual(plain(WEAPON_TYPE_EXPANSION), expansion);
});
test('tables: job hit rows for the classes players meet (RBL JobHitSoundTable.js:15-91 plus the duplicateEntry lines)', () => {
  const expected = { clothes: 'player_clothes.wav', metal: 'player_metal.wav', wooden: 'player_wooden_male.wav' };
  const rows = { // JobConst ids
    clothes: [0, 2, 4, 5, 8, 9, 10, 16, 18, 4001, 4023, 4058, 4057], metal: [1, 7, 13, 14, 15, 21, 4054, 4030, 4066],
    wooden: [3, 6, 11, 12, 17, 19, 20, 4013, 4035, 4059, 4211],
  };
  for (const [kind, ids] of Object.entries(rows)) for (const id of ids) assert.deepEqual(plain(JOB_HIT_SOUNDS[id]), [expected[kind]], `job ${id}`);
});
test('tables: the generated module is exactly what the generator writes from the pinned RBL bytes', () => {
  assert.equal(readFileSync(new URL('../ops/ro-stack/dashboard/combat-sound-tables.mjs', import.meta.url), 'utf8'), generate());
  assert.equal(RBL_SOUND_TABLES_SHA, 'b6ee6af55cf95caaafca61d88ecc58093dd0a838');
});

// ---- 2. SoundManager rules ------------------------------------------------------------------------------------
function rig({ state = 'running', volume = 1, listener = null } = {}) {
  const started = [], clock = { now: 1000 }, ctx = { state, currentTime: 5, destination: {} };
  ctx.createGain = () => ({ gain: { value: 1 }, connect() {}, disconnect() {} });
  ctx.createBufferSource = () => {
    const source = { buffer: null, onended: null, connect(g) { source.g = g; }, start(when) { started.push({ file: source.buffer.file, when, gain: source.g.gain.value, source }); } };
    return source;
  };
  const diag = [], loads = [];
  const output = createSoundOutput({
    context: () => ctx, loadBuffer: file => { loads.push(file); return Promise.resolve({ file }); },
    now: () => clock.now, volume: () => volume, listener: () => listener, diagnose: (metric, count, detail) => diag.push([metric, detail]),
  });
  return { ctx, started, clock, output, diag, loads };
}

test('SoundManager: the same file inside 100 ms is dropped, at 100 ms it plays (RBL SoundManager.js:23, :155)', async () => {
  const r = rig();
  r.output.playAt('a.wav', 1000); r.output.playAt('a.wav', 1099); r.output.playAt('a.wav', 1100); r.output.playAt('b.wav', 1100);
  await flush();
  assert.deepEqual(r.started.map(s => s.file), ['a.wav', 'a.wav', 'b.wav']);
});
test('SoundManager: a first sound very early on the page clock is not mistaken for a repeat', async () => {
  const r = rig(); r.clock.now = 10;
  r.output.playAt('a.wav', 10); await flush();
  assert.equal(r.started.length, 1);
});
test('SoundManager: at most 10 instances of one file play at once; an ended one frees a slot (RBL :22, :155)', async () => {
  const r = rig();
  for (let i = 0; i < 12; i += 1) r.output.playAt('a.wav', 1000 + i * 100);
  await flush();
  assert.equal(r.started.length, 10);
  r.started[0].source.onended();
  r.output.playAt('a.wav', 3000); await flush();
  assert.equal(r.started.length, 11);
});
test('SoundManager: context not running drops the sound and records it (decision q2, RBL :86-89)', async () => {
  const r = rig({ state: 'suspended' });
  r.output.playAt('a.wav', 1000); await flush();
  assert.equal(r.started.length, 0);
  assert.deepEqual(r.diag, [['combat_audio_context_dropped', { file: 'a.wav' }]]);
  r.ctx.state = 'running';
  r.output.playAt('a.wav', 1000); await flush();
  assert.equal(r.started.length, 1, 'later cues play once the page is running again');
});
test('SoundManager: back in the foreground a cue up to 5 s late is played, an older one is not (decision q2)', async () => {
  const r = rig(); r.clock.now = 10_000;
  r.output.playAt('recent.wav', 10_000 - COMBAT_AUDIO.lateCueMs);
  r.output.playAt('old.wav', 10_000 - COMBAT_AUDIO.lateCueMs - 1);
  await flush();
  assert.deepEqual(r.started.map(s => s.file), ['recent.wav']);
  assert.deepEqual(r.diag, [['combat_audio_cue_late', { file: 'old.wav' }]]);
  assert.equal(r.started[0].when, 0, 'a cue already due starts now');
});
test('SoundManager: a cue in the future is started at its time with source.start(when)', async () => {
  const r = rig(); r.output.playAt('a.wav', 1250); await flush();
  assert.equal(r.started[0].when, 5.25);
});
test('SoundManager: volume follows distance, floor 0.1, master 0 is silent (RBL SoundManager.js:190-194)', async () => {
  const at = (d) => distanceVolume([d, 0], [0, 0]);
  assert.ok(Math.abs(at(0) - 0.96875) < 1e-12 && at(1) === 0.99 && at(25) === 0.1 && at(60) === 0.1);
  assert.ok(Math.abs(at(13) - (1 - ((12 * 0.99) / 24 + 0.01))) < 1e-12);
  const r = rig({ listener: [0, 0], volume: 0.5 });
  r.output.playAt('near.wav', 1000, [1, 0]); await flush();
  assert.equal(r.started[0].gain, 0.495);
  const mute = rig({ volume: 0 }); mute.output.playAt('a.wav', 1000); await flush();
  assert.equal(mute.started.length, 0); assert.equal(mute.loads.length, 0);
});
test('SoundManager: a failed load is retried by the next play, a good buffer is loaded once', async () => {
  const r = rig(); let fail = true;
  const out = createSoundOutput({ context: () => r.ctx, loadBuffer: file => fail ? Promise.resolve(null) : Promise.resolve({ file }),
    now: () => r.clock.now, volume: () => 1 });
  out.playAt('x.wav', 1000); await flush();
  fail = false; out.playAt('x.wav', 1200); await flush();
  assert.equal(r.started.length, 1);
});
test('SoundManager: a file the server does not have (404) is asked for once a page; a thrown failure without 404 is retried (bgm-loop R2)', async () => {
  const r = rig(), loads = [];
  const failure = { 'gone.wav': { status: 404 }, 'busy.wav': { status: 503 }, 'cut.wav': new Error('network') };
  const out = createSoundOutput({ context: () => r.ctx, now: () => r.clock.now, volume: () => 1,
    loadBuffer: file => { loads.push(file); return failure[file] ? Promise.reject(failure[file]) : Promise.resolve({ file }); } });
  for (const at of [1000, 1200, 1400]) { for (const file of ['gone.wav', 'busy.wav', 'cut.wav']) out.playAt(file, at); await flush(); }
  assert.deepEqual(loads.filter(f => f === 'gone.wav'), ['gone.wav'], 'Tokyo log: _hit_권총.wav 404 49 times from one phone');
  assert.equal(loads.filter(f => f === 'busy.wav').length, 3);
  assert.equal(loads.filter(f => f === 'cut.wav').length, 3);
  assert.equal(r.started.length, 0);
});

// ---- 3. EntitySound -------------------------------------------------------------------------------------------
test('EntitySound: same action + frame + file plays once; a new frame, action or file plays again (RBL EntitySound.js:47-54)', async () => {
  const r = rig(), sound = createEntitySound({ output: r.output, attackFileOf: () => null });
  const mob = { id: 7, kind: 'mob', position: null };
  sound.play(mob, 'poring_attack.wav', 2, 11, 1000); sound.play(mob, 'poring_attack.wav', 2, 11, 1300);
  sound.play(mob, 'poring_attack.wav', 2, 12, 1600); sound.play(mob, 'poring_attack.wav', 3, 12, 1900);
  sound.play(mob, 'poring_die.wav', 3, 12, 2200);
  await flush();
  assert.deepEqual(r.started.map(s => s.file), ['poring_attack.wav', 'poring_attack.wav', 'poring_attack.wav', 'poring_die.wav']);
});
test('EntitySound: a pet makes no sound (RBL EntitySound.js:43)', async () => {
  const r = rig(), sound = createEntitySound({ output: r.output, attackFileOf: () => null });
  sound.play({ id: 9, kind: 'pet' }, 'poring_attack.wav', 2, 11, 1000); await flush();
  assert.equal(r.started.length, 0);
});
test("EntitySound: 'atk' becomes the attack file of the weapon, and without one nothing plays (RBL :57-63)", async () => {
  const r = rig(); let file = 'attack_short_sword.wav';
  const sound = createEntitySound({ output: r.output, attackFileOf: () => file });
  const pc = { id: 1, kind: 'pc' };
  sound.play(pc, 'atk', 10, 4, 1000); await flush();
  assert.deepEqual(r.started.map(s => s.file), ['attack_short_sword.wav']);
  file = null; sound.free(1); sound.play(pc, 'atk', 10, 4, 1300); await flush();
  assert.equal(r.started.length, 1);
});
test('EntitySound: freeOnAnimationEnd lets a looping frame sound again once per loop (RBL :84-95)', async () => {
  const r = rig(), sound = createEntitySound({ output: r.output, attackFileOf: () => null });
  const e = { id: 4, kind: 'mob' };
  sound.play(e, 'a.wav', 1, 2, 1000); sound.freeOnAnimationEnd(4, 3, 8); sound.play(e, 'a.wav', 1, 2, 1200);
  sound.freeOnAnimationEnd(4, 9, 8); sound.play(e, 'a.wav', 1, 2, 1400); sound.freeOnAnimationEnd(4, 10, 8); sound.play(e, 'a.wav', 1, 2, 1600);
  await flush();
  assert.equal(r.started.length, 2, 'once at the start, once after the first loop end; the same loop count does not reset twice');
});

// ---- 4. cues -> files -----------------------------------------------------------------------------------------
const ME = 2000001, MOB = 110000123;
const soundCue = (entity, file, patch = {}) => ({ kind: 'sound', t: 1000, motionAt: 600, entity, layer: 'body', action: 84, frame: 4, file, ...patch });
const shortSwords = [1201, 1210, 1222, 1245, 1247, 1248, 1249, 13000, 13003, 13035];
const index = JSON.parse(readFileSync(new URL('../docs/ro-asset-index/equipment.json', import.meta.url), 'utf8').replace(/^﻿/, ''));
const withIndex = createLookAssets({ equipment: index.entries }).lookAsset;
const withoutIndex = createLookAssets({}).lookAsset;

function game({ looks = {}, lookAsset = withIndex, random = () => 0, positions = {} } = {}) {
  const r = rig({ listener: [10, 10] }), diag = [];
  const audio = createCombatAudio({ output: r.output, lookOf: id => looks[id] ?? null, lookAsset,
    positionOf: id => positions[id] ?? null, random, diagnose: (metric, count, detail) => diag.push([metric, detail]) });
  const facts = (patch = {}) => ({ s: ME, t: MOB, sk: 'pc', tk: 'mob', sc: 0, tc: 1002, amo: 500, dmo: 300, dmg: 100, dmg2: 0, div: 1, ty: 0, skl: 0, lv: 0, ...patch });
  const hit = (t, patch = {}, damage = 100, segment = 0) => audio.onCue({ kind: 'hit', t, damage, segment, hand: 'right', entity: MOB, facts: facts(patch) });
  const files = async () => { await flush(); return r.started.map(s => s.file); };
  return { ...r, audio, diag, hit, files, facts };
}

test('hit: every weapon type of the RBL hit table gives the attacker weapon row for a monster target', async () => {
  for (const [type, list] of Object.entries(EXPECT_HIT)) {
    if (Number(type) === 103) continue; // 103 is not a look value
    for (const [pick, expected] of [[() => 0, list[0]], [() => 0.999, list[list.length - 1]]]) {
      const g = game({ looks: { [ME]: { weapon: Number(type), job: 12 } }, random: pick });
      g.hit(1000);
      assert.deepEqual(await g.files(), [expected], `weapon ${type}`);
    }
  }
});
test('hit: a player target plays the job table row of the target, whatever the attacker holds (RBL Damage.js:482-483)', async () => {
  const cases = [[0, 'player_clothes.wav'], [1, 'player_metal.wav'], [6, 'player_wooden_male.wav'], [12, 'player_wooden_male.wav'], [4054, 'player_metal.wav'], [999999, 'player_clothes.wav']];
  for (const [job, file] of cases) {
    const g = game({ looks: { [MOB + 1]: { weapon: 0, job } } });
    g.audio.onCue({ kind: 'hit', t: 1000, damage: 30, segment: 0, hand: 'right', entity: MOB + 1, facts: g.facts({ s: MOB, t: MOB + 1, sk: 'mob', tk: 'pc', sc: 1002, tc: 0 }) });
    assert.deepEqual(await g.files(), [file], `job ${job}`);
  }
});
test('hit: MISS (damage 0) is silent and a typed ENDURE adds nothing (RBL Damage.js:432, Entity.js:724 passes type null)', async () => {
  const g = game({ looks: { [ME]: { weapon: 1201, job: 12 } } });
  g.hit(1000, {}, 0);
  g.hit(1200, { ty: 4 }); g.hit(1400, { ty: 9 }); g.hit(1600, { ty: 10 });
  assert.deepEqual(await g.files(), [HS, HS, HS], 'one file per number, the packet type never adds player_metal.wav');
});
test('hit: a double attack is two numbers, 200 ms apart, two sounds; the same-file rule keeps a 50 ms pair single', async () => {
  const g = game({ looks: { [ME]: { weapon: 1201, job: 12 } } });
  g.hit(1500, { ty: 8, div: 2 }, 50, 0); g.hit(1700, { ty: 8, div: 2 }, 50, 1);
  g.hit(2500, {}, 50, 0); g.hit(2550, {}, 50, 1);
  assert.deepEqual(await g.files(), [HS, HS, HS]);
  assert.deepEqual(g.started.map(s => s.gain === g.started[0].gain), [true, true, true]);
});
test('hit: sound is placed by distance of the target entity', async () => {
  const g = game({ looks: { [ME]: { weapon: 1201, job: 12 } }, positions: { [MOB]: [10, 15] } });
  g.hit(1000); await flush();
  assert.equal(g.started[0].gain, distanceVolume([10, 15], [10, 10]));
});

test('short sword: every input DESIGN §2.2 lists gives the short sword files and never a fist file', async () => {
  const swing = 'attack_short_sword.wav';
  for (const lookAsset of [withIndex, withoutIndex]) { // P4 / P5: asset index loaded or not
    for (const id of shortSwords) {
      const g = game({ looks: { [ME]: { weapon: id, job: 4013 } }, lookAsset }); // P1 absent, second-class job: below
      g.hit(1000);
      g.audio.onCue(soundCue(ME, 'atk', { facts: g.facts() }));
      const files = await g.files();
      assert.ok(files.includes(HS), `hit ${id} index=${lookAsset === withIndex}`);
      assert.ok(!files.some(f => /fist/i.test(f)), `${id}: ${files}`);
    }
  }
  const g = game({ looks: { [ME]: { weapon: 1201, job: 4013 } }, lookAsset: withoutIndex });
  const swung = createCombatAudio({ output: g.output, lookOf: () => ({ weapon: 1245, job: 4013 }), lookAsset: withIndex });
  swung.onCue(soundCue(ME, 'atk', { facts: g.facts() }));
  assert.deepEqual(await g.files(), [swing]);
});
test('look not arrived (P1): no weapon sound at all, one diagnostic per skipped sound, never a fist (decision q5)', async () => {
  const g = game({ looks: {} });
  g.hit(1000);
  const swung = createCombatAudio({ output: g.output, lookOf: () => null, lookAsset: withIndex, diagnose: (m, c, d) => g.diag.push([m, d]) });
  swung.onCue(soundCue(ME, 'atk', { facts: g.facts() }));
  assert.deepEqual(await g.files(), []);
  assert.deepEqual(g.diag.map(d => d[0]), ['combat_audio_look_missing', 'combat_audio_look_missing']);
  assert.deepEqual(g.diag[0][1], { entity: ME, for: 'weapon-hit' });
});
test('guns have no swing file (RBL WeaponSoundTable.js:32-36), so an atk frame stays silent and does not fall to a fist', async () => {
  for (const weapon of [17, 18, 19, 20, 21]) {
    const g = game({ looks: { [ME]: { weapon, job: 4013 } } });
    const audio = createCombatAudio({ output: g.output, lookOf: () => ({ weapon, job: 4013 }), lookAsset: withIndex });
    audio.onCue(soundCue(ME, 'atk', { facts: g.facts() }));
    assert.deepEqual(await g.files(), [], 'weapon ' + weapon);
  }
});
test('weapon number 0 with the look present is a bare hand and plays the original fist row (not a fallback)', async () => {
  const g = game({ looks: { [ME]: { weapon: 0, job: 12 } } });
  g.hit(1000);
  assert.deepEqual(await g.files(), ['_hit_fist1.wav']);
});
test('weapon sprite numbers 31-102 go through the RBL expansion table (Main_Gauche 31 is a short sword)', async () => {
  const g = game({ looks: { [ME]: { weapon: 31, job: 12 } } });
  g.hit(1000);
  assert.deepEqual(await g.files(), [HS]);
  const staff = game({ looks: { [ME]: { weapon: 96, job: 12 } } }); // Staff_Of_Soul maps to an undefined type in RBL
  staff.hit(1000);
  assert.deepEqual(await staff.files(), []);
});
test('a monster attacker has no weapon (RBL Entity.js:584) and a monster ACT sound plays its own file at the monster', async () => {
  const g = game({ positions: { [MOB]: [10, 12] } });
  g.audio.onCue({ kind: 'hit', t: 1000, damage: 5, segment: 0, hand: 'right', entity: ME + 1, facts: g.facts({ s: MOB, t: ME + 1, sk: 'mob', tk: 'hom', sc: 1002, tc: 0 }) });
  assert.deepEqual(await g.files(), ['_hit_fist1.wav']);
});
test('ACT sound cue: the file the drawn frame carries plays as is; a monster atk stays silent (RBL EntitySound.js:57-63)', async () => {
  const g = game({ positions: { 5: [10, 10] } });
  const mob = { s: 5, t: ME, sk: 'mob', tk: 'pc', sc: 1002, tc: 0 };
  const cue = (file, patch = {}) => g.audio.onCue(soundCue(5, file, { action: 20, facts: g.facts(mob), ...patch }));
  cue('poring_attack.wav', { frame: 11, t: 875 }); cue('atk', { frame: 12, t: 900 }); cue('sw.wav', { layer: 'weapon', frame: 4, t: 1000 });
  g.audio.onCue(soundCue(5, 'poring_die.wav', { action: 36, frame: 1, t: 2000, motionAt: 1975 })); // MONSTER_KILL: no facts, a monster
  assert.deepEqual(await g.files(), ['poring_attack.wav', 'sw.wav', 'poring_die.wav']);
});
test('ACT sound cue: one setAction plays a frame once, the next setAction (new motionAt) frees it (EntityAction.js:145)', async () => {
  const g = game({ looks: { [ME]: { weapon: 1201, job: 6, sex: 1 } } });
  const swing = (t, motionAt) => g.audio.onCue(soundCue(ME, 'attack_short_sword.wav', { t, motionAt, facts: g.facts() }));
  swing(1000, 600); swing(1000, 600); // the same drawn frame again in one setAction
  swing(1600, 1200); // the next attack draws the same frame of the same action again
  assert.deepEqual(await g.files(), ['attack_short_sword.wav', 'attack_short_sword.wav']);
});
test('cues that are not sounds are ignored', async () => {
  const g = game({ looks: { [ME]: { weapon: 1201, job: 12 } } });
  for (const kind of ['swing', 'hurt', 'die', 'motion', 'logRow']) g.audio.onCue({ kind, t: 1000, entity: ME, facts: g.facts() });
  assert.deepEqual(await g.files(), []);
});
