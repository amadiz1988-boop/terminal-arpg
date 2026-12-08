// G8L-211 沉浸模式 包 1 連殺模式: the director's rules for the ranged kit's 連殺 (DESIGN-CINEMA v3 §3.1-§3.5), as a table of public-entry scenarios
// over a module, run by test-g211-odin-immersive.mjs and its mutants (test-g211-odin-immersive-mutations.mjs) after the first period's table
// (odin-immersive-rules.mjs, whose world() and its frame-by-frame LIMITS checks every scenario here runs on).
import assert from 'node:assert/strict';
import { world, FRAME, turn } from './odin-immersive-rules.mjs';

// 包 1 連殺模式 (DESIGN-CINEMA v3 §3): a gunslinger flying and one-shotting. The world's fx / hide calls are kept; every foe is of class `cls`.
// The rule's own numbers: enter at a median kill gap <= 1500 ms (last 3) or 3 teleports in 10 s; executions 4 / 7 / 12 s apart by density, only
// for a class whose median first shot -> kill (>= 3 seen) is <= 1200 ms, not in a landing's first 250 ms, not with 3 attackers or low HP.
const LAND_QUIET = 250, EXEC_MAX = 1900, LOOK_CPS = 9, PUSH_MAX = 0.12, GAPS = { low: 12000, mid: 7000, high: 4000 };
const KINDS = ['shoulder', 'slash', 'muzzle', 'split'];
export const HOLD_HOPS = 3; // R20 (12/08 中控): 同一構圖維持 3 跳（約 4～5 秒）才換
export function combo(mod, { kit = 'gun', cls = 1002, density = 'high', ...extra } = {}) {
  const w = world(mod, { first: 'classic', kit: typeof kit === 'function' ? kit : () => kit, classOf: id => w.cls.get(id) ?? 0, density: () => w.density, hpLow: () => w.low,
    fx: (kind, data) => w.fx.push({ kind, data, tick: w.tick }), hide: (id, on) => w.hidden.push([id, on]), ...extra });
  Object.assign(w, { cls: new Map(), density, low: false, fx: [], hidden: [], next: 100, landAt: 0, execs: [] });
  const teleport = w.teleport;
  const start = w.start; // switching on in the mode is a cut to the hop's composition, landed by the first frame
  w.start = () => { start(); w.tick += FRAME; w.director.frame(w.tick); w.seen = w.d(); return w; };
  w.teleport = (x, y) => { w.landAt = w.tick; teleport(x, y); };
  w.after = (d, d0) => { if (d.exec && d.exec !== d0.exec) w.execs.push({ kind: d.exec, tick: w.tick, sinceLand: w.tick - w.landAt }); };
  // One fly wing: land, the first shot after `wait`, a second at half the time to kill, the kill, then `after` ms. at: the foe from the hero.
  w.hop = ({ wait = 300, ttk = 600, after = 900, at = [2, 5], of = cls, dies = true } = {}) => {
    const id = w.next++, h = w.hero.position;
    w.teleport(h[0] + 20, h[1]); w.run(wait);
    w.mobs.set(id, { position: [w.hero.position[0] + at[0], w.hero.position[1] + at[1], 0] }); w.cls.set(id, of);
    w.hit(1, id); w.run(ttk / 2); w.hit(1, id); w.run(ttk / 2);
    if (dies) w.kill(id);
    w.run(after);
    return id;
  };
  // Kills while the director is off (or on), `gaps` ms apart, each 600 ms after its first shot, no teleport.
  w.kills = gaps => { for (const gap of [0, ...gaps]) { w.tick += Math.max(0, gap - 600); const id = w.next++; w.mobs.set(id, { position: [102, 104, 0] }); w.cls.set(id, cls); w.hit(1, id); w.tick += 600; w.kill(id); } };
  return w;
}

export const COMBO_RULES = [
  // 包 1 連殺模式 (DESIGN-CINEMA v3 §3.1-§3.5; 12/07 user: 可以直接做了).
  ['連殺 entry: any kit (包 2: a blade and a caster too) at a median kill gap <= 1.5 s (the last 3) or 3 fly wings in 10 s, seen while off; not slower, not on another map', mod => {
    const enters = (kit, gaps) => { const w = combo(mod, { kit }); w.kills(gaps); w.start(); return w.d().fast; };
    assert.equal(enters('gun', [1100, 1100, 1100]), true, 'a gunslinger at 1.1 s');
    assert.equal(enters('bow', [1100, 1100, 1100]), true, 'a bow too');
    assert.equal(enters('melee', [1100, 1100, 1100]), true, '包 2: a blade too');
    assert.equal(enters('magic', [1100, 1100, 1100]), true, '包 2: a caster too');
    assert.equal(enters('melee', [1600, 1600, 1600]), true, 'R21: a blade at 1.6 s is (its own line is 5 s)');
    assert.equal(enters('melee', [5000, 5000, 5000]), true, 'R21: a blade at 5 s is');
    assert.equal(enters('melee', [5100, 5100, 5100]), false, 'R21: a blade at 5.1 s is not');
    assert.equal(enters('magic', [1600, 1600, 1600]), false, 'a caster at 1.6 s is not');
    assert.equal(enters('gun', [1500, 1500, 1500]), true, '1.5 s is in');
    assert.equal(enters('gun', [1600, 1600, 1600]), false, '1.6 s is not');
    assert.equal(enters('gun', [1100, 1600, 1100]), true, 'the median, not the mean or the last');
    assert.equal(enters('gun', [1600, 1100, 1600]), false, 'the median, not the least');
    assert.equal(enters('gun', [1100, 1100]), false, 'three gaps are needed');
    assert.equal(enters('gun', [9000, 1100, 1100, 1100]), true, 'the last three only');
    const wings = (spread, n = 3) => { const w = combo(mod); for (let i = 0; i < n; i++) { w.teleport(200 + i * 10, 100); w.tick += spread; } w.tick -= spread; w.start(); return w.d().fast; };
    assert.equal(wings(4000), true, '3 wings in 8 s');
    assert.equal(wings(5100), false, '3 wings over 10.2 s');
    assert.equal(wings(2000, 2), false, '2 wings');
    const m = combo(mod); m.kills([1100, 1100, 1100]); m.director.map(m.tick, false); m.start();
    assert.equal(m.d().fast, false, 'another map: its own rhythm');
    const on = combo(mod).start();
    on.run(1000);
    assert.equal(on.d().fast, false);
    for (let i = 0; i < 3; i++) { on.teleport(200 + i * 10, 100); on.run(2000); }
    assert.equal(on.d().fast, true, 'the third wing while on');
    assert.match(on.d().shot, /^hop-/);
    on.hero.position = [20, 20, 0]; on.director.map(on.tick, false); on.run(FRAME);
    assert.deepEqual([on.d().fast, on.d().shot, on.d().hop], [false, 'establish', null], 'another map ends it: the establishing shot');
    const off = combo(mod); off.kills([1100, 1100, 1100]); off.start(); off.director.set(false, off.tick);
    assert.deepEqual([off.d().fast, off.director.optics().fov, off.director.optics().damage], [false, 15, 1], 'off gives Legacy its lens back');
  }],
  ['連殺 hop: every fly wing is a world cut; a composition from a shuffle bag (never twice running) is held for 3 landings (R20); inside it nothing turns, the look point <= 9 cells/s, a push in of 12 % at most', mod => {
    const w = combo(mod, { cls: 0 }); // no class: no prediction, no execution
    for (let i = 0; i < 3; i++) w.teleport(200 + i * 10, 100);
    w.start();
    w.draws.push(0.99, 0.99, 0, 0.3); // the bag's last draw and the refill's first would be the same composition were it put back in
    const comps = [w.d().hop];
    let yaw = null, last = w.d().shot, worstLook = 0, most = 0;
    w.after = (d, d0) => {
      if (d.cuts !== d0.cuts) { yaw = null; return; }
      if (yaw === null) { yaw = w.camera.angleFinal[1]; return; }
      assert.ok(turn(yaw, w.camera.angleFinal[1]) < 1e-9, `${d.shot}: a turn inside a hop`);
    };
    for (let i = 0; i < 14; i++) {
      const forced = w.d().forced, rationed = w.d().cuts - w.d().forced, fresh = (i + 1) % HOLD_HOPS === 0, zoomWas = w.camera.zoomFinal; // landing i + 1 (start is 0)
      const h = w.hero.position;
      w.teleport(h[0] + 20, h[1]); w.run(FRAME);
      assert.equal(w.d().forced, forced + 1, 'a landing is the world\'s cut');
      assert.equal(w.d().cuts - w.d().forced, rationed, 'it spends no ration');
      comps.push(w.d().hop);
      if (fresh) assert.notEqual(w.d().hop, last, 'a 4th landing: the next composition');
      else assert.equal(w.d().hop, last, 'inside 3 landings: the same composition');
      last = w.d().hop;
      const row = mod.HOPS.find(r => r.id === w.d().hop), zoom0 = w.camera.zoomFinal;
      if (fresh) assert.equal(zoom0, row.z);
      else assert.ok(Math.abs(zoom0 - zoomWas) / row.z < 0.02, `a held landing goes on with the push: ${zoomWas} -> ${zoom0}`);
      const id = w.next++; w.mobs.set(id, { position: [w.hero.position[0] + 3, w.hero.position[1] + 4, 0] });
      w.run(300); let cutsWere = w.d().cuts, cutLast = false; w.hit(1, id);
      let prev = [w.camera.target.position[0] - w.hero.position[0], w.camera.target.position[1] - w.hero.position[1]];
      w.run(1200, () => {
        const now = [w.camera.target.position[0] - w.hero.position[0], w.camera.target.position[1] - w.hero.position[1]];
        // R22: a cut to frame the foe is no move (run()'s callback sees a frame's camera one callback late: the cut's and the next are left out)
        if (w.d().cuts === cutsWere && !cutLast) worstLook = Math.max(worstLook, Math.hypot(now[0] - prev[0], now[1] - prev[1]) / (FRAME / 1000));
        cutLast = w.d().cuts !== cutsWere; prev = now; cutsWere = w.d().cuts;
        most = Math.max(most, 1 - w.camera.zoomFinal / zoom0);
      });
      w.kill(id); w.run(500);
    }
    { const h = w.hero.position; w.teleport(h[0] + 20, h[1]); w.run(5000); } // a hop with no target: the push stops at 12 %
    assert.ok(Math.abs(w.camera.zoomFinal / mod.HOPS.find(r => r.id === w.d().hop).z - (1 - PUSH_MAX)) < 1e-6, `pushed to ${w.camera.zoomFinal}`);
    const runs = comps.filter((_, k) => k % HOLD_HOPS === 0);
    for (let i = 1; i < runs.length; i++) assert.notEqual(runs[i], runs[i - 1], `the same composition twice running: ${comps.join(' ')}`);
    assert.deepEqual([...new Set(comps)].sort((a, b) => a.localeCompare(b)), mod.HOPS.map(r => r.id).sort((a, b) => a.localeCompare(b)), 'every composition comes');
    assert.ok(worstLook <= LOOK_CPS + 0.01 && worstLook > 1, `the look point ${worstLook.toFixed(2)} cells/s`);
    assert.ok(most <= PUSH_MAX + 0.04 && most > 0.02, `the push in ${(most * 100).toFixed(1)} % (with the kill's punch)`);
  }],
  ['R20 連殺 hop: one composition for 3 landings (about 4-5 s): its bearing, height and push kept, only the teleport own cut and the smooth follow; the 4th lands a new one, never the same twice running; another kit draws its own at once', mod => {
    let kit = 'gun';
    const w = combo(mod, { cls: 0, kit: () => kit });
    for (let i = 0; i < 3; i++) w.teleport(200 + i * 10, 100);
    w.start();
    const DIRS = [[3, 4], [-4, 3], [-3, -4], [4, -3]]; // every target a quarter turn from the last: a re-aim would be past 30 degrees each time
    const seen = [{ hop: w.d().hop, yaw: w.camera.angleFinal[1], pitch: w.camera.angleFinal[0], at: w.tick }];
    const hunt = k => {
      const id = w.next++, [dx, dy] = DIRS[k % DIRS.length];
      w.mobs.set(id, { position: [w.hero.position[0] + dx, w.hero.position[1] + dy, 0] });
      w.run(300); w.hit(1, id); w.run(600); w.kill(id); w.run(500);
      seen.at(-1).end = { yaw: w.camera.angleFinal[1], pitch: w.camera.angleFinal[0], zoom: w.camera.zoomFinal };
    };
    hunt(0);
    for (let k = 1; k < 24; k++) {
      const forced = w.d().forced, rationed = w.d().cuts - w.d().forced, h = w.hero.position;
      w.teleport(h[0] + 20, h[1]); w.run(FRAME);
      assert.equal(w.d().forced, forced + 1, `landing ${k}: the world's cut`);
      assert.equal(w.d().cuts - w.d().forced, rationed, `landing ${k}: no ration spent`);
      seen.push({ hop: w.d().hop, yaw: w.camera.angleFinal[1], pitch: w.camera.angleFinal[0], zoom: w.camera.zoomFinal, at: w.tick });
      const now = seen.at(-1), prev = seen.at(-2);
      if (k % HOLD_HOPS) {
        assert.equal(now.hop, prev.hop, `landing ${k}: inside 3 landings the composition stays`);
        assert.ok(turn(now.yaw, prev.end.yaw) < 1e-9 && now.pitch === prev.end.pitch, `landing ${k}: no turn, no rise: ${JSON.stringify([prev.end, now])}`);
        assert.ok(Math.abs(now.zoom - prev.end.zoom) / now.zoom < 0.02, `landing ${k}: the push goes on: ${prev.end.zoom} -> ${now.zoom}`);
      } else {
        assert.notEqual(now.hop, prev.hop, `landing ${k}: the 4th lands the next composition`);
        assert.equal(now.zoom, mod.HOPS.find(r => r.id === now.hop).z, `landing ${k}: the new composition's own distance`);
      }
      hunt(k);
      if (k % HOLD_HOPS) assert.ok(turn(now.yaw, now.end.yaw) < 1e-9, `landing ${k}: a held landing's target turns nothing (${now.yaw} -> ${now.end.yaw})`);
    }
    const runs = seen.filter((_, k) => k % HOLD_HOPS === 0);
    const span = runs.slice(1).map((r, i) => r.at - runs[i].at);
    assert.ok(span.every(ms => ms >= 4000 && ms <= 5000), `a composition holds about 4-5 s: ${span.join(' ')}`);
    for (let i = 1; i < runs.length; i++) assert.notEqual(runs[i].hop, runs[i - 1].hop, `twice running: ${runs.map(r => r.hop).join(' ')}`);
    assert.deepEqual([...new Set(runs.map(r => r.hop))].sort((a, b) => a.localeCompare(b)), mod.HOPS.map(r => r.id).sort((a, b) => a.localeCompare(b)), 'every composition comes');
    // another kit in the middle of a run: its own composition at the next landing, not the gun's held one
    { const h = w.hero.position; w.teleport(h[0] + 20, h[1]); w.run(FRAME); } // landing 24: a new run
    { const h = w.hero.position; kit = 'melee'; w.teleport(h[0] + 20, h[1]); w.run(FRAME); }
    assert.ok(mod.KIT_HOPS.melee.some(r => r.id === w.d().hop), `another kit: ${w.d().hop}`);
  }],
  ['連殺 hop: the first target inside 1 s puts the line hero -> foe up the screen by one more world cut (only past 30 degrees); a later one turns nothing', mod => {
    const w = combo(mod, { cls: 0 });
    for (let i = 0; i < 3; i++) w.teleport(200 + i * 10, 100);
    w.start(); w.run(500);
    let landings = 1; // start() is the first landing of a run (R20: a run is 3 landings; only its first re-aims)
    const land = () => { const h = w.hero.position; w.teleport(h[0] + 20, h[1]); landings++; };
    const fresh = () => { while (landings % HOLD_HOPS) { land(); w.run(600); } }; // the next landing starts a run
    const aim = (at, wait) => {
      fresh(); land(); w.run(wait);
      const row = mod.HOPS.find(r => r.id === w.d().hop), before = w.camera.angleFinal[1], forced = w.d().forced, id = w.next++;
      w.mobs.set(id, { position: [w.hero.position[0] + at[0], w.hero.position[1] + at[1], 0] });
      w.hit(1, id); w.run(FRAME);
      const want = mod.yawFacing(at[0], at[1]) + row.off;
      w.kill(id); w.run(600);
      return { before, after: w.camera.angleFinal[1], want, forced: w.d().forced - forced };
    };
    const far = aim([-5, -5], 300);
    assert.ok(turn(far.after, far.want) < 0.01 && far.forced === 1, `re-aimed: ${JSON.stringify(far)}`);
    const same = aim([-5, -5], 300);
    assert.ok(turn(same.after, same.before) < 1e-9 && same.forced <= 1, 'the same bearing again: no turn (R22: a cut that frames the foe out of the safe box, part of the landing, may come)');
    { // a second target inside the same second: the hop's bearing is set once
      fresh(); land(); w.run(300);
      const a = w.next++, b = w.next++;
      w.mobs.set(a, { position: [w.hero.position[0] - 5, w.hero.position[1] + 5, 0] }); w.mobs.set(b, { position: [w.hero.position[0] + 5, w.hero.position[1] - 5, 0] });
      w.hit(1, a); w.run(200); const yaw = w.camera.angleFinal[1], forced = w.d().forced;
      w.hit(1, b); w.run(FRAME);
      assert.ok(turn(yaw, w.camera.angleFinal[1]) < 1e-9 && w.d().forced <= forced + 1, 'the second target turns nothing (R22: a cut that frames it, part of the landing, may come)');
      w.kill(a); w.kill(b); w.run(600);
    }
    const late = aim([5, 5], 1100);
    assert.ok(turn(late.after, late.before) < 1e-9 && late.forced <= 1, 'a target after 1 s turns nothing (R22: a cut that frames it may come)');
    const soon = aim([5, -5], 300); // nonvacuous for the late one: the same target inside 1 s does re-aim
    assert.ok(turn(soon.after, soon.want) < 0.01 && soon.forced === 1, `re-aimed inside 1 s: ${JSON.stringify(soon)}`);
  }],
  ['連殺 executions: only for a class seen to die inside 1.2 s (3 kills at least), the density\'s gap kept, never in a landing\'s first 250 ms, the four kinds shuffled, never twice running', mod => {
    const w = combo(mod, { density: 'high' });
    for (let i = 0; i < 3; i++) w.teleport(200 + i * 10, 100);
    w.start(); w.run(500);
    for (let i = 0; i < 3; i++) w.hop();
    assert.deepEqual(w.execs, [], 'no execution before 3 kills of the class are seen');
    for (let i = 0; i < 40; i++) w.hop();
    const kinds = w.execs.map(e => e.kind);
    assert.deepEqual([...new Set(kinds)].sort((a, b) => a.localeCompare(b)), [...KINDS].sort((a, b) => a.localeCompare(b)), `every kind comes: ${kinds.join(' ')}`);
    for (let i = 1; i < kinds.length; i++) assert.notEqual(kinds[i], kinds[i - 1], `the same execution twice running: ${kinds.join(' ')}`);
    for (let i = 1; i < w.execs.length; i++) assert.ok(w.execs[i].tick - w.execs[i - 1].tick >= GAPS.high, 'high: 4 s apart');
    assert.ok(w.execs.every(e => e.sinceLand >= LAND_QUIET), 'never in a landing\'s first 250 ms');
    assert.ok(w.execs.length >= 8, `executions ${w.execs.length}`);
    for (const density of ['mid', 'low']) {
      const d = combo(mod, { density });
      for (let i = 0; i < 3; i++) d.teleport(200 + i * 10, 100);
      d.start(); d.run(500);
      for (let i = 0; i < 40; i++) d.hop();
      assert.ok(d.execs.length >= 3, `${density}: executions ${d.execs.length}`);
      for (let i = 1; i < d.execs.length; i++) assert.ok(d.execs[i].tick - d.execs[i - 1].tick >= GAPS[density], `${density}: ${GAPS[density]} ms apart`);
      assert.ok(d.execs.some((e, i) => i && e.tick - d.execs[i - 1].tick < GAPS[density] + 2500), `${density}: as soon as the gap allows`);
    }
    const early = combo(mod);
    for (let i = 0; i < 3; i++) early.teleport(200 + i * 10, 100);
    early.start(); early.run(500);
    for (let i = 0; i < 20; i++) early.hop({ wait: 200 });
    assert.deepEqual(early.execs, [], 'a first shot 200 ms after landing');
    const slow = combo(mod);
    for (let i = 0; i < 3; i++) slow.teleport(200 + i * 10, 100);
    slow.start(); slow.run(500);
    for (let i = 0; i < 20; i++) slow.hop({ ttk: 1300, after: 300 });
    assert.deepEqual(slow.execs, [], 'a class that takes 1.3 s');
    const mixed = combo(mod);
    for (let i = 0; i < 3; i++) mixed.teleport(200 + i * 10, 100);
    mixed.start(); mixed.run(500);
    for (const ttk of [1300, 1300, 600, 600]) mixed.hop({ ttk, after: 300 });
    assert.deepEqual(mixed.execs, [], '1300 1300 600: the median is 1300');
    mixed.hop();
    assert.equal(mixed.execs.length, 1, '1300 1300 600 600: the median is 950');
  }],
  ['連殺 executions: none in a swarm (3 attackers), under 30 % HP, or with the cut ration spent; reduced motion has the split only; a boss has one at once', mod => {
    const ready = (opts = {}) => { const w = combo(mod, opts); for (let i = 0; i < 3; i++) w.teleport(200 + i * 10, 100); w.start(); w.run(500); for (let i = 0; i < 3; i++) w.hop(); return w; };
    const s = ready();
    for (let i = 0; i < 4; i++) { // 被圍 after the landing: three hit the hero before its first shot
      const h = s.hero.position; s.teleport(h[0] + 20, h[1]);
      s.run(300, tick => { if (tick % 96 < FRAME) for (const id of [3, 4, 5]) s.hit(id, 1); });
      const id = s.next++; s.mobs.set(id, { position: [s.hero.position[0] + 2, s.hero.position[1] + 5, 0] }); s.cls.set(id, 1002);
      s.hit(1, id); s.run(600); s.kill(id); s.run(900);
    }
    assert.deepEqual(s.execs, [], '被圍');
    { // three hit the hero, one of them dies: two are no swarm
      const h = s.hero.position; s.teleport(h[0] + 20, h[1]);
      s.run(300, tick => { if (tick % 96 < FRAME) for (const id of [3, 4, 5]) if (s.mobs.has(id)) s.hit(id, 1); });
      s.director.event({ e: 'out', id: 5, why: 1 }, s.tick); s.run(FRAME);
      const id = s.next++; s.mobs.set(id, { position: [s.hero.position[0] + 2, s.hero.position[1] + 5, 0] }); s.cls.set(id, 1002);
      s.hit(1, id); s.run(FRAME * 2);
      assert.ok(s.d().exec, 'an attacker that died is no attacker');
      s.run(600); s.kill(id); s.run(2000);
      s.execs.length = 0; s.mobs.set(3, { position: [0, 0, 0] }); s.mobs.set(4, { position: [0, 0, 0] }); s.mobs.set(5, { position: [0, 0, 0] });
      for (let i = 0; i < 6; i++) s.hop({ of: 0 }); // the gap (4 s) and the ration (10 s)
    }
    s.hop();
    assert.ok(s.execs.length >= 1, 'alone again');
    const l = ready(); l.low = true;
    for (let i = 0; i < 6; i++) l.hop();
    assert.deepEqual(l.execs, [], 'low HP');
    l.low = false; l.hop();
    assert.equal(l.execs.length, 1, 'HP back');
    const r = ready({ reduced: () => true });
    for (let i = 0; i < 20; i++) r.hop();
    assert.ok(r.execs.length >= 3 && r.execs.every(e => e.kind === 'split'), `reduced motion: ${r.execs.map(e => e.kind).join(' ')}`);
    const b = combo(mod, { boss: cls => cls === 1039, density: 'low' });
    for (let i = 0; i < 3; i++) b.teleport(200 + i * 10, 100);
    b.start(); b.run(500);
    b.hop({ of: 1039, ttk: 3000 });
    assert.equal(b.execs.length, 1, 'a boss: no prediction needed');
    for (let i = 0; i < 4; i++) b.hop({ of: 0 }); // 7.2 s of plain hops: its cuts are out of the ration's 10 s; 11.7 s since the last execution
    b.hop({ of: 1039, ttk: 3000 });
    assert.equal(b.execs.length, 2, 'a boss: no density gap either (low: 12 s)');
    assert.ok(b.execs[1].tick - b.execs[0].tick < GAPS.low, 'inside the gap');
    const c = ready(); // short hops: the ration (held to 3 in 10 s by the harness) is what spaces them
    for (let i = 0; i < 30; i++) c.hop({ after: 200 });
    assert.ok(c.execs.length >= 4, `executions ${c.execs.length}`);
  }],
  ['連殺 executions: a teleport aborts one at once; one whose kill never comes ends by 1.9 s; the kill ends one 0.56 s later; the lens and the numbers come back', mod => {
    const ready = () => { const w = combo(mod); for (let i = 0; i < 3; i++) w.teleport(200 + i * 10, 100); w.start(); w.run(500); for (let i = 0; i < 3; i++) w.hop(); w.execs.length = 0; return w; };
    const t = ready();
    const h = t.hero.position; t.teleport(h[0] + 20, h[1]); t.run(300);
    const id = t.next++; t.mobs.set(id, { position: [t.hero.position[0] + 2, t.hero.position[1] + 5, 0] }); t.cls.set(id, 1002);
    t.hit(1, id); t.run(FRAME * 2);
    assert.ok(t.d().exec, 'an execution started');
    if (t.d().exec !== 'split') assert.equal(t.director.optics().damage, 0.45, 'Legacy\'s numbers shrink inside it');
    t.fx.length = 0; t.teleport(t.hero.position[0] + 20, t.hero.position[1]);
    assert.deepEqual([t.d().exec, t.fx.some(f => f.kind === 'abort'), t.director.optics().fov], [null, true, 15], 'the teleport is first');
    { // the split: the lens is the wide one again as soon as the view is back; a teleport in its snaps gives back the lens and the hidden foe
      const sp = ready();
      let seen = 0;
      for (let i = 0; i < 30 && seen < 2; i++) {
        const hh = sp.hero.position; sp.teleport(hh[0] + 20, hh[1]); sp.run(300);
        const foe = sp.next++; sp.mobs.set(foe, { position: [sp.hero.position[0] + 2, sp.hero.position[1] + 5, 0] }); sp.cls.set(foe, 1002);
        sp.hit(1, foe); sp.run(FRAME);
        if (sp.d().exec !== 'split') { sp.kill(foe); sp.run(1500); continue; }
        seen++;
        if (seen === 1) {
          sp.run(FRAME * 4);
          assert.deepEqual([sp.d().exec, sp.director.optics().fov], ['split', 15], 'the view is back: Legacy\'s lens');
          sp.kill(foe); sp.run(1500);
        } else {
          sp.run(FRAME * 2);
          assert.deepEqual([sp.director.optics().fov, sp.hidden.at(-1)], [30, [foe, true]], 'the hero\'s face: the foe hidden');
          sp.teleport(sp.hero.position[0] + 20, sp.hero.position[1]);
          assert.deepEqual([sp.d().exec, sp.director.optics().fov, sp.hidden.at(-1)], [null, 15, [foe, false]], 'aborted: the lens and the foe back');
        }
      }
      assert.equal(seen, 2);
    }
    { // switching off inside an execution gives Legacy everything back
      const o = ready();
      for (let i = 0; i < 30 && !o.d().exec; i++) { const hh = o.hero.position; o.teleport(hh[0] + 20, hh[1]); o.run(300); const foe = o.next++; o.mobs.set(foe, { position: [o.hero.position[0] + 2, o.hero.position[1] + 5, 0] }); o.cls.set(foe, 1002); o.hit(1, foe); o.run(FRAME * 3); if (!o.d().exec) { o.kill(foe); o.run(1500); } }
      o.director.set(false, o.tick);
      assert.deepEqual([o.d().exec, o.director.optics().fov, o.director.optics().dof.strength, o.director.optics().damage], [null, 15, 0, 1]);
    }
    { // a kill quick after the entry: every beat of every kind is still held 0.5 s (the harness)
      const q = ready();
      for (let i = 0; i < 30; i++) q.hop({ ttk: 160, after: 1400 });
      assert.ok(new Set(q.execs.map(e => e.kind)).size === 4, `quick kills: ${q.execs.map(e => e.kind).join(' ')}`);
    }
    for (const kind of KINDS) {
      const m = ready();
      let started = null, ended = null;
      for (let i = 0; i < 30 && started === null; i++) {
        const hh = m.hero.position; m.teleport(hh[0] + 20, hh[1]); m.run(300);
        const foe = m.next++; m.mobs.set(foe, { position: [m.hero.position[0] + 2, m.hero.position[1] + 5, 0] }); m.cls.set(foe, 1002);
        m.hit(1, foe); m.run(FRAME);
        if (m.d().exec === kind) { started = m.tick; m.run(2500, tick => { if (ended === null && !m.d().exec) ended = tick; }); }
        else { m.kill(foe); m.run(1500); }
      }
      assert.ok(started !== null, `${kind} came`);
      assert.ok(ended !== null && ended - started <= EXEC_MAX + FRAME * 2, `${kind} with no kill ended after ${ended - started} ms`);
      assert.deepEqual([m.director.optics().fov, m.director.optics().dof.strength], [15, 0], `${kind}: the lens back`);
      assert.deepEqual(m.hidden.filter(([, on]) => on).length, m.hidden.filter(([, on]) => !on).length, `${kind}: whatever was hidden is shown again`);
      if (kind === 'split') assert.ok(m.hidden.length >= 2 && m.fx.some(f => f.kind === 'splitEnd' && f.data.burst === false), 'the split: the foe hidden for the hero\'s face; it slides away with no kill');
    }
    const k = ready();
    let kill = null, end = null;
    for (let i = 0; i < 30 && end === null; i++) {
      const hh = k.hero.position; k.teleport(hh[0] + 20, hh[1]); k.run(300);
      const foe = k.next++; k.mobs.set(foe, { position: [k.hero.position[0] + 2, k.hero.position[1] + 5, 0] }); k.cls.set(foe, 1002);
      k.hit(1, foe); k.run(FRAME);
      const kind = k.d().exec;
      if (kind === 'shoulder' || kind === 'muzzle') {
        k.run(600); kill = k.tick; k.kill(foe);
        assert.equal(k.fx.filter(f => f.kind === 'kill').at(-1).data.big, true, 'its kill is the big one');
        const other = k.next++; k.mobs.set(other, { position: [k.hero.position[0] - 2, k.hero.position[1] + 5, 0] }); k.hit(1, other); k.kill(other);
        assert.equal(k.fx.filter(f => f.kind === 'kill').at(-1).data.big, false, 'another kill inside it is not');
        k.run(1500, tick => { if (end === null && !k.d().exec) end = tick; });
      } else { k.kill(foe); k.run(2000); }
    }
    assert.ok(end - kill >= 560 && end - kill <= 560 + FRAME * 3, `ended ${end - kill} ms after the kill`);
  }],
  ['連殺 beats: the kill\'s speed lines by density (high every one, mid the 1st and every 3rd of a chain, low none); R19: no count is shown', mod => {
    for (const [density, want] of [['high', [1, 1, 1, 1, 1, 1, 1]], ['mid', [1, 0, 1, 0, 0, 1, 0]], ['low', [0, 0, 0, 0, 0, 0, 0]]]) {
      const w = combo(mod, { density, cls: 0 });
      for (let i = 0; i < 3; i++) w.teleport(200 + i * 10, 100);
      w.start(); w.run(500);
      for (let i = 0; i < 7; i++) { const id = w.next++; w.mobs.set(id, { position: [w.hero.position[0] + 2, w.hero.position[1] + 5, 0] }); w.hit(1, id); w.run(500); w.kill(id); w.run(800); }
      assert.deepEqual(w.fx.filter(f => f.kind === 'kill').map(f => (f.data.lines ? 1 : 0)), want, density);
      assert.deepEqual(w.fx.filter(f => f.kind === 'count'), [], `${String(density)}: no run count on the screen (R19)`);
      const kills = w.fx.filter(f => f.kind === 'kill').length;
      w.mobs.set(77, { position: [w.hero.position[0] + 1, w.hero.position[1], 0] }); w.kill(77);
      assert.equal(w.fx.filter(f => f.kind === 'kill').length, kills, 'a death the hero did not shoot is no kill');
      w.run(1600); const id = w.next++; w.mobs.set(id, { position: [w.hero.position[0] + 2, w.hero.position[1] + 5, 0] }); w.hit(1, id); w.run(200); w.kill(id);
      assert.deepEqual(w.fx.filter(f => f.kind === 'kill').at(-1).data.lines ? 1 : 0, density === 'low' ? 0 : 1, 'a chain broken by 1.5 s starts again: its 1st kill has the lines (but low)');
    }
  }],
  ['R22 第 7 點 a hop\'s first target 5 degrees off its composition\'s line, 3 cells off (inside the frame): no cut, the bearing kept; the look point leans to it (the row\'s lean)', mod => {
    const w = combo(mod, { cls: 0 }); // no class: no execution
    for (let i = 0; i < 3; i++) w.teleport(200 + i * 10, 100);
    w.start();
    for (let k = 0; k < 8; k++) {
      const h = w.hero.position; w.teleport(h[0] + 20, h[1]); w.run(FRAME);
      const row = mod.HOPS.find(r => r.id === w.d().hop), line = w.camera.angleFinal[1] - row.off + 5;
      let at = null; // the cell 3 off on that line (yawFacing has no inverse: the nearest of 1440 bearings)
      for (let t = 0; t < 360; t += 0.25) { const d = [3 * Math.cos((t * Math.PI) / 180), 3 * Math.sin((t * Math.PI) / 180)], e = turn(mod.yawFacing(d[0], d[1]), line); if (!at || e < at[0]) at = [e, d]; }
      assert.ok(at[0] < 0.2, 'nonvacuous: on the line');
      const id = w.next++; w.mobs.set(id, { position: [w.hero.position[0] + at[1][0], w.hero.position[1] + at[1][1], 0] });
      w.run(200); const cuts = w.d().cuts, yaw = w.camera.angleFinal[1]; w.hit(1, id); w.run(FRAME);
      assert.deepEqual([w.d().cuts - cuts, w.camera.angleFinal[1]], [0, yaw], `${row.id}: a target 5 degrees off, in the frame: no cut, no turn`);
      w.run(1000);
      const t = w.camera.target.position, p = w.hero.position, lean = ((t[0] - p[0]) * at[1][0] + (t[1] - p[1]) * at[1][1]) / 3;
      assert.ok(lean >= 0.8 * row.lean * 3, `${row.id}: the look point leans ${lean} cells to it`);
      w.kill(id); w.run(600);
    }
  }],
];
