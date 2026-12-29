// 石頭擺哪、草、小花、遠山、薄霧、飄的花瓣。公式、擺放與種子照 anime-meadow（andrewtdiz，https://github.com/andrewtdiz/anime-meadow ，MIT），自己重寫。
import { Dice, ROCKS, TAU, TREES, abs, atan2, chanceOf, clamp, cos, floor, hypot, landHeight, max, min, mix, pathX, pow, round, sin, soilAt, sqrt, ss } from './base.js';
const F = a => new Float32Array(a);

/** 一叢草：葉子以 2.399 弧度螺旋排，每片是往上收尖的帶子。回傳每點 7 個數：左右、高低、第幾片、偏移xz、轉向、號碼 */
export function tuft(blades, rows, wide) {
  const fat = rows === 1 && wide === 1 ? 1.15 : 1; // 短草只剩一個三角形時加寬，補回少一段瘦掉的面積
  const v = [], idx = [];
  for (let b = 0; b < blades; b++) { const a = b * 2.399 + .4, r = wide * sqrt((b + .35) / blades), first = v.length / 7, seed = (b * .618 + .13) % 1; for (let i = 0; i <= rows; i++) for (const s of i === rows ? [0] : [-1, 1]) v.push(s * fat, i / rows, b, cos(a) * r, sin(a) * r, a * 1.7, seed); for (let i = 0; i < rows - 1; i++) { const k = first + i * 2; idx.push(k, k + 1, k + 2, k + 2, k + 1, k + 3); } const k = first + (rows - 1) * 2; idx.push(k, k + 1, k + 2); }
  return { v: F(v), i: new Uint16Array(idx) };
}
/** 平均撒的草叢位置（跟著鏡頭滑動的方塊） */
export function patch(count, span, rnd) { const o = new Float32Array(count * 4), side = Math.ceil(sqrt(count)), cell = span / side; for (let i = 0; i < count; i++) { const k = (i * 7919) % (side * side); o.set([(k % side + rnd()) * cell, (floor(k / side) + rnd()) * cell, rnd() * TAU, rnd()], i * 4); } return o; }

/** 地面圓盤：腳下細、遠處粗 */
export function disc() {
  const N = 144, R = [], p = [0, 0, 0], idx = []; for (let r = 2; r < 25; r += 2.3) R.push(r); for (let r = 25; r < 230; r *= 1.055) R.push(r); for (const r of R) for (let i = 0; i < N; i++) { const a = i / N * TAU; p.push(cos(a) * r, 0, sin(a) * r); }
  for (let i = 0; i < N; i++) idx.push(0, 1 + (i + 1) % N, 1 + i); for (let k = 0; k + 1 < R.length; k++) { const a = 1 + k * N, b = a + N; for (let i = 0; i < N; i++) { const n = (i + 1) % N; idx.push(a + i, a + n, b + i, b + i, a + n, b + n); } } return { v: F(p), i: new Uint16Array(idx) };
}

/** 石頭擺放。shapes＝rocks.json；回傳每種形狀的擺放（每個 8 個數：xyz、轉、橫、高、整顆高、晚多久）、輪廓，和石上石邊可以長草的點 */
export function layRocks(shapes, edges) {
  const kinds = new Map(), dice = new Dice(1618), nooks = [];
  const kindOf = (name, high) => {
    let k = kinds.get(name); if (k) return k; const spots = shapes[name].spots, out = Array(32).fill(0); for (const p of spots) { if (p[1] < -.20 * high || p[1] > .14 * high) continue; const i = floor((atan2(p[2], p[0]) / TAU + 1) * 32 + .5) % 32; out[i] = max(out[i], hypot(p[0], p[2])); }
    const all = out.map((v, i) => v > 0 ? v : max(out[(i + 1) % 32], out[(i + 31) % 32], out[(i + 2) % 32], out[(i + 30) % 32])), outline = all.map((v, i) => .5 * v + .25 * (all[(i + 1) % 32] + all[(i + 31) % 32])); kinds.set(name, k = { spots, outline, puts: [] }); return k;
  };
  function put(name, made, high, x, z, r, h, turn) {
    const kind = kindOf(name, high), k = r / made, tall = h / high, c = cos(turn), s = sin(turn), out = kind.outline; let y = landHeight(x, z), low = y; for (let i = 0; i < 32; i += 4) { const a = i / 32 * TAU, d = out[i] * k; low = min(low, landHeight(x + cos(a) * d, z + sin(a) * d)); } y = y * .55 + low * .45;
    kind.puts.push([x, y, z, turn, k, tall, h, dice.range(0, .12)]); if (r < .4) return;
    for (const p of kind.spots) if (p[3] > .92 && p[1] > .30 * high && dice.next() < .40) nooks.push([(p[0] * c + p[2] * s) * k + x, p[1] * tall + y, (p[2] * c - p[0] * s) * k + z, 1, 1]);
    const big = hypot(x, z) > 25 ? clamp(r * .8, 1.1, 2) : 1; for (let i = 0; i < 32; i++) { if (dice.next() > .80) continue; const a = (i + dice.range(-.4, .4)) / 32 * TAU, d = out[i] * k + dice.range(-.02, .10), lx = cos(a) * d, lz = sin(a) * d, px = lx * c + lz * s + x, pz = lz * c - lx * s + z; nooks.push([px, landHeight(px, pz), pz, 0, big]); }
  }
  const piece = (x, z, r, h) => put(`Stone${floor(dice.next() * 6)}`, 1, .75, x, z, r, h, dice.range(0, TAU)), pebble = (x, z, r) => put(`Pebble${floor(dice.next() * 6)}`, 1, .62, x, z, r, r * dice.range(.45, .85), dice.range(0, TAU));
  const scree = (x, z, name, high, scale, turn, many) => { const out = kindOf(name, high).outline, side = dice.range(0, TAU), c = cos(turn), s = sin(turn); for (let i = 0; i < many; i++) { const a = i % 3 === 0 ? dice.range(0, TAU) : side + dice.range(-1, 1) * dice.range(.2, 1.5), k = floor((a / TAU + 2) * 32) % 32, r = .035 + .13 * pow(dice.next(), 2.2) * sqrt(scale), d = out[k] * scale + r * dice.range(.2, .9) + .55 * pow(dice.next(), 2.4), lx = cos(a) * d, lz = sin(a) * d, px = x + lx * c + lz * s, pz = z + lz * c - lx * s, deep = soilAt(px, pz) < -.35; if (deep && (r < .07 || i % 2 === 0)) continue; pebble(px, pz, deep ? r * 1.4 : r); } };
  ROCKS.forEach((k, i) => { put(`Near${i}`, k.r, k.h, k.x, k.z, k.r, k.h, 0); scree(k.x, k.z, `Near${i}`, k.h, 1, 0, 26); const many = 3 + floor(dice.next() * 2), from = dice.range(0, TAU), out = kindOf(`Near${i}`, k.h).outline; for (let n = 0; n < many; n++) { const a = from + n * dice.range(.55, .95), r = k.r * (n === 0 ? dice.range(.36, .46) : dice.range(.14, .27)), far = out[floor((a / TAU + 1) * 32) % 32] + r * (n === 0 ? .35 : dice.range(.45, 1.3)); piece(k.x + cos(a) * far, k.z + sin(a) * far, r, min(k.h * .70, r * dice.range(.60, .95))); } });
  [[-128, 29.5, 2.7], [-62, 29, 2.4], [-20, 30, 3], [24, 28.6, 2.2], [66, 29.6, 2.6], [118, 29, 2.3], [160, 30, 3], [201, 28.6, 2.1], [-108, 44, 3.4], [-48, 47, 4], [150, 52, 4.2], [40, 50, 3.8]].forEach(([way, far, size], i) => {
    const a = way / 180 * Math.PI, x = cos(a) * far, z = sin(a) * far; if (abs(x - pathX(z)) < size + 2.2) return; const name = `Great${i % 6}`, turn = dice.range(0, TAU); put(name, 3, 2.8, x, z, size, size * dice.range(.78, 1.05), turn); if (far < 32) scree(x, z, name, 2.8, size / 3, turn, 14);
    for (let n = 0; n < 4; n++) { const b = a + Math.PI / 2 + n * 1.57 + dice.range(-.5, .5), r = size * dice.range(.26, .66), d = size * dice.range(.95, 1.20) + r * .45, px = x + cos(b) * d, pz = z + sin(b) * d, h = r * dice.range(.60, 1); r > 1.25 ? put(`Great${(i + n * 2 + 1) % 6}`, 3, 2.8, px, pz, r, h, dice.range(0, TAU)) : piece(px, pz, r, h); }
  });
  for (let i = 0; i < 46; i++) { const a = i * 2.39996, far = 12 + 34 * sqrt(dice.next()), x = cos(a) * far, z = sin(a) * far, soil = soilAt(x, z); if (soil > -.2 || ROCKS.some(k => hypot(k.x - x, k.z - z) < k.r + 1)) continue; const deep = soil < -1.1; if (deep && i % 3 !== 0) continue; const r = deep ? dice.range(.52, .74) : dice.range(.16, .42); piece(x, z, r, r * (deep ? dice.range(.85, 1.05) : dice.range(.45, .8))); }
  for (let i = 0; i < edges.stones.length; i += 2) { const x = edges.stones[i] / 100, z = edges.stones[i + 1] / 100; if (!ROCKS.some(k => hypot(k.x - x, k.z - z) < k.r + .3)) pebble(x, z, .022 + .060 * pow(dice.next(), 2)); }
  ROCKS.forEach((k, i) => scree(k.x, k.z, `Near${i}`, k.h, 1, 0, 18)); return { kinds, nooks };
}
/** 石頭腳下那圈軟陰影 */
export function collar(outline, wide) {
  const v = [], idx = []; for (const [k, out, dark] of [[.70, 0, 1], [1, 0, .95], [1, .35, .50], [1, 1, 0]]) for (let i = 0; i < 32; i++) { const a = i / 32 * TAU, d = outline[i] * k + wide * out; v.push(cos(a) * d, 0, sin(a) * d, dark); }
  for (let q = 0; q < 3; q++) for (let i = 0; i < 32; i++) { const a = q * 32 + i, b = q * 32 + (i + 1) % 32; idx.push(a, b, a + 32, b, b + 32, a + 32); } return { v: F(v), i: new Uint16Array(idx) };
}

/** 短草叢（沙路邊、石頭上與腳邊）、山坡大草叢、山坡小花 */
export function meadow(edges, nooks) {
  const chance = chanceOf(40503), between = (a, b) => a + (b - a) * chance(), S = [], sprig = (x, y, z, high, wide) => { const c = chance(); S.push(x, y, z, c, high, wide, between(0, TAU)); }, free = (x, z) => !ROCKS.some(k => hypot(k.x - x, k.z - z) < k.r * .95) && !TREES.some(k => hypot(k.x - x, k.z - z) < .45 * k.size);
  const row = (list, h0, h1, w0, w1) => { for (let i = 0; i < list.length; i += 2) { const x = list[i] / 100, z = list[i + 1] / 100; if (free(x, z)) sprig(x, 0, z, between(h0, h1), between(w0, w1)); } }; row(edges.turf, .07, .17, .03, .075); row(edges.sand, .05, .11, .02, .045);
  const HILLS = 6500, hills = new Float32Array(HILLS * 4), drift = (x, z) => .5 + .25 * (sin(x * .11 + 1.3) * cos(z * .13 - .7) + sin(x * .047 - z * .061 + 2));
  for (let i = 0; i < HILLS; i++) { let x = 0, z = 0; for (let t = 0; t < 5; t++) { const a = between(0, TAU), r = 40 + 118 * pow(chance(), .85); x = cos(a) * r; z = sin(a) * r; if (chance() < .12 + 1.1 * ss(.42, .72, drift(x, z))) break; } hills.set([x, z, between(0, TAU), chance()], i * 4); }
  const heads = []; for (let i = 0; i < 110; i++) { const a = i * 2.39996 + .4, r = 50 + 85 * sqrt((i + .5) / 110), cx = cos(a) * r, cz = sin(a) * r, wide = between(1.4, 4.2), kin = chance(), many = 8 + floor(20 * chance()); for (let k = 0; k < many; k++) { const b = between(0, TAU), d = wide * pow(chance(), .8), hue = chance() < .8 ? kin : chance(); heads.push(cx + cos(b) * d, cz + sin(b) * d * .7, chance(), hue); } }
  for (const [x, y, z, top, much] of nooks) { if (top > .5) { if (chance() < .62) sprig(x, y, z, -between(.05, .12), between(.03, .07)); continue; } const soil = hypot(x, z) < 45 ? soilAt(x, z) : -9; if (chance() < (soil > 0 ? .50 : .92)) { const big = (soil > 0 ? 1 : 1.6) * much; sprig(x, y - (much > 1 ? .04 : 0), z, between(.08, .20) * big, between(.03, .07) * big); } }
  return { sprigs: F(S), hills, heads: F(heads) };
}

/** 野花：一叢叢，每叢大多同一種。每朵 8 個數：xz、號碼、種類、高出草多少、大小、轉、色 */
export function flowers() {
  const MIX = [[.44, .34, .20, 0, .02], [.82, .10, .08, 0, 0], [.14, .78, .08, 0, 0], [.20, .06, .74, 0, 0], [0, 0, 0, 0, 1], [.16, 0, .16, .66, .02]];
  const D = [[-4.2, 9.3, 1.2, 1.2, .3, 230, 0], [-4, 6, 1.3, .7, -.1, 90, 1], [-5.4, 7, .7, .8, .3, 50, 3], [-4.6, 7.6, .6, .4, .8, 8, 4], [-4.2, 11.8, 1.3, 1, .2, 120, 2], [-8.4, 13.6, 1.5, 1.2, .4, 80, 0], [-3, 17.4, 1.5, 1.8, 0, 90, 1], [5, 7.6, 1, 1.4, -.1, 200, 0], [5.6, 10.4, 1.2, 1.2, 0, 70, 3], [6.4, 4.7, 1.7, .7, .2, 100, 2], [9.6, 4.3, 1.4, .7, .1, 60, 1], [6.7, 6.2, .6, .5, 0, 8, 4], [7, 12.4, 1.9, 1.3, .4, 120, 3], [4.8, 16.2, 1.3, 1.9, .1, 100, 1], [9.4, 15.6, 1.4, 1.6, 0, 70, 5], [-8.2, -7.4, 1.4, 2.1, .2, 130, 1], [-11.6, -3, 1.2, 1.5, -.3, 110, 0], [-7, -10.7, 1, 1.2, 0, 60, 2], [-10.6, -5.6, .8, .8, 0, 9, 4],
    [-14.6, -3.4, 1.8, 1.4, .4, 90, 5], [-14.8, 1.6, 1.6, 1.5, 0, 80, 2], [-14, 9.4, 1.7, 2, .2, 90, 0], [6.6, -8.4, 1.8, 1.2, -.5, 130, 0], [9.9, -6.6, 1.7, .9, .1, 100, 2], [4.2, -12.4, 1.2, 1.7, .5, 90, 3], [9, -9.6, .9, .7, 0, 9, 4], [3.1, -16.8, 1.7, 1.4, 0, 90, 1], [10.4, -15.6, 1.8, 1.3, .3, 80, 5], [17.8, -1.9, 2, .9, 0, 80, 0], [19.6, 6.6, 1.5, 1.9, .2, 80, 5], [-13, -17.8, 1.9, 1.3, .3, 80, 0], [-17.6, -9.4, 1.6, 2, 0, 80, 5], [4.6, -24.6, 2, 1.3, .2, 80, 2]];
  const chance = chanceOf(20241), pick = m => { let left = chance(), k = 0; while (k < 4 && left >= MIX[m][k]) { left -= MIX[m][k]; k++; } return k; }, blocked = (x, z, room) => ROCKS.some(r => hypot(x - r.x, z - r.z) < r.r + room) || TREES.some(t => hypot(x - t.x, z - t.z) < .75 * t.size + room), L = [];
  for (let i = 0; i < 40; i++) { const a = i * 2.39996 + .7, r = 21 + 25 * sqrt((i + .5) / 40); D.push([cos(a) * r, sin(a) * r, 1.6 + 1.6 * chance(), 1.1 + 1.2 * chance(), a, 44 + floor(34 * chance()), [5, 0, 2, 5, 1, 3][i % 6]]); }
  for (const [cx, cz, rx, rz, turn, full, m] of D) {
    const count = round(full * .63), c = cos(turn), s = sin(turn), first = L.length; let fx = 0, fz = 0, spread = 1, kin = 0, left = 0;
    for (let i = 0; i < count; i++) {
      if (left <= 0) { const a = chance() * TAU, r = sqrt(chance()); fx = cx + cos(a) * r * rx * c - sin(a) * r * rz * s; fz = cz + cos(a) * r * rx * s + sin(a) * r * rz * c; left = 8 + floor(16 * chance()); spread = .11 * sqrt(left) * (.8 + .6 * chance()); kin = pick(m); }
      for (let t = 0; t < 6; t++) { const a = chance() * TAU, r = pow(chance(), .7) * (chance() < .12 ? 2.4 : 1) * spread * (1 + t * .12), x = fx + cos(a) * r, z = fz + sin(a) * r; let near = blocked(x, z, .12); for (let k = first; k < L.length && !near; k++) near = abs(L[k][0] - x) < .085 && abs(L[k][1] - z) < .085; if (near) continue; const kind = chance() < .72 ? kin : pick(m), big = [.054, .050, .046, .062, .100][kind], seed = chance(), clear = kind === 4 ? .22 + .16 * chance() : .08 + .15 * chance(), size = big * (.78 + .45 * chance()); L.push([x, z, seed, kind, clear, size, chance() * TAU, chance()]); break; } left--;
    }
  }
  for (let i = L.length - 1; i > 0; i--) { const k = floor(chance() * (i + 1)); [L[i], L[k]] = [L[k], L[i]]; } return F(L.flat());
}
/** 花的形狀：近的有莖、十片花瓣、花心；遠的一根莖加六角片。每點 5 個數：位置3、部位2 */
export function flowerShape(close) {
  const v = [], idx = []; if (!close) { v.push(-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0); for (let i = 0; i < 6; i++) { const a = (i + .5) / 6 * TAU; v.push(cos(a) * 1.1, sin(a) * 1.1, 0, 1, 0); } return { v: F(v), i: new Uint16Array([0, 1, 2, 3, 4, 5, 3, 5, 6, 3, 6, 7, 3, 7, 8]) }; }
  const strip = (rows, kind, which) => { const first = v.length / 5; for (const t of rows) v.push(-1, t, 0, kind, which, 1, t, 0, kind, which); for (let i = 0; i + 1 < rows.length; i++) { const k = first + i * 2; idx.push(k, k + 1, k + 2, k + 2, k + 1, k + 3); } }; strip([0, .45, .75, 1], 0, 0); for (let i = 0; i < 10; i++) strip([0, .40, .78, 1], 1, i);
  const f = v.length / 5; v.push(0, 0, 0, 2, 0); for (let i = 0; i < 6; i++) { const a = i / 6 * TAU; v.push(cos(a), sin(a), 0, 2, 0); idx.push(f, f + 1 + i, f + 1 + (i + 1) % 6); } return { v: F(v), i: new Uint16Array(idx) };
}

/** 遠處：三排山、平頂崖、崖上與山上的樹、一道道薄霧（都是 235～360 米外的真幾何） */
export function distance() {
  const RAD = Math.PI / 180, hash = (x, y) => { const n = Math.imul(x * 374761393 + y * 668265263, 1274126177); return ((n ^ (n >>> 15)) >>> 0) / 4294967296; }, stir = (x, y) => { let n = Math.imul(x * 374761393 + y * 668265263, 1274126177); n = Math.imul(n ^ (n >>> 13), 1103515245); n = Math.imul(n ^ (n >>> 16), 1274126177); return ((n ^ (n >>> 15)) >>> 0) / 4294967296; };
  const smooth = (x, y) => { const i = floor(x), j = floor(y), u = x - i, v = y - j, s = u * u * (3 - 2 * u), t = v * v * (3 - 2 * v); return (hash(i, j) * (1 - s) + hash(i + 1, j) * s) * (1 - t) + (hash(i, j + 1) * (1 - s) + hash(i + 1, j + 1) * s) * t; }, ring = (az, n, row) => { const x = ((az / 360 % 1) + 1) % 1 * n, i = floor(x), u = x - i, s = u * u * (3 - 2 * u); return hash(i % n, row) * (1 - s) + hash((i + 1) % n, row) * s; };
  const V = [], I = [], vertex = (x, y, z, nx, ny, nz, kind, seed) => V.push(x, y, z, nx, ny, nz, kind, seed, 0, 0), R = [{ r: 262, low: 14, high: 40, deep: 26, row: 1 }, { r: 306, low: 18, high: 60, deep: 28, row: 5 }, { r: 344, low: 20, high: 84, deep: 24, row: 9 }], ROWS = [-1.1, -1, -.72, -.46, -.24, -.08, 0, .12, .4], trees = [];
  const crest = (g, az) => { const t = min(1, max(0, ring(az, 9, g.row) * 1.25 - .14)) * .62 + ring(az, 23, g.row + 1) * .26 + ring(az, 61, g.row + 2) * .09 + ring(az, 131, g.row + 3) * .03, off = abs(((az + 2 + 540) % 360) - 180), gap = min(1, max(0, (off - 3) / 13)); return (g.low + (g.high - g.low) * t) * (.34 + .66 * gap * gap * (3 - 2 * gap)); };
  const slope = (g, az, t) => { if (t < -1) return { r: slope(g, az, -1).r, y: -36 }; const spur = (ring(az + t * 3, 47, g.row + 6) - .5) * 2, down = abs(t), bend = (ring(az, 17, g.row + 4) - .5) * 16, rough = t === -1 || t >= 0 ? 0 : (smooth(az * .9 + g.row * 31, t * 4 + 50) - .5) * 7 * sin(Math.PI * down); return { r: g.r + bend + t * g.deep * (1 + .35 * spur * sin(Math.PI * min(1, down))), y: -8 + (crest(g, az) + 8) * (t < 0 ? pow(1 - down, 1.35) : 1 - down) + rough }; };
  for (const g of R) {
    const A = 288, n = ROWS.length, first = V.length / 10, xs = [], h = [], zs = []; for (let i = 0; i < A; i++) { const az = i / A * 360; for (const t of ROWS) { const at = slope(g, az, t); xs.push(sin(az * RAD) * at.r); zs.push(-cos(az * RAD) * at.r); h.push(at.y); } } const at = (q, w) => ((q + A) % A) * n + min(n - 1, max(0, w));
    for (let i = 0; i < A; i++) for (let k = 0; k < n; k++) { const a = at(i - 1, k), b = at(i + 1, k), c = at(i, k - 1), d = at(i, k + 1), e = at(i, k), ux = xs[b] - xs[a], uy = h[b] - h[a], uz = zs[b] - zs[a], vx = xs[c] - xs[d], vy = h[c] - h[d], vz = zs[c] - zs[d]; let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = hypot(nx, ny, nz) * (ny < 0 ? -1 : 1); vertex(xs[e], h[e], zs[e], nx / l, ny / l, nz / l, 0, g.row); if (k + 1 < n) { const p = first + e, q = first + at(i + 1, k); I.push(p, q, p + 1, q, q + 1, p + 1); } }
  }
  const groundAt = (az, r) => { let y = -8; for (const g of R) { const t = (r - g.r) / g.deep; if (t > -1 && t < .4) y = max(y, slope(g, az, t).y); } return y; };
  function block(b, seed) {
    for (const near of [-1, 0, 1]) if (b.h < groundAt(b.az, b.r + near * b.d) + max(12, b.w * 1.3)) return; for (const g of R) for (const side of [-1, 0, 1]) if (g.r < b.r && (b.h - 3) / b.r < (crest(g, b.az + side * b.w / b.r / RAD) - 3) / g.r + .04) return;
    const N = 13, levels = [0, .20, .42, .63, .82, .945, 1], lean = [1.16, 1.07, 1, .955, .965, 1.03, 1], cx = sin(b.az * RAD) * b.r, cz = -cos(b.az * RAD) * b.r, ax = cos(b.az * RAD), az = sin(b.az * RAD), P = [], turn = hash(seed, 3) * 6.283;
    for (let k = 0; k < 7; k++) { const row = []; for (let i = 0; i < N; i++) { const a = (i + (hash(i, seed) - .5) * .7) / N * Math.PI * 2 + turn, cleft = (hash(i, seed + 7) - .5) * .34, wander = (hash(i * 7 + k, seed + 11) - .5) * .09, s = lean[k] * (1 + cleft * (k < 5 ? 1 : .75) + wander), u = cos(a) * b.w * s, v = sin(a) * b.d * s; row.push([cx + ax * u - az * v, -10 + (b.h + 10) * levels[k] + (k === 0 || k > 4 ? 0 : (hash(i * 5 + k, seed + 17) - .5) * b.h * .10) + (k > 4 ? (hash(i, seed + 23) - .5) * b.h * .055 : 0), cz + az * u + ax * v]); } P.push(row); }
    const foot = P[1].map(([x, , z], i) => { const r = hypot(x, z), y = groundAt(atan2(x, -z) / RAD, r); if (r < b.r && hash(i, seed + 53) > .35) trees.push([x * (1 - 3 / r), y - .8, z * (1 - 3 / r), 4.5 + 4 * hash(i, seed + 59), hash(i, seed + 61)]); return y; }), rock = i => 10 + foot[i];
    const face = (a, b, c, k0, k1, k2, id) => { const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2], nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = max(1e-6, hypot(nx, ny, nz)), f = V.length / 10; vertex(...a, nx / l, ny / l, nz / l, k0, id); vertex(...b, nx / l, ny / l, nz / l, k1, id); vertex(...c, nx / l, ny / l, nz / l, k2, id); I.push(f, f + 1, f + 2); };
    for (let k = 0; k < 6; k++) for (let i = 0; i < N; i++) { const n = (i + 1) % N, id = seed + i * .37, a = P[k][i], b2 = P[k][n], c = P[k + 1][i], d = P[k + 1][n], ri = rock(i), rn = rock(n); if (hash(i + k * 3, seed + 29) > .5) { face(a, c, b2, ri, ri, rn, id); face(b2, c, d, rn, ri, rn, id); } else { face(a, c, d, ri, ri, rn, id); face(a, d, b2, ri, rn, rn, id); } }
    const T = P[6], peak = b.h + 1.4; for (let i = 0; i < N; i++) { const n = (i + 1) % N; face(T[i], [cx, peak, cz], T[n], 0, 0, 0, seed); if (hash(i, seed + 31) > .42) for (let j = 0; j < 2; j++) { const t = hash(i * 3 + j, seed + 37), inn = .10 + .35 * hash(i * 3 + j, seed + 41), x = mix(T[i][0], T[n][0], t), y = mix(T[i][1], T[n][1], t), z = mix(T[i][2], T[n][2], t); trees.push([x + (cx - x) * inn, y + (peak - y) * inn - .4, z + (cz - z) * inn, 3.4 + 4.2 * hash(i * 3 + j, seed + 43), hash(i * 3 + j, seed + 47)]); } }
  }
  for (const [az, r, wide, high, seed, side] of [[13.5, 292, 36, 74, 100, 1], [-4.5, 352, 20, 38, 110, -1], [-41, 318, 32, 66, 120, 1], [47, 326, 26, 50, 130, -1], [81, 296, 32, 60, 140, 1], [108, 340, 44, 74, 150, -1], [164, 304, 30, 66, 160, -1], [196, 341, 32, 74, 170, 1], [-84, 300, 34, 66, 180, -1], [-112, 346, 28, 48, 190, 1], [-141, 322, 32, 58, 200, 1]]) {
    const step = wide / r / RAD * side; [[-.42, 0, .56, .50, 1], [.16, .10, .46, .46, .90 + .05 * hash(seed, 5)], [.68, .02, .42, .44, .76 + .08 * hash(seed, 6)], [1.14, .30, .30, .32, .55], [1.52, .42, .22, .24, .33], [-1.16, .16, .15, .17, .72 + .14 * hash(seed, 7)], [-1.42, .30, .18, .20, .36], [-.10, .62, .20, .18, .28]].forEach(([x, near, w, d, h], id) => block({ az: az + step * x, r: r - wide * near, w: wide * w, d: wide * d, h: high * h }, seed + id));
  }
  for (let i = 0; i < 44; i++) { const g = R[stir(i, 67) > .4 ? 0 : 1], middle = (i + stir(i, 61) * .9) / 44 * 360, row = 3 + floor(stir(i, 71) * 3), n = 4 + floor(stir(i, 73) * 9); for (let j = 0; j < n; j++) { const q = i * 16 + j, f = stir(q, 79) - stir(q, 83), az = middle + f * 5.5, k = stir(q, 89), a = slope(g, az, ROWS[row]), b = slope(g, az, ROWS[row + 1]), out = a.r + (b.r - a.r) * k; trees.push([sin(az * RAD) * out, a.y + (b.y - a.y) * k - .6, -cos(az * RAD) * out, (4.2 + 4.4 * stir(q, 97)) * (1.1 - .4 * abs(f)), stir(q, 101)]); } }
  const M = [], MI = [], curtain = (r, from, to, steps, low, tall, power, closed) => { const first = M.length / 5; for (let i = 0; i <= steps; i++) { const f = i / steps, az = from + (to - from) * f, x = sin(az * RAD) * r, z = -cos(az * RAD) * r, ground = r < 232 ? landHeight(x, z) : low, ends = closed ? 1 : sin(Math.PI * f); [0, .3, .62, 1].forEach((t, k) => M.push(x, ground - .5 + t * tall, z, [0, 1, .62, 0][k] * power * ends, t)); if (i < steps) for (let k = 0; k < 3; k++) { const a = first + i * 4 + k; MI.push(a, a + 1, a + 4, a + 4, a + 1, a + 5); } } };
  for (const c of [[326, 0, 360, 96, 2, 44, .75, true], [284, 0, 360, 96, 0, 36, .70, true], [236, 0, 360, 96, -2, 30, .80, true], [176, -16, 14, 16, 0, 12, .55, false], [128, -11, 12, 14, 0, 8, .45, false], [170, 164, 197, 16, 0, 12, .5, false], [150, 60, 104, 18, 0, 9, .45, false], [150, -112, -66, 18, 0, 9, .45, false]]) curtain(...c);
  const order = [...trees.filter((_, i) => i % 2 === 0), ...trees.filter((_, i) => i % 2)]; return { v: F(V), i: new Uint32Array(I), trees: F(order.flatMap(t => [t[0], t[1], t[2], t[3], t[4], 0, 0, 0])), mist: F(M), mistI: new Uint16Array(MI) };
}
/** 風帶著的東西：兩種葉、花瓣、蒲公英、花粉。每個 6 個數 */
export function drift(rnd) { const L = []; for (const [kind, n, a, b] of [[0, 12, .12, .18], [1, 9, .11, .16], [2, 16, .065, .095], [3, 9, .12, .17], [4, 84, .030, .055]]) for (let i = 0; i < n; i++) L.push([(i + rnd()) / n, rnd(), rnd(), rnd(), kind, a + (b - a) * rnd(), (i + .5) / n]); L.sort((a, b) => a[6] - b[6]); return F([...L.filter((_, i) => i % 2 === 0), ...L.filter((_, i) => i % 2)].flatMap(s => s.slice(0, 6))); }
