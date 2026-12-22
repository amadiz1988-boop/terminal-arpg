// G8L-211 怪物噴到擋風玻璃（工作單 g211-glass-splat，R1、R2；使用者 12/23）。規則（期望值出處＝工作單）：
// 1 顏色：糖果色，任何情況都不准出現深紅、棕紅、黑紅（果汁、小怪身上的像素都算）；不同怪不同色。
// 2 小怪的圖：受傷那個動作最寬的一格；沒有自己受傷圖的（蛹、蛋、草）不貼扁；鏡像、縮放、透明照原版疊；放進圖集一格、乘好透明度。
// 3 斷界：1～3 隻貼扁＋4～6 團果凍、最多 8 團、面積 ≤15%；不蓋主角、不擋按鈕、先後錯開；連續兩次看得出不一樣。
// 4 狩獵：看得到主角的臉、夠近、怪在主角和鏡頭之間才噴；兩次至少 20 秒；約四次一次貼扁。
// 5 動起來：飛 0.25～0.45 秒、黏住、走走停停往下滑、小塊先掉、6～9 秒內收掉；下雨更快；減少動態不飛不滑；手指一擦就抹掉。
// 6 沒有東西時：畫面一個像素都不變、0 張貼圖、不多畫；有東西時多 1 次繪製、收掉後貼圖還回去；GL 沒有錯誤。
// node：純算式；瀏覽器：真 Chromium（SwiftShader WebGL2）＋出貨的 odin-glass.mjs。每條規則下面都有變異，各自要讓某一條變紅。
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard'), FILE = 'odin-glass-splat.mjs', read = f => readFileSync(join(DASH, f), 'utf8');
const swap = (file, from, to) => { const s = read(file); assert.equal(s.split(from).length - 1, 1, `${file}: the text is there once: ${from}`); return s.replace(from, () => to); };
async function load(source = read(FILE)) {
  const dir = mkdtempSync(join(tmpdir(), 'glass-splat-')), f = join(dir, FILE);
  try { writeFileSync(f, source); return await import(pathToFileURL(f).href); } finally { rmSync(dir, { recursive: true, force: true }); }
}
// 血色：色相在紅的一帶、夠紅、而且暗。近黑的線條（最亮 < 0.15）不算
const blood = ([r, g, b]) => { const mx = Math.max(r, g, b), d = mx - Math.min(r, g, b); if (mx !== r || d < mx * 0.55 || mx < 0.15) return false; const h = 60 * (g - b) / d; return h > -18 && h < 24 && mx < 0.62; };
const solid = rgb => ({ w: 8, h: 8, data: new Uint8ClampedArray(Array.from({ length: 64 }, () => [...rgb, 255]).flat()) });
// 一張假的 SPR／ACT：frames 是 [寬, 高, 調色盤號碼]；每個動作一格一層
const sprite = (frames, actions) => ({ spr: { palette: new Uint8Array(Array.from({ length: 256 }, (_, i) => [i, 200 - i / 2, 90, 255]).flat()), old_rgba_index: frames.length, frames: frames.map(([width, height, k]) => ({ type: 0, width, height, data: new Uint8Array(width * height).fill(k) })) },
  act: { actions: actions.flatMap(list => Array.from({ length: 8 }, () => ({ animations: list.map(layers => ({ layers: layers.map(l => ({ index: l.i, spr_type: 0, pos: l.pos ?? [0, 0], scale: l.scale ?? [1, 1], angle: 0, is_mirror: l.mirror ?? 0, color: [1, 1, 1, l.a ?? 1] })) })) }))) } });
const JOBS = [[1002, 39, 32, [240, 150, 140]], [3933, 38, 64, [190, 40, 20]], [3931, 42, 60, [250, 190, 70]], [1007, 43, 27, [150, 190, 110]], [1063, 41, 26, [240, 240, 250]], [3932, 53, 51, [180, 110, 50]]];

async function checks(mod) {
  const bad = [], ok = (v, m) => { if (!v) bad.push(m); }, { SPLAT } = mod;
  // 1 顏色
  { let juice = 0, body = 0, dull = 0; for (let r = 0; r < 256; r += 15) for (let g = 0; g < 256; g += 15) for (let b = 0; b < 256; b += 15) { const c = mod.juiceOf(solid([r, g, b])), p = solid([r, g, b]).data; if (blood(c)) juice++; if (Math.max(...c) < 0.88 || 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2] < 0.55) dull++; mod.berry(p); if (blood([p[0] / 255, p[1] / 255, p[2] / 255])) body++; }
    ok(juice === 0, `color: ${juice} colours give a blood juice`); ok(dull === 0, `color: ${dull} colours give a dull juice`); ok(body === 0, `color: ${body} colours stay blood on the monster`);
    const black = solid([20, 12, 12]).data, green = solid([80, 160, 70]).data; mod.berry(black); mod.berry(green); ok(black[0] === 20 && green[1] === 160, 'color: black lines and other hues are left alone');
    const set = new Set(JOBS.map(([, , , c]) => mod.juiceOf(solid(c)).map(v => Math.round(v * 6)).join())); ok(set.size >= 5, `color: ${set.size} different juices from six monsters`); }
  // 2 小怪的圖
  { const I = [[{ i: 0 }]], hurt = [[{ i: 0 }], [{ i: 1 }], [{ i: 2, a: 0.5 }]], s = sprite([[6, 5, 10], [9, 4, 200], [5, 5, 40]], [I, I, I, hurt, I]), p = mod.mobPicture(s.spr, s.act);
    ok(p?.w === 9 && p.h === 4 && p.data[0] === 200, `picture: the widest hurt frame (${p?.w}×${p?.h})`); ok(!mod.blank(s.act), 'picture: it has a face of its own');
    const egg = sprite([[6, 5, 10]], [I, I, I, I, I]); ok(mod.blank(egg.act), 'picture: an egg has none');
    const two = sprite([[4, 2, 50], [2, 2, 220]], [[[{ i: 0 }, { i: 1, pos: [3, 0], scale: [2, 1], mirror: 1 }]]]), q = mod.mobPicture(two.spr, two.act); ok(q?.w === 7 && q.data[4 * 6] === 220 && q.data[0] === 50, `picture: layers at their place and scale (${q?.w})`);
    ok(mod.mobPicture(null, null) === null && mod.mobPicture(sprite([[4, 4, 0]], [I]).spr, sprite([[4, 4, 0]], [I]).act) === null, 'picture: nothing to show is null');
    const cell = mod.sheetCell(p), room = SPLAT.cell - 2 * SPLAT.pad; ok(cell && cell.bytes.length === SPLAT.cell ** 2 * 4 && Math.abs(cell.box[2] * SPLAT.cell - 36) < 1, `cell: four times as big (${cell?.box})`);
    const tall = { w: 40, h: 100, data: new Uint8ClampedArray(40 * 100 * 4).fill(200) }, t = mod.sheetCell(tall); ok(t && t.box[3] * SPLAT.cell <= room && t.box[3] * SPLAT.cell > room - 3, 'cell: shrunk to just fit'); ok(t && t.bytes[(128 * 256 + 128) * 4] === Math.floor(200 * 200 / 255), 'cell: alpha is multiplied in');
    ok(mod.sheetCell({ w: 300, h: 20, data: new Uint8ClampedArray(300 * 20 * 4) }) === null, 'cell: too big is null'); }
  // 3 斷界
  for (const asp of [0.5625, 393 / 852, 852 / 393]) {
    const rnd = mod.rng(7), hero = [asp / 2, 0.5], view = { asp, hero, body: [0.06, 0.05, 0.06], avoid: [[0, 0.86, 0.2, 1]] }, kinds = new Set(); let last = null, same = 0, side = 0, late = 9, close = 9, area = 0, over = 0, few = 0, most = 0;
    for (let i = 0; i < 300; i++) {
      const v = Array.from({ length: 20 }, (_, k) => { const [job, w, h, c] = JOBS[k % JOBS.length]; return { id: k, job, w, h, col: mod.juiceOf(solid(c)), flat: true }; }), r = mod.planStrike(v, view, rnd, last), at = r.list.map(q => q.at);
      kinds.add(`${r.mobs}+${r.jelly}`); if (last && last.mobs === r.mobs) same++; if (last && last.first === r.first) side++; last = r; if (r.mobs < 1 || r.mobs > 3 || r.jelly < 4 || r.jelly > 6) few++; most = Math.max(most, r.list.length); area = Math.max(area, mod.coverOf(r.list, asp));
      for (let k = 1; k < at.length; k++) close = Math.min(close, at[k] - at[k - 1]); late = Math.min(late, at.at(-1)); if (r.list.some(q => !mod.clearOf(q.x, q.y, (q.hh ?? q.R) * 0.8, 0, view))) over++;
    }
    const at = `strike ${asp.toFixed(2)}`; ok(few === 0, `${at}: ${few} of 300 are not 1-3 flat + 4-6 jelly`); ok(most <= SPLAT.max, `${at}: ${most} at once`); ok(area <= 0.1501 && area > 0.05, `${at}: covers ${area.toFixed(3)}`); ok(over === 0, `${at}: ${over} cover the hero or a button`);
    ok(close >= 0.09 && late > 0.5, `${at}: they arrive one by one (${close.toFixed(2)}, ${late.toFixed(2)})`); ok(same === 0 && side === 0 && kinds.size >= 7, `${at}: two in a row differ (${same}, ${side}, ${kinds.size})`);
  }
  // 4 狩獵
  { const hero = { sx: 0, sy: 0.1, z: 6, size: 0.35 }, mob = { sx: 0.3, sy: -0.5, z: 4 }, yes = o => mod.closeKill({ hero: { ...hero, ...o.hero }, mob: { ...mob, ...o.mob }, face: o.face ?? 0 });
    ok(yes({}) && yes({ face: 7 }) && yes({ face: 1 }), 'hunt: the close shot over the monster'); for (const [name, o] of Object.entries({ back: { face: 4 }, side: { face: 2 }, far: { hero: { size: 0.05 } }, behind: { mob: { z: 7 } }, away: { mob: { z: 9.5 }, hero: { z: 14 } }, 'out of the frame': { hero: { sx: 1.2 } }, 'mob off the screen': { mob: { sx: 1.6 } } })) ok(!yes(o), `hunt: not when ${name}`);
    const turn = mod.createHuntTurn(mod.rng(3)); let t = 0, flat = 0; const seq = []; for (let i = 0; i < 80; i++) { ok(turn.ready(t), 'hunt: ready after the gap'); seq.push(turn.next(t, true)); ok(!turn.ready(t + 19.9), 'hunt: not twice in 20 s'); t += 20; } flat = seq.filter(k => k === 'mob').length; ok(flat === 20, `hunt: ${flat} of 80 are flat`); ok(mod.createHuntTurn(mod.rng(3)).next(0, false) === 'jelly' && !Array.from({ length: 12 }, () => mod.createHuntTurn(mod.rng(5)).next(0, false)).includes('mob'), 'hunt: no picture, no flat one');
    const v = { id: 1, job: 1002, w: 39, h: 32, col: [1, 0.5, 0.6], flat: true }, view = { asp: 0.5625, hero: [0.28, 0.5], body: [0.14, 0.27, 0.3], avoid: [], from: [0.4, 0.2] }; let n = 0; for (let i = 0; i < 60; i++) { const r = mod.planHunt(i % 4 ? 'jelly' : 'mob', v, view, mod.rng(i)).list; if (r.length >= 1 && r.length <= 2 && r.every(q => mod.clearOf(q.x, q.y, (q.hh ?? q.R) * 0.8, 0, view))) n++; } ok(n === 60, `hunt: ${n} of 60 are one or two and off his face`); }
  // 5 動起來
  const run = (kind, env = {}, S = {}) => { const log = [], sp = mod.createSplats({ rnd: mod.rng(S.seed ?? 5), on: { hit: () => log.push('hit'), fall: () => log.push('fall') } }), s = sp.add({ kind, x: 0.15, y: 0.75, R: 0.04, hw: 0.06, hh: 0.05, run: 0.3, at: 0 }, { from: { x: 0.28, y: 0.4, k: 0.2 }, col: [1, 0.5, 0.6], cell: 0, box: [0, 0, 1, 1], asp: 0.5625 }); if (S.calm) sp.calm(true); const rows = []; let t = 0; for (; t < 14 && sp.live(); t += 1 / 60) { sp.step(1 / 60, { asp: 0.5625, rain: 0, ...env }); S.at?.(t, sp, s); rows.push([t, s.t, s.y, s.v, s.far.reduce((a, b) => a + b.keep, 0), s.x]); } return { rows, end: t, s, log, sp }; };
  for (const kind of ['jelly', 'mob']) for (let seed = 1; seed < 9; seed++) {
    const r = run(kind, {}, { seed }), fly = r.rows.find(q => q[1] >= 0)[0], on = r.rows.filter(q => q[1] > 0), first = on.find(q => q[3] > 0.02)?.[1] ?? 99, slides = on.slice(1).filter((q, i) => q[3] > 0.02 && on[i][3] <= 0.02).length, top = Math.max(...on.filter(q => q[1] < 6).map(q => q[3])), crumbs = on.find(q => q[4] <= 0.01)?.[1] ?? 99;
    ok(fly >= 0.24 && fly <= 0.46, `move ${kind} ${seed}: flies ${fly.toFixed(2)} s`); ok(r.log[0] === 'hit', `move ${kind} ${seed}: says when it hits`); ok(first >= 0.4 && first < 2.2, `move ${kind} ${seed}: sticks ${first.toFixed(2)} s first`); ok(slides >= 3 && top < 0.6, `move ${kind} ${seed}: stops and goes ${slides} times (${top.toFixed(2)})`);
    ok(on.every((q, i) => !i || q[2] <= on[i - 1][2] + 1e-9), `move ${kind} ${seed}: only down`); ok(crumbs < 5.2, `move ${kind} ${seed}: the small ones go first (${crumbs.toFixed(1)})`); ok(r.end - fly > 5.9 && r.end - fly < 10.2, `move ${kind} ${seed}: gone after ${(r.end - fly).toFixed(1)} s`); ok((kind === 'mob') === r.log.includes('fall'), `move ${kind} ${seed}: only the flat one falls off`);
    ok(run(kind, { rain: 1 }, { seed }).end < r.end - 1.4, `move ${kind} ${seed}: the rain takes it sooner`);
  }
  { const r = run('jelly', {}, { calm: true }); ok(r.rows.every(q => q[2] === 0.75 && q[5] === 0.15) && r.end < 4, 'calm: no flight, no slide'); }
  { let hit = false, miss = true, held = null; const r = run('mob', {}, { at: (t, sp) => { if (Math.abs(t - 1.5) < 0.009) { held = [sp.at(0.27, 0.75, 0.5625), sp.at(0.9, 0.2, 0.5625)]; miss = sp.rub(0.8, 0.2, 0.9, 0.2, 0.02, 0.5625); } if (t > 1.6 && t < 1.98) hit = sp.rub(0.2 + (t - 1.6), 0.74, 0.22 + (t - 1.6), 0.74, 0.02, 0.5625) || hit; } }); ok(held?.[0] === true && held[1] === false, `rub: a finger on it wipes, beside it turns the camera (${held})`); ok(hit && !miss, 'rub: only what the finger touches'); ok(r.end < 4.2 && r.log.includes('fall'), `rub: the flat one comes off (${r.end.toFixed(1)} s)`); }
  { const clear = []; run('mob', { fog: () => 0.5, clear: (...a) => clear.push(a) }); ok(clear.length > 40 && clear.every(a => a[4] > 0.02), `fog: it leaves a path (${clear.length})`); clear.length = 0; run('mob', { fog: () => 0, clear: (...a) => clear.push(a) }); ok(clear.length === 0, 'fog: none without fog'); }
  { const sp = mod.createSplats({ rnd: mod.rng(2) }); for (let i = 0; i < 12; i++) sp.add({ kind: i % 3 ? 'jelly' : 'mob', x: 0.1 + 0.03 * i, y: 0.8, R: 0.03, hw: 0.05, hh: 0.05, run: 0.3, at: i * 0.05 }, { from: { x: 0.3, y: 0.4, k: 0.2 }, col: [1, 0.5, 0.6], cell: 0, box: [0.1, 0.1, 0.8, 0.8], asp: 0.5625 }); ok(sp.list.length === SPLAT.max, `limit: ${sp.list.length} at once`);
    const S = new Float32Array(SPLAT.max * mod.ROWS * 4), B = new Float32Array(SPLAT.max * SPLAT.balls * 4), X = new Float32Array(SPLAT.max * 8); let fin = true, n = 0; for (let i = 0; i < 700; i++) { sp.step(1 / 60, { asp: 0.5625 }); n = Math.max(n, mod.pack(sp, { asp: 0.5625, dt: 1 / 60, slots: k => [k % 2 / 2, 0, 0.5] }, S, B, X)); fin &&= [S, B, X].every(a => a.every(Number.isFinite)); if (i === 200) sp.fade(0.3); if (i === 230) ok(!sp.live(), 'cut: all gone 0.3 s after the shot changes'); } ok(fin && n === SPLAT.max, `pack: finite numbers for ${n}`); }
  return bad;
}
void test('怪物噴玻璃（node）：糖果色、小怪的圖、斷界與狩獵的安排、飛行與滑落、手指擦、收掉', async () => { assert.deepEqual(await checks(await load()), []); });

const MUTANTS = {
  redJuice: ['const CANDY = [[0, 1, 0.46, 0.57],', 'const CANDY = [[0, 0.55, 0.08, 0.10],'], keepsBlood: ['    for (let n = 0; n < 3; n++) data[i + n] = out[n] * lift;', ''], greyIsRed: ['if (!(tinted > solid * 0.3)) return', 'if (false) return'],
  firstFrame: ['if (v > w) { w = v; best = an; }', 'if (!best) { w = v; best = an; }'], eggsToo: ['every(i => idle.has(i))', 'some(() => false)'], noMirrorScale: ['const w = f.width * Math.abs(l.scale[0])', 'const w = f.width'], notPremultiplied: ['bytes[o] = p.data[i] * a;', 'bytes[o] = p.data[i];'], neverShrinks: ['p = shrinkTo(p, room);', ''],
  tooMany: ['mobs: [1, 2, 3], jelly: [4, 6]', 'mobs: [1, 2, 3, 5], jelly: [4, 9]'], anySize: ['Math.sqrt(Math.min(1, SPLAT.area /', 'Math.sqrt(Math.max(1, 0.3 /'], onHero: ['  return !hit([hero[0] - body[0], hero[1] - body[1], hero[0] + body[0], hero[1] + body[2]]) && !avoid.some(hit);', '  return !avoid.some(hit);'], onButtons: ['&& !avoid.some(hit);', ';'],
  allAtOnce: ["if (i) t += s.kind === 'mob' ? rnd.in(0.34, 0.6) : rnd.in(0.1, 0.32);", ''], sameAgain: ['if (last?.mobs === mobs && flats.length > 1)', 'if (false)'], sameSide: ['last?.first ? -last.first : rnd.sign()', '1'],
  fromBehind: ['[0, 1, 7].includes(face)', 'true'], anyDistance: ['hero.size >= 0.1', 'true'], behindHim: ['mob.z < hero.z - 0.4', 'true'], noGap: ['t - last >= SPLAT.hunt.gapS', 'true'], alwaysFlat: ["Array(SPLAT.hunt.every).fill('jelly')", "Array(SPLAT.hunt.every).fill('mob')"],
  steady: ['rnd.in(0.2, 0.62) * (1 - 0.45 * late)', '0'], noStick: ['if (s.t > s.stick && !s.dry) {', 'if (!s.dry) {'], forever: ['if (s.t > s.life - 2.4 * rain || s.grip <= 0)', 'if (s.grip <= 0)'], rainSame: ['advance(s, dt, env) {\n    const { asp, rain = 0,', 'advance(s, dt, env) {\n    const { asp, rain: _r, rain = 0 * (env.rain = 0),'],
  crumbsStay: ['b.keep = Math.max(0, b.keep - dt * (0.62 + 1.3 * rain));', ''], calmMoves: ['if (calm) {', 'if (false) {'], rubNothing: ['s.grip -= L /', 's.grip -= 0 * L /'], rubAnywhere: ['< r + R; };', '< 9; };'], wipesFogAlways: ['if (s.veil > 0.05 && d > 0) clear?.(', 'if (d > 0) clear?.('], noPath: ['if (s.veil > 0.05 && d > 0) clear?.(...was, s.x / asp, s.y, s.hw * 0.8);', ''],
  noLimit: ['if (list.length >= SPLAT.max) return null;', ''], noCut: ['if (s.cutAt >= s.cut) s.dead = true;', ''],
};
void test('怪物噴玻璃（node）：每個變異都有一條規則抓得到', { timeout: 240000 }, async t => {
  for (const [name, [from, to]] of Object.entries(MUTANTS)) await t.test(name, async () => { let bad; try { bad = await checks(await load(swap(FILE, from, to))); } catch (e) { bad = [String(e)]; } assert.notDeepEqual(bad, [], `${name} survived`); });
});

// ---- 瀏覽器：真 WebGL ----
const ORIGIN = 'http://splat.test', W = 144, H = 256;
async function measure(served = {}) {
  const { chromium } = await import('playwright'), browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage({ viewport: { width: 300, height: 300 } }), errors = []; page.on('pageerror', e => errors.push(String(e))); page.on('console', m => { if (m.type() === 'error' || /INVALID_/.test(m.text())) errors.push(m.text().slice(0, 300)); });
    await page.route(`${ORIGIN}/**`, route => { const p = new URL(route.request().url()).pathname.slice(1); if (!p) return route.fulfill({ contentType: 'text/html', body: `<!doctype html><canvas width=${W} height=${H} style="width:${W}px;height:${H}px"></canvas>` }); try { return route.fulfill({ contentType: 'text/javascript', body: served[p] ?? read(p) }); } catch { return route.fulfill({ status: 404, body: '' }); } });
    await page.goto(`${ORIGIN}/`);
    const out = await page.evaluate(async ({ W, H }) => {
      const { installGlass } = await import('/odin-glass.mjs'), { default: PostProcess } = await import('/vendor/rbl/Renderer/Effects/PostProcess.js'), { createShaderProgram } = await import('/vendor/rbl/Utils/WebGL.js'), L = await import('/odin-glass-splat.mjs'), { createSplatLayer } = await import('/odin-glass-splat-gl.mjs');
      const gl = document.querySelector('canvas').getContext('webgl2', { antialias: false, preserveDrawingBuffer: true }), S = { t: 1000, tex: 0, draws: 0 }, make = gl.createTexture.bind(gl), kill = gl.deleteTexture.bind(gl); gl.createTexture = () => { S.tex++; return make(); }; gl.deleteTexture = t => { if (t) S.tex--; kill(t); }; for (const k of ['drawArrays', 'drawArraysInstanced']) { const f = gl[k].bind(gl); gl[k] = (...a) => { S.draws++; f(...a); }; }
      const glass = installGlass({ gl, PostProcess, Damage: { render() {} }, createProgram: createShaderProgram, map: () => 'prt_fild08', now: () => S.t, clock: () => 1797908400000 }); glass.force({ weather: 'clear', wet: 0 });
      const VS = '#version 300 es\nin vec2 aPosition; out vec2 vUv; void main() { vUv = aPosition * 0.5 + 0.5; gl_Position = vec4(aPosition, 0.0, 1.0); }', scene = createShaderProgram(gl, VS, '#version 300 es\nprecision highp float; in vec2 vUv; out vec4 o; void main() { o = vec4(0.25 + 0.1 * vUv.x, 0.33, 0.22, 1.0); }'), quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
      const frame = (dt = 16) => { S.t += dt; S.draws = 0; PostProcess.prepare(gl); gl.useProgram(scene); gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.enableVertexAttribArray(scene.attribute.aPosition); gl.vertexAttribPointer(scene.attribute.aPosition, 2, gl.FLOAT, false, 0, 0); gl.drawArrays(gl.TRIANGLES, 0, 6); PostProcess.render(gl); return S.draws; };
      const px = () => { const a = new Uint8Array(W * H * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, a); return Array.from(a); }, out = { errs: [] }; for (let i = 0; i < 4; i++) frame(300);
      out.bare = px(); out.tex0 = S.tex; out.draw0 = frame(0); const splats = L.createSplats({ rnd: L.rng(4) }), layer = createSplatLayer({ gl, createProgram: createShaderProgram, splats, now: () => S.t }); glass.over(layer); out.draw1 = frame(0); out.idle = px(); out.tex1 = S.tex;
      const pic = { w: 20, h: 16, data: new Uint8ClampedArray(20 * 16 * 4) }; for (let i = 0; i < 320; i++) pic.data.set([190, 40, 20, 255], i * 4); const put = (kind, x, y, at) => { const s = splats.add({ kind, x, y, R: 0.06, hw: 0.09, hh: 0.075, run: 0.2, at }, { from: { x: 0.28, y: 0.4, k: 0.2 }, col: L.juiceOf(pic), asp: W / H }); if (kind === 'mob') layer.dress(s, () => L.sheetCell(pic)); };
      put('mob', 0.17, 0.7, 0); put('jelly', 0.4, 0.8, 0.1); for (let i = 0; i < 70; i++) { frame(16); const e = gl.getError(); if (e) out.errs.push(e); } out.draw2 = frame(16); out.on = px(); out.tex2 = S.tex; out.claim = [glass.claims(43, 77), glass.claims(130, 230)];
      const b = document.querySelector('canvas').getBoundingClientRect(); glass.rub(1, b.left + 10, b.top + 77); for (let i = 1; i < 14; i++) { glass.rub(1, b.left + 10 + i * 9, b.top + 77); frame(16); } glass.rub(1, null); for (let i = 0; i < 60; i++) frame(16); out.wiped = splats.list.filter(s => s.kind === 'mob').length; for (let i = 0; i < 900; i++) frame(33); out.after = px(); out.tex3 = S.tex; out.live = splats.list.length; out.draw3 = frame(0);
      put('mob', 0.17, 0.7, 0); for (let i = 0; i < 30; i++) frame(16); glass.over(null); layer.clear(); frame(0); out.tex4 = S.tex; return out;
    }, { W, H });
    out.errors = errors; return out;
  } finally { await browser.close(); }
}
function verdict(r) {
  const bad = [], ok = (v, m) => { if (!v) bad.push(m); }, diff = (a, b) => a.reduce((n, v, i) => n + (Math.abs(v - b[i]) > 1 ? 1 : 0), 0);
  ok(r.errors.length === 0 && r.errs.length === 0, `gl: ${r.errors[0] ?? r.errs[0]}`); ok(diff(r.bare, r.idle) === 0 && r.draw1 === r.draw0 && r.tex1 === r.tex0, `idle: the same picture, ${r.draw1 - r.draw0} more draws, ${r.tex1 - r.tex0} more textures`);
  let touched = 0, red = 0; for (let i = 0; i < r.on.length; i += 4) { if (Math.abs(r.on[i] - r.bare[i]) + Math.abs(r.on[i + 1] - r.bare[i + 1]) + Math.abs(r.on[i + 2] - r.bare[i + 2]) > 30) { touched++; if (blood([r.on[i] / 255, r.on[i + 1] / 255, r.on[i + 2] / 255])) red++; } }
  ok(touched > W * H * 0.04 && touched < W * H * 0.4, `draw: ${touched} pixels`); ok(red === 0, `draw: ${red} blood pixels`); ok(r.draw2 === r.draw0 + 1 && r.tex2 === r.tex0 + 1, `draw: ${r.draw2 - r.draw0} more draws, ${r.tex2 - r.tex0} more textures`);
  ok(r.claim[0] === true && r.claim[1] === false, `finger: on it wipes, off it turns the camera (${r.claim})`); ok(r.wiped === 0, 'finger: the flat one came off'); ok(r.live === 0 && r.tex3 === r.tex0 && r.draw3 === r.draw0, `after: ${r.live} left, ${r.tex3 - r.tex0} textures, ${r.draw3 - r.draw0} draws`); ok(diff(r.bare, r.after) < W * H * 0.4, 'after: clean glass'); ok(r.tex4 === r.tex0, `after clear: ${r.tex4 - r.tex0} textures`);
  return bad;
}
void test('怪物噴玻璃（真 WebGL）：沒東西時一模一樣、有東西多一次繪製與一張圖集、沒有血色、擦得掉、收掉後全還', { timeout: 240000 }, async () => { assert.deepEqual(verdict(await measure()), []); });
const GL = 'odin-glass-splat-gl.mjs', GLASS = 'odin-glass.mjs', GL_MUTANTS = {
  keepsAtlas: [GL, 'if (atlas && t - used > idleMs) drop();', ''], alwaysDraws: [GL, 'this.dt = 0; if (!n) return;', 'this.dt = 0;'], twoDraws: [GL, 'g.drawArraysInstanced(g.TRIANGLE_STRIP, 0, 4, n * 2);', 'g.drawArraysInstanced(g.TRIANGLE_STRIP, 0, 4, n); g.drawArraysInstanced(g.TRIANGLE_STRIP, 0, 4, n * 2);'],
  neverClaims: [GLASS, 'if (active && over?.at(', 'if (false && over?.at('], neverRubs: [GLASS, '        over?.rub(...seg, R, asp);', ''], notDrawn: [GLASS, '    over?.draw(g, {', '    if (false) over?.draw(g, {'], notStepped: [GLASS, 'over.step(t, around);', ''], clearLeaks: [GL, 'clear() { splats.clear(); drop(); },', 'clear() { splats.clear(); },'],
};
void test('怪物噴玻璃（真 WebGL）：每個變異都抓得到', { timeout: 600000 }, async t => {
  for (const [name, [file, from, to]] of Object.entries(GL_MUTANTS)) await t.test(name, async () => { assert.notDeepEqual(verdict(await measure({ [file]: swap(file, from, to) })), [], `${name} survived`); });
});
