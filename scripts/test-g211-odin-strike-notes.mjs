// 節奏手勢畫法自測（不開瀏覽器，1 秒內）：node --test test-g211-odin-strike-notes.mjs
// 放進產品時：檔案放 scripts/，NOTES_DIR 不用設（預設讀 ops/ro-stack/dashboard/）。在 g211-strike-ui 裡跑：NOTES_DIR=本夾、GESTURE=手勢分支的 odin-strike-gesture.mjs
import assert from 'node:assert/strict'; import { test } from 'node:test'; import { pathToFileURL } from 'node:url';
const HERE = new URL('../ops/ro-stack/dashboard/', import.meta.url).href, DIR = process.env.NOTES_DIR ? pathToFileURL(`${process.env.NOTES_DIR}/`).href : HERE, load = f => import(new URL(f, DIR).href);
const N = await load('odin-strike-notes.mjs'), { createNotePaint } = await load('odin-strike-notes-paint.mjs'), G = await import(process.env.GESTURE ? pathToFileURL(process.env.GESTURE).href : new URL('odin-strike-gesture.mjs', HERE).href);
const { LOOKS, NOTE_CAP, NOTE_FLOATS: F, NOTE_MS, NOTE_TINT, drawLook, heatAt, noteMesh } = N, data = new Float32Array(NOTE_CAP * F), SIZES = [[393, 852], [375, 553], [360, 640], [430, 932], [852, 393], [1180, 820]], KINDS = ['tap', 'slide', 'back', 'spin', 'hold'];
const rng = seed => () => { seed = seed * 1664525 + 1013904223 >>> 0; return seed / 2 ** 32; };
// 一種手勢玩到第 u 毫秒（真的時間軸＋機器手指），回傳和 scene() 同形狀的資料
function play(kind, u, { w = 393, h = 852, how = {}, touch = true } = {}) {
  const short = Math.min(w, h), goal = { x: w / 2, y: h * 0.5, r: short * 0.2 }, mobs = [[0.3, 0.42], [0.66, 0.44], [0.48, 0.66]].map(([x, y], id) => ({ id, x: w * x, y: h * y })); let lay = null; for (let s = 1; s < 60 && lay?.kind !== kind; s++) lay = G.layout(kind === 'back' ? 'slide' : kind, { size: { w, h }, goal, mobs, rnd: rng(s * 7919 + 12345) });
  assert.equal(lay.kind, kind); const P = G.PLAN[kind], from = P.free ? 200 : 0, act = G.createAct({ lay, start: 0 }), end = u + from; let down = false, hit = null, t = 0;
  for (; t <= end; t += 8) { const p = touch ? G.bot(lay, t - from, how) : { down: false }; let r; if (p.down && !down) r = act.down(p.x, p.y, t); else if (p.down) { act.move(p.x, p.y); r = act.tick(t); } else r = down ? act.up(t) : act.tick(t); down = p.down; if (r) hit ??= { t, grade: r.grade, lay, line: r.line }; }
  const s = act.state(t - 8); return { t: t - 8, act: { kind, lay, plan: P, live: !s.over, ...s }, hit, view: { w, h } };
}
let look = 'forge'; const each = fn => { for (look of LOOKS) fn(look); look = 'forge'; };
const mesh = o => { data.fill(NaN); const n = noteMesh(data, { look, ...o }); return Array.from({ length: n }, (_, i) => data.slice(i * F, i * F + F)); }; // 一個頂點：x y｜u v｜走向｜種類 冷熱 濃度 鑲嵌｜r g b 躲在主角後面
const gem = v => v[6] === 0 && v[2] >= 64 / 512 - 1e-6 && v[2] <= 128 / 512 + 1e-6 && v[3] >= 320 / 640 - 1e-6 && v[3] <= 384 / 640 + 1e-6, heat = v => v[7], alpha = v => v[8], near = (v, c) => c.every((q, i) => Math.abs(v[10 + i] - q) < 1e-4), golden = v => alpha(v) > 0.003 && (heat(v) > 0 || near(v, NOTE_TINT.gold)), seen = list => list.filter(v => alpha(v) > 0.003);
const q = (at, o = {}) => ({ goal: 78.6, goalA: 1, band: 0, edge: 78.6 * at, edgeA: 1, hot: 0, lamp: -1, ghost: 0, ghostA: 0, tint: null, burst: -1, side: -1, dark: 0, ...o }), ring = (kind, at, o) => ({ view: { w: 393, h: 852 }, t: 500, ring: { q: q(at, o), x: 196, y: 400, over: 0, kind } });

// 四顆燈：六個頂點一塊、整塊落在圖集的燈那一格。回傳 { 幾顆, 亮著幾顆 }
const lampsOf = l => { let all = 0, lit = 0; for (let i = 0; i + 5 < l.length; i++) if (l.slice(i, i + 6).every(gem) && l[i][2] < l[i + 1][2] - 0.1) { all++; if (l[i][9] > 1) lit++; i += 5; } return { all, lit }; };

test('收圈的指印：放在指定的地方、和蓄力同一個大小，環本身一個頂點都不變；圈合上那一刻變金色；減少動態時不動、四燈全亮才變金色；不超過頂點上限（使用者 12/25）', () => {
  each(() => { const at = { x: 106, y: 516 }, add = (size, o, t = 500) => { const base = ring('disc', size, o), plain = mesh({ ...base, t }), list = mesh({ ...base, t, ring: { ...base.ring, press: at } }); assert.deepEqual(list.slice(0, plain.length), plain, '環不變'); assert.ok(list.length < NOTE_CAP); return list.slice(plain.length); };
    const wait = add(1.6), hit = add(1.02, { hot: 1 }); assert.ok(wait.length > 100); for (const v of wait) assert.ok(Math.hypot(v[0] - at.x, v[1] - at.y) < 100, '都在指印附近'); assert.ok(!wait.some(golden), '還沒到不亮金色'); assert.ok(hit.some(golden), '合上變金色');
    assert.deepEqual(add(1, { edgeA: 0, lamp: 2 }, 500), add(1, { edgeA: 0, lamp: 2 }, 900), '減少動態：不動'); assert.ok(!add(1, { edgeA: 0, lamp: 3 }).some(golden)); assert.ok(add(1, { edgeA: 0, lamp: 4 }).some(golden)); });
});
test('抽外觀：機會一樣、不連續兩次同一種', () => {
  const rnd = rng(5), seen = {}; let last = null; for (let i = 0; i < 3000; i++) { const k = drawLook(last, rnd); if (LOOKS.length > 1) assert.notEqual(k, last); seen[k] = (seen[k] ?? 0) + 1; last = k; } for (const k of LOOKS) assert.ok(Math.abs(seen[k] / 3000 - 1 / LOOKS.length) < 0.05, `${k} ${seen[k]}`);
});
test('每一種手勢、每一刻、每種畫面都畫得出來，頂點不超過上限、沒有壞數字', () => {
  let most = 0, where = ''; const check = (o, why) => { const list = mesh(o); if (list.length > most) [most, where] = [list.length, why]; assert.ok(list.length < NOTE_CAP, `${why} 頂點 ${list.length}`); for (const v of list) for (const x of v) assert.ok(Number.isFinite(x), why); };
  each(() => { for (const [w, h] of SIZES) for (const kind of KINDS) for (const how of [{}, { dt: -620, cover: 0.3, turns: 0.7 }]) for (let u = -200; u <= 3300; u += 170) { const s = play(kind, u, { w, h, how }), hit = s.hit && s.hit.grade !== 'miss' ? { ms: s.t - s.hit.t, grade: s.hit.grade, lay: s.hit.lay, line: s.hit.line } : null; for (const eco of [false, true]) check({ view: s.view, t: s.t, eco, act: s.act, spin: { speed: 2, angle: 3 }, press: { x: 60, y: 60 }, hit, guide: { x: 90, y: 300, down: u % 340 === 0, trail: [[80, 290], [85, 295], [90, 300]], since: 40 } }, `${look} ${kind} ${w}×${h} u${u}`); }
  for (const kind of ['disc', 'iris', 'ring']) for (let at = 4; at >= 0.6; at -= 0.1) check(ring(kind, at), `${look} ${kind}`); }); console.log(`最多 ${most} 個頂點：${where}`); assert.ok(most <= 6000, `${most}`);
});
test('金色只留給「現在」：還沒到、也還沒做對任何事之前，一點金都沒有', () => { each(() => {
  for (const kind of ['disc', 'iris', 'ring']) for (let at = 4; at > 1.001; at -= 0.05) assert.equal(mesh(ring(kind, at)).filter(golden).length, 0, `${kind} ${at}`);
  for (const [kind, until] of [['tap', 950], ['slide', 950], ['back', 950]]) for (let u = 0; u <= until; u += 50) { const s = play(kind, u, { touch: false }); assert.equal(mesh({ view: s.view, t: s.t, act: s.act }).filter(golden).length, 0, `${kind} ${u}`); }
  for (let u = 50; u < 1450; u += 100) { const s = play('hold', u); assert.equal(mesh({ view: s.view, t: s.t, act: s.act }).filter(golden).length, 0, `hold ${u}`); } for (const kind of ['spin', 'hold']) { const s = play(kind, -50); assert.equal(mesh({ view: s.view, t: s.t, act: s.act, press: { x: 90, y: 500 } }).filter(golden).length, 0, `${kind} 還沒按`); }
}); });
test('到了那一刻：兩格內燒滿、亮 110 毫秒、再退回冷的；三種外觀同一道信號（金線、十字光、四顆燈一樣多）', () => {
  const signal = () => { const l = seen(mesh(ring('disc', 1, { hot: 1 }))), line = l.filter(v => v[6] === 4 && near(v, NOTE_TINT.gold)), rings = new Set(); for (let i = 0; i + 1 < line.length; i += 6) { const [a, b] = [line[i], line[i + 1]]; rings.add(`${Math.round(Math.hypot((a[0] + b[0]) / 2 - 196, (a[1] + b[1]) / 2 - 400) * 2)}／${Math.round(Math.hypot(a[0] - b[0], a[1] - b[1]))}`); } // 半徑／粗細
    return { 十字光: l.filter(v => v[6] === 5).length / 6, 金線: rings.size, 燈: lampsOf(l).all }; }; each(() => assert.deepEqual(signal(), { 十字光: 4, 金線: 3, 燈: 4 }, look));
  assert.equal(heatAt(-1), 0); assert.equal(heatAt(0), 0); assert.equal(heatAt(NOTE_MS.ignite), 1); assert.equal(heatAt(NOTE_MS.hold - 1), 1); assert.ok(heatAt(200) < 1); assert.equal(heatAt(NOTE_MS.hold + NOTE_MS.cool), 0); assert.ok(seen(mesh(ring('disc', 1, { hot: 1 }))).some(v => heat(v) === 1));
  for (const [kind, u] of [['tap', 1050], ['slide', 1050]]) { const s = play(kind, u, { touch: false }); assert.ok(seen(mesh({ view: s.view, t: s.t, act: s.act })).some(v => heat(v) === 1), kind); }
});
test('靠近的圈：三種外觀同一條判定線，永遠在「目標半徑 × 幾倍」，到了剛好疊上', () => { each(() => {
  for (const kind of ['disc', 'iris', 'ring']) for (const at of [3.5, 2.5, 1.5, 1]) { const list = mesh(ring(kind, at)).filter(v => v[6] === 4), mid = []; for (let i = 0; i + 1 < list.length; i += 6) mid.push(Math.hypot((list[i][0] + list[i + 1][0]) / 2 - 196, (list[i][1] + list[i + 1][1]) / 2 - 400)); assert.ok(mid.filter(r => Math.abs(r - 78.6 * at) < 0.05).length >= 18, `${look} ${kind} ${at}`); }
}); });
test('四顆寶石跟著鼓一顆顆亮；減少動態照 lamp 亮', () => {
  const lit = o => lampsOf(mesh(o)).lit; each(() => { for (const [at, n] of [[3.9, 1], [2.9, 2], [1.9, 3], [1, 4]]) assert.equal(lit(ring('disc', at)), n, `${at} 倍`); for (const lamp of [0, 1, 2, 3]) assert.equal(lit(ring('disc', 1, { edge: 0, edgeA: 0, lamp })), lamp); });
});
test('收得乾淨：命中 400（收圈 700）毫秒後、失手 520 毫秒後什麼都不剩', () => { each(() => {
  const s = play('slide', 2600); assert.equal(s.hit.grade, 'perfect'); const at = ms => mesh({ view: s.view, t: 0, hit: { ms, grade: 'perfect', lay: s.hit.lay, line: s.hit.line } }); assert.ok(at(60).length > 300); assert.equal(seen(at(NOTE_MS.stop + NOTE_MS.quick.burst + NOTE_MS.quick.settle + 1)).length, 0); assert.equal(seen(mesh(ring('disc', 1, { edgeA: 0, goalA: 0, burst: 0.9999 }))).length, 0); assert.ok(NOTE_MS.stop + NOTE_MS.quick.burst + NOTE_MS.quick.settle <= 400);
  const m = play('hold', 900, { how: { dt: -620 } }); assert.ok(m.act.deadAt !== null); const rosy = t => seen(mesh({ view: m.view, t, act: m.act })).filter(v => near(v, NOTE_TINT.rose)).length; assert.ok(rosy(m.act.deadAt + 100) > 0); assert.equal(rosy(m.act.deadAt + NOTE_MS.miss + 1), 0);
}); });
test('轉盤的整圈：本體那段弧加上這兩條＝剛好一整圈，不重疊；從接點往上合', () => {
  for (const sign of [1, -1]) { const lay = { kind: 'spin', c: [200, 400], R: 110 }, line = G.cutOf(lay, { sign }), turn = ([p, q]) => Math.atan2(q - 400, p - 200), two = N.loopCut(lay, line, 2.5), long = l => l.slice(1).reduce((a, p, i) => a + Math.hypot(p[0] - l[i][0], p[1] - l[i][1]), 0);
    for (const p of two.flat()) assert.ok(Math.abs(Math.hypot(p[0] - 200, p[1] - 400) - 110) < 1e-6); assert.ok(Math.abs(long(line) + long(two[0]) + long(two[1]) - Math.PI * 220) < 1.5, `${sign} 總長 ${long(line) + long(two[0]) + long(two[1])}`);
    const same = (a, b) => assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6); same(two[0][0], line.at(-1)); same(two[1][0], line[0]); same(two[0].at(-1), two[1].at(-1)); assert.ok(Math.abs(turn(two[0].at(-1)) + Math.PI / 2) < 1e-6, '在頭頂合起來'); same(N.loopCut(lay, line, 2.5, 0)[0].at(-1), line.at(-1)); }
});
test('畫布層：建幾個刪幾個；放掉之後才載好的圖不收；沒備好就不畫', async () => {
  const live = new Map(), count = { draw: 0 }, gl = new Proxy({}, { get(_, k) { if (k === 'getExtension') return () => null; if (k === 'getProgramParameter') return () => true; if (k === 'getAttachedShaders') return () => []; if (/^(create|delete)(Texture|Buffer|VertexArray|Program)$/.test(k)) { const what = k.slice(6); return k[0] === 'c' ? () => { live.set(what, (live.get(what) ?? 0) + 1); return { what }; } : x => { if (x) live.set(what, live.get(what) - 1); }; } if (k === 'createShader') return () => ({}); if (k === 'drawArrays') return () => { count.draw++; }; if (k === 'getAttribLocation') return () => 0; if (/^[A-Z]/.test(k)) return k; return () => ({}); } });
  let give; const notes = createNotePaint({ urls: { notes: 'x' }, load: () => new Promise(ok => { give = () => ok({ width: 512, height: 640, close() {} }); }) }), s = play('tap', 1200), frame = { gl, scene: { ...s.act, hit: null, ghost: null }, box: { w: 393, h: 852 }, t: s.t }; assert.equal(notes.paint(frame), 0, '還沒 prepare');
  for (let round = 0; round < 6; round++) { const p = notes.prepare(gl); assert.equal(notes.paint(frame), 0, '圖還沒到'); give(); await p; assert.ok(notes.ready()); assert.ok(notes.paint(frame) > 0); assert.ok(notes.bytes() > 1e6); notes.free(); assert.deepEqual([live.get('Texture'), live.get('Buffer'), live.get('VertexArray'), live.get('Program')], [0, 0, 0, 1], `第 ${round} 輪`); assert.equal(notes.bytes(), 0); }
  const late = notes.prepare(gl); notes.free(); give(); await late; assert.equal(live.get('Texture'), 0, '放掉之後才到'); assert.equal(notes.ready(), false); notes.destroy(); assert.equal(live.get('Program'), 0); assert.equal(count.draw, 6);
});
