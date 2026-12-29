// G8L-211 氣象事件：身上積雪、離開後先濕再乾、沙塵與火山灰落在身上（依據 g211-weather-evidence/tables/身上積雪.md）。只有畫面。
// 不另外畫一次角色：加在原本畫角色那一筆的著色器裡（網址有 ?weatherart=1 才注入；沒有＝著色器一個字都沒變）。
// 雪：只長在頭頂和肩膀朝上的邊，往內 1～5 點，下緣用雜點咬得斷斷續續、帶一點淡藍；最外一點留原來的輪廓，不會超出人物。濕：和淋雨同一條公式（uG211Wear），只是一人一個量。灰、沙：整個人蒙一層。
import { replaceOnce } from './odin-gfx-glsl.mjs';
const NL = String.fromCharCode(10);
// fill 站著幾秒積滿；step 走一格掉多少；fight 打鬥、被打時一秒掉多少；melt 幾秒融完；dry 幾秒乾（同淋雨的 dryS）；cling 沙站著不動幾秒才掉光、shake 走一格抖掉多少、puff 抖下多少才揚一團；few 一次最多記幾個人；cap 每個人積到多厚（同一群人差很多：第 9 項）
export const COAT = Object.freeze({ fill: 40, step: 0.07, fight: 0.08, melt: 20, dry: 45, cling: 120, shake: 0.12, puff: 0.3, few: 12, range: 16, cap: Object.freeze([0.45, 1]), snow: Object.freeze([0.97, 0.985, 1]), sand: Object.freeze([0.98, 0.77, 0.5]) });
export const coatWanted = (search = globalThis.location?.search ?? '') => /[?&]weatherart=1(&|$)/.test(search);

const COAT_VS = [
  `uniform vec4 uG211Coat[${COAT.few}]; uniform int uG211CoatN; flat out vec2 vG211Coat; // 每人（x, z, 雪或灰的量, 濕）；人頭數 0＝什麼都不做`,
  'vec2 g211CoatAt(vec4 at) { if (at.w != -1.0) for (int i = 0; i < uG211CoatN; i++) { vec2 d = abs(uG211Coat[i].xy - at.xy); if (d.x + d.y < 0.35) return uG211Coat[i].zw; } return vec2(0.0); }',
].join(NL);
const COAT_FS = [
  'flat in vec2 vG211Coat; uniform vec4 uG211CoatC; // 顏色＋種類（1 沙與灰：整身蒙一層；0～0.4 雪：從邊鋪進來，數字是腳陷進雪裡幾成）',
  'float g211Grain(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }',
  'float g211Lump(vec2 p) { vec2 k = floor(p), f = p - k; f *= f * (3.0 - 2.0 * f); return mix(mix(g211Grain(k), g211Grain(k + vec2(1.0, 0.0)), f.x), mix(g211Grain(k + vec2(0.0, 1.0)), g211Grain(k + 1.0), f.x), f.y); }',
  'vec2 g211Sink(vec2 uv, vec2 up) { // 踩在深雪裡：從鞋底往上約一成三的身高看不見（邊緣不齊），再往上一成二由四成雪色淡到沒有（EVIDENCE-SNOW ②B）。回傳（留幾成, 混幾成雪色）',
  '  if (uG211CoatC.w <= 0.0 || uG211CoatC.w > 0.5 || vG211Coat.x <= 0.0 || uv.y < 0.5) return vec2(1.0, 0.0); vec2 size = g211FrameSize(), u = up * size; u /= max(length(u), 1e-4) * size; float tall = clamp(size.y / 100.0, 0.5, 1.6), h = 0.0, run = 1.0;',
  '  for (int i = 1; i < 11 && run > 0.02; i++) { run *= g211Alpha(uv - u * float(i) * 2.0 * tall, size); h += 2.0 * run; } if (h > 19.0) return vec2(1.0, 0.0); // 離腳底幾點',
  '  float hem = max(g211Alpha(uv - u * (h + 5.0) * tall, size), g211Alpha(uv - u * (h + 9.0) * tall, size)), k = uG211CoatC.w * 2.5 * (1.0 - hem) * smoothstep(0.5, 0.58, uv.y), rag = (g211Lump(uv * size / tall / 2.3) - 0.5) * 3.4; // 空一段下面還有東西＝裙襬、包包，不是腳',
  '  return vec2(mix(1.0, smoothstep(9.0, 11.4, h + rag), k), 0.45 * k * (1.0 - smoothstep(10.0, 19.0, h + rag))); }',
  'vec3 g211Coat(vec3 c, vec2 uv, vec2 up, vec2 right) {',
  '  if (vG211Coat.x <= 0.0 && vG211Coat.y <= 0.0) return c;',
  '  vec2 size = g211FrameSize(), px = floor(uv * size); float l = dot(c, vec3(0.2126, 0.7152, 0.0722));',
  '  if (uG211CoatC.w > 0.5) return mix(c, uG211CoatC.rgb * (0.38 + 0.72 * l), vG211Coat.x * (0.62 + 0.16 * g211Grain(px)));',
  '  vec2 u = up * size, w = right * size; u /= max(length(u), 1e-4) * size; w /= max(length(w), 1e-4) * size;',
  '  float tall = clamp(size.y / 100.0, 0.5, 1.6), low = 1.0 - smoothstep(0.5, 0.72, uv.y); // 腿不積',
  '  if (vG211Coat.y > 0.0) c = max(mix(vec3(l), c, 1.0 + 0.25 * vG211Coat.y), 0.0) * (1.0 - 0.28 * vG211Coat.y) + vec3(0.2, 0.215, 0.23) * vG211Coat.y * low * (1.0 - g211Alpha(uv + u * tall, size)); // 濕＝變深（實拍 0.72 倍）、顏色濃一點，頭髮和肩膀一條細亮邊',
  '  if (vG211Coat.x <= 0.0 || low <= 0.0) return c;',
  '  low = 1.0 - smoothstep(0.29, 0.335, uv.y); float neck = smoothstep(0.215, 0.245, uv.y), over = (1.0 - g211Alpha(uv + u * 9.0 * tall, size)) * (1.0 - g211Alpha(uv + u * 13.0 * tall, size)); if (low > 0.0 && neck > 0.0) over = mix(over, (1.0 - g211Alpha(uv + u * 3.6 * tall, size)) * (1.0 - g211Alpha(uv + u * 4.8 * tall, size)), neck); if (low * over <= 0.0) return c; // 只留頭頂和肩膀：上面還有東西擋著的凹處（腋下、腰、兩腿中間）不積；肩膀上面幾點就是頭髮，只往上看短短一截',
  '  float down = 0.0, run = 1.0; for (int i = 1; i < 7 && run > 0.02; i++) { run *= g211Alpha(uv + u * float(i) * tall, size); down += run; } // 離上緣幾點',
  '  float flat2 = g211Alpha(uv + (w * 1.5 - u * 1.7) * tall, size) * g211Alpha(uv - (w * 1.5 + u * 1.7) * tall, size); vec2 at = uv * size / tall; // 陡的邊站不住雪',
  '  float deep = pow(vG211Coat.x, 0.7) * (1.2 + 5.2 * g211Lump(at / vec2(6.0, 9.0))) * (0.12 + 0.88 * flat2) * low * over, bite = deep - down;',
  '  float on = smoothstep(-0.35, 0.35, bite - (g211Lump(at / 1.7 + 31.0) - 0.5) * 3.2) * smoothstep(0.02, 0.5, deep) * g211Alpha(uv + u * 0.6 * tall, size); // 下緣用雜點咬出來；最外一點留原來的輪廓，不會長到身體外面',
  '  return mix(c, uG211CoatC.rgb * mix(vec3(0.7, 0.77, 0.87), vec3(0.9, 0.925, 0.95), clamp(0.8 * smoothstep(-0.2, 2.2, bite) + 0.5 * g211Lump(at / 2.3 + 7.0) - 0.05, 0.0, 1.0)), 0.94 * on); // 越靠下緣越帶淡藍',
  '}',
].join(NL);
// 接在 injectSpriteBatch 之後；少了哪個接點就回 null（照沒有積雪的那一份編）
export function injectCoat({ vs, fs }) {
  const v = [['void main(void) {', `${COAT_VS}${NL}void main(void) {`], ['g211Rim(vec3(aPositionZIndex.x', 'vG211Coat = g211CoatAt(aPositionZIndex); g211Rim(vec3(aPositionZIndex.x']].reduce((s, [a, b]) => s && replaceOnce(s, a, b), vs);
  const f = [['void main(void) {', `${COAT_FS}${NL}void main(void) {${NL}    vec2 g211Up = dFdy(vTextureCoord), g211Side = dFdx(vTextureCoord);`], ['textureSample.rgb   *= vShadow;', `textureSample.rgb = g211Coat(textureSample.rgb, vTextureCoord, g211Up, g211Side);${NL}    vec2 g211Foot = g211Sink(vTextureCoord, g211Up); textureSample.rgb = mix(textureSample.rgb, uG211CoatC.rgb * vec3(0.9, 0.93, 0.96), g211Foot.y); textureSample.a *= g211Foot.x;${NL}    textureSample.rgb   *= vShadow;`]].reduce((s, [a, b]) => s && replaceOnce(s, a, b), fs);
  return v && f ? { vs: v, fs: f } : null;
}

const seed = id => { let h = Math.imul(Number(id) || 1, 0x9e3779b1) >>> 0; h ^= h >>> 15; return (Math.imul(h, 0x85ebca6b) >>> 0) / 2 ** 32; };
// 每個人身上的量。step 一格一次；people：[{ id, x, z, fight, mine }]（最近的先）；kind：'snow'／'dust'／null（現場沒有或雪停了）；level 這一刻落下多少 0～1（或每個人各自算的函式；大於 1＝積得更快）
export function createCoat() {
  const book = new Map(); let last = null, kind = null;
  function step(ms, people, now, level = 1) {
    const full = typeof level === 'function' ? level : () => level;
    const dt = last === null ? 0 : Math.min(5, Math.max(0, (ms - last) / 1000)); last = ms; if (now) kind = now;
    const here = new Set(), off = [];
    for (const p of people) {
      here.add(p.id); const r = seed(p.id); let b = book.get(p.id);
      if (!b) { if (!now) continue; book.set(p.id, b = { on: p.mine ? 0 : 0.7 * r * full(p), wet: 0, x: p.x, z: p.z, lost: 0 }); } // 早就在那裡的人身上已經有一些；自己剛到是乾淨的
      const walked = Math.min(3, Math.hypot(p.x - b.x, p.z - b.z)); b.x = p.x; b.z = p.z;
      const much = full(p), cap = Math.min(1, much) * (p.mine ? 1 : COAT.cap[0] + (COAT.cap[1] - COAT.cap[0]) * r);
      const had = b.on, sand = kind === 'dust';
      if (now) { b.wet = Math.max(0, b.wet - dt / COAT.dry); if (b.on < cap) b.on = Math.min(cap, b.on + dt / COAT.fill * cap * Math.max(1, much)); b.on = Math.max(Math.min(b.on, 0.35 * cap), b.on - COAT.step * walked - (p.fight ? COAT.fight * dt : 0)); }
      else { const gone = Math.min(b.on, sand ? dt / COAT.cling + walked * COAT.shake : dt / COAT.melt); b.on -= gone; b.wet = b.on > 0 && kind === 'snow' ? Math.min(1, b.wet + 1.6 * gone) : Math.max(0, b.wet - dt / COAT.dry); }
      if (sand && walked > 0 && b.on < had) { b.lost += had - b.on; if (b.lost > COAT.puff) { off.push({ id: p.id, x: p.x, z: p.z, at: ms, amount: Math.min(1, b.lost * 2) }); b.lost = 0; } } // 走路抖下一團沙
    }
    for (const [id, b] of book) if (!here.has(id) || (!now && b.on <= 0 && b.wet <= 0)) book.delete(id);
    return off; // 這一格抖下沙的人
  }
  return {
    step, of: id => { const b = book.get(id); return b ? { on: b.on, wet: b.wet } : null; },
    get size() { return book.size; }, get kind() { return kind; }, clear() { book.clear(); last = kind = null; },
    // 給著色器：寫進 out，回人數
    pack(out) { let n = 0; for (const b of book.values()) { if (n >= COAT.few) break; out.set([b.x, b.z, Math.max(b.on, 1e-3), b.wet], n++ * 4); } return n; },
  };
}
