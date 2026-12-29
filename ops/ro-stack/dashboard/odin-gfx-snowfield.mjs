// G8L-211 暴風雪的雪地：背風處的雪堆、雪面被風刮出的起伏、房子和樹迎風面黏的雪、踩得深的腳印。只有畫面，不擋路、不碰數值。
// 雪堆不是模型：貼地那張網（odin-gfx-whiteout.mjs 的 flow）在擋風的東西後面墊高；哪裡擋風看走路格（走不過去、又不是水、也不比腳下低）。
// 數字全放 FIELD，依據 g211-weather-evidence/EVIDENCE-SNOW.md。
import { replaceOnce } from './odin-gfx-glsl.mjs';
const NL = String.fromCharCode(10);
export const FIELD = Object.freeze({
  drift: Object.freeze({ high: 1.2, reach: 7, front: 0.5, least: 0.45, tongue: 0.62 }), // high 最高幾格、reach 背風拖幾格、靠牆最高、往外斜下去，front 迎風那面幾成高（貼著牆腳是空溝，堆在一格半外）、least 只有一格寬的東西（柱子、樹幹）幾成高、tongue 雪舌多密（0.62＝五格一條）
  ripple: Object.freeze({ long: 0.034, wide: 0.11, deep: 2.2, tint: Object.freeze([0.22, 0.18, 0.12]), foot: 0.38 }), // 雪面起伏：順風、橫著的紋理密度（越小越長），deep 對比，tint 背光那一側各色扣幾成（雪堆背面實拍 ×0.82，紅扣最多＝偏藍）、foot 物體腳邊的溝暗幾成（實拍 ×0.59）；陰天的雪面紋路只有 ±3%，靠洞、雪堆背面、腳邊三種暗處
  print: Object.freeze({ size: 1.6, step: 0.78, fill: 0.56, kick: 1.7 }), // 腳印放大幾倍；step 步距剩幾成（雪深走不開）；fill 填平的快慢（0.56＝約 45 秒，兩陣之間差不多這樣，猛吹時快兩倍；真實 15 公分深要 4～16 分，照 EVIDENCE-SNOW 縮短）；kick 每一步踢起的雪霧放大幾倍
  sunk: 0.32, // 人陷下去幾格（身高約 2.4 格的一成三）
  cling: 0.55, // 迎風面、朝上的面最多蓋幾成
});
// 某一點雪堆多高（格）。blocked(格 x, 格 z)＝擋不擋風；wind＝風往哪邊吹（單位長）
export function heapAt(x, z, wind, blocked, D = FIELD.drift) {
  const hit = (a, b) => blocked(Math.floor(a), Math.floor(b)); let top = 0;
  let most = 0;
  for (const off of [-0.6, 0, 0.6]) { // 三條往外張開地找：斜著被風掃過的牆也算背風；取平均和最高的中間，兩側慢慢收，不是一刀切
    const X = x - wind[1] * off, Z = z + wind[0] * off, ux = wind[0] * Math.cos(off) + wind[1] * Math.sin(off), uz = wind[1] * Math.cos(off) - wind[0] * Math.sin(off); let s = 0, h = 0; while (s <= D.reach && !hit(X - ux * s, Z - uz * s)) s += 0.25;
    if (s <= D.reach) { let deep = 0; while (deep < 3 && hit(X - ux * (s + deep), Z - uz * (s + deep))) deep += 0.25; const full = D.least + (1 - D.least) * Math.max(0, deep - 1) / 2; h = full * ((D.reach - s) / D.reach) ** 1.9; }
    for (let a = 0; a <= 3.5; a += 0.5) if (hit(X + wind[0] * a, Z + wind[1] * a)) { h = a < 1 ? h * a : Math.max(h, D.front * (1 - Math.abs(a - 1.5) / 2)); break; }
    top += h / 3; most = Math.max(most, h);
  }
  const c = (z * wind[0] - x * wind[1]) * D.tongue, ridge = 1 - Math.abs(Math.sin(c + 0.5 * Math.sin(c * 0.37 + 1.3))); // 順風的一條條雪舌：稜線利、兩邊斜下去（一面亮一面暗），牆腳那條線也才不會是直的
  return (top + most) / 2 * D.high * (0.72 + 0.56 * ridge);
}
// 每一點只算一次；換圖、換風向才重來
export function createField(blocked) {
  let kept = new Map(), key = '';
  const heap = (x, z) => { const k = x * 4096 + z; let h = kept.get(k); if (h === undefined) kept.set(k, h = heapAt(x, z, now, blocked)); return h; }; let now = [1, 0];
  return {
    aim(map, [x, z]) { const n = Math.hypot(x, z) || 1, a = Math.round(Math.atan2(z / n, x / n) * 8 / Math.PI) * Math.PI / 8, k = `${map} ${a}`; if (k === key) return key; key = k; kept = new Map(); now = [Math.cos(a), Math.sin(a)]; return key; }, // 風向小幅晃動不搬雪堆
    heap,
    foot: (x, z) => (blocked(x, z) || blocked(x - 1, z) || blocked(x, z - 1) || blocked(x - 1, z - 1) ? (blocked(Math.floor(x + now[0]), Math.floor(z + now[1])) ? 1 : 0.25) : 0), // 這個格角貼著東西嗎；迎風那一側的溝最明顯
    at(x, z) { const i = Math.floor(x), j = Math.floor(z), u = x - i, v = z - j; return (heap(i, j) * (1 - u) + heap(i + 1, j) * u) * (1 - v) + (heap(i, j + 1) * (1 - u) + heap(i + 1, j + 1) * u) * v; },
  };
}
// 房子、樹、石頭：迎風的面和朝上的面黏雪。接在 injectModels 之後，少了哪個接點就回 null（照原樣編）
const CLING = [
  'uniform vec3 uG211Cling; // 風往哪邊吹 x, z、蓋幾成（0＝什麼都不做）',
  'float g211Chip(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }',
  'float g211Clump(vec3 p) { vec3 k = floor(p), f = p - k; f *= f * (3.0 - 2.0 * f); vec4 a = vec4(g211Chip(k), g211Chip(k + vec3(1.0, 0.0, 0.0)), g211Chip(k + vec3(0.0, 1.0, 0.0)), g211Chip(k + vec3(1.0, 1.0, 0.0))), b = vec4(g211Chip(k + vec3(0.0, 0.0, 1.0)), g211Chip(k + vec3(1.0, 0.0, 1.0)), g211Chip(k + vec3(0.0, 1.0, 1.0)), g211Chip(k + 1.0)); a = mix(a, b, f.z); a.xy = mix(a.xy, a.zw, f.y); return mix(a.x, a.y, f.x); }',
  'vec3 g211Cling(vec3 c) { if (uG211Cling.z <= 0.0) return c; vec3 gx = dFdx(vWorldPos), gy = dFdy(vWorldPos), n = cross(gx, gy); n /= max(length(n), 1e-6); float gu = length(gx), gv = length(gy); // 幾乎側看的薄板（屋簷底板）不蓋雪：不然牆上會橫一條白細線',
  '  float k = 0.65 * g211Clump(vWorldPos * vec3(1.7, 2.6, 1.7)) + 0.35 * g211Clump(vWorldPos * 6.3), side = smoothstep(0.25, 0.85, -dot(n.xz, uG211Cling.xy)), top = smoothstep(0.62, 0.92, -n.y) * smoothstep(0.015, 0.05, min(gu, gv) / max(max(gu, gv), 1e-6));',
  '  float a = uG211Cling.z * max(smoothstep(0.68 - 0.34 * side, 0.82 - 0.34 * side, k) * side, top * smoothstep(0.12, 0.4, k)); return mix(c, vec3(0.9, 0.925, 0.96) * (0.74 + 0.14 * k + 0.28 * min(1.0, dot(c, vec3(0.3, 0.5, 0.2)) * 1.4)), a); }',
].join(NL);
export const injectCling = fs => [['void main(void) {', `${CLING}${NL}void main(void) {`], ['fragColor = textureSample;', `textureSample.rgb = g211Cling(textureSample.rgb);${NL}\tfragColor = textureSample;`]].reduce((s, [a, b]) => s && replaceOnce(s, a, b), fs);
