// G8L-211 畫面增強（g211-gfx-style R4）的著色器片段與注入。只有字串處理，沒有 WebGL：node 測試直接拿 Legacy 真的著色器原文驗。
// 注入照原廠做法：Legacy 自己用 OccluderFade.injectShader 在 Models／AnimatedModels 的片段著色器原文裡換一行（Renderer/Map/OccluderFade.js:25,87；
// Models.js:100），我們在同一個入口（WebGL.createShaderProgram）對 Ground、SpriteBatch、Models 三支原文各換固定錨點。錨點不唯一或找不到就回 null，
// 呼叫端照用原文（畫面＝原廠），不會編出半套。每段加的程式都由 uniform 開關：全關時算式和原廠逐項相同（uG211On＝0 走原式、uG211Grade＝0 原色）。
const NL = JSON.parse('"\\n"'); // a line break the stage bundler does not fold into a literal one (odin-dof.mjs)

// A 的光色（R3 proto/r3/variants.json 的 FULL：暖色太陽、偏藍天空），烘焙腳本用同一組算亮度倍率（scripts/bake-odin-gfx-light.mjs）。
export const BAKE_LIGHT = Object.freeze({ sun: Object.freeze([1.06, 0.86, 0.58]), sky: Object.freeze([0.38, 0.46, 0.6]) });
// R5：地面新光照不低於原廠光照圖的這個比例。太陽和天空都被樹冠遮光的地方（烘焙圖 R、G 都近 0，原野 08 約 2.8%、世界樹約 9.7% 的面積）
// 原本會畫成純黑（R4 原野 08 右下樹冠邊緣的黑洞），原廠那裡並不黑。
export const BAKE_FLOOR = 0.7;
// 烘焙檔的網址：執行時載入（odin-gfx.mjs loadBake）和開場／彩虹橋預載（opening-preload.mjs）用同一個，才會命中瀏覽器快取。
export const BAKE_ROOT = '/ro/client/gfx-bake/';
export const bakeImageUrl = entry => `${BAKE_ROOT}${entry.file}?v=${String(entry.sha256).slice(0, 12)}`;

// 錨點換一次；不是恰好一處就回 null。
export function replaceOnce(source, anchor, replacement) {
  if (typeof source !== 'string') return null;
  const at = source.indexOf(anchor);
  if (at < 0 || source.indexOf(anchor, at + anchor.length) >= 0) return null;
  return source.slice(0, at) + replacement + source.slice(at + anchor.length);
}
const chain = (source, steps) => steps.reduce((s, [a, r]) => (s === null ? null : replaceOnce(s, a, r)), source);

// 淡調色（D）：亮部微暖、暗部微冷、飽和度 +8%、一點 S 曲線；uG211Grade＝0 回原色。R5：S 曲線 0.15→0.05、亮部暖色 1.04→1.02（世界樹亮沙地 +6.9% 超過 ±5%）。
const GRADE = [
  'uniform float uG211Grade;',
  'vec3 g211Grade(vec3 c) {',
  '  if (uG211Grade <= 0.0) return c;',
  '  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));',
  '  vec3 g = mix(vec3(l), c, 1.08) * mix(vec3(0.97, 0.99, 1.04), vec3(1.02, 1.0, 0.95), smoothstep(0.15, 0.85, l));',
  '  g = mix(g, g * g * (3.0 - 2.0 * g), 0.05);',
  '  return mix(c, clamp(g, 0.0, 1.0), uG211Grade);',
  '}',
].join(NL);

// 雲影（D）＋離線烘焙光（A），地面與新影子共用。uG211Cloud＝(強度, 尺度, 位移 x, 位移 y)；uG211Sun／uG211Sky 已乘仰角與亮度倍率。
const LIGHT = [
  'uniform float uG211On; uniform float uG211HasBake;',
  'uniform sampler2D uG211Bake; uniform sampler2D uG211Noise;',
  'uniform vec4 uG211Rect; uniform vec4 uG211Cloud; uniform vec3 uG211Sun; uniform vec3 uG211Sky; uniform float uG211Comp;',
  'float g211Cloud(vec2 xz) {',
  '  return 1.0 - uG211Cloud.x * texture(uG211Noise, xz * uG211Cloud.y + uG211Cloud.zw).r; // 濃淡表已疊好三層、過 smoothstep（odin-gfx.mjs cloudTable）',
  '}',
  'vec3 g211Bake(vec2 xz) { vec3 b = texture(uG211Bake, (xz - uG211Rect.xy) / uG211Rect.zw).rgb; return vec3(b.rg, b.b * 2.0); } // b: 局部亮度倍率',
].join(NL);

// 地面：原廠 textureSample.rgb *= lightmap.a（Ground.fs）換成「太陽×可見度×雲＋天空×可見度」；沒有烘焙檔的地圖只疊雲影。
const GROUND_SHADE = [
  'in vec3 vG211Pos;',
  'vec3 g211Shade(float a) {',
  '  if (uG211On < 0.5) return vec3(a);',
  '  float cl = g211Cloud(vG211Pos.xz);',
  '  if (uG211HasBake < 0.5) return vec3(a * mix(1.0, cl, 0.6) * uG211Comp);',
  '  vec3 s = g211Bake(vG211Pos.xz);',
  `  return max((uG211Sun * s.r * cl + uG211Sky * s.g) * s.b, vec3(a * ${BAKE_FLOOR.toFixed(2)}));`,
  '}',
].join(NL);

export function injectGround(vs, fs) {
  const v = chain(vs, [
    ['out float vLightWeighting;', `out float vLightWeighting;${NL}out vec3 vG211Pos;`],
    ['vTextureCoord   = aTextureCoord;', `vTextureCoord   = aTextureCoord;${NL}    vG211Pos = aPosition;`],
  ]);
  const f = chain(fs, [
    ['vec3 posterize(vec3 c) {', `${GRADE}${NL}${LIGHT}${NL}${GROUND_SHADE}${NL}vec3 posterize(vec3 c) {`],
    ['textureSample.rgb *= lightmap.a;', 'textureSample.rgb *= g211Shade(lightmap.a);'],
    ['fragColor = textureSample;', `fragColor = textureSample;${NL}    fragColor.rgb = g211Grade(fragColor.rgb);`],
  ]);
  return v && f ? { vs: v, fs: f } : null;
}

export function injectModels(fs) {
  return chain(fs, [
    ['void main(void) {', `${GRADE}${NL}void main(void) {`],
    ['fragColor = textureSample;', `fragColor = textureSample;${NL}\tfragColor.rgb = g211Grade(fragColor.rgb);`],
  ]);
}

// 角色（C）：迎光邊緣光＋受光面。2D 精靈沒有立體資訊，由輪廓推：往太陽方向（螢幕上）走幾個貼圖像素就出了輪廓＝這一點面向太陽。
// uG211Rim＝(太陽在螢幕上的方向 x, y（y 向上）, 邊緣光強度, 受光面強度)；兩個強度都是 0 時整段跳過（原廠算式）。
// 方向換到這一格貼圖的座標用 dFdx／dFdy（左右翻轉、旋轉的精靈也對）；取樣的透明度判定和 SpriteBatch.fs 自己的 bilinearSample 同一套（調色盤 0＝透明）。
const SPRITE_LIGHT = [
  'uniform vec4 uG211Rim; uniform vec3 uG211RimColor;',
  'vec2 g211FrameSize() {',
  '  if (abs(vSource.z + 1.0) > 0.5) return floor((vUV.zw - vUV.xy) * (vSource.x > 0.5 ? uIndexAtlasSize : uTextSize * 0.5) + 0.5);',
  '  if (vSource.x > 1.5) return max((vUV.zw - vUV.xy) * vec2(textureSize(uRGBAAtlas, 0).xy), vec2(1.0));',
  '  return max((vUV.zw - vUV.xy) * vec2(textureSize(uDiffuse, 0)), vec2(1.0));',
  '}',
  'float g211Alpha(vec2 uv, vec2 size) {',
  '  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return 0.0;',
  '  if (abs(vSource.z + 1.0) > 0.5) return fetchIndex(uv, size, floor(vUV.xy * (vSource.x > 0.5 ? uIndexAtlasSize : uTextSize * 0.5) + 0.5)) == 0.0 ? 0.0 : 1.0;',
  '  if (vSource.x > 1.5) return texture(uRGBAAtlas, vec3(toTexture(uv), vSource.y)).a;',
  '  return texture(uDiffuse, toTexture(uv)).a;',
  '}',
  'vec3 g211Sprite(vec3 c, vec2 uv, vec2 duv) {',
  '  if (uG211Rim.z + uG211Rim.w <= 0.0) return c;',
  '  vec2 size = g211FrameSize();',
  '  vec2 d = duv * size; float dl = length(d);',
  '  if (dl < 1e-6) return c;',
  '  vec2 t = d / dl / size; // one texel toward the sun',
  '  float rim = max(1.0 - g211Alpha(uv + t * 1.5, size), (1.0 - g211Alpha(uv + t * 3.0, size)) * 0.55);',
  '  float side = g211Alpha(uv - t * 6.0, size) - g211Alpha(uv + t * 6.0, size);',
  '  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));',
  '  return c * (1.0 + uG211Rim.w * side) + uG211RimColor * rim * uG211Rim.z * (0.35 + 0.65 * l);',
  '}',
].join(NL);

export function injectSpriteBatch(fs) {
  return chain(fs, [
    ['void main(void) {', `${GRADE}${NL}${SPRITE_LIGHT}${NL}void main(void) {${NL}    vec2 g211Duv = dFdx(vTextureCoord) * uG211Rim.x + dFdy(vTextureCoord) * uG211Rim.y;`],
    ['textureSample.rgb   *= vShadow;', `textureSample.rgb = g211Sprite(textureSample.rgb, vTextureCoord, g211Duv);${NL}    textureSample.rgb   *= vShadow;`],
    ['fragColor   = textureSample * vColor;', `fragColor   = textureSample * vColor;${NL}    fragColor.rgb = g211Grade(fragColor.rgb);`],
  ]);
}

// 新影子（取代原廠腳下圓影，Entity.hideShadow）：每個角色／怪物一片貼地的四邊形，沿太陽的反方向拉長；
// 形狀＝腳下橢圓＋往外漸細漸淡的身體，只遮「太陽」那一份光（和烘焙影子同色調），已在樹影裡或雲下就淡掉。
export const SHADOW_VS = [
  '#version 300 es',
  'in vec3 aPos; in vec3 aLocal;',
  'uniform mat4 uModelViewMat; uniform mat4 uProjectionMat;',
  'out vec3 vLocal; out vec3 vG211Pos;',
  'void main() { vLocal = aLocal; vG211Pos = aPos; gl_Position = uProjectionMat * uModelViewMat * vec4(aPos, 1.0); }',
].join(NL);
export const SHADOW_FS = [
  '#version 300 es',
  'precision highp float;',
  'in vec3 vLocal; in vec3 vG211Pos; out vec4 o;',
  LIGHT,
  'void main() {',
  '  float u = vLocal.x, v = vLocal.y;',
  '  float core = 1.0 - smoothstep(0.3, 1.0, length(vec2(u * 2.8, v)));',
  '  float w = mix(0.85, 0.4, clamp(u, 0.0, 1.0));',
  '  float body = (1.0 - smoothstep(w * 0.5, w, abs(v))) * (1.0 - smoothstep(0.5, 1.0, u)) * smoothstep(-0.05, 0.1, u);',
  '  float shape = max(core, body * 0.85);',
  '  float cl = g211Cloud(vG211Pos.xz), frac = 0.5 * cl;',
  '  if (uG211HasBake > 0.5) { vec3 s = g211Bake(vG211Pos.xz); vec3 lw = vec3(0.2126, 0.7152, 0.0722);',
  '    float sun = dot(uG211Sun, lw) * s.r * cl, sky = dot(uG211Sky, lw) * s.g; frac = sun / (sun + sky + 1e-3); }',
  '  o = vec4(0.0, 0.0, 0.0, shape * frac * vLocal.z);',
  '}',
].join(NL);

// 技能光（C）：特效那一層的自發光（特效畫完減畫之前，1/4 解析），擴散成兩種範圍的光場：寬的照亮地面與角色、窄的當泛光。
export const QUAD_VS = ['#version 300 es', 'in vec2 aPosition; out vec2 vUv;', 'void main() { vUv = aPosition * 0.5 + 0.5; gl_Position = vec4(aPosition, 0.0, 1.0); }'].join(NL);
export const EMIT_FS = [
  '#version 300 es',
  'precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uBefore, uAfter;',
  'void main() { vec3 e = max(texture(uAfter, vUv).rgb - texture(uBefore, vUv).rgb, 0.0);',
  '  o = vec4(e * smoothstep(0.03, 0.12, max(e.r, max(e.g, e.b))), 1.0); }',
].join(NL);
export const BLUR_FS = [ // glsl-fast-gaussian-blur 9-tap (MIT, Jam3), as odin-dof.mjs
  '#version 300 es',
  'precision highp float; in vec2 vUv; uniform sampler2D uTex; uniform vec2 uStep; out vec4 o;',
  'void main() { vec4 c = texture(uTex, vUv) * 0.2270270270;',
  '  c += (texture(uTex, vUv + uStep * 1.3846153846) + texture(uTex, vUv - uStep * 1.3846153846)) * 0.3162162162;',
  '  c += (texture(uTex, vUv + uStep * 3.2307692308) + texture(uTex, vUv - uStep * 3.2307692308)) * 0.0702702703;',
  '  o = c; }',
].join(NL);
export const SPILL_FS = [
  '#version 300 es',
  'precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uScene, uWide, uGlow; uniform vec2 uGain; // x 照亮, y 泛光',
  'void main() { vec3 c = texture(uScene, vUv).rgb;',
  '  o = vec4(c + (c * 1.15 + 0.03) * texture(uWide, vUv).rgb * uGain.x + texture(uGlow, vUv).rgb * uGain.y, 1.0); }',
].join(NL);
