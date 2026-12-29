// G8L-211 落灰互動（只有畫面，不碰數值；艾音布羅克這種離火山很遠、只落灰的城）：每一步留腳印而且不會很快填平、踩多的地方變成一條深色的路、站很久的人積成灰人、搖頭「噗」一聲抖掉、
//   走開之後地上留下一塊沒有灰的人影；最濃那一兩分鐘白天整個黑、路燈亮；停了之後天先藍、地上的灰後褪。
// 不改火山灰（odin-gfx-ash.mjs）與腳印（odin-gfx-prints.mjs）：腳印用同一套，另開一份、時鐘放慢，所以留得久。
//   地上：腳印 1～2 次繪製（同雪地），人影和踩出來的路合起來 1 次（最多 96 片貼地小方塊，不讀圖）；空中：抖灰與路燈光合起來 1 次，沒有就不畫。都不讀深度。
// 時間只從 now（伺服器時刻）來，沒有亂數。腳印、灰人、人影由每支手機照「看得到的人站在哪、停多久」自己算，剛進場的人從乾淨開始。座標：x、z 是世界座標（格），高度往上為正。
import { ashAir, ashLook } from './odin-gfx-ash.mjs';
import { KIND, PRINTS, installPrints } from './odin-gfx-prints.mjs';
import { HEAD, NL, clamp, kit, mix, progressOf, smooth, tierOf, turns, unit2 } from './odin-gfx-weather-kit.mjs';

export const ASH_TOUCH = Object.freeze({
  people: 24, walkers: 6, every: 50, // 最多幾個人、同時最多幾個人蓋鞋印（同雪地；其他人只把路踩深，不然腳印表幾秒就被蓋掉）、最快幾毫秒算一次
  keep: 9, stride: 1.18, side: 0.12, jump: 6, step: 0.05, // 腳印比沙地留得久幾倍、鞋印隔幾格、左右岔開幾格、一次跳超過幾格算傳送、移動不到幾格算站著
  cake: 60, shed: 25, // 灰最大時站幾秒積成灰人、走動時幾秒自己掉光
  marks: 24, left: 0.25, away: 1.1, fill: 100, // 人影最多幾個、站到幾成才會留、走開幾格才出現、灰最大時幾秒再蓋回去
  wear: 72, cell: 2, tread: 0.07, heal: 150, // 踩出來的路：最多畫幾片、一片幾格、一步深多少、灰最大時幾秒蓋回去
  puffs: 6, bits: 7, puff: 1300, lamps: 6, // 同時幾個人在抖灰、一次幾團、多久散掉（毫秒）；路燈最多幾盞
  black: Object.freeze({ at: 0.42, in: 6000, hold: 90000, share: 0.26, out: 14000 }), // 白天變黑：從進度幾成開始、幾毫秒暗下來（實拍約 6 秒）、暗多久（不超過整場的 share）、幾毫秒亮回來
});
const T = ASH_TOUCH, DECALS = T.marks + T.wear, BITS = T.puffs * T.bits + T.lamps * 2;

// ---- 白天變黑幾成 0～1；路燈照這個開
export function ashBlack(event, now) {
  const u = event ? progressOf(event, now) : null; if (u === null || !(event.strength > 0)) return 0;
  const B = T.black, len = event.end - event.start, t = now - event.start - B.at * len, hold = Math.min(B.hold, B.share * len);
  return smooth(0, B.in, t) * (1 - smooth(B.in + hold, B.in + hold + B.out, t)) * smooth(0.3, 0.8, event.strength);
}
// 給舞台的空氣：和 ashAir 同樣的欄位，多了 lamps（路燈該亮幾成）。最濃時整個黑；停了之後天先放晴，灰（coat）照 ashAir 自己慢慢褪。
export function ashScene(event, now, at = null, night = 0) {
  const a = ashAir(event, now, at, night); if (!a) return null;
  const u = progressOf(event, now), look = ashLook(event.strength, u), near = look.coat > 0.001 ? clamp(a.coat.amount / (0.95 * look.coat)) : 1, black = ashBlack(event, now) * near, dusk = black * (1 - night);
  const k = mix(0.45, 1, black) * (1 - smooth(0.68, 0.78, u)), back = x => mix(1, x, k); // 還沒到最濃：只陰一半，看得清楚地上的灰；最濃才整個黑
  return { ...a, amount: a.amount * k, exposure: back(a.exposure) * mix(1, 0.36, dusk), fog: { ...a.fog, rgb: a.fog.rgb.map(c => c * mix(1.25, 0.24, dusk)) }, sun: { color: a.sun.color.map(back), dim: back(a.sun.dim) * mix(1, 0.05, black) }, light: { sun: a.light.sun.map(c => back(c) * mix(1, 0.45, dusk)), sky: a.light.sky.map(back) }, lamps: Math.max(night, black) };
}

// ---- 地上與身上的灰（沒有 WebGL，node 直接測）。prints：腳印那一套（createPrints）；people：[{ id, x, z, h? 腳的高度, w? 淡入, shake? 正在搖頭, sole? 腳印種類（odin-gfx-touch.mjs soleOf）, fly? 不踩地 }]，第一個是主角
export function createAshField(prints, height = () => 0) {
  const seen = new Map(), wear = new Map(), marks = [], puffs = []; let at = null, version = 0;
  const slope = (x, z) => [(height(x + 0.8, z) - height(x - 0.8, z)) / 1.6, (height(x, z + 0.8) - height(x, z - 0.8)) / 1.6];
  function clear() { if (at !== null || marks.length || wear.size) version++; seen.clear(); wear.clear(); marks.length = puffs.length = 0; prints?.clear(); at = null; }
  function leave(p) { // 走開了：站過的地方留下一塊沒有灰的人影
    if (p.clean > T.left) { if (marks.length === T.marks) marks.shift(); marks.push({ x: p.sx, z: p.sz, h: height(p.sx, p.sz), k: Math.min(1, p.clean), g: slope(p.sx, p.sz) }); version++; } p.clean = 0;
  }
  function tread(x, z) {
    const i = Math.floor(x / T.cell), j = Math.floor(z / T.cell), key = `${i},${j}`; let c = wear.get(key);
    if (!c) { if (wear.size >= T.wear * 3) { let low = null; for (const [k, v] of wear) if (!low || v.k < wear.get(low).k) low = k; wear.delete(low); } const X = (i + 0.5) * T.cell, Z = (j + 0.5) * T.cell; wear.set(key, c = { x: X, z: Z, h: height(X, Z), k: 0, g: slope(X, Z) }); }
    c.k = Math.min(1, c.k + T.tread); version++;
  }
  return {
    marks, puffs, wear, clear, get version() { return version; },
    dust: id => seen.get(id)?.dust ?? 0, // 這個人身上積了幾成灰：接的人拿去把角色調灰
    // fall 落灰量 0～1、coat 地面蒙灰幾成
    step(people, now, fall, coat) {
      if (!people?.length || !Number.isFinite(now) || !(coat > 0 || fall > 0)) { if (at !== null) clear(); return; }
      if (at !== null && now >= at && now - at < T.every) return;
      if (at !== null && now < at) clear(); if (at !== null && now - at > 2000) seen.clear(); // 時間倒退：從頭；切到背景太久：地上的留著，人重新認
      const dt = at === null ? 0 : clamp((now - at) / 1000, 0, 0.25); at = now; prints?.step(dt / T.keep, 0); let walkers = 0;
      for (let i = 0; i < people.length && i < T.people; i++) {
        const { id, x, z, h, shake, sole, fly } = people[i]; let p = seen.get(id); if (!p) seen.set(id, p = { x, z, sx: x, sz: z, clean: 0, dust: 0, trod: 0, foot: 1, shook: false });
        const dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz); p.at = now;
        if (d > T.jump) { leave(p); p.x = p.sx = x; p.z = p.sz = z; p.trod = 0; } // 傳送：原地留影，不拖腳印
        else if (d > T.step) {
          const fx = dx / d, fz = dz / d; p.x = x; p.z = z; p.dust = Math.max(0, p.dust - dt / T.shed); const kind = sole?.kind ?? KIND.shoe, stride = sole?.stride ?? T.stride;
          const own = !fly && walkers++ < T.walkers; if (!fly && coat > 0.08 && kind <= KIND.round) for (p.trod += d; p.trod >= stride;) {
            p.trod -= stride; p.foot = -p.foot; const s = sole?.side ?? T.side, cx = x - fx * p.trod - fz * p.foot * s, cz = z - fz * p.trod + fx * p.foot * s; if (own) prints?.stamp(kind, cx, cz, fx, fz, sole?.size ?? 1, 1, p.foot); tread(cx, cz);
          }
        } else { p.dust = Math.min(1, p.dust + dt * fall / T.cake); p.clean = Math.min(1, p.clean + dt * fall / T.cake); }
        const gone = Math.hypot(x - p.sx, z - p.sz); if (gone > T.away) { leave(p); p.sx = x; p.sz = z; }
        if (shake && !p.shook && p.dust > 0.12) { if (puffs.length === T.puffs) puffs.shift(); puffs.push({ id, x, z, h: h ?? height(x, z), k: p.dust, t: now }); p.dust = 0; } p.shook = Boolean(shake);
      }
      for (const [id, p] of seen) if (p.at !== now) { leave(p); seen.delete(id); }
      while (puffs.length && now - puffs[0].t > T.puff) puffs.shift();
      if (dt && fall > 0 && (marks.length || wear.size)) { // 灰還在下：慢慢蓋回去
        for (let i = marks.length - 1; i >= 0; i--) if ((marks[i].k -= dt * fall / T.fill) <= 0) marks.splice(i, 1);
        for (const [k, c] of wear) if ((c.k -= dt * fall / T.heal) <= 0) wear.delete(k); version++;
      }
    },
  };
}

// ---- 地上：uA (x, 高, z, 幾成)、uB (坡度 x, z, 種類 0 踩髒的路／1 人影, 編號)。和腳印同一種「乘上去」的混色：0.5＝不變
export const MARK_VS = [
  HEAD, `uniform mat4 uMV; uniform mat4 uP; uniform vec2 uWay; uniform vec4 uA[${DECALS}]; uniform vec4 uB[${DECALS}]; out vec2 vQ; out vec2 vW; out float vK; flat out float vF;`,
  'void main() { vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0; vec4 a = uA[gl_InstanceID], b = uB[gl_InstanceID]; vF = b.z; vK = a.w; vQ = q;',
  `  vec2 p = b.z > 0.5 ? uWay * (q.y * 1.9 + 1.75) + vec2(-uWay.y, uWay.x) * q.x : q * ${(T.cell * 1.5).toFixed(2)}; vW = a.xz + p; vec4 e = uMV * vec4(vW.x, -(a.y + dot(b.xy, p)), vW.y, 1.0), n = uP * vec4(e.xyz * (1.0 - 0.3 / length(e.xyz)), 1.0); gl_Position = uP * e; gl_Position.z = n.z / n.w * gl_Position.w; } // 往鏡頭靠一點：不會和地面搶（同腳印）`,
].join(NL);
export const MARK_FS = [
  HEAD, 'uniform float uInk; in vec2 vQ; in vec2 vW; in float vK; flat in float vF; out vec4 o;',
  'float limb(vec2 p, vec2 a, vec2 b, float r) { vec2 d = b - a; return length(p - a - d * clamp(dot(p - a, d) / dot(d, d), 0.0, 1.0)) - r; }',
  'float join(float a, float b, float k) { float h = max(k - abs(a - b), 0.0) / k; return min(a, b) - h * h * k * 0.25; }',
  'float grain(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); vec4 n = fract(sin(vec4(dot(i, vec2(12.99, 78.23)), dot(i + vec2(1.0, 0.0), vec2(12.99, 78.23)), dot(i + vec2(0.0, 1.0), vec2(12.99, 78.23)), dot(i + vec2(1.0), vec2(12.99, 78.23)))) * 437.585); return mix(mix(n.x, n.y, f.x), mix(n.z, n.w, f.x), f.y); }',
  'void main() { vec2 c = mod(vW, 512.0); float n = grain(c * 9.0) * 0.6 + grain(c * 23.0) * 0.4, k; vec3 m;',
  '  if (vF < 0.5) { k = vK * (1.0 - smoothstep(0.0, 1.0, length(vQ))) * (0.75 + 0.5 * n); m = 1.0 - vec3(0.27, 0.28, 0.29) * k * uInk; }',
  '  else { vec2 p = vec2(abs(vQ.x), vQ.y * 1.9) * vec2(1.0, 0.72); float d = join(join(limb(p, vec2(0.1, -1.36), vec2(0.13, -0.3), 0.1), limb(p, vec2(0.0, -0.28), vec2(0.0, 0.42), 0.24), 0.16), limb(p, vec2(0.24, 0.5), vec2(0.36, -0.2), 0.085), 0.14); d = join(d, length(p - vec2(0.0, 0.93)) - 0.23, 0.12) + (n - 0.5) * 0.1; // 灰斜斜落下，被人擋住的那一塊：腳在站的地方，往下風處拉長，邊緣是灰粒',
  '    float far = 0.5 + 0.5 * vQ.y; k = (1.0 - smoothstep(-0.08 - 0.06 * far, 0.05 + 0.08 * far, d)) * smoothstep(0.0, 0.3, vK) * mix(1.0, 0.7, far); m = 1.0 - vec3(0.4, 0.41, 0.42) * k * uInk; }',
  '  if (abs(m.r - 1.0) < 0.004) discard; o = vec4(m * 0.5, 1.0); }',
].join(NL);
// ---- 空中：抖灰（一團一團往外噴、往下沉）與路燈（黑天時的光，光裡看得到灰片在落）。uA (x, 高, z, 幾成)、uB (大小, 種類 0 灰／1 燈／2 燈照亮的地, 編號, 0)
export const PUFF_VS = [
  HEAD, `uniform mat4 uMV; uniform mat4 uP; uniform vec4 uA[${BITS}]; uniform vec4 uB[${BITS}]; out vec2 vQ; out float vK; flat out vec3 vF;`,
  'void main() { vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0; vec4 a = uA[gl_InstanceID], b = uB[gl_InstanceID]; vQ = q; vK = a.w; vF = b.yzw; if (b.y > 1.5) { vec4 e = uMV * vec4(a.x + q.x * b.x, -a.y, a.z + q.y * b.x, 1.0), n = uP * vec4(e.xyz * (1.0 - 0.3 / length(e.xyz)), 1.0); gl_Position = uP * e; gl_Position.z = n.z / n.w * gl_Position.w; return; } vec4 v = uMV * vec4(a.x, -a.y, a.z, 1.0); v.xy += q * b.x; gl_Position = uP * v; vec4 n = uP * (v + vec4(0.0, 0.0, 0.6, 0.0)); gl_Position.z = n.z / n.w * gl_Position.w; }',
].join(NL);
export const PUFF_FS = [
  HEAD, 'uniform vec3 uAsh; uniform float uFall; in vec2 vQ; in float vK; flat in vec3 vF; out vec4 o;',
  'float dot_(vec2 p, float s) { vec2 i = floor(p), f = fract(p) - 0.5; float r = fract(sin(dot(i, vec2(41.3, 289.1)) + s) * 4371.7); return r > 0.55 ? 1.0 - smoothstep(0.05, 0.17, length(f - 0.3 * vec2(cos(r * 40.0), sin(r * 40.0)))) : 0.0; }',
  'void main() { float r = length(vQ); if (r > 1.0) discard; float g = 1.0 - r;',
  '  if (vF.x < 0.5) { float a = smoothstep(0.0, 0.7, g + 0.12 * sin(vQ.x * 7.0 + vF.y) * sin(vQ.y * 6.0 - vF.y)) * vK; if (a < 0.004) discard; o = vec4(uAsh * a, a); return; }',
  '  if (vF.x > 1.5) { o = vec4(vec3(1.0, 0.72, 0.42) * vK * g * g * 0.42, 0.0); return; }',
  '  vec2 p = vQ * 9.0 + vec2(vF.y * 3.0, uFall * 24.0); float f = max(dot_(p, 1.0), dot_(p * 1.7 + 3.0, 2.0) * 0.7); vec3 c = mix(vec3(1.0, 0.62, 0.3), vec3(1.0, 0.86, 0.66), g * g); o = vec4(c * vK * (0.32 * g * g + 0.75 * pow(g, 7.0) + f * g * 0.42), 0.0); }',
].join(NL);

export function installAshTouch({ gl, glState, WebGL = null, height = () => 0 }) {
  const K = kit(gl, glState, WebGL); let made = null, broken = null, field = createAshField(null, height), shown = -1, now_ = null, last = { draws: 0, prints: 0, decals: 0, bits: 0 };
  function prepare() {
    if (made || broken) return Boolean(made); const s = K.save();
    try { made = { mark: K.build(MARK_VS, MARK_FS), puff: K.build(PUFF_VS, PUFF_FS), vao: gl.createVertexArray(), prints: installPrints({ gl, glState, WebGL: { createShaderProgram: (g, vs, fs) => K.build(vs, fs) }, height, sandy: () => false }) }; field = createAshField(made.prints.prints, height); shown = -1; } catch (e) { broken = String(e?.message ?? e); }
    K.restore(s); return Boolean(made);
  }
  const on = o => { const tier = tierOf(o?.level, o?.performanceMode), u = o?.event && tier >= 0 && tier < 3 && o.view && o.proj ? progressOf(o.event, o.now) : null, look = u === null ? null : ashLook(o.event.strength, u); return look && (look.coat > 0.001 || look.fall > 0.001) ? { tier, look } : null; };
  const quads = (p, n, A, B) => { gl.uniform4fv(K.at(p, 'uA'), A); gl.uniform4fv(K.at(p, 'uB'), B); return n; };
  function begin(p, o, blend) { gl.bindVertexArray(made.vao); gl.disable(gl.CULL_FACE); gl.enable(gl.DEPTH_TEST); gl.depthMask(false); gl.enable(gl.BLEND); gl.blendFuncSeparate(...blend, gl.ZERO, gl.ONE); gl.useProgram(p); gl.uniformMatrix4fv(K.at(p, 'uMV'), false, o.view); gl.uniformMatrix4fv(K.at(p, 'uP'), false, o.proj); }
  let decals = 0;
  return {
    prepare, get field() { return field; }, dust: id => field.dust(id),
    lost() { made?.prints.lost(); made = null; broken = null; field = createAshField(null, height); shown = -1; now_ = null; },
    dispose() { if (made) { made.prints.free(); gl.deleteProgram(made.mark); gl.deleteProgram(made.puff); gl.deleteVertexArray(made.vao); } this.lost(); },
    diagnostics: () => ({ ...last, marks: field.marks.length, wear: field.wear.size, ready: Boolean(made), error: broken }),
    // 地面畫完、人物之前：腳印、人影、踩出來的路。o 同 installAsh 的 frame，多 people、sun?（光從哪邊來 [x, z, 多斜]，同腳印）、fog?（[起, 迄]）
    ground(o) {
      last = { draws: 0, prints: 0, decals: 0, bits: 0 }; const w = on(o); if (!w || !o.people?.length || !prepare()) { if (now_ !== null) { field.clear(); now_ = null; } return 0; }
      now_ = o.now; field.step(o.people, o.now, w.look.fall, w.look.coat); const ink = smooth(0.05, 0.45, w.look.coat); if (!(ink > 0.01)) return 0;
      const s = K.save(), D = o.light?.dir ?? [0.5, 0.7, 0.4], n = Math.hypot(D[0], D[2]) || 1, sun = o.sun ?? [D[0] / n, D[2] / n, clamp(n / Math.max(0.05, D[1]), 0.85, 1.15)];
      if (w.tier < 2 && (field.marks.length || field.wear.size)) {
        begin(made.mark, o, [gl.DST_COLOR, gl.SRC_COLOR]);
        if (shown !== field.version) { // 有變才重送
          shown = field.version; const me = o.people[0], near = c => (c.x - me.x) ** 2 + (c.z - me.z) ** 2, A = new Float32Array(DECALS * 4), B = new Float32Array(DECALS * 4), all = [...[...field.wear.values()].sort((a, b) => near(a) - near(b)).slice(0, T.wear), ...field.marks]; decals = all.length;
          all.forEach((c, i) => { A.set([c.x, c.h, c.z, c.k], i * 4); B.set([c.g[0], c.g[1], i >= decals - field.marks.length ? 1 : 0, i], i * 4); }); quads(made.mark, decals, A, B);
        }
        const d = unit2(o.event.wind); gl.uniform2f(K.at(made.mark, 'uWay'), d[0], d[1]); gl.uniform1f(K.at(made.mark, 'uInk'), ink); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, decals); last.draws++; last.decals = decals;
      }
      K.restore(s); made.prints.draw(o.view, o.proj, sun, o.fog ?? [1e6, 2e6], false, ink); last.prints = made.prints.drawn; if (last.prints) last.draws++; K.restore(s);
      return last.draws;
    },
    // 角色畫完之後：抖灰、路燈的光。lamps?: [{ pos: [x, 高, z], size? }]（遊戲自己的夜燈會亮就不用給）
    frame(o) {
      const w = on(o); if (!w || !made) return 0; const black = o.lamps?.length ? ashBlack(o.event, o.now) : 0, list = [];
      for (const p of field.puffs) {
        const a = (o.now - p.t) / T.puff; if (!(a >= 0 && a < 1)) continue; const out = 1 - (1 - a) ** 3, ash = Math.min(1, 0.35 + p.k) * smooth(0, 0.06, a) * (1 - a) ** 1.2 * 0.9 * (o.calm ? 0.5 : 1);
        for (let i = 0; i < T.bits; i++) { const g = i * 2.399963 + p.x + p.z, r = out * (0.55 + 0.75 * ((i * 0.618) % 1)); list.push([p.x + Math.cos(g) * r, p.h + 1.75 + 0.35 * out * ((i * 0.381) % 1) - 0.9 * a * a, p.z + Math.sin(g) * r, ash, 0.3 + 0.6 * out, 0, g % 6.28, 0]); }
      }
      if (black > 0.02) for (const [i, l] of o.lamps.slice(0, T.lamps).entries()) { list.push([l.pos[0], height(l.pos[0], l.pos[2]), l.pos[2], black, (l.size ?? 5) * 1.7, 2, i, 0], [...l.pos, black, l.size ?? 5, 1, i, 0]); }
      if (!list.length) return 0; const s = K.save(), A = new Float32Array(BITS * 4), B = new Float32Array(BITS * 4), L = o.light, tone = [0, 1, 2].map(i => 0.78 * ((L?.sky?.[i] ?? 0.5) + 0.7 * (L?.sun?.[i] ?? 0.8)));
      list.forEach((v, i) => { A.set(v.slice(0, 4), i * 4); B.set(v.slice(4), i * 4); }); begin(made.puff, o, [gl.ONE, gl.ONE_MINUS_SRC_ALPHA]); quads(made.puff, list.length, A, B);
      gl.uniform3f(K.at(made.puff, 'uAsh'), ...tone); gl.uniform1f(K.at(made.puff, 'uFall'), turns(o.now, 1 / 40)); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, list.length); K.restore(s); last.draws++; last.bits = list.length; return 1;
    },
  };
}
export const PRINT_SECONDS = PRINTS.life * T.keep; // 腳印大約幾秒才淡完
