// G8L-211 居民去看風景、搭船搭飛空艇：這一班誰來、站哪、做什麼、幾點走。只有算式，不碰畫面、不連伺服器、不存狀態；同一班次每支手機算出同一個答案（使用者 12/29）。
// 使用者：在現場不可以傻站。所以一個人的時間表＝一段一段「走到哪、做什麼、多久」：每件事 20～40 秒，連續三件都不同，同一刻兩個人不做同一件，換地方至少走 6 格、不回剛站過的地方；亂流時踉蹌、扶欄。
// 時間表的每一段和城裡居民同一種格式（odin-town-path.mjs pose），畫的人（odin-deck-life.mjs）不必另寫一套。船班時刻由 ships 給（odin-ship-*.mjs），這裡不寫任何一班的時刻。
import { hash32 } from './odin-gfx-sky.mjs';
import { STEP, STYLES, far, heading, lasts, trace } from './odin-town-path.mjs';

export const SIGHT = Object.freeze({
  riders: [3, 4], fans: [2, 3], // 一班幾位乘客、岸上幾位本地人
  act: [20000, 31000], // 一件事做多久
  hop: 6, reach: 17, apart: 2, // 換地方至少走幾格、離登船的地方最遠幾格、兩個人至少隔幾格
  board: [30000, 26000, 9000], // 靠站後多久第一位上船、每位再晚多久、再亂數多久
  off: [3000, 2600], // 到站後多久第一位下船、每位再晚多久
  brace: [5000, 7000], hurry: 0.55, // 亂流停了還抓著多久、趕去扶欄杆走多快（平常每格時間的幾倍）
  slip: 0.42, held: 0.07, tilt: 13, // 頂一下：站著的人滑幾格、抓著欄杆的人滑幾格、最多歪幾度
  murmur: 15000, // 兩句自言自語至少隔多久（全部的人合計）
});
// 做什麼 → 站在哪一種格子、朝哪、到了冒什麼表情（Legacy DB/Emotions.js 的編號）
export const ACTS = Object.freeze({
  看: { at: 'open', face: 'out', say: '靠欄杆看遠方' }, 抓: { at: 'rail', face: 'in', emo: 4, say: '抓緊欄杆' }, 躲: { at: 'middle', face: 'turn', emo: 9, say: '躲在甲板中間' }, 換邊: { at: 'open', face: 'out', emo: 1, say: '換邊看' },
  聊: { at: 'pal', face: 'pal', emo: 2, say: '找人聊' }, 靠: { at: 'rail', face: 'in', say: '靠著休息' }, 望: { at: 'middle', face: 'turn', say: '東張西望' }, 跳: { at: 'open', face: 'out', emo: 18, hop: 2, say: '小跳' },
});
const MOODS = Object.freeze({ 緊張: '抓躲望聊靠看', 暈: '靠躲抓望聊看', 逞強: '看抓聊望換邊靠', 新奇: '看換邊跳聊望靠', 老手: '望聊看靠換邊跳', 看景: '看換邊望靠聊跳', 照顧人: '聊望看靠換邊跳', 急性子: '換邊望跳聊看靠', 冷靜: '靠看望聊換邊抓' });
const CALM = new Set(['緊張', '暈', '冷靜']); // 不會高興到跳起來的人
const kinds = mood => { const L = (MOODS[mood] ?? MOODS.新奇).match(/換邊|./g); return [...L, ...Object.keys(ACTS).filter(a => !L.includes(a) && !(a === '跳' && CALM.has(mood)))]; }; // 先做合個性的，都有人在做了才做別的
export const MOOD_NAMES = Object.freeze(Object.keys(MOODS));

// ---- 近距離找路：從終點往外鋪一次「還有幾步」，之後從哪裡出發都直接往低處走。只在一小片地方用（甲板、登船口附近），城裡的長路是離線排好的（scripts/gen-sight-routes.mjs）
export function createWays(cells) {
  const n = cells.length, at = new Map(cells.map((c, k) => [c.x * 4096 + c.y, k])), floods = new Map(), ok = (x, y) => at.has(x * 4096 + y), id = p => at.get(p[0] * 4096 + p[1]);
  const next = new Int16Array(n * 8).fill(-1), COST = STEP.map(([i, j]) => (i && j ? 3 : 2)); // 每一格往八個方向接到哪一格；不切牆角。直走 2、斜走 3
  cells.forEach(({ x, y }, k) => STEP.forEach(([i, j], d) => { if (ok(x + i, y + j) && (COST[d] === 2 || (ok(x + i, y) && ok(x, y + j)))) next[k * 8 + d] = at.get((x + i) * 4096 + y + j); }));
  function flood(to) { // 每一格到終點還要多少；算過就留著（一格 2 位元組）
    let F = floods.get(to); if (F) return F; floods.set(to, F = new Uint16Array(n).fill(65535)); F[to] = 0; const rows = [[to]];
    for (let c = 0; c < rows.length; c++) for (const k of rows[c] ?? []) { if (F[k] !== c) continue; for (let d = 0; d < 8; d++) { const m = next[k * 8 + d]; if (m >= 0 && c + COST[d] < F[m]) { F[m] = c + COST[d]; (rows[F[m]] ??= []).push(m); } } }
    return F;
  }
  const fits = p => { for (let k = 0; k < p.n; k++) if (!ok(Math.round(p.x[k]), Math.round(p.y[k]))) return false; return true; };
  const smooth = P => { for (let k = 0; k < STYLES.length; k++) { const p = trace(P, k); if (!p || fits(p)) return p; } return trace(P, STYLES.length - 1); }; // 走法照順序試，第一個整條都站得住的
  return {
    ok, smooth, cost: (a, b) => { const v = flood(id(b))[id(a)]; return v === undefined || v === 65535 ? Infinity : v / 2; },
    corners(a, b) { // 折點 [x, y, x, y, …]；走不到回 null。能直走就不轉彎
      const F = flood(id(b)), P = [a[0], a[1]]; let k = id(a), d = -1; if (k === undefined || F[k] === 65535) return null;
      while (F[k]) { let e = d; if (e < 0 || next[k * 8 + e] < 0 || F[next[k * 8 + e]] !== F[k] - COST[e]) { e = 0; while (next[k * 8 + e] < 0 || F[next[k * 8 + e]] !== F[k] - COST[e]) e++; if (d >= 0) P.push(cells[k].x, cells[k].y); } d = e; k = next[k * 8 + e]; }
      P.push(b[0], b[1]); return P;
    },
  };
}

// ---- 走一段路：c＝這個人走路的樣子（ms 每格幾毫秒、gait、beat、pace：同居民資料 cast 的欄位）
export function walk(c, p, t0, { quick = 1, out = false, into = false } = {}) {
  const ms = c.ms * quick, steps = p.len * c.gait / c.beat, whole = Math.max(1, Math.round(steps));
  return { k: 1, t0, t1: t0 + lasts(p.len, ms), p, a: 0, b: p.len, ms, fit: whole / steps * (c.pace ?? 1), hop: 0, out, in: into };
}

// ---- 一片地方：格子分成「看得出去的邊、靠得住的邊、中間」。rails：[{ x, y, d 朝外, open }]；keep(x, y)：不能停的格子（登船口、走道、別人的位子）
export function createArea({ cells, rails, from, keep = () => false, reach = SIGHT.reach }) {
  const near = c => far(c.x, c.y, from[0], from[1]) <= reach && !keep(c.x, c.y), edge = new Set(rails.map(r => r.x * 4096 + r.y)), rail = rails.filter(near);
  const inner = c => near(c) && ![-1, 0, 1].some(i => [-1, 0, 1].some(j => edge.has((c.x + i) * 4096 + c.y + j)));
  return { ways: createWays(cells), from, rail, open: rail.filter(r => r.open), middle: cells.filter(inner).map(c => ({ ...c, d: null })) };
}

// ---- 一群人在一片地方待著：一位一位排，後面的人看得到前面的人排了什麼
// stay(人, 從幾點, 到幾點)：接著上一段往下排，最後一定有事做到那一刻；人：{ id, c, mood, pos: [x, y], d, segs, acts, was: 剛站過的地方 }
export function createCrowd(area, salt) {
  const all = [], { ways } = area, turn = d => (d + 8) % 8;
  const stands = (me, t0, t1) => all.filter(q => q !== me).flatMap(q => q.acts.filter(a => a.t0 < t1 && a.t1 > t0 && a.x !== undefined));
  function join(id, c, mood, at, d = 0) { const p = { id, c, mood, pos: [...at], d, segs: [], acts: [], was: [], n: 0 }; all.push(p); return p; }
  function stand(p, t0, t1, d, looks = []) { p.segs.push({ k: 0, t0, t1, x: p.pos[0], y: p.pos[1], d, was: p.d, looks }); p.d = looks.at(-1) ?? d; }
  function go(p, t0, to, opt) { const P = ways.corners(p.pos, to), line = P && ways.smooth(P); if (!line) return t0; const w = walk(p.c, line, t0, opt); p.segs.push(w); p.pos = [...to]; p.d = line.turns.at(-1); return w.t1; }
  const takes = (p, to) => { const n = ways.cost(p.pos, to); return Number.isFinite(n) ? lasts(n, p.c.ms) : Infinity; };
  function pick(p, act, t, most, reach = 11) { // 去哪一格：夠遠、沒站過、沒有人
    const kind = ACTS[act].at, r = (...k) => hash32('spot', salt, p.id, p.n, ...k);
    if (kind === 'pal') { // 找一個還會站在那裡夠久的人
      const L = all.filter(q => q !== p).flatMap(q => q.acts.filter(a => a.at !== 'pal' && a.x !== undefined && !a.pal && a.t0 < t && a.t1 - t > 9000 && ways.cost(p.pos, [a.x, a.y]) >= SIGHT.hop && takes(p, [a.x, a.y]) < Math.min(most, a.t1 - t - 9000)).map(a => [q, a])); if (!L.length) return null;
      const [q, a] = L[r('pal') % L.length], S = STEP.map(([i, j]) => [a.x + i * 2, a.y + j * 2]).filter(([x, y]) => ways.ok(x, y) && ways.ok((x + a.x) / 2, (y + a.y) / 2) && far(x, y, ...area.from) > 2.5 && clear(p, x, y, t, t + 60000, a)); if (!S.length) return null;
      const [x, y] = S[r('side') % S.length]; return { x, y, d: heading(a.x - x, a.y - y), pal: a, who: q };
    }
    const L = area[kind], n = L.length, jump = [7, 5, 3].find(v => n % v) ?? 1; for (let k = 0, i = r(act) % Math.max(1, n); k < n; k++, i = (i + jump) % n) { // 跳著看，整圈都會看到
      const s = L[i], cost = Math.max(Math.abs(s.x - p.pos[0]), Math.abs(s.y - p.pos[1])); if (cost < SIGHT.hop || cost > reach || p.was.some(([x, y]) => far(x, y, s.x, s.y) < 4) || !clear(p, s.x, s.y, t, t + 60000) || takes(p, [s.x, s.y]) > most) continue;
      return s;
    }
    return null;
  }
  const clear = (p, x, y, t0, t1, but = null) => !stands(p, t0, t1).some(a => a !== but && far(a.x, a.y, x, y) < SIGHT.apart);
  const busy = (p, act, t0, t1) => stands(p, t0, t1).some(a => a.act === act);
  function add(p, act, t0, t1, s, looks = []) { // 站定做一件事
    const A = ACTS[act], base = s.d ?? turn(hash32('face', salt, p.id, p.n) % 8), d = A.face === 'in' ? turn(base + 4) : base;
    if (A.face === 'turn') for (let t = t0 + 4000 + hash32('t', salt, p.id, p.n) % 3000, k = 0; t < t1 - 2500; t += 5000 + hash32('t', salt, p.id, p.n, ++k) % 4000) looks.push(t, turn(d + [2, 6, 3, 7, 4][hash32('d', salt, p.id, p.n, k) % 5])); // 東張西望
    else if (A.face === 'out' && t1 - t0 > 12000) looks.push(t0 + 9000 + hash32('t', salt, p.id, p.n) % 4000, turn(d + (hash32('d', salt, p.id, p.n) % 2 ? 1 : 7)));
    if (s.pal) { s.pal.pal = true; const seg = s.who.segs.find(g => g.k === 0 && g.t0 <= t0 && g.t1 >= t1); if (seg) { seg.looks = [...cut(seg.looks, t0), t0 + 700, turn(d + 4), ...after(seg, t1)]; } s.pal.reply = [t0 + 2200, t0 + 9000]; }
    stand(p, t0, t1, d, looks); const a = { act, at: A.at, t0, t1, x: p.pos[0], y: p.pos[1] }; p.acts.push(a); p.n++; return a;
  }
  const cut = (looks, t) => looks.filter((_, k) => looks[k - k % 2] < t), after = (seg, t) => (t < seg.t1 - 1500 ? [t, seg.d] : []);
  function stay(p, t, end, mine = kinds(p.mood)) {
    if (!p.cycle) p.cycle = hash32('first', salt, p.id) % 3;
    while (end - t > 1) {
      const last = p.acts.slice(-2).map(a => a.act); let done = false;
      for (const strict of [true, false]) { for (let k = hash32('chat', salt, p.id, p.n) % 2 ? -1 : 0; k < mine.length && !done; k++) { // 一半的機會先看看有沒有人可以聊
        const act = k < 0 ? '聊' : mine[(p.cycle + k) % mine.length], most = end - t - 9000; if (last.includes(act) || most < 3000) continue;
        const s = pick(p, act, t, most, strict ? 11 : 18); if (!s) continue; const at = t + takes(p, [s.x, s.y]); let to = at + SIGHT.act[0] + hash32('long', salt, p.id, p.n) % (SIGHT.act[1] - SIGHT.act[0]); if (s.pal) to = Math.min(to, s.pal.t1 - 300); if (end - to < 16000) to = end; if (s.pal && to > s.pal.t1) continue; if (strict && busy(p, act, at, to)) continue;
        const from = [...p.pos], arrive = go(p, t, [s.x, s.y]); if (arrive === t) continue; p.was = [from, ...p.was].slice(0, 2); add(p, act, arrive, to, s); t = to; p.cycle++; done = true;
      } if (done) break; }
      if (done) continue;
      const to = end - t < 12000 ? end : t + 6000, g = p.segs.at(-1), a = p.acts.at(-1); if (g?.k === 0) { g.t1 = to; if (a?.t1 === t) a.t1 = to; } else { stand(p, t, to, p.d); p.acts.push({ act: '等', at: 'wait', t0: t, t1: to, x: p.pos[0], y: p.pos[1] }); } // 現在沒地方去：再待幾秒看看；快沒時間了：待到那一刻
      t = to;
    }
    return p;
  }
  return { all, join, stay, stand, go, takes, add, clear, area };
}

// ---- 頂一下：滑半步、身體歪一下，再踩回來。free：站在空地上（抓著欄杆的人幾乎不動）。回 { x, y, tilt, go, s }，沒事回 null
const ease = (a, b, t) => { const k = Math.min(1, Math.max(0, (t - a) / (b - a))); return k * k * (3 - 2 * k); };
export function lurch(jolts, id, sec, free, k = 1) {
  let hit = null; for (const [n, j] of jolts.entries()) { const t = sec - j.at - hash32('late', id, n) % 140 / 1000; if (t > 0 && t < 1.9) hit = { t, j, n }; }
  if (!hit) return null; const { t, j, n } = hit, way = Math.sign(j.dir?.[0] || 1), off = ease(0, 0.24, t) * (1 - ease(0.62, 1.7, t)), far0 = (free ? SIGHT.slip : SIGHT.held) * k, back = t > 0.62 && t < 1.6;
  return { x: way * far0 * off, y: ((hash32('drift', id, n) % 100) / 100 - 0.5) * far0 * off, tilt: way * SIGHT.tilt * k * (free ? 1 : 0.55) * (ease(0, 0.2, t) * (1 - ease(0.35, 1.1, t)) - 0.35 * ease(0.6, 1, t) * (1 - ease(1.1, 1.8, t))), go: free && back, s: back ? (t - 0.62) * 1.1 : 0 };
}

// ---- 一班船的甲板：誰幾點上來、做什麼、幾點下去。people：[{ id, c, mood }]；f：班次；bump：這一班的亂流或大浪（沒有就 null）；near、travel、shut：快到站前幾秒、開多久、幾點停止登船
export const boardAt = (f, j, id) => f.openAt + SIGHT.board[0] + j * SIGHT.board[1] + hash32('board', f.id, id) % SIGHT.board[2];
export const offAt = (f, j) => f.arriveAt + SIGHT.off[0] + j * SIGHT.off[1];
export function deckCrowd({ f, people, area, bump = null, near }) {
  const crowd = createCrowd(area, f.id), at = s => f.departAt + s * 1000, close = f.arriveAt - near * 1000, { ways, from } = area, door = [Math.round(from[0]), Math.round(from[1])];
  const line = area.middle.filter(c => far(c.x, c.y, ...from) > 2.9).toSorted((a, b) => far(a.x, a.y, ...from) - far(b.x, b.y, ...from)).reduce((L, c) => (L.length < 5 && L.every(q => far(q.x, q.y, c.x, c.y) >= 1.9) ? [...L, c] : L), []); // 出口前排隊的位子
  const ps = people.map((q, j) => Object.assign(crowd.join(q.id, q.c, q.mood, door), { j }));
  // 先排到亂流（或快到站），全部排完再一起反應：大家看得到彼此
  for (const p of ps) crowd.stay(p, boardAt(f, p.j, p.id), bump ? at(bump.from) : close + p.j * 5000);
  if (bump) for (const p of ps) {
    const hit = at(bump.jolts[0]?.at ?? bump.from) + 700 + p.j * 130, over = at(bump.to), held = p.acts.at(-1), rail = area.rail.find(r => r.x === p.pos[0] && r.y === p.pos[1]), calm = over + SIGHT.brace[0] + hash32('calm', f.id, p.id) % SIGHT.brace[1];
    if (rail && held.act !== '抓' && held.act !== '靠') { held.t1 = hit; p.segs.at(-1).t1 = hit; crowd.stand(p, hit, calm, (rail.d + 4) % 8); p.acts.push({ act: '扶', at: 'rail', t0: hit, t1: calm, x: p.pos[0], y: p.pos[1], brace: over }); continue; } // 趴在欄杆上看風景的：晃一下、轉身抓住
    if (rail) { held.t1 = calm; p.segs.at(-1).t1 = calm; held.brace = over; continue; } // 本來就在欄杆旁：抓著不放
    held.t1 = hit; p.segs.at(-1).t1 = hit; const spot = area.rail.filter(r => crowd.clear(p, r.x, r.y, hit, calm)).map(r => [ways.cost(p.pos, [r.x, r.y]), r]).toSorted((a, b) => a[0] - b[0])[0]?.[1];
    const arrive = spot ? crowd.go(p, hit, [spot.x, spot.y], { quick: SIGHT.hurry }) : hit; const turned = spot ? (spot.d + 4) % 8 : p.d; crowd.stand(p, arrive, Math.max(calm, arrive + 6000), turned); p.acts.push({ act: '扶', at: 'rail', t0: arrive, t1: Math.max(calm, arrive + 6000), x: p.pos[0], y: p.pos[1], brace: over });
  }
  if (bump) for (const p of ps) crowd.stay(p, p.acts.at(-1).t1, close + p.j * 5000);
  for (const p of ps) { // 快到站：一位一位去出口排隊，門開了走下去
    const s = line[p.j], t = close + p.j * 5000, off = offAt(f, p.j), a = s ? crowd.go(p, t, [s.x, s.y]) : t, last = off - crowd.takes(p, door); crowd.stand(p, a, last, heading(door[0] - p.pos[0], door[1] - p.pos[1])); p.acts.push({ act: '排', at: 'line', t0: a, t1: last, x: p.pos[0], y: p.pos[1] });
    crowd.go(p, last, door); p.segs[0].out = true; p.segs.at(-1).in = true;
  }
  return ps;
}

// ---- 岸上：登船口旁的一片地。ship＝船停的地方 [x, y]；大家朝船看、起風退後、停妥往前、開走跟著轉身
export function shoreArea({ cells, ship, gate, exit, seats = [], reach = SIGHT.reach, center }) {
  const on = new Set(cells.map(c => c.x * 4096 + c.y)), taken = seats.filter(s => far(s[0], s[1], ...center) < 60), keep = (x, y) => (x >= gate[0] - 2 && x <= gate[2] + 2 && y >= gate[1] - 2 && y <= gate[3] + 2) || far(x, y, ...exit) < 4 || taken.some(s => far(s[0], s[1], x, y) < 2);
  const facing = c => heading(ship[0] - c.x, ship[1] - c.y), wall = c => STEP.some(([i, j]) => !on.has((c.x + i) * 4096 + c.y + j)), rails = cells.filter(c => wall(c) || far(c.x, c.y, ...center) < 9).map(c => ({ ...c, d: facing(c), open: !wall(c) || far(c.x + STEP[facing(c)][0], c.y + STEP[facing(c)][1], c.x, c.y) > 0 }));
  const area = createArea({ cells, rails: rails.filter(r => r.open), from: center, keep, reach }), rail = cells.filter(c => wall(c) && !keep(c.x, c.y) && far(c.x, c.y, ...center) <= reach).map(c => ({ ...c, d: facing(c) }));
  const all = cells.filter(c => !keep(c.x, c.y) && far(c.x, c.y, ...center) <= reach); return { ...area, rail, open: all.map(c => ({ ...c, d: facing(c) })), middle: all.filter(c => !wall(c)).map(c => ({ ...c, d: facing(c) })), facing };
}

// 自言自語排在什麼時候：全部的人合計每 SIGHT.murmur 一句，避開廣播 quiet: [[從, 到], …]；挑那一刻站著的人輪流說。回 [{ t, p, act }]
export function murmurs(ps, t0, t1, salt, quiet = [], can = () => true) { // can(人, 時刻)：那時候他有話可說
  const L = []; let was = null; for (let t = t0; t < t1; t += SIGHT.murmur + hash32('gap', salt, L.length, t) % 9000) {
    if (quiet.some(([a, b]) => t > a - 5000 && t < b)) continue;
    const on = ps.flatMap(p => { const a = p.acts.find(v => v.t0 + 1500 < t && v.t1 > t + 4000); return a && p.id !== was && can(p, t) ? [[p, a]] : []; }); if (!on.length) continue;
    const [p, a] = on[hash32('murmur', salt, t) % on.length]; was = p.id; L.push({ t, p, act: a.act });
  }
  return L;
}
// 抽人：salt＝班次；order(編號)：小的先抽
export const draw = (salt, list, n, order = () => 0) => list.map(id => [order(id), hash32('draw', salt, id), id]).toSorted((a, b) => a[0] - b[0] || a[1] - b[1]).slice(0, n).map(v => v[2]);
