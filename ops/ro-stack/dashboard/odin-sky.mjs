// G8L-211 沉浸模式 第二期: the sky. RO's maps have nothing beyond their edge, so a level camera shows the clear colour (black). Legacy's own sky
// (Renderer/Effects/Sky.js) is a clear colour and ground-level cloud sprites for the ten maps of WeatherTable.sky (the maps up in the sky); every
// other map is cleared black (Sky.js:53-58). This draws a dome instead, at the step where Legacy draws its sky (MapRenderer.onRender: after the
// ground, before the models): one full-screen triangle at the far plane, depth-tested, so it only fills what the ground left empty and everything
// drawn later (models, sprites, effects) blends over it. G8L-211 照片天空（使用者 12/17「天空很假」「想要擬真寫實的天空」）: above the horizon a
// real sky photo (Poly Haven CC0 equirectangular panoramas, the upper half: v 0 = zenith, 1 = horizon), one or two of them blended by the weather and
// time of day of setSkyLook; under it, or while no photo is there (not yet loaded, failed), the gradient with the drawn sun, stars and moon (no drawn
// clouds any more). Below the horizon the map's fog colour (Legacy's fogparametertable, MapRenderer.fog) as the haze the land fades into, starting
// from the sky's own colour at the horizon (no seam).
// The view ray of a pixel comes from Legacy's own matrices: the projection the stage fitted (odin-rbl-stage.mjs fit: scaled and shifted) and the
// rotation of Camera.modelView (Camera.js:536-540, rotateX(height) x rotateY(turn) over the world (x, -altitude, y): up is -y).
const NL = JSON.parse('"\\n"'); // a line break the stage bundler does not fold into a literal one (it would add bundle lines: the line budget)
const VERTEX = [ // one string per line (joined by NL)
  '#version 300 es',
  'in vec2 aPos;',
  'out vec2 vNdc;',
  'void main() { vNdc = aPos; gl_Position = vec4(aPos, 1.0, 1.0); }',
].join(NL);
const FRAGMENT = [ // one string per line (joined by NL)
  '#version 300 es',
  'precision highp float; precision highp int;',
  'in vec2 vNdc;',
  'out vec4 color;',
  'uniform vec4 uRay;      // eye ray = (ndc.x * x + z, ndc.y * y + w, -1)',
  "uniform mat3 uToWorld;  // eye to world: the transpose of the model-view's rotation",
  "uniform vec3 uHaze;     // the land's haze (the map's fog colour)",
  'uniform vec3 uSun;      // G8L-211 天氣補齊: toward the sun (world, up is -y); setSkyLook',
  'uniform vec3 uZenith; uniform vec3 uHorizon; // sky colours of this moment (time of day, overcast)',
  'uniform vec4 uLook;     // (cloud cover 0..1, night 0..1, sun visible 0..1, cloud brightness)',
  'uniform vec3 uGlow;     // dusk glow colour near the sun',
  'uniform vec4 uAir;      // the air the far land fades into (rgb): the sky takes it from the horizon up to this height (a: the sine; 0 = no air) and below the horizon',
  'uniform sampler2D uPhotoA; uniform sampler2D uPhotoB; // 照片天空: the two panoramas (wrap S repeat: the 0/1 edge of u is one seamless ring)',
  'uniform vec4 uMix;      // (weight of A, weight of B, u offset of A, u offset of B); 1 - A - B: the gradient',
  'uniform vec3 uGainA; uniform vec3 uGainB; // each photo darkened for the night (a nebula: its brightness)',
  'uniform vec4 uNebA; uniform vec4 uNebB; // 星雲 (cave-nebula): (1 = this slot is a nebula, centre x, centre y, half size) on the stereographic plane; 0 = a panorama photo',
  'uniform float uDeep;    // a cave seen from above (0..1): the picture\'s middle moves straight under the camera (0 = the turned part below)',
  'uniform float uBelow;   // a cave: under the horizon the same nebula sky again at this brightness (turned and zoomed: no mirror, no seam); 0 = the haze',
  'uint hu(uint x) { x ^= x >> 16; x *= 0x7feb352dU; x ^= x >> 15; x *= 0x846ca68bU; x ^= x >> 16; return x; }',
  'float hash(vec2 p) { uvec2 q = uvec2(ivec2(floor(p)) + 65536); return float(hu(q.x * 1597334677U ^ q.y * 3812015801U) >> 8) / 16777216.0; }',
  // a nebula is not a panorama: the upper hemisphere is laid on a plane by the stereographic projection (conformal: shapes are not stretched; 0 at the zenith,',
  // 1 on the horizon), the picture is a disc on it, faded out into the deep-space gradient and its stars before the horizon (one picture, nothing repeats).',
  'vec3 tap(sampler2D s, vec4 neb, float off, vec3 d, float h, float lo, vec3 base, vec3 gain) {',
  '  if (neb.x < 0.5) return texture(s, vec2(atan(d.x, d.z) * 0.15915494 + off, 1.0 - asin(h) * 0.63661977)).rgb * gain; // azimuth, elevation (0 at the horizon)',
  '  float a = off * 6.2831853; vec2 p = mat2(cos(a), sin(a), -sin(a), cos(a)) * d.xz / (1.0 + h);',
  '  vec2 q = (p * mix(1.0, 0.62, lo) + lo * mix(vec2(0.17, -0.12), neb.yz, uDeep) - neb.yz) / neb.w * 0.5; // under the horizon (lo 1): another part of the picture',
  '  float edge = (1.0 - smoothstep(0.42, 0.5, length(q))) * (1.0 - smoothstep(0.72, 1.0, length(p)));',
  '  return base + texture(s, q + 0.5).rgb * edge * gain;',
  '}',
  // FPS-4 c（12/23 不白算）：權重 0 的那張照片不讀不算（平常只有一張，以前兩張都讀）；照片蓋滿時看不到的漸層、太陽、月亮、星星也不算（星雲疊在漸層上，要算）。乘 0 的項不加，畫面一樣。
  'vec3 sky(vec3 d, float h, float lo) { // h >= 0',
  '  float k = mix(1.0, uBelow, lo), left = 1.0 - uMix.x - uMix.y; vec3 base = vec3(0.0);',
  '  if (left > 0.0 || uNebA.x + uNebB.x > 0.5) {',
  '  base = mix(uZenith, uHorizon, pow(1.0 - h, 3.2));',
  '  vec3 sunDir = normalize(uSun);',
  '  float sun = max(dot(d, sunDir), 0.0), moon = max(dot(d, -sunDir), 0.0);',
  '  base += uGlow * pow(sun, 4.0) * (1.0 - uLook.x * 0.7); // dusk glow around the sun',
  '  base += vec3(1.0, 0.92, 0.74) * (pow(sun, 90.0) * 0.7 + pow(sun, 7.0) * 0.16) * uLook.z * (1.0 - uLook.x * 0.85);',
  '  vec3 sd = d / max(h, 0.05); vec2 cell = floor(sd.xz * 90.0); float star = step(0.9965, hash(cell)) * (1.0 - smoothstep(0.0, 0.35, length(fract(sd.xz * 90.0) - 0.5)));',
  '  base += vec3(0.9, 0.93, 1.0) * star * uLook.y * (1.0 - uLook.x) * smoothstep(0.05, 0.3, h); // stars on a clear night',
  '  base += vec3(0.86, 0.9, 1.0) * (smoothstep(0.9993, 0.9996, moon) * 0.9 + pow(moon, 60.0) * 0.12) * uLook.y * (1.0 - uLook.x * 0.8); // the moon: opposite the sun (odin-gfx.mjs sunL at night)',
  '  }',
  '  vec3 c = base * left;',
  '  if (uMix.x > 0.0) c += tap(uPhotoA, uNebA, uMix.z, d, h, lo, base, uGainA * k) * uMix.x;',
  '  if (uMix.y > 0.0) c += tap(uPhotoB, uNebB, uMix.w, d, h, lo, base, uGainB * k) * uMix.y;',
  '  return c;',
  '}',
  'void main() {',
  '  vec3 d = normalize(uToWorld * vec3(vNdc.x * uRay.x + uRay.z, vNdc.y * uRay.y + uRay.w, -1.0));',
  '  float h = -d.y; // how far above the horizon the ray points (1: straight up)',
  '  if (h >= 0.0) { vec3 s = sky(d, min(h, 1.0), 0.0); color = vec4(uAir.a > 0.0 ? mix(uAir.rgb, s, smoothstep(0.0, uAir.a, h)) : s, 1.0); return; }',
  '  if (uBelow > 0.0) { vec2 r = mat2(-0.737, 0.675, -0.675, -0.737) * d.xz; color = vec4(sky(normalize(vec3(r.x, -d.y, r.y)), min(-h, 1.0), 1.0), 1.0); return; } // a cave: the sky below, turned 137.5°',
  '  if (uAir.a > 0.0) { color = vec4(uAir.rgb, 1.0); return; } // past the map: the same air the far ground ends in',
  '  vec3 f = normalize(vec3(d.x, 0.0, d.z) + vec3(0.0, 0.0, 1e-6)); // the same azimuth on the horizon: the land starts from the sky colour there',
  '  color = vec4(mix(sky(f, 0.0, 0.0), uHaze * (1.0 - 0.7 * uLook.y), (1.0 - smoothstep(-0.22, 0.0, h))), 1.0); // the haze darkens at night',
  '}',
].join(NL);
export const SKY_SHADERS = Object.freeze({ vertex: VERTEX, fragment: FRAGMENT }); // G8L-211 天氣補齊 R2: the tests compile and draw them in a real WebGL2
export const DEFAULT_HAZE = Object.freeze([0.62, 0.74, 0.80]); // a map with no fog row: a pale day haze
// G8L-211 天氣補齊：這一刻的天空（odin-gfx.mjs 每秒依台北時刻與天氣算一次，odin-gfx-weather.mjs skyLook）。沒有畫面增強時＝原本的晴天。
export const DEFAULT_LOOK = Object.freeze({ sun: Object.freeze([0.55, -0.42, 0.62]), zenith: Object.freeze([0.17, 0.43, 0.86]), horizon: Object.freeze([0.74, 0.87, 0.98]), cover: 0, night: 0, sunVisible: 1, cloud: 1, glow: Object.freeze([0, 0, 0]) });
let look = DEFAULT_LOOK;
export function setSkyLook(next) { look = next ?? DEFAULT_LOOK; }
export const skyLook = () => look;

// 照片天空：五張 Poly Haven（CC0）puresky 全景的上半，4096×1024（2048×512：效能模式或顯示卡收不下 4096）。sun＝照片裡太陽（夜：月亮）的水平位置
// （u，模糊後最亮處，ref 量測），畫的時候把它轉到 uSun 的方位。登記照 gfx-bake（odin-gfx-glsl.mjs bakeImageUrl）：檔案不進 Git、放部署機
// public/ro/client/sky/，網址帶 sha256 前 12 碼。rim＝地平線以上 0～8° 的顏色，繞一圈 16 格（u 從 0 起，每格 rrggbb；從 4096 版量的平均）：給下面的 skyAir。
export const SKY_ROOT = '/ro/client/sky/';
const photo = (file, sun, rim, big, small) => Object.freeze({ file, sun, rim: Array.from({ length: 16 }, (_, i) => [0, 2, 4].map(k => parseInt(rim.slice(i * 6 + k, i * 6 + k + 2), 16) / 255)), big: Object.freeze(big), small: Object.freeze(small) });
export const SKY_PHOTOS = Object.freeze({
  clear: photo('kloofendal_48d_partly_cloudy-r2', 0.595, '858a9d878c9f8a8e9e9293a18b91a48e95a89da6b5abb5c4bbc4d2bbc6d5b8c0ccaeb6c4a2a8b69198a88e929f8c8e9b', { sha256: '37f87976ad4719e1a96d305884a6d18f2c20273c0ba1fa1a7446e13f42f6f5e5', bytes: 227026 }, { sha256: 'f31a46014d4b11e126211623e9d5dad239b73abeade55fffdd6ac0e54be7a0a0', bytes: 120530 }),
  cloudy: photo('sunflowers-r2', 0.603, '9fa8a5a4aba69da6a29aa29c9ba29d9ba29da1a69fa9ada5babdb2c7c7b8b8baaeb3b5abadb3ad9facaa98a7a69ba8a7', { sha256: '590e6185cec5837ca19b4da1f139a820bab80cfa1c809a2574a3880fe05a6abc', bytes: 246222 }, { sha256: '5189d251ca4c0e2bdc83b98952037013bf7ff822850f5ac77b1f5f3274749a24', bytes: 133486 }),
  overcast: photo('overcast_soil-r2', 0.468, '67686984827f94928d7a7875938e879b9387a69a8c92887c7b77707d7b767879776f706f7b7a786f6d6a7071716d6f71', { sha256: '777a43581207df121b4aff598128457b1bdebe22588758c53afe77046d2919b5', bytes: 174286 }, { sha256: '026ee83704b9bd1358d73a24ca7955fa5cfc5b0a68a93cdb4dcca2a418ebc750', bytes: 61622 }),
  dusk: photo('belfast_sunset-r2', 0.65, '6c6c7d5e5b6a504e5c4948574e4c59524f5c676069857b7ecab39bf6ddb2fef1c5fae3bde6cbb3bfa8a19d8e94807c8b', { sha256: '77060ca6dcd953afa6979090242dfa3f6bdbb5b1b76ca2f0f4a5c062e37567ee', bytes: 188892 }, { sha256: '721e2094e9fbc6c3ca83477e90d6b3a78b54d06b4a0215d9f5eaf30003a08820', bytes: 63738 }),
  night: photo('qwantani_moonrise-r2', 0.598, '9caeb99aadb78da2b18699a98597a58b9ba595a5aba5b5b8bac7c8d3d8d2becbcba6b8bc90a5ae8097a57a95a889a1b2', { sha256: '8a593d3c9865b51baed8c497381018363f3d4db24e5e7a11d0bbe0cfe2fdf1f8', bytes: 182456 }, { sha256: '93bf99ba50c15b37ce86baa48828de715d59c4e197ab938214218bccb4d1f0ca', bytes: 93446 }),
});
// 星雲（cave-nebula）：NASA／ESA／CSA 公開影像（署名：index.html 系統設定頁最下方 #skyCredits），方形裁切、飽和 0.9＋gamma 1.15 已烘進檔（nebula-compare 示意圖 mock.py），
// gain＝畫的時候的亮度（示意圖 0.55～0.62：不要太亮，角色與傷害數字永遠最顯眼）；place＝立體投影平面上的 [中心 x, 中心 y, 半徑]（整片天 [0, 0, 0.86]；
// lion＝天上一顆發光的大眼睛，不鋪滿天）。和照片同一套下載、上傳、交叉淡入；檔案同樣不進 Git、放 public/ro/client/sky/。
const nebula = (file, gain, place, big, small) => Object.freeze({ file, gain, nebula: true, place: Object.freeze(place), big: Object.freeze(big), small: Object.freeze(small) });
const WHOLE = [0, 0, 0.86];
export const NEBULAE = Object.freeze({
  trifid: nebula('nebula-trifid', 0.62, WHOLE, { sha256: 'f855ab95b150190945f9b9d2bd8f33f221a773edaa96c3c6c9b16b7486894a8c', bytes: 101122, px: 2048 }, { sha256: 'f2a06663045dd571db1682b15b52f2ed75551e8ec18f6a53aeefc938b9bfba55', bytes: 41538, px: 1024 }),
  cathead: nebula('nebula-cathead', 0.62, WHOLE, { sha256: 'fdf84e77f53b3343d0c699f8df40f4f4fcdacd11e9b016acc5641015e141522b', bytes: 116830, px: 1792 }, { sha256: '91bbd84d456de8d1ecb7b627e1b9baee6a3663fa0e013a150a493ba8982ad8b0', bytes: 56544, px: 896 }),
  cliffs: nebula('nebula-cliffs', 0.55, WHOLE, { sha256: '71bed4b9ae2af5bd0d5629d53a67d1d22484cb5e9220489944606d2667bb20fc', bytes: 113612, px: 1536 }, { sha256: 'e0091f0feaed6e42cadebbf129a7422a8c3123b17cf0268331b3b503eaaf5e2e', bytes: 58436, px: 768 }),
  tarantula: nebula('nebula-tarantula', 0.5, WHOLE, { sha256: '4c4515209573dd70e4d1ede6ddf6533acb130ea39069d6a12794d1457f7f5222', bytes: 115512, px: 1536 }, { sha256: '6953c17b484599fb2c3ef590a0a687e49853f55be5bd2f1bf068d616bd931a33', bytes: 57304, px: 768 }),
  pillars: nebula('nebula-pillars', 0.58, WHOLE, { sha256: 'f5fb8578b26fc54583ea6bb0e99a62b91b7038cdbf095e8cbd4e5290ae0a0421', bytes: 117848, px: 1024 }, { sha256: '0d947cbd58ccb981a844c2c54fd6826340969b15683d61daace72c2dd1d787b4', bytes: 50414, px: 512 }),
  yso: nebula('nebula-yso', 0.58, WHOLE, { sha256: '68ee7c07df578b07ef87f1cf647f5c7b9cb74d66d687df882dca951796751501', bytes: 115238, px: 2048 }, { sha256: '670c7d379436c1ade8593ec80a73b127db69df021ea0578afb27a3354004d358', bytes: 54486, px: 1024 }),
  lion: nebula('nebula-lion', 0.7, [0, 0.5, 0.2], { sha256: 'f4ac0b3209cf5326e2c9ceee7543517cb2ec7ca3a54af9bc31ea9446d05b0a8c', bytes: 53644, px: 1024 }, { sha256: 'd683dbba5dca9ae20dfa1f585049bacaea5cc156a0cbf5f8d8b5c766c68db2d5', bytes: 20174, px: 512 }),
});
const entryOf = kind => SKY_PHOTOS[kind] ?? NEBULAE[kind]; // kind 只來自 photoOf（已擋原型鍵）
export const skyPhotoUrl = (kind, small) => { const p = entryOf(kind), f = small ? p.small : p.big; return `${SKY_ROOT}${p.file}${small ? '' : p.nebula ? '-hd' : '-4k'}.webp?v=${f.sha256.slice(0, 12)}`; };
// fade：換照片幾秒混完；first：第一張（還沒有照片可換）幾秒浮出來——玩家抬頭看天只看幾秒，不能等六秒雲才出來；drift／period：雲飄＝整張照片左右慢慢擺（u 的振幅、秒；只擺不轉，太陽留在 uSun 附近）；night：夜景照片壓暗（ref/skymock.py）；
// retry：下載失敗多久後再試（毫秒）；rest：多久沒入鏡就把照片還給顯示卡；units：用的貼圖單元（Legacy 用 0～、畫面增強 8～13）；strips：上傳切幾條、一幀一條（4096×1024 一次上傳
// 在桌機就要 63～121 ms，切 8 條每條 2 MB；單次 ≤50 ms，12/09 零卡頓規定）。
export const NEBULA_BELOW = 0.5; // 洞穴往下看（中間與牆外的黑洞）：星雲約天空的一半亮；離場俯瞰時隨高度亮到和天空一樣（deep）
export const PHOTO = Object.freeze({ fade: 6, first: 1.2, drift: 0.01, period: 1200, night: Object.freeze([0.24, 0.3, 0.42]), retry: 60000, rest: 60000, units: Object.freeze([14, 15]), strips: 8 });
// 這一刻要哪張（只看 setSkyLook 給的 look，不另立天氣來源）：陰雨＞黃昏（glow 是黃昏強度，odin-gfx-weather.mjs skyLookOf；比夜深強時）＞夜＞多雲＞晴。
// 星雲（cave-nebula）：洞穴一律是它的星雲；野外只有晴或少雲（cover < 0.33，同晴／多雲的分界）的夜裡換成今晚那張，多雲、陰雨照舊是雲。
export function photoOf(l) {
  const cover = Number(l?.cover) || 0, night = Number(l?.night) || 0, dusk = Number(l?.glow?.[0]) || 0, neb = Object.hasOwn(NEBULAE, l?.nebula ?? '') ? l.nebula : null;
  if (l?.cave === true && neb) return neb;
  if (cover >= 0.67) return 'overcast';
  if (dusk >= 0.3 && dusk >= night) return 'dusk'; // 日落前後：天邊的紅還比夜深的時候
  if (night >= 0.5) return neb && cover < 0.33 ? neb : 'night';
  return cover >= 0.33 ? 'cloudy' : 'clear';
}
// 照片越晚越暗（night 0～1，skyLookOf；夜景照片在夜深＝PHOTO.night，雨夜的陰天照片也是）；星雲隨夜深從 0 亮到自己的 gain（night 0.4→0.9：黃昏→夜→清晨平滑，洞穴 night＝1）
const gainOf = (l, kind) => { const e = entryOf(kind), n = Number(l.night) || 0; if (!e.nebula) return PHOTO.night.map(g => 1 + (g - 1) * n); const g = e.gain * Math.min(1, Math.max(0, (n - 0.4) / 0.5)); return [g, g, g]; };
// 空氣（camera-polish 2；使用者 12/22 參考片的遠景）：遠處的地淡成「鏡頭朝的那個方位」天空的地平線色——黃昏向陽與背陽差三倍亮，用整圈平均會接不上。
// band：這一刻在畫的照片（draw 記下）；沒有照片、星雲＝漸層的地平線色。mv：Legacy 的 modelView（視線＝第三列反向）。回傳 [r, g, b]。
let band = [], air = null;
// 畫面上看得到的太陽在哪裡：照片的太陽高度是拍照那一刻的（SUN_UP，度，量法同 sun），不是遊戲時刻的 → 玻璃的光暈對準它（odin-glass.mjs glassParams seen）。
// up 高度（沒有照片＝漸層畫的太陽在真的位置：null）、turn 比真的方位多轉幾度（雲飄）、k 換照片時舊的退、新的進（中途 0，光暈不會跳過去）
const SUN_UP = Object.freeze({ clear: 48.5, cloudy: 43.4, dusk: 6.9 });
let seenSun = { up: null, turn: 0, k: 1 };
export const photoSun = () => seenSun;
const rimAt = (rim, u) => { const x = ((u % 1) + 1) % 1 * 16 - 0.5, i = Math.floor(x), a = rim[(i + 16) % 16], b = rim[(i + 1) % 16]; return a.map((v, c) => v + (b[c] - v) * (x - i)); };
export function skyAir(mv) {
  const u = Math.atan2(-mv[2], -mv[10]) / (2 * Math.PI), rest = band.reduce((r, b) => r - b.weight, 1), rims = band.map(b => rimAt(b.rim, u + b.off));
  return look.horizon.map((h, c) => band.reduce((sum, b, k) => sum + b.weight * rims[k][c] * b.gain[c], h * rest));
}
export function setSkyAir(next) { air = next; } // { rgb, top }（天空從地平線到仰角正弦 top 都淡成 rgb）；null＝沒有空氣（畫面和以前逐像素相同）
// 狩獵沉浸（odin-hunt-stage.mjs）說的兩件事，地面著色器（odin-gfx.mjs）也看——airOn：遠處要淡進天空；一般俯視不加（使用者評過變差）。
// deep（camera-polish 6，g211-audit-camera 第 5 項「大塊死黑像沒載完」）：洞穴俯瞰飛多高（0～1）：幾乎全黑的地面不畫、露出星雲；往下看的星雲調亮、圖中央擺到正下方。
export let airOn = false, deep = 0;
export const setAir = on => { airOn = on; }, setDeep = k => { deep = k; };
// 空氣用原廠的霧（每張圖一組起訖與顏色，MapRenderer.js:122、564-567），只換顏色與距離：離鏡頭 near～far 格，鏡頭比主角高多少就再往外推多少（不然飛高了地面全在霧裡），
// 顏色＝skyAir。top／fogTop：天空從地平線往上淡掉的高度（仰角正弦；霧天爬得更高）。
export const AIR = Object.freeze({ near: 30, far: 190, top: 0.12, fogTop: 0.4 });
// 這一幀的空氣（odin-gfx applyFog 寫進原廠的霧），天空低處同色。ground：主角的高度；fog：霧天多濃；dye、own：沙塵與工業霧自己的顏色、染多少
export function airFog(mv, ground, fog, dye, own) {
  const high = Math.max(0, mv[4] * mv[12] + mv[5] * mv[13] + mv[6] * mv[14] - ground), rgb = skyAir(mv).map((c, i) => c + (dye[i] - c) * own); // high：modelView 反推眼睛（GL 的上方是 -y）
  setSkyAir({ rgb, top: AIR.top + AIR.fogTop * fog }); return { high, near: AIR.near + high, far: AIR.far + high, rgb };
}
// 水面的倒影（odin-sea.mjs）：把天空最後一次畫的那一刻送給它的小圖程式（u＝那支的位置）。回傳比較重的那張照片：是哪張、比另一張重多少（換照片途中波光先退再進）、轉到哪（u 的位移）；沒有照片 kind＝null。沒有天空＝null
let mirrorOf = null;
export const skyMirror = (gl, u) => mirrorOf?.(gl, u) ?? null;
async function fetchPhoto(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.blob();
}

// load(url) → ImageBitmap（或任何 createImageBitmap 收的圖，要有 width／height）；small()：用 2048 版。
export function createSky({ load, small = () => false } = {}) {
  let program = null, vao = null, uniforms = null, failed = false, primed = false; // uniforms：編好、可以畫了；primed：暖機那一筆畫過了
  let shown = null, incoming = null, loading = null, glRef = null; // shown／incoming：{ kind, tex, from }；loading：正在下載或上傳的 kind
  let pending = null, decoding = false, compressed = null, drawnAt = 0;
  // 同一時間一個解碼工作；只保留被中斷照片的壓縮檔，重開不再下載。
  async function decode(url) {
    if (compressed?.url !== url) compressed = { url, blob: await fetchPhoto(url) };
    return createImageBitmap(compressed.blob);
  }
  const missed = new Map(), counts = { created: 0, deleted: 0, loads: 0 };
  const toWorld = new Float32Array(9);
  // FPS-1（使用者 12/23：第一次抬頭會卡）：編譯分兩段，同 odin-hunt-panes.mjs。compile 只送出去編、不等結果；build 要用了才問
  function compile(gl) {
    const shader = (type, source) => { const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s); return s; };
    program = gl.createProgram();
    gl.attachShader(program, shader(gl.VERTEX_SHADER, VERTEX)); gl.attachShader(program, shader(gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
  }
  function build(gl) {
    if (!program) compile(gl);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    uniforms = Object.fromEntries(['uRay', 'uToWorld', 'uHaze', 'uSun', 'uZenith', 'uHorizon', 'uLook', 'uGlow', 'uPhotoA', 'uPhotoB', 'uMix', 'uGainA', 'uGainB', 'uNebA', 'uNebB', 'uBelow', 'uDeep', 'uAir'].map(name => [name, gl.getUniformLocation(program, name)]));
    vao = gl.createVertexArray(); // its own vertex array: Legacy's renderers keep their attributes on the default one
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); // one triangle over the screen
    const at = gl.getAttribLocation(program, 'aPos');
    gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
  }
  function ready(gl) {
    if (failed || typeof gl.createVertexArray !== 'function') return false;
    try { if (!uniforms) { build(gl); glRef = gl; } } catch (error) { failed = true; globalThis.console?.warn?.('Odin sky unavailable', error); }
    return !failed;
  }
  // 同時最多兩張在顯示卡：只有在沒有 incoming、沒在下載時才開始下一張；混完刪掉舊的。
  function want(gl, kind, tick) {
    if (incoming || loading || decoding || shown?.kind === kind || tick - (missed.get(kind) ?? -Infinity) < PHOTO.retry) return;
    const sm = small() || gl.getParameter(gl.MAX_TEXTURE_SIZE) < 4096;
    const url = skyPhotoUrl(kind, sm);
    if (compressed?.url !== url) counts.loads++;
    loading = kind; decoding = true;
    new Promise(resolve => resolve((load ?? decode)(url))).then(image => {
      decoding = false;
      if (!loading || gl !== glRef || gl.isContextLost?.()) { loading = null; image.close?.(); return; }
      pending = { kind, image, next: 0, tex: null, w: image.width, h: image.height / PHOTO.strips };
    }).catch(error => {
      decoding = false; compressed = null;
      if (!loading) return;
      loading = null; missed.set(kind, tick); globalThis.console?.warn?.('Odin sky photo unavailable', kind, error);
    });
  }
  function upload(gl, tick) { // 一幀一條（texSubImage2D＋UNPACK_SKIP_ROWS）；最後一條傳完才開始混
    const p = pending;
    gl.activeTexture(gl.TEXTURE0 + PHOTO.units[1]);
    if (!p.tex) {
      p.tex = gl.createTexture(); counts.created++; gl.bindTexture(gl.TEXTURE_2D, p.tex);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, p.w, p.image.height); // no mipmaps: a 4096-wide ring is magnified on a phone, and a mip level picked across u's wrap would draw a seam line
      for (const [k, x] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, x);
    } else gl.bindTexture(gl.TEXTURE_2D, p.tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, p.next * p.h); // WebGL2：解包參數也套用在 ImageBitmap（取第 next 條）
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, p.next * p.h, p.w, p.h, gl.RGBA, gl.UNSIGNED_BYTE, p.image);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0); gl.activeTexture(gl.TEXTURE0);
    if (++p.next < PHOTO.strips) return;
    p.image.close?.(); incoming = { kind: p.kind, tex: p.tex, from: tick }; pending = null; loading = null; compressed = null;
  }
  const offset = (kind, sun, tick) => (entryOf(kind).nebula ? 0 : entryOf(kind).sun - Math.atan2(sun[0], sun[2]) / (2 * Math.PI)) + PHOTO.drift * Math.sin(2 * Math.PI * tick / 1000 / PHOTO.period);
  const nebOf = slot => { const e = slot && entryOf(slot.kind); return e?.nebula ? [1, ...e.place] : [0, 0, 0, 0]; };
  const fits = slot => Boolean(slot) && (look.cave !== true || nebOf(slot)[0] === 1); // 洞穴裡不畫任何照片（換圖時還在顯示卡上的藍天照片權重 0，只剩深空漸層）
  const mixAt = tick => (incoming ? Math.min(1, Math.max(0, (tick - incoming.from) / 1000 / (shown ? PHOTO.fade : PHOTO.first))) : 0), weigh = mix => [[shown, fits(shown) ? 1 - mix : 0], [incoming, fits(incoming) ? mix : 0]];
  function paint(gl, uniforms, tick, parts) { // 這一刻的天空（顏色、太陽、照片）送給 uniforms 那支程式：天空自己、水面的倒影小圖（skyMirror）
    gl.uniform3f(uniforms.uSun, ...look.sun); gl.uniform3f(uniforms.uZenith, ...look.zenith); gl.uniform3f(uniforms.uHorizon, ...look.horizon);
    gl.uniform4f(uniforms.uLook, look.cover, look.night, look.sunVisible, look.cloud); gl.uniform3f(uniforms.uGlow, ...look.glow);
    const a = shown ?? incoming, b = incoming ?? a; // 沒有照片時兩個單元綁 null（取樣得 0，權重也是 0）
    gl.uniform4f(uniforms.uAir, ...(air && look.cave !== true ? [...air.rgb, air.top] : [0, 0, 0, 0]));
    gl.uniform4f(uniforms.uMix, parts[0][1], parts[1][1], a ? offset(a.kind, look.sun, tick) : 0, b ? offset(b.kind, look.sun, tick) : 0);
    gl.uniform3f(uniforms.uGainA, ...(a ? gainOf(look, a.kind) : [1, 1, 1])); gl.uniform3f(uniforms.uGainB, ...(b ? gainOf(look, b.kind) : [1, 1, 1]));
    gl.uniform4f(uniforms.uNebA, ...nebOf(a)); gl.uniform4f(uniforms.uNebB, ...nebOf(b)); gl.uniform1f(uniforms.uBelow, look.cave === true ? NEBULA_BELOW + (1 - NEBULA_BELOW) * deep : 0); gl.uniform1f(uniforms.uDeep, deep);
    gl.activeTexture(gl.TEXTURE0 + PHOTO.units[0]); gl.bindTexture(gl.TEXTURE_2D, a?.tex ?? null); gl.uniform1i(uniforms.uPhotoA, PHOTO.units[0]);
    gl.activeTexture(gl.TEXTURE0 + PHOTO.units[1]); gl.bindTexture(gl.TEXTURE_2D, b?.tex ?? null); gl.uniform1i(uniforms.uPhotoB, PHOTO.units[1]);
    gl.activeTexture(gl.TEXTURE0);
  }
  mirrorOf = (gl, u) => { const parts = weigh(mixAt(drawnAt)), [p, q] = parts[0][1] >= parts[1][1] ? parts : [parts[1], parts[0]]; paint(gl, u, drawnAt, parts); return { kind: p[1] > 0 ? p[0].kind : null, k: p[1] - q[1], off: p[1] > 0 ? offset(p[0].kind, look.sun, drawnAt) : 0 }; };
  return {
    // G8L-211 iphone-hang（接 #911 換新 WebGL 環境）：程式由殼重放（odin-rbl-context.mjs）；頂點陣列與照片貼圖是舊環境的，下一次畫時重建、照片重新下載
    contextRestored() { uniforms = null; primed = false; shown = incoming = pending = loading = null; },
    start(gl) { if (!program) compile(gl); }, // 舞台開機時（logo 期間）
    // 天空還沒入鏡的那幾格：第一格（還在載入畫面後面）先畫一筆，視埠放在畫面外，一個點都不會動到。顯示卡要真的畫過才算編完（同 odin-dof.mjs 的暖機），留到第一次抬頭照樣會頓
    warm(gl) {
      if (primed || !ready(gl)) return;
      primed = true;
      const view = gl.getParameter(gl.VIEWPORT);
      gl.viewport(-2, -2, 1, 1); gl.disable(gl.BLEND); gl.useProgram(program); gl.bindVertexArray(vao); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.bindVertexArray(null); gl.enable(gl.BLEND); gl.viewport(...view); // 混色也關著：和真的畫天空同一套狀態（手機的繪圖管線連混色一起編）
    },
    // Inside MapRenderer.onRender, where Legacy draws its sky. Legacy's state (Renderer.js:179-182: depth test LEQUAL, blending) is left as found.
    draw(gl, modelView, projection, tick, haze = DEFAULT_HAZE) {
      if (!ready(gl)) return;
      drawnAt = tick; primed = true; // 真的畫了，不必再暖
      want(gl, photoOf(look), tick); // 只在天空會入鏡時（沉浸模式畫天空）才下載
      if (pending) upload(gl, tick);
      let mix = mixAt(tick);
      if (incoming && mix >= 1) { if (shown) { gl.deleteTexture(shown.tex); counts.deleted++; } shown = { ...incoming }; incoming = null; mix = 0; }
      for (let row = 0; row < 3; row++) for (let col = 0; col < 3; col++) toWorld[col * 3 + row] = modelView[row * 4 + col];
      gl.useProgram(program);
      gl.uniform4f(uniforms.uRay, 1 / projection[0], 1 / projection[5], projection[8] / projection[0], projection[9] / projection[5]);
      gl.uniformMatrix3fv(uniforms.uToWorld, false, toWorld);
      gl.uniform3f(uniforms.uHaze, haze[0], haze[1], haze[2]);
      const parts = weigh(mix);
      band = parts.filter(([s, w]) => w > 0 && entryOf(s.kind).rim).map(([s, weight]) => ({ rim: entryOf(s.kind).rim, weight, off: offset(s.kind, look.sun, tick), gain: gainOf(look, s.kind) }));
      const [top, next] = [...parts.map(([s, w]) => [s ? SUN_UP[s.kind] ?? null : null, w]), [null, 1 - parts[0][1] - parts[1][1]]].sort((x, y) => y[1] - x[1]);
      seenSun = { up: top[0], turn: top[0] === null ? 0 : -360 * PHOTO.drift * Math.sin(2 * Math.PI * tick / 1000 / PHOTO.period), k: top[1] - next[1] };
      paint(gl, uniforms, tick, parts);
      gl.depthMask(false); gl.disable(gl.BLEND); // FPS-9：每一條輸出的透明度都是 1，不用混
      gl.bindVertexArray(vao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);
      gl.depthMask(true); gl.enable(gl.BLEND);
    },
    cancelUpload() {
      loading = null;
      if (!pending) return;
      pending.image.close?.();
      if (pending.tex) { glRef.deleteTexture(pending.tex); counts.deleted++; }
      pending = null;
    },
    // phone-std A3：天空一分鐘沒入鏡（離開沉浸、走出洞穴）就把照片還給顯示卡（一張 4096×1024＝16.8 MB，以前一直占著）。再入鏡照第一次那樣：從瀏覽器快取重載、由漸層淡入
    rest(tick) {
      if (!(shown || incoming || pending) || tick - drawnAt < PHOTO.rest) return;
      this.cancelUpload();
      for (const slot of [shown, incoming]) if (slot) { glRef.deleteTexture(slot.tex); counts.deleted++; }
      shown = incoming = null;
    },
    // 驗收／資源檢查：建立與刪除的貼圖數（存活＝建立－刪除，最多 2）、下載次數、現在顯示哪張。
    diagnostics: () => ({ ...counts, alive: counts.created - counts.deleted, shown: shown?.kind ?? null, incoming: incoming?.kind ?? null, loading }),
  };
}
