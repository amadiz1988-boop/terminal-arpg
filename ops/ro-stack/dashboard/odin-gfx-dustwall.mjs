// G8L-211 氣象三：沙塵暴牆（haboob）。真實樣貌照 docs/WEATHER_REFERENCE_RESEARCH.md 第 5 節：一面推進的牆，不是整片黃霧；牆頭像浪頭往前翻、底部最濃；
// 牆後是均勻塵霧，能見度降到近零，太陽變成暗紅圓盤。只有畫面，不碰數值。
// 做法：一次 drawArrays 畫一面弧形網格（頂點讀雜訊表把牆面推成一團一團，紋理往上捲過牆頭），一次畫完近處沙粒與低空塵流。共 2 次、不下載任何東西。
// 牆到了之後不再畫牆，改由 dustAir() 給的霧色、能見度、曝光、太陽顏色接手（接的人把它混進 Legacy 的霧），所以人在牆裡時反而最省。
import { FS_COMMON, HEAD, LOOP, VS_COMMON, eyeOf, funnelLevel, kit, noiseTexture, progressOf, smooth, turns } from './odin-gfx-funnel.mjs';
const NL = JSON.parse('"\\n"'), mix = (a, b, t) => a + (b - a) * t, clamp = x => Math.min(1, Math.max(0, x));
// width、height 牆寬高（格）；ahead 開始時牆離事件地點多遠、behind 結束時走過頭多遠、cross 進度多少時剛好到事件地點；soil 沙色（事件可用 event.soil 換）。
export const WALL = Object.freeze({ width: 300, height: 38, ahead: 170, behind: 150, cross: 0.46, soil: Object.freeze([0.74, 0.55, 0.36]), roll: 0.045 });
// 三級降級＋第 4 級（粒子 0）。cols×rows 牆的格數、grains 沙粒、wisps 低空塵流、fine 第二層雜訊。
export const DUST_TIERS = Object.freeze([
  Object.freeze({ cols: 72, rows: 22, grains: 620, wisps: 16, fine: 1 }), Object.freeze({ cols: 56, rows: 18, grains: 380, wisps: 9, fine: 1 }),
  Object.freeze({ cols: 40, rows: 14, grains: 180, wisps: 4, fine: 0 }), Object.freeze({ cols: 28, rows: 10, grains: 0, wisps: 0, fine: 0 }),
]);
// 這一刻的樣子：tall 牆長多高、dense 多濃、alpha 整體。形成時由低變高，減弱時變矮變淡。
export function dustLook(strength, u) {
  const s = clamp(Number(strength) || 0);
  if (!(s > 0) || !(u >= 0 && u < 1)) return null;
  const weak = smooth(0.62, 0.95, u);
  return { alpha: smooth(0, 0.2, s) * smooth(0, 0.07, u) * (1 - smooth(0.86, 0.998, u)), tall: mix(0.7, 1, s) * mix(0.45, 1, smooth(0, 0.24, u)) * (1 - 0.45 * weak), dense: mix(0.6, 1, s) * (1 - 0.5 * weak) };
}
// 牆腳正中在哪、往哪裡推進。
export function dustWallAt(event, now) {
  const u = event ? progressOf(event, now) : null;
  if (u === null) return null;
  const [wx, wz] = event.wind ?? [1, 0], n = Math.hypot(wx, wz) || 1, dir = [wx / n, wz / n], C = WALL.cross;
  const gone = u < C ? -WALL.ahead * (1 - u / C) : WALL.behind * (u - C) / (1 - C);
  return { u, dir, pos: [event.pos[0] + dir[0] * gone, event.pos[1] + dir[1] * gone] };
}
// 正＝牆還沒到、負＝已經在牆後（格）。
export const signedDistance = (wall, [x, z]) => (x - wall.pos[0]) * wall.dir[0] + (z - wall.pos[1]) * wall.dir[1];
// 站在 at（主角或鏡頭的 [x, z]）這一刻的空氣。沒有沙塵暴＝null（接的人什麼都不用改）。
// cover 天空被牆遮掉幾成（影子照它淡掉，人還沒進牆就沒有清楚的影子）；fresh 牆剛過的那一陣 0～1（最暗、看不遠，之後好幾分鐘才慢慢亮回來）；visibility 看得到幾格；fog 直接當 Legacy 的霧用；amount 該混進去多少；exposure 曝光倍率；sun { color, dim }：太陽顏色與剩多少光；inside 0～1 在牆裡的程度。
export function dustAir(event, now, at) {
  const wall = dustWallAt(event, now), look = wall && dustLook(event.strength, wall.u);
  if (!look || !(look.alpha > 0) || !at) return null;
  const d = signedDistance(wall, at), a = look.alpha, near = smooth(150, 8, d) * a, inside = smooth(36, 12, d) * a, fresh = smooth(40, 22, d) * (1 - 0.8 * smooth(-4, -30, d)) * a, cover = smooth(0.4, 1.02, Math.atan2(WALL.height * look.tall, Math.max(1, d - 14))) * a, tail = 1 - 0.45 * smooth(-40, -170, d), soil = event.soil ?? WALL.soil;
  const shade = d > 0 ? Math.max(fresh, cover) : fresh; // 牆還沒到，牆腳那一帶已經在它的影子裡
  const visibility = Math.exp(mix(mix(Math.log(420), Math.log(150), near), Math.log(mix(24, 11, fresh) / Math.max(0.35, look.dense * tail)), inside)), exposure = 1 - 0.1 * near - 0.36 * inside * tail;
  const early = [1, 0.95, 0.86], low = [1, 0.78, 0.52], red = [0.62, 0.15, 0.06], tone = early.map((c, i) => mix(mix(c, low[i], near), red[i], inside * tail));
  return { distance: d, inside, cover, fresh, amount: Math.max(near * 0.55, inside), visibility, exposure, fog: { rgb: soil.map((c, i) => c * mix(1, mix([0.86, 0.78, 0.68][i], [0.63, 0.6, 0.72][i], shade), Math.max(inside, shade))), near: visibility * mix(0.35, 0.04, inside), far: visibility }, sun: { color: tone, dim: 1 - 0.25 * near - 0.6 * inside * tail } };
}

export const WALL_VS = [
  HEAD, VS_COMMON,
  'uniform sampler2D uN; uniform vec4 uO; uniform vec4 uW; uniform vec4 uS; uniform ivec2 uM; // (x, z, 地面, 高)、(推進方向 x, z, 半寬, 0)、捲動、(幾欄, 幾列)',
  'out vec3 vW; out vec3 vN; out vec3 vS; out float vD;',
  '// 牆的剖面：q 0 牆腳 → 0.68 牆頭 → 1 往後拖的塵頂。牆頭比牆腳前傾（像要倒下來的浪）。',
  'vec3 wall(float s, float q) {',
  '  float x = s * uW.z, big = textureLod(uN, vec2(x * 0.0061 + uS.y, 0.31), 0.0).r, t = min(q / 0.68, 1.0), b = max(q - 0.68, 0.0) / 0.32;',
  '  float lump = textureLod(uN, vec2(x * 0.0125 + uS.y, q * 0.62 - uS.x), 0.0).r - 0.45, H = uO.w * (0.9 + 0.24 * big) * (1.0 - 0.45 * smoothstep(0.55, 1.0, abs(s)));',
  '  float fwd = 6.5 * sin(t * 2.3) * t + 7.0 * (1.0 - t) * (1.0 - t) * (1.0 - t) - 60.0 * b * b - 9.0 * b - 46.0 * s * s + 10.0 * (big - 0.5);',
  '  float up = H * sin(t * 1.5708) * (1.0 - 0.3 * b * b);',
  '  float push = lump * 16.0 * smoothstep(0.0, 0.3, q); fwd += push * (1.0 - b); up += push * 0.32 * smoothstep(0.35, 0.8, q);',
  '  return vec3(uO.x + uW.x * fwd - uW.y * x, uO.z + up - 0.6 * (1.0 - t), uO.y + uW.y * fwd + uW.x * x);',
  '}',
  'void main() {',
  '  int q = gl_VertexID / 6, row = uM.y - 1 - q / uM.x, col = q % uM.x; vec2 o = corner(gl_VertexID % 6) * 0.5 + 0.5; // 由遠（塵頂後緣）往近（牆腳）畫',
  '  float s = (float(col) + o.x) / float(uM.x) * 2.0 - 1.0, h = (float(row) + o.y) / float(uM.y);',
  '  vec3 w = wall(s, h), ds = wall(s + 0.012, h) - wall(s - 0.012, h), dh = wall(s, h + 0.02) - wall(s, h - 0.02);',
  '  vN = normalize(cross(dh, ds)); if (dot(vN, vec3(uW.x, 0.35, uW.y)) < 0.0 && h > 0.5) vN = -vN; vW = w; vS = vec3(s, h, s * uW.z); vec4 v = eyeSpace(w); vD = -v.z; gl_Position = uP * v;',
  '}',
].join(NL);
export const WALL_FS = [
  HEAD, FS_COMMON,
  'in vec3 vW; in vec3 vN; in vec3 vS; in float vD; out vec4 o; uniform vec3 uE; uniform vec3 uL; uniform vec4 uS; uniform vec4 uW; uniform vec4 uO; uniform vec3 uA; uniform vec3 uCol; uniform float uFine; // uA (整體, 濃度, 牆外 0～1)',
  'void main() {',
  '  vec3 V = uE - vW, N = normalize(vN); float far = length(V), q = vS.y, up = vW.y - uO.z; V /= far;',
  '  vec4 A = texture(uN, vec2(vS.z * 0.019 + uS.y * 2.0, q * 1.2 - uS.x * 2.0)); float n = A.r, m = 0.5;',
  '  vec2 g = A.gb - 0.5;',
  '  if (uFine > 0.5) { vec4 B = texture(uN, vec2(vS.z * 0.071 - uS.y, q * 4.2 - uS.x * 5.0)); m = B.r; g += (B.gb - 0.5) * 0.4; } n = mix(n, m, 0.3 * uFine);',
  '  vec3 T = vec3(-uW.y, 0.0, uW.x), M = normalize(N + (T * g.x + vec3(0.0, 1.0, 0.0) * g.y) * -1.15);',
  '  float f = dot(N, V), edge = smoothstep(-0.04, 0.3, f + (n - 0.5) * 0.34) * smoothstep(0.0, 0.2, f), top = mix(0.64, 0.98, smoothstep(0.5, 1.1, (uE.y - uO.z) / uO.w)), crown = (1.0 - smoothstep(top - 0.26, top, q - (n - 0.5) * 0.4)) * (1.0 - smoothstep(top - 0.14, top - 0.02, q)); // 從地面看：牆頭被一團一團咬掉、化進天空；從上面看才看得到塵頂',
  '  edge = mix(1.0, edge, smoothstep(0.34, 0.66, q + (n - 0.5) * 0.3)); // 牆身是實的：只有牆頭才被天空咬掉，團與團之間不會透出藍天',
  '  float a = edge * crown * (1.0 - exp(-uA.y * mix(5.5, 2.6, q) * (0.4 + 1.2 * n))) * (1.0 - smoothstep(0.62, 0.98, abs(vS.x) + (n - 0.5) * 0.2));',
  '  a *= uA.x * uA.z * smoothstep(3.0, 14.0, far) * smoothstep(0.1, 2.0, up + 1.2 * n) * clamp(room(vD) / 5.0, 0.0, 1.0); // 貼近鏡頭時化開，交給霧；地面、建築前面 5 格淡出',
  '  if (a < 0.004) discard;',
  '  float lit = 0.5 + 0.5 * dot(M, uL), sun = lit * lit / (0.6 + 0.65 * lit) * mix(0.5, 1.05, smoothstep(0.05, 0.55, q)); // 底部最濃，光照不進去',
  '  vec3 c = uCol * mix(vec3(0.84, 0.76, 0.68), vec3(1.04, 1.06, 1.08), smoothstep(0.0, 0.6, q)) * mix(0.78, 1.1, smoothstep(0.1, 0.8, n)) * (uSky * vec3(1.3, 1.22, 1.5) * (0.95 + 0.2 * M.y) + uSun * vec3(1.34, 1.27, 1.31) * (sun + 0.1 * q)); // 向光面照實錄亮三成、偏粉； 背光時也透一點光，不會黑成岩石',
  '  o = vec4(air(c, vD * 0.8) * a, a); // 牆很大，霧少一點：遠遠就看得到它壓過來',
  '}',
].join(NL);

// 近處：先低空塵流（大而淡），再沙粒（順風的短線）。跟世界格子對齊的盒子，主角走動時不跟著平移（同 odin-gfx-weather 的雪）。
export const GRAIN_VS = [
  HEAD, VS_COMMON,
  'uniform vec4 uO; uniform vec4 uW; uniform ivec2 uM; uniform vec2 uZ; // (主角 x, z, 地面, 量)、(風向 x, z, 風速 格/秒, 盒子半邊)、(塵流數, 全部)、(畫布寬, 高)',
  'out vec2 vQ; out float vA; out float vD; out vec2 vU; out float vUp; flat out int vP;',
  'void main() {',
  '  int p = gl_VertexID / 6; if (p >= uM.y) { hide(); return; }',
  '  bool grain = p >= uM.x; vec2 q = corner(gl_VertexID % 6); uint s = uint(p) * 16u + 31u; float r0 = hf(s), r1 = hf(s + 1u), r2 = hf(s + 2u), r3 = hf(s + 3u), turn;',
  '  float life = grain ? 1.1 + 1.1 * r1 : 4.0 + 3.0 * r1, g = cycle(life, r0, turn), sp = uW.z * (grain ? 0.75 + 0.5 * r2 : 0.4), B = uW.w; uint t = hu(s + 5u + uint(turn) * 7919u);',
  '  vec2 blow = mat2(cos(r2 * 0.6 - 0.3), sin(r2 * 0.6 - 0.3), -sin(r2 * 0.6 - 0.3), cos(r2 * 0.6 - 0.3)) * uW.xy, k = uO.xy - B, land = k + mod(vec2(hf(t), hf(t + 1u)) * 2.0 * B - k, 2.0 * B), xz = land + blow * sp * life * (g - 0.5);',
  '  float y = grain ? 0.15 + 6.5 * r3 * r3 + 0.35 * sin(g * 9.0 + r2 * 6.28) : 0.9 + 0.8 * r3; vec3 w = vec3(xz.x, uO.z + y, xz.y); vec4 v = eyeSpace(w); float d = -v.z;',
  '  vA = uO.w * sin(3.14159 * g) * smoothstep(1.5, 5.0, d) * (grain ? 0.35 + 0.35 * r1 : 0.42); vQ = q; vD = d; vP = grain ? 1 : 0; vUp = y; vU = q * 0.2 + vec2(r2, r3); if (vA < 0.004 || d < 1.2) { hide(); return; }',
  '  if (!grain) { float z = min(mix(2.4, 4.6, r2), 0.36 * d / uP[1][1]); vec2 e = q * vec2(z * 1.7, z * 0.7); v.xy += e; vUp = y + e.y * 0.8; gl_Position = uP * v; return; }',
  '  vec4 a = uP * v, b = uP * eyeSpace(w - vec3(blow.x, 0.1 * sin(r1 * 40.0), blow.y) * sp * (0.015 + 0.03 * r3)); if (b.w < 0.5) { hide(); return; } // 快門 15～45 毫秒拖出的短線',
  '  vec2 px = (a.xy / a.w - b.xy / b.w) * uZ * 0.5; float n = length(px); vec2 dir = n > 1e-3 ? px / n : vec2(1.0, 0.0); float wide = clamp(uZ.y * 0.02 * uP[1][1] / d, 0.55, 1.6) * uZ.y / 844.0;',
  '  vec4 e = q.y < 0.0 ? b : a; gl_Position = e + vec4((vec2(-dir.y, dir.x) * q.x + dir * q.y) * wide / (uZ * 0.5) * e.w, 0.0, 0.0);',
  '}',
].join(NL);
export const GRAIN_FS = [
  HEAD, FS_COMMON,
  'in vec2 vQ; in float vA; in float vD; in vec2 vU; in float vUp; flat in int vP; out vec4 o; uniform vec3 uCol;',
  'void main() {',
  '  float a = vA; vec3 c = uCol * (uSky + uSun * 0.6);',
  '  if (vP == 1) { a *= (1.0 - smoothstep(0.35, 1.0, abs(vQ.x))) * (0.35 + 0.65 * (vQ.y * 0.5 + 0.5)); c *= 1.05; }',
  '  else { float r = length(vQ); if (r > 1.0) discard; float n = texture(uN, vU).r; a *= smoothstep(0.0, 0.8, 1.0 - r + (n - 0.5) * 0.8) * (1.0 - r * r) * smoothstep(-0.1, 0.9, vUp) * clamp(room(vD) / 2.0, 0.0, 1.0); }',
  '  if (a < 0.004) discard; o = vec4(air(c, vD) * a, a);',
  '}',
].join(NL);

export function installDustWall({ gl, glState = null, WebGL = null }) {
  const K = kit(gl, glState, WebGL); let made = null, broken = null, last = { particles: 0, vertices: 0, draws: 0 };
  function prepare() {
    if (made || broken) return Boolean(made);
    const s = K.save();
    try { made = { wall: K.build(WALL_VS, WALL_FS), grain: K.build(GRAIN_VS, GRAIN_FS), noise: noiseTexture(gl), vao: gl.createVertexArray() }; } catch (e) { broken = String(e?.message ?? e); }
    K.restore(s);
    return Boolean(made);
  }
  return {
    prepare,
    lost() { made = null; broken = null; },
    dispose() { if (made) { gl.deleteProgram(made.wall); gl.deleteProgram(made.grain); gl.deleteTexture(made.noise); gl.deleteVertexArray(made.vao); } made = null; },
    diagnostics: () => ({ ...last, ready: Boolean(made), error: broken }),
    // 參數同 installFunnel().frame，多一個 center（主角 [x, z]：沙粒撒在他周圍；不給＝鏡頭正下方）、width（畫布寬）。
    frame(o) {
      last = { particles: 0, vertices: 0, draws: 0 };
      const T = DUST_TIERS[funnelLevel(o?.level, o?.performanceMode)], ev = o?.event, at = T && ev ? dustWallAt(ev, o.now) : null, look = at && dustLook(ev.strength, at.u);
      if (!look || !(look.alpha > 0) || !o.view || !o.proj) return 0;
      const eye = eyeOf(o.view), center = o.center ?? [eye[0], eye[2]], air = dustAir(ev, o.now, [eye[0], eye[2]]), here = dustAir(ev, o.now, center);
      const out = 1 - smooth(0.7, 1, air.inside), blow = clamp(0.35 * smooth(70, 12, here.distance) + here.inside) * look.alpha, wisps = Math.round(T.wisps * blow), all = wisps + Math.round(T.grains * blow);
      if ((out <= 0.01 && !all) || !prepare()) return 0;
      const now = o.now, ground = ev.ground ?? 0, haze = o.fog && { ...o.fog, near: Math.max(o.fog.near, 40), far: Math.max(o.fog.far, 320) }, soil = ev.soil ?? WALL.soil, c = { view: o.view, proj: o.proj, eye, now, light: o.light, fog: o.fog, depth: o.depth }, s = K.save(), U = n => K.at(p, n); let p = made.wall, vertices = 0, draws = 0;
      K.begin(made.vao, made.noise, o.depth);
      if (out > 0.01) {
        K.common(p, { ...c, fog: haze }); // 牆前面的樹和帳篷整棵化進沙裡（舞台給的霧很近），牆自己不能跟著糊掉
        gl.uniform4f(U('uO'), at.pos[0], at.pos[1], ground, WALL.height * look.tall); gl.uniform4f(U('uW'), at.dir[0], at.dir[1], WALL.width / 2, 0); gl.uniform4f(U('uS'), turns(now, WALL.roll), turns(now, 1 / LOOP), 0, 0);
        gl.uniform2i(U('uM'), T.cols, T.rows); gl.uniform3f(U('uA'), look.alpha, look.dense, out); gl.uniform3f(U('uCol'), ...soil); gl.uniform1f(U('uFine'), T.fine);
        vertices = T.cols * T.rows * 6; draws = 1; gl.drawArrays(gl.TRIANGLES, 0, vertices);
      }
      if (all) {
        p = made.grain; K.common(p, c);
        gl.uniform4f(U('uO'), center[0], center[1], o.ground ?? ground, blow); gl.uniform4f(U('uW'), at.dir[0], at.dir[1], 15, 15); gl.uniform2i(U('uM'), wisps, all); gl.uniform2f(U('uZ'), o.width ?? 390, o.height ?? 844); gl.uniform3f(U('uCol'), ...soil);
        gl.drawArrays(gl.TRIANGLES, 0, all * 6); vertices += all * 6; draws++;
      }
      K.restore(s);
      last = { particles: all, vertices, draws };
      return draws;
    },
  };
}
