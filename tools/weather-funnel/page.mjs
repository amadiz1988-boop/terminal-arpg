// 氣象三的獨立測試頁：簡單地面、幾個方塊當建築，不連遊戲、不下載素材。開法：node tools/weather-funnel/serve.mjs
// 網址參數：kind=tornado|spout|devil|wall、u=進度 0～1、dist=far|mid|near、cam=level|top、level=1～4、depth=0|1、ui=0 藏面板、still=1 不自動播、dpr=畫素倍率、theme=meadow|desert|town|sea|snow、mobs=0|1 有沒有怪物、debris=0 不捲東西
import { FUNNELS, depthCopy, funnelAt, funnelPhase, installFunnel, noiseTexture, turns } from '../../ops/ro-stack/dashboard/odin-gfx-funnel.mjs';
import { installDebris } from '../../ops/ro-stack/dashboard/odin-gfx-funnel-debris.mjs';
import { dustAir, dustWallAt, installDustWall } from '../../ops/ro-stack/dashboard/odin-gfx-dustwall.mjs';

const Q = new URLSearchParams(location.search), canvas = document.getElementById('c'), START = 1.8e12 - (1.8e12 % 600000);
const state = { kind: Q.get('kind') ?? 'tornado', u: Number(Q.get('u') ?? 0.4), dist: Q.get('dist') ?? 'mid', cam: Q.get('cam') ?? 'level', level: Number(Q.get('level') ?? 1), depth: Q.get('depth') !== '0', theme: Q.get('theme') ?? '', mobs: Q.get('mobs') !== '0', debris: Q.get('debris') !== '0', strength: 1, play: Q.get('still') !== '1' };
const DPR = Number(Q.get('dpr')) || Math.min(2, devicePixelRatio || 1), LENGTH = 180000; // 測試頁的一場＝3 分鐘
const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: true });
const NAMES = { tornado: '龍捲風', spout: '水龍捲', devil: '塵捲風', wall: '沙塵暴' }, WIND = [0.8, 0.6];

// ---- 矩陣（Legacy 的慣例：世界 y 往下）
const norm = v => { const n = Math.hypot(...v); return v.map(x => x / n); }, cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function lookAt(eye, at) { const f = norm(at.map((x, i) => x - eye[i])), r = norm(cross(f, [0, -1, 0])), u = cross(r, f); return new Float32Array([r[0], u[0], -f[0], 0, r[1], u[1], -f[1], 0, r[2], u[2], -f[2], 0, -dot(r, eye), -dot(u, eye), dot(f, eye), 1]); }
function perspective(fov, aspect, n = 1, f = 1000) { const k = 1 / Math.tan(fov * Math.PI / 360); return new Float32Array([k / aspect, 0, 0, 0, 0, k, 0, 0, 0, 0, -(f + n) / (f - n), -1, 0, 0, -2 * f * n / (f - n), 0]); }

// ---- 場景：天空、地面、方塊（一支著色器）
const program = (vs, fs) => { const p = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); gl.attachShader(p, x); } gl.linkProgram(p); return p; };
const AIR = `uniform vec4 uFog; uniform vec4 uAir; uniform vec3 uTone; vec3 air(vec3 c, float d) { c *= uAir.z * uTone; return mix(c, uFog.rgb * uAir.z, uFog.a * smoothstep(uAir.x, uAir.y, d)); }`;
const skyP = program(`#version 300 es
out vec2 q; void main(){ q=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.); gl_Position=vec4(q,1.,1.); }`, `#version 300 es
precision highp float; in vec2 q; out vec4 o; uniform mat4 uMV; uniform vec2 uK; uniform vec3 uL, uTop, uLow, uSunC; uniform float uDisc, uCloud, uT, uIn; uniform sampler2D uN; ${AIR}
void main(){ vec3 e=normalize(vec3(q*uK,-1.)); vec3 d=transpose(mat3(uMV))*e; d.y=-d.y; float h=max(d.y,0.);
 vec3 c=mix(uLow,uTop,pow(min(h*1.6,1.),.55)); vec2 p=d.xz/(h+.12)*.055+uT; float n=texture(uN,p).r*.6+texture(uN,p*2.7).a*.4; c=mix(c,mix(uLow*.72,uLow*1.12,n),uCloud*smoothstep(.3,.75,n+uCloud*.25)*smoothstep(0.,.12,h));
 float s=dot(d,uL); c=mix(c,uFog.rgb*uAir.z,uFog.a*smoothstep(.55,-.02,h)); c*=mix(1.,uAir.z,.6); c=mix(c,uFog.rgb*uAir.z,uIn);
 c+=uSunC*(.25*(1.-.7*uIn)*pow(max(s,0.),60.))*uDisc; c=mix(c,uSunC,uDisc*(1.-.35*uIn)*smoothstep(.99945,.99965,s)); o=vec4(c,1.); }`);
const boxP = program(`#version 300 es
layout(location=0) in vec3 a; layout(location=1) in vec3 n; layout(location=2) in vec3 c; uniform mat4 uMV,uP; out vec3 w,N,C; out float d; void main(){ w=a; N=n; C=c; vec4 v=uMV*vec4(a.x,-a.y,a.z,1.); d=-v.z; gl_Position=uP*v; }`, `#version 300 es
precision highp float; in vec3 w,N,C; in float d; out vec4 o; uniform vec3 uL,uSun,uSky,uE; uniform float uSea,uT; uniform sampler2D uN; ${AIR}
void main(){ vec3 c=C, nn=N; if (N.y>.5&&w.y<.01) { float a=texture(uN,w.xz*.021).r,b=texture(uN,w.xz*.13).a; c=C*(.72+.34*a+.22*b);
  if (uSea>.5) { vec2 g=texture(uN,w.xz*.045+vec2(uT*6.,uT*3.)).gb+texture(uN,w.xz*.017-vec2(uT*4.,0.)).gb-1.; nn=normalize(vec3(g.x*.7,1.,g.y*.7)); vec3 V=normalize(uE-w); float fr=pow(1.-max(dot(V,nn),0.),4.); c=mix(vec3(.05,.16,.2),vec3(.62,.7,.76),fr)*(.8+.5*a); } }
  else { float s=step(.5,fract(w.y*.45))*.06; c*=.94+s; }
 vec3 l=uSky+uSun*max(dot(nn,uL),0.); if (uSea>.5&&w.y<.01) l=vec3(1.); o=vec4(air(c*l,d),1.); }`);
function boxes(kind) {
  const v = [], face = (a, b, c, d, n, col) => { for (const p of [a, b, c, a, c, d]) v.push(...p, ...n, ...col); }, soil = { tornado: [0.42, 0.46, 0.27], spout: [0.2, 0.3, 0.33], devil: [0.72, 0.6, 0.42], wall: [0.7, 0.57, 0.4] }[kind];
  for (let i = -8; i < 8; i++) for (let j = -8; j < 8; j++) { const s = 60; face([i * s, 0, j * s], [i * s + s, 0, j * s], [i * s + s, 0, j * s + s], [i * s, 0, j * s + s], [0, 1, 0], soil); }
  const box = (x, z, sx, sz, h, col, y = 0) => { const X = x + sx, Z = z + sz, H = y + h; face([x, H, z], [X, H, z], [X, H, Z], [x, H, Z], [0, 1, 0], col.map(c => c * 1.05)); face([x, y, z], [X, y, z], [X, H, z], [x, H, z], [0, 0, -1], col); face([x, y, Z], [X, y, Z], [X, H, Z], [x, H, Z], [0, 0, 1], col); face([x, y, z], [x, y, Z], [x, H, Z], [x, H, z], [-1, 0, 0], col); face([X, y, z], [X, y, Z], [X, H, Z], [X, H, z], [1, 0, 0], col); };
  return { box, done: () => new Float32Array(v), v };
}
const vao = gl.createVertexArray(), vbo = gl.createBuffer(); let count = 0, built = '';
gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, vbo); for (let i = 0; i < 3; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 36, i * 12); } gl.bindVertexArray(null);
// 方塊以「事件地點＋看過去的方向」擺：特效後方、旁邊、腳邊各有幾棟，才看得出前後遮擋與交界
function build(kind, spot, away) {
  const key = kind + spot.map(x => x.toFixed(2)) + away; if (key === built) return; built = key;
  const B = boxes(kind), k = kind === 'devil' ? 0.45 : 1, side = [-away[1], away[0]], wall = kind === 'spout' ? [0.36, 0.33, 0.3] : [0.72, 0.64, 0.52], roof = [0.55, 0.34, 0.26];
  for (const [f, s, w, d, h] of [[-13, -13, 5, 5, 5.5], [10, 3.5, 4.5, 6, 7], [-24, 9, 6, 6, 6], [-30, -13, 5, 7, 8], [20, -14, 8, 6, 9], [30, 14, 7, 8, 6], [55, -26, 9, 9, 11], [62, 22, 10, 8, 8], [-52, 14, 6, 6, 7]]) {
    if (kind === 'spout' && Math.abs(f) < 20) { if (f < 0) B.box(spot[0] + (away[0] * f + side[0] * s), spot[1] + (away[1] * f + side[1] * s), 3.2, 6.5, 1.3, [0.42, 0.27, 0.18]); continue; } // 海上：船
    const x = spot[0] + (away[0] * f + side[0] * s) * k, z = spot[1] + (away[1] * f + side[1] * s) * k; B.box(x, z, w * k, d * k, h * k, wall); B.box(x - 0.3, z - 0.3, w * k + 0.6, d * k + 0.6, 0.5, roof, h * k);
  }
  for (const [f, s] of [[-14, 2.4], [-15, 3.4], [-40, -3], [-41, -4.2]]) B.box(spot[0] + (away[0] * f + side[0] * s) * k, spot[1] + (away[1] * f + side[1] * s) * k, 0.55, 0.55, 1.9, [0.25, 0.32, 0.55]); // 人（約 1.9 格高）：看比例
  const data = B.done(); gl.bindBuffer(gl.ARRAY_BUFFER, vbo); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); count = data.length / 9;
}

// ---- 畫布外的場景（要能讀深度）
let buf = null;
function target(w, h) {
  if (buf?.w === w && buf.h === h) return buf;
  if (buf) { gl.deleteTexture(buf.tex); gl.deleteTexture(buf.deep); gl.deleteFramebuffer(buf.fb); }
  const tex = gl.createTexture(), deep = gl.createTexture(), fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  for (const [t, f, a] of [[tex, gl.RGBA8, gl.COLOR_ATTACHMENT0], [deep, gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT]]) { gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, f, w, h); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); gl.framebufferTexture2D(gl.FRAMEBUFFER, a, gl.TEXTURE_2D, t, 0); }
  return buf = { w, h, tex, deep, fb };
}
const copy = depthCopy(gl, 4), funnel = installFunnel({ gl }), wall = installDustWall({ gl }), debris = installDebris({ gl });
// 自己畫的假怪（公開庫不放遊戲原圖）：兩種、各三格動作，拼成一張。遊戲裡由外面給已載入的怪物圖
const mobSheet = (() => {
  const c = document.createElement('canvas'), k = c.getContext('2d'), S = 64, list = []; c.width = S * 3; c.height = S * 2;
  [['#e2748c', '#f3a9b6'], ['#5f9a4a', '#9ac77e']].forEach(([dark, pale], j) => { const frames = []; for (let f = 0; f < 3; f++) { const w = [22, 25, 19][f], h = [20, 16, 24][f]; k.save(); k.translate(f * S + 32, j * S + 60 - h); k.fillStyle = dark; k.beginPath(); k.ellipse(0, 0, w, h, 0, 0, 7); k.fill(); k.fillStyle = pale; k.beginPath(); k.ellipse(-6, -h * 0.35, w * 0.45, h * 0.35, -0.4, 0, 7); k.fill(); k.fillStyle = '#fff'; for (const x of [-7, 8]) { k.beginPath(); k.arc(x, -2, 5, 0, 7); k.fill(); } k.fillStyle = '#222'; for (const x of [-7, 8]) { k.beginPath(); k.arc(x + f - 1, -2 + f - 1, 2.4, 0, 7); k.fill(); } k.beginPath(); k.ellipse(1, 8, 4, 3 + f, 0, 0, 7); k.fill(); k.restore(); frames.push([f / 3, j / 2, (f + 1) / 3, (j + 1) / 2]); } list.push({ w: 1.7, h: 1.7, frames, fps: 8 }); });
  const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  for (const [a, b] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, a, b); return { tex, list };
})();
const noise = noiseTexture(gl); // 測試頁自己的地面、海面、雲也用同一張雜訊表

const LOOKS = {
  tornado: { top: [0.3, 0.35, 0.4], low: [0.62, 0.64, 0.6], cloud: 0.95, dir: [-0.7, 0.42, 0.3], sun: [0.72, 0.66, 0.54], sky: [0.44, 0.48, 0.53], fog: [0.6, 0.62, 0.6], near: 40, far: 420, disc: 0 },
  spout: { top: [0.34, 0.43, 0.52], low: [0.72, 0.76, 0.77], cloud: 0.8, dir: [-0.8, 0.45, 0.1], sun: [0.75, 0.72, 0.64], sky: [0.5, 0.56, 0.62], fog: [0.68, 0.73, 0.76], near: 50, far: 460, disc: 0 },
  devil: { top: [0.24, 0.47, 0.78], low: [0.72, 0.82, 0.88], cloud: 0.12, dir: [-0.6, 0.7, 0.35], sun: [0.95, 0.88, 0.74], sky: [0.42, 0.48, 0.56], fog: [0.76, 0.8, 0.82], near: 70, far: 560, disc: 1 },
  wall: { top: [0.34, 0.5, 0.7], low: [0.8, 0.8, 0.74], cloud: 0.15, dir: [-0.1, 0.5, 0.8], sun: [0.95, 0.85, 0.68], sky: [0.46, 0.49, 0.54], fog: [0.78, 0.74, 0.66], near: 60, far: 480, disc: 1 },
};
const RANGE = { level: { big: { far: 190, mid: 92, near: 36 }, devil: { far: 62, mid: 27, near: 11 }, wall: { far: 150, mid: 78, near: 28 } }, top: { big: { far: 162, mid: 105, near: 62 }, devil: { far: 125, mid: 85, near: 62 }, wall: { far: 162, mid: 110, near: 62 } } };
// 這一刻的鏡頭：平視（離地 2.6 格、視角 46 度）或俯視（遊戲平常的鏡頭：往下 50 度、視角 15 度，距離 62 格＝平常、162＝拉到最遠）
function camera(o, now, ev, aspect) {
  const size = o.kind === 'devil' ? 'devil' : o.kind === 'wall' ? 'wall' : 'big', at = o.kind === 'wall' ? dustWallAt(ev, now) : funnelAt(ev, now), spot = at?.pos ?? ev.pos, range = RANGE[o.cam][size][o.dist] ?? RANGE[o.cam][size].mid;
  const d = o.kind === 'wall' ? (at?.dir ?? WIND) : [0.55, 0.835], away = [-d[0], -d[1]]; let eye, look, fov;
  if (o.cam === 'top') { const p = 50 * Math.PI / 180, lead = o.kind === 'wall' ? 7 : 0, c = [spot[0] + d[0] * lead, 1, spot[1] + d[1] * lead]; fov = 15; look = c; eye = [c[0] + d[0] * range * Math.cos(p), 1 + range * Math.sin(p), c[2] + d[1] * range * Math.cos(p)]; }
  else { fov = 46; eye = [spot[0] + d[0] * range, 2.6, spot[1] + d[1] * range]; const rise = { big: Math.min(17, 5 + range * 0.13), devil: 4, wall: 9 }[size]; look = [spot[0], size === 'big' && range < 50 ? 13 : rise, spot[1]]; }
  if (o.stay) { eye = [ev.pos[0], 2.6, ev.pos[1]]; look = [ev.pos[0] - WIND[0] * 60, 9, ev.pos[1] - WIND[1] * 60]; fov = 46; } // 站在原地等沙塵暴過來
  const flip = v => [v[0], -v[1], v[2]];
  return { eye, spot: o.stay ? [ev.pos[0] - WIND[0] * 34, ev.pos[1] - WIND[1] * 34] : spot, away, view: lookAt(flip(eye), flip(look)), proj: perspective(fov, aspect) };
}
const eventOf = o => ({ id: 7, kind: o.kind, pos: [6, 4], ground: 0, strength: o.strength ?? 1, start: START, end: START + LENGTH, wind: WIND });
const rough = o => { const u = Number(o.u); return START + Math.min(0.99999, Math.max(0, u)) * LENGTH; };
function paint(o, effect = true, tools = { funnel, wall, debris }) {
  const w = canvas.width, h = canvas.height, T = target(w, h), now = o.now ?? rough(o), ev = eventOf(o), L = LOOKS[o.kind], C = camera(o, now, ev, w / h), sunDir = norm(o.stay ? [-0.68, 0.3, -0.62] : L.dir); // stay：太陽在牆後面，看它變暗紅
  build(o.kind, C.spot, C.away);
  const dust = o.kind === 'wall' && effect ? dustAir(ev, now, [C.eye[0], C.eye[2]]) : null, m = dust?.amount ?? 0, mixv = (a, b, t) => a + (b - a) * t;
  const fog = { rgb: L.fog.map((c, i) => mixv(c, dust?.fog.rgb[i] ?? 0, m)), near: mixv(L.near, dust?.fog.near ?? 0, m), far: mixv(L.far, dust?.fog.far ?? 0, m) }, tone = [1, 1, 1].map((_, i) => mixv(1, dust ? dust.sun.color[i] * 0.4 + 0.65 : 1, dust?.inside ?? 0));
  const air = p => { gl.uniform4f(gl.getUniformLocation(p, 'uFog'), ...fog.rgb, 1); gl.uniform4f(gl.getUniformLocation(p, 'uAir'), fog.near, fog.far, dust?.exposure ?? 1, 0); gl.uniform3f(gl.getUniformLocation(p, 'uTone'), ...tone); };
  gl.bindFramebuffer(gl.FRAMEBUFFER, T.fb); gl.viewport(0, 0, w, h); gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, noise);
  const U = (p, n) => gl.getUniformLocation(p, n), sunC = dust ? dust.sun.color.map((c, i) => mixv(1.3 * [1, 0.95, 0.86][i], c * 1.05, Math.max(dust.inside, m * 0.6))) : [1.3, 1.24, 1.1];
  gl.useProgram(skyP); gl.bindVertexArray(vao); gl.depthMask(false); gl.disable(gl.DEPTH_TEST); gl.uniformMatrix4fv(U(skyP, 'uMV'), false, C.view); gl.uniform2f(U(skyP, 'uK'), 1 / C.proj[0], 1 / C.proj[5]); gl.uniform3f(U(skyP, 'uL'), ...sunDir); gl.uniform3f(U(skyP, 'uTop'), ...L.top); gl.uniform3f(U(skyP, 'uLow'), ...L.low);
  gl.uniform3f(U(skyP, 'uSunC'), ...sunC); gl.uniform1f(U(skyP, 'uDisc'), L.disc); gl.uniform1f(U(skyP, 'uIn'), 0.96 * (dust?.inside ?? 0)); gl.uniform1f(U(skyP, 'uCloud'), L.cloud); gl.uniform1f(U(skyP, 'uT'), turns(now, 1 / 200)); air(skyP); gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.useProgram(boxP); gl.uniformMatrix4fv(U(boxP, 'uMV'), false, C.view); gl.uniformMatrix4fv(U(boxP, 'uP'), false, C.proj); gl.uniform3f(U(boxP, 'uL'), ...sunDir); gl.uniform3f(U(boxP, 'uSun'), ...L.sun); gl.uniform3f(U(boxP, 'uSky'), ...L.sky); gl.uniform3f(U(boxP, 'uE'), ...C.eye); gl.uniform1f(U(boxP, 'uSea'), o.kind === 'spout' ? 1 : 0); gl.uniform1f(U(boxP, 'uT'), turns(now, 1 / 200)); air(boxP); gl.drawArrays(gl.TRIANGLES, 0, count);
  let draws = 0;
  if (effect) {
    const e = dust?.exposure ?? 1, f = { event: ev, now, level: o.level ?? 1, view: C.view, proj: C.proj, width: w, height: h, center: [C.spot[0], C.spot[1]], fog: { rgb: fog.rgb.map(c => c * e), near: fog.near, far: fog.far }, depth: (o.depth ?? true) ? copy.update(T.fb, w, h) : null,
      light: { dir: sunDir, sun: L.sun.map((c, i) => c * (dust ? mixv(1, dust.sun.dim, 0.7) * mixv(1, dust.sun.color[i], dust.inside) : 1)), sky: L.sky.map(c => c * e) } };
    if (o.cam !== 'top') f.center = [C.eye[0] + C.away[0] * 10, C.eye[2] + C.away[1] * 10]; // 平視：沙粒撒在鏡頭前面
    if (o.kind === 'wall') draws = tools.wall.frame(f); else if (o.debris === false || !tools.debris) draws = tools.funnel.frame(f); else { f.theme = o.theme; f.mobs = o.mobs === false ? null : mobSheet; draws = tools.debris.frame(f, () => { draws = tools.funnel.frame(f); }) + draws; }
  }
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, T.fb); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null); gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { draws, now, ev, dust, C };
}

// ---- 給測試與截圖用
const read = () => { const b = new Uint8Array(canvas.width * canvas.height * 4); gl.bindFramebuffer(gl.READ_FRAMEBUFFER, target(canvas.width, canvas.height).fb); gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, b); return b; };
const caps = () => ({ blend: gl.isEnabled(gl.BLEND), depth: gl.isEnabled(gl.DEPTH_TEST), cull: gl.isEnabled(gl.CULL_FACE), mask: gl.getParameter(gl.DEPTH_WRITEMASK), program: gl.getParameter(gl.CURRENT_PROGRAM), vao: gl.getParameter(gl.VERTEX_ARRAY_BINDING), unit: gl.getParameter(gl.ACTIVE_TEXTURE), src: gl.getParameter(gl.BLEND_SRC_RGB), dst: gl.getParameter(gl.BLEND_DST_RGB), srcA: gl.getParameter(gl.BLEND_SRC_ALPHA), dstA: gl.getParameter(gl.BLEND_DST_ALPHA) });
let counters = null;
// 數每個畫素被著色幾次（含最後被丟掉的）：同一份頂點程式，片段換成固定的 1/64、疊加
function counting(p) {
  if (counters) { counters.debris.prepare(p.theme, p.kind); return counters; }
  const own = gl.shaderSource; gl.shaderSource = (s, text) => own.call(gl, s, text.includes('out vec4 o;') ? text.replace(/void main\(\)/, 'void unused()') + '\nvoid main() { o = vec4(4.0 / 255.0); }' : text);
  counters = { funnel: installFunnel({ gl }), wall: installDustWall({ gl }), debris: installDebris({ gl }) }; counters.funnel.prepare(); counters.wall.prepare(); counters.debris.prepare(p.theme, p.kind); delete gl.shaderSource;
  return counters;
}
function probe(o) {
  const p = { level: 1, depth: 1, strength: 1, ...o, debris: Boolean(o.debris) }; if ('depth' in p) p.depth = Boolean(p.depth);
  while (gl.getError()); paint(p, false); const plain = read(), w = canvas.width, h = canvas.height;
  if (p.count) {
    const own = gl.blendFuncSeparate; gl.blendFuncSeparate = () => own.call(gl, gl.ONE, gl.ONE, gl.ZERO, gl.ONE);
    const tools = counting(p), clear = tool => ({ frame: (f, between) => { gl.colorMask(true, true, true, true); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); return tool.frame(f, between); } });
    try { paint(p, true, { funnel: p.debris === false ? clear(tools.funnel) : tools.funnel, wall: clear(tools.wall), debris: clear(tools.debris) }); } finally { delete gl.blendFuncSeparate; }
    const b = read(); let s = 0, top = 0; for (let i = 0; i < b.length; i += 4) { s += b[i]; top = Math.max(top, b[i]); } return { overdraw: s / 4 / (w * h), max: top / 4 };
  }
  // 狀態：故意設成怪的，畫完要一樣
  const tool = p.kind === 'wall' ? wall : p.debris === false ? funnel : debris, leaks = [], watch = { frame: (f, between) => { gl.enable(gl.CULL_FACE); gl.disable(gl.DEPTH_TEST); gl.blendFuncSeparate(gl.ONE, gl.ZERO, gl.ONE, gl.ONE); gl.activeTexture(gl.TEXTURE3); const a = caps(), n = tool.frame(f, between), b = caps(); for (const k of Object.keys(a)) if (a[k] !== b[k]) leaks.push(k); gl.disable(gl.CULL_FACE); return n; } };
  const r = paint(p, true, p.debris === false || p.kind === 'wall' ? { funnel: watch, wall: watch } : { funnel, wall, debris: watch }), full = read(), diff = new Float32Array(w * h); let changed = 0;
  for (let i = 0; i < diff.length; i++) { const k = i * 4; diff[i] = (Math.abs(full[k] - plain[k]) + Math.abs(full[k + 1] - plain[k + 1]) + Math.abs(full[k + 2] - plain[k + 2])) / 765; if (diff[i] > 0.02) changed++; }
  // 交界：再畫一次完全不被擋的（free）。同一處「被擋的程度」在相鄰畫素間突然變＝硬切邊；數有幾處（前面建築的輪廓兩種都有，差別只在真的插進特效裡的地方）
  const own = gl.enable; gl.enable = c => { if (c !== gl.DEPTH_TEST) own.call(gl, c); };
  try { paint({ ...p, depth: false }, true, { funnel: { frame: f => { gl.disable(gl.DEPTH_TEST); return funnel.frame(f); } }, wall: { frame: f => { gl.disable(gl.DEPTH_TEST); return wall.frame(f); } } }); } finally { delete gl.enable; }
  const open = read(), occ = new Float32Array(w * h); let cuts = 0;
  for (let i = 0; i < occ.length; i++) { const k = i * 4, a = (Math.abs(open[k] - plain[k]) + Math.abs(open[k + 1] - plain[k + 1]) + Math.abs(open[k + 2] - plain[k + 2])) / 765; occ[i] = a < 0.05 ? NaN : Math.min(1, diff[i] / a); }
  for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) { const i = y * w + x; if (Math.abs(occ[i] - occ[i + 1]) > 0.35 || Math.abs(occ[i] - occ[i + w]) > 0.35) cuts++; }
  return { draws: r.draws, changed: changed / diff.length, contact: cuts, glError: gl.getError(), stateLeaks: leaks, error: tool.diagnostics().error };
}
function fit() { const w = Math.round(canvas.clientWidth * DPR), h = Math.round(canvas.clientHeight * DPR); if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; } }

// ---- 面板
const ui = document.getElementById('ui'); if (Q.get('ui') === '0' || Q.get('still') === '1') ui.classList.add('off');
const buttons = [], row = (label, key, list) => { const r = document.createElement('div'); r.className = 'row'; r.innerHTML = `<span>${label}</span>`; for (const [v, t] of list) { const b = document.createElement('button'); b.textContent = t; b.onclick = () => { state[key] = v; show(); }; buttons.push([b, key, v]); r.append(b); } ui.append(r); return r; };
const info = document.createElement('div'); info.id = 'info'; ui.append(info);
row('種類', 'kind', Object.entries(NAMES));
row('距離', 'dist', [['far', '遠'], ['mid', '中'], ['near', '近']]).append(...row('', 'cam', [['level', '平視'], ['top', '俯視']]).querySelectorAll('button')); ui.lastChild.remove();
row('等級', 'level', [[1, '1'], [2, '2'], [3, '3'], [4, '4']]).append(...row('', 'depth', [[true, '讀深度'], [false, '不讀']]).querySelectorAll('button')); ui.lastChild.remove();
row('地面', 'theme', [['', '預設'], ['meadow', '草原'], ['desert', '沙漠'], ['town', '城鎮'], ['sea', '海面'], ['snow', '雪地']]);
row('捲入', 'debris', [[true, '有'], [false, '無']]).append(...row('', 'mobs', [[true, '有怪物'], [false, '沒有怪物']]).querySelectorAll('button')); ui.lastChild.remove();
const slide = (label, key, max = 0.999) => { const r = document.createElement('div'); r.className = 'row'; r.innerHTML = `<span>${label}</span><input type="range" min="0" max="${max}" step="0.001" aria-label="${label}">`; const i = r.querySelector('input'); i.oninput = () => { state[key] = Number(i.value); if (key === 'u') { state.play = false; show(); } }; ui.append(r); return [r, i]; };
const [bar, slider] = slide('進度', 'u'), [, power] = slide('強度', 'strength', 1); power.value = '1'; const play = document.createElement('button'); play.onclick = () => { state.play = !state.play; show(); }; bar.append(play);
function show() { for (const [b, k, v] of buttons) b.setAttribute('aria-pressed', String(state[k] === v)); play.textContent = state.play ? '暫停' : '播放'; }
show();
let last = null;
function tick(t) {
  if (state.play && last !== null) state.u = (state.u + (t - last) / LENGTH) % 1; last = t;
  fit(); const r = paint(state), d = (state.kind === 'wall' ? wall : funnel).diagnostics(); slider.value = String(state.u);
  info.textContent = `${NAMES[state.kind]}・${funnelPhase(state.u)} ${(state.u * 100).toFixed(1)}%・繪製 ${d.draws} 次・粒子 ${d.particles}・頂點 ${d.vertices}${r.dust ? `・能見度 ${Math.round(r.dust.visibility)} 格・曝光 ${r.dust.exposure.toFixed(2)}` : ''}${d.error ? `・${d.error}` : ''}`;
  requestAnimationFrame(tick);
}
fit();
window.lab = { ready: true, probe, shot: o => { fit(); return paint({ level: 1, depth: true, strength: 1, ...o }).draws; }, kinds: Object.keys(FUNNELS) };
if (Q.get('still') !== '1') requestAnimationFrame(tick);
