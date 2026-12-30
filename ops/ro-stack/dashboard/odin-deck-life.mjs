// G8L-211 居民去看風景、搭船搭飛空艇：把時間表（odin-sight-plan.mjs）接到會生活的城鎮（odin-town-life.mjs）上。
// 不另做一套畫人的：一座城的劇本外面包一層，時間表裡的人照時間表、其他人照舊；點人、聊天、泡泡、表情、放圖收圖、人數上限全部沿用。甲板＝一座沒有居民的城，只有時間表裡的人。
// 大家看到的一樣：全部由班次編號算，伺服器 0 封包、沒有計時器。只有「第幾次遇到」「今天找過玩家幾次」是這支手機自己的。沒裝＝和以前完全一樣。
import { gameHour, hash32 } from './odin-gfx-sky.mjs';
import { STYLES, far, heading, pose, trace } from './odin-town-path.mjs';
import { createTown } from './odin-town-plan.mjs';
import { ACTS, MOOD_NAMES, SIGHT, boardAt, createArea, createCrowd, deckCrowd, draw, lurch, murmurs, offAt, shoreArea, walk } from './odin-sight-plan.mjs';

const FOREVER = 1e15; // 包過的城直接用伺服器時刻查（班次不照遊戲日循環），取餘數等於沒取
const PASS = 15000; // 穿過空港裡面多久
const EARLY = 150000, LATE = 160000; // 岸上：船到前多久開始有人來、開走後多久一定都走了
const ACTIVE = new Set(['board', 'cruise', 'calm']); // 甲板上可以找玩家說話的階段；其他時候大家顧自己
const LEG = Object.freeze({ 登船: 'board', 等候: 'wait', 剛起飛: 'depart', 剛開船: 'depart', 航行中: 'cruise', 亂流中: 'bump', 大浪中: 'bump', 亂流後: 'calm', 大浪後: 'calm', 快到站: 'near', 下船後: 'landed', 船來之前: 'before', 船到了: 'docked', 看完了: 'gone' }), DOES = Object.freeze({ 走: 'walk', 看: 'look', 望: 'gaze', 抓: 'hold-rail', 扶: 'hold-rail', 躲: 'hide', 換邊: 'cross', 聊: 'talk', 靠: 'lean', 跳: 'cheer', 排: 'queue', 送: 'wave-off', 退: 'step-back', 等: 'wait' });
const FACE = Object.freeze({ 開心: 18, 平靜: null, 驚訝: 0, 害羞: 4, 難過: 28, 生氣: 7 });

// data：public/ro/data/town-life/sight.json；book：台詞與個性（私有素材，沒有就只有動作）；ships：船班（odin-ship-*.mjs）；away(編號, 時刻)：正在外出（odin-town-travel.mjs）；walkable(x, y)：現在這張圖的走路格
// decks：{ 地圖: 哪一種船 }；spots(walkable, 種類) → { cells, rails, from }；face(地圖, 時刻)：船現在在哪 [x, y]（岸上的人跟著轉身）；quiet(班次)：廣播、導覽在說話的時段 [[從, 到], …]
// room()、count(編號)：今天還能不能主動找玩家、記一次（和路過的人同一份，odin-hero-field.mjs）；speak(編號, 話)：有錄音就出聲
export function createSights({ data, book = null, ships, away, decks = {}, spots, face = null, quiet = () => [], room = () => true, count = () => {}, speak = null, store = null, charId = () => 0, runs = () => ['air', 'ship'] }) { // runs()：現在有哪幾種船看得到；沒有的那種就沒有人搭、沒有人等
  const riders = new Map(data.riders.map(r => [r.id, r])), crews = new Map(), scripts = new Map(), areas = new Map(), number = f => Number(f.id.split('-')[1]);
  const mood = id => book?.moods?.[id] ?? MOOD_NAMES[hash32('mood', id) % MOOD_NAMES.length];
  const keep = (map, key, make, most = 6) => { if (map.has(key)) return map.get(key); const v = make(); map.set(key, v); if (map.size > most) map.delete(map.keys().next().value); return v; };

  // ---- 誰搭這一班：整趟都在外出的人裡抽，先抽有這種船的台詞的，沒有人剛下船又上船，也不會同時在兩艘船上。
  // 外出的人不多，所以海船先挑：從有人看船的港口開走的那一班帶一位，飛空艇再從剩下的人裡抽；飛空艇單數班次讓開前後兩班的人
  const spare = f => data.riders.map(r => r.id).filter(id => [f.openAt - EARLY, f.departAt, f.arriveAt + LATE].every(t => away(id, t)));
  // 這種船沒開（或海船在沒有人看船的港口）＝沒有人搭；不記下來，頁面開著時才開航也馬上有人
  const crew = f => (!runs().includes(f.kind) || (f.kind === 'ship' && !data.maps[f.from]) ? [] : keep(crews, f.id, () => {
    const n = number(f), sea = f.kind === 'ship', even = n % 2 === 0, side = [n - 1, n + 1].map(k => ships.flight(f.kind, k, ships.epoch));
    const m = sea ? 0 : number(ships.flightAt('ship', f.openAt, ships.epoch)), other = sea ? [] : [m - 1, m, m + 1, m + 2].map(k => ships.flight('ship', k, ships.epoch)).filter(g => g.openAt - EARLY < f.arriveAt + LATE && f.openAt - EARLY < g.arriveAt + LATE), taken = new Set([...sea || even ? [] : side, ...other].flatMap(crew));
    const free = spare(f).filter(id => !taken.has(id)); return draw(f.id, free, sea ? 1 : even ? Math.max(2, Math.min(SIGHT.riders[0], Math.ceil(free.length / 2))) : SIGHT.riders[0] + hash32('many', f.id) % (SIGHT.riders[1] - SIGHT.riders[0] + 1), id => (book?.kinds?.[id] ? (book.kinds[id] === f.kind ? 0 : 2) : 1));
  }, 60));
  const people = f => crew(f).map(id => ({ id, c: riders.get(id), mood: mood(id) }));
  const around = (kind, ms) => { const n = number(ships.flightAt(kind, ms, ships.epoch)); return [n - 1, n, n + 1].map(k => ships.flight(kind, k, ships.epoch)); };

  // ---- 時間表 → 一個人一份 { key, from, to, segs, cues, jolts }
  const script = (p, key, extra = {}) => { const cues = extra.cues ?? []; for (const a of p.acts) { const A = ACTS[a.act]; if (A?.emo !== undefined) cues.push({ t: a.t0 + 500, emo: A.emo }); if (A?.hop) cues.push({ t: a.t0 + 500, hop: A.hop }); if (a.brace) cues.push({ t: a.brace + 900 + hash32('sigh', p.id, a.brace) % 2500, emo: [4, 9, 33][hash32('relief', p.id, a.brace) % 3] }); } return { key, who: p.id, acts: p.acts, segs: p.segs, from: p.segs[0].t0, to: p.segs.at(-1).t1, ...extra, cues: cues.toSorted((a, b) => a.t - b.t) }; };
  const talk = (list, ps, lines) => { const said = new Set(); for (const m of lines.toSorted((a, b) => a.t - b.t)) { const k = `${m.p.id}:${m.stage}`; if (said.has(k)) continue; said.add(k); /* 同一趟、同一個時候的話只說一次 */ list.find(s => s.who === m.p.id)?.cues.push({ t: m.t, stage: m.stage, act: ACTS[m.act]?.say ?? { 扶: '踉蹌扶欄', 排: '去出口排隊' }[m.act] ?? '' }); } for (const s of list) s.cues.sort((a, b) => a.t - b.t); return list; };
  const mutters = (who, on) => Boolean(book?.say?.[who]?.some(v => v.by === 'me' && v.on === on)); // 這個時候他有沒有話可以自言自語：沒有的不抽，才不會抽到了卻沒聲音
  function deck(f, map, walkable) {
    const area = keep(areas, map, () => { const s = spots(walkable, f.kind); return createArea({ ...s, keep: (x, y) => Math.abs(x - s.from[0]) < 3 && Math.abs(y - s.from[1]) < 3 }); }), b = ships.bump(f), ps = deckCrowd({ f, people: people(f), area, bump: b, near: ships.NEAR[f.kind] }), jolts = [...(b?.jolts.length ? b.jolts : []), { at: 0, k: 0.45 }, { at: (f.arriveAt - f.departAt) / 1000, k: 0.45 }];
    const at = s => f.departAt + s * 1000, stage = t => (t < f.departAt ? '登船' : t < at(75) ? (f.kind === 'air' ? '剛起飛' : '剛開船') : b && t >= at(b.from) && t < at(b.to) ? (f.kind === 'air' ? '亂流中' : '大浪中') : b && t >= at(b.to) && t < at(b.to + 45) ? (f.kind === 'air' ? '亂流後' : '大浪後') : t > f.arriveAt - ships.NEAR[f.kind] * 1000 ? '快到站' : '航行中');
    const list = ps.map(p => script(p, `r${p.id}`, { f, stage, jolts, cues: b?.jolts.length ? [{ t: f.departAt + (b.jolts[0].at + 0.35) * 1000 + p.j * 260, emo: [0, 4, 0, 23][p.j % 4] }] : [] }));
    const has = (p, t) => mutters(p.id, stage(t)), lines = murmurs(ps, f.openAt + 40000, f.arriveAt - 8000, f.id, [...quiet(f), ...(b ? [[at(b.from), at(b.to)]] : [])], has).map(m => ({ ...m, stage: stage(m.t) }));
    if (b) draw(`gasp-${f.id}`, ps.filter(p => has(p, at(b.from + 1))).map(p => p.id), 2).forEach((id, k) => lines.push({ t: at(b.from + 1.6 + k * 2.6), p: ps.find(p => p.id === id), act: '扶', stage: stage(at(b.from + 1)) })); // 搖起來那幾秒：最多兩個人先後叫一聲
    return talk(list, ps, lines);
  }

  // ---- 岸上：等船的乘客、來看船的本地人、剛下船的乘客
  const size = P => { let n = 0; for (let k = 2; k < P.length; k += 2) n += far(P[k - 2], P[k - 1], P[k], P[k + 1]); return n; };
  function line(P, walkable) { // 走法照順序試，第一個整條都站得住的（頭尾四格是門口，走進牆裡是對的）；都不行就用最貼折點的那種
    let p = null; for (let k = 0; k < STYLES.length; k++) { p = trace(P, k); if (!p) return null; let ok = true; for (let i = 8; i < p.n - 8 && ok; i++) ok = walkable(Math.round(p.x[i]), Math.round(p.y[i])); if (ok) return p; } return p;
  }
  const flip = P => { const out = []; for (let k = P.length - 2; k >= 0; k -= 2) out.push(P[k], P[k + 1]); return out; }, outside = d => [d.at[0] + d.in[0], d.at[1] + d.in[1]];
  function shore(f, map, base, walkable) { // f：從這裡開走的那一班
    const port = data.maps[map], g = ships.flight(f.kind, number(f) - 1, ships.epoch), { gate, exit } = ships.GATES[f.kind][map], berth = ships.BERTH[f.kind][map], ship = [berth.x, berth.y], mid = [Math.round((gate[0] + gate[2]) / 2), Math.round((gate[1] + gate[3]) / 2)], [x0, y0, x1, y1] = port.box;
    const area = keep(areas, map, () => { const cells = [], seen = new Set(), q = [port.mouth], inside = (x, y) => (x >= x0 && x <= x1 && y >= y0 && y <= y1) || (x >= gate[0] && x <= gate[2] && y >= gate[1] && y <= gate[3]); for (const [x, y] of q) { const k = x * 4096 + y; if (seen.has(k) || !inside(x, y) || !walkable(x, y)) continue; seen.add(k); cells.push({ x, y }); q.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]); } return shoreArea({ cells, ship, gate, exit, center: port.center, seats: [...base.data.seats, ...base.data.still.map(s => s.slice(1, 3))] }); });
    if (![port.mouth, exit].every(p => area.ways.ok(...p))) return []; // 地形不是我們以為的樣子：這座城就不演
    const crowd = createCrowd(area, `shore-${f.id}`), list = [], wind = f.openAt - 9000, last = f.departAt - 1500, watch = f.departAt + 46000, r = (id, ...k) => hash32('shore', f.id, id, ...k), rough = (c, P) => size(P) * c.ms + 400;
    const long = (p, P, t0, opt) => { const w = walk(p.c, line(P, walkable), t0, opt); p.segs.push(w); p.pos = P.slice(-2); p.d = w.p.turns.at(-1); return w.t1; };
    // 起風了：站著的人退後三步，再看船停好
    const until = (p, t, end) => { if (t < wind - 12000 && end > wind + 14000) { crowd.stay(p, t, wind + r(p.id, 'w') % 900); const from = [...p.pos], back = area.open.filter(c => Math.hypot(c.x - ship[0], c.y - ship[1]) > Math.hypot(from[0] - ship[0], from[1] - ship[1]) + 2 && Math.hypot(c.x - from[0], c.y - from[1]) < 5 && crowd.clear(p, c.x, c.y, wind, wind + 30000)), s = back[r(p.id, 'back') % Math.max(1, back.length)]; t = p.segs.at(-1).t1; if (s) { const a = crowd.go(p, t, [s.x, s.y], { quick: 0.7 }); t = a + 9000 + r(p.id, 'see') % 5000; crowd.stand(p, a, t, s.d); p.acts.push({ act: '退', at: 'back', t0: a, t1: t, x: s.x, y: s.y }); p.back = a; } } return crowd.stay(p, t, end); };
    // 開走了：站住，跟著船轉身
    const wave = (p, t) => { crowd.stay(p, t, last + r(p.id, 'turn') % 1200); const from = p.segs.at(-1).t1, looks = []; for (let u = from + 1000; u < watch - 1000; u += 4000) { const at = face?.(map, u) ?? ship, d = heading(at[0] - p.pos[0], at[1] - p.pos[1]); if (d !== (looks.at(-1) ?? p.d)) looks.push(u, d); } const end = watch + r(p.id, 'end') % 9000; crowd.stand(p, from, end, p.d, looks); p.acts.push({ act: '送', at: 'follow', t0: from, t1: end, x: p.pos[0], y: p.pos[1] }); return end; };

    const most = f.kind === 'ship' ? SIGHT.fans[1] : SIGHT.fans[0] + hash32('fans', f.id) % 2;
    for (const [k, i] of draw(`fans-${f.id}`, port.fans, port.fans.length).entries()) { // 本地人：一半看進站、一半看離站；從行程當下的位子走過來，看完走回那時候該在的位子
      if (list.length >= most) break; const c = base.data.cast[i], lap = base.agents.find(a => a.p === i), late = (k + hash32('half', f.id)) % 2 === 1, want = (late ? f.departAt - 110000 : f.openAt - 95000) + r(i) % 20000, leave = late ? null : f.openAt + 75000 + r(i, 'go') % 30000, start = setOut(base, lap, port, c, want, walkable); if (!start) continue;
      const p = crowd.join(`l${i}`, c, '新奇', port.mouth); p.segs.push(...start.pre); p.t = long(p, start.way, start.t, { out: start.out }); Object.assign(p, { i, lap, leave }); list.push(p); if (p.t > (late ? last - 25000 : wind - 13000)) { list.pop(); crowd.all.pop(); }
    }
    for (const [j, q] of people(f).entries()) { // 乘客：從門走出來、等船、上船
      const d = port.doors[r(q.id, 'door') % port.doors.length], P = [...outside(d), ...d.way], t = f.openAt - 78000 + j * 17000 + r(q.id) % 6000 - rough(q.c, P), p = crowd.join(q.id, q.c, q.mood, port.mouth); p.t = long(p, P, t, { out: true }); p.j = j; p.rider = true; list.push(p);
    }
    for (const p of list) {
      if (p.rider) { const on = boardAt(f, p.j, p.id); until(p, p.t, on - 9000); const s = p.segs.at(-1), a = p.acts.at(-1); s.t1 = Math.max(s.t0 + 1000, on - crowd.takes(p, mid)); if (a) a.t1 = s.t1; crowd.go(p, s.t1, mid); p.segs.at(-1).in = true; continue; }
      const t = p.leave ? until(p, p.t, p.leave).segs.at(-1).t1 : wave(p, p.t); p.done = goHome(p, t);
    }
    for (const [j, q] of people(g).entries()) { // 上一班的乘客：下船、走進城
      const p = crowd.join(q.id, q.c, q.mood, exit), t = offAt(g, j) + 1500, d = port.doors[r(q.id, 'in') % port.doors.length], P = area.ways.corners(exit, port.mouth), way = P && [...P, ...flip(d.way).slice(2), ...outside(d)]; if (!way) continue;
      p.segs.push(walk(q.c, line(way, walkable), t, { out: true, into: true })); p.pos = way.slice(-2); list.push(p); p.landed = true;
    }
    function goHome(p, t) { // 走回行程接下來會站著的位子：先列出他幾點到幾點站在哪，再挑第一個趕得上的
      const b = area.ways.corners(p.pos, port.mouth), o = {}; if (!b) return false; let was = null;
      const leave = (s, from, to) => {
        const way = flip(port.seats[s]), d = port.doors[0], P = [...b, ...(port.inside ? [...flip(d.way).slice(2), ...outside(d)] : [...way.slice(2), ...base.gate(s) ?? []])], tail = port.inside ? size(way) * p.c.ms + PASS + 400 : 0, u = Math.max(t, from - rough(p.c, P) - tail + 3000); if (u > t + 150000 || u + rough(p.c, P) + tail > to) return false;
        const w = walk(p.c, line(P, walkable), u, { into: port.inside || Boolean(base.gate(s)) }), L = [w]; if (port.inside) { L.push({ k: 2, t0: w.t1, t1: w.t1 + PASS }); if (way.length) L.push(walk(p.c, line(way, walkable), w.t1 + PASS, { out: true })); else L[1].t1 = Math.max(L[1].t1, from + 500); }
        const end = L.at(-1).t1; if (end < from || end > to) return false; p.segs.at(-1).t1 = u; const act = p.acts.at(-1); if (act) act.t1 = u; p.segs.push(...L); return true;
      };
      for (let u = t; u < t + 420000; u += 1000) {
        const a = base.now(p.lap, u); if (a) base.where(a, base.time(u), o); const s = a && o.seat >= 0 ? o.seat : null;
        if (was && was.s !== s) { if (port.seats[was.s] && u - was.t > 4000 && leave(was.s, was.t, u - 2500)) return true; was = null; } if (s !== null && !was) was = { s, t: u };
      }
      return false;
    }
    const good = list.filter(p => p.rider || p.landed || p.done), out = good.map(p => script(p, p.lap ? `c${p.i}` : `r${p.id}`, { f: p.landed ? g : f, stage: t => (p.landed ? '下船後' : p.rider ? '等候' : t < f.openAt - 5000 ? '船來之前' : t < f.departAt ? '船到了' : '看完了'), jolts: [], cues: p.back ? [{ t: wind + 700, emo: 0 }, { t: f.openAt + 7000 + r(p.id, 'yay') % 5000, emo: 18, hop: p.lap ? 2 : 0 }] : [] }));
    const stageOf = (p, t) => (p.rider ? '等候' : t < f.openAt - 5000 ? '船來之前' : t < f.departAt ? '船到了' : '看完了'), whoOf = p => { const c = p.lap && base.data.cast[p.i]; return c?.local ? `${map}:${c.id}:${c.at}` : c?.id ?? p.id; }; // 本地人的台詞照「城:編號:位子」收
    return talk(out, good, murmurs(good.filter(p => !p.landed), f.openAt - 70000, f.departAt + 40000, `shore-${f.id}`, [], (p, t) => mutters(whoOf(p), stageOf(p, t))).map(m => ({ ...m, stage: stageOf(m.p, m.t) })));
  }
  function setOut(base, lap, port, c, want, walkable) { // 從行程裡哪一刻、哪個位子出發，剛好在 want 前後走到。inside：走進最近的門、穿過空港，從月台那個門出來
    const o = {}; for (let t = want - 10000; t > want - 330000; t -= 2500) {
      const a = base.now(lap, t); if (!a) continue; base.where(a, base.time(t), o); const way = o.seat >= 0 && o.left > 1500 && o.since > 1500 && port.seats[o.seat]; if (!way) continue;
      const d = port.inside && port.doors[0], door = base.gate(o.seat), P = d ? [...outside(d), ...d.way] : [...(door ?? []), ...way], first = d ? size(way) * c.ms + 400 + PASS : 0, end = t + first + size(P) * c.ms; if (end > want || end < want - 45000) continue;
      if (!d) return { t, way: P, out: Boolean(door), pre: [] };
      const pre = way.length ? [walk(c, line(way, walkable), t, { into: true })] : [], t1 = (pre[0]?.t1 ?? t) + PASS; pre.push({ k: 2, t0: pre[0]?.t1 ?? t, t1 }); return { t: t1, way: P, out: true, pre };
    }
    return null;
  }

  // ---- 這張圖、這一刻有哪些時間表
  function plans(map, ms, base, walkable, all) { // all：剛進圖（載入畫面還蓋著）全部排好；平常一次最多排一班，剩下的下一格再排
    const kind = decks[map] ?? data.maps[map].kind; if (!runs().includes(kind)) return { L: [], more: false }; // 航班關了：場上的人幾秒內淡出
    let left = all ? Infinity : 1, more = false; const L = around(kind, ms).filter(f => (decks[map] ? ms > f.openAt - 20000 && ms < f.arriveAt + 25000 : f.from === map && ms > f.openAt - 420000 && ms < f.departAt + 420000));
    const out = L.flatMap(f => { const key = `${map}:${f.id}`; if (!scripts.has(key) && left-- <= 0) { more = true; return []; } return keep(scripts, key, () => (decks[map] ? deck(f, map, walkable) : shore(f, map, base, walkable))); });
    return { L: out, more };
  }

  // ---- 包一層：同一座城的介面（odin-town-plan.mjs createTown 回傳的東西）
  function town(map, base, walkable) {
    const cast = base.data.cast, own = new Map(cast.map((c, p) => [c.id, p])), add = data.riders.filter(r => !own.has(r.id)), all = [...cast, ...add], keyOf = p => (p < cast.length && cast[p].local ? `c${p}` : `r${all[p].id}`);
    const agents = [...base.agents, ...add.map((c, k) => ({ i: base.agents.length + k, p: cast.length + k, rank: 0, extra: true, trips: [], k: 0 }))], ghosts = agents.map(a => ({ i: a.i, p: a.p, rank: 0, trips: [], k: 0, lap: a, sight: true })), byLap = new Map(agents.map((a, k) => [a, ghosts[k]]));
    let seen = null, asked = -Infinity, mine = new Map(); // 時間表每 5 秒對一次，平常只查表
    const load = ms => { if (Math.abs(ms - asked) < 5000) return; const { L, more } = plans(map, ms, base, walkable, seen === null); asked = more ? -Infinity : ms; if (seen && L.length === seen.length && L.every((v, k) => v === seen[k])) return; seen = L; mine = new Map(); for (const s of L) (mine.get(s.key) ?? mine.set(s.key, []).get(s.key)).push(s); };
    const find = (p, ms) => { const L = mine.get(keyOf(p)); if (L) for (const s of L) if (ms >= s.from && ms < s.to) return s; return null; };
    const soon = (p, ms) => { let t = Infinity; for (const s of mine.get(keyOf(p)) ?? []) if (s.from > ms) t = Math.min(t, s.from - ms); return t; };
    function where(a, ms, out) {
      const s = find(a.p, ms); if (!s) { if (a.extra || a.lap?.extra) { out.on = false; out.seat = -1; out.go = false; out.left = Math.min(1e6, soon(a.p, ms)); return out; } return base.where(a.sight ? a.lap : a, base.time(ms), out); }
      if (!(s.k < s.segs.length) || ms < s.segs[s.k].t0) s.k = 0; while (s.k < s.segs.length - 1 && ms >= s.segs[s.k].t1) s.k++;
      const g = s.segs[s.k]; pose(g, ms, out); out.seat = -1; out.since = ms - g.t0; out.left = g.t1 - ms; out.hop = 0; out.tilt = 0;
      const sec = (ms - s.f.departAt) / 1000, shove = s.jolts.findLast(v => v.at <= sec && sec - v.at < 2.1); // 頂到那一刻手有沒有抓著東西，決定這一下滑多遠（中途抓住也不會跳）
      if (shove) { const then = s.f.departAt + shove.at * 1000, held = s.acts.find(v => then >= v.t0 && then < v.t1)?.at === 'rail', j = lurch(s.jolts, s.who, sec, !held); if (j) { const k = shove.k ?? 1, x = out.x + j.x * k, y = out.y + j.y * k; if (walkable(Math.round(x), Math.round(y))) { out.x = x; out.y = y; } out.tilt = j.tilt * k; if (g.k === 0 && j.go && k === 1) { out.go = true; out.s = j.s; } } }
      let cue = null; const hit = s.jolts.find(v => (v.at + 2.1) * 1000 + s.f.departAt > ms); if (hit) out.left = Math.min(out.left, Math.max(0, hit.at * 1000 + s.f.departAt - ms)); /* 快到頂撞、表情的那一刻：每格都要問 */ for (const c of s.cues) { if (c.t > ms) { out.left = Math.min(out.left, c.t - ms); break; } if (ms - c.t < 1200) out.left = 0; if (ms - c.t < 1200) { cue = c; if (c.hop && !out.go) { const n = (ms - c.t) / 380; if (n < c.hop) out.hop = Math.sin((n % 1) * Math.PI) * 0.45; } } } out.cue = cue; return out;
    }
    return { ...base, data: { ...base.data, cast: all }, T: FOREVER, time: ms => ms, agents, where, sights: true,
      now(a, ms, stay) { load(ms); if (find(a.p, ms)) return byLap.get(a); return a.extra ? null : base.now(a, ms, stay); },
      distance(a, ms, x, y, near) { const s = find(a.p, ms), rest = soon(a.p, ms); if (!s) { if (a.extra || a.lap?.extra) return [Infinity, rest]; const [d, left] = base.distance(a.sight ? a.lap : a, base.time(ms), x, y, near); return [d, Math.min(left, rest)]; } const o = where(a, ms, {}); return [Math.max(Math.abs(o.x - x), Math.abs(o.y - y)), 2000]; },
      state: (a, ms) => { const s = find(a.p, ms); if (!s) return null; return { f: s.f, stage: s.stage(ms), dusk: gameHour(ms) >= 17 && gameHour(ms) < 19, act: s.acts.find(v => ms >= v.t0 && ms < v.t1)?.act ?? '走', deck: Boolean(decks[map]) }; },
    };
  }

  // ---- 說什麼。book.say[編號]：[{ n 編號, at 場合, on 階段, by: 'me' 自言自語／'ask' 先開口／'re' 回玩家, if 條件, t 台詞, f 表情 }]
  const read = () => { try { return JSON.parse(store?.getItem(`g8l-ride-${charId()}`) ?? '{}'); } catch { return {}; } };
  const times = (who, f, mark = false) => { const all = read(), v = all[who]; if (v?.[1] === f.id) return v[0]; const n = (v?.[0] ?? 0) + 1; if (mark) { all[who] = [n, f.id]; try { store?.setItem(`g8l-ride-${charId()}`, JSON.stringify(all)); } catch { /* 不能存：每次都當第一次 */ } } return n; };
  const NAME = { einbroch: '艾音布羅克', yuno: '朱諾', lighthalzen: '里希塔樂', izlude: '依斯魯得', alberta: '艾爾貝塔' };
  function line2(who, f, stage, by, nth, dusk = false) { // 挑一句；條件不合的不說
    const L = (book?.say?.[who] ?? []).filter(v => v.on === stage && v.by === by && fits(v.if, f, nth, book.say[who], dusk)); return L.length ? L[hash32('line', f.id, who, stage) % L.length] : null;
  }
  const fits = (cond, f, nth, all, dusk) => { if (!cond) return true; const [, k, op, v] = cond.match(/^(.+?)(>=|=)(.+)$/) ?? []; if (k === '次') return op === '=' ? nth === Number(v) : nth >= Number(v); if (k === '下一站') return v === '其他' ? !all.some(w => w.if === `下一站=${NAME[f.to]}`) : v === NAME[f.to]; return k === '時段' && (v === '黃昏') === dusk; };
  return {
    has: map => runs().includes(decks[map] ?? data.maps[map]?.kind), deck: map => Object.hasOwn(decks, map),
    town: (map, base, walkable) => town(map, base ?? createTown({ map, T: 7200000, nodes: [], seats: [], cast: [], still: [], eggs: [], script: '' }), walkable),
    murmur: (who, f, cue) => { const v = line2(who, f, cue.stage, 'me', times(who, f)); return v && { text: v.t, emo: FACE[v.f] ?? null, id: v.n }; },
    greets: (who, s) => room() && Boolean(line2(who, s.f, s.stage, 'ask', times(who, s.f), s.dusk)),
    hello: (who, s) => { const v = line2(who, s.f, s.stage, 'ask', times(who, s.f, true), s.dusk); if (!v) return null; count(who); return { hi: v.t, scene: true }; },
    // 他現在在做什麼（代號，給聊天的現場資訊；中文句子由伺服器自己寫）
    doing: (who, s) => ({ at: s.deck ? (s.f.kind === 'air' ? 'airship-deck' : 'ship-deck') : s.f.kind === 'air' ? 'airship-dock' : 'harbor', leg: LEG[s.stage] ?? 'cruise', state: DOES[s.act] ?? 'look', nth: Math.min(3, times(who, s.f)) }),
    speak, may: (map, ms) => !decks[map] || ACTIVE.has(ships.voyage(decks[map], ms, ships.epoch).stage),
    // 這個人這一刻在船上（含上下船前後）：城裡、野外路過都別再出現
    aboard: (id, ms) => ['air', 'ship'].some(k => around(k, ms).some(f => ms > f.openAt - 420000 && ms < f.arriveAt + 180000 && crew(f).includes(id))),
    // 這一班在這座城有幾位居民停下來看（航程的廣播用；0 就不提）
    watching: (map, id) => scripts.get(`${map}:${id}`)?.filter(s => s.acts.some(a => a.act === '送' || a.act === '退')).length ?? 0,
    crew: f => [...crew(f)],
  };
}

// 頁面接上（船班、甲板上線後才呼叫）：資料一份、台詞一份（私有素材，抓不到就只有動作不說話）。field：路過的人那一支（每天次數共用）；attach：舞台收下（odin-rbl-stage.mjs sights）
export async function mountSights({ attach, ships, away, decks, spots, face, quiet, runs, field = () => null, speak, charId, store = globalThis.localStorage, get = url => fetch(url, { cache: 'no-cache' }).then(r => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))) }) {
  const [data, book] = await Promise.all([get('/ro/data/town-life/sight.json'), get('/ro/client/npc-sight/lines.json').catch(error => { console.warn('Sight lines unavailable', error); return null; })]);
  const sights = createSights({ data, book, ships, away, decks, spots, face, quiet, runs, speak, charId, store, room: () => field()?.room() ?? false, count: id => field()?.count(String(id)) }); attach(sights); return sights;
}
