// G8L-211 氣象互動的畫面：貼著人和地面的塵土、沾沙抖落、小電光、燈暈。所有天氣共用，一次 drawArrays 畫完；沒有東西就一個指令都不送。
// 做法：CPU 每格交一張小表（最多 64 件：在哪、哪一種、演到幾成），每件 12 片，位置全由顯示晶片照編號算。不存上一格的狀態，所以任何時候進場都一樣。
// 貼圖用漏斗那張雜訊表（執行時算出，不下載）；外面已經有就傳 noise 進來共用。原廠對照：同 odin-gfx-touch.mjs（原廠的沙塵是固定動畫，不看人）。
import { FS_COMMON, HEAD, VS_COMMON, eyeOf, funnelLevel, kit, noiseTexture } from './odin-gfx-funnel.mjs';

const NL = '\n';
export const PIECES = 12, MOST = 64;
export const JOB = Object.freeze({ gust: 0, tail: 1, part: 2, skid: 3, shed: 4, inflow: 5, swirl: 6, spark: 7, halo: 8 });
export const JOB_TIERS = Object.freeze([64, 40, 20, 0]); // 第 4 級全部不畫
// 一件：{ kind, x, z, ground, dir: [x, z], t 0～1, size, amount 0～1, seed }。
//   gust 貼地竄過來的一股沙（dir 風向）、tail 人身上往下風拖的沙、part 沙從蹲著的人兩旁分開、skid 腳底滑出的塵（dir 往哪滑）、shed 抖下來的沙、
//   inflow 腳邊的沙往 dir 跑、swirl 繞著這一點轉、spark 小電光（dir 是到另一個人的向量，不是單位長）、halo 燈暈（ground 是燈的高度）
export const ACT_VS = [
  HEAD, VS_COMMON,
  `uniform vec4 uJ[${MOST * 3}]; // 每件三格：(x, 地面高, z, 種類)、(方向 x, 方向 z, 進度, 大小)、(濃度, 種子, 0, 0)`,
  'out vec2 vQ; out vec2 vU; out float vA; out float vD; out float vUp; flat out int vK; flat out float vTone;',
  'void main() {',
  `  int p = gl_VertexID / 6, j = p / ${PIECES}, i = p % ${PIECES}; vec4 A = uJ[j * 3], B = uJ[j * 3 + 1], C = uJ[j * 3 + 2]; int k = int(A.w + 0.5); vec2 q = corner(gl_VertexID % 6);`,
  `  uint s = uint(C.y) * 131u + uint(i) * 16u + 57u; float r0 = hf(s), r1 = hf(s + 1u), r2 = hf(s + 2u), r3 = hf(s + 3u), f = float(i) / ${PIECES.toFixed(1)}, turn = 0.0;`,
  '  vec2 d = B.xy, n = vec2(-d.y, d.x); float t = B.z, S = B.w, a = C.x, g; vec3 c = vec3(A.x, A.y, A.z), along = vec3(d.x, 0.0, d.y); vec2 z = vec2(0.5); vK = 0; // c 中心、along 拉長的方向、z 半長與半寬',
  '  if (k == 0) { // 一股沙：前緣齊、後面拖長、貼著地',
  '    float back = f * f * 10.0, w = (r1 - 0.5) * S + 0.35 * sin(back * 0.9 + r0 * 6.28), low = r2 * r2; c.xz += d * (-back + (r0 - 0.5) * 2.4) + n * w; along.xz = normalize(d + n * 0.3 * cos(back * 0.9 + r0 * 6.28)); c.y += 0.1 + 0.7 * low; z = vec2(1.3 + 1.7 * r3 + 0.14 * back, mix(0.07, 0.3, low));  a *= smoothstep(0.0, 0.16, t) * (1.0 - smoothstep(0.7, 1.0, t)) * (1.0 - 0.75 * f);',
  '  } else if (k == 1) { // 從頭肩、衣角往下風拖',
  '    g = cycle(0.9 + 0.5 * r1, r0, turn); float w = hf(s + uint(turn) * 977u + 7u); c.xz += d * (0.15 + g * (1.5 + 1.4 * S)) + n * ((w - 0.5) * 0.6 + sin(g * 5.0 + r2 * 6.28) * 0.1); c.y += mix(0.3, 1.65, w) * (1.0 - 0.45 * g); z = vec2(0.3 + 0.55 * g, 0.07 + 0.14 * g); a *= smoothstep(0.0, 0.15, g) * (1.0 - g);',
  '  } else if (k == 2) { // 沙流到人前面分兩邊繞過去：看得出這個人站得住',
  '    g = cycle(1.0 + 0.4 * r1, r0, turn); float side = i % 2 == 0 ? 1.0 : -1.0, u = g * 4.2 - 2.1, o = 0.72 * S * exp(-u * u * 0.55) + 0.14 + 0.3 * r2, slope = -1.1 * u * 0.72 * S * exp(-u * u * 0.55); c.xz += d * u + n * side * o; along.xz = normalize(d + n * side * slope); c.y += 0.1 + 0.5 * r3 * r3; z = vec2(0.42, 0.06 + 0.07 * r2); a *= smoothstep(0.0, 0.2, g) * (1.0 - smoothstep(0.75, 1.0, g));',
  '  } else if (k == 3) { // 腳底滑出去的塵',
  '    float e = 1.0 - (1.0 - t) * (1.0 - t), w = (r1 - 0.5) * 2.0; c.xz += -d * (0.2 + f * S) * (1.0 - 0.3 * e) + n * w * (0.25 + 0.7 * e); c.y += 0.12 + 0.6 * r2 * e; z = vec2(0.24 + 0.5 * e) * (0.7 + 0.6 * r3); a *= smoothstep(0.0, 0.08, t) * (1.0 - smoothstep(0.25, 1.0, t));',
  '  } else if (k == 4) { // 抖下來：先甩開再落地',
  '    float h = f * 6.2831853 + r0, e = 1.0 - exp(-4.0 * t); c.xz += vec2(cos(h), sin(h)) * (0.2 + 0.75 * e * (0.5 + r1)); c.y += max(0.06, mix(0.7, 1.75, r2) + 0.3 * e - 2.4 * t * t); z = vec2(0.2 + 0.45 * t) * (0.6 + 0.8 * r3); a *= smoothstep(0.0, 0.06, t) * (1.0 - smoothstep(0.35, 1.0, t));',
  '  } else if (k == 5) { // 腳邊的沙往那邊跑',
  '    g = cycle(1.3 + 0.7 * r1, r0, turn); float w = hf(s + uint(turn) * 977u + 7u), h = w * 6.2831853; c.xz += vec2(cos(h), sin(h)) * (0.3 + 0.8 * r2) + d * g * g * S; c.y += 0.08 + 0.1 * r3; z = vec2(0.14 + 0.5 * g, 0.045 + 0.05 * r3); a *= smoothstep(0.0, 0.25, g) * (1.0 - smoothstep(0.6, 1.0, g));',
  '  } else if (k == 6) { // 繞著轉；三片裡一片是葉子紙屑',
  '    g = cycle(1.6 + 1.2 * r1, r0, turn); float h = r2 * 6.2831853 - (g * (1.6 + 1.2 * r1) + 0.0) * 5.2, R = S * (0.55 + 0.75 * r3); c.xz += vec2(cos(h), sin(h)) * R; c.y += 0.15 + 2.3 * g * (0.5 + 0.7 * r0); along = vec3(sin(h), 0.12, -cos(h)); bool leaf = i % 3 == 0; z = leaf ? vec2(0.11, 0.06 * (0.25 + abs(sin(g * 17.0 + r1 * 9.0)))) : vec2(0.55, 0.1 + 0.12 * r2) * (0.6 + 0.4 * S); a *= smoothstep(0.0, 0.2, g) * (1.0 - smoothstep(0.7, 1.0, g)); if (leaf) { vK = 1; a = min(1.0, a * 1.6); }',
  '  } else if (k == 7) { // 電光：十二段折線',
  '    float m = floor(t * 4.0), v0 = f, v1 = f + 1.0 / 12.0; vec3 o0 = vec3(hf(s + uint(m) * 41u) - 0.5, hf(s + uint(m) * 41u + 9u) - 0.5, 0.0), o1 = vec3(hf(s + 16u + uint(m) * 41u) - 0.5, hf(s + 16u + uint(m) * 41u + 9u) - 0.5, 0.0); o0 *= sin(3.14159 * v0); o1 *= sin(3.14159 * v1);',
  '    vec3 D = vec3(B.x, 0.0, B.y), N3 = vec3(-B.y, 0.0, B.x) / max(0.01, length(B.xy)), p0 = D * v0 + N3 * o0.x * 0.28 + vec3(0.0, 0.42 * o0.y, 0.0), p1 = D * v1 + N3 * o1.x * 0.28 + vec3(0.0, 0.42 * o1.y, 0.0); c += (p0 + p1) * 0.5 + vec3(0.0, 1.15, 0.0); along = normalize(p1 - p0); z = vec2(length(p1 - p0) * 0.5 + 0.03, 0.07); a *= 1.0 - smoothstep(0.4, 1.0, t); vK = 2;',
  '  } else { if (i > 0) { hide(); return; } z = vec2(S); along = vec3(0.0); vK = 3; c += normalize(uE - c) * 0.7; } // 往鏡頭挪一點：燈罩不會把自己的光切掉',
  '  vec4 v = eyeSpace(c); float dist = -v.z; a *= smoothstep(2.0, 5.0, dist); if (a < 0.01 || dist < 1.0) { hide(); return; }',
  '  vec2 ax = (mat3(uMV) * vec3(along.x, -along.y, along.z)).xy; float len = length(ax); vec2 u = len > 0.02 ? ax / len : vec2(1.0, 0.0); if (len > 0.02) z.x = max(z.y, z.x * mix(0.35, 1.0, len)); // 朝著鏡頭來的不拉長',
  '  z = min(z, vec2(vK == 3 ? 0.42 : 0.3, vK == 3 ? 0.42 : 0.1) * dist / uP[1][1]); vec2 e = u * q.x * z.x + vec2(-u.y, u.x) * q.y * z.y; /* z 有上限：貼近鏡頭的不蓋滿畫面 */ v.xy += e; gl_Position = uP * v; vA = a; vD = dist; vQ = q; vUp = c.y + e.y * 0.8 - A.y; if (k == 8) vUp = 9.0; vU = q * vec2(clamp(z.x, 0.1, 1.2), clamp(z.y, 0.1, 1.2)) * 0.16 + vec2(r2, r3) + turn * 0.37; vTone = r1;',
  '}',
].join(NL);
export const ACT_FS = [
  HEAD, FS_COMMON,
  'in vec2 vQ; in vec2 vU; in float vA; in float vD; in float vUp; flat in int vK; flat in float vTone; out vec4 o; uniform vec3 uDust;',
  'void main() {',
  '  float r = length(vQ), a = vA; vec3 c;',
  '  if (vK == 3) { if (r > 1.0) discard; float g = (1.0 - r) * (1.0 - r); a *= g * (0.55 + 0.45 * g) * clamp(room(vD) / 1.5 + 0.35, 0.0, 1.0); o = vec4(vec3(1.0, 0.66, 0.3) * a, a * 0.25); return; } // 光：加上去，幾乎不遮後面',
  '  if (vK == 2) { float w = 1.0 - abs(vQ.y); a *= smoothstep(1.0, 0.85, abs(vQ.x)); float core = smoothstep(0.7, 1.0, w); o = vec4((vec3(0.35, 0.55, 1.0) * w * w * 0.5 + vec3(0.9, 0.96, 1.0) * core) * a, 0.3 * core * a); return; }',
  '  if (vK == 1) { a *= smoothstep(1.0, 0.7, max(abs(vQ.x), abs(vQ.y) + 0.45 * abs(vQ.x))); c = mix(vec3(0.42, 0.33, 0.17), vec3(0.62, 0.6, 0.5), step(0.6, vTone)) * (uSky + uSun * 0.5); }',
  '  else { if (r > 1.0) discard; float n = texture(uN, vU).r; a *= smoothstep(0.05, 1.0, 1.0 - r + (n - 0.5) * 1.1) * smoothstep(1.0, 0.45, r) * clamp(room(vD) / 0.7, 0.0, 1.0); c = uDust * (0.78 + 0.35 * n) * (0.92 + 0.2 * vTone) * (uSky + uSun * 0.55); }',
  '  a *= smoothstep(-0.12, 0.12, vUp); if (a < 0.004) discard; o = vec4(air(c, vD) * a, a);',
  '}',
].join(NL);

// 這一件會不會進畫面（中心＋最遠 6 格）
export function jobSeen(v, P, j) {
  const y = -(j.ground ?? 0) - 1, [ex, ey, ez] = [0, 1, 2].map(i => v[i] * j.x + v[4 + i] * y + v[8 + i] * j.z + v[12 + i]), w = -ez, R = j.kind === JOB.gust ? 11 : 4;
  return w > -R && Math.abs(P[0] * ex + P[8] * ez) < w + R * P[0] && Math.abs(P[5] * ey + P[9] * ez) < w + R * P[5];
}

export function installAct({ gl, glState = null, WebGL = null, noise = null }) {
  const K = kit(gl, glState, WebGL), table = new Float32Array(MOST * 12), none = { jobs: 0, vertices: 0, draws: 0, dropped: 0 }; let made = null, broken = null, last = none;
  function prepare() {
    if (made || broken) return Boolean(made);
    const s = K.save();
    try { made = { program: K.build(ACT_VS, ACT_FS), noise: noise ?? noiseTexture(gl), vao: gl.createVertexArray() }; } catch (e) { broken = String(e?.message ?? e); }
    K.restore(s); return Boolean(made);
  }
  return {
    prepare,
    lost() { made = null; broken = null; },
    dispose() { if (made) { gl.deleteProgram(made.program); if (!noise) gl.deleteTexture(made.noise); gl.deleteVertexArray(made.vao); } made = null; },
    diagnostics: () => ({ ...last, ready: Boolean(made), error: broken }),
    // o：{ jobs, now, level, performanceMode, view, proj, soil?, light?, fog?, depth? }。前面的優先，超過這一級的上限就丟後面的（dropped）。回畫了幾次。
    frame(o) {
      last = none; const cap = JOB_TIERS[funnelLevel(o?.level, o?.performanceMode)] ?? 0; if (!cap || !o.jobs?.length || !o.view || !o.proj) return 0;
      let n = 0, dropped = 0;
      for (const j of o.jobs) {
        if (!(j.amount > 0.01) || !(j.t >= 0 && j.t <= 1) || !jobSeen(o.view, o.proj, j)) continue;
        if (n >= cap) { dropped++; continue; }
        table.set([j.x, j.ground ?? 0, j.z, j.kind, j.dir?.[0] ?? 1, j.dir?.[1] ?? 0, j.t, j.size ?? 1, Math.min(1, j.amount), (j.seed ?? 0) % 65536, 0, 0], n++ * 12);
      }
      if (!n || !prepare()) return 0;
      const s = K.save(), p = made.program; K.begin(made.vao, made.noise, o.depth); K.common(p, { view: o.view, proj: o.proj, eye: eyeOf(o.view), now: o.now, light: o.light, fog: o.fog, depth: o.depth });
      gl.uniform4fv(K.at(p, 'uJ[0]'), table.subarray(0, n * 12)); gl.uniform3f(K.at(p, 'uDust'), ...(o.soil ?? [0.78, 0.6, 0.4]));
      gl.drawArrays(gl.TRIANGLES, 0, n * PIECES * 6); K.restore(s);
      last = { jobs: n, vertices: n * PIECES * 6, draws: 1, dropped }; return 1;
    },
  };
}
