// G8L-211 會生活的城鎮：讀劇本——誰、現在走到哪、說什麼。只有算式，不碰畫面、不連伺服器。
// 使用者 12/25：玩家看得到的地方隨時要有人走（深夜、下雨也一樣），站在一起的玩家看到同一位走同一條路。
// 做法：整座城的走動離線排好（scripts/gen-town-life.mjs：不穿人、不穿牆、每個地方的空窗都逐秒驗過），存成一圈 T 毫秒、頭尾相接的劇本；手機照伺服器時刻直接查「現在走到哪」。
//   不必從頭算、不必找路、伺服器 0 封包；中途進來、切回前景、傳送進來都直接接在同一刻。
// 加一座城＝加一份資料檔（public/ro/data/town-life/<地圖>.json），這裡不寫任何一座城的東西。
// 原廠對照：rAthena 的 NPC 走路由伺服器一格一格算、一步一步送（unit.cpp unit_walktoxy → clif_move），沒人看也照算、照送。
import { GAME_EPOCH, WEATHER, boundary, gameDay, gameHour, hash32, segmentAt, weatherOfSegment } from './odin-gfx-sky.mjs';
import { STEP, far, heading, lasts, pose, trace } from './odin-town-path.mjs';

export const PLAN = Object.freeze({
  tick: 250, // 劇本裡的時間一格幾毫秒
  turn: 300, // 起步前先轉身
  night: [18, 30], // 遊戲時刻幾點到幾點算夜裡（30＝隔天 6 點）：腳步放慢，剛好少走一圈
  slot: 4000, settle: 1000, reply: 1600, // 聊天多久輪一次、到了多久才算站定、多久後回話
});
// 先說 → 可能的回答（編號：Legacy DB/Emotions.js）：問事、打招呼、出糗、看到怪事、談錢、道別
const TALKS = Object.freeze({ ask: [1, [0, 5, 9]], hello: [2, [18, 33]], oops: [4, [29, 41]], look: [0, [22, 23]], money: [8, [25, 33]], bye: [15, [18, 40]] });
const CHAT = ['ask', 'hello', 'oops', 'look', 'money', 'hello', 'bye'], ALONE = [2, 9, 5, 18, 2]; // 聚在一起聊什麼、一個人冒什麼
export const STILL = 100000; // STILL＋第幾個：站著不動的人（資料 still）

// 劇本走到第幾毫秒（0～T）。下雨走快、夜裡走慢：一場雨（一段天氣）剛好多走一圈、一個夜晚剛好少走一圈，雨停、天亮就接回同一刻——不用從頭累加，每支手機任何時候算都一樣
const rains = (map, k) => WEATHER[weatherOfSegment(map, k)].rain > 0.3;
const spell = { map: null, k: NaN, wet: false, from: 0, to: 0 }; // 這一段天氣：二十分鐘以上才換一次，畫面每格都來問
export function scriptTime(map, T, ms) {
  let u = ms - GAME_EPOCH;
  const k = segmentAt(ms);
  if (spell.k !== k || spell.map !== map) Object.assign(spell, { map, k, wet: rains(map, k), from: boundary(k), to: boundary(k + 1) });
  if (spell.wet) { const a = spell.from, S = spell.to - a; if (T <= S / 2) u += T * (ms - a) / S; }
  const [from, to] = PLAN.night, h = gameHour(ms), n = h >= from ? h - from : h + 24 - from;
  if (n < to - from) u -= T * n / (to - from);
  return ((u % T) + T) % T;
}

// 資料 → 這座城。seats：[x, y, 哪個地點]；nodes：{ k: door 門／spot 站的地方, f 大家圍著哪一點, d 沒有圍著東西時看哪, in 走進門的方向, m 站著不動的成員 }
// agents：一位一圈的劇本。每一位（cast 的一列）只有一個
export function createTown(data) {
  const { nodes, seats, cast, T } = data, b = Uint8Array.from(atob(data.script), c => c.charCodeAt(0)), agents = [];
  const gate = s => { const n = nodes[seats[s][2]]; return n.in ? [seats[s][0] + n.in[0], seats[s][1] + n.in[1]] : null; };
  const facing = s => { const [x, y, n] = seats[s], { f, d } = nodes[n]; return f && far(x, y, ...f) > 0.3 ? heading(f[0] - x, f[1] - y) : d ?? 0; };
  // 一位：誰、起點、錯開多少、幾趟、佔幾個位元組、一圈走到的範圍（離起點往左下右上各幾格）；每一趟：幾時走、到哪、一段段直線（方向 3 位元＋格數 5 位元）、走法（格數 0＝結束）
  const scan = a => { // 把每一趟攤開。平常只記範圍，走近了才攤開，離開就丟：全城一千多位，手機只留附近的
    const trips = []; let o = a.from, from = a.home;
    for (let k = 0; k < a.n; k++) {
      const t = (b[o] | b[o + 1] << 8) * PLAN.tick, to = b[o + 2] | b[o + 3] << 8, at = o += 4; let [x, y] = seats[from], x0 = x, x1 = x, y0 = y, y1 = y;
      for (; b[o] & 31; o++) { const [dx, dy] = STEP[b[o] >> 5], c = b[o] & 31; x += dx * c; y += dy * c; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      trips.push({ t, from, to, at, x0, y0, x1, y1, line: null }); o++; from = to;
    }
    a.trips = trips; a.k = 0;
  };
  for (let o = 0; o < b.length; o += 12 + (b[o + 6] | b[o + 7] << 8)) { const home = b[o + 1] | b[o + 2] << 8, [x, y] = seats[home]; agents.push({ i: agents.length, p: b[o], home, phase: (b[o + 3] | b[o + 4] << 8) * PLAN.tick, n: b[o + 5], from: o + 12, box: [x - b[o + 8], y - b[o + 9], x + b[o + 10], y + b[o + 11]], trips: null, k: 0, rank: hash32('rank', agents.length) % 100 }); }
  function line(a, g) { // 這一趟真的走的線與時間；用到才算，走完就丟
    if (g.line) return g.line;
    const c = cast[a.p], out = gate(g.from), into = gate(g.to); let [x, y] = seats[g.from], o = g.at; const P = out ? [...out, x, y] : [x, y];
    for (; b[o] & 31; o++) { x += STEP[b[o] >> 5][0] * (b[o] & 31); y += STEP[b[o] >> 5][1] * (b[o] & 31); P.push(x, y); }
    if (into) P.push(...into);
    const p = trace(P, b[o] >> 5), steps = p.len * c.gait / c.beat, whole = Math.max(1, Math.round(steps));
    return g.line = { k: 1, t0: g.t, t1: g.t + lasts(p.len, c.ms), p, a: 0, b: p.len, ms: c.ms, fit: whole / steps * (c.pace ?? 1), hop: c.hop ? p.len / whole : 0, out: Boolean(out), in: Boolean(into) };
  }
  // 出門旅行的人（data.travel，總表 scripts/town-life/travel.json）：這幾段時間住在這座城。時間到了，等平常那一圈走到固定的那一刻，改走出城那一趟；回來也一樣。
  // 什麼時候換只由伺服器時刻算出來，所以任何一支手機、不管何時打開，答案都一樣
  const trips = new Map(); for (const r of data.travel?.who ?? []) { const [leave, arrive] = agents.slice(r.at, r.at + 2), lap = agents.find(a => a.p === r.p); leave.i = arrive.i = lap.i; leave.rank = arrive.rank = lap.rank; trips.set(lap, { ...r, leave, arrive, known: new Map(), lo: Infinity, hi: -Infinity, who: null }); }
  if (data.travel) agents.length = data.travel.who[0].at; // agents 只留平常那一圈：一人一個
  function reach(ms, u) { // ms 之後，劇本第一次走到 u 是哪一刻（劇本一秒最多走 1.5 秒，照 1.65 估就不會走過頭）
    let left = (u - scriptTime(data.map, T, ms) + T) % T;
    while (left > 0.5) { const step = left / 1.65, a = scriptTime(data.map, T, ms); ms += step; left -= (scriptTime(data.map, T, ms) - a + T) % T; }
    return ms;
  }
  function now(a, ms) { // 這一刻該照哪一份走：平常那一圈、出城、進城；不在這座城回 null
    const r = trips.get(a); if (!r || (ms >= r.lo && ms < r.hi)) return r ? r.who : a;
    const C = (r.cycle ?? data.travel.cycle) * 60000, n = Math.floor((ms - GAME_EPOCH) / C), L = []; r.lo = -Infinity; r.hi = Infinity; r.who = null;
    for (const m of [n - 1, n, n + 1]) for (const [from, to] of r.stays) {
      const k = m * C + from * 60000; if (!r.known.has(k)) { const o = GAME_EPOCH + k, e = o + ((to - from) * 60000 + C) % C, i = reach(o, r.arrive.phase), q = reach(e, r.leave.phase); r.known.set(k, [[i, r.arrive], [reach(i + 1000, (r.arrive.phase + r.ms[1]) % T), a], [q, r.leave], [reach(q + 1000, (r.leave.phase + r.ms[0]) % T), null]]); }
      L.push(...r.known.get(k));
    }
    for (const [t, who] of L.toSorted((x, y) => x[0] - y[0])) { if (t <= ms) { r.lo = t; r.who = who; } else { r.hi = t; break; } }
    for (const k of r.known.keys()) if (k < (n - 2) * C) r.known.delete(k);
    return r.who;
  }
  const local = (a, u) => (u - a.phase + T) % T;
  function trip(a, t) { // 最近出發的是第幾趟（-1＝還沒出門）
    let k = a.k; const L = a.trips;
    if (k >= L.length || (k >= 0 && L[k].t > t)) k = -1;
    while (k + 1 < L.length && L[k + 1].t <= t) k++;
    if (k !== a.k) { if (k > 1) L[k - 2].line = null; a.k = k; } // 只丟更早的：看幾秒後會不會走進來時，現在這一趟還要用
    return k;
  }
  const stand = { k: 0, t0: 0, t1: 0, x: 0, y: 0, d: 0, was: 0, looks: [] }, hidden = { k: 2 };
  // u 這一刻的樣子（out 的欄位見 odin-town-path.mjs pose；seat：站在哪個位子，走路時 -1；since：站了多久；left：還要站多久）
  function where(a, u, out) {
    if (!a.trips) scan(a);
    const t = local(a, u), k = trip(a, t), g = a.trips[k], w = g && line(a, g), next = a.trips[k + 1];
    if (w && t < w.t1) { out.seat = -1; out.since = out.left = 0; return pose(w, t, out); }
    const s = g ? g.to : a.home, end = next ? next.t : T + (a.trips[0]?.t ?? T);
    out.seat = s; out.since = g ? t - w.t1 : t + T; out.left = end - t;
    if (gate(s)) return pose(hidden, t, out);
    const d = facing(s), going = next && line(a, next).p.turns[1];
    stand.t0 = 0; stand.x = seats[s][0]; stand.y = seats[s][1]; stand.d = d; stand.was = g ? w.p.turns.at(-1) : d; stand.t0 = g ? w.t1 : -T; stand.looks = next && out.left < PLAN.turn ? [next.t - PLAN.turn, going] : [];
    return pose(stand, t, out);
  }
  // 離 (x, y) 最近也有幾格（粗算，不解開路線）、這個答案撐到多久以後。near：整圈都比這遠的，連每一趟都不留
  function distance(a, u, x, y, near = Infinity) {
    const [p, q, v, w] = a.box, d = Math.max(p - x, x - v, q - y, y - w, 0); if (d > near) { a.trips = null; return [d, Infinity]; }
    if (!a.trips) scan(a);
    const t = local(a, u), k = trip(a, t), g = a.trips[k], [sx, sy] = seats[a.home], next = a.trips[k + 1];
    return [g ? Math.max(g.x0 - x, x - g.x1, g.y0 - y, y - g.y1, 0) : Math.max(Math.abs(sx - x), Math.abs(sy - y)), next ? next.t - t : T - t];
  }

  // ---- 說話：一個地點每 slot 毫秒輪一次；同一刻、同一群人，每支手機骰出同一句。members：[誰（agents 第幾個，或 STILL＋第幾個站著的人）, x, y, 哪一位（cast 第幾列，站著的 -1）, 還要站多久, 站了多久]
  // 回傳 [{ wait, who, emo?, act?, look: [x, y] }]
  function chat(n, ms, members, rain, show) {
    const slot = Math.floor((ms + n * 977) / PLAN.slot), h = gameHour(ms), day = gameDay(ms), L = [], r = (what, m) => hash32(what, n, slot) % m, node = nodes[n];
    if (!members.length) return L;
    const a = members[r('a', members.length)], b = members.length > 1 ? members[(members.indexOf(a) + 1 + r('b', members.length - 1)) % members.length] : null;
    const say = (wait, m, emo, to) => L.push({ wait, who: m[0], emo, look: to && [to[1], to[2]] });
    if (show) { for (const m of members) if (hash32('gaze', m[0], slot) % 3 === 0) L.push({ wait: hash32('late', m[0], slot) % 3000, who: m[0], emo: [23, 2, 3, 0][hash32('oh', m[0], slot) % 4], look: [m[1], m[2] + 9] }); return L; } // 放煙火：大家抬頭
    for (const e of data.eggs) { // 當天抽中、時段內、在場的人對了，就輪到這幾句（資料一列一個）
      const on = e.week ? hash32('egg', e.id, day) % 7 < e.week : hash32('egg', e.id, day) % 100 < e.daily;
      if (!on || h < e.hours[0] || h >= e.hours[1] || (e.rain && !rain) || (e.at !== undefined && e.at !== n) || r(`egg${e.id}`, 100) >= (e.odds ?? 40)) continue;
      const m = members.find(v => e.who.includes(v[3]) && (!e.leaving || (v[4] < 2 * PLAN.slot && v[4] > 2500))), q = m && members.find(v => v !== m && (e.with === undefined || v[3] === e.with));
      if (!m || (!q && (e.pair || e.with !== undefined || e.chorus !== undefined))) continue;
      if (e.duel) { const x = r('x', 3), y = (x + 1 + r('y', 2)) % 3, won = (x - y + 3) % 3 === 1; say(0, m, 10 + x, q); say(150, q, 10 + y, m); say(2600, won ? m : q, 29, won ? q : m); say(3000, won ? q : m, 4, won ? m : q); return L; }
      for (const [wait, emo, other] of e.say ?? []) say(wait, other ? q : m, emo, other ? m : q);
      if (e.chorus !== undefined) members.filter(v => v !== m).forEach((v, k) => say(700 + k * 900, v, e.chorus, m));
      return L;
    }
    if (b && r('talk', 100) < 72) {
      const topic = a[4] < 2 * PLAN.slot ? 'bye' : a[5] < PLAN.slot + PLAN.settle ? 'hello' : CHAT[r('topic', CHAT.length)], [emo, replies] = TALKS[topic]; // 剛到先打招呼、快走了先道別
      say(r('w', 700), a, emo, b); say(PLAN.reply + r('w', 700), b, replies[r('re', replies.length)], a);
    } else if (!b && r('alone', 100) < 25) say(0, a, ALONE[r('mind', ALONE.length)]);
    else if (r('act', 100) < 45 && a[4] > PLAN.slot) L.push({ wait: 0, who: a[0], act: true });
    if (!b && node.d !== undefined && r('turn', 100) < 40) { const [dx, dy] = STEP[(node.d + [2, 6, 4][r('way', 3)]) % 8]; L.push({ wait: 800, who: a[0], look: [a[1] + dx * 3, a[2] + dy * 3] }); } // 一個人看東西：偶爾轉頭看看別處
    return L;
  }
  return { data, T, now, agents, seats, nodes, where, distance, chat, rains: ms => rains(data.map, segmentAt(ms)), time: ms => scriptTime(data.map, T, ms), line, gate, slot: (n, ms) => Math.floor((ms + n * 977) / PLAN.slot), slotAt: (n, slot) => slot * PLAN.slot - n * 977 };
}
