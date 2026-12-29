// 氣象測試頁的共用部分：方塊場景、日夜、鏡頭、深度縮圖、量測與面板。各現象的頁（例：seafog.mjs）只給場景、鏡頭與怎麼呼叫特效。不連遊戲、不下載素材。
// 網址參數：view=鏡頭、time=day|dawn|night、u=進度 0～1、level=1～4、depth=0|1、still=1 不自動播也不顯示面板、dpr=畫素倍率
import { ASH_COAT_GLSL } from '../../ops/ro-stack/dashboard/odin-gfx-ash.mjs';
import { bakeTable, puff, turns, value } from '../../ops/ro-stack/dashboard/odin-gfx-weather-kit.mjs';

const Q = new URLSearchParams(location.search), canvas = document.getElementById('c');
export const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: true });
export const START = 1.8e12 - (1.8e12 % 600000), LENGTH = 300000; // 測試頁的一場＝5 分鐘
const DPR = Number(Q.get('dpr')) || Math.min(2, devicePixelRatio || 1);
// 遊戲裡是 odin-gfx.mjs 的 trackGlState；測試頁沒有，直接問顯示卡（這裡慢沒關係）
const ask = k => gl.getParameter(k);
export const glState = {
  get program() { return ask(gl.CURRENT_PROGRAM); }, get blend() { return [gl.BLEND_SRC_RGB, gl.BLEND_DST_RGB, gl.BLEND_SRC_ALPHA, gl.BLEND_DST_ALPHA].map(ask); }, get depthMask() { return ask(gl.DEPTH_WRITEMASK); }, get vao() { return ask(gl.VERTEX_ARRAY_BINDING); }, get unit() { return ask(gl.ACTIVE_TEXTURE); },
  get on() { return Object.fromEntries([gl.BLEND, gl.DEPTH_TEST, gl.CULL_FACE].map(c => [c, gl.isEnabled(c)])); }, tex2d: { get(u) { const was = ask(gl.ACTIVE_TEXTURE); gl.activeTexture(u); const t = ask(gl.TEXTURE_BINDING_2D); gl.activeTexture(was); return t; } },
};

// ---- 矩陣（Legacy 的慣例：世界 y 往下）
export const norm = v => { const n = Math.hypot(...v); return v.map(x => x / n); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function lookAt(eye, at) { const f = norm(at.map((x, i) => x - eye[i])), r = norm(cross(f, [0, -1, 0])), u = cross(r, f); return new Float32Array([r[0], u[0], -f[0], 0, r[1], u[1], -f[1], 0, r[2], u[2], -f[2], 0, -dot(r, eye), -dot(u, eye), dot(f, eye), 1]); }
function perspective(fov, aspect, n = 1, f = 1000) { const k = 1 / Math.tan(fov * Math.PI / 360); return new Float32Array([k / aspect, 0, 0, 0, 0, k, 0, 0, 0, 0, -(f + n) / (f - n), -1, 0, 0, -2 * f * n / (f - n), 0]); }
// { eye, look }＝平視；{ top: [x, z], far, turn }＝遊戲平常的俯視（往下 50 度、視角 15 度；62 格＝平常、162＝拉到最遠）
export function cameraOf(v, aspect) {
  let { eye, look, fov = 46 } = v;
  if (v.top) { const p = 50 * Math.PI / 180, t = (v.turn ?? 0) * Math.PI / 180, h = v.high ?? 1; look = [v.top[0], h, v.top[1]]; eye = [look[0] + Math.sin(t) * v.far * Math.cos(p), h + v.far * Math.sin(p), look[2] - Math.cos(t) * v.far * Math.cos(p)]; fov = 15; }
  const down = a => [a[0], -a[1], a[2]]; return { eye, look, view: lookAt(down(eye), down(look)), proj: perspective(fov, aspect) };
}

// ---- 日夜（示意；進遊戲用遊戲自己的太陽、天空）。sunDir：東＝+x（海的方向）
export const TIMES = {
  day: { name: '白天', top: [0.3, 0.5, 0.76], low: [0.76, 0.84, 0.88], dir: [0.45, 0.72, -0.4], sun: [0.86, 0.8, 0.68], sky: [0.46, 0.52, 0.6], disc: [1.3, 1.24, 1.1], cloud: 0.3, night: 0 },
  dawn: { name: '清晨', top: [0.36, 0.47, 0.64], low: [0.95, 0.74, 0.58], dir: [0.93, 0.2, 0.24], sun: [0.94, 0.62, 0.42], sky: [0.42, 0.45, 0.55], disc: [1.35, 0.95, 0.62], cloud: 0.45, night: 0.3 },
  night: { name: '夜晚', top: [0.035, 0.055, 0.12], low: [0.1, 0.14, 0.23], dir: [-0.5, 0.62, 0.45], sun: [0.13, 0.17, 0.26], sky: [0.1, 0.13, 0.21], disc: [0.5, 0.55, 0.66], cloud: 0.35, night: 1 },
};
const program = (vs, fs) => { const p = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); gl.attachShader(p, x); } gl.linkProgram(p); return p; };
// uAir：空氣 (顏色, 幾成)、uFar：起訖；uExp 曝光；uCoat：地面與屋頂蒙上的東西 (顏色, 幾成)，火山灰用
const AIR = 'uniform vec4 uAir; uniform vec2 uFar; uniform float uExp; vec3 air(vec3 c, float d) { return mix(c * uExp, uAir.rgb, uAir.a * smoothstep(uFar.x, uFar.y, d)); }';
const skyP = program(`#version 300 es
out vec2 q; void main(){ q=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.); gl_Position=vec4(q,1.,1.); }`, `#version 300 es
precision highp float; in vec2 q; out vec4 o; uniform mat4 uMV; uniform vec2 uK; uniform vec3 uL, uTop, uLow, uSunC; uniform float uCloud, uT, uNight; uniform sampler2D uN; ${AIR}
void main(){ vec3 e=normalize(vec3(q*uK,-1.)); vec3 d=transpose(mat3(uMV))*e; d.y=-d.y; float h=max(d.y,0.); vec3 c=mix(uLow,uTop,pow(min(h*1.6,1.),.55)); vec2 p=d.xz/(h+.12)*.055+uT; float n=texture(uN,p).r*.6+texture(uN,p*2.7).a*.4;
 c=mix(c,mix(uLow*.8,uLow*1.15,n),uCloud*smoothstep(.4,.8,n+uCloud*.25)*smoothstep(0.,.12,h)); float s=dot(d,uL); vec2 G=d.xz/(d.y+.3)*70.,g=floor(G); float r=fract(sin(dot(g,vec2(12.9,78.2)))*43758.5); c+=step(.9,uNight)*step(.985,r)*fract(r*917.)*.8*smoothstep(.09,.0,length(fract(G)-.5))*smoothstep(.05,.3,h);
 c=mix(c*uExp,uAir.rgb,uAir.a*smoothstep(.75,.0,h)); c+=uSunC*uExp*.22*pow(max(s,0.),50.); c=mix(c,uSunC*mix(uExp,1.,.5),smoothstep(.99935,.9996,s)); o=vec4(c,1.); }`);
const boxP = program(`#version 300 es
layout(location=0) in vec3 a; layout(location=1) in vec3 n; layout(location=2) in vec4 c; uniform mat4 uMV,uP; out vec3 w,N; out vec4 C; out float d; void main(){ w=a; N=n; C=c; vec4 v=uMV*vec4(a.x,-a.y,a.z,1.); d=-v.z; gl_Position=uP*v; }`, `#version 300 es
precision highp float; in vec3 w,N; in vec4 C; in float d; out vec4 o; uniform vec3 uL,uSun,uSky,uE,uLow; uniform float uT,uNight; uniform vec4 uCoat; uniform sampler2D uN; ${AIR} ${ASH_COAT_GLSL}
void main(){ vec3 c=C.rgb,nn=N,l; float a=texture(uN,w.xz*.021).r,b=texture(uN,w.xz*.13+w.y*.07).a;
 if (C.a>1.5) { vec2 g=texture(uN,w.xz*.045+vec2(uT*6.,uT*3.)).gb+texture(uN,w.xz*.017-vec2(uT*4.,0.)).gb-1.; nn=normalize(vec3(g.x*.5,1.,g.y*.5)); vec3 V=normalize(uE-w); float fr=.04+.96*pow(1.-max(dot(V,nn),0.),5.); vec3 H=normalize(V+uL); c=mix(c*(uSky+uSun*.4)*1.6,uLow,min(fr,.8))+uSun*pow(max(dot(nn,H),0.),90.)*.8; o=vec4(air(c,d),1.); return; }
 if (C.a>.5) { float win=step(.35,fract(w.x*.4+w.z*.4))*step(.4,fract(w.y*.31)); c=mix(c,vec3(.2,.19,.2),win*.55*(1.-uNight)); o=vec4(air(c*(uSky+uSun*max(dot(nn,uL),0.))+vec3(1.,.62,.28)*win*uNight*.75*step(.45,fract(sin(dot(floor(w.xz*.4),vec2(3.1,7.7)))*91.)),d),1.); return; }
 c*=.76+.3*a+.2*b; c=ashCoat(c,N.y,.65*a+.35*b,uCoat); l=uSky+uSun*max(dot(nn,uL),0.); o=vec4(air(c*l,d),1.); }`);

// ---- 搭場景：box（四面牆＋頂，lit＝有窗）、roof（人字屋頂）、flat（一片）、water
export function builder() {
  const v = [], quad = (a, b, c, d, n, col, k = 0) => { for (const p of [a, b, c, a, c, d]) v.push(...p, ...n, ...col, k); };
  const box = (x, z, sx, sz, h, col, y = 0, lit = 0) => { const X = x + sx, Z = z + sz, H = y + h; quad([x, H, z], [X, H, z], [X, H, Z], [x, H, Z], [0, 1, 0], col); quad([x, y, z], [X, y, z], [X, H, z], [x, H, z], [0, 0, -1], col, lit); quad([x, y, Z], [X, y, Z], [X, H, Z], [x, H, Z], [0, 0, 1], col, lit); quad([x, y, z], [x, y, Z], [x, H, Z], [x, H, z], [-1, 0, 0], col, lit); quad([X, y, z], [X, y, Z], [X, H, Z], [X, H, z], [1, 0, 0], col, lit); };
  const roof = (x, z, sx, sz, y, h, col) => { const m = x + sx / 2, X = x + sx, Z = z + sz, k = norm([h, sx / 2, 0]); quad([x, y, z], [m, y + h, z], [m, y + h, Z], [x, y, Z], [-k[0], k[1], 0], col); quad([X, y, z], [m, y + h, z], [m, y + h, Z], [X, y, Z], [k[0], k[1], 0], col); for (const [s, n] of [[z, -1], [Z, 1]]) quad([x, y, s], [X, y, s], [m, y + h, s], [m, y + h, s], [0, 0, n], col); };
  const flat = (x, z, X, Z, y, col, k = 0, step = 40) => { for (let i = x; i < X; i += step) for (let j = z; j < Z; j += step) { const I = Math.min(X, i + step), J = Math.min(Z, j + step); quad([i, y, j], [I, y, j], [I, y, J], [i, y, J], [0, 1, 0], col, k); } };
  const cone = (x, z, r, R, y, h, col, seg = 20) => { for (let i = 0; i < seg; i++) { const a = i / seg * Math.PI * 2, b = (i + 1) / seg * Math.PI * 2, m = (a + b) / 2, p = (t, q, up) => [x + Math.cos(t) * q, up, z + Math.sin(t) * q]; quad(p(a, r, y), p(b, r, y), p(b, R, y + h), p(a, R, y + h), norm([Math.cos(m) * h, r - R, Math.sin(m) * h]), col); quad([x, y + h, z], [x, y + h, z], p(a, R, y + h), p(b, R, y + h), [0, 1, 0], col); } };
  const person = (x, z, col = [0.25, 0.32, 0.55], y = 0) => { box(x - 0.28, z - 0.28, 0.56, 0.56, 1.35, col, y); box(x - 0.24, z - 0.24, 0.48, 0.48, 0.5, [0.85, 0.66, 0.5], y + 1.38); };
  return { quad, box, roof, flat, cone, person, data: () => new Float32Array(v) };
}

const vao = gl.createVertexArray(), vbo = gl.createBuffer(); let count = 0;
gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, vbo); [3, 3, 4].forEach((n, i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 40, i * 12); }); gl.bindVertexArray(null);
export function useScene(data) { gl.bindBuffer(gl.ARRAY_BUFFER, vbo); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); count = data.length / 10; }
const noise = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, noise); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 128, 128, 0, gl.RGBA, gl.UNSIGNED_BYTE, bakeTable(128, (x, y) => 0.5 * value(x, y, 4, 3) + 0.3 * puff(x, y, 9, 5) + 0.2 * value(x, y, 21, 9), (x, y) => 0.5 * value(x, y, 7, 11) + 0.5 * value(x, y, 27, 15), 3)); gl.generateMipmap(gl.TEXTURE_2D);

// ---- 畫布外的場景（要能讀深度）＋深度縮圖（遊戲裡用 #1105 的 depthCopy(gl, 2)）
let buf = null, small = null;
function surface(w, h, colour) {
  const t = { w, h, deep: gl.createTexture(), fb: gl.createFramebuffer(), tex: colour ? gl.createTexture() : null }; gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
  for (const [x, f, a] of [[t.deep, gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT], ...(colour ? [[t.tex, gl.RGBA8, gl.COLOR_ATTACHMENT0]] : [])]) { gl.bindTexture(gl.TEXTURE_2D, x); gl.texStorage2D(gl.TEXTURE_2D, 1, f, w, h); for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST); for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE); gl.framebufferTexture2D(gl.FRAMEBUFFER, a, gl.TEXTURE_2D, x, 0); }
  return t;
}
const drop = t => { if (t) { gl.deleteTexture(t.tex); gl.deleteTexture(t.deep); gl.deleteFramebuffer(t.fb); } };
function sizes(w, h) { if (buf?.w !== w || buf.h !== h) { drop(buf); drop(small); buf = surface(w, h, true); small = surface(Math.ceil(w / 2), Math.ceil(h / 2), false); } return buf; }
function depthOf(w, h) { gl.bindFramebuffer(gl.READ_FRAMEBUFFER, buf.fb); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, small.fb); gl.blitFramebuffer(0, 0, w, h, 0, 0, small.w, small.h, gl.DEPTH_BUFFER_BIT, gl.NEAREST); gl.bindFramebuffer(gl.FRAMEBUFFER, buf.fb); return { tex: small.deep, width: w, height: h }; }

// page：{ views, frame(ctx, o)＝呼叫特效、回畫幾次, air?(o, now, 鏡頭, { start, end })＝{ exposure, sun, sky, disc, fog, near, far, coat }, make() 再做一份特效（數重疊用）, info, phase, name }
export function start(page) {
  const names = Object.keys(page.views), state = { view: Q.get('view') ?? names[0], time: Q.get('time') ?? 'day', u: Number(Q.get('u') ?? 0.45), level: Number(Q.get('level') ?? 1), depth: Q.get('depth') !== '0', strength: 1, play: Q.get('still') !== '1' };
  page.scene(builder());
  const own = page.make();
  function paint(o, effect = true, tool = own) {
    const w = canvas.width, h = canvas.height, T = sizes(w, h), now = o.now ?? START + Math.min(0.99999, Math.max(0, o.u)) * LENGTH + (o.ms ?? 0), L = TIMES[o.time ?? 'day'], C = cameraOf(page.views[o.view], w / h), A = (effect && page.air?.(o, now, C, { start: START, end: START + LENGTH })) || {}, U = (p, n) => gl.getUniformLocation(p, n), dir = norm(L.dir);
    const m = (a, b) => a.map((x, i) => x * b[i]), sun = m(L.sun, A.sun ?? [1, 1, 1]), sky = m(L.sky, A.sky ?? [1, 1, 1]), low = m(L.low, A.sky ?? [1, 1, 1]);
    const common = p => { gl.useProgram(p); gl.uniformMatrix4fv(U(p, 'uMV'), false, C.view); gl.uniform3f(U(p, 'uL'), ...dir); gl.uniform3f(U(p, 'uLow'), ...low); gl.uniform1f(U(p, 'uT'), turns(now, 1 / 200)); gl.uniform1f(U(p, 'uNight'), L.night); gl.uniform4f(U(p, 'uAir'), ...(A.fog ?? low), A.fog ? A.amount : 0.55); gl.uniform2f(U(p, 'uFar'), A.near ?? 80, A.far ?? 620); gl.uniform1f(U(p, 'uExp'), A.exposure ?? 1); };
    gl.bindFramebuffer(gl.FRAMEBUFFER, T.fb); gl.viewport(0, 0, w, h); gl.disable(gl.BLEND); gl.depthMask(true); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, noise); gl.bindVertexArray(vao);
    gl.depthMask(false); gl.disable(gl.DEPTH_TEST); common(skyP); gl.uniform2f(U(skyP, 'uK'), 1 / C.proj[0], 1 / C.proj[5]); gl.uniform3f(U(skyP, 'uTop'), ...m(L.top, A.sky ?? [1, 1, 1])); gl.uniform3f(U(skyP, 'uSunC'), ...m(L.disc, A.disc ?? [1, 1, 1])); gl.uniform1f(U(skyP, 'uCloud'), L.cloud); gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true); common(boxP); gl.uniformMatrix4fv(U(boxP, 'uP'), false, C.proj); gl.uniform3f(U(boxP, 'uSun'), ...sun); gl.uniform3f(U(boxP, 'uSky'), ...sky); gl.uniform3f(U(boxP, 'uE'), ...C.eye); gl.uniform4f(U(boxP, 'uCoat'), ...(A.coat ?? [0, 0, 0, 0])); gl.drawArrays(gl.TRIANGLES, 0, count);
    let draws = 0;
    if (effect) draws = page.frame(tool, { now, start: START, end: START + LENGTH, strength: o.strength ?? 1, level: o.level ?? 1, view: C.view, proj: C.proj, eye: C.eye, look: C.look, width: w, height: h, depth: (o.depth ?? true) ? depthOf(w, h) : null, light: { dir, sun: sun.map(c => c * (A.exposure ?? 1)), sky: sky.map(c => c * (A.exposure ?? 1)) }, night: L.night }, o);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, T.fb); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null); gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { draws, now, A };
  }
  // ---- 給測試與截圖用
  const read = () => { const b = new Uint8Array(canvas.width * canvas.height * 4); gl.bindFramebuffer(gl.READ_FRAMEBUFFER, buf.fb); gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, b); return b; };
  const caps = () => ({ blend: gl.isEnabled(gl.BLEND), depth: gl.isEnabled(gl.DEPTH_TEST), cull: gl.isEnabled(gl.CULL_FACE), mask: glState.depthMask, program: glState.program, vao: glState.vao, unit: glState.unit, func: String(glState.blend), t12: glState.tex2d.get(gl.TEXTURE0 + 12), t13: glState.tex2d.get(gl.TEXTURE0 + 13) });
  let counter = null; // 數每個畫素被著色幾次：同一份頂點程式，片段換成固定的 1/64、疊加
  function counting() {
    if (counter) return counter;
    const raw = gl.shaderSource; gl.shaderSource = (s, text) => raw.call(gl, s, text.includes('out vec4 o;') ? text.replace(/void main\(\)/, 'void unused()') + '\nvoid main() { o = vec4(4.0 / 255.0); }' : text);
    counter = page.make(); counter.prepare(); delete gl.shaderSource; return counter;
  }
  function probe(o) {
    while (gl.getError()); paint(o, false); const plain = read(), w = canvas.width, h = canvas.height;
    if (o.count) {
      const raw = gl.blendFuncSeparate, tool = counting(); gl.blendFuncSeparate = () => raw.call(gl, gl.ONE, gl.ONE, gl.ZERO, gl.ONE);
      try { paint(o, true, { ...tool, frame: f => { gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); return tool.frame(f); } }); } finally { delete gl.blendFuncSeparate; }
      const b = read(); let s = 0; for (let i = 0; i < b.length; i += 4) s += b[i]; return { overdraw: s / 4 / (w * h) };
    }
    const leaks = [], watch = { ...own, frame: f => { gl.enable(gl.CULL_FACE); gl.disable(gl.DEPTH_TEST); gl.blendFuncSeparate(gl.ONE, gl.ZERO, gl.ONE, gl.ONE); gl.activeTexture(gl.TEXTURE3); const a = caps(), n = own.frame(f), b = caps(); for (const k of Object.keys(a)) if (a[k] !== b[k]) leaks.push(k); gl.disable(gl.CULL_FACE); return n; } }; // 狀態故意設成怪的，畫完要一樣
    const { draws, A } = paint(o, true, watch), full = read(); let changed = 0, sum = 0, sq = 0; const d = [];
    for (let i = 0; i < full.length; i += 4) { const x = (Math.abs(full[i] - plain[i]) + Math.abs(full[i + 1] - plain[i + 1]) + Math.abs(full[i + 2] - plain[i + 2])) / 765, y = (full[i] + full[i + 1] + full[i + 2]) / 765; if (x > 0.02) changed++; sum += y; sq += y * y; if (o.at) d.push(x); }
    const n = w * h, at = (o.at ?? []).map(([x, y]) => { const i = (Math.floor((1 - y) * (h - 1)) * w + Math.floor(x * (w - 1))); return { diff: d[i], rgb: [...full.slice(i * 4, i * 4 + 3)], plain: [...plain.slice(i * 4, i * 4 + 3)] }; });
    return { draws, changed: changed / n, mean: sum / n, spread: Math.sqrt(Math.max(0, sq / n - (sum / n) ** 2)), glError: gl.getError(), stateLeaks: leaks, error: own.diagnostics().error, air: A, at };
  }
  function fit() { const w = Math.round(canvas.clientWidth * DPR), h = Math.round(canvas.clientHeight * DPR); if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; } }
  // ---- 面板
  const ui = document.getElementById('ui'); if (Q.get('still') === '1') ui.classList.add('off');
  const buttons = [], row = (label, key, list) => { const r = document.createElement('div'); r.className = 'row'; r.innerHTML = `<span>${label}</span>`; for (const [v, t] of list) { const b = document.createElement('button'); b.textContent = t; b.onclick = () => { state[key] = v; show(); }; buttons.push([b, key, v]); r.append(b); } ui.append(r); };
  const info = document.createElement('div'); info.id = 'info'; ui.append(info);
  row('鏡頭', 'view', names.map(n => [n, page.views[n].name])); row('時間', 'time', Object.entries(TIMES).map(([k, t]) => [k, t.name])); row('等級', 'level', [1, 2, 3, 4].map(n => [n, String(n)])); row('深度', 'depth', [[true, '讀'], [false, '不讀']]);
  const slide = (label, key) => { const r = document.createElement('div'); r.className = 'row'; r.innerHTML = `<span>${label}</span><input type="range" min="0" max="0.999" step="0.001" aria-label="${label}">`; const i = r.querySelector('input'); i.oninput = () => { state[key] = Number(i.value); if (key === 'u') { state.play = false; show(); } }; ui.append(r); return [r, i]; };
  const [bar, slider] = slide('進度', 'u'), [, power] = slide('強度', 'strength'), play = document.createElement('button'); power.value = '1'; play.onclick = () => { state.play = !state.play; show(); }; bar.append(play);
  function show() { for (const [b, k, v] of buttons) b.setAttribute('aria-pressed', String(state[k] === v)); play.textContent = state.play ? '暫停' : '播放'; }
  show();
  let last = null;
  function tick(t) {
    if (state.play && last !== null) state.u = (state.u + (t - last) / LENGTH) % 1; last = t;
    fit(); paint(state); const d = own.diagnostics(); slider.value = String(state.u);
    info.textContent = `${page.name}・${page.phase(state.u)} ${(state.u * 100).toFixed(1)}%・繪製 ${d.draws} 次・頂點 ${d.vertices}${d.error ? `・${d.error}` : ''}`;
    requestAnimationFrame(tick);
  }
  fit();
  window.lab = { ready: true, probe, shot: (o, plain) => { fit(); return paint({ level: 1, depth: true, ...o }, !plain).draws; } };
  if (Q.get('still') !== '1') requestAnimationFrame(tick);
}
