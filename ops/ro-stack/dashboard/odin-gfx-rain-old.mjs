// 12/25 以前的雨（以主角為中心的三個盒子，g211-gfx-rain R4）。兩個地方用：遊戲網址 ?rain=old 退回（只退雨；水窪照新的，雙環還是對得上），免登入測試頁 ?ab=rainfill 在手機上量「以前的雨／現在的雨／不下雨」各要幾毫秒。
// 著色器與送參數照當時的 odin-gfx-rain.mjs 原樣；沒變的規則（滴數、漸變、毛毛雨、水窪遮罩）從現在那支拿。手機量完、使用者看過就可以刪：這支、odin-gfx.mjs 的 rainOld、phone-lab.mjs 的 rainswap、rainnone。
import { PUDDLE_GLSL, PUDDLE_UV, RAIN, RAIN_FS, RAIN_TIERS, drizzleLite, rainAlpha, rainDrops, ringScale } from './odin-gfx-rain.mjs';

const NL = JSON.parse('"\\n"'), L = [
  { weight: 0.55, speed: [14, 22], width: [1.6, 2.4], alpha: 0.42, box: 22, top: [14, 24], ring: 0.2 },
  { weight: 0.3, speed: [22, 34], width: [2.4, 3.4], alpha: 0.55, box: 15, top: [16, 28], ring: 0.28 },
  { weight: 0.15, speed: [34, 50], width: [3.2, 4.6], alpha: 0.7, box: 9, top: [20, 32], ring: 0.36 },
], f = x => Number(x).toFixed(4), arr = pick => `float[3](${L.map(l => f(pick(l))).join(', ')})`;
const VS = [
  '#version 300 es',
  'precision highp float; precision highp int; precision highp sampler2D;',
  'uniform mat4 uMV; uniform mat4 uP;',
  'uniform vec4 uT; // (秒, 風 x 格/秒, 風 z 格/秒, 雨絲透明度倍率)',
  'uniform vec4 uC; // (主角 x, 主角 z, 每參考像素幾個裝置像素, 鏡頭緯度)',
  'uniform vec2 uV; // 畫布寬高（裝置像素）',
  'uniform vec4 uTier; // (彈起水珠機率, 遠層出環, 水窪雙環, 水花環額外放大：近鏡頭 0、廣角 0.5)',
  'uniform sampler2D uSurf; uniform ivec2 uGrid; uniform sampler2D uNoise; uniform float uWet; // uWet：水窪水位（odin-gfx-sky pool）',
  'uniform float uLite; // 毛毛雨程度（drizzleLite）：雨絲細、短，小環少',
  PUDDLE_GLSL,
  'out vec2 vQ; out float vA; flat out int vKind;',
  'uint hu(uint x) { x ^= x >> 16; x *= 0x7feb352dU; x ^= x >> 15; x *= 0x846ca68bU; x ^= x >> 16; return x; }',
  'float hf(uint x) { return float(hu(x) >> 8) / 16777216.0; }',
  `const float W0 = ${f(L[0].weight)}, W1 = ${f(L[0].weight + L[1].weight)};`,
  `const float SP0[3] = ${arr(l => l.speed[0])}, SP1[3] = ${arr(l => l.speed[1])}, WD0[3] = ${arr(l => l.width[0])}, WD1[3] = ${arr(l => l.width[1])};`,
  `const float AL[3] = ${arr(l => l.alpha)}, BX[3] = ${arr(l => l.box)}, TP0[3] = ${arr(l => l.top[0])}, TP1[3] = ${arr(l => l.top[1])}, RG[3] = ${arr(l => l.ring)};`,
  `const float EXPO = 0.0750, LG = ${f(RAIN.life.ground)}, LR = ${f(RAIN.life.roof)}, LP = ${f(RAIN.life.puddle)}, LD = ${f(RAIN.life.droplet)};`,
  'vec4 clipOf(vec2 xz, float up) { return uP * uMV * vec4(xz.x, -up, xz.y, 1.0); } // 世界座標 y 往下為正（Legacy）',
  'void hide() { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vA = 0.0; vQ = vec2(0.0); vKind = 0; }',
  'void main() {',
  '  int id = gl_VertexID, part = (id % 30) / 6, c = id % 6; uint ui = uint(id / 30) * 16u;',
  '  vec2 q = c == 0 ? vec2(-1.0, -1.0) : c == 1 ? vec2(1.0, -1.0) : c == 2 ? vec2(1.0, 1.0) : c == 3 ? vec2(-1.0, -1.0) : c == 4 ? vec2(1.0, 1.0) : vec2(-1.0, 1.0);',
  '  float r0 = hf(ui), r1 = hf(ui + 1u), r2 = hf(ui + 2u), r3 = hf(ui + 3u), r4 = hf(ui + 4u), r5 = hf(ui + 5u);',
  '  int l = r0 < W0 ? 0 : r0 < W1 ? 1 : 2;',
  '  float v = mix(SP0[l], SP1[l], r1), top = mix(TP0[l], TP1[l], r2), fall = top / v, P = fall * (1.12 + 0.2 * r3);',
  '  float ph = uT.x / P + r4, cyc = floor(ph), cp = fract(ph);',
  '  float k = part == 0 ? cyc : cyc - 1.0; uint s = hu(ui + 7u + uint(max(k + 1.0, 0.0)) * 0x9e3779b9U);',
  '  float B = BX[l]; vec2 o = uC.xy - B, land = o + mod(vec2(hf(s), hf(s + 1u)) * 2.0 * B - o, 2.0 * B);',
  '  vec2 S = texelFetch(uSurf, clamp(ivec2(floor(land)), ivec2(0), uGrid - 1), 0).rg; // (落點面高度, 屋頂／樹冠)',
  '  vec2 wind = uT.yz;',
  '  if (part == 0) { // 雨絲：頭＝這一刻的位置，尾＝曝光時間之前的位置（動態模糊）',
  '    float tau = (1.0 - cp) * P; if (tau > fall) { hide(); return; }',
  '    float t2 = min(tau + EXPO * (1.0 - ' + f(1 - RAIN.lite.length) + ' * uLite), fall);',
  '    vec4 a = clipOf(land - wind * tau, S.x + v * tau), b = clipOf(land - wind * t2, S.x + v * t2);',
  '    if (a.w < 0.5 || b.w < 0.5) { hide(); return; }',
  '    vec2 d = (a.xy / a.w - b.xy / b.w) * uV * 0.5; float n = length(d); vec2 dir = n > 1e-3 ? d / n : vec2(0.0, -1.0), side = vec2(-dir.y, dir.x);',
  '    float w = mix(WD0[l], WD1[l], r5) * uC.z * (1.0 - ' + f(1 - RAIN.lite.width) + ' * uLite); vec4 p = q.y < 0.0 ? a : b;',
  '    vec2 off = (side * q.x * w * 0.5 + dir * -q.y * w * 0.5) / (uV * 0.5) * p.w;',
  '    gl_Position = p + vec4(off, 0.0, 0.0); vQ = q; vKind = 0;',
  '    vA = AL[l] * uT.w * smoothstep(0.0, 0.12, (fall - tau) / fall) * (0.9 + 0.1 * sin(uT.x * 9.0 + r5 * 40.0)); // 原廠依落下進度淡入（:1034）＋微閃（:1044）',
  '    return;',
  '  }',
  '  float age = cp * P; bool roof = S.y > 0.5;',
  '  float pud = roof || uTier.z < 0.5 ? 0.0 : g211Pud(textureLod(uNoise, land * ' + PUDDLE_UV + ', 0.0).g - S.y, uWet); // 和地面水窪同一張起伏圖、同一個式子（R4）',
  '  bool big = pud > 0.5;',
  '  if (part <= 2) { // 貼地水花環（水窪：兩圈，第二圈晚 0.3）',
  '    float life = big ? LP : roof ? LR : LG, u = age / life - (part == 2 ? 0.3 : 0.0);',
  '    if ((part == 2 && !big) || (l == 0 && uTier.y < 0.5) || u <= 0.0 || u >= 1.0 || hf(s + 9u) < ' + f(RAIN.lite.rings) + ' * uLite) { hide(); return; } // 毛毛雨小環少一半',
  '    float R = RG[l] * (1.0 + uTier.w) * (big ? 1.7 : roof ? 0.7 : 1.0) * (0.8 + 0.4 * r5) * (0.25 + 0.95 * sqrt(u));',
  '    gl_Position = clipOf(land + q * R, S.x + 0.02); gl_Position.z -= 0.02 / uC.w; // 往鏡頭推一點深度：照原廠 MagicTarget.vs（同影子 SHADOW_VS）',
  '    vQ = q; vKind = 1; vA = (big ? 0.55 : 0.75) * (1.0 - u) * (1.0 - u); return;',
  '  }',
  '  // 彈起的小水珠（皇冠濺水，Lagarde）：落地點往外拋物線，屋頂上彈得多一點',
  '  uint sd = s + uint(part) * 11u; float u = age / LD;',
  '  if (hf(sd + 3u) >= uTier.x * (roof ? 1.4 : 1.0) * (1.0 - uLite) || u >= 1.0 || l == 0) { hide(); return; } // 毛毛雨不彈水珠',
  '  float th = 6.2832 * hf(sd + 4u), hs = (0.7 + 0.9 * hf(sd + 5u)) * (0.6 + 0.3 * float(l)), up = (2.2 + 1.6 * hf(sd + 6u)) * (0.7 + 0.25 * float(l));',
  '  float y = up * age - 11.0 * age * age; if (y < 0.0) { hide(); return; } // 重力 22 格/秒²（和原廠雨速同一個誇張比例）',
  '  vec4 p = clipOf(land + vec2(cos(th), sin(th)) * hs * age, S.x + y); if (p.w < 0.5) { hide(); return; }',
  '  float w = (1.2 + 0.6 * float(l)) * uC.z;',
  '  gl_Position = p + vec4(q * w * 0.5 / (uV * 0.5) * p.w, 0.0, 0.0); vQ = q; vKind = 2; vA = 0.8 * (1.0 - u);',
  '}',
].join(NL);
const FS = RAIN_FS.replace('smoothstep(0.4, 1.0, abs(vQ.x))', 'smoothstep(0.25, 1.0, abs(vQ.x))');

// 網址 ?rain=old 退回、?rain=new 再打開，記在這支裝置上（同 odin-gfx-touch.mjs touchChoice）。回 true＝用以前的雨
export function rainOld(search = globalThis.location?.search ?? '', store = null) {
  let q = null; try { q = new URLSearchParams(search).get('rain'); store ??= globalThis.localStorage; } catch { /* 沒有網址、不給存（無痕） */ }
  try { if (q === 'old' || q === 'new') store.setItem('g8l-rain', q); else q = store.getItem('g8l-rain'); } catch { /* 存不了：只照網址 */ }
  return q === 'old';
}
// 第一個參數：odin-gfx.mjs 給雨的那幾樣（gfx.rain.kit）；rain：現在那支。回傳的函式取代 rain.frame：雨量漸變、頭上最高面照樣由現在那支算（給它一份沒有鏡頭的計畫，它只算不畫），這裡只負責畫
export function oldRain({ gl, glState, WebGL, noise }, rain) {
  const count = rain.frame, prog = WebGL.createShaderProgram.call(WebGL, gl, VS, FS), vao = gl.createVertexArray(), loc = new Map(), U = name => { if (!loc.has(name)) loc.set(name, gl.getUniformLocation(prog, name)); return loc.get(name); };
  return plan => {
    count(plan && { ...plan, view: null }); const t = performance.now(), amount = rain.amount(), S = rain.surface();
    const n = plan ? Math.round(rainDrops(plan.tier, amount, plan.burst) * (plan.share ?? 1)) : 0; if (!S || !n || !plan.view || !plan.proj || !plan.center) return 0;
    const T = RAIN_TIERS[plan.tier], cw = gl.canvas.width, ch = gl.canvas.height;
    const blend = gl.isEnabled(gl.BLEND), depth = gl.isEnabled(gl.DEPTH_TEST), func = [...glState.blend], prev = glState.program, mask = glState.depthMask;
    gl.useProgram(prog); gl.bindVertexArray(vao); gl.uniformMatrix4fv(U('uMV'), false, plan.view); gl.uniformMatrix4fv(U('uP'), false, plan.proj);
    gl.uniform4f(U('uT'), (t / 1000) % 3600, plan.wind[0], plan.wind[1], rainAlpha(amount)); gl.uniform4f(U('uC'), plan.center[0], plan.center[1], ch / 844, plan.lat || 60); gl.uniform2f(U('uV'), cw, ch);
    gl.uniform4f(U('uTier'), T.droplets, T.farRings, T.puddle, ringScale(plan.zoom) - 1); gl.uniform2i(U('uGrid'), S.grid[0], S.grid[1]); gl.uniform1f(U('uWet'), plan.puddle ?? 0); gl.uniform1f(U('uLite'), drizzleLite(amount)); gl.uniform3f(U('uG211PTint'), ...(plan.tint ?? [1, 1, 1]));
    gl.activeTexture(gl.TEXTURE10); gl.bindTexture(gl.TEXTURE_2D, S.tex); gl.uniform1i(U('uSurf'), 10); gl.activeTexture(gl.TEXTURE11); gl.bindTexture(gl.TEXTURE_2D, noise); gl.uniform1i(U('uNoise'), 11); gl.activeTexture(gl.TEXTURE0);
    gl.enable(gl.DEPTH_TEST); gl.depthMask(false); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE); gl.drawArrays(gl.TRIANGLES, 0, n * 30);
    gl.bindVertexArray(null); gl.blendFuncSeparate(...func); gl.useProgram(prev); gl.depthMask(mask); if (!depth) gl.disable(gl.DEPTH_TEST); if (!blend) gl.disable(gl.BLEND);
    return n;
  };
}
