// 樹、灌木、枝幹：樹冠是一堆橢球，葉片卡撒在球面上、照球受光；枝幹是一條網格。
// 公式、樹形、配色與亂數種子照 anime-meadow（andrewtdiz，https://github.com/andrewtdiz/anime-meadow ，MIT）的 trees.ts／foliage.ts／wood.ts／bushes.ts，自己重寫。
import { Dice, Floats, GIRTH, ROCKS, SUN, TAU, TREES, add, abs, blur, clamp, cos, cross, dist, dot, exp, floor, hypot, landHeight, len, lerp3, max, min, mix, mul, norm, pathX, pow, round, sin, soilAt, sqrt, ss, web } from './base.js';

/** 一種植物的所有葉片卡：foot（腳、往太陽讓多遠）mass（球心）spray（離球心、大小）skin（朝向、透光）paint（顏色、號碼） */
class Leaves {
  data = [0, 1, 2, 3, 4].map(() => new Floats(1 << 16));
  get next() { return this.data[0].n / 4; }
  add(p) {
    const M = p.masses, all = M.length, heavy = min(all, p.heavy ?? all), W = M.map(m => 1 / m.r), H = M.map(m => 1 / m.h), dice = p.dice, area = M.reduce((s, m) => s + m.r * (m.r + m.h), 0), [A, B, C, D, E] = this.data;
    for (let own = 0; own < all; own++) {
      const m = M[own], near = []; for (let j = 0; j < all; j++) { const o = M[j], dx = o.x - m.x, dy = o.y - m.y, dz = o.z - m.z, reach = (o.r + m.r) * 1.2; if (j !== own && dx * dx + dy * dy + dz * dz < reach * reach) near.push(j); }
      const many = round(p.count * m.r * (m.r + m.h) / area), turn = dice.range(0, 6.28);
      for (let i = 0; i < many; i++) {
        // 球面上平均撒；每五片有一片藏深一點補洞；球面有起伏，偶爾伸出一枝
        const inner = i % 5 === 4, v = 1 - 2 * (i + dice.range(.1, .9)) / many, a = turn + i * 2.39996 + dice.range(-.25, .25), f = sqrt(1 - v * v), lump = 1 + .10 * sin(a * 3 + turn) * f + .09 * sin(a * 5 - v * 6 + turn * 2) * f, sprig = !inner && dice.next() < .10;
        const far = (inner ? dice.range(.52, .72) : sprig ? dice.range(1.05, 1.16) : dice.range(.82, 1.03)) * lump, dx = cos(a) * f * m.r * far, dz = sin(a) * f * m.r * far, dy = v * m.h * far, x = m.x + dx, y = m.y + dy, z = m.z + dz;
        if (p.floor !== undefined && y < p.floor + p.spray * .18) continue;
        let buried = false, sun = 0, open = 0; for (const j of near) { const a1 = (x - M[j].x) * W[j], b1 = (y - M[j].y) * H[j], c1 = (z - M[j].z) * W[j]; if (a1 * a1 + b1 * b1 + c1 * c1 < .5476) { buried = true; break; } } if (buried) continue;
        // 往太陽、往天上各穿過多少葉子
        for (let j = 0; j < heavy; j++) {
          const w = W[j], h = H[j], qx = (x - M[j].x) * w, qy = (y - M[j].y) * h, qz = (z - M[j].z) * w, c1 = qx * qx + qy * qy + qz * qz - .90, ux = SUN[0] * w, uy = SUN[1] * h, uz = SUN[2] * w, k1 = ux * ux + uy * uy + uz * uz, b1 = qx * ux + qy * uy + qz * uz, e1 = b1 * b1 - k1 * c1;
          if (e1 > 0) { const r = sqrt(e1); sun += (max(0, r - b1) - max(0, -r - b1)) / k1; }
          const b2 = qy * h, k2 = h * h, e2 = b2 * b2 - k2 * c1; if (e2 > 0) { const r = sqrt(e2); open += (max(0, r - b2) - max(0, -r - b2)) / k2; }
        }
        let n = mul(norm([dx / m.r, dy / m.h, dz / m.r]), .72); const ox = x - p.middle[0], oy = y - p.middle[1], oz = z - p.middle[2], wide = sqrt(ox * ox + oy * oy + oz * oz) + .001; n = norm([n[0] + ox / wide * .38, n[1] + oy / wide * .38 + .06, n[2] + oz / wide * .38]);
        const reach = p.clear, dim = .52 + .48 * exp(-open * .9 / reach), low = p.floor === undefined ? 1 : .66 + .34 * min(1, y / (p.clear * .55)), tone = dim * low * dice.range(.90, 1.10);
        A.put(p.x, p.y, p.z, reach); B.put(m.x, m.y, m.z, dice.range(0, .05)); C.put(dx, dy, dz, p.spray * (inner ? 1.15 : sprig ? dice.range(.55, .72) : dice.range(.72, 1.16))); D.put(...n, exp(-sun * 1.5 / reach)); E.put(p.tint[0] * tone * dice.range(.92, 1.08), p.tint[1] * tone, p.tint[2] * tone, dice.next());
      }
    }
  }
  /** 把樣板樹的葉片搬到新位置；share < 1 時少放、每片放大（遠處的樹） */
  copy(o, from, to, x, y, z, size, tall, tint, share) {
    const [A, B, C, D, E] = this.data, [a0, b0, c0, d0, e0] = o.data.map(f => f.d), up = size * tall, wide = size / sqrt(share), shift = x * 7.31 + 1000 - floor(x * 7.31 + 1000);
    for (let j = from; j < to; j++) { const i = j * 4, part = j * .618034; if (share < 1 && part - floor(part) >= share) continue; const own = e0[i + 3] + shift; A.put(x, y, z, a0[i + 3] * size); B.put(b0[i] * size, b0[i + 1] * up, b0[i + 2] * size, b0[i + 3]); C.put(c0[i] * size, c0[i + 1] * up, c0[i + 2] * size, c0[i + 3] * wide); D.put(d0[i], d0[i + 1], d0[i + 2], d0[i + 3]); E.put(e0[i] * tint[0], e0[i + 1] * tint[1], e0[i + 2] * tint[2], own < 1 ? own : own - 1); }
  }
  /** 打散順序，少畫一半時每棵樹平均變薄。回傳交錯排好的 20 個數一片 */
  build() {
    const n = this.next, dice = new Dice(5), order = Array.from({ length: n }, (_, i) => i), out = new Float32Array(n * 20); for (let i = n - 1; i > 0; i--) { const j = floor(dice.next() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    for (let j = 0; j < n; j++) for (let k = 0; k < 5; k++) for (let c = 0; c < 4; c++) out[j * 20 + k * 4 + c] = this.data[k].d[order[j] * 4 + c]; return { data: out, count: n };
  }
}
/** 樹幹、粗枝、細枝，全場一個網格 */
class Wood {
  P = new Floats(); N = new Floats(); F = new Floats(); S = new Floats(); B = new Floats(); I = []; root = [0, 0, 0]; leaves = []; kind = 0;
  bare(p) { let least = 9; for (const m of this.leaves) { const x = (p[0] - m.x) / m.r, y = (p[1] - m.y) / m.h, z = (p[2] - m.z) / m.r; least = min(least, x * x + y * y + z * z); } return ss(.86, 1.30, sqrt(least)); }
  tube(line, R, sides, from, to, shade, flare, dice, joint = null) {
    const first = this.P.n / 3, lobe = dice.range(0, TAU), grain = dice.range(0, 40), wide = max(.55, R[0] * 6.5), L = line.length; let side = [1, 0, 0], run = grain;
    for (let i = 0; i < L; i++) {
      const p = line[i], pa = line[max(0, i - 1)], pb = line[min(L - 1, i + 1)], along = norm(add(pb, pa, -1)); side = norm(add(side, along, -dot(side, along))); const ov = cross(along, side); if (i > 0) run += dist(p, line[i - 1]);
      const t = i / (L - 1), high = max(0, p[1]), taper = (R[max(0, i - 1)] - R[min(L - 1, i + 1)]) / max(.05, dist(pa, pb)), melt = joint === null ? 0 : .9 * (1 - ss(wide * .10, wide * .75, run - grain));
      for (let k = 0; k <= sides; k++) {
        const a = k / sides * TAU, root = flare * exp(-high / .42), ridge = cos(a * 5 + lobe) * .6 + cos(a * 3 - lobe) * .4, r = R[i] * (1 + root * (.62 + .55 * ridge) + flare * .055 * ridge), c = cos(a), s = sin(a), d = [side[0] * c + ov[0] * s, side[1] * c + ov[1] * s, side[2] * c + ov[2] * s];
        this.P.put(p[0] + d[0] * r, p[1] + d[1] * r, p[2] + d[2] * r); const lift = clamp(taper + root * .9, -.6, 1.2); let n = mul(add(d, along, lift), 1 / hypot(1, lift));
        if (joint !== null && melt > 0) n = norm(lerp3(n, norm([p[0] + d[0] * r - joint[0], 0, p[2] + d[2] * r - joint[2]]), melt));
        this.N.put(...n); this.F.put(...this.root, this.kind); this.S.put(d[0] * r, d[1] * r, d[2] * r, from + (to - from) * t); this.B.put(c * wide, s * wide, run, shade[i]);
        if (i > 0 && k > 0) { const e = first + i * (sides + 1) + k, q = e - sides - 1; this.I.push(q - 1, q, e - 1, e - 1, q, e); }
      }
    }
  }
  limb(a, b, c, d, steps, thick, thin, sides, from, to, collar, shade, dice) {
    const line = [], R = [], dark = [];
    for (let i = -1; i <= steps; i++) {
      const t = i < 0 ? 0 : i === 0 ? .05 : i / steps, u = 1 - t, p = add(add(add(mul(a, u * u * u), b, 3 * u * u * t), c, 3 * u * t * t), d, t * t * t); if (i > 0 && i < steps) { p[0] += dice.range(-.5, .5) * thick; p[1] += dice.range(-.4, .4) * thick; p[2] += dice.range(-.5, .5) * thick; }
      line.push(p); R.push(i < 0 || i === steps ? .004 : mix(thick, thin, pow(t, .7)) * (1 + collar * exp(-t * 7) * ss(.03, .16, t))); dark.push(shade * (this.leaves.length > 0 ? this.bare(p) : 1 - ss(.40, .85, t)));
    }
    this.tube(line, R, sides, from, to, dark, 0, dice, collar > 0 ? a : null);
  }
  mark() { return [this.P.n / 3, this.I.length]; }
  copy(o, from, to, size, tall, girth) {
    const shift = this.P.n / 3 - from[0], up = size * tall, st = size * girth, p = o.P.d, n = o.N.d, s = o.S.d, k = o.B.d;
    for (let i = from[0]; i < to[0]; i++) { const a = i * 3, b = i * 4, x = s[b], y = s[b + 1], z = s[b + 2]; this.P.put((p[a] - x) * size + x * st, (p[a + 1] - y) * up + y * st, (p[a + 2] - z) * size + z * st); this.N.put(n[a], n[a + 1], n[a + 2]); this.F.put(...this.root, this.kind); this.S.put(x * st, y * st, z * st, s[b + 3]); this.B.put(k[b], k[b + 1], k[b + 2], k[b + 3]); }
    for (let i = from[1]; i < to[1]; i++) this.I.push(o.I[i] + shift);
  }
}

// 樹冠：x, y, z, 半寬, 半高（size 1 的米數），第一顆是心
const CROWNS = [
  [[.1, 5.7, 0, 2, 1.55], [2.35, 4.85, .35, 1.55, 1.08], [1, 4.7, 2.15, 1.5, 1], [-1.45, 4.95, 1.85, 1.45, 1.1], [-2.5, 4.75, -.35, 1.55, 1.02], [-.95, 5, -2.2, 1.45, 1.1], [1.45, 4.8, -1.9, 1.5, 1.05], [1.2, 6.55, .95, 1.35, 1.1], [-1.25, 6.6, .55, 1.4, 1.15], [.15, 6.5, -1.3, 1.35, 1.05], [.05, 7.35, .05, 1.3, .95]],
  [[-.3, 6.1, .1, 1.9, 1.7], [1.75, 5.35, .75, 1.5, 1.1], [.25, 5.1, 1.95, 1.45, 1.05], [-1.95, 5.3, 1, 1.45, 1.1], [-1.7, 5.05, -1.35, 1.45, 1], [.75, 5.25, -1.8, 1.5, 1.1], [3.15, 4.55, -.45, 1.25, .86], [.75, 7.15, .7, 1.35, 1.1], [-1.15, 7.3, -.2, 1.35, 1.1], [.2, 7.25, -1, 1.25, 1], [-.15, 8.1, .15, 1.15, .85]],
  [[.8, 5.5, .1, 1.85, 1.45], [2.7, 5.25, .55, 1.5, 1.1], [3.9, 4.75, -.35, 1.15, .85], [1.55, 4.8, 2, 1.4, 1], [-.75, 4.8, 1.55, 1.4, .95], [-1.85, 5.05, -.25, 1.35, 1], [.05, 4.85, -1.95, 1.45, 1], [2.2, 5.05, -1.65, 1.35, 1], [1.75, 6.5, .45, 1.4, 1.1], [-.15, 6.45, .25, 1.4, 1.1], [.95, 6.45, -1.05, 1.25, .95], [.75, 7.2, .05, 1.1, .8]],
  [[0, 5.15, 0, 1.55, 1.9], [1, 4.05, .25, 1.1, .9], [-.2, 4.1, 1.05, 1.1, .88], [-1.02, 3.95, -.15, 1.12, .9], [.15, 4.15, -1.02, 1.08, .88], [.72, 5.45, .75, 1.1, 1], [-.78, 5.6, .62, 1.08, 1.02], [-.62, 5.4, -.8, 1.1, 1], [.8, 5.65, -.62, 1.08, 1.02], [.35, 6.75, .42, .92, .95], [-.45, 6.9, -.05, .92, .95], [.28, 6.7, -.48, .9, .95], [.02, 7.85, 0, .66, .9]],
  [],
  [[.05, 6.25, 0, .92, 1.35], [1, 4.7, .35, .86, .62], [-.8, 5.05, .7, .88, .66], [.1, 5.25, -1, .86, .66], [-1.2, 4.1, -.35, .62, .44], [-.8, 6.2, -.5, .82, .7], [.8, 6.45, .25, .8, .72], [-.1, 7.1, .6, .78, .72], [.05, 8.2, 0, .64, .88]]];
const PINE = 4, TIERS = 7;
for (let i = 0; i < TIERS; i++) { const t = i / (TIERS - 1); CROWNS[PINE].push([0, 3.55 + 5.75 * pow(t, .94), 0, mix(1.08, .24, t), mix(.48, .78, t)]); }
for (let i = 0; i < TIERS - 1; i++) { const [, y, , w] = CROWNS[PINE][i], many = i < 2 ? 7 : i < 4 ? 6 : 5; for (let k = 0; k < many; k++) { const a = i * 1.9 + (k + .22 * sin(i * 5 + k * 3.7)) / many * TAU, far = w * (1.46 + .22 * sin(k * 2.3 + i)); CROWNS[PINE].push([cos(a) * far, y - .38 - .10 * sin(k * 4.1 + i * 2), sin(a) * far, w * .58, .25]); } }
const FORKS = [[.10, 2.75, .05], [-.10, 2.95, 0], [.42, 2.60, .05], [.04, 2.40, 0], [0, 9.2, 0], [.12, 3.35, .05]], TINTS = ['#569E40', '#4D9A49', '#61A33C', '#D1A724', '#2F7658', '#85AC2D'].map(web), BARKS = [0, 0, 0, 1, 2, 3];
const GREENS = ['#569E40', '#4D9A49', '#61A33C', '#3D8846', '#3F905B', '#6EAA3A'].map(web), GOLDS = ['#D1A724', '#D49D1F', '#CDB129'].map(web), LIMES = ['#89AB2A', '#7DAA30'].map(web), PINES = ['#2F7658', '#35714C', '#296E5E'].map(web);

/** samples：只長這些樣板樹（在原點、size 1），給南門那種「同一批樹種很多棵」用 */
export function growPlants(samples) {
  const crowns = new Leaves(), groves = new Leaves(), shapes = new Leaves(), bushes = new Leaves(), logs = new Wood(), wood = new Wood();
  let demo = null; // leaves 說明圖那棵：留下它的球
  function plant(into, wood, x, z, size, turn, kind, detail, count, spray, dice) {
    const y = landHeight(x, z), c = cos(turn), s = sin(turn), close = detail > .5, at = (a, b, d) => [(a * c + d * s) * size, b * size, (d * c - a * s) * size];
    const masses = CROWNS[kind].map(m => { const p = at(m[0], m[1], m[2]), k = size * dice.range(.94, 1.06); return { x: p[0], y: p[1] + (close ? 0 : -.5 * size), z: p[2], r: m[3] * k, h: m[4] * k }; }), leafy = masses.slice();
    if (close && kind !== PINE) for (const m of masses) for (let i = 0; i < 3; i++) { const a = dice.range(0, TAU), v = dice.range(-.25, .85), f = sqrt(1 - v * v) * .74, k = dice.range(.40, .56); leafy.push({ x: m.x + cos(a) * f * m.r, y: m.y + v * .74 * m.h, z: m.z + sin(a) * f * m.r, r: m.r * k, h: m.h * k * 1.1 }); }
    const middle = [0, masses[0].y - .4 * size, 0], tint = mul(TINTS[kind], dice.range(.92, 1.10)); for (const m of masses) { middle[0] += m.x / masses.length; middle[2] += m.z / masses.length; }
    into.add({ x, y, z, clear: (kind > 2 ? 2.4 : 3.3) * size, masses: leafy, middle, tint, spray: spray * size, count, heavy: kind === PINE ? TIERS + 7 : masses.length, dice }); demo ??= { x, y, z, masses: leafy };
    wood.root = [x, y, z]; wood.kind = BARKS[kind]; wood.leaves = close ? masses : []; if (kind === PINE) return conifer(wood, masses, size, close, dice);
    const f = FORKS[kind], fork = at(f[0], f[1] - (close ? 0 : .5), f[2]), sway = at(dice.range(-.12, .12), 0, dice.range(-.12, .12)), heart = [masses[0].x, masses[0].y, masses[0].z], thick = GIRTH[kind] * size, line = [], R = [], rings = close ? 9 : 4;
    for (let i = 0; i <= rings; i++) { const t = i / rings, h = t * t * .35 + t * .65, p = mul(fork, h); p[1] = mix(-.45, fork[1], h); line.push(add(p, sway, sin(h * Math.PI) * 1.2)); R.push(thick * (1 - .26 * h)); }
    const top = close ? 3 : 1; for (let i = 1; i <= top; i++) { const t = i / top; line.push(lerp3(fork, heart, t * .9)); R.push(t === 1 ? .004 : thick * mix(.66, .20, t)); }
    wood.tube(line, R, close ? 15 : 6, 0, .72, line.map(p => close ? wood.bare(p) : 1 - ss(fork[1] + .3 * size, heart[1] - .2 * size, p[1])), .85, dice);
    const limbs = close ? masses.length : 5;
    for (let i = 1; i < limbs; i++) {
      const m = masses[i], low = m.y < heart[1], end = [m.x, m.y - m.h * .15, m.z], flat = hypot(end[0] - fork[0], end[2] - fork[2]), start = low ? mul(fork, dice.range(.68, 1)) : lerp3(fork, heart, dice.range(.25, .55)), out = [(end[0] - start[0]) / max(.1, flat), 0, (end[2] - start[2]) / max(.1, flat)];
      const b = add(start, out, flat * .34); b[1] += (end[1] - start[1]) * .22; const d = add(end, out, -flat * .30); d[1] -= (end[1] - start[1]) * .30;
      const girth = thick * (low ? (i % 2 === 0 ? dice.range(.46, .58) : dice.range(.28, .36)) : .28), begins = low ? .42 : .55; wood.limb(start, b, d, end, close ? 7 : 3, girth, girth * .20, close ? 8 : 4, begins, begins + .34, .55, 1, dice); if (!close || !low) continue;
      for (const k of [-1, 1]) { const t = dice.range(.42, .68), u = 1 - t, from = add(add(add(mul(start, u * u * u), b, 3 * u * u * t), d, 3 * u * t * t), end, t * t * t), tip = [m.x - out[2] * k * m.r * .62, m.y + dice.range(-.15, .35) * m.h, m.z + out[0] * k * m.r * .62], half = lerp3(from, tip, .5); half[1] -= .12 * size; wood.limb(from, half, half, tip, 3, girth * .34, girth * .10, 5, begins + .24, begins + .44, 0, .6, dice); }
    }
  }
  function conifer(wood, masses, size, close, dice) {
    const line = [], R = [], shade = [], rings = close ? 10 : 4, high = 9.6 * size, lean = dice.range(-.10, .10) * size; for (let i = 0; i <= rings; i++) { const t = i / rings, y = mix(-.45, high, t); line.push([lean * sin(t * Math.PI), y, 0]); R.push(i === rings ? .004 : GIRTH[PINE] * size * pow(1 - t, .85)); shade.push(1 - ss(2.6 * size, 4.2 * size, y) * .75); }
    wood.leaves = []; wood.tube(line, R, close ? 12 : 6, 0, .85, shade, .65, dice);
    for (let i = TIERS; i < (close ? masses.length : TIERS + 4); i++) { const m = masses[i], start = [0, m.y + .34 * size, 0], end = [m.x * .9, m.y, m.z * .9], bend = lerp3(start, end, .5); bend[1] += .16 * size; wood.limb(start, bend, bend, end, close ? 3 : 2, .075 * size, .02 * size, close ? 5 : 3, .4, .7, 0, .7, dice); }
    for (let i = 0; i < (close ? 5 : 2); i++) { const a = dice.range(0, TAU), y = dice.range(1.5, 3) * size, start = [0, y, 0], end = mul([cos(a), .22, sin(a)], dice.range(.5, .95) * size); end[1] += y; wood.limb(start, lerp3(start, end, .4), lerp3(start, end, .7), end, 2, .055 * size, .02 * size, close ? 5 : 3, .35, .5, 0, 1, dice); }
  }
  if (samples) return samples.map((p, i) => { const L = new Leaves(), W = new Wood(); plant(L, W, 0, 0, 1, p.turn, p.kind, p.near ? 1 : 0, p.count, p.spray, new Dice(300 + i)); return { leaves: L.build(), wood: { P: W.P.full(), N: W.N.full(), S: W.S.full(), B: W.B.full(), I: new Uint32Array(W.I) } }; });
  // 灌木（原作先長灌木，枝幹順序才對；對畫面沒差）
  { const dice = new Dice(90210), placed = [], BT = [[.118, .290, .038], [.085, .350, .050], [.052, .320, .105]];
    const bush = (x, z, r, tint, tall) => {
      if (hypot(x, z) < 11 || soilAt(x, z) > -r * .75 - .35 || TREES.some(t => hypot(t.x - x, t.z - z) < .45 + r * .55) || placed.some(p => hypot(p[0] - x, p[1] - z) < (p[2] + r) * .62) || ROCKS.some(k => hypot(k.x - x, k.z - z) < k.r + r * .35)) return; placed.push([x, z, r]); const y = landHeight(x, z), masses = [];
      if (tall) {
        const high = r * dice.range(1.9, 2.5), turn = dice.range(0, TAU); masses.push({ x: dice.range(-.12, .12) * r, y: high * .68, z: dice.range(-.12, .12) * r, r: r * .46, h: high * .27 });
        for (let i = 0; i < 4; i++) { const a = turn + (i + dice.range(-.3, .3)) / 4 * TAU, t = dice.range(.26, .54), out = r * dice.range(.40, .62); masses.push({ x: cos(a) * out, y: high * t, z: sin(a) * out, r: r * dice.range(.36, .48), h: high * dice.range(.15, .21) }); }
        wood.root = [x, y, z]; wood.leaves = []; for (const m of masses) wood.limb([m.x * .12, -.2, m.z * .12], [m.x * .4, m.y * .3, m.z * .4], [m.x * .8, m.y * .6, m.z * .8], [m.x, m.y, m.z], 3, .034 * high, .010 * high, 5, 0, .7, .3, .8, dice);
      } else { const h = r * dice.range(.72, .95), turn = dice.range(0, TAU), many = r > .62 ? 4 : 3; masses.push({ x: 0, y: h * .50, z: 0, r: r * .74, h: h * .62 }); for (let i = 0; i < many; i++) { const a = turn + (i + dice.range(-.25, .25)) / many * TAU, k = dice.range(.40, .58); masses.push({ x: cos(a) * r * .60, y: h * dice.range(.26, .46), z: sin(a) * r * .60, r: r * k, h: h * k * .95 }); } }
      const paint = mul(BT[tint], dice.range(.90, 1.12)); dice.range(.02, .22); bushes.add({ x, y, z, clear: r * (tall ? 1.1 : .95), masses, middle: [0, tall ? masses[0].y * .5 : -.1, 0], tint: paint, spray: tall ? .60 : .36 + r * .34, count: round((tall ? 135 : 95) * (.55 + r * .6)), dice, floor: .02 });
    };
    for (const t of TREES) { const from = dice.range(0, TAU), hue = floor(dice.next() * 3); for (let i = 0; i < 5; i++) { const a = from + i * .62 + dice.range(-.2, .2), far = t.size * dice.range(1, 2.3); bush(t.x + cos(a) * far, t.z + sin(a) * far, dice.range(.42, .82), (hue + (dice.next() < .3 ? 1 : 0)) % 3, false); } }
    for (const k of ROCKS) { const from = dice.range(0, TAU), hue = floor(dice.next() * 3); for (let i = 0; i < 4; i++) { const a = from + i * .75 + dice.range(-.2, .2), r = dice.range(.40, .72), far = k.r + r * dice.range(.45, .9); bush(k.x + cos(a) * far, k.z + sin(a) * far, r, (hue + i % 2) % 3, false); } }
    for (let i = 0; i < 300; i++) { const a = i * 2.39996, drift = blur(cos(a) * 3.1 + 20, sin(a) * 3.1 + 20), far = dice.range(23.4, 30.5) + (drift < .4 ? 1.5 : 0); if (dice.next() > .25 + drift * 1.05) continue; const hue = floor(blur(cos(a) * 5 + 50, sin(a) * 5 + 9) * 2.99), tall = far > 25.6 && dice.next() < .16; bush(cos(a) * far, sin(a) * far, tall ? dice.range(.62, .95) : dice.range(.55, 1.15) + (far > 26 ? .25 : 0), dice.next() < .22 ? floor(dice.next() * 3) : hue, tall); } }
  const dice = new Dice(4711), LEAFY = [[1500, 1.20], [1500, 1.20], [1500, 1.20], [1250, 1.05], [1500, .92], [900, .92]]; for (const t of TREES) plant(crowns, wood, t.x, t.z, t.size, t.turn, t.kind, 1, ...LEAFY[t.kind], dice);
  // 山坡上的樹群：O 圓闊 E 蛋形 B 樺 P 針葉 L 黃綠 l 黃綠樺 G 金 g 金樺
  const GROVES = [[-31, -20, 5, 'OELOE'], [-24, -37, 6, 'PPOPE'], [-43, -44, 8, 'OOBEOLE'], [-30, -66, 9, 'PPOEPLP'], [-62, -58, 11, 'OOEGLOEE'], [27, -27, 5, 'OELOB'], [36, -45, 7, 'PEOPEPO'], [24, -62, 6, 'OEBE'], [52, -62, 10, 'OOGOEGOE'], [36, -92, 11, 'EOOEOLO'], [-38, -98, 11, 'OELPOGL'], [38, -4, 6, 'GEgOG'], [58, -22, 9, 'OGEPOP'], [35, 22, 6, 'OBlEG'], [56, 30, 9, 'POGPOE'], [-38, 6, 6, 'OLEGG'], [-60, -12, 9, 'PLOOEP'], [-34, 28, 6, 'BGBlB'], [-58, 38, 9, 'OGELO'], [14, 38, 6, 'PEPO'], [-14, 42, 7, 'OGEG'], [40, 58, 10, 'OEOGG'], [-30, 66, 10, 'OOLEO']];
  const SORTS = { O: [[0, 1, 2], [0, 0, 1], GREENS], E: [[3], [1, 0], GREENS], B: [[5], [3], [GREENS[2], GREENS[5]]], P: [[PINE], [2], PINES], L: [[3, 0], [1, 0], LIMES], l: [[5], [3], LIMES], G: [[3, 3, 0], [1, 0], GOLDS], g: [[5], [3], GOLDS] }, taken = [], patterns = new Map(), one = a => a[floor(dice.next() * a.length)];
  function hill(x, z, size, letter) {
    const [kinds, barks, leaves] = SORTS[letter], kind = one(kinds), way = floor(dice.next() * (kind < 3 ? 3 : 2)), key = kind * 4 + way; let like = patterns.get(key);
    if (!like) { const a = shapes.next, b = logs.mark(); plant(shapes, logs, 0, 0, 1, way * 2.1 + kind, kind, 0, kind === PINE ? 420 : kind === 5 ? 250 : 330, kind === PINE ? 1.35 : kind === 5 ? 1.35 : kind === 3 ? 1.65 : 2, dice); patterns.set(key, like = { leaves: [a, shapes.next], wood: [b, logs.mark()] }); }
    const L = one(leaves), was = TINTS[kind], tone = dice.range(.90, 1.10), tall = dice.range(.88, 1.16), y = landHeight(x, z), ratio = [L[0] / was[0] * tone * dice.range(.92, 1.08), L[1] / was[1] * tone, L[2] / was[2] * tone];
    groves.copy(shapes, ...like.leaves, x, y, z, size, tall, ratio, hypot(x, z) < 50 ? 1 : .42); wood.root = [x, y, z]; wood.kind = one(barks); wood.copy(logs, ...like.wood, size, tall, mix(.72, 1.15, (size - .6) / .9) * dice.range(.85, 1.20)); taken.push([x, z, size * (kind < 3 ? 2.4 : 1.6)]);
  }
  for (const [gx, gz, wide, trees] of GROVES) for (let i = 0; i < trees.length; i++) {
    const size = clamp(mix(.68, 1.28, 1 - i / (trees.length - 1)) + dice.range(-.14, .20), .58, 1.5), room = size * ('OL'.includes(trees[i]) ? 2.4 : 1.6);
    for (let n = 0; n < 14; n++) { const a = dice.range(0, TAU), r = wide * sqrt(dice.next()) * dice.range(.6, 1.25), x = gx + cos(a) * r, z = gz + sin(a) * r; if (hypot(x, z) < 31 || abs(x - pathX(z)) < (z < 0 ? 13 : 8) || taken.some(t => hypot(t[0] - x, t[1] - z) < (t[2] + room) * .86)) continue; hill(x, z, size, trees[i]); break; }
  }
  for (const t of [[-9.5, -60, .62, 'G'], [-12.6, -65, .90, 'G'], [13.6, -49, .60, 'P'], [16.4, -53, .80, 'P'], [-20.5, -52, 1.05, 'P'], [-17.6, -49, .72, 'P']]) hill(...t);
  return { crowns: crowns.build(), groves: groves.build(), bushes: bushes.build(), wood: { P: wood.P.full(), N: wood.N.full(), F: wood.F.full(), S: wood.S.full(), B: wood.B.full(), I: new Uint32Array(wood.I) }, hills: taken, demo };
}
