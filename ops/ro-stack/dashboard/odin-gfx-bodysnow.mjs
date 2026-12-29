// G8L-211 氣象事件：身上積雪、離開後先濕再乾、沙塵與火山灰落在身上（依據 g211-weather-evidence/tables/身上積雪.md）。只有畫面。
// 不另外畫一次角色：加在原本畫角色那一筆的著色器裡（網址有 ?weatherart=1 才注入；沒有＝著色器一個字都沒變）。
// 雪：從圖的外輪廓找「朝上」和「迎風側」的邊，往內長一條厚 2～4 點的雪邊；臉在輪廓裡面、腿在下半身，都蓋不到。濕：和淋雨同一條公式（uG211Wear），只是一人一個量。灰、沙：整個人蒙一層。
import { replaceOnce } from './odin-gfx-glsl.mjs';
const NL = String.fromCharCode(10);
// fill 站著幾秒積滿；step 走一格掉多少；fight 打鬥、被打時一秒掉多少；melt 幾秒融完；dry 幾秒乾（同淋雨的 dryS）；few 一次最多記幾個人；cap 每個人積到多厚（同一群人差很多：第 9 項）
export const COAT = Object.freeze({ fill: 40, step: 0.07, fight: 0.08, melt: 20, dry: 45, few: 12, range: 16, cap: Object.freeze([0.45, 1]), snow: Object.freeze([0.97, 0.985, 1]), sand: Object.freeze([0.87, 0.79, 0.63]) });
export const coatWanted = (search = globalThis.location?.search ?? '') => /[?&]weatherart=1(&|$)/.test(search);

const COAT_VS = [
  `uniform vec4 uG211Coat[${COAT.few}]; uniform int uG211CoatN; flat out vec2 vG211Coat; // 每人（x, z, 雪或灰的量, 濕）；人頭數 0＝什麼都不做`,
  'vec2 g211CoatAt(vec4 at) { if (at.w != -1.0) for (int i = 0; i < uG211CoatN; i++) { vec2 d = abs(uG211Coat[i].xy - at.xy); if (d.x + d.y < 0.35) return uG211Coat[i].zw; } return vec2(0.0); }',
].join(NL);
const COAT_FS = [
  'flat in vec2 vG211Coat; uniform vec4 uG211CoatC; uniform vec2 uG211CoatW; // 顏色＋種類（0 雪：從邊鋪進來、1 沙與灰：整身蒙一層）、風從畫面哪一邊來（−1 左～1 右）與強弱',
  'float g211Grain(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }',
  'vec3 g211Coat(vec3 c, vec2 uv, vec2 up, vec2 right) {',
  '  if (vG211Coat.x <= 0.0 && vG211Coat.y <= 0.0) return c;',
  '  vec2 size = g211FrameSize(), px = floor(uv * size); float l = dot(c, vec3(0.2126, 0.7152, 0.0722));',
  '  if (uG211CoatC.w > 0.5) return mix(c, uG211CoatC.rgb * (0.38 + 0.72 * l), vG211Coat.x * (0.62 + 0.16 * g211Grain(px)));',
  '  vec2 u = up * size, w = right * size; u /= max(length(u), 1e-4) * size; w /= max(length(w), 1e-4) * size; w *= sign(uG211CoatW.x);',
  '  float tall = clamp(size.y / 100.0, 0.5, 1.6), low = 1.0 - smoothstep(0.5, 0.72, uv.y); // 腿不積',
  '  if (vG211Coat.y > 0.0) c = max(mix(vec3(l), c, 1.0 + 0.25 * vG211Coat.y), 0.0) * (1.0 - 0.28 * vG211Coat.y) + vec3(0.2, 0.215, 0.23) * vG211Coat.y * low * (1.0 - g211Alpha(uv + u * tall, size)); // 濕＝變深（實拍 0.72 倍）、顏色濃一點，頭髮和肩膀一條細亮邊',
  '  if (vG211Coat.x <= 0.0 || low <= 0.0) return c;',
  '  vec2 at = px / vec2(7.0, 9.0) / tall, k = floor(at), f = at - k; f *= f * (3.0 - 2.0 * f); float lump = mix(mix(g211Grain(k), g211Grain(k + vec2(1.0, 0.0)), f.x), mix(g211Grain(k + vec2(0.0, 1.0)), g211Grain(k + 1.0), f.x), f.y);',
  '  float down = 0.0, in1 = 0.0, run = 1.0; for (int i = 1; i < 7 && run > 0.02; i++) { run *= g211Alpha(uv + u * float(i) * tall, size); down += run; } // 離上緣幾點',
  '  run = 1.0; for (int i = 1; i < 4 && run > 0.02; i++) { run *= g211Alpha(uv + w * float(i) * tall, size); in1 += run; } // 離迎風那一邊幾點',
  '  float flat2 = g211Alpha(uv + w * 1.5 * tall, size) * g211Alpha(uv - w * 1.5 * tall, size), cap = min(sqrt(vG211Coat.x) * (1.8 + 5.0 * lump), 4.6) * low * (0.2 + 0.8 * flat2), lee = min(vG211Coat.x * abs(uG211CoatW.x) * (3.6 * lump - 0.9), 2.0) * low, // flat2：陡的邊（手臂、臉側）站不住雪',
  '    on = max(clamp(cap - down, 0.0, 1.0), clamp(lee - in1, 0.0, 1.0));',
  '  c *= mix(vec3(1.0), vec3(0.6, 0.7, 0.9), clamp(cap + 1.4 - down, 0.0, 1.0) * clamp(cap - 0.6, 0.0, 1.0) * (1.0 - on)); // 雪蓋底下一條淡藍的影子',
  '  return mix(c, uG211CoatC.rgb * mix(vec3(0.78, 0.83, 0.9), vec3(1.0), smoothstep(0.4, 1.0, min(down, in1))), on); // 最外一點壓暗，白雪地上才看得出輪廓',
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
      here.add(p.id); const r = seed(p.id); let b = book.get(p.id);
      if (!b) { if (!now) continue; book.set(p.id, b = { on: p.mine ? 0 : 0.7 * r * level, wet: 0, x: p.x, z: p.z }); } // 早就在那裡的人身上已經有一些；自己剛到是乾淨的
      const walked = Math.min(3, Math.hypot(p.x - b.x, p.z - b.z)); b.x = p.x; b.z = p.z;
      const cap = level * (p.mine ? 1 : COAT.cap[0] + (COAT.cap[1] - COAT.cap[0]) * r);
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
