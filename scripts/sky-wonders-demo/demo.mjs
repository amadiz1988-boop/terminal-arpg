// G8L-211 天空奇觀的獨立測試頁：不需要遊戲素材。天空用真的 odin-sky.mjs 畫（照片換成這裡現算的合成雲圖），地面是現算的丘陵和樹，
// 所以地平線、雲、霧、深度遮擋都和遊戲走同一條路。開法：在倉庫根目錄 node scripts/sky-wonders-demo/serve.mjs，再開它印出的網址。
// 網址參數（截圖用，都可省略）：kind、strength、t、cover、yaw、pitch、fov、sun（太陽仰角）、leaving=1、ui=0（不顯示面板）、stop=1（時間不走）、off=1（奇觀整個關掉）
import { airFog, createSky, photoSun, setAir, setSkyLook } from '../../ops/ro-stack/dashboard/odin-sky.mjs';
import { sunVector, timeOfDay } from '../../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
import { skyLookOf } from '../../ops/ro-stack/dashboard/odin-gfx-weather.mjs';
import { createShower } from '../../ops/ro-stack/dashboard/odin-meteor-shower.mjs';
import { LOOP, WONDERS, createWonders, elevationOf, skyDirection, wonderLight } from '../../ops/ro-stack/dashboard/odin-sky-wonders.mjs';

const NAMES = { rainbow: '彩虹', aurora: '極光', meteors: '流星雨', eclipse: '日蝕', bloodmoon: '血月' };
// 每種現象預設的時刻與鏡頭。sun＝[仰角, 方位]；yaw、pitch：鏡頭朝哪裡（度）
const SCENE = {
  rainbow: { sun: [16, 262], yaw: 82, pitch: 16, fov: 62, cover: 0.45 },
  aurora: { sun: [-40, 300], yaw: 0, pitch: 24, fov: 62, cover: 0 },
  meteors: { sun: [-40, 300], yaw: 0, pitch: 27, fov: 62, cover: 0 },
  eclipse: { sun: [32, 215], yaw: 215, pitch: 26, fov: 62, cover: 0 },
  bloodmoon: { sun: [-40, 320], yaw: 140, pitch: 22, fov: 42, cover: 0 },
};
const q = new URLSearchParams(location.search), $ = id => document.getElementById(id), value = (k, d) => (q.has(k) && Number.isFinite(Number(q.get(k))) ? Number(q.get(k)) : d);
const falls = createShower(), EVENT = { id: 'demo', phases: { announce: 1e12, warn: 1e12 + 15 * 60e3, peak: 1e12 + 30 * 60e3, fade: 1e12 + 60 * 60e3, clear: 1e12 + 68 * 60e3 } };
const state = { kind: WONDERS.includes(q.get('kind')) ? q.get('kind') : 'rainbow', strength: value('strength', 1), time: value('t', 100), playing: q.get('stop') !== '1', leaving: q.get('leaving') === '1', off: q.get('off') === '1' };
const enter = kind => { const s = SCENE[kind]; Object.assign(state, { kind, sun: [value('sun', s.sun[0]), s.sun[1]], yaw: value('yaw', s.yaw), pitch: value('pitch', s.pitch), fov: value('fov', s.fov), cover: value('cover', s.cover) }); };
enter(state.kind);
if (q.get('ui') === '0') document.body.classList.add('bare');

const canvas = $('view'), gl = canvas.getContext('webgl2', { antialias: true, alpha: false, preserveDrawingBuffer: true });
if (!gl) { $('say').textContent = '這個瀏覽器沒有 WebGL2'; throw new Error('WebGL2 unavailable'); }

// ---- 合成的天空圖（取代遊戲的天空照片；正好是 odin-sky 要的格式：上半球全景，最上一列＝天頂、最下一列＝地平線）----
const hash = (x, y) => { let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1); h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d); return ((h ^ (h >>> 13)) >>> 0) / 4294967296; };
const noise = (x, y) => { const i = Math.floor(x), j = Math.floor(y); let u = x - i, v = y - j; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v); return (hash(i, j) * (1 - u) + hash(i + 1, j) * u) * (1 - v) + (hash(i, j + 1) * (1 - u) + hash(i + 1, j + 1) * u) * v; };
const fbm = (x, y) => { let s = 0, a = 0.5; for (let k = 0; k < 5; k++) { s += a * noise(x, y); x = x * 2.03 + 17.1; y = y * 2.03 + 9.7; a *= 0.5; } return s; };
const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t), step = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const PHOTOS = { // 天頂、地平線、雲的亮面與暗面、多少雲、照片裡太陽的 u 與仰角（同 odin-sky.mjs SKY_PHOTOS／SUN_UP）
  kloofendal: { top: [36, 88, 160], low: [168, 196, 216], lit: [240, 243, 246], dark: [150, 164, 182], cover: 0.46, sun: [0.595, 48.5] },
  sunflowers: { top: [74, 112, 160], low: [178, 194, 206], lit: [226, 230, 234], dark: [112, 124, 142], cover: 0.60, sun: [0.603, 43.4] },
  overcast: { top: [120, 128, 138], low: [150, 156, 162], lit: [168, 173, 180], dark: [100, 107, 118], cover: 0.95, sun: null },
  belfast: { top: [70, 84, 128], low: [236, 158, 110], lit: [246, 190, 150], dark: [110, 88, 110], cover: 0.5, sun: [0.65, 6.9] },
  qwantani: { top: [34, 52, 96], low: [116, 146, 176], lit: [120, 144, 176], dark: [52, 70, 104], cover: 0.36, sun: null, stars: true },
};
function panorama(url) {
  const P = PHOTOS[Object.keys(PHOTOS).find(k => url.includes(k)) ?? 'kloofendal'], W = 2048, H = 512, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'), out = g.createImageData(W, H), sun = P.sun ? (() => { const a = P.sun[0] * 2 * Math.PI, e = P.sun[1] * Math.PI / 180; return [Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)]; })() : null;
  for (let y = 0; y < H; y++) { const e = (1 - (y + 0.5) / H) * Math.PI / 2, up = Math.sin(e), flat = Math.cos(e); for (let x = 0; x < W; x++) {
    const a = (x + 0.5) / W * 2 * Math.PI, dx = Math.sin(a) * flat, dz = Math.cos(a) * flat, k = 1.5 / (up + 0.16);
    let rgb = mix(P.top, P.low, (1 - up) ** 3.4);
    const n = fbm(dx * k + 20, dz * k + 40), body = step(1 - P.cover, 1 - P.cover + 0.26, n + 0.14), shade = step(0.35, 0.8, fbm(dx * k + 20.25, dz * k + 40.2));
    if (P.stars) { const s = hash(x * 3 + 1, y * 7 + 5); if (s > 0.9988) rgb = rgb.map(v => v + 190 * (0.3 + 0.7 * hash(x, y)) * (1 - body)); }
    if (sun) { const near = dx * sun[0] + up * sun[1] + dz * sun[2]; const glow = Math.max(0, near) ** 220 * 1.3 + Math.max(0, near) ** 14 * 0.22; rgb = mix(rgb, [255, 246, 226], Math.min(1, glow)); }
    rgb = mix(rgb, mix(P.lit, P.dark, shade), body * 0.88 * step(0.0, 0.12, up));
    const i = (y * W + x) * 4; out.data[i] = rgb[0]; out.data[i + 1] = rgb[1]; out.data[i + 2] = rgb[2]; out.data[i + 3] = 255;
  } }
  g.putImageData(out, 0, 0); return createImageBitmap(c);
}

// ---- 地面：丘陵加樹，一個緩衝 ----
const ground = (x, z) => 26 * (fbm(x * 0.012 + 5, z * 0.012 + 9) - 0.48) * step(8, 90, Math.hypot(x, z)) + 3.5 * (fbm(x * 0.06, z * 0.06) - 0.5) + 15 * step(150, 320, Math.hypot(x, z)) * fbm(x * 0.02 + 50, z * 0.02);
function land() {
  const out = [], put = (p, n, c) => out.push(...p, ...n, ...c), S = 6, N = 66, at = (x, z) => [x, -ground(x, z), z], normal = (x, z) => { const a = ground(x + 1, z) - ground(x - 1, z), b = ground(x, z + 1) - ground(x, z - 1), n = Math.hypot(a / 2, 1, b / 2); return [-a / 2 / n, -1 / n, -b / 2 / n]; };
  const grass = (x, z) => mix([0.24, 0.33, 0.15], [0.40, 0.43, 0.21], fbm(x * 0.05 + 3, z * 0.05 + 8));
  for (let j = -N; j < N; j++) for (let i = -N; i < N; i++) for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 0], [1, 1], [0, 1]]) { const x = (i + a) * S, z = (j + b) * S; put(at(x, z), normal(x, z), grass(x, z)); }
  for (let k = 0; k < 900; k++) { const a = hash(k, 1) * 2 * Math.PI, r = 26 + 330 * Math.sqrt(hash(k, 2)), x = Math.sin(a) * r, z = Math.cos(a) * r; if (fbm(x * 0.02 + 90, z * 0.02 + 3) < 0.5) continue;
    const y = ground(x, z) - 0.4, tall = 5 + 6 * hash(k, 3), w = tall * 0.24, col = mix([0.10, 0.19, 0.11], [0.17, 0.26, 0.12], hash(k, 4));
    for (const [from, to, wide] of [[0.12, 0.62, 1], [0.38, 0.84, 0.74], [0.62, 1, 0.48]]) for (let s = 0; s < 7; s++) { const u = s / 7 * 2 * Math.PI, v = (s + 1) / 7 * 2 * Math.PI, m = (u + v) / 2;
      const p = t => [x + Math.sin(t) * w * wide, -(y + tall * from), z + Math.cos(t) * w * wide], n = [Math.sin(m) * 0.9, -0.43, Math.cos(m) * 0.9]; put(p(u), n, col); put(p(v), n, col); put([x, -(y + tall * to), z], n, col); } }
  return new Float32Array(out);
}
const make = (vs, fs) => { const p = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); gl.attachShader(p, x); } gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); return p; };
const landProgram = make(`#version 300 es
layout(location = 0) in vec3 aPos; layout(location = 1) in vec3 aNormal; layout(location = 2) in vec3 aColor; uniform mat4 uProj, uView; out vec3 vN, vC; out float vDeep;
void main() { vec4 e = uView * vec4(aPos, 1.0); vN = aNormal; vC = aColor; vDeep = -e.z; gl_Position = uProj * e; }`, `#version 300 es
precision highp float; in vec3 vN, vC; in float vDeep; out vec4 color; uniform vec3 uSunDir, uSun, uSky, uTint, uAirColor; uniform vec2 uFog;
void main() { vec3 n = normalize(vN); vec3 c = vC * (uSun * max(dot(n, uSunDir), 0.0) * 1.25 + uSky * (0.55 - 0.25 * n.y)) * uTint; color = vec4(mix(c, uAirColor, smoothstep(uFog.x, uFog.y, vDeep)), 1.0); }`);
const mesh = land(), landVao = gl.createVertexArray(); gl.bindVertexArray(landVao); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, mesh, gl.STATIC_DRAW);
for (let i = 0; i < 3; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 36, i * 12); } gl.bindVertexArray(null);
const U = name => gl.getUniformLocation(landProgram, name), at = Object.fromEntries(['uProj', 'uView', 'uSunDir', 'uSun', 'uSky', 'uTint', 'uAirColor', 'uFog'].map(n => [n, U(n)]));

// ---- 每一格 ----
const sky = createSky({ load: async url => panorama(url), small: () => true }), wonders = createWonders();
const camera = () => { // Legacy 的樣子：上方＝-y、右＝方位增加的那邊
  const a = state.yaw * Math.PI / 180, b = state.pitch * Math.PI / 180, f = [Math.sin(a) * Math.cos(b), -Math.sin(b), Math.cos(a) * Math.cos(b)], r = [Math.cos(a), 0, -Math.sin(a)], u = [f[1] * r[2] - f[2] * r[1], f[2] * r[0] - f[0] * r[2], f[0] * r[1] - f[1] * r[0]].map(x => -x);
  if (u[1] > 0) for (let i = 0; i < 3; i++) u[i] = -u[i];
  const eye = [0, -(ground(0, 0) + 4.5), 0], d = v => -(v[0] * eye[0] + v[1] * eye[1] + v[2] * eye[2]), k = f.map(x => -x), F = 1 / Math.tan(state.fov * Math.PI / 360), near = 1, far = 900;
  return { mv: new Float32Array([r[0], u[0], k[0], 0, r[1], u[1], k[1], 0, r[2], u[2], k[2], 0, d(r), d(u), d(k), 1]), proj: new Float32Array([F * canvas.height / canvas.width, 0, 0, 0, 0, F, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0]) };
};
let skyTick = 1200e3 - 7000, last = null, rough = false; // PHOTO.period 的整數倍附近：雲不飄，截圖每次一樣
export function wonderNow() { // 給 draw 與 wonderLight 的同一份輸入（接舞台時就是這幾個值）
  const [elev, az] = state.sun, day = elev > -3, seen = photoSun(), tod = timeOfDay(elev);
  const sun = day ? skyDirection(state.kind === 'eclipse' && seen.up !== null ? seen.up : elev, az + (state.kind === 'eclipse' ? seen.turn : 0)) : skyDirection(elev, az), moon = skyDirection(35, (az + 180) % 360);
  return { kind: state.kind, strength: state.off ? 0 : state.strength, time: state.time, sun, moon, night: tod.night, cover: Math.min(1, Math.max(0, state.cover)), toward: 0, leaving: state.leaving };
}
function frame() {
  const ratio = rough ? 0.1 : Math.min(3, devicePixelRatio || 1), W = Math.round(innerWidth * ratio), H = Math.round(innerHeight * ratio); if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
  const [elev, az] = state.sun, sunL = elev > -3 ? sunVector(Math.max(elev, 4), az) : sunVector(35, (az + 180) % 360), tod = timeOfDay(elev), now = wonderNow(), light = wonderLight(now), times = (a, b) => a.map((x, i) => x * b[i]);
  const look = skyLookOf({ indoor: false, sun: { elev, az }, tod, weather: { cloud: 0.42 + 0.5 * state.cover, smog: 0 } }, sunL);
  setSkyLook(look); setAir(true);
  const { mv, proj } = camera(), fog = airFog(mv, 0, 0, [0, 0, 0], 0), air = times(fog.rgb, light.air); // 低處的空氣跟著光照建議變
  gl.viewport(0, 0, W, H); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.useProgram(landProgram); gl.uniformMatrix4fv(at.uProj, false, proj); gl.uniformMatrix4fv(at.uView, false, mv); gl.uniform3f(at.uSunDir, ...sunL); gl.uniform3f(at.uSun, ...times(tod.sun, light.sun)); gl.uniform3f(at.uSky, ...times(tod.sky, light.sky)); gl.uniform3f(at.uTint, ...times(tod.tint, light.tint)); gl.uniform3f(at.uAirColor, ...air); gl.uniform2f(at.uFog, 120, 380);
  gl.bindVertexArray(landVao); gl.drawArrays(gl.TRIANGLES, 0, mesh.length / 9); gl.bindVertexArray(null);
  fog.rgb.forEach((_, i) => { fog.rgb[i] = air[i]; }); // setSkyAir 收的是同一個陣列：天空低處同色
  sky.draw(gl, mv, proj, skyTick); skyTick = q.get('stop') === '1' ? Math.min(skyTick + 16, 1200e3) : skyTick + (sky.diagnostics().incoming ? 250 : 16); // 切換現象時，天空圖快一點換好
  if (state.kind === 'meteors') { falls.step(state.off ? null : EVENT, EVENT.phases.peak + state.time * 1000, mv, proj); now.stars = falls.sky; } // 流星：一場的高峰
  const drew = wonders.draw(gl, mv, proj, now);
  return { drew, diag: wonders.diagnostics(), sky: sky.diagnostics(), sunUp: elevationOf(now.sun) };
}
function show(r) {
  $('strength').value = state.strength; $('strengthOut').textContent = `${Math.round(state.strength * 100)}%`; $('time').value = state.time; $('timeOut').textContent = `${state.time.toFixed(1)} 秒`; $('cover').value = state.cover; $('coverOut').textContent = `${Math.round(state.cover * 100)}%`;
  for (const b of $('kinds').children) b.setAttribute('aria-pressed', String(b.dataset.kind === state.kind));
  $('play').textContent = state.playing ? '暫停' : '播放'; $('leaving').setAttribute('aria-pressed', String(state.leaving)); $('leaving').hidden = !['eclipse', 'bloodmoon'].includes(state.kind);
  $('say').textContent = r.diag.failed ? '著色器編譯失敗，看主控台' : r.drew ? `正在畫，已編 ${r.diag.compiled} 支著色器` : `沒有畫（強度 0、條件不合或看不到天空），已編 ${r.diag.compiled} 支著色器`;
}
for (const kind of WONDERS) { const b = document.createElement('button'); b.type = 'button'; b.dataset.kind = kind; b.textContent = NAMES[kind]; b.onclick = () => enter(kind); $('kinds').append(b); }
for (const key of ['strength', 'time', 'cover']) $(key).oninput = e => { state[key] = Number(e.target.value); };
$('play').onclick = () => { state.playing = !state.playing; }; $('leaving').onclick = () => { state.leaving = !state.leaving; }; $('down').onclick = () => { state.pitch = state.pitch < -40 ? SCENE[state.kind].pitch : -60; };
let drag = null;
canvas.onpointerdown = e => { drag = [e.clientX, e.clientY]; canvas.setPointerCapture(e.pointerId); };
canvas.onpointermove = e => { if (!drag) return; const k = state.fov / innerHeight; state.yaw -= (e.clientX - drag[0]) * k; state.pitch = Math.max(-85, Math.min(85, state.pitch + (e.clientY - drag[1]) * k)); drag = [e.clientX, e.clientY]; };
canvas.onpointerup = canvas.onpointercancel = () => { drag = null; };
function loop(now) { if (last !== null && state.playing) state.time = (state.time + Math.min(0.1, (now - last) / 1000)) % LOOP; last = now; show(frame()); requestAnimationFrame(loop); }
// 截圖用：等天空圖換好，再停在指定的那一刻各畫一格
globalThis.demo = { state, enter, frame, wonders, async settle() { // 等的時候畫很小張，最後那一格才畫滿
  state.playing = false; rough = true;
  for (let i = 0, r = frame(); i < 400 && !(r.sky.shown && !r.sky.incoming && !r.sky.loading && skyTick >= 1200e3); i++) { if (r.sky.shown || r.sky.incoming) skyTick = Math.min(1200e3, skyTick + 1000); await new Promise(ok => setTimeout(ok, 5)); r = frame(); }
  rough = false; return frame();
} };
if (q.get('stop') !== '1') requestAnimationFrame(loop);
