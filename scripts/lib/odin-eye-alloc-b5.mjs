// G8L-211 B5 of test-g211-eye-alloc: the FX engine's frame (sprite numbers, anchors, sound validity) and cue (dedupe keys) built from scratch, not from calls.
// Scenarios only (the harness is test-g211-eye-alloc.mjs's); not a test file (LESSONS C8). The meter sees builtin calls; the static scan carries what it cannot (PLAN R4).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { scanFrameAllocations } from './odin-eye-alloc-lint.mjs';
import { mountFx, settled } from './odin-fx-fixture.mjs';

const byText = (a, b) => a.localeCompare(b);
// X1 (static rule only, V8 boxing is not measured): spriteFrame calls no helper that returns a double (mix/clamp/num are gone from it), its numbers live in instance.work.
// X2: the anchor is the engine's own { x, y, held }, the host writes into it (projectInto); a frame lookup builds nothing.
export const B5_SCOPE = [
  { file: 'archive/self-written/odin-fx-engine.mjs', names: ['spriteFrame'], helperCalls: ['mix', 'clamp', 'num'] },
  { file: 'archive/self-written/odin-fx-engine.mjs', names: ['mixInto', 'quad', 'projectAt', 'anchorOf'] },
  { file: 'odin-eye-damage.js', names: ['trackFx', 'fxSpot', 'fxProjectInto'] },
];
export const B5_ALLOWED = new Map([
  ['archive/self-written/odin-fx-engine.mjs#anchorOf#ObjectLiteral#1', 'the anchor, made the first time the frame holds that many anchors and reused after (anchorSpots only grows)'],
]);
export function scopeContract(base) { // base: the URL of the dashboard directory
  const files = Object.fromEntries(B5_SCOPE.map(r => [r.file, readFileSync(new URL(r.file, base), 'utf8')]));
  const { findings, missing, scanned } = scanFrameAllocations({ files, roots: B5_SCOPE });
  assert.deepEqual(missing, []);
  assert.equal(scanned.length, B5_SCOPE.reduce((n, r) => n + r.names.length, 0));
  assert.deepEqual(findings.map(f => f.key).sort(byText), [...B5_ALLOWED.keys()].sort(byText), 'only the allowed sites: ' + findings.map(f => `${f.key} (${f.text})`).join('; '));
}

const cue = (h, patch = {}) => ({ kind: 'hit', t: h.now(), eventId: 'k1', entity: 20, damage: 120, segment: 0, hand: 0, facts: { s: 10, t: 20, sk: 'pc', tk: 'mob', ty: 10, skl: 0 }, ...patch });
const counts = h => [0, 1].map(id => h.stats().effects.filter(effect => effect.effectId === id).length);
const ready = async h => { h.step(1); await settled(); h.step(1); };

export function registerB5(test, behavior, base, engine) {
  void test('lint contract B5: the sprite frame, the anchor lookup and the host\'s frame answer build nothing but the allowed site', () => scopeContract(base));
  // X4: the dedupe keeps numbers per event id, so the same (segment, hand, start) is one F12 and any other is another.
  void test('B5 dedupe: F11 once per event id; F12 once per (segment, hand, start) of it', { timeout: 15000 }, async () => {
    const h = mountFx({ numbers: false });
    try {
      await ready(h);
      h.eye.onCombatCue(cue(h));
      const [f11, f12] = counts(h);
      assert.ok(f11 > 0 && f12 > 0, 'a critical plays F11 and F12: ' + f11 + ' ' + f12);
      h.eye.onCombatCue(cue(h));
      assert.deepEqual(counts(h), [f11, f12], 'the same cue again: nothing');
      h.eye.onCombatCue(cue(h, { segment: 1 }));
      assert.deepEqual(counts(h), [f11, 2 * f12], 'a new segment: one more F12, no F11');
      h.eye.onCombatCue(cue(h, { hand: 1 }));
      assert.deepEqual(counts(h), [f11, 3 * f12], 'a new hand: one more F12');
      h.eye.onCombatCue(cue(h, { t: h.now() + 1 }));
      assert.deepEqual(counts(h), [f11, 4 * f12], 'a new start: one more F12');
      h.eye.onCombatCue(cue(h, { segment: 1 }));
      assert.deepEqual(counts(h), [f11, 4 * f12], 'an earlier one is still remembered');
      h.eye.onCombatCue(cue(h, { eventId: 'k2' }));
      assert.deepEqual(counts(h), [2 * f11, 5 * f12], 'another event id: both again');
    } finally { h.cleanup(); }
  });
  // X4: playEffect's validity is one function per era; the host's alive() and the era are both in it.
  void test('B5 sound validity: one function for every sound of an era, a closed eye and an old era are both invalid', { timeout: 15000 }, async () => {
    const h = mountFx({ numbers: false });
    try {
      await ready(h);
      h.eye.onCombatCue(cue(h)); h.eye.onCombatCue(cue(h, { segment: 1 }));
      const first = h.sounds.map(s => s.valid);
      assert.ok(first.length >= 2, 'a critical sounds more than once: ' + first.length);
      assert.equal(new Set(first).size, 1, 'one validity function, not one closure per sound');
      assert.equal(first[0](), true);
      h.eye.close(); h.eye.open(false); h.step(1); await settled();
      assert.equal(first[0](), false, 'a sound of the closed era stays invalid after the eye opens again');
      h.eye.onCombatCue(cue(h, { eventId: 'k3' })); h.eye.onCombatCue(cue(h, { eventId: 'k3', segment: 1 }));
      const later = h.sounds.slice(first.length).map(s => s.valid);
      assert.ok(later.length >= 2 && new Set(later).size === 1, 'the new era has its one function');
      assert.notEqual(later[0], first[0]);
      assert.equal(later[0](), true);
    } finally { h.cleanup(); }
  });
  // X2: with projectInto the engine's frames never ask project(); the answers land in a few anchors that are the engine's own.
  behavior('engine frame lookups go to projectInto and write the engine\'s own anchors', async meter => {
    const outs = new Set();
    let into = 0;
    const e = await engine(meter, { projectInto: (out, entity) => { into++; outs.add(out); out.x = 50 + entity; out.y = 50; return out; } });
    try {
      for (let n = 0; n < 5; n++) { e.frame(); await settled(); }
      e.fx.onCue(e.cue(0));
      const before = into;
      for (let n = 0; n < 8; n++) e.frame();
      assert.equal(e.fx.stats().active, 12, 'one critical is 12 instances');
      assert.ok(into - before >= 8, 'every frame looked up through projectInto: ' + (into - before));
      assert.ok(outs.size >= 1 && outs.size <= 3, 'a few anchors, reused every frame: ' + outs.size);
      assert.ok([...outs].every(out => 'x' in out && 'y' in out && 'held' in out), 'the anchor has one shape');
    } finally { e.destroy(); }
  });
}
