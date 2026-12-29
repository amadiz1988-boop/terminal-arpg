// G8L-211 會走的漩渦：龍捲風、水龍捲、塵捲風走哪條路、多粗、哪一種長相（純算式，頁面和伺服器同一份；只看事件資料＋hash32，沒有現在時間、沒有亂數）。
// 數字的來源（影片網址、時間點、量到多少）在 docs/weather-funnel/README.md「真實量測」。比例尺：漏斗底寬 4 格≈真實常見的 50 公尺，所以每秒 1 格≈每秒 13 公尺（時速 47 公里，真實是 0～100 出頭）。
import { hash32 } from './odin-gfx-sky.mjs';
const TAU = Math.PI * 2, clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t, smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const PATH_MAX = 120; // 伺服器一條路線最多幾點（g211-nature-force/伺服器約定.md 第 3 版）
// secs 一趟走多久、gap 下一趟隔多久、most 一場最多幾趟、speed 每秒幾格、near 離觀賞點最近幾格、loop 擺線半徑、turn 消散前往左轉幾度、pull 吸人的半徑
export const WALKS = Object.freeze({
  tornado: Object.freeze({ secs: 170, gap: 60, most: 3, speed: Object.freeze([1, 1.4]), near: Object.freeze([6.5, 9.5]), loop: 1.5, turn: 75, pull: 9 }),
  spout: Object.freeze({ secs: 200, gap: 60, most: 3, speed: Object.freeze([0.35, 0.55]), near: Object.freeze([5.5, 6.5]), loop: 0.7, turn: 30, pull: 9, shore: 1.5 }), // near 從碼頭最後一格算起（event.pier＝觀賞點離那一格幾格）：中心永遠在海上，最近的時候離碼頭 5～7 格（底下那團水霧半徑約 4.7 格）；岸邊的人在吸力範圍裡，站在觀賞點的不在
  devil: Object.freeze({ secs: 70, gap: 25, most: 4, speed: Object.freeze([0.8, 1.5]), near: Object.freeze([2.5, 6]), loop: 0.8, turn: 50, pull: 2 }),
});
// 四種長相，每一趟抽一種。base／top 底部與頂端半徑（格，最粗的時候）、flare 往上張開的彎度、waist 腰身縮幾成、at 腰在多高、wind 塵土底盤的半徑、odds 幾成機會
export const BUILDS = Object.freeze({
  cone: Object.freeze({ base: 1.25, top: 11, flare: 1.15, waist: 0.1, at: 0.24, wind: 1.55, odds: 0.4 }), // 錐：上寬是下寬的 4～8 倍
  stove: Object.freeze({ base: 2.2, top: 6.6, flare: 1.35, waist: 0.2, at: 0.36, wind: 1.9, odds: 0.25 }), // 煙囪管：上下差不多，中段收腰、局部鼓起
  rope: Object.freeze({ base: 0.62, top: 6, flare: 1.7, waist: 0.12, at: 0.3, wind: 1.05, odds: 0.2 }), // 細繩
  wedge: Object.freeze({ base: 3.3, top: 13, flare: 0.95, waist: 0, at: 0.3, wind: 2.5, odds: 0.15 }), // 粗楔：寬度接近高度
});
const pick = u => { for (const [name, b] of Object.entries(BUILDS)) if ((u -= b.odds) < 0) return name; return 'cone'; };

// 一場事件會來幾趟；每一筆直接就是 installFunnel／installDebris 吃的事件（start、end 是這一趟的頭尾）。沒有路線的種類＝空的。
// event：{ id, kind, x, y（事件中心）, view: { x, y }（觀賞點）, phases: { peak, fade }, strength, side?（±1，指定從哪一邊走過去） }
const KIND = { waterspout: 'spout', dustdevil: 'devil' }, kindOf = k => KIND[k] ?? k; // 排程那邊的種類名 → 這裡的
const LEAD = 180000; // 第一趟：警戒最後 3 分鐘雲盤先轉
const kept = new Map();
export function funnelTrips(event) {
  const W = WALKS[kindOf(event?.kind)], from = event?.phases?.peak, to = event?.phases?.fade; if (!W || !(to > from)) return [];
  const key = [event.id, event.kind, event.x, event.y, event.view?.x, event.view?.y, from, to, event.side, event.pier, event.lane].join('|'); if (kept.has(key)) return kept.get(key);
  const span = (to - from) / 1000, n = Math.max(1, Math.min(W.most, Math.floor((span + W.gap) / (W.secs + W.gap)))), secs = Math.min(W.secs, span), rest = (span - n * secs) / n, out = [];
  for (let i = 0; i < n; i++) out.push(trip(event, W, i, from + Math.round((rest * (i + 0.5) + secs * i) * 1000), secs));
  if (kept.size >= 16) kept.delete(kept.keys().next().value);
  kept.set(key, Object.freeze(out)); return out;
}
function trip(event, W, i, start, secs) {
  const unit = (...p) => hash32('funnel', event.id, i, ...p) / 4294967296, N = Math.round(secs), view = event.view ?? { x: event.x - 11, y: event.y }, dx = event.x - view.x, dy = event.y - view.y, away = Math.hypot(dx, dy) || 1, n = [dx / away, dy / away];
  const near = mix(...W.near, unit('near')) + (W.shore ? event.pier ?? 13 : 0), side = (event.side ?? (unit('side') < 0.5 ? -1 : 1)) * (i % 2 ? -1 : 1), base = mix(...W.speed, unit('speed')), rate = TAU / mix(10, 14, unit('loop')), wave = unit('wave') * TAU, spin = unit('spin') * TAU, course = Math.atan2(n[0] * side, -n[1] * side), mid = Math.round(N * 0.47);
  // 速度：剛落地慢、成熟最快、消散又慢，中間快快慢慢；方向：緩緩彎，消散前往左轉（北半球）
  const pace = u => base * mix(0.45, 1, smooth(0.05, 0.3, u)) * mix(1, 0.7, smooth(0.78, 1, u)), step = t => { const u = t / N, v = pace(u) * (1 + 0.24 * Math.sin(t * TAU / 17 + wave)), a = course + 0.22 * Math.sin((t - mid) * TAU / 95) + W.turn * Math.PI / 180 * smooth(0.74, 0.97, u); return [Math.cos(a) * v, Math.sin(a) * v]; };
  const line = Array.from({ length: N + 1 }, () => [0, 0]); for (let t = mid + 1; t <= N; t++) { const v = step(t - 0.5); line[t] = [line[t - 1][0] + v[0], line[t - 1][1] + v[1]]; } for (let t = mid - 1; t >= 0; t--) { const v = step(t + 0.5); line[t] = [line[t + 1][0] - v[0], line[t + 1][1] - v[1]]; }
  const dots = line.map((p, t) => { const r = W.loop * smooth(0, 0.2, t / N) * (1 + 0.8 * smooth(0.8, 1, t / N)); return [view.x + n[0] * near + p[0] + r * Math.cos(t * rate + spin), view.y + n[1] * near + p[1] + r * Math.sin(t * rate + spin)]; }); // 小圈疊在直線上＝擺線：一下快、一下幾乎停住
  for (let k = 0; k < 6; k++) { const d = Math.min(...dots.map(p => Math.hypot(p[0] - view.x, p[1] - view.y))); for (const p of dots) { p[0] += n[0] * (near - d); p[1] += n[1] * (near - d); } } // 最近的那一刻剛好離觀賞點 near 格
  if (W.shore) for (const p of dots) { const a = (p[0] - view.x) * n[0] + (p[1] - view.y) * n[1] - near, over = W.shore * Math.log1p(Math.exp(a / W.shore)) - a; p[0] += n[0] * over; p[1] += n[1] * over; } // 岸線是直的：整條路線都留在 near 那條線外面，平滑貼過去，不會壓上碼頭或堤防
  if (event.lane) for (const p of dots) { const x = p[0] - view.x, y = p[1] - view.y, s = y * n[0] - x * n[1], a = x * n[0] + y * n[1] + 0.75 * (Math.sqrt(s * s + 36) - 6), b = event.lane * Math.tanh(s / event.lane); p[0] = view.x + n[0] * a - n[1] * b; p[1] = view.y + n[1] * a + n[0] * b; } // 兩邊停著船（event.lane＝左右各能用幾格）：不橫著走，改成從外海靠過來、在碼頭前回轉、再退回外海
  return Object.freeze({ id: `${event.id}.${i}`, kind: kindOf(event.kind), strength: event.strength ?? 1, start, end: start + N * 1000, pos: Object.freeze([event.x, event.y]), dots: Object.freeze(dots), near, build: kindOf(event.kind) === 'tornado' ? pick(unit('build')) : null, lead: kindOf(event.kind) === 'devil' || i ? 0 : LEAD, seed: unit('seed'), split: kindOf(event.kind) === 'tornado' && unit('split') < 0.45 ? 2 + Math.floor(unit('split', 1) * 2) : 0 });
}
// 這一刻走到哪（格）。點和點之間用平滑曲線，和伺服器的直線差不到半格；頭尾外面停在端點。
export function walkAt(trip, now) {
  const D = trip.dots, t = clamp((now - trip.start) / 1000, 0, D.length - 1), i = Math.min(D.length - 2, Math.floor(t)), f = t - i, a = D[Math.max(0, i - 1)], b = D[i], c = D[i + 1], d = D[Math.min(D.length - 1, i + 2)];
  return [0, 1].map(k => b[k] + 0.5 * f * (c[k] - a[k] + f * (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k] + f * (3 * (b[k] - c[k]) + d[k] - a[k]))));
}
// 粗細跟著一生變：成形細 → 成熟最寬 → 縮窄 → 細如繩
export const girth = u => mix(0.35, 1, smooth(0.05, 0.36, u)) * mix(1, 0.16, smooth(0.6, 0.88, u));
// 給伺服器的路線：[[毫秒, x, y, 半徑], …]。落地以後才有半徑，跟著粗細縮放
export function funnelPath(trip, radius, every = 3) {
  const N = trip.dots.length - 1, out = []; every = Math.max(every, Math.ceil(N / (PATH_MAX - 1)));
  for (let t = 0; ; t = Math.min(N, t + every)) { const u = t / N, live = smooth(0.1, 0.2, u) * smooth(0.99, 0.9, u); out.push([trip.start + t * 1000, ...trip.dots[t].map(v => Math.round(v * 10) / 10), Math.round(radius * live * mix(0.7, 1, girth(u)) * 10) / 10]); if (t === N) return out; }
}
// 吸力（g211-nature-force/DESIGN.md「龍捲風怎麼吸人」，伺服器同一組）：d 離中心幾格、R 這一刻的吸力半徑。範圍外＝null；near 0（邊緣）～1（快被捲走）；ms 沒在操作時每走一格幾毫秒；fight 自己走時每格時間乘幾倍；rest 自己停下多久後才再被吸（毫秒）；grab 捲走了
export const PULL = Object.freeze({ grab: 3, ms: Object.freeze([1000, 600]), fight: Object.freeze([1, 1.8]), lift: 2400, rest: 1500 });
export function pullAt(d, R) { if (!(d < R)) return null; const near = clamp((R - d) / Math.max(0.1, R - PULL.grab)); return { near, ms: mix(...PULL.ms, near), fight: mix(...PULL.fight, near), grab: d <= PULL.grab }; }
// odin-nature-force.mjs 的 tornado 那一格：每一趟拉一筆、捲一筆，中心跟著走
const drag = t => ({ act: 'pull', dir: 'in', walk: [...PULL.ms], fight: PULL.fight.map(v => Math.round(v * 100)), rest: PULL.rest, path: funnelPath(t, WALKS[t.kind].pull) });
// 水龍捲：同一套慢慢走過去、隨時走得開；中心在海上，伺服器只走到最後一格能走的地方（碼頭邊），所以沒有捲走
export const spoutForce = event => funnelTrips(event).map(drag);
export const tornadoForce = event => funnelTrips(event).flatMap(t => [drag(t), { act: 'carry', lift: PULL.lift, path: funnelPath(t, WALKS.tornado.pull).map(p => [p[0], p[1], p[2], p[3] > PULL.grab ? PULL.grab : 0]) }]);
// 塵捲風：走進兩格內被帶著走，每 5 秒往外甩一次；坐下、背風、三人擠一起就站得住（和沙塵暴同一套規則）
export const devilForce = (event, safe) => funnelTrips(event).flatMap(t => { const path = funnelPath(t, WALKS.devil.pull), out = [{ act: 'pull', dir: 'in', walk: [1000, 1000], safe, path }];
  for (let at = t.start + 12000; at < t.end - 10000 && out.length < 24; at += 5000) { const [x, y] = walkAt(t, at).map(Math.round); out.push({ act: 'gust', at, dir: 'out', r: 1, x, y, cells: 2, rest: 9000, safe }); } return out; });
// 這一刻在 (x, y) 離中心幾格（沒有漩渦＝無限遠）：觀賞落點到場前先問，要 ≥14
export const funnelGap = (event, now, x, y) => { const t = funnelTrips(event).find(t => now >= t.start && now < t.end); if (!t) return Infinity; const p = walkAt(t, now); return Math.hypot(p[0] - x, p[1] - y); };
// 夜裡碰到電線的藍青閃光（要不要用由接線決定：只在晚上、附近有城鎮）：每 7 秒一格、約四成會閃一次，一次約 1 秒，相鄰兩次至少隔 5 秒。回 { power 0～1, pos: [x, z]（漏斗腳）, rgb }，沒有＝null
export function funnelSpark(event, now) {
  const t = funnelTrips(event).find(t => now >= t.start && now < t.end), u = t && (now - t.start) / (t.end - t.start); if (!t || t.kind !== 'tornado' || u < 0.22 || u > 0.85) return null;
  const s = (now - t.start) / 1000, k = Math.floor(s / 7), at = hash32('funnel', event.id, 'spark', t.id, k) / 4294967296, x = s - k * 7 - at * 1; if (hash32('funnel', event.id, 'spark?', t.id, k) / 4294967296 > 0.4 || x < 0 || x > 1) return null;
  return { power: smooth(0, 0.12, x) * smooth(1, 0.45, x) * (0.88 + 0.12 * Math.sin(x * 40)), pos: walkAt(t, now), rgb: [0.3, 0.95, 1] };
}
// 還在外面、被捲起來的那一下：from 腳下、center 漏斗腳下（都是 [x, z]），t 0～2.4 → 身體在哪（height＝離地幾格）、轉幾度、mid 這個高度的柱子中心、ring 繞多大圈。先貼地被掃一圈，再繞著往上
// shape＝funnelShape()：貼著柱身外緣繞（柱子多粗、往哪歪照畫出來的那一根），轉到前面看得到人、轉到後面被柱子擋住；沒給就當成直的
export function carryAt(t, from, center, shape = null) { // 轉、高、翻都只往一個方向變，不回頭
  const k = clamp(t / (PULL.lift / 1000)), dx = from[0] - center[0], dz = from[1] - center[1], u = Math.min(1, t / 0.9), a = Math.atan2(dx, dz) + 0.25 * t + 5.5 * (0.9 * (u ** 3 - u ** 4 / 2) + Math.max(0, t - 0.9)), height = 14 * k ** 2.2, h = shape ? height / shape.H : 0, mid = shape?.axis(h) ?? center, ring = mix(Math.hypot(dx, dz), (shape?.radius(h) ?? 1.6) * 1.15 + 0.8, smooth(0, 0.7, k)); // 轉的方向和漏斗一樣；開頭的速度接得上原本走過去的速度，0.9 秒後固定一秒 5.5 弧度：約 1.7 秒轉回柱子前面，趕在塵土蓋住鏡頭（1.9 秒）以前
  return { x: mid[0] + Math.sin(a) * ring, z: mid[1] + Math.cos(a) * ring, height, roll: 1.35 * t * t, mid, ring };
}
