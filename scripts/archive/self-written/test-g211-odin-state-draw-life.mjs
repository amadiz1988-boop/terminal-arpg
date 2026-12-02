// G8L-211 S16-B R1 (review 2894bee05 MAJOR-2 / MAJOR-3): what an out ends by its reason (Legacy onEntityVanish), an act from an attacker
// not on screen, the own level on a new base, the stop count, and eye.sound on a hidden / zero-size / destroyed eye. Public entries only:
// rift-core createTimeline + odin-sight-states createSightStates (scripts/lib/odin-state-lane.mjs) and the mounted eye (roOdinEye.mount).
import assert from 'node:assert/strict';
import test from 'node:test';
import '../ops/ro-stack/dashboard/archive/self-written/odin-ground.js';
import { mountFx } from './lib/odin-fx-fixture.mjs';
import { effects, fakeEye, lane } from './lib/odin-state-lane.mjs';

const T = globalThis.roOdinStateTables;
const EFFECT = T.effect.bits;
const KYRIE = 19;

// Engine/MapEngine/Entity.js:328-370 onEntityVanish, a switch that falls through (Entity.VT, Renderer/Entity/Entity.js:129-134):
//  EXIT 2 / TELEPORT 3 run into OUTOFSIGHT 0: EffectManager.remove(null, GID, null), every effect (:352-353);
//  DEAD 1: a non-PC's aura only (:365-369, EntityAura.js:105-110); a PC keeps what it holds on its corpse; TRICKDEAD 4: no case, nothing.
//  Ours beyond Legacy (odin-sight-states.mjs vanish, declared deviation): TRICKDEAD stops the aura loop; Native sends it only from unit_refresh,
//  right before the in of the same id (case below). A Sight run (an end of its own) is left to end by itself, as Legacy leaves it.
//  These rows are the readable summary; the same outs against the real onEntityVanish: test-g211-odin-state-cues-legacy.mjs "out by every vanish reason".
test('out ends what Legacy\'s onEntityVanish ends, by its reason: 0 / 2 / 3 all, 1 a non-PC\'s aura (a PC keeps all), 4 the aura loop (declared deviation)', () => {
  const AURA = 'aura', SIGHT = 'sight';
  const rows = [
    [0, 'mob', [AURA, SIGHT]], [0, 'pc', [AURA, SIGHT]], [2, 'mob', [AURA, SIGHT]], [2, 'pc', [AURA, SIGHT]], [3, 'mob', [AURA, SIGHT]], [3, 'pc', [AURA, SIGHT]],
    [1, 'mob', [AURA]], [1, 'pc', []], [4, 'mob', [AURA]], [4, 'pc', [AURA]],
  ];
  for (const [why, kd, stopped] of rows) {
    const h = lane(), id = kd === 'pc' ? 30 : 20;
    h.base(); h.ev(h.unit(id, kd, { lv: 99 }), h.unit(21, 'mob', { lv: 99 }));
    h.ev({ e: 'opt', id, body: 0, health: 0, effect: EFFECT.SIGHT }, { e: 'opt', id: 21, body: 0, health: 0, effect: EFFECT.SIGHT });
    h.tick(13000);
    // the fake hands out tokens in the order of the held calls
    const tokenOf = new Map(h.eye.of('effect').filter(call => call[4] !== null).map((call, n) => [n + 1, `${call[2]}:${call[1] === 202 ? AURA : SIGHT}`]));
    assert.equal(tokenOf.size, 4, `${why}/${kd}: aura and Sight on both`);
    h.ev({ e: 'out', id, why });
    h.tick(13100);
    assert.deepEqual(h.eye.of('stop').map(call => tokenOf.get(call[1])).sort(), stopped.map(name => `${id}:${name}`).sort(), `why ${why}, ${kd}`);
    assert.equal(h.states.diagnostics().held, 4 - stopped.length, `why ${why}, ${kd}: the other entity keeps its own`);
    h.ev({ e: 'out', id: 21, why: 0 });
    h.tick(13200);
    assert.ok(h.eye.of('stop').some(call => tokenOf.get(call[1]) === '21:aura'), 'the onlooker\'s own out still ends its own');
  }
});

// R2 (review f748ac7be MINOR-1): Native sends TRICKDEAD only from unit_refresh (unit.cpp:3977-3982): clif_clearunit_area(CLR_TRICKDEAD), then
// clif_spawn of the same id. Whether the in lands in the out's frame or the next, one aura is left on the entity, and the eye saw one stop, one start.
test('out 4 (TRICKDEAD, unit_refresh) then in of the same id, in the same frame or the next: one aura left, the old one stopped once', () => {
  for (const kd of ['mob', 'pc']) for (const sameFrame of [true, false]) {
    const h = lane(), id = kd === 'pc' ? 30 : 20;
    h.base(); h.ev(h.unit(id, kd, { lv: 99 }));
    h.tick(16000);
    assert.deepEqual(effects(h.eye, 202).map(call => call[2]), [id], `${kd}: the aura is on`);
    if (sameFrame) h.ev({ e: 'out', id, why: 4 }, h.unit(id, kd, { lv: 99 }));
    else { h.ev({ e: 'out', id, why: 4 }); h.tick(16050); h.ev(h.unit(id, kd, { lv: 99 })); }
    h.tick(16100);
    const label = `${kd}, ${sameFrame ? 'same frame' : 'next frame'}`;
    assert.deepEqual(h.eye.of('stop'), [['stop', 1]], `${label}: the old aura stopped once`);
    assert.deepEqual(effects(h.eye, 202).map(call => call[2]), [id, id], `${label}: started again by the in`);
    assert.equal(h.states.diagnostics().held, 1, `${label}: one aura held`);
    assert.ok(h.tl.view(16100).entities.some(entity => entity.id === id), `${label}: the entity is back`);
  }
});

test('a dead player\'s aura stays on its corpse until it goes out of sight; dying in the frame it entered, a non-PC loses its aura, a PC keeps it (Entity.js:352-369)', () => {
  const h = lane();
  h.base(); h.ev(h.unit(30, 'pc', { lv: 99 }));
  h.tick(14000);
  h.ev({ e: 'out', id: 30, why: 1 });
  h.tick(14100);
  assert.deepEqual(h.eye.of('stop'), [], 'DEAD: a PC keeps its aura');
  assert.ok(h.tl.view(14100).entities.some(entity => entity.id === 30), 'and its corpse is still drawn');
  h.ev({ e: 'out', id: 30, why: 0 });
  h.tick(14200);
  assert.deepEqual(h.eye.of('stop'), [['stop', 1]], 'the respawn takes the corpse out of sight: OUTOFSIGHT removes it');
  const k = lane();
  k.base(); k.ev(k.unit(20, 'mob', { lv: 99 }), k.unit(30, 'pc', { lv: 99 }), { e: 'out', id: 20, why: 1 }, { e: 'out', id: 30, why: 1 });
  k.tick(14300);
  assert.deepEqual(effects(k.eye, 202).map(call => call[2]), [20, 30], 'both placed in the frame they entered');
  assert.deepEqual(k.eye.of('stop'), [['stop', 1]], 'the monster\'s ended by its death in the same frame, the player\'s kept');
  assert.equal(k.states.diagnostics().held, 1);
  const r = lane();
  r.base(); r.ev(r.unit(30, 'pc', { lv: 99 }), r.unit(20, 'mob', { lv: 99 }));
  r.tick(14400);
  r.eye.bump();
  r.tick(14500);
  assert.equal(effects(r.eye, 202).length, 4, 'the engine cleared: both auras placed again from their records');
  r.ev({ e: 'out', id: 30, why: 1 }, { e: 'out', id: 20, why: 1 });
  r.tick(14600);
  assert.deepEqual(r.eye.of('stop').map(call => call[1]), [4], 'placed again, the player\'s is still a player\'s (kept), the monster\'s ends');
});

test('an act whose attacker is not on screen (a PC off the view hitting a monster in it) does nothing; the target and the events after it go on (Entity.js:590-596)', () => {
  const h = lane();
  h.base(); h.ev(h.unit(21, 'mob'));
  h.ev({ e: 'sc', id: 21, type: KYRIE, on: 1 });
  h.tick();
  const applied = h.states.diagnostics().applied;
  h.ev({ e: 'act', s: 77, t: 21, amo: 400, dmo: 300, dmg: 0, dmg2: 0, div: 1, ty: 0 }, { e: 'opt', id: 21, body: 2, health: 0, effect: 0 });
  const sight = h.tick();
  assert.equal(h.states.diagnostics().applied, applied + 2, 'both events ran: the act threw nothing');
  assert.deepEqual(effects(h.eye, 336), [], 'no attacker, no guard (:593-596 return)');
  assert.equal(h.cue(21).tint, 'rgb(0,102,204)', 'the opt after it still froze the target');
  assert.equal(h.cue(21).attackSpeed, undefined, 'the target is not the attacker: no attack speed written');
  assert.ok(sight.entities.every(entity => entity.identity.cue?.attackSpeed === undefined), 'nobody got the unknown attacker\'s speed');
  assert.ok(sight.entities.some(entity => entity.id === 21), 'and the target is still in the view');
});

test('a new base (a new map) takes the own level from the state push again, not from the self in the frame (Main.js:334-335; EntityAura.js:66)', () => {
  const h = lane({ selfLv: () => 99 });
  h.base({ lv: 50 });
  h.tick(15000);
  assert.deepEqual(effects(h.eye, 202).map(call => call[2]), [10], 'own clevel 99 from the push, though the frame says 50');
  h.base({ lv: 50 });
  h.tick(15100);
  assert.deepEqual(h.eye.of('stop').map(call => call[1]), [1], 'the new map ended the old one');
  assert.deepEqual(effects(h.eye, 202).map(call => [call[2], call[3]]), [[10, 15000], [10, 15100]], 'and the own aura starts again with the new map');
});

test('a stop of a held effect the engine had already ended is not counted as stopped; the record is forgotten all the same', () => {
  const dead = { ...fakeEye(), stop: () => 0 };
  const h = lane({ eye: dead });
  h.base(); h.ev(h.unit(20, 'mob'));
  h.ev({ e: 'opt', id: 20, body: 0, health: 0, effect: EFFECT.SIGHT });
  h.tick(16000);
  assert.equal(h.states.diagnostics().held, 1);
  h.ev({ e: 'opt', id: 20, body: 0, health: 0, effect: 0 });
  h.tick(16100);
  assert.deepEqual([h.states.diagnostics().stopped, h.states.diagnostics().held], [0, 0]);
  const live = lane();
  live.base(); live.ev(live.unit(20, 'mob'));
  live.ev({ e: 'opt', id: 20, body: 0, health: 0, effect: EFFECT.SIGHT });
  live.tick(16000);
  live.ev({ e: 'opt', id: 20, body: 0, health: 0, effect: 0 });
  live.tick(16100);
  assert.deepEqual([live.states.diagnostics().stopped, live.states.diagnostics().held], [1, 0], 'one the engine did stop is counted');
  for (const why of [1, 4]) {
    const gone = lane({ eye: { ...fakeEye(), stop: () => 0 } });
    gone.base(); gone.ev(gone.unit(20, 'mob', { lv: 99 }));
    gone.tick(16200);
    gone.ev({ e: 'out', id: 20, why });
    gone.tick(16300);
    assert.deepEqual([gone.states.diagnostics().stopped, gone.states.diagnostics().held], [0, 0], `out why ${why}: the ownerless loop is forgotten, a no-op stop not counted`);
    const kept = lane();
    kept.base(); kept.ev(kept.unit(20, 'mob', { lv: 99 }));
    kept.tick(16200);
    kept.ev({ e: 'out', id: 20, why });
    kept.tick(16300);
    assert.deepEqual([kept.states.diagnostics().stopped, kept.states.diagnostics().held], [1, 0], `out why ${why}: a real stop is counted`);
  }
});

// A hidden tab or a layout of 0 x 0 is a paused eye (odin-eye.js frame -> pause): like a closed one, it plays no state sound and withdraws
// the ones still waiting (the FX sounds' own rule, test-g211-fx-eye "FX lifecycle hidden ...").
for (const boundary of ['hidden', 'zero-layout']) test(`eye.sound while the eye is open but ${boundary}: nothing plays, and a sound still waiting is withdrawn`, () => {
  const h = mountFx({ open: true });
  try {
    h.step(16);
    h.eye.sound('_poison.wav', 20, 1234);
    assert.equal(h.sounds.length, 1);
    assert.equal(h.sounds[0].valid(), true, 'open and shown: it waits to play');
    if (boundary === 'hidden') { h.document.visibilityState = 'hidden'; h.listeners.get('visibilitychange')?.(); }
    else { h.log.offsetWidth = 0; h.resize(); }
    assert.equal(h.eye.state().open, true, 'still open: only the page hides it');
    assert.equal(h.sounds[0].valid(), false, 'the waiting sound is withdrawn');
    h.eye.sound('_curse.wav', 20, 1300);
    assert.equal(h.sounds.length, 1, 'no new state sound while it cannot be seen');
  } finally { h.cleanup(); }
});

// Every way into destroy, every eye.sound argument (incl. null / undefined): a destroyed eye plays nothing and is not open again.
test('a destroyed eye plays no state sound for any argument, whatever it was doing when destroyed (odin-eye.js destroy -> finishClose)', () => {
  const ways = {
    open: h => h.step(16),
    closing: h => { h.step(16); h.eye.close(); h.step(16); },
    closed: h => { h.step(16); h.eye.close(); for (let n = 0; n < 80; n++) h.step(16); },
    hidden: h => { h.step(16); h.document.visibilityState = 'hidden'; h.listeners.get('visibilitychange')?.(); },
    'never opened': () => {},
  };
  let calls = 0;
  for (const [way, go] of Object.entries(ways)) {
    const h = mountFx({ open: way !== 'never opened' });
    try {
      go(h);
      const before = h.sounds.length;
      h.eye.destroy();
      for (const again of [false, true]) {
        if (again) { h.eye.open(false); h.step(16); h.document.visibilityState = 'visible'; h.listeners.get('visibilitychange')?.(); h.eye.destroy(); }
        // R2 (review f748ac7be MINOR-2, M70): prototype keys and unknown numbers too
        const odd = ['__proto__', 'constructor', 'toString', 9999, -1];
        for (const file of ['_poison.wav', '', null, undefined, ...odd]) for (const entity of [20, 0, null, undefined, ...odd]) for (const tick of [1234, 0, null, undefined, ...odd]) {
          h.eye.sound(file, entity, tick); calls++;
        }
        assert.equal(h.eye.state().open, false, `${way}${again ? ', opened and destroyed again' : ''}: not open`);
      }
      assert.equal(h.sounds.length, before, `${way}: no state sound is handed to the outlet`);
      assert.deepEqual(h.sounds.filter(sound => sound.valid()).map(sound => sound.wav), [], `${way}: nothing left to play`);
    } finally { h.cleanup(); }
  }
  console.log(`DESTROYED-EYE-SOUND-DOMAIN ways=${Object.keys(ways).length} calls=${calls}`);
});
