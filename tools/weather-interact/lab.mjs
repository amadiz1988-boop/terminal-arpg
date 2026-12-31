// 氣象互動測試頁的共用部分：一塊方塊街景、1～24 個假人、鏡頭、面板。畫面與人全部程式畫的，不連遊戲、不下載素材。各天氣的頁（storm.mjs、drift.mjs）只給場景、鏡頭、怎麼呼叫模組。
// 網址參數：view=鏡頭、n=假人數、level=1～4、calm=1 減少動態、still=1 不自動播也不顯示面板、dpr=畫素倍率
const Q = new URLSearchParams(location.search), canvas = document.getElementById('c');
export const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, preserveDrawingBuffer: true }), DPR = Number(Q.get('dpr')) || Math.min(2, devicePixelRatio || 1);
const ask = k => gl.getParameter(k);
// 遊戲裡是 odin-gfx.mjs 的 trackGlState；測試頁直接問顯示卡
export const glState = { get program() { return ask(gl.CURRENT_PROGRAM); }, get blend() { return [gl.BLEND_SRC_RGB, gl.BLEND_DST_RGB, gl.BLEND_SRC_ALPHA, gl.BLEND_DST_ALPHA].map(ask); }, get depthMask() { return ask(gl.DEPTH_WRITEMASK); }, get unit() { return ask(gl.ACTIVE_TEXTURE); }, tex2d: { get(u) { const was = ask(gl.ACTIVE_TEXTURE); gl.activeTexture(u); const t = ask(gl.TEXTURE_BINDING_2D); gl.activeTexture(was); return t; } }, get buffer() { return ask(gl.ARRAY_BUFFER_BINDING); }, get on() { return Object.fromEntries([gl.BLEND, gl.DEPTH_TEST, gl.CULL_FACE].map(c => [c, gl.isEnabled(c)])); }, get vao() { return ask(gl.VERTEX_ARRAY_BINDING); } };
export const WebGL = { createShaderProgram(g, vs, fs) { const p = g.createProgram(); for (const [t, s] of [[g.VERTEX_SHADER, vs], [g.FRAGMENT_SHADER, fs]]) { const x = g.createShader(t); g.shaderSource(x, s); g.compileShader(x); if (!g.getShaderParameter(x, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(x)); g.attachShader(p, x); } g.linkProgram(p); if (!g.getProgramParameter(p, g.LINK_STATUS)) throw new Error(g.getProgramInfoLog(p)); return p; } };

// ---- 鏡頭（Legacy 的慣例：世界 y 往下）。{ eye, look }＝平視；{ top, far, turn }＝遊戲平常的俯視（往下 50 度、視角 15 度，62 格＝平常）
const norm = v => { const n = Math.hypot(...v); return v.map(x => x / n); }, cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export function cameraOf(v, aspect) {
  let { eye, look, fov = 46 } = v; if (v.top) { const p = 50 * Math.PI / 180, t = (v.turn ?? 0) * Math.PI / 180; look = [v.top[0], 1, v.top[1]]; eye = [look[0] + Math.sin(t) * v.far * Math.cos(p), 1 + v.far * Math.sin(p), look[2] - Math.cos(t) * v.far * Math.cos(p)]; fov = 15; }
  const E = [eye[0], -eye[1], eye[2]], f = norm([look[0] - eye[0], eye[1] - look[1], look[2] - eye[2]]), r = norm(cross(f, [0, -1, 0])), u = cross(r, f), k = 1 / Math.tan(fov * Math.PI / 360), n = 1, z = 900;
  return { eye, view: new Float32Array([r[0], u[0], -f[0], 0, r[1], u[1], -f[1], 0, r[2], u[2], -f[2], 0, -dot(r, E), -dot(u, E), dot(f, E), 1]), proj: new Float32Array([k / aspect, 0, 0, 0, 0, k, 0, 0, 0, 0, -(z + n) / (z - n), -1, 0, 0, -2 * z * n / (z - n), 0]) };
}

// ---- 場景：box（四面牆＋頂）、roof（人字屋頂）、flat（地）、tree
export function builder() {
  const v = [], quad = (a, b, c, d, n, col, k = 0) => { for (const p of [a, b, c, a, c, d]) v.push(...p, ...n, ...col, k); };
  const box = (x, z, sx, sz, h, col, y = 0, k = 0) => { const X = x + sx, Z = z + sz, H = y + h; quad([x, H, z], [X, H, z], [X, H, Z], [x, H, Z], [0, 1, 0], col); quad([x, y, z], [X, y, z], [X, H, z], [x, H, z], [0, 0, -1], col, k); quad([x, y, Z], [X, y, Z], [X, H, Z], [x, H, Z], [0, 0, 1], col, k); quad([x, y, z], [x, y, Z], [x, H, Z], [x, H, z], [-1, 0, 0], col, k); quad([X, y, z], [X, y, Z], [X, H, Z], [X, H, z], [1, 0, 0], col, k); };
  const roof = (x, z, sx, sz, y, h, col) => { const m = x + sx / 2, X = x + sx, Z = z + sz, n = norm([h, sx / 2, 0]); quad([x, y, z], [m, y + h, z], [m, y + h, Z], [x, y, Z], [-n[0], n[1], 0], col); quad([X, y, z], [m, y + h, z], [m, y + h, Z], [X, y, Z], [n[0], n[1], 0], col); quad([x, y, z], [X, y, z], [m, y + h, z], [m, y + h, z], [0, 0, -1], col); quad([x, y, Z], [X, y, Z], [m, y + h, Z], [m, y + h, Z], [0, 0, 1], col); };
  const house = (x, z, sx, sz, h, wall, top) => { box(x, z, sx, sz, h, wall, 0, 1); roof(x - 0.6, z - 0.6, sx + 1.2, sz + 1.2, h, sx * 0.42, top); };
  const flat = (x, z, X, Z, y, col, k = 2) => quad([x, y, z], [X, y, z], [X, y, Z], [x, y, Z], [0, 1, 0], col, k);
  const ball = (x, y, z, r, col) => { const N = 9, M = 6, P = (i, j) => { const a = i / N * 6.2832, b = j / M * Math.PI, w = r * (0.86 + 0.14 * Math.sin(i * 5 + j * 3 + x)); return [x + Math.cos(a) * Math.sin(b) * w, y + Math.cos(b) * w * 0.8, z + Math.sin(a) * Math.sin(b) * w]; }; for (let i = 0; i < N; i++) for (let j = 0; j < M; j++) { const a = P(i, j), b = P(i + 1, j), c = P(i + 1, j + 1), d = P(i, j + 1), m = a.map((q, k) => (q + c[k]) / 2); quad(a, b, c, d, norm([m[0] - x, m[1] - y, m[2] - z]), col, 3); } };
  const tree = (x, z, h, col) => { box(x - 0.25, z - 0.25, 0.5, 0.5, h * 0.55, [0.3, 0.22, 0.17]); for (const [a, b, c, r] of [[0, 0.72, 0, 0.34], [0.24, 0.6, 0.1, 0.25], [-0.22, 0.62, 0.14, 0.26], [0.02, 0.6, -0.24, 0.25]]) ball(x + a * h, b * h, z + c * h, r * h, col); };
  return { quad, box, roof, house, flat, tree, data: () => new Float32Array(v) };
}
const vao = gl.createVertexArray(), vbo = gl.createBuffer(); let count = 0;
export function loadScene(data) { gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, vbo); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); [3, 3, 4].forEach((n, i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 40, [0, 12, 24][i]); }); gl.bindVertexArray(null); count = data.length / 10; }
const HASH = 'float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); } float n2(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y); }';
const boxP = WebGL.createShaderProgram(gl, `#version 300 es
layout(location=0) in vec3 a; layout(location=1) in vec3 n; layout(location=2) in vec4 c; uniform mat4 uMV,uP; out vec3 w,N; out vec4 C; out float d; void main(){ w=a; N=n; C=c; vec4 v=uMV*vec4(a.x,-a.y,a.z,1.); d=-v.z; gl_Position=uP*v; }`, `#version 300 es
precision highp float; in vec3 w,N; in vec4 C; in float d; out vec4 o; uniform vec3 uL,uSun,uSky,uLow; uniform float uWet,uFar; ${HASH}
void main(){ vec3 c=C.rgb; int k=int(C.a+.5);
 if(k==1){ vec2 g=vec2(fract((w.x+w.z)*.42),fract(w.y*.36)); float win=step(.3,g.x)*step(g.x,.68)*step(.34,g.y)*step(g.y,.8); c=mix(c,vec3(.14,.15,.2),win*.75); }
 if(k==2){ vec2 p=w.xz*1.1; p.x+=.5*mod(floor(p.y),2.); vec2 f=fract(p); float edge=smoothstep(.0,.07,f.x)*smoothstep(.0,.07,f.y); c*=(.82+.3*h2(floor(p)))*mix(.72,1.,edge)*(.86+.24*n2(w.xz*.35)); c=mix(c,uLow*.55,uWet*smoothstep(.5,.72,n2(w.xz*.22))*.6); c*=1.-.28*uWet; }
 if(k==3) c*=.72+.55*n2(w.xz*3.+w.y*2.);
 vec3 l=uSky*(.75+.25*N.y)+uSun*max(dot(normalize(N),uL),0.); o=vec4(mix(c*l,uLow,smoothstep(uFar*.35,uFar,d)*.8),1.); }`);
const skyP = WebGL.createShaderProgram(gl, `#version 300 es
out vec2 q; void main(){ q=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.); gl_Position=vec4(q,1.,1.); }`, `#version 300 es
precision highp float; in vec2 q; out vec4 o; uniform mat4 uMV; uniform vec2 uK; uniform vec3 uTop,uLow; uniform float uCloud; ${HASH}
void main(){ vec3 d=transpose(mat3(uMV))*normalize(vec3(q*uK,-1.)); float h=max(-d.y,0.); vec2 p=d.xz/(h+.18); float n=.5*n2(p*1.1)+.3*n2(p*2.7+4.)+.2*n2(p*6.1); vec3 c=mix(uLow,uTop,pow(min(h*1.5,1.),.6)); o=vec4(c*mix(1.,.62+.7*n,uCloud),1.); }`);
// ---- 假人：朝鏡頭的立牌（同遊戲的紙片人），外形用算的。lie 0～1 倒下、squash 縮身
const manP = WebGL.createShaderProgram(gl, `#version 300 es
uniform mat4 uMV,uP; uniform vec4 uAt,uPose; out vec2 q; void main(){ int c=gl_VertexID%6; vec2 k=vec2(c==1||c==2||c==4?1.:-1.,c==2||c==4||c==5?1.:0.); q=k; vec4 v=uMV*vec4(uAt.x,-uAt.y,uAt.z,1.); vec3 up=(uMV*vec4(0.,-1.,0.,0.)).xyz; vec3 rt=vec3(1.,0.,0.); float a=uPose.x*1.45*uPose.z,H=1.95*(1.-.14*uPose.y)*(1.-.32*uPose.w); vec2 p=vec2(k.x*.62,k.y*H); p=vec2(p.x*cos(a)+p.y*sin(a),p.y*cos(a)-p.x*sin(a)+.25*uPose.x); v.xyz+=rt*p.x+normalize(up)*p.y*mix(1.,.8,uPose.x); gl_Position=uP*v; gl_Position.z-=.0008*gl_Position.w; }`, `#version 300 es
precision highp float; in vec2 q; out vec4 o; uniform vec3 uCol,uLit; uniform vec4 uPose; uniform float uHair;
float disc(vec2 p,vec2 c,vec2 r){ return length((p-c)/r); }
void main(){ vec2 p=vec2(q.x*.62,q.y*1.95); float s=uPose.w; vec3 c=vec3(0.); float a=0.;
 float legs=step(abs(abs(p.x)-.13),.095)*step(p.y,.55+.1*s)*step(.0,p.y); if(legs>0.){c=vec3(.25,.22,.24);a=1.;}
 float w=mix(.34,.2,smoothstep(.4,1.12,p.y)); if(abs(p.x)<w&&p.y>.42&&p.y<1.14){c=uCol*(.8+.35*smoothstep(-w,w,p.x));a=1.;}
 if(abs(abs(p.x)-(.27+.1*(1.1-p.y)))<.075&&p.y>.58&&p.y<1.08){c=uCol*.82;a=1.;}
 if(disc(p,vec2(0.,1.42),vec2(.36,.35))<1.){c=vec3(.97,.8,.68);a=1.; if(p.y>1.45-.12*abs(sin(p.x*14.+uHair))||abs(p.x)>.27){c=uHair<1.?vec3(.32,.2,.14):uHair<2.?vec3(.82,.66,.34):uHair<3.?vec3(.5,.16,.14):vec3(.2,.22,.34);} if(abs(abs(p.x)-.12)<.035&&abs(p.y-1.36)<.05)c=vec3(.15,.1,.12);}
 if(disc(p,vec2(0.,1.55),vec2(.39,.26))<1.&&p.y>1.52){c=uHair<1.?vec3(.36,.23,.16):uHair<2.?vec3(.88,.72,.4):uHair<3.?vec3(.56,.2,.17):vec3(.24,.27,.4);a=1.;}
 if(a<.5)discard; o=vec4(c*uLit,1.); }`);
const blobP = WebGL.createShaderProgram(gl, `#version 300 es
uniform mat4 uMV,uP; uniform vec4 uAt; out vec2 q; void main(){ int c=gl_VertexID%6; q=vec2(c==1||c==2||c==4?1.:-1.,c==2||c==4||c==5?1.:-1.); gl_Position=uP*uMV*vec4(uAt.x+q.x*.5,-(uAt.y+.02),uAt.z+q.y*.38,1.); gl_Position.z-=.0005*gl_Position.w; }`, `#version 300 es
precision highp float; in vec2 q; out vec4 o; void main(){ o=vec4(0.,0.,0.,.42*(1.0 - smoothstep(.3, 1.,length(q)))); }`);
const COATS = [[0.72, 0.2, 0.2], [0.24, 0.36, 0.66], [0.86, 0.84, 0.8], [0.3, 0.5, 0.34], [0.52, 0.32, 0.6], [0.8, 0.56, 0.24]], U = (p, n) => gl.getUniformLocation(p, n);

// page：{ views, light, scene(builder), spots(n)＝假人站哪, step(state, dt)＝假資料讓人動, frame(ctx)＝呼叫模組、回畫幾次, tool＝模組, name, info(state), jumps＝[[按鈕字, 做什麼]] }
export function start(page) {
  const names = Object.keys(page.views), state = { view: Q.get('view') ?? names[0], n: Number(Q.get('n') ?? 6), level: Number(Q.get('level') ?? 1), calm: Q.get('calm') === '1', play: Q.get('still') !== '1', ms: page.from, people: [] };
  const seat = () => { state.people = page.spots(state.n).map(([x, z], i) => ({ id: i + 1, x, z, y: 0, half: 0.45, top: 1.8, seed: i * 13 + 5, lie: 0, squash: 0, sit: 0 })); };
  seat(); const B = builder(); page.scene(B); loadScene(B.data());
  function paint(effect = true) {
    const w = canvas.width, h = canvas.height, L = page.light(state), C = cameraOf(page.view?.(state, page.views[state.view]) ?? page.views[state.view], w / h); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, w, h); gl.disable(gl.BLEND); gl.depthMask(true); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.bindVertexArray(vao); gl.disable(gl.DEPTH_TEST);
    gl.useProgram(skyP); gl.uniformMatrix4fv(U(skyP, 'uMV'), false, C.view); gl.uniform2f(U(skyP, 'uK'), 1 / C.proj[0], 1 / C.proj[5]); gl.uniform3f(U(skyP, 'uTop'), ...L.top); gl.uniform3f(U(skyP, 'uLow'), ...L.low); gl.uniform1f(U(skyP, 'uCloud'), L.cloud); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.enable(gl.DEPTH_TEST);
    gl.useProgram(boxP); gl.uniformMatrix4fv(U(boxP, 'uMV'), false, C.view); gl.uniformMatrix4fv(U(boxP, 'uP'), false, C.proj); gl.uniform3f(U(boxP, 'uL'), ...norm(L.dir)); gl.uniform3f(U(boxP, 'uSun'), ...L.sun); gl.uniform3f(U(boxP, 'uSky'), ...L.sky); gl.uniform3f(U(boxP, 'uLow'), ...L.low); gl.uniform1f(U(boxP, 'uWet'), L.wet ?? 0); gl.uniform1f(U(boxP, 'uFar'), page.views[state.view].top ? 400 : 170); gl.drawArrays(gl.TRIANGLES, 0, count);
    gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE); gl.depthMask(false); gl.useProgram(blobP); gl.uniformMatrix4fv(U(blobP, 'uMV'), false, C.view); gl.uniformMatrix4fv(U(blobP, 'uP'), false, C.proj); for (const p of state.people) { gl.uniform4f(U(blobP, 'uAt'), p.x, p.y, p.z, 0); gl.drawArrays(gl.TRIANGLES, 0, 6); } gl.depthMask(true); gl.disable(gl.BLEND);
    gl.useProgram(manP); gl.uniformMatrix4fv(U(manP, 'uMV'), false, C.view); gl.uniformMatrix4fv(U(manP, 'uP'), false, C.proj); gl.uniform3f(U(manP, 'uLit'), ...L.sky.map((s, i) => Math.min(1.1, s + L.sun[i] * 0.6))); for (const p of state.people) { gl.uniform4f(U(manP, 'uAt'), p.x, p.y, p.z, 0); gl.uniform4f(U(manP, 'uPose'), p.lie, p.squash, p.id % 2 ? 1 : -1, p.sit); gl.uniform3f(U(manP, 'uCol'), ...COATS[p.id % 6]); gl.uniform1f(U(manP, 'uHair'), (p.id * 7) % 4); gl.drawArrays(gl.TRIANGLES, 0, 6); }
    gl.bindVertexArray(null); state.right = [C.view[0], C.view[8]]; return effect ? page.frame({ state, view: C.view, proj: C.proj, width: w, height: h }) : 0;
  }
  const fit = () => { const w = Math.round(canvas.clientWidth * DPR), h = Math.round(canvas.clientHeight * DPR); if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; } };
  const read = () => { const b = new Uint8Array(canvas.width * canvas.height * 4); gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, b); return b; };
  const caps = () => ({ blend: gl.isEnabled(gl.BLEND), depth: gl.isEnabled(gl.DEPTH_TEST), cull: gl.isEnabled(gl.CULL_FACE), mask: glState.depthMask, program: glState.program, vao: glState.vao, func: String(glState.blend), equation: ask(gl.BLEND_EQUATION_RGB), buffer: ask(gl.ARRAY_BUFFER_BINDING), unit: ask(gl.ACTIVE_TEXTURE), tex12: glState.tex2d.get(gl.TEXTURE12) });
  const run = (to, step = 50) => { while (state.ms < to) { const dt = Math.min(step, to - state.ms); state.ms += dt; page.step(state, dt / 1000); } };
  window.lab = {
    ready: true, state, seat, run, paint: effect => { fit(); return paint(effect); },
    go(o = {}) { Object.assign(state, o); if (o.n) seat(); fit(); return state; },
    probe() { fit(); while (gl.getError()); paint(false); const plain = read(); gl.enable(gl.CULL_FACE); gl.blendFuncSeparate(gl.ONE, gl.ZERO, gl.ONE, gl.ONE); const leaks = [], real = page.frame; let draws; page.frame = c => { gl.enable(gl.CULL_FACE); const a = caps(), n = real(c), b = caps(); for (const k of Object.keys(a)) if (a[k] !== b[k]) leaks.push(k); gl.disable(gl.CULL_FACE); return n; }; try { gl.disable(gl.CULL_FACE); draws = paint(true); } finally { page.frame = real; } const full = read(), n = full.length / 4; let changed = 0, brighter = 0, darker = 0; for (let i = 0; i < full.length; i += 4) { const d = full[i] + full[i + 1] + full[i + 2] - plain[i] - plain[i + 1] - plain[i + 2]; if (Math.abs(d) > 12) changed++; if (d > 12) brighter++; else if (d < -12) darker++; } return { draws, changed: changed / n, brighter: brighter / n, darker: darker / n, leaks, glError: gl.getError() }; },
  };
  const ui = document.getElementById('ui'), buttons = []; if (Q.get('still') === '1') ui.classList.add('off');
  const row = (label, list) => { const r = document.createElement('div'); r.className = 'row'; r.innerHTML = `<span>${label}</span>`; for (const [text, press, on] of list) { const b = document.createElement('button'); b.textContent = text; b.onclick = () => { press(); show(); }; if (on) buttons.push([b, on]); r.append(b); } ui.append(r); };
  const show = () => { for (const [b, on] of buttons) b.setAttribute('aria-pressed', String(on())); };
  row('鏡頭', names.map(n => [page.views[n].name, () => { state.view = n; }, () => state.view === n])); row('人數', [1, 6, 12, 24].map(n => [String(n), () => { state.n = n; seat(); }, () => state.n === n])); row('等級', [1, 2, 3, 4].map(n => [String(n), () => { state.level = n; }, () => state.level === n])); row('動作', [['播放', () => { state.play = !state.play; }, () => state.play], ['減少動態', () => { state.calm = !state.calm; }, () => state.calm], ...page.jumps.map(([t, f]) => [t, () => f(state, run)])]);
  const info = document.createElement('div'); info.id = 'info'; ui.append(info); show(); fit(); let last = null;
  function tick(t) { const dt = last === null ? 0 : Math.min(100, t - last); last = t; if (state.play) { state.ms += dt; page.step(state, dt / 1000); } fit(); const n = paint(); info.textContent = `${page.name}・${page.info(state)}・繪製 ${n} 次`; requestAnimationFrame(tick); }
  if (Q.get('still') !== '1') requestAnimationFrame(tick);
}
