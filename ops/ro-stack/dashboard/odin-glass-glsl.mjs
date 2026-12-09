// G8L-211 畫面增強 第三段「鏡頭玻璃層」G1（骨架＋雨）的著色器。只有字串，沒有 WebGL：node 測試直接驗字串。設計：g211-gfx-glass PLAN.md §2。
// 水滴場照 "Heartfelt"（Martijn Steinrucken aka BigWIngs, 2017, https://www.shadertoy.com/view/ltffzl ；使用者已取得授權 12/08）：
//   StaticDrops、DropLayer2、Saw、N13、N 原式，改的只有：座標（手機直式、uScale）、雨停後靜止的水點（uWet：不再生滅、只縮小）、中央角色區打折（uHero）。
// 水滴外觀（暗邊、亮點）參考 "RainEffect" by Lucas Bebber, © Codrops 2015, https://github.com/codrops/RainEffect （使用者已取得授權 12/08）。
// 管線：水滴場畫在 1/4 解析度（DROPS_FS），合成在全解析度只做一次（COMP_FS）：法線＝水滴場相鄰兩點的差 → 場景取樣偏移（折射）；
// 水滴裡看到的是 1/4 模糊圖反向偏移（像一顆小透鏡）；模糊沿用 odin-gfx-glsl BLUR_FS（Jam3 MIT）。
const NL = JSON.parse('"\\n"'); // a line break the stage bundler does not fold into a literal one (odin-dof.mjs)

export const GLASS_VS = ['#version 300 es', 'in vec2 aPosition; out vec2 vUv;', 'void main() { vUv = aPosition * 0.5 + 0.5; gl_Position = vec4(aPosition, 0.0, 1.0); }'].join(NL);

// 水滴場：R＝水滴厚度（Heartfelt 的 c.x）、G＝水痕（c.y，水痕經過的地方霧被擦開；G2 用）。
// uRain 0～1（雨量，第二段 weather.rain 夾到 1）、uWet 0～1（雨停後玻璃上留著的水點，天氣轉晴才往 0 走）、uTime 秒、uAspect 寬／高、
// uScale 水滴大小（越大越小顆）、uHero 主角的畫面位置（uv）、uCenter 中央區保留多少水滴（0～1）。
export const DROPS_FS = [
  '#version 300 es',
  'precision highp float; in vec2 vUv; out vec4 o;',
  'uniform float uTime, uRain, uWet, uAspect, uScale, uCenter; uniform vec2 uHero;',
  '#define S(a, b, t) smoothstep(a, b, t)',
  'vec3 N13(float p) { vec3 p3 = fract(vec3(p) * vec3(.1031, .11369, .13787)); p3 += dot(p3, p3.yzx + 19.19);',
  '  return fract(vec3((p3.x + p3.y) * p3.z, (p3.x + p3.z) * p3.y, (p3.y + p3.z) * p3.x)); }',
  'float N(float t) { return fract(sin(t * 12345.564) * 7658.76); }',
  'float Saw(float b, float t) { return S(0., b, t) * S(1., b, t); }',
  'vec2 DropLayer2(vec2 uv, float t) {',
  '  vec2 UV = uv; uv.y += t * 0.75; vec2 a = vec2(6., 1.); vec2 grid = a * 2.; vec2 id = floor(uv * grid);',
  '  float colShift = N(id.x); uv.y += colShift; id = floor(uv * grid);',
  '  vec3 n = N13(id.x * 35.2 + id.y * 2376.1); vec2 st = fract(uv * grid) - vec2(.5, 0);',
  '  float x = n.x - .5; float y = UV.y * 20.; float wiggle = sin(y + sin(y));',
  '  x += wiggle * (.5 - abs(x)) * (n.z - .5); x *= .7;',
  '  float ti = fract(t + n.z); y = (Saw(.85, ti) - .5) * .9 + .5; vec2 p = vec2(x, y);',
  '  float d = length((st - p) * a.yx); float mainDrop = S(.4, .0, d);',
  '  float r = sqrt(S(1., y, st.y)); float cd = abs(st.x - x);',
  '  float trail = S(.23 * r, .15 * r * r, cd); float trailFront = S(-.02, .02, st.y - y); trail *= trailFront * r * r;',
  '  y = UV.y; y = fract(y * 10.) + (st.y - .5); float dd = length(st - vec2(x, y)); float droplets = S(.3, 0., dd);',
  '  return vec2(mainDrop + droplets * r * trailFront, trail); }',
  // 雨中：Heartfelt 原式（每顆水點自己生滅＝新雨點打上來）；雨停後（frozen＝1）：同一批水點不再生滅，只隨 uWet 縮小變淡（天氣轉晴才乾）
  'float StaticDrops(vec2 uv, float t, float frozen) { uv *= 40.; vec2 id = floor(uv); uv = fract(uv) - .5;',
  '  vec3 n = N13(id.x * 107.45 + id.y * 3543.654); vec2 p = (n.xy - .5) * .7; float d = length(uv - p);',
  '  float fade = mix(Saw(.025, fract(t + n.z)), 0.55 + 0.45 * n.y, frozen);',
  '  return S(.3, 0., d) * fract(n.z * 10.) * fade; }',
  'void main() {',
  '  vec2 uv = (vUv - 0.5) * vec2(uAspect, 1.0) * uScale; float t = uTime * 0.2;',
  '  float rain = clamp(uRain, 0.0, 1.0), wet = max(uWet, rain);',
  '  float frozen = 1.0 - S(0.0, 0.15, rain);', // 雨量很小（剛開始、快停）時水點也要先出現、最後才消失
  '  float l0 = S(-.5, 1., max(rain, 0.35 * wet)) * 2.0, l1 = S(.25, .75, rain), l2 = S(.0, .5, rain);', // Heartfelt：先有靜止水點，雨大了才有會滑的水滴
  '  float s = StaticDrops(uv, t, frozen) * l0 * S(0.0, 0.6, wet);',
  '  vec2 m1 = DropLayer2(uv, t) * l1, m2 = DropLayer2(uv * 1.85, t) * l2;',
  '  vec2 h = (vUv - uHero) * vec2(uAspect, 1.0); float centre = mix(uCenter, 1.0, S(0.13, 0.30, length(h * vec2(1.0, 1.25))));', // 中央角色區水滴減量
  '  float c = S(.3, 1., (s + m1.x + m2.x) * centre);',
  '  o = vec4(c, max(m1.y * l0, m2.y * l1) * centre, 0.0, 1.0); }',
].join(NL);

// 全解析度合成（G1：雨）。uDrops 水滴場、uDropStep 水滴場一格的 uv、uScene 場景、uBlur 1/4 模糊圖、uRefract 折射強度（uv）、
// uHero／uAspect 同上、uCenterRefract 中央區折射保留多少、uK 整體強度（關 0／淡 0.5／標準 1）、uLight 光從哪邊來（畫面 uv 方向，亮點用）。
export const COMP_FS = [
  '#version 300 es',
  'precision highp float; in vec2 vUv; out vec4 o;',
  'uniform sampler2D uScene, uBlur, uDrops; uniform vec2 uDropStep, uHero, uLight; uniform float uRefract, uAspect, uCenterRefract, uK;',
  'void main() {',
  '  float d = texture(uDrops, vUv).r;',
  '  vec2 n = vec2(texture(uDrops, vUv + vec2(uDropStep.x, 0.0)).r - texture(uDrops, vUv - vec2(uDropStep.x, 0.0)).r,',
  '                texture(uDrops, vUv + vec2(0.0, uDropStep.y)).r - texture(uDrops, vUv - vec2(0.0, uDropStep.y)).r);',
  '  vec2 h = (vUv - uHero) * vec2(uAspect, 1.0); float edge = smoothstep(0.13, 0.30, length(h * vec2(1.0, 1.25)));',
  '  float k = uK * mix(uCenterRefract, 1.0, edge);',
  '  vec3 col = texture(uScene, vUv + n * uRefract * k).rgb;',
  '  float inDrop = smoothstep(0.15, 0.55, d) * uK;',
  '  vec3 lens = texture(uBlur, vUv - n * uRefract * 2.5 * k).rgb;', // 水滴像小透鏡：裡面是模糊、反向的景
  '  col = mix(col, lens * 1.04, inDrop * 0.55);',
  '  float rim = smoothstep(0.05, 0.3, d) - smoothstep(0.3, 0.75, d);', // RainEffect 的暗邊
  '  col *= 1.0 - 0.18 * rim * uK;',
  '  vec3 nn = normalize(vec3(-n * 6.0, 1.0)); float spec = pow(max(dot(nn, normalize(vec3(uLight, 1.2))), 0.0), 24.0);',
  '  col += vec3(spec) * 0.35 * inDrop;', // 亮點
  '  o = vec4(min(col, vec3(1.0)), 1.0); }',
].join(NL);
