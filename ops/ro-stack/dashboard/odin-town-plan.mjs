// G8L-211 會生活的城鎮（使用者 12/24「讓這個城市有一點煙火氣」）：誰、幾點、去哪、停多久、說什麼。只有算式，不碰畫面、不連伺服器。
// 同一個遊戲日＋同一份資料，每支手機算出同一天（天氣、煙火早就這樣做，odin-gfx-sky.mjs），所以大家同一刻看到同一位在同一處，伺服器一個封包都不用多送。
// 原廠對照：rAthena 的 NPC 走路由伺服器一格一格算、一步一步送（unit.cpp unit_walktoxy → clif_move），沒人看也照算、照送；這裡要 0 封包，位置只能是時刻的函式。
// 借鏡假人系統（Population-Engine）三條規則，沒有抄程式：固定聚集點、走一段停一下、同一人十幾秒才說一次話（傍晚熱鬧、深夜安靜）。
import { GAME_DAY, hash32 } from './odin-gfx-sky.mjs';
import { WALK, along, far, flip, heading, join, lasts, pose, readGrid, readLane, retrace, trace } from './odin-town-path.mjs';

export const HOUR = GAME_DAY / 24, STILL = 1000; // STILL＋第幾個：站著不動的人（資料 still）
export const PLAN = Object.freeze({
  turn: 300, // 起步前先轉身
  apart: 0.85, brush: 0.75, meet: 4.5, // 兩人最近幾格（再近就重抽；抽了很多次還不行就放寬到 brush）、幾格內算遇到（先開口，錯身時對方剛好回）
  quiet: 20000, show: 3000, crowd: 3, hear: 20, // 同一人多久才能再冒一次、表情亮多久、附近幾格內同時最多幾個
  gate: 4000, start: 250, // 同一扇門前後兩人、任何兩人起步，至少差多久
  memory: 20, tries: 12, // 最近幾趟的路線不重走、最多重抽幾次
  keep: 120000, // 過去的行程留多久
  home: 22, spare: 5000, // 遊戲時刻幾點起只准回家、一天結束前多久一定要到家
  together: 90, abreast: 0.6, wait: 4000, beside: 2.2, // 有伴時幾成一起走、兩人各離中線幾格、先走的最多等另一位多久才會並排（再久就換條路）、一半以上的路要在幾格內才算並肩
  friend: 3, // 有朋友也在那裡作客，想去的機會幾倍
  retry: [8000, 20000], // 彩蛋這次演不成，多久再試
});
// 個性：停多久（秒）、想去哪一類地方的比重、遇到人幾成會打招呼
export const KINDS = Object.freeze({
  shy: { stay: [55, 140], want: { group: 18, view: 30, door: 24, shop: 22 }, greet: 15 },
  quick: { stay: [15, 45], want: { group: 30, view: 14, door: 26, shop: 40 }, greet: 25 },
  chatty: { stay: [30, 90], want: { group: 60, view: 12, door: 22, shop: 30 }, greet: 70 },
  stroll: { stay: [15, 45], want: { group: 25, view: 40, door: 20, shop: 30 }, greet: 40 },
  cat: { stay: [20, 80], want: { group: 40, view: 40, door: 0, shop: 0 }, greet: 0 },
});
// 走法與機率：直走、走走停停、繞去看東西、忘了東西折返、走到一半改主意
export const STYLES = Object.freeze([['straight', 34], ['pauses', 24], ['detour', 26], ['forgot', 7], ['changed', 9]]);
// 先說 → 可能的回答（編號：Legacy DB/Emotions.js）：問事、打招呼、出糗、看到怪事、談錢、道別
export const TALKS = Object.freeze({ ask: [1, [0, 5, 9]], hello: [2, [18, 33]], oops: [4, [29, 41]], look: [0, [22, 23]], money: [8, [25, 33]], bye: [15, [18, 40]] });
const CHAT = ['ask', 'hello', 'oops', 'look', 'money', 'hello'], ALONE = [2, 9, 5, 18, 2]; // 聚在一起聊什麼、一個人冒什麼

const dice = seed => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return (t ^ (t >>> 14)) >>> 0; }; // mulberry32：整數，每支手機一樣
const among = (r, a, b) => a + (r() % (b - a + 1)), pick = (r, list) => list[r() % list.length], chance = (r, percent) => r() % 100 < percent;
const byHour = (rows, h) => { let v = rows[0][1]; for (const [from, n] of rows) if (h >= from) v = n; return v; };

// 資料（public/ro/data/town-life/<地圖>.json，scripts/gen-town-life.mjs 產生）→ 這座城
export function createTown(data) {
  const { nodes: N, cast } = data, free = readGrid(data.grid), index = new Map(N.map((n, i) => [n.n, i])), home = cast.map(c => index.get(c.home)), lanes = new Map();
  const edge = (a, b) => (a < b ? `${a}-${b}` : `${b}-${a}`);
  // 從 a 去 b 有多自然：沒有路＝0；聊天團之間太近的少去（不會一直在隔壁團換來換去，多半是走去對面）
  const linked = N.map((p, a) => N.map((q, b) => (a === b || !Object.hasOwn(data.edges, edge(a, b)) ? 0 : p.k === 'group' && q.k === 'group' ? Math.min(1, far(...p.c, ...q.c) / 18) : 1)));
  const lanesOf = (a, b) => { // 兩個地點之間的小路，從 a 往 b；用到才解開
    const key = a * STILL + b;
    if (!lanes.has(key)) lanes.set(key, (data.edges[edge(a, b)] ?? '').split('|').filter(Boolean).map(t => (a < b ? readLane(t, N[a].c) : flip(readLane(t, N[b].c)))));
    return lanes.get(key);
  };
  const slotsOf = k => N[k].s ?? [N[k].c];
  const spot = (i, k, j) => (N[k].k === 'door' ? N[k].c : j < 0 ? cast[i].at : slotsOf(k)[j]); // 第 i 位在第 k 個地點的第 j 個位子（-1＝自己的原位）
  const doorsteps = N.filter(n => n.k === 'door').map(({ c, in: [x, y] }) => ({ c, x, y, len: far(0, 0, x, y) })); // 門前 c 直直走進屋裡 in
  const may = (x, y) => free(x, y) || doorsteps.some(({ c, x: dx, y: dy, len }) => { const u = ((x - c[0]) * dx + (y - c[1]) * dy) / len, v = Math.abs((x - c[0]) * dy - (y - c[1]) * dx) / len; return u >= 0 && u <= len + 0.1 && v <= 0.7; }); // 站得住，或正在走進門
  const inside = k => (N[k].k === 'door' ? [N[k].c[0] + N[k].in[0], N[k].c[1] + N[k].in[1]] : []);
  // 抄近路時離別人站的位子遠一點（自己站的那格附近不算），不然那裡有人站著就過不去
  const near = new Set(), cell = (x, y) => Math.floor(y + 0.5) * STILL + Math.floor(x + 0.5);
  for (const [x, y] of [...cast.map(c => c.at), ...N.flatMap(n => n.s ?? (n.k === 'shop' ? [n.c] : []))]) for (const [a, b] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) near.add(cell(x + a, y + b));
  const open = (x, y, mx, my) => free(x, y) && (!near.has(cell(x, y)) || far(x, y, mx, my) < 1.3);
  // 位子 → 小路起點的那一小段（繞過聊天的人）：聊天團另一側的位子看不到小路，有這段就一定接得上
  const tail = (i, k, j) => readLane((N[k].k === 'door' ? '' : j < 0 ? cast[i].t : N[k].t?.[j]) ?? '', spot(i, k, j));
  function path(i, a, ja, b, jb, lane, side = WALK.side) {
    const L = lanesOf(a, b);
    if (!L.length) return null;
    const whole = [...tail(i, a, ja), ...L[lane % L.length].slice(2), ...flip(tail(i, b, jb)).slice(2)], c = join(free, open, whole, spot(i, a, ja), spot(i, b, jb));
    const all = [...inside(a), ...c, ...inside(b)];
    return trace(may, all, side) ?? trace(may, all, 0); // 靠右會擦到牆就走中間
  }
  // 每人想去每個地點的底分：個性 × 地點熱鬧程度 × 常去的 3 倍。自己的原位不在這裡抽
  const base = cast.map((c, i) => N.map((n, k) => (k === home[i] || n.k === 'home' ? 0 : KINDS[c.kind].want[n.k] * (n.w ?? 1) * (c.fav?.includes(n.n) ? 3 : 1))));
  const crewOf = n => (n.k === 'group' ? n.crew ?? n.n : null), names = [...new Set(N.map(crewOf).filter(Boolean))];
  const crews = names.map(name => ({ still: N.filter(n => crewOf(n) === name).reduce((v, n) => v + n.m.length, 0), who: cast.map((_, i) => i).filter(i => crewOf(N[home[i]]) === name) })); // 聊天團本來的人：不會動的幾位、會動的是誰
  const town = { data, N, cast, free, index, home, linked, base, crews, lanesOf, slotsOf, spot, path, may, pub: index.get(data.pub) };
  return { ...town, day: (d, options) => createDay(town, d, options) };
}

// 一天的行程。rain(當天第幾毫秒)：那一刻有沒有下雨；keep：整天都留著（測試、統計用），不然只留最近兩分鐘的
// show：今天放煙火的時段 [開始, 結束]（當天第幾毫秒），沒有就 null
function createDay({ data, N, cast, home, linked, base, crews, slotsOf, path, may, pub }, day, { rain = () => false, show = null, keep = false } = {}) {
  const people = cast.map((c, i) => ({ i, node: home[i], slot: -1, x: c.at[0], y: c.at[1], d: c.d, next: 0, since: 0, trips: 0, routes: [], segs: [] }));
  const order = cast.map((_, i) => i).toSorted((a, b) => hash32('order', day, a) - hash32('order', day, b)); // 今天輪班的順序
  const used = new Set(), doors = new Map(), starts = [], told = new Map(), trips = [], A = {}, B = {};
  let done = 0;
  const seeded = (...k) => dice(hash32('town', day, ...k)), hourAt = t => Math.min(23.999, t / HOUR);

  // ---- 誰在哪
  const segAt = (p, t) => { let k = p.segs.length - 1; while (k > 0 && p.segs[k].t0 > t) k--; return p.segs[k]; };
  const where = (p, t, out) => pose(segAt(p, t), t, out);
  const atHome = p => p.node === home[p.i] && p.slot < 0;
  const facing = (k, x, y, d) => (N[k].f ? heading(N[k].f[0] - x, N[k].f[1] - y) : N[k].d ?? d);
  // 這個時段輪到誰出門：一班一班往下輪，其他人在原位站著聊天
  function onDuty(i, t) {
    const h = hourAt(t), n = Math.min(cast.length, byHour(data.duty, h)), turn = (order.indexOf(i) - Math.floor(h / data.shift) * n) % cast.length;
    return h < PLAN.home && (turn + cast.length) % cast.length < n;
  }
  // 聊天團走了之後至少還有 2 位本來的人（來作客的不算），不會剩一個人對著空氣
  function mayLeave(who, t) {
    return crews.every(crew => {
      const out = who.filter(i => crew.who.includes(i) && atHome(people[i]));
      return !out.length || crew.still + crew.who.filter(i => atHome(people[i]) && people[i].since <= t).length - out.length >= 2;
    });
  }

  // ---- 說話。who：第幾位，或 STILL＋第幾個站著不動的人
  const place = (who, t) => { if (who < STILL) return where(people[who], t, B); [, B.x, B.y] = data.still[who - STILL]; B.on = true; return B; };
  const own = new Map(), book = new Map(), page = t => Math.floor(t / PLAN.show); // 每人說過的時刻；每三秒一頁的表情與招牌動作 { t, who, emo（沒有＝招牌動作）, x, y }，查的時候只翻旁邊幾頁
  const quiet = (who, t) => !(own.get(who) ?? []).some(v => Math.abs(v - t) < PLAN.quiet);
  function room(t, x, y, more = 1) {
    let n = more;
    for (let k = page(t) - 1; k <= page(t) + 1; k++) for (const s of book.get(k) ?? []) if (s.emo !== undefined && Math.abs(s.t - t) < PLAN.show && far(s.x, s.y, x, y) < PLAN.hear) n++;
    return n <= PLAN.crowd;
  }
  const into = (map, key, v, most) => { const list = map.get(key); if (!list) map.set(key, [v]); else { list.push(v); if (list.length > most) list.shift(); } };
  const mute = (a, b, which) => { for (const [k, L] of book) if (k >= page(a) && k <= page(b)) book.set(k, L.filter(s => s.egg || s.t <= a || s.t > b || !which(s))); }; // a 到 b 之間排好但還沒說的不說了
  const about = who => s => s.who === who || s.to === who; // 他說的、和他說的
  function say(t, who, emo, egg, to) { // egg：彩蛋的台詞，不受同一人 20 秒一次限制；to：在和誰說
    const { on, x, y } = place(who, t);
    if (!on || t >= GAME_DAY || (!egg && !quiet(who, t)) || !room(t, x, y)) return false;
    if (egg) mute(t, t + PLAN.quiet, about(who));
    into(own, who, t, 80); into(book, page(t), { t, who, emo, x, y, egg, to }, 99);
    return true;
  }
  function lookAt(who, t, x, y, ms = 0, rest = 3000) { // 站著的人轉過去看一下，再轉回來（ms 不寫＝就這樣看著）。離上次轉頭 rest 毫秒內就不轉（不會一直轉來轉去）
    const g = who < STILL ? segAt(people[who], t) : null, L = g?.looks;
    if (g?.k !== 0 || g.t1 < t + ms + 400 || L.length && L[L.length - 2] > t - rest) return;
    const back = L.length ? L[L.length - 1] : g.d, d = heading(x - g.x, y - g.y);
    if (d !== back) L.push(t, d, ...(ms ? [t + ms, back] : []));
  }
  // 一問一答：回答晚 0.8～1.8 秒，回答前先轉頭。同一對人同一組問答，隔 every 才會再來一次
  function talk(r, t, a, b, topic, every = GAME_DAY) {
    const [first, replies] = TALKS[topic], key = `${a}.${b}.${topic}`, later = t + among(r, 800, 1800), pa = place(a, t), ax = pa.x, ay = pa.y, seenA = pa.on, pb = place(b, later), bx = pb.x, by = pb.y;
    if (!seenA || !pb.on || t - (told.get(key) ?? -Infinity) < every || !quiet(a, t) || !quiet(b, later) || !room(t, ax, ay) || !room(later, bx, by, 2)) return false;
    told.set(key, t);
    say(t, a, first, false, b); say(later, b, pick(r, replies), false, a);
    lookAt(a, t, bx, by, 2600); lookAt(b, later - 250, ax, ay, 2600);
    return true;
  }
  const act = (p, t) => { const g = segAt(p, t); if (g.k === 0 && g.t1 > t + cast[p.i].act + 300) into(book, page(t), { t, who: p.i }, 99); }; // 招牌動作：演得完才演
  const mates = (k, t, but) => [...(N[k].m ?? []), ...people.filter(q => q.i !== but && q.node === k && q.since <= t && segAt(q, t).k === 0).map(q => q.i)];
  // 停在一個地方的這段時間做什麼：聚在一起就聊天，看風景就換個方向看，找店家就問一句
  function dwell(p, t0, t1) {
    if (!gaze || t1 <= gaze[0] || t0 >= gaze[1]) { pass(p, t0, t1); return; }
    if (gaze[0] - t0 > 8000) pass(p, t0, gaze[0] - 4000); // 煙火前後照常過日子
    watch(p, t0, t1);
    if (t1 - gaze[1] > 14000) pass(p, gaze[1] + 8000, t1);
  }
  function pass(p, t0, t1) {
    const n = N[p.node], r = seeded(p.i, 'dwell', t0), g = segAt(p, t0);
    if (g.k !== 0) return;
    if (n.k === 'shop') { if (talk(r, t0 + among(r, 500, 1100), p.i, n.m[0], pick(r, ['ask', 'money']), HOUR) && t1 - t0 > 9000) say(t1 - 1500, n.m[0], 15); return; }
    if (n.k === 'view' && p.slot >= 0) {
      const t = t0 + Math.floor((t1 - t0) * (0.35 + (r() % 30) / 100));
      if (t1 - t0 > 9000) g.looks.push(t, n.e);
      if (t1 - t0 > 22000) g.looks.push(t + Math.floor((t1 - t0) * 0.3), n.d);
      if (chance(r, 60)) act(p, t0 + among(r, 2500, 5000));
      if (chance(r, 70)) say(t0 + among(r, 1500, 6000), p.i, pick(r, ALONE));
      return;
    }
    for (let t = t0 + among(r, 1200, 2400); t < t1 - 4000; t += among(r, 14000, 34000)) {
      const m = mates(p.node, t, p.i), said = m.length > 0 && chance(r, 75) && talk(r, t, p.i, pick(r, m), pick(r, CHAT), 3 * HOUR);
      if (chance(r, said ? 50 : 40)) act(p, t);
    }
  }

  // ---- 彩蛋（資料 eggs，一列一個）：當天抽中的，那個人到了時刻就演；走不成過一會再試，過了時段就算了。同時只演一個
  const drawn = e => (e.week ? Array.from({ length: 7 }, (_, k) => k).toSorted((a, b) => hash32('egg', e.id, Math.floor(day / 7), a) - hash32('egg', e.id, Math.floor(day / 7), b)).indexOf(day % 7) < e.week : hash32('egg', e.id, day) % 100 < e.daily);
  const today = (data.eggs ?? []).filter(drawn), gaze = show && today.some(e => e.show) ? show.map(Math.round) : null;
  const acts = today.filter(e => e.hours).map(({ who, hours: [a, b], ...e }) => ({ ...e, who: e.any ? who : [who[hash32('who', e.id, day) % who.length]], at: Math.round((a + (b - a) * 0.6 * (hash32('when', e.id, day) % 1000) / 1000) * HOUR), end: b * HOUR }));
  let curtain = 0; // 上一個演到什麼時候
  const cue = (p, t) => acts.find(e => !e.done && e.who.includes(p.i) && t >= e.at && t < e.end && (e.sequel || t >= curtain) && (!e.rain || rain(t)));
  const unturn = (g, t) => { while (g.looks?.length && g.looks[g.looks.length - 2] > t) g.looks.splice(-2); };
  const calm = (p, t) => (segAt(p, t).looks?.at(-2) ?? 0) < t - 5000; // 這幾秒沒在轉頭
  const hold = (p, until) => { const g = p.segs.at(-1); if (g.k === 0 && p.next < until) p.next = g.t1 = until; }; // 再站一會
  function perform(p, t, e) {
    const r = seeded('egg', e.id, t), done = e.split ? quarrel(p, t, r, e) : e.with === undefined ? leave(p, t, false, e) : visit(p, people[e.with], t, r, e);
    if (done) { e.done = true; curtain = Math.max(curtain, p.next); }
    return done;
  }
  function play(p, r, t0, t1, { say: lines = [], chorus }) { // 到了之後：自己冒幾次、旁邊的人輪流回
    for (const [u, emo] of lines) say(Math.round(t0 + (t1 - t0) * u), p.i, emo, true);
    let t = t0 + 900;
    if (chorus !== undefined) for (const who of mates(p.node, t0, p.i)) if (say(t, who, chorus, true)) { lookAt(who, t - 300, p.x, p.y, 3200); t += among(r, 1100, 1700); }
  }
  function visit(p, q, t, r, e) { // 走到另一位那裡（本來就在一起就不用走），面對面說幾句
    const k = q.node;
    if (q.since > t || segAt(q, t).k !== 0 || (N[k].k !== 'group' && N[k].k !== 'view') || (p.node === k ? !calm(p, t) || !calm(q, t) : !leave(p, t, false, { ...e, to: [k] }))) return false;
    const t0 = Math.max(t, p.since) + 900, x = r() % 3, y = (x + 1 + (r() % 2)) % 3, won = (x - y + 3) % 3 === 1; // 剪刀、石頭、布
    hold(p, t0 + 9000); hold(q, t0 + 9000 + among(r, 500, 6000));
    mute(Math.max(t, t0 - PLAN.show), t0 + 6000, s => s.emo !== undefined && far(s.x, s.y, q.x, q.y) < PLAN.hear); // 旁邊的人先安靜，這幾句才輪得到
    unturn(q.segs.at(-1), Math.max(t, t0 - 5000)); lookAt(p.i, t0 - 400, q.x, q.y, 8000, 200); lookAt(q.i, t0 - 700, p.x, p.y, 8000, 200);
    const lines = e.duel ? [[0, p, 10 + x], [150, q, 10 + y], [3300, won ? p : q, 29], [3900, won ? q : p, 4]] : [[0, p, e.lines[0]], [1500, q, e.lines[1]]];
    for (const [wait, who, emo] of lines) say(t0 + wait, who.i, emo, true);
    return true;
  }
  function quarrel(p, t, r, e) { // 站在一起的兩人鬧翻，各走一邊；過一會先走的那位去找對方
    const q = people.find(o => o !== p && o.node === p.node && cast[o.i].kind !== 'cat' && o.since < t - 4000 && segAt(o, t).k === 0), at = [p.x, p.y];
    const views = N.map((_, k) => k).filter(k => N[k].k === 'view' && linked[p.node][k] && far(...at, ...N[k].c) > 8 && far(...at, ...N[k].c) < 34 && spares(k).length > 1);
    if (!q || !calm(p, t) || !calm(q, t) || N[p.node].k !== 'group' || views.length < 2 || walking(t) + 2 > byHour(data.cap, hourAt(t)) || !mayLeave([p.i, q.i], t)) return false;
    const a = pick(r, views), side = k => ((N[k].c[0] - at[0]) * (N[a].c[0] - at[0]) + (N[k].c[1] - at[1]) * (N[a].c[1] - at[1])) / far(...at, ...N[k].c), b = views.reduce((m, k) => (side(k) < side(m) ? k : m)); // 對方往最反方向走
    if (!leave(p, t + 3600, false, { id: e.id, to: [a], stay: [15, 30] })) return false;
    say(t + 400, p.i, 7, true); say(t + 1500, q.i, 7, true);
    unturn(q.segs.at(-1), t); lookAt(p.i, t + 100, q.x, q.y, 0, 200); lookAt(q.i, t + 300, ...at, 0, 200);
    leave(q, t + 4800, false, { id: e.id, to: [b], stay: [110, 150] });
    acts.push({ id: e.id, sequel: true, who: [p.i], with: q.i, lines: e.lines, stay: [14, 24], at: p.next, end: q.next - 3000 });
    curtain = q.next;
    return true;
  }
  function watch(p, t0, t1) { // 放煙火：站著的人一個個轉過去看，放完再轉回來
    const g = segAt(p, t0), r = seeded(p.i, 'watch', t0); if (g.k !== 0) return;
    const back = g.looks.at(-1) ?? g.d, a = Math.max(t0, gaze[0], (g.looks.at(-2) ?? 0) + 3000) + among(r, 400, 3000), b = gaze[1] + among(r, 3000, 7000);
    g.looks.push(a, 4); if (t1 > b) g.looks.push(b, back);
    if (chance(r, 70)) say(a + among(r, 300, 6000), p.i, pick(r, [23, 2, 3, 0]), true);
  }

  // ---- 一趟路
  const doorFree = (k, t) => N[k].k !== 'door' || !(doors.get(k) ?? []).some(v => Math.abs(v - t) < PLAN.gate);
  const through = (k, t) => { if (N[k].k === 'door') doors.set(k, [...(doors.get(k) ?? []).slice(-8), t]); };
  const apartStart = t => !starts.some(v => Math.abs(v - t) < PLAN.start);
  const spares = k => slotsOf(k).map((_, j) => j).filter(j => !used.has(`${k}.${j}`));
  const pace = (p, r, t) => Math.round(cast[p.i].ms * (0.92 + (r() % 161) / 1000) * (rain(t) ? 0.8 : 1)); // 每趟快慢差 8%，下雨快 25%
  // 抽一個地方去：個性 × 時段 × 下雨，滿了的不去。via：只是路過看一下（不進屋）
  function draw(p, r, t, from, via, not = -1) {
    const h = hourAt(t), night = h < 5 || h >= 21, meal = (h >= 11 && h < 13) || (h >= 18 && h < 21), wet = rain(t);
    const w = base[p.i].map((v, k) => {
      if (!v || k === not || !linked[from][k] || (N[k].k === 'door' ? via : !spares(k).length)) return 0;
      if (N[k].k === 'door') return v * (night ? 6 : 1) * (meal && k === pub ? 12 : 1) * (wet ? 4 : 1);
      return v * linked[from][k] * (N[k].k === 'shop' && night ? 0.4 : N[k].k === 'view' && wet ? 0.3 : 1) * (people.some(q => q !== p && q.node === k && q.slot >= 0) ? PLAN.friend : 1);
    });
    const sum = w.reduce((a, b) => a + b, 0);
    if (sum <= 0) return -1;
    let x = (r() % 1e6) / 1e6 * sum;
    return w.findIndex(v => (x -= v) < 0);
  }
  // 抽一趟怎麼走，回 { to, slot, key 路線, legs: [{ p, a, b, wait 停多久, look, looks, cue 停下時冒什麼 }] }；這次抽的不行就回 null
  function propose(p, t, r, goHome, side) {
    const from = p.node, to = goHome ? home[p.i] : draw(p, r, t, from, false);
    if (to < 0 || !linked[from][to]) return null;
    const own = to === home[p.i], slot = own ? -1 : N[to].k === 'door' ? 0 : pick(r, spares(to)), lane = r() % 3;
    let x = r() % 100, style = 0;
    while ((x -= STYLES[style][1]) >= 0) style++;
    const name = goHome && (style > 2 || hourAt(t) >= PLAN.home) ? 'straight' : STYLES[style][0], // 回家：白天可以順路繞一下，夜裡直接回
      leaves = N[from].k === 'door', enters = N[to].k === 'door';
    if (name === 'detour') return detour(p, t, r, { from, to, slot, lane, side, leaves, enters });
    if (name === 'forgot' || name === 'changed') return turnBack(p, t, r, name, { from, to, slot, lane, side, leaves, enters });
    const q = path(p.i, from, p.slot, to, slot, lane, side);
    if (!q) return null;
    const legs = [], key = [`${from}>${to}.${lane}`], stops = name === 'pauses' && q.len > 9 ? 1 + (r() % Math.min(3, Math.floor(q.len / 8))) : 0;
    let s = 0;
    for (let k = 0; k < stops; k++) {
      const b = q.len * (k + 1) / (stops + 1) + ((r() % 100) - 50) / 100 * Math.min(3, q.len / 10), ahead = along(q, b, A).d, side = (ahead + pick(r, [2, 6])) % 8, wait = among(r, 2000, 7000);
      legs.push({ p: q, a: s, b, out: leaves && !k, wait, look: ahead, looks: wait > 3200 ? [0.25, side, 0.7, ahead] : [0.3, side], cue: chance(r, 30) ? pick(r, ALONE) : undefined });
      s = b; key.push(Math.round(b * 2));
    }
    legs.push({ p: q, a: s, b: q.len, out: leaves && !stops, in: enters });
    return { to, slot, legs, key: key.join('|'), style, enters };
  }
  function detour(p, t, r, { from, to, slot, lane, side, leaves, enters }) { // 先繞去看個東西、問個店家
    const via = draw(p, r, t, from, true, to), l2 = r() % 3;
    if (via < 0 || !linked[via][to]) return null;
    const s = pick(r, spares(via)), p1 = path(p.i, from, p.slot, via, s, lane, side), p2 = p1 && path(p.i, via, s, to, slot, l2, side), shop = N[via].k === 'shop';
    if (!p2) return null;
    const wait = shop ? among(r, 6000, 12000) : among(r, 3000, 9000);
    return { to, slot, key: `${from}>${via}.${lane}|${via}>${to}.${l2}`, style: 2, enters, via: `${via}.${s}`,
      legs: [{ p: p1, a: 0, b: p1.len, out: leaves, wait, look: facing(via, ...slotsOf(via)[s], 0), ask: shop ? N[via].m[0] : undefined }, { p: p2, a: 0, b: p2.len, in: enters }] };
  }
  function turnBack(p, t, r, name, { from, to, slot, lane, side, leaves, enters }, cues) { // 走到一半想起忘了東西，或改主意：回到原地，再出門
    const forgot = name === 'forgot', other = forgot ? to : draw(p, r, t, from, true, to), l1 = r() % 3;
    if (leaves || other < 0) return null;
    const out = path(p.i, from, p.slot, other, forgot ? slot : pick(r, spares(other)), l1, side), then = out && path(p.i, from, p.slot, to, slot, lane, side);
    if (!then || out.len < 6) return null;
    const u = 25 + (r() % 4) * 10, b = Math.max(2.5, Math.min(12, out.len * u / 100)), back = retrace(may, out, b);
    if (!back) return null;
    return { to, slot, key: `${from}>${other}.${l1}@${u}|${from}>${to}.${lane}`, style: forgot ? 3 : 4, enters,
      legs: [{ p: out, a: 0, b, wait: among(r, 1400, 3600), cue: cues?.[0] ?? (forgot ? 5 : 9) },
        { p: back, a: 0, b: back.len, wait: forgot ? among(r, 3000, 8000) : among(r, 700, 1600), look: facing(from, p.x, p.y, p.d), cue: cues?.[1] ?? (forgot && chance(r, 50) ? 4 : undefined) },
        { p: then, a: 0, b: then.len, in: enters }] };
  }
  function scene(p, t, r, e, side) { // 彩蛋指定的一趟：去哪（不寫就照平常抽）、忘了東西折返、進門前停一下
    const from = p.node, list = (e.to ?? [draw(p, r, t, from, true)]).filter(k => k >= 0 && linked[from][k] && (N[k].k === 'door' || spares(k).length));
    if (!list.length) return null;
    const to = pick(r, list), enters = N[to].k === 'door', leaves = N[from].k === 'door', slot = enters ? 0 : pick(r, spares(to)), lane = r() % 3;
    if (e.cues) return turnBack(p, t, r, 'forgot', { from, to, slot, lane, side, leaves, enters }, e.cues);
    const q = path(p.i, from, p.slot, to, slot, lane, side), key = `${from}>${to}.${lane}`;
    if (!q) return null;
    if (e.pause === undefined || q.len < 9) return { to, slot, key, style: 6, enters, legs: [{ p: q, a: 0, b: q.len, out: leaves, in: enters }] };
    const b = q.len - 4.2;
    return { to, slot, key, style: 6, enters, legs: [{ p: q, a: 0, b, out: leaves, wait: among(r, 3200, 4800), cue: e.pause }, { p: q, a: b, b: q.len, in: enters }] };
  }
  // legs → 一段一段排進時間：先轉身再起步，走完該停就停
  function layout(p, t, legs, ms) {
    const segs = [], pauses = [];
    let now = t, { x, y } = p, d = where(p, t, A).d;
    for (const leg of legs) {
      const first = along(leg.p, leg.a, A).d;
      if (!leg.out) { segs.push({ k: 0, t0: now, t1: now + PLAN.turn, x, y, d: first, was: d, looks: [] }); now += PLAN.turn; }
      const cells = leg.b - leg.a, steps = cells * cast[p.i].gait / cast[p.i].beat, whole = Math.max(1, Math.round(steps)); // 走幾步：湊整步，停下時剛好併腿
      const walk = { k: 1, t0: now, t1: now + Math.round(lasts(cells, ms)), p: leg.p, a: leg.a, b: leg.b, ms, fit: whole / steps, hop: cast[p.i].kind === 'cat' ? cells / whole : 0, out: leg.out === true, in: leg.in === true };
      segs.push(walk); now = walk.t1;
      ({ x, y, d } = along(leg.p, leg.b, A));
      if (!leg.wait) continue;
      const t0 = now, stop = { k: 0, t0, t1: t0 + leg.wait, x, y, d: leg.look ?? d, was: d, looks: (leg.looks ?? []).map((v, k) => (k % 2 ? v : t0 + Math.round(v * leg.wait))) };
      segs.push(stop); pauses.push({ t: t0, leg }); now = stop.t1; d = stop.looks.at(-1) ?? stop.d;
    }
    return { segs, pauses, t0: t, t1: now, x, y, d };
  }
  function brushes(plan, q, t, apart) { // 已經很近：這一刻到下一次看之間，每 50 毫秒再看細一點
    for (let u = t + 50; u < t + 250; u += 50) {
      let k = 0; while (k < plan.segs.length - 1 && plan.segs[k].t1 <= u) k++;
      const { a, x, y } = pose(plan.segs[k], u, A), b = where(q, u, B);
      if (a > 0.3 && b.on && b.a > 0.3 && far(x, y, b.x, b.y) < apart) return true;
    }
    return false;
  }
  // 這趟會不會和誰太近（回 null）；不會就回路上遇到誰 [[時刻, 誰], …]。到了之後也要看：別人可能還在往這裡走
  function passing(plan, i, but = -1, apart = PLAN.apart) {
    const met = [], steps = [], end = Math.max(plan.t1, ...people.map(q => (q.i === i || q.i === but ? 0 : q.since)));
    let left = Infinity, right = -Infinity, low = Infinity, high = -Infinity;
    for (let t = plan.t0, k = 0; t <= end; t += 250) {
      while (k < plan.segs.length - 1 && plan.segs[k].t1 <= t) k++;
      pose(plan.segs[k], t, A);
      if (A.a <= 0.3) continue; // 門口淡出淡入
      steps.push(t, A.x, A.y);
      left = Math.min(left, A.x); right = Math.max(right, A.x); low = Math.min(low, A.y); high = Math.max(high, A.y);
    }
    for (const q of people) {
      if (q.i === i || q.i === but) continue;
      const g = segAt(q, plan.t0);
      if (q.since <= plan.t0 && (g.k === 2 || g.x < left - PLAN.meet || g.x > right + PLAN.meet || g.y < low - PLAN.meet || g.y > high + PLAN.meet)) continue; // 在屋裡、站在這條路碰不到的地方
      for (let k = 0, near = true; k < steps.length; k += 3) {
        const { on, a, x, y } = where(q, steps[k], B), d = on && a > 0.3 ? far(steps[k + 1], steps[k + 2], x, y) : PLAN.meet;
        if (d < apart || (d < apart + 1.4 && brushes(plan, q, steps[k], apart))) return null; // 0.25 秒內兩人最多靠近約 1.4 格
        if (d < PLAN.meet && !near) met.push([steps[k], q.i]);
        near = d < PLAN.meet;
        if (d > PLAN.meet + 3) k += 3 * Math.floor((d - PLAN.meet) / 2); // 還很遠：兩人每 0.25 秒最多靠近不到 2 格，中間不用看
      }
    }
    return met;
  }
  function cut(p, t) { // 站到這一刻就走：之後排好的轉頭、表情都不算
    const g = p.segs.at(-1);
    mute(t, GAME_DAY, about(p.i)); g.t1 = t; unturn(g, t); // 別人先排好要和他說的話也取消，才不會對著空氣說
  }
  // 真的出門：排進行程、換位子、記下路線
  function go(p, plan, { to, slot, key, style, enters = false }, ms, mate, egg) {
    const from = p.node;
    cut(p, plan.t0);
    p.segs.push(...plan.segs);
    if (p.slot >= 0) used.delete(`${from}.${p.slot}`);
    if (slot >= 0 && !enters) used.add(`${to}.${slot}`);
    through(from, plan.t0); if (enters) through(to, plan.t1);
    starts.push(plan.t0); if (starts.length > 12) starts.shift();
    p.routes.push(key); if (p.routes.length > PLAN.memory) p.routes.shift();
    if (keep) trips.push(p.trip = { i: p.i, t: plan.t0, e: plan.t1, from, to, slot, key, style, ms, segs: plan.segs, mate, egg, stay: 0 });
    Object.assign(p, { node: to, slot, x: plan.x, y: plan.y, d: plan.d, since: plan.t1, trips: p.trips + 1 });
  }
  function leave(p, t, goHome, egg) { // 抽到能走的為止；都不行回 false，晚點再試
    for (let n = 0; n < PLAN.tries; n++) {
      const r = seeded(p.i, p.trips, n), side = n % 3 === 2 ? 0 : WALK.side, c = egg ? scene(p, t, r, egg, side) : propose(p, t, r, goHome, side); // 靠右會擠到人，就試試走中間
      if (!c || (n < PLAN.tries - 3 && p.routes.includes(c.key))) continue;
      const ms = pace(p, r, t);
      let t0 = t; while (!apartStart(t0)) t0 += PLAN.start;
      const plan = layout(p, t0, c.legs, ms), met = plan.t1 < GAME_DAY - PLAN.spare && doorFree(p.node, t0) && (!c.enters || doorFree(c.to, plan.t1)) ? passing(plan, p.i, -1, n < PLAN.tries - 4 ? PLAN.apart : PLAN.brush) : null;
      if (!met) continue;
      const from = p.node;
      go(p, plan, c, ms, undefined, egg?.id);
      remarks(p, r, plan, met, N[from].k === 'door', Boolean(egg));
      arrive(p, seeded(p.i, p.trips, 'stay'), egg);
      return true;
    }
    return false;
  }
  // 路上：停下來想事情、問店家、剛出門時冒一下、遇到人打招呼（路過只冒表情，不停下）
  function remarks(p, r, plan, met, leftDoor, egg) {
    for (const { t, leg } of plan.pauses) { if (leg.ask !== undefined) talk(r, t + 500, p.i, leg.ask, pick(r, ['ask', 'money']), HOUR); else if (leg.cue !== undefined) say(t + 300, p.i, leg.cue, egg); }
    if (leftDoor && chance(r, 35)) say(plan.t0 + 900, p.i, pick(r, [8, 2]));
    if (!egg) for (const [t, q] of met) {
      const topic = chance(r, 70) ? 'hello' : pick(r, ['ask', 'look', 'oops']);
      if (chance(r, KINDS[cast[p.i].kind].greet)) talk(r, t, p.i, q, topic); else if (chance(r, KINDS[cast[q].kind].greet)) talk(r, t, q, p.i, topic);
    }
  }
  // 結伴：同一處另一位一起去同一個地方，慢的那位定速，並肩走
  function together(p, t) {
    const r = seeded(p.i, p.trips, 'pair'), able = q => cast[q.i].kind !== 'cat' && N[q.node].k !== 'door' && N[q.node].k !== 'shop';
    const list = people.filter(q => q !== p && q.node === p.node && q.since < t - 6000 && q.next > t + 3000 && segAt(q, t).k === 0 && able(q) && mayLeave([p.i, q.i], t)); // 對方這一班沒輪到也行：朋友找他出去
    if (!list.length || !able(p) || !chance(r, PLAN.together)) return false;
    const q = pick(r, list);
    for (let n = 0; n < 10; n++) {
      const to = draw(p, r, t, p.node, true, home[q.i]), open = to < 0 || N[to].k === 'shop' ? [] : spares(to), lane = r() % 3;
      if (open.length < 2) continue;
      const ms = Math.max(pace(p, r, t), pace(q, r, t)), right = n % 2 ? -PLAN.abreast : PLAN.abreast, p1 = path(p.i, p.node, p.slot, to, open[0], lane, WALK.side + right), p2 = p1 && path(q.i, q.node, q.slot, to, open[1], lane, WALK.side - right);
      if (!p2 || p1.len < 9) continue;
      along(p1, p1.len / 2, A);
      const lead = (p1.len / 2 - closest(p2, A.x, A.y) + 0.3) * ms, gap = Math.round(Math.max(300, Math.abs(lead))), t1 = lead < 0 ? t + gap : t, t2 = lead < 0 ? t : t + gap; // 走到半路時剛好並肩：離得遠的先走
      if (gap > PLAN.wait || !apartStart(t1) || !apartStart(t2)) continue;
      const one = layout(p, t1, [{ p: p1, a: 0, b: p1.len }], ms), two = layout(q, t2, [{ p: p2, a: 0, b: p2.len }], ms), met = Math.max(one.t1, two.t1) < GAME_DAY - PLAN.spare && close(one, two) ? passing(one, p.i, q.i) : null;
      if (!met || !passing(two, q.i, p.i)) continue;
      const key = `${p.node}>${to}.${lane}&`;
      go(p, one, { to, slot: open[0], key, style: 5 }, ms, q.i); go(q, two, { to, slot: open[1], key, style: 5 }, ms, p.i);
      talk(r, Math.max(t1, t2) + Math.round(Math.min(p1.len, p2.len) * ms * (0.3 + (r() % 30) / 100)), p.i, q.i, pick(r, CHAT));
      arrive(p, seeded(p.i, p.trips, 'stay')); arrive(q, seeded(q.i, q.trips, 'stay'));
      return true;
    }
    return false;
  }
  const closest = (q, x, y) => { let s = 0, d = Infinity; for (let k = 0; k < q.n; k++) { const v = far(q.x[k], q.y[k], x, y); if (v < d) { d = v; s = q.s[k]; } } return s; }; // 這條線上離 (x, y) 最近的是第幾格
  const during = (plan, t, out) => pose(plan.segs[t < plan.segs[0].t1 ? 0 : 1], t, out);
  function close(one, two) { // 並肩：從頭到尾不疊在一起，而且一起走的時候一半以上真的走在旁邊
    let both = 0, beside = 0;
    for (let t = Math.min(one.t0, two.t0); t < Math.max(one.t1, two.t1); t += 200) {
      during(one, t, A); during(two, t, B); const d = far(A.x, A.y, B.x, B.y);
      if (d < PLAN.apart) return false;
      if (t > Math.max(one.t0, two.t0) + 1500 && t < Math.min(one.t1, two.t1) - 1500) { both++; if (d < PLAN.beside) beside++; }
    }
    return beside > both / 2;
  }
  // 到了：站多久
  function arrive(p, r, egg) {
    const n = N[p.node], h = hourAt(p.since), [lo, hi] = KINDS[cast[p.i].kind].stay, late = PLAN.home * HOUR + among(r, 0, 60000);
    let ms = n.k === 'shop' ? among(r, 7000, 17000) : among(r, lo * 1000, hi * 1000);
    if (n.k === 'door') ms *= h < 5 || h >= 21 ? 3 : 1.5; else if (h < 5) ms *= 2;
    if (egg?.stay) ms = among(r, egg.stay[0] * 1000, egg.stay[1] * 1000);
    p.next = Math.round(Math.min(p.since + ms, Math.max(p.since + PLAN.gate, late))); // 22 點過後陸續散場
    if (keep) p.trip.stay = p.next - p.since;
    if (n.k === 'door') { p.segs.push({ k: 2, t0: p.since, t1: p.next }); return; }
    const d = egg?.face ?? (p.slot < 0 ? cast[p.i].d : facing(p.node, p.x, p.y, p.d));
    p.segs.push({ k: 0, t0: p.since, t1: p.next, x: p.x, y: p.y, d, was: p.d, looks: [] }); p.d = d;
    if (egg) play(p, r, p.since, p.next, egg); else dwell(p, p.since, p.next);
  }
  function linger(p, t, until) { // 還不能走（別人在走、團裡人太少、還沒輪到）：多待一會
    const to = Math.min(GAME_DAY, Math.round(until), ...acts.filter(e => !e.done && e.who.includes(p.i) && e.at > t).map(e => e.at)), g = p.segs.at(-1); // 彩蛋的時刻到了要醒著
    p.next = g.t1 = to;
    if (g.k === 0 && to - t > 6000) dwell(p, t, to);
  }
  const walking = t => people.filter(p => p.since > t).length;
  function decide(p, t) {
    const r = seeded(p.i, 'next', t), h = hourAt(t), cap = byHour(data.cap, h), on = onDuty(p.i, t), here = atHome(p);
    if (gaze && t > gaze[0] - 2000 && t < gaze[1] && N[p.node].k !== 'door') return linger(p, t, gaze[1] + among(r, 1500, 16000)); // 看完煙火才走；在屋裡的出來看
    const egg = cue(p, t);
    if (egg) { if (walking(t) < cap && (!here || mayLeave([p.i], t)) && perform(p, t, egg)) return undefined; if (here && !on) return linger(p, t, t + among(r, ...PLAN.retry)); }
    if (here && !on) return linger(p, t, h >= PLAN.home ? GAME_DAY : (Math.floor(h / data.shift) + 1) * data.shift * HOUR + among(r, 2000, 60000));
    const alone = here && !mayLeave([p.i], t);
    if (on && !alone && h < PLAN.home - 0.3 && walking(t) + 2 <= cap && together(p, t)) return undefined;
    if (walking(t) >= cap - (cap > 5 ? 1 : 0)) return linger(p, t, t + among(r, 1500, 6000)); // 路上滿了：等一下就再看。白天最後一個名額留給結伴的
    if (alone) return linger(p, t, t + among(r, 5000, 17000));
    if (!leave(p, t, !on || (!here && chance(r, 22)))) linger(p, t, t + among(r, 3000, 9000));
    return undefined;
  }

  function forget(p, t) { // 過去的丟掉，一整天的份量才不會越積越多
    const k = p.segs.findIndex(g => g.t1 > t);
    if (k > 0) p.segs.splice(0, k);
    for (const n of book.keys()) if (n < page(t)) book.delete(n);
  }
  // 一天從各自的原位開始，不會一起動
  for (const p of people) { p.next = among(seeded(p.i, 'dawn'), 3000, 90000); p.segs.push({ k: 0, t0: 0, t1: p.next, x: p.x, y: p.y, d: p.d, was: p.d, looks: [] }); }
  for (const p of people) dwell(p, 0, p.next);
  if (gaze) for (const k of data.still.keys()) if (hash32('gaze', day, k) % 100 < 40) say(gaze[0] + 500 + (hash32('gasp', day, k) % 20000), STILL + k, [23, 2, 0][hash32('oh', day, k) % 3], true); // 站著的人也會驚呼

  return {
    day, people, trips, where, onDuty, until: (p, t) => segAt(p, t).t1, // 現在這一段到什麼時候
    between(a, b, fn) { for (let k = page(a); k <= page(b); k++) for (const s of book.get(k) ?? []) if (s.t > a && s.t <= b) fn(s); }, // a（不含）到 b 之間的表情與招牌動作
    get done() { return done; }, // 排到當天第幾毫秒
    // 往前排到 until；more() 回 false 就先停，下次接著排。回傳排完了沒
    run(until, more = () => true) {
      const end = Math.min(until, GAME_DAY);
      while (more()) {
        let p = people[0]; for (const q of people) if (q.next < p.next) p = q;
        if (p.next >= end) { done = end; return true; }
        done = p.next; decide(p, p.next);
        if (!keep && p.segs.length > 24) forget(p, done - PLAN.keep);
      }
      return false;
    },
  };
}
