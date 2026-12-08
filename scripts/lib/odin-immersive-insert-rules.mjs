// G8L-211 沉浸模式 R22 (12/08 user: 近戰沉浸怎麼都沒有看到之前說的視角了，例如怪物視角？; USER-QUOTES-BATTLE.md 1-4): the inserts (odin-immersive.mjs
// INSERTS), as a table of public-entry scenarios run by test-g211-odin-immersive.mjs and its mutants on the same world() (every frame inside the
// LIMITS; an insert inside Legacy's third person bounds). The rule: on a new foe of a class known to take >= 1.5 s, a kit tries its inserts in
// order, each its own gap, any two 3 s apart, never in danger; an insert is a cut in, rigid, and a hard cut back.
// The swordsman's numbers are R18's real hunt (kill every 3.9 s): a walk of 1.4 s to the next monster, five blows 0.5 s apart, 0.5 s rest. The
// next monster stands 5 cells on before the hero turns to it (a field's monsters are there before they are fought).
import assert from 'node:assert/strict';
import { FRAME, world } from './odin-immersive-rules.mjs';
import { combo } from './odin-immersive-combo-rules.mjs';

const EYE = { hero: 2.1, small: 1.1, big: 3.4 };
// The inserts, shots and cuts of a world, frame by frame, with the R22 invariants held on every frame: an execution and an insert never share
// one, and an insert's eye height (the look point raised to the eye) leaves with it. Each insert: its start (the camera, the sprites hidden in
// its cut, its focus, the foe in hand) and the frame after its end (what it cut back to).
export function watch(mod, w) {
  Object.assign(w, { shots: [], inserts: [], rationed: [], compCuts: 0, compMoves: [], killAt: new Map(), current: null });
  let seenHidden = w.hidden.length;
  const after = w.after, kill = w.kill, hop = w.hop;
  w.kill = id => { w.killAt.set(id, w.tick); kill(id); };
  if (hop) w.hop = (o = {}) => { w.current = w.next; return hop(o); };
  w.after = (d, d0) => {
    after?.(d, d0);
    const fresh = w.hidden.slice(seenHidden); seenHidden = w.hidden.length;
    if (d.shot !== d0.shot) w.shots.push([w.tick, d.shot]);
    const rationed = d.cuts - d.forced > d0.cuts - d0.forced;
    if (rationed) w.rationed.push(w.tick);
    if (d.hop && d.hop !== d0.hop) { if (d.cuts === d0.cuts) w.compMoves.push(w.tick); else if (rationed) w.compCuts++; }
    assert.ok(!(d.exec && d.insert), `an execution and an insert in one frame: ${d.exec} / ${d.insert}`);
    if (!d.insert) assert.ok(Math.abs(w.camera.target.position[2] - (w.hero.position[2] ?? 0)) < 1e-9, `${d.shot}: the eye's height left with its insert: ${w.camera.target.position[2]}`);
    if (d.insert && d.insert !== d0.insert) {
      const e = d.eye === 1 ? w.hero.position : w.mobs.get(d.eye)?.position, t = w.camera.target.position, h = w.hero.position;
      w.inserts.push({ kind: d.insert, tick: w.tick, pitch: w.camera.angleFinal[0], yaw: w.camera.angleFinal[1], zoom: w.camera.zoomFinal, z: t[2], walking: w.walking, blows: w.blows, stepping: w.stepping,
        side: e ? Math.hypot(t[0] - e[0], t[1] - e[1]) : null, facing: e && d.eye !== 1 ? mod.yawFacing(h[0] - e[0], h[1] - e[1]) : null, eye: d.eye, eyeAt: e ? [...e] : null, heroAt: [...h],
        hid: fresh.filter(([, on]) => on).map(([id]) => id), dof: { ...w.director.optics().dof }, foe: w.current, fast: d.fast, landAgo: w.tick - (w.landAt ?? -1e9) });
    }
    if (!d.insert && d0.insert) Object.assign(w.inserts.at(-1), { end: w.tick, after: { holds: d.holds, beat: d.beat, shot: d.shot, hop: d.hop, yaw: w.camera.angleFinal[1], cuts: d.cuts - d0.cuts, rationed: d.cuts - d.forced - (d0.cuts - d0.forced), hero: [...w.hero.position], foeAt: w.mobs.has(w.inserts.at(-1).foe) ? [...w.mobs.get(w.inserts.at(-1).foe).position] : null } });
  };
  return w;
}
// A swordsman's day: `n` monsters (or until `until`), each walked to with Legacy's own move event, five blows, the kill. Shots, inserts and
// executions are logged with their ticks. ahead false: the next monster comes only when it is fought (no one stands by); step: a move event
// at the foe in hand after the second blow, or after blow `step` (the hero closing in).
export function hunt(mod, { kit = 'melee', big = () => false, ahead: standing = true, ...opts } = {}) {
  const w = watch(mod, combo(mod, { kit, density: 'mid', eye: id => (id === 1 ? EYE.hero : big(id) ? EYE.big : EYE.small), ...opts }));
  w.start();
  let ahead = null; // the next monster, already standing
  let base = [...w.hero.position]; // each monster 5 cells on from the last one, to one side and the other
  const spawn = () => { const id = w.next++, k = id % 2 ? 1 : -1; base = [base[0] + 3 * k, base[1] + 4, 0]; w.mobs.set(id, { position: [...base] }); w.cls.set(id, 1002); return id; };
  // stop(): checked on every frame of the walk and a frame after each blow; true leaves the fight there (the monster alive).
  w.monster = ({ walk = 1400, blows = 5, every = 500, rest = 500, step = false, stop = null } = {}) => {
    const id = ahead ?? spawn(), from = [...w.hero.position], m = w.mobs.get(id).position, to = [m[0] - 1, m[1]];
    ahead = standing ? spawn() : null;
    w.current = id;
    w.director.event({ e: 'mv', id: 1, fx: Math.round(from[0]), fy: Math.round(from[1]), tx: Math.round(to[0]), ty: Math.round(to[1]) }, w.tick);
    const t0 = w.tick;
    w.walking = true; w.blows = 0;
    const walkTo = tick => { const u = Math.min(1, (tick - t0) / walk); w.hero.position = [from[0] + (to[0] - from[0]) * u, from[1] + (to[1] - from[1]) * u, 0]; };
    if (!stop) w.run(walk, walkTo);
    else for (let t = 0; t < walk; t += FRAME) { w.run(FRAME, walkTo); if (stop()) { w.walking = false; return id; } }
    w.walking = false;
    for (let i = 0; i < blows; i++) {
      w.hit(1, id); w.blows++;
      let spent = 0;
      if (stop) { w.run(FRAME); spent = FRAME; if (stop()) return id; }
      if (step !== false && i === (step === true ? 1 : step)) { const h = w.hero.position; w.stepping = true; w.director.event({ e: 'mv', id: 1, fx: Math.round(h[0]), fy: Math.round(h[1]), tx: Math.round(m[0]), ty: Math.round(m[1]) }, w.tick); w.run(FRAME); w.stepping = false; }
      if (i < blows - 1) w.run(every - spent);
    }
    w.kill(id); w.run(rest);
    return id;
  };
  // A monster that comes to the hero (no walk, no move event: nothing locks it), `blows` `every` ms apart, the kill, `rest`. stop(): checked
  // a frame after each blow; true leaves the fight there (the id returned, the monster alive).
  w.near = ({ blows = 5, every = 500, rest = 5000, at = [1, 0], stop = () => false } = {}) => {
    const id = w.next++, h = w.hero.position;
    w.mobs.set(id, { position: [h[0] + at[0], h[1] + at[1], 0] }); w.cls.set(id, 1002); w.current = id;
    for (let i = 0; i < blows; i++) { w.hit(1, id); w.blows = i + 1; w.run(FRAME); if (stop()) return id; w.run(every - FRAME); }
    w.kill(id); w.run(rest);
    return id;
  };
  return w;
}
const kinds = w => w.inserts.map(i => i.kind);
const turnOf = (a, b) => Math.abs(((((a - b + 540) % 360) + 360) % 360) - 180);
// Hunts on until an insert of kind is on (mid-fight or after a kill); false: none in 40 monsters.
const until = (w, kind) => { for (let i = 0; i < 40; i++) { w.monster({ stop: () => w.d().insert === kind }); if (w.d().insert === kind) return true; } return false; };
export const INSERT_RULES = [
  ['R22 近戰 a swordsman at 3.9 s for 60 s: the foe\'s shoulder (第三人稱怪物視角) >= 4 times, 2-4 s each; the monster\'s own eye >= 2; the next prey watching >= 1; >= 6 kinds of view; executions go on; every frame inside the LIMITS', mod => {
    const w = hunt(mod);
    for (let i = 0; i < 4; i++) w.monster(); // the rhythm and the class learnt
    const from = w.tick;
    while (w.tick < from + 60000) w.monster();
    const ins = w.inserts.filter(i => i.tick >= from), count = k => ins.filter(i => i.kind === k).length;
    assert.ok(count('ots') >= 4, `the foe's shoulder: ${kinds(w).join(' ')}`);
    for (const i of ins.filter(x => x.kind === 'ots' && x.end)) assert.ok(i.end - i.tick >= 2000 - FRAME && i.end - i.tick <= 4000, `2-4 s: ${i.end - i.tick} ms`);
    assert.ok(count('pov') >= 2, `the monster's eye: ${kinds(w).join(' ')}`);
    assert.ok(count('bystander') >= 1, `the next prey: ${kinds(w).join(' ')}`);
    const seen = new Set(w.shots.filter(([t]) => t >= from).map(([, id]) => id));
    assert.ok(seen.size >= 6, `kinds of view: ${[...seen].join(' ')}`);
    assert.ok(w.execs.filter(e => e.tick >= from).length >= 3, `executions still: ${w.execs.map(e => e.kind).join(' ')}`);
    for (let i = 1; i < ins.length; i++) assert.ok(ins[i].tick - ins[i - 1].end >= 1250 - FRAME, `inserts a hold apart: ${ins.map(x => `${x.kind}@${x.tick}-${x.end}`).join(' ')}`);
    for (const i of ins.filter(x => x.kind === 'ots')) assert.ok(Math.abs(i.side - mod.INSERTS.ots.side) < 1e-6, `over the foe's shoulder (${mod.INSERTS.ots.side} cells aside): ${i.side}`);
    for (const i of ins.filter(x => x.kind !== 'fpv')) assert.ok(Math.abs(((((i.yaw - i.facing + 540) % 360) + 360) % 360) - 180) < 0.5, `the eye faces the hero (as it stood a frame ago): ${i.yaw} / ${i.facing}`);
    assert.ok(ins.some(i => i.kind === 'ots' && i.walking), 'the shoulder on the walk up to the foe (the hero coming on)');
    assert.ok(ins.some(i => i.blows > 1), 'one on a later blow (the first fell inside a hold)');
    const ots = ins.filter(i => i.kind === 'ots').map(i => i.tick);
    for (let i = 1; i < ots.length; i++) assert.ok(ots[i] - ots[i - 1] >= 10000 - FRAME, `the shoulder 10 s apart: ${ots.join(' ')}`);
    assert.ok(ots.slice(1).every((t, i) => t - ots[i] <= 15000 + FRAME), `the shoulder every 10-15 s: ${ots.join(' ')}`);
    const fought = ins.filter(i => !i.walking); // on a new foe the insert is its first blow's (the composition is not cut first, holding it off)
    assert.ok(fought.filter(i => i.blows === 1).length >= fought.length * 2 / 3, `on the first blow: ${fought.map(i => `${i.kind} b${i.blows}`).join(' ')}`);
    for (const i of w.inserts.filter(x => x.kind !== 'ots')) { // the main one first: no other eye while the shoulder is due (the public site: the next prey took its turn, 30 s without one)
      const last = w.inserts.filter(x => x.kind === 'ots' && x.tick < i.tick).at(-1);
      assert.ok(last && i.tick - last.tick < mod.INSERTS.ots.gapMs, `${i.kind} at ${i.tick} while the shoulder was due (last ${last?.tick})`);
    }
  }],
  ['R22 the foe\'s eye (X3): its height from its sprite (a big one higher), looking up at the hero, its sprite hidden while it lasts and shown after; cut in, cut back hard when it dies', mod => {
    for (const isBig of [false, true]) {
      const w = hunt(mod, { big: () => isBig });
      for (let i = 0; i < 40 && !w.inserts.some(x => x.kind === 'pov'); i++) w.monster();
      const pov = w.inserts.find(x => x.kind === 'pov');
      assert.ok(pov, `nonvacuous: ${kinds(w).join(' ')}`);
      assert.ok(pov.pitch < 180 && pov.pitch >= 175, `looking up: ${pov.pitch}`);
      assert.ok(Math.abs(pov.z - (isBig ? EYE.big : EYE.small)) < 1e-9, `the eye at the sprite's height: ${pov.z}`);
      const shown = w.hidden.filter(([, on]) => !on).map(([id]) => id), hid = w.hidden.filter(([, on]) => on).map(([id]) => id);
      assert.ok(hid.length >= 1 && hid.every(id => shown.includes(id)), `hidden, then shown: ${JSON.stringify(w.hidden)}`);
      assert.ok(pov.end - pov.tick <= mod.INSERTS.pov.maxMs + FRAME, `short: ${pov.end - pov.tick}`);
      assert.ok(w.d().cuts >= 2, 'cuts');
    }
  }],
  ['R22 the next prey (X4, the user\'s quote 3): low behind a monster no one fights, 4-10 cells off; the frame does not move while the hero kills the other one and walks to it; the first blow at it cuts back; the hero going elsewhere ends it', mod => {
    const w = hunt(mod);
    for (let i = 0; i < 30 && !w.inserts.some(x => x.kind === 'bystander' && x.end); i++) w.monster();
    const by = w.inserts.find(x => x.kind === 'bystander');
    assert.ok(by && by.end, `nonvacuous: ${kinds(w).join(' ')}`);
    assert.ok(by.pitch < 190, `low: ${by.pitch}`);
    // it ran over the other one's kill and the walk, and its end is the first blow at the watcher (the next monster fought)
    assert.ok(by.end - by.tick >= 2000 + 500 + 1400 - FRAME, `held through the kill and the walk: ${by.end - by.tick}`);
    // a still frame: replay one, watching the camera
    const v = hunt(mod);
    for (let i = 0; i < 30 && v.d().insert !== 'bystander'; i++) v.monster();
    assert.equal(v.d().insert, 'bystander', 'nonvacuous: on after the kill of the other one');
    { const at0 = v.inserts.at(-1).tick; assert.equal(v.director.optics().fov, 30, 'its lens'); assert.ok(v.tick - at0 > 2000, 'it has run over the kill'); }
    {
      const cam = () => [v.camera.angleFinal[0], v.camera.angleFinal[1], v.camera.zoomFinal, v.camera.target.position[0], v.camera.target.position[1]].map(x => x.toFixed(6)).join();
      const was = cam(), b = v.mobs.get(v.d().eye).position;
      v.run(300, () => { v.hero.position = [v.hero.position[0] + 0.02, v.hero.position[1], 0]; b[0] += 0.02; });
      assert.equal(v.d().insert, 'bystander');
      assert.equal(cam(), was, 'the frame is still while the hero (and the watcher) move');
      assert.ok(v.director.optics().dof.rack > 0.99 && v.director.optics().dof.a === v.d().eye && v.director.optics().dof.b === 'hero', `the focus 0.8 s after the kill is racked from it to the hero: ${JSON.stringify(v.director.optics().dof)}`);
    }
    // a wrong guess: the hero strikes a third monster
    const g = hunt(mod);
    for (let i = 0; i < 30 && g.d().insert !== 'bystander'; i++) g.monster();
    assert.equal(g.d().insert, 'bystander', 'nonvacuous: a bystander on');
    const other = g.next++, h = g.hero.position; g.mobs.set(other, { position: [h[0] - 1, h[1] - 1, 0] }); g.cls.set(other, 1002);
    g.hit(1, other); g.run(FRAME);
    assert.equal(g.d().insert, null, 'another foe: it got away, cut back');
  }],
  ['R22 never in danger, indoors, with reduced motion, or on a class not known to last 1.5 s; a teleport or the finger ends one at once; the gunslinger\'s 0.3 s keeps its executions', mod => {
    const none = (opts, setup = () => {}) => { const w = hunt(mod, opts); setup(w); for (let i = 0; i < 12; i++) w.monster(); return w.inserts.length; };
    assert.ok(none({}) >= 1, 'nonvacuous');
    assert.equal(none({ indoor: () => true }), 0, 'indoors: none');
    assert.equal(none({ reduced: () => true }), 0, 'reduced motion: none');
    assert.equal(none({}, w => { w.low = true; }), 0, 'low HP: none');
    { const w = hunt(mod), mob = () => { for (const s of [501, 502, 503]) w.director.event({ e: 'act', s, t: 1, ty: 0 }, w.tick); }, hit = w.hit;
      w.hit = (...a) => { mob(); hit(...a); }; // three at the hero all through the fight
      for (let i = 0; i < 12; i++) { mob(); w.monster(); }
      assert.equal(w.inserts.length, 0, 'three attackers: none'); }
    { const w = hunt(mod, { kit: 'melee' }); for (let i = 0; i < 12; i++) w.monster({ blows: 2 }); assert.equal(w.inserts.length, 0, 'a class dying in 0.5 s: none'); }
    { const w = hunt(mod); for (let i = 0; i < 30 && w.d().insert !== 'bystander'; i++) w.monster();
      assert.ok(w.d().insert, 'nonvacuous'); w.director.hold(w.tick); w.run(FRAME); assert.equal(w.d().insert, null, 'the finger ends it');
      assert.ok(w.camera.angleFinal[0] >= 190, `cut back to the master under the finger: ${w.camera.angleFinal[0]}`);
      assert.ok(w.hidden.filter(([, on]) => on).every(([id]) => w.hidden.some(([j, on]) => j === id && !on)), 'nothing left hidden'); }
    { const w = hunt(mod); for (let i = 0; i < 30 && w.d().insert !== 'bystander'; i++) w.monster();
      assert.ok(w.d().insert, 'nonvacuous'); const h = w.hero.position; w.teleport(h[0] + 30, h[1]); w.run(FRAME);
      assert.deepEqual([w.d().insert, w.director.optics().fov], [null, 15], 'a teleport ends it, the lens back'); }
    { const g = combo(mod, { kit: 'gun', density: 'mid' }); g.start(); for (let i = 0; i < 30; i++) g.hop({ ttk: 300, after: 1100 });
      assert.equal(Object.keys(g.d().inserts).length, 0, 'the gunslinger at 0.3 s: none'); assert.ok(g.execs.length >= 3, 'its executions'); }
  }],
  ['R22 a bow (and a caster) at a 2 s fight take theirs on a hop: the archer\'s own eye on the hit (fpv, the user\'s quote 4), the foe\'s eye, the shoulder; each a hard cut back to the hop\'s composition', mod => {
    for (const [kit, want] of [['bow', ['fpv', 'pov', 'ots']], ['magic', ['pov', 'ots']]]) {
      const w = combo(mod, { kit, density: 'mid', eye: () => 1.5 });
      w.start();
      const got = new Set();
      for (let i = 0; i < 40; i++) {
        w.hop({ ttk: 2000, after: 400, at: [2, 5] });
        if (w.d().insert) got.add(w.d().insert);
        if (w.d().insert === 'fpv') {
          assert.deepEqual(w.hidden.at(-1), [1, true], 'the archer hidden: its own eye');
          assert.equal(w.director.optics().dof.a, w.next - 1, 'the focus on the foe hit');
          assert.ok(w.camera.angleFinal[0] < 190 && w.camera.zoomFinal < 10, `at the eye: ${w.camera.angleFinal[0]} / ${w.camera.zoomFinal}`);
        }
        for (const k of Object.keys(w.d().inserts)) got.add(k);
      }
      for (const k of want) assert.ok(got.has(k), `${kit}: ${k} in ${[...got].join(' ')}`);
    }
  }],
  ['R22 the styles (kills 5 s+ apart, the monsters coming to the hero: no lock) take inserts too; one cut back while its foe lives is the 開戰 shot on it; the hero\'s death ends one at once', mod => {
    const w = hunt(mod);
    for (let i = 0; i < 14; i++) w.near();
    const styles = w.inserts.filter(i => !i.fast);
    assert.ok(styles.length >= 2, `inserts in the styles: ${kinds(w).join(' ')} / ${w.inserts.map(i => i.fast).join(' ')}`);
    const alive = styles.filter(i => i.end && !(w.killAt.get(i.foe) <= i.end));
    assert.ok(alive.length >= 1, `nonvacuous: one cut back while its foe lives ${JSON.stringify(styles.map(i => [i.kind, i.tick, i.end, w.killAt.get(i.foe)]))}`);
    for (const i of alive) assert.deepEqual([i.after.beat, i.after.holds], ['engage', i.foe], `${i.kind}: cut back to the fight on its foe`);
    { // a beat inside one (the foe hitting back: 對砍; a critical) waits: only the world cuts an insert short
      const e = hunt(mod); let on = false;
      for (let i = 0; i < 14 && !on; i++) e.near({ stop: () => (on = ['ots', 'pov'].includes(e.d().insert) && !e.d().fast) });
      assert.ok(on, `nonvacuous: the foe's eye or shoulder on in the styles ${kinds(e).join(' ')}`);
      const kind = e.d().insert, foe = e.current; e.hit(foe, 1); e.run(FRAME); e.hit(1, foe, 10); e.run(FRAME);
      assert.equal(e.d().insert, kind, 'the blow back and the critical wait: the insert stays');
    }
    const d = hunt(mod);
    let on = false;
    for (let i = 0; i < 14 && !on; i++) d.near({ stop: () => (on = d.d().insert === 'ots' && !d.d().fast) }); // (the shoulder: the death's rise is a move, from its height)
    assert.ok(on, 'nonvacuous: the shoulder on in the styles');
    const cuts = d.d().cuts; // the death's rise is a move: from the eye's height and zoom (outside Legacy's bounds) it is cut to first (run(): every frame inside them)
    d.director.event({ e: 'out', id: 1, why: 1 }, d.tick); d.run(FRAME);
    assert.deepEqual([d.d().insert, d.d().beat, d.director.optics().fov, d.camera.target.position[2], d.d().cuts - cuts], [null, 'death', 15, 0, 1], 'the death: at once, by a cut, the eye height gone');
    d.run(3000);
  }],
  ['R22 an insert in the mode (a blade): only an eye of its own is hidden; it ends tailMs after its foe\'s kill (the shoulder held its minMs), else at its maxMs; cut back while its foe lives, the composition holds that foe; one a foe, a 10 s fight too (a step at it is no walk up to a new one)', mod => {
    const w = hunt(mod);
    const long = new Set();
    for (let i = 0; i < 30; i++) if (i % 3 === 2) long.add(w.monster({ blows: 20, step: 12 })); else w.monster(); // every third fight 10 s (a step closer at its 13th blow)
    const ins = w.inserts.filter(i => i.fast && i.end), timed = ins.filter(i => i.kind !== 'bystander'), foes = w.inserts.map(i => i.foe);
    assert.ok(foes.some(f => long.has(f)), `nonvacuous: an insert in a 10 s fight ${foes.join(' ')}`);
    assert.deepEqual(foes.filter((f, i) => foes.indexOf(f) !== i), [], `one a foe: ${w.inserts.map(i => `${i.kind}@${i.tick} ${i.foe}`).join(' ')}`);
    assert.ok(['ots', 'pov', 'bystander'].every(k => ins.some(i => i.kind === k)), `nonvacuous: ${kinds(w).join(' ')}`);
    for (const i of ins) assert.deepEqual(i.hid, i.kind === 'pov' ? [i.eye] : [], `${i.kind}: hidden ${JSON.stringify(i.hid)}`);
    const killed = timed.filter(i => w.killAt.get(i.foe) < i.tick + mod.INSERTS[i.kind].maxMs), alive = timed.filter(i => !(w.killAt.get(i.foe) <= i.end));
    assert.ok(killed.length >= 2 && alive.length >= 1, `nonvacuous: ends on a kill and at maxMs ${JSON.stringify(timed.map(i => [i.kind, i.tick, i.end, w.killAt.get(i.foe)]))}`);
    for (const i of timed) {
      const row = mod.INSERTS[i.kind], k = w.killAt.get(i.foe), max = i.tick + row.maxMs;
      const want = k < max ? Math.min(max, Math.max(k + mod.INSERT.tailMs, i.tick + (row.minMs ?? 0))) : max;
      assert.ok(Math.abs(i.end - want) <= FRAME, `${i.kind}@${i.tick}: ends ${i.end}, not ${want} (its foe killed ${k})`);
    }
    for (const i of alive) assert.equal(i.after.holds, i.foe, `${i.kind}: cut back to its foe`);
    { // the shoulder had its turn; a long fight, and 11 s on (the shoulder due again, the mode still on) a step closer to the foe in hand
      const s = hunt(mod, { ahead: false }); assert.ok(until(s, 'ots'), 'nonvacuous: the shoulder on'); s.kill(s.d().holds); s.run(1000); // (no next prey standing by)
      s.monster({ blows: 30, step: 20 }); // the step 10 s into the fight, 12.7 s after the shoulder: due, no insert or execution on (its mutant takes one there)
      assert.deepEqual(s.inserts.filter(i => i.stepping).map(i => i.kind), [], 'a step at the foe in hand is no walk up to a new one');
    }
  }],
  ['R22 what ends an insert in the mode (a blade): the world (a short teleport: its one cut) and the switch at once, nothing left hidden; its eye gone after its minMs; the next prey gone, struck (the cut back lays the line to it) or the hero off past stray cells', mod => {
    { const w = hunt(mod); assert.ok(until(w, 'ots') && w.d().fast, 'nonvacuous: the shoulder on in the mode');
      const d0 = w.d(), h = w.hero.position; w.teleport(h[0] + 3, h[1]); w.run(FRAME);
      assert.deepEqual([w.d().insert, w.d().cuts - d0.cuts, w.director.optics().fov], [null, 1, 15], 'a teleport of 3 cells: ended, the teleport\'s cut alone'); }
    { const w = hunt(mod); assert.ok(until(w, 'pov'), 'nonvacuous: the eye on');
      w.director.set(false, w.tick); w.run(FRAME);
      assert.deepEqual([w.d().insert, w.director.optics().fov], [null, 15], 'off: ended, Legacy\'s lens');
      assert.ok(w.hidden.some(([, on]) => on) && w.hidden.filter(([, on]) => on).every(([id]) => w.hidden.some(([j, on]) => j === id && !on)), `nothing left hidden: ${JSON.stringify(w.hidden)}`); }
    { const w = hunt(mod); assert.ok(until(w, 'ots'), 'nonvacuous: the shoulder on');
      const i = w.inserts.at(-1), t = w.tick; w.director.event({ e: 'out', id: i.eye, why: 0 }, w.tick); w.mobs.delete(i.eye); w.run(mod.INSERTS.ots.maxMs);
      assert.ok(i.end && Math.abs(i.end - Math.max(t + mod.INSERT.tailMs, i.tick + mod.INSERTS.ots.minMs)) <= FRAME, `its eye gone: ended at ${i.end} (on ${i.tick}, gone ${t})`); }
    const by = w => { for (let i = 0; i < 30 && w.d().insert !== 'bystander'; i++) w.monster(); return w.d().insert === 'bystander'; };
    { const w = hunt(mod); assert.ok(by(w), 'nonvacuous: the next prey on');
      w.director.event({ e: 'out', id: w.inserts.at(-1).eye, why: 0 }, w.tick); w.run(FRAME);
      assert.equal(w.d().insert, null, 'the next prey gone: ended'); }
    { const w = hunt(mod); assert.ok(by(w), 'nonvacuous: the next prey on');
      const spot = w.inserts.at(-1).eyeAt, off = () => Math.hypot(w.hero.position[0] - spot[0], w.hero.position[1] - spot[1]);
      let near = 0;
      while (w.d().insert === 'bystander' && off() < 30) { near = off(); w.run(FRAME, () => { w.hero.position = [w.hero.position[0] - 0.1, w.hero.position[1], 0]; }); }
      assert.ok(w.d().insert === null && near <= mod.INSERT.stray + 0.2 && off() > mod.INSERT.stray, `the hero ${off()} cells off: ended (on at ${near})`); }
    for (let k = 0; k < 3; k++) {
      const w = hunt(mod); for (let j = 0; j < k * 7; j++) w.monster();
      assert.ok(by(w), 'nonvacuous: the next prey on');
      const e = w.inserts.at(-1).eye; w.hit(1, e); w.run(FRAME);
      const h = w.hero.position, f = w.mobs.get(e).position, row = mod.KIT_HOPS.melee.find(r => r.id === w.d().hop);
      assert.deepEqual([w.d().insert, w.d().holds], [null, e], 'struck: ended, it held');
      assert.ok(turnOf(w.camera.angleFinal[1], mod.yawFacing(f[0] - h[0], f[1] - h[1]) + row.off) < 0.01, `the cut back lays the line to the one struck: ${w.camera.angleFinal[1]} / ${row.id}`);
    }
  }],
  ['R22 a bow\'s inserts on its hops: landQuietMs after a landing, INSERT.gapMs apart; its own eye focused on the foe and held tailMs after a kill inside it; each cut back the world\'s (no ration) to its composition on the line to the foe; no execution inside one or within landQuietMs of its end, no insert inside an execution', mod => {
    const w = watch(mod, combo(mod, { kit: 'bow', density: 'mid', eye: () => 1.5 })); w.start();
    for (let i = 0; i < 48; i++) w.hop({ wait: i % 2 ? 100 : 300, ttk: i % 4 === 2 ? 800 : 2000, after: i % 4 === 2 ? 900 : 400, at: [2, 5] }); // every fourth foe dies in 0.8 s (R22: the shoulder first once due moved the eyes along; one of them lands on a quick one)
    const ins = w.inserts.filter(i => i.end), q = mod.COMBO_MODE.landQuietMs;
    assert.ok(ins.length >= 8 && ins.some(i => i.kind === 'fpv'), `nonvacuous: ${kinds(w).join(' ')}`);
    for (const i of ins) assert.ok(i.landAgo >= q, `${i.kind}@${i.tick}: ${i.landAgo} ms after its landing`);
    const apart = list => { for (let i = 1; i < list.length; i++) assert.ok(list[i].tick - list[i - 1].end >= mod.INSERT.gapMs, `${list[i].tick - list[i - 1].end} ms apart`); };
    const quiet = v => { for (const e of v.execs) { const p = v.inserts.filter(i => i.end <= e.tick).at(-1); assert.ok(!p || e.tick - p.end >= q, `an execution ${p && e.tick - p.end} ms after an insert`); } };
    apart(ins);
    const fpv = ins.filter(i => i.kind === 'fpv');
    for (const i of fpv) assert.equal(i.dof.a, i.foe, 'its own eye focused on the foe');
    const quick = fpv.filter(i => w.killAt.get(i.foe) < i.tick + mod.INSERTS.fpv.maxMs);
    assert.ok(quick.length >= 1, `nonvacuous: a kill inside its own eye ${JSON.stringify(fpv.map(i => [i.tick, i.end, w.killAt.get(i.foe)]))}`);
    for (const i of quick) assert.ok(Math.abs(i.end - (w.killAt.get(i.foe) + mod.INSERT.tailMs)) <= FRAME, `held ${mod.INSERT.tailMs} ms after its kill: ${i.end} / ${w.killAt.get(i.foe)}`);
    for (const i of ins) {
      const row = mod.HOPS.find(r => r.id === i.after.hop), f = i.after.foeAt, h = i.after.hero;
      assert.equal(i.after.rationed, 0, `${i.kind}: its cut back spends no ration`);
      if (f) assert.ok(turnOf(i.after.yaw, mod.yawFacing(f[0] - h[0], f[1] - h[1]) + row.off) < 0.01, `${i.kind}: cut back on the line to its foe: ${i.after.yaw} / ${row.id}`);
    }
    assert.ok(ins.some(i => i.after.foeAt), 'nonvacuous: a cut back while its foe lives');
    quiet(w);
    // a boss struck while an insert is on; another foe struck inside the boss's execution (the frame invariants in watch())
    const b = watch(mod, combo(mod, { kit: 'bow', density: 'mid', eye: () => 1.5, boss: cls => cls === 1039 })); b.start();
    for (let i = 0; i < 20; i++) b.hop({ ttk: 2000, after: 400 });
    assert.ok(b.inserts.length >= 6, `nonvacuous: ${kinds(b).join(' ')}`);
    apart(b.inserts);
    const pair = (first, then) => {
      const h = b.hero.position; b.teleport(h[0] + 20, h[1]); b.run(300);
      const ids = [first, then].map((cls, j) => { const id = b.next++; b.mobs.set(id, { position: [b.hero.position[0] + (j ? -2 : 2), b.hero.position[1] + 5, 0] }); b.cls.set(id, cls); return id; });
      b.current = ids[0]; b.hit(1, ids[0]); b.run(200); const was = b.d(); b.hit(1, ids[1]); b.run(1000);
      b.hit(1, ids[0]); b.hit(1, ids[1]); b.run(800); ids.forEach(id => b.kill(id)); b.run(400);
      return was;
    };
    let inExec = 0;
    for (let k = 0; k < 12; k++) if (pair(1039, 1002).exec) inExec++;
    assert.ok(inExec >= 3, `nonvacuous: a foe struck inside an execution ${inExec}`);
    let inIns = false;
    for (let k = 0; k < 12 && !inIns; k++) inIns = pair(1002, 1039).insert !== null; // (once: a boss struck later is a bug of the product's own)
    assert.ok(inIns, 'nonvacuous: a boss struck inside an insert');
    let soon = 0; // a boss struck 100 ms after an insert's end
    for (let k = 0; k < 12 && soon < 2; k++) {
      const h = b.hero.position; b.teleport(h[0] + 20, h[1]); b.run(300);
      const a = b.next++, boss = b.next++; b.mobs.set(a, { position: [b.hero.position[0] + 2, b.hero.position[1] + 5, 0] }); b.cls.set(a, 1002); b.current = a; b.hit(1, a); b.run(FRAME);
      if (b.d().insert) { while (b.d().insert) b.run(FRAME); b.run(100); b.mobs.set(boss, { position: [b.hero.position[0] - 2, b.hero.position[1] + 5, 0] }); b.cls.set(boss, 1039); b.hit(1, boss); soon++; }
      b.run(800); b.kill(a); if (b.mobs.has(boss)) b.kill(boss); b.run(400);
    }
    assert.equal(soon, 2, 'nonvacuous: a boss struck right after an insert');
    quiet(b);
  }],
  ['R22 the next prey is another monster INSERT.near-far cells off (not one nearer or farther, never the foe in hand)', mod => {
    const ring = r => { // a monster r cells off the hero while it fights the ones coming to it (no other monster about)
      const w = hunt(mod, { ahead: false }); for (const id of [2, 3, 4, 5, 6]) w.mobs.delete(id);
      for (let i = 0; i < 14; i++) { const h = w.hero.position, id = 900 + i; w.mobs.set(id, { position: [h[0], h[1] + r, 0] }); w.cls.set(id, 1002); w.near(); w.mobs.delete(id); }
      return w.inserts.filter(i => i.kind === 'bystander').map(i => i.eye);
    };
    for (const r of [mod.INSERT.near + 0.5, mod.INSERT.far - 0.5]) { const by = ring(r); assert.ok(by.length >= 2 && by.every(e => e >= 900), `${r} cells: it watches ${by.join(' ')}`); }
    for (const r of [mod.INSERT.near - 0.5, mod.INSERT.far + 1.7]) assert.deepEqual(ring(r), [], `${r} cells: none`);
    const b = watch(mod, combo(mod, { kit: 'bow', density: 'mid', eye: () => 1.5 })); b.start(); // a bow's foe 5.4 cells off, another 7.6
    for (let i = 0; i < 40; i++) { const h = b.hero.position, id = 950 + i; b.mobs.set(id, { position: [h[0] + 17, h[1] + 7, 0] }); b.cls.set(id, 1002); b.hop({ ttk: 2000, after: 400, at: [2, 5] }); b.mobs.delete(id); }
    const by = b.inserts.filter(i => i.kind === 'bystander');
    assert.ok(by.length >= 2 && by.every(i => i.eye >= 950), `a bow: the other one, never its foe ${by.map(i => `${i.eye}/${i.foe}`).join(' ')}`);
  }],
  ['R21/R22 a blade\'s new composition is cut in when the ration has had no cut for 10 s, else moved to (a fight too short for an insert: the director\'s own cuts alone)', mod => {
    const w = hunt(mod);
    for (let i = 0; i < 24; i++) w.monster({ blows: 2 });
    assert.ok(w.d().fast && w.inserts.length === 0 && w.compMoves.length >= 3, `nonvacuous: ${w.compMoves.length} moved, ${kinds(w).join(' ')}`);
    assert.ok(w.compCuts >= 2, `cut in on an empty ration: ${w.compCuts}`);
    for (const t of w.compMoves) assert.ok(w.rationed.some(c => c <= t && c > t - 10000), `moved to at ${t}: a cut in the 10 s before ${w.rationed.join(' ')}`);
  }],
  ['R22 第 9 點 a kill guessed only once the blows reach the most the class\'s HP can be: 150+100+100 kills one (its HP 250-350), so 100+100+100 may not: the kill\'s effect waits for the fourth number', mod => {
    const w = combo(mod, { kit: 'gun', density: 'high' }); w.start();
    const fight = dmgs => {
      const h = w.hero.position; w.teleport(h[0] + 20, h[1]); w.run(300);
      const foe = w.next++, at = []; w.mobs.set(foe, { position: [w.hero.position[0] + 2, w.hero.position[1] + 3, 0] }); w.cls.set(foe, 1002);
      for (const dmg of dmgs) { at.push(w.tick + 300); w.director.event({ e: 'act', s: 1, t: foe, ty: 0, amo: 300, dmo: 200, dmg, dmg2: 0, div: 1 }, w.tick); w.run(200); }
      w.run(550); w.kill(foe); w.run(200);
      return w.fx.filter(f => f.kind === 'kill' && f.data.id === foe).map(f => f.tick - at.at(-1));
    };
    fight([150, 100, 100]);
    const off = fight([100, 100, 100, 100]);
    assert.ok(off.length === 1 && Math.abs(off[0]) <= 50, `one kill effect, with the fourth number: ${off.join(' ')} ms off`);
  }],
  ['R22 第 7 點 (12/08 user, 真機: 鏡頭至少要看到怪物跟角色吧): every kit for 60 s, every view with a foe holds the hero and the foe inside the safe box on >= 95 % of the frames (every cut: all, world()); the gunslinger’s executions (the drop over the fallen, the user’s shot) too; an eye of its own at most 1.5 s', mod => {
    const ratio = w => w.framed.ok / Math.max(1, w.framed.n);
    const m = hunt(mod); for (let i = 0; i < 20; i++) m.monster();
    assert.ok(m.framed.n > 1000 && ratio(m) >= 0.95, `a blade: ${(ratio(m) * 100).toFixed(1)} % of ${m.framed.n} ${JSON.stringify(m.framed.miss)}`);
    for (const kit of ['gun', 'bow', 'magic']) {
      const w = combo(mod, { kit, density: 'high', eye: () => 1.5 }); w.start();
      for (let i = 0; i < 30; i++) w.hop({ ttk: kit === 'gun' ? 600 : 2000, after: kit === 'gun' ? 900 : 400, at: [i % 2 ? 3 : -3, 7] });
      assert.ok(w.framed.n > 1000 && ratio(w) >= 0.95, `${kit}: ${(ratio(w) * 100).toFixed(1)} % of ${w.framed.n} ${JSON.stringify(w.framed.miss)}`);
      if (kit === 'gun') assert.ok(w.execs.length >= 3, `nonvacuous: the gunslinger's executions ${w.execs.map(e => e.kind).join(' ')}`);
      for (const i of Object.keys(w.d().inserts)) assert.ok(i !== 'fpv' || mod.INSERTS.fpv.maxMs <= 1500, 'its own eye 1.5 s at most');
    }
    assert.ok(mod.INSERTS.pov.maxMs <= 1500 && mod.INSERTS.fpv.maxMs <= 1500, 'an eye of its own: 1.5 s at most');
    // the public site's gunslinger outside 連殺 (R22 實掛 74 %): a foe 8-10 cells off any way round, two shots 0.4 s apart, dead 0.3 s on, the next at once
    const g = world(mod, { kit: () => 'gun' }).start(); g.run(3000);
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let k = 10; k < 60; k++) {
      const h = g.hero.position, a = rnd() * Math.PI * 2, r = 8 + rnd() * 2; g.mobs.set(k, { position: [h[0] + Math.cos(a) * r, h[1] + Math.sin(a) * r, 0] });
      g.hit(1, k); g.run(400); g.hit(1, k); g.run(300); g.kill(k); g.run(rnd() * 400);
    }
    assert.ok(g.framed.n > 1000 && ratio(g) >= 0.95, `a gunslinger's foe a second, 8-10 cells off: ${(ratio(g) * 100).toFixed(1)} % of ${g.framed.n} ${JSON.stringify(g.framed.miss)}`);
  }],
  ['R22 第 9 點 (12/08 user 錄影: 命中特效慢半拍; 特效要想辦法跟著數字同時出現): a blow’s effects come with its number (the event + attackMT, Legacy’s Damage.add time), a kill’s with the killing blow’s number once its class’s HP is known (the death comes 550 ms later, as on the phone): <= 50 ms apart, at x1 and x2 speed, through the executions’ slow motion and the cuts; the number never held back; one kill effect each', mod => {
    const sync = ({ kit, amo, gap, lag, speed }) => {
      const w = combo(mod, { kit, density: 'high' });
      for (let i = 0; i < 3; i++) w.teleport(200 + i * 10, 100);
      w.start();
      const numbers = [], killing = new Map();
      let cutsIn = 0;
      for (let i = 0; i < 14; i++) {
        const h = w.hero.position; w.teleport(h[0] + 20, h[1]); w.run(300 / speed);
        const foe = w.next++; w.mobs.set(foe, { position: [w.hero.position[0] + 2, w.hero.position[1] + 3, 0] }); w.cls.set(foe, 1002);
        for (let b = 0; b < 3; b++) {
          const at = w.tick + amo / speed;
          w.director.event({ e: 'act', s: 1, t: foe, ty: b === 1 ? 10 : 0, amo: amo / speed, dmo: 200, dmg: 100, dmg2: 0, div: 1 }, w.tick);
          numbers.push({ at, foe }); if (b === 2) killing.set(foe, at);
          const cuts = w.d().cuts; w.run(gap / speed); if (w.d().cuts !== cuts && w.fx.some(f => f.kind === 'shot' && f.data.id === foe && f.tick >= at - 50)) cutsIn++;
        }
        w.run(lag / speed); w.kill(foe); w.run(200 / speed);
      }
      const off = (f, list) => Math.min(...list.filter(n => n.foe === f.data.id).map(n => Math.abs(f.tick - n.at)));
      for (const kind of ['shot', 'crit']) for (const f of w.fx.filter(x => x.kind === kind)) assert.ok(off(f, numbers) <= 50, `${kit} x${speed}: a ${kind} effect ${off(f, numbers)} ms off its number`);
      const kills = w.fx.filter(x => x.kind === 'kill');
      assert.equal(kills.length, 14, `${kit} x${speed}: one kill effect each`);
      const late = kills.filter(f => Math.abs(f.tick - killing.get(f.data.id)) > 50).map(f => f.data.id);
      assert.deepEqual(late, [kills[0].data.id], `${kit} x${speed}: only the first of the class (its HP not known yet) waits for the death: ${late.join(' ')}`);
      return { execs: w.execs.length, big: kills.filter(f => f.data.big).length, cutsIn, shots: w.fx.filter(x => x.kind === 'shot').length };
    };
    const runs = [sync({ kit: 'gun', amo: 300, gap: 200, lag: 550, speed: 1 }), sync({ kit: 'gun', amo: 300, gap: 200, lag: 550, speed: 2 }), sync({ kit: 'bow', amo: 450, gap: 600, lag: 550, speed: 1 })];
    for (const r of runs) assert.ok(r.shots >= 42, `every blow has its effect: ${JSON.stringify(r)}`);
    assert.ok(runs.some(r => r.execs > 0 && r.big > 0) && runs.some(r => r.cutsIn > 0), `nonvacuous: an execution's kill and a cut between a blow and its number: ${JSON.stringify(runs)}`);
  }],
];
