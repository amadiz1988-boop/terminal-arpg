// G8L-211 櫻吹雪、落葉互動的畫面：空中的花瓣繞開人、走過去在背後捲一圈；地上的被撥開、被陣風推著滾；葉堆踢得起來；停久了身上會積。規則在 odin-weather-drift.mjs。
// 事件期間空中的花葉只有這一層（odin-gfx-weather.mjs 那邊的量是 0，只留鋪地）。每一片挑共用圖集的一格（odin-gfx-foliage.mjs，大小也在那裡）；位置全部在頂點著色器用編號算，每格只送一小包數字。
import { FOLIAGE_FS, FOLIAGE_GLSL, LIT_FS, LIT_VS, sunWay } from './odin-gfx-foliage.mjs';
import { DRIFT, bigAt, windAt, windOf } from './odin-weather-drift.mjs';

const NL = JSON.parse('"\\n"'); // a line break the stage bundler does not fold into a literal one (odin-dof.mjs)
export const MAX_PEOPLE = 24, NEAR = 8, BOX = 15, GRID = 40;
const tier = (air, ground, pile, body) => Object.freeze({ air: Object.freeze(air), ground: Object.freeze(ground), pile, body: Object.freeze(body) });
// 平衡器四級：空中幾片（花瓣、葉子；真的葉子只有舊畫法的一半大，靠數量補，一樣只畫一次）、地上幾片、每堆幾片、每人身上最多幾片（花瓣、葉子）。第 4 級整組不畫
export const TIERS = Object.freeze([tier([420, 720], [1300, 1500], 90, [12, 6]), tier([290, 480], [800, 900], 60, [8, 4]), tier([180, 280], [400, 450], 32, [0, 0])]);
const VS = [
  '#version 300 es',
  'precision highp float; precision highp int; uniform mat4 uMV, uP; uniform highp sampler2D uH; uniform ivec4 uN; uniform ivec3 uM; // 各段到第幾片；(每堆幾片, 每人幾片, 前幾個人會撥開花瓣)',
  'uniform float uT, uKind; uniform vec4 uC, uW, uG; // 中心 xz＋高度圖原點；風向 xz、空中與地上被帶了幾格；(最強 0～1, 掃到哪, 陣風, 空中剩幾成)',
  'uniform vec4 uAt[24], uBody[24], uVel[8], uTrail[32], uHeap[10], uKick[10]; // 人 (x, 高, z, 身上幾片)、(半寬, 身高, 掉之前幾片, 掉了幾秒)；速度；痕跡 (x, z, 幾秒前)；葉堆 (x, 高, z, 多滿)、(方向, 踢了幾秒)',
  'out vec2 vQ; out float vA; out vec3 vCol; flat out vec4 vCell;', FOLIAGE_GLSL, LIT_VS,
  'float h1(float n) { n = fract(n * 0.1031); n *= n + 33.33; n *= n + n; return fract(n); }',
  'float h2(vec2 p) { vec3 a = fract(vec3(p.xyx) * 0.1031); a += dot(a, a.yzx + 33.33); return fract((a.x + a.y) * a.z); }',
  'float n2(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y); }',
  'float ground(vec2 p) { vec2 q = clamp(p - uC.zw, vec2(0.0), vec2(38.99)); ivec2 i = ivec2(q); vec2 f = fract(q); return mix(mix(texelFetch(uH, i, 0).r, texelFetch(uH, i + ivec2(1, 0), 0).r, f.x), mix(texelFetch(uH, i + ivec2(0, 1), 0).r, texelFetch(uH, i + ivec2(1, 1), 0).r, f.x), f.y); }',
  'vec2 wrap(vec2 p) { return uC.xy + mod(p - uC.xy + 15.0, 30.0) - 15.0; } // 世界對齊的盒子：鏡頭移動時花瓣不跟著跑',
  'float rim(vec2 p) { vec2 e = abs(p - uC.xy); return 1.0 - smoothstep(12.5, 15.0, max(e.x, e.y)); }',
  'mat2 turn(float a) { float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }',
  'void hide() { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vQ = vec2(0.0); vA = 0.0; vCol = vec3(0.0); vCell = vec4(0.0); vG211Pos = vec3(0.0); }',
  'void part(inout vec3 w, float g, float feel) { // 人把花瓣推開；走動的人在背後捲一小圈',
  '  for (int i = 0; i < uM.z; i++) { vec4 A = uAt[i]; vec2 d = w.xz - A.xz; if (dot(d, d) > 9.0 || w.y > A.y + uBody[i].y + 0.7) continue; float n = max(length(d), 0.02), R = uBody[i].x + 0.5; vec2 v = uVel[i].xy; float s = min(1.0, length(v) / 2.5);',
  '    if (n < R) w.xz += d / n * (R - n) * feel; if (s > 0.1) { vec2 B = A.xz - v / max(length(v), 0.01) * 1.0, k = w.xz - B; float e = exp(-dot(k, k) * 0.9) * s * feel; w.xz = B + turn(2.6 * e * (dot(k, vec2(-v.y, v.x)) > 0.0 ? 1.0 : -1.0)) * k + v * 0.14 * e; w.y += 0.55 * e; } }',
  '}',
  'void ring(inout vec3 w, inout float a, float r0, float r1, float r2) { // 最強的一瞬：花瓣繞著主角由下往上捲，中間留空、看得到人。換位置的那一瞬是透明的',
  '  if (uG.x <= 0.5) { a *= 1.0 - smoothstep(0.0, 0.5, uG.x); return; } float h = fract(r2 + uG.y * 0.9), R = 1.6 + 0.9 * r0 + 1.1 * h, th = 6.2832 * (r1 + uG.y * (2.2 - 0.6 * r0)); vec2 p = uAt[0].xz + R * vec2(cos(th), sin(th)); w = vec3(p.x, ground(p) + 0.1 + h * 4.6, p.y); a = smoothstep(0.5, 1.0, uG.x) * smoothstep(0.0, 0.06, h) * (1.0 - smoothstep(0.7, 1.0, h));',
  '}',
  'void main() {',
  '  int c = gl_VertexID % 6, id = gl_VertexID / 6; vec2 q = vec2(c == 1 || c == 2 || c == 4 ? 1.0 : -1.0, c == 2 || c == 4 || c == 5 ? 1.0 : -1.0);',
  '  float f = float(id), r0 = h1(f + 0.5), r1 = h1(f * 1.7 + 11.0), r2 = h1(f * 2.3 + 37.0), r3 = h1(f * 3.1 + 71.0), leaf = uKind, a = 1.0, up = 1.0, size; int pick = leafPick(h1(f * 6.1 + 23.0), leaf > 0.5, id >= uN.x && id < uN.z); size = leafHalf(pick, r2); vec3 w; bool stick = false; vec2 body = vec2(0.0);',
  '  if (id < uN.x) { // 空中',
  '    float bunch = floor(f / 7.0), b0 = h1(bunch * 1.9 + 3.0); if (leaf > 0.5) { r0 = b0; r1 = h1(bunch * 2.7 + 5.0); r3 = h1(bunch * 3.7 + 9.0); } // 葉子七片一群，一起飄一起到',
  '    float top = mix(10.0, 7.0, leaf), v = mix(mix(1.3, 2.1, r3), mix(1.2, 2.2, r3), leaf), t = uT * v / top + r0, n = floor(t), u = fract(t); vec2 id2 = vec2(mix(f, bunch, leaf), n), home = 30.0 * vec2(h2(id2), h2(id2.yx + vec2(7.0, 0.0)));',
  '    w = vec3(wrap(home + uW.xy * uW.z * (0.75 + 0.5 * r1)), 0.0).xzy; w.xz += mix(0.55, 0.45, leaf) * vec2(sin(uT * 2.1 + r2 * 40.0), cos(uT * 1.6 + r1 * 40.0)); float g = ground(w.xz); w.y = g + top * (1.0 - u) + 0.05;',
  '    a = smoothstep(0.0, 0.1, u) * (1.0 - smoothstep(0.93, 1.0, u)) * rim(w.xz) * smoothstep(r3 - 0.08, r3 + 0.02, uG.w);',
  '    if (leaf > 0.5 && uG.x > 0.0) { // 葉牆：整群改排成一道往前掃的牆。換位置的那一瞬是透明的',
  '      if (uG.x > 0.5) { vec2 s = vec2(-uW.y, uW.x); float h = pow(r2, 1.7) * 5.0; vec2 p = uC.xy + uW.xy * (mix(-12.0, 12.0, uG.y) + (r0 - 0.5) * 3.0 - h * 0.25 + 0.6 * sin(uT * 5.0 + r1 * 30.0)) + s * (r1 - 0.5) * 15.0; w = vec3(p.x, ground(p) + 0.1 + h + 0.35 * sin(uT * 6.0 + r3 * 40.0), p.y); a = smoothstep(0.5, 1.0, uG.x); } else a *= 1.0 - smoothstep(0.0, 0.5, uG.x); }',
  '    if (leaf < 0.5 && uG.x > 0.0) ring(w, a, r0, r1, r2);',
  '    part(w, g, 1.0);',
  '  } else if (id < uN.y) { // 地上',
  '    vec2 home = 30.0 * vec2(r0, r1) + 30.0 * vec2(h1(f * 5.3), h1(f * 7.9)), p = wrap(home + uW.xy * uW.w * (0.6 + 0.8 * r3)); float thick = n2(home * 0.33); a = rim(p) * smoothstep(0.28, 0.55, thick + 0.5 * r2 - 0.12); up = 0.0; float hop = 0.0;',
  '    for (int i = 0; i < 32; i++) { vec4 T = uTrail[i]; vec2 d = p - T.xy; float n2_ = dot(d, d); if (n2_ > 1.44 || T.z > 23.9) continue; float n = max(sqrt(n2_), 0.02), k = 1.0 - smoothstep(12.0, 24.0, T.z), y = min(1.0, T.z), air = sin(3.1416 * y) * (1.2 - n); p += d / n * max(0.85 - n, 0.0) * k * min(1.0, y * 1.8) + vec2(-d.y, d.x) / n * 0.3 * air; hop = max(hop, air * (0.35 + 0.65 * r2) * mix(1.0, 0.7, leaf)); } // 走過去：腳邊的捲起來轉一下，一秒後落到兩旁',
  '    if (r3 > 0.75) { vec4 T = uTrail[(id - uN.x) % 32]; if (T.z < 3.0) { float y = min(1.0, T.z / (0.9 + 0.5 * r2)), th = 6.2832 * r1 + 2.6 * y; p = T.xy + (0.2 + 0.7 * r0) * (0.6 + 0.7 * y) * vec2(cos(th), sin(th)); hop = sin(3.1416 * y) * (0.3 + 1.1 * r2) * mix(1.0, 0.65, leaf); a = rim(p); size *= smoothstep(0.0, 0.08, T.z) * (1.0 - smoothstep(2.6, 3.0, T.z)); } } // 四分之一跟著腳步：每一步帶起幾片，轉半圈、落在身後',
  '    hop += uG.z * mix(0.12, 0.42, leaf) * abs(sin(uT * (5.0 + 4.0 * r3) + r0 * 30.0)) * step(0.3, r2); w = vec3(p.x, 0.0, p.y); float g = ground(p); w.y = g + 0.03 + hop; if (leaf < 0.5 && uG.x > 0.0 && r3 < 0.45) { ring(w, a, r0, fract(r1 * 7.0 + r2), fract(r2 * 5.0 + r0)); hop += uG.x; } up = min(1.0, hop * 4.0); part(w, g, up); // 將近一半的落花一起捲上去',
  '  } else if (id < uN.z) { // 葉堆：被踢到就往那個方向炸開，之後慢慢聚回來',
  '    int j = (id - uN.y) / uM.x; vec4 H = uHeap[j], K = uKick[j]; float rr = pow(r0, 0.75), th = 6.2832 * r1, s = min(1.0, K.z / (0.8 + 0.9 * r2)), full = smoothstep(r3 * 0.7 + 0.13, r3 * 0.7 + 0.3, H.w); vec2 home = H.xz + rr * 1.3 * vec2(cos(th), sin(th));',
  '    vec2 fly = home + K.xy * (0.3 + 5.0 * r3) + vec2(-K.y, K.x) * (r1 - 0.5) * 6.0, p = mix(mix(home, fly, 1.0 - (1.0 - s) * (1.0 - s)), home, full); float pile = (1.0 - rr) * 0.7 * r2; w = vec3(p.x, 0.0, p.y);',
  '    w.y = ground(p) + 0.04 + pile * mix(1.0 - s, 1.0, full) + 4.0 * (0.7 + 2.7 * r2) * s * (1.0 - s) * (1.0 - full); up = max((1.0 - full) * sin(3.1416 * s), 0.28 * step(0.02, pile));',
  '  } else { // 身上',
  '    int m = (id - uN.z) / uM.y, j = (id - uN.z) % uM.y; vec4 A = uAt[m], B = uBody[m]; float n = float(j); bool on = n < A.w; if (!on && (n >= B.z || B.w > 1.1)) { hide(); return; }',
  '    float side = j % 2 == 0 ? 1.0 : -1.0; body = j < (leaf > 0.5 ? 3 : 5) ? vec2((n - mix(2.0, 1.0, leaf)) * mix(0.15, 0.24, leaf), mix(0.93, 0.99, leaf) - 0.028 * (n - 2.0) * (n - 2.0) * (1.0 - leaf)) : vec2(side * (0.2 + 0.05 * h1(n + f)), 0.57 - 0.018 * (n - 5.0) * (1.0 - leaf)); body = vec2(body.x * B.x * 2.0, body.y * B.y); if (!on) { body += vec2(side * 0.5 * B.w, -B.y * 0.9 * B.w * B.w + 0.2 * sin(B.w * 9.0)); a = 1.0 - smoothstep(0.8, 1.1, B.w); } w = A.xyz; stick = true; size *= mix(0.95, 0.62, leaf); up = 0.0;',
  '  }',
  '  if (a <= 0.01) { hide(); return; }',
  '  litAt(w, stick ? w.y : ground(w.xz)); float fade = a, spin = uT * (1.6 + 2.6 * r3) * (1.0 + 1.5 * uG.x) + r0 * 6.2832, flat_ = mix(1.0, 0.25 + 0.75 * abs(cos(spin)), up); vec2 e = turn(r1 * 6.2832 + up * uT * (0.5 + r2)) * (q * vec2(flat_, 1.0)) * size;',
  '  if (stick) { vec4 v = uMV * vec4(w.x, -w.y, w.z, 1.0); vec3 y = normalize((uMV * vec4(0.0, -1.0, 0.0, 0.0)).xyz); v.xyz += y * body.y + vec3(body.x + e.x, e.y, 0.14); gl_Position = uP * v; }',
  '  else { w.y += size * up; vec3 lay = (uMV * vec4(e.x, 0.0, e.y, 0.0)).xyz; gl_Position = uP * (uMV * vec4(w.x, -w.y, w.z, 1.0) + vec4(mix(lay, vec3(e, 0.0), up), 0.0)); gl_Position.z -= 0.0004 * gl_Position.w * (1.0 - up); } // 平躺到立起連著轉；離地就抬高半片，下緣不會被地面切成直線',
  '  if (!stick) fade *= smoothstep(1.7, 2.3, gl_Position.w); // 太靠近鏡頭的淡掉，不擋畫面',
  '  float r4 = h1(f * 4.3 + 5.0), shade = mix(1.0, cos(spin) > 0.0 ? 1.0 : 0.78, up) * mix(0.8, 1.0, max(up, r3)); vCol = shade * leafTone(r4); vCell = uCell[pick]; vQ = q; vA = fade;',
  '}',
].join(NL);
const FS = [
  '#version 300 es',
  'precision highp float; in vec2 vQ; in float vA; in vec3 vCol; flat in vec4 vCell; out vec4 o; uniform vec3 uTint; uniform float uKind;', FOLIAGE_FS, LIT_FS,
  'void main() { vec4 c = leafAt(vCell, vQ, max(length(dFdx(vQ)), length(dFdy(vQ)))); float a = c.a * vA; if (a < 0.02) discard; o = vec4(foliageLit(c.rgb, vCol, uKind > 0.5) * uTint * a, a); }',
].join(NL);

// gl、glState（odin-gfx.mjs trackGlState）、WebGL（Legacy Utils/WebGL.js）；light：gfx.shadowLight，和地面同一份光；heightAt(x, z)：世界座標的地面高度（往上為正）
export function installDrift({ gl, glState, WebGL, foliage, light = null, heightAt = () => 0 }) {
  let program = null, vao = null, height = null, key = null, flakes = 0, uploads = 0; const loc = new Map(), U = n => { if (!loc.has(n)) loc.set(n, gl.getUniformLocation(program, n)); return loc.get(n); };
  const at = new Float32Array(MAX_PEOPLE * 4), body = new Float32Array(MAX_PEOPLE * 4), vel = new Float32Array(NEAR * 4), trail = new Float32Array(DRIFT.trail * 4), heap = new Float32Array(DRIFT.piles * 4), kick = new Float32Array(DRIFT.piles * 4), grid = new Float32Array(GRID * GRID);
  function prepare() { if (program) return; program = WebGL.createShaderProgram.call(WebGL, gl, VS, FS); loc.clear(); vao = gl.createVertexArray(); height = gl.createTexture(); key = null; }
  return {
    prepare,
    // ms 伺服器時刻；event 氣象排程那一筆（kind petals／leaves）；gusts＝gustsOf(event)；state＝createDrift()（呼叫的人先 step）；people [{ id, x, z, y 腳底高, half, top, bare 身上不積（怪物） }] 主角第一個；center 主角的世界座標；tint 這張圖的光色
    frame({ ms, event, gusts, state, people = [], view, proj, center, tint = [1, 1, 1], strength = 1, level = 1, calm = false }) {
      const T = TIERS[level - 1]; if (!T || !(strength > 0)) return 0; prepare(); if (!foliage.want()) return 0; // 圖集還沒到
      const leaf = event.kind === 'leaves' ? 1 : 0, wind = windAt(event, ms), big = calm ? { env: 0, go: 0 } : bigAt(gusts, ms), way = windOf(event), half = calm ? 0.5 : 1, n = Math.min(MAX_PEOPLE, people.length), piles = leaf ? Math.min(DRIFT.piles, state.heaps.length) : 0;
      const air = Math.round(T.air[leaf] * half * strength), ground = air + Math.round(T.ground[leaf] * half * strength), heaps = ground + piles * T.pile, total = heaps + n * T.body[leaf], ox = Math.floor(center[0] / 4) * 4 - 18, oz = Math.floor(center[1] / 4) * 4 - 18; flakes = total;
      for (let i = 0; i < n; i++) { const p = people[i], m = state.of(p.id), o = i * 4; at[o] = p.x; at[o + 1] = p.y; at[o + 2] = p.z; at[o + 3] = p.bare ? 0 : m?.load ?? 0; body[o] = p.half ?? 0.45; body[o + 1] = p.top ?? 1.8; body[o + 2] = p.bare ? 0 : m?.was ?? 0; body[o + 3] = Math.min(9, m?.fall ?? 9); if (i < NEAR) { vel[o] = m?.vx ?? 0; vel[o + 1] = m?.vz ?? 0; } }
      trail.fill(99); for (const t of state.trail) { trail[t.slot * 4] = t.x; trail[t.slot * 4 + 1] = t.z; trail[t.slot * 4 + 2] = t.age; } // 每一步固定一格，跟著它飛的花葉才不會跳
      for (let i = 0; i < piles; i++) { const h = state.heaps[i], o = i * 4; heap[o] = h.x; heap[o + 1] = 0; heap[o + 2] = h.z; heap[o + 3] = h.full; kick[o] = h.dx; kick[o + 1] = h.dz; kick[o + 2] = Math.min(9, h.age); }
      const on = [gl.BLEND, gl.DEPTH_TEST, gl.CULL_FACE].map(c => glState.on[c]), func = [...glState.blend], prev = glState.program, mask = glState.depthMask, vaoWas = glState.vao ?? null, unit = glState.unit, set = (c, v) => (v ? gl.enable(c) : gl.disable(c));
      gl.activeTexture(gl.TEXTURE12); const texWas = glState.tex2d.get(gl.TEXTURE12) ?? null, leafWas = glState.tex2d.get(gl.TEXTURE11) ?? null; gl.bindTexture(gl.TEXTURE_2D, height);
      if (key !== `${ox},${oz}`) { key = `${ox},${oz}`; uploads++; for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) grid[y * GRID + x] = heightAt(ox + x, oz + y); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, GRID, GRID, 0, gl.RED, gl.FLOAT, grid); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); } // 走 4 格才重送一次
      gl.enable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.depthMask(false); gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE); gl.useProgram(program); light?.uniforms(program); gl.uniform2f(U('uSunWay'), ...sunWay(light?.sun)); gl.bindVertexArray(vao);
      gl.uniformMatrix4fv(U('uMV'), false, view); gl.uniformMatrix4fv(U('uP'), false, proj); gl.uniform1i(U('uH'), 12); gl.uniform4i(U('uN'), air, ground, heaps, total); gl.uniform3i(U('uM'), T.pile, Math.max(1, T.body[leaf]), Math.min(NEAR, n)); gl.uniform1f(U('uT'), Math.max(0, ms - event.phases.announce) / 1000); gl.uniform1f(U('uKind'), leaf); gl.uniform3f(U('uTint'), ...tint);
      gl.uniform4f(U('uC'), center[0], center[1], ox, oz); gl.uniform4f(U('uW'), way[0], way[1], wind.air, wind.slide); gl.uniform4f(U('uG'), big.env, big.go, calm ? wind.now * 0.5 : wind.now, Math.max(wind.amount, big.env));
      gl.uniform4fv(U('uAt'), at); gl.uniform4fv(U('uBody'), body); gl.uniform4fv(U('uVel'), vel); gl.uniform4fv(U('uTrail'), trail); gl.uniform4fv(U('uHeap'), heap); gl.uniform4fv(U('uKick'), kick);
      foliage.bind(U); gl.drawArrays(gl.TRIANGLES, 0, total * 6); gl.bindTexture(gl.TEXTURE_2D, leafWas); gl.activeTexture(gl.TEXTURE12);
      gl.bindTexture(gl.TEXTURE_2D, texWas); gl.activeTexture(unit); gl.bindVertexArray(vaoWas); gl.useProgram(prev); gl.blendFuncSeparate(...func); gl.depthMask(mask); [gl.BLEND, gl.DEPTH_TEST, gl.CULL_FACE].forEach((c, i) => set(c, on[i]));
      return 1;
    },
    contextRestored() { program = vao = height = key = null; }, // 換了新的 WebGL 環境：下次用到再編
    dispose() { if (!program) return; gl.deleteProgram(program); gl.deleteVertexArray(vao); gl.deleteTexture(height); program = vao = height = key = null; },
    diagnostics: () => ({ flakes, uploads, ready: Boolean(program) }),
  };
}
