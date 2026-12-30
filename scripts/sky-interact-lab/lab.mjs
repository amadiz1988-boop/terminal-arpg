// G8L-211 天象互動的獨立測試頁：小鎮、假人、燈、樹、水窪全部現算，不需要遊戲素材。開法：在倉庫根目錄 node scripts/sky-interact-lab/serve.mjs。
// 互動模組是真的（ops/ro-stack/dashboard/odin-*-touch.mjs）；背後的天空、太陽、月亮、虹是這一頁自己畫的簡單替身，正式的在 PR #1101 的 odin-sky-wonders.mjs。
// 每種天象一個 scenes/<種類>.mjs。網址參數（截圖用）：kind、stage、people、ui=0、stop=1
import { facingUp, hashless, lampAt, mix, skyDir, unitOf } from './math.mjs';

const KINDS = { eclipse: '日蝕', meteors: '流星雨', bloodmoon: '血月', rainbow: '彩虹' }, q = new URLSearchParams(location.search), $ = id => document.getElementById(id), kind = KINDS[q.get('kind')] ? q.get('kind') : null;
const canvas = $('view'), gl = canvas.getContext('webgl2', { antialias: true, alpha: false, preserveDrawingBuffer: true, stencil: true });
for (const [k, name] of Object.entries(KINDS)) { const b = document.createElement('button'); b.type = 'button'; b.textContent = name; b.setAttribute('aria-pressed', String(k === kind)); b.onclick = () => { location.search = `?kind=${k}`; }; $('kinds').append(b); }
if (q.get('ui') === '0') document.body.classList.add('bare');
let scene = null; for (const k of kind ? [kind] : Object.keys(KINDS)) { try { scene = await import(`./scenes/${k}.mjs`); if (!kind) history.replaceState(null, '', `?kind=${k}`); break; } catch { /* 這個分支沒有這一種 */ } }
if (!gl || !scene) { $('say').textContent = gl ? '這個分支還沒有這種天象' : '這個瀏覽器沒有 WebGL2'; throw new Error('lab unavailable'); }

// 沒有平行編譯的瀏覽器，odin-gfx-touch.mjs buildLater 會等 20 秒才編（遊戲裡避開進場那一刻）；測試頁不等，假裝有、問就說好了
if (!gl.getExtension('KHR_parallel_shader_compile')) { const DONE = 0x91B1, ask = gl.getExtension.bind(gl), param = gl.getProgramParameter.bind(gl); gl.getExtension = n => (n === 'KHR_parallel_shader_compile' ? { COMPLETION_STATUS_KHR: DONE } : ask(n)); gl.getProgramParameter = (p, k) => (k === DONE ? true : param(p, k)); }
// ---- 小鎮 ----
const TREES = [[-3.6, 1.6, 3.4], [7, 8, 4], [9, -7, 3.4], [-9, -8, 3.8]], LAMPS = scene.lamps ?? [[4, 2.5, 6], [-11, 1, 6]], HOUSES = [[-15, 14, 5, 4, 5], [2, 19, 6, 4, 6], [17, 13, 4, 5, 4.5], [-18, -4, 4, 5, 5], [19, -5, 4, 6, 5.5], [-4, -19, 6, 4, 4.5], [12, -18, 5, 4, 5]], POOLS = scene.pools ?? [];
const height = (x, z) => 0.25 * Math.sin(x * 0.21) * Math.cos(z * 0.17) * Math.min(1, Math.hypot(x, z) / 10);
const mesh = []; const tri = (a, b, c, n, col) => { for (const p of [a, b, c]) mesh.push(...p, ...n, ...col); }, quad = (a, b, c, d, n, col) => { tri(a, b, c, n, col); tri(a, c, d, n, col); };
const block = (x, z, w, d, lo, hi, col, roof = null) => { const X = [x - w / 2, x + w / 2], Z = [z - d / 2, z + d / 2], p = (i, k, y) => [X[i], -y, Z[k]]; quad(p(0, 0, lo), p(1, 0, lo), p(1, 0, hi), p(0, 0, hi), [0, 0, -1], col); quad(p(0, 1, lo), p(1, 1, lo), p(1, 1, hi), p(0, 1, hi), [0, 0, 1], col); quad(p(0, 0, lo), p(0, 1, lo), p(0, 1, hi), p(0, 0, hi), [-1, 0, 0], col); quad(p(1, 0, lo), p(1, 1, lo), p(1, 1, hi), p(1, 0, hi), [1, 0, 0], col);
  if (!roof) quad(p(0, 0, hi), p(1, 0, hi), p(1, 1, hi), p(0, 1, hi), [0, -1, 0], col); else { const top = hi + 2.4, a = [x, -top, Z[0] - 0.3], b = [x, -top, Z[1] + 0.3], e = (i, k) => [X[i] + (i ? 0.4 : -0.4), -hi + 0.1, Z[k] + (k ? 0.3 : -0.3)]; quad(e(0, 0), e(0, 1), b, a, unitOf([-1, -0.9, 0]), roof); quad(e(1, 0), e(1, 1), b, a, unitOf([1, -0.9, 0]), roof); tri(p(0, 0, hi), p(1, 0, hi), a, [0, 0, -1], col); tri(p(0, 1, hi), p(1, 1, hi), b, [0, 0, 1], col); } };
for (let j = -60; j < 60; j += 2) for (let i = -60; i < 60; i += 2) { const p = (a, b) => [i + a, -height(i + a, j + b), j + b]; quad(p(0, 0), p(2, 0), p(2, 2), p(0, 2), [0, -1, 0], [-1, 0, 0]); } const floorEnd = mesh.length / 9; // 顏色負的＝地面，著色器自己鋪石板與草
for (const [x, z, w, d, h] of HOUSES) block(x, z, w, d, 0, h, [0.72, 0.64, 0.52], [0.52, 0.24, 0.19]);
for (const [x, z] of LAMPS) { block(x, z, 0.16, 0.16, 0, 2.6, [0.16, 0.16, 0.18]); block(x, z, 0.42, 0.42, 2.6, 3.1, [3, 2.2, 1.1]); }
for (const [x, z, r] of TREES) { block(x, z, 0.4, 0.4, 0, 2.6, [0.30, 0.21, 0.14]); for (let k = 0; k < 26; k++) { const a = hashless(k, x) * 6.283, u = Math.sqrt(hashless(k, z)) * r * 0.62, y = 2.5 + hashless(k, 3) * 2.2, s = 0.7 + hashless(k, 5) * 0.7, g = 0.75 + hashless(k, 9) * 0.5; block(x + Math.sin(a) * u, z + Math.cos(a) * u, s, s, y, y + s * 0.8, [0.17 * g, 0.30 * g, 0.12 * g]); } }
const make = (vs, fs) => { const p = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const x = gl.createShader(t); gl.shaderSource(x, `#version 300 es\nprecision highp float;\n${s}`); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); gl.attachShader(p, x); } gl.linkProgram(p); return Object.assign(p, { at: n => gl.getUniformLocation(p, n) }); };
const NOISE = 'float h(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);} float ns(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}\n';
const world = make('layout(location=0) in vec3 aPos;layout(location=1) in vec3 aN;layout(location=2) in vec3 aC;uniform mat4 uV,uP;uniform vec4 uFlat;out vec3 vP,vN,vC;void main(){vec3 p=aPos;if(uFlat.w>0.){p+=-uFlat.xyz*(-p.y-.03)/max(.08,-uFlat.y);p.y=-.03-.25*sin(p.x*.21)*cos(p.z*.17)*min(1.,length(p.xz)/10.);}vP=p;vN=aN;vC=aC;gl_Position=uP*uV*vec4(p,1.);}',
  `${NOISE}in vec3 vP,vN,vC;out vec4 o;uniform vec3 uSun,uDir,uSky,uAir;uniform vec4 uFlat,uLamp[2];uniform float uNight,uWet;uniform vec3 uPool[8];
void main(){if(uFlat.w>0.){float k=uFlat.w;for(int i=0;i<2;i++)k*=1.-.8*uNight*max(0.,1.-length(vP.xz-uLamp[i].xy)/uLamp[i].z);o=vec4(0,0,0,k);return;}
 vec3 c=vC;float wet=0.;if(vC.x<0.){vec2 g=vP.xz*.8+vec2(floor(mod(floor(vP.z*.8),2.))*.5,0.),f=abs(fract(g)-.5);float n=h(floor(g)),road=1.-smoothstep(11.,12.5,length(vP.xz)+3.*ns(vP.xz*.3));vec3 stone=mix(vec3(.40,.37,.33),vec3(.52,.48,.42),n)*(.88+.24*ns(vP.xz*3.))*(1.-.35*smoothstep(.42,.5,max(f.x,f.y))),grass=mix(vec3(.21,.29,.12),vec3(.33,.38,.17),ns(vP.xz*.7))*(.8+.4*ns(vP.xz*5.));c=mix(grass,stone,road);
  for(int i=0;i<8;i++)if(uPool[i].z>0.)wet=max(wet,1.-smoothstep(.72,1.,length(vP.xz-uPool[i].xy)/uPool[i].z+.3*(ns(vP.xz*1.6)-.5)));c*=1.-.35*uWet;c=mix(c,uSky*.75+vec3(.05),wet*.8);}
 vec3 L=uSun*max(dot(normalize(vN),uDir),0.)+uSky*(.75-.25*vN.y);for(int i=0;i<2;i++)L+=vec3(1.5,.95,.45)*uNight*pow(max(0.,1.-length(vP.xz-uLamp[i].xy)/uLamp[i].z),1.6);
 if(vC.x>1.)c=mix(vec3(.4),vC,uNight),L=vec3(1.);o=vec4(mix(c*L,uAir,smoothstep(28.,75.,length(vP.xz))),1.);}`);
const data = new Float32Array(mesh), vao = gl.createVertexArray(); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); for (let i = 0; i < 3; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 36, i * 12); } gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, null);
// 假人：立牌小人；影子＝同一張立牌壓到地上
const people = make('uniform mat4 uV,uP;uniform vec4 uAt[24];uniform vec4 uFlat;uniform vec3 uRight;out vec2 vA;flat out int vI;void main(){vec2 q=vec2(gl_VertexID&1,gl_VertexID>>1);vA=q*2.-1.;vI=gl_InstanceID;vec4 a=uAt[gl_InstanceID];vec3 r=uFlat.w>0.?normalize(vec3(-uFlat.z,0,uFlat.x)+vec3(1e-4,0,0)):uRight;vec3 p=vec3(a.x,-a.y-q.y*1.75,a.z)+r*(q.x-.5)*1.1;if(uFlat.w>0.){float up=q.y*1.75;p=vec3(p.x,-a.y-.04,p.z)-vec3(uFlat.x,0,uFlat.z)*up/max(.08,-uFlat.y);}gl_Position=uP*uV*vec4(p,1.);if(uFlat.w<=0.)gl_Position.z-=.0006*gl_Position.w;}',
  'in vec2 vA;flat in int vI;out vec4 o;uniform vec4 uAt[24];uniform vec4 uFlat;uniform vec3 uLight;void main(){vec2 p=vA;float d=max(length((p-vec2(0,.62))/vec2(.40,.27)),0.);float b=length((p-vec2(0,-.12))/vec2(.46+.12*p.y*-1.,.60));float l=max(abs(abs(p.x)-.17)/.13,abs(p.y+.78)/.24);float in_=min(d,min(b,l));if(in_>1.)discard;if(uFlat.w>0.){o=vec4(0,0,0,uFlat.w);return;}float t=fract(float(vI)*.381);vec3 c=d<1.?(p.y>.66+.1*p.x?mix(vec3(.30,.18,.10),vec3(.78,.62,.30),fract(t*3.)):vec3(.95,.78,.64)):l<1.?vec3(.25,.2,.2):.35+.4*cos(6.28*(t+vec3(0,.33,.67)));o=vec4(c*uLight*uAt[vI].w*(1.-.3*smoothstep(.6,1.,in_)),1.);}');
// 天空的替身：漸層＋太陽（可被遮）＋月亮（可變紅）＋虹
const dome = make('out vec2 vA;void main(){vec2 p=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);vA=p;gl_Position=vec4(p,.99999,1);}',
  `${NOISE}in vec2 vA;out vec4 o;uniform vec4 uRay;uniform mat3 uW;uniform vec3 uTop,uLow,uSunD,uMoonD;uniform vec4 uDisc,uMoon,uBow;uniform vec2 uGrey;
vec3 hue(float t){return clamp(vec3(smoothstep(.25,.75,t),1.-abs(t-.5)*2.6,1.-smoothstep(.12,.62,t)),0.,1.);}
void main(){vec3 d=normalize(uW*vec3((vA.x+uRay.z)*uRay.x,(vA.y+uRay.w)*uRay.y,-1.));float up=-d.y;vec3 c=mix(uLow,uTop,pow(clamp(up,0.,1.),.45));float cl=ns(d.xz/(max(up,0.)+.25)*2.2)*.6+ns(d.xz/(max(up,0.)+.25)*5.)*.4;
 c=mix(c,vec3(.47,.51,.57)*(.75+.5*cl),uGrey.x*smoothstep(-.2,.6,dot(d,uMoonD)));c+=(uTop+.02)*.35*smoothstep(.5,.8,cl)*uGrey.y;
 if(uDisc.w>0.){float a=acos(clamp(dot(d,uSunD),-1.,1.))/.026;vec3 r=normalize(cross(uSunD,vec3(0,-1,0))),t=cross(r,uSunD);vec2 q=vec2(dot(d,r),dot(d,t))/.026;float s=1.-smoothstep(.95,1.05,a),m=smoothstep(1.02,1.08,length(q-uDisc.xy)),th=atan(q.y,q.x),cor=uDisc.z*(exp(-(a-1.)*1.5)*.9+.20*exp(-(a-1.)*.42)*(.6+.8*ns(vec2(th*3.,2.))))*step(1.,a);c=mix(c,vec3(0),uDisc.z*(1.-smoothstep(1.,1.06,a)));c+=vec3(1.,.96,.86)*(s*m*1.4+(1.-uDisc.z)*uDisc.w*(.5*exp(-a*.35)+.18*exp(-a*.08)))+vec3(.92,.95,1.)*cor;}
 if(uMoon.w>0.){float a=acos(clamp(dot(d,uMoonD),-1.,1.))/.031;float s=1.-smoothstep(.96,1.04,a);vec3 r=normalize(cross(uMoonD,vec3(0,-1,0))),t=cross(r,uMoonD);vec2 q=vec2(dot(d,r),dot(d,t))/.031;float cr=.72+.4*ns(q*1.7+4.)*ns(q*4.+9.)*2.;c=mix(c,mix(vec3(.92,.94,1.),vec3(.52,.13,.06),uMoon.x)*cr,s);c+=mix(vec3(.3,.34,.45),vec3(.16,.04,.02),uMoon.x)*exp(-max(0.,a-1.)*.55)*(1.-s);}
 if(uBow.x>0.&&up>0.){float a=degrees(acos(clamp(dot(d,-uSunD),-1.,1.)));vec3 r=normalize(cross(-uSunD,vec3(0,-1,0)));float side=dot(normalize(d+uSunD*dot(d,-uSunD)),r)*uBow.w*.5+.5,on=smoothstep(uBow.z-.12,uBow.z+.02,side+.02)*mix(1.25,.6,smoothstep(0.,.4,up));float p=(a-40.4)/2.3,s2=(53.4-a)/3.4;c+=hue(p)*step(0.,p)*step(p,1.)*smoothstep(0.,.2,p)*(1.-smoothstep(.8,1.,p))*.30*uBow.x*on;c+=hue(s2)*step(0.,s2)*step(s2,1.)*smoothstep(0.,.2,s2)*(1.-smoothstep(.8,1.,s2))*.13*uBow.y*on;c*=1.-.10*uBow.y*smoothstep(42.,43.,a)*(1.-smoothstep(49.5,50.5,a));c+=.05*uBow.x*(1.-smoothstep(34.,41.,a));}
 o=vec4(c,1);}`);
const blank = gl.createVertexArray();

// ---- 狀態 ----
const BASE = 1.8e12, MIN = 60e3, event = { id: 'lab-1', kind: scene.kind, strength: 1, toward: scene.toward ?? 0, phases: { warn: BASE, peak: BASE + 15 * MIN, fade: BASE + 27 * MIN, clear: BASE + 35 * MIN } };
const glState = { get on() { return { [gl.BLEND]: gl.isEnabled(gl.BLEND), [gl.DEPTH_TEST]: gl.isEnabled(gl.DEPTH_TEST), [gl.CULL_FACE]: gl.isEnabled(gl.CULL_FACE) }; }, get buffer() { return gl.getParameter(gl.ARRAY_BUFFER_BINDING); }, get blend() { return [gl.getParameter(gl.BLEND_SRC_RGB), gl.getParameter(gl.BLEND_DST_RGB), gl.getParameter(gl.BLEND_SRC_ALPHA), gl.getParameter(gl.BLEND_DST_ALPHA)]; }, get program() { return gl.getParameter(gl.CURRENT_PROGRAM); }, get depthMask() { return gl.getParameter(gl.DEPTH_WRITEMASK); } };
const touch = scene.install({ gl, glState, WebGL: { createShaderProgram: (_, v, f) => make(v.replace(/^#version.*\n.*\n/, ''), f.replace(/^#version.*\n.*\n/, '')) }, height });
const state = { ms: BASE, playing: q.get('stop') !== '1', count: Math.min(24, Math.max(1, Number(q.get('people')) || 12)), yaw: 0, pitch: -50, zoom: 17, hero: { x: 0, z: 0 }, walk: false, reduced: false, speed: 1, level: 1, out: null, tags: new Map() };
const spots = Array.from({ length: 24 }, (_, i) => { if (i === 0) return [0, 0]; const a = i * 2.4 + 0.6, r = 1.7 + 1.55 * Math.sqrt(i); return [Math.sin(a) * r, Math.cos(a) * r]; });
const crowd = () => spots.slice(0, state.count).map(([x, z], i) => { const w = state.walk && i > 0 && i % 3 === 0 ? (state.ms / 1000) * 0.5 + i : 0, X = i ? x + Math.sin(w) * (w ? 1.6 : 0) : state.hero.x, Z = i ? z + Math.cos(w) * (w ? 1.6 : 0) : state.hero.z; return { id: 100 + i, x: X, z: Z }; });
function camera() { // 往上＝-y。俯視繞著主角；抬頭時人在畫面下緣
  const a = state.yaw * Math.PI / 180, b = state.pitch * Math.PI / 180, f = skyDir(state.pitch, state.yaw), r = [Math.cos(a), 0, -Math.sin(a)], u = [Math.sin(a) * Math.sin(b), -Math.cos(b) * -1, Math.cos(a) * Math.sin(b)].map((v, i) => (i === 1 ? -Math.cos(b) : -v)), look = state.pitch > -20, back = look ? 9 : state.zoom, lift = look ? 1.4 : 0.8;
  const eye = look ? [state.hero.x - Math.sin(a) * back, -(height(state.hero.x, state.hero.z) + lift), state.hero.z - Math.cos(a) * back] : [0, 1, 2].map(i => [state.hero.x, -lift, state.hero.z][i] - f[i] * back), k = f.map(v => -v), d = v => -(v[0] * eye[0] + v[1] * eye[1] + v[2] * eye[2]), F = 1 / Math.tan((look ? 62 : 46) * Math.PI / 360), n = 0.5, far = 400;
  return { eye, right: r, view: new Float32Array([r[0], u[0], k[0], 0, r[1], u[1], k[1], 0, r[2], u[2], k[2], 0, d(r), d(u), d(k), 1]), proj: new Float32Array([F * canvas.height / canvas.width, 0, 0, 0, 0, F, 0, 0, 0, 0, (far + n) / (n - far), -1, 0, 0, 2 * far * n / (n - far), 0]) };
}
const hopAt = ms => { const t = ms / 1000 * 1.6 % 4, u = t < 2 ? t - 1 : 3 - t; return { x: 0.6 + u * 0.9, z: 2.2 + u * 0.5 }; }; // 在水窪裡來回踩
function advance(cam = camera(), folk = crowd()) { // 互動模組走一步
  const out = touch.step({ ms: state.ms, event, hero: { ...state.hero }, people: folk, view: cam.view, proj: cam.proj, sun: scene.look(event, state.ms).sunDir, moon: scene.look(event, state.ms).moonDir, trees: TREES, pools: POOLS, lamps: LAMPS, lamp: lampAt(LAMPS, state.hero.x, state.hero.z), height, level: state.level, reduced: state.reduced });
  for (const r of out?.reacts ?? []) state.tags.set(r.id, { kind: r.kind, until: state.ms + 2600 * state.speed });
  return out;
}
export function frame() {
  const ratio = Math.min(3, devicePixelRatio || 1), W = Math.round(innerWidth * ratio), H = Math.round(innerHeight * ratio); if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
  if (state.walk) { const t = state.ms / 1000 / state.speed * 0.55; state.hero = { x: Math.sin(t) * 4, z: Math.cos(t) * 4 - 4 }; }
  if (state.hop) state.hero = hopAt(state.ms);
  const cam = camera(), folk = crowd(), base = scene.look(event, state.ms), out = advance(cam, folk), look = scene.look(event, state.ms, out);
  gl.viewport(0, 0, W, H); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
  const v = cam.view, p = cam.proj;
  if (facingUp(v, p) > -0.1) { gl.bindVertexArray(blank); gl.useProgram(dome); const D = look.disc ?? [0, 0, 0, 0], M = look.moon ?? [0, 0, 0, 0], B = look.bow ?? [0, 0, 0, 1]; gl.uniform4f(dome.at('uRay'), 1 / p[0], 1 / p[5], p[8], p[9]); gl.uniformMatrix3fv(dome.at('uW'), false, [v[0], v[4], v[8], v[1], v[5], v[9], v[2], v[6], v[10]]); gl.uniform3f(dome.at('uTop'), ...look.top); gl.uniform3f(dome.at('uLow'), ...look.low); gl.uniform3f(dome.at('uSunD'), ...base.sunDir); gl.uniform3f(dome.at('uMoonD'), ...(look.moonDir ?? base.sunDir.map(x => -x))); gl.uniform4f(dome.at('uDisc'), ...D); gl.uniform4f(dome.at('uMoon'), ...M); gl.uniform4f(dome.at('uBow'), ...B); gl.uniform2f(dome.at('uGrey'), look.grey ?? 0, look.cloud ?? 0); gl.depthMask(false); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.depthMask(true); }
  const lamps = [0, 1].flatMap(i => [...(LAMPS[i] ?? [999, 999, 1]), 0]), pools = Array.from({ length: 8 }, (_, i) => POOLS[i]?.slice(0, 3) ?? [0, 0, 0]).flat(), dir = unitOf(look.lightDir), sets = w => { gl.uniformMatrix4fv(w.at('uV'), false, v); gl.uniformMatrix4fv(w.at('uP'), false, p); };
  gl.useProgram(world); sets(world); gl.uniform3f(world.at('uSun'), ...look.sun); gl.uniform3f(world.at('uDir'), ...dir); gl.uniform3f(world.at('uSky'), ...look.sky); gl.uniform3f(world.at('uAir'), ...look.low); gl.uniform4fv(world.at('uLamp'), lamps); gl.uniform1f(world.at('uNight'), look.night); gl.uniform1f(world.at('uWet'), look.wet ?? 0); gl.uniform3fv(world.at('uPool'), pools); gl.uniform4f(world.at('uFlat'), 0, 0, 0, 0);
  gl.bindVertexArray(vao); gl.drawArrays(gl.TRIANGLES, 0, floorEnd);
  const shadow = 0.55 * look.shadow, bodies = new Float32Array(96); folk.forEach((f, i) => bodies.set([f.x, height(f.x, f.z), f.z, look.body?.(f, out, lampAt(LAMPS, f.x, f.z)) ?? 1], i * 4));
  const drawPeople = flat => { gl.useProgram(people); sets(people); gl.uniform4fv(people.at('uAt'), bodies); gl.uniform4f(people.at('uFlat'), ...dir, flat); gl.uniform3f(people.at('uRight'), ...cam.right); gl.uniform3f(people.at('uLight'), ...look.sun.map((s, i) => Math.min(1.25, s * 0.6 + look.sky[i] * 0.7))); gl.bindVertexArray(blank); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, folk.length); };
  if (shadow > 0.01) { // 影子：把房子、樹、人沿光的方向壓到地上；同一點只暗一次
    gl.enable(gl.STENCIL_TEST); gl.stencilFunc(gl.EQUAL, 0, 255); gl.stencilOp(gl.KEEP, gl.KEEP, gl.INCR); gl.depthMask(false); gl.useProgram(world); gl.uniform4f(world.at('uFlat'), ...dir, shadow); gl.bindVertexArray(vao); gl.drawArrays(gl.TRIANGLES, floorEnd, data.length / 9 - floorEnd); drawPeople(shadow); gl.depthMask(true); gl.disable(gl.STENCIL_TEST);
  }
  touch.ground?.(out, v, p); // 影子是地面自己的，所以在它之後
  gl.useProgram(world); gl.uniform4f(world.at('uFlat'), 0, 0, 0, 0); gl.bindVertexArray(vao); gl.drawArrays(gl.TRIANGLES, floorEnd, data.length / 9 - floorEnd);
  drawPeople(0); gl.bindVertexArray(null);
  touch.sky?.(out, v, p); touch.screen?.(out, W / H); state.out = out;
  $('tags').replaceChildren(...folk.flatMap(f => { const t = state.tags.get(f.id); if (!t || t.until < state.ms) return []; const X = [f.x, -height(f.x, f.z) - 2, f.z, 1], e = [0, 1, 2, 3].map(r => v[r] * X[0] + v[4 + r] * X[1] + v[8 + r] * X[2] + v[12 + r]); if (e[2] > -0.5) return []; const s = document.createElement('span'); s.textContent = t.kind === 'cheer' ? '🙌' : '❗'; s.style.left = `${(p[0] * e[0] / -e[2] * 0.5 + 0.5) * 100}%`; s.style.top = `${(0.5 - p[5] * e[1] / -e[2] * 0.5) * 100}%`; return [s]; }));
  $('say').textContent = scene.say(out, state); $('when').value = (state.ms - BASE) / (event.phases.clear - BASE); $('people').value = state.count; $('peopleOut').textContent = state.count;
  return { out, diag: touch.diagnostics(), error: gl.getError() };
}
export function stage(name) { const s = scene.stages(event)[name]; if (!s) return; touch.clear(); state.tags.clear(); state.walk = state.hop = false; Object.assign(state, { hero: { x: 0, z: 0 }, pitch: -50, yaw: 0, zoom: 17 }, s); $('walk').setAttribute('aria-pressed', 'false'); }
for (const name of Object.keys(scene.stages(event))) { const b = document.createElement('button'); b.type = 'button'; b.textContent = name; b.onclick = () => stage(name); $('stages').append(b); }
const toggle = (id, fn) => { $(id).onclick = () => $(id).setAttribute('aria-pressed', String(fn())); };
toggle('walk', () => (state.walk = !state.walk)); toggle('reduced', () => (state.reduced = !state.reduced)); toggle('fast', () => { state.speed = state.speed === 1 ? 30 : 1; return state.speed > 1; });
$('people').oninput = e => { state.count = Number(e.target.value); }; $('when').oninput = e => { state.ms = BASE + Number(e.target.value) * (event.phases.clear - BASE); };
let drag = null; canvas.onpointerdown = e => { drag = [e.clientX, e.clientY]; canvas.setPointerCapture(e.pointerId); }; canvas.onpointerup = canvas.onpointercancel = () => { drag = null; };
canvas.onpointermove = e => { if (!drag) return; state.yaw -= (e.clientX - drag[0]) * 0.25; state.pitch = Math.min(80, Math.max(-85, state.pitch + (e.clientY - drag[1]) * 0.2)); drag = [e.clientX, e.clientY]; };
stage(q.get('stage') ?? Object.keys(scene.stages(event))[0]);
let was = null; const loop = t => { if (was !== null && state.playing) { state.ms += Math.min(100, t - was) * state.speed; if (state.ms >= event.phases.clear) state.ms = BASE; } was = t; frame(); requestAnimationFrame(loop); };
// 截圖、測試用：從那一刻往前 seconds 秒，一格一格走到現在（適應、殘影、水圈才有時間累積）
globalThis.lab = { state, stage, frame, touch, event, gl, mix, async run(seconds = 0, step = 50) { const end = state.ms;
  for (let t = end - seconds * 1000; t < end; t += step) { state.ms = t; if (state.hop) state.hero = hopAt(t); advance(); }
  state.ms = end; let r = frame(); for (let i = 0; i < 500 && !touch.diagnostics().ready; i++) await new Promise(ok => setTimeout(ok, 20)); r = frame(); return frame(); } };
if (state.playing) requestAnimationFrame(loop);
