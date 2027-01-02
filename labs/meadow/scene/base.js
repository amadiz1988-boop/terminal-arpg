// 草原場景共用的數：配置、地形、骰子、小向量。公式與數字照 anime-meadow（andrewtdiz，https://github.com/andrewtdiz/anime-meadow ，MIT，見 THIRD_PARTY_NOTICES.md）。
export const TAU = Math.PI * 2, { sin, cos, abs, min, max, floor, sqrt, hypot, pow, round, exp, atan2 } = Math;
export const clamp = (v, a, b) => max(a, min(b, v)), mix = (a, b, t) => a + (b - a) * t, ss = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const lin = v => v <= .04045 ? v / 12.92 : pow((v + .055) / 1.055, 2.4);
export const web = h => [1, 3, 5].map(i => lin(parseInt(h.slice(i, i + 2), 16) / 255)); // #RRGGBB → 線性光
export const hex = h => `vec3(${web(h).map(v => v.toFixed(4)).join(', ')})`;
const l = hypot(-.60, .70, .38);
export const SUN = [-.60 / l, .70 / l, .38 / l], HAZE = [.34, .60, .72], MIST = { r: .62, g: .85, b: .95 }, SUN_TINT = [1.06, 1, .90], SHADE = [.15, .27, .38];

// 八棵大樹（size 1 ≈ 7.5 米；kind 0～2 圓闊、3 蛋形、4 針葉、5 樺樹）與六塊大石
export const GIRTH = [.40, .40, .40, .29, .30, .17];
export const TREES = [[-12.6, -8.8, 1.05, .4, 0], [12.4, -11.8, 1.15, 2.1, 1], [2.6, -21, .95, 4, 2], [-16.8, 5.6, 1.12, 1.2, 4], [17, 4.2, 1, 5.2, 0], [13.2, 16.4, 1.10, 3.3, 5], [-11.4, 17.6, 1, .9, 0], [-8.2, -20.4, .86, 2.7, 3]].map(([x, z, size, turn, kind]) => ({ x, z, size, turn, kind }));
export const NTREES = TREES.length;
export const ROCKS = [[9.4, 8.2, 1.5, .75, .5], [11.9, 6.4, 1.9, 1.45, 2.2], [-10.4, .6, 1.6, .90, 4.1], [-14.6, -14.6, 2.3, 1.60, 1.3], [7.2, -13.6, 1.7, 1.05, 3], [-5.6, 14.2, 1.4, .60, 5.4]].map(([x, z, r, h, turn]) => ({ x, z, r, h, turn }));

export const pathX = z => 2.6 * sin(z * .11 + .9) + .9 * sin(z * .27 + 2);
/** 地面高度（和著色器裡的 landHeight 同一條） */
export function landHeight(x, z) {
  const r = hypot(x, z); if (r < 25) return 0;
  const a = atan2(z, x), near = ss(25, 52, r), far = ss(48, 135, r), roll = 2.3 + 1.5 * sin(x * .085 + 1.1) * cos(z * .075 - .4) + .9 * sin(x * .05 - z * .07 + 2), vale = .22 + .78 * ss(4, 19, abs(x - pathX(z)));
  return near * roll * vale + far * (9 + 5 * sin(a * 3 + .8) + 3.5 * sin(a * 5 + 2) + 2 * sin(a * 11 + .3)) * (.35 + .65 * vale);
}
/** 每次都一樣的骰子，樹才會每次長一樣 */
export class Dice {
  constructor(seed) { this.seed = seed; }
  next() { const v = this.seed * 16807 + 11, r = v - floor(v / 2147483647) * 2147483647; this.seed = r < 0 ? r + 2147483647 : r >= 2147483647 ? r - 2147483647 : r; return this.seed / 2147483647; }
  range(a, b) { return a + (b - a) * this.next(); }
}
/** 另一種骰子（小草與花用） */
export const chanceOf = state => () => { state = (state + 0x6d2b79f5) | 0; let t = Math.imul(state ^ (state >>> 15), 1 | state); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
/** 會自己長大的數列 */
export class Floats {
  constructor(n = 1 << 14) { this.d = new Float32Array(n); this.n = 0; }
  put(...v) { while (this.n + v.length > this.d.length) { const w = new Float32Array(this.d.length * 2); w.set(this.d); this.d = w; } for (const x of v) this.d[this.n++] = x; }
  full() { return this.d.slice(0, this.n); }
}
// 小向量：[x, y, z]
export const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k], mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k], lerp3 = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], len = a => hypot(a[0], a[1], a[2]), norm = a => mul(a, 1 / (len(a) || 1)), dist = (a, b) => hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// 裸土：和 cover.png 同一條規則
const speck = (x, y) => { let k = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) >>> 0; k = Math.imul(k ^ (k >>> 13), 1274126177) >>> 0; return ((k ^ (k >>> 16)) & 0xffff) / 65535; };
export const blur = (x, y) => { const i = floor(x), j = floor(y), f = ss(0, 1, x - i), g = ss(0, 1, y - j); return mix(mix(speck(i, j), speck(i + 1, j), f), mix(speck(i, j + 1), speck(i + 1, j + 1), f), g); };
/** 往裸土裡面幾米；草地上是負的 */
export function soilAt(x, z) {
  const trail = 1.30 + .40 * sin(z * .23) - abs(x - pathX(z)), clearing = 4.7 - hypot((x - .4) * .86, z + 1.2), side = x > 0 ? 1.15 - abs(z + 2 - 3.2 * sin(x * .085)) : -9;
  return max(trail, clearing, side, (blur(x * .115 + 31, z * .115 + 17) - .735) * 15 - 9 * ss(24, 34, hypot(x, z)));
}
