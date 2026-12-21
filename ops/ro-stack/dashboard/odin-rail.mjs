// G8L-211 運鏡滑軌（g211-town-auto，使用者 12/22「鏡頭語言類似參考影片」）：純計算、不 import，城鎮自動探索在用；狩獵運鏡要用同一份平滑也可以直接拿。
// 參考影片量到的：98 秒 0 硬切、每次變速 2～5 秒、從不死停。做法：每 1 秒一個控制點的均勻三次 B 樣條——位置、速度、加速度天生連續（C2），
// 速度＝相鄰控制點的差、加速度＝差的差（凸包性質：曲線上的值不會超過控制點的），所以上限在排點時就保證，畫面上不用再追隨、再限速；
// 往後加控制點不會改到已經飛過的那一段。
// 原廠對照：roBrowserLegacy 的鏡頭只有「每幀追近目標 7 成」的緩動（Renderer/Camera.js:503-551 update），沒有路徑也沒有加速度上限，做不到一鏡到底，所以自己寫。
// 借鏡：均勻 B 樣條軌跡＋凸包限速限加速度，無人機軌跡規劃的通用做法（Zhou 2019 Fast-Planner；Usenko 2017 uniform B-spline replanning）。
const basis = u => { const v = 1 - u, u2 = u * u, u3 = u2 * u; return [(v * v * v) / 6, (3 * u3 - 6 * u2 + 4) / 6, (-3 * u3 + 3 * u2 + 3 * u + 1) / 6, u3 / 6]; };
const slope = u => { const v = 1 - u; return [(-v * v) / 2, (3 * u * u - 4 * u) / 2, (-3 * u * u + 2 * u + 1) / 2, (u * u) / 2]; };
const mix = (c, i, w) => c[i].map((_, k) => w[0] * c[i][k] + w[1] * c[i + 1][k] + w[2] * c[i + 2][k] + w[3] * c[i + 3][k]);
export const railAt = (c, t) => { const i = Math.max(0, Math.min(c.length - 4, Math.floor(t))); return mix(c, i, basis(Math.min(1, Math.max(0, t - i)))); };
// 從任意狀態（值 p、每秒速度 v）起步的前三個控制點：曲線在 t＝0 的值剛好是 p、速度剛好是 v、加速度 0
export const railSeed = (p, v) => [p.map((x, k) => x - v[k]), [...p], p.map((x, k) => x + v[k])];
// 限加速度的一步：現在的速度 v 往想要的速度 want 靠，向量差最多 a（每秒）
export function railStep(v, want, a) {
  const d = want.map((x, k) => x - v[k]), n = Math.hypot(...d), s = n > a ? a / n : 1;
  return v.map((x, k) => x + d[k] * s);
}
export function createRail(p, v) {
  let c = railSeed(p, v), base = 0; // base：前面丟掉的控制點數（飛過的不留，長度有上限）
  return {
    push(q) { c.push(q); },
    end: () => base + c.length - 3, // 排到第幾秒
    tail: () => ({ q: c.at(-1), v: c.at(-1).map((x, k) => x - c.at(-2)[k]) }),
    last: () => c.slice(-3),
    at(t) { while (t - base >= 2 && c.length > 5) { c.shift(); base++; } return railAt(c, t - base); },
    speed(t) { const i = Math.max(0, Math.min(c.length - 4, Math.floor(t - base))); return c.length < 4 ? v : mix(c, i, slope(Math.min(1, Math.max(0, t - base - i)))); },
  };
}
