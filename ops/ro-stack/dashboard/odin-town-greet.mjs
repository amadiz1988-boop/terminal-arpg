// G8L-211 城裡的 NPC 主動來打招呼（使用者 12/25）：會生活的那 15 位偶爾離開行程，跑到玩家面前 2 格說一句話；玩家可以回一個表情（odin-greet-bar.mjs），他照個性回應後走回行程。
// 只在這支手機演：別人看到的他照原行程走，所以不送任何伺服器訊息（玩家自己的表情走原本的表情功能）。回行程＝走到「劇本下一次讓他站著的位子」，劇本走到了才接手，不會瞬移。
// 沒輪到的時候每格只比一次時間。台詞與反應：odin-greet-lines.mjs。整支由 odin-greet-bar.mjs 在可以探索時才載入。
import { firstOf } from './odin-first-words.mjs';
import { STEP, heading } from './odin-town-path.mjs';

const EASY = { refused() {}, ignored() {}, may: () => true, calm: () => true, cling: () => null, cool() {}, mood: () => 0, thaw() {} }; // 沒給 polite：不記冷卻、沒有人纏

export const GREET = Object.freeze({
  first: [30000, 50000], every: [120000, 240000], // 進城多久第一次、之後多久一次
  slower: 2, quit: 2, // （另有「10 分鐘內誰都不來」：odin-manners.mjs） 沒理一次，間隔變幾倍；連續幾次沒理，這次進城不再來
  retry: 3000, again: 15000, reach: 13, from: 7, stop: 2, // 沒有合適的人幾毫秒後再看；跑來卻沒走到（玩家換地方、開頁面）多久後換一位；從幾格內找人、最好離幾格（看得到他跑過來）；停在玩家前幾格
  still: 1500, far: 3, // 玩家這段時間內走不到幾格＝站著或慢走
  run: 230, walk: 330, flee: 170, // 每格幾毫秒：跑來、走回去、逃走
  wait: 13000, answer: 600, act: 2600, bye: 2000, part: 1200, // part：按了叉叉，說一句短的站多久。 等玩家多久、按了之後多久回應、演多久、沒理他時站多久
  leash: 10, tale: 8, chase: 2, // tale：劇情說到一半，走開幾格就收； 玩家走開幾格就算沒理；跑來的路上玩家換地方，最多重找幾次路
  warm: 6, // 每格畫面先備幾個時刻
  aside: 8000, // 走不回去時，挪到這麼久都沒人經過的地方
  room: 14000, slack: 1, // 停下來的那一格，之後這麼久都不能有人走過；玩家旁邊擠：再退一格也可以（再遠就超過 leash）
  soon: 45000, enter: 24, tries: 6, // 演完多久內能走回行程的才走回去，不然走出鏡頭外再收掉；從鏡頭外走進來最多幾格、一次試幾個進場的地方
  cling: [26000, 35000], pace: 1, lost: 14, // 愛纏人的：前後纏多久、站在畫面正中左右幾格內（直拿手機再過去，頭上的話會被切掉）、玩家走到幾格外就放棄
  near: 4, load: 1500, going: 3, hint: [6000, 6000], // 玩家點了他（使用者 12/26）：幾格內就地聊，再遠他走過來；台詞最多等多久；同時最多幾位正在走回去；進城站定多久後提示、亮多久
  voice: [14, 12, 500, 10, 5000], // 第一句的聲音先載：幾格內算看得到、最多幾位排最前面、多久看一次；整座城的名單：主角走了幾格、過了多久就重排
  look: 60000, hop: 380, // 回行程最多往後看多久；跳一下多久
});
export const FACES = Object.freeze([3, 18, 2, 0, 36]); // 愛心、開心、打招呼、驚訝、生氣：RO 原本的表情編號（emotion-contract.mjs）

const TALK = new Set(['hail', 'come', 'wait', 'think', 'act', 'bye', 'cling']); // 正在找玩家：跑來到演完，走回去不算
const len = (dx, dy) => Math.sqrt(dx * dx + dy * dy);
// 找路（A*）：一步一格，八方向，不切牆角；free(x, y, 第幾毫秒) 要沒有人；left(x, y)：到終點至少還要幾格，0＝在終點，stop(x, y, 第幾毫秒) 再確認能不能停在那裡。回 [[x, y, 到達的毫秒], …]，找不到回 null
export function findWay(from, left, { walkable, free = () => true, stop = () => true, ms, most = 24 }) {
  const start = [Math.round(from[0]), Math.round(from[1])], open = [], best = new Map(), put = (x, y, t, n, was) => { // open：由慢到快排好，最後一個最有希望
    const key = x * 4096 + y; if (t >= (best.get(key) ?? Infinity)) return; best.set(key, t); const c = { x, y, t, n, was, f: t + left(x, y) * ms }; let a = 0, b = open.length; while (a < b) { const m = (a + b) >> 1; if (open[m].f > c.f) a = m + 1; else b = m; } open.splice(a, 0, c);
  };
  put(...start, len(start[0] - from[0], start[1] - from[1]) * ms, 0, null);
  for (let c, tries = 0; (c = open.pop()) && tries < 600; tries++) {
    if (c.t > best.get(c.x * 4096 + c.y)) continue;
    if (left(c.x, c.y) <= 0 && stop(c.x, c.y, c.t)) { const out = []; for (let p = c; p; p = p.was) out.push([p.x, p.y, p.t]); out.push([from[0], from[1], 0]); return out.reverse().filter((p, k, L) => k === 0 || p[2] > L[k - 1][2]); }
    if (c.n >= most) continue;
    for (const [i, j] of STEP) {
      const x = c.x + i, y = c.y + j, t = c.t + len(i, j) * ms; if (t >= (best.get(x * 4096 + y) ?? Infinity) || !walkable(x, y) || (i && j && !(walkable(x, c.y) && walkable(c.x, y))) || !free(x, y, t) || !free(c.x + i / 2, c.y + j / 2, (c.t + t) / 2)) continue;
      put(x, y, t, c.n + 1, c);
    }
  }
  return null;
}
// 路上第 t 毫秒在哪：{ x, y, d 面向, s 走了幾格, go 還在走 }
export function onWay(way, t, out = {}) {
  let s = 0; out.go = false;
  for (let k = 1; k < way.length; k++) {
    const [ax, ay, at] = way[k - 1], [bx, by, bt] = way[k], n = len(bx - ax, by - ay); out.d = heading(bx - ax, by - ay);
    if (t < bt) { const f = Math.max(0, (t - at) / (bt - at)); out.x = ax + (bx - ax) * f; out.y = ay + (by - ay) * f; out.s = s + n * f; out.go = true; return out; }
    s += n; out.x = bx; out.y = by; out.s = s;
  }
  if (way.length < 2) { out.x = way[0][0]; out.y = way[0][1]; out.s = 0; }
  return out;
}

// lines：編號 → { hi, bye, re }；allowed()：現在可不可以來（眼睛開著、沒開頁面、不在斷界或過場、手機不吃力）；bar：{ prepare(), open(), close() } 頁面的五個表情；walkable(x, y)
// 其餘由 odin-town-life.mjs 給：people(半徑) → 附近可以來的人 [{ q, x, y }]；busy(ms 後) → 那時候每個人站哪 [[x, y, q（真人、站著的沒有）], …]；next(q, 從幾毫秒後) → 他下一次站著的 { x, y, d, t }；edge() → 鏡頭外一點、走得到玩家的格子 [[x, y], …]；call(可不可以) → 請一位沒在畫面上的（圖還沒解好回 null）；bring(q, x, y) 放到鏡頭外那一格；off(q) 走出鏡頭後收掉；
// toward(q) → 他接下來要去的地方 [x, y] 或 null：走出鏡頭時往那邊走；turn()：鏡頭朝哪（0～7）；polite：冷卻與纏人（odin-manners.mjs）；bar.shoo(開關)：只留一顆叉叉
// at(x, y, 畫布框) → 點到哪一位 { q, x, y }；mind(q) → 照行程他現在在忙什麼 { why: free 閒著／door 進屋／gate 出城／shop 辦事／friend 找人／meet 赴約／chat 正在聊, who, name }；pause(q)：停一下、看玩家，再照原路趕上行程；foot(q, 框) → 他腳下在畫面哪裡；words(編號) → 被搭話時的台詞（Promise）；nameOf(編號)
// nearby(半徑) → 看得到、點得到的人 [{ q, d }]；early() → 可以先載聲音（換圖的布幕還沒拉開就開始）；folk(主角) → 這座城每個人 [{ id, d }]；loading()：場景的圖還在下載；voice：{ can() 聽得到聲音, near(看得到的 [[編號, 話], …], 其他人) 先載, after(編號, 接下來的話, 他在做什麼), leave() 換圖了, planned 先挑好還沒說的那一句, opener(編號) 劇情的開場句 { audioUrl }，沒有劇情回 null }（logo 階段就開始記：odin-first-words.mjs），沒給就不先載；npcOf(編號) → 跟伺服器說的編號
// hero() → [x, y]；emo(q, 編號)、say(q, 話)、show(q)；speak(編號, 話)：這句有錄音就出聲，null＝停
export function createGreeter({ look = () => null, lines, today = () => null, allowed, bar, walkable, people, busy, next, back = () => true, edge = () => [], call = () => null, bring = () => false, off = () => {}, toward = () => null, turn = () => 0, polite = EASY, at = () => null, here = hit => hit, mind = () => ({ why: 'free' }), pause = () => {}, foot = () => null, words = async () => null, knows = () => false, hushed = () => null, tale = () => null, arrived = () => {}, doing = () => null, nameOf = () => null, hero, emo, say: bubble, speak = () => {}, voice = null, nearby = () => [], peopled = () => false, marked = () => false, folk = () => [], early = allowed, loading = () => false, npcOf = id => id, show, now = () => performance.now(), roll = Math.random, rules = GREET }) {
  const say = (q, text, x = visit?.x, y = visit?.y, tapped = false) => { bubble(q, text); const me = hero(); if (tapped || visit?.asked || (me && cells(x, y, me) <= rules.leash)) speak(idOf(q), text, tapped); }; // 自己跑來的，太遠只出字；玩家點的多遠都出聲（使用者 12/30）
  const scene = q => { const v = doing(q); return v ? { live: v } : null; }; // 他現在在做什麼（看風景、搭船）：代號，開口時交給伺服器（npc-chat.mjs liveOf）
  const between = ([a, b]) => a + roll() * (b - a), pick = list => list[Math.min(list.length - 1, Math.floor(roll() * list.length))];
  let due = Infinity, ignored = 0, visit = null, last = null, spot = null, spotAt = 0, asked = 0, answered = 0, spoke = -Infinity, going = [], tip = null; const waited = new Set(), used = new Map(), planned = voice?.planned ?? new Map(), told = new Map(); let sight = 0, rest = [], stale = true, restAt = [NaN, NaN], restBy = 0; // rest：這座城其他人的第一句；stale：要重排；told：編號 → 被搭話時的台詞； // used：人＋表情 → 上次用第幾種反應
  const facing = () => visit !== null && TALK.has(visit.name);
  const later = () => { due = ignored >= rules.quit ? Infinity : now() + between(rules.every) * rules.slower ** ignored; };
  const soon = () => { due = now() + rules.again; }; // 沒走到玩家面前：不算來過
  // 別人接下來各站哪：要查很多次，所以查過的留著，warm 每格只先備幾個時刻，到要走時已經齊了（12 秒內每 250 毫秒一格，再後面 500）
  let memo = new Map(); const slot = t => { const step = t < 12000 ? 250 : 500; return Math.round((now() + t) / step) * step; };
  const others = k => { let L = memo.get(k); if (!L) memo.set(k, L = busy(k - now())); return L; };
  const warm = long => { let n = 0; for (let t = 0; t <= long; t += t < 12000 ? 250 : 500) { const k = slot(t); if (memo.has(k)) continue; if (n++ === rules.warm) return false; others(k); } return true; };
  const free = (x, y, t) => others(slot(t)).every(p => p[2] === visit?.q || Math.abs(p[0] - x) >= 0.8 || Math.abs(p[1] - y) >= 0.8);
  const quiet = (x, y, t, long) => { for (let k = 0; k <= long; k += 500) if (!free(x, y, t + k)) return false; return true; };
  const cells = (x, y, p) => Math.max(Math.abs(x - p[0]), Math.abs(y - p[1]));
  const walk = (from, left, ms, most, stop, clear = 2) => { const me = hero(); return findWay(from, left, { walkable, ms, most, stop, free: (x, y, t) => cells(x, y, me) >= clear - 0.25 && free(x, y, t) }); };
  const beside = () => { // 從玩家腳下幾步內走得到的格子：不隔著牆打招呼
    const open = [[...hero().map(Math.round), 0]], seen = new Set([open[0][0] * 4096 + open[0][1]]);
    for (const [x, y, n] of open) if (n < rules.stop + rules.slack + 2) for (const [i, j] of STEP) { const X = x + i, Y = y + j, k = X * 4096 + Y; if (seen.has(k) || !walkable(X, Y) || (i && j && !(walkable(X, y) && walkable(x, Y)))) continue; seen.add(k); open.push([X, Y, n + 1]); }
    return seen;
  };
  const lean = (x, y, p) => { const d = turn() % 4; return d === 0 ? Math.abs(x - p[0]) : d === 2 ? Math.abs(y - p[1]) : 0; }; // 離畫面正中左右幾格；斜的角度不管
  const toHero = (from, slack = 0, most = rules.reach + 6, mid = false) => { const me = hero(), near = beside(); return walk(from, (x, y) => { const d = cells(x, y, me) - rules.stop; return d < 0 ? -d : Math.max(0, d - slack, mid ? Math.ceil(lean(x, y, me) - rules.pace) : 0); }, rules.run, most, (x, y, t) => near.has(x * 4096 + y) && quiet(x, y, t, rules.room)); };
  const enter = (name, more = {}) => { Object.assign(visit, { name, at: now(), way: null, ...more }); };

  // 找路最花時間（別人接下來十幾秒站哪都要查）：一格畫面只試一條
  const idOf = q => q.p.who ?? q.p.c.id, lineOf = typeof lines === 'function' ? lines : id => lines[id]; // who：各城的本地人同款外觀站好幾位，用「城:外觀:位置」認人
  let list = null, outs = null; // outs：鏡頭外的格子，這一輪要用到才找
  const ways = () => (outs ??= edge());
  function start() { // 找一位：走得到、不是上次那位
    const fits = q => !q.guest && !tale(idOf(q)) && Boolean(lineOf(idOf(q))) && idOf(q) !== last && polite.may(idOf(q));
    if (!list) { asked++; memo.clear(); outs = null; const near = people(rules.reach).filter(p => fits(p.q)).toSorted((a, b) => Math.abs(a.d - rules.from) - Math.abs(b.d - rules.from)); list = [...near, ...near.map(p => ({ ...p, slack: rules.slack })), null]; }
    if (!warm(rules.room + 5000)) return;
    const p = list.shift(); if (p === undefined) { list = null; due = now() + rules.retry; return; }
    if (p === null) { // 附近的都不行（人擠、剛好沒人）：請一位從鏡頭外走進來
      const from = ways(), q = from.length ? call(fits, roll) : null; if (q) for (let n = 0, k = Math.floor(roll() * from.length); n < Math.min(rules.tries, from.length); n++) { const [x, y] = from[(k + Math.floor(n * from.length / rules.tries)) % from.length]; list.push({ q, x, y, slack: rules.slack, far: true }); }
      return;
    }
    const seat = p.far ? null : next(p.q, rules.wait + 6000), out = !seat || seat.t > rules.soon || cells(seat.x, seat.y, hero()) > 20; if (out && !ways().length) return; // 演完沒辦法不久就走回行程：走出鏡頭；兩樣都不行就不來，免得事後呆站
    visit = { q: p.q }; const way = quiet(p.x, p.y, 0, 750) && quiet(Math.round(p.x), Math.round(p.y), 0, 750) ? toHero([p.x, p.y], p.slack, p.far ? rules.enter : undefined) : null; visit = null; // 起步時旁邊剛好有人經過：先不來
    if (!way || way.length < 3) return;
    if (p.far && !bring(p.q, p.x, p.y)) return;
    list = null; visit = { q: p.q, line: lineOf(idOf(p.q)), goal: hero().slice(), chase: 0, out }; last = idOf(p.q); p.q.guest = visit; const news = today(last); visit.hi = (visit.fresh = news && (news.scene || roll() < 0.7) ? news : null)?.hi ?? pick(visit.line.hi); sound(last, visit.hi); enter('come', { way });
  }
  function home(ms = rules.walk) { if (visit.q.stand) { visit.q.guest = null; visit = null; return; } outs = null; enter('seek', { ms, after: 0, clear: 2, gate: 0 }); } // 走去他下一次站著的位子；走到了等劇本接手
  function seek() {
    if (visit.out) { exit(); return; }
    const { q, x, y, ms, clear } = visit, seat = visit.seat ?? (visit.after < rules.look ? next(q, visit.after) : null);
    if (!seat) { if (clear > 1) { visit.clear = 1; visit.after = 0; } else if (ways().length) visit.out = true; else enter('stay', { way: walk([x, y], () => 0, ms, 14, (i, j, t) => quiet(i, j, t, rules.aside), 1) }); return; } // 現在沒有位子走得到：挪到接下來沒人經過的地方，等一下再找
    if (!visit.seat) { visit.seat = seat; visit.seatAt = now(); } const late = visit.seatAt + seat.t - now(); if (!warm(late)) return;
    visit.after = Math.max(0, late) + 1000; visit.seat = null; const to = [Math.round(seat.x), Math.round(seat.y)]; if (cells(x, y, to) * ms > late) return; const way = walk([x, y], (i, j) => cells(i, j, to), ms, 40, (i, j, t) => t <= late && quiet(i, j, t, late - t), clear);
    if (way) { const [i, j, t] = way.at(-1); way.push([seat.x, seat.y, t + 1 + len(seat.x - i, seat.y - j) * ms]); enter('home', { way, d: seat.d, until: now() + late }); }
  }
  function exit() { // 走到鏡頭外的格子；一格畫面試一個，近的先。都走不到就等一下再找
    const { x, y, ms, gate } = visit, aim = toward(visit.q), cost = p => cells(x, y, p) + (aim ? cells(aim[0], aim[1], p) : 0), to = ways().toSorted((a, b) => cost(a) - cost(b)), at = to[Math.floor(gate * to.length / rules.tries)]; visit.gate++;
    if (!at || gate >= rules.tries) { enter('stay'); return; }
    const way = walk([x, y], (i, j) => cells(i, j, at), ms, 40, undefined, gate < 2 ? 2 : 1); if (way) enter('exit', { way });
  }
  // 玩家不理他了。why：x 按叉叉、no／mad 在聊天裡說不想聊／生氣、idle 聊到一半沒回、away 走開、mute 沒回招呼。low：玩家在難過
  function snub(why, low = false) {
    const id = idOf(visit.q), said = why === 'no' || why === 'mad' || why === 'idle', mine = visit.asked && why !== 'mad'; low = bar.close() === true || low; if (!visit.asked) ignored++; later(); // said：聊天窗裡已經說過道別
    if (!mine) { if (why === 'x' || why === 'no' || why === 'mad') polite.refused(id); else polite.ignored(); if (!low) polite.cool(id, why === 'mad' ? 3 : why === 'x' || why === 'no' ? 2 : 1); } // 玩家自己來找他、又不聊了：不算拒絕
    const lines = visit.asked || low || why === 'mad' || !allowed() ? null : polite.cling(id); if (lines) { bar.shoo?.(true); enter('cling', { lines, n: 0, next: now() + 1800, gap: between(rules.cling) / (lines.length - 1), shy: 0, tried: 0 }); return; }
    if (said || visit.tale) { home(); return; } emo(visit.q, 9); say(visit.q, visit.fresh?.bye ?? pick(visit.line.bye)); enter('bye', { stand: why === 'x' ? rules.part : rules.bye });
  }
  // 愛纏人的那幾位：跟一小段、說幾句、停下來裝沒事，最後一句自己找台階走。只用頭上的話，不佔畫面；再按一次叉叉、開選單、去掛機就馬上走
  function cling(v, t, me) {
    const far = len(me[0] - v.x, me[1] - v.y), near = cells(v.x, v.y, me) <= rules.stop && lean(v.x, v.y, me) <= rules.pace, end = v.n === v.lines.length - 1; if (!allowed()) { bar.close(); home(); return; }
    if (v.way && t - v.at >= v.way.at(-1)[2]) { [v.x, v.y] = v.way.at(-1); v.way = null; }
    if (t >= v.next + (v.n || near ? 0 : 2500) || far > rules.lost) { const text = v.lines[far > rules.lost ? v.lines.length - 1 : v.n]; emo(v.q, [1, 4, 28, 9][end ? 3 : v.n % 3]); say(v.q, text); if (end || far > rules.lost) { bar.close(); enter('bye'); return; } v.n++; v.next = t + v.gap; v.shy = v.n % 2 ? 0 : t + 2500; return; } // 第一句最多多等 2.5 秒，站進畫面再說；shy：隔一句，站著看別的地方
    if (v.way || near || t < v.next - v.gap + 1500 || t < v.tried + 1500 || (v.shy && t < v.shy + 2500)) return; if (memo.size > 300) memo.clear(); if (!warm(8000)) return;
    v.tried = t; const way = toHero([v.x, v.y], 0, undefined, true) ?? toHero([v.x, v.y], rules.slack); if (way?.length > 1 && (cells(v.x, v.y, me) > rules.stop + rules.slack || lean(way.at(-1)[0], way.at(-1)[1], me) < lean(v.x, v.y, me))) { v.way = way; v.at = t; }
  }
  function part(why, low) { // 聊天窗關了（odin-npc-chat.mjs done）
    if (visit?.name !== 'wait') return; if (why !== 'end' && why !== 'bye' && why !== 'lost') { snub(why, low); return; }
    polite.thaw(idOf(visit.q), 2); bar.close(); ignored = 0; later(); home();
  }
  function answer(k) { // 玩家按了第 k 個表情（頁面呼叫）
    if (visit?.name !== 'wait') return false;
    if (k < 3) polite.thaw(idOf(visit.q), 1); bar.close(); ignored = 0; answered++; later(); enter('think', { k }); return true;
  }
  function react() {
    const { q, line, k } = visit, key = `${idOf(q)}:${k}`, n = visit.re?.[k] ?? 0, [face, act, fixed] = line.re[k][n], text = (!used.has(key) && visit.fresh?.re?.[k]) || fixed; used.set(key, n);
    emo(q, face); say(q, text); enter('act', { act }); if (act === 'show' && !show(q)) visit.act = 'hop'; // 背對鏡頭沒有招牌動作的圖
    if (!visit.q.stand && (act === 'flee' || act === 'back')) {
      const me = hero(); // 逃 7 格；旁邊擠就逃近一點
      for (const far of act === 'flee' ? [7, 5, 4] : [3]) if ((visit.way = walk([visit.x, visit.y], (x, y) => Math.max(0, Math.ceil(far - 0.5 - len(x - me[0], y - me[1]))), act === 'flee' ? rules.flee : 220, act === 'flee' ? 14 : 3, (x, y, t) => quiet(x, y, t, rules.act)))) break;
    }
  }
  // 外面（聊天）要他多留一會兒：時間到就回去，不算沒理；玩家走開算；開著頁面也留著。有人要從他站的地方走過，先讓到旁邊
  function keep(v, t, me) {
    if (len(me[0] - v.x, me[1] - v.y) > (v.leash ?? rules.leash)) { snub('away'); return; } if (t >= v.held) { bar.close(); ignored = 0; later(); home(); return; }
    if (v.q.stand) return; if (v.way) { if (t - v.at >= v.way.at(-1)[2]) { [v.x, v.y] = v.way.at(-1); enter('wait'); } return; }
    if (t < (v.check ?? 0)) return; if (memo.size > 300) memo.clear(); if (!warm(8000)) return; v.check = t + 500; if (quiet(v.x, v.y, 0, 3000)) return;
    const way = walk([v.x, v.y], (x, y) => Math.max(0, cells(x, y, me) - 3), rules.walk, 6, (x, y, k) => quiet(x, y, k, 5000)); if (way) enter('wait', { way });
  }
  // ---- 玩家主動搭話（使用者 12/26）：點一下居民。他在忙什麼照他真正的行程：沒空就停一下、說一句、接著走；閒著就停下來聊
  const sound = (id, text) => { if (text && voice?.can()) void voice.after(npcOf(id), [text]); }; // 正走過來的這一位：到了就開口
  function after(v) { // 開口了：五個表情各回哪一種先決定好，和「要聊聊嗎」的第一句一起先載
    const id = idOf(v.q), re = v.line.re ?? []; v.re = re.map((_, k) => (used.has(`${id}:${k}`) ? 1 - used.get(`${id}:${k}`) : Math.floor(roll() * 2) % 2));
    if (voice?.can()) void voice.after(npcOf(id), re.map((two, k) => (!used.has(`${id}:${k}`) && v.fresh?.re?.[k]) || two[v.re[k]]?.[2]).filter(Boolean), { by: v.asked ? 'player' : undefined, ...(v.cold && { cold: v.cold }), ...scene(v.q) });
  }
  const plan = (list, key) => { if (!list?.length) return null; if (!list.includes(planned.get(key))) { planned.delete(key); planned.set(key, fresh(list, key)); } return planned.get(key); };
  const wordsOf = id => { if (!told.has(id)) { told.set(id, undefined); void words(id).then(w => { told.set(id, w ?? null); stale = true; }, () => told.delete(id)); } return told.get(id); }; // undefined＝還沒到
  const hiOf = id => { const w = visit && idOf(visit.q) === id ? undefined : wordsOf(id); return w === undefined ? null : plan(...firstOf(id, w, lineOf(id), polite.mood(id), waited.has(id))); }; // 眼前這一位不動他
  const opener = id => { const s = voice.opener?.(id); return s ? (s.audioUrl ? [[npcOf(id), `\n${s.audioUrl}`, s.audioUrl]] : []) : tale(id) ? [] : null; }; // 有劇情的人：點他說的是劇情的開場句，沒錄音就不用載
  function listen(t) { // 這座城每個人「被點到時會說的那一句」先挑好、請頁面先載聲音：點下去說的就是載好的那一句。看得到的排最前面
    if (!voice || t < sight) return; const [seen, most, every, far, old] = rules.voice, me = hero(); sight = t + every; if (!me || !early() || !voice.can()) return;
    if (stale || t > restBy || !(cells(...me, restAt) <= far)) { stale = false; restBy = t + old; restAt = [...me]; rest = folk(me).toSorted((a, b) => a.d - b.d).flatMap(({ id }) => { const story = opener(id); if (story) return story; const text = hiOf(id); return text ? [[npcOf(id), text]] : []; }); }
    const list = nearby(seen).toSorted((a, b) => a.d - b.d).slice(0, most).flatMap(({ q }) => { const id = idOf(q), story = opener(id); if (story) return story; const { why } = q.stand || visit?.q === q ? { why: 'free' } : mind(q), text = why === 'free' ? hiOf(id) : plan(wordsOf(id)?.[why], `${id}${why}`); return text && !text.includes('{誰}') ? [[npcOf(id), text]] : []; });
    if (list.length || rest.length) void voice.near(list, rest, { wait: loading() });
  }
  const fresh = (list, key) => { if (!list?.length) return null; const set = planned.get(key); stale = true; if (planned.delete(key) && list.includes(set)) return set; const n = list.length, was = used.get(key), k = was === undefined ? Math.floor(roll() * n) % n : (was + 1 + Math.floor(roll() * (n - 1 || 1)) % (n - 1 || 1)) % n; used.set(key, k); return list[k]; }; // 不連著說同一句
  function tap(x, y, box, aimed) { // 回 true＝點到人，這一下不走路。aimed：按下那一刻點到的（aim），null＝那時沒點到人；沒給就現在看
    if (visit?.held !== undefined && visit.name === 'wait') return false; const hit = !allowed() ? null : aimed === undefined ? at(x, y, box) : aimed && here(aimed); if (!hit) return false;
    const { q } = hit, id = idOf(q), t = now(); endTip(true);
    if (visit?.q === q && (visit.name === 'hail' || visit.name === 'come' || visit.name === 'wait' || visit.name === 'think')) return true;
    const mine = visit?.q === q ? visit : going.find(v => v.q === q); // 剛聊完、正在走回去的人：又叫住他
    const hush = q.stand ? hushed(id) : null; if (hush) { if (t < (q.told ?? 0)) return true; q.told = t + 3000; pause(q); emo(q, hush.emo); say(q, fresh(hush.hi, id), hit.x, hit.y, true); return true; } // 還不能聊的人、動物：看你一眼、冒表情、說一句
    const story = Boolean(tale(id)), { why, who, name } = mine || q.stand || story ? { why: 'free' } : mind(q), full = !story && !mine && Boolean(visit) && going.length >= rules.going; // full：好幾位還在走回去，這一位先就地回一句，不能沒反應
    if (why !== 'free' || full) { if (t < (q.told ?? 0)) return true; q.told = t + 3000; pause(q); emo(q, why === 'chat' ? 9 : 4); waited.add(id); void words(id).then(w => { const text = why === 'free' ? fresh(...firstOf(id, w, lineOf(id), polite.mood(id), false)) : fresh(w?.[why], `${id}${why}`); if (text && t + 3000 > now()) say(q, text.replaceAll('{誰}', () => name ?? nameOf(who) ?? '朋友'), hit.x, hit.y, true); }); return true; }
    if (visit && visit !== mine) { if (going.length >= rules.going && !story) return true; /* 劇情的人一定要開得了口：多一位走回去沒關係 */ if (facing()) { bar.close(); home(); } if (visit) going.push(visit); }
    going = going.filter(v => v !== mine); if (mine) bar.close(); list = null; memo.clear(); outs = null;
    visit = { q, x: hit.x, y: hit.y, turn: hit.d, asked: true, line: story ? {} : lineOf(id), late: waited.delete(id), cold: story ? 0 : polite.mood(id), tale: story }; enter('hail', { step: 0, words: undefined }); q.guest = visit; if (!story) emo(q, 0); /* 劇情的人頭上已經有記號，不再疊一個 */
    const v = visit; if (story) v.words = null; else void words(id).then(w => { v.words = w; }, () => { v.words = null; }); return true;
  }
  function hail(v, t, me) { // 停下來了：台詞到了、看好站哪裡，就開口（或走過來）
    if (!allowed()) { home(); return; } v.line ??= lineOf(idOf(v.q)); const slow = t - v.at > rules.load; if (!v.line) { if (slow) home(); return; } if (v.words === undefined && !slow) return; if (v.q.stand) { greet(v, me); return; } if (!v.tale && !v.said) { v.said = fresh(...firstOf(idOf(v.q), v.words, v.line, v.cold, v.late)); say(v.q, v.said, v.x, v.y, true); after(v); } if (!warm(rules.room + 5000)) return; // stand：站著不動的 NPC，不管遠近都在原地聊
    const d = cells(v.x, v.y, me), seat = next(v.q, rules.wait + 6000); v.out = !seat || seat.t > rules.soon || cells(seat.x, seat.y, me) > 20;
    if (v.step === 0 && d >= 1 && d <= rules.near && quiet(Math.round(v.x), Math.round(v.y), 0, rules.room)) { greet(v, me); return; }
    const way = v.step < 2 ? toHero([v.x, v.y], v.step * rules.slack) : null; if (way?.length > 1) { enter('come', { way, goal: me.slice(), chase: 0 }); } else if (++v.step > 2) greet(v, me); // 走不過來就在原地聊
  }
  function greet(v, me) { // 開口、開橫幅
    enter('wait', { leash: v.tale ? rules.tale : Math.max(rules.leash, len(me[0] - v.x, me[1] - v.y) + 3) }); const id = idOf(v.q); if (v.tale) { bar.tale(id, () => look(v.q)); return; } // 劇情：不先打招呼，直接開他的小窗
    if (v.asked) { const hi = v.said ?? fresh(...firstOf(id, v.words, v.line, v.cold, v.late)); emo(v.q, v.cold === 3 ? 6 : v.cold ? 9 : 2); if (!v.said) { say(v.q, hi, v.x, v.y, true); after(v); } /* 走過來的人點下去那一刻就說過了（使用者 12/30：點了就要馬上出聲） */ bar.open(id, hi, () => look(v.q), { by: 'player', ...(v.cold && { cold: v.cold }), ...scene(v.q) }); return; }
    const hi = v.hi; emo(v.q, 2); say(v.q, hi); after(v); bar.open(id, hi, () => look(v.q), scene(v.q));
  }
  // 第一次的提示：站著、附近有閒著的人，他腳下亮一圈幾秒。bar.hint 沒給或用過了就完全不做
  function endTip(done = false) { if (tip?.q || (tip && done)) bar.hint?.(null, done); if (tip?.q || done) tip = null; }
  function tease(t) {
    if (!tip.q) { tip.at = t + 1000; const me = hero(); if (visit || !me || !allowed()) return; const p = people(rules.near + 2).find(p => p.d >= 1 && mind(p.q).why === 'free' && !tale(idOf(p.q)) && lineOf(idOf(p.q))); if (p) tip = { q: p.q, at: t + rules.hint[1] }; return; }
    if (t > tip.at || visit || !allowed()) { endTip(); return; } bar.hint(box => foot(tip?.q, box));
  }

  // 每格一次。沒有人來的時候只比時間
  function frame() {
    if (going.length) { const main = visit, me = hero(), t = now(); if (me) for (const v of going) { visit = v; live(v, t, me); if (visit === null) going = going.filter(o => o !== v); } visit = main; }
    const t = now(); listen(t); if (tip && (tip.q || t >= tip.at)) tease(t); if (!visit && t < due) return;
    if (facing()) spoke = t;
    const me = hero(); if (!me) return;
    if (list) { start(); return; }
    if (!visit) {
      if (spot === null || len(me[0] - spot[0], me[1] - spot[1]) > rules.far) { spot = me.slice(); spotAt = t; bar.prepare?.(); }
      if (!allowed()) { spotAt = t; due = t + 500; return; } if (!polite.calm()) { spotAt = t; due = t + 5000; return; }
      if (t - spotAt < rules.still) { due = t + 250; return; }
      spot = null; start(); return;
    }
    live(visit, t, me);
  }
  function live(v, t, me) { // 這一位現在該做什麼
    const dt = t - v.at;
    if (v.name === 'hail') hail(v, t, me);
    else if (v.name === 'come') {
      if (!allowed()) { home(); soon(); return; }
      if (len(me[0] - v.goal[0], me[1] - v.goal[1]) > 1.5) { const way = v.chase < rules.chase ? toHero([v.x, v.y]) ?? toHero([v.x, v.y], rules.slack) : null; if (!way) { home(); soon(); return; } enter('come', { way, goal: me.slice(), chase: v.chase + 1 }); return; }
      if (dt >= v.way.at(-1)[2]) { [v.x, v.y] = v.way.at(-1); greet(v, me); }
    } else if (v.name === 'wait') { if (v.held !== undefined) keep(v, t, me); else if (dt > rules.wait || !allowed() || len(me[0] - v.x, me[1] - v.y) > (v.leash ?? rules.leash)) snub('mute'); }
    else if (v.name === 'think') { if (dt > rules.answer) react(); else warm(8000); }
    else if (v.name === 'act') { if (dt > rules.act) home(v.act === 'flee' ? rules.run : rules.walk); else warm(25000); }
    else if (v.name === 'cling') cling(v, t, me);
    else if (v.name === 'bye') { if (dt > (v.stand ?? rules.bye)) home(); else warm(25000); }
    else if (v.name === 'seek') seek();
    else if (v.name === 'stay') { if (dt > 1500 + (v.way?.at(-1)[2] ?? 0)) home(); }
    else if (v.name === 'exit') { if (dt >= v.way.at(-1)[2]) { const { q } = v; outs = null; if (ways().some(p => cells(v.x, v.y, p) < 1)) { q.guest = null; visit = null; off(q); } else home(v.ms); } } // 玩家走動過，這裡又在鏡頭內了：再找一次
    else if (v.name === 'home' && t >= v.until) { if (back(v.q, v.x, v.y)) { v.q.guest = null; visit = null; } else home(); } // 時鐘校正過、開始下雨：劇本不在那裡就再走一次
  }
  // 聊天時的小動作：站著跳兩下、嚇一跳；不離開原地
  function played(v, out) { const f = (now() - v.play.at) / rules.hop, n = v.play.act === 'hop' ? 2 : v.play.act === 'back' ? 1 : 0; if (f >= n) v.play = null; else if (!out.go) out.hop = Math.sin((f % 1) * Math.PI) * 0.4; return out; }
  // 他現在在哪：寫進 out（和劇本的 where 同一種欄位），hop 是離地多高
  function pose(v, out) {
    const t = now() - v.at, me = hero(); out.on = true; out.a = 1; out.hop = 0; out.go = false;
    if (v.way) { out.d = v.turn; onWay(v.way, t, out); v.x = out.x; v.y = out.y; if (v.act === 'back' && v.name === 'act') { out.go = false; out.d = heading(me[0] - v.x, me[1] - v.y); } if (v.name === 'home' && !out.go) out.d = v.d; v.turn = out.d; } else { out.x = v.x; out.y = v.y; out.d = v.turn = v.name === 'stay' || v.name === 'seek' ? v.turn : heading(me[0] - v.x, me[1] - v.y); }
    if (v.name === 'cling' && !v.way && v.shy && now() > v.shy && now() < v.shy + 2500) out.d = v.turn = (v.turn + 3) % 8;
    if (v.name === 'wait' && v.play) return played(v, out);
    if (v.name !== 'act') return out;
    const jump = (n, high) => { const f = t / rules.hop; return f < n ? Math.sin((f % 1) * Math.PI) * high : 0; };
    if (v.act === 'hop') out.hop = jump(2, 0.55); else if (v.act === 'wave') out.hop = jump(2, 0.16); else if (v.act === 'spin' && t < 800) out.d = (v.turn + Math.floor(t / 100)) % 8;
    if ((v.act === 'back' || v.act === 'flee') && !out.hop) out.hop = jump(1, 0.35); // 嚇一跳
    return out;
  }
  return { peopled, marked,
    frame, pose, answer, tap, knows, quiet: q => Boolean(q.stand && hushed(idOf(q))), aim: (x, y, box) => (allowed() ? at(x, y, box) : null),
    end() { if (!facing()) return; if (visit.name === 'wait') part('end'); else { bar.close(); home(); } }, // 玩家開了服務：好好結束，不算不理他
    on: (x, y, box) => visit !== null && at(x, y, box)?.q === visit.q, // 點的就是眼前這一位：不算點旁邊
    spoke: () => (facing() ? now() : spoke), // 上次找玩家是什麼時候（正在找＝現在）：路過的天翼角色照這個讓開（odin-hero-field.mjs）
    dismiss(x = false) { if (visit?.name === 'cling') { if (x) { polite.refused(idOf(visit.q)); bar.close(); emo(visit.q, 9); home(); } } else if (visit?.name === 'wait' && visit.held === undefined) snub(x ? 'x' : 'mute'); }, // 點旁邊；x：按了叉叉
    part,
    hold(ms) { if (visit?.name !== 'wait') return false; visit.held = now() + ms; return true; }, // 再留幾毫秒（從現在算，可以一直續）；0＝可以走了。結束時會呼叫 bar.close()
    act(face, act, text) { if (visit?.name !== 'wait' || visit.held === undefined) return false; if (face !== null) emo(visit.q, face); if (text) say(visit.q, text); visit.play = { at: now(), act }; return true; }, // 聊天中：冒表情、頭上說一句、動一下
    moved() { rest = []; stale = true; voice?.leave(); }, // 換了一張圖
    enter(map) { arrived(map); visit = list = null; going = []; waited.clear(); told.clear(); stale = true; sight = now() + 300; tip = bar.hint && bar.wantsHint?.() ? { at: now() + rules.hint[0] } : null; ignored = 0; spot = null; due = now() + between(rules.first); }, // 進城
    leave() { speak(null); endTip(); tip = null; for (const v of going) v.q.guest = null; going = []; if (visit) { visit.q.guest = null; bar.close(); } visit = list = null; due = Infinity; },
    coming: q => visit?.q === q && (visit.name === 'come' || visit.name === 'hail' || visit.name === 'cling'), // 還在跟玩家：走出畫面也不收
    drop(q) { if (going.some(v => v.q === q)) { going = going.filter(v => v.q !== q); q.guest = null; } else if (visit?.q === q) { const came = visit.name !== 'come'; bar.close(); speak(null); q.guest = null; visit = null; if (came) later(); else soon(); } }, // 他被收掉了（傳送、重連）
    forget() { last = null; }, // 測試用
    diagnostics: () => ({ name: visit?.name ?? null, who: visit ? idOf(visit.q) : null, going: going.length, due, ignored, asked, answered }),
  };
}
