// G8L-211 金色波利：規則（純邏輯，node 可測）。Legacy 裡的牠在 odin-gold-stage.mjs，金幣、代幣、數字在 odin-gold-show.mjs，頁面接線在 odin-gold-link.mjs。
// 伺服器只認「打中第一下」（Native process_odin_gold）：那時就抽好、放進背包、存檔。後面打幾下、哪一下掉幾枚都只是把已經入帳的代幣演出來，這裡算錯也不會多給或少給。
// 原廠對照：RO 沒有「只有本人看得到、打不死的怪」；做法借 rAthena 的轉盤（src/map/clif.cpp clif_parse_roulette_generate：伺服器先抽好，客戶端只演）。
export const GOLD = Object.freeze({
  findMs: 12000, fightMs: 8000, waitMs: 5000, // 沒人打就溜走；第一下之後要打完；該爆了但伺服器的數字還沒到，最多再撐
  blows: 12, punch: 1, slash: 2, last: 0.3, // 要打幾下；一拳、一刀各算幾下；最後一下至少留幾成
  holdMs: 50, slashPx: 28, still: 8, // 手指停這麼久＝拳；劃出這麼遠＝刀；動不到這麼遠算停著
  trailMs: 150, reach: 36, // 牠這段時間內經過的地方也算點中（手指落下時牠已經跳開）；離牠多近算點中（px，拉近時跟著變大）
});

// 打完第 k 下一共掉了幾枚：第一下還不知道數字不掉，之後越打越多（1.6 次方），第 11 下掉完零頭；剩下的（至少三成、至少 1 枚）全在最後一下
export function paidAfter(n, k) {
  if (k >= GOLD.blows) return n;
  const rest = n - Math.max(1, Math.ceil(n * GOLD.last)), u = Math.max(0, k - 1) / (GOLD.blows - 2);
  return Math.floor(rest * u ** 1.6 + 1e-9);
}

// 一隻的一生。t＝牠看得到、沒被擋住的毫秒數：被視窗、斷界擋住時呼叫的人不往前走，就是暫停。
// 每個動作回傳這一步發生什麼：first 第一下（要送指令）、drop 掉幾枚、over 怎麼死的（punch／slash／time）、gone 為什麼走（late 沒人打、silent 伺服器沒回應）
export function createRun() {
  let phase = 'find', since = null, count = 0, tokens = null, paid = 0, by = '';
  const pay = upTo => { const n = upTo - paid; paid = upTo; return n; };
  function burst(t, how) { // 該爆了。數字還沒到：先撐著，到了再爆
    by = how; if (tokens === null) { phase = 'wait'; since = t; return { drop: 0 }; }
    phase = 'over'; return { over: by, drop: pay(tokens), total: tokens };
  }
  return {
    phase: () => phase, count: () => count, heat: () => count / GOLD.blows,
    left: t => (phase === 'fight' ? Math.max(0, 1 - (t - since) / GOLD.fightMs) : phase === 'wait' ? 0 : 1), // 還剩多少時間 0～1（身上的金光照這個變暗）
    blow(kind, t, power = GOLD[kind]) {
      if (phase === 'wait') return { drop: 0 };
      if (phase !== 'find' && phase !== 'fight') return null;
      const first = phase === 'find'; if (first) { phase = 'fight'; since = t; }
      count = Math.min(GOLD.blows, count + power);
      return { first, ...(count === GOLD.blows ? burst(t, kind) : { drop: tokens === null ? 0 : pay(paidAfter(tokens, count)) }) };
    },
    answer(n, t) { if (tokens !== null || phase === 'over' || phase === 'gone') return null; tokens = n; return phase === 'wait' ? burst(t, by) : null; },
    leave() { if (phase === 'over' || phase === 'gone') return false; phase = 'gone'; return true; },
    tick(t) {
      since ??= t; const passed = t - since;
      if (phase === 'find' && passed >= GOLD.findMs) { phase = 'gone'; return { gone: 'late' }; }
      if (phase === 'fight' && passed >= GOLD.fightMs) return burst(t, 'time');
      if (phase === 'wait' && passed >= GOLD.waitMs) { phase = 'gone'; return { gone: 'silent' }; }
      return null;
    },
  };
}

// 手指：從牠身上（near）開始的才是牠的，其他手指完全不碰，照常轉鏡頭、擦玻璃、斷界。每根手指各算各的，沒有冷卻。
// 停住 holdMs 或放開＝一拳；劃出 slashPx＝一刀；不放手來回劃，每次折返又經過牠就再一刀。已經算成拳的手指接著劃出去＝補成刀（只補差的那一下）
export function createFingers({ near, punch, slash }) {
  const on = new Map();
  function stroke(f, x, y) {
    f.nx = x; f.ny = y; const dx = x - f.x, dy = y - f.y, far = Math.hypot(dx, dy);
    if (f.dir && dx * f.dir[0] + dy * f.dir[1] > 0) { f.x = x; f.y = y; return; } // 同一刀還在往前：下一刀從折返的地方算
    if (far < GOLD.slashPx || (f.dir && ![0, 0.5, 1].some(k => near(f.x + dx * k, f.y + dy * k)))) return;
    slash({ x: f.x, y: f.y }, { x, y }, f.hit ? GOLD.slash - GOLD.punch : GOLD.slash);
    f.hit = false; f.dir = [dx / far, dy / far]; f.x = x; f.y = y;
  }
  return {
    down(id, x, y, t) { if (!near(x, y)) return false; on.set(id, { x, y, nx: x, ny: y, t, hit: false, dir: null }); return true; },
    move(id, x, y) { const f = on.get(id); if (f) stroke(f, x, y); return Boolean(f); },
    up(id) { const f = on.get(id); if (!f) return false; on.delete(id); if (!f.hit && !f.dir) punch(f.x, f.y); return true; }, // 被系統拿走的手指（pointercancel）也一樣：打出去的這一下照算
    step(t) { for (const f of on.values()) if (!f.hit && !f.dir && t - f.t >= GOLD.holdMs && Math.hypot(f.nx - f.x, f.ny - f.y) < GOLD.still) { f.hit = true; punch(f.x, f.y); } },
    has: id => on.has(id), size: () => on.size, clear() { on.clear(); },
  };
}

// 牠最近 trailMs 走過的地方（畫面 px）。固定 16 格重複用，不逐格配置
export function createTrail() {
  const list = Array.from({ length: 16 }, () => ({ t: -Infinity, x: 0, y: 0, r: 0 })); let i = 0;
  return {
    push(t, x, y, cell) { const p = list[i = (i + 1) % list.length]; p.t = t; p.x = x; p.y = y; p.r = Math.max(GOLD.reach, cell * 0.9 + 14); },
    near: (t, x, y) => list.some((p, k) => (k === i || t - p.t <= GOLD.trailMs) && p.t > -Infinity && Math.hypot(x - p.x, y - p.y) <= p.r),
    clear() { for (const p of list) p.t = -Infinity; },
  };
}

// 這裡看得清楚、點得到嗎。p：腳下在畫面上的位置 { x, y, cell, front }；box：看得到的範圍 { x0, y0, x1, y1 }；avoid：小地圖、按鈕這些框；hero：主角腳下與身高 { x, y, h }（臉不能擋）；k：離邊緣要多遠的倍率
export function roomy(p, box, avoid = [], hero = null, k = 1) {
  const x = p.x, y = p.y - p.cell * 0.5, m = Math.max(34, p.cell * 0.8) * k;
  if (!p.front || x < box.x0 + m || x > box.x1 - m || y < box.y0 + m || y > box.y1 - m) return false;
  if (avoid.some(r => x > r.x0 - m && x < r.x1 + m && y > r.y0 - m && y < r.y1 + m)) return false;
  return !onFace(x, y, hero);
}
// 牠的身體在 (x, y) 會不會擋到主角的臉
export const onFace = (x, y, hero) => hero !== null && Math.hypot(x - hero.x, y - (hero.y - hero.h * 0.8)) <= Math.max(46, hero.h * 0.5);
// 站在這裡會不會被前面的東西遮住。p 同上；others：畫面上其他怪與主角 { x, y, cell, tall }（腳下、一格多高、幾格高）
export const veiled = (p, others) => others.some(q => q.cell > p.cell * 1.004 && Math.abs(q.x - p.x) < q.cell * 0.55 && p.y - p.cell * 0.5 < q.y && p.y - p.cell * 0.5 > q.y - q.cell * q.tall);
// 牠的一跳（b 的位置都是離鏡頭中心幾格）：從 fx, fy 到 tx, ty，已經跳了 t、共 ms 毫秒，最高 high 格
export const along = b => { const k = Math.min(1, Math.max(0, b.t / b.ms)); return [b.fx + (b.tx - b.fx) * k, b.fy + (b.ty - b.fy) * k]; }; // 現在到哪了（不含高度）
export const land = (b, [x, y]) => Object.assign(b, { x, y, fx: x, fy: y, tx: x, ty: y, t: 1, ms: 1, high: 0 }); // 就站在這裡
export const leap = (b, [tx, ty], ms, high) => { const [x, y] = along(b); return Object.assign(b, { x, y, fx: x, fy: y, tx, ty, t: 0, ms, high }); }; // 跳到一半改去別的地方：從現在的位置接著跳。從原點重跳的話，鏡頭一直動、一直改，就永遠到不了

// 從鏡頭看過去有沒有被土坡擋住：沿著視線大約每 0.7 格看一次地面高。eye、to：[x, y, 高]；ground(x, y)：地面高。最靠鏡頭那兩步不算（貼地的鏡頭常常就在坡裡）
export function hilly(eye, to, ground) {
  const d = to.map((v, i) => v - eye[i]), n = Math.min(48, Math.ceil(Math.hypot(...d) / 0.7));
  for (let i = 3; i < n; i++) { const k = i / n; if (ground(eye[0] + d[0] * k, eye[1] + d[1] * k) > eye[2] + d[2] * k + 0.05) return true; }
  return false;
}
// 下一格去哪：from 附近 reach 格之間抽 tries 格，fit 說行的才算；偏好站在怪旁邊（混在怪群裡竄）。都不行回 null
export function nextCell({ from, reach, fit, crowd = [], tries = 24, rnd = Math.random }) {
  let best = null, top = -Infinity;
  for (let i = 0; i < tries; i++) {
    const a = rnd() * 6.2832, d = reach[0] + rnd() * (reach[1] - reach[0]), x = Math.round(from[0] + Math.cos(a) * d), y = Math.round(from[1] + Math.sin(a) * d);
    let score = rnd(); for (const c of crowd) score += Math.max(0, 0.6 - Math.hypot(c[0] - x, c[1] - y) / 4);
    if (score > top && fit(x, y)) { top = score; best = [x, y]; }
  }
  return best;
}
// 畫面上的一段（px）換成地上的一段（格）：照目前相機在那一點的斜率反推。at(x, y)：地上的點 → 畫面
export function toGround(at, [x, y], dx, dy) {
  const o = at(x, y), a = at(x + 1, y), b = at(x, y + 1), ax = a.x - o.x, ay = a.y - o.y, bx = b.x - o.x, by = b.y - o.y, det = ax * by - bx * ay;
  return Math.abs(det) < 1e-3 ? [0, 0] : [(dx * by - bx * dy) / det, (ax * dy - dx * ay) / det];
}

// 上方代幣列的數字：平常就是伺服器的餘額；演出時先停在打之前的數字，代幣飛到一枚加一枚，演完一定等於伺服器的餘額。
// 演出中別處也改了餘額（抽轉蛋…）：以伺服器推來的為準，只扣掉還在飛的那幾枚。
export function createPurse() {
  let server = null, was = null, air = null, told = false, over = false; // server：伺服器最後說的餘額；was：打之前的（null＝沒在演）；air：還沒飛到的（null＝還不知道幾枚）；told：開打之後推送來過；over：演完了，只等推送
  const rest = () => { was = air = null; over = false; };
  return {
    server(n) { server = n; told = true; if (over) rest(); },
    begin() { rest(); was = server; told = false; },
    credit(tokens, before, wallet) { if (was === null || air !== null) return; air = tokens; if (!told || server === before) server = wallet; }, // 餘額還是入帳前的＝推送還沒到：先用指令回條上的
    land(n) { if (air !== null) air = Math.max(0, air - n); },
    end() { if (told || air === null) rest(); else over = true; }, // 推送還沒到：先停在回條的餘額，不讓數字掉回去
    counting: () => was !== null,
    shown: () => (was === null ? server : air === null ? was : Math.max(0, server - air)),
  };
}

// 臨時代幣列放哪（畫面頂端中間）：和小地圖、按鈕疊到就往下讓。w、h：它多大；W：畫面多寬；top：安全區
export function barSpot({ w, h, W, top = 8, avoid = [] }) {
  const x = Math.round((W - w) / 2); let y = top;
  for (const r of [...avoid].sort((a, b) => a.y0 - b.y0)) if (x < r.x1 + 4 && x + w > r.x0 - 4 && y < r.y1 + 4 && y + h > r.y0 - 4) y = Math.ceil(r.y1 + 6);
  return { x, y };
}
// 代幣飛的弧線（二次貝茲）：k 0～1；c 是弧頂那個控制點；out：寫進哪個物件（每格重複用同一個）
export const arc = (a, c, b, k, out = {}) => { const q = 1 - k; out.x = q * q * a.x + 2 * q * k * c.x + k * k * b.x; out.y = q * q * a.y + 2 * q * k * c.y + k * k * b.y; return out; };
