import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { damageFx, damageFxForCue, damageFxScreenOffset } from '../ops/ro-stack/dashboard/damage-fx.mjs';

// Hand-calculated from RBL b6ee6af5 Damage.js:574-660, not from the implementation.
const arc = [
  [0, [0, 0, 2], 4, 1],
  [500, [4 / 3, -4 / 3, 7], 8 / 3, 2 / 3],
  [1000, [8 / 3, -8 / 3, 2], 4 / 3, 1 / 3],
];
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} != ${expected}`);
for (const { name, effect, color } of [{ name: 'damage', effect: { type: 'damage' }, color: [1, 1, 1] }, { name: 'critical', effect: { type: 'critical' }, color: [.9, .9, .15] },
  { name: 'incoming', effect: { type: 'damage', enemy: true }, color: [1, 0, 0] }, { name: 'incoming critical', effect: { type: 'critical', enemy: true }, color: [1, 0, 0] }]) {
  test(`${name}: three RBL arc samples`, () => {
    for (const [ms, position, scale, opacity] of arc) {
      const frame = damageFx(effect, ms);
      position.forEach((value, i) => close(frame.position[i], value));
      close(frame.scale, scale); close(frame.opacity, opacity);
      assert.deepEqual(frame.color, color);
    }
    assert.equal(damageFx(effect, -1).visible, false);
    assert.equal(damageFx(effect, 1501).visible, false);
  });
}
for (const type of ['miss', 'lucky']) {
  test(`${String(type)}: 800 ms, half-size and rising on three RBL samples`, () => {
    for (const [ms, z, opacity] of [[0, 3.5, 1], [400, 7, .5], [800, 10.5, 0]]) {
      const f = damageFx({ type }, ms);
      assert.deepEqual(f.position, [0, 0, z]); assert.equal(f.scale, .5); assert.equal(f.opacity, opacity);
    }
    assert.equal(damageFx({ type }, 801).visible, false);
  });
}
test('heal: three RBL green-number samples', () => {
  for (const [ms, z, scale, opacity] of [[0, 2, 3, 1], [600, 2, .8, .6], [1200, 4, .8, .2]]) {
    const f = damageFx({ type: 'heal' }, ms);
    close(f.position[2], z); close(f.scale, scale); close(f.opacity, opacity);
    assert.deepEqual(f.color, [0, 1, 0]);
  }
});
for (const [type, duration, color] of [['combo', 3000, [.9, .9, .15]], ['blueCombo', 1500, [1, 1, 1]]]) {
  test(`${String(type)}: three RBL title samples and intermediate cutoff`, () => {
    for (const [ms, z, scale, opacity] of [[0, 7, 0, 1], [duration * .05, 7.05, 3.5, .95], [duration * .5, 7.5, 3.5, .5]]) {
      const f = damageFx({ type, final: true }, ms);
      assert.deepEqual(f.position, [0, 0, z]); close(f.scale, scale); close(f.opacity, opacity); assert.deepEqual(f.color, color);
    }
    assert.equal(damageFx({ type }, duration * .15).visible, true);
    assert.equal(damageFx({ type }, duration * .15 + 1).visible, false);
    assert.equal(damageFx({ type, final: true }, duration + 1).visible, false);
  });
}
// Damage.js:338-341 ORs ENEMY onto the type: :358-362 turns it red and skips the yellow 3000 ms and both backdrops, :566-583 keeps the title motion.
for (const type of ['blueCombo', 'combo']) {
  test(`${type} on a player: red, 1500 ms, no backdrop, still the title motion`, () => {
    for (const [ms, z, scale, opacity] of [[0, 7, 0, 1], [75, 7.05, 3.5, .95], [750, 7.5, 3.5, .5]]) {
      const f = damageFx({ type, enemy: true, final: true }, ms);
      assert.deepEqual(f.position, [0, 0, z]); close(f.scale, scale); close(f.opacity, opacity);
      assert.deepEqual(f.color, [1, 0, 0]); assert.equal(f.background, null); assert.equal(f.duration, 1500);
    }
  });
}
test('MISS on a player: red, the motion unchanged; heal stays green whatever it lands on', () => {
  const miss = damageFx({ type: 'miss', enemy: true }, 400);
  assert.deepEqual([miss.color, miss.position, miss.scale, miss.duration], [[1, 0, 0], [0, 0, 7], .5, 800]);
  assert.deepEqual(damageFx({ type: 'heal', enemy: true }, 0).color, [0, 1, 0]);
});
test('critical background: original grey, 0.6 dimensions, -6 offset; no S14 hit rays', () => {
  assert.deepEqual(damageFx({ type: 'critical' }, 500).background,
    { asset: 'msg-3.png', scale: .6, offset: [0, -6], color: [.66, .66, .66] });
  assert.equal(damageFx({ type: 'damage' }, 500).background, null);
  assert.equal(damageFx({ type: 'blueCombo', final: true }, 0).background.asset, 'bluemsg-3.png');
});
// G1. Damage.js:71-78 names the msg.spr frames; of the six it loads (:192-256) it draws three: :382 msg #3 under :378's .66,
// :410 bluemsg #3 under :406's .66, :426 msg #0 for a MISS. The private-asset record says what each of our PNGs is.
const record = JSON.parse(readFileSync(new URL('../docs/project-control/odin-damage-v1-private-assets.json', import.meta.url), 'utf8'));
const recorded = path => record.files.find(file => file.path === path);
const sprName = entry => entry.sourceGrfPath.split('/').pop();
test('G1 backdrops: the frame Legacy draws, darkened once (Damage.js:378,382,406,410)', () => {
  for (const [type, spr] of [['critical', 'msg.spr'], ['blueCombo', 'bluemsg.spr']]) {
    const bg = damageFx({ type, final: true }, 0).background;
    assert.ok(bg, `${type} has a backdrop`);
    const entry = recorded(bg.asset);
    assert.ok(entry, `${bg.asset} is a recorded runtime asset`);
    assert.deepEqual([sprName(entry), entry.frame], [spr, 3], `${type}: critbg is frame 3 of ${spr}`);
    // What reaches the screen is (what the file already holds) x (the runtime multiplier): it must be Legacy's .66, not .66 x .66.
    const baked = entry.transform ? entry.transform.match(/[\d.]+/g).map(Number) : [1, 1, 1];
    assert.deepEqual(bg.color.map((c, i) => Math.round(c * baked[i] * 1e4) / 1e4), [.66, .66, .66], `${type}: ${bg.asset} ${entry.transform ?? 'untinted'}`);
    assert.deepEqual([bg.scale, bg.offset], [.6, [0, -6]]);
  }
});
// Damage.js:548-553: a number is not drawn before its tick or after tick + delay; in between perc runs 0..1 (:563). Outside it rests at an end pose.
test('G1 life: drawn from its tick to its delay inclusive, resting at the first pose before and the last pose after', () => {
  for (const [effect, duration] of [[{ type: 'damage' }, 1500], [{ type: 'miss' }, 800], [{ type: 'combo', final: true }, 3000], [{ type: 'blueCombo', final: true }, 1500]]) {
    assert.deepEqual([-1, 0, duration, duration + 1].map(ms => damageFx(effect, ms).visible), [false, true, true, false], effect.type);
    const first = damageFx(effect, 0), last = damageFx(effect, duration);
    assert.deepEqual([last.opacity, first.opacity], [0, 1]);
    for (const [outside, pose] of [[-500, first], [duration * 2, last]]) {
      const frame = damageFx(effect, outside);
      assert.deepEqual([frame.position, frame.scale, frame.opacity], [pose.position, pose.scale, pose.opacity], `${effect.type} at ${outside} ms`);
    }
  }
});
test('G1 MISS: msg.spr frame 0 stands where the digits would, on a monster and on a player; nothing else is a sprite', () => {
  for (const enemy of [false, true]) {
    const frame = damageFx({ type: 'miss', enemy }, 0), entry = recorded(frame.sprite);
    assert.ok(entry, `a MISS names a recorded frame, not ${frame.sprite}`);
    assert.deepEqual([sprName(entry), entry.frame, entry.transform], ['msg.spr', 0, undefined]);
    assert.equal(frame.background, null);
  }
  for (const type of ['damage', 'critical', 'combo', 'blueCombo', 'heal', 'lucky']) assert.equal(damageFx({ type, final: true }, 0).sprite, null, type);
});
test('effect results own their arrays; consumers cannot mutate a subsequent frame', () => {
  const first = damageFx({ type: 'critical' }, 0);
  first.position[0] = 99; first.color[0] = 99;
  first.background.offset[1] = 99; first.background.color[0] = 99;
  const next = damageFx({ type: 'critical' }, 0);
  assert.deepEqual(next.position, [0, -0, 2]); assert.deepEqual(next.color, [.9, .9, .15]);
  assert.deepEqual(next.background.offset, [0, -6]); assert.deepEqual(next.background.color, [.66, .66, .66]);
});
test('cue classification: ty 13, MISS attacker, Lucky target, ENEMY bit on whatever is attached to a PC, and heal', () => {
  const f = { s: 1, t: 2, sk: 'pc', tk: 'mob', ty: 13 };
  assert.equal(damageFxForCue({ kind: 'hit', damage: 50, facts: f, entity: 2 }).type, 'critical');
  assert.deepEqual(damageFxForCue({ kind: 'hit', damage: 0, facts: f, entity: 1 }),
    { type: 'critical', enemy: true, miss: true, text: 'MISS', entity: 1, final: false }); // Q3 / G1 MINOR: Entity.js:754-755 passes TYPE.CRIT with 0 damage, Damage.js:338,424 keeps it and draws msg.spr #0
  assert.equal(damageFxForCue({ kind: 'hit', damage: 0, facts: { ...f, sk: 'mob' }, entity: 1 }).enemy, false);
  assert.equal(damageFxForCue({ kind: 'hit', damage: 50, facts: f, entity: 2 }).enemy, false);
  const incoming = damageFxForCue({ kind: 'hit', damage: 50, facts: { ...f, tk: 'pc' }, entity: 2 });
  assert.deepEqual([incoming.type, incoming.enemy], ['critical', true]);
  const blue = damageFxForCue({ kind: 'hit', damage: 50, blue: true, final: true, facts: { ...f, skl: 413, tk: 'pc' }, entity: 2 });
  assert.deepEqual([blue.type, blue.enemy], ['blueCombo', true]);
  assert.equal(damageFxForCue({ kind: 'lucky', entity: 2, facts: { ...f, tk: 'pc' } }).enemy, false);
  assert.equal(damageFxForCue({ kind: 'lucky', entity: 2, facts: f }).text, 'LUCKY');
  assert.equal(damageFxForCue({ kind: 'heal', damage: 30, entity: 1 }).type, 'heal');
  assert.equal(damageFxForCue({ kind: 'sound' }), null);
});
test('world offsets project at 1 cell = 35 px through the default camera', () => {
  // SpriteRenderer.vs Project(): view y = -z and z = y, then Camera.js:539 rotateX(230 deg); x is unchanged at rotateY(0).
  const offset = position => damageFxScreenOffset(position).map(v => Math.round(v * 100) / 100);
  assert.deepEqual(offset([1, 0, 0]), [35, -0]);
  assert.deepEqual(offset([0, 0, 1]), [0, -22.5]);
  assert.deepEqual(offset([0, 1, 0]), [0, -26.81]);
  assert.deepEqual(offset([4, -4, -3]), [140, 174.74]);
});
