// G8L-211 當地的野外怪在觀賞區走動（通用：龍捲風、沙塵暴、火山、暴風雪…都用這一份）。只有畫面：伺服器不知道牠們，不能點、不能打、沒有血條。
// 用法：const herd = createHerd({ map: 原野外圖名, area: { x, z, r }, free(x, z) }); 每格 herd.step(now, 威脅) → 交給 installHerd().draw() 一次畫完。
// 威脅：[{ x, z, fear 幾格內會慌, pull? 每秒吸過去幾格（中心最強）, grab? 幾格內被捲走, ride?(編號, 位置, 毫秒) → 函式（odin-gfx-funnel-debris.mjs rideOf） }]。沒有威脅＝自己散步。
import { HEAD, kit } from './odin-gfx-funnel.mjs';
import { hash32 } from './odin-gfx-sky.mjs';
import { PACE, WILD } from './odin-wild-spawns.mjs';
const NL = '\n', TAU = Math.PI * 2, clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const MOST = 9; // 手機同時最多幾隻
export const wildKinds = map => WILD[map] ?? WILD[String(map).replace(/[a-d]$/, '')] ?? []; // 城裡、副本沒有＝空的

export function createHerd({ map, area, count = MOST, seed = 0, free = () => true }) {
  const kinds = wildKinds(map), list = []; let last = null, turn = 0;
  const roll = (...p) => hash32('wild', map, seed, ...p) / 4294967296, spot = i => { for (let k = 0; k < 24; k++) { const a = roll(i, 'a', k, turn) * TAU, r = area.r * (0.3 + 0.7 * Math.sqrt(roll(i, 'r', k, turn))), x = area.x + Math.cos(a) * r, z = area.z + Math.sin(a) * r; if (free(x, z)) return { x, z }; } return null; };
  for (let i = 0; i < Math.min(count, MOST) && kinds.length; i++) { const at = spot(i); if (at) list.push({ i, kind: i % kinds.length, id: kinds[i % kinds.length], ...at, y: 0, vx: 0, vz: 1, mood: 'idle', until: 0, goal: null, roll: 0, step: roll(i, 'step') * 8, show: 1, nerve: roll(i, 'nerve') }); }
  const go = (m, dx, dz, speed, dt) => { const n = Math.hypot(dx, dz); if (n < 1e-3) return false; dx /= n; dz /= n; for (const a of [0, 0.7, -0.7, 1.4, -1.4]) { const c = Math.cos(a), s = Math.sin(a), ux = dx * c - dz * s, uz = dx * s + dz * c, x = m.x + ux * speed * dt, z = m.z + uz * speed * dt; if (free(x, z)) { m.x = x; m.z = z; m.vx = ux; m.vz = uz; m.step += speed * dt * 5; return true; } } return false; };
  return {
    kinds, list,
    step(now, threats = []) {
      const dt = last === null ? 0 : clamp((now - last) / 1000, 0, 0.1); last = now;
      for (const m of list) {
        if (m.ride) { const p = m.ride(now); if (p.stage !== 'down') { Object.assign(m, { x: p.x, y: p.y, z: p.z, roll: p.stage === 'slide' ? 0 : p.turn, mood: p.stage }); continue; } Object.assign(m, { ride: null, x: p.x, z: p.z, y: 0, mood: 'down', until: now + 1100 + 700 * m.nerve, roll: m.i % 2 ? 1.45 : -1.45 }); }
        if (m.mood === 'down') { if (now < m.until) continue; m.roll = 0; m.mood = 'flee'; m.until = now + 5000; } // 躺一下、爬起來就跑
        const pace = 1000 / (PACE[m.id] || 300), w = threats.reduce((a, t) => { const d = Math.hypot(m.x - t.x, m.z - t.z); return d < t.fear && d / t.fear < (a?.d ?? 1) ? { t, d: d / t.fear, far: d } : a; }, null);
        if (w) {
          const { t, far } = w; if (t.grab && t.ride && far < t.grab && now >= (m.safe ?? 0)) { m.ride = t.ride(m.i, m, now); if (m.ride) { m.safe = now + 25000; continue; } }
          if (t.pull) { const k = t.pull * (1 - far / t.fear) * (0.75 + 0.5 * m.nerve) * dt, x = m.x + (t.x - m.x) / far * k, z = m.z + (t.z - m.z) / far * k; if (free(x, z)) { m.x = x; m.z = z; } }
          m.mood = 'flee'; m.until = now + 1500; const jig = 0.5 * Math.sin(now / 260 + m.i * 2); go(m, (m.x - t.x) - (m.z - t.z) * jig, (m.z - t.z) + (m.x - t.x) * jig, Math.max(2.2, pace * 1.3), dt); continue; // 慌了：左右亂竄地往外跑
        }
        if (m.mood === 'flee') { if (now < m.until) { go(m, m.vx, m.vz, Math.max(2.2, pace * 1.3), dt); continue; } m.mood = 'idle'; m.until = now + 1500; m.goal = null; }
        if (m.mood === 'walk') { const dx = m.goal.x - m.x, dz = m.goal.z - m.z; if (Math.hypot(dx, dz) < 0.2 || !go(m, dx, dz, pace, dt)) { m.mood = 'idle'; m.until = now + 1800 + 5000 * roll(m.i, 'rest', ++turn); } continue; }
        if (now >= m.until) { const home = Math.hypot(m.x - area.x, m.z - area.z) > area.r, to = home ? spot(m.i, ++turn) : (() => { const a = roll(m.i, 'go', ++turn) * TAU, r = 2 + 4 * roll(m.i, 'far', turn); return { x: m.x + Math.cos(a) * r, z: m.z + Math.sin(a) * r }; })(); if (to && free(to.x, to.z)) { m.goal = to; m.mood = 'walk'; } else m.until = now + 900; }
      }
      return list;
    },
  };
}

// ---- 畫：同一張圖的幾種怪拼成一張貼圖（每種一列：正面站、正面走、背面站、背面走、受傷），全部一次畫完；怪腳下的影子在同一次裡
const POSE = Object.freeze([[0, 1, 2], [1, 1, 8], [0, 3, 2], [1, 3, 8], [3, 1, 2]]), COLS = POSE.reduce((n, p) => n + p[2], 0), FROM = POSE.map((_, i) => POSE.slice(0, i).reduce((n, p) => n + p[2], 0)); // [動作, 方向, 最多幾格]
// spr／act：Legacy 的 SPR、ACT 物件。一種怪拼成一列，回 { px, w, h, cell, used }（純運算，不碰顯示卡）
export function mobSheet(files) {
  const rows = files.map(({ spr, act }) => {
    const poses = POSE.map(([a, d, most]) => { const an = (act.actions[a * 8 + d] ?? act.actions[a * 8] ?? act.actions[0]).animations, n = Math.min(most, an.length); return Array.from({ length: n }, (_, j) => an[Math.floor(j * an.length / n)].layers.filter(l => l.index >= 0)); });
    let L = 0, T = 0, R = 0, B = 0; for (const f of poses.flat()) for (const l of f) { const F = spr.frames[l.index + (l.spr_type === 1 ? spr.indexed_count : 0)]; if (!F) continue; L = Math.min(L, l.pos[0] - F.width / 2); R = Math.max(R, l.pos[0] + F.width / 2); T = Math.min(T, l.pos[1] - F.height / 2); B = Math.max(B, l.pos[1] + F.height / 2); }
    return { spr, poses, w: Math.ceil(2 * Math.max(-L, R)) + 4, h: Math.ceil(B - T) + 4, top: T - 2 };
  });
  const w = Math.max(...rows.map(r => r.w)) * COLS, h = rows.reduce((n, r) => n + r.h, 0), px = new Uint8Array(w * h * 4), list = []; let y0 = 0;
  for (const r of rows) {
    const frames = r.poses.map((p, i) => p.map((layers, j) => { const x0 = (FROM[i] + j) * r.w; for (const l of layers) paint(px, w, r.spr, l, x0 + r.w / 2, y0 - r.top, x0, y0, r.w, r.h); return [x0 / w, y0 / h, (x0 + r.w) / w, (y0 + r.h) / h]; }));
    list.push({ w: r.w / 35, h: r.h / 35, foot: Math.min(0.12, (r.h + r.top) / 35), frames }); y0 += r.h; // Legacy：35 像素＝1 格；foot 圖底在腳下面幾格（怪的圖有一截畫在站的位置以下，照放會陷進地裡，最多留 0.12 格）
  }
  return { px, w, h, list };
}
function paint(px, W, spr, l, cx, cy, x0, y0, w, h) {
  const F = spr.frames[l.index + (l.spr_type === 1 ? spr.indexed_count : 0)]; if (!F) return; const ox = Math.round(cx + l.pos[0] - F.width / 2), oy = Math.round(cy + l.pos[1] - F.height / 2);
  for (let v = 0; v < F.height; v++) for (let u = 0; u < F.width; u++) { const X = ox + (l.is_mirror ? F.width - 1 - u : u), Y = oy + v; if (X < x0 || Y < y0 || X >= x0 + w || Y >= y0 + h) continue; const q = (Y * W + X) * 4; if (F.type === 1) { const z = ((F.height - 1 - v) * F.width + u) * 4; if (F.data[z] > 127) { px[q] = F.data[z + 3]; px[q + 1] = F.data[z + 2]; px[q + 2] = F.data[z + 1]; px[q + 3] = 255; } } else { const c = F.data[v * F.width + u]; if (c) { px[q] = spr.palette[c * 4]; px[q + 1] = spr.palette[c * 4 + 1]; px[q + 2] = spr.palette[c * 4 + 2]; px[q + 3] = 255; } } }
}
// 這一刻用哪一格：依牠往畫面哪邊走決定正面／背面、要不要左右翻
export function mobFrame(m, now, view) {
  const x = view[0] * m.vx + view[8] * m.vz, near = view[2] * m.vx + view[10] * m.vz, back = near < -0.15, air = m.y > 0.05 || m.mood === 'down', moving = m.mood === 'walk' || m.mood === 'flee' || m.mood === 'slide';
  return { pose: air ? 4 : (back ? 2 : 0) + (moving ? 1 : 0), tick: moving ? m.step : now / 260, flip: x > 0 };
}
export const HERD_VS = [
  HEAD, `uniform mat4 uMV; uniform mat4 uP; uniform vec4 uA[${MOST}]; uniform vec4 uB[${MOST}]; uniform vec4 uF[${MOST}]; out vec2 vT; out vec2 vQ; flat out int vS; out float vD; // uA (x, 腳的高度, z, 轉角)、uB (寬, 高, 圖底在腳下幾格, 地面高)、uF 貼圖框`,
  'void main() { int i = gl_VertexID / 12, c = gl_VertexID % 12; vS = c < 6 ? 1 : 0; c %= 6; vec2 q = vec2(c == 0 || c == 3 || c == 5 ? -1.0 : 1.0, c < 2 || c == 3 ? -1.0 : 1.0); vQ = q; vec4 A = uA[i], B = uB[i]; vT = mix(uF[i].xy, uF[i].zw, vec2(q.x, -q.y) * 0.5 + 0.5); vec4 v;',
  '  if (vS == 1) { float r = abs(B.x) * 0.3 * max(0.3, 1.0 - (A.y - B.w) * 0.12); v = uMV * vec4(A.x + q.x * r, -(B.w + 0.06), A.z + q.y * r, 1.0); }',
  '  else { float s = sin(A.w), k = cos(A.w); vec2 p = q * B.xy * 0.5; p = vec2(p.x * k - p.y * s, p.x * s + p.y * k); v = uMV * vec4(A.x, -A.y, A.z, 1.0); v.xy += p + vec2(0.0, B.y * 0.5 - B.z); }',
  '  vD = -v.z; gl_Position = uP * v; }',
].join(NL);
export const HERD_FS = [
  HEAD, 'in vec2 vT; in vec2 vQ; flat in int vS; in float vD; out vec4 o; uniform sampler2D uD; uniform vec3 uL; uniform vec4 uG; uniform vec2 uH; // uL 光的顏色、uG 霧色＋有沒有、uH 霧近遠',
  'void main() { if (vS == 1) { float a = 0.4 * (1.0 - smoothstep(0.35, 1.0, dot(vQ, vQ))); if (a < 0.02) discard; o = vec4(0.0, 0.0, 0.0, a); return; } vec4 c = texture(uD, vT); if (c.a < 0.5) discard; o = vec4(mix(c.rgb * uL, uG.rgb, uG.a * smoothstep(uH.x, uH.y, vD)), 1.0); }',
].join(NL);
export function installHerd({ gl, glState = null, WebGL = null }) {
  const K = kit(gl, glState, WebGL), A = new Float32Array(MOST * 4), B = new Float32Array(MOST * 4), F = new Float32Array(MOST * 4); let made = null, broken = null, sheet = null;
  const drop = () => { if (sheet) gl.deleteTexture(sheet.tex); sheet = null; };
  return {
    ready: () => Boolean(sheet), diagnostics: () => ({ ready: Boolean(sheet), error: broken, bytes: sheet ? sheet.w * sheet.h * 4 : 0 }), lost() { made = sheet = broken = null; }, sheet: () => sheet,
    // 給 mobSheet() 的結果；換圖就換一張，舊的放掉
    use(S) { drop(); if (!S) return; const s = K.save(); const tex = gl.createTexture(), flip = gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.activeTexture(gl.TEXTURE13); gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, S.w, S.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, S.px); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flip); K.restore(s); sheet = { tex, w: S.w, h: S.h, list: S.list }; },
    flying: () => (sheet ? { tex: sheet.tex, list: sheet.list.map(k => ({ w: k.w, h: k.h, frames: [...k.frames[4], ...k.frames[1]], fps: 9 })) } : null), // 給漩渦裡面（odin-gfx-vortex.mjs）用同一張
    dispose() { drop(); if (made) { gl.deleteProgram(made.p); gl.deleteVertexArray(made.vao); } made = null; },
    // o：{ list（herd.list）, now, view, proj, groundAt(x, z), light?: [r, g, b], fog?: { rgb, near, far } }。要在漏斗、煙塵這類半透明之前畫。回畫了幾次
    draw(o) {
      if (!sheet || broken || !o.list?.length) return 0; const s = K.save();
      try { made ??= { p: K.build(HERD_VS, HERD_FS), vao: gl.createVertexArray() }; } catch (e) { broken = String(e?.message ?? e); K.restore(s); return 0; }
      let n = 0; for (const m of o.list) { const S = sheet.list[m.kind]; if (!S || n >= MOST) continue; const f = mobFrame(m, o.now, o.view), row = S.frames[f.pose], r = row[Math.floor(f.tick) % row.length], floor = o.groundAt?.(m.x, m.z) ?? 0, g = m.y > 0.3 && m.g !== undefined ? m.g + (floor - m.g) * 0.12 : floor; m.g = g; A.set([m.x, g + m.y, m.z, m.roll], n * 4); B.set([S.w, S.h, S.foot, g], n * 4); F.set(f.flip ? [r[2], r[1], r[0], r[3]] : r, n * 4); n++; }
      const p = made.p, U = k => K.at(p, k); K.begin(made.vao, sheet.tex, null); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.useProgram(p); gl.activeTexture(gl.TEXTURE13); gl.bindTexture(gl.TEXTURE_2D, sheet.tex); gl.uniform1i(U('uD'), 13);
      gl.uniformMatrix4fv(U('uMV'), false, o.view); gl.uniformMatrix4fv(U('uP'), false, o.proj); gl.uniform4fv(U('uA[0]'), A); gl.uniform4fv(U('uB[0]'), B); gl.uniform4fv(U('uF[0]'), F); gl.uniform3f(U('uL'), ...(o.light ?? [1, 1, 1])); gl.uniform4f(U('uG'), ...(o.fog?.rgb ?? [0, 0, 0]), o.fog ? 1 : 0); gl.uniform2f(U('uH'), o.fog?.near ?? 0, o.fog?.far ?? 1);
      gl.drawArrays(gl.TRIANGLES, 0, n * 12); K.restore(s); return 1;
    },
  };
}
