// G8L-211 Odin Eye Q3: damage numbers are drawn in the eye's GL scene, on the life cycle of roBrowserLegacy
// Renderer/Effects/Damage.js (00018f7, read-only copy: ODIN_LEGACY_ROOT, default E:/codex-task-data/upstream/roBrowserLegacy).
//
// M71 entry chain of the differential at the end of this file (Native 9d3cf713, PACKETVER 20211103 = src/config/packets.hpp:16):
//   basic attack: src/map/clif.cpp:5244 clif_damage -> :5276 PACKET_ZC_NOTIFY_ACT, header 0x8c8 (src/map/packets.hpp:1412-1426,
//     `#if PACKETVER >= 20131223`) -> Legacy Network/PacketRegister.js:651 `0x8c8: PACKET.ZC.NOTIFY_ACT3`
//     -> Engine/MapEngine/Entity.js:3020 `Network.hookPacket(PACKET.ZC.NOTIFY_ACT3, onEntityAction)` -> onEntityAction (:590)
//     -> Damage.add at :741 (action 0/4/10, type CRIT for 10 at :737-738), :743 (left hand), :768/:777 (COMBO),
//        :784/:792 (COMBO | COMBO_FINAL), :806/:809/:816/:824 (action 8/9/13, type CRIT for 13 at :754-755).
//        `target = pkt.damage ? dstEntity : srcEntity` (:716): a miss is drawn on the attacker.
//   skill: src/map/clif.cpp:6059 clif_skill_damage -> :6063 PACKET_ZC_NOTIFY_SKILL, header 0x1de (src/map/packets_struct.hpp:4657-4671,
//     `#if PACKETVER < 3 ... #else`) -> Legacy Network/PacketRegister.js:262 `0x1de: PACKET.ZC.NOTIFY_SKILL2`
//     -> Engine/MapEngine/Entity.js:3036 `Network.hookPacket(PACKET.ZC.NOTIFY_SKILL2, onEntityUseSkillToAttack)` -> (:1547)
//     -> `if (pkt.damage && target && ...)` (:1673: no damage, no number) -> Damage.add at :1688 (COMBO_B), :1696 (plain), :1702 (totals).
//   Damage.add (Renderer/Effects/Damage.js:270-495) and Damage.render (:522-681) are the real functions, loaded by
//   scripts/lib/damage-legacy-oracle.mjs; ours is the public view (damage-fx-view.mjs onCue / render) drawing into a counting WebGL2 double.
//
// Performance is asserted by simulation only (user ruling 11/06): fake clock, counting GL / 2D / DOM doubles. No rAF measurement.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createDamageFxView } from '../ops/ro-stack/dashboard/damage-fx-view.mjs';
import { damageFx, damageFxForCue, damageFxMotion } from '../ops/ro-stack/dashboard/damage-fx.mjs';
import { attackActCues } from '../ops/ro-stack/dashboard/combat-timeline.mjs';
import { item, atMs as EPOCH } from './fixtures/g285-combat-frame.mjs';
import { page as appPage, settle as appSettle } from './fixtures/odin-combat-page.mjs';
import { mountFx, settled } from './lib/odin-fx-fixture.mjs';
import { eyeNumberNodes, frameTagOf, numberHost } from './lib/damage-gl-double.mjs';
import { LegacyEntity, legacyDamageMissing, legacyTypeOf, loadLegacyDamage } from './lib/damage-legacy-oracle.mjs';

const WHITE = [1, 1, 1], RED = [1, 0, 0], YELLOW = [.9, .9, .15], GREY = [.66, .66, .66]; // Damage.js:343,358-373,378,416-420
const near = (actual, expected, label = '', tolerance = 1e-3) => assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} != ${expected}`);
const hit = (patch = {}) => ({ kind: 'hit', t: 1000, entity: 2, damage: 123, eventId: 'fixture:1', segment: 0,
  facts: { s: 1, t: 2, sk: 'pc', tk: 'mob', ty: 0, skl: 0 }, ...patch });
const critical = (patch = {}) => hit({ facts: { s: 1, t: 2, sk: 'pc', tk: 'mob', ty: 10, skl: 0 }, ...patch });

// The public view over a counting WebGL2 / 2D / <img> host. Files decode only when the test settles them.
function scene({ webgl = true, flags = { log: false, eye: true }, anchor = () => ({ x: 100, y: 200 }), track = null, dpr = 1 } = {}) {
  const host = numberHost({ webgl }), eye = host.element('div'), log = host.element('div'), frames = [], state = { flags, anchor, time: 1000, projected: [], tracked: [], layer: eye };
  host.document.defaultView.devicePixelRatio = dpr;
  const view = createDamageFxView({ document: host.document, now: () => state.time, requestFrame: callback => frames.push(callback),
    logLayer: () => log, eyeLayer: () => state.layer, layers: () => state.flags, observeResize: host.observeResize,
    project: (entity, position) => { state.projected.push([entity, position]); return state.anchor(entity, position); },
    track: track && (target => { state.tracked.push(target); return track(target); }) });
  return { host, gpu: host.gpu, view, eye, log, frames, state, numbers: () => eyeNumberNodes(view, host.gpu),
    open() { view.prepareEye(); host.settle(); }, // an open eye whose files have all decoded
    at(t) { state.time = t; for (const callback of frames.splice(0)) callback(t); } };
}
const WORK = ['createTexture', 'deleteTexture', 'texImage2D', 'createProgram', 'createShader', 'compileShader', 'linkProgram', 'createBuffer', 'bufferData', 'createVertexArray'];
const workOf = s => Object.fromEntries(WORK.map(name => [name, s.gpu.count(name)]));
const hostWork = s => ({ canvasResizes: s.host.resizes.length, images: s.host.images.length, measures: s.host.measures.length, children: s.eye.children.length });

// ---- life cycle: Damage.init / add / render / expiry / free -------------------------------------------------------------------------
test('Q3 an opening eye prepares once: the program and the 13 files Damage.init loads, and its msg frames become textures as they decode (Damage.js:114-260)', () => {
  const s = scene();
  assert.deepEqual([s.host.images.length, s.gpu.resources.Program.created, s.gpu.uploads()], [0, 0, 0], 'a view that never saw an open eye made nothing');
  s.view.prepareEye();
  assert.equal(s.gpu.resources.Program.created, 1);
  assert.deepEqual(s.host.requested().sort(), ['bluemsg-3.png', 'msg-0.png', 'msg-3.png', ...Array.from({ length: 10 }, (_, n) => `number-${n}.png`)].sort());
  assert.ok(s.host.images.every(image => image.src.startsWith('/ro/client/damage/')));
  assert.equal(s.gpu.uploads(), 0, 'nothing decoded yet');
  s.host.settle();
  assert.equal(s.gpu.uploads(), 3, 'msg.spr #0, #3 and bluemsg.spr #3, each once (Damage.js:209-215,242-248)');
  // Damage.js:199-207: each frame in the middle of its own power-of-two canvas (49x16 -> 64x16 at 7.5,0; 70x60 -> 128x64 at 29,2).
  assert.deepEqual([...s.gpu.frozen.values()].map(canvas => [canvas.width, canvas.height, ...canvas.draws.map(d => [d.file, d.x, d.y])]).sort(),
    [[128, 64, ['bluemsg-3.png', 29, 2]], [128, 64, ['msg-3.png', 29, 2]], [64, 16, ['msg-0.png', 7.5, 0]]].sort());
  s.view.prepareEye(); s.view.prepareEye();
  assert.deepEqual([s.host.images.length, s.gpu.resources.Program.created, s.gpu.uploads()], [13, 1, 3], 'preparing again asks for nothing');
  assert.equal(s.view.size(), 0); assert.equal(s.frames.length, 0, 'and preparing schedules no frame');
});

test('Q3 a number is built once when it spawns, and a frame only draws it: 0 uploads, 0 GL objects, 0 canvas, DOM or text work per frame (Damage.js:465-479,543-676)', () => {
  const s = scene(); s.open();
  const prepared = s.gpu.uploads();
  s.view.onCue(critical());
  assert.equal(s.gpu.uploads() - prepared, 1, 'the cue uploads exactly one texture: the digits (the backdrop is the shared msg frame)');
  // Damage.js:436-463: 1,2,3 = 6+8+10 px wide + 2 px after each = 30 x 13 -> a 32 x 16 canvas, started at (32-30)>>1, (16-13)>>1, digits bottom... centred by >> 1.
  const [canvas] = [...s.gpu.frozen.values()].slice(-1);
  assert.deepEqual([canvas.width, canvas.height, canvas.draws.map(d => [d.file, d.x, d.y])], [32, 16, [['number-1.png', 1, 2], ['number-2.png', 9, 2], ['number-3.png', 19, 1]]]);
  assert.equal(s.gpu.draws.length, 0, 'spawning draws nothing: the frame loop does (Damage.js:494 only pushes)');
  assert.equal(s.frames.length, 1);
  s.at(1000);
  // odin-fx-gl.mjs draw(): a triangle strip, top-left / top-right / bottom-left / bottom-right, the whole texture, normal alpha blending.
  for (const paint of s.gpu.frame()) {
    assert.deepEqual(paint.uv, [0, 0, 1, 0, 0, 1, 1, 1]);
    assert.deepEqual(paint.corners.map(Math.fround), [paint.left, paint.top, paint.right, paint.top, paint.left, paint.bottom, paint.right, paint.bottom].map(Math.fround));
    assert.deepEqual(paint.blend, [s.gpu.gl.SRC_ALPHA, s.gpu.gl.ONE_MINUS_SRC_ALPHA, s.gpu.gl.ONE, s.gpu.gl.ONE_MINUS_SRC_ALPHA]);
  }
  const work = workOf(s), around = hostWork(s);
  for (let frame = 0; frame < 90; frame++) {
    const draws = s.gpu.count('drawArrays'), clears = s.gpu.count('clear');
    s.at(1000 + frame * 16);
    assert.equal(s.gpu.count('drawArrays') - draws, 2, `frame ${frame}: the backdrop and the number, one draw each`);
    assert.equal(s.gpu.count('clear') - clears, 1, `frame ${frame}: one clear`);
  }
  assert.deepEqual(workOf(s), work, 'ninety frames created, uploaded and deleted nothing');
  assert.deepEqual(hostWork(s), around, 'and resized no canvas, asked for no file, measured no text, added no element');
  s.at(2501);
  assert.equal(s.gpu.resources.Texture.deleted, 1, 'past its 1500 ms the number\'s own texture is deleted (Damage.js:553-557)');
  assert.equal(s.gpu.liveTextures(), 3, 'the three msg frames stay for the next number');
  assert.deepEqual([s.view.size(), s.frames.length], [0, 0], 'and no frame is left running');
  assert.equal(s.gpu.frame().length, 0, 'the last frame left the layer empty');
});

test('Q3 the composing canvas takes each texture\'s own power-of-two size, whichever of its sides changed; the tallest digit decides the height (Damage.js:436-451)', () => {
  const s = scene(); s.open();
  s.view.onCue(hit({ eventId: 'a', damage: 123 })); s.view.onCue(hit({ eventId: 'b', damage: 1234567890 })); s.view.onCue({ kind: 'lucky', t: 1000, entity: 2 });
  s.view.onCue(hit({ eventId: 'c', damage: 0, entity: 1 })); s.view.onCue(hit({ eventId: 'd', damage: 7 }));
  s.at(1000);
  // 123: 30 x 13 -> 32 x 16. 1234567890: 6+8+10*7+8 + 2*10 = 112 x 13 -> 128 x 16 (only the width changed). LUCKY at 26 px: 80 x 26 -> 128 x 32
  // (only the height changed). The MISS is the shared 64 x 16 msg frame. 7: 12 x 13 -> 16 x 16.
  assert.deepEqual(s.gpu.frame().map(paint => [paint.canvas.width, paint.canvas.height]), [[32, 16], [128, 16], [128, 32], [64, 16], [16, 16]]);
  assert.deepEqual(s.gpu.frame()[1].canvas.draws.map(d => d.x), [8, 16, 26, 38, 50, 62, 74, 86, 98, 110], 'ten digits, each after the previous one and its padding');
  const [lucky] = s.gpu.frame()[2].canvas.draws;
  assert.deepEqual([lucky.text, lucky.x, lucky.y, lucky.textAlign, lucky.textBaseline, lucky.shadowOffsetY, lucky.shadowBlur], ['LUCKY', 64, 16, 'center', 'middle', 1, 1], 'text sits in the middle of its canvas');
  // A digit sheet whose frames are not all one height: 3 is 10 x 13, this 1 is 6 x 8. The row is 13 high, the short digit centred in it.
  const odd = scene(); odd.view.prepareEye(); odd.host.settle({ sizes: { 'number-1.png': [6, 8] } });
  odd.view.onCue(hit({ damage: 31 })); odd.view.onCue(hit({ eventId: 'b', damage: 13 })); odd.at(1000);
  assert.deepEqual(odd.gpu.frame().map(paint => [paint.canvas.width, paint.canvas.height, paint.canvas.draws.map(d => [d.file, d.x, d.y])]),
    [[32, 16, [['number-3.png', 6, 1], ['number-1.png', 18, 3]]], [32, 16, [['number-1.png', 6, 3], ['number-3.png', 14, 1]]]]);
});

test('Q3 more than 36 numbers at once: 100 live numbers are all drawn, each uploaded once, and a frame is 100 draws (Legacy has no cap)', () => {
  const s = scene(); s.open();
  const prepared = s.gpu.uploads();
  for (let n = 0; n < 100; n++) s.view.onCue(hit({ eventId: `n:${n}`, damage: 100 + n, entity: 2 + n % 7 }));
  assert.equal(s.view.size(), 100);
  assert.equal(s.gpu.uploads() - prepared, 100, 'one texture each, at spawn');
  assert.equal(s.host.canvases.length, 2, 'the GL canvas and one canvas every texture is composed on (Damage.js:32)');
  assert.equal(s.host.resizes.filter(([canvas]) => canvas !== s.host.glCanvas).length, 6 + 2, 'it is resized when a size changes (three msg frames, then 32 x 16 once) and wiped otherwise');
  assert.equal(s.frames.length, 1, 'one frame loop for all of them');
  for (const t of [1000, 1016, 1400]) {
    const work = workOf(s);
    s.at(t);
    const paints = s.gpu.frame();
    assert.equal(paints.length, 100, `at ${t}: every number is drawn`);
    assert.deepEqual(workOf(s), work, `at ${t}: nothing but draws`);
    assert.deepEqual(paints.map(p => p.files.map(file => file[7]).join('')), Array.from({ length: 100 }, (_, n) => String(100 + n)), 'in spawn order (Damage.js:544 walks its list)');
  }
  s.at(2501);
  assert.equal(s.view.size(), 0); assert.equal(s.gpu.liveTextures(), 3, 'all 100 textures were deleted when they expired');
  // The LOG panel (eye closed, not in Legacy) keeps its own budget.
  const closed = scene({ flags: { log: true, eye: false } });
  for (let n = 0; n < 100; n++) closed.view.onCue(hit({ eventId: `n:${n}` }));
  assert.deepEqual([closed.view.size(), closed.log.children.length, closed.gpu.calls.length], [36, 36, 0], 'closed eye: 36 DOM numbers, no GL at all');
});

// ---- position: on the entity, never clamped ---------------------------------------------------------------------------------------
// Hand-computed from Damage.js:588-615 at 35 px per cell (SpriteRenderer.js:98) through the 230 deg camera (Camera.js:122,275,539):
// screen y = -(z * .642788 + y * .766044) * 35. p = 0, 1/3, 2/3 of 1500 ms.
const ARC = [[1000, 0, -44.9951, 4, 1], [1500, 46.6667, -121.734, 8 / 3, 2 / 3], [2000, 93.3333, 26.4985, 4 / 3, 1 / 3]];
test('Q3 a number at the window edge is not clamped: it stays on its entity at the RBL size, part of it outside (Damage.js:581-615, SpriteRenderer.js:98)', () => {
  for (const [name, anchor] of [['right edge', { x: 398, y: 150 }], ['left edge', { x: 2, y: 150 }], ['top edge', { x: 200, y: 3 }], ['bottom edge', { x: 200, y: 297 }], ['outside', { x: 460, y: -40 }]]) {
    const s = scene({ anchor: () => anchor }); s.open();
    s.view.onCue(hit());
    let crossed = false; // the 32 x 16 texture at size 4 is 128 x 64 px around the anchor, in a 400 x 300 layer
    for (const [t, dx, dy, size, alpha] of ARC) {
      s.at(t);
      const [paint] = s.gpu.frame();
      near(paint.x, anchor.x + dx, `${name} x at ${t}`, .01); near(paint.y, anchor.y + dy, `${name} y at ${t}`, .01);
      near(paint.w, 32 * size, `${name} width at ${t}`); near(paint.h, 16 * size, `${name} height at ${t}`);
      near(paint.alpha, alpha, `${name} alpha at ${t}`, 1e-12);
      crossed ||= paint.left < 0 || paint.right > 400 || paint.top < 0 || paint.bottom > 300;
    }
    assert.ok(crossed, `${name}: the quad crosses the window's edge`);
    // The same cue with the eye closed is the LOG panel's own number: that one is kept inside its panel (not Legacy; C14 keeps it).
    const closed = scene({ flags: { log: true, eye: false } });
    closed.log.clientWidth = 400; closed.log.clientHeight = 300;
    closed.view.onCue(hit()); closed.at(1000);
    const node = closed.log.children[0], left = parseFloat(node.style.left), top = parseFloat(node.style.top);
    assert.ok(left >= 5 && left <= 395 && top >= 5 && top <= 295, `${name}: the LOG number stays in the panel (${left},${top})`);
  }
});

test('Q3 the anchor is the entity itself for the number\'s whole life: it follows a moving entity and keeps the last place of one that left (Damage.js:346,581-615)', () => {
  let where = { x: 100, y: 200, held: { id: 'hold' } };
  const s = scene({ anchor: entity => entity === 2 ? where : entity?.id === 'hold' ? { x: 300, y: 50 } : null }); s.open();
  s.view.onCue(hit());
  assert.deepEqual(s.state.projected, [[2, [0, 0, 0]]], 'the place is recorded when the cue arrives, before any frame');
  s.at(1000); near(s.gpu.frame()[0].x, 100, 'on the entity');
  where = { x: 180, y: 90, held: { id: 'hold' } };
  s.at(1000); near(s.gpu.frame()[0].x, 180, 'the entity walked: so did the number'); near(s.gpu.frame()[0].y, 90 - 44.9951, 'y', .01);
  assert.equal(s.view.eyeStats().numbers[0].shown, true);
  where = null; // the entity left the eye's table: the number goes on from the position the eye kept for it
  s.at(1000); near(s.gpu.frame()[0].x, 300, 'kept position'); near(s.gpu.frame()[0].y, 50 - 44.9951, 'kept y', .01);
  assert.equal(s.view.size(), 1, 'not cut short');
  // A number that was drawn and then has no place at all (the eye answers null for its entity and for its kept position) is not drawn that frame.
  const gone = scene({ anchor: () => gone.place }); gone.place = { x: 10, y: 10 }; gone.open();
  gone.view.onCue(hit()); gone.at(1000);
  assert.equal(gone.view.eyeStats().numbers[0].shown, true);
  gone.place = null; gone.at(1016);
  assert.deepEqual([gone.view.eyeStats().numbers[0].shown, gone.gpu.frame().length, gone.view.size()], [false, 0, 1]);
  // An entity that never projected has no place: the number is counted and timed, never drawn, and no place is invented.
  const never = scene({ anchor: () => null }); never.open();
  never.view.onCue(hit()); never.at(1000);
  assert.deepEqual(never.state.projected.map(([entity]) => entity), [2, 2], 'without a held entity, projection is never called with a missing anchor');
  assert.deepEqual([never.view.size(), never.gpu.frame().length, never.numbers()[0].style.visibility], [1, 0, 'hidden']);
  never.at(2501); assert.equal(never.view.size(), 0, 'and still ends on time');
});

// ---- every kind of number, from the real timeline through the real eye -----------------------------------------------------------------
// The eye fixture: self is PC 10, the monster is 20. Expected look by hand from Damage.js (colour :343-420, backdrop :375-415,
// MISS frame :424-430, delay :344,368, motion :566-649) and its call sites in Engine/MapEngine/Entity.js (header of this file).
const digits = text => [...String(text)].map(digit => `number-${digit}.png`);
const BACKDROP = { yellow: 'msg-3.png', blue: 'bluemsg-3.png' };
async function strike(h, facts) { h.attack(facts); h.step(1); await settled(); h.step(1); }
const lookOf = node => ({ text: node.dataset.damageText, files: node.files, rgb: node.paint.rgb, behind: node.backdrop?.files[0] ?? null, entity: node.dataset.damageEntity });
for (const [name, facts, expected] of [
  ['basic attack', { ty: 0, dmg: 120 }, [{ text: '120', files: digits(120), rgb: WHITE, behind: null, entity: '20' }]],
  ['critical', { ty: 10, dmg: 120 }, [{ text: '120', files: digits(120), rgb: YELLOW, behind: BACKDROP.yellow, entity: '20' }]],
  ['MISS by the player, drawn on the player', { ty: 0, dmg: 0 }, [{ text: 'MISS', files: ['msg-0.png'], rgb: RED, behind: null, entity: '10' }]],
  ['hit on the player', { s: 20, t: 10, sk: 'mob', tk: 'pc', sc: 1002, tc: 0, ty: 0, dmg: 77 }, [{ text: '77', files: digits(77), rgb: RED, behind: null, entity: '10' }]],
  ['MISS by a monster, drawn on the monster', { s: 20, t: 10, sk: 'mob', tk: 'pc', sc: 1002, tc: 0, ty: 0, dmg: 0 }, [{ text: 'MISS', files: ['msg-0.png'], rgb: WHITE, behind: null, entity: '20' }]],
  // Entity.js:737-741 passes TYPE.CRIT with 0 damage; Damage.js:338,369-387,424-430: yellow msg.spr #0 over the critical backdrop.
  ['0-damage critical by a monster', { s: 20, t: 10, sk: 'mob', tk: 'pc', sc: 1002, tc: 0, ty: 10, dmg: 0 }, [{ text: 'MISS', files: ['msg-0.png'], rgb: YELLOW, behind: BACKDROP.yellow, entity: '20' }]],
  // Damage.js:339-341,358-362: on a PC the ENEMY branch wins the else-if chain: red, no backdrop.
  ['0-damage critical by the player', { ty: 10, dmg: 0 }, [{ text: 'MISS', files: ['msg-0.png'], rgb: RED, behind: null, entity: '10' }]],
  ['skill hit', { skl: 5, lv: 1, ty: 6, dmg: 120 }, [{ text: '120', files: digits(120), rgb: WHITE, behind: null, entity: '20' }]],
  ['blue skill hit (SkillBlueCombo)', { skl: 413, lv: 1, ty: 6, dmg: 120 }, [{ text: '120', files: digits(120), rgb: WHITE, behind: BACKDROP.blue, entity: '20' }]],
  // Entity.js:1673 `if (pkt.damage && ...)`: a skill that deals 0 calls Damage.add never. No MISS.
  ['skill that deals 0: no number at all', { skl: 5, lv: 1, ty: 6, dmg: 0 }, []],
  ['Lucky is text on the target until its frame is wired', { ty: 11, dmg: 0 }, [{ text: 'LUCKY', files: [], rgb: WHITE, behind: null, entity: '20' }]],
]) {
  test(`Q3 real timeline -> real eye -> GL: ${name}`, async t => {
    const h = mountFx(); t.after(() => h.cleanup());
    await strike(h, facts);
    const nodes = h.eyeNumbers();
    assert.deepEqual(nodes.map(lookOf), expected);
    assert.ok(nodes.every(node => node.style.visibility === ''), 'drawn');
    assert.equal(h.log.children.filter(node => node.dataset?.damageText).length, 0, 'the eye is open: no DOM number in the LOG');
    assert.deepEqual(Array.from(h.eye.damageLayer().children, node => node.tagName), expected.length ? ['canvas'] : [], 'and none in the eye layer: only its GL canvas');
    if (name.startsWith('Lucky')) assert.deepEqual([nodes[0].text, nodes[0].paint.canvas.draws[0].font], ['LUCKY', '800 26px Tahoma, Arial, sans-serif']);
  });
}
test('Q3 real timeline -> real eye -> GL: a multi-hit shows each hit and its running total; the totals replace each other and the final one lasts 3000 ms (Entity.js:764-797, Damage.js:363-368,566-579)', async t => {
  const h = mountFx(); t.after(() => h.cleanup());
  h.attack({ ty: 8, div: 2, dmg: 120 });
  const seen = [];
  for (let ms = 0; ms < 3400; ms += 4) {
    h.step(4); await settled();
    for (const node of h.eyeNumbers()) {
      const key = `${node.dataset.damageKind}:${node.dataset.damageText}`;
      if (node.style.visibility === '' && !seen.some(entry => entry.key === key)) seen.push({ key, from: h.now(), rgb: node.paint.rgb, behind: node.backdrop });
      const entry = seen.find(e => e.key === key);
      if (entry && node.style.visibility === '') entry.to = h.now();
    }
  }
  assert.deepEqual(seen.map(e => [e.key, e.rgb, e.behind]), [['segment:60', WHITE, null], ['combo:60', YELLOW, null], ['total:120', YELLOW, null]]);
  const [first, running, total] = seen;
  assert.ok(running.to - running.from < 500, `the running total is cut when the final one arrives (${running.to - running.from} ms)`);
  assert.ok(total.to - total.from > 2900 && total.to - total.from <= 3000, `the final total lasts its 3000 ms (${total.to - total.from})`);
  assert.ok(first.to - first.from > 1500 && first.to - first.from <= 1700, `the two hits are 200 ms apart and each lasts 1500 ms (${first.to - first.from})`);
  assert.equal(h.eyeNumbers().length, 0); assert.equal(h.numberGpu.liveTextures(), 3, 'every number\'s texture was deleted');
});

// ---- the eye's own rule: closed means no frame work and nothing on the GPU ---------------------------------------------------------------
const liveHandles = h => h.numberGpu.live.size;
test('Q3 the open eye prepares the numbers before any cue, and the first number then makes one texture and no GL state', async t => {
  const h = mountFx(); t.after(() => h.cleanup());
  assert.deepEqual([h.numberGpu.resources.Program.created, h.numberGpu.uploads(), h.numberHost.images.length], [1, 3, 13], 'made when the eye opened');
  assert.equal(h.numeric.size(), 0);
  const before = Object.fromEntries(['createProgram', 'createShader', 'compileShader', 'linkProgram', 'createBuffer', 'createVertexArray'].map(name => [name, h.numberGpu.count(name)]));
  await strike(h, { ty: 10 });
  assert.deepEqual(Object.fromEntries(Object.keys(before).map(name => [name, h.numberGpu.count(name)])), before, 'the cue compiled and linked nothing');
  assert.equal(h.numberGpu.uploads(), 4, 'one upload: the number');
  assert.deepEqual([h.numberHost.glCanvas.width, h.numberHost.glCanvas.height], [390, 410], 'the canvas is the eye\'s number layer, at this page\'s pixel ratio (none given: 1)');
  assert.equal(h.numberHost.images.length, 13, 'and asked for no file');
});
test('Q3 closing the eye releases every number texture and the program at once, before the 0.9 s closing animation, and no frame work follows', async t => {
  const h = mountFx(); t.after(() => h.cleanup());
  await strike(h, { ty: 10 }); await strike(h, { ty: 0 });
  assert.equal(h.numeric.size(), 2); assert.ok(liveHandles(h) > 0);
  h.eye.close();
  assert.equal(h.eye.state().phase, 'closing', 'the closing animation has only begun');
  assert.equal(liveHandles(h), 0, 'no texture, program, buffer or vertex array of the numbers is left');
  for (const kind of ['Texture', 'Program', 'Buffer', 'VertexArray', 'Shader']) assert.equal(h.numberGpu.resources[kind].deleted, h.numberGpu.resources[kind].created, kind);
  assert.deepEqual([h.numeric.size(), h.numberHost.glCanvas.width, h.numberHost.glCanvas.height], [0, 1, 1], 'no number, and the drawing buffer is given back');
  assert.equal(h.numeric.eyeStats().prepared, false);
  const calls = h.numberGpu.calls.length, images = h.numberHost.images.length;
  for (let n = 0; n < 80; n++) h.step(16); // past the 900 ms
  assert.equal(h.eye.state().phase, 'closed'); assert.equal(h.frames.size, 0, 'no animation frame is scheduled by the eye or the numbers');
  for (let n = 0; n < 20; n++) h.step(16);
  assert.deepEqual([h.numberGpu.calls.length, h.numberHost.images.length, h.frames.size], [calls, images, 0], 'a closed eye: not one GL call, no file, no frame');
  // A cue that arrives while closed belongs to the LOG panel: still nothing for the eye's scene.
  h.numeric.onCue(hit({ entity: 20 }));
  assert.deepEqual([h.numberGpu.calls.length, liveHandles(h)], [calls, 0]);
});
test('Q3 reopening does not leak: every open/close cycle ends with zero live GL handles and asks for its 13 files once', async t => {
  const h = mountFx(); t.after(() => h.cleanup());
  for (let cycle = 1; cycle <= 4; cycle++) {
    assert.equal(h.numberHost.images.length, 13 * cycle, `cycle ${cycle}: one request per file per open eye`);
    await strike(h, { ty: 10 }); await strike(h, { ty: 0 }); await strike(h, { ty: 0, dmg: 0 });
    assert.equal(h.numeric.size(), 3);
    assert.equal(h.numberGpu.liveTextures(), 3 + 2, `cycle ${cycle}: three msg frames and the two digit textures`);
    h.eye.close();
    assert.equal(liveHandles(h), 0, `cycle ${cycle}: closed with nothing left`);
    for (let n = 0; n < 70; n++) h.step(16);
    assert.equal(h.frames.size, 0);
    h.eye.open(false); h.step(1);
    assert.equal(h.numeric.size(), 0, 'the old numbers do not come back');
    assert.equal(h.numberGpu.resources.Program.created, cycle + 1, 'prepared again by the opening');
    assert.equal(h.numberGpu.liveTextures(), 3, 'and its three msg frames are textures again');
  }
  await strike(h, { ty: 0, dmg: 0 });
  assert.deepEqual(h.eyeNumbers().map(node => node.files), [['msg-0.png']], 'a MISS after reopening is the msg frame again, not its text stand-in');
  assert.equal(h.numberGpu.resources.Texture.created - h.numberGpu.resources.Texture.deleted, 3, 'only the open eye\'s three msg frames are live');
});
test('Q3 a hidden tab and a destroyed eye release the numbers too; coming back prepares again', async t => {
  const h = mountFx(); t.after(() => h.cleanup());
  await strike(h, { ty: 10 });
  h.document.visibilityState = 'hidden'; h.listeners.get('visibilitychange')();
  assert.deepEqual([liveHandles(h), h.numeric.size()], [0, 0], 'hidden: released at once');
  const calls = h.numberGpu.calls.length;
  h.step(16); // the one frame the view had already asked for finds nothing and asks for no other
  assert.deepEqual([h.frames.size, h.numberGpu.calls.length - calls], [0, 0], 'no frame is left and that last one made no GL call');
  h.document.visibilityState = 'visible'; h.listeners.get('visibilitychange')(); h.step(1);
  assert.equal(h.numeric.eyeStats().prepared, true); assert.equal(h.numberGpu.liveTextures(), 3);
  await strike(h, { ty: 0 });
  assert.equal(h.eyeNumbers().filter(node => node.style.visibility === '').length, 1, 'numbers draw again');
  h.eye.destroy();
  assert.deepEqual([liveHandles(h), h.numeric.size()], [0, 0], 'destroyed: released');
});
test('Q3 a new map frees the numbers (Damage.free) and keeps what the open eye prepared (MapRenderer.js:239, Damage.js:502-510)', () => {
  const s = scene(); s.open();
  s.view.onCue(critical()); s.view.onCue(hit({ eventId: 'b' })); s.view.onCue(hit({ eventId: 'c', damage: 0 }));
  assert.equal(s.gpu.liveTextures(), 3 + 2);
  const programs = s.gpu.resources.Program.deleted;
  s.view.clear();
  assert.deepEqual([s.view.size(), s.gpu.liveTextures(), s.gpu.resources.Program.deleted - programs, s.view.eyeStats().prepared], [0, 3, 0, true],
    'the two digit textures are deleted (isDisposable); the msg frames and the program stay');
  assert.equal(s.host.observers.size, 0, 'the layer is no longer watched');
  s.view.onCue(hit({ eventId: 'd' })); s.at(1000);
  assert.equal(s.gpu.frame().length, 1, 'the next number draws at once');
  assert.equal(s.host.images.length, 13, 'without asking for a file again');
  s.view.releaseEye();
  assert.deepEqual([s.gpu.live.size, s.view.size(), s.view.eyeStats().prepared], [0, 0, false]);
  s.view.releaseEye(); s.view.clear();
  assert.equal(s.gpu.resources.Program.deleted, 1, 'releasing twice deletes nothing twice');
});
test('Q3 a frame with no number left wipes the layer once and then touches GL no more; files that answer after the eye closed are ignored', () => {
  const s = scene(); s.open();
  s.view.onCue(hit()); s.at(1000);
  assert.equal(s.gpu.frame().length, 1);
  s.view.clear(); // Damage.free leaves the last frame on the canvas: the frame already asked for clears it
  const clears = s.gpu.count('clear');
  s.at(1016);
  assert.deepEqual([s.gpu.count('clear') - clears, s.gpu.frame().length, s.frames.length], [1, 0, 0], 'one clear, nothing drawn, no frame left');
  // An open eye whose layer is not laid out (damageLayer() null) takes no number; with both flags on, the LOG's frames find an empty scene.
  s.state.flags = { log: true, eye: true }; s.state.layer = null;
  s.view.onCue(hit({ eventId: 'log' }));
  assert.deepEqual([s.view.size(), s.log.children.length], [1, 1], 'only the LOG number exists');
  const calls = s.gpu.calls.length;
  for (let n = 0; n < 10; n++) s.at(1100 + n * 16);
  assert.equal(s.gpu.calls.length, calls, 'an empty scene makes no GL call on a frame');

  // What one open eye decoded is not the next one's: a file that fails the second time is text again, not the first session's dead texture.
  const again = scene(); again.open();
  again.view.onCue(hit({ damage: 0, entity: 1 })); again.at(1000);
  assert.deepEqual(again.gpu.frame().map(paint => paint.files), [['msg-0.png']]);
  again.view.releaseEye(); again.view.prepareEye(); again.host.settle({ failing: ['msg-0.png'] });
  again.view.onCue(hit({ damage: 0, entity: 1, eventId: 'second' })); again.at(1016);
  assert.deepEqual(again.gpu.frame().map(paint => [paint.text, paint.files, again.gpu.live.has(paint.texture)]), [['MISS', [], true]]);

  const late = scene();
  late.view.prepareEye(); // 13 requests out
  late.view.onCue(hit());
  late.view.releaseEye(); // the eye closed before a single file answered
  const made = late.gpu.calls.length;
  assert.equal(late.host.settle(), 0, 'no request is still listened to');
  for (const image of late.host.images) { image.naturalWidth = 8; image.naturalHeight = 11; assert.equal(image.onload, null); assert.equal(image.onerror, null); }
  assert.deepEqual([late.gpu.calls.length - made, late.gpu.live.size, late.view.size()], [0, 0, 0], 'nothing is uploaded for a closed eye');
});
test('Q3 a view whose host never announces the eye: the first number prepares, and the frame that finds the eye closed releases everything', () => {
  const s = scene();
  s.view.onCue(hit());
  assert.deepEqual([s.gpu.resources.Program.created, s.host.images.length], [1, 13], 'prepared by the first number');
  assert.equal(s.gpu.uploads(), 0, 'its files are still loading: nothing is composed yet');
  s.host.settle();
  assert.equal(s.gpu.uploads(), 4);
  s.at(1000); assert.equal(s.gpu.frame().length, 1);
  s.state.flags = { log: false, eye: false };
  const draws = s.gpu.draws.length;
  s.at(1016);
  assert.deepEqual([s.gpu.live.size, s.view.size(), s.frames.length, s.gpu.draws.length - draws], [0, 0, 0, 0], 'eye closed: released on that frame, nothing drawn, no frame left');
  // A closed eye's LOG frames do no work in the scene: not even a canvas resize.
  s.state.flags = { log: true, eye: false };
  s.view.onCue(hit({ eventId: 'log' }));
  const calls = s.gpu.calls.length, resizes = s.host.resizes.length;
  for (let n = 0; n < 10; n++) s.at(1100 + n * 16);
  assert.deepEqual([s.gpu.calls.length, s.host.resizes.length], [calls, resizes]);
});

// ---- files that are late or missing -------------------------------------------------------------------------------------------------
test('Q3 a number that arrives before its files waits and is built once when they settle, in the load callback and not on a frame', () => {
  const s = scene();
  s.view.prepareEye(); // opened, nothing decoded yet
  s.view.onCue(critical()); s.view.onCue(hit({ eventId: 'plain', damage: 31 })); s.view.onCue(hit({ eventId: 'miss', damage: 0, entity: 1 }));
  for (const t of [1000, 1016, 1032]) { s.at(t); assert.equal(s.gpu.frame().length, 0, 'not drawn while its frames are loading'); }
  assert.deepEqual([s.gpu.uploads(), s.view.size(), s.numbers().map(node => node.style.visibility)], [0, 3, ['hidden', 'hidden', 'hidden']]);
  // The files answer one by one, in the order they were asked for: digits 0-9, then msg-0, msg-3, bluemsg-3.
  s.host.settle();
  assert.equal(s.gpu.uploads(), 3 + 2, 'the load callbacks built the three msg frames, the critical\'s digits and the plain number\'s digits; each once, whatever loaded after it');
  assert.equal(s.host.images.length, 13, 'waiting asked for no file twice');
  const work = workOf(s);
  s.at(1048);
  // The critical waited for its backdrop, the MISS for msg.spr #0 (neither fell back to text); the plain number needed only its digits.
  assert.deepEqual(s.gpu.frame().map(p => p.files), [['msg-3.png'], digits(123), digits(31), ['msg-0.png']]);
  assert.deepEqual(workOf(s), work, 'the frame itself still only draws');
  s.at(1064); assert.deepEqual(workOf(s), work, 'and it is not built twice');
});
// Every outcome a build can reach x every kind of number: what is drawn is always decided, finite, and from the right source.
const OUTCOMES = [
  ['everything decoded', []],
  ['one digit failed', ['number-3.png']],
  ['msg-0 failed', ['msg-0.png']],
  ['both backdrops failed', ['msg-3.png', 'bluemsg-3.png']],
  ['everything failed', ['msg-0.png', 'msg-3.png', 'bluemsg-3.png', ...Array.from({ length: 10 }, (_, n) => `number-${n}.png`)]],
];
const KINDS = [
  ['plain', hit({ damage: 31 }), { sprite: null, behind: null, text: '31', size: 13 }],
  ['critical', critical({ damage: 31 }), { sprite: null, behind: 'msg-3.png', text: '31', size: 13 }],
  ['MISS', hit({ damage: 0, entity: 1 }), { sprite: 'msg-0.png', behind: null, text: 'MISS', size: 26 }],
  ['0-damage critical', critical({ damage: 0, entity: 9, facts: { s: 9, t: 2, sk: 'mob', tk: 'pc', ty: 10, skl: 0 } }), { sprite: 'msg-0.png', behind: 'msg-3.png', text: 'MISS', size: 13 }],
  ['blue title', { kind: 'combo', t: 1000, entity: 2, damage: 31, blue: true, final: true }, { sprite: null, behind: 'bluemsg-3.png', text: '31', size: 13 }],
  ['yellow total', { kind: 'combo', t: 1000, entity: 2, damage: 31, final: true }, { sprite: null, behind: null, text: '31', size: 13 }],
  ['heal', { kind: 'heal', t: 1000, entity: 2, damage: 31 }, { sprite: null, behind: null, text: '31', size: 13 }],
  ['Lucky', { kind: 'lucky', t: 1000, entity: 2 }, { sprite: null, behind: null, text: 'LUCKY', size: 26, always: 'text' }],
  ['a text that is not all digits', hit({ damage: 1.5 }), { sprite: null, behind: null, text: '1.5', size: 13, always: 'text' }],
];
test('Q3 every build outcome leaves a decided number: original frames when they decoded, text at the frame\'s height when one failed, no backdrop without its file', () => {
  for (const [kindName, cue, kind] of KINDS) for (const [outcome, failing] of OUTCOMES) {
    const label = `${kindName}, ${outcome}`, s = scene();
    s.view.prepareEye();
    assert.doesNotThrow(() => { s.view.onCue({ ...cue, eventId: label }); s.host.settle({ failing }); s.at(1075); }, label);
    const paints = s.gpu.frame(), number = paints.at(-1);
    // Text stands in when a file the number itself is drawn from failed; a missing backdrop only takes the backdrop away.
    const needed = kind.sprite ? [kind.sprite] : digits(kind.text), backdrop = kind.behind !== null && !failing.includes(kind.behind);
    const textual = kind.always === 'text' || needed.some(file => failing.includes(file));
    assert.equal(paints.length, backdrop ? 2 : 1, `${label}: ${paints.length} draws`);
    if (backdrop) assert.deepEqual(paints[0].files, [kind.behind], label);
    if (textual) {
      assert.deepEqual([number.text, number.files], [kind.text, []], `${label}: text, not a half-built row of digits`);
      assert.equal(number.canvas.draws[0].font, `800 ${kind.size}px Tahoma, Arial, sans-serif`, label);
      assert.deepEqual([number.canvas.draws[0].fillStyle, number.canvas.draws[0].shadowColor], ['#fff', '#000'], `${label}: white under the number's own colour, like a frame`);
    } else assert.deepEqual(number.files, kind.sprite ? [kind.sprite] : digits(kind.text), label);
    for (const paint of paints) for (const value of [paint.x, paint.y, paint.w, paint.h, paint.alpha]) assert.ok(Number.isFinite(value), `${label}: ${value}`);
    assert.equal(s.host.images.length, 13, `${label}: only the 13 files of an open eye are ever asked for`);
    // The text canvas: the fixed-pitch meter gives .6 of the font size per character; + 2 px, then powers of two (font size + 3 high).
    if (textual) assert.deepEqual([number.canvas.width, number.canvas.height], [2 ** Math.ceil(Math.log2(Math.ceil(kind.text.length * kind.size * .6) + 2)), kind.size === 26 ? 32 : 16], label);
    assert.ok(number.w > 0 && number.h > 0, `${label}: it has a size`);
  }
});

// ---- titles, time, resize, hosts without WebGL2 ---------------------------------------------------------------------------------------
test('Q3 a title replaces the previous title on the same entity only, and deletes its texture; a number that has not started is neither drawn nor removed (Damage.js:548,566-571)', () => {
  const s = scene(); s.open();
  const title = (entity, damage, final = false) => ({ kind: 'combo', entity, damage, final, t: 1000 });
  s.view.onCue(title(2, 50)); s.view.onCue(title(3, 40)); s.view.onCue(hit({ entity: 2, damage: 7 }));
  assert.deepEqual(s.numbers().map(node => node.dataset.damageText), ['50', '40', '7'], 'a plain number replaces no title');
  const deleted = s.gpu.resources.Texture.deleted;
  s.view.onCue(title(2, 101, true));
  assert.deepEqual(s.numbers().map(node => node.dataset.damageText), ['40', '7', '101'], 'entity 2\'s old title is gone, entity 3\'s title and the plain hit stay');
  assert.equal(s.gpu.resources.Texture.deleted - deleted, 1, 'with its texture');
  // Yellow and blue titles are the same title slot of an entity (Damage.js:566 COMBO || COMBO_B).
  s.view.onCue({ ...title(2, 202, true), blue: true });
  assert.deepEqual(s.numbers().map(node => node.dataset.damageText), ['40', '7', '202']);
  s.view.onCue(title(2, 303));
  assert.deepEqual(s.numbers().map(node => node.dataset.damageText), ['40', '7', '303']);
  s.view.clear();
  s.view.onCue(hit({ t: 1500, eventId: 'later' }));
  s.at(1000); s.at(1499);
  assert.deepEqual([s.view.size(), s.gpu.frame().length], [1, 0], 'before its own time: kept, not drawn');
  s.at(1500); assert.equal(s.gpu.frame().length, 1);
  s.at(3000); assert.equal(s.view.size(), 1, 'alive at its last moment');
  s.at(3001); assert.equal(s.view.size(), 0);
});
test('Q3 the layer is sized when its first number arrives and when it is resized, at the device pixel ratio clamped to [1, 2]; never on a frame', () => {
  for (const [dpr, factor] of [[1, 1], [1.5, 1.5], [3, 2], [.5, 1], [0, 1]]) {
    const s = scene({ dpr }); s.open();
    s.eye.clientWidth = 390; s.eye.clientHeight = 410;
    assert.deepEqual([s.host.glCanvas.width, s.host.glCanvas.height, s.eye.children.length, s.host.observers.size], [1, 1, 0, 0], 'an idle open eye holds no drawing buffer and watches nothing');
    s.view.onCue(hit());
    assert.deepEqual(s.eye.children, [s.host.glCanvas]);
    assert.deepEqual([s.host.glCanvas.style.cssText, s.host.glCanvas.attributes['aria-hidden']], ['position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none', 'true']);
    assert.deepEqual([s.host.glCanvas.width, s.host.glCanvas.height], [Math.round(390 * factor), Math.round(410 * factor)], `dpr ${dpr}`);
    s.view.onCue(hit({ eventId: 'second' }));
    assert.deepEqual([s.eye.children.length, s.eye.appends, s.host.observers.size], [1, 1, 1], 'one canvas, attached once, one resize watch');
    const resizes = s.host.resizes.length;
    s.at(1000); s.at(1016);
    assert.equal(s.host.resizes.length, resizes, 'frames do not touch the canvas size');
    // Scene units are the layer's CSS px: the viewport uniform follows the layer, not the backing store.
    assert.deepEqual(s.gpu.calls.filter(([name]) => name === 'uniform2f').at(-1)[1].slice(1), [390, 410]);
    s.host.resize(s.eye, 200, 120); s.at(1032);
    assert.deepEqual([s.host.glCanvas.width, s.host.glCanvas.height], [Math.round(200 * factor), Math.round(120 * factor)]);
    assert.deepEqual(s.gpu.calls.filter(([name]) => name === 'uniform2f').at(-1)[1].slice(1), [200, 120]);
    s.at(2501);
    assert.equal(s.host.observers.size, 0, 'the last number gone: the layer is no longer watched');
    s.view.onCue(hit({ eventId: 'later', t: 2600 })); s.view.onCue({ kind: 'combo', entity: 2, damage: 5, t: 2600 }); s.view.clear();
    s.view.onCue({ kind: 'combo', entity: 2, damage: 5, t: 2600 }); s.view.onCue({ kind: 'combo', entity: 2, damage: 6, t: 2600 });
    assert.deepEqual([s.eye.appends, s.host.observers.size, s.view.size()], [1, 1, 1], 'a later burst, and a lone title replaced by a title: still attached once and watched once');
    // A layer with no size yet keeps a 1 x 1 buffer (a canvas cannot be 0 wide).
    s.host.resize(s.eye, 0, 0);
    assert.deepEqual([s.host.glCanvas.width, s.host.glCanvas.height], [1, 1]);
  }
});
test('Q3 without an injected watcher the layer is watched with the page\'s ResizeObserver, and a page without one still draws', () => {
  const made = [];
  class Observer { constructor(callback) { this.callback = callback; this.watched = []; made.push(this); } observe(element) { this.watched.push(element); } disconnect() { this.watched = null; } }
  for (const [name, ResizeObserver] of [['with ResizeObserver', Observer], ['without', undefined]]) {
    const host = numberHost(), eye = host.element('div'), frames = [];
    host.document.defaultView.ResizeObserver = ResizeObserver;
    const view = createDamageFxView({ document: host.document, now: () => 1000, requestFrame: callback => frames.push(callback), eyeLayer: () => eye,
      layers: () => ({ log: false, eye: true }), project: () => ({ x: 10, y: 10 }) });
    view.prepareEye(); host.settle();
    view.onCue(hit());
    for (const callback of frames.splice(0)) callback(1000);
    assert.equal(host.gpu.frame().length, 1, name);
    if (!ResizeObserver) { assert.doesNotThrow(() => view.clear()); continue; }
    assert.deepEqual([made.length, made[0].watched], [1, [eye]], 'one observer, on the eye\'s number layer');
    eye.clientWidth = 123; eye.clientHeight = 45; made[0].callback([]);
    assert.deepEqual([host.glCanvas.width, host.glCanvas.height], [123, 45], 'its callback re-sizes the canvas');
    view.clear();
    assert.equal(made[0].watched, null, 'disconnected with the last number');
  }
});
test('Q3 without WebGL2 the eye\'s numbers are counted and timed but nothing is requested, composed or thrown; a lost context drops them and the next number prepares again', () => {
  const none = scene({ webgl: false });
  assert.doesNotThrow(() => { none.view.prepareEye(); none.view.onCue(critical()); none.view.onCue({ kind: 'lucky', t: 1000, entity: 2 }); none.at(1000); none.at(1016); });
  assert.deepEqual([none.view.size(), none.host.images.length, none.gpu.calls.length, none.host.measures.length, none.eye.children.length], [2, 0, 0, 0, 0]);
  assert.deepEqual(none.numbers().map(node => node.style.visibility), ['hidden', 'hidden']);
  none.at(2501); assert.deepEqual([none.view.size(), none.frames.length], [0, 0], 'they still end on time and stop the frame loop');
  assert.doesNotThrow(() => { none.view.clear(); none.view.releaseEye(); });
  // No GL module on the page at all (odin-fx-gl.mjs did not load).
  const host = numberHost(), layer = host.element('div'), bare = createDamageFxView({ document: host.document, now: () => 1000, requestFrame: () => {}, eyeLayer: () => layer,
    layers: () => ({ log: false, eye: true }), project: () => ({ x: 1, y: 1 }), glFactory: null, observeResize: host.observeResize });
  assert.doesNotThrow(() => { bare.prepareEye(); bare.onCue(hit()); bare.render(1000); bare.clear(); bare.releaseEye(); });
  assert.deepEqual([host.images.length, host.gpu.calls.length, layer.children.length, bare.eyeStats().gl], [0, 0, 0, null]);

  const s = scene(); s.open();
  s.view.onCue(critical()); s.at(1000);
  assert.equal(s.gpu.frame().length, 2);
  const deleted = s.gpu.resources.Texture.deleted;
  s.host.glCanvas.fire('webglcontextlost', { preventDefault() {} });
  assert.deepEqual([s.view.size(), s.view.eyeStats().prepared, s.gpu.resources.Texture.deleted - deleted, s.host.observers.size], [0, false, 0, 0], 'the numbers went with the context; a dead handle is not deleted');
  s.at(1016);
  s.host.glCanvas.fire('webglcontextrestored');
  s.view.onCue(hit({ eventId: 'after' }));
  assert.equal(s.host.images.length, 26, 'the next number prepares again: files are asked for anew');
  s.host.settle(); s.at(1032);
  assert.equal(s.gpu.frame().length, 1, 'and draws');
});

// ---- cue classification: the two G1 review items ---------------------------------------------------------------------------------------
const attack = facts => item(1, { eventType: 'ATTACK_ACT', source: facts.skl ? 'rathena.clif.skill_damage' : 'rathena.clif.damage',
  facts: { s: 2000001, t: 110000123, sk: 'pc', tk: 'mob', sc: 0, tc: 1002, amo: 500, dmo: 288, dmg: 60, dmg2: 0, div: 1, ty: 0, skl: 0, lv: 1, ...facts } });
const hitCues = facts => attackActCues(attack(facts), 1000).cues.filter(cue => cue.kind === 'hit');
test('Q3 (G1 review) a 0-damage critical keeps its type and takes the MISS frame; a plain miss stays a MISS; a skill that deals 0 makes no cue (Entity.js:716,737-741,754-755,1673; Damage.js:338,424-430)', () => {
  const pc = { s: 1, t: 2, sk: 'pc', tk: 'mob', skl: 0 }, mob = { s: 2, t: 1, sk: 'mob', tk: 'pc', skl: 0 };
  assert.deepEqual(damageFxForCue({ kind: 'hit', damage: 0, entity: 1, facts: { ...pc, ty: 0 } }), { type: 'miss', enemy: true, miss: true, text: 'MISS', entity: 1, final: false });
  for (const ty of [10, 13]) {
    assert.deepEqual(damageFxForCue({ kind: 'hit', damage: 0, entity: 2, facts: { ...mob, ty } }), { type: 'critical', enemy: false, miss: true, text: 'MISS', entity: 2, final: false });
    assert.deepEqual(damageFxForCue({ kind: 'hit', damage: 9, entity: 2, facts: { ...pc, ty } }), { type: 'critical', enemy: false, miss: false, text: '9', entity: 2, final: false });
  }
  for (const ty of [0, 4, 8, 9]) assert.equal(damageFxForCue({ kind: 'hit', damage: 0, entity: 2, facts: { ...mob, ty } }).type, 'miss', `ty ${ty}`);
  // A skill packet never passes CRIT (Entity.js:1688-1696), whatever its action byte says.
  assert.equal(damageFxForCue({ kind: 'hit', damage: 9, entity: 2, facts: { ...pc, ty: 10, skl: 5 } }).type, 'damage');
  assert.equal(damageFxForCue({ kind: 'hit', damage: 0, entity: 2, facts: { ...pc, ty: 10, skl: 5 } }).type, 'miss');
  // COMBO_B is passed by the skill handler only (Entity.js:1686-1693); onEntityAction has no blue number (:741).
  assert.equal(damageFxForCue({ kind: 'hit', damage: 9, blue: true, entity: 2, facts: { ...pc, ty: 0 } }).type, 'damage');
  assert.equal(damageFxForCue({ kind: 'hit', damage: 9, blue: true, entity: 2, facts: { ...pc, ty: 6, skl: 413 } }).type, 'blueCombo');
  assert.equal(damageFxForCue({ kind: 'hit', damage: 9, entity: 2, facts: { ...pc, ty: 6, skl: 413 } }).type, 'damage');
  const yellowMiss = damageFx({ type: 'critical', enemy: false, miss: true }, 0), redMiss = damageFx({ type: 'critical', enemy: true, miss: true }, 0);
  assert.deepEqual([yellowMiss.sprite, yellowMiss.color, yellowMiss.background?.asset, yellowMiss.scale, yellowMiss.duration], ['msg-0.png', YELLOW, 'msg-3.png', 4, 1500]);
  assert.deepEqual([redMiss.sprite, redMiss.color, redMiss.background], ['msg-0.png', RED, null]);
  for (const effect of [{ type: 'critical' }, { type: 'critical', miss: false }, { type: 'damage', miss: 1 }, { type: 'heal', miss: 'true' }]) assert.equal(damageFx(effect, 0).sprite, null, JSON.stringify(effect));
  // The real timeline: the miss is on the attacker, the 0-damage critical too, and a skill that deals 0 emits no hit at all.
  assert.deepEqual(hitCues({ dmg: 0 }).map(cue => [cue.damage, cue.entity]), [[0, 2000001]]);
  assert.deepEqual(hitCues({ dmg: 0, ty: 10 }).map(cue => [cue.damage, cue.entity, damageFxForCue(cue).type]), [[0, 2000001, 'critical']]);
  for (const skill of [{ skl: 5 }, { skl: 413 }, { skl: 5, div: 3 }]) assert.deepEqual(hitCues({ dmg: 0, ty: 6, ...skill }), [], JSON.stringify(skill));
});
// G1 review MINOR 6. The LOG panel's number (eye closed) starts as a text node (its text is set when the element is made) and becomes
// images: the text must be gone, or a MISS would read "MISS" under its own msg frame. The double's textContent drops children like a DOM node.
test('Q3 (G1 review) a LOG number drawn from frames keeps no text under its images; only a text stand-in has text', () => {
  for (const [name, cue, images] of [['digits', hit({ damage: 31 }), 2], ['MISS', hit({ damage: 0, entity: 1 }), 1], ['critical', critical({ damage: 31 }), 3],
    ['0-damage critical', critical({ damage: 0, entity: 9, facts: { s: 9, t: 2, sk: 'mob', tk: 'pc', ty: 10, skl: 0 } }), 2], ['blue title', { kind: 'combo', t: 1000, entity: 2, damage: 31, blue: true, final: true }, 3]]) {
    const s = scene({ flags: { log: true, eye: false } });
    s.view.onCue({ ...cue, eventId: name });
    const [node] = s.log.children;
    assert.equal(node.textContent, '', `${name}: no text is left under the images`);
    assert.deepEqual([node.children.length, node.dataset.damageFallback], [images, undefined], name);
    assert.equal(node['aria-label'], node.dataset.damageText, `${name}: the text stays in the label and the dataset`);
  }
  const s = scene({ flags: { log: true, eye: false } });
  s.view.onCue({ kind: 'lucky', t: 1000, entity: 2 });
  assert.deepEqual([s.log.children[0].textContent, s.log.children[0].children.length], ['LUCKY', 0]);
});
test('Q3 damageFxMotion writes one frame into the caller\'s scratch and agrees with damageFx on every field, for every type and time', () => {
  const scratch = { position: [9, 9, 9], scale: 9, opacity: 9, duration: 9, visible: null }, position = scratch.position;
  for (const effect of [{ type: 'damage' }, { type: 'damage', enemy: true }, { type: 'critical' }, { type: 'miss' }, { type: 'lucky' }, { type: 'heal' },
    { type: 'combo' }, { type: 'combo', final: true }, { type: 'combo', enemy: true, final: true }, { type: 'blueCombo' }, { type: 'blueCombo', final: true }]) {
    for (const elapsed of [-1, 0, 1, 100, 225, 226, 400, 600, 800, 801, 1500, 1501, 3000, 3001]) {
      const out = damageFxMotion(effect, elapsed, scratch), whole = damageFx(effect, elapsed);
      assert.equal(out, scratch); assert.equal(out.position, position, 'the same scratch array, nothing new');
      assert.deepEqual({ position: [...out.position], scale: out.scale, opacity: out.opacity, duration: out.duration, visible: out.visible },
        { position: whole.position, scale: whole.scale, opacity: whole.opacity, duration: whole.duration, visible: whole.visible }, `${JSON.stringify(effect)} at ${elapsed}`);
    }
  }
});

// ---- the real page composition (app.js) ---------------------------------------------------------------------------------------------
test('Q3 app.js wires the eye to the numbers: opening prepares, a hit is one GL number and no DOM number, closing releases; closed, the LOG gets it (C14)', async () => {
  const p = appPage();
  // The app's own mount statement and connectCombatCues run unchanged (fixtures/odin-combat-page.mjs compose); only the monster atlas is a stub.
  await p.compose(async url => {
    const real = await import(url);
    return { createOdinCombatView: options => real.createOdinCombatView({ ...options, loadMonsters: async () => ({ monsters: {} }), loadImage: async source => ({ monster: source }) }) };
  });
  const eye = p.eye(), gl = p.numberGl, view = p.ctx.combatCueSinks.damage;
  assert.equal(gl.resources.Program.created, 0, 'nothing before the eye opens');
  eye.open(false); await appSettle();
  assert.deepEqual([gl.resources.Program.created, gl.uploads()], [1, 3], 'prepareDamage reached the view when the eye opened');
  p.send(); await p.step(800);
  const [number] = p.damageNumbers();
  assert.deepEqual([number.dataset.damageText, number.dataset.damageLayer, p.damageLog.children.length], ['100', 'eye', 0]);
  assert.equal(gl.uploads(), 4);
  // R3 MAJOR-2: the page hands the view the eye's track, so a frame asks it (and not project) for where the entity is.
  const asked = { track: 0, project: 0 }, { trackDamage, projectDamage } = eye;
  eye.trackDamage = (...args) => { asked.track++; return trackDamage.apply(eye, args); };
  eye.projectDamage = (...args) => { asked.project++; return projectDamage.apply(eye, args); };
  await p.step(100);
  assert.ok(p.damageNumbers().length === 1 && asked.track > 0, `frames asked track (${asked.track})`);
  assert.equal(asked.project, 0, 'and no frame asked project');
  eye.trackDamage = trackDamage; eye.projectDamage = projectDamage;
  eye.close();
  assert.deepEqual([gl.live.size, view.eyeStats().prepared], [0, false], 'releaseDamage reached the view when the eye closed');
  await p.step(1000);
  p.send({}, EPOCH + 1900); await p.step(1000); // the page clock is 1800 ms on: a hit 100 ms from now, drawn 800 ms after that (play delay + amo)
  const [logged] = p.damageNumbers();
  assert.deepEqual([logged.dataset.damageText, logged.dataset.damageLayer, gl.live.size], ['100', 'log', 0], 'closed eye: the LOG panel\'s DOM number, the scene untouched');
});

// ---- M71: the public view against the REAL Legacy Damage.add + Damage.render, frame by frame ------------------------------------------------
// Independent constants: 35 px per cell (SpriteRenderer.js:98 size / 175 * xSize 5; the eye's cell is 35 px) and the camera's up vector,
// -cos(230 deg) and -sin(230 deg) (Camera.js:122,275,539 rotateX), written out here and not taken from the product.
const PX = 35, UP_Z = 0.6427876096865394, UP_Y = 0.766044443118978;
const sceneOf = ([x, y, z]) => [x * PX, -(z * UP_Z + y * UP_Y) * PX];
const tagKey = ([spr, frame]) => `${spr.split('/').pop()}#${frame}`;
const PC_ID = 2000001, MOB_ID = 110000123, mobHitsPc = { s: MOB_ID, t: PC_ID, sk: 'mob', tk: 'pc' };
const factsOf = (patch = {}) => ({ s: PC_ID, t: MOB_ID, sk: 'pc', tk: 'mob', ty: 0, skl: 0, ...patch });
const CASES = [];
for (const damage of [7, 1234567890]) {
  for (const ty of [0, 4, 8, 9, 10, 13]) {
    CASES.push([`hit ty ${ty} for ${damage} on a monster`, { kind: 'hit', damage, entity: MOB_ID, facts: factsOf({ ty }) }, 'mob']);
    CASES.push([`hit ty ${ty} for ${damage} on a player`, { kind: 'hit', damage, entity: PC_ID, facts: factsOf({ ty, ...mobHitsPc }) }, 'pc']);
  }
  CASES.push([`skill hit for ${damage} on a monster`, { kind: 'hit', damage, entity: MOB_ID, facts: factsOf({ ty: 8, skl: 19 }) }, 'mob']);
  CASES.push([`skill hit for ${damage} on a player`, { kind: 'hit', damage, entity: PC_ID, facts: factsOf({ ty: 8, skl: 19, ...mobHitsPc }) }, 'pc']);
  for (const final of [true, false]) {
    CASES.push([`blue skill hit for ${damage} on a monster, final ${final}`, { kind: 'hit', damage, blue: true, final, entity: MOB_ID, facts: factsOf({ ty: 8, skl: 413 }) }, 'mob']);
    CASES.push([`blue skill hit for ${damage} on a player, final ${final}`, { kind: 'hit', damage, blue: true, final, entity: PC_ID, facts: factsOf({ ty: 8, skl: 413, ...mobHitsPc }) }, 'pc']);
    CASES.push([`yellow total ${damage} on a monster, final ${final}`, { kind: 'combo', damage, final, entity: MOB_ID, facts: factsOf({ ty: 8 }) }, 'mob']);
    CASES.push([`blue total ${damage} on a monster, final ${final}`, { kind: 'combo', damage, blue: true, final, entity: MOB_ID, facts: factsOf({ ty: 8, skl: 413 }) }, 'mob']);
  }
}
// A miss is drawn on the attacker (Entity.js:716). ty 10 and 13 are the 0-damage criticals (Entity.js:737-741,754-755).
for (const ty of [0, 4, 8, 9, 10, 13]) {
  CASES.push([`MISS ty ${ty} by a player`, { kind: 'hit', damage: 0, entity: PC_ID, facts: factsOf({ ty }) }, 'pc']);
  CASES.push([`MISS ty ${ty} by a monster`, { kind: 'hit', damage: 0, entity: MOB_ID, facts: factsOf({ ty, ...mobHitsPc }) }, 'mob']);
}
const FRAME_MS = 16, LAST_MS = 3040; // every 16 ms frame from the cue to past the longest delay (3000 ms)
if (legacyDamageMissing) console.log(`SKIP ${legacyDamageMissing}`);

test('Q3 Legacy differential (M71): every number is the same texture, built and deleted at the same moments, and every frame the same quad, place, colour and alpha as the real Damage.add + Damage.render (Damage.js:270-495,522-681)',
  { skip: legacyDamageMissing, timeout: 120000 }, async () => {
    const { Damage, gl, world } = await loadLegacyDamage();
    const theirs = { uploads: 0, deletes: 0 }, raw = { texImage2D: gl.texImage2D, deleteTexture: gl.deleteTexture };
    gl.texImage2D = (...args) => { theirs.uploads++; return raw.texImage2D(...args); };
    gl.deleteTexture = (...args) => { theirs.deletes++; return raw.deleteTexture(...args); };
    let compared = 0, gid = 1, renderUploads = 0;
    const seen = new Set();
    try {
      for (const [name, cue, on] of CASES) {
        const T0 = 100000, entity = new LegacyEntity();
        Object.assign(entity, { GID: gid++, objecttype: on === 'pc' ? LegacyEntity.TYPE_PC : LegacyEntity.TYPE_MOB, position: [150, 160, 3], _job: 0 });
        // Ours stands on the same entity object: the eye's projection of its position at that moment (Damage.js:346 keeps the object).
        const s = scene({ anchor: id => { assert.equal(id, cue.entity); const [x, y] = sceneOf(entity.position); return { x, y }; } }); s.open();
        Damage.free(gl);
        const before = { theirs: { ...theirs }, mine: s.gpu.uploads() };
        Damage.add(cue.damage, entity, T0, 0, legacyTypeOf(cue, Damage.TYPE) || undefined);
        s.view.onCue({ ...cue, t: T0, eventId: name, segment: 0 });
        assert.equal(s.gpu.uploads() - before.mine, theirs.uploads - before.theirs.uploads, `${name}: textures uploaded by the spawn (Damage.js:469; none for a MISS, :426)`);
        const title = cue.kind === 'combo' || cue.blue === true, delay = cue.kind === 'combo' && !cue.blue ? 3000 : 1500;
        let cutFrame = null;
        for (let elapsed = 0; elapsed <= LAST_MS; elapsed += FRAME_MS) {
          entity.position[0] = 150 + elapsed / 400; entity.position[1] = 160 - elapsed / 800; // the entity walks while its number lives
          world.clock = T0 + elapsed; world.drawn.length = 0;
          const uploads = { theirs: theirs.uploads, mine: s.gpu.uploads() };
          Damage.render(gl, null, null, null, world.clock);
          s.at(T0 + elapsed);
          renderUploads += (theirs.uploads - uploads.theirs) + (s.gpu.uploads() - uploads.mine);
          // Alpha is 1 - perc (Damage.js:660): at or below 0 nothing reaches the screen (a MISS keeps its list slot to 1500 ms with a negative alpha).
          // A title starts at size 0 (Damage.js:574): a quad without area is no paint either.
          const legacy = world.drawn.filter(draw => draw.color[3] > 0 && draw.size[0] > 0), mine = s.gpu.frame().filter(paint => paint.alpha > 0 && paint.w > 0);
          // Declared one-frame difference, older than Q3 (damage-fx.mjs visible): Legacy paints a non-final title once more on the frame that
          // finds perc > .15 and removes it on the next (Damage.js:577-579,553); ours is gone on that frame.
          if (legacy.length && !mine.length && cutFrame === null && title && !cue.final) {
            assert.ok(elapsed / delay > .15 && (elapsed - FRAME_MS) / delay <= .15, `${name}: the only frame Legacy may paint alone is the first one past perc .15, not ${elapsed} ms`);
            cutFrame = elapsed; continue;
          }
          assert.equal(mine.length, legacy.length, `${name} at ${elapsed} ms: ${mine.length} of our draws against ${legacy.length} of Legacy's`);
          for (let n = 0; n < legacy.length; n++) {
            const ours = mine[n], draw = legacy[n], where = `${name} at ${elapsed} ms, draw ${n}`, canvas = draw.texture.canvas;
            // The texture: the same frames at the same pixels of the same power-of-two canvas (Damage.js:199-207,436-463).
            assert.deepEqual([ours.canvas.width, ours.canvas.height, ours.canvas.draws.map(d => [tagKey(frameTagOf(d.file)), d.x, d.y])],
              [canvas.width, canvas.height, canvas.draws.map(d => [tagKey(d.tag), d.x, d.y])], `${where}: texture`);
            // The quad: SpriteRenderer.size is texture px x size (Damage.js:652-653), which is scene px at 35 px per cell.
            near(ours.w, draw.size[0], `${where}: width`); near(ours.h, draw.size[1], `${where}: height`);
            // The place: the entity's position plus the number's own motion (Damage.js:581-640), plus the offset in screen px (:662-668).
            const [x, y] = sceneOf(draw.position);
            near(ours.x, x + draw.offset[0], `${where}: x`, .02); near(ours.y, y + draw.offset[1], `${where}: y`, .02);
            assert.deepEqual(ours.rgb, draw.color.slice(0, 3), `${where}: colour multiplier`);
            near(ours.alpha, draw.color[3], `${where}: alpha`, 1e-12);
            seen.add(/^(?:blue)?msg/.test(tagKey(canvas.draws[0].tag)) ? tagKey(canvas.draws[0].tag) : 'digits');
          }
          compared += legacy.length;
        }
        if (title && !cue.final) assert.notEqual(cutFrame, null, `${name}: the non-final title is cut`);
        // Every texture a number made is deleted when it ends, on both sides; the msg frames are not (Damage.js:554-556 isDisposable).
        assert.equal(s.gpu.resources.Texture.deleted, theirs.deletes - before.theirs.deletes, `${name}: textures deleted by expiry`);
        assert.equal(s.gpu.liveTextures(), 3, `${name}: only the three msg frames are left`);
        assert.equal(s.view.size(), 0, name);
      }
    } finally { Object.assign(gl, raw); }
    assert.equal(renderUploads, 0, 'neither side uploads anything from its render loop');
    console.log(`LEGACY_GL_DIFF cases=${CASES.length} frames=${LAST_MS / FRAME_MS + 1} draws_compared=${compared} textures=${[...seen].sort().join(',')}`);
    assert.deepEqual([...seen].sort(), ['bluemsg.spr#3', 'digits', 'msg.spr#0', 'msg.spr#3']);
    assert.ok(compared >= 5000, `the grid really ran: ${compared} draws`);
  });

// ---- Q3 R3 review: MAJOR-1 (layer watch), MINOR-1 (texture sizes, clearRect, stats), MAJOR-2 (frames ask track, not project) -------
const title = (entity, damage, extra = {}) => ({ kind: 'combo', entity, damage, final: true, t: 1000, ...extra });
test('Q3 R3 a title replaced while other numbers live keeps the layer watched, so a later resize still reaches the canvas (Damage.js:566-571)', () => {
  const s = scene(); s.open();
  s.view.onCue(hit({ entity: 1 })); s.view.onCue(title(5, 50));
  assert.equal(s.host.observers.size, 1, 'one watch on the layer');
  s.view.onCue(title(5, 101, { t: 1100 })); // replaces entity 5's title; entity 1's number is alive
  assert.deepEqual(s.numbers().map(node => node.dataset.damageText), ['123', '101']);
  assert.equal(s.host.observers.size, 1, 'the watch stays while numbers are alive');
  s.host.resize(s.eye, 500, 300);
  assert.equal(s.host.glCanvas.width, 500, 'the canvas follows the resized layer');
  // Only the number that is left: its replacement keeps the watch, and the last number's end stops it once.
  const lone = scene(); lone.open();
  lone.view.onCue(title(5, 50)); lone.view.onCue(title(5, 60, { t: 1100 }));
  assert.equal(lone.host.observers.size, 1, 'a title replaced by its own replacement: watched once, not twice');
  lone.view.clear();
  assert.equal(lone.host.observers.size, 0, 'cleared: the watch is stopped');
});

test('Q3 R3 texture sizes at the powers of two: a width that is exactly 8, 16 or 32 is not rounded up (Utils/WebGL.js:176 toPowerOfTwo)', () => {
  const s = scene(); s.open();
  // 1 = 6 + 2 = 8 x 11; 11 = 16 x 11; 551 = 10 + 2 + 10 + 2 + 6 + 2 = 32 x 13. Heights 11 and 13 round to 16.
  for (const [damage, size] of [[1, [8, 16]], [11, [16, 16]], [551, [32, 16]]]) {
    s.view.clear(); s.view.onCue(hit({ eventId: `p${damage}`, damage })); s.at(1000);
    assert.deepEqual([s.gpu.frame()[0].canvas.width, s.gpu.frame()[0].canvas.height], size, `damage ${damage}`);
  }
  // Text standing in for a frame: its measured width + 2 is the canvas width, which is 32 when the text is 30 wide, 64 at 62, 128 at 126, 16 at 14.
  for (const [width, expected] of [[14, 16], [30, 32], [62, 64], [126, 128], [14.2, 32], [127, 256]]) {
    const t = scene(); t.open(); t.host.measureWidth = () => width;
    t.view.onCue({ kind: 'lucky', t: 1000, entity: 2 }); t.at(1000);
    assert.deepEqual([t.gpu.frame()[0].canvas.width, t.gpu.frame()[0].canvas.height], [expected, 32], `text ${width} wide`);
  }
});

test('Q3 R3 the composing canvas is wiped from its origin over its whole size: what the last texture drew never shows in the next (Damage.js:446-451)', () => {
  const s = scene(); s.view.prepareEye(); s.host.settle({ sizes: { 'number-1.png': [6, 16] } }); // 6 + 2 = 8 x 16: a digit at (0, 0), touching both edges
  s.view.onCue(hit({ eventId: 'a', damage: 1 })); s.view.onCue(hit({ eventId: 'b', damage: 1 })); s.view.onCue(hit({ eventId: 'c', damage: 1 })); s.at(1000);
  const draws = paint => paint.canvas.draws.map(d => [d.file, d.x, d.y]);
  assert.deepEqual(s.gpu.frame().map(draws), Array(3).fill([['number-1.png', 0, 0]]), 'each texture holds its own digit only');
  // A text frame after a digit canvas of the same size: the text is drawn on a wiped canvas, not over the digit.
  const t = scene(); t.view.prepareEye(); t.host.settle({ sizes: { 'number-1.png': [14, 32] } }); // 16 x 32, the LUCKY canvas's size when 14 wide
  t.host.measureWidth = () => 14;
  t.view.onCue(hit({ eventId: 'd', damage: 1 })); t.view.onCue({ kind: 'lucky', t: 1000, entity: 2 }); t.at(1000);
  assert.deepEqual(t.gpu.frame().map(paint => paint.canvas.draws.map(d => d.file ?? d.text)), [['number-1.png'], ['LUCKY']]);
});

test('Q3 R3 stats says which numbers are built: one waiting for its files is not, and the field is a boolean', () => {
  const s = scene(); s.view.prepareEye(); // the files have not decoded
  s.view.onCue(hit({ damage: 77 }));
  assert.deepEqual(s.view.eyeStats().numbers.map(number => number.built), [false]);
  s.host.settle();
  assert.deepEqual(s.view.eyeStats().numbers.map(number => number.built), [true]);
});

test('Q3 R3 a frame asks track, which is zero-allocation in the eye; project is asked once per number, when it spawns (Damage.js:346 vs render)', () => {
  const where = { x: 100, y: 200 }, held = { id: 'hold' }, gone = new Set();
  const s = scene({ anchor: entity => entity === 2 ? { x: 100, y: 200, held } : null,
    track: target => gone.has(target) ? null : target === 2 || target === held ? where : null });
  s.open();
  for (let n = 0; n < 5; n++) s.view.onCue(hit({ eventId: `n${n}` }));
  assert.equal(s.state.projected.length, 5, 'one projection per number, at its spawn');
  s.state.projected.length = 0;
  for (let frame = 0; frame < 20; frame++) s.at(1000 + frame * 16);
  assert.equal(s.state.projected.length, 0, 'no frame asks project');
  assert.equal(s.state.tracked.length, 5 * 20, 'every frame asks track once per drawn number');
  assert.ok(s.state.tracked.every(target => target === 2));
  assert.equal(s.gpu.frame().length, 5);
  // The entity leaves the live list: the kept position (held) answers, as Damage.js:346 keeps the entity itself.
  s.state.tracked.length = 0; gone.add(2); where.x = 300;
  s.at(1500);
  assert.deepEqual([...new Set(s.state.tracked)], [2, held], 'the entity first, the kept position when it answers nothing');
  near(s.gpu.frame()[0].x, 300 + 46.6667, 'drawn at the kept place', .01);
  gone.add(held); s.at(1520);
  assert.deepEqual([s.gpu.frame().length, s.view.size()], [0, 5], 'neither answers: not drawn, not removed');
  // A host without track is asked through project every frame, as before.
  const plain = scene(); plain.open(); plain.view.onCue(hit());
  plain.state.projected.length = 0; plain.at(1000); plain.at(1016);
  assert.equal(plain.state.projected.length, 2);
  assert.ok(plain.state.projected.every(([entity, position]) => entity === 2 && position.length === 3 && position.every(v => v === 0)));
});

test('Q3 R3 a number is dropped at the moment its own time is reached, even when that time is not finite (Damage.js:553-557 compares ticks with >=)', () => {
  const s = scene(); s.open();
  s.view.onCue(hit({ t: Infinity, eventId: 'inf' }));
  assert.equal(s.view.size(), 1);
  s.at(Infinity);
  assert.equal(s.view.size(), 0, 'its time came: Infinity >= Infinity');
  assert.equal(s.gpu.liveTextures(), 3, 'only the three msg frames are left');
});
