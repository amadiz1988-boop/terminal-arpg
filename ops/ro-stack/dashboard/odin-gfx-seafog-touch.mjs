// G8L-211 濃霧互動（只有畫面，不碰數值）：人走過霧被推開、身後幾秒合攏；停下來等一下，看得到的範圍慢慢變大，一走動又縮回去；站到燈塔的光前面，影子被放大投在霧上；遠處有人用表情，霧裡亮一小團光。
// 不改海霧（odin-gfx-seafog.mjs）：把它包起來用，介面一樣，多給 people 就好。做法是編海霧的著色器時，把「主角身邊淡一點」那個算式多乘一張小圖。
//   小圖 64×64、一點 1.5 格、跟著世界座標鋪（主角走遠了，離開的那幾行直接換成新的地方），一次 4 KB，每秒最多送 20 次、沒變就不送。每點只多讀圖 1 次，沒有多畫一次。
//   巨人影子和表情的光合起來一次繪製：影子只有晚上、清晨、燈塔的光正掃到人的時候才有，最多 4 個；光團最多 4 個。沒有就不畫。
// 時間只從 now（伺服器時刻）來，沒有亂數：燈塔、影子每個人同一刻。人身邊的洞照「看得到的人站在哪、停多久」由每支手機自己算，剛進場的人從頭開始。
import { SEAFOG, installSeafog, seafogVisibility } from './odin-gfx-seafog.mjs';
import { HEAD, NL, clamp, eyeOf, kit, mix, outOfSight, smooth, tierOf, turns } from './odin-gfx-weather-kit.mjs';

export const FOG_TOUCH = Object.freeze({
  size: 64, cell: 1.5, every: 50, // 小圖幾點、一點幾格、最快幾毫秒算一次
  people: 24, body: 5.5, push: 0.8, // 最多幾個人、一個人推開幾格、推開幾成
  close: 4, // 走過的地方幾秒合攏
  wait: 3, open: 3, shut: 2, wide: 20, deep: 0.7, // 站定幾秒之後開始變清楚、再幾秒開滿、走動後幾秒縮回來、清楚圈開滿時的半徑（一半濃的地方約 14 格）、中間清掉幾成（留三成薄霧，不然像霧沒了）
  step: 0.12, jump: 6, // 移動不到幾格算站著、一次跳超過幾格算傳送（不留洞）
  giants: 4, near: 5, far: 46, reach: 20, spread: 0.13, // 巨人影子：最多幾個、離燈塔幾格以內與以外不算、影子長、光偏多少弧度還照得到
  glows: 4, glow: 3.4, // 表情的光：最多幾團、多大（格）
});
const T = FOG_TOUCH, N = T.size, SPAN = N * T.cell, HALF = SPAN / 2, UNIT = 14, wrap = i => ((i % N) + N) % N;

// ---- 推開的霧（沒有 WebGL，node 直接測）。step(people, now)：people＝[{ id, x, z, w? 淡入 0～1 }]，第一個是主角
export function createFogField() {
  const trail = new Float32Array(N * N), data = new Uint8Array(N * N), seen = new Map(), cols = new Int32Array(N).fill(-1e9), rows = new Int32Array(N).fill(-1e9);
  let at = null, open = 0, full = false, version = 0;
  // 小圖只有主角附近 ±48 格：走動時，換到新地方的那幾行先清乾淨，不然會看到以前留在別處的洞
  function follow(x, z) {
    const i0 = Math.ceil((x - HALF) / T.cell - 0.5), j0 = Math.ceil((z - HALF) / T.cell - 0.5);
    for (let k = 0; k < N; k++) {
      const i = i0 + k, a = wrap(i), j = j0 + k, b = wrap(j);
      if (cols[a] !== i) { cols[a] = i; for (let r = 0; r < N; r++) trail[r * N + a] = 0; }
      if (rows[b] !== j) { rows[b] = j; trail.fill(0, b * N, b * N + N); }
    }
  }
  function push(x, z, r, k) {
    const i0 = Math.ceil((x - r) / T.cell - 0.5), i1 = Math.floor((x + r) / T.cell - 0.5), j0 = Math.ceil((z - r) / T.cell - 0.5), j1 = Math.floor((z + r) / T.cell - 0.5);
    for (let j = j0; j <= j1; j++) {
      const b = wrap(j); if (rows[b] !== j) continue; // 小圖外面
      for (let i = i0; i <= i1; i++) { const a = wrap(i); if (cols[a] !== i) continue; const d = Math.hypot((i + 0.5) * T.cell - x, (j + 0.5) * T.cell - z), v = k * (1 - smooth(r * 0.3, r, d)), n = b * N + a; if (v > trail[n]) trail[n] = v; }
    }
  }
  function clear() { trail.fill(0); seen.clear(); at = null; open = 0; if (full) { data.fill(0); full = false; version++; } }
  return {
    data, clear, get open() { return open; }, get version() { return version; }, // version 變了＝小圖要重送
    step(people, now) {
      const me = people?.[0]; if (!me || !Number.isFinite(now)) return clear();
      if (at !== null && now >= at && now - at < T.every) return;
      const gap = at === null ? 0 : (now - at) / 1000; if (gap < 0 || gap > 2) clear(); // 時間倒退、切到背景太久：從頭來
      const dt = clamp(gap, 0, 0.25); at = now; follow(me.x, me.z);
      const fade = dt / T.close; for (let i = 0; i < trail.length; i++) if (trail[i] > 0) trail[i] = Math.max(0, trail[i] - fade);
      let still = 0;
      for (let i = 0; i < people.length && i < T.people; i++) {
        const { id, x, z, w = 1 } = people[i]; let p = seen.get(id); if (!p) seen.set(id, p = { x, z, since: now, at: now });
        const moved = Math.hypot(x - p.x, z - p.z); if (moved > T.step) {
          if (moved <= T.jump) for (let k = 1, n = Math.ceil(moved / T.cell); k < n; k++) push(mix(p.x, x, k / n), mix(p.z, z, k / n), T.body, T.push * w); // 一次走好幾格（手機慢）：中間也推開
          p.x = x; p.z = z; p.since = now;
        }
        p.at = now; push(x, z, T.body, T.push * w); if (i === 0) still = (now - p.since) / 1000;
      }
      for (const [id, p] of seen) if (p.at !== now) seen.delete(id);
      open = clamp(open + (still >= T.wait ? dt / T.open : still > 0 ? 0 : -dt / T.shut));
      const r = T.wide * mix(0.35, 1, smooth(0, 1, open)), deep = T.deep * smooth(0, 0.35, open); let changed = false, any = false;
      for (let b = 0; b < N; b++) for (let a = 0; a < N; a++) {
        const n = b * N + a; let v = trail[n];
        if (deep > 0) { const d = Math.hypot((cols[a] + 0.5) * T.cell - me.x, (rows[b] + 0.5) * T.cell - me.z); if (d < r) v = Math.max(v, deep * (1 - smooth(r * 0.35, r, d))); }
        const q = Math.round(v * 255); if (q !== data[n]) { data[n] = q; changed = true; } any ||= q > 0;
      }
      full = any; if (changed) version++;
    },
    at(x, z) { const a = wrap(Math.floor(x / T.cell)), b = wrap(Math.floor(z / T.cell)); return cols[a] === Math.floor(x / T.cell) && rows[b] === Math.floor(z / T.cell) ? data[b * N + a] / 255 : 0; },
  };
}

// 海霧的著色器多讀一張小圖。海霧換了寫法找不到那一句＝回 null（照原本的畫，沒有互動），不丟錯。
// 邊緣輕輕歪一點才不像圓規畫的；小圖只有主角附近有，外圍慢慢收掉。
const NEAR = 'float near_(vec2 p) {';
export function touched(fs) {
  if (fs.split(NEAR).length !== 2) return null;
  return fs.replace(NEAR, [
    'uniform sampler2D uTouch; float near0_(vec2 p);',
    `float near_(vec2 p) { float k = near0_(p); if (uMe.z <= 0.0) return k; vec2 e = abs(p - uMe.xy); float w = 1.0 - smoothstep(${(HALF * 0.78).toFixed(1)}, ${(HALF * 0.97).toFixed(1)}, max(e.x, e.y)); if (w <= 0.0) return k; vec2 q = p + 0.7 * vec2(sin(p.y * 0.9 + p.x * 0.31), sin(p.x * 0.8 - p.y * 0.37)); return k * (1.0 - w * textureLod(uTouch, q / ${SPAN.toFixed(1)}, 0.0).r); }`,
    'float near0_(vec2 p) {',
  ].join(NL));
}

// ---- 巨人影子：燈塔兩道光（背對背）掃到誰，誰的影子就往外拉長、放大。回 [{ x, z, h, d: [往外], k }]，k＝多清楚
export function giantsAt(event, now, beacon, people) {
  if (!beacon || !people) return [];
  const turn = turns(now, 1 / SEAFOG.sweep) * Math.PI * 2, out = [];
  for (let i = 0; i < people.length && i < T.people; i++) {
    const p = people[i], x = p.x - beacon.pos[0], z = p.z - beacon.pos[2], r = Math.hypot(x, z); if (r < T.near || r > T.far) continue;
    const off = Math.abs(Math.sin(Math.atan2(z, x) - turn)); if (off > T.spread * 2.4) continue; // 正弦：兩道光差半圈，一次算完
    if (seafogVisibility(event, now, [p.x, p.z]) === null) continue; // 那裡沒有霧，沒有地方可以投
    const k = Math.exp(-((off / T.spread) ** 2)) * (p.w ?? 1) * smooth(T.near, T.near + 4, r) * (1 - smooth(T.far - 12, T.far, r)); if (k > 0.02) out.push({ id: p.id, x: p.x, z: p.z, h: p.h ?? event.ground ?? 0, d: [x / r, z / r], k });
  }
  return out.sort((a, b) => b.k - a.k).slice(0, T.giants);
}
export const GIANT_VS = [
  HEAD, `uniform mat4 uMV; uniform mat4 uP; uniform vec3 uE; uniform vec4 uAt[${T.giants + T.glows}]; uniform vec4 uTo[${T.giants + T.glows}]; out vec2 vQ; out float vK; flat out float vG; // uAt (x, 高, z, 多清楚)、uTo (往外 x, z, 影子頂比腳高幾格, 1＝光團)`,
  'void main() { int c = gl_VertexID; vec2 q = vec2(c == 1 || c == 3 ? 1.0 : -1.0, c >= 2 ? 1.0 : 0.0); vec4 a = uAt[gl_InstanceID], t = uTo[gl_InstanceID]; vQ = q; vK = a.w; vG = t.w;',
  `  if (t.w > 0.5) { vQ.y = q.y * 2.0 - 1.0; vec4 v = uMV * vec4(a.x, -a.y, a.z, 1.0); v.xy += vQ * ${T.glow.toFixed(1)}; gl_Position = uP * v; return; }`,
  `  vec3 up = vec3(t.x * ${T.reach.toFixed(1)}, t.z, t.y * ${T.reach.toFixed(1)}), side = normalize(cross(up, uE - a.xyz - up * 0.5)); vec3 w = a.xyz + vec3(0.0, 0.25, 0.0) + up * q.y + side * q.x * 0.5 * length(up); gl_Position = uP * (uMV * vec4(w.x, -w.y, w.z, 1.0)); } // 腳接著本人，沿著光的方向往外、往上立起來，左右轉向鏡頭`,
].join(NL);
// 一個站著的人：腿、身體、手、頭，全用距離算，越遠越寬、越糊；身體外圍一圈被燈照亮的霧
export const GIANT_FS = [
  HEAD, 'uniform sampler2D uBody; uniform vec4 uUv; uniform vec4 uBox; uniform float uNow; uniform vec4 uInk; uniform vec4 uGlow; in vec2 vQ; in float vK; flat in float vG; out vec4 o;',
  'float limb(vec2 p, vec2 a, vec2 b, float r) { vec2 d = b - a; return length(p - a - d * clamp(dot(p - a, d) / dot(d, d), 0.0, 1.0)) - r; }',
  'float join(float a, float b, float k) { float h = max(k - abs(a - b), 0.0) / k; return min(a, b) - h * h * k * 0.25; } // 兩塊糊在一起，沒有關節',
  'void main() { if (vG > 0.5) { float r = length(vQ), g = max(0.0, 1.0 - r); g = g * g * (0.5 + 1.2 * g * g) * vK; if (g < 0.004) discard; o = vec4(vec3(1.0, 0.8, 0.5) * g * 0.7, 0.0); return; } // 加上去的光，不擋東西',
    '  if (uBox.w > 0.5) { // 玩家自己的輪廓：放大、糊掉、跟著霧流動',
  '    float y = vQ.y, far = mix(0.35, 1.0, y); vec2 flow = 0.034 * far * vec2(sin(y * 9.0 - uNow * 1.1 + vQ.x * 3.0) + 0.6 * sin(y * 23.0 + uNow * 1.7), 0.7 * sin(vQ.x * 11.0 + uNow * 0.9 + y * 5.0)); vec2 at = vec2(vQ.x * 0.5 * uBox.x, y * uBox.y) + flow; float r = 0.028 * far + 0.012, a = 0.0;',
  '    for (int i = 0; i < 9; i++) { vec2 q = at + vec2(float(i % 3 - 1), float(i / 3 - 1)) * r * 1.5; if (abs(q.x) > 0.5 || q.y < 0.0 || q.y > 1.0) continue; vec2 t = vec2(q.x + 0.5, 1.0 - q.y); a += textureLod(uBody, mix(uUv.xy, uUv.zw, t), 0.0).a * (i == 4 ? 0.2 : 0.1); }',
  '    float edge = (1.0 - smoothstep(0.6, 1.0, abs(vQ.x))) * smoothstep(0.0, 0.1, y), k = smoothstep(0.08, 0.85, a) * edge * mix(0.95, 0.6, y) * vK * uInk.a, g = smoothstep(0.0, 0.3, a + 0.12) * edge * edge * vK * uGlow.a * (1.0 - k) * 0.6; if (k + g < 0.004) discard; o = vec4(uInk.rgb * k + uGlow.rgb * g, k); return; }',
  '  float y = vQ.y; vec2 p = vec2(abs(vQ.x) * 0.5 / mix(0.6, 1.15, y), y); float soft = mix(0.02, 0.075, y);',
  '  p.x += 0.012 * sin(y * 31.0) * y; float d = join(join(limb(p, vec2(0.036, 0.0), vec2(0.05, 0.42), 0.036), limb(p, vec2(0.0, 0.42), vec2(0.0, 0.62), 0.085), 0.05), limb(p, vec2(0.07, 0.655), vec2(0.128, 0.38), 0.03), 0.045); d = join(d, length((p - vec2(0.0, 0.775)) * vec2(1.0, 0.92)) - 0.07, 0.04);',
  '  float edge = (1.0 - smoothstep(0.55, 1.0, abs(vQ.x))) * smoothstep(0.0, 0.12, y) * (1.0 - smoothstep(0.86, 1.0, y)), a = (1.0 - smoothstep(-soft, soft, d)) * edge * mix(1.0, 0.75, y) * vK * uInk.a, g = exp(-max(d, 0.0) * 9.0) * edge * edge * vK * uGlow.a * (1.0 - a); if (a + g < 0.004) discard; o = vec4(uInk.rgb * a + uGlow.rgb * g, a); }',
].join(NL);
// 遠處的人用表情（people[].emote 0～1，接的人給）：霧裡一小團光。身邊看得清楚的人不用。回同一種資料
export function glowsAt(event, now, people) {
  const me = people?.[0], out = []; if (!me) return out;
  for (let i = 1; i < people.length && i < T.people; i++) {
    const p = people[i]; if (!(p.emote > 0) || seafogVisibility(event, now, [p.x, p.z]) === null) continue;
    const k = clamp(p.emote) * (p.w ?? 1) * smooth(5, 11, Math.hypot(p.x - me.x, p.z - me.z)); if (k > 0.02) out.push({ x: p.x, z: p.z, h: (p.h ?? event.ground ?? 0) + 2.4, k });
  }
  return out.sort((a, b) => b.k - a.k).slice(0, T.glows);
}

// 用法和 installSeafog 一樣，frame 的 o 多三個：people（[{ id, x, z, h? 腳的高度, w? 淡入, emote? }]，第一個是主角；用現有的碰人名單，見 README）、calm（玩家開了減少動態）。沒有 people＝和海霧一模一樣。
export function installFogTouch({ gl, glState, WebGL = null }) {
  const K = kit(gl, glState, WebGL), field = createFogField(); let tex = null, giant = null, vao = null, broken = null, wired = 0, sent = 0, shown = -1, last = { giants: 0, glows: 0, uploads: 0 };
  const sea = installSeafog({ gl, glState, WebGL: { createShaderProgram(g, vs, fs) { // 編的時候換；程式編好就指定讀哪一格，之後不用每格再送
    const changed = touched(fs), p = K.build(vs, changed ?? fs); if (changed) { gl.useProgram(p); gl.uniform1i(gl.getUniformLocation(p, 'uTouch'), UNIT); wired++; } return p;
  } } });
  const bind = t => { gl.activeTexture(gl.TEXTURE0 + UNIT); gl.bindTexture(gl.TEXTURE_2D, t); };
  function upload(first) {
    bind(tex); shown = field.version; // 一行 64 位元組，不用改對齊
    if (first) { gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, N, N, 0, gl.RED, gl.UNSIGNED_BYTE, field.data); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.REPEAT]]) gl.texParameteri(gl.TEXTURE_2D, k, v); } else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, N, N, gl.RED, gl.UNSIGNED_BYTE, field.data);
    sent++; last.uploads++;
  }
  function shadows(o, list) {
    if (!giant) { if (broken) return 0; const s = K.save(); try { giant = K.build(GIANT_VS, GIANT_FS); vao = gl.createVertexArray(); } catch (e) { broken = String(e?.message ?? e); } K.restore(s); if (!giant) return 0; }
    const s = K.save(), U = n => K.at(giant, n), most = T.giants + T.glows, at = new Float32Array(most * 4), to = new Float32Array(most * 4), ground = o.event.ground ?? 0, night = clamp(o.night ?? 0), sky = o.light?.sky ?? [0.1, 0.13, 0.21];
    const body = list.map(g => (g.d && o.outline?.(g.id)) || null), plain = list.filter((_, i) => !body[i]), put = some => { at.fill(0); to.fill(0); some.forEach((g, i) => { at.set([g.x, g.h, g.z, g.d ? g.k : g.k * mix(0.4, 1, night)], i * 4); to.set(g.d ? [g.d[0], g.d[1], clamp(ground + SEAFOG.top - g.h, 2, SEAFOG.top) * 0.8, 0] : [0, 0, 0, 1], i * 4); }); gl.uniform4fv(U('uAt'), at); gl.uniform4fv(U('uTo'), to); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, some.length); }; let draws = 0;
    gl.bindVertexArray(vao); gl.disable(gl.CULL_FACE); gl.enable(gl.DEPTH_TEST); gl.depthMask(false); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
    gl.useProgram(giant); gl.uniformMatrix4fv(U('uMV'), false, o.view); gl.uniformMatrix4fv(U('uP'), false, o.proj); gl.uniform3f(U('uE'), ...eyeOf(o.view)); gl.uniform4f(U('uGlow'), ...(o.beacon?.colour ?? [1, 0.9, 0.68]), 0.3 * smooth(0.05, 0.5, night) * (o.calm ? 0.5 : 1));
    gl.uniform4f(U('uInk'), sky[0] * 0.18, sky[1] * 0.18, sky[2] * 0.22, 0.78 * smooth(0.05, 0.5, night) * (o.calm ? 0.5 : 1)); gl.uniform1i(U('uBody'), UNIT); gl.uniform1f(U('uNow'), (o.now / 1000) % 628.3);
    // 有自己輪廓的（玩家）一人一筆：影子就是他現在的樣子；其餘和光團照舊一筆畫完
    list.forEach((g, i) => { const b = body[i]; if (!b) return; gl.activeTexture(gl.TEXTURE0 + UNIT); gl.bindTexture(gl.TEXTURE_2D, b.tex); gl.uniform4f(U('uUv'), ...b.uv); gl.uniform4f(U('uBox'), 1.08 * b.h / Math.max(b.w, 1e-3), 1.08, 0, 1); put([g]); draws++; });
    if (plain.length) { gl.uniform4f(U('uBox'), 0, 0, 0, 0); put(plain); draws++; } K.restore(s); return draws;
  }
  return {
    field,
    prepare: () => sea.prepare(),
    lost() { sea.lost(); tex = giant = vao = null; broken = null; wired = 0; field.clear(); },
    dispose() { sea.dispose(); if (tex) gl.deleteTexture(tex); if (giant) { gl.deleteProgram(giant); gl.deleteVertexArray(vao); } tex = giant = vao = null; wired = 0; field.clear(); },
    diagnostics() { const d = sea.diagnostics(); return { ...d, draws: d.draws + (last.giants + last.glows ? 1 : 0), vertices: d.vertices + (last.giants + last.glows) * 4, touch: wired > 0, open: field.open, sent, ...last, error: d.error ?? broken }; },
    frame(o) {
      last = { giants: 0, glows: 0, uploads: 0 };
      const tier = tierOf(o?.level, o?.performanceMode), me = o?.people?.[0], foggy = me && tier >= 0 && tier < 3 && o.event && seafogVisibility(o.event, o.now, [me.x, me.z]) !== null; // 第 4 級、還沒灌到主角：不算
      if (foggy) field.step(o.people, o.now); else field.clear();
      if (!o?.people && !tex) return sea.frame(o); // 沒給名單：和海霧一模一樣，圖都不建
      const was = glState.tex2d.get(gl.TEXTURE0 + UNIT) ?? null, unit = glState.unit; let live = false;
      // 小圖要在霧之前送好；霧自己決定要不要畫（看不到就不畫），所以第一次等它真的編好才建
      if (tex || foggy) { if (!tex) { tex = gl.createTexture(); upload(true); } else if (shown !== field.version) upload(false); else bind(tex); gl.activeTexture(unit); live = true; }
      let draws = sea.frame(o);
      if (draws && foggy && o.view && o.proj) {
        const giants = o.beacon && (o.night ?? 0) > 0.05 ? giantsAt(o.event, o.now, o.beacon, o.people) : [], list = [...giants, ...glowsAt(o.event, o.now, o.people)].filter(g => { // 整個在畫面外的不畫
          const x = g.x + (g.d?.[0] ?? 0) * T.reach, z = g.z + (g.d?.[1] ?? 0) * T.reach; return !outOfSight([Math.min(g.x, x) - 9, Math.max(g.x, x) + 9, g.h - T.glow, g.h + SEAFOG.top, Math.min(g.z, z) - 9, Math.max(g.z, z) + 9], o.view, o.proj);
        });
        const more = list.length ? shadows(o, list) : 0; if (more) { draws += more; last.giants = list.filter(g => g.d).length; last.glows = list.length - last.giants; }
      }
      if (live) { bind(was); gl.activeTexture(unit); }
      return draws;
    },
  };
}
