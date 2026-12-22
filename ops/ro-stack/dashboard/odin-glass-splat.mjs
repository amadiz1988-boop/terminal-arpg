// G8L-211 怪物噴到擋風玻璃（使用者 12/23：「不要用現實人類的血的顏色…覺得可愛有趣」「主要讓怪物的屍體貼在擋風玻璃，那感覺比較重要」）：排法、動作、打包給著色器。純邏輯，沒有 WebGL 與 DOM，node 可測。
// 主角是被砍過、撞上來貼扁的怪（怪的圖與切開在 odin-glass-splat-mob.mjs）；身下一小灘牠的果汁（糖果色），旁邊幾顆小滴。只有可愛的怪會貼；不夠三隻就用小果凍補。
// 飛過來 → 啪、橫向攤開縱向壓扁、邊緣擠出不規則一圈 → 回彈一點停住、壓在玻璃上的那一塊亮而清楚、四周退後變暗變糊 → 走走停停往下滑（下緣堆皺、上緣拉長）、留一道薄薄的痕 → 從上緣剝下來、翻下去。幾秒內全部清空，不留髒痕。
// 畫在 odin-glass-splat-gl.mjs、接 Legacy 真物件在 odin-glass-splat-stage.mjs；掛在玻璃上的接口是 odin-glass.mjs over()。
// 座標：x＝uv × 寬高比、y＝uv（往上），長度以畫布高為 1（同 odin-glass pushedDrops）。大小再乘 √寬高比：不同比例的手機佔畫面的份量一樣。
// 原廠對照：roBrowser／原版客戶端沒有東西會黏在鏡頭上；沿用的是怪自己的 SPR／ACT。
import { createBody } from './odin-glass-splat-body.mjs';
import { ROW, stretch } from './odin-glass-splat-mesh.mjs';
import { CELL, clamp, cutUp, mix, smooth } from './odin-glass-splat-mob.mjs';

export const SPLAT = Object.freeze({
  on: true, // 一鍵關閉（改 false 就完全不噴、不載圖、不佔貼圖）
  max: 6, mobs: 5, balls: 12, // 同時最多幾塊、其中貼扁的最多幾塊（圖集就這幾格）、一塊最多幾顆圓（身下那一灘＋小滴＋切口流下來的）
  sheet: 512, cell: CELL, // 圖集 512×512 切六格：五塊怪＋一格暈眩星星
  area: 0.14, trail: 0.13, // 一次斷界全部加起來最多佔畫面幾成（使用者上限 15%；估的比實際蓋住的多三成，多的留給滑出來的痕）；痕最長留多少（畫面高的倍數，上面的先乾掉）
  fly: Object.freeze([0.27, 0.42]), stick: Object.freeze([0.8, 1.4]), // 飛多久、貼住多久才開始滑（秒）
  allS: 7.9, spreadS: 1.8, // 從第一塊起飛算，幾秒內全部清空（使用者上限 8 秒）；最後一塊最晚幾秒起飛
  life: Object.freeze([4.6, 6.4]), peelS: 1.15, dryS: 1.2, // 撞上後幾秒開始剝落；剝下來翻掉、果凍乾掉各花多久
  strike: Object.freeze([3, 4, 5]), sizes: Object.freeze([0.30, 0.232, 0.19, 0.157, 0.135]), // 斷界一次幾塊；由大到小各多大（整隻的長邊，√寬高比的倍數）＝遠近感
  cutS: 2.5, faceS: 0.7, // 沉浸鏡頭切走：黏著的最多再留幾秒；切完剛好蓋住主角的臉，幾秒內淡掉
  jelly: Object.freeze([4, 6]), blob: Object.freeze([0.019, 0.031]), // 沒有可以貼的怪：噴幾團小果凍、一團多大（半徑，√寬高比的倍數）
});
const TAU = Math.PI * 2;
// 可重現的亂數（同 odin-strike.mjs rng；那支不能從這裡載：狩獵不該拉進整個斷界）
export function rng(seed) {
  let a = seed >>> 0;
  const f = () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return Object.assign(f, { in: (lo, hi) => lo + (hi - lo) * f(), int: (lo, hi) => lo + Math.floor(f() * (hi - lo + 1)), sign: () => (f() < 0.5 ? -1 : 1), pick: list => list[Math.floor(f() * list.length)] });
}

// ---- 落點 ----
// 主角整個人、按鈕要留白：x、y 是落點、R 是半徑、run 之後會往下滑多長。hero：主角的中間 [x, y]；body：他半寬、中間到腳、中間到頭頂（近景時他很大）；avoid：要避開的框 [x0, y0, x1, y1]
const BODY = [0.075, 0.07, 0.1];
export function clearOf(x, y, R, run, { hero, body = BODY, avoid = [] }) {
  const hit = (b, r) => x - r < b[2] && x + r > b[0] && y - r - run < b[3] && y + r > b[1];
  return !hit([hero[0] - body[0], hero[1] - body[1], hero[0] + body[0], hero[1] + body[2]], R) && !avoid.some(b => hit(b, R * 1.35)); // 按鈕連濺開的小滴都不准碰到
}
// 找一個落點：在兩側與上方抽，離已經有的越遠越好。side：-1 左、1 右、0 都可以；inset：最多讓幾成超出畫面邊。找不到＝null（那一塊不噴）
export function landing(rnd, { asp, hero, body, avoid, taken = [], side = 0, R, inset = 0.55, run = 0.2, top = 0.93, low = 0.42 }) {
  let best = null, far = -Infinity;
  for (let i = 0; i < 60; i++) {
    const x = rnd.in(R * inset, asp - R * inset), y = rnd.in(low, top); if ((side && Math.sign(x - hero[0]) !== side) || !clearOf(x, y, R, run, { hero, body, avoid })) continue;
    const edge = Math.min(Math.abs(x - hero[0]) / (asp / 2) + 0.6 * smooth(hero[1] + 0.15, 0.95, y), 1.2) * 0.12, gap = Math.min(0.5, ...taken.map(t => Math.hypot(x - t.x, (y - t.y) * 0.78) - R - t.R)); // 靠邊、靠上的優先；上下要離遠一點（都會往下滑）
    if (gap + edge > far) { far = gap + edge; best = { x, y, R }; }
  }
  return best && far > 0 ? best : null; // 疊到別人身上的不要
}
// 這一次每塊怎麼切：完整的最多一隻、兩半都貼的最多一對（佔兩塊）、缺一角的最多一隻，其餘都是一半。n：總共幾塊
export function howToCut(n, rnd) {
  const list = []; if (n >= 3 && rnd() < 0.55) { list.push('both'); n -= 2; } if (n >= 2 && rnd() < 0.4) { list.push('whole'); n--; } if (n >= 2 && rnd() < 0.5) { list.push('corner'); n--; } while (n-- > 0) list.push('half'); return list.sort(() => rnd() - 0.5);
}
// 斷界收尾：這一次噴什麼。victims：倒下的怪 [{ id, job, col, w、h 圖的大小（像素）, flat 可不可以貼, pic, ang 玩家那一刀劃過牠的方向, seen 現在在不在畫面裡（在的優先） }]；last：上一次的結果（連續兩次的塊數與第一塊的邊都不一樣）；few：省電，一塊＋幾滴
// → { mobs 貼扁幾塊, jelly 幾團, first, list: [{ kind 'mob'｜'jelly', victim, piece, at 幾秒後起飛, until 幾秒時一定要沒了, x, y, R, hw, hh, run, slow }] }（照起飛順序）
export function planStrike(victims, view, rnd, last = null, few = false) {
  const { asp } = view, U = Math.sqrt(asp), away = v => Number(v.seen === false), pool = [...victims].sort(() => rnd() - 0.5).sort((a, b) => away(a) - away(b)), flats = [], taken = [], list = [], bulk = v => Math.max(v.w, v.h), first = last?.first ? -last.first : rnd.sign();
  for (const far of [0, 1]) { const kinds = new Map(); for (const v of pool) if (v.flat && away(v) === far) { if (!kinds.has(v.job)) kinds.set(v.job, []); kinds.get(v.job).push(v); } for (let n = 0, more = true; more; n++) { more = false; for (const g of kinds.values()) if (g[n]) { flats.push(g[n]); more = true; } } } // 畫面裡的先；先一種一隻，不夠才重複
  const want = few ? 1 : rnd.pick(SPLAT.strike.filter(n => n !== last?.mobs)), hows = few ? ['half'] : howToCut(want, rnd), cast = [...flats.slice(0, hows.length).sort((a, b) => bulk(b) * rnd.in(0.7, 1.3) - bulk(a)), ...flats.slice(hows.length)]; // 本來就大的怪多半貼得大；後面的是候補（前面的放不下、兩半變成一塊時補上）
  cast.forEach((v, i) => {
    if (list.length >= want) return; const how = hows[i] ?? 'half', pieces = cutUp(v.pic, how, v.ang, rnd), px = SPLAT.sizes[few ? 1 : Math.min(i, SPLAT.sizes.length - 1)] * U * rnd.in(0.93, 1.07) / bulk(v) * (how === 'whole' ? 1 : 1.16), side = i % 2 ? -first : first; let mate = null; // px：圖的一個像素多大
    pieces.forEach((piece, n) => {
      if (list.length >= SPLAT.mobs) return; const down0 = rnd.in(0.17, 0.3);
      if (mate) { // 另一半：順著切口錯開、再拉開一點；放不下就自己找地方
        const hw = piece.w * px / 2, hh = piece.h * px / 2, R = Math.max(hw, hh) * 1.05, [dx, dy] = [0, 1].map(k => (piece.at[k] - pieces[0].at[k]) * px), far = Math.hypot(dx, dy) || 1, apart = 1.6 + 0.035 / far, x = mate.x + dx * apart * 1.15 + rnd.in(-0.012, 0.012), y = mate.y - dy * apart - rnd.in(0, 0.02);
        if (x > hw && x < asp - hw && y < 0.95 && clearOf(x, y, R, 0.12, view) && !taken.some(t => t !== mate && Math.hypot(x - t.x, y - t.y) < R + t.R)) { taken.push({ x, y, R }); list.push({ kind: 'mob', victim: v, piece, x, y, R: Math.min(hw, hh), hw, hh, run: down0, slow: y > mate.y ? rnd.in(0.45, 0.7) : rnd.in(1.25, 1.5), with: mate.q }); return; }
      }
      for (const [z, down, where, low] of [[1, down0, side], [0.9, 0.14, side], [0.8, 0.08, 0], [0.62, 0.04, 0, 0.3], [0.48, 0.03, 0, 0.2]]) { // 窄的手機：先縮短要滑的路，再縮小、換邊；主角特寫時可以貼到下面兩角
        const hw = piece.w * px * z / 2, hh = piece.h * px * z / 2, p = landing(rnd, { ...view, taken, side: where, R: Math.max(hw, hh) * 1.12, inset: 0.9 * hw / Math.max(hw, hh), run: down, low }); if (!p) continue;
        const q = { kind: 'mob', victim: v, piece, ...p, R: Math.min(hw, hh), hw, hh, run: Math.max(down, 0.16) }; taken.push(p); list.push(q); if (!n && z === 1) mate = { ...p, q }; break;
      }
    });
  });
  const mobs = list.length, blobs = few ? (mobs ? 0 : 2) : mobs >= 3 && flats.length >= 3 ? 0 : rnd.int(...SPLAT.jelly) - mobs; // 可以貼的不到三隻：有幾隻貼幾隻，其餘小果凍補（顏色取自這一刀倒下的怪，先挑不貼的那些）
  for (let i = 0; i < blobs && pool.length; i++) { const others = pool.filter(v => !v.flat), v = (others.length ? others : pool)[i % (others.length || pool.length)], R = rnd.in(...SPLAT.blob) * U, p = landing(rnd, { ...view, taken, side: i % 2 ? -first : first, R: R * 2.2, run: 0.12 }); if (p) { taken.push(p); list.push({ kind: 'jelly', victim: v, x: p.x, y: p.y, R, run: rnd.in(0.1, 0.18) }); } }
  if (!list.length && pool.length) { const R = SPLAT.blob[1] * U, p = landing(rnd, { ...view, body: [0.03, 0.03, 0.03], R: R * 2.2, run: 0.03, low: 0.2 }); if (p) list.push({ kind: 'jelly', victim: pool[0], x: p.x, y: p.y, R, run: 0.1 }); } // 主角佔滿畫面、哪裡都放不下：有怪倒下就至少一團
  const k = Math.sqrt(Math.min(1, SPLAT.area / Math.max(1e-6, coverOf(list, asp)))); for (const q of list) for (const f of ['R', 'hw', 'hh']) if (q[f]) q[f] *= k; // 超過上限就整批等比縮小
  const pairs = list.filter(q => q.with), order = list.filter(q => !q.with).sort(() => rnd() - 0.5); let t = 0; order.forEach((q, i) => { if (i) t += rnd.in(0.24, 0.55); q.at = t; }); // 啪、啪、啪：先後錯開，大小順序隨機；另一半緊跟著
  const squeeze = Math.min(1, SPLAT.spreadS / Math.max(t, 0.01)); for (const q of order) q.at *= squeeze; for (const q of pairs) { q.at = q.with.at + rnd.in(0.07, 0.13); delete q.with; } for (const q of list) { q.until = SPLAT.allS; q.slow = (q.slow ?? 1) * mix(0.75, 1.1, clamp((0.93 - q.y) / 0.5)); } // 上面的滑慢一點、下面的快一點：不會一路疊到別人身上
  return { mobs, jelly: list.length - mobs, first, list: list.sort((a, b) => a.at - b.at) };
}
// 估計佔畫面幾成（貼扁的：外框 × 身體佔的比例 × 攤開，加身下一小灘；果凍：連濺開的小滴）
export const coverOf = (list, asp) => list.reduce((s, q) => s + (q.kind === 'mob' ? q.hw * q.hh * 4 * 0.98 : Math.PI * q.R * q.R * 2), 0) / asp;

// ---- 動起來 ----
// 往下滑的路：慢慢左右飄。著色器 TRAIL 用同一個式子畫痕，改了要一起改
export const wander = (s, down) => s.x0 + 0.010 * (Math.sin(14 * down + s.seed * TAU) - Math.sin(s.seed * TAU)) + 0.004 * (Math.sin(37 * down + s.seed * 40) - Math.sin(s.seed * 40));
const out3 = x => 1 - (1 - clamp(x)) ** 3;
// 撞上那一下怎麼變形：0.035 秒攤到橫 1.4、縱 0.75，回彈一點，停在橫 1.26、縱 0.84。回傳 [橫, 縱]
export function squash(t) {
  const on = smooth(0, 0.035, t), u = Math.max(0, t - 0.035), back = Math.exp(-17 * u) * Math.cos(36 * u); return [1 + on * (0.26 + 0.14 * back), 1 - on * (0.16 + 0.09 * back)];
}
// 果凍撞上之後彈幾下：1＝平常的大小
const bounce = (t, k, w = 25) => 1 + k * Math.exp(-7.2 * t) * Math.cos(w * t);
// on：hit(s) 撞上那一刻、slide(s) 又開始滑、fall(s) 怪剝落（聲音、震動）。env（每幀，odin-glass.mjs around）：asp、rain 0～1、fog(u, v) 那一點的霧、clear(ax, ay, bx, by, r) 把玻璃裡面的霧擦開（沿用手指的擦痕圖）
export function createSplats({ rnd = rng(1), on = {} } = {}) {
  const list = []; let calm = false;
  // q：planStrike 的一筆；aim()：起飛那一刻從哪裡來 { x, y, k }（k＝那時看起來是撞上時的幾倍大；鏡頭會動，所以要飛了才問）；col：果汁色；cell：圖集哪一格（貼扁的圖備好了才有）
  function add(q, { from: aim, col, asp }) {
    if (list.length >= SPLAT.max) return null; const from = typeof aim === 'function' ? aim() : aim, mob = q.kind === 'mob', { hw = q.R, hh = q.R, piece } = q, tilt = mob ? q.turn ?? rnd() * TAU : 0, chord = piece?.chord, c = Math.cos(tilt), sn = Math.sin(tilt), out = (x, y) => [(c * x * hw - sn * y * hh) * 1.26, (sn * x * hw + c * y * hh) * 0.84]; // 切過的轉少一點：切口還看得出是那一刀的方向
    const s = { kind: q.kind, piece: piece ?? null, col, cell: null, box: null, turned: false, asp, x0: q.x, y0: q.y, x: q.x, y: q.y, R: q.R, hw, hh, run: q.run, seed: rnd(), wait: q.at ?? 0, age: 0, until: q.until ?? Infinity, fly: rnd.in(...SPLAT.fly) * (from.k > 0.45 ? 0.75 : 1), from, aim: typeof aim === 'function' ? aim : null, t: -1, tilt, spin: rnd.sign() * rnd.in(0.9, 1.4) * TAU,
      stick: rnd.in(...SPLAT.stick) + (mob ? 0.3 : 0), life: rnd.in(...SPLAT.life), slip: 0, gone: 0, v: 0, want: 0, hold: 0, go: false, st: 1, stv: 0, mass: 1, film: 0, thin: 0, dry: 0, off: null, grip: 1, dead: false, back: 0, side: 0, rubbed: -1, smear: null, veil: 0, said: false };
    s.life = Math.max(1.5, Math.min(s.life, s.until - s.wait - s.fly - (mob ? SPLAT.peelS : SPLAT.dryS))); // 晚到的早一點開始收：全部在同一個時限前清空
    s.slip = s.run / Math.max(1, (s.life - s.stick - 0.6) * 0.72) * (q.slow ?? 1); // 走走停停（大約一半時間在滑、越滑越快），剛好滑到收掉的時候走完 run；兩半各滑各的
    const turn = rnd() * TAU, n = mob ? rnd.int(3, chord ? 4 : 6) : rnd.int(3, 5), rim = k => { const r = piece.rim[(k % 8 + 8) % 8], a = k * TAU / 8; return out(Math.cos(a) * r, Math.sin(a) * r); };
    s.near = mob ? Array.from({ length: chord ? 4 : 5 }, (_, i) => { const [x, y] = rim(Math.floor((i + rnd()) * 8 / (chord ? 4 : 5))), L = Math.hypot(x, y) || 1, r = rnd.in(0.15, 0.28) * q.R, d = Math.max(0, L - r * 0.7) / L; return [x * d, y * d, r]; }) // 身下那一小灘：從身體輪廓往外擠出一點點
      : [[0, 0, 1], [rnd.in(0.2, 0.5) * rnd.sign(), rnd.in(-0.5, -0.2), rnd.in(0.5, 0.7)], [rnd.in(-0.3, 0.3), rnd.in(0.25, 0.5), rnd.in(0.45, 0.62)]].map(b => b.map(v => v * q.R));
    s.far = Array.from({ length: n }, (_, i) => { const a = turn + (i + rnd.in(-0.32, 0.32)) * TAU / n, k = Math.round((a / TAU % 1) * 8), [x, y] = mob ? rim(k) : [Math.cos(a) * q.R, Math.sin(a) * q.R], L = Math.hypot(x, y) || 1, d = mob ? L + q.R * rnd.in(0.22, 0.75) : q.R * rnd.in(1.3, 2.05); return { x: q.x + Math.cos(a) * d, y: q.y + Math.sin(a) * d, r: q.R * (mob ? rnd.in(0.06, 0.16) : rnd.in(0.15, 0.34)), drip: rnd.in(0.25, 1.5), v: rnd.in(0.03, 0.09), keep: 1, down: 0 }; }); // 濺開的小滴（單顆不到怪的四分之一）：小的先往下掉
    s.drips = chord ? [rnd.in(0.1, 0.38), rnd.in(0.62, 0.9)].map(k => { const [x, y] = out(mix(chord[0][0], chord[1][0], k), mix(chord[0][1], chord[1][1], k)); return { x, y, r: q.R * rnd.in(0.055, 0.1), wait: rnd.in(0.2, 0.8), v: q.R * rnd.in(0.35, 0.8), long: 0, most: q.R * rnd.in(0.7, 1.5) }; }) : []; // 切口流下來的果汁
    if (mob) { s.heavy = q.heavy ?? clamp((Math.max(hw, hh) / Math.sqrt(asp) - 0.06) / 0.1); s.fate = q.fate ?? rnd.pick(s.heavy > 0.5 ? ['slide', 'slide', 'hang'] : ['hang', 'hang', 'slide', 'drop']); s.mesh = s.soft = s.trail = null; }
    list.push(s); list.sort((a, b) => a.wait + a.fly - b.wait - b.fly); return s;
  }
  // 撞上：從這一刻的速度與角度開始算軟的身體；果汁從接觸區的邊往外擠，切口那一側、衝過去的那一側擠得多
  function smack(s) {
    const a = flight(s), b = flight({ ...s, at: 0.96 }), k = clamp(0.8 / (Math.hypot(a.x - b.x, a.y - b.y) / (0.04 * s.fly) || 1), 0, 1), flow = [(a.x - b.x) / (0.04 * s.fly) * k, (a.y - b.y) / (0.04 * s.fly) * k], way = Math.atan2(flow[1], flow[0]), c = s.piece.cut, open = c ? Math.atan2(c.side * c.ny, -c.side * c.nx) + s.tilt : null;
    s.soft = createBody(s.mesh, { hw: s.hw, hh: s.hh, x: a.x, y: a.y, turn: s.tilt, flow, rnd, heavy: s.heavy, fate: s.fate, life: s.life + SPLAT.peelS }); s.trail = new Map(); const body = s.soft, U = s.mesh, more = dir => 0.55 + 0.75 * Math.max(0, Math.cos(dir - way)) + (open === null ? 0 : 0.95 * Math.max(0, Math.cos(dir - open)));
    const rim = dir => { let best = -9, at = 0; for (const i of body.ids) { const v = (body.X[i] - s.x0) * Math.cos(dir) + (body.Y[i] - s.y0) * Math.sin(dir); if (v > best && U.D[i] > 0.02) { best = v; at = i; } } return at; };
    s.ooze = Array.from({ length: 6 }, (_, n) => { const dir = way + (n + rnd.in(-0.35, 0.35)) * TAU / 6, i = rim(dir); return { i, dir, r: s.R * rnd.in(0.07, 0.12) * more(dir), x: body.X[i], y: body.Y[i] }; });
    s.far = Array.from({ length: 5 }, () => { const dir = (open !== null && rnd() < 0.4 ? open : way) + rnd.in(-1.1, 1.1), d = Math.max(s.hw, s.hh) * rnd.in(1.15, 1.9); return { x: s.x0 + Math.cos(dir) * d, y: s.y0 + Math.sin(dir) * d, r: s.R * rnd.in(0.05, 0.13), drip: rnd.in(0.25, 1.5), v: rnd.in(0.03, 0.09), keep: 1, down: 0 }; });
  }
  // 滑過的地方留下痕：每一列記住接觸區掃過的左右兩邊；身體離開之後慢慢乾
  function smear(s, dt) {
    const b = s.soft; for (const [n, r] of s.trail) { if (!r.on) r.wet -= dt * 0.38; r.on = false; if (r.wet <= 0) s.trail.delete(n); }
    if (b.t < 0.35) return; const top = Math.floor((b.y + b.reach * 1.6) / ROW); for (let n = Math.floor((b.y - b.reach * 1.6) / ROW); n <= top; n++) { const p = b.span((n + 0.5) * ROW), r = s.trail.get(n); if (!p) continue; const mid = (p[0] + p[1]) / 2, half = (p[1] - p[0]) * 0.36; if (r) { r.a = Math.min(r.a, mid - half); r.b = Math.max(r.b, mid + half); r.wet = Math.min(1, r.wet + dt * 6); r.on = true; } else s.trail.set(n, { n, a: mid - half, b: mid + half, wet: 0.4, on: true }); }
  }
  function land(s, { asp, clear }) { s.t = 0; s.x = s.x0; s.y = s.y0; if (s.mesh) { s.at = 1; smack(s); } if (!s.said) { s.said = true; on.hit?.(s); } if (s.veil > 0.05) clear?.(s.x / asp, s.y, s.x / asp, s.y, s.hw * 0.9); }
  function step(dt, env) {
    for (const s of list) { advance(s, dt, env); s.age += dt; const left = s.until - s.age; if (left < 1.6) s.film = Math.min(s.film, Math.max(0, left / 1.6)); if (left <= 0) s.dead = true; } // 痕在最後 1.6 秒慢慢淡掉；時限到一定清掉
    for (let i = list.length - 1; i >= 0; i--) if (list[i].dead) list.splice(i, 1);
  }
  function advance(s, dt, env) {
    const { asp, rain = 0, fog = () => 0, clear } = env, mob = s.kind === 'mob'; if (s.wait > 0) { s.wait -= dt; return; }
    if (mob && s.cell === null) return; // 圖還沒備好：等下一格
    if (calm) { s.t = Math.max(0, s.t) + dt; s.film = 0; if (s.t > 3.6) s.dead = true; return; } // 減少動態：不飛、不滑，淡入、停、淡出
    if (s.t < 0) { if (s.at === undefined && s.aim) s.from = s.aim(); s.at = (s.at ?? 0) + dt / s.fly; s.veil = fog(s.x0 / asp, s.y0); if (s.at >= 1) land(s, env); return; }
    s.t += dt; s.back += dt; if (s.smear && (s.smear.a -= dt / 0.9) <= 0) s.smear = null; s.thin = Math.min(1, s.thin + rain * dt / 3.4); s.veil = fog(s.x / asp, s.y);
    for (const b of s.far) { if (s.t < b.drip) continue; b.v = Math.min(0.4, b.v + (0.05 + 0.5 * rain) * dt); b.down += b.v * dt; b.keep = Math.max(0, b.keep - dt * (0.42 + 1.3 * rain)); }
    for (const b of s.drips) if (s.t > b.wait && b.long < b.most) b.long += b.v * (0.35 + 0.65 * Math.sin(s.t * 3 + b.x * 90) ** 2) * (1 + rain) * dt; // 也是走走停停
    if (s.soft) { const b = s.soft; b.step(dt); s.x = b.x; s.y = b.y; smear(s, dt); for (const o of s.ooze) { const k = Math.min(1, dt * (s.t < 0.3 ? 40 : 5)); o.x += (b.X[o.i] - o.x) * k; o.y += (b.Y[o.i] - o.y) * k; if (s.t > 0.6) o.r *= Math.exp(-dt / 3.2); } if (b.y < -0.5 && !s.trail.size) s.dead = true; return; }
    if (s.off !== null) { const free = smooth(0.5, 0.66, s.off); s.off += dt / SPLAT.peelS; s.v += (0.04 + 3.4 * free) * dt; s.y -= s.v * dt; s.x += s.push * free * dt; if (s.off >= 1 || s.y < -0.3) { if (s.film < 0.03) s.dead = true; else s.y = Math.min(s.y, -0.3); } s.film *= Math.exp(-dt / 0.5); return; } // 剝落：先從上緣掀開（著色器的摺線），整片離開玻璃才翻著掉下去；痕很快乾掉
    if (s.t > s.stick && !s.dry) {
      s.hold -= dt; const late = clamp((s.t - s.stick) / 4);
      if (s.hold <= 0) { s.go = !s.go && s.gone < s.run * (1.25 + rain); s.hold = s.go ? rnd.in(0.28, 0.75) : rnd.in(0.2, 0.62) * (1 - 0.45 * late) / (1 + 2 * rain); s.want = s.go ? s.slip * rnd.in(0.7, 1.35) * (1 + 0.8 * late) * (1 + 1.6 * rain) : 0; if (s.go) on.slide?.(s); }
      s.v += (s.want - s.v) * Math.min(1, dt / (s.go ? 0.15 : 0.06));
      const d = s.v * dt, was = [s.x / asp, s.y]; s.gone += d; s.y -= d; s.x = wander(s, s.gone) + s.side; if (s.veil > 0.05 && d > 0) clear?.(...was, s.x / asp, s.y, s.hw * 0.8); s.film = Math.min(1, s.film + d / (1.2 * s.R)); s.mass = Math.max(0.62, s.mass - d * 0.55 - rain * dt * 0.09);
    }
    s.stv += ((1 + (mob ? 4.5 : 3.4) * s.v - s.st) * 520 - s.stv * 13) * dt; s.st = clamp(s.st + s.stv * dt, 0.8, 1.55); // 滑的時候拉長（怪：上緣拉長、下緣堆皺，著色器做）、停下來彈一下
    s.film *= Math.exp(-dt / mix(11, 1.5, rain));
    if (s.y < -s.hh * 1.3) { if (s.film < 0.04) s.dead = true; s.film *= Math.exp(-dt / 0.6); return; }
    if (s.t > s.life - 2.4 * rain || s.grip <= 0) { if (mob) { s.off = 0; s.v = 0.02; s.push = rnd.in(0.03, 0.08) * rnd.sign(); on.fall?.(s); } else s.dry = Math.min(1, s.dry + dt / SPLAT.dryS); } // 時間到（或被抹掉）：怪剝落、果凍乾掉
    if (s.dry) { s.film *= Math.exp(-dt / 0.8); if (s.dry >= 1) s.dead = true; }
  }
  // 手指擦過（uv，R 以畫布高為 1）：碰到的果凍被帶著走、越抹越薄到沒有；濺開的小滴直接抹掉；怪黏在手指上被拖一下就掉。回傳有沒有擦到
  function rub(ax, ay, bx, by, R, asp) {
    const A = [ax * asp, ay], B = [bx * asp, by], dx = B[0] - A[0], dy = B[1] - A[1], L = Math.hypot(dx, dy); let any = false;
    const near = (x, y, r) => { const k = L > 0 ? clamp(((x - A[0]) * dx + (y - A[1]) * dy) / (L * L)) : 0; return Math.hypot(x - A[0] - dx * k, y - A[1] - dy * k) < r + R; };
    for (const s of list) {
      if (s.t < 0 || s.wait > 0) continue; let hit = false; const mob = s.kind === 'mob';
      for (const b of s.far) if (b.keep > 0 && near(b.x, b.y - b.down, b.r)) { b.keep = 0; hit = true; }
      if (s.off === null && s.grip > 0 && near(s.x, s.y, mob ? Math.min(s.hw, s.hh) * 0.9 : s.R * 0.9)) {
        hit = true; const k = mob ? 0.85 : 0.6; s.x += dx * k; s.side += dx * k; s.y += dy * k; s.y0 = Math.max(s.y0, s.y); s.gone = s.y0 - s.y; s.grip -= L / (mob ? 0.16 : 5 * s.R); s.v = 0; s.hold = 0.35; s.go = false; if (!mob) s.mass = Math.max(0.3, s.mass - L / (6.5 * s.R)); s.stv += L * 22;
      } else if (s.film > 0.02 && near(wander(s, s.y0 - clamp(B[1], s.y, s.y0)), clamp(B[1], s.y, s.y0), s.R * 0.6)) hit = true;
      if (hit) { any = true; s.back = 0; const m = s.smear, k = m && Math.min(0.5, Math.max(0, Math.hypot(B[0] - m.ax, B[1] - m.ay) - 0.16) * 6); s.smear = m ? { ax: mix(m.ax, B[0], k), ay: mix(m.ay, B[1], k), bx: B[0], by: B[1], a: 1 } : { ax: A[0], ay: A[1], bx: B[0], by: B[1], a: 1 }; s.rubbed = s.t; }
    }
    return any;
  }
  // 手指按在這裡是不是按到黏著的東西（＝擦，不轉鏡頭）
  const at = (u, v, asp) => list.some(s => s.t >= 0 && s.wait <= 0 && s.off === null && (Math.hypot((u * asp - s.x) / (s.hw * 1.5), (v - s.y) / (s.hh * 1.3)) < 1 || (s.film > 0.1 && v < s.y0 && v > s.y && Math.abs(u * asp - wander(s, s.y0 - v)) < s.R)));
  // 鏡頭切走、下一刀開始劃：全部在 S 秒內淡掉；還在飛、還沒飛的就不來了
  const fade = (S = 0.35) => { for (const s of list) if (s.t < 0) s.dead = true; else s.cut ??= S; };
  // 沉浸鏡頭切到別的角度：玻璃是同一塊，黏著的繼續滑，最多再留 S 秒就自己剝落、乾掉；還在飛、還沒飛的不來了（不能在新鏡頭裡閃一下）。
  // 剛好一塊都還沒黏上：從新鏡頭看過去的方向重飛，不會整刀都沒有。hide(s)：切完剛好擋住主角的臉，淡快一點
  function cut(hide = () => false, S = SPLAT.cutS) {
    const stuck = list.some(s => s.t >= 0);
    for (const s of list) { if (s.t < 0) { if (stuck) s.dead = true; else s.at = undefined; continue; } s.until = Math.min(s.until, s.age + S); s.life = Math.min(s.life, s.t + S - (s.kind === 'mob' ? SPLAT.peelS : SPLAT.dryS) - 0.1); if (hide(s)) s.cut ??= SPLAT.faceS; }
  }
  return { list, add, step, rub, at, fade, cut, clear() { list.length = 0; }, calm(on) { calm = Boolean(on); }, live: () => list.length > 0, isCalm: () => calm };
}

// ---- 這一刻每一塊的樣子 ----
// 飛行：在鏡頭空間走直線、加一點往上拋，所以看起來是「小小的 → 最後幾格突然變大」
export function flight(s) {
  const p = clamp(s.at ?? 0), k = 1 / (1 / s.from.k + (1 - 1 / s.from.k) * p), dx = s.x0 - s.from.x, dy = s.y0 - s.from.y, short = s.mesh ? 0.045 / (Math.hypot(dx, dy) || 1) : 0, tx = s.x0 - dx * short, ty = s.y0 - dy * short; // k：看起來的倍率＝1 ÷ 距離；short：軟的那幾塊撞上之後還會往前衝一段，先扣掉
  return { k, x: (s.from.x * (1 - p) / s.from.k + tx * p) * k, y: (s.from.y * (1 - p) / s.from.k + ty * p + 0.30 * 4 * p * (1 - p)) * k, turn: s.tilt + s.spin * (1 - p) };
}
const cutOf = (s, dt) => { if (s.cut === undefined) return 1; s.cutAt = (s.cutAt ?? 0) + dt; if (s.cutAt >= s.cut) s.dead = true; return 1 - clamp(s.cutAt / s.cut); };
export const ROWS = 10; // 每塊 10 個 vec4（odin-glass-splat-gl.mjs uS）
// 寫進 uniform 用的陣列：S 每塊 ROWS×4、B 每塊 balls×4、X 外框（uv）：先是每一塊的痕、再來是每一塊的身體。slots(cell)：圖集那一格 [左, 上, 寬, 高]。回傳要畫幾塊
export function pack(splats, { asp, dt = 0, slots }, S, B, X) {
  let n = 0; const show = splats.list.filter(s => s.wait <= 0 && (s.kind !== 'mob' || s.cell !== null)).slice(0, SPLAT.max), m = 0.012, calm = splats.isCalm(); // m：陰影露在外面的寬度
  const frame = (b, i) => { if (b[2] < b[0]) X.fill(0, i * 4, i * 4 + 4); else X.set([(b[0] - m) / asp, b[1] - m, (b[2] + m) / asp, b[3] + m], i * 4); };
  for (const s of show) {
    const soft = s.kind === 'mob' && s.mesh, o = n * ROWS * 4, mob = s.kind === 'mob', fly = s.t < 0, f = fly ? flight(s) : null, t = Math.max(0, s.t); let bi = n * SPLAT.balls * 4, count = 0, box = [9, 9, -9, -9], under = [9, 9, -9, -9];
    const wide = (b, x, y, rx, ry) => [Math.min(b[0], x - rx), Math.min(b[1], y - ry), Math.max(b[2], x + rx), Math.max(b[3], y + ry)], reach = (x, y, rx, ry = rx) => { box = wide(box, x, y, rx, ry); }, trace = (x, y, r) => { under = wide(under, x, y, r, r); };
    const ball = (x, y, r, st = 1) => { if (count >= SPLAT.balls || r <= 0.0004) return; B[bi++] = x; B[bi++] = y; B[bi++] = r; B[bi++] = st; count++; reach(x, y, r * 1.25, r * st * 1.25); };
    let x = s.x, y = s.y, sx = 1, sy = 1, turn = s.tilt, k = 1, press = 0, alpha = cutOf(s, dt), spark = 0, stun = 0, fold = 2, drag = 0;
    if (fly) { ({ x, y, k } = f); turn = f.turn; sx = sy = k; if (!mob) { ball(x, y, s.R * 0.86 * k); ball(x - (s.x0 - s.from.x) * 0.05 * k, y - (s.y0 - s.from.y) * 0.05 * k - 0.3 * s.R * k, s.R * 0.5 * k); } } else {
      const w = Math.sqrt(s.st), melt = 1 - 0.66 * smooth(0, 0.95, s.dry), peel = s.off ?? 0, free = smooth(0.5, 0.7, peel);
      if (mob && !soft) { [sx, sy] = squash(calm ? 9 : t); press = (calm ? 1 : smooth(0, 0.07, t)) * (1 - smooth(0.42, 0.62, peel)); drag = calm ? 0 : clamp((s.st - 1) * 3.4, -0.4, 1); stun = s.piece.face ? (calm ? 0 : smooth(0.1, 0.3, t) * smooth(2.7, 2.2, t)) : 0; if (s.off !== null) { fold = mix(mix(1.15, -1.3, smooth(0, 0.62, peel)), 2, free); drag *= 1 - smooth(0, 0.3, peel); k = 1 - 0.34 * free; turn += s.push * 22 * free * free; sx = mix(sx, 1, free); sy = mix(sy, 0.9, free); alpha *= smooth(1, 0.8, peel); } }
      else { sx = bounce(t, calm ? 0 : 0.4) / w; sy = bounce(Math.max(0, t - 0.03), calm ? 0 : 0.25) * s.st; }
      if (calm) alpha *= smooth(0, 0.5, t) * smooth(3.6, 2.9, t);
      const e = calm ? 1 : out3(t / 0.11), over = calm ? 1 : 1 + 0.1 * Math.sin(Math.PI * clamp((t - 0.06) / 0.24)), body = s.mass * melt * (s.off === null ? 1 : Math.max(0, 1 - 1.7 * peel)), spread = mob ? [sx / 1.26, sy / 0.84] : [sx, sy];
      if (soft) for (const q of s.ooze) { const g = out3((t - s.soft.when[q.i]) / 0.13) * alpha; ball(q.x + Math.cos(q.dir) * q.r * 0.45 * g, q.y + Math.sin(q.dir) * q.r * 0.45 * g, q.r * g); } else if (y > -0.4) for (const [i, b] of s.near.entries()) { const apart = 1 + (i ? 1.5 * s.dry : 0), lag = i === 2 && !mob ? 1.8 * s.R * (s.st - 1) : 0; ball(x + b[0] * spread[0] * apart, y + (b[1] * spread[1] + lag) * apart, b[2] * body * mix(0.55, 1, e), !mob && sy / sx > 1 ? Math.min(1.5, sy / sx) : 1); }
      if (y > -0.4 && !calm && !soft) for (const b of s.drips) if (b.long > 0) { const r = b.r * body, bx = x + b.x, by = y + b.y; ball(bx, by - b.long, r * 1.2, 1.25); ball(bx, by - b.long * 0.5, r * 0.62, Math.max(1, b.long * 0.44 / Math.max(1e-4, r * 0.62))); } // 一條細的＋最下面圓圓一顆
      for (const b of s.far) { const m = e * over; ball(mix(s.x0, b.x, m), mix(s.y0, b.y, m) - b.down, b.r * Math.sqrt(b.keep) * mix(0.5, 1, e) * (1 - 0.7 * s.dry), 1 + Math.min(0.6, b.down > 0 ? b.v * 4 : 0)); }
      spark = Math.sin(Math.PI * clamp((s.dry - 0.42) / 0.58)); if (s.dry) alpha *= smooth(1, 0.62, s.dry); // 先縮小、變透明，最後剩幾顆小亮點
    }
    for (; count < SPLAT.balls; count++) { B[bi++] = 0; B[bi++] = 0; B[bi++] = 0; B[bi++] = 1; }
    const hw = s.hw * k, hh = s.hh * k; if (mob && !soft) { const [a, b] = fly ? [s.hw * k, s.hh * k] : [hw * sx, hh * sy], c = Math.abs(Math.cos(turn)), d = Math.abs(Math.sin(turn)); reach(x, y, (a * c + b * d) * 1.14, (a * d + b * c) * (1.14 + 0.4 * Math.max(0, drag))); if (stun > 0) reach(x, y + hh * sy + 0.02, hw * 1.25, 0.035); }
    const w0 = mob ? 0.56 * s.hw : 0.8 * s.R, top = Math.min(s.y0, Math.max(0, y) + SPLAT.trail), g = s.smear, slot = mob && slots ? slots(s.cell) : null;
    if (s.film > 0.003) for (const x of [s.x0, s.x0 + s.side]) { trace(x, top, w0 + 0.018); trace(x, Math.max(0, y), w0 + 0.018); } if (g) { trace(g.ax, g.ay, s.R * 0.8); trace(g.bx, g.by, s.R * 0.8); } if (!fly && t < 0.26 && !calm) trace(x, y, Math.max(s.hw, s.hh) * 2.8);
    S.set([x, y, s.R * k, mob ? 1 : 0, ...s.col, alpha, fly ? 1 : sx, fly ? 1 : sy, turn, press, s.x0, s.y0, w0, soft ? 0 : s.film, s.seed, Math.min(1, s.thin + 0.75 * s.dry), spark, s.turned ? 1 : 0], o);
    if (slot && !soft) S.set([slot[0] + s.box[0] * slot[2], slot[1] + s.box[1] * slot[3], s.box[2] * slot[2], s.box[3] * slot[3]], o + 20); else S.fill(0, o + 20, o + 24);
    S.set([hw, hh, stun, fly || calm ? -1 : t, g ? g.ax : 0, g ? g.ay : 0, g ? g.bx : 0, g ? g.by : 0, g ? g.a : 0, s.R * 0.75, s.rubbed < 0 ? 0 : Math.min(0.4, s.back / 14), s.side, drag, fold, fly ? 0 : calm ? 1 : smooth(0, 0.07, t), top], o + 24);
    frame(under, n); frame(box, show.length + n); n++;
  }
  return n;
}
