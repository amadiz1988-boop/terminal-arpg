// G8L-211 被龍捲風捲走：漩渦裡面（只有畫面）。伺服器第 2 秒就把人移到世界樹，這一段蓋在上面演，按跳過或演完收掉就好（g211-nature-force/伺服器約定.md 第 2 節）。
// 獨立的一個小場景，演的時候外面的地圖不用畫。樣子＝f(捲進來幾秒)，沒有累積狀態：每一格都能單獨畫出來。
// 照真的龍捲風內部（1928 年堪薩斯農夫從下往上看的描述、2013 年埃爾里諾）：四周一整圈往上爬的灰褐色風牆、上面一圈亮天、牆裡斷續的閃電、壁上的小漩渦。
// 每格四次繪製：① 風牆（半張解析度，由裡到外六層）② 放大貼到畫面 ③ 一起轉的東西和怪物、主角（實心）④ 眼前掠過的塵絲與草屑。
import { HEAD, NOISE_SIZE, VS_COMMON, funnelLevel, kit, noiseTexture, smooth } from './odin-gfx-funnel.mjs';
import { ITEMS, SOLID_FS, SOLID_VS, debrisMesh } from './odin-gfx-funnel-debris.mjs';
const NL = JSON.parse('"\\n"'), TAU = Math.PI * 2, mix = (a, b, t) => a + (b - a) * t, clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), fract = x => x - Math.floor(x);
const hash = (...n) => { let h = 0x9e3779b9; for (const x of n) { h = Math.imul(h ^ (x | 0), 0x7feb352d); h ^= h >>> 15; h = Math.imul(h, 0x846ca68b); h ^= h >>> 16; } return (h >>> 0) / 4294967296; };
export const VORTEX = Object.freeze({ lift: 2.4, wipe: 0.5, inside: 7, out: 2, total: 9 }); // 秒：在外面被捲起來、塵土蓋住鏡頭（前後各一段）、裡面、失去意識（轉更快→灰白→全黑）
// steps 風牆由裡到外幾層、scale 風牆解析度、big／mid 一起轉的東西、bits 塵絲草屑
export const VORTEX_TIERS = Object.freeze([
  Object.freeze({ steps: 6, scale: 0.5, mid: 14, bits: 150 }), Object.freeze({ steps: 5, scale: 0.4, mid: 10, bits: 90 }), Object.freeze({ steps: 4, scale: 0.33, mid: 6, bits: 40 }), Object.freeze({ steps: 3, scale: 0.25, mid: 0, bits: 0 }),
]);
// 鏡頭低頭／抬頭：[第幾秒, 往上看幾度]。先低頭看地面遠去 → 抬頭看井口 → 平視，怪物從面前飄過 → 被往上抽
const LOOK = Object.freeze([[0, -66], [1.1, -58], [2.8, 66], [4.1, 62], [5.2, 8], [7.2, 14], [9, 50]]);
const keys = (list, t) => { let i = 1; while (i < list.length - 1 && t > list[i][0]) i++; const [a, x] = list[i - 1], [b, y] = list[i]; return mix(x, y, smooth(a, b, t)); };
const FLASHES = Object.freeze([[0.9, 0.4, 0.62, 5], [3.2, 1, 0.12, 22], [4.9, 0.35, 0.8, -6], [6.9, 1, 0.45, 8]]); // [第幾秒, 多亮, 在哪個方位（圈）, 多高]：兩次強閃相隔 3.7 秒
const strike = d => (d < 0 ? 0 : Math.exp(-d * 9) + (d > 0.17 ? 0.3 * Math.exp(-(d - 0.17) * 6) : 0));
// 這一刻的一切：鏡頭、主角、風牆、閃電、淡出。t＝捲進來幾秒；不在 0～total＝null
// 還在外面、被捲起來的那一下：from 腳下、center 漏斗腳下（都是 [x, z]），t 0～VORTEX.lift → 身體在哪（height＝離地幾格）、轉幾度。先貼地被掃一圈，再繞著越轉越快往上
export function carryAt(t, from, center) { // 每一項都只往一個方向變：越轉越快、越轉越近、越來越高，不回頭
  const k = clamp(t / VORTEX.lift), dx = from[0] - center[0], dz = from[1] - center[1], r0 = Math.hypot(dx, dz), a = Math.atan2(dx, dz) + 0.25 * t + 1.25 * t * t, r = mix(r0, Math.min(r0, 1.8), 1 - (1 - k) ** 2); // 轉的方向和漏斗一樣；開頭的速度接得上原本走過去的速度
  return { x: center[0] + Math.sin(a) * r, z: center[1] + Math.cos(a) * r, height: 10 * k ** 2.4, roll: 1.35 * t * t };
}
// 塵土蓋住鏡頭：t＝離進到裡面幾秒（前面是負的）。0＝全蓋住，外面和裡面就在這時候換
export const vortexWipe = t => (t < 0 ? smooth(-VORTEX.wipe, -0.05, t) : smooth(VORTEX.wipe, 0.08, t));
export function vortexShot(t) {
  if (!(t >= 0 && t < VORTEX.total)) return null;
  const late = Math.max(0, t - 6.5), run = t + 0.42 * late * late, yaw = 0.95 * run, pitch = keys(LOOK, t) * Math.PI / 180, roll = 0.16 * Math.sin(t * 1.9) + 0.09 * Math.sin(t * 3.7 + 1), end = smooth(7.3, 8.6, t);
  const f = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)], r0 = [Math.cos(yaw), 0, -Math.sin(yaw)], u0 = [f[1] * r0[2] - f[2] * r0[1], f[2] * r0[0] - f[0] * r0[2], f[0] * r0[1] - f[1] * r0[0]], c = Math.cos(roll), s = Math.sin(roll);
  const right = r0.map((v, i) => v * c + u0[i] * s), up = u0.map((v, i) => v * c - r0[i] * s), eye = [-1.3 * Math.sin(yaw) + 0.25 * Math.sin(t * 2.3), 0.2 * Math.sin(t * 2.9), -1.3 * Math.cos(yaw) + 0.25 * Math.cos(t * 1.7)];
  let flash = 0, at = FLASHES[0]; for (const F of FLASHES) { const v = F[1] * strike(t - F[0]); if (v > flash) { flash = v; at = F; } }
  const lift = smooth(30, 62, keys(LOOK, t)), x = 0.55 * Math.sin(t * 1.35 + 0.6), y = mix(-0.35, -1.45, lift) + 0.3 * Math.sin(t * 2.1), z = mix(5.2, 4.7, lift) + 0.5 * Math.sin(t * 1.1) - 1.2 * smooth(1.2, 0, t);
  return { t, run, eye, right, up, forward: f, fov: 74 + 5 * Math.sin(t * 0.9) + 14 * end, hero: { pos: eye.map((v, i) => v + right[i] * x + up[i] * y + f[i] * z), roll: 1.15 * run + 0.75 * Math.sin(t * 0.95 + 0.4), face: 0 },
    ground: -mix(5, 58, 1 - (1 - clamp(t / 7)) ** 1.6), top: mix(44, 30, clamp(t / 7.8)), radius: 6.6 * mix(1, 0.55, end), dirt: mix(1, 0.62, smooth(0.3, 2.6, t)), flash, bolt: at, pale: smooth(7.1, 8.2, t), black: smooth(8.1, 8.9, t) };
}
// 鏡頭 → Legacy 的矩陣（高度往上為正，進矩陣才換成 y 往下）
export function vortexCamera(S, aspect) {
  const { right: r, up: u, forward: f, eye: e } = S, dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], k = 1 / Math.tan(S.fov * Math.PI / 360), n = 0.2, z = 200;
  return { view: [r[0], u[0], -f[0], 0, -r[1], -u[1], f[1], 0, r[2], u[2], -f[2], 0, -dot(r, e), -dot(u, e), dot(f, e), 1], proj: [k / aspect, 0, 0, 0, 0, k, 0, 0, 0, 0, -(z + n) / (z - n), -1, 0, 0, -2 * z * n / (z - n), 0] };
}
// 一起轉的東西：第 id 件（0～4 怪物、5～9 大件、10～23 中層）在哪裡。貼著牆轉、慢慢往上爬、偶爾靠近中間；4 號怪在第 4.7～6.9 秒從鏡頭前面慢慢飄過
export const GUSTS = Object.freeze([[0.75, 0.9], [2.3, 1], [4.1, 0.85], [6.7, 1]]); // [第幾秒, 多濃]：整片塵土斜著掃過鏡頭，一次 1.1 秒
export function vortexGust(t) { for (const [i, [at, k]] of GUSTS.entries()) { const q = (t - at) / 1.1; if (q > 0 && q < 1) return { q, k: k * Math.sin(Math.PI * q), side: i % 2 ? -1 : 1 }; } return null; }
export function vortexItem(S, id) {
  if (id === 4) { const q = (S.t - 4.7) / 2.2; if (!(q > 0 && q < 1)) return null; const x = mix(-2.3, 2.3, q), y = 0.35 + 0.35 * Math.sin(q * 5), z = 2.75; return { pos: S.eye.map((v, i) => v + S.right[i] * x + S.up[i] * y + S.forward[i] * z), roll: -0.9 + 1.9 * q, show: 1, turn: 0 }; }
  const k = hash(id, 1), a = hash(id, 2) * TAU + S.run * mix(1.55, 2.5, hash(id, 3)), climb = fract(hash(id, 4) + S.t * mix(0.035, 0.07, k)), r = S.radius * (id < 5 ? 0.52 : id < 10 ? 0.6 : mix(0.42, 0.95, hash(id, 6))) * (1 + 0.14 * Math.sin(S.t * 1.3 + id)), y = id < 10 ? mix(-9, 15, climb) : mix(-20, 26, climb);
  return { pos: [Math.sin(a) * r, y, Math.cos(a) * r], roll: S.t * mix(1.6, 3.4, k) * (id % 2 ? 1 : -1) + id, show: smooth(0, 0.04, climb) * smooth(1, 0.96, climb), turn: S.t * mix(2, 4.5, k) + id };
}

export const WALL_VS = [HEAD, 'out vec2 vP; void main() { vP = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0); gl_Position = vec4(vP, 0.0, 1.0); }'].join(NL);
export const WALL_FS = [
  HEAD, 'in vec2 vP; out vec4 o; uniform sampler2D uN; uniform sampler2D uM; uniform vec3 uE; uniform vec3 uX; uniform vec3 uY; uniform vec3 uZ; uniform vec4 uR; uniform vec4 uS; uniform vec4 uF; uniform vec4 uG; uniform vec4 uA; uniform int uI;',
  '// uX／uY 畫面右、上（已乘視角）、uZ 往前；uR (半徑, 地面, 井口, 塵土)；uS (轉動 粗, 細, 往上爬 粗, 細)；uF (閃多亮, 方位, 高, 灰白)；uG (中心線的兩個相位, 小漩渦, 最細那層一格幾個像素)；uA (層數分之一, 全黑, 4.2÷俯視圖幾格寬：井底要看得到路和樹, 0)、uM 當地地圖的俯視圖',
  'vec2 mid(float h) { return vec2(sin(h * 0.045 + uG.x), cos(h * 0.038 + uG.y)) * 0.055 * h; }',
  'float wide(float h) { float k = clamp((h - uR.y) / 14.0, 0.0, 1.0), u = clamp(h / uR.z, 0.0, 1.0); return uR.x * (mix(0.72, 1.0, k) + 1.25 * u * u); } // 下面收、上面張開：抬頭看得到一整圈亮天',
  'float hit(vec3 d, float k) { float t = 0.0, h = uE.y, a = dot(d.xz, d.xz) + 1e-4; for (int i = 0; i < 6; i++) { vec2 p = uE.xz - mid(h); float r = k * wide(h), b = dot(p, d.xz), n = (-b + sqrt(max(b * b - a * (dot(p, p) - r * r), 0.0))) / a; t = min(mix(t, n, i == 0 ? 1.0 : 0.7), 170.0); h = clamp(uE.y + d.y * t, uR.y, uR.z); } return t; }',
  'vec3 wall(float h, float R, float s, float L, out float thick) { // 風牆上一點的顏色。塵帶斜著往上捲（一圈爬 35 格，約 40 度），粗的 2、3 條、細的 7、16 條，粗細濃淡被大塊的塵推著變；縮圖層級照每一種的疏密各自算，遠處才不會出細紋',
  '  float V = h * 0.0286 - uS.z - s, w = s + h * 0.012, big = textureLod(uN, vec2(2.0 * V, w), max(L - 4.1, 0.0)).r, patchy = textureLod(uN, vec2(s + 0.3, h * 0.021 - uS.z), max(L - 4.6, 0.0)).a;',
  '  float A = textureLod(uN, vec2(3.0 * V + 0.16 * big, w + 0.37), max(L - 3.5, 0.0)).a, B = textureLod(uN, vec2(7.0 * V + 0.4 * big, 2.0 * s + h * 0.03 - uS.y), max(L - 2.2, 0.0)).a, fine = textureLod(uN, vec2(16.0 * V + 0.8 * big, 3.0 * s + h * 0.05 - uS.y), max(L - 0.8, 0.0)).a;',
  '  float n = smoothstep(0.28, 0.74, 0.42 * A + 0.34 * B + 0.24 * fine) * mix(0.55, 1.15, smoothstep(0.3, 0.7, patchy)), ph = fract(s * 2.0 + h * 0.03 - uG.z * 0.15915494 + 0.25 * big) - 0.5, rope = exp(-ph * ph * 200.0); thick = 0.55 * n + 0.45 * big + 0.3 * rope;',
  '  float low = (1.0 - smoothstep(uR.y, uR.y + 30.0, h)) * uR.w, up = smoothstep(-22.0, uR.z, h); vec3 c = mix(vec3(0.46, 0.48, 0.5), vec3(0.47, 0.375, 0.275), clamp(low + uR.w * 0.85 * smoothstep(0.38, 0.62, big), 0.0, 1.0));',
  '  c *= (0.42 + 1.15 * n) * mix(0.8, 1.7, up * up) * (0.7 + 0.6 * big); c *= 1.0 + 0.45 * rope;',
  '  float away = abs(fract(s + uS.x - uF.y + 0.5) - 0.5), near = exp(-away * away * 26.0 - (h - uF.z) * (h - uF.z) * 0.006); return c + vec3(0.6, 0.74, 1.0) * uF.x * (0.1 + 1.1 * near) * (0.25 + 0.75 * n); }',
  'void main() {',
  '  vec3 d = normalize(uZ + uX * vP.x + uY * vP.y), col = vec3(0.0), c = vec3(0.0); float flat2 = max(length(d.xz), 0.12), t0 = hit(d, 0.62), t1 = max(hit(d, 1.0), t0 + 0.5), T = 1.0, dt = (t1 - t0) * uA.x, lod = log2(t1 * uG.w / flat2), rim = uE.y + d.y * t1;',
  '  vec3 e1 = uE + d * t1; vec2 eq = e1.xz - mid(uR.z); float es = atan(eq.x, eq.y) * 0.15915494 - uS.x; rim += 9.0 * (textureLod(uN, vec2(es * 2.0, uG.x * 0.05), 2.0).a - 0.5) + 5.0 * (textureLod(uN, vec2(es * 5.0, uG.y * 0.09), 1.0).r - 0.5); // 井口邊緣是破的，不是一個圓',
  '  float open = smoothstep(uR.z - 6.0, uR.z + 6.0, rim), deep = (1.0 - smoothstep(uR.y - 2.0, uR.y + 3.0, rim));',
  '  for (int i = 0; i < uI; i++) { // 由裡往外：雲絲厚的地方先擋住，薄的地方看得到後面一層，才有深度',
  '    vec3 p = uE + d * (t0 + dt * (float(i) + 0.5)); if (T < 0.03) break; vec2 q = p.xz - mid(p.y); float R = length(q) / wide(p.y), k; c = wall(clamp(p.y, uR.y, uR.z + 8.0), R, atan(q.x, q.y) * 0.15915494 - uS.x * mix(1.15, 1.0, float(i) * uA.x), lod, k);',
  '    float solid = smoothstep(0.0, 0.3, k - mix(1.05, 0.12, float(i + 1) * uA.x)) * (1.0 - open) * (1.0 - deep); c *= mix(1.12, 0.62, float(i) * uA.x); col += T * solid * c; T *= 1.0 - solid; }',
  '  col += T * c * 0.8 * (1.0 - open) * (1.0 - deep); // 走到底還透著的：就是最外面那一層',
  '  if (open > 0.0) { vec3 p = uE + d * ((uR.z - uE.y) / max(d.y, 0.05)); vec2 q = p.xz - mid(uR.z); float R = length(q) / wide(uR.z), s = atan(q.x, q.y) * 0.15915494 - uS.x * 0.5, n = textureLod(uN, vec2(s * 2.0 + 0.35 * log(R + 0.05), R * 0.6 + uS.w * 0.2), 1.0).r;',
  '    col += T * open * mix(vec3(0.97, 0.98, 1.0), vec3(0.6, 0.63, 0.66), smoothstep(0.35, 1.05, R + 0.75 * (n - 0.5))); }',
  '  if (deep > 0.0) { vec3 p = uE + d * ((uR.y - uE.y) / min(d.y, -0.05)); vec2 q = p.xz - mid(uR.y); float R = length(q) / wide(uR.y), s = atan(q.x, q.y) * 0.15915494 - uS.x, n = textureLod(uN, vec2(s * 2.0 - 0.5 * log(R + 0.05), R * 0.5 + uS.z), 1.0).a, far = -uR.y; vec2 at = p.xz * uA.z; float off = max(abs(at.x), abs(at.y)) * 2.0;',
  '    vec3 g = uA.z > 0.0 ? textureLod(uM, at + 0.5, clamp(4.2 * R * R + log2(max(far * 0.06, 0.5)), 0.0, 6.0)).rgb : vec3(0.36, 0.33, 0.24); g = mix(g, vec3(0.4, 0.33, 0.24), smoothstep(0.7, 1.0, off));',
  '    col += T * deep * mix(g, vec3(0.5, 0.41, 0.3) * (0.5 + 0.9 * n), clamp(0.6 * smoothstep(0.42, 0.75, n * (0.6 + 0.8 * textureLod(uN, p.xz * 0.05 + uS.z, 0.0).r)) + 0.8 * smoothstep(0.35, 1.0, R) + 0.004 * far, 0.0, 1.0)); } // 當地地圖從正上方看，越往外越糊、被塵土蓋住',
  '  float tb = hit(d, 0.92); vec3 b = uE + d * tb; vec2 bq = b.xz - mid(b.y); float bs = atan(bq.x, bq.y) * 0.15915494, jag = textureLod(uN, vec2(b.y * 0.041, uF.y), 0.0).a - 0.5 + 0.35 * (textureLod(uN, vec2(b.y * 0.17, uF.y + 0.4), 0.0).r - 0.5), bd = abs(fract(bs - uF.y - jag * 0.12 + 0.5) - 0.5) * 6.2831853 * wide(b.y), fork = abs(fract(bs - uF.y - jag * 0.05 - (b.y - uF.z) * 0.012 + 0.5) - 0.5) * 6.2831853 * wide(b.y);',
  '  float bolt = (exp(-bd * 9.0) * 1.6 + 0.4 * exp(-bd * 1.1) + step(b.y, uF.z) * exp(-fork * 13.0) * 0.8) * (1.0 - smoothstep(9.0, 17.0, abs(b.y - uF.z))) * uF.x;',
  '  vec3 haze = mix(vec3(0.27, 0.22, 0.165), vec3(0.8, 0.82, 0.84), smoothstep(-0.35, 0.95, d.y)); col = mix(col, haze, 1.0 - exp(-t1 * 0.014)); col += vec3(0.7, 0.72, 0.74) * pow(max(d.y, 0.0), 10.0) * 0.28 + vec3(0.7, 0.82, 1.0) * bolt; // 遠處的塵霧、上面的天光散進來、閃電',
  '  col *= 1.0 - 0.16 * dot(vP, vP); col = mix(col, vec3(0.74, 0.74, 0.73) * (0.86 + 0.14 * col), uF.w); o = vec4(max(col, 0.0) * (1.0 - uA.y), 1.0);',
  '}',
].join(NL);
export const COPY_FS = [HEAD, 'in vec2 vP; out vec4 o; uniform sampler2D uD; void main() { o = vec4(texture(uD, vP * 0.5 + 0.5).rgb, 1.0); }'].join(NL);
export const HERO_VS = [HEAD, 'uniform mat4 uMV; uniform mat4 uP; uniform vec4 uH; uniform vec4 uQ; out vec2 vT; // uH (x, 高, z, 轉角)；uQ (寬, 高, 中心往上幾格, 0)', 'void main() { vec2 q = vec2(gl_VertexID == 0 || gl_VertexID == 3 || gl_VertexID == 5 ? -1.0 : 1.0, gl_VertexID < 2 || gl_VertexID == 3 ? -1.0 : 1.0); vT = q * 0.5 + 0.5; vec4 v = uMV * vec4(uH.x, -uH.y, uH.z, 1.0); float c = cos(uH.w), s = sin(uH.w); v.xy += mat2(c, s, -s, c) * (q * uQ.xy * 0.5); gl_Position = uP * v; }'].join(NL);
export const HERO_FS = [HEAD, 'in vec2 vT; out vec4 o; uniform sampler2D uD; uniform vec4 uC; uniform vec4 uF; // uC 光的顏色＋全黑；uF 閃電色＋灰白', 'void main() { vec4 c = texture(uD, vT); if (c.a < 0.5) discard; vec3 k = c.rgb * uC.rgb + c.rgb * uF.rgb; o = vec4(mix(k, vec3(0.74), uF.w * 0.85) * (1.0 - uC.a), 1.0); }'].join(NL);
export const BITS_VS = [
  HEAD, VS_COMMON, 'uniform vec4 uO; uniform vec4 uC; uniform vec4 uG; uniform float uW; out vec2 vQ; out vec4 vC; flat out vec4 vG; // uO (塵絲幾條, 全部, 半徑, 每格幾像素)、uC (光, 塵土, 灰白, 全黑)、uG (這陣塵土走到哪, 多濃, 從哪邊, 畫面寬÷高)、uW 整片蓋住多少',
  'void main() {',
  '  int p = gl_VertexID / 6; vec2 q = corner(gl_VertexID % 6); uint s = uint(p) * 16u + 311u; float r0 = hf(s), r1 = hf(s + 1u), r2 = hf(s + 2u), r3 = hf(s + 3u); vG = vec4(0.0); if (p == 0) { if (uG.y < 0.01) { hide(); return; } vQ = q; vG = vec4(1.0, uG.xz, uG.w); vC = vec4(mix(vec3(0.44, 0.36, 0.27) * uC.x, vec3(0.74), uC.z) * (1.0 - uC.w), uG.y); gl_Position = vec4(q, 0.0, 1.0); return; }',
  '  if (p == 1) { if (uW < 0.01) { hide(); return; } vQ = q; vG = vec4(3.0, uT, 1.0, uG.w); vC = vec4(vec3(0.36, 0.29, 0.21) * uC.x * (1.0 - uC.w), uW); gl_Position = vec4(q, 0.0, 1.0); return; }',
  '  if (p < 5) { float go = uT * mix(0.5, 0.8, r0) + r1, k = fract(go), lane = hf(s + 5u + uint(floor(go)) * 7u); if (lane > 0.75) { hide(); return; } vec2 c = vec2(mix(-1.5, 1.5, k), mix(-1.5, 1.4, lane) + 0.5 * k); float a = go * 9.0, big = mix(0.16, 0.34, r2); c += mat2(cos(a), sin(a), -sin(a), cos(a)) * (q * vec2(big, big * mix(0.3, 0.6, r3))); vQ = q; vG = vec4(2.0); vC = vec4(mix((r2 < 0.5 ? vec3(0.16, 0.2, 0.09) : vec3(0.19, 0.14, 0.1)) * uC.x, vec3(0.74), uC.z) * (1.0 - uC.w), 0.62); gl_Position = uP * vec4(c, -1.35, 1.0); return; } // 貼著鏡頭飛過的碎片：失焦成一團',
  '  bool silk = float(p) < uO.x; if (float(p) >= uO.y) { hide(); return; }',
  '  float r = uO.z * (silk ? mix(0.3, 0.78, r1) : mix(0.24, 0.8, r1)), w = (silk ? 3.4 : 2.9) * (0.75 + 0.6 * r2), a = r0 * 6.2831853 + uT * w, y = mix(-7.0, 11.0, fract(r3 + uT * mix(0.07, 0.2, r2)));',
  '  vec3 c = vec3(sin(a) * r, y, cos(a) * r), t = normalize(vec3(cos(a), 0.12, -sin(a))); vec4 v = eyeSpace(c), b = eyeSpace(c + t * 0.1); vec2 d = b.xy - v.xy; float L = length(d) * 10.0; d = L > 1e-3 ? normalize(d) : vec2(1.0, 0.0); float dist = -v.z;',
  '  float len = silk ? mix(0.7, 1.9, r3) * max(L, 0.15) : mix(0.035, 0.1, r3 * r3), fat = silk ? mix(0.03, 0.13, r2) : len * mix(0.25, 0.7, r0); if (!silk) len += 0.05 * L; float px = fat * uO.w / max(dist, 0.1); fat *= max(1.0, 0.7 / px); v.xy += d * q.x * len + vec2(-d.y, d.x) * q.y * fat;',
  '  vQ = q; gl_Position = uP * v; float edge = smoothstep(-7.0, -4.0, y) * (1.0 - smoothstep(7.0, 11.0, y)) * smoothstep(1.0, 2.4, dist); if (edge < 0.01) { hide(); return; }',
  '  vec3 k = silk ? mix(vec3(0.62, 0.6, 0.57), vec3(0.45, 0.36, 0.27), uC.y * r1) : r0 < 0.45 ? vec3(0.2, 0.25, 0.1) : r0 < 0.8 ? vec3(0.2, 0.15, 0.1) : vec3(0.5, 0.42, 0.3); vC = vec4(mix(k * uC.x, vec3(0.74), uC.z) * (1.0 - uC.w), edge * (silk ? mix(0.08, 0.24, r2) : 0.95 * min(1.0, px)));',
  '  vQ.y = silk ? q.y : q.y * 0.5; }',
].join(NL);
export const BITS_FS = [HEAD, 'in vec2 vQ; in vec4 vC; flat in vec4 vG; out vec4 o; uniform sampler2D uN; void main() { if (vG.x > 0.5) { float a; if (vG.x < 1.5) { vec2 v = vec2(vQ.x * vG.w * vG.z, vQ.y), d = vec2(dot(v, vec2(0.86, 0.5)), dot(v, vec2(-0.5, 0.86))); float n = textureLod(uN, vec2(d.x * 0.09 - vG.y * 0.5, d.y * 0.3), 1.0).a * 0.65 + textureLod(uN, vec2(d.x * 0.2 - vG.y, d.y * 0.8 + 0.3), 1.0).a * 0.35, x = d.x - mix(-1.9, 1.9, vG.y); a = vC.a * 0.92 * exp(-x * x * 1.7) * smoothstep(0.2, 0.75, n + 0.12); } else if (vG.x > 2.5) { vec2 v = vec2(vQ.x * vG.w, vQ.y), d = vec2(dot(v, vec2(0.93, 0.37)), dot(v, vec2(-0.37, 0.93))); d.y += 0.22 * d.x * d.x; float T = vG.y, big = textureLod(uN, vec2(d.x * 0.13 - T * 0.55, d.y * 0.26 + T * 0.08), 1.0).r, A = textureLod(uN, vec2(d.x * 0.07 - T * 0.8, d.y * 0.6 + 0.12 * big), 0.5).a, B = textureLod(uN, vec2(d.x * 0.16 - T * 1.5, d.y * 1.7 + 0.2 * big + 0.4), 0.5).a, n = 0.5 * A + 0.3 * B + 0.2 * big; a = smoothstep(0.0, 0.55, vC.a * 1.6 - (1.0 - smoothstep(0.25, 0.75, n))); vec3 c = mix(vC.rgb * 0.5, vC.rgb * vec3(1.75, 1.72, 1.68), smoothstep(0.27, 0.78, n)); o = vec4(c * a, a); return; } else a = vC.a * (1.0 - smoothstep(0.0, 1.0, length(vQ))); o = vec4(vC.rgb * a, a); return; } float a = vC.a * (1.0 - vQ.x * vQ.x) * (1.0 - vQ.y * vQ.y); if (a < 0.005) discard; o = vec4(vC.rgb * a, a); }'].join(NL);

export function installVortex({ gl, glState = null, WebGL = null }) {
  const K = kit(gl, glState, WebGL), X = new Float32Array(ITEMS * 12), R = new Float32Array(20); let made = null, broken = null, half = null, last = { draws: 0 };
  // 準備工作拆成一步一步（五支著色器、東西的網格、俯視圖），被拉過去的那兩秒每格做一步；捲進去時還沒做完的才一次補完
  const SHADERS = { wall: [WALL_VS, WALL_FS], copy: [WALL_VS, COPY_FS], solid: [SOLID_VS, SOLID_FS], hero: [HERO_VS, HERO_FS], bits: [BITS_VS, BITS_FS] }, sent = {};
  // 五支先一次送去編，編好了才接（問「好了沒」不會等）；不等編好就要用（force）或瀏覽器不支援，才會停下來等
  const send = name => { const p = gl.createProgram(); SHADERS[name].forEach((text, i) => { const s = gl.createShader(i ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER); gl.shaderSource(s, text); gl.compileShader(s); gl.attachShader(p, s); gl.deleteShader(s); }); gl.linkProgram(p); return p; };
  const program = name => force => { const par = gl.getExtension('KHR_parallel_shader_compile'); for (const n in SHADERS) sent[n] ??= send(n); const p = sent[name]; if (par && !force && !gl.getProgramParameter(p, par.COMPLETION_STATUS_KHR)) return null; if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || name); return p; };
  const parts = { noise: () => noiseTexture(gl), none: () => gl.createVertexArray(), mesh() {
    const { data, ends } = debrisMesh('meadow'), was = gl.getParameter(gl.ARRAY_BUFFER_BINDING), vao = gl.createVertexArray(), vbo = gl.createBuffer(); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, vbo); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    [3, 3, 3, 1].forEach((n, i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 40, i * 12); }); gl.bindBuffer(gl.ARRAY_BUFFER, was); return { vao, vbo, ends };
  }, ...Object.fromEntries(Object.keys(SHADERS).map(n => [n, program(n)])) }, names = Object.keys(parts);
  function part(force) { // 做下一件；都好了回 false。還在編的下一格再問
    const name = names.find(n => !made?.[n]); if (!name || broken) return false; const s = K.save();
    try { (made ??= {})[name] = parts[name](force); } catch (e) { broken = String(e?.message ?? e); } K.restore(s); return true;
  }
  const prepare = () => { while (part(true)); return !broken; };
  // 井底看到的當地地圖：從正上方拍 SURVEY 格見方。draws＝要畫的東西，一格畫一樣（地面、模型…），最後一格做縮圖層級
  let land = null; const SURVEY = 44, PX = 512;
  function survey(at, draws, background = [0.36, 0.33, 0.24]) {
    if (land?.done) return false; const s = K.save();
    if (!land) { const tex = gl.createTexture(), fb = gl.createFramebuffer(), rb = gl.createRenderbuffer(); land = { tex, fb, rb, n: 0, size: SURVEY, at: [...at] }; gl.activeTexture(gl.TEXTURE13); gl.bindTexture(gl.TEXTURE_2D, tex); gl.texStorage2D(gl.TEXTURE_2D, 10, gl.RGBA8, PX, PX); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); gl.bindTexture(gl.TEXTURE_2D, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0); const was = gl.getParameter(gl.RENDERBUFFER_BINDING); gl.bindRenderbuffer(gl.RENDERBUFFER, rb); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, PX, PX); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb); gl.bindRenderbuffer(gl.RENDERBUFFER, was); gl.depthMask(true); gl.colorMask(true, true, true, true); gl.clearColor(...background, 1); gl.clearDepth(1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    } else if (land.n < draws.length) { const [x, z] = land.at; gl.bindFramebuffer(gl.FRAMEBUFFER, land.fb); gl.viewport(0, 0, PX, PX); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); draws[land.n++](new Float32Array([1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, -x, -z, -100, 1]), new Float32Array([2 / SURVEY, 0, 0, 0, 0, 2 / SURVEY, 0, 0, 0, 0, -0.01, 0, 0, 0, -1, 1]), new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1])); }
    else { gl.activeTexture(gl.TEXTURE13); gl.bindTexture(gl.TEXTURE_2D, land.tex); gl.generateMipmap(gl.TEXTURE_2D); gl.deleteFramebuffer(land.fb); gl.deleteRenderbuffer(land.rb); land.done = true; }
    K.restore(s); return true;
  }
  const forget = () => { if (land) { gl.deleteTexture(land.tex); if (!land.done) { gl.deleteFramebuffer(land.fb); gl.deleteRenderbuffer(land.rb); } land = null; } };
  const small = (w, h) => { if (half?.w === w && half.h === h) return half; if (half) { gl.deleteTexture(half.tex); gl.deleteFramebuffer(half.fb); } const tex = gl.createTexture(), fb = gl.createFramebuffer(); gl.activeTexture(gl.TEXTURE13); gl.bindTexture(gl.TEXTURE_2D, tex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0); return half = { tex, fb, w, h }; };
  const free = () => { if (half) { gl.deleteTexture(half.tex); gl.deleteFramebuffer(half.fb); half = null; } };
  function bits(S, o, t, count, lit) { // 塵絲、草屑、掃過鏡頭的塵土、整片蓋住
    const p = made.bits, U = n => K.at(p, n), { view, proj } = vortexCamera(S, o.width / o.height), G = vortexGust(t); gl.bindVertexArray(made.none); gl.disable(gl.CULL_FACE); gl.depthMask(false); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE); if (t < 0) gl.disable(gl.DEPTH_TEST); gl.useProgram(p); gl.uniformMatrix4fv(U('uMV'), false, view); gl.uniformMatrix4fv(U('uP'), false, proj);
    gl.uniform1f(U('uT'), S.run + Math.min(0, t)); gl.uniform4f(U('uO'), Math.round(count * 0.4), count, S.radius, proj[5] * o.height / 2); gl.uniform4f(U('uC'), lit + S.flash * 0.6, S.dirt, S.pale, S.black); gl.uniform4f(U('uG'), G?.q ?? 0, (G?.k ?? 0) * (1 - S.pale), G?.side ?? 1, o.width / o.height); gl.uniform1f(U('uW'), vortexWipe(t)); gl.uniform1i(U('uN'), 12); gl.activeTexture(gl.TEXTURE12); gl.bindTexture(gl.TEXTURE_2D, made.noise); gl.drawArrays(gl.TRIANGLES, 0, count * 6);
  }
  const body = (view, proj, hero, pos, roll, c, f) => { const p = made.hero, U = n => K.at(p, n); gl.bindVertexArray(made.none); gl.useProgram(p); gl.activeTexture(gl.TEXTURE13); gl.bindTexture(gl.TEXTURE_2D, hero.tex); gl.uniform1i(U('uD'), 13); gl.uniformMatrix4fv(U('uMV'), false, view); gl.uniformMatrix4fv(U('uP'), false, proj); gl.uniform4f(U('uH'), ...pos, roll); gl.uniform4f(U('uQ'), hero.w, hero.h, 0, 0); gl.uniform4f(U('uC'), ...c); gl.uniform4f(U('uF'), ...f); gl.drawArrays(gl.TRIANGLES, 0, 6); };
  return {
    // 還在外面被捲起來時，把整個人（含頭飾武器的那張圖）轉著畫在 pos（[x, 高度, z]，身體中心）。外面自己的角色這時不要畫
    fly({ view, proj, hero, pos, roll, light = [1, 1, 1] }) { if (!prepare()) return 0; const s = K.save(); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE); body(view, proj, hero, pos, roll, [...light, 0], [0, 0, 0, 0]); K.restore(s); return 1; },
    // 被拉過去時每格叫一次，還有事沒做完回 true。at＝漏斗腳 [x, z]；draws＝[(視角, 投影, 法線矩陣) => 畫地面, … => 畫模型]（用 Legacy 自己的 Ground.render、Models.render，畫到目前綁好的那張圖上）
    warm: (at, draws = []) => part() || (at && draws.length ? survey(at, draws) : false),
    prepare, lost() { made = half = land = broken = null; for (const n in sent) delete sent[n]; }, diagnostics: () => ({ ...last, ready: Boolean(made) && names.every(n => made[n]), error: broken }),
    dispose() { free(); forget(); if (made) { for (const n in sent) { gl.deleteProgram(sent[n]); delete sent[n]; } gl.deleteTexture(made.noise ?? null); gl.deleteVertexArray(made.none ?? null); if (made.mesh) { gl.deleteVertexArray(made.mesh.vao); gl.deleteBuffer(made.mesh.vbo); } } made = null; },
    // o：{ t（捲進來幾秒）, width, height（畫到的那塊幾像素）, fb（畫到哪，預設畫布）, x?, y?（左下角）, level, performanceMode, hero: { tex（上下正立、透明底）, w, h 幾格 }（井底的地圖用 warm() 拍好的；沒拍＝一片土色）, mobs（同 installDebris） }。整塊蓋掉（顏色與深度），外面的地圖這時不必畫。回畫了幾次；0＝沒畫（還沒好、已經演完）
    // t 在 -VORTEX.wipe～0：只畫蓋住鏡頭的塵土，疊在外面的畫面上
    frame(o) {
      const tier = funnelLevel(o?.level, o?.performanceMode), V = VORTEX_TIERS[tier]; if (V && o.t < 0 && o.t > -VORTEX.wipe) { if (!prepare()) return 0; const s = K.save(); gl.bindFramebuffer(gl.FRAMEBUFFER, o.fb ?? null); gl.viewport(o.x ?? 0, o.y ?? 0, o.width, o.height); bits(vortexShot(0), o, o.t, 2, 0.62); K.restore(s); return 1; }
      const S = V && vortexShot(o.t); if (!S) { free(); if (o?.t >= VORTEX.total) forget(); return 0; } if (!prepare()) return 0;
      const ground = land?.done ? land : null, { width: w, height: h } = o, x = o.x ?? 0, y = o.y ?? 0, C = vortexCamera(S, w / h), s = K.save(), hw = Math.max(8, Math.round(w * V.scale)), hh = Math.max(8, Math.round(h * V.scale)), H = small(hw, hh), ty = Math.tan(S.fov * Math.PI / 360), tx = ty * w / h, spin = S.run * 0.36; let p = made.wall, draws = 2; const U = n => K.at(p, n);
      gl.bindFramebuffer(gl.FRAMEBUFFER, H.fb); gl.viewport(0, 0, hw, hh); K.begin(made.none, made.noise, null); gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.useProgram(p); gl.uniform1i(U('uN'), 12); gl.uniform1i(U('uM'), 13); gl.activeTexture(gl.TEXTURE13); gl.bindTexture(gl.TEXTURE_2D, ground?.tex ?? made.noise);
      gl.uniform3f(U('uE'), ...S.eye); gl.uniform3f(U('uX'), ...S.right.map(v => v * tx)); gl.uniform3f(U('uY'), ...S.up.map(v => v * ty)); gl.uniform3f(U('uZ'), ...S.forward); gl.uniform4f(U('uR'), S.radius, S.ground, S.top, S.dirt);
      gl.uniform4f(U('uS'), fract(spin), fract(spin * 0.8), S.run * 0.075, S.run * 0.21); gl.uniform4f(U('uF'), S.flash, S.bolt[2], S.bolt[3], S.pale); gl.uniform4f(U('uG'), S.t * 0.7, S.t * 0.55 + 1, S.run * 1.7, NOISE_SIZE * 2 * ty / hh); gl.uniform4f(U('uA'), 1 / V.steps, S.black, ground ? 4.2 / ground.size : 0, 0); gl.uniform1i(U('uI'), V.steps);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.FRAMEBUFFER, o.fb ?? null); gl.viewport(x, y, w, h); gl.activeTexture(gl.TEXTURE13); gl.bindTexture(gl.TEXTURE_2D, H.tex); p = made.copy; gl.useProgram(p); gl.uniform1i(U('uD'), 13); gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.depthMask(true); gl.clearDepth(1); gl.clear(gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
      // 一起轉的東西
      const lit = mix(0.62, 1, smooth(-20, 45, keys(LOOK, S.t))), sun = [0.5, 0.5, 0.5].map(v => v * lit), sky = [0.5, 0.49, 0.48].map((v, i) => v * lit + S.flash * [0.4, 0.5, 0.7][i]), sheets = o.mobs?.tex ? o.mobs.list ?? [] : [], to = 10 + V.mid; X.fill(0); let n = 0;
      for (let id = sheets.length ? 0 : 5; id < to; id++) {
        const q = vortexItem(S, id); if (!q || !(q.show > 0.02)) continue; n++; const at = id * 12;
        if (id < 5) { const M = sheets[id === 4 ? 0 : id % sheets.length]; X.set([...q.pos, 1, q.roll, M.w, M.h, 0, q.show, 0.06], at); R.set(M.frames[Math.floor(S.t * (M.fps ?? 9) + id * 3) % M.frames.length], id * 4); }
        else { const a = hash(id, 5) * TAU, m = Math.hypot(1, 0.6), hs = Math.sin(q.turn / 2) / m; X.set([...q.pos, id < 10 ? 1.05 : mix(0.55, 1, hash(id, 7)), Math.cos(a) * hs, 0.6 * hs, Math.sin(a) * hs, Math.cos(q.turn / 2), q.show, 0.12], at); }
      }
      if (n) {
        p = made.solid; gl.bindVertexArray(made.mesh.vao); K.common(p, { view: C.view, proj: C.proj, eye: S.eye, now: S.t * 1000, light: { dir: [0.3, 0.9, 0.2], sun, sky }, fog: { rgb: [0.33, 0.31, 0.29].map((v, i) => mix(v, 0.74, S.pale) * (1 - S.black)), near: mix(5, -30, S.pale), far: mix(34, 2, S.pale) } });
        gl.activeTexture(gl.TEXTURE12); gl.bindTexture(gl.TEXTURE_2D, made.noise); gl.activeTexture(gl.TEXTURE13); gl.bindTexture(gl.TEXTURE_2D, sheets.length ? o.mobs.tex : made.noise);
        gl.uniform4fv(U('uX[0]'), X); if (sheets.length) gl.uniform4fv(U('uR[0]'), R); gl.uniform3f(U('uDust'), 0.42, 0.35, 0.27); const from = sheets.length ? 0 : made.mesh.ends[4]; gl.drawArrays(gl.TRIANGLES, from, made.mesh.ends[to - 1] - from); draws++;
      }
      gl.bindVertexArray(made.none);
      if (o.hero?.tex) { body(C.view, C.proj, o.hero, S.hero.pos, S.hero.roll, [0.92 * lit, 0.9 * lit, 0.88 * lit, S.black], [0.5 * S.flash, 0.62 * S.flash, 0.85 * S.flash, S.pale]); draws++; }
      bits(S, o, S.t, Math.max(2, V.bits), lit); draws++;
      K.restore(s); last = { draws, things: n, wall: [hw, hh, V.steps] }; return draws;
    },
  };
}
