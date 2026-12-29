// G8L-211 氣象事件：身上積雪、離開後先濕再乾、沙塵與火山灰落在身上（依據 g211-weather-evidence/tables/身上積雪.md）。只有畫面。
// 不另外畫一次角色：加在原本畫角色那一筆的著色器裡（網址有 ?weatherart=1 才注入；沒有＝著色器一個字都沒變）。
// 雪：從圖的外輪廓找「朝上」和「迎風側」的邊，往內鋪一層碎的白；臉在輪廓裡面、腿在下半身，都蓋不到。濕：和淋雨同一條公式（uG211Wear），只是一人一個量。灰、沙：整個人蒙一層。
import { replaceOnce } from './odin-gfx-glsl.mjs';
const NL = String.fromCharCode(10), clamp = x => Math.min(1, Math.max(0, x));
// fill 站著幾秒積滿；step 走一格掉多少；fight 打鬥、被打時一秒掉多少；melt 幾秒融完；dry 幾秒乾（同淋雨的 dryS）；few 一次最多記幾個人；cap 每個人積到多厚（同一群人差很多：第 9 項）
export const COAT = Object.freeze({ fill: 40, step: 0.07, fight: 0.08, melt: 20, dry: 45, few: 12, range: 16, cap: Object.freeze([0.45, 1]), snow: Object.freeze([0.9, 0.925, 0.96]), sand: Object.freeze([0.87, 0.79, 0.63]) });
export const coatWanted = (search = globalThis.location?.search ?? '') => /[?&]weatherart=1(&|$)/.test(search);

const COAT_VS = [
  `uniform vec4 uG211Coat[${COAT.few}]; uniform int uG211CoatN; flat out vec2 vG211Coat; // 每人（x, z, 雪或灰的量, 濕）；人頭數 0＝什麼都不做`,
  'vec2 g211CoatAt(vec4 at) { if (at.w != -1.0) for (int i = 0; i < uG211CoatN; i++) { vec2 d = abs(uG211Coat[i].xy - at.xy); if (d.x + d.y < 0.35) return uG211Coat[i].zw; } return vec2(0.0); }',
].join(NL);
const COAT_FS = [
  'flat in vec2 vG211Coat; uniform vec4 uG211CoatC; uniform vec2 uG211CoatW; // 顏色＋種類（0 雪：從邊鋪進來、1 沙與灰：整身蒙一層）、風從畫面哪一邊來（−1 左～1 右）與強弱',
  'vec3 g211Coat(vec3 c, vec2 uv, vec2 up, vec2 right) {',
  '  if (vG211Coat.y > 0.0) c = mix(c, c * c, 0.3 * vG211Coat.y) * (1.0 - 0.16 * vG211Coat.y); // 濕＝變深（實拍量到 0.72 倍），不發亮',
  '  if (vG211Coat.x <= 0.0) return c;',
  '  vec2 size = g211FrameSize(), px = floor(uv * size * 2.0); float r = fract(sin(dot(px, vec2(12.9898, 78.233))) * 43758.5453), lump = fract(sin(dot(floor(px / 5.0), vec2(39.346, 11.135))) * 24634.6345), l = dot(c, vec3(0.2126, 0.7152, 0.0722));',
  '  if (uG211CoatC.w > 0.5) return mix(c, uG211CoatC.rgb * (0.38 + 0.72 * l), vG211Coat.x * (0.62 + 0.16 * r));',
  '  vec2 u = up * size, w = right * size; u /= max(length(u), 1e-4) * size; w /= max(length(w), 1e-4) * size; w *= sign(uG211CoatW.x);',
  '  float tall = clamp(size.y / 100.0, 0.5, 1.6), top = max(max(1.0 - g211Alpha(uv + u * 2.5 * tall, size), 0.78 * (1.0 - g211Alpha(uv + u * 5.5 * tall, size))), 0.5 * (1.0 - g211Alpha(uv + u * 9.0 * tall, size)));',
  '  float side = max(1.0 - g211Alpha(uv + w * 2.0 * tall, size), 0.55 * (1.0 - g211Alpha(uv + w * 5.0 * tall, size))) * abs(uG211CoatW.x) * 0.85;',
  '  float low = 1.0 - smoothstep(0.5, 0.72, uv.y), k = max(top, side) * low + 0.1 * low * uG211CoatW.y; // 腿不積；胸口只有零星細點',
  '  float on = smoothstep(0.0, 0.16, k * vG211Coat.x * 1.25 - 0.16 - 0.42 * r - 0.3 * lump);',
  '  return mix(c, uG211CoatC.rgb * (0.86 + 0.14 * r) * (0.8 + 0.25 * l), 0.94 * on);',
  '}',
].join(NL);
// 接在 injectSpriteBatch 之後；少了哪個接點就回 null（照沒有積雪的那一份編）
export function injectCoat({ vs, fs }) {
  const v = [['void main(void) {', `${COAT_VS}${NL}void main(void) {`], ['g211Rim(vec3(aPositionZIndex.x', 'vG211Coat = g211CoatAt(aPositionZIndex); g211Rim(vec3(aPositionZIndex.x']].reduce((s, [a, b]) => s && replaceOnce(s, a, b), vs);
  const f = [['void main(void) {', `${COAT_FS}${NL}void main(void) {${NL}    vec2 g211Up = dFdy(vTextureCoord), g211Side = dFdx(vTextureCoord);`], ['textureSample.rgb   *= vShadow;', `textureSample.rgb = g211Coat(textureSample.rgb, vTextureCoord, g211Up, g211Side);${NL}    textureSample.rgb   *= vShadow;`]].reduce((s, [a, b]) => s && replaceOnce(s, a, b), fs);
  return v && f ? { vs: v, fs: f } : null;
}

const seed = id => { let h = Math.imul(Number(id) || 1, 0x9e3779b1) >>> 0; h ^= h >>> 15; return (Math.imul(h, 0x85ebca6b) >>> 0) / 2 ** 32; };
// 每個人身上的量。step 一格一次；people：[{ id, x, z, fight, mine }]（最近的先）；kind：'snow'／'dust'／null（現場沒有或雪停了）；level 這一刻落下多少 0～1
export function createCoat() {
  const book = new Map(); let last = null, kind = null;
  function step(ms, people, now, level = 1) {
    const dt = last === null ? 0 : Math.min(5, Math.max(0, (ms - last) / 1000)); last = ms; if (now) kind = now;
    const here = new Set();
    for (const p of people) {
      here.add(p.id); let b = book.get(p.id), r = seed(p.id);
      if (!b) { if (!now) continue; book.set(p.id, b = { on: p.mine ? 0 : 0.7 * r * level, wet: 0, x: p.x, z: p.z }); } // 早就在那裡的人身上已經有一些；自己剛到是乾淨的
      const walked = Math.min(3, Math.hypot(p.x - b.x, p.z - b.z)); b.x = p.x; b.z = p.z;
      const cap = level * (COAT.cap[0] + (COAT.cap[1] - COAT.cap[0]) * r);
      if (now) { b.wet = Math.max(0, b.wet - dt / COAT.dry); if (b.on < cap) b.on = Math.min(cap, b.on + dt / COAT.fill * cap); b.on = Math.max(Math.min(b.on, 0.35 * cap), b.on - COAT.step * walked - (p.fight ? COAT.fight * dt : 0)); }
      else { const gone = Math.min(b.on, dt / COAT.melt); b.on -= gone; b.wet = b.on > 0 && kind === 'snow' ? Math.min(1, b.wet + 1.6 * gone) : Math.max(0, b.wet - dt / COAT.dry); }
    }
    for (const [id, b] of book) if (!here.has(id) || (!now && b.on <= 0 && b.wet <= 0)) book.delete(id);
  }
  return {
    step, of: id => { const b = book.get(id); return b ? { on: b.on, wet: b.wet } : null; },
    get size() { return book.size; }, get kind() { return kind; }, clear() { book.clear(); last = kind = null; },
    // 給著色器：寫進 out，回人數
    pack(out) { let n = 0; for (const b of book.values()) { if (n >= COAT.few) break; out.set([b.x, b.z, b.on, b.wet], n++ * 4); } return n; },
  };
}
