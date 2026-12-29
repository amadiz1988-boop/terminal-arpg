// 岩石：把「一塊石頭離表面多遠」的公式變成三角形，存成 scene/tex/rocks.bin＋rocks.json。公式照 anime-meadow（andrewtdiz，MIT）的 models/boulder.ts，自己重寫；沒有下載對方的模型檔。
// 用法：node tools/rocks.mjs
import { writeFileSync } from 'node:fs';
import { ROCKS, TAU, clamp, mix, ss } from '../scene/base.js';
const { imul, floor, sqrt, max, min, abs, exp, sin, cos, pow, ceil } = Math, OUT = new URL('../scene/tex/', import.meta.url).pathname;
/** 石頭用的骰子（和植物那支不同） */
class Dice { constructor(s) { this.s = s; } next() { this.s = this.s * 16807 % 2147483647; return this.s / 2147483647; } range(a, b) { return a + (b - a) * this.next(); } }
const stir = (x, y, z) => { let n = (imul(x, 374761393) + imul(y, 668265263) + imul(z, -2048144777)) >>> 0; n = imul(n ^ (n >>> 13), 1274126177) >>> 0; n = imul(n ^ (n >>> 16), 1103515245) >>> 0; return (n ^ (n >>> 15)) >>> 0; };
function noise(x, y, z) {
  const i = floor(x), j = floor(y), k = floor(z); let u = x - i, v = y - j, w = z - k; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v); w = w * w * (3 - 2 * w);
  const row = (j, k) => { const a = stir(i, j, k); return a + (stir(i + 1, j, k) - a) * u; }, a = row(j, k), b = row(j + 1, k), c = row(j, k + 1), d = row(j + 1, k + 1), p = a + (b - a) * v, q = c + (d - c) * v; return (p + (q - p) * w) / 2147483648 - 1;
}
const flake = { high: 0, edge: 0, own: 0 }, S = 0.000782014, Q = 0.001955034;
function flakes(x, y, z, seed) { // 敲掉的薄片：每格一個淺碟，取最低的，碟與碟之間是圓角的稜
  const i0 = floor(x), j0 = floor(y), k0 = floor(z); let a = 9, b = 9, id = 0;
  for (let k = k0 - 1; k <= k0 + 1; k++) for (let j = j0 - 1; j <= j0 + 1; j++) for (let i = i0 - 1; i <= i0 + 1; i++) {
    let n = (imul(i, 374761393) + imul(j, 668265263) + imul(k, -2048144777) + seed * 97) >>> 0; n = imul(n ^ (n >>> 13), 1274126177) >>> 0; n = imul(n ^ (n >>> 16), 1103515245) >>> 0; n = (n ^ (n >>> 15)) >>> 0;
    const dx = i + .1 + (n & 1023) * S - x, dy = j + .1 + ((n >>> 10) & 1023) * S - y, dz = k + .1 + ((n >>> 20) & 1023) * S - z, far = .62 * (dx * dx + dy * dy + dz * dz); if (far > b + .9) continue;
    let m = imul(n ^ (n >>> 11), 1274126177) >>> 0; m = (m ^ (m >>> 14)) >>> 0; const d = far + .30 * (dx * ((m & 1023) * Q - 1) + dy * (((m >>> 10) & 1023) * Q - 1) + dz * (((m >>> 20) & 1023) * Q - 1));
    if (d < a) { b = a; a = d; id = n & 65535; } else if (d < b) b = d;
  }
  const h = max(0, .05 - (b - a)) / .05; flake.high = a - h * h * .05 * .25; flake.edge = b - a; flake.own = id / 65536;
}
const over = (a, b, k) => { const h = max(0, k - abs(a - b)) / k; return max(a, b) + h * h * k * .25; }, under = (a, b, k) => { const h = max(0, k - abs(a - b)) / k; return min(a, b) - h * h * k * .25; };
function block(x, z, r, h, turn, lean, way, sides, chips, long, dice, deep = .5) {
  const P = [], c = cos(turn), s = sin(turn), face = (turn, tilt, x, y, z) => { const nx = cos(turn) * cos(tilt), ny = sin(tilt), nz = sin(turn) * cos(tilt); P.push(nx, ny, nz, nx * x + ny * y + nz * z); };
  face(way, Math.PI / 2 - lean, x, h, z); P.push(0, -1, 0, deep);
  const px = (a, k) => x + cos(a) * k * long * c - sin(a) * k / sqrt(long) * s, pz = (a, k) => z + cos(a) * k * long * s + sin(a) * k / sqrt(long) * c;
  for (let i = 0; i < sides; i++) { const a = (i + dice.range(-.32, .32)) / sides * TAU; let tilt = dice.range(.04, .24); if (dice.next() < .30) tilt = dice.range(.34, .62); const k = r * dice.range(.96, 1.08); face(a + turn, tilt, px(a, k), 0, pz(a, k)); }
  for (let i = 0; i < chips; i++) { const a = (i + dice.range(-.4, .4)) / chips * TAU, k = r * dice.range(.66, .92), tilt = dice.range(.55, 1.10); face(a + turn, tilt, px(a, k), h * dice.range(.80, .98), pz(a, k)); }
  return { x, z, P, worn: min(r, h) * .10, reach: r * 1.10 * sqrt(long) };
}
class Rock {
  blocks = []; edge = 1; tone = 0;
  layerAt(x, y, z) { const s = this.size; return (x * this.dx + y * this.dy + z * this.dz) / this.layer + .34 * noise(x * .8 / s + this.seed, y * .5 / s, z * .8 / s) + 40.3; }
  inset(n, x, z) { const s = this.size; return this.step * (ss(-.30, .30, noise(x * .62 / s + n * 5.13, n * 3.7 + this.seed, z * .62 / s) + .5 * (stir(n, 3, this.seedling) / 4294967296 - .5)) + .25 * (n - 40)); }
  distance(px, py, pz) {
    const s = this.size, seed = this.seed, w = .030 * s, k = 1.1 / s, x = px + w * noise(px * k + seed, py * k, pz * k), y = py + w * .7 * noise(px * k, py * k + seed, pz * k + 9), z = pz + w * noise(px * k + 5, py * k + 3, pz * k + seed); let d = 1e9;
    for (const b of this.blocks) { const P = b.P; let m = -1e9; for (let i = 0; i < P.length; i += 4) m = over(m, P[i] * x + P[i + 1] * y + P[i + 2] * z - P[i + 3], b.worn); const bx = x - b.x, bz = z - b.z; m = over(m, sqrt(bx * bx + bz * bz) + .22 * y - b.reach, b.reach * .30); d = under(d, m, .05 * s); }
    this.edge = 1; this.tone = 0; if (abs(d) > .40 * s) return d;
    const l = this.layerAt(x, y, z), n = floor(l), f = l - n, g = (f - .86) / .08, back = this.inset(n, x, z); d += f < .74 ? back : mix(back, this.inset(n + 1, x, z), ss(.74, 1, f)); if (g > -3) d += .16 * this.step * exp(-g * g) * ss(-.1, .35, noise(x / s, n * 2.3, z / s + seed));
    let a = 1.30 / s; flakes(x * a + seed, y * a * 1.10, z * a, 1); d -= .200 * s * (flake.high - .10); const edge = flake.edge / 1.30, own = flake.own, some = ss(-.20, .30, noise(x * 1.2 / s, y * 1.2 / s + seed, z * 1.2 / s)); this.edge = edge; this.tone = .72 * own;
    if (some > .001) { a = 2.9 / s; flakes(x * a, y * a * 1.15 + seed, z * a, 2); d -= .060 * s * (flake.high - .10) * some; this.edge = min(edge, mix(1, flake.edge / 2.9, some)); this.tone += .28 * flake.own * some; }
    let c = (x * this.dx * 3 + z * .9 + .55 * x + .30 * s * noise(x * 1.3 / s, y * 1.3 / s, z * 1.3 / s + seed)) / (1.7 * s) + seed * .37; c = (c - floor(c) - .5) * 34; if (abs(c) < 3) d += .070 * s * exp(-c * c) * ss(0, .40, noise(x * 1.1 / s + seed, y * .8 / s + 4, z * 1.1 / s));
    return d + .004 * s * noise(x * 6 / s, y * 6 / s, z * 6 / s);
  }
}
function great(seed, r, h, turn, lean, deep) {
  const dice = new Dice(seed * 7919), k = new Rock(), g = r / 1.7; k.size = pow(g, .6); k.layer = .52 * k.size; k.step = .13 * pow(g, .7); k.cell = .040 * pow(g, .7); k.seed = dice.range(0, 50); k.seedling = floor(k.seed);
  const a = dice.range(0, TAU), l = sqrt(1.09); k.dx = cos(a) * .30 / l; k.dy = 1 / l; k.dz = sin(a) * .30 / l; let slope = lean + dice.range(.03, .10); k.blocks.push(block(0, 0, r * .86, h, turn, slope, a, 6, 4, dice.range(1.08, 1.25), dice, deep + .2));
  let b = turn + dice.range(.5, 1.2), high = h * dice.range(.58, .72); slope = lean + dice.range(.10, .22); k.blocks.push(block(cos(b) * r * .62, sin(b) * r * .62, r * .58, high, b + .6, slope, b, 5, 3, 1.2, dice, deep + .2));
  b += dice.range(1.9, 2.6); high = h * dice.range(.34, .46); slope = lean + dice.range(.08, .2); k.blocks.push(block(cos(b) * r * .70, sin(b) * r * .70, r * .50, high, b + .9, slope, b, 5, 3, 1.3, dice, deep + .2));
  b += dice.range(1.2, 1.8); high = h * dice.range(.24, .32); slope = dice.range(.1, .35); k.blocks.push(block(cos(b) * r * .95, sin(b) * r * .95, r * .26, high, b, slope, b, 5, 3, 1.2, dice, deep + .2));
  k.lo = [-r * 1.62, -deep, -r * 1.62]; k.hi = [r * 1.62, h + .4 * k.size, r * 1.62]; return k;
}
function stone(seed, r, h, fine) {
  const dice = new Dice(seed * 7919), k = new Rock(); k.size = r * .95; k.layer = r * .62; k.step = r * .10; k.cell = r * fine; k.seed = dice.range(0, 50); k.seedling = floor(k.seed); const a = dice.range(0, TAU), l = sqrt(1.1225); k.dx = cos(a) * .35 / l; k.dy = 1 / l; k.dz = sin(a) * .35 / l;
  const turn = dice.range(0, TAU), lean = dice.range(.08, .34); k.blocks.push(block(0, 0, r * .90, h, turn, lean, a, 6, 4, dice.range(1.05, 1.35), dice));
  if (dice.next() < .6) { const b = dice.range(0, TAU), high = h * dice.range(.4, .6), slope = dice.range(.1, .4); k.blocks.push(block(cos(b) * r * .6, sin(b) * r * .6, r * .45, high, b, slope, b, 5, 3, 1.2, dice)); }
  k.lo = [-r * 1.7, -r * .3, -r * 1.7]; k.hi = [r * 1.7, h * 1.35, r * 1.7]; return k;
}
const ENDS = [0, 1, 0, 2, 0, 4, 1, 3, 1, 5, 2, 3, 2, 6, 3, 7, 4, 5, 4, 6, 5, 7, 6, 7];
/** 每格一點、格與格之間拉四邊形；點推回公式的表面，斜度與明暗也由公式算 */
function skin(rock, c) {
  const { lo, hi, size: s } = rock, [nx, ny, nz] = [0, 1, 2].map(i => ceil((hi[i] - lo[i]) / c) + 1), row = nx, slab = nx * ny, d = new Float32Array(slab * nz), id = new Int32Array(slab * nz).fill(-1), f = (x, y, z) => rock.distance(x, y, z), V = [], I = [];
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const v = f(lo[0] + i * c, lo[1] + j * c, lo[2] + k * c), o = k * slab + j * row + i; d[o] = v; const skip = min(nx - 1 - i, floor((abs(v) - .40 * s) / (1.4 * c))); for (let q = 1; q <= skip; q++) d[o + q] = v; if (skip > 0) i += skip; }
  const corner = [0, 1, row, row + 1, slab, slab + 1, slab + row, slab + row + 1]; let gx, gy, gz; const slope = (x, y, z, e) => { gx = (f(x + e, y, z) - f(x - e, y, z)) / (2 * e); gy = (f(x, y + e, z) - f(x, y - e, z)) / (2 * e); gz = (f(x, y, z + e) - f(x, y, z - e)) / (2 * e); return max(1e-6, sqrt(gx * gx + gy * gy + gz * gz)); };
  for (let k = 0; k + 1 < nz; k++) for (let j = 0; j + 1 < ny; j++) for (let i = 0; i + 1 < nx; i++) {
    const o = k * slab + j * row + i; let inside = 0; for (const q of corner) if (d[o + q] < 0) inside++; if (!inside || inside === 8) continue;
    let sx = 0, sy = 0, sz = 0, hits = 0; for (let e = 0; e < 24; e += 2) { const a = ENDS[e], b = ENDS[e + 1], da = d[o + corner[a]], db = d[o + corner[b]]; if (da < 0 === db < 0) continue; const t = da / (da - db); sx += (a & 1) + ((b & 1) - (a & 1)) * t; sy += (a >> 1 & 1) + ((b >> 1 & 1) - (a >> 1 & 1)) * t; sz += (a >> 2 & 1) + ((b >> 2 & 1) - (a >> 2 & 1)) * t; hits++; }
    let x = lo[0] + (i + sx / hits) * c, y = lo[1] + (j + sy / hits) * c, z = lo[2] + (k + sz / hits) * c; for (let q = 0; q < 2; q++) { const h = f(x, y, z), l = slope(x, y, z, .01 * s), m = clamp(h / max(.5, l), -c, c) / l; x -= gx * m; y -= gy * m; z -= gz * m; }
    id[o] = V.length; const l = slope(x, y, z, .020 * sqrt(s) * min(1, sqrt(s))), ax = gx / l, ay = gy / l, az = gz / l, here = f(x, y, z), edge = rock.edge, tone = rock.tone, bend = e => (f(x + e, y, z) + f(x - e, y, z) + f(x, y + e, z) + f(x, y - e, z) + f(x, y, z + e) + f(x, y, z - e) - 6 * here) / e, b = bend(.05 * s) * .7 + bend(.022 * s) * .5;
    let shut = 0, w = 1; for (let q = 1; q <= 6; q++) { const h = .020 * s * q * q, py = y + ay * h, open = min(f(x + ax * h, py, z + az * h), py + .02); shut += w * max(0, h - open) / h; w *= .82; }
    V.push([x, y, z, ax, ay, az, max(ss(.25, 1.35, b), .8 * (1 - ss(0, .060, edge)) * ss(.30, .75, b)), clamp(-b / 1.1, 0, 1), clamp(1 - shut / 2.6, 0, 1), tone, rock.layerAt(x, y, z)]);
  }
  const quad = (a, b, e, g, turn) => { if (a < 0 || b < 0 || e < 0 || g < 0) return; turn ? I.push(a, e, b, a, g, e) : I.push(a, b, e, a, e, g); };
  for (let k = 1; k + 1 < nz; k++) for (let j = 1; j + 1 < ny; j++) for (let i = 1; i + 1 < nx; i++) { const o = k * slab + j * row + i, q = d[o] < 0; if (q !== d[o + 1] < 0) quad(id[o - row - slab], id[o - slab], id[o], id[o - row], !q); if (q !== d[o + row] < 0) quad(id[o - 1 - slab], id[o - 1], id[o], id[o - slab], !q); if (q !== d[o + slab] < 0) quad(id[o - 1 - row], id[o - row], id[o], id[o - 1], !q); }
  return { V, I };
}
const parts = [], info = {}; let at = 0; const push = buf => { const o = at; parts.push(Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength)); at += buf.byteLength; return o; };
function pack({ V, I }) { // 每點 24 位元組：位置 f32×3、方向 i8×4、磨損／凹陷／開闊／色調 u8×4、層 f32
  const b = new ArrayBuffer(V.length * 24), D = new DataView(b); V.forEach((v, i) => { const o = i * 24; for (let k = 0; k < 3; k++) { D.setFloat32(o + k * 4, v[k], true); D.setInt8(o + 12 + k, Math.round(clamp(v[3 + k], -1, 1) * 127)); } for (let k = 0; k < 4; k++) D.setUint8(o + 16 + k, Math.round(clamp(v[6 + k], 0, 1) * 255)); D.setFloat32(o + 20, v[10], true); });
  return { v: push(new Uint8Array(b)), nv: V.length, i: push(new Uint32Array(I)), ni: I.length };
}
/** full：完整版用（格子 1.4 倍粗，原作另有減面，這裡直接用粗一點的格子）；lite：手機版；rough：找哪裡能長草、輪廓用（和原作同一個格子，擺放才會一樣） */
function one(name, rock, full, lite, rough) {
  const a = skin(rock, rock.cell * full), b = skin(rock, rock.cell * lite), r = rough ? skin(rock, rock.cell * rough) : null; info[name] = { full: pack(a), lite: pack(b), spots: (r ?? skin(rock, rock.cell)).V.map(v => [v[0], v[1], v[2], v[4]].map(q => +Math.fround(q).toPrecision(9))) }; console.log(name, '三角形', a.I.length / 3, '手機', b.I.length / 3);
}
[11, 12, 13, 14, 15, 16].forEach((s, i) => { const k = ROCKS[i]; one(`Near${i}`, great(s, k.r, k.h, k.turn, 0, .25), 1.4, 2.6, 6); });
[26, 27, 23, 28, 25, 29].forEach((s, i) => { const k = great(s, 3, 2.8, 0, .16, 1.1); k.cell *= 1.3; one(`Great${i}`, k, 1.5, 3, 6); });
[31, 32, 33, 34, 35, 36].forEach((s, i) => one(`Stone${i}`, stone(s, 1, .75, .055), 1.2, 2.2, 4));
for (let i = 0; i < 6; i++) one(`Pebble${i}`, stone(41 + i, 1, .62, .15), 1.5, 2, 0);
writeFileSync(OUT + 'rocks.bin', Buffer.concat(parts)); writeFileSync(OUT + 'rocks.json', JSON.stringify(info)); console.log('rocks.bin', at);
