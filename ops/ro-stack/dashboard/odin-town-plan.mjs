// G8L-211 會生活的城鎮：讀劇本——誰、現在走到哪、說什麼。只有算式，不碰畫面、不連伺服器。
// 使用者 12/26：每一趟都要有目的（找人聊、辦事、看東西、進屋、出城），不要在玩家附近折返；人少的片刻是正常的。站在一起的玩家看到同一位走同一條路。
// 做法：整座城的走動離線排好（scripts/gen-town-life.mjs：先排一天要做的事再找路，不穿人、不穿牆、三分鐘內走過的路不再走），存成一圈 T 毫秒（遊戲一天）、頭尾相接的劇本，會下雨的城有晴雨兩份；手機照伺服器時刻直接查「現在走到哪」。
//   不必從頭算、不必找路、伺服器 0 封包；中途進來、切回前景、傳送進來都直接接在同一刻。
// 加一座城＝加一份資料檔（public/ro/data/town-life/<地圖>.json），這裡不寫任何一座城的東西。
// 原廠對照：rAthena 的 NPC 走路由伺服器一格一格算、一步一步送（unit.cpp unit_walktoxy → clif_move），沒人看也照算、照送。
import { GAME_EPOCH, WEATHER, boundary, gameDay, gameHour, hash32, segmentAt, weatherOfSegment } from './odin-gfx-sky.mjs';
import { STEP, far, heading, lasts, pose, trace } from './odin-town-path.mjs';

export const PLAN = Object.freeze({
  tick: 250, // 劇本裡的時間一格幾毫秒
  turn: 300, // 起步前先轉身
  wet: 0.85, ready: 10000, // 下雨走快一點；出門前幾毫秒換好行程
  slot: 4000, settle: 1000, reply: 1600, // 聊天多久輪一次、到了多久才算站定、多久後回話
});
// 先說 → 可能的回答（編號：Legacy DB/Emotions.js）：問事、打招呼、出糗、看到怪事、談錢、道別
const TALKS = Object.freeze({ ask: [1, [0, 5, 9]], hello: [2, [18, 33]], oops: [4, [29, 41]], look: [0, [22, 23]], money: [8, [25, 33]], bye: [15, [18, 40]] });
const CHAT = ['ask', 'hello', 'oops', 'look', 'money', 'hello', 'bye'], ALONE = [2, 9, 5, 18, 2]; // 聚在一起聊什麼、一個人冒什麼
export const STILL = 100000; // STILL＋第幾個：站著不動的人（資料 still）

// 劇本走到第幾毫秒（0～T）。一圈＝遊戲一天，直接照伺服器時刻查，每支手機任何時候算都一樣
export const scriptTime = (T, ms) => ((ms - GAME_EPOCH) % T + T) % T;
const rains = (map, k) => WEATHER[weatherOfSegment(map, k)].rain > 0.3;

// 資料 → 這座城。seats：[x, y, 哪個地點]；nodes：{ k: door 門／gate 城門／friend 站著的人旁／shop 辦事／sight 看東西／meet 約見面／home 老位子, f 大家圍著哪一點, d 沒有圍著東西時看哪, in 走進門的方向, m 站著不動的成員 }
// agents：一位一圈的劇本。每一位（cast 的一列）只有一個
export function createTown(data) {
  const { nodes, seats, cast, T } = data, MINUTE = 60000;
  const gate = s => { const n = nodes[seats[s][2]]; return n.in ? [seats[s][0] + n.in[0], seats[s][1] + n.in[1]] : null; };
  const facing = s => { const [x, y, n] = seats[s], { f, d } = nodes[n]; return f && far(x, y, ...f) > 0.3 ? heading(f[0] - x, f[1] - y) : d ?? 0; };
  // 一位：誰、起點、錯開多少、幾趟、佔幾個位元組、一圈走到的範圍（離起點往左下右上各幾格）；每一趟：幾時走、到哪、一段段直線（方向 3 位元＋格數 5 位元）、走法（格數 0＝結束）
  const scan = a => { // 把每一趟攤開。平常只記範圍，走近了才攤開，離開就丟：全城一千多位，手機只留附近的
    const trips = [], { b } = a; let o = a.from, from = a.home;
    for (let k = 0; k < a.n; k++) {
      const t = (b[o] | b[o + 1] << 8) * PLAN.tick, to = b[o + 2] | b[o + 3] << 8, at = o += 4; let [x, y] = seats[from], x0 = x, x1 = x, y0 = y, y1 = y;
      for (; b[o] & 31; o++) { const [dx, dy] = STEP[b[o] >> 5], c = b[o] & 31; x += dx * c; y += dy * c; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      trips.push({ t, from, to, at, x0, y0, x1, y1, line: null }); o++; from = to;
    }
    a.trips = trips; a.k = 0;
  };
  const wide = v => (v === 255 ? Infinity : v); // 255 格以上＝走遍全城，不先篩
  const read = (text, wet) => { const b = Uint8Array.from(atob(text), c => c.charCodeAt(0)), agents = []; for (let o = 0; o < b.length; o += 12 + (b[o + 6] | b[o + 7] << 8)) { const home = b[o + 1] | b[o + 2] << 8, [x, y] = seats[home]; agents.push({ i: agents.length, b, wet, p: b[o], home, phase: (b[o + 3] | b[o + 4] << 8) * PLAN.tick, n: b[o + 5], from: o + 12, box: [x - wide(b[o + 8]), y - wide(b[o + 9]), x + wide(b[o + 10]), y + wide(b[o + 11])], trips: null, k: 0, rank: hash32('rank', cast[b[o]].g ?? agents.length) % 100 }); } return agents; }; // rank：人多時先少放誰，一群朋友一起少
  const agents = read(data.script, false), rainy = data.wet ? read(data.wet, true) : null;
  function line(a, g) { // 這一趟真的走的線與時間；用到才算，走完就丟
    if (g.line) return g.line;
    const { b } = a, c = cast[a.p], ms = a.wet ? Math.round(c.ms * PLAN.wet) : c.ms, out = gate(g.from), into = gate(g.to); let [x, y] = seats[g.from], o = g.at; const P = out ? [...out, x, y] : [x, y];
    for (; b[o] & 31; o++) { x += STEP[b[o] >> 5][0] * (b[o] & 31); y += STEP[b[o] >> 5][1] * (b[o] & 31); P.push(x, y); }
    if (into) P.push(...into);
    const p = trace(P, b[o] >> 5), steps = p.len * c.gait / c.beat, whole = Math.max(1, Math.round(steps));
    return g.line = { k: 1, t0: g.t, t1: g.t + lasts(p.len, ms), p, a: 0, b: p.len, ms, fit: whole / steps * (c.pace ?? 1), hop: c.hop ? p.len / whole : 0, out: Boolean(out), in: Boolean(into) };
  }
  // 換行程只在看不到人的時候：原本那一份一進屋就收，新的那一份也等他在屋裡才接（出門一次不超過 HABIT.gap，所以一段天氣內一定換完），所以沒有人在路上換。什麼時候換只由伺服器時刻算出來，任何一支手機、不管何時打開，答案都一樣
  const indoors = (a, ms) => { // ms 起第一個在屋裡、而且還會待 ready 毫秒以上的時刻（留時間先解走路圖）
    if (!a.trips) scan(a); const L = a.trips, u = local(a, scriptTime(T, ms));
    for (const day of [0, T]) for (let k = -1; k < L.length; k++) { // 第 k 趟到了以後待在哪（-1＝一天的起點）
      const g = L[k], end = (L[k + 1]?.t ?? T + (L[0]?.t ?? 0)) + day; if (!gate(g ? g.to : a.home) || end - PLAN.ready < u) continue;
      const from = g ? g.line?.t1 ?? line(a, g).t1 : 0; if (g && k !== a.k) g.line = null; const t = Math.max(u, from + day); if (end - PLAN.ready >= t) return ms + t - u;
    }
    return Infinity;
  };
  const turns = new Map(); // 誰 → 這一段天氣 [從, 到, 幾時收起舊的, 幾時接上新的, 舊的, 新的]
  function weather(a, ms) {
    if (!rainy) return a; let v = turns.get(a);
    if (!v || ms < v[0] || ms >= v[1]) {
      const k = segmentAt(ms), wet = rains(data.map, k), from = boundary(k), was = rains(data.map, k - 1), next = wet ? rainy[a.i] : a, old = was ? rainy[a.i] : a, end = was === wet ? from : indoors(old, from);
      turns.set(a, v = [from, boundary(k + 1), end, was === wet ? from : indoors(next, end), old, next]);
    }
    return ms < v[2] ? v[4] : ms < v[3] ? null : v[5];
  }
  // 出門旅行的人（data.travel，總表 scripts/town-life/travel.json）：這幾段時間住在這座城。時間到了再過 late，他剛好在路口外面（產生器排的），從那一刻起不在；回來也一樣
  const trips = new Map((data.travel?.who ?? []).map(r => [r.p, r]));
  function now(a, ms) { // 這一刻該照哪一份走；不在這座城、正在屋裡換行程回 null
    const r = trips.get(a.p); if (r) { const m = (ms - GAME_EPOCH - r.late) / MINUTE, C = r.cycle; if (!r.stays.some(([from, to]) => ((m - from) % C + C) % C < ((to - from) % C + C) % C)) return null; }
    return weather(a, ms);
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
  return { data, T, now, agents, rainy, seats, nodes, where, distance, chat, rains: ms => rains(data.map, segmentAt(ms)), time: ms => scriptTime(T, ms), line, gate, slot: (n, ms) => Math.floor((ms + n * 977) / PLAN.slot), slotAt: (n, slot) => slot * PLAN.slot - n * 977 };
}
// 編號 id 的居民現在在哪一格（手札的蝴蝶翅膀，伺服器用）。看得到就是那一格；在屋裡就給他平常會停的地方裡最靠中間的一處；home：這一刻住在這座城，不在＝null
export function whereIs(town, id, ms, home = true) {
  const p = town.data.cast.findIndex(c => c.id === id), a = p < 0 ? null : town.agents.find(v => v.p === p); if (!a) return null;
  const now = town.now(a, ms), out = now && town.where(now, town.time(ms), {}); if (out?.on) return { x: Math.round(out.x), y: Math.round(out.y) }; if (!home) return null;
  if (!a.trips) town.where(a, town.time(ms), {});
  const L = [a.home, ...a.trips.map(g => g.to)].filter(s => !town.gate(s)).map(s => town.seats[s]); if (!L.length) return null;
  const mid = k => L.reduce((n, s) => n + s[k], 0) / L.length, x = mid(0), y = mid(1), [best] = L.toSorted((s, t) => far(s[0], s[1], x, y) - far(t[0], t[1], x, y)); return { x: Math.round(best[0]), y: Math.round(best[1]) };
}
