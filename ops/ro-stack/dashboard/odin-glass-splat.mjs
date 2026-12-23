// G8L-211 怪物噴到擋風玻璃（使用者 12/23：「不要用現實人類的血的顏色…覺得可愛有趣」「主要讓怪物的屍體貼在擋風玻璃，那感覺比較重要」）：排法、動作、打包給著色器。純邏輯，沒有 WebGL 與 DOM，node 可測。
// 主角是被砍過、砸上玻璃的怪（怪的圖與切開在 odin-glass-splat-mob.mjs，軟的身體怎麼動在 odin-glass-splat-body.mjs）；旁邊是擠出來的果汁與幾顆小滴。只有可愛的怪會貼；不夠三隻就用小果凍補。
// 翻滾著飛過來 → 先碰到的那一邊先扁、接觸面掃過去、攤開 → 彈回來、餘震抖兩三下 → 一邊往下爬、被重量拉長、忽然鬆開，留一片薄薄的濕痕 → 一圈一圈鬆開、最後一片放手就掉下去。幾秒內全部清空，不留髒痕。
// 畫在 odin-glass-splat-gl.mjs、接 Legacy 真物件在 odin-glass-splat-stage.mjs；掛在玻璃上的接口是 odin-glass.mjs over()。
// 座標：x＝uv × 寬高比、y＝uv（往上），長度以畫布高為 1（同 odin-glass pushedDrops）。大小再乘 √寬高比：不同比例的手機佔畫面的份量一樣。
// 原廠對照：roBrowser／原版客戶端沒有東西會黏在鏡頭上；沿用的是怪自己的 SPR／ACT。
import { createBody } from './odin-glass-splat-body.mjs';
import { ROW, stretch } from './odin-glass-splat-mesh.mjs';
import { CELL, atOnce, clamp, cutUp, mix, pulpOf, smooth } from './odin-glass-splat-mob.mjs';

export const SPLAT = Object.freeze({
  on: true, // 一鍵關閉（改 false 就完全不噴、不載圖、不佔貼圖）
  max: 6, mobs: 5, balls: 12, // 同時最多幾塊、其中怪最多幾塊（圖集就這幾格）、一塊最多幾顆圓（擠出來的果汁＋小滴）
  sheet: 512, cell: CELL, // 圖集 512×512 切六格：五塊怪＋一格暈眩星星
  area: 0.14, trail: 0.13, // 一次斷界全部加起來最多佔畫面幾成（使用者上限 15%；估的比實際蓋住的多三成，多的留給滑出來的痕）；痕最長留多少（畫面高的倍數，上面的先乾掉）
  fly: Object.freeze([0.27, 0.42]), stick: Object.freeze([0.8, 1.4]), // 飛多久、果凍貼住多久才開始滑（秒）
  allS: 7.9, spreadS: 1.8, // 從第一塊起飛算，幾秒內全部清空（使用者上限 8 秒）；最後一塊最晚幾秒起飛
  life: Object.freeze([4.6, 6.4]), dryS: 1.2, // 果凍撞上後幾秒開始乾、乾掉花多久
  strike: Object.freeze([3, 4, 5]), sizes: Object.freeze([0.30, 0.232, 0.19, 0.157, 0.135]), // 斷界一次幾塊；由大到小各多大（整隻的長邊，√寬高比的倍數）＝遠近感
  cutS: 2.5, faceS: 0.7, // 沉浸鏡頭切走：黏著的最多再留幾秒；切完剛好蓋住主角的臉，幾秒內淡掉
  hunt: Object.freeze({ gapS: 20, every: 4, size: 0.34, few: Object.freeze([1, 2]), blob: Object.freeze([0.036, 0.050]) }), // 狩獵近景：兩次至少隔幾秒；幾次裡有一次是怪貼扁（比較稀有才好笑）；貼扁的多大；其他時候噴幾團果凍、一團多大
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
// 這一次每塊長怎樣：clear 認得出是誰的（臉整個留著：缺一角、砍掉一邊、完整的最多一隻）至少兩塊；half 一半（常常是背面）；open 切面朝玻璃砸上來（約五塊一塊）；both 兩半都貼（佔兩塊、最多一對）。n：總共幾塊
export function howToCut(n, rnd) {
  const rest = []; let left = n - Math.min(2, n); if (left >= 2 && rnd() < 0.4) { rest.push('both'); left -= 2; } while (left-- > 0) rest.push(rnd() < 0.5 ? 'open' : 'half');
  return [...Array.from({ length: Math.min(2, n) }, () => 'clear'), ...rest].sort(() => rnd() - 0.5);
}
// 斷界收尾：這一次噴什麼。victims：倒下的怪 [{ id, job, col, w、h 圖的大小（像素）, flat 可不可以貼, pic, back 背面的圖（沒有＝null）, ang 玩家那一刀劃過牠的方向, seen 現在在不在畫面裡（在的優先） }]；last：上一次的結果（連續兩次的塊數與第一塊的邊都不一樣）；few：省電，一塊＋幾滴
// → { mobs 貼幾塊, jelly 幾團, first, list: [{ kind 'mob'｜'jelly', victim, piece, at 幾秒後起飛, until 幾秒時一定要沒了, x, y, R, hw, hh, run, clear 認得出是誰, star 有暈眩星星 }] }（照起飛順序）。planSteps：挑一隻切開、找位置各一段
export const planStrike = (...a) => atOnce(planSteps(...a));
export function* planSteps(victims, view, rnd, last = null, few = false) {
  const { asp } = view, U = Math.sqrt(asp), away = v => Number(v.seen === false), pool = [...victims].sort(() => rnd() - 0.5).sort((a, b) => away(a) - away(b)), flats = [], taken = [], list = [], bulk = v => Math.max(v.w, v.h), first = last?.first ? -last.first : rnd.sign();
  for (const far of [0, 1]) { const kinds = new Map(); for (const v of pool) if (v.flat && away(v) === far) { if (!kinds.has(v.job)) kinds.set(v.job, []); kinds.get(v.job).push(v); } for (let n = 0, more = true; more; n++) { more = false; for (const g of kinds.values()) if (g[n]) { flats.push(g[n]); more = true; } } } // 畫面裡的先；先一種一隻，不夠才重複
  const want = few ? 1 : rnd.pick(SPLAT.strike.filter(n => n !== last?.mobs)), hows = few ? ['clear'] : howToCut(want, rnd), cast = [...flats.slice(0, hows.length).sort((a, b) => bulk(b) * rnd.in(0.7, 1.3) - bulk(a)), ...flats.slice(hows.length)]; let whole = 0; // 本來就大的怪多半貼得大；後面的是候補（前面的放不下、兩半變成一塊時補上）
  for (let i = 0; i < cast.length && list.length < want; i++) {
    yield; const v = cast[i], how = hows[i] ?? 'half', pic = v.back && how !== 'clear' && rnd() < 0.6 ? v.back : v.pic, cut = how !== 'clear' ? how : whole || rnd() < 0.82 ? rnd.pick(['corner', 'face']) : 'whole', pieces = how === 'open' ? [pulpOf(pic, v.col, rnd)] : cutUp(pic, cut, v.ang, rnd), px = SPLAT.sizes[few ? 1 : Math.min(i, SPLAT.sizes.length - 1)] * U * rnd.in(0.93, 1.07) / bulk(v) * (cut === 'whole' ? 1 : 1.14), side = i % 2 ? -first : first; whole += cut === 'whole'; // px：圖的一個像素多大
    for (const piece of pieces) {
      yield; if (list.length >= SPLAT.mobs) break;
      for (const [z, down, where, low] of [[1, rnd.in(0.17, 0.3), side], [0.9, 0.14, side], [0.8, 0.08, 0], [0.62, 0.04, 0, 0.3], [0.48, 0.03, 0, 0.2]]) { // 窄的手機：先縮短要滑的路，再縮小、換邊；主角特寫時可以貼到下面兩角
        const hw = piece.w * px * z / 2, hh = piece.h * px * z / 2, p = landing(rnd, { ...view, taken, side: where, R: Math.max(hw, hh) * 1.2, inset: 0.84, run: down, low }); if (!p) continue;
        taken.push(p); list.push({ kind: 'mob', victim: v, piece, ...p, R: Math.min(hw, hh), hw, hh, run: down, clear: how === 'clear' }); break;
      }
    }
  }
  yield; const mobs = list.length, blobs = few ? (mobs ? 0 : 2) : mobs >= 3 && flats.length >= 3 ? 0 : rnd.int(...SPLAT.jelly) - mobs; // 可以貼的不到三隻：有幾隻貼幾隻，其餘小果凍補（顏色取自這一刀倒下的怪，先挑不貼的那些）
  for (let i = 0; i < blobs && pool.length; i++) { const others = pool.filter(v => !v.flat), v = (others.length ? others : pool)[i % (others.length || pool.length)], R = rnd.in(...SPLAT.blob) * U, p = landing(rnd, { ...view, taken, side: i % 2 ? -first : first, R: R * 2.2, run: 0.12 }); if (p) { taken.push(p); list.push({ kind: 'jelly', victim: v, x: p.x, y: p.y, R, run: rnd.in(0.1, 0.18) }); } }
  if (!list.length && pool.length) { const R = SPLAT.blob[1] * U, p = landing(rnd, { ...view, body: [0.03, 0.03, 0.03], R: R * 2.2, run: 0.03, low: 0.2 }); if (p) list.push({ kind: 'jelly', victim: pool[0], x: p.x, y: p.y, R, run: 0.1 }); } // 主角佔滿畫面、哪裡都放不下：有怪倒下就至少一團
  const k = Math.sqrt(Math.min(1, SPLAT.area / Math.max(1e-6, coverOf(list, asp)))), star = list.find(q => q.clear); if (star) star.star = true; // 一次只有一塊有星星
  const order = [...list].sort(() => rnd() - 0.5); let t = 0; order.forEach((q, i) => { if (i) t += rnd.in(0.24, 0.55); q.at = t; }); const squeeze = Math.min(1, SPLAT.spreadS / Math.max(t, 0.01)); // 啪、啪、啪：先後錯開，大小順序隨機
  for (const q of list) { q.at *= squeeze; q.until = SPLAT.allS; q.avoid = view.avoid; for (const f of ['R', 'hw', 'hh']) if (q[f]) q[f] *= k; } // 超過上限就整批等比縮小
  return { mobs, jelly: list.length - mobs, first, list: list.sort((a, b) => a.at - b.at) };
}
// ---- 狩獵近景 ----
// 這一下該不該噴（只看幾何，不看是哪一台攝影機）：主角的臉看得到、在畫面裡、佔畫面兩成高以上（近不近看這個，不看幾格：導演的長鏡頭離 13 格也是近景），怪在主角和鏡頭之間。hero／mob：{ sx, sy 畫面 −1～1, z 離鏡頭幾格, size 人物高佔畫面 }；face：主角圖朝哪邊（Legacy 的八方向，0＝正面）
export const closeKill = ({ hero, mob, face }) => [0, 1, 7].includes(face) && hero.size >= 0.2 && Math.abs(hero.sx) < 0.9 && Math.abs(hero.sy) < 0.85 && mob.z > 0.5 && mob.z < hero.z - 0.4 && Math.abs(mob.sx) < 1.15;
// 兩次至少隔 gapS 秒；every 次裡洗牌出一次怪貼扁。flat：這隻可不可以貼，輪到貼扁但牠不行＝先噴果凍，下一次再輪
export function createHuntTurn(rnd) {
  let last = -Infinity, deck = [];
  return { ready: t => t - last >= SPLAT.hunt.gapS, next(t, flat) { last = t; if (!deck.length) deck = Array.from({ length: SPLAT.hunt.every }, () => 'jelly').fill('mob', 0, 1).sort(() => rnd() - 0.5); return deck[0] === 'mob' && !flat ? 'jelly' : deck.shift(); } };
}
// 一次噴 1～2 團果凍，或一塊認得出是誰的＋一小團：落在怪的另一邊或上方，不蓋主角。victim：同 planStrike，whole＝法術打死的（保持完整）；from：怪在畫面哪裡
export function planHunt(kind, victim, view, rnd) {
  const { asp, from } = view, U = Math.sqrt(asp), side = -Math.sign(from[0] - view.hero[0]) || rnd.sign(), taken = [], list = [], put = q => { taken.push(q); list.push({ victim, at: list.length * rnd.in(0.09, 0.2), until: SPLAT.allS, avoid: view.avoid, ...q }); };
  if (kind === 'mob') {
    const [piece] = cutUp(victim.pic, victim.whole ? 'whole' : rnd.pick(['face', 'face', 'corner']), victim.ang, rnd), px = SPLAT.hunt.size * U / Math.max(victim.w, victim.h) * (piece.cut ? 1.16 : 1);
    for (const [z, run, where, low] of [[1, 0.24, side, 0.44], [0.85, 0.12, 0, 0.44], [0.68, 0.08, 0, 0.3], [0.5, 0.03, 0, 0.2], [0.4, 0.02, 0, 0.15]]) { // 主角特寫時兩邊很窄：越試越小、可以貼到下面兩角
      const hw = piece.w * px * z / 2, hh = piece.h * px * z / 2, p = landing(rnd, { ...view, side: where, taken, R: Math.max(hw, hh) * 1.2, inset: 0.84, run, low }); if (p) { put({ kind, piece, ...p, R: Math.min(hw, hh), hw, hh, run, clear: true, star: true }); break; }
    }
  }
  for (let i = 0, n = list.length ? 1 : rnd.int(...SPLAT.hunt.few); i < n; i++) { const R = rnd.in(...SPLAT.hunt.blob) * U * (list.length ? 0.62 : 1), p = landing(rnd, { ...view, side: i ? -side : side, taken, R: R * 2, inset: 0.75, run: 0.16 }) ?? landing(rnd, { ...view, taken, R: R * 1.6, inset: 0.75, run: 0.05, low: 0.45 }); if (p) put({ kind: 'jelly', x: p.x, y: p.y, R, run: rnd.in(0.14, 0.24) }); }
  return { mobs: list.filter(q => q.kind === 'mob').length, jelly: list.filter(q => q.kind === 'jelly').length, list };
}
// 估計佔畫面幾成（怪：外框 × 身體佔的比例 × 攤開；果凍：連濺開的小滴）
export const coverOf = (list, asp) => list.reduce((s, q) => s + (q.kind === 'mob' ? q.hw * q.hh * 4 * 1.12 : Math.PI * q.R * q.R * 2), 0) / asp;

// ---- 動起來 ----
// 果凍往下滑的路：慢慢左右飄。著色器 TRAIL 用同一個式子畫痕，改了要一起改
export const wander = (s, down) => s.x0 + 0.010 * (Math.sin(14 * down + s.seed * TAU) - Math.sin(s.seed * TAU)) + 0.004 * (Math.sin(37 * down + s.seed * 40) - Math.sin(s.seed * 40));
const out3 = x => 1 - (1 - clamp(x)) ** 3;
// 果凍撞上之後彈幾下：1＝平常的大小
const bounce = (t, k, w = 25) => 1 + k * Math.exp(-7.2 * t) * Math.cos(w * t);
// on：hit(s) 撞上那一刻、slide(s) 又開始滑、fall(s) 怪整塊放手（聲音、震動）。env（每幀，odin-glass.mjs around）：asp、rain 0～1、fog(u, v) 那一點的霧、clear(ax, ay, bx, by, r) 把玻璃裡面的霧擦開（沿用手指的擦痕圖）
export function createSplats({ rnd = rng(1), on = {} } = {}) {
  const list = []; let calm = false;
  // q：planStrike 的一筆；aim()：起飛那一刻從哪裡來 { x, y, k }（k＝那時看起來是撞上時的幾倍大；鏡頭會動，所以要飛了才問；直接給值＝鏡頭切走就不來了）；col：果汁色；gel：這隻像果凍幾成；cell、mesh：圖集哪一格與牠的網子（圖備好了才有）
  function add(q, { from: aim, col, asp, gel = 0 }) {
    if (list.length >= SPLAT.max) return null; const from = typeof aim === 'function' ? aim() : aim, mob = q.kind === 'mob', { hw = q.R, hh = q.R, at = 0, until = Infinity } = q, fly = rnd.in(...SPLAT.fly) * (from.k > 0.45 ? 0.75 : 1), heavy = clamp((Math.max(hw, hh) / Math.sqrt(asp) - 0.06) / 0.09), room = until - at - fly;
    const s = { kind: q.kind, piece: q.piece ?? null, star: q.star ?? false, avoid: q.avoid ?? [], col, gel, cell: null, box: null, turned: false, mesh: null, soft: null, trail: null, x0: q.x, y0: q.y, x: q.x, y: q.y, R: q.R, hw, hh, run: q.run, seed: rnd(), wait: at, age: 0, until, fly, from, aim: typeof aim === 'function' ? aim : null, t: -1, alpha: 1, film: 0, smear: null, rubbed: -1, back: 0, veil: 0, go: false, said: false, dead: false, far: [],
      tilt: mob ? rnd() * TAU : 0, spin: rnd.sign() * rnd.in(0.9, 1.4) * TAU, heavy, fate: rnd.pick(heavy > 0.5 ? ['slide', 'slide', 'hang'] : ['hang', 'hang', 'slide', 'drop']), life: Math.max(2.4, Math.min(mix(rnd.in(5.6, 6.8), rnd.in(3.7, 4.7), heavy), room - 0.7)) }; // 撞上那一刻翻到哪個角度就是哪個角度；大的重、早一點掉，小的黏得久
    if (!mob) { // 果凍小團
      Object.assign(s, { stick: rnd.in(...SPLAT.stick), life: Math.max(1.5, Math.min(rnd.in(...SPLAT.life), room - SPLAT.dryS)), gone: 0, v: 0, want: 0, hold: 0, st: 1, stv: 0, mass: 1, thin: 0, dry: 0, grip: 1, side: 0 }); s.slip = s.run / Math.max(1, (s.life - s.stick - 0.6) * 0.72); const turn = rnd() * TAU, n = rnd.int(3, 5); // 走走停停（大約一半時間在滑、越滑越快），剛好滑到收掉的時候走完 run
      s.near = [[0, 0, 1], [rnd.in(0.2, 0.5) * rnd.sign(), rnd.in(-0.5, -0.2), rnd.in(0.5, 0.7)], [rnd.in(-0.3, 0.3), rnd.in(0.25, 0.5), rnd.in(0.45, 0.62)]].map(b => b.map(v => v * q.R)); s.far = drops(s, n, i => [turn + (i + rnd.in(-0.32, 0.32)) * TAU / n, q.R * rnd.in(1.3, 2.05), q.R * rnd.in(0.15, 0.34)]);
    }
    list.push(s); list.sort((a, b) => a.wait + a.fly - b.wait - b.fly); return s;
  }
  // 濺開的小滴：至多 n 顆，where(i) → [方向, 多遠, 多大]。小地圖與按鈕上不准有；小的先往下掉
  function drops(s, n, where) {
    const out = []; for (let i = 0; i < n; i++) for (let k = 0; k < 6; k++) { const [a, d, r] = where(i), x = s.x0 + Math.cos(a) * d, y = s.y0 + Math.sin(a) * d, m = r * 1.8; if (s.avoid.some(b => x - m < b[2] && x + m > b[0] && y - m < b[3] && y + m > b[1])) continue; out.push({ x, y, r, drip: rnd.in(0.25, 1.5), v: rnd.in(0.03, 0.09), keep: 1, down: 0 }); break; } return out;
  }
  // 撞上：從這一刻的速度與角度開始算軟的身體；果汁從接觸區的邊往外擠，切口那一側、衝過去的那一側擠得多
  function smack(s) {
    const a = flight(s), b = flight({ ...s, at: 0.96 }), k = clamp(0.8 / (Math.hypot(a.x - b.x, a.y - b.y) / (0.04 * s.fly) || 1), 0, 1), flow = [(a.x - b.x) / (0.04 * s.fly) * k, (a.y - b.y) / (0.04 * s.fly) * k], way = Math.atan2(flow[1], flow[0]), c = s.piece?.cut, open = c ? Math.atan2(c.side * c.ny, -c.side * c.nx) + s.tilt : null;
    const body = s.soft = createBody(s.mesh, { hw: s.hw, hh: s.hh, x: a.x, y: a.y, turn: s.tilt, flow, rnd, heavy: s.heavy, fate: calm ? 'still' : s.fate, life: s.life }), more = dir => 0.55 + 0.75 * Math.max(0, Math.cos(dir - way)) + (open === null ? 0 : 0.95 * Math.max(0, Math.cos(dir - open))); s.trail = new Map();
    const rim = dir => { let best = -9, at = body.ids[0]; for (const i of body.ids) { const v = (body.X[i] - s.x0) * Math.cos(dir) + (body.Y[i] - s.y0) * Math.sin(dir); if (v > best && s.mesh.D[i] > 0.02) { best = v; at = i; } } return at; };
    s.ooze = Array.from({ length: 5 }, (_, n) => { const dir = way + (n + rnd.in(-0.35, 0.35)) * TAU / 5, i = rim(dir); return { i, dir, r: s.R * rnd.in(0.07, 0.12) * more(dir), x: body.X[i], y: body.Y[i] }; });
    s.far = drops(s, 6, () => { const dir = (open !== null && rnd() < 0.4 ? open : way) + rnd.in(-1.1, 1.1); return [dir, Math.max(s.hw, s.hh) * rnd.in(1.2, 1.9), s.R * rnd.in(0.05, 0.13)]; });
  }
  // 滑過的地方留下濕痕：每一列記住接觸區掃過的左右兩邊；身體離開之後慢慢乾
  function smear(s, dt, rain) {
    const b = s.soft, cap = clamp((s.until - s.age) / 1.6); for (const [n, r] of s.trail) { if (!r.on) r.wet -= dt * (0.34 + 0.9 * rain); r.wet = Math.min(r.wet, cap); r.on = false; if (r.wet <= 0) s.trail.delete(n); }
    if (b.t > 0.35 && !b.free) b.spans(ROW, (n, lo, hi) => { const r = s.trail.get(n), mid = (lo + hi) / 2, half = (hi - lo) * 0.45; if (r) { r.a = Math.min(r.a, mid - half); r.b = Math.max(r.b, mid + half); r.wet = Math.min(cap, r.wet + dt * 6); r.on = true; } else s.trail.set(n, { n, a: mid - half, b: mid + half, wet: Math.min(cap, 0.4), on: true }); });
  }
  function land(s, { asp, clear }) { s.t = 0; s.at = 1; if (s.mesh) smack(s); if (!s.said) { s.said = true; on.hit?.(s); } if (s.veil > 0.05) clear?.(s.x / asp, s.y, s.x / asp, s.y, s.hw * 0.9); }
  function step(dt, env) {
    for (const s of list) { advance(s, dt, env); s.age += dt; const left = s.until - s.age; if (left < 1.6) s.film = Math.min(s.film, Math.max(0, left / 1.6)); if (left <= 0) s.dead = true; } // 痕在最後 1.6 秒慢慢淡掉；時限到一定清掉
    for (let i = list.length - 1; i >= 0; i--) if (list[i].dead) list.splice(i, 1);
  }
  function advance(s, dt, env) {
    const { asp, rain = 0, fog = () => 0, clear } = env, mob = s.kind === 'mob'; if (s.wait > 0) { s.wait -= dt; return; }
    if (mob && !s.mesh) return; // 圖還沒備好：等下一格
    if (calm) { if (mob && !s.soft) { s.at = 1; smack(s); s.soft.step(2); s.x = s.soft.x; s.y = s.soft.y; } s.t = Math.max(0, s.t) + dt; s.film = 0; if (s.t > 3.6) s.dead = true; return; } // 減少動態：不飛、不滑，淡入已經貼好的樣子、停、淡出
    if (s.t < 0) { if (s.at === undefined && s.aim) s.from = s.aim(); s.at = (s.at ?? 0) + dt / s.fly; s.veil = fog(s.x0 / asp, s.y0); if (s.at >= 1) land(s, env); return; }
    s.t += dt; s.back += dt; if (s.smear && (s.smear.a -= dt / 0.9) <= 0) s.smear = null; s.veil = fog(s.x / asp, s.y); const was = [s.x / asp, s.y];
    for (const b of s.far) { if (s.t < b.drip) continue; b.v = Math.min(0.4, b.v + (0.05 + 0.5 * rain) * dt); b.down += b.v * dt; b.keep = Math.max(0, b.keep - dt * (0.42 + 1.3 * rain)); }
    if (mob) { // 軟的身體自己會動；這裡只管果汁、痕、聲音
      const b = s.soft, free = b.free; b.step(dt, rain); s.x = b.x; s.y = b.y; smear(s, dt, rain); const v = (was[1] - s.y) / Math.max(dt, 1e-4); if (!s.go && v > 0.13 && !b.free && s.t > 0.3) { s.go = true; on.slide?.(s); } else if (v < 0.06) s.go = false; if (b.free && !free) on.fall?.(s);
      for (const q of s.ooze) { const k = Math.min(1, dt * (s.t < 0.3 ? 40 : 5)); q.x += (b.X[q.i] - q.x) * k; q.y += (b.Y[q.i] - q.y) * k; if (s.t > 0.6) q.r *= Math.exp(-dt / 2.4); } if (s.veil > 0.05 && v > 0 && !b.free) clear?.(...was, s.x / asp, s.y, s.hw * 0.8); if (b.y < -b.reach * 1.5 && !s.trail.size) s.dead = true; return;
    }
    s.thin = Math.min(1, s.thin + rain * dt / 3.4);
    if (s.t > s.stick && !s.dry) {
      s.hold -= dt; const late = clamp((s.t - s.stick) / 4);
      if (s.hold <= 0) { s.go = !s.go && s.gone < s.run * (1.25 + rain); s.hold = s.go ? rnd.in(0.28, 0.75) : rnd.in(0.2, 0.62) * (1 - 0.45 * late) / (1 + 2 * rain); s.want = s.go ? s.slip * rnd.in(0.7, 1.35) * (1 + 0.8 * late) * (1 + 1.6 * rain) : 0; if (s.go) on.slide?.(s); }
      s.v += (s.want - s.v) * Math.min(1, dt / (s.go ? 0.15 : 0.06));
      const d = s.v * dt; s.gone += d; s.y -= d; s.x = wander(s, s.gone) + s.side; if (s.veil > 0.05 && d > 0) clear?.(...was, s.x / asp, s.y, s.hw * 0.8); s.film = Math.min(1, s.film + d / (1.2 * s.R)); s.mass = Math.max(0.62, s.mass - d * 0.55 - rain * dt * 0.09);
    }
    s.stv += ((1 + 3.4 * s.v - s.st) * 520 - s.stv * 13) * dt; s.st = clamp(s.st + s.stv * dt, 0.8, 1.55); s.film *= Math.exp(-dt / mix(11, 1.5, rain)); // 滑的時候拉長、停下來彈一下
    if (s.y < -s.hh * 1.3) { if (s.film < 0.04) s.dead = true; s.film *= Math.exp(-dt / 0.6); return; }
    if (s.dry || s.t > s.life - 2.4 * rain || s.grip <= 0) { s.dry = Math.min(1, s.dry + dt / SPLAT.dryS); s.film *= Math.exp(-dt / 0.8); if (s.dry >= 1) s.dead = true; } // 時間到（或被抹掉）：乾掉
  }
  // 手指擦過（uv，R 以畫布高為 1）：碰到的果凍被帶著走、越抹越薄到沒有；怪被拖歪、擦夠了整塊掉；濺開的小滴與濕痕直接抹掉。回傳有沒有擦到
  function rub(ax, ay, bx, by, R, asp) {
    const A = [ax * asp, ay], B = [bx * asp, by], dx = B[0] - A[0], dy = B[1] - A[1], L = Math.hypot(dx, dy); let any = false;
    const near = (x, y, r) => { const k = L > 0 ? clamp(((x - A[0]) * dx + (y - A[1]) * dy) / (L * L)) : 0; return Math.hypot(x - A[0] - dx * k, y - A[1] - dy * k) < r + R; };
    for (const s of list) {
      if (s.t < 0 || s.wait > 0) continue; let hit = false;
      for (const b of s.far) if (b.keep > 0 && near(b.x, b.y - b.down, b.r)) { b.keep = 0; hit = true; }
      if (s.soft) { if (!s.soft.free && s.soft.drag(...A, ...B, R)) hit = true; for (const r of s.trail.values()) if (near(clamp(A[0], r.a, r.b), (r.n + 0.5) * ROW, 0)) { r.wet *= 0.3; hit = true; } }
      else if (s.grip > 0 && near(s.x, s.y, s.R * 0.9)) { hit = true; s.x += dx * 0.6; s.side += dx * 0.6; s.y += dy * 0.6; s.y0 = Math.max(s.y0, s.y); s.gone = s.y0 - s.y; s.grip -= L / (5 * s.R); s.v = 0; s.hold = 0.35; s.go = false; s.mass = Math.max(0.3, s.mass - L / (6.5 * s.R)); s.stv += L * 22; }
      else if (s.film > 0.02 && near(wander(s, s.y0 - clamp(B[1], s.y, s.y0)), clamp(B[1], s.y, s.y0), s.R * 0.6)) hit = true;
      if (hit) { any = true; s.back = 0; const m = s.smear, k = m && Math.min(0.5, Math.max(0, Math.hypot(B[0] - m.ax, B[1] - m.ay) - 0.16) * 6); s.smear = m ? { ax: mix(m.ax, B[0], k), ay: mix(m.ay, B[1], k), bx: B[0], by: B[1], a: 1 } : { ax: A[0], ay: A[1], bx: B[0], by: B[1], a: 1 }; s.rubbed = s.t; }
    }
    return any;
  }
  // 手指按在這裡是不是按到黏著的東西（＝擦，不轉鏡頭）
  const at = (u, v, asp) => list.some(s => { if (s.t < 0 || s.wait > 0) return false; const x = u * asp; if (s.soft) { const r = s.trail.get(Math.floor(v / ROW)); return (!s.soft.free && Math.hypot(x - s.x, v - s.y) < s.soft.reach * 1.15) || (r?.wet > 0.1 && x > r.a && x < r.b); } return Math.hypot((x - s.x) / (s.hw * 1.5), (v - s.y) / (s.hh * 1.3)) < 1 || (s.film > 0.1 && v < s.y0 && v > s.y && Math.abs(x - wander(s, s.y0 - v)) < s.R); });
  // 鏡頭切走、下一刀開始劃：全部在 S 秒內淡掉；還在飛、還沒飛的就不來了
  const fade = (S = 0.35) => { for (const s of list) if (s.t < 0) s.dead = true; else s.cut ??= S; };
  // 沉浸鏡頭切到別的角度：玻璃是同一塊，黏著的繼續滑，最多再留 S 秒就自己掉、乾掉；還在飛、還沒飛的不來了（不能在新鏡頭裡閃一下）。
  // 剛好一塊都還沒黏上：從新鏡頭看過去的方向重飛，不會整刀都沒有。hide(s)：切完剛好擋住主角的臉，淡快一點
  function cut(hide = () => false, S = SPLAT.cutS) {
    const stuck = list.some(s => s.t >= 0);
    for (const s of list) { if (s.t < 0) { if (stuck || !s.aim) s.dead = true; else s.at = undefined; continue; } s.until = Math.min(s.until, s.age + S); if (s.soft) s.soft.sooner(S - 0.4); else s.life = Math.min(s.life, s.t + S - SPLAT.dryS - 0.1); if (hide(s)) s.cut ??= SPLAT.faceS; }
  }
  return { list, add, step, rub, at, fade, cut, clear() { list.length = 0; }, calm(on) { calm = Boolean(on); }, live: () => list.length > 0, isCalm: () => calm };
}

// ---- 這一刻每一塊的樣子 ----
// 飛行：在鏡頭空間走直線、加一點往上拋，所以看起來是「小小的 → 最後幾格突然變大」。k：看起來的倍率＝1 ÷ 距離；怪撞上之後還會往前衝一段，先扣掉
export function flight(s) {
  const p = clamp(s.at ?? 0), k = 1 / (1 / s.from.k + (1 - 1 / s.from.k) * p), dx = s.x0 - s.from.x, dy = s.y0 - s.from.y, short = s.kind === 'mob' ? 0.045 / (Math.hypot(dx, dy) || 1) : 0, tx = s.x0 - dx * short, ty = s.y0 - dy * short;
  return { k, x: (s.from.x * (1 - p) / s.from.k + tx * p) * k, y: (s.from.y * (1 - p) / s.from.k + ty * p + 0.30 * 4 * p * (1 - p)) * k, turn: s.tilt + s.spin * (1 - p) };
}
// 有網子、現在要畫的那幾塊（odin-glass-splat-mesh.mjs packMesh 的 list）。還在飛的多帶方向與拉長多少
export const bodies = splats => splats.list.filter(s => s.mesh && s.wait <= 0 && (s.soft || !splats.isCalm())).map(s => { if (s.soft) return { s, alpha: s.alpha, fly: null }; const f = flight(s), b = flight({ ...s, at: Math.max(0, (s.at ?? 0) - 0.04) }), dx = f.x - b.x, dy = f.y - b.y, L = Math.hypot(dx, dy) || 1; return { s, alpha: s.alpha, fly: { ...f, dx: dx / L, dy: dy / L, long: stretch(s.at ?? 0, s.seed) } }; });
const cutOf = (s, dt) => { if (s.cut === undefined) return 1; s.cutAt = (s.cutAt ?? 0) + dt; if (s.cutAt >= s.cut) s.dead = true; return 1 - clamp(s.cutAt / s.cut); };
export const ROWS = 10; // 每塊 10 個 vec4（odin-glass-splat-gl.mjs uS）
// 果汁那一層（果凍小團、怪身邊擠出來的、濺開的、星星）寫進 uniform 用的陣列：S 每塊 ROWS×4、B 每塊 balls×4、X 外框（uv）：先是每一塊的痕、再來是每一塊的身體。回傳要畫幾塊
export function pack(splats, { asp, dt = 0 }, S, B, X) {
  let n = 0; const calm = splats.isCalm(), show = splats.list.filter(s => s.wait <= 0 && (s.kind !== 'mob' || s.mesh)).slice(0, SPLAT.max), m = 0.012; // m：陰影露在外面的寬度
  const frame = (b, i) => { if (b[2] < b[0]) X.fill(0, i * 4, i * 4 + 4); else X.set([(b[0] - m) / asp, b[1] - m, (b[2] + m) / asp, b[3] + m], i * 4); };
  for (const s of show) {
    const o = n * ROWS * 4, mob = s.kind === 'mob', fly = s.t < 0, f = fly && !mob ? flight(s) : null, t = Math.max(0, s.t); let bi = n * SPLAT.balls * 4, count = 0, box = [9, 9, -9, -9], under = [9, 9, -9, -9];
    const wide = (b, x, y, rx, ry) => [Math.min(b[0], x - rx), Math.min(b[1], y - ry), Math.max(b[2], x + rx), Math.max(b[3], y + ry)], reach = (x, y, rx, ry = rx) => { box = wide(box, x, y, rx, ry); }, trace = (x, y, r) => { under = wide(under, x, y, r, r); };
    const ball = (x, y, r, st = 1) => { if (count >= SPLAT.balls || r <= 0.0004) return; B[bi++] = x; B[bi++] = y; B[bi++] = r; B[bi++] = st; count++; reach(x, y, r * 1.25, r * st * 1.25); }, e = calm ? 1 : out3(t / 0.11), over = calm ? 1 : 1 + 0.1 * Math.sin(Math.PI * clamp((t - 0.06) / 0.24));
    let x = s.x, y = s.y, sx = 1, sy = 1, k = 1, alpha = cutOf(s, dt), spark = 0, stun = 0; if (calm) alpha *= smooth(0, 0.5, t) * smooth(3.6, 2.9, t);
    if (mob) { if (s.soft && !fly) { for (const q of s.ooze) { const g = out3((t - s.soft.when[q.i]) / 0.13); ball(q.x + Math.cos(q.dir) * q.r * 0.45 * g, q.y + Math.sin(q.dir) * q.r * 0.45 * g, q.r * g); } if (s.star && !calm && !s.soft.free) stun = smooth(0.35, 0.6, t) * smooth(2.6, 2.1, t); } }
    else if (fly) { ({ x, y, k } = f); sx = sy = k; ball(x, y, s.R * 0.86 * k); ball(x - (s.x0 - s.from.x) * 0.05 * k, y - (s.y0 - s.from.y) * 0.05 * k - 0.3 * s.R * k, s.R * 0.5 * k); }
    else {
      const w = Math.sqrt(s.st), body = s.mass * (1 - 0.66 * smooth(0, 0.95, s.dry)); sx = bounce(t, calm ? 0 : 0.4) / w; sy = bounce(Math.max(0, t - 0.03), calm ? 0 : 0.25) * s.st;
      if (y > -0.4) for (const [i, b] of s.near.entries()) { const apart = 1 + (i ? 1.5 * s.dry : 0), lag = i === 2 ? 1.8 * s.R * (s.st - 1) : 0; ball(x + b[0] * sx * apart, y + (b[1] * sy + lag) * apart, b[2] * body * mix(0.55, 1, e), sy / sx > 1 ? Math.min(1.5, sy / sx) : 1); }
      spark = Math.sin(Math.PI * clamp((s.dry - 0.42) / 0.58)); if (s.dry) alpha *= smooth(1, 0.62, s.dry); // 先縮小、變透明，最後剩幾顆小亮點
    }
    if (!fly) for (const b of s.far) ball(mix(s.x0, b.x, e * over), mix(s.y0, b.y, e * over) - b.down, b.r * Math.sqrt(b.keep) * mix(0.5, 1, e) * (1 - 0.7 * (s.dry ?? 0)), 1 + Math.min(0.6, b.down > 0 ? b.v * 4 : 0));
    for (; count < SPLAT.balls; count++) { B[bi++] = 0; B[bi++] = 0; B[bi++] = 0; B[bi++] = 1; } s.alpha = alpha;
    const w0 = 0.8 * s.R, top = Math.min(s.y0, Math.max(0, y) + SPLAT.trail), g = s.smear, head = mob && s.soft ? s.soft.reach * 0.8 : s.hh; if (stun > 0) reach(x, y + head + 0.02, s.hw * 1.25, 0.035);
    if (s.film > 0.003) for (const x of [s.x0, s.x0 + (s.side ?? 0)]) { trace(x, top, w0 + 0.018); trace(x, Math.max(0, y), w0 + 0.018); } if (g) { trace(g.ax, g.ay, s.R * 0.8); trace(g.bx, g.by, s.R * 0.8); } if (!fly && t < 0.26 && !calm) trace(x, y, Math.max(s.hw, s.hh) * 2.8);
    S.set([x, y, s.R * k, mob ? 1 : 0, ...s.col, alpha, fly ? 1 : sx, fly ? 1 : sy, 0, 0, s.x0, s.y0, w0, s.film, s.seed, Math.min(1, (s.thin ?? 0) + 0.75 * (s.dry ?? 0)), spark, 0, 0, 0, 0, 0], o);
    S.set([s.hw * k, head, stun, fly || calm ? -1 : t, g ? g.ax : 0, g ? g.ay : 0, g ? g.bx : 0, g ? g.by : 0, g ? g.a : 0, s.R * 0.75, s.rubbed < 0 ? 0 : Math.min(0.4, s.back / 14), s.side ?? 0, 0, 2, fly ? 0 : calm ? 1 : smooth(0, 0.07, t), top], o + 24);
    frame(under, n); frame(box, show.length + n); n++;
  }
  return n;
}
