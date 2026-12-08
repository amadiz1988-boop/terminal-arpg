// G8L-211 沉浸模式 包 2 (R16b / R17; DESIGN-CINEMA v3 §3.4 近戰組・法系組, §4): every kit's own 連殺 — its hops and its four executions — on the
// same engine as the gunslinger's (odin-immersive-combo-rules.mjs, whose combo() world and its frame-by-frame LIMITS checks every scenario here
// runs on). Run by test-g211-odin-immersive.mjs and its mutants (test-g211-odin-immersive-mutations.mjs).
// Expected values: the kinds' names and beats are §3.4's tables (斜劈 剪影 壓頂; 天降 逆光 拉焦點名; the bow's: 正面拉弓 -> 第一人稱看命中 R2f, 順箭,
// 鷹眼); the split is every kit's fourth (§3.4 「三組共用」); the engine's numbers are 包 1's (1.9 s, 0.5 s beats, 0.56 s tail, 90 ms of dark).
import assert from 'node:assert/strict';
import { FRAME, turn } from './odin-immersive-rules.mjs';
import { combo, HOLD_HOPS } from './odin-immersive-combo-rules.mjs';

const KINDS = { gun: ['shoulder', 'slash', 'muzzle', 'split'], bow: ['draw', 'arrow', 'hawk', 'split'], melee: ['cleave', 'silhouette', 'crush', 'split'], magic: ['skyfall', 'backlight', 'rack', 'split'] };
// §3.4: 斜劈 speed lines along the blow and an impact frame; 剪影 and 逆光 an impact frame (衝擊格); 順箭 the lines along the arrow; the rest 集中線.
const LOOKS = { draw: 'radial', arrow: 'streak', hawk: 'radial', cleave: 'streak impact', silhouette: 'impact', crush: 'radial', skyfall: 'radial', backlight: 'impact', rack: 'radial' };
// §3.4: 天降 the bars close from all four sides; 斜劈 a parallelogram along the blow; 剪影／逆光 a trapezoid; 壓頂 and 天降 and 鷹眼 shut on the kill and open.
const BARS = { draw: ['wedge'], arrow: ['wedge', 'para'], hawk: ['para'], cleave: ['para'], silhouette: ['trap'], crush: ['para'], skyfall: ['iris'], backlight: ['trap'], rack: ['wedge', 'para'] };
const SHUTS = new Set(['hawk', 'crush', 'skyfall']), ONE_VIEW = new Set(['arrow', 'rack']);
const EXEC_MAX = 1900, BEAT = 500, TAIL = 560, DARK = 90, LAND_QUIET = 250, GAP_HIGH = 4000;
const sorted = list => [...list].sort((a, b) => a.localeCompare(b));
// Three wings in, the class's rhythm learnt (3 kills at 600 ms): a world ready for executions.
function ready(mod, kit, opts = {}) {
  const w = combo(mod, { kit, ...opts });
  for (let i = 0; i < 3; i++) w.teleport(200 + i * 10, 100);
  w.start(); w.run(500);
  for (let i = 0; i < 3; i++) w.hop();
  w.execs.length = 0;
  return w;
}
// Hops until the kind comes (its foe shot at, at a 2 / 5 offset); the others are finished off. Returns the foe, or null.
function until(w, kind, tries = 40) {
  for (let i = 0; i < tries; i++) {
    const h = w.hero.position; w.teleport(h[0] + 20, h[1]); w.run(300);
    const foe = w.next++; w.mobs.set(foe, { position: [w.hero.position[0] + 2, w.hero.position[1] + 5, 0] }); w.cls.set(foe, 1002);
    w.fx.length = 0; w.hit(1, foe); w.run(FRAME);
    if (w.d().exec === kind) return foe;
    w.kill(foe); w.run(1500);
  }
  return null;
}

export const KIT_RULES = [
  ['包 2 hops: each kit draws its own four compositions (shuffled, never twice running, all come; each held for 3 landings, R20); a blade\'s are lower and nearer than the gun\'s, a caster\'s higher and wider', mod => {
    const mean = (list, key) => list.reduce((s, r) => s + r[key], 0) / list.length;
    for (const kit of ['gun', 'bow', 'melee', 'magic']) {
      const own = mod.KIT_HOPS[kit].map(r => r.id), w = combo(mod, { kit, cls: 0 });
      assert.equal(new Set(own).size, kit === 'melee' ? 5 : 4, `${kit}: four compositions (R22: a blade five, the left shoulder added)`);
      for (let i = 0; i < 3; i++) w.teleport(200 + i * 10, 100);
      w.start();
      const comps = [w.d().hop];
      for (let i = 0; i < 16; i++) {
        const h = w.hero.position; w.teleport(h[0] + 20, h[1]); w.run(FRAME);
        comps.push(w.d().hop);
        const id = w.next++; w.mobs.set(id, { position: [w.hero.position[0] + 1, w.hero.position[1] + 2, 0] });
        w.run(300); w.hit(1, id); w.run(500); w.kill(id); w.run(400);
        if (kit === 'melee') comps.push(w.d().hop); // R21: the one its kill drew
      }
      assert.deepEqual(sorted(new Set(comps)), sorted(own), `${kit}: its own, every one: ${comps.join(' ')}`);
      if (kit === 'melee') continue; // R21: a blade's kill draws its next composition (MELEE; its own rule below), so its landings are not runs of 3
      for (let i = 1; i < comps.length; i++) { // R20: one composition for 3 landings, then the next, never the same twice running
        if (i % HOLD_HOPS) assert.equal(comps[i], comps[i - 1], `${kit}: held for 3 landings: ${comps.join(' ')}`);
        else assert.notEqual(comps[i], comps[i - 1], `${kit}: twice running`);
      }
    }
    { // a kit the director does not know (bare hands, a book): a blade's
      const w = combo(mod, { kit: 'fist', cls: 0 });
      for (let i = 0; i < 3; i++) w.teleport(200 + i * 10, 100);
      w.start();
      assert.ok(mod.KIT_HOPS.melee.some(r => r.id === w.d().hop), `bare hands: ${w.d().hop}`);
    }
    assert.deepEqual(mod.KIT_HOPS.bow, mod.KIT_HOPS.gun, 'the bow is the gun\'s rhythm: the same compositions');
    const [gun, melee, magic] = ['gun', 'melee', 'magic'].map(kit => mod.KIT_HOPS[kit]);
    assert.ok(mean(melee, 'p') < mean(gun, 'p') + 1 && mean(melee, 'z') < mean(gun, 'z') && Math.max(...melee.map(r => Math.abs(r.off))) > Math.max(...gun.map(r => Math.abs(r.off))), 'a blade: low, near, side on');
    assert.ok(mean(magic, 'p') > mean(gun, 'p') && mean(magic, 'z') > mean(gun, 'z'), 'a caster: higher and wider');
  }],
  ['包 2 executions: each kit has its own four (the split shared), shuffled, never twice running, never another kit\'s; the gap and the landing\'s quiet kept', mod => {
    for (const [kit, kinds] of Object.entries(KINDS)) {
      assert.deepEqual(sorted(Object.keys(mod.KIT_EXECUTIONS[kit])), sorted(kinds), `${kit}: §3.4's four`);
      const w = ready(mod, kit, { density: 'high' });
      for (let i = 0; i < 44; i++) w.hop();
      const seen = w.execs.map(e => e.kind);
      assert.deepEqual(sorted(new Set(seen)), sorted(kinds), `${kit}: every one of its own comes: ${seen.join(' ')}`);
      for (let i = 1; i < seen.length; i++) assert.notEqual(seen[i], seen[i - 1], `${kit}: twice running: ${seen.join(' ')}`);
      for (let i = 1; i < w.execs.length; i++) assert.ok(w.execs[i].tick - w.execs[i - 1].tick >= GAP_HIGH, `${kit}: 4 s apart`);
      assert.ok(w.execs.every(e => e.sinceLand >= LAND_QUIET), `${kit}: never in a landing's first 250 ms`);
      const plain = w.fx.filter(f => f.kind === 'kill' && !f.data.big);
      assert.ok(plain.length > 0 && plain.every(f => f.data.look === null), `${kit}: a plain kill has no execution's look`);
    }
    // a kit changed between hops: the next draw is the new kit's own (its own bag), and a reduced motion caster has the split only
    let kit = 'gun';
    const w = ready(mod, 'gun', { density: 'high', kit: () => kit });
    for (let i = 0; i < 20 && w.execs.length < 1; i++) w.hop(); // one of the gun's drawn: three of its kinds left in its bag
    assert.equal(w.execs.length, 1);
    kit = 'melee'; w.execs.length = 0;
    for (let i = 0; i < 24; i++) w.hop();
    assert.ok(w.execs.length >= 3 && w.execs.every(e => KINDS.melee.includes(e.kind)), `after the change: ${w.execs.map(e => e.kind).join(' ')}`);
    const r = ready(mod, 'magic', { reduced: () => true });
    for (let i = 0; i < 20; i++) r.hop();
    assert.ok(r.execs.length >= 3 && r.execs.every(e => e.kind === 'split'), 'reduced motion: the split only');
  }],
  ['包 2 every new kind: no kill ends it by 1.9 s, the lens and focus back; a kill is the big one with its look, a second view only after the first\'s 0.5 s (90 ms of dark between for the ones that shut), the end 0.56 s on', mod => {
    for (const kit of ['bow', 'melee', 'magic']) for (const kind of KINDS[kit].filter(k => k !== 'split')) {
      const n = ready(mod, kit); // no kill
      let start = null, end = null;
      assert.ok(until(n, kind) !== null, `${kind} came`);
      start = n.tick;
      n.run(2500, tick => { if (end === null && !n.d().exec) end = tick; });
      assert.ok(end !== null && end - start <= EXEC_MAX + FRAME * 2, `${kind}: no kill, ended after ${end - start} ms`);
      assert.deepEqual([n.director.optics().fov, n.director.optics().dof.strength, n.director.optics().damage === 0.45], [15, 0, false], `${kind}: the lens, the focus, the numbers back (the hop's own scale)`);
      assert.ok(BARS[kind].includes(n.fx.find(f => f.kind === 'bars')?.data.shape), `${kind}: bars ${JSON.stringify(n.fx.find(f => f.kind === 'bars')?.data)}`);
      assert.ok(n.fx.every(f => f.kind !== 'shut'), `${kind}: nothing shuts without a kill`);
      if (kind === 'draw') assert.ok(n.d().shots['combo.exec-draw-pov'] >= 1, 'draw: behind the bow at 0.5 s, kill or not');

      const k = ready(mod, kit); // the kill 600 ms in
      const foe = until(k, kind);
      const entry = k.tick, views = [[k.tick, k.d().shot]];
      k.run(600, () => { if (k.d().shot !== views.at(-1)[1]) views.push([k.tick, k.d().shot]); });
      const killAt = k.tick, zoomAtKill = k.camera.zoomFinal; k.kill(foe);
      let least = zoomAtKill;
      if (ONE_VIEW.has(kind)) { k.run(300, () => { least = Math.min(least, k.camera.zoomFinal); }); assert.ok(least < zoomAtKill * 0.97, `${kind}: the kill's zoom punch (${least} / ${zoomAtKill})`); }
      const kill = k.fx.filter(f => f.kind === 'kill').at(-1).data;
      assert.deepEqual([kill.big, kill.look], [true, LOOKS[kind]], `${kind}: its kill`);
      let ended = null;
      k.run(1500, tick => { if (k.d().exec && k.d().shot !== views.at(-1)[1]) views.push([tick, k.d().shot]); if (ended === null && !k.d().exec) ended = tick; });
      const inner = views.filter(([, id]) => id.startsWith('exec-'));
      assert.equal(new Set(inner.map(([, id]) => id)).size, ONE_VIEW.has(kind) ? 1 : 2, `${kind}: views ${JSON.stringify(inner)}`);
      if (inner.length > 1) {
        assert.ok(inner[1][0] - entry >= BEAT - FRAME, `${kind}: the second view ${inner[1][0] - entry} ms after the entry`);
        if (kind !== 'draw') assert.ok(inner[1][0] >= killAt, `${kind}: the second view comes with the kill`);
      }
      if (!SHUTS.has(kind)) assert.ok(k.fx.every(f => f.kind !== 'shut'), `${kind}: its bars do not shut`);
      if (SHUTS.has(kind)) {
        const shut = k.fx.filter(f => f.kind === 'shut');
        assert.deepEqual(shut.map(f => f.data.value), [1, 0], `${kind}: shut then open`);
        assert.ok(shut[0].tick - killAt <= FRAME && shut[1].tick - killAt >= DARK && Math.abs(shut[1].tick - inner[1][0]) <= FRAME, `${kind}: shut ${shut[0].tick - killAt} ms after the kill, dark ${shut[1].tick - killAt} ms, opened on the second view (${inner[1][0] - killAt}; views are seen one frame late)`);
      }
      assert.ok(ended - killAt >= TAIL && ended - killAt <= Math.max(TAIL, BEAT + DARK) + FRAME * 3, `${kind}: ended ${ended - killAt} ms after the kill`);
      assert.deepEqual([k.director.optics().fov, k.director.optics().dof.strength], [15, 0], `${kind}: the lens back`);
    }
  }],
  ['包 2 a caster\'s cast is its first move: a cast at a new foe sets the hop\'s bearing and opens an execution before any blow; its time to kill counts from the cast, seen while off too', mod => {
    const cast = (w, t, ms = 500) => w.director.event({ e: 'cast', s: 1, t, ms }, w.tick);
    const skl = (w, t) => w.director.event({ e: 'skl', s: 1, t }, w.tick);
    const caster = (fromCast, opts = {}) => { // one hop: cast 300 ms after landing, the bolt at fromCast - 100, the kill at fromCast
      const w = opts.w;
      const h = w.hero.position; w.teleport(h[0] + 20, h[1]); w.run(300);
      const foe = w.next++; w.mobs.set(foe, { position: [w.hero.position[0] + (opts.at?.[0] ?? -4), w.hero.position[1] + (opts.at?.[1] ?? 4), 0] }); w.cls.set(foe, 1002);
      cast(w, foe); w.run(FRAME);
      const atCast = { exec: w.d().exec, yaw: w.camera.angleFinal[1], hop: w.d().hop };
      w.run(fromCast - 100 - FRAME); skl(w, foe); w.run(100); w.kill(foe); w.run(1200);
      return { foe, atCast };
    };
    const w = combo(mod, { kit: 'magic', density: 'high' });
    for (let i = 0; i < 3; i++) w.teleport(200 + i * 10, 100);
    w.start(); w.run(500);
    const aimed = caster(900, { w, at: [-5, 5] });
    const row = mod.KIT_HOPS.magic.find(r => r.id === aimed.atCast.hop);
    assert.ok(turn(aimed.atCast.yaw, mod.yawFacing(-5, 5) + row.off) < 0.01, 'the cast set the bearing');
    for (let i = 0; i < 2; i++) caster(900, { w });
    w.execs.length = 0;
    const opened = caster(900, { w });
    assert.ok(opened.atCast.exec !== null && KINDS.magic.includes(opened.atCast.exec), `an execution at the cast: ${opened.atCast.exec}`);
    // 1.3 s from the cast (the bolt 0.1 s before the kill): from the cast it is too slow; were it counted from the bolt it would not be
    const slow = combo(mod, { kit: 'magic', density: 'high' });
    for (let i = 0; i < 3; i++) slow.teleport(200 + i * 10, 100);
    slow.start(); slow.run(500);
    for (let i = 0; i < 8; i++) caster(1300, { w: slow });
    assert.deepEqual(slow.execs, [], 'counted from the cast');
    // learnt while off: three casts and kills at 0.9 s, then on with the rhythm: the first cast opens one
    const off = combo(mod, { kit: 'magic', density: 'high' });
    for (let i = 0; i < 3; i++) { const id = off.next++; off.mobs.set(id, { position: [102, 104, 0] }); off.cls.set(id, 1002); cast(off, id); off.tick += 800; skl(off, id); off.tick += 100; off.kill(id); off.tick += 300; }
    for (let i = 0; i < 3; i++) off.teleport(200 + i * 10, 100);
    off.start(); off.run(500);
    const first = caster(900, { w: off });
    assert.ok(first.atCast.exec !== null, 'the rhythm learnt while off');
    const offSlow = combo(mod, { kit: 'magic', density: 'high' }); // while off too it counts from the cast: 1.3 s is too slow
    for (let i = 0; i < 3; i++) { const id = offSlow.next++; offSlow.mobs.set(id, { position: [102, 104, 0] }); offSlow.cls.set(id, 1002); cast(offSlow, id); offSlow.tick += 1200; skl(offSlow, id); offSlow.tick += 100; offSlow.kill(id); offSlow.tick += 300; }
    for (let i = 0; i < 3; i++) offSlow.teleport(200 + i * 10, 100);
    offSlow.start(); offSlow.run(500);
    assert.equal(caster(900, { w: offSlow }).atCast.exec, null, 'learnt while off from the cast');
    // someone else's cast at a foe is not the hero's; a pick-up after the landing (the hero's own act, at an item) sets no bearing: the cast does
    const other = combo(mod, { kit: 'magic', density: 'high' });
    for (let i = 0; i < 3; i++) other.teleport(200 + i * 10, 100);
    other.start(); other.run(500);
    { const h0 = other.hero.position; other.teleport(h0[0] + 20, h0[1]); other.run(300); }
    const foe = other.next++; other.mobs.set(foe, { position: [other.hero.position[0] - 5, other.hero.position[1] + 5, 0] });
    const yaw0 = other.camera.angleFinal[1]; other.director.event({ e: 'cast', s: 7, t: foe, ms: 500 }, other.tick); other.run(FRAME);
    assert.ok(turn(yaw0, other.camera.angleFinal[1]) < 1e-9, 'a cast by someone else turns nothing');
    other.director.event({ e: 'act', s: 1, t: 999, ty: 1 }, other.tick); other.run(FRAME); cast(other, foe); other.run(FRAME);
    const row2 = mod.KIT_HOPS.magic.find(r => r.id === other.d().hop);
    assert.ok(turn(other.camera.angleFinal[1], mod.yawFacing(-5, 5) + row2.off) < 0.01, 'the pick-up set nothing: the cast did');
    // a cast at the hero itself (a buff) is no first move
    const buff = combo(mod, { kit: 'magic', density: 'high' });
    for (let i = 0; i < 3; i++) buff.teleport(200 + i * 10, 100);
    buff.start(); buff.run(500);
    const h = buff.hero.position; buff.teleport(h[0] + 20, h[1]); buff.run(300);
    const yaw = buff.camera.angleFinal[1]; buff.director.event({ e: 'cast', s: 1, t: 1, ms: 500 }, buff.tick); buff.run(FRAME);
    assert.ok(turn(yaw, buff.camera.angleFinal[1]) < 1e-9 && buff.d().exec === null, 'a buff turns nothing');
    const prey = buff.next++; buff.mobs.set(prey, { position: [buff.hero.position[0] - 5, buff.hero.position[1] + 5, 0] }); cast(buff, prey); buff.run(FRAME);
    assert.ok(turn(buff.camera.angleFinal[1], mod.yawFacing(-5, 5) + mod.KIT_HOPS.magic.find(r => r.id === buff.d().hop).off) < 0.01, 'the buff set nothing: the cast at the prey did');
    // outside 連殺 (the per-monster director) a blow learns, and nothing of 連殺 shows: no critical's word, no kick
    const slowKit = combo(mod, { kit: 'magic' }).start();
    slowKit.mobs.set(2, { position: [102, 100, 0] }); slowKit.hit(1, 2, 10); slowKit.run(FRAME);
    assert.deepEqual([slowKit.d().fast, slowKit.fx.filter(f => f.kind === 'crit').length, slowKit.fx.filter(f => f.kind === 'shot').length], [false, 0, 1], 'per monster: the shot, no 連殺 critical');
  }],
  ['R22 (中控 12/08) the three kinds by how the hero fights, its weapon only until then: a hero whose weapon is a blade (150123, a mage bare-handed) that casts is a caster (its hops, its executions); a plain blow gives it back to its weapon', mod => {
    const w = combo(mod, { kit: 'melee', density: 'high' });
    for (let i = 0; i < 3; i++) w.teleport(200 + i * 10, 100);
    w.start(); w.run(500);
    const own = kit => new Set(mod.KIT_HOPS[kit].map(r => r.id)), landed = [], execs = new Set();
    for (let i = 0; i < 12; i++) {
      const h = w.hero.position; w.teleport(h[0] + 20, h[1]); w.run(300);
      if (i > 0) landed.push(w.d().hop); // drawn on landing: the casts before it decide
      const foe = w.next++; w.mobs.set(foe, { position: [w.hero.position[0] - 4, w.hero.position[1] + 4, 0] }); w.cls.set(foe, 1002);
      w.director.event({ e: 'cast', s: 1, t: foe, ms: 500 }, w.tick); w.run(FRAME);
      if (w.d().exec) execs.add(w.d().exec);
      w.run(400); w.director.event({ e: 'skl', s: 1, t: foe }, w.tick); w.run(100); w.kill(foe); w.run(1200);
    }
    assert.ok(landed.every(id => own('magic').has(id)), `a caster's hops: ${landed.join(' ')}`);
    assert.ok(execs.size >= 1 && [...execs].every(k => KINDS.magic.includes(k)), `a caster's executions: ${[...execs].join(' ')}`);
    const after = [];
    for (let i = 0; i < 8; i++) { w.hop(); after.push(w.d().hop); }
    assert.ok(after.slice(1).every(id => own('melee').has(id)), `the plain blow: its weapon's (a blade's) again: ${after.join(' ')}`);
  }],
];
