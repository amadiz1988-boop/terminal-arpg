// 測試頁的場景：天空、地面、房子、路燈、假人。全部自己畫（公開庫不放遊戲原圖），只是拿來看比例與遮擋。
import { depthCopy, eyeOf, noiseTexture } from '../../ops/ro-stack/dashboard/odin-gfx-funnel.mjs';

const norm = v => { const n = Math.hypot(...v); return v.map(x => x / n); }, cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export function lookAt(eye, at) { const f = norm(at.map((x, i) => x - eye[i])), r = norm(cross(f, [0, -1, 0])), u = cross(r, f); return new Float32Array([r[0], u[0], -f[0], 0, r[1], u[1], -f[1], 0, r[2], u[2], -f[2], 0, -dot(r, eye), -dot(u, eye), dot(f, eye), 1]); }
export function perspective(fov, aspect, n = 1, f = 1000) { const k = 1 / Math.tan(fov * Math.PI / 360); return new Float32Array([k / aspect, 0, 0, 0, 0, k, 0, 0, 0, 0, -(f + n) / (f - n), -1, 0, 0, -2 * f * n / (f - n), 0]); }
const AIR = `uniform vec4 uFog; uniform vec4 uAir; uniform vec3 uTone; vec3 air(vec3 c, float d) { return mix(c * uAir.z * uTone, uFog.rgb * uAir.z, uFog.a * smoothstep(uAir.x, uAir.y, d)); }`;
const SKY = [`#version 300 es
out vec2 q; void main(){ q=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.); gl_Position=vec4(q,1.,1.); }`, `#version 300 es
precision highp float; in vec2 q; out vec4 o; uniform mat4 uMV; uniform vec2 uK; uniform float uIn; uniform sampler2D uN; ${AIR}
void main(){ vec3 d=transpose(mat3(uMV))*normalize(vec3(q*uK,-1.)); d.y=-d.y; float h=max(d.y,0.); vec3 c=mix(vec3(.78,.84,.86),vec3(.27,.49,.78),pow(min(h*1.6,1.),.55));
 float n=texture(uN,d.xz/(h+.12)*.055).r; c=mix(c,vec3(.95),.25*smoothstep(.6,.9,n)*smoothstep(0.,.15,h)); c=mix(c,uFog.rgb*uAir.z,max(uIn,uFog.a*smoothstep(.4,-.02,h)*.7)); o=vec4(c,1.); }`];
const BOX = [`#version 300 es
layout(location=0) in vec3 a; layout(location=1) in vec3 n; layout(location=2) in vec3 c; uniform mat4 uMV,uP; out vec3 w,N,C; out float d; void main(){ w=a; N=n; C=c; vec4 v=uMV*vec4(a.x,-a.y,a.z,1.); d=-v.z; gl_Position=uP*v; }`, `#version 300 es
precision highp float; in vec3 w,N,C; in float d; out vec4 o; uniform vec3 uL,uSun,uSky; uniform sampler2D uN; ${AIR}
void main(){ vec3 c=C; if(N.y>.5&&w.y<.01){ float a=texture(uN,w.xz*.021).r,b=texture(uN,w.xz*.13).a; c=C*(.8+.24*a+.16*b); vec2 t=abs(fract(w.xz*.5)-.5); c*=1.-.1*smoothstep(.47,.5,max(t.x,t.y)); } else c*=.95+.05*step(.5,fract(w.y*.45)); o=vec4(air(c*(uSky+uSun*max(dot(N,uL),0.)),d),1.); }`];
// 假人：一張小圖六格（站、坐、另一套衣服…），直立面朝鏡頭；lean 往哪邊斜、turn 轉身、coat 沾沙
const MAN = [`#version 300 es
uniform mat4 uMV,uP; uniform vec4 uA,uB; uniform float uTurn; out vec2 t; out float d; out float h; void main(){ int i=gl_VertexID; vec2 q=vec2(i==0||i==3||i==5?-1.:1.,i==0||i==1||i==3?0.:1.); float H=uB.w; h=q.y; vec4 v=uMV*vec4(uA.x,-uA.y,uA.z,1.); vec2 up=normalize((mat3(uMV)*vec3(0.,-1.,0.)).xy); vec2 l=(mat3(uMV)*vec3(uB.x,0.,uB.y)).xy; up=normalize(up+l*1.2);
 float s=cos(uTurn*6.2831853); v.xy+=vec2(up.y,-up.x)*q.x*H*.5*(abs(s)<.12?sign(s+.001)*.12:s)+up*q.y*H; d=-v.z; t=vec2((q.x*.5+.5+uB.z)/4.,1.-q.y); v.z+=.35; gl_Position=uP*v; }`, `#version 300 es
precision highp float; in vec2 t; in float d; in float h; out vec4 o; uniform sampler2D uM; uniform float uCoat; uniform vec3 uL2; ${AIR}
void main(){ vec4 m=texture(uM,t); if(m.a<.5) discard; vec3 c=mix(m.rgb,vec3(.74,.58,.38),uCoat*(.55+.4*smoothstep(.55,1.,h))); o=vec4(air(c*uL2,d),1.); }`];

export function createScene(gl) {
  const program = ([vs, fs]) => { const p = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); gl.attachShader(p, x); } gl.linkProgram(p); return p; };
  const sky = program(SKY), box = program(BOX), man = program(MAN), noise = noiseTexture(gl), copy = depthCopy(gl, 4), vao = gl.createVertexArray(), empty = gl.createVertexArray(), U = (p, n) => gl.getUniformLocation(p, n), solids = [], lamps = [];
  const v = [], face = (p, n, c) => { for (const i of [0, 1, 2, 0, 2, 3]) v.push(...p[i], ...n, ...c); }, cube = (x, y, z, sx, h, sz, c) => { const X = x + sx, Z = z + sz, H = y + h; face([[x, H, z], [X, H, z], [X, H, Z], [x, H, Z]], [0, 1, 0], c); face([[x, y, z], [X, y, z], [X, H, z], [x, H, z]], [0, 0, -1], c); face([[x, y, Z], [X, y, Z], [X, H, Z], [x, H, Z]], [0, 0, 1], c); face([[x, y, z], [x, y, Z], [x, H, Z], [x, H, z]], [-1, 0, 0], c); face([[X, y, z], [X, y, Z], [X, H, Z], [X, H, z]], [1, 0, 0], c); };
  for (let i = -6; i < 6; i++) for (let j = -6; j < 6; j++) face([[i * 60, 0, j * 60], [i * 60 + 60, 0, j * 60], [i * 60 + 60, 0, j * 60 + 60], [i * 60, 0, j * 60 + 60]], [0, 1, 0], [0.74, 0.61, 0.43]);
  for (const [x, z, w, d, h] of [[-14, 5, 5, 5, 4.5], [8, -12, 5, 4, 5.5], [-20, -9, 6, 5, 5], [11, 6, 5, 6, 6], [-32, 12, 8, 7, 7], [-30, -20, 7, 8, 8], [22, -26, 8, 7, 9], [28, 18, 9, 9, 7], [-55, -4, 9, 8, 9], [-60, 26, 10, 9, 8], [48, -8, 9, 10, 10], [-90, 14, 10, 9, 9], [-95, -24, 11, 9, 8]]) { cube(x, 0, z, w, h, d, [0.76, 0.66, 0.5]); cube(x - 0.3, h, z - 0.3, w + 0.6, 0.4, d + 0.6, [0.58, 0.38, 0.27]); solids.push([x, z, x + w, z + d]); }
  for (const [x, z] of [[-1.5, -8], [4.5, 3.5], [-4.5, 9.5], [4.5, -4], [-18, 2], [16, -6]]) { cube(x - 0.09, 0, z - 0.09, 0.18, 3, 0.18, [0.24, 0.21, 0.2]); cube(x - 0.24, 3, z - 0.24, 0.48, 0.5, 0.48, [0.95, 0.82, 0.55]); lamps.push([x, 3.25, z]); }
  const count = v.length / 9; gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW); for (let i = 0; i < 3; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 36, i * 12); } gl.bindVertexArray(null);
  const sheet = (() => { // 站、坐 × 兩套衣服
    const c = document.createElement('canvas'), k = c.getContext('2d'); c.width = 512; c.height = 128;
    [['#3f5f9e', '#5b3a26'], ['#a14a4a', '#2c2a35']].forEach(([cloth, hair], j) => [0, 1].forEach(sit => { const x = (j * 2 + sit) * 128 + 64, up = sit ? 44 : 0, R = (a, b, w, h, col) => { k.fillStyle = col; k.fillRect(x + a, b, w, h); }, O = (a, b, rx, ry, col) => { k.fillStyle = col; k.beginPath(); k.ellipse(x + a, b, rx, ry, 0, 0, 7); k.fill(); };
      if (sit) { O(0, 112, 30, 13, '#4a4238'); O(-17, 118, 13, 7, '#6b4a30'); O(17, 118, 13, 7, '#6b4a30'); } else { R(-13, 92, 10, 32, '#4a4238'); R(3, 92, 10, 32, '#4a4238'); O(-9, 123, 9, 4, '#6b4a30'); O(9, 123, 9, 4, '#6b4a30'); }
      R(-16, 54 + up * 0.8, 32, 44 - up * 0.35, cloth); O(-19, 68 + up * 0.75, 6, 17 - up * 0.1, cloth); O(19, 68 + up * 0.75, 6, 17 - up * 0.1, cloth); O(0, 36 + up * 0.8, 19, 19, '#efc9a4'); k.fillStyle = hair; k.beginPath(); k.ellipse(x, 30 + up * 0.8, 21, 17, 0, Math.PI, 0); k.fill(); R(-21, 28 + up * 0.8, 7, 15, hair); R(14, 28 + up * 0.8, 7, 15, hair); for (const e of [-7, 7]) O(e, 38 + up * 0.8, 2.4, 3.6, '#2a2020'); }));
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c); gl.generateMipmap(gl.TEXTURE_2D); for (const [a, b] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, a, b); return t;
  })();
  let buf = null;
  function target(w, h) {
    if (buf?.w === w && buf.h === h) return buf; if (buf) { gl.deleteTexture(buf.tex); gl.deleteTexture(buf.deep); gl.deleteFramebuffer(buf.fb); }
    const tex = gl.createTexture(), deep = gl.createTexture(), fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    for (const [t, f, a] of [[tex, gl.RGBA8, gl.COLOR_ATTACHMENT0], [deep, gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT]]) { gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, f, w, h); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); gl.framebufferTexture2D(gl.FRAMEBUFFER, a, gl.TEXTURE_2D, t, 0); }
    return buf = { w, h, tex, deep, fb };
  }
  return {
    noise, lamps, target,
    solid: (x, z) => solids.some(([a, b, c, d]) => x + 0.5 > a && x + 0.5 < c && z + 0.5 > b && z + 0.5 < d),
    // people：[{ x, z, ground, sitting, cloth, pose, coat }]；effects(深度) 畫特效
    paint({ view, proj, fog, exposure = 1, tone = [1, 1, 1], inside = 0, light, people, useDepth = true, effects }) {
      const w = gl.canvas.width, h = gl.canvas.height, T = target(w, h), air = p => { gl.uniform4f(U(p, 'uFog'), ...fog.rgb, 1); gl.uniform4f(U(p, 'uAir'), fog.near, fog.far, exposure, 0); gl.uniform3f(U(p, 'uTone'), ...tone); };
      gl.bindFramebuffer(gl.FRAMEBUFFER, T.fb); gl.viewport(0, 0, w, h); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, noise);
      gl.bindVertexArray(empty); gl.useProgram(sky); gl.depthMask(false); gl.disable(gl.DEPTH_TEST); gl.uniformMatrix4fv(U(sky, 'uMV'), false, view); gl.uniform2f(U(sky, 'uK'), 1 / proj[0], 1 / proj[5]); gl.uniform1f(U(sky, 'uIn'), inside); air(sky); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.enable(gl.DEPTH_TEST); gl.depthMask(true);
      gl.bindVertexArray(vao); gl.useProgram(box); gl.uniformMatrix4fv(U(box, 'uMV'), false, view); gl.uniformMatrix4fv(U(box, 'uP'), false, proj); gl.uniform3f(U(box, 'uL'), ...norm(light.dir)); gl.uniform3f(U(box, 'uSun'), ...light.sun); gl.uniform3f(U(box, 'uSky'), ...light.sky); air(box); gl.drawArrays(gl.TRIANGLES, 0, count);
      gl.bindVertexArray(empty); gl.useProgram(man); gl.bindTexture(gl.TEXTURE_2D, sheet); gl.uniformMatrix4fv(U(man, 'uMV'), false, view); gl.uniformMatrix4fv(U(man, 'uP'), false, proj); gl.uniform3f(U(man, 'uL2'), ...light.sky.map((c, i) => c + light.sun[i] * 0.55)); air(man);
      for (const p of people) { const o = p.pose; gl.uniform4f(U(man, 'uA'), p.x + (o?.slide[0] ?? 0), (p.ground ?? 0) + (o?.lift ?? 0), p.z + (o?.slide[1] ?? 0), 0); gl.uniform4f(U(man, 'uB'), o?.lean[0] ?? 0, o?.lean[1] ?? 0, (p.cloth ?? 0) * 2 + (p.sitting ? 1 : 0), 2.1); gl.uniform1f(U(man, 'uTurn'), o?.turn ?? 0); gl.uniform1f(U(man, 'uCoat'), p.coat ?? 0); gl.drawArrays(gl.TRIANGLES, 0, 6); }
      const out = effects?.({ depth: useDepth ? copy.update(T.fb, w, h) : null, eye: eyeOf(view) });
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, T.fb); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null); gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return out;
    },
  };
}
