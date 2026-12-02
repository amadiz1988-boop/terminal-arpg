// G8L-211 B3 of test-g211-eye-alloc: the scene, the hero layers and the ground build nothing on a frame.
// Scenarios only (the harness is test-g211-eye-alloc.mjs's); not a test file (LESSONS C8). The meter sees builtin calls, so object
// identity (the one reused answer) and the static scan carry what a call counter cannot: literals, closures, spreads, destructuring.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { scanFrameAllocations } from './odin-eye-alloc-lint.mjs';
import { createOdinCombatView } from '../../ops/ro-stack/dashboard/archive/self-written/odin-combat-view.mjs';
import { odinSpriteScale } from '../../ops/ro-stack/dashboard/archive/self-written/odin-sight-view.mjs';
import { createOdinSceneOut, sampleOdinScene, sampleOdinSceneInto } from '../../ops/ro-stack/dashboard/archive/self-written/odin-combat-scene.mjs';
import '../../ops/ro-stack/dashboard/archive/self-written/odin-ground.js';
const GROUND = globalThis.roOdinGround; // taken at import: the fixture's mounts restore the globals they set

const byText = (a, b) => a.localeCompare(b);
const HERO = 10;
const state = {
  mob: { entity: 20, id: 1002 }, heroMotion: { action: 'attack', speed: 100, t: 1000, until: 1400 }, mobMotion: { action: 'die', t: 1100, until: 1900 },
  hits: [{ t: 900, entity: HERO, text: '5', segment: 0 }, { t: 1000, entity: 20, text: 'MISS', segment: 1 }, { t: 2500, entity: 20, text: '9', segment: 0 }, { t: 100, entity: 20, text: 'old', segment: 0 }],
};
const quiet = { mob: null, heroMotion: null, mobMotion: null, hits: [] };

// PLAN T9: sampleOdinSceneInto writes the caller's own answer, builds nothing, and answers exactly as the copying entry does.
export function sceneInto(meter) {
  const out = createOdinSceneOut();
  for (const t of [0, 950, 1000, 1200, 1399, 1400, 1450, 1899, 1900, 2000, 2400, 2600, 3400]) for (const s of [state, quiet]) {
    const old = sampleOdinScene(s, t, HERO), mine = sampleOdinSceneInto(out, s, t, HERO), label = `t=${t}`;
    assert.equal(mine, out, 'the answer is the caller\'s own object');
    assert.deepEqual([mine.mob, mine.heroMotion, mine.mobMotion], [old.mob, old.heroMotion, old.mobMotion], label);
    assert.deepEqual(mine.hits.slice(0, mine.count), old.hits, label + ' hits');
  }
  const hits = sampleOdinSceneInto(out, state, 1000, HERO).hits;
  meter.reset();
  meter.guard(() => { for (let i = 0; i < 1000; i++) sampleOdinSceneInto(out, state, 950 + (i % 600), HERO); });
  assert.deepEqual(meter.snapshot(), {}, '1000 frames: no array, iterator, closure or filter/map');
  assert.equal(out.hits, hits, 'the hit list is kept, only grown');
  assert.equal(sampleOdinSceneInto(out, state, 950, HERO).heroMotion, out.heroStand, 'a stand pose is the answer\'s own object');
  assert.equal(sampleOdinSceneInto(out, quiet, 950, HERO).heroMotion.t, 0, 'no motion at all: a stand from 0');
  assert.equal(sampleOdinSceneInto(out, state, 1450, HERO).heroMotion.t, 1400, 'a stand begins where the motion ended');
}

// PLAN T9: the view's frame hands drawHero one object it rewrites, reads the monster atlas's url once, and builds nothing.
export async function combatFrame(meter) {
  const MONSTERS = '/ro/client/monster-actions/';
  const rects = Array.from({ length: 8 }, () => [[0, 0, 8, 8, 4, 8], [8, 0, 8, 8, 4, 8]]);
  const monsters = { 1002: { file: 'poring.png', actions: { stand: { rects, delayMs: [100, 100, 100, 100, 100, 100, 100, 100] } } }, 1003: { file: '../x.png' } };
  const loads = [];
  let cue;
  const view = createOdinCombatView({ timeline: { subscribe: fn => { cue = fn; return () => {}; }, offset: () => 0 }, now: () => 500,
    identity: (stable => () => stable)({ charId: 5, session: 's', heroId: HERO }), loadMonsters: async () => ({ monsters }),
    loadImage: async url => { loads.push(url); return { url }; }, clearDamage: () => {} });
  view.setActive(true);
  await new Promise(resolve => setImmediate(resolve));
  const at = new Date(5000).toISOString();
  cue({ kind: 'motion', t: 1000, occurredAt: at, entity: HERO, action: 'attack', speed: 100, until: 1400, facts: { sk: 'pc', s: HERO, tk: 'mob', t: 20, tc: 1002 } });
  cue({ kind: 'hit', t: 1000, occurredAt: at, entity: 20, damage: 5, segment: 0, facts: { sk: 'pc', s: HERO, tk: 'mob', t: 20, tc: 1002 } });
  const drawn = [], ctx = { save() {}, restore() {}, drawImage: (...a) => drawn.push(a), imageSmoothingEnabled: true };
  const stage = { pxPerCell: 17.5, feet: 18 }, scale = odinSpriteScale(stage.pxPerCell, null);
  let first = null, others = 0, recording = true, copies = [];
  const hero = (c, t, a) => { first ??= a; if (a !== first) others++; if (recording) copies.push({ ...a }); };
  view.draw(ctx, 1100, hero, stage); // the first frame asks for the atlas, the next ones find it
  await new Promise(resolve => setImmediate(resolve));
  copies = [];
  view.draw(ctx, 1100, hero, stage);
  assert.deepEqual(copies[0], { action: 'attack', entity: null, start: 1000, speed: 100, duration: 1400, x: 0, y: 18, scale }, 'a swing in progress: as the spread form handed it');
  view.draw(ctx, 2500, hero, stage); // the swing (cue.until is a length: 1000 + 1400) is over
  assert.equal(copies[1].action, 'stand');
  assert.equal(copies[1].start, 2400, 'a stand pose starts where the stand pose says');
  assert.equal(copies[1].speed, undefined);
  assert.ok(Number.isNaN(copies[1].duration), 'as before: until - t of a stand pose');
  assert.deepEqual([copies[1].x, copies[1].y, copies[1].scale], [0, 18, scale]);
  assert.ok(drawn.length >= 2 && drawn[0][0].url === MONSTERS + 'poring.png', 'the monster atlas is drawn');
  assert.deepEqual(loads, [MONSTERS + 'poring.png'], 'one load, and the url built once; a file name outside the pattern loads nothing');
  recording = false; others = 0;
  meter.reset();
  meter.guard(() => { for (let i = 0; i < 200; i++) view.draw(ctx, 1000 + (i % 2000), hero, stage); });
  const counts = meter.snapshot();
  delete counts['JSON.stringify']; // T3: the identity's signature, another batch's
  assert.deepEqual(counts, {}, '200 frames: nothing built (the monster, the swing, the stand and a hit in flight)');
  assert.equal(others, 0, 'drawHero got one and the same object every frame');
  assert.deepEqual(loads, [MONSTERS + 'poring.png'], 'and still one load');
  view.destroy();
}

// The functions app.js hands the eye, cut out of its text (it is not importable) and run beside their copying forms.
const appText = readFileSync(new URL('../../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8').replaceAll('\r\n', '\n'); // the file is CRLF
const cut = name => { const at = appText.indexOf(`function ${name}(`); assert.ok(at >= 0, name); return appText.slice(at, appText.indexOf('\n}\n', at) + 2); };
export function appForms() {
  const sandbox = vm.createContext({});
  vm.runInContext(['layerAnchorOffset', 'layerAnchorOffsetInto', 'sampleMinimapTrackInto', 'sampleMinimapTrack'].map(cut).join('\n') + '\nthis.f={layerAnchorOffset,layerAnchorOffsetInto,sampleMinimapTrackInto,sampleMinimapTrack};', sandbox);
  const { layerAnchorOffset, layerAnchorOffsetInto, sampleMinimapTrackInto, sampleMinimapTrack } = sandbox.f;
  const norm = value => JSON.parse(JSON.stringify(value));
  const sheet = { anchors: [[{ offsetX: 3, offsetY: 4 }, { offsetX: 5, offsetY: -6 }], []] };
  for (const [asset, reference, dir, frame, refFrame] of [[sheet, sheet, 0, 1, 0], [sheet, sheet, 0, 3, 3], [sheet, sheet, 1, 0, 0], [sheet, null, 0, 0, 0], [null, sheet, 0, 0, 0], [sheet, sheet, 0, 5, undefined]]) {
    const out = { x: 99, y: 99 };
    assert.equal(layerAnchorOffsetInto(out, asset, reference, dir, frame, refFrame), out);
    assert.deepEqual(norm(out), norm(layerAnchorOffset(asset, reference, dir, frame, refFrame)), JSON.stringify([dir, frame, refFrame]));
  }
  const track = { fromX: 1, fromY: 2, toX: 5, toY: 10, since: 100, until: 200 };
  for (const [tr, now] of [[track, 50], [track, 100], [track, 150], [track, 200], [track, 999], [undefined, 5], [null, 5], [{ ...track, until: 100 }, 100]]) {
    const out = { x: 99, y: 99 };
    assert.equal(sampleMinimapTrackInto(out, tr, now), out);
    assert.deepEqual(norm(out), norm(sampleMinimapTrack(tr, now)), JSON.stringify([tr, now]));
  }
  assert.notEqual(sampleMinimapTrack(track, 150), sampleMinimapTrack(track, 150), 'the copying entry still answers a new object each call');
}

// PLAN T8: the ground's corner is one object rewritten in place, and answers like project.
export function groundProject() {
  const ground = GROUND, out = { x: 0, y: 0 };
  for (const [dx, dy, scale] of [[0, 0, 35], [1, 1, 17.5], [-3.5, 2, 35], [0, 0, undefined], [2, 0, 5]]) {
    assert.equal(ground.projectInto(out, dx, dy, scale), out);
    assert.deepEqual({ ...out }, ground.project(dx, dy, scale), JSON.stringify([dx, dy, scale]));
  }
  assert.equal(Object.is(ground.projectInto(out, 0, 0, 35).y, 0), true, 'a zero is +0, never -0 (|| 0, as before)');
  assert.notEqual(ground.project(1, 1), ground.project(1, 1), 'the copying entry still answers a new object (S11 entities keep what they get)');
}

// PLAN T8-T10: the functions of the frame hold no allocation but the listed ones. Arrow constants are named by their variable (the lint counts the arrow itself as a Closure).
export const B3_SCOPE = [
  { file: 'archive/self-written/odin-combat-scene.mjs', names: ['sampleOdinSceneInto', 'standInto'] },
  { file: 'archive/self-written/odin-combat-view.mjs', names: ['draw', 'paintHero', 'imageFor'] },
  { file: 'odin-eye.js', names: ['hero', 'drawGround', 'positionInto'] },
  { file: 'archive/self-written/odin-ground.js', names: ['draw'] },
  { file: 'archive/self-written/odin-a0-combat.mjs', names: ['draw'] },
  { file: 'app.js', names: ['sampleMinimapTrackInto', 'layerAnchorOffsetInto'] },
];
export const B3_ALLOWED = new Map([
  ['odin-eye.js#hero#ObjectLiteral#1', 'the argument default `= {}`: only when the caller passes none (the legacy marker path); the scene path passes its one heroArgs'],
  ['archive/self-written/odin-a0-combat.mjs#draw#ObjectLiteral#1', 'the parameter default `position={x:0,y:0}`: only when the caller passes none'],
  ['archive/self-written/odin-combat-scene.mjs#sampleOdinSceneInto#ObjectLiteral#1', 'a hit entry, made the first time the list is that long and reused after (the list only grows)'],
  ['odin-eye.js#hero#Closure#1', 'source.hero(action): only when the action changes or the 2 s refresh is due, not on a frame that finds the same hero'],
  ['archive/self-written/odin-combat-view.mjs#imageFor#ObjectLiteral#1', 'one record and one load per monster atlas (Legacy loads a sprite once), the first time it is asked for'],
  ['archive/self-written/odin-combat-view.mjs#imageFor#Call:then#1', 'that one load'], ['archive/self-written/odin-combat-view.mjs#imageFor#Call:then#2', 'that one load'],
  ['archive/self-written/odin-combat-view.mjs#imageFor#Closure#1', 'that one load'], ['archive/self-written/odin-combat-view.mjs#imageFor#Closure#2', 'that one load'], ['archive/self-written/odin-combat-view.mjs#imageFor#Closure#3', 'that one load (its failure)'],
  ['archive/self-written/odin-a0-combat.mjs#draw#ObjectLiteral#2', 'the actor, made once per canvas context (a new context is a new actor), not per frame'],
  ['archive/self-written/odin-a0-combat.mjs#draw#ObjectLiteral#3', 'the actor, made once per canvas context (a new context is a new actor), not per frame'],
  ['archive/self-written/odin-a0-combat.mjs#draw#Closure#1', 'the actor prepare failure handler, once per context'], ['archive/self-written/odin-a0-combat.mjs#draw#Closure#2', 'the actor prepare failure handler, once per context'],
]);
export function scopeContract(base) { // base: the URL of the dashboard directory
  const files = Object.fromEntries(B3_SCOPE.map(r => [r.file, readFileSync(new URL(r.file, base), 'utf8')]));
  const { findings, missing, scanned } = scanFrameAllocations({ files, roots: B3_SCOPE });
  assert.deepEqual(missing, []);
  assert.equal(scanned.length, B3_SCOPE.reduce((n, r) => n + r.names.length, 0));
  assert.deepEqual(findings.map(f => f.key).sort(byText), [...B3_ALLOWED.keys()].sort(byText), 'only the allowed sites: ' + findings.map(f => `${f.key} (${f.text})`).join('; '));
}

// B3 (PLAN T8-T10): the cases, registered by the test file with its own meter harness.
export function registerB3(test, behavior, base) {
  behavior('scene sampled into one answer, the combat view frame and the hero args', async meter => { sceneInto(meter); await combatFrame(meter); });
  void test('app.js hands the eye the same answers through its into forms; ground project has an in-place form', () => { appForms(); groundProject(); });
  void test('lint contract B3: the scene, the hero layers and the ground build nothing on a frame but the allowed sites', () => scopeContract(base));
}
