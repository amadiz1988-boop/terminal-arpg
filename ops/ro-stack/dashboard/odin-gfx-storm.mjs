// G8L-211 雷暴互動的畫面：身上的藍火花、從雲到地的閃電、落點的亮光、往外射的影子、焦痕與煙、整片天亮一下。時間表與規則在 odin-weather-storm.mjs。
// 沒有貼圖、不下載。四角的位置全部在頂點著色器用編號算；閃電的折線一次閃光只算一次、只送一次。沒有東西要畫就一個指令都不送。
// 真實依據（看過畫面的）：慢動作與黃昏兩支影片都是一條幾乎沒有分岔的白線、佔滿天空高度、外面一圈紫；多數閃光只亮一側。網址在 PR。
import { STORM, boltOf, flashOf, heightOf, momentOf, omenAt } from './odin-weather-storm.mjs';

const NL = JSON.parse('"\\n"'); // a line break the stage bundler does not fold into a literal one (odin-dof.mjs)
export const MAX_PEOPLE = 24, MAX_SCARS = 3;
// 平衡器四級：每個人幾條火花、幾團煙、要不要影子。第 4 級整組不畫
export const TIERS = Object.freeze([Object.freeze({ sparks: 14, smoke: 9, shadow: true }), Object.freeze({ sparks: 10, smoke: 6, shadow: true }), Object.freeze({ sparks: 6, smoke: 0, shadow: false })]);
export const PART = Object.freeze({ scorch: 0, light: 1, shadow: 2, smoke: 3, spark: 4, sky: 5 });
const VS = [
  '#version 300 es',
  'precision highp float; precision highp int;',
  'uniform mat4 uMV, uP; uniform int uPart, uEach; uniform vec4 uAt[24], uBody[24]; // 人：(x, 高, z, 火花多強)、(半寬, 身高, 種子, 0)',
  'uniform vec4 uHit, uLift; uniform vec4 uK; // 落點 (x, 高, z, 半徑)；四個角的地面高度；(秒, 強度, 種子, 畫面寬÷高)',
  'out vec2 vQ; out vec4 vC;',
  'float h1(float n) { return fract(sin(n * 12.9898) * 43758.5453); }',
  'void main() {',
  '  int c = gl_VertexID % 6, id = gl_VertexID / 6; int k = c == 0 || c == 3 ? 0 : c == 1 ? 1 : c == 2 || c == 4 ? 2 : 3;',
  '  vec2 q = vec2(k == 1 || k == 2 ? 1.0 : -1.0, k >= 2 ? 1.0 : -1.0); vQ = q; vC = vec4(1.0, 0.0, 0.0, 0.0);',
  '  if (uPart == 5) { gl_Position = vec4(q, 0.0, 1.0); return; }',
  '  if (uPart <= 1) { gl_Position = uP * uMV * vec4(uHit.x + q.x * uHit.w, -(uLift[k] + 0.03), uHit.z + q.y * uHit.w, 1.0); gl_Position.z -= 0.0006 * gl_Position.w; return; }',
  '  if (uPart == 2) { // 影子：從腳底往落點的反方向射出去，越遠的人拖得越長、越淡',
  '    vec4 A = uAt[id], B = uBody[id]; vec2 d = A.xz - uHit.xz; float n = length(d); d = n > 0.05 ? d / n : vec2(0.0, 1.0);',
  '    float far = min(6.0, 1.4 + n * 0.45), t = q.y * 0.5 + 0.5; vec2 p = A.xz + d * (t * far - 0.15) + vec2(-d.y, d.x) * q.x * B.x * mix(0.75, 1.35, t);',
  '    gl_Position = uP * uMV * vec4(p.x, -(A.y + 0.05), p.y, 1.0); gl_Position.z -= 0.0006 * gl_Position.w; vC = vec4(uK.y * exp(-n * 0.07), 0.0, 0.0, 0.0); return;',
  '  }',
  '  if (uPart == 3) { // 焦痕冒的煙（也是雨打在熱地上的水氣）：一團一團往上飄、變大、變淡',
  '    float r = h1(float(id) + uK.z), t = uK.x - r * 3.5, life = 3.4 + 2.0 * h1(float(id) * 3.1 + uK.z); if (t < 0.0 || t > life) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }',
  '    float u = t / life, a = 6.2832 * h1(float(id) * 7.7 + uK.z); vec3 w = vec3(uHit.x + cos(a) * 0.5 + u * 1.2, uHit.y + 0.3 + t * 0.85, uHit.z + sin(a) * 0.5);',
  '    gl_Position = uP * (uMV * vec4(w.x, -w.y, w.z, 1.0) + vec4(q * (0.35 + 1.3 * u), 0.0, 0.0)); vC = vec4(uK.y * smoothstep(0.0, 0.12, u) * (1.0 - u) * (1.0 - u), float(id), 0.0, 0.0); return;',
  '  }',
  '  int who = id / uEach, i = id % uEach; vec4 A = uAt[who], B = uBody[who]; if (A.w <= 0.01) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }',
  '  if (i == 0) { gl_Position = uP * (uMV * vec4(A.x, -(A.y + B.y * 0.8), A.z, 1.0) + vec4(q * vec2(0.95, 1.15) * B.y * 0.7, 0.05, 0.0)); vC = vec4(A.w * (0.75 + 0.25 * sin(uK.x * 47.0 + B.z)), 1.0, 0.0, 0.0); return; } // 身上一圈淡淡的藍光',
  '  float beat = floor(uK.x * 16.0 + float(i) * 0.37), s = float(i) * 1.7 + B.z * 3.3 + beat * 5.1; if (h1(s) > 0.25 + 0.75 * A.w) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; } // 一秒換 16 次：劈啪',
  '  float side = h1(s + 1.0) * 2.0 - 1.0, high = 1.0 - abs(side) * 0.3 - 0.12 * h1(s + 2.0); vec2 from = vec2(side * B.x * 0.95, B.y * high), way = normalize(vec2(side * 1.1 + h1(s + 3.0) * 0.8 - 0.4, 0.9)); // 從頭頂、肩膀、武器尖往外',
  '  float len = (0.16 + 0.34 * h1(s + 4.0)) * (0.5 + 0.7 * A.w), wide = 0.035; vec4 v = uMV * vec4(A.x, -A.y, A.z, 1.0); vec3 up = (uMV * vec4(0.0, -1.0, 0.0, 0.0)).xyz; up = normalize(vec3(up.xy, 0.0) + vec3(0.0, 1e-4, 0.0));',
  '  vec2 p = from + way * (q.y * 0.5 + 0.5) * len + vec2(-way.y, way.x) * q.x * wide * 2.2; v.xyz += up * p.y + vec3(p.x, 0.0, 0.12); gl_Position = uP * v; vC = vec4(A.w, 0.0, h1(s + 5.0), 0.0);',
  '}',
].join(NL);
// 輸出一律 (顏色 × 濃度, 蓋掉幾成)：蓋掉 0＝疊亮（光）、1＝蓋上去（焦痕、影子、煙），同一個混色就能畫完
const FS = [
  '#version 300 es',
  'precision highp float; precision highp int; in vec2 vQ; in vec4 vC; out vec4 o; uniform int uPart; uniform vec4 uK, uSide;',
  'float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }',
  'float n2(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y); }',
  'void main() {',
  '  float r = length(vQ), a; vec3 c;',
  '  if (uPart == 0) { // 焦痕：中間燒黑，往外一條條細枝（草地被雷打過的樣子），剛打完中間還紅',
  '    float th = atan(vQ.y, vQ.x), g = n2(vec2(cos(th), sin(th)) * 5.0 + uK.z), k = n2(vec2(cos(th), sin(th)) * 9.0 + uK.z * 3.0), ray = pow(1.0 - abs(2.0 * n2(vec2(th * 5.1 + 0.9 * n2(vQ * 7.0), r * 1.3 + uK.z)) - 1.0), 7.0) * (1.0 - smoothstep(0.1, 0.35 + 0.6 * k, r));',
  '    a = max((1.0 - smoothstep(0.03, 0.24 + 0.2 * g, r)), 0.75 * ray) * (0.75 + 0.35 * n2(vQ * 13.0)) * uK.y; float hot = exp(-uK.x * 0.9) * smoothstep(0.45, 0.8, n2(vQ * 12.0 + uK.z) + 0.25 * (1.0 - smoothstep(0.0, 0.2, r))) * (1.0 - smoothstep(0.08, 0.3, r)); o = vec4(vec3(0.035, 0.03, 0.03) * a + vec3(1.0, 0.42, 0.16) * hot * uK.y, clamp(a * 0.86, 0.0, 0.92)); }',
  '  else if (uPart == 1) { a = uK.y * (exp(-r * r * 90.0) * 0.8 + 0.5 * pow(max(1.0 - r, 0.0), 2.0)); o = vec4(vec3(0.74, 0.8, 1.0) * a, 0.0); }',
  '  else if (uPart == 2) { float t = vQ.y * 0.5 + 0.5; a = vC.x * (1.0 - smoothstep(0.35, 1.0, abs(vQ.x))) * smoothstep(0.0, 0.05, t) * pow(1.0 - t, 0.8); o = vec4(vec3(0.01, 0.012, 0.03) * a, a); }',
  '  else if (uPart == 3) { a = vC.x * (1.0 - smoothstep(0.1, 1.0, r)) * (0.35 + 0.9 * n2(vQ * 1.7 + vC.y * 7.0 + uK.x * 0.15)); o = vec4(vec3(0.5, 0.52, 0.56) * a, a); }',
  '  else if (uPart == 4) { if (vC.y > 0.5) { a = vC.x * 0.26 * pow(max(1.0 - r, 0.0), 2.0); o = vec4(vec3(0.3, 0.45, 1.0) * a, 0.0); }',
  '    else { float t = vQ.y * 0.5 + 0.5, x = abs(vQ.x + 0.55 * sin(t * 9.0 + vC.z * 6.28)); a = vC.x * ((1.0 - smoothstep(0.0, 0.4, x)) + 0.5 * exp(-x * 3.0)) * (1.0 - smoothstep(0.75, 1.0, abs(vQ.x))) * (1.0 - t * t); o = vec4(mix(vec3(0.25, 0.4, 1.0), vec3(0.85, 0.92, 1.0), (1.0 - smoothstep(0.0, 0.35, x))) * a, 0.0); } }',
  '  else { vec2 d = (vQ - uSide.xy) * vec2(uK.w, 1.0); a = uK.y * mix(1.0, exp(-dot(d, d) * mix(0.8, 1.5, uSide.w)), uSide.z); o = vec4(vec3(0.76, 0.75, 1.0) * a, a * (uSide.w > 0.5 ? 0.5 : 0.25)); } // 近的整片白裡帶紫；弱的只亮一側',
  '}',
].join(NL);
const BOLT_VS = [
  '#version 300 es',
  'precision highp float; layout(location = 0) in vec3 a; layout(location = 1) in vec4 b; // 起點；終點＋粗細',
  'uniform mat4 uMV, uP; uniform vec4 uHit; uniform vec3 uV; out vec2 vP; flat out vec2 vL;',
  'void main() {',
  '  int c = gl_VertexID % 6; vec2 q = vec2(c == 1 || c == 2 || c == 4 ? 1.0 : -1.0, c == 2 || c == 4 || c == 5 ? 1.0 : -1.0);',
  '  vec4 A = uP * uMV * vec4(uHit.x + a.x, -(uHit.y + a.y), uHit.z + a.z, 1.0), B = uP * uMV * vec4(uHit.x + b.x, -(uHit.y + b.y), uHit.z + b.z, 1.0);',
  '  if (A.w < 0.5 || B.w < 0.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }',
  '  vec2 s = uV.xy * 0.5, pa = A.xy / A.w * s, pb = B.xy / B.w * s, d = pb - pa; float n = max(length(d), 1e-3); d /= n; float w = uV.z * (0.35 + 0.65 * b.w) * 11.0; // 半寬（像素）：裡面是白線，外面是紫暈',
  '  vec4 E = q.y < 0.0 ? A : B; vec2 off = (d * q.y + vec2(-d.y, d.x) * q.x) * w; gl_Position = vec4(E.xy + off / s * E.w, E.zw); vP = vec2(q.x, q.y < 0.0 ? -1.0 : n / w + 1.0); vL = vec2(n / w, b.w);',
  '}',
].join(NL);
const BOLT_FS = [
  '#version 300 es',
  'precision highp float; in vec2 vP; flat in vec2 vL; out vec4 o; uniform float uPower;',
  'void main() { float d = length(vec2(vP.x, vP.y - clamp(vP.y, 0.0, vL.x))); if (d >= 1.0) discard; // 到線段的距離；相鄰兩段取最亮，接頭不會疊出亮點',
  '  float glow = pow(1.0 - d, 2.4), core = (1.0 - smoothstep(0.1, 0.26, d)); o = vec4((vec3(0.72, 0.56, 1.25) * glow + vec3(1.0, 0.97, 1.0) * core) * uPower * smoothstep(0.0, 0.5, vL.y), 0.0); }',
].join(NL);
const BOLT_FLOATS = 7, BOLT_SEGMENTS = 128;

// gl、glState（odin-gfx.mjs trackGlState）、WebGL（Legacy Utils/WebGL.js）；heightAt(x, z)：世界座標的地面高度（往上為正）
export function installStorm({ gl, glState, WebGL, heightAt = () => 0 }) {
  let quad = null, line = null, vao = null, boltVao = null, buffer = null, drawn = null, segments = 0, draws = 0;
  const at = new Float32Array(MAX_PEOPLE * 4), body = new Float32Array(MAX_PEOPLE * 4), lift = new Float32Array(4);
  const make = (vs, fs) => { const p = WebGL.createShaderProgram.call(WebGL, gl, vs, fs), loc = new Map(); return { p, U: n => { if (!loc.has(n)) loc.set(n, gl.getUniformLocation(p, n)); return loc.get(n); } }; };
  function prepare() { // 事件快到之前先編好，第一次打雷才不會頓
    if (quad) return; quad = make(VS, FS); line = make(BOLT_VS, BOLT_FS); const was = [glState.vao ?? null, glState.buffer];
    vao = gl.createVertexArray(); boltVao = gl.createVertexArray(); buffer = gl.createBuffer(); gl.bindVertexArray(boltVao); gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.bufferData(gl.ARRAY_BUFFER, BOLT_SEGMENTS * 6 * BOLT_FLOATS * 4, gl.DYNAMIC_DRAW);
    for (const [i, n, o] of [[0, 3, 0], [1, 4, 12]]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, BOLT_FLOATS * 4, o); } gl.bindVertexArray(was[0]); gl.bindBuffer(gl.ARRAY_BUFFER, was[1]);
  }
  function sendBolt(strike, high) { // 一次閃光只送一次
    if (drawn === strike.id) return; drawn = strike.id; const list = boltOf(strike.seed, high).slice(0, BOLT_SEGMENTS), data = new Float32Array(list.length * 6 * BOLT_FLOATS); segments = list.length;
    list.forEach((s, i) => { for (let v = 0; v < 6; v++) data.set(s, (i * 6 + v) * BOLT_FLOATS); }); const was = glState.buffer; gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.bufferSubData(gl.ARRAY_BUFFER, 0, data); gl.bindBuffer(gl.ARRAY_BUFFER, was);
  }
  const spot = s => [s.x + 0.5, s.y + 0.5], corners = (x, z, r) => { lift[0] = heightAt(x - r, z - r); lift[1] = heightAt(x + r, z - r); lift[2] = heightAt(x + r, z + r); lift[3] = heightAt(x - r, z + r); };
  return {
    prepare,
    // ms 伺服器時刻；strikes＝strikesOf()；people [{ x, z, y 腳底高（往上為正）, half 半寬, top 身高, seed }]，主角第一個（同 odin-gfx-touch 的 24 人名單）；level 平衡器 1～4；calm 減少動態
    // sky：天空那一段之後、角色之後呼叫一次即可。回畫了幾次
    frame({ ms, strikes, people = [], view, proj, width, height, level = 1, calm = false }) {
      const T = TIERS[level - 1]; draws = 0; if (!T || !strikes?.length) return 0;
      const now = momentOf(strikes, ms), F = now.flash, power = F ? flashOf(F, ms, calm) : 0, scars = []; for (let i = now.index - 1; i >= 0 && ms - strikes[i].at < STORM.scorch && scars.length < MAX_SCARS; i--) if (strikes[i].kind === 'near') scars.push(strikes[i]);
      const n = Math.min(MAX_PEOPLE, people.length); let sparking = 0;
      for (let i = 0; i < n; i++) { const p = people[i], w = now.omen ? omenAt(now.omen, p.x - 0.5, p.z - 0.5, ms) * (calm ? 0.5 : 1) : 0; at.set([p.x, p.y, p.z, w], i * 4); body.set([p.half ?? 0.45, p.top ?? 1.6, (p.seed ?? i) % 97, 0], i * 4); if (w > 0.01) sparking = i + 1; }
      if (!F && !scars.length && !sparking) return 0;
      prepare();
      const on = [gl.BLEND, gl.DEPTH_TEST, gl.CULL_FACE].map(c => glState.on[c]), func = [...glState.blend], prev = glState.program, mask = glState.depthMask, vaoWas = glState.vao ?? null, set = (c, v) => (v ? gl.enable(c) : gl.disable(c));
      gl.enable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.depthMask(false); gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      const { U } = quad; gl.useProgram(quad.p); gl.bindVertexArray(vao); gl.uniformMatrix4fv(U('uMV'), false, view); gl.uniformMatrix4fv(U('uP'), false, proj); gl.uniform4fv(U('uAt'), at); gl.uniform4fv(U('uBody'), body);
      const draw = (part, count, k) => { gl.uniform1i(U('uPart'), part); gl.uniform4f(U('uK'), ...k); gl.drawArrays(gl.TRIANGLES, 0, count * 6); draws++; };
      const ground = (s, r) => { const [x, z] = spot(s); corners(x, z, r); gl.uniform4f(U('uHit'), x, heightAt(x, z), z, r); gl.uniform4fv(U('uLift'), lift); };
      for (const s of scars) { const e = (ms - s.at) / 1000, left = Math.min(1, (STORM.scorch / 1000 - e) / 20); ground(s, 2.6); draw(PART.scorch, 1, [e, left, s.seed % 89, 1]); if (T.smoke && e < 9) draw(PART.smoke, T.smoke, [e, 0.5, s.seed % 89, 1]); }
      if (power > 0 && F.kind === 'near') {
        const q = power / STORM.flash.near; ground(F, 13); gl.disable(gl.DEPTH_TEST); draw(PART.light, 1, [0, 0.8 * q, 0, 1]); gl.enable(gl.DEPTH_TEST);
        if (T.shadow && n) { ground(F, 1); draw(PART.shadow, n, [0, 0.95 * q, 0, 1]); } // 亮光先、影子後：影子才是黑的
      }
      if (sparking) { gl.uniform1i(U('uEach'), T.sparks + 1); draw(PART.spark, sparking * (T.sparks + 1), [(ms / 1000) % 600, 1, 0, 1]); }
      if (power > 0) {
        if (F.kind !== 'cloud') { // 閃電：220 毫秒內淡掉，天空的亮光多留一下。取最亮不用疊加，接頭才不會有亮點
          const e = ms - F.at, k = Math.min(1, Math.max(0, (220 - e) / 140)) * (calm ? 0.6 : 1); if (k > 0) { const [x, z] = spot(F), eye = [0, 1, 2].map(i => -(view[i * 4] * view[12] + view[i * 4 + 1] * view[13] + view[i * 4 + 2] * view[14])); sendBolt(F, heightOf(F, eye[0], eye[2])); gl.useProgram(line.p); gl.bindVertexArray(boltVao); gl.blendEquation(gl.MAX); gl.uniformMatrix4fv(line.U('uMV'), false, view); gl.uniformMatrix4fv(line.U('uP'), false, proj); gl.uniform4f(line.U('uHit'), x, heightAt(x, z), z, 0); gl.uniform3f(line.U('uV'), width, height, height / 844 * (F.kind === 'near' ? 1 : 0.8)); gl.uniform1f(line.U('uPower'), k); gl.drawArrays(gl.TRIANGLES, 0, segments * 6); draws++; gl.blendEquation(gl.FUNC_ADD); gl.useProgram(quad.p); gl.bindVertexArray(vao); }
        }
        const [x, z] = spot(F), up = heightAt(x, z) + 18, c = [0, 1, 2, 3].map(i => view[i] * x - view[4 + i] * up + view[8 + i] * z + view[12 + i]), w = Math.max(1, Math.abs(c[2])), clamp = v => Math.min(1.2, Math.max(-1.2, v)), sx = clamp(proj[0] * c[0] / w) * (c[2] < 0 ? 1 : -1), sy = clamp(proj[5] * c[1] / w);
        gl.disable(gl.DEPTH_TEST); gl.uniform4f(U('uSide'), sx, F.kind === 'near' ? sy : 0.75, F.kind === 'near' ? 0.35 : 0.92, F.kind === 'near' ? 0 : 1); draw(PART.sky, 1, [0, power, 0, width / height]);
      }
      gl.bindVertexArray(vaoWas); gl.useProgram(prev); gl.blendFuncSeparate(...func); gl.depthMask(mask); [gl.BLEND, gl.DEPTH_TEST, gl.CULL_FACE].forEach((c, i) => set(c, on[i]));
      return draws;
    },
    contextRestored() { quad = line = vao = boltVao = buffer = drawn = null; }, // 換了新的 WebGL 環境：下次用到再編
    dispose() { if (!quad) return; gl.deleteProgram(quad.p); gl.deleteProgram(line.p); gl.deleteVertexArray(vao); gl.deleteVertexArray(boltVao); gl.deleteBuffer(buffer); quad = line = vao = boltVao = buffer = drawn = null; },
    diagnostics: () => ({ draws, ready: Boolean(quad), segments }),
  };
}
