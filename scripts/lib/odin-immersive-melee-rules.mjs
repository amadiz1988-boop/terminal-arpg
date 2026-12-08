// G8L-211 沉浸模式 R21 近戰 (12/08 user: 近戰的沉浸也要優先): the blade's own 連殺, as a table of public-entry scenarios over a module, run by
// test-g211-odin-immersive.mjs and its mutants (test-g211-odin-immersive-mutations.mjs) on the same world() (every frame inside the LIMITS).
// The rule (odin-immersive.mjs MELEE): a blade at a median kill gap <= 5 s (last 3) is in its 連殺; a new composition at every kill and at a new
// foe, none held past 7 s; an execution on the blow predicted to kill, a critical or a skill, 8 s apart; no kill for 15 s: back to the styles.
// The swordsman's numbers are R18's real hunt (logs/r18: kill every 3.9 s): a walk of 1.4 s to the next monster, five blows 0.5 s apart, the kill
// 2.0 s after the first, 0.5 s to the next walk.
import assert from 'node:assert/strict';
import { FRAME, turn } from './odin-immersive-rules.mjs';
import { combo } from './odin-immersive-combo-rules.mjs';

const KINDS = ['cleave', 'silhouette', 'crush', 'split'];
const HOLD_MAX = 7000, EXEC_GAP = 8000, MIN_SHOT = 1250, PAN_MAX = 45;
// One monster: walk `walk` ms up to it (the hero's position moves every frame), `blows` blows `every` ms apart, the kill with the last blow, then
// `rest` ms. ty: the blow's damage type per index (10: critical); skl: the index
// of a skill blow.
function monster(w, { walk = 1400, blows = 5, every = 500, rest = 500, at = [3, 3], ty = () => 0, skl = -1, dies = true, of = 1002 } = {}) {
  const id = w.next++, from = [...w.hero.position], to = [from[0] + at[0], from[1] + at[1]];
  w.mobs.set(id, { position: [to[0] + 1, to[1], 0] }); w.cls.set(id, of);
  const t0 = w.tick;
  w.run(walk, tick => { const u = Math.min(1, (tick - t0) / walk); w.hero.position = [from[0] + (to[0] - from[0]) * u, from[1] + (to[1] - from[1]) * u, 0]; });
  w.watchTurn = false; // the walk is over: the turn from the kill is measured up to here
  for (let i = 0; i < blows; i++) {
    if (i === skl) w.director.event({ e: 'skl', s: 1, t: id }, w.tick); else w.hit(1, id, ty(i));
    if (i < blows - 1 || !dies) w.run(every); // the kill lands with the last blow: first blow -> kill = (blows - 1) x every
  }
  if (dies) { w.kill(id); w.watchTurn = true; w.turnFrom = null; }
  w.run(rest);
  return id;
}
// The director on, a swordsman: n monsters at its rhythm. Composition changes and the longest hold are watched from `from` on.
function swordsman(mod, opts = {}) {
  const w = combo(mod, { kit: 'melee', density: 'mid', ...opts });
  w.start();
  w.comps = []; w.anyCut = []; w.shotChanges = 0; w.walkTurn = 0; w.watchTurn = false; w.turnFrom = null;
  const after = w.after;
  w.after = (d, d0) => {
    after(d, d0);
    if (d.hop && d.hop !== d0.hop) w.comps.push([w.tick, d.hop]);
    if (d.shot !== d0.shot) w.shotChanges++;
    if (d.cuts !== d0.cuts) w.anyCut.push(w.tick); // R22: a rationed cut, or an insert's hard cut back
    if (w.watchTurn) { const y = w.camera.angleFinal[1]; if (w.turnFrom === null || d.cuts !== d0.cuts) w.turnFrom = y; else w.walkTurn = Math.max(w.walkTurn, turn(w.turnFrom, y)); } // kill -> next blow, moves only
  };
  return w;
}

export const MELEE_RULES = [
  ['R21 近戰 a swordsman at 3.9 s for 60 s: in its own 連殺 after 3 kills; >= 10 changes of view, >= 4 executions of its own four (never twice running, 8 s apart), no composition held past 8 s, every frame inside the LIMITS', mod => {
    const w = swordsman(mod);
    const end = w.tick + 60000;
    let entered = null, first = true;
    while (w.tick < end) {
      monster(w);
      if (entered === null && w.d().fast) entered = w.tick;
      if (first) { assert.equal(w.d().fast, false, 'one kill is no rhythm'); first = false; }
    }
    assert.ok(entered !== null && entered - (end - 60000) <= 4 * 3900 + 1000, `連殺 entered after the third gap: ${entered}`);
    assert.ok(w.shotChanges >= 10, `changes of view: ${w.shotChanges}`);
    const comps = w.comps.filter(([t]) => t >= entered);
    assert.ok(comps.length >= 10, `compositions: ${comps.length}`);
    for (let i = 1; i < comps.length; i++) assert.notEqual(comps[i][1], comps[i - 1][1], 'the same composition twice running');
    const holds = [...comps.map(([t]) => t), w.tick].slice(1).map((t, i) => t - comps[i][0]);
    assert.ok(Math.max(...holds) <= 8000, `the longest hold ${Math.max(...holds)} ms`);
    assert.deepEqual([...new Set(comps.map(([, id]) => id))].sort(), mod.KIT_HOPS.melee.map(r => r.id).sort(), 'every composition of the blade comes');
    const kinds = w.execs.map(e => e.kind);
    assert.ok(w.execs.length >= 4, `executions: ${kinds.join(' ')}`);
    assert.ok(kinds.every(k => KINDS.includes(k)), `the blade's own: ${kinds.join(' ')}`);
    for (let i = 1; i < kinds.length; i++) assert.notEqual(kinds[i], kinds[i - 1], `twice running: ${kinds.join(' ')}`);
    for (let i = 1; i < w.execs.length; i++) assert.ok(w.execs[i].tick - w.execs[i - 1].tick >= EXEC_GAP, `8 s apart: ${w.execs.map(e => e.tick).join(' ')}`);
    const big = w.fx.filter(f => f.kind === 'kill' && f.data.big).length;
    assert.ok(big >= 4, `each execution has its kill inside it (predicted on the blow 1 s in): ${big}`);
    const gaps = comps.slice(1).map(([t], i) => t - comps[i][0]);
    assert.ok(Math.min(...gaps) >= MIN_SHOT - FRAME, `a composition is held its 1.25 s: ${Math.min(...gaps)} ms`);
    const cutIn = comps.filter(([t]) => w.anyCut.includes(t)).length; // R22: an insert's end cuts back to the next composition too
    assert.ok(cutIn >= 1 && cutIn < comps.length, `some cut in (the ration empty, or back from an insert), the rest moved to: ${cutIn} / ${comps.length}`);
    for (const e of w.execs.filter(x => x.tick < w.tick - 2500 && x.kind !== 'split')) // (the split cuts back to the composition itself)
      assert.ok(w.comps.some(([t]) => t > e.tick && t <= e.tick + 2200), `an execution's end draws the next composition (${e.kind} @${e.tick})`);
    assert.ok(w.walkTurn <= PAN_MAX + 0.5, `the walk after a kill turns ${w.walkTurn.toFixed(1)} degrees at most (a move never past panMax)`);
  }],
  ['R21 近戰 the walk to the next monster: the composition the kill drew is moved to (never whipped: the LIMITS), the view follows the hero, and the new foe lays the line up the screen by a move', mod => {
    const w = swordsman(mod);
    for (let i = 0; i < 5; i++) monster(w, { at: [3, 3] });
    assert.equal(w.d().fast, true);
    let moved = false;
    for (let i = 0; i < 8 && !moved; i++) { // a kill whose change is a move (the ration not empty): the walk after it
      monster(w, { at: [-4, 2], rest: 0 }); w.run(FRAME);
      const last = w.starts.at(-1); // the kill's composition, and whether a rationed cut brought it
      moved = last?.shot === w.d().hop && last.tick === w.tick && w.cutTicks.at(-1) !== last.tick;
    }
    assert.ok(moved, 'nonvacuous: a kill whose composition is moved to');
    w.run(2500);
    const row = mod.KIT_HOPS.melee.find(r => r.id === w.d().hop);
    assert.ok(Math.abs(w.camera.angleFinal[0] - row.p) < 0.5, `moved to its height: ${w.camera.angleFinal[0]} / ${row.p}`);
    { // a new foe off the line by more than 30 degrees: turned to by a move, no cut
      const yaw0 = w.camera.angleFinal[1], c0 = w.d().cuts, id = w.next++, h = w.hero.position, ang = (yaw0 - row.off + 120) * Math.PI / 180;
      w.mobs.set(id, { position: [h[0] - Math.sin(ang) * 2, h[1] + Math.cos(ang) * 2, 0] }); w.cls.set(id, 9100); // a class not learnt: no insert (R22)
      w.hit(1, id); w.run(2000);
      const turned = Math.abs(((w.camera.angleFinal[1] - yaw0 + 540) % 360) - 180);
      assert.ok(turned >= 25 && turned <= PAN_MAX + 0.5 && w.d().cuts === c0, `the new foe turned the view ${turned.toFixed(1)} degrees by a move, panMax at most (cuts ${w.d().cuts - c0})`);
      w.kill(id);
    }
    let follow = 0;
    const t0 = w.tick, from = [...w.hero.position];
    w.run(1400, tick => { const u = (tick - t0) / 1400; w.hero.position = [from[0] + 6 * u, from[1], 0]; follow = Math.max(follow, Math.hypot(w.camera.target.position[0] - w.hero.position[0], w.camera.target.position[1] - w.hero.position[1])); });
    assert.ok(follow < 6, `the look point stays with the walking hero (${follow.toFixed(2)} cells)`);
  }],
  ['R21 近戰 a critical or a skill blow opens an execution with no prediction yet; a plain first blow does not; 8 s apart; three attackers or low HP never', mod => {
    const fresh = () => { const w = swordsman(mod); for (let i = 0; i < 4; i++) monster(w, { of: 7000 + i }); w.execs.length = 0; return w; }; // in 連殺, no class learnt
    const plain = fresh(); monster(plain, { of: 9001 });
    assert.equal(plain.execs.length, 0, 'a class never seen: no execution on plain blows');
    monster(plain, { of: 9001 });
    assert.equal(plain.execs.length, 0, 'a class seen dying once: no prediction yet (3 kills)');
    const crit = fresh(); monster(crit, { of: 9002, ty: i => (i === 3 ? 10 : 0) });
    assert.equal(crit.execs.length, 1, 'a critical opens one');
    const skill = fresh(); monster(skill, { of: 9003, skl: 3 });
    assert.equal(skill.execs.length, 1, 'a skill opens one');
    monster(skill, { of: 9004, skl: 1 });
    assert.equal(skill.execs.length, 1, 'not inside 8 s');
    for (let i = 0; i < 2; i++) monster(skill, { of: 9010 + i });
    monster(skill, { of: 9005, skl: 1 });
    assert.equal(skill.execs.length, 2, 'past 8 s it does');
    const low = fresh(); low.low = true; monster(low, { of: 9006, ty: () => 10 });
    assert.equal(low.execs.length, 0, 'low HP: none');
    const mob = fresh(); for (const s of [501, 502, 503]) mob.director.event({ e: 'act', s, t: 1, ty: 0 }, mob.tick);
    monster(mob, { of: 9007, ty: () => 10, walk: 200 });
    assert.equal(mob.execs.length, 0, 'three attackers: none');
  }],
  ['R21 近戰 another foe is a new composition once this one has had 1.25 s; a fight longer than 7 s is given the next one; an execution that ends with no kill draws one and the kill just after does not', mod => {
    const w = swordsman(mod);
    for (let i = 0; i < 5; i++) monster(w);
    assert.equal(w.d().fast, true);
    const a = w.next++, b = w.next++, h = w.hero.position;
    w.mobs.set(a, { position: [h[0] + 1, h[1], 0] }); w.mobs.set(b, { position: [h[0], h[1] + 1, 0] }); w.cls.set(a, 9200); w.cls.set(b, 9201);
    w.run(1500); // the kill's composition has had its hold
    w.hit(1, a); w.run(1400);
    let n = w.comps.length;
    w.hit(1, b); w.run(FRAME);
    assert.equal(w.comps.length, n + 1, 'another foe: the next composition');
    w.run(500); n = w.comps.length;
    w.hit(1, a); w.run(FRAME);
    assert.equal(w.comps.length, n, 'inside its 1.25 s: no change for another foe');
    // one long fight, 10 s of blows on a foe that does not die
    const t0 = w.tick; n = w.comps.length;
    for (let i = 0; i < 20; i++) { w.hit(1, a); w.run(500); }
    const inFight = w.comps.slice(n).map(([t]) => t);
    assert.ok(inFight.length >= 1 && [t0, ...inFight].slice(1).every((t, i) => t - [t0, ...inFight][i] <= HOLD_MAX + 2 * FRAME + 1400), `a long fight: ${inFight.map(t => t - t0).join(' ')}`);
    assert.ok(inFight.every((t, i) => i === 0 || t - inFight[i - 1] >= HOLD_MAX), `7 s each: ${inFight.map(t => t - t0).join(' ')}`);
    w.kill(a); w.kill(b); w.run(9000);
    for (let i = 0; i < 2; i++) monster(w, { of: 9400 + i }); // classes never seen: no execution, the 8 s gap long past
    // an execution on a critical, no kill inside 1.9 s: its end draws the next composition; the kill 0.6 s after keeps it
    const c = w.execs.length;
    monster(w, { of: 9300, blows: 6, ty: i => (i === 0 ? 10 : 0) });
    assert.equal(w.execs.length, c + 1, 'nonvacuous: the critical opened one');
    const last = w.comps.slice(-2);
    assert.ok(last[1][0] - last[0][0] >= MIN_SHOT - FRAME, `the kill just after the execution's end changed nothing: ${JSON.stringify(last)}`);
  }],
  ['R21 近戰 no kill for 15 s is the styles again (the next kills enter once more); a caster and a gun at 3.9 s stay in the styles', mod => {
    const w = swordsman(mod);
    for (let i = 0; i < 5; i++) monster(w);
    assert.equal(w.d().fast, true);
    w.run(14000);
    assert.equal(w.d().fast, true, 'not before 15 s');
    w.run(1500);
    assert.deepEqual([w.d().fast, w.d().hop], [false, null], '15 s without a kill: the styles');
    for (let i = 0; i < 4; i++) monster(w);
    assert.equal(w.d().fast, true, 'the rhythm back: 連殺 again');
    // R22: a quit with an insert on (the foe's shoulder in a long fight that kills nothing) is drawn in its frame: world()'s Legacy bounds hold
    let met = false;
    for (let rest = 0; rest < 15000 && !met; rest += 500) {
      const s = swordsman(mod); for (let i = 0; i < 5; i++) monster(s);
      const after = s.after; s.after = (d, d0) => { after(d, d0); if (d0.fast && !d.fast && d0.insert) met = true; };
      s.run(rest); monster(s, { walk: 16, blows: 40, dies: false });
    }
    assert.ok(met, 'nonvacuous: a quit with an insert on');
    for (const kit of ['magic', 'gun']) {
      const o = combo(mod, { kit, density: 'mid' }); o.start();
      for (let i = 0; i < 8; i++) monster(o);
      assert.equal(o.d().fast, false, `${kit} at 3.9 s: the styles`);
    }
  }],
];
export { FRAME, HOLD_MAX };
