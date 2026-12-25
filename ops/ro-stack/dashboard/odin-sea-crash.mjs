// G8L-211 海面第二批（?sea=new 才有；?sea=mild 不開）：暴風的大浪撞上碼頭炸開、水沖上碼頭再流回海裡、浪尖被風扯成白霧，偶爾一道特別大的朝玩家打過來（打上玻璃那一段：odin-sea-wash.mjs）。
// 上半是算式（沒有 WebGL，scripts/test-g211-odin-sea-crash.mjs 驗），下半是著色器字串和畫法；由 odin-sea.mjs 叫。沒有頂點緩衝：形狀全用 gl_VertexID 算，每格只送一小排數字。
// 原廠對照：roBrowserLegacy 沒有這些（水是一張會動的貼圖，天氣不影響它）。
// 座標同 odin-sea-swell.mjs：x 東、z 北、高度往上為正、平常水面＝0；1 格約 0.6 公尺【推估】、重力 16.3 格／秒²。t：連續的秒數（不歸零）。
import { bigWave, heightAt, smooth } from './odin-sea-swell.mjs';
const TAU = 2 * Math.PI;
// ---- 要打到玩家的那一道：一整條往牆衝過來的大浪，前面先退水。at＝牆上那一點、n＝牆面朝外、hit＝撞上的時刻、amp 多高、wide 半條多長
export const HERO = Object.freeze({ speed: 9, from: 62, front: 4.2, back: 9, pull: 0.30, lead: 7, fall: [0.1, 1.35], wide: 24, skew: 11, last: 7 }); // 每秒幾格、從多遠開始隆起、前坡後坡多寬、退水退幾成、提早幾秒決定、撞上後幾秒落完、斜幾度撞上（水花沿碼頭一路炸過去）、撞上後幾秒收工
const SPOT = [0, 0]; // 回傳的兩個數用同一格（每格都算，不每次新建）
export function heroAt(H, t) { // 給著色器：浪頭離牆幾格（負＝還沒到）、現在多高。撞上後先頂著牆 0.1 秒，再照重力的快慢落下去
  const s = H ? t - H.hit : 0, d = s * HERO.speed; SPOT[0] = Math.min(d, 1.5); SPOT[1] = H ? H.amp * (d < 0 ? smooth(-HERO.from, -11, d) : 1 - smooth(HERO.fall[0], HERO.fall[1], s)) : 0; return SPOT;
}
export function heroHeight(H, t, x, z) { // 同下面著色器 heroWave
  const [pos, amp] = heroAt(H, t); if (amp < 0.01) return 0; const dx = x - H.at[0], dz = z - H.at[1], along = -(dx * H.n[0] + dz * H.n[1]) - pos, side = (dx * -H.n[1] + dz * H.n[0]) / H.wide;
  return amp * Math.exp(-side * side) * (1 + 0.06 * Math.sin(side * 9 + 1.3) + 0.045 * Math.sin(side * 23 + 0.4)) * (Math.exp(-((along / (along > 0 ? HERO.front : HERO.back)) ** 2)) - HERO.pull * Math.exp(-(((along - 12) / 6) ** 2)));
}
// ---- 該不該打到玻璃。寧可不打：離水近、海況夠大、鏡頭在岸上而且朝著海、沒在打、沒在過場、離上次夠久
export const HIT = Object.freeze({ near: 4.5, eye: 15, sea: 0.62, rest: 90, more: 150, blind: 0.9, first: 27, peace: 8 }); // 主角離水幾格內、鏡頭離牆幾格內、海況、至少隔幾秒、再加最多幾秒（roll＝上一次打完那一刻抽一次；每格重抽會永遠是最短的間隔）、玻璃最多幾秒看不清、起大浪後至少等幾秒才有第一道、停手幾秒才算沒在打
export const mayHit = ({ S, near, eye, front = true, fight = false, cut = false, covered = false, calm = false, last = -Infinity, t, roll = 0.5 }) => S >= HIT.sea && near <= HIT.near && eye >= 0 && eye <= HIT.eye && front && !fight && !cut && !covered && !calm && t - last >= HIT.rest + HIT.more * roll;
// ---- 撞牆：牆上每一點自己看浪峰什麼時候到（往前算 0.6 秒的最高點＝撞多大），同一點至少隔 rest 秒
export const CRASH = Object.freeze({ rest: 5, last: 5.2, far: 75, most: 48 }); // 幾秒內不再撞、一次撞的水多久散完（含退水）、離鏡頭多遠以內才算、最多同時幾點
export const byShip = (ships, x, z, l, w) => (ships ?? []).some(({ at, along: [ax, az], half: [hl, hw] }) => { const dx = x - at[0], dz = z - at[1]; return Math.abs(dx * ax + dz * az) < hl + l && Math.abs(dz * ax - dx * az) < hw + w; }); // 旁邊就是船：水花收窄、不放霧片，才不會插進船身
export function createCrash({ walls, ships }) { // walls：離線做好的 [x, z, 牆面朝外 x, z, 牆頂高出水面幾格, 迎浪幾成, 第幾段牆]，照沿牆的順序
  const P = walls.map(([x, z, nx, nz, top, open, run], i) => ({ i, x, z, nx, nz, top, open, run, tight: byShip(ships, x, z, 3, 8), t0: -1e9, k: 0, was: 0, d: 0, mark: 0 })), live = [], order = [], ahead = [0.2, 0.4, 0.6].map(d => ({ d, set: null })), nearer = (a, b) => a.d - b.d; let turn = 0, mark = 0, last = -1e9, out = null, n = 0;
  const on = p => p?.mark === mark, same = (a, b) => on(a) && on(b) && a.run === b.run && Math.abs(a.t0 - b.t0) < 0.5, row = (q, age, k, link) => { if (n >= CRASH.most) return; const i = n++ * 8; out[i] = q.x; out[i + 1] = q.z; out[i + 2] = age; out[i + 3] = k; out[i + 4] = q.nx; out[i + 5] = q.nz; out[i + 6] = link ? q.top : -q.top; out[i + 7] = q.i * 2 + (q.tight ? 0.5 : 0); };
  return { points: P, live,
    step(t, S, set, eye, hero = null) { // set：這一刻的長浪（createWaves）；hero：那一道，自己撞
      turn = (turn + 1) & 3; live.length = 0; const big = bigWave(S); if (t - last > 0.5 || t < last) for (const p of P) p.was = 9; last = t; // 一陣子沒看（轉身、切到背景）：當成浪本來就在高處，不會回來那一刻整排一起炸
      // 240 點分四格輪流查（每點差 0.07 秒看不出來），主程式少花四分之三
      for (const a of ahead) { a.set ??= set.map(({ g }) => ({ w: [0, 0, 0, 0], g })); for (let i = 0; i < set.length; i++) { const { w } = set[i], to = a.set[i].w; to[0] = w[0]; to[1] = w[1]; to[2] = w[2] + set[i].turn * a.d; to[3] = w[3]; } }
      for (const p of P) {
        if (p.t0 > t) p.t0 = -1e9; p.d = Math.hypot(p.x - eye[0], p.z - eye[2]); // 時鐘往回跳（重連、換圖）：不能卡住
        if ((p.i & 3) === turn) {
          if (p.d > CRASH.far) p.was = 9; else {
            const x = p.x + p.nx * 1.5, z = p.z + p.nz * 1.5, h = heightAt(set, x, z) * p.open + heroHeight(hero, t, x, z), level = Math.max(0.42 * big * p.open, 0.5);
            if (h > level && p.was <= level && t - p.t0 > CRASH.rest) { let top = h; for (let i = 0; i < 3; i++) top = Math.max(top, heightAt(ahead[i].set, x, z) * p.open + heroHeight(hero, t + 0.2 * (i + 1), x, z)); const k = Math.min(1.35, Math.max(0, top / 5.6) ** 1.15) * smooth(0.25, 0.45, S); if (k > 0.06) { p.t0 = t; p.k = k; } }
            p.was = h;
          }
        }
        if (t - p.t0 < CRASH.last && p.d < CRASH.far) live.push(p);
      }
      return live;
    },
    // 給著色器的點（一點 8 個數）：照沿牆的順序，相鄰又差不多同時撞的連成一片，兩端補一個「0」讓水幕收掉。太多就先留離鏡頭近的。回傳幾點
    pack(rows, t) {
      mark++; out = rows; n = 0; order.length = 0; for (const p of live) order.push(p); order.sort(nearer); let room = CRASH.most;
      for (const p of order) { if (room < 5) break; p.mark = mark; room -= on(P[p.i - 1]) || on(P[p.i + 1]) ? 1 : 3; }
      for (const p of P) {
        if (!on(p)) continue; const age = t - p.t0, before = P[p.i - 1], after = P[p.i + 1], next = same(p, after);
        if (!same(before, p)) row(before?.run === p.run ? before : p, age, 0, true); row(p, age, p.k, true); if (!next) row(after?.run === p.run ? after : p, age, 0, false);
      }
      return n;
    } };
}
// ---- 浪尖被風扯下來的白霧：每隔一小段時間在鏡頭前隨便挑一點，移到離它最近的浪頭上；那一段浪頭夠高才放一團，跟著浪和風走、慢慢散掉。避風的地方、陸地裡由著色器收掉
export const MIST = Object.freeze({ most: 20, every: 0.16, life: [1.8, 3], size: [3, 7], near: 16, far: 120 });
export function createMist(ships, rand = Math.random) {
  const list = []; let next = 0;
  return { list, step(t, dt, S, set, eye, yaw, half) {
    for (const p of list) { p.x += p.vx * dt; p.z += p.vz * dt; p.y += 0.5 * dt; p.age += dt * (byShip(ships, p.x, p.z, 8, 10) ? 5 : 1); } for (let i = list.length - 1; i >= 0; i--) if (list[i].age > list[i].life) list.splice(i, 1);
    if (next - t > 5) next = t; if (S < 0.55 || t < next || list.length >= MIST.most) return list; next = t + MIST.every / smooth(0.5, 1, S);
    const a = yaw + (rand() * 2 - 1) * Math.min(half, 0.7), r = MIST.near + (MIST.far - MIST.near) * rand() ** 1.3; let x = eye[0] + r * Math.sin(a), z = eye[2] + r * Math.cos(a);
    const { w, g, period } = set[2 + Math.floor(rand() * 3)], k = Math.hypot(w[0], w[1]), bent = (p, q) => [p + 4 * Math.sin(q * 0.031 + 1.3), q + 4 * Math.sin(p * 0.027 + 0.4)], [px, pz] = bent(x, z), q = ((px * w[0] + pz * w[1] - w[2] + Math.PI) % TAU + TAU) % TAU - Math.PI; // 同 heightAt：浪頭不是一條直線
    x -= w[0] / k * q / k; z -= w[1] / k * q / k; const [bx, bz] = bent(x, z), m = 0.62 + 0.38 * Math.cos(bx * g[0] + bz * g[1] - g[2]), h = heightAt(set, x, z); if (m < 0.78 || h < 0.35 * bigWave(S) || byShip(ships, x, z, 12, 14)) return list;
    const c = TAU / k / period; list.push({ x, z, y: h, vx: w[0] / k * c * 0.8, vz: w[1] / k * c * 0.8, age: 0, life: MIST.life[0] + (MIST.life[1] - MIST.life[0]) * rand(), size: MIST.size[0] + (MIST.size[1] - MIST.size[0]) * rand(), id: rand() }); return list;
  } };
}
// ---- 一張圖的暴風：誰在撞牆、哪裡起霧、要不要來一道打玩家的。me()：主角站哪 [x, z]；quiet()：現在能不能打（{ fight, cut, covered, calm }）；splash(從哪邊, 幾秒後)：水碰到玻璃
export function createFury(data, { me = () => null, quiet = () => ({}), splash = () => {}, rand = Math.random } = {}) {
  const crash = data.walls?.length ? createCrash(data) : null, mist = createMist(data.ships, rand), rows = new Float32Array(CRASH.most * 8), puffs = new Float32Array(MIST.most * 8); let hero = null, last = null, roll = rand(), lookAt = -Infinity, foughtAt = -Infinity, n = 0, m = 0;
  const wall = at => { let best = null, d = Infinity; for (const p of crash.points) { const e = Math.hypot(p.x - at[0], p.z - at[1]); if (e < d) { d = e; best = p; } } return [best, d]; };
  const inland = (p, eye) => (p.x - eye[0]) * p.nx + (p.z - eye[2]) * p.nz; // 鏡頭在牆的岸上這一側幾格（負＝在海那一側）
  function come(t, S, p, eye, yaw, came, amp = 5.0 + 5.4 * S) { // 來一道
    const sk = HERO.skew * Math.PI / 180 * (Math.sign(came[0] * -p.nz + came[1] * p.nx) || 1), side = Math.cos(yaw) * (p.x - eye[0]) - Math.sin(yaw) * (p.z - eye[2]);
    hero = { at: [p.x, p.z], n: [p.nx * Math.cos(sk) - p.nz * Math.sin(sk), p.nz * Math.cos(sk) + p.nx * Math.sin(sk)], hit: t + HERO.lead, amp, wide: HERO.wide, wall: p, from: [-0.5 * Math.sign(side), 0.9], wet: false }; return hero;
  }
  const okay = (t, S, eye, yaw, p, near, since) => { const q = quiet(); if (q.fight) foughtAt = t; return mayHit({ S, near, eye: inland(p, eye), front: Math.sin(yaw) * p.nx + Math.cos(yaw) * p.nz > 0.25, fight: t - foughtAt < HIT.peace && t >= foughtAt, cut: q.cut, covered: q.covered, calm: q.calm, last: since, t, roll }); };
  function strike(t, S, eye, yaw) {
    if (hero) {
      if (t > hero.hit + HERO.last || t < hero.hit - HERO.lead - 1) { hero = null; return; }
      const p = hero.wall, far = Math.max(0, inland(p, eye)); if (!hero.wet && t >= hero.hit + 0.12 + far / 40) { hero.wet = true; const at = t < hero.hit + 1.2 + far / 40 ? me() : null; if (at && okay(t, S, eye, yaw, p, Math.hypot(p.x - at[0], p.z - at[1]), -Infinity)) splash(hero.from); } // 撞上那一刻再問一次：這幾秒裡開打了、出招了、走開了，就只有浪、不上玻璃
      return;
    }
    if (S < HIT.sea) { last = null; return; } if (last === null || last > t) last = t + HIT.first - HIT.rest; // 剛起大浪：先看一陣子
    if (lookAt - t > 1) lookAt = t; if (t < lookAt) return; lookAt = t + 0.5; const at = me(); if (!at) return; const [p, near] = wall(at); if (okay(t, S, eye, yaw, p, near, last)) { last = t; roll = rand(); come(t, S, p, eye, yaw, data.came); }
  }
  return { rows, puffs,
    get hero() { return hero; }, get n() { return n; }, get m() { return m; },
    step(t, dt, S, set, eye, yaw, half, strikes = true) { // 每格一次（看得到海才叫）；strikes：這一刻准不准起新的一道
      n = m = 0; if (S <= 0.25) { hero = null; return; } if (crash) { if (hero || strikes) strike(t, S, eye, yaw); if (crash.step(t, S, set, eye, hero).length) n = crash.pack(rows, t); }
      for (const p of mist.step(t, dt, S, set, eye, yaw, half)) { const i = m++ * 8; puffs[i] = p.x; puffs[i + 1] = p.y; puffs[i + 2] = p.z; puffs[i + 3] = p.size; puffs[i + 4] = p.age / p.life; puffs[i + 5] = p.id; }
    },
    force(t, S, eye, yaw) { const at = me() ?? [eye[0], eye[2]]; return crash ? come(t, S, wall(at)[0], eye, yaw, data.came) : null; }, // 拍片、量測用：現在就來一道
    diagnostics: () => ({ n, m, hero: hero && { hit: hero.hit, wet: hero.wet }, last, roll: +roll.toFixed(2) }) };
}
// ---- 著色器。海面那一支多的一段（odin-sea-glsl.mjs HERO）：前面先退水，後面整面立起來。heroD＝離浪頂幾格（正＝還沒到）、多大
export const HERO_GLSL = [`#define H_FRONT ${HERO.front.toFixed(3)}`, `#define H_BACK ${HERO.back.toFixed(3)}`, `#define H_PULL ${HERO.pull.toFixed(3)}`, 'vec2 heroD = vec2(99.0, 0.0);', 'vec3 heroWave(vec2 p) {',
  '  if (uHero2.y < 0.01) return vec3(0.0); vec2 d = p - uHero.xy; float a = -dot(d, uHero.zw) - uHero2.x, s = dot(d, vec2(-uHero.w, uHero.z)) / uHero2.z, w = a > 0.0 ? H_FRONT : H_BACK, f = a / w, g = (a - 12.0) / 6.0, k = uHero2.y * exp(-s * s) * (1.0 + 0.06 * sin(s * 9.0 + 1.3) + 0.045 * sin(s * 23.0 + 0.4)), x = exp(-f * f), y = H_PULL * exp(-g * g);',
  '  heroD = vec2(a, k); return k * vec3(x - y, (2.0 * f / w * x - 2.0 * g / 6.0 * y) * uHero.zw);', '}'];
const NL = JSON.parse('"\\n"'), DROPS = 26, ROWS = 8, BAND = 28;
// 炸開的水花：一片一片面向鏡頭。形狀圖（uBurst，8 個時刻）存「拋出去的速度」座標裡有多厚、多亮——位置除以時間、扣掉往下掉的份量，水粒在圖裡不動，兩格混著不會有疊影；顆粒圖（uGrain）貼在同一個座標上，跟著水一起飛。
// 邊緣要像水霧不像剪紙：濃淡＝1−(1−厚度)^份量，薄的地方自己散成一粒一粒；顆粒在畫面上固定一樣細：兩級倍率（差兩倍）照水花多大交替淡入淡出；落下時上下拉長。根部貼著水面、頂端被風往岸上帶
const BURST_VS = ['  if (mode == 0) {', '    int l = (v / 6) % 2, i = v / 12; vec4 a = uC[2 * i], b = uC[2 * i + 1]; float st = a.w > 0.9 ? 4.0 : 3.0; bool tight = fract(b.w) > 0.25; if (a.w < 0.06 || (tight && l == 1) || abs(mod(b.w * 0.5, l == 0 ? st : 2.0 * st) - float(l)) > 0.5) return;', // 隔幾點才放一片，霧片再稀一倍：站在牆邊時一片就滿版，疊太多層很貴
  '    float r1 = rnd(b.w * 3.7 + uHow.z), r2 = rnd(b.w * 5.3 + 1.0 + uHow.z), top = abs(b.z), big = mix(0.16, 1.15, a.w) * (0.56 + 0.88 * r1) * (l == 0 ? 1.0 : 1.15), t = (a.z - 0.10 * r2) / sqrt(big) * (l == 0 ? 1.0 : 0.62); if (t < 0.04 || t > 2.4) return;',
  '    float up = 0.55 * top * min(1.0, 0.4 + a.w), lo = l == 0 ? 0.25 : 0.6 * up, w = 2.0 * (2.16 + 5.4 * t) * max(big, 0.62) * (tight ? 0.5 : 1.0), h = 19.08 * t * big + up - lo, y = lo + e.y * h - 0.5 * G * t * t * big, in1 = uHow.y * (l == 0 ? 0.10 * a.z + 0.10 * a.z * a.z : 0.30 * a.z + 0.26 * a.z * a.z) * e.y - 0.35;',
  '    vec2 to = uEye.xz - a.xy; float far = max(length(to), 1.5); to /= far; vec2 side = vec2(-to.y, to.x), p = a.xy - b.xy * in1 + side * (e.x - 0.5) * w; q = vec3(p.x, uLevel.x + y, p.y);',
  '    float f = log2(max(h * uPx.y * uPx.x * 0.5 / far / (l == 0 ? 346.0 : 760.0), 0.25)), k = floor(f); vG = vec4(exp2(k), f - k, 1.0 / (1.0 + 1.6 * smoothstep(0.45, 1.5, t)), w / h);', // 346：顆粒圖一點畫成 1.35 個像素
  '    vT = vec4(r1 > 0.5 ? e.x : 1.0 - e.x, e.y, 7.0 * pow(clamp((t - 0.12) / 2.28, 0.0, 1.0), 0.625), in1 - dot(side, b.xy) * (e.x - 0.5) * w); vP.w = y; vR = vec4(float(l), r2 * 7.0, (1.0 - smoothstep(1.5, 2.4, t)) * uHow.w, top);'];
const BURST_FS = ['  float i0 = floor(vT.z), i1 = min(i0 + 1.0, 7.0), lod = vR.x * 1.6; vec2 cell = vec2(vT.x, 1.0 - vT.y) * vec2(0.984, 0.987) + vec2(0.008, 0.006), A = mix(textureLod(uBurst, (cell + vec2(mod(i0, 4.0), floor(i0 * 0.25))) * vec2(0.25, 0.5), lod).ra, textureLod(uBurst, (cell + vec2(mod(i1, 4.0), floor(i1 * 0.25))) * vec2(0.25, 0.5), lod).ra, vT.z - i0); float p = min(A.x, 0.985); if (p < 0.012) discard;',
  '  vec2 g = vec2(vT.x * vG.w, vT.y * vG.z) * vG.x, o = vR.y * vec2(1.0, 0.7), g1 = texture(uGrain, g + o).ra, g2 = texture(uGrain, g * 2.0 + o).ra; float m = vG.y, n = ((g1.x - 0.5) * (1.0 - m) + (g2.x - 0.5) * m) * inversesqrt(m * m + (1.0 - m) * (1.0 - m)), dots = max(g1.y * (1.0 - m), g2.y * m);',
  '  float a = 1.0 - pow(1.0 - p, 4.6 * exp2(4.6 * n - 1.2 * (1.0 - p))), on = smoothstep(0.1, 0.9, vT.w); a = vR.x < 0.5 ? max(a, min(dots * 1.5, 1.0) * smoothstep(0.03, 0.30, p) * 0.85) : a * 0.60;',
  '  a *= vR.z * smoothstep(0.0, 0.9, vP.w - vR.w * on + 0.9 * (1.0 - on)) * smoothstep(1.2, 3.2, D); if (a < 0.006) discard; vec3 c = sqrt(clamp(vC * vec3(0.82, 0.85, 0.85) * clamp(0.66 + 0.85 * (A.y - 0.5) + 0.34 * n + 0.10 * vT.y, 0.2, 1.15), 0.0, 1.0)); color = vec4(mix(c, uAir.rgb, fog) * a, a);'];
// 五種畫法同一支程式（uHow.x）：0 炸開的水花（每個撞牆點一片水、旁邊一片慢慢飄走的霧，都面向鏡頭）、1 飛出去的水珠、2 沖上碼頭再流回海裡的一層水、3 打玩家那一道浪頂端的霧帶、4 外海浪尖被風扯下來的白霧
// uC：(x, z, 撞上幾秒, 多大)、(牆面朝外 x, z, 牆頂高出水面（負＝不和下一點相連）, 沿牆第幾格（小數 0.5＝旁邊就是船）)；uP：(x, 高, z, 多大)、(過了幾成, 亂數, 0, 0)；uHow：(畫哪一種, 風把水往岸上吹多快, 亂數, 打折)
export const crashCount = (mode, { n, m }, tall) => (mode === 0 ? n * 12 : mode === 1 ? n * DROPS : mode === 2 ? (n - 1) * ROWS * 6 : mode === 3 ? (tall > 1 ? BAND * 4 * 6 : 0) : m); // 每種畫法這一格要幾個頂點
export const crashCode = top => { // top：海面共用的那一段（odin-sea-glsl.mjs seaTop：參數、長浪、那一道大浪）
  const vs = [...top, `#define DROPS ${DROPS}`, `#define ROWS ${ROWS}`, `uniform vec4 uC[${2 * CRASH.most}]; uniform vec4 uP[${2 * MIST.most}]; uniform vec4 uHow; uniform sampler2D uSpray, uGrain, uBurst;`,
    'out vec4 vT; out vec4 vP; flat out vec3 vC; flat out vec4 vR; flat out vec4 vG;', 'const float G = 16.3;', 'float rnd(float x) { return fract(sin(x * 12.9898) * 43758.5453); }',
    'float wav(float x, float l) { return 0.5 + 0.28 * sin(x * 0.83 + l * 2.1 + uHow.z) + 0.22 * sin(x * 2.17 - l * 1.3 + uHow.z * 2.0); }', // 沿牆一叢一叢，不是一道平的牆
    'float fan(float x, float l) { return -(0.232 * cos(x * 0.83 + l * 2.1 + uHow.z) + 0.477 * cos(x * 2.17 - l * 1.3 + uHow.z * 2.0)); }', // wav 的坡度：每一叢從中間往兩邊散開，像扇子
    'vec4 at(vec3 q) { return uVP * vec4(q.x, -q.y, q.z, 1.0); }',
    'void main() {', '  gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 1.0; vT = vP = vR = vG = vec4(0.0); vec3 am = textureLod(uSkyR, vec2(0.5), 7.0).rgb; am *= am; am = mix(vec3(dot(am, vec3(0.3, 0.5, 0.2))), am, 0.5); vC = am * (1.25 + 1.55 * uStorm.x) + uSunC.rgb * max(uSunD.y, 0.0) * 0.6;',
    '  int v = gl_VertexID, mode = int(uHow.x); vec3 q; vec2 e = vec2(v % 6 == 1 || v % 6 == 4 || v % 6 == 5 ? 1.0 : 0.0, v % 6 == 2 || v % 6 == 3 || v % 6 == 5 ? 1.0 : 0.0);',
    '  if (mode == 1) {', // 水珠：每一點 DROPS 顆，各自拋出去；落地、落海就沒了；0.03 秒的殘影像照片裡拉長的水滴
    '    int i = v / DROPS; vec4 a = uC[2 * i], b = uC[2 * i + 1]; if (a.w < 0.12) return; float n = float(v % DROPS), id = b.w * 7.31 + n * 3.17 + uHow.z, r1 = rnd(id), r2 = rnd(id + 1.7), r3 = rnd(id + 4.1), r4 = rnd(id + 7.9), t = a.z - 0.04 - 0.14 * r4; if (t < 0.0) return;',
    '    float up = sqrt(2.0 * G * mix(2.0, 17.0, a.w) * (0.20 + 0.90 * r1)), in1 = (0.4 + uHow.y * (0.30 + 0.8 * r2)) * t - 1.4 * r3 * t + 0.25 * uHow.y * t * t, y = 0.6 * abs(b.z) * a.w + up * t * (1.0 - 0.08 * t) - 0.5 * G * t * t; if (y < (in1 > 0.0 ? abs(b.z) : 0.0)) return;',
    '    vec2 tan1 = vec2(-b.y, b.x), p = a.xy - b.xy * in1 + tan1 * ((r3 - 0.5) * 2.4 + ((r4 - 0.5) * 2.4 + 1.6 * fan(b.w, 1.0)) * t), fly = vec2(-in1 / max(t, 0.1), up - G * t); q = vec3(p.x, uLevel.x + y, p.y); vec4 c = at(q); if (c.w < 0.8) return;',
    '    vec4 c2 = at(q + vec3(0.0, fly.y * 0.03, 0.0)); vec2 dir = (c2.xy / c2.w - c.xy / c.w) * vec2(uPx.y / uPx.x, 1.0) * uPx.x * 0.5; float s = mix(0.010, 0.045, r4 * r4 * r4) * (0.7 + 0.5 * a.w), S = s * uPx.y * uPx.x * 0.5 / c.w, long1 = length(dir), m = clamp(S + long1, 2.5, 42.0);',
    '    gl_Position = c; gl_PointSize = m; vT = vec4(dir / max(long1, 1e-3), clamp(S / m, 0.10, 1.0), 1.0); vR = vec4(min(1.0, S * m / 8.0) * smoothstep(0.8, 1.8, c.w) * 0.9 * uHow.w, r2, 0.0, 0.0); vC = mix(vC, uAir.rgb * uAir.rgb, 1.0 - exp(-c.w * uAir.a)); return;', '  }',
    '  if (mode == 4) {', // 浪尖白霧：避風的地方、陸地裡不放
    '    vec4 a = uP[2 * v], b = uP[2 * v + 1]; float op = textureLod(uOpen, a.xz * uOpenK.xy, 0.0).r, off = (textureLod(uShore, (a.xz - uRect.xy) * uRect.zw, 0.0).g - 0.5) * 32.0; if (op < 0.4 || off < 6.0) return; q = vec3(a.x, uLevel.x + a.y * op + 0.28 * a.w, a.z); vec4 c = at(q); if (c.w < 6.0) return; float S = a.w * uPx.y * uPx.x * 0.5 / c.w;',
    '    gl_Position = c; gl_PointSize = min(S, 440.0); vT = vec4(b.y, 0.0, b.x, 1.0); vR = vec4(sin(3.14159 * sqrt(b.x)) * (1.0 - smoothstep(380.0, 700.0, S)) * smoothstep(6.0, 14.0, c.w) * exp(-c.w * uAir.a * 0.7) * 0.42 * uHow.w, 0.0, 0.0, 0.0); return;', '  }',
    ...BURST_VS, '  } else if (mode == 3) {', // 那一道浪頂端的霧帶：沿著浪頂一整條，往岸上飄
    `    float cell = float(v / 6), w = (mod(cell, 4.0) + e.y) * 0.25, s = ((floor(cell * 0.25) + e.x) / ${BAND}.0 - 0.5) * 3.4 * uHero2.z; vec2 p = uHero.xy + vec2(-uHero.w, uHero.z) * s - uHero.zw * min(uHero2.x, -2.6); vec4 q4, m4; float h = bigSea(p, 1.0, textureLod(uShore, (p - uRect.xy) * uRect.zw, 0.0), textureLod(uOpen, p * uOpenK.xy, 0.0).r, q4, m4).x, k = smoothstep(1.2, 4.5, heroD.y), tall = (1.6 + 2.6 * k) * (0.6 + 0.8 * wav(s * 0.35, 5.0));`,
    '    p -= uHero.zw * (w * w * 3.0 + 1.3); q = vec3(p.x, uLevel.x + h + (w - 0.42) * tall, p.y); vT = vec4(s, w, uLevel.w, k);',
    '  } else {', // 碼頭上的水：先往裡面沖，再慢慢退回海裡
    '    int cell = v / 6, row = cell % ROWS, seg = cell / ROWS; if (uC[2 * seg + 1].z < 0.0) return; int i = seg + int(e.x); vec4 a = uC[2 * i], b = uC[2 * i + 1]; float k = a.w, d = (float(row) + e.y) / float(ROWS) * (1.5 + 9.0 * k), t = a.z - 0.7; vec2 p = a.xy - b.xy * (d - 0.02); q = vec3(p.x, uLevel.x + abs(b.z) + 0.05, p.y);',
    '    vT = vec4(b.w, d, t, k); vP.w = (1.5 + 9.0 * k) * (1.0 - exp(-1.9 * max(t, 0.0))) * (1.0 - smoothstep(1.6, 4.4, t)) * (0.55 + 0.9 * wav(b.w, 3.0));', '  }',
    '  vP.xyz = q; gl_Position = at(q);', '}'].join(NL);
  const fs = [...top, 'uniform vec4 uHow; uniform sampler2D uSpray, uGrain, uBurst; in vec4 vT; in vec4 vP; flat in vec3 vC; flat in vec4 vR; flat in vec4 vG; out vec4 color;', 'void main() {', '  vec3 E = uEye.xyz - vP.xyz; float D = length(E), fog = 1.0 - exp(-D * uAir.a);',
    '  if (uHow.x > 3.5) { vec2 c = gl_PointCoord * 2.0 - 1.0; float r = dot(c * vec2(1.0, 1.7), c * vec2(1.0, 1.7)); if (r > 1.0) discard; float n = texture(uSpray, gl_PointCoord * vec2(0.55, 0.30) + vT.x * 7.0 + vec2(vT.z * 0.10, 0.0)).r, a = (1.0 - r) * (1.0 - r) * (0.35 + 1.1 * n) * vR.x; color = vec4(sqrt(clamp(vC * 0.92, 0.0, 1.0)) * a, a); return; }',
    '  if (uHow.x > 2.5) { vec2 uv = vec2(vT.x * 0.035 + vT.z * 0.05, vT.y * 0.22 - vT.z * 0.03); float n = texture(uSpray, uv).r * 0.55 + texture(uSpray, uv * vec2(2.7, 1.9) + 0.4).r * 0.45, a = vT.w * smoothstep(0.0, 0.32, vT.y) * (1.0 - smoothstep(0.25, 1.0, vT.y + 0.35 * (n - 0.5))) * min(0.62 + 0.62 * n, 1.0) * smoothstep(1.5, 4.0, D) * uHow.w; color = vec4(mix(sqrt(clamp(vC * 0.95, 0.0, 1.0)), uAir.rgb, fog) * a, a); return; }',
    '  if (uHow.x > 0.5 && uHow.x < 1.5) { vec2 c = gl_PointCoord * 2.0 - 1.0; c.y = -c.y; vec2 d = vec2(dot(c, vT.xy), dot(c, vec2(-vT.y, vT.x)) / vT.z); float r = dot(d, d); if (r > 1.0) discard; float a = (1.0 - r) * vR.x; color = vec4(sqrt(clamp(vC * (0.85 + 0.3 * vR.y), 0.0, 1.0)) * a, a); return; }',
    '  if (uHow.x > 1.5) {', // 碼頭上的水：前緣一道白沫，後面一片薄薄的水反著天光，退的時候泡沫拉成一條條
    '    float t = vT.z, d = vT.y; if (t < 0.0 || vT.w < 0.04) discard; float run = t < 1.2 ? t * 2.2 : 2.64 - (t - 1.2) * 0.8; vec2 m1 = texture(uMarble, vec2(d * 0.052 - run * 0.07, vT.x * 0.125)).ra, m2 = texture(uMarble, vec2(d * 0.15 - run * 0.19 + 0.4, vT.x * 0.34 + 0.2)).ra; float front = vP.w * (0.45 + 1.30 * m1.g) + (m2.g - 0.4) * 1.4, gap = front - d, back = smoothstep(0.7, 2.0, t), in1 = smoothstep(0.0, mix(0.35, 3.2, back), gap), fade = (1.0 - smoothstep(2.4, 4.3, t)) * smoothstep(0.03, 0.22, vT.w + (m2.g - 0.4) * 0.10) * uHow.w;',
    '    float white = clamp(in1 * (exp(-max(gap, 0.0) * 1.1) * (0.5 + 0.9 * m2.g) * (1.0 - back) + (m1.g * 0.75 + m2.r * 0.5) * mix(1.5, 0.35, smoothstep(0.2, 2.2, t))), 0.0, 1.0) * fade; vec3 V = E / D, sky = textureLod(uSkyR, -V.xz / (1.0 + max(V.y, 0.05)) * 0.4762 + 0.5, 3.0).rgb; sky *= sky; float F = 0.04 + 0.80 * pow(1.0 - max(V.y, 0.0), 4.0), a = max(white * 0.88, in1 * fade * (0.16 + 0.55 * F) * smoothstep(0.0, 0.7, t)); vec3 c = mix(sky * F * 1.2, vC * 0.92, clamp(white * 0.88 / max(a, 1e-3), 0.0, 1.0)); color = vec4(sqrt(clamp(c, 0.0, 1.0)) * a, a); return;', '  }',
    ...BURST_FS, '}'].join(NL);
  return [vs, fs];
};
