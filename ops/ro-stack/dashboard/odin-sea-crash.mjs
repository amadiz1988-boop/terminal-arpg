// G8L-211 海面第二批（?sea=new 才有，預設關）：暴風的大浪撞上碼頭炸開、水沖上碼頭再流回海裡、浪尖被風扯成白霧，偶爾一道特別大的朝玩家打過來（打上玻璃那一段：odin-sea-wash.mjs）。
// 上半是算式（沒有 WebGL，scripts/test-g211-odin-sea-crash.mjs 驗），下半是著色器字串和畫法；由 odin-sea.mjs 叫。沒有頂點緩衝：形狀全用 gl_VertexID 算，每格只送一小排數字。
// 原廠對照：roBrowserLegacy 沒有這些（水是一張會動的貼圖，天氣不影響它）。
// 座標同 odin-sea-swell.mjs：x 東、z 北、高度往上為正、平常水面＝0；1 格約 0.6 公尺【推估】、重力 16.3 格／秒²。t：連續的秒數（不歸零）。
import { SURGE, inland as ashoreOf } from './odin-sea-event.mjs';
import { FLOOD, createFlood } from './odin-sea-surge.mjs';
import { bigWave, heightAt, smooth } from './odin-sea-swell.mjs';
const TAU = 2 * Math.PI;
// ---- 要打到玩家的那一道：一整條往牆衝過來的大浪，前面先退水。at＝牆上那一點、n＝牆面朝外、hit＝撞上的時刻、amp 多高、wide 半條多長
export const HERO = Object.freeze({ speed: 9, from: 62, front: 4.2, back: 9, pull: 0.30, lead: 7, fall: [-0.38, 0.20], wide: 24, skew: 11, last: 7, wet: -0.42, soon: 0.80, gap: 11, low: [-1.6, 0.1, 0.08] }); // 每秒幾格、從多遠開始隆起、前坡後坡多寬、退水退幾成、提早幾秒決定、浪頂到牆前後幾秒之間落完（前坡先到、水花已經把它遮住：浪牆躲在白水後面變矮，才不會水花、浪牆、玻璃上的水同時鋪滿畫面）、斜幾度撞上（水花沿碼頭一路炸過去）、撞上後幾秒收工、撞上後幾秒打上玻璃（浪頂還沒到，前坡已經炸開半秒了；離牆越遠越晚）、打上玻璃前幾秒留一張景（整面水牆正好在眼前）、水花沿牆每幾點一片（從主角面前那一點數起，眼前一定有）、撞牆前後幾秒之間整個畫面都是海（low：海先畫成一半大；打上玻璃的話，到水碰到玻璃後第三個數為止）
export const ROAR = Object.freeze({ from: 105, lead: 11.7, quiet: 26, pull: 0.35, off: 3, wide: 2, slant: 20, turn: 18, open: 0.4 }); // 瘋狗浪和上面差在哪：從更遠開始隆起、提早幾秒、（氣象事件的每一道都是）撞上前幾秒內不另起一道打玩家的、波谷再深幾成、再往前幾格、再寬幾格；離事件那段岸很遠的人從自己面前的碼頭看到的那一道：最多斜幾度撞上、至少偏離主浪向幾度、只打迎浪幾成以上的牆
export const ASHORE = Object.freeze({ glass: 0.25, speed: 11, soon: 0.35, back: 40 }); // 漫上岸的那一道，水漫過岸邊幾秒後打上玻璃（鏡頭離岸每 speed 格再晚一秒：先看到人被沖走，水才蓋上來；流掉以後人躺在地上）、提早幾秒留景、鏡頭離主角幾格以內才整片打上來，在岸上或海那一側都算（碼頭角的俯視就在海那一側）（使用者 12/29：站得近，玻璃就要被沖刷；平常的俯視、平視都在 30 格內，拉到很遠看整座城才只有幾滴）
const SPOT = [0, 0]; // 回傳的兩個數用同一格（每格都算，不每次新建）
export function heroAt(H, t) { // 給著色器：浪頭離牆幾格（負＝還沒到）、現在多高。快到牆時往下落，落完剛好退回平常的海面
  const s = H ? t - H.hit : 0, d = s * HERO.speed; SPOT[0] = Math.min(d, 1.5); SPOT[1] = H ? H.amp * smooth(-(H.far ?? HERO.from), -11, d) * (1 - smooth(HERO.fall[0], HERO.fall[1], s)) : 0; return SPOT;
}
export function heroHeight(H, t, x, z) { // 同下面著色器 heroWave
  const [pos, amp] = heroAt(H, t), deep = H?.deep ?? 0; if (amp < 0.01) return 0; const dx = x - H.at[0], dz = z - H.at[1], along = -(dx * H.n[0] + dz * H.n[1]) - pos, side = (dx * -H.n[1] + dz * H.n[0]) / H.wide, dip = (along - 12 - ROAR.off * deep) / (6 + ROAR.wide * deep);
  return amp * Math.exp(-side * side) * (1 + 0.06 * Math.sin(side * 9 + 1.3) + 0.045 * Math.sin(side * 23 + 0.4)) * (Math.exp(-((along / (along > 0 ? HERO.front : HERO.back)) ** 2)) - (HERO.pull + ROAR.pull * deep) * Math.exp(-dip * dip));
}
// ---- 該不該打到玻璃。寧可不打：離水近、海況夠大、鏡頭在岸上而且朝著海、沒在打、沒在過場、離上次夠久
export const HIT = Object.freeze({ near: 4.5, eye: 15, sea: 0.62, rest: 90, more: 150, blind: 0.9, first: 27, peace: 8 }); // 主角離水幾格內、鏡頭離牆幾格內、海況、至少隔幾秒、再加最多幾秒（roll＝上一次打完那一刻抽一次；每格重抽會永遠是最短的間隔）、玻璃最多幾秒看不清、起大浪後至少等幾秒才有第一道、停手幾秒才算沒在打
export const mayHit = ({ S, near, eye, front = true, fight = false, cut = false, covered = false, last = -Infinity, t, roll = 0.5 }) => S >= HIT.sea && near <= HIT.near && eye >= 0 && eye <= HIT.eye && front && !fight && !cut && !covered && t - last >= HIT.rest + HIT.more * roll;
// ---- 撞牆水花的翻頁圖（離線做好：幾百萬顆水從牆邊拋出去，照光算好；產生工具與來源見 PR）。圖存在「拋出去的速度」座標裡：位置除以時間、扣掉往下掉的份量，同一顆水在圖裡不動，所以兩個時刻可以直接混、不會有疊影。
// 三格並排，每格的 R、G、B＝相鄰三個時刻的厚度，A＝陰影：一點只讀一次圖。at 七個時刻（1 倍大的水花撞上後幾秒）、dark 每個時刻陰影多重、cut 每格存哪一段高度、frame 每格從下到上七排的左右邊（裁掉空的地方：透明的點也要錢）
export const PLUME = Object.freeze({ up: 22.32, half: [5.336, 5.6], at: [0.1, 0.22, 0.4, 0.64, 0.95, 1.34, 1.85], dark: [0.938, 0.97, 0.976, 0.967, 0.976, 1.0, 1.0], cut: [[0.0, 1.0], [0.13, 1.0], [0.31, 0.97]],
  tops: [1.0, 0.905, 0.862], frame: [
    [[0.076, 1.0], [0.087, 1.0], [0.054, 0.971], [0.044, 0.962], [0.168, 0.937], [0.203, 0.896], [0.371, 0.846]],
    [[0.068, 1.0], [0.044, 1.0], [0.044, 1.0], [0.065, 0.977], [0.187, 0.94], [0.268, 0.918], [0.369, 0.859]],
    [[0.051, 1.0], [0.041, 1.0], [0.065, 0.953], [0.151, 0.933], [0.191, 0.914], [0.295, 0.924], [0.311, 0.697]]] });
export const CARDS = 6, CARD_POINTS = 36; // 同一時間最多幾片（近的優先）、一片幾個頂點
// ---- 撞牆：牆上每一點自己看浪峰什麼時候到（往前算 0.6 秒的最高點＝撞多大），同一點至少隔 rest 秒
export const CRASH = Object.freeze({ rest: 5, last: 5.2, far: 75, most: 48 }); // 幾秒內不再撞、一次撞的水多久散完（含退水）、離鏡頭多遠以內才算、最多同時幾點
export const byShip = (ships, x, z, l, w) => (ships ?? []).some(({ at, along: [ax, az], half: [hl, hw] }) => { const dx = x - at[0], dz = z - at[1]; return Math.abs(dx * ax + dz * az) < hl + l && Math.abs(dz * ax - dx * az) < hw + w; }); // 旁邊就是船：水花收小，才不會插進船身
export function createCrash({ walls, ships }, ground = null) { // ground(x, z)：地面高出水面幾格（null＝都當平的）。walls：離線做好的 [x, z, 牆面朝外 x, z, 牆頂高出水面幾格, 迎浪幾成, 第幾段牆]，照沿牆的順序
  const P = walls.map(([x, z, nx, nz, top, open, run], i) => ({ i, x, z, nx, nz, top, open, run, tight: byShip(ships, x, z, 3, 8), t0: -1e9, k: 0, was: 0, own: 0, d: 0, mark: 0 })), live = [], order = [], ahead = [0.2, 0.4, 0.6].map(d => ({ d, set: null })), nearer = (a, b) => a.d - b.d; let turn = 0, mark = 0, last = -1e9, out = null, n = 0;
  // 沖上碼頭的水片（pack）每一點往哪邊鋪（way 的反方向）、最多沖幾格（reach）、片子頭尾補哪一點（ends；null＝接著隔壁那一點）
  // 背風的牆點離線時濾掉了，前後兩點隔兩格多才算相鄰。凸出去的轉角，牆點的方向是抹圓的，照著鋪會互相交叉、切出三角形：兩面牆各自直直往裡，迎浪多的那面鋪滿到尖端，另一面離轉角幾格就最多沖幾格
  const axis = p => (Math.abs(p.nx) > Math.abs(p.nz) ? [Math.sign(p.nx), 0] : [0, Math.sign(p.nz)]), beside = (a, b) => Boolean(a && b) && a.run === b.run && Math.hypot(a.x - b.x, a.z - b.z) < 2.9, dot = (a, b, [u, v]) => (b.x - a.x) * u + (b.z - a.z) * v;
  const sharp = (a, b) => axis(a).join() !== axis(b).join() && dot(a, b, axis(a)) < 0, flat = p => { let d = 0; while (d < 11 && Math.abs(ground(p.x - p.way[0] * (d + 0.3), p.z - p.way[1] * (d + 0.3)) - p.top) < 0.35) d++; return d; }; // 牆頂往裡面幾格是平的：斜坡、石頭上不鋪沖上來的水
  for (const p of P) {
    const near = [P[p.i - 1], P[p.i + 1]].map(q => (beside(p, q) ? q : null)), tip = near.map(q => q !== null && sharp(p, q)), [u, v] = axis(p), along = [-v, u], f = (near[1] ? dot(p, near[1], along) : near[0] ? dot(near[0], p, along) : 1) < 0 ? -1 : 1;
    p.way = tip[0] || tip[1] ? [u, v] : [p.nx, p.nz]; p.reach = ground ? flat(p) : 11;
    p.ends = near.map((q, j) => { if (q && !tip[j]) return null; const e = f * (2 * j - 1), full = tip[j] && (p.open > q.open || p.open === q.open && j === 1); return { i: p.i + j - 0.5, x: p.x - v * e, z: p.z + u * e, way: p.way, top: p.top, full, less: tip[j] && !full, reach: tip[j] && !full ? 0 : p.reach }; });
  }
  for (const p of P) p.ends.forEach((e, j) => { if (e?.less) for (let q = p; q; q = q.ends[j ? 0 : 1] ? null : P[q.i + 1 - 2 * j]) q.reach = Math.min(q.reach, Math.hypot(q.x - e.x, q.z - e.z)); });
  let newest = null, veiled = false; // 剛在眼前炸開的那一片、現在不放水花（玻璃上都是水）
  // 水花片：撞上那一刻決定。一片看得到的大約五格寬，旁邊剛放過就不必；滿了就換掉最遠的那片（近的優先）
  const slots = Array.from({ length: CARDS }, () => ({ p: null, t0: -1e9, big: 1, seed: 0, h: 0 })), long = s => PLUME.at[6] * Math.sqrt(s.big), busy = (s, t) => s.p !== null && t >= s.t0 && t - s.t0 < long(s), farther = (a, b) => (b.p?.d ?? 0) - (a.p?.d ?? 0);
  const foot = (p, h) => Math.min(Math.max(h, 0), p.top + 1); // 牆腳的水多高（漫過牆頂多記一格：打玩家那一道）
  function card(p, t, h, sure) { // sure：打玩家那一道的，不看旁邊剛放過沒
    const r = Math.abs(Math.sin(p.i * 12.9898 + t * 7.8233) * 43758.5453) % 1, big = Math.min((0.16 + 1.30 * p.k) * (0.68 + 0.64 * r), 1.3) * (p.tight ? 0.6 : 1), span = Math.max(2, Math.round(3.4 * Math.max(big, 0.5))); let to = null; if (veiled) return;
    for (const s of slots) { if (!busy(s, t)) { to = s; continue; } if (!sure && s.p.run === p.run && Math.abs(s.p.i - p.i) <= span && t - s.t0 < 1) return; }
    to ??= slots.reduce((a, b) => (b.p.d > a.p.d ? b : a)); if (busy(to, t) && to.p.d <= p.d) return; to.p = p; to.t0 = t; to.big = big; to.seed = r * 7.31 % 1; to.h = foot(p, h); if (p.d < 9 && big > 0.35) newest = to;
  }
  const on = p => p?.mark === mark, same = (a, b) => on(a) && on(b) && !a.ends[1] && Math.abs(a.t0 - b.t0) < 0.5, row = (q, age, k, link) => { if (n >= CRASH.most) return; const i = n++ * 8; out[i] = q.x; out[i + 1] = q.z; out[i + 2] = age; out[i + 3] = k; out[i + 4] = q.way[0]; out[i + 5] = q.way[1]; out[i + 6] = link ? q.top : -q.top; out[i + 7] = q.i * 2 + q.reach / 16; };
  return { points: P, live, veil(on) { veiled = on; if (on) for (const s of slots) s.p = null; }, // 玻璃被水整片蓋住的那一刻：水花當場拿掉、先不放新的（大浪的水花一片就鋪滿畫面，隔著水又看不出來）；水快流完再放開
    spat(t) { if (!newest || t - newest.t0 < 0.55) return null; const { p } = newest; newest = null; return p; }, // 眼前那一片炸開半秒後（水珠飛到鏡頭了）回那一點一次
    step(t, S, set, eye, hero = null) { // set：這一刻的長浪（createWaves）；hero：那一道，自己撞
      turn = (turn + 1) & 3; live.length = 0; const big = bigWave(S); if (t - last > 0.5 || t < last) for (const p of P) p.was = 9; last = t; // 一陣子沒看（轉身、切到背景）：當成浪本來就在高處，不會回來那一刻整排一起炸
      // 240 點分四格輪流查（每點差 0.07 秒看不出來），主程式少花四分之三
      for (const a of ahead) { a.set ??= set.map(({ g }) => ({ w: [0, 0, 0, 0], g })); for (let i = 0; i < set.length; i++) { const { w } = set[i], to = a.set[i].w; to[0] = w[0]; to[1] = w[1]; to[2] = w[2] + set[i].turn * a.d; to[3] = w[3]; } }
      for (const p of P) {
        if (p.t0 > t) p.t0 = -1e9; p.d = Math.hypot(p.x - eye[0], p.z - eye[2]); // 時鐘往回跳（重連、換圖）：不能卡住
        if ((p.i & 3) === turn) {
          if (p.d > CRASH.far) p.was = 9; else {
            const x = p.x + p.nx * 1.5, z = p.z + p.nz * 1.5, own = heroHeight(hero, t, x, z), h = heightAt(set, x, z) * p.open + own, level = Math.max(0.42 * big * p.open, 0.5);
            const mine = own > level && p.own <= level; if (mine || h > level && p.was <= level && t - p.t0 > CRASH.rest) { let top = h; for (let i = 0; i < 3; i++) top = Math.max(top, heightAt(ahead[i].set, x, z) * p.open + heroHeight(hero, t + 0.2 * (i + 1), x, z)); const k = Math.min(1.35, Math.max(0, top / 5.6) ** 1.15) * smooth(0.45, 0.65, S); if (k > 0.06) { p.t0 = t; p.k = k; if (!mine || (p.i - hero.wall.i) % HERO.gap === 0) card(p, t, h, mine); if (mine && hero.ashore) p.k = 0; } } // 漫上岸的那一道自己鋪水（odin-sea-surge.mjs），不再鋪薄薄的那一層
            p.was = h; p.own = own; // own：打玩家那一道自己多高。它一到就炸，不管這裡剛才撞過沒
          }
        }
        if (t - p.t0 < CRASH.last && p.d < CRASH.far) live.push(p);
      }
      for (const s of slots) if (busy(s, t)) { const { p } = s, x = p.x + p.nx * 1.5, z = p.z + p.nz * 1.5; s.h = foot(p, heightAt(set, x, z) * p.open + heroHeight(hero, t, x, z)); } // 水花的根部每格跟著水面：那一道 0.2 秒就退下去，慢一拍牆會整面露出來再突然蓋滿
      return live;
    },
    // 給著色器的水花片（一片 8 個數）：[x, z, 撞上幾秒, 多大]、[牆面朝外 x, z, 牆頂高出水面, 牆腳的水現在多高（×32 取整）＋亂數]；遠的先畫。回傳幾片
    cards(to, t) { let i = 0; slots.sort(farther); for (const s of slots) { if (!busy(s, t) || s.p.d > CRASH.far) continue; const { p } = s; to[i] = p.x; to[i + 1] = p.z; to[i + 2] = t - s.t0; to[i + 3] = s.big; to[i + 4] = p.nx; to[i + 5] = p.nz; to[i + 6] = p.top; to[i + 7] = Math.floor(s.h * 32) + s.seed; i += 8; } return i / 8; },
    // 給著色器的點（一點 8 個數）：照沿牆的順序，相鄰又差不多同時撞的連成一片，兩端補一個「0」讓水幕收掉（鋪滿到轉角尖端的那頭不收）。太多就先留離鏡頭近的。回傳幾點
    pack(rows, t) {
      mark++; out = rows; n = 0; order.length = 0; for (const p of live) if (p.reach > 0) order.push(p); order.sort(nearer); let room = CRASH.most;
      for (const p of order) { if (room < 5) break; p.mark = mark; room -= !p.ends[0] && on(P[p.i - 1]) || !p.ends[1] && on(P[p.i + 1]) ? 1 : 3; }
      for (const p of P) {
        if (!on(p)) continue; const age = t - p.t0, before = P[p.i - 1], after = P[p.i + 1], [head, tail] = p.ends;
        if (!same(before, p)) row(head ?? before, age, head?.full ? p.k : 0, true); row(p, age, p.k, true); if (!same(p, after)) row(tail ?? after, age, tail?.full ? p.k : 0, false);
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
// ---- 一張圖的暴風：誰在撞牆、哪裡起霧、要不要來一道打玩家的。me()：主角站哪 [x, z]；quiet()：現在能不能打（{ fight, cut, covered }）；splash(從哪邊, 幾秒後)：水碰到玻璃；wet(人, 多濕)：漫上岸的水碰到誰
export function createFury(data, { me = () => null, quiet = () => ({}), splash = () => {}, wet = () => {}, ground = null, rand = Math.random } = {}) {
  const crash = data.walls?.length ? createCrash(data, ground) : null, flood = createFlood({ ground: ground ?? (() => 0), wet, rand }), mist = createMist(data.ships, rand), rows = new Float32Array(CRASH.most * 8), puffs = new Float32Array(MIST.most * 8), cards = new Float32Array(CARDS * 8); let hero = null, last = null, roll = rand(), lookAt = -Infinity, foughtAt = -Infinity, n = 0, m = 0, c = 0;
  const wall = (at, open = 0) => { let best = null, d = Infinity; for (const p of crash.points) { if (p.open < open) continue; const e = Math.hypot(p.x - at[0], p.z - at[1]); if (e < d) { d = e; best = p; } } return [best, d]; };
  const inland = (p, eye) => (p.x - eye[0]) * p.nx + (p.z - eye[2]) * p.nz; // 鏡頭在牆的岸上這一側幾格（負＝在海那一側）
  const spin = ([x, z], deg) => { const a = deg * Math.PI / 180; return [x * Math.cos(a) - z * Math.sin(a), z * Math.cos(a) + x * Math.sin(a)]; };
  const facing = ({ shore }, at) => { const [, side] = ashoreOf(shore, at[0], at[1]), k = Math.min(shore.half, Math.max(-shore.half, side)); return { x: shore.o[0] + shore.along[0] * k, z: shore.o[1] + shore.along[1] * k, nx: -shore.land[0], nz: -shore.land[1] }; }; // 主角面前的那一點岸。不找最近的那片牆：站在碼頭角上時最近的是旁邊那面，會當成背對著海
  // 來一道。surge：氣象事件的那一道（odin-sea-event.mjs surges；hit＝浪頂到牆的秒數），全服同一刻、同樣高。ashore：就打在事件那段岸上、漫上來，每個人看到的是同一道；離那裡很遠的人只看得到瘋狗浪，從自己面前的碼頭打上來（太斜就撞不上這面牆：最多斜 slant 度）
  function come(t, S, p, eye, yaw, surge = null, ashore = false) {
    const [a, b] = data.came, off = Math.atan2(a * p.nz - b * p.nx, a * p.nx + b * p.nz) * 180 / Math.PI, side = Math.cos(yaw) * (p.x - eye[0]) - Math.sin(yaw) * (p.z - eye[2]), roar = Boolean(surge?.rogue), sign = Math.sign(off) || 1; // off：這面牆朝外的方向離主浪向幾度
    const n = ashore ? spin([-surge.shore.land[0], -surge.shore.land[1]], surge.slant) : surge ? spin([a, b], Math.min(off + ROAR.slant, Math.max(off - ROAR.slant, sign * (ROAR.turn + Math.abs(surge.slant))))) : spin([p.nx, p.nz], HERO.skew * (Math.sign(-off) || 1));
    hero = { id: surge?.id, at: ashore ? surge.shore.o : [p.x, p.z], n, hit: surge?.hit ?? t + HERO.lead, lead: roar ? ROAR.lead : HERO.lead, far: roar ? ROAR.from : HERO.from, deep: Number(roar), amp: (5.0 + 5.4 * S) * (surge?.tall ?? 1), wide: HERO.wide, wall: p, from: [-0.5 * Math.sign(side), 0.9], ashore: ashore ? surge : null, soon: false, wet: false, glass: 0, low: false };
    if (ashore) flood.start(surge, hero.hit - SURGE.crest / 1000); return hero;
  }
  const okay = (t, S, eye, yaw, p, near, since, back = 0) => { const q = quiet(); if (q.fight) foughtAt = t; return mayHit({ S, near, eye: Math.max(0, inland(p, eye) - back), front: back === Infinity || Math.sin(yaw) * p.nx + Math.cos(yaw) * p.nz > 0.25, fight: t - foughtAt < HIT.peace && t >= foughtAt, cut: q.cut, covered: q.covered, last: since, t, roll }); };
  const over = () => { if (hero?.glass === 2) crash.veil(false); hero = null; };
  function land(t, S, eye, yaw, p, w) { // 水碰到玻璃的那一刻。撞上才問：這幾秒裡開打了、出招了、走開了，就只有浪、不上玻璃
    const at = me(); if (!at) return; if (!w) { if (okay(t, S, eye, yaw, p, Math.hypot(p.x - at[0], p.z - at[1]), -Infinity)) { splash(hero.from); hero.glass = 1; } return; }
    const [d] = ashoreOf(w.shore, at[0], at[1]), q = quiet(); if (d > -1 && Math.min(d, hero.stood ?? d) < w.mid + 1 && d < w.reach + 1 && Math.abs(inland(p, eye) - d) <= ASHORE.back && okay(t, S, eye, yaw, p, 0, -Infinity, Infinity)) { splash(hero.from); hero.glass = 1; } else if (d > -1 && d < w.reach + FLOOD.spray && !q.fight && !q.cut && !q.covered) splash([0, 1], true); // 沖得到人的地方（看水漫過岸邊那一刻站哪：現在可能已經被推出去了）：整片沖刷；再遠（和拉得很遠看）：十幾滴
  }
  function strike(t, S, eye, yaw) {
    if (hero) {
      if (t > hero.hit + HERO.last || t < hero.hit - hero.lead - 1) return over();
      const p = hero.wall, w = hero.ashore, far = w ? Math.abs(inland(p, eye)) : Math.max(0, inland(p, eye)), wet = w ? hero.hit - SURGE.crest / 1000 + ASHORE.glass + Math.min(far, 20) / ASHORE.speed : hero.hit + HERO.wet + far / 40; if (w && hero.stood === undefined && t >= hero.hit - SURGE.crest / 1000) { const at = me(); if (at) [hero.stood] = ashoreOf(w.shore, at[0], at[1]); } if (!hero.soon && t >= wet - (w ? ASHORE.soon : HERO.soon)) { hero.soon = true; if (t < wet) splash(null, false, true); } if (!hero.wet && t >= wet) { hero.wet = true; if (t < wet + 1) land(t, S, eye, yaw, p, w); }
      hero.low = (!hero.deep || Math.hypot(p.x - eye[0], p.z - eye[2]) < 45) && t > hero.hit + HERO.low[0] && t < (hero.glass && !w ? wet + HERO.low[2] : hero.hit + HERO.low[1]);
      if (hero.glass === 1 && t >= wet + 0.16) { hero.glass = 2; crash.veil(true); } else if (hero.glass === 2 && t >= wet + 1.5) { hero.glass = 0; crash.veil(false); }
      return;
    }
    if (S < HIT.sea) { last = null; return; } if (last === null || last > t) last = t + HIT.first - HIT.rest; // 剛起大浪：先看一陣子
    if (lookAt - t > 1) lookAt = t; if (t < lookAt) return; lookAt = t + 0.5; const at = me(); if (!at) return; const [p, near] = wall(at); if (okay(t, S, eye, yaw, p, near, last)) { last = t; roll = rand(); come(t, S, p, eye, yaw); }
  }
  return { rows, puffs, cards, flood,
    get hero() { return hero; }, get veiled() { return hero?.glass === 2; }, get n() { return n; }, get m() { return m; }, get c() { return c; },
    step(t, dt, S, set, eye, yaw, half, strikes = true, surge = null, people = () => {}) { // 每格一次（看得到海才叫）；strikes：這一刻准不准起新的一道；surge：下一道氣象事件的大浪（hit＝同一個時鐘的秒數）；people(f)：畫面上的每個人
      n = m = c = 0; flood.step(t, people); if (S <= 0.25) return over(); if (crash) {
        const soon = surge ? surge.hit - t : -1, at = me() ?? [eye[0], eye[2]], near = Boolean(surge?.shore) && Math.hypot(at[0] - surge.shore.o[0], at[1] - surge.shore.o[1]) < FLOOD.far, due = near || Boolean(surge?.rogue); // due：這一道他看得到（平常那幾道只在事件那段岸）
        if (due && soon > 1 && soon < (surge.rogue ? ROAR.lead : HERO.lead) && hero?.id !== surge.id) { const p = near ? facing(surge, at) : wall(at, ROAR.open)[0]; if (p) { last = t; over(); come(t, S, p, eye, yaw, surge, near); } }
        if (hero || strikes && !(due && soon > 0 && soon < ROAR.quiet)) strike(t, S, eye, yaw); if (crash.step(t, S, set, eye, hero).length) n = crash.pack(rows, t); c = crash.cards(cards, t); const p = crash.spat(t); if (p && okay(t, 1, eye, yaw, p, 0, -Infinity)) splash([0, 1], true);
      }
      for (const p of mist.step(t, dt, S, set, eye, yaw, half)) { const i = m++ * 8; puffs[i] = p.x; puffs[i + 1] = p.y; puffs[i + 2] = p.z; puffs[i + 3] = p.size; puffs[i + 4] = p.age / p.life; puffs[i + 5] = p.id; }
    },
    force(t, S, eye, yaw) { const at = me() ?? [eye[0], eye[2]]; return crash ? come(t, S, wall(at)[0], eye, yaw) : null; }, // 拍片、量測用：現在就來一道
    diagnostics: () => ({ n, m, c, hero: hero && { hit: hero.hit, wet: hero.wet }, flood: flood.on ? +flood.t.toFixed(2) : null, last, roll: +roll.toFixed(2) }) };
}
// 浪牆逼到眼前那一秒半，整個畫面都是海：海先畫成長寬各一半的小圖，場景裡同一個網格（頂點那支完全相同，位置、深度一樣）只把它貼上去
export const layCode = ([vs], at, count) => [vs, ['#version 300 es', `precision highp float; uniform vec4 U[${count}]; uniform sampler2D uShore, uLow; uniform vec4 uAt; in vec4 vP; in vec4 vM; out vec4 color;`,
  `void main() { if (vM.y > 0.0 && textureLod(uShore, vP.xz * U[${at.uRect / 4}].zw, 0.0).g < 0.478) discard; color = textureLod(uLow, (gl_FragCoord.xy - uAt.xy) * uAt.zw, 0.0); }`].join(NL)]; // 0.478：同海面 off < -0.7（陸地那一側）
// ---- 著色器。海面那一支多的一段（odin-sea-glsl.mjs HERO）：前面先退水，後面整面立起來。heroD＝離浪頂幾格（正＝還沒到）、多大
export const HERO_GLSL = [`#define H_FRONT ${HERO.front.toFixed(3)}`, `#define H_BACK ${HERO.back.toFixed(3)}`, `#define H_PULL ${HERO.pull.toFixed(3)}`, 'vec2 heroD = vec2(99.0, 0.0);', 'vec3 heroWave(vec2 p) {',
  `  if (uHero2.y < 0.01) return vec3(0.0); vec2 d = p - uHero.xy; float a = -dot(d, uHero.zw) - uHero2.x, s = dot(d, vec2(-uHero.w, uHero.z)) / uHero2.z, w = a > 0.0 ? H_FRONT : H_BACK, f = a / w, b = 6.0 + ${ROAR.wide.toFixed(1)} * uHero2.w, g = (a - 12.0 - ${ROAR.off.toFixed(1)} * uHero2.w) / b, k = uHero2.y * exp(-s * s) * (1.0 + 0.06 * sin(s * 9.0 + 1.3) + 0.045 * sin(s * 23.0 + 0.4)), x = exp(-f * f), y = (H_PULL + ${ROAR.pull.toFixed(2)} * uHero2.w) * exp(-g * g);`,
  '  heroD = vec2(a, k); return k * vec3(x - y, (2.0 * f / w * x - 2.0 * g / b * y) * uHero.zw);', '}'];
const NL = JSON.parse('"\\n"'), ROWS = 8, BAND = 28, num = x => (Number.isInteger(x) ? `${x}.0` : String(x)), list = (type, v) => `${type}[${v.length}](${v.map(x => (Array.isArray(x) ? `vec2(${x.map(num).join()})` : num(x)))})`;
// 炸開的水花：一次撞牆一片，面向鏡頭，照 PLUME 播。裁成水花的外形（七排、水面以下不畫），每點讀三次圖：形狀（三個時刻加陰影）、水絲粗細兩層（一層的話近看一格一格重複）
// 水絲圖（uGrain）的 R＝「厚到幾成時這一點有水」：厚的地方是實的白水，薄的地方自己撕成水絲、結點、水珠；G＝從上面打光的明暗。大塊的明暗在 PLUME 的 A。撞上後約一秒換成細一級的（水花越張越大）
// uC：createCrash cards；uHow：(只畫多不透明以上的, 風把水往岸上吹多快, 厚度多少以下不畫, 打折)：同一支畫兩次——畫海之前先畫實心的白水、寫深度（後面那一塊海就不必算），最後補半透明的邊。at、count：odin-sea-glsl.mjs AT、COUNT（和海面同一份參數）
export const cardCode = (at, count) => [['#version 300 es', 'precision highp float; precision highp int;', `uniform vec4 U[${count}]; uniform vec4 uC[${2 * CARDS}]; uniform vec4 uHow; uniform sampler2D uSkyR;`, '#define uVP mat4(U[0], U[1], U[2], U[3])', ...['uEye', 'uLevel', 'uPx', 'uAir', 'uStorm', 'uSunC', 'uSunD'].map(n => `#define ${n} U[${at[n] / 4}]`),
  `const float T[7] = ${list('float', PLUME.at)}, DARK[7] = ${list('float', PLUME.dark)}, TOP[3] = ${list('float', PLUME.tops)}; const vec2 CUT[3] = ${list('vec2', PLUME.cut)}, SIDE[21] = ${list('vec2', PLUME.frame.flat())};`,
  'out vec4 vT; out vec4 vK; flat out vec4 vW; flat out vec4 vC;', 'void main() {', '  gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vT = vW = vC = vec4(0.0); vK = vec4(0.0);',
  `  int v = gl_VertexID % ${CARD_POINTS}, c = gl_VertexID / ${CARD_POINTS}, e = v % 6; vec4 a = uC[2 * c], b = uC[2 * c + 1]; float big = a.w, foot = floor(b.w) / 32.0, over = clamp(foot - b.z, 0.0, 1.0), seed = fract(b.w), t = a.z / sqrt(max(big, 0.01)); if (t < 0.03 || t > T[6]) return;`,
  '  int k = t < T[2] ? 0 : t < T[4] ? 1 : 2, j = 2 * k; float f0 = clamp((t - T[j]) / (T[j + 1] - T[j]), 0.0, 1.0), f1 = clamp((t - T[j + 1]) / (T[j + 2] - T[j + 1]), 0.0, 1.0); vW = vec4(1.0 - f0, f0 - f1, f1, smoothstep(0.95, 1.15, t));',
  `  float lo = 0.25, up = ${num(PLUME.up)} * t * big + max(0.55 * b.z * min(1.0, 0.4 + big) - lo, 0.0), fall = 8.15 * t * t * big; vec2 cut = CUT[k];`, // 根部從水面起、往上頂到牆頂的一半多
  '  float y0 = (fall / up - cut.x) / (cut.y - cut.x), h = max(TOP[k] * float(v / 6 + (e == 2 || e == 3 || e == 5 ? 1 : 0)) / 6.0, y0); if (y0 > TOP[k]) return;', // 已經落到水面以下的不畫
  '  float m = h / TOP[k] * 6.0; int n = min(int(m), 5); vec2 lr = mix(SIDE[7 * k + n], SIDE[7 * k + n + 1], m - float(n)); float x = e == 1 || e == 4 || e == 5 ? lr.y : lr.x, at = mix(cut.x, cut.y, h), y = lo + at * up - fall;',
  `  vec2 to = uEye.xz - a.xy; float far = max(length(to), 1.5); to /= far; vec2 side = vec2(-to.y, to.x); float wide = (${num(PLUME.half[0])} + ${num(PLUME.half[1])} * t) * max(big, 0.42) * mix(0.75, 1.0, abs(dot(to, b.xy))), s = (seed > 0.5 ? 1.0 - 2.0 * x : 2.0 * x - 1.0) * wide;`, // 沿著牆看過去，一整片就變窄
  '  vec2 p = side * s - b.xy * uHow.y * 0.10 * (a.z + a.z * a.z) * at; float in1 = -dot(p, b.xy), deep = smoothstep(b.z, b.z + 2.5, y) * 9.0 - 0.35; p = a.xy + p + b.xy * max(in1 - deep, 0.0); in1 = min(in1, deep);', // in1：往岸裡幾格。低於牆頂的貼著牆面外側，不插進牆裡（會被切出一條直線）；高過牆頂的才讓風吹進來
  '  vec3 q = vec3(p.x, uLevel.x + y, p.y), E = uEye.xyz - q; float D = length(E); gl_Position = uVP * vec4(q.x, -q.y, q.z, 1.0); q += E / D * min(max(3.5 * big * clamp(dot(to, b.xy) * 1.6, 0.0, 1.0), 0.6 + 0.9 * over), D * 0.4); vec4 near = uVP * vec4(q.x, -q.y, q.z, 1.0); gl_Position.z = near.z / near.w * gl_Position.w;', // 從海那一側看：深度往鏡頭靠幾格，碼頭的轉角、前面的浪頭才不會從水花裡戳出來；水漫過牆頂的那幾片在岸上看也要多靠一點；最多一格半，再多就切過站在岸邊的人、繫纜柱

  `  float K = exp2(clamp(floor(log2(${num(PLUME.up * 0.64)} * big * uPx.y * uPx.x * 0.5 / far / 200.0) + 0.5), -1.0, 4.0)); vT = vec4((x + float(k)) / 3.0, 1.0 - h, vec2(dot(p - a.xy, side) / wide * 0.625, at * min(t / 0.35, 1.0)) * K + seed * vec2(7.3, 3.1));`, // 200＝顆粒圖 256 點，一點畫成 0.8 個像素。左右照實際的位置，貼著牆擠扁的地方才不會拉成一條條；剛炸開的一瞬間花紋不跟著壓扁
  // torn：從上往下看時，一片水花就把畫面蓋滿：炸開之後很快撕成水絲，角色從縫裡看得到（平視不撕）
  '  float shore = smoothstep(0.1, 0.9, in1), torn = smoothstep(0.45, 0.70, E.y / D) * smoothstep(0.30, 0.82, a.z); vK = vec4((y - mix(max(foot - over - 0.35, lo + 0.39), b.z, shore)) / 1.1, (1.0 - smoothstep(T[6] * 0.72, T[6], t)) * smoothstep(0.02, 0.10, t) * smoothstep(1.2, 3.2, D) * uHow.w, 1.0 - exp(-D * uAir.a), mix(clamp(big * 0.85, 0.0, 1.0), -0.62, torn));', // 根部在那一刻的水面上淡掉（飄到岸上的那部分：碼頭面上），才不會被水面切出一條直線；水面比片子的下緣還低時，下緣自己淡到 0
  '  vec3 am = textureLod(uSkyR, vec2(0.5), 7.0).rgb; am *= am; am = mix(vec3(dot(am, vec3(0.3, 0.5, 0.2))), am, 0.5); vC = vec4(sqrt((am * (1.25 + 1.55 * uStorm.x) + uSunC.rgb * max(uSunD.y, 0.0) * 0.6) * vec3(0.82, 0.85, 0.85)), dot(vW.xyz, vec3(DARK[j], DARK[j + 1], DARK[j + 2])));', '}'].join(NL),
['#version 300 es', 'precision mediump float;', `uniform highp vec4 U[${count}]; uniform highp vec4 uHow; uniform sampler2D uPlume, uGrain; in highp vec4 vT; in vec4 vK; flat in vec4 vW; flat in vec4 vC; out vec4 color;`, 'void main() {',
  '  vec2 uv = vT.zw, g2 = texture(uGrain, uv * vec2(-0.37, 0.37) + 0.21).ra, dx = dFdx(uv), dy = dFdy(uv); vec4 P = texture(uPlume, vT.xy + (g2.x - 0.5) * vec2(0.008, -0.020)); float p = dot(P.rgb, vW.xyz) * (1.0 - smoothstep(0.37, 0.49, abs(fract(vT.x * 3.0) - 0.5) + (g2.x - 0.5) * 0.10)); if (p < uHow.z) discard;', // 空的地方到這裡為止。圖的水花下半截頂到左右兩邊：那裡撕成水絲收掉，才不會露出一條直的邊
  '  vec2 g1 = textureGrad(uGrain, uv, dx, dy).ra; if (vW.w > 0.0) g1 = mix(g1, textureGrad(uGrain, uv * 2.0 + 0.37, dx * 2.0, dy * 2.0).ra, vW.w);',
  '  p += vK.w * p * (vK.w > 0.0 ? 1.0 - p : 1.0); float d = p * 1.16 - 0.06 - g1.x * 0.42 - g2.x * 0.50, thin = 1.0 - clamp(d * 2.4, 0.0, 1.0), body = smoothstep(0.0, 0.13, d), a = mix(min(p * 1.1, 1.0) * 0.58, 1.0, body) * smoothstep(0.0, 0.05, p) * smoothstep(0.0, 1.0, vK.x + (g2.x - 0.5) * 0.7) * vK.y; if (a < uHow.x) discard;',
  '  float net = 0.5 - g1.x * 0.40 - g2.x * 0.60, lit = 1.32 - 1.15 * vC.a * P.a + net * (0.16 + 0.24 * thin) + (g1.y - 0.5) * (0.07 + 0.10 * thin) + (g2.y - 0.5) * (0.05 + 0.18 * thin);', // P.a：一大團一大團的受光和陰影；net：水絲亮、水絲中間的空隙暗
  `  color = vec4(mix(min(vC.rgb * lit * mix(vec3(1.0), vec3(0.88, 0.97, 0.98), thin + P.a), 1.0), U[${at.uAir / 4}].rgb, vK.z) * a, a);`, '}'].join(NL)];
// 其餘三種同一支程式（uHow.x）：2 沖上碼頭再流回海裡的一層水、3 打玩家那一道浪頂端的霧帶、4 外海浪尖被風扯下來的白霧
// uC：(x, z, 撞上幾秒, 多大)、(牆面朝外 x, z, 牆頂高出水面（負＝不和下一點相連）, 沿牆第幾格（小數 × 16＝往裡面幾格是平的）)；uP：(x, 高, z, 多大)、(過了幾成, 亂數, 0, 0)；uHow：(畫哪一種, 風把水往岸上吹多快, 亂數, 打折)
export const crashCount = (mode, { n, m, veiled }, tall) => (mode === 2 ? (n - 1) * ROWS * 6 : mode === 3 ? (tall > 1 && !veiled ? BAND * 4 * 6 : 0) : m * 6); // 每種畫法這一格要幾個頂點
export const crashCode = top => { // top：海面共用的那一段（odin-sea-glsl.mjs seaTop：參數、長浪、那一道大浪）
  const vs = [...top, `#define ROWS ${ROWS}`, `uniform vec4 uC[${2 * CRASH.most}]; uniform vec4 uP[${2 * MIST.most}]; uniform vec4 uHow; uniform sampler2D uSheet;`,
    'out vec4 vT; out vec4 vP; flat out vec3 vC; flat out vec4 vR;',
    'float wav(float x, float l) { return 0.5 + 0.28 * sin(x * 0.83 + l * 2.1 + uHow.z) + 0.22 * sin(x * 2.17 - l * 1.3 + uHow.z * 2.0); }', // 沿牆一叢一叢，不是一道平的牆
    'vec4 at(vec3 q) { return uVP * vec4(q.x, -q.y, q.z, 1.0); }',
    'void main() {', '  gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 1.0; vT = vP = vR = vec4(0.0); vec3 am = textureLod(uSkyR, vec2(0.5), 7.0).rgb; am *= am; am = mix(vec3(dot(am, vec3(0.3, 0.5, 0.2))), am, 0.5); vC = am * (1.25 + 1.55 * uStorm.x) + uSunC.rgb * max(uSunD.y, 0.0) * 0.6;',
    '  int v = gl_VertexID, mode = int(uHow.x); vec3 q; vec2 e = vec2(v % 6 == 1 || v % 6 == 4 || v % 6 == 5 ? 1.0 : 0.0, v % 6 == 2 || v % 6 == 3 || v % 6 == 5 ? 1.0 : 0.0);',
    '  if (mode == 4) {', // 浪尖白霧：避風的地方、陸地裡不放
    '    vec4 a = uP[2 * (v / 6)], b = uP[2 * (v / 6) + 1]; float op = textureLod(uOpen, a.xz * uOpenK.xy, 0.0).r, off = (textureLod(uShore, (a.xz - uRect.xy) * uRect.zw, 0.0).g - 0.5) * 32.0; if (op < 0.4 || off < 6.0) return; e = e * 2.0 - 1.0; vec2 to = normalize(uEye.xz - a.xz); vec4 c = at(vec3(a.xz + vec2(-to.y, to.x) * e.x * a.w * 0.62, uLevel.x + a.y * op + (0.12 + 0.26 * e.y) * a.w).xzy); if (c.w < 6.0) return;',
    '    float S = a.w * uPx.y * uPx.x * 0.5 / c.w; gl_Position = c; vT = vec4(b.y, 0.0, b.x, 1.0); vP = vec4(e, 0.0, 0.0);', // 貼著浪頭的一條，比高度寬一倍多
    '    vR = vec4(sin(3.14159 * sqrt(b.x)) * (1.0 - smoothstep(380.0, 700.0, S)) * smoothstep(6.0, 14.0, c.w) * exp(-c.w * uAir.a * 0.7) * 0.5 * uHow.w, 0.0, 0.0, 0.0); return;', '  }',
    '  if (mode == 3) {', // 那一道浪頂端的霧帶：沿著浪頂一整條，往岸上飄。vP.w：高出浪面幾格（從浪面上慢慢顯出來，不會切出一條線）
    `    float cell = float(v / 6), w = (mod(cell, 4.0) + e.y) * 0.25, s = ((floor(cell * 0.25) + e.x) / ${BAND}.0 - 0.5) * 3.4 * uHero2.z; vec2 p = uHero.xy + vec2(-uHero.w, uHero.z) * s - uHero.zw * min(uHero2.x, -2.6); vec4 q4, m4; float h = bigSea(p, 1.0, textureLod(uShore, (p - uRect.xy) * uRect.zw, 0.0), textureLod(uOpen, p * uOpenK.xy, 0.0).r, q4, m4).x, k = smoothstep(1.2, 4.5, heroD.y), tall = (1.6 + 2.6 * k) * (0.6 + 0.8 * wav(s * 0.35, 5.0));`,
    '    p -= uHero.zw * (w * w * 3.0 + 1.3); q = vec3(p.x, uLevel.x + h + (w - 0.42) * tall, p.y); vP.w = h + (w - 0.42) * tall - bigSea(p, 1.0, textureLod(uShore, (p - uRect.xy) * uRect.zw, 0.0), textureLod(uOpen, p * uOpenK.xy, 0.0).r, q4, m4).x; vT = vec4(s, w, uLevel.w, k);',
    '  } else {', // 碼頭上的水：先往裡面沖，再慢慢退回海裡
    '    int cell = v / 6, row = cell % ROWS, seg = cell / ROWS; if (uC[2 * seg + 1].z < 0.0 || max(uC[2 * seg].z, uC[2 * seg + 2].z) < 0.7) return; int i = seg + int(e.x); vec4 a = uC[2 * i], b = uC[2 * i + 1]; float k = a.w, t = a.z - 0.7, R = fract(b.w) * 16.0; vP.w = min((1.5 + 9.0 * k) * (1.0 - exp(-1.9 * max(t, 0.0))) * (1.0 - smoothstep(1.6, 4.4, t)) * (0.55 + 0.9 * wav(floor(b.w), 3.0)), max(R - 0.9, 0.0)); float d = (float(row) + e.y) / float(ROWS) * min(vP.w * 1.06 + 0.9, R); vec2 p = a.xy - b.xy * (d - 0.02); q = vec3(p.x, uLevel.x + abs(b.z) + 0.05, p.y);',
    '    vT = vec4(floor(b.w), d, t, k);', '  }', // vP.w：水現在沖到往裡幾格；片子只鋪到那裡（空的地方也要錢）。最遠也留一格給前緣的泡沫，不會被切成一條直線
    '  vP.xyz = q; gl_Position = at(q); if (mode == 2) { vec4 z = at(q + normalize(uEye.xyz - q) * 0.4); gl_Position.z = z.z / z.w * gl_Position.w; }', '}'].join(NL); // 碼頭邊一圈石頭比裡面高一點：深度往鏡頭靠，水才不會被石板切成一截一截
  const fs = [...top, 'uniform vec4 uHow; uniform sampler2D uSheet; in vec4 vT; in vec4 vP; flat in vec3 vC; flat in vec4 vR; out vec4 color;', 'void main() {', '  vec3 E = uEye.xyz - vP.xyz; float D = length(E), fog = 1.0 - exp(-D * uAir.a);',
    '  if (uHow.x > 3.5) { float r = dot(vP.xy, vP.xy); if (r > 1.0) discard; float n = texture(uSheet, vec2(vP.y * 0.13 + vT.x * 7.0, vP.x * 0.05 + vT.x * 3.0 - vT.z * 0.12)).a, a = (1.0 - r) * (1.0 - r) * min(1.6 * n * n + 0.25, 1.0) * vR.x; color = vec4(sqrt(clamp(vC * 0.92, 0.0, 1.0)) * a, a); return; }', // 水絲橫著放：順著風
    '  if (uHow.x > 2.5) { /* 柔的雜訊，沒有條紋（用水絲圖會像一排直直的光柱）。從上往下看不畫：立著的一條會變成一道道斜光 */ float n = textureLod(uGust, vec2(vT.x * 0.05 - vT.z * 0.12, vT.y * 0.20 + vT.z * 0.06), 0.0).r * 0.5 + textureLod(uGust, vec2(vT.x * 0.17 - vT.z * 0.30, vT.y * 0.55 + vT.z * 0.15), 0.0).g * 0.5, a = 0.70 * vT.w * smoothstep(0.0, 1.4, vP.w) * smoothstep(0.0, 0.40, vT.y) * (1.0 - smoothstep(0.45, 1.0, vT.y)) * smoothstep(0.05, 0.95, 1.1 * n + 0.30 - 0.70 * vT.y) * smoothstep(1.5, 4.0, D) * (1.0 - smoothstep(0.45, 0.7, E.y / D)) * uHow.w; color = vec4(mix(sqrt(clamp(vC * 0.95, 0.0, 1.0)), uAir.rgb, fog) * a, a); return; }',
    // 碼頭上的水：前緣一道白沫，後面一片薄薄的水反著天光，退的時候泡沫拉成一條條
    '    float t = vT.z, d = vT.y; if (t < 0.0 || vT.w < 0.04) discard; float run = t < 1.2 ? t * 2.2 : 2.64 - (t - 1.2) * 0.8, back = smoothstep(0.7, 2.0, t); vec2 q = vec2(vT.x + uHow.z, (d - run) * mix(1.0, 0.45, back)), f1 = texture(uFoam, q * 0.21).ra, f2 = texture(uFoam, q * 0.47 + 0.37).ra; float fn = f1.x * 0.54 + f2.x * 0.36 + f2.y * 0.10;', // 泡沫和漫上岸的大浪同一套（odin-sea-surge.mjs floodCode）
     '    float gap = vP.w * (0.86 + 0.20 * sin(vT.x * 0.61 + 1.7) * sin(vT.x * 0.23 + 0.4)) + (f1.x - 0.5) * 1.3 + (f2.x - 0.5) * 0.5 - d, in1 = smoothstep(0.0, mix(0.3, 2.4, back), gap), fade = (1.0 - smoothstep(2.4, 4.3, t)) * smoothstep(0.03, 0.22, vT.w + (f1.x - 0.5) * 0.10) * uHow.w, cov = in1 * (0.95 * exp(-max(gap, 0.0) * 0.7) * (1.0 - 0.75 * back) + 0.62 * exp(-0.45 * t) * (0.6 + 0.4 * f1.y));',
     '    float white = clamp((fn - 1.0 + cov) * 2.3, 0.0, 1.0); white *= (0.55 + 0.45 * white) * fade * smoothstep(0.0, 0.25, gap); float F = 0.04 + 0.80 * pow(1.0 - max(E.y / D, 0.0), 4.0), a = max(white * 0.92, in1 * fade * (0.22 + 0.55 * F) * smoothstep(0.0, 0.4, t)); vec3 c = mix(vC * F * 0.5, vC * vec3(0.80, 0.84, 0.85) * (0.66 + 0.40 * fn), clamp(white * 0.92 / max(a, 1e-3), 0.0, 1.0)); color = vec4(sqrt(clamp(c, 0.0, 1.0)) * a, a);', '}'].join(NL);
  return [vs, fs];
};
