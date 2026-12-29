// G8L-211 雷暴互動的畫面：打下來前身上的藍火花、落點的焦痕與煙。閃電與閃光在 odin-gfx-bolt.mjs；落點那一下的亮光與往外的影子＝一盞真的燈（strikeLamp → odin-gfx.mjs coat.lamp），地面、牆、角色一起亮。
// 時間表與規則在 odin-weather-storm.mjs。沒有貼圖、不下載，四角的位置全部在頂點著色器用編號算。沒有東西要畫就一個指令都不送。
import { boltGlow } from './odin-gfx-bolt.mjs';
import { STORM, momentOf, omenAt, strikesOf } from './odin-weather-storm.mjs';

const NL = JSON.parse('"\\n"'); // a line break the stage bundler does not fold into a literal one (odin-dof.mjs)
export const MAX_PEOPLE = 24, MAX_SCARS = 3;
// 平衡器四級：每個人幾條火花、幾團煙。第 4 級整組不畫
export const TIERS = Object.freeze([Object.freeze({ sparks: 14, smoke: 9 }), Object.freeze({ sparks: 10, smoke: 6 }), Object.freeze({ sparks: 6, smoke: 0 })]);
export const PART = Object.freeze({ scorch: 0, smoke: 1, spark: 2 });
const VS = [
  '#version 300 es',
  'precision highp float; precision highp int;',
  'uniform mat4 uMV, uP; uniform int uPart, uEach; uniform vec4 uAt[24], uBody[24]; // 人：(x, 高, z, 火花多強)、(半寬, 身高, 種子, 0)',
  'uniform vec4 uHit, uLift; uniform vec4 uK; // 落點 (x, 高, z, 半徑)；四個角的地面高度；(秒, 強度, 種子, 0)',
  'out vec2 vQ; out vec4 vC;',
  'float h1(float n) { return fract(sin(n * 12.9898) * 43758.5453); }',
  'void main() {',
  '  int c = gl_VertexID % 6, id = gl_VertexID / 6; int k = c == 0 || c == 3 ? 0 : c == 1 ? 1 : c == 2 || c == 4 ? 2 : 3;',
  '  vec2 q = vec2(k == 1 || k == 2 ? 1.0 : -1.0, k >= 2 ? 1.0 : -1.0); vQ = q; vC = vec4(1.0, 0.0, 0.0, 0.0);',
  '  if (uPart == 0) { gl_Position = uP * uMV * vec4(uHit.x + q.x * uHit.w, -(uLift[k] + 0.03), uHit.z + q.y * uHit.w, 1.0); gl_Position.z -= 0.0006 * gl_Position.w; return; }',
  '  if (uPart == 1) { // 焦痕冒的煙（也是雨打在熱地上的水氣）：一團一團往上飄、變大、變淡',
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
  'precision highp float; precision highp int; in vec2 vQ; in vec4 vC; out vec4 o; uniform int uPart; uniform vec4 uK;',
  'float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }',
  'float n2(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y); }',
  'void main() {',
  '  float r = length(vQ), a; vec3 c;',
  '  if (uPart == 0) { // 焦痕：中間燒黑，往外一條條細枝（草地被雷打過的樣子），剛打完中間一團柔柔的餘紅，沒有邊',
  '    float th = atan(vQ.y, vQ.x), g = n2(vec2(cos(th), sin(th)) * 5.0 + uK.z), k = n2(vec2(cos(th), sin(th)) * 9.0 + uK.z * 3.0), ray = pow(1.0 - abs(2.0 * n2(vec2(th * 5.1 + 0.9 * n2(vQ * 7.0), r * 1.3 + uK.z)) - 1.0), 7.0) * (1.0 - smoothstep(0.1, 0.35 + 0.6 * k, r));',
  '    a = max((1.0 - smoothstep(0.03, 0.24 + 0.2 * g, r)), 0.75 * ray) * (0.75 + 0.35 * n2(vQ * 13.0)) * uK.y; float hot = 0.8 * exp(-uK.x * 0.9) * (0.35 + 0.65 * n2(vQ * 5.0 + uK.z)) * exp(-r * r * 60.0); o = vec4(vec3(0.035, 0.03, 0.03) * a + vec3(1.0, 0.42, 0.16) * hot * uK.y, clamp(a * 0.86, 0.0, 0.92)); }',
  '  else if (uPart == 1) { a = vC.x * (1.0 - smoothstep(0.1, 1.0, r)) * (0.35 + 0.9 * n2(vQ * 1.7 + vC.y * 7.0 + uK.x * 0.15)); o = vec4(vec3(0.5, 0.52, 0.56) * a, a); }',
  '  else { if (vC.y > 0.5) { a = vC.x * 0.26 * pow(max(1.0 - r, 0.0), 2.0); o = vec4(vec3(0.3, 0.45, 1.0) * a, 0.0); }',
  '    else { float t = vQ.y * 0.5 + 0.5, x = abs(vQ.x + 0.55 * sin(t * 9.0 + vC.z * 6.28)); a = vC.x * ((1.0 - smoothstep(0.0, 0.4, x)) + 0.5 * exp(-x * 3.0)) * (1.0 - smoothstep(0.75, 1.0, abs(vQ.x))) * (1.0 - t * t); o = vec4(mix(vec3(0.25, 0.4, 1.0), vec3(0.85, 0.92, 1.0), (1.0 - smoothstep(0.0, 0.35, x))) * a, 0.0); } }',
  '}',
].join(NL);
// 打在附近那一下：落點上方一盞燈 [x, y, z, 照多遠, r, g, b]（同 odin-gfx.mjs 的燈；燈會再乘時段色，先除掉）；沒有＝null
export function strikeLamp(strike, ms, ground, tint, calm = false) {
  const k = strike?.kind === 'near' ? boltGlow(ms - strike.at) * (calm ? 0.5 : 1) : 0, L = STORM.lamp; if (!(k > 0.01)) return null;
  return [strike.x + 0.5, -(ground + L.up), strike.y + 0.5, L.reach, ...L.rgb.map((c, i) => c * k / Math.max(0.05, tint[i]))];
}
// gl、glState（odin-gfx.mjs trackGlState）、WebGL（Legacy Utils/WebGL.js）；heightAt(x, z)：世界座標的地面高度（往上為正）
export function installStorm({ gl, glState, WebGL, heightAt = () => 0 }) {
  let quad = null, vao = null, draws = 0, plan = { id: null, list: [] };
  const at = new Float32Array(MAX_PEOPLE * 4), body = new Float32Array(MAX_PEOPLE * 4), lift = new Float32Array(4);
  const make = (vs, fs) => { const p = WebGL.createShaderProgram.call(WebGL, gl, vs, fs), loc = new Map(); return { p, U: n => { if (!loc.has(n)) loc.set(n, gl.getUniformLocation(p, n)); return loc.get(n); } }; };
  function prepare() { // 事件快到之前先編好，第一次打雷才不會頓
    if (quad) return; quad = make(VS, FS); vao = gl.createVertexArray();
  }
  const spot = s => [s.x + 0.5, s.y + 0.5], corners = (x, z, r) => { lift[0] = heightAt(x - r, z - r); lift[1] = heightAt(x + r, z - r); lift[2] = heightAt(x + r, z + r); lift[3] = heightAt(x - r, z + r); };
  const flat = s => { const [x, z] = spot(s); corners(x, z, 1.5); return Math.max(...lift) - Math.min(...lift) < 1.5; }; // 落點周圍是平的才留焦痕：打在屋頂、牆角不留
  return {
    prepare,
    strikes(event) { if (plan.id !== event.id) plan = { id: event.id, list: strikesOf(event) }; return plan.list; }, // 一場只算一次
    // ms 伺服器時刻；strikes＝strikesOf()；people [{ x, z, y 腳底高（往上為正）, half 半寬, top 身高, seed }]，主角第一個（同 odin-gfx-touch 的 24 人名單）；level 平衡器 1～4；calm 減少動態
    // 角色之後呼叫一次。回畫了幾次
    frame({ ms, strikes, people = [], view, proj, level = 1, calm = false }) {
      const T = TIERS[level - 1]; draws = 0; if (!T || !strikes?.length) return 0;
      const now = momentOf(strikes, ms), scars = []; for (let i = now.index - 1; i >= 0 && ms - strikes[i].at < STORM.scorch && scars.length < MAX_SCARS; i--) if (strikes[i].kind === 'near' && flat(strikes[i])) scars.push(strikes[i]);
      const n = Math.min(MAX_PEOPLE, people.length); let sparking = 0;
      for (let i = 0; i < n; i++) { const p = people[i], w = now.omen ? omenAt(now.omen, p.x - 0.5, p.z - 0.5, ms) * (calm ? 0.5 : 1) : 0; at.set([p.x, p.y, p.z, w], i * 4); body.set([p.half ?? 0.45, p.top ?? 1.6, (p.seed ?? i) % 97, 0], i * 4); if (w > 0.01) sparking = i + 1; }
      if (!scars.length && !sparking) return 0;
      prepare();
      const on = [gl.BLEND, gl.DEPTH_TEST, gl.CULL_FACE].map(c => glState.on[c]), func = [...glState.blend], prev = glState.program, mask = glState.depthMask, vaoWas = glState.vao ?? null, set = (c, v) => (v ? gl.enable(c) : gl.disable(c));
      gl.enable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.depthMask(false); gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      const { U } = quad; gl.useProgram(quad.p); gl.bindVertexArray(vao); gl.uniformMatrix4fv(U('uMV'), false, view); gl.uniformMatrix4fv(U('uP'), false, proj); gl.uniform4fv(U('uAt'), at); gl.uniform4fv(U('uBody'), body);
      const draw = (part, count, k) => { gl.uniform1i(U('uPart'), part); gl.uniform4f(U('uK'), ...k); gl.drawArrays(gl.TRIANGLES, 0, count * 6); draws++; };
      const ground = (s, r) => { const [x, z] = spot(s); corners(x, z, r); gl.uniform4f(U('uHit'), x, heightAt(x, z), z, r); gl.uniform4fv(U('uLift'), lift); };
      for (const s of scars) { const e = (ms - s.at) / 1000, left = Math.min(1, (STORM.scorch / 1000 - e) / 20); ground(s, 2.6); draw(PART.scorch, 1, [e, left, s.seed % 89, 1]); if (T.smoke && e < 9) draw(PART.smoke, T.smoke, [e, 0.5, s.seed % 89, 1]); }
      if (sparking) { gl.uniform1i(U('uEach'), T.sparks + 1); draw(PART.spark, sparking * (T.sparks + 1), [(ms / 1000) % 600, 1, 0, 1]); }
      gl.bindVertexArray(vaoWas); gl.useProgram(prev); gl.blendFuncSeparate(...func); gl.depthMask(mask); [gl.BLEND, gl.DEPTH_TEST, gl.CULL_FACE].forEach((c, i) => set(c, on[i]));
      return draws;
    },
    lost() { quad = vao = null; }, // 換了新的 WebGL 環境：下次用到再編
    dispose() { if (!quad) return; gl.deleteProgram(quad.p); gl.deleteVertexArray(vao); quad = vao = null; },
    diagnostics: () => ({ draws, ready: Boolean(quad), strikes: plan.list.length }),
  };
}
