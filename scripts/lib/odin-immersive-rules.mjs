// G8L-211 沉浸模式 第一期: the director's rules (g211-odin-cinema REPORT §2.3-2.5 and R3), as a table of public-entry scenarios over a module
// (ops/ro-stack/dashboard/odin-immersive.mjs, or a mutant of it: test-g211-odin-immersive-mutations.mjs). Each runs createImmersive against a
// stand-in of the fields Legacy's camera has (the real Camera.update is test-g211-odin-immersive-legacy.mjs), on a made-up clock: no wall clock.
// Expected values are the rules' own numbers (the REPORT's LIMITS table, Legacy's bounds Camera.js:26-30, :132-149), not read back from the module.
import assert from 'node:assert/strict';

// R7 (12/06 user: 「運鏡速度應該要加倍」): the R3 ceiling x 2 (yaw 20 / 15, pitch 8 / 7, zoom 40 / 34, look 7), the hold / 2 (2500); panMax is an angle.
const SPEED = { portrait: { yaw: 40, pitch: 16, zoom: 80, look: 14, panMax: 45 }, landscape: { yaw: 30, pitch: 14, zoom: 68, look: 14, panMax: 35 } };
const MIN_SHOT = 1250, CUT_GAP = 1250, EXEC_BEAT = 500, STYLE_MIN = 45000, STYLE_MAX = 180000, SIGNATURE_GAP = 20000;
const STYLE_NAMES = ['classic', 'wuxia', 'nature'];
export const FRAME = 16;
const turnSigned = (a, b) => ((((b - a + 540) % 360) + 360) % 360) - 180;
export const turn = (a, b) => Math.abs(turnSigned(a, b));

// first: the style the first draw takes (the bag is the three names in order; random picks by index).
export function world(mod, { shape = 'portrait', first = 'classic', ...extra } = {}) {
  const w = { framed: { n: 0, ok: 0, miss: {} }, tick: 1000, worst: { yaw: 0, pitch: 0, zoom: 0, look: 0 }, starts: [], cutTicks: [], draws: [STYLE_NAMES.indexOf(first) / 3 + 0.01] };
  w.hero = { position: [100, 100, 0] };
  w.mobs = new Map([[2, { position: [102, 100, 0] }], [3, { position: [100, 94, 0] }], [4, { position: [93, 100, 0] }], [5, { position: [101, 101, 0] }], [6, { position: [99, 101, 0] }]]);
  w.camera = { angle: [230, 0], angleFinal: [230, 0], zoom: 125, zoomFinal: 125, position: [-100, -100, 0], target: w.hero, setTarget(t) { this.target = t; } };
  w.shape = shape;
  // R21: the first period's styles are kit-free, but a blade (the director's default kit) killing inside 5 s is now 連殺 (MELEE): the style
  // scenarios run as a caster, whose rhythm still leaves them to the styles; the 連殺 tables give their own kit.
  w.director = mod.createImmersive({ camera: w.camera, entity: id => w.mobs.get(id) ?? null, hero: () => w.hero, selfId: () => 1, kit: () => 'magic',
    aspect: () => (w.shape === 'landscape' ? 844 / 390 : 390 / 844), random: () => w.draws.shift() ?? 0,
    mobNear: (x, y, cells, min = 0, except = null) => { let best = null, far = cells; for (const [id, mob] of w.mobs) { const d = Math.hypot(mob.position[0] - x, mob.position[1] - y); if (d <= far && d >= min && !except?.has(id)) { best = id; far = d; } } return best; }, ...extra });
  w.d = () => w.director.diagnostics();
  // 包 1 連殺模式: a hop's composition is held 250 ms (COMBO_MODE.landQuietMs) before an execution cuts in; an execution's beats 500 ms (execBeatMs).
  const rowOf = (style, id) => { if (/^hop-/.test(id)) return { min: 250 }; if (/^exec-/.test(id)) return { min: 500 }; if (/^(ots|by|pov|fpv)-/.test(id)) return { insert: true }; for (const table of [mod.STYLES[style], mod.COMMON]) for (const list of Object.values(table)) for (const row of list) if (row.id === id) return row; return {}; };
  // Runs the clock. Every frame that is not a cut is held to the speed ceiling; every shot to its hold; every rationed cut to its gap; every value to Legacy's bounds.
  w.run = (ms, each = null) => {
    for (const end = w.tick + ms; w.tick < end;) {
      const was = [w.camera.angleFinal[1], w.camera.angleFinal[0], w.camera.zoomFinal, w.camera.target.position[0] - w.hero.position[0], w.camera.target.position[1] - w.hero.position[1]], d0 = w.seen ?? w.d();
      w.tick += FRAME; each?.(w.tick); w.director.frame(w.tick);
      const d = w.seen = w.d(), where = `${w.shape} ${d.style} ${d.shot} @${w.tick}`, limit = SPEED[w.shape];
      if (!d.on) continue;
      // R22: an insert (another entity's eye) is held to Legacy's third / first person bounds instead: height 175..270 (Camera.js:33-37), zoom down to its eye
      const low = d.insert ? 175 : 190, near = d.insert ? 2 : 65;
      assert.ok(w.camera.angleFinal[0] >= low && w.camera.angleFinal[0] <= 270, `${where}: height ${w.camera.angleFinal[0]} outside Legacy's ${low}..270`);
      assert.ok(w.camera.zoomFinal >= near && w.camera.zoomFinal <= 325, `${where}: zoom ${w.camera.zoomFinal} outside Legacy's ${near}..325`);
      // R22 第 7 點: the hero and the foe the view holds, inside the safe box: on a cut always, else counted (the frame's move is under the ceiling)
      if (d.holds !== null && w.mobs.get(d.holds)) {
        const fov = w.director.optics().fov, asp = w.shape === 'landscape' ? 844 / 390 : 390 / 844, t = w.camera.target.position;
        const inBox = pt => { const s = mod.screenOf(w.camera.angleFinal[1], w.camera.angleFinal[0], w.camera.zoomFinal, t, pt, fov, asp); return s !== null && Math.abs(s[0]) <= mod.SAFE.x + 1e-9 && s[1] <= mod.SAFE.top + 1e-9 && s[1] >= mod.SAFE.bottom - 1e-9; };
        const ok = inBox(w.hero.position) && inBox(w.mobs.get(d.holds).position);
        w.framed.n++; if (ok) w.framed.ok++; else w.framed.miss[d.shot] = (w.framed.miss[d.shot] ?? 0) + 1; // miss: by shot, for the message
        if (d.cuts !== d0.cuts) assert.ok(ok, `${where}: a cut leaves the hero or the foe ${d.holds} out of the safe box`);
      }
      w.after?.(d, d0);
      if (d.shot !== d0.shot || d.cuts !== d0.cuts || d.styles.length !== d0.styles.length) {
        // a frame may hold a world cut and a rationed one (a hop's re-aim, then the execution's entry): only a frame with no rationed cut is forced
        const rationed = (d.cuts - d0.cuts) - (d.forced - d0.forced), forced = d.forced !== d0.forced && rationed === 0, lastStart = w.starts.at(-1);
        const opens = ['engage', 'castPush'].includes(d.beat) && ['patrol', 'rest', 'travel'].includes(lastStart?.beat); // R7: 開戰 does not wait for a calm shot's hold
        if (lastStart && !forced && !lastStart.insert && d.shot !== 'rise' && !opens) assert.ok(w.tick - lastStart.tick >= lastStart.min - FRAME, `${where}: ${lastStart.shot} was held ${w.tick - lastStart.tick} ms < ${lastStart.min}`);
        const reframe = forced && d.shot === d0.shot && d.reframes !== d0.reframes; // R22: the same shot cut to a frame that holds both: no new shot
        if (!reframe) w.starts.push({ tick: w.tick, shot: d.shot, beat: d.beat, min: rowOf(d.style, d.shot).min ?? MIN_SHOT, insert: Boolean(rowOf(d.style, d.shot).insert) });
        if (rationed > 0) {
          assert.equal(rationed, 1, `${where}: two rationed cuts in one frame`);
          const gap = /^(hop|exec)-/.test(d.shot) ? EXEC_BEAT : CUT_GAP; // an execution's beats are 0.5 s apart (a hop's composition is cut back to after it)
          if (w.cutTicks.length) assert.ok(w.tick - w.cutTicks.at(-1) >= gap - FRAME, `${where}: cuts ${w.tick - w.cutTicks.at(-1)} ms apart`);
          w.cutTicks.push(w.tick);
          assert.ok(w.cutTicks.filter(at => at > w.tick - 10000).length <= 3, `${where}: more than 3 cuts in 10 s`);
        }
        if (d.cuts !== d0.cuts) continue; // a cut is a cut: no speed to measure across it
      }
      const look = Math.hypot(w.camera.target.position[0] - w.hero.position[0] - was[3], w.camera.target.position[1] - w.hero.position[1] - was[4]);
      const speed = { yaw: turn(was[0], w.camera.angleFinal[1]), pitch: Math.abs(w.camera.angleFinal[0] - was[1]), zoom: Math.abs(w.camera.zoomFinal - was[2]), look: look / Math.SQRT2 };
      for (const key of Object.keys(speed)) {
        const perSecond = speed[key] / (FRAME / 1000);
        w.worst[key] = Math.max(w.worst[key], perSecond);
        assert.ok(perSecond <= limit[key] + 0.01, `${where}: ${key} ${perSecond.toFixed(1)}/s over ${limit[key]}`);
      }
    }
  };
  w.hit = (s, t, ty = 0) => w.director.event({ e: 'act', s, t, ty }, w.tick);
  w.kill = id => { w.director.event({ e: 'out', id, why: 1 }, w.tick); w.mobs.delete(id); };
  w.teleport = (x, y) => { w.hero.position = [x, y, 0]; w.director.map(w.tick, true); };
  w.start = () => { w.director.set(true, w.tick); w.starts.length = 0; w.seen = w.d(); return w; };
  return w;
}

// The whole of an idle day, per style and shape: 開戰 -> 暴擊 -> 擊殺 on three monsters (the third on the far side), 撿東西, a storm of events,
// 被圍, 蒼蠅翅膀 and a burst of it, 坐下回血, 長距離走路, 死亡, 換圖. run() holds every frame to the LIMITS.
function day(mod, shape, style) {
  const w = world(mod, { shape, first: style }).start(), { director, camera, hero, mobs } = w;
  assert.equal(w.d().style, style);
  w.run(3000);
  for (const foe of [2, 3, 4]) {
    for (let i = 0; i < 6; i++) { w.hit(1, foe, i === 4 ? 10 : 0); if (i % 2) w.hit(foe, 1); w.run(500); }
    assert.equal(w.d().foe, foe);
    w.kill(foe);
    const before = w.d().shot;
    w.hit(1, 0, 1); w.run(FRAME * 2);
    assert.deepEqual([w.d().shot, w.d().foe], [before, null], '撿東西 starts no shot and is no blow');
    w.run(1500);
  }
  for (const [id, at] of [[2, [102, 100, 0]], [3, [100, 94, 0]], [4, [93, 100, 0]]]) mobs.set(id, { position: at });
  let n = 0;
  w.run(12000, tick => { if (tick % 96 < FRAME) { const foe = [2, 3, 4, 5, 6][n++ % 5]; w.hit(1, foe, n % 3 ? 0 : 10); w.hit(foe, 1); } });
  assert.equal(w.d().mood, 'swarm', '被圍: three attackers within 3 s');
  assert.equal(w.d().shot, 'master', '被圍: the one wide master');
  assert.ok(w.d().merged > 0, 'beats inside a hold are merged');
  w.run(9000);
  assert.equal(w.d().mood, 'patrol');
  // 蒼蠅翅膀: a cut on the same bearing, landed whole.
  const bearing = camera.angleFinal[1], cuts = w.d().cuts;
  w.teleport(160, 40); w.run(FRAME);
  const landed = [camera.angleFinal[1], camera.angleFinal[0], camera.zoomFinal];
  w.run(200);
  assert.deepEqual([camera.angleFinal[1], camera.angleFinal[0], camera.zoomFinal].map((v, i) => Math.abs(v - landed[i]) < 0.01), [true, true, true], 'a cut lands still: nothing of the move before it carries on');
  assert.equal(w.d().shot, 'relocate');
  assert.equal(w.d().cuts, cuts + 1);
  assert.ok(turn(bearing, camera.angleFinal[1]) < 0.01, 'a teleport keeps the bearing');
  assert.deepEqual([camera.position[0], camera.position[1], camera.angle[0], camera.angle[1], camera.zoom], [-160, -40, 230, camera.angleFinal[1], 140], 'the cut lands whole: Legacy has nothing left to ease');
  for (let i = 0; i < 3; i++) { // 連續瞬移: the same still frame again, only the place changes under it
    w.run(1000); w.teleport(50 + i * 30, 90); w.run(FRAME); // inside the relocate shot's hold (R7: 1250 ms)
    if (i === 0) assert.deepEqual([w.d().shot, camera.position[0], camera.angleFinal[0], camera.zoomFinal, turn(bearing, camera.angleFinal[1]) < 0.01], ['relocate', -(50 + i * 30), 230, 140, true]);
    else assert.deepEqual([w.d().fast, /^hop-/.test(w.d().shot), camera.position[0]], [true, true, -(50 + i * 30)], '包 2: the third wing in 10 s is 連殺 for every kit');
  }
  w.run(10000); w.teleport(140, 90); w.run(FRAME); // the burst is over: a wing is a relocate again, on the hop's bearing
  assert.deepEqual([w.d().fast, w.d().shot, camera.angleFinal[0], camera.zoomFinal], [false, 'relocate', 230, 140]);
  w.run(2600);
  assert.equal(w.d().shot, w.d().style === 'nature' ? 'far' : 'wide', 'after the relocate shot\'s hold the patrol has the screen');
  w.run(1400);
  w.hit(1, 0, 2); w.run(3000);
  assert.equal(w.d().shot, 'rest', '坐下回血');
  w.hit(1, 0, 3); director.event({ e: 'mv', id: 1, fx: 50, fy: 90, tx: 70, ty: 90 }, w.tick); w.run(3000);
  assert.equal(w.d().shot, 'tracking', '長距離走路');
  w.run(6000);
  const low = camera.angleFinal[0];
  director.event({ e: 'out', id: 1, why: 1 }, w.tick); w.run(FRAME);
  assert.equal(w.d().shot, 'rise', '死亡: at once, whatever was held');
  assert.ok(camera.angleFinal[0] - low < 1, '死亡 is a slow rise, not a cut');
  w.run(5000);
  assert.ok(camera.angleFinal[0] > 250, '死亡: the view rises');
  hero.position = [20, 20, 0]; director.map(w.tick, false); w.run(FRAME);
  assert.equal(w.d().shot, 'establish', '換圖: the establishing shot');
  assert.deepEqual([camera.angleFinal[0], Math.round(camera.angleFinal[1] * 1e6) / 1e6 + 0, camera.zoomFinal], [236, 0, 160]);
  w.run(3000 + FRAME);
  assert.equal(w.d().mood, 'patrol', 'a new map: the hero lives again');
  assert.notEqual(w.d().shot, 'rise');
  return w;
}

export const RULES = [
  ['the turn that puts a map vector up the screen (an asymmetric case: east is up at -90, not +90)', mod => {
    assert.equal(Math.abs(mod.yawFacing(0, 1)), 0); assert.equal(mod.yawFacing(1, 0), -90); assert.equal(mod.yawFacing(-1, 0), 90); assert.equal(Math.abs(mod.yawFacing(0, -1)), 180);
  }],
  ...['portrait', 'landscape'].flatMap(shape => STYLE_NAMES.map(style => [`a day in ${style}, ${shape}: every frame inside the LIMITS`, mod => { day(mod, shape, style); }])),
  ['off: nothing is read or written; on then off gives the hero back as the target', mod => {
    const w = world(mod);
    w.hit(1, 2); w.director.map(w.tick, true); w.director.hold(w.tick); w.run(300);
    assert.deepEqual([[...w.camera.angleFinal], w.camera.zoomFinal, w.camera.target === w.hero, w.d().on, w.d().styles.length], [[230, 0], 125, true, false, 0]);
    w.start(); w.hit(1, 2); w.run(1000);
    assert.notEqual(w.camera.target, w.hero, 'on: a finger held before it does not count');
    w.director.set(false, w.tick);
    assert.equal(w.camera.target, w.hero);
    const frozen = [...w.camera.angleFinal, w.camera.zoomFinal];
    w.hit(1, 3); w.run(500);
    assert.deepEqual([...w.camera.angleFinal, w.camera.zoomFinal], frozen, 'off writes nothing more');
    w.start(); w.director.set(true, w.tick);
    assert.equal(w.d().styles.length, 2, 'on again draws once; on while on draws nothing');
    w.director.event({ e: 'out', id: 1, why: 1 }, w.tick); w.run(FRAME);
    assert.equal(w.d().mood, 'death');
    w.director.set(false, w.tick); w.start(); w.run(FRAME);
    assert.equal(w.d().mood, 'patrol', 'on starts from nothing');
  }],
  ['on takes the view from where the player left it, at the director\'s pace; its first beat has the screen at once', mod => {
    const w = world(mod);
    Object.assign(w.camera, { angle: [250, 100], angleFinal: [250, 100], zoom: 200, zoomFinal: 200 });
    w.start(); w.run(FRAME); // run() holds this frame to the speed ceiling: no jump to a default view
    assert.ok(turn(w.camera.angleFinal[1], 100) < 1 && Math.abs(w.camera.zoomFinal - 200) < 1 && Math.abs(w.camera.angleFinal[0] - 250) < 1);
    w.hit(1, 2); w.run(FRAME);
    assert.equal(w.d().shot, 'two-shot');
    const r = world(mod).start(); // R7: 開戰 takes a calm screen anyway; a beat that is not one (the rest) is what shows the first beat is free
    r.hit(1, 0, 2); r.run(FRAME);
    assert.equal(r.d().shot, 'rest');
  }],
  ['no hero yet (the map is not there): nothing throws, nothing is written; a frame after a long gap moves no further than 0.1 s', mod => {
    const w = world(mod), hero = w.hero;
    w.hero = null;
    assert.doesNotThrow(() => { w.director.set(true, w.tick); w.hit(1, 2); w.director.frame(w.tick += FRAME); w.director.set(false, w.tick); });
    assert.deepEqual([[...w.camera.angleFinal], w.camera.zoomFinal, w.camera.target === hero], [[230, 0], 125, true]);
    w.hero = hero; w.start(); w.run(1000);
    const yaw = w.camera.angleFinal[1];
    w.director.frame(w.tick += 5000); // the tab was hidden
    assert.ok(turn(yaw, w.camera.angleFinal[1]) <= 20 * 0.1 + 0.001, `one step, not five seconds of turn: ${yaw} -> ${w.camera.angleFinal[1]}`);
  }],
  // R3 style switching (12/06 user).
  ['style: a same-map teleport inside 45 s keeps the style; one after 45 s takes the next', mod => {
    const w = world(mod).start();
    w.run(STYLE_MIN - 2000 - 992); w.hit(1, 2); w.hit(2, 1); w.run(976); w.kill(2);
    assert.equal(w.d().pending, 'kill');
    w.teleport(10, 10); w.run(FRAME);
    assert.deepEqual(w.d().styles, ['classic'], '45 s 內不換');
    assert.deepEqual([w.d().foe, w.d().mood, w.d().pending], [null, 'patrol', null], 'the fight was left behind: nothing of it waits');
    w.run(2000 + FRAME); w.teleport(20, 20); w.run(FRAME);
    assert.equal(w.d().styles.length, 2, '滿 45 s 的瞬移換風格');
    assert.notEqual(w.d().style, 'classic');
    assert.equal(w.d().shot, 'relocate');
    w.run(5000); w.teleport(30, 30); w.run(FRAME);
    assert.equal(w.d().styles.length, 2, 'the new style has its own 45 s');
  }],
  ['style: with no teleport, a fight keeps it past 3 minutes; the next calm moment changes it; calm before 3 minutes does not', mod => {
    const w = world(mod).start();
    w.run(STYLE_MAX - 20000);
    assert.deepEqual(w.d().styles, ['classic'], 'calm before 3 minutes: no change');
    w.run(40000, tick => { if (tick % 1008 < FRAME) w.hit(1, 2); });
    assert.deepEqual(w.d().styles, ['classic'], 'a fight keeps its style, however long');
    w.run(12000);
    assert.equal(w.d().styles.length, 2, '3 分鐘後的平靜時刻換');
    assert.notEqual(w.d().style, 'classic');
    w.run(60000);
    assert.equal(w.d().styles.length, 2);
  }],
  ['style: another map always takes the next, even at once', mod => {
    const w = world(mod).start();
    w.run(1000); w.director.map(w.tick, false); w.run(FRAME);
    assert.equal(w.d().styles.length, 2);
    assert.notEqual(w.d().styles[1], w.d().styles[0]);
    assert.equal(w.d().shot, 'establish');
  }],
  ['style: the shuffle bag: never the same twice running, every style once before a repeat, whatever the draw', mod => {
    for (const seed of [0, 0.34, 0.67, 0.999]) {
      const w = world(mod);
      w.draws = Array.from({ length: 40 }, (_, i) => (seed + i * 0.37) % 1);
      w.start();
      for (let i = 0; i < 30; i++) w.director.map(w.tick += 10, false);
      const { styles } = w.d();
      assert.equal(styles.length, 31);
      for (let i = 1; i < styles.length; i++) assert.notEqual(styles[i], styles[i - 1], `seed ${seed}: ${styles[i]} twice running at ${i}`);
      assert.deepEqual([...styles.slice(0, 3)].sort(), [...STYLE_NAMES].sort(), 'the first round is all three');
      for (const name of STYLE_NAMES) assert.ok(styles.filter(s => s === name).length >= 7, `seed ${seed}: ${name} is not starved`);
    }
  }],
  ['古典: shot / reverse shot take turns, on one side of the line (180 degree rule)', mod => {
    const w = world(mod).start();
    w.run(3000); w.hit(1, 2); w.run(3000);
    assert.equal(w.d().shot, 'two-shot');
    const base = w.camera.angleFinal[1], seen = [], yaws = [];
    assert.ok(turn(base, 0) < 0.01, `the line east-west lies across the screen, seen from the nearer side: ${base}`);
    assert.deepEqual([w.camera.target.position[0], w.camera.target.position[1]], [101, 100], 'the look point is half way, landed with the cut');
    w.hit(1, 2); w.hit(3, 1, 10); w.hit(5, 6); w.director.event({ e: 'skl', s: 1, t: 1, sk: 8 }, w.tick); w.run(FRAME);
    assert.deepEqual([w.d().shot, w.d().pending, w.d().foe], ['two-shot', null, 2], 'the hero\'s own blow, another monster\'s blow on the hero, others\' fights, a skill on oneself: nothing');
    for (let i = 0; i < 4; i++) { w.hit(2, 1); w.run(4000, tick => { if (tick % 992 < FRAME) w.hit(1, 2); }); seen.push(w.d().shot); yaws.push(w.camera.angleFinal[1]); }
    assert.deepEqual(seen, ['reverse', 'over-hero', 'reverse', 'over-hero']);
    assert.deepEqual(yaws.map(yaw => Math.round(turnSigned(base, yaw))), [-35, 35, -35, 35], 'the reverse shots stay on the side taken, 35 degrees each way');
    assert.equal(w.d().cuts, 5, 'the two-shot and each reverse (35 degrees: more than the 30 of the rule) are cuts');
    w.hit(2, 1, 10); w.run(4000, tick => { if (tick % 992 < FRAME) w.hit(1, 2); });
    assert.notEqual(w.d().shot, 'close', 'a monster\'s critical is not the hero\'s');
    w.hit(1, 2, 10); w.run(FRAME);
    assert.equal(w.d().shot, 'close', '暴擊: the close');
    assert.equal(w.d().cuts, 7, 'the blow of the monster was one more reverse; the close is 35 degrees from it: a cut');
    w.run(3000, tick => { if (tick % 992 < FRAME) w.hit(1, 2); });
    assert.ok(Math.abs(w.camera.zoomFinal - 5 / (0.1317 * (390 / 844))) < 0.05, `hero and foe (2 cells) both in the tall frame: ${w.camera.zoomFinal}`);
    w.kill(2); w.run(FRAME);
    assert.equal(w.d().shot, 'pull-back', '擊殺');
    w.run(4000);
    assert.equal(w.d().shot, 'wide', 'the fight is over: the patrol');
  }],
  ['武俠: one long take for the whole exchange; a hit, a critical, a kill change nothing', mod => {
    const w = world(mod, { first: 'wuxia' }).start();
    w.run(3000); w.hit(1, 2); w.run(FRAME);
    assert.equal(w.d().shot, 'long-take');
    for (let i = 0; i < 12; i++) { w.hit(1, 2, i % 3 ? 0 : 10); w.hit(2, 1); w.run(500); }
    assert.equal(w.d().shot, 'long-take');
    assert.equal(w.d().cuts, 0);
    w.kill(2); w.run(1000);
    assert.equal(w.d().shot, 'long-take');
    w.hit(1, 3); w.run(FRAME);
    assert.equal(w.d().shot, 'long-take-2', 'A 打完換 B: the other long take (not the same shot twice running)');
  }],
  ['自然紀錄: it watches from afar and only pushes in; no cut in a fight', mod => {
    const w = world(mod, { first: 'nature' }).start();
    w.run(3000);
    assert.equal(w.d().shot, 'far');
    w.hit(1, 2); w.run(FRAME);
    assert.equal(w.d().shot, 'observe');
    const yaw = w.camera.angleFinal[1];
    for (let i = 0; i < 10; i++) { w.hit(1, 2, 10); w.run(1000); }
    assert.ok(w.camera.zoomFinal < 132 && w.camera.zoomFinal >= 108 - 1e-9, `a push in, down to its floor (R7: from 132 to 108): ${w.camera.zoomFinal}`);
    assert.ok(turn(w.camera.angleFinal[1], yaw) < 0.5, 'no turn (the drift of the patrol eases out)');
    assert.equal(w.d().cuts, 0);
  }],
  ['A 打完換 B on the far side with no cut left: the bearing is kept, nothing is whipped round', mod => {
    const w = world(mod, { shape: 'landscape' }).start();
    w.run(3000);
    w.hit(1, 2); w.run(2600); w.hit(1, 2, 10); w.run(2600); w.hit(1, 3); w.run(2600);
    const rationed = () => w.d().cuts - w.d().forced; // R22: a frame cut (frameBoth: no turn) is the world's, not the ration's
    assert.equal(rationed(), 3, 'the ration of cuts (3 in 10 s) is spent');
    const yaw = w.camera.angleFinal[1];
    w.hit(1, 4); w.run(2000);
    assert.equal(rationed(), 3);
    assert.equal(w.d().foe, 4);
    assert.ok(w.d().demoted > 0, 'the far-side shot could not cut and did not pan');
    w.run(4000, tick => { if (tick % 992 < FRAME) w.hit(1, 4); });
    assert.ok(turn(yaw, w.camera.angleFinal[1]) < 0.01, `the bearing is kept: ${yaw} -> ${w.camera.angleFinal[1]}`);
    assert.ok(Math.abs(w.camera.target.position[0] - 96.5) < 0.1, 'the look point alone went over to the new foe');
    w.run(6000); w.hit(1, 2); w.run(FRAME);
    assert.equal(rationed(), 4, '10 s on the ration is back: the next far-side foe is a cut');
  }],
  ['hero and foe both in the frame: the zoom that holds them side by side (the 15 degree lens of Legacy), the wide panel capped; a foe past 14 cells is let go', mod => {
    const close = (shape, dx) => {
      const w = world(mod, { shape }).start();
      w.mobs.get(2).position = [100 + dx, 100, 0];
      const fight = tick => { if (tick % 992 < FRAME) w.hit(1, 2); };
      w.run(3000); w.run(3000, fight); w.hit(1, 2, 10); w.run(6000, fight);
      assert.equal(w.d().shot, 'close');
      return w;
    };
    const near = (a, b) => Math.abs(a - b) < 0.05;
    let w = close('portrait', 2); // tan(7.5 deg) x 2 = 0.1317 of the zoom up the screen, x 390 / 844 across it: 5 units need 82.2
    assert.ok(near(w.camera.zoomFinal, 5 / (0.1317 * (390 / 844))), `portrait, 2 cells: ${w.camera.zoomFinal}`);
    assert.ok(near(w.camera.target.position[0], 101.2), 'the look point leans 0.6 of the way');
    w = close('landscape', 2);
    assert.ok(near(w.camera.zoomFinal, 70), `landscape, 2 cells: the row's own zoom holds them: ${w.camera.zoomFinal}`);
    w = close('landscape', 13); // 16 units across a panel counted no wider than 1.6: 75.9
    assert.ok(near(w.camera.zoomFinal, 16 / (0.1317 * 1.6)), `landscape, 13 cells: ${w.camera.zoomFinal}`);
    w = close('landscape', 20);
    assert.ok(near(w.camera.zoomFinal, 70), `20 cells: let go, no widening: ${w.camera.zoomFinal}`);
    assert.ok(near(w.camera.target.position[0], 100), 'the foe is not chased: the hero is kept');
    w = close('portrait', 6); // laid up the screen: the row's zoom, R22 第 7 點: stepped out until both are inside the safe box
    const inBox = pt => { const s = mod.screenOf(w.camera.angleFinal[1], w.camera.angleFinal[0], w.camera.zoomFinal, w.camera.target.position, pt, 15, 390 / 844); return s && Math.abs(s[0]) <= mod.SAFE.x && s[1] <= mod.SAFE.top && s[1] >= mod.SAFE.bottom; };
    assert.ok(w.camera.zoomFinal >= 70 && inBox(w.hero.position) && inBox(w.mobs.get(2).position), `portrait, 6 cells: ${w.camera.zoomFinal}, both in the safe box`);
    assert.ok(w.camera.zoomFinal < 0.9 * 9 / (0.1317 * (390 / 844)), `portrait, 6 cells: laid up the screen, not widened side by side: ${w.camera.zoomFinal}`);
  }],
  ['a beat that waited too long is dropped; one that is still true is not', mod => {
    const w = world(mod).start();
    w.run(3000); w.hit(1, 2); w.run(FRAME); // two-shot, held 1.25 s
    w.hit(2, 1); w.run(FRAME);
    assert.equal(w.d().pending, 'exchange');
    w.run(2600);
    assert.equal(w.d().shot, 'two-shot', 'the exchange asked 2.6 s ago is stale');
    assert.equal(w.d().dropped, 1);
    w.hit(2, 1); w.run(FRAME);
    assert.equal(w.d().shot, 'reverse', 'the screen is free: at once');
    w.hit(1, 2, 10); w.hit(2, 1); w.run(FRAME);
    assert.equal(w.d().pending, 'crit', 'the higher rank stays in the one slot');
    assert.equal(w.d().merged, 1);
  }],
  ['遠程: the front shot first, then the fight; not again within 20 s; a gun is shorter; a blade has none', mod => {
    const w = world(mod, { first: 'wuxia', kit: () => 'bow' }).start();
    w.mobs.get(2).position = [108, 100, 0];
    w.run(3000); w.hit(1, 2); w.run(FRAME);
    assert.equal(w.d().shot, 'bow-front');
    assert.ok(turn(w.camera.angleFinal[1], 90) < 0.01, `the camera faces the archer from the foe's side: ${w.camera.angleFinal[1]}`);
    assert.deepEqual([w.camera.angleFinal[0], w.camera.zoomFinal], [198, 70]);
    w.run(1000); assert.equal(w.d().shot, 'bow-front');
    w.hit(1, 2); w.hit(2, 1); w.run(64);
    assert.equal(w.d().shot, 'bow-front', 'the insert runs its 1.1 s whatever happens');
    w.run(56 + FRAME);
    assert.equal(w.d().shot, 'long-take', 'after 1.1 s the fight has the screen');
    w.kill(2); w.run(8000);
    w.hit(1, 3); w.run(FRAME);
    assert.notEqual(w.d().shot, 'bow-front', 'not again inside 20 s');
    w.kill(3); w.run(SIGNATURE_GAP);
    w.hit(1, 4); w.run(FRAME);
    assert.equal(w.d().shot, 'bow-front');
    const g = world(mod, { first: 'wuxia', kit: () => 'gun' }).start();
    g.run(3000); g.hit(1, 2); g.run(FRAME);
    assert.equal(g.d().shot, 'gun-front');
    g.run(700); assert.equal(g.d().shot, 'gun-front');
    g.run(100 + FRAME); assert.equal(g.d().shot, 'long-take', 'a gun has no draw: 0.8 s');
    const m = world(mod, { first: 'wuxia' }).start();
    m.run(3000); m.hit(1, 2); m.run(FRAME);
    assert.equal(m.d().shot, 'long-take');
    const hitFirst = world(mod, { first: 'wuxia', kit: () => 'bow' }).start();
    hitFirst.run(3000); hitFirst.hit(2, 1); hitFirst.run(FRAME);
    assert.equal(hitFirst.d().shot, 'long-take', 'being hit is not the archer drawing');
  }],
  ['遠程: no front shot while a shot is in its hold, in a swarm, or with reduced motion', mod => {
    const w = world(mod, { first: 'classic', kit: () => 'bow' }).start();
    w.run(3000); w.hit(1, 2); w.run(1200 + FRAME); w.kill(2); w.run(FRAME * 2); // the two-shot is now inside its hold
    w.run(SIGNATURE_GAP);
    w.teleport(100, 100); w.run(500); w.hit(1, 3); w.run(FRAME);
    assert.equal(w.d().shot, 'relocate', 'the relocate shot is held');
    const r = world(mod, { first: 'wuxia', kit: () => 'bow', reduced: () => true }).start();
    r.run(3000); r.hit(1, 2); r.run(FRAME);
    assert.equal(r.d().shot, 'long-take');
    const s = world(mod, { first: 'wuxia', kit: () => 'bow' }).start();
    s.run(3000);
    s.run(5000, tick => { if (tick % 496 < FRAME) for (const id of [4, 5, 6]) s.hit(id, 1); });
    assert.equal(s.d().shot, 'master');
    s.hit(1, 2); s.run(FRAME);
    assert.equal(s.d().shot, 'master');
    assert.equal(s.d().pending, null, '被圍: a blow of the archer asks for nothing');
  }],
  ['法系: a push in through the cast, the wide on the release (ground spell or skill); a short cast is nothing', mod => {
    for (const release of [{ e: 'gnd', s: 1, sk: 89, x: 102, y: 100 }, { e: 'skl', s: 1, t: 2, sk: 19 }]) {
      const w = world(mod, { first: 'wuxia' }).start();
      w.run(3000);
      w.director.event({ e: 'cast', s: 1, t: 2, ms: 3000 }, w.tick); w.run(3000);
      assert.equal(w.d().shot, 'cast-push');
      assert.ok(w.camera.zoomFinal < 100 && w.camera.zoomFinal >= 74, `pushed in: ${w.camera.zoomFinal}`);
      w.director.event(release, w.tick); w.run(FRAME);
      assert.equal(w.d().shot, 'cast-wide', release.e);
      assert.deepEqual([w.camera.angleFinal[0], w.camera.zoomFinal], [240, 170]);
    }
    const w = world(mod, { first: 'wuxia' }).start();
    w.run(3000);
    w.director.event({ e: 'cast', s: 1, t: 2, ms: 999 }, w.tick); w.run(FRAME);
    assert.equal(w.d().shot, 'wide', 'under 1 s: no shot');
    w.director.event({ e: 'cast', s: 2, t: 1, ms: 3000 }, w.tick); w.run(FRAME);
    assert.equal(w.d().shot, 'wide', 'a monster casting is not the hero');
    w.director.event({ e: 'gnd', s: 1, sk: 89, x: 102, y: 100 }, w.tick); w.run(FRAME);
    assert.equal(w.d().shot, 'wide', 'a release with no cast shot on the screen is nothing');
  }],
  ['法系: a release inside the push shot\'s hold waits for it; a cast that is never released goes back to the patrol', mod => {
    const w = world(mod, { first: 'wuxia' }).start();
    w.run(3000);
    w.director.event({ e: 'cast', s: 1, t: 2, ms: 1000 }, w.tick); w.run(1000);
    w.director.event({ e: 'skl', s: 1, t: 2, sk: 19 }, w.tick); w.run(FRAME);
    assert.equal(w.d().shot, 'cast-push', 'held 1.25 s');
    w.run(1000);
    assert.equal(w.d().shot, 'cast-wide');
    const c = world(mod, { first: 'wuxia' }).start();
    c.run(3000);
    c.director.event({ e: 'cast', s: 1, t: 2, ms: 2000 }, c.tick); c.run(3000);
    assert.equal(c.d().mood, 'fight', 'the cast is the fight');
    c.run(2000 + 4000);
    assert.equal(c.d().shot, 'wide', 'interrupted: 4 s of quiet after the cast, the patrol');
    const p = world(mod, { first: 'classic' }).start();
    p.run(3000); p.hit(1, 2); p.run(FRAME);
    p.director.event({ e: 'cast', s: 1, t: 2, ms: 1000 }, p.tick); p.run(FRAME);
    assert.equal(p.d().pending, 'castPush');
    p.director.event({ e: 'skl', s: 1, t: 2, sk: 19 }, p.tick); p.run(FRAME);
    assert.equal(p.d().pending, null, 'released before it was shown: the push is not shown late');
  }],
  ['減少動態: no turn, no height change, no cut, no insert; the zoom alone moves; a teleport and a new map still cut', mod => {
    const w = world(mod, { shape: 'landscape', kit: () => 'bow', reduced: () => true }).start();
    w.run(2000);
    for (let i = 0; i < 8; i++) { w.hit(1, 2, i % 2 ? 10 : 0); w.hit(2, 1); w.run(1400); } // two-shot, reverse shots, the close: all would turn or cut
    w.hit(1, 3); w.run(3000); // a foe on the far side
    assert.deepEqual([w.camera.angleFinal[1], w.camera.angleFinal[0], w.d().cuts], [0, 230, 0]);
    assert.notEqual(w.camera.zoomFinal, 125);
    w.teleport(10, 10); w.run(FRAME);
    assert.deepEqual([w.d().shot, w.camera.position[0], w.camera.zoom, w.camera.angleFinal[0]], ['relocate', -10, 140, 230]);
    w.director.map(w.tick, false); w.run(FRAME);
    assert.deepEqual([w.d().shot, w.camera.angleFinal[0], w.camera.zoomFinal], ['establish', 236, 160], 'a cut of the world itself lands whole');
  }],
  ['the player\'s finger: nothing is written for 3 s, then the director goes on from the player\'s view', mod => {
    const w = world(mod).start();
    w.run(4000); w.hit(1, 2); w.run(1000);
    w.director.hold(w.tick); w.camera.angleFinal[1] = -120; w.camera.zoomFinal = 200; w.camera.angleFinal[0] = 250;
    for (const end = w.tick + 2984; w.tick < end;) { w.tick += FRAME; w.hit(1, 2, 10); w.director.frame(w.tick); }
    assert.deepEqual([w.camera.angleFinal[1], w.camera.zoomFinal, w.camera.angleFinal[0]], [-120, 200, 250], 'held');
    w.director.frame(w.tick += FRAME * 2);
    assert.ok(turn(w.camera.angleFinal[1], -120) <= 20 * 0.1 + 0.01 && Math.abs(w.camera.zoomFinal - 200) <= 40 * 0.1 + 0.01, 'it goes on from where the player left it, at its own pace');
    const b = world(mod, { first: 'wuxia', kit: () => 'bow' }).start();
    b.run(3000); b.hit(1, 2); b.run(FRAME);
    assert.equal(b.d().shot, 'bow-front');
    b.director.hold(b.tick); b.director.frame(b.tick += FRAME);
    assert.equal(b.d().shot, 'wide', 'an insert is let go with the rest');
  }],
  ['室內: the turn stays in -60..-25, the height in 220..240, the zoom under 162.5 (Legacy\'s indoor bounds); a map entry looks from -40', mod => {
    const w = world(mod, { indoor: () => true });
    Object.assign(w.camera, { angle: [230, -40], angleFinal: [230, -40] });
    const inside = () => {
      assert.ok(w.camera.angleFinal[1] >= -60 && w.camera.angleFinal[1] <= -25, `turn ${w.camera.angleFinal[1]}`);
      assert.ok(w.camera.angleFinal[0] >= 220 && w.camera.angleFinal[0] <= 240, `height ${w.camera.angleFinal[0]}`);
      assert.ok(w.camera.zoomFinal <= 162.5, `zoom ${w.camera.zoomFinal}`);
    };
    w.start();
    w.run(3000, inside);
    for (const foe of [2, 3, 4]) { for (let i = 0; i < 6; i++) { w.hit(1, foe, i === 4 ? 10 : 0); w.hit(foe, 1); w.run(700, inside); } w.kill(foe); w.run(2000, inside); }
    w.director.event({ e: 'out', id: 1, why: 1 }, w.tick); w.run(6000, inside);
    assert.equal(w.camera.angleFinal[0], 240, '死亡 rises as far as indoors allows');
    w.director.map(w.tick, false); w.run(FRAME);
    assert.deepEqual([w.camera.angleFinal[1], w.camera.angleFinal[0], w.camera.zoomFinal], [-40, 236, 160]);
    assert.equal(w.camera.angle[1], -40, 'landed whole');
  }],
  ['the speed ceiling is the panel\'s: a pan uses the tall panel\'s 40 deg/s (R7), the phone turned mid-pan slows it to 30 at once; a 40 degree turn pans tall and cuts wide', mod => {
    const pan = shape => {
      const w = world(mod, { first: 'wuxia', shape }).start();
      w.mobs.get(2).position = [100 + 2 * Math.sin((50 * Math.PI) / 180), 100 + 2 * Math.cos((50 * Math.PI) / 180), 0]; // the two-shot of it is 40 degrees round
      w.hit(1, 2);
      return w;
    };
    let w = pan('portrait');
    w.run(4000, tick => { if (tick % 992 < FRAME) w.hit(1, 2); });
    assert.equal(w.d().cuts, 0, '40 degrees is inside the tall panel\'s 45: a pan');
    assert.ok(Math.abs(w.camera.angleFinal[1] - 40) < 0.5, `panned to the side: ${w.camera.angleFinal[1]}`);
    assert.ok(w.worst.yaw > 30.5 && w.worst.yaw <= 40.01, `the tall panel's ceiling is 40 deg/s (past the wide one's 30), and a pan uses it: ${w.worst.yaw}`);
    w = pan('landscape'); w.run(FRAME);
    assert.equal(w.d().cuts, 1, '40 degrees is past the wide panel\'s 35: a cut');
    w = pan('portrait'); w.run(600); // mid-pan (R7: the pan of 40 degrees is about 1.2 s)
    w.shape = 'landscape'; // the phone is turned: run() now holds every frame to 30 deg/s
    w.run(2000);
  }],
  ['a foe on the hero\'s own cell turns nothing; the line is laid up a tall panel past 3.5 cells and across a wide one at any distance', mod => {
    let w = world(mod).start();
    w.mobs.get(2).position = [100, 100, 0];
    w.hit(1, 2); w.run(FRAME);
    assert.deepEqual([w.d().shot, w.camera.angleFinal[1]], ['two-shot', 0]);
    w = world(mod).start(); w.hit(1, 3); w.run(FRAME); // 6 cells south
    assert.ok(turn(w.camera.angleFinal[1], 180) < 0.01, `tall: the foe up the screen: ${w.camera.angleFinal[1]}`);
    w = world(mod, { shape: 'landscape' }).start(); w.hit(1, 3); w.run(FRAME);
    assert.ok(Math.abs(turn(w.camera.angleFinal[1], 0) - 90) < 0.01, `wide: side by side: ${w.camera.angleFinal[1]}`);
    w = world(mod, { first: 'wuxia' }).start(); w.hit(1, 3); w.run(FRAME);
    assert.deepEqual([w.d().shot, w.d().cuts], ['long-take', 1], 'a move that would turn 180 degrees is a cut while the ration has one');
    assert.ok(turn(w.camera.angle[1], 180) < 0.01, 'landed');
  }],
  ['遠程: the front shot is in front whatever the panel, at its own zoom; its end is a cut; what came inside it: a critical goes first, a lesser beat does not', mod => {
    const g = world(mod, { shape: 'landscape', kit: () => 'gun' }).start();
    g.hit(1, 2); g.run(FRAME);
    assert.deepEqual([g.d().shot, Math.round(g.camera.angleFinal[1]), g.camera.angleFinal[0], g.camera.zoomFinal], ['gun-front', 90, 198, 70]);
    const w = world(mod, { kit: () => 'bow' }).start();
    w.hit(1, 2); w.run(FRAME);
    assert.deepEqual([w.d().shot, Math.round(w.camera.angleFinal[1]), w.camera.zoomFinal, w.camera.target.position[0]], ['bow-front', 90, 70, 100], 'the archer alone, 2 cells from the foe');
    w.hit(1, 2, 10); w.hit(2, 1); w.run(1040);
    assert.equal(w.d().shot, 'bow-front', 'the insert runs its time: nothing starts inside it');
    w.run(64 + FRAME);
    assert.deepEqual([w.d().shot, w.d().cuts, w.d().forced], ['close', 2, 1], 'the critical that came inside it goes first, by a cut that spends no ration');
    assert.equal(w.camera.angle[1], w.camera.angleFinal[1], 'landed');
    const x = world(mod, { kit: () => 'bow' }).start();
    x.hit(1, 2); x.run(FRAME); x.hit(2, 1); x.run(1100 + FRAME);
    assert.deepEqual([x.d().shot, x.d().forced], ['two-shot', 1], 'an exchange that came inside it is not what follows: the fight\'s own shot is');
  }],
  ['遠程: with the ration of cuts spent the front shot is not taken (never as a pan)', mod => {
    const w = world(mod, { shape: 'landscape', kit: () => 'bow' }).start();
    w.hit(1, 2); w.run(FRAME);
    assert.equal(w.d().shot, 'bow-front');
    w.run(SIGNATURE_GAP, tick => { if (tick % 2608 < FRAME) w.hit(2, 1); if (tick % 992 < FRAME) w.hit(1, 2); }); // shot / reverse shot: cuts as fast as the ration gives them
    let guard = 0;
    while (w.cutTicks.filter(at => at > w.tick - 7000).length < 3 && guard++ < 40) w.run(496, tick => { if (tick % 2608 < FRAME) w.hit(2, 1); if (tick % 992 < FRAME) w.hit(1, 2); });
    assert.equal(w.cutTicks.filter(at => at > w.tick - 7000).length, 3, 'three cuts in the last 7 s');
    w.run(2600, tick => { if (tick % 992 < FRAME) w.hit(1, 2); });
    w.hit(1, 4); w.run(FRAME);
    assert.equal(w.d().foe, 4);
    assert.notEqual(w.d().shot, 'bow-front');
  }],
  ['one pending slot: a beat the style has no shot for does not take it; an equal rank that comes later does', mod => {
    const x = world(mod, { first: 'wuxia' }).start();
    x.hit(1, 2); x.run(FRAME); x.hit(1, 3); x.hit(1, 3, 10); x.run(FRAME);
    assert.deepEqual([x.d().pending, x.d().merged], ['engage', 0], '武俠 has no shot for a critical');
    const w = world(mod).start();
    w.hit(1, 2); w.run(1000); w.hit(1, 2, 10); w.run(FRAME);
    assert.equal(w.d().pending, 'crit');
    w.kill(2); w.run(FRAME);
    assert.equal(w.d().pending, 'kill');
    w.run(1000);
    assert.equal(w.d().shot, 'pull-back');
    w.hit(1, 3); w.run(2500 + FRAME, tick => { if (tick % 992 < FRAME) w.hit(1, 3); });
    assert.equal(w.d().shot, 'two-shot', '開戰 that waited 2.5 s is not stale: its fight is still on');
    const c = world(mod).start();
    c.run(3000); c.hit(1, 2); c.run(2600); c.hit(1, 2, 10); c.run(FRAME);
    assert.deepEqual([c.d().shot, c.d().cuts], ['close', 1], '30 度規則: the close from the two-shot, same bearing, 14% nearer in the tall frame: a move, no jump cut');
    c.run(96);
    assert.ok(c.camera.zoomFinal > 90, `eased, not landed: ${c.camera.zoomFinal}`);
  }],
  ['what is a blow and what is not: skills, sitting, a quiet spell, the hero\'s own targets, a foe gone', mod => {
    let w = world(mod).start();
    w.director.event({ e: 'skl', s: 1, t: 2, sk: 5, ty: 2 }, w.tick); w.run(FRAME);
    assert.equal(w.d().shot, 'two-shot', 'a skill is a blow whatever its type');
    w.run(7000);
    assert.equal(w.d().shot, 'wide');
    w.hit(1, 2); w.run(FRAME);
    assert.equal(w.d().shot, 'two-shot', 'the same foe after a quiet spell is 開戰 again');
    w.hit(1, 3); w.hit(1, 4); w.run(FRAME);
    assert.equal(w.d().mood, 'fight', 'three monsters the hero hits are not three attackers');
    w.kill(5);
    assert.deepEqual([w.d().foe, w.d().pending], [4, 'engage'], 'another monster died: not the kill');
    w.director.event({ e: 'out', id: 4, why: 0 }, w.tick); w.run(FRAME);
    assert.deepEqual([w.d().foe, w.d().pending], [null, 'engage'], 'the foe walked out of sight: no kill, no foe');
    w.hit(3, 1); w.run(FRAME);
    assert.equal(w.d().foe, 3, 'with no foe, the one that hits the hero is it');
    w.mobs.delete(3); w.hit(6, 1); w.run(FRAME);
    assert.equal(w.d().foe, 6, 'the foe is gone from the screen without a word: the next one that hits');
    w.director.event({ e: 'out', id: 1, why: 0 }, w.tick); w.run(FRAME);
    assert.notEqual(w.d().mood, 'death', 'the hero leaving sight is not death');
    w = world(mod).start();
    w.hit(5, 0, 2); w.run(3000);
    assert.equal(w.d().shot, 'wide', 'another one sitting is not the hero resting');
    w.hit(1, 0, 2); w.run(3000);
    assert.equal(w.d().shot, 'rest');
    w.hit(3, 1); w.run(4000 + 2600 + FRAME);
    assert.deepEqual([w.d().mood, w.d().shot], ['patrol', 'wide'], 'a blow ended the rest');
    for (const id of [4, 5, 6]) w.hit(id, 1);
    w.run(FRAME);
    assert.equal(w.d().mood, 'swarm');
    w.kill(4); w.run(FRAME);
    assert.equal(w.d().mood, 'fight', 'a dead attacker is no attacker');
  }],
  ['法系: only the hero\'s own release ends the push; a cast names its target as the foe, never the hero', mod => {
    const w = world(mod, { first: 'wuxia' }).start();
    w.director.event({ e: 'cast', s: 1, t: 1, ms: 2000 }, w.tick);
    assert.equal(w.d().foe, null, 'a cast on oneself');
    w.director.event({ e: 'cast', s: 1, t: 2, ms: 5000 }, w.tick); w.run(2600);
    assert.deepEqual([w.d().shot, w.d().foe], ['cast-push', 2]);
    w.director.event({ e: 'cast', s: 1, t: 0, x: 105, y: 100, ms: 5000 }, w.tick);
    assert.equal(w.d().foe, 2, 'a cast on the ground keeps the foe');
    w.run(2600);
    w.director.event({ e: 'skl', s: 2, t: 1, sk: 19 }, w.tick); w.hit(1, 2); w.director.event({ e: 'gnd', s: 5, sk: 89, x: 102, y: 100 }, w.tick); w.run(FRAME);
    assert.deepEqual([w.d().shot, w.d().pending], ['cast-push', null], 'a monster\'s skill, the hero\'s plain blow, another one\'s ground spell: no release');
    const p = world(mod).start();
    p.hit(1, 2); p.run(FRAME);
    p.director.event({ e: 'cast', s: 1, t: 2, ms: 1000 }, p.tick); p.hit(2, 1); p.run(FRAME);
    assert.equal(p.d().pending, 'castPush', 'a monster\'s blow does not put away the push that waits');
  }],
  ['長距離走路: the hero\'s own walk of 12 cells or more, no one else\'s', mod => {
    const w = world(mod).start();
    w.run(3000);
    w.director.event({ e: 'mv', id: 5, fx: 50, fy: 90, tx: 90, ty: 90 }, w.tick); w.director.event({ e: 'mv', id: 1, fx: 50, fy: 90, tx: 61, ty: 90 }, w.tick); w.run(FRAME);
    assert.equal(w.d().mood, 'patrol');
    w.director.event({ e: 'mv', id: 1, fx: 50, fy: 90, tx: 62, ty: 90 }, w.tick); w.run(FRAME);
    assert.deepEqual([w.d().mood, w.d().shot], ['travel', 'tracking']);
    w.run(4000 + FRAME);
    assert.equal(w.d().mood, 'patrol', 'the tracking shot is 4 s of it');
  }],
  ['style: at 3 minutes a shot still in its hold is not cut short: the change waits for it', mod => {
    const w = world(mod).start();
    w.run(STYLE_MAX - 5000 - FRAME * 2, tick => { if (tick % 1008 < FRAME) w.hit(1, 2); });
    w.hit(1, 2); w.kill(2); w.run(4000 + FRAME * 2); // 5 s before: the last blow; 1 s before: the fight is over and the patrol shot starts
    assert.equal(w.d().shot, 'wide');
    w.run(1000 + FRAME * 2);
    assert.equal(w.d().styles.length, 1, 'at 3 minutes the patrol shot is 1 s old');
    w.run(1500);
    assert.equal(w.d().styles.length, 2, 'its hold over, the style changes');
  }],
  ['past half a turn, either way, the view and Legacy\'s own angle step back a whole turn together', mod => {
    const w = world(mod, { first: 'wuxia', shape: 'landscape' });
    Object.assign(w.camera, { angle: [230, -170], angleFinal: [230, -170] });
    w.start();
    w.mobs.get(2).position = [100 - 2 * Math.sin((80 * Math.PI) / 180), 100 + 2 * Math.cos((80 * Math.PI) / 180), 0]; // its two-shot is at 170: 20 degrees the short way, through -180
    const legacy = () => { // Camera.update's own easing of angle towards angleFinal (Camera.js:528)
      w.camera.angle[1] += (w.camera.angleFinal[1] - w.camera.angle[1]) * 0.19;
      assert.ok(Math.abs(w.camera.angle[1] - w.camera.angleFinal[1]) < 30, `Legacy would spin the long way: ${w.camera.angle[1]} towards ${w.camera.angleFinal[1]}`);
    };
    w.run(5000, tick => { legacy(); if (tick % 992 < FRAME) w.hit(1, 2); });
    assert.ok(Math.abs(w.camera.angleFinal[1] - 170) < 0.5, `the short way round: ${w.camera.angleFinal[1]}`);
    const p = world(mod).start(); // the patrol's drift, 6 deg/s (R7): past +180 in half a minute
    w.camera.angle[1] = 0;
    p.run(35000, () => { p.camera.angle[1] += (p.camera.angleFinal[1] - p.camera.angle[1]) * 0.19; assert.ok(Math.abs(p.camera.angle[1] - p.camera.angleFinal[1]) < 30); });
    assert.ok(p.camera.angleFinal[1] < 0 && p.camera.angleFinal[1] >= -180, `wrapped: ${p.camera.angleFinal[1]}`);
  }],
  // R7 (12/06 user: 「運鏡速度應該要加倍」「怪物打死太快，根本還沒運鏡到就死掉了」: the camera moves from 開戰, and a monster dead in 1-2 s has seen one).
  ['R7 開戰 (a blow, a cast) takes the screen from a calm shot at once (patrol, rest, travel); nothing else does, and nothing takes a fight\'s shot', mod => {
    for (const calm of ['patrol', 'rest', 'travel']) {
      const w = world(mod).start();
      w.run(3000);
      if (calm === 'rest') w.hit(1, 0, 2);
      if (calm === 'travel') w.director.event({ e: 'mv', id: 1, fx: 50, fy: 90, tx: 70, ty: 90 }, w.tick);
      if (calm === 'patrol') { w.director.map(w.tick, true); w.run(1300); } // the relocate shot is over: the patrol's own shot has just started
      w.run(FRAME * 2);
      assert.equal(w.d().beat, calm, `${calm}: its shot has just started`);
      w.hit(1, 2); w.run(FRAME);
      assert.deepEqual([w.d().shot, w.d().pending], ['two-shot', null], `${calm}: 開戰 at once`);
    }
    const c = world(mod).start();
    c.run(3000); c.director.event({ e: 'mv', id: 1, fx: 50, fy: 90, tx: 70, ty: 90 }, c.tick); c.run(FRAME * 2);
    c.director.event({ e: 'cast', s: 1, t: 2, ms: 2000 }, c.tick); c.run(FRAME);
    assert.deepEqual([c.d().shot, c.d().pending], ['cast-push', null], 'a mage\'s 開戰 is the cast');
    const k = world(mod).start();
    k.run(3000); k.hit(1, 2); k.run(4100 + FRAME * 2); // the fight is quiet: the patrol shot has just started, the foe is still the foe
    assert.deepEqual([k.d().shot, k.d().foe], ['wide', 2]);
    k.kill(2); k.run(FRAME);
    assert.deepEqual([k.d().shot, k.d().pending], ['wide', 'kill'], 'a kill waits for a calm hold as for any');
    const w = world(mod).start();
    w.run(3000); w.hit(1, 2); w.run(1300); w.kill(2); w.run(FRAME);
    assert.equal(w.d().shot, 'pull-back');
    w.hit(1, 3); w.run(FRAME);
    assert.deepEqual([w.d().shot, w.d().pending], ['pull-back', 'engage'], 'the kill\'s shot is held: A 打完換 B waits for it');
    w.run(1250, tick => { if (tick % 496 < FRAME) w.hit(1, 3); });
    assert.equal(w.d().shot, 'two-shot', 'and is shown, however long it waited (past pendingTtlMs): its fight is still on');
  }],
  // Monster after monster (A 打完換 B), each dead 1.5 s after the hero's first blow, 1.7 s between: every one has its own clear move.
  ...['portrait', 'landscape'].flatMap(shape => STYLE_NAMES.map(style => [`R7 monster after monster, each dead 1.5 s after 開戰: each has seen a clear camera move first (${style}, ${shape}), and its kill is not late`, mod => {
    const w = world(mod, { shape, first: style }).start();
    w.run(3000);
    for (const foe of [2, 3, 4, 5]) {
      const from = { yaw: w.camera.angleFinal[1], pitch: w.camera.angleFinal[0], zoom: w.camera.zoomFinal }, cuts = w.d().cuts;
      let most = 0, out = false;
      w.hit(1, foe);
      w.run(1500, tick => { if (tick % 496 < FRAME) w.hit(1, foe); out ||= w.d().stepOut; most = Math.max(most, turn(from.yaw, w.camera.angleFinal[1]) / 15, Math.abs(w.camera.angleFinal[0] - from.pitch) / 8, Math.abs(w.camera.zoomFinal - from.zoom) / from.zoom / 0.15); });
      // R22 第 7 點: a foe the shot's own move would leave out of the safe box is held in by the zoom stepping out instead (stepOut): that is its move
      assert.ok(w.d().cuts > cuts || most >= 1 || out, `${style}, monster ${foe}: a cut, or 15 degrees round, 8 up or down, 15% nearer or further before the kill, or out to hold both: ${most.toFixed(2)}`);
      w.kill(foe); w.run(FRAME);
      if (mod.STYLES[style].kill) assert.equal(w.d().beat, 'kill', `${style}, monster ${foe}: the kill's shot at once (the fight's hold is 1.25 s)`);
      w.run(1700);
    }
  }])),
  ['R7 鎖定: the hero walking up to a monster is 開戰 before the first blow; the blow then starts nothing new; other walks are not', mod => {
    const w = world(mod).start();
    w.run(3000);
    w.director.event({ e: 'mv', id: 5, fx: 50, fy: 90, tx: 51, ty: 90 }, w.tick); w.run(FRAME);
    assert.deepEqual([w.d().shot, w.d().foe], ['wide', null], 'another one\'s walk');
    w.mobs.delete(5); w.mobs.delete(6);
    w.director.event({ e: 'mv', id: 1, fx: 50, fy: 90, tx: 47, ty: 90 }, w.tick); w.run(FRAME); // to (97, 100): 4 cells from the nearest
    assert.deepEqual([w.d().shot, w.d().foe], ['wide', null], 'a walk that ends nowhere near a monster');
    w.director.event({ e: 'mv', id: 1, fx: 50, fy: 90, tx: 51, ty: 90 }, w.tick); w.run(FRAME); // server cells: the walk is (+1, 0) from the hero at (100, 100)
    assert.deepEqual([w.d().shot, w.d().foe, w.d().mood], ['two-shot', 2, 'fight'], '鎖定 is 開戰');
    const cuts = w.d().cuts;
    w.run(500); w.hit(1, 2); w.run(FRAME);
    assert.deepEqual([w.d().shot, w.d().cuts, w.d().pending], ['two-shot', cuts, null], 'its first blow is the same fight');
    w.director.event({ e: 'mv', id: 1, fx: 50, fy: 90, tx: 51, ty: 90 }, w.tick); w.run(FRAME);
    assert.deepEqual([w.d().shot, w.d().cuts, w.d().pending], ['two-shot', cuts, null], 'walking up to the foe of the fight (a chase) is no new lock');
    w.run(4100 + 1300);
    assert.deepEqual([w.d().mood, w.d().shot, w.d().foe], ['patrol', 'wide', 2], 'the fight went quiet');
    w.director.event({ e: 'mv', id: 1, fx: 50, fy: 90, tx: 51, ty: 90 }, w.tick); w.run(FRAME);
    assert.equal(w.d().shot, 'two-shot', 'the same foe after a quiet spell: 開戰 again');
    const s = world(mod).start();
    s.run(3000); s.run(2000, tick => { if (tick % 496 < FRAME) for (const id of [3, 4, 5]) s.hit(id, 1); });
    assert.equal(s.d().shot, 'master');
    s.director.event({ e: 'mv', id: 1, fx: 50, fy: 90, tx: 51, ty: 90 }, s.tick); s.run(FRAME);
    assert.deepEqual([s.d().shot, s.d().pending], ['master', null], '被圍: a lock retargets nothing');
    const l = world(mod).start();
    l.run(3000); l.director.event({ e: 'mv', id: 1, fx: 50, fy: 90, tx: 51, ty: 90 }, l.tick); l.run(3900);
    assert.equal(l.d().mood, 'fight');
    l.run(200);
    assert.equal(l.d().mood, 'patrol', 'a lock with no blow lapses as a fight does (4 s)');
    const d = world(mod).start();
    d.run(3000); d.director.event({ e: 'out', id: 1, why: 1 }, d.tick); d.run(FRAME);
    d.director.event({ e: 'mv', id: 1, fx: 50, fy: 90, tx: 51, ty: 90 }, d.tick); d.run(FRAME);
    assert.deepEqual([d.d().shot, d.d().foe], ['rise', null], 'the dead lock nothing');
    const b = world(mod, { first: 'wuxia', kit: () => 'gun' }).start();
    b.run(3000); b.director.event({ e: 'mv', id: 1, fx: 50, fy: 90, tx: 51, ty: 90 }, b.tick); b.run(FRAME);
    assert.equal(b.d().shot, 'gun-front', 'a ranged kit locking: its front shot');
  }],
];
