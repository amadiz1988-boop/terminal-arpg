// G8L-211 狩獵沉浸 camera-polish 3、4（使用者 12/22：主角整個入鏡、怪不擋住；剪接改成滑）的規則表：看得懂在打誰、主角不被切、每分鐘幾刀、低角度的佔比不變少、
// 怪物視角滑出來、遠程與洞穴。test-g211-odin-hunt-read.mjs 用它驗真程式、殺變異體；rule(導演)。
// 量法獨立於導演：投影自己算（針孔）、「誰蓋住誰」用怪的實際圖片大小（直接讀客戶端的 .spr/.act 量的：半寬、頂高）。改前的數字是同一把尺量 main 5ca539510。
import assert from 'node:assert/strict';
import { world, hunt } from './odin-hunt-rules.mjs';
import { caveWorld, caveHunt } from './odin-hunt-cave-rules.mjs';
import { motion } from './odin-hunt-rail-rules.mjs';
import * as REELS from '../../ops/ro-stack/dashboard/odin-strike-camera.mjs';

const DEG = Math.PI / 180;
// 圖有多大 [半寬, 頂高]（格）：波利、殭屍、骷髏、野狼、高崙；主角（含披風）站著、騎乘。走一格幾毫秒：rAthena db/re/mob_db.yml 的 WalkSpeed。
const SIZE = { 1002: [0.53, 1.06], 1015: [0.6, 2.07], 1076: [0.91, 2.24], 1013: [0.94, 1.5], 1040: [1.02, 3.11] }, WALK = { 1002: 400, 1015: 400, 1076: 200, 1013: 200, 1040: 300 };
const FOOT = [0.7, 2.6], MOUNT = [1.25, 3.4], RIDER = [1.6, 3.3], HUGE = [2.2, 4.5], MIX = [1002, 1015, 1076, 1013, 1040];
export const CASES = [['走路打波利', {}], ['大小混雜', { kinds: MIX }], ['騎乘', { kinds: MIX, hero: MOUNT }], ['弓手法師', { kinds: MIX, gap: 7 }]];
// 腳底在 p、大小 [半寬, 頂高] 的一張圖在畫面上的外框（−1～1 是畫面邊緣；圖永遠正對鏡頭、從腳底往上長）。
function boxOf(v, p, [w, top], aspect) {
  const dx = v.aim[0] - v.eye[0], dy = v.aim[1] - v.eye[1], dz = v.aim[2] - v.eye[2], l = Math.hypot(dx, dy, dz), f = [dx / l, dy / l, dz / l], g = Math.hypot(f[0], f[1]), r = [f[1] / g, -f[0] / g, 0], u = [-f[0] * f[2] / g, -f[1] * f[2] / g, g];
  const d = p.map((x, i) => x - v.eye[i]), z = d[0] * f[0] + d[1] * f[1] + d[2] * f[2]; if (z <= 0.5) return null;
  const k = z * Math.tan((v.fov / 2) * DEG), x = (d[0] * r[0] + d[1] * r[1]) / (k * aspect), y = (d[0] * u[0] + d[1] * u[1] + d[2] * u[2]) / k; return { x0: x - w / (k * aspect), x1: x + w / (k * aspect), y0: y - 0.1 / k, y1: y + top / k, z };
}
const cross = (b, x0, x1, y0, y1) => { const w = Math.min(x1, b.x1) - Math.max(x0, b.x0), h = Math.min(y1, b.y1) - Math.max(y0, b.y0); return w > 0 && h > 0 ? (w * h) / ((b.x1 - b.x0) * (b.y1 - b.y0)) : 0; };
const FULL = [-1, 1, -1, 1], inFrame = (b, see = FULL) => (b ? cross(b, ...see) : 0);
// a 站在 b 前面時蓋掉 b 幾成：圖填不滿外框，左右只算中間六成。
const over = (a, b) => { if (!a || !b || a.z >= b.z) return 0; const c = (a.x0 + a.x1) / 2, r = (a.x1 - a.x0) * 0.3; return cross(b, c - r, c + r, a.y0, a.y1); };
// 這些圖合起來蓋掉 b 幾成（b 上 10×10 點，看幾點被比它近的蓋住）。
function veiled(b, list) { if (!b) return 1; const near = list.filter(a => a && a.z < b.z).map(a => [(a.x0 + a.x1) / 2, (a.x1 - a.x0) * 0.3, a.y0, a.y1]); let n = 0; for (let i = 0; i < 100; i++) { const x = b.x0 + ((b.x1 - b.x0) * ((i % 10) + 0.5)) / 10, y = b.y0 + ((b.y1 - b.y0) * (Math.floor(i / 10) + 0.5)) / 10; if (near.some(([c, r, lo, hi]) => Math.abs(x - c) < r && y > lo && y < hi)) n++; } return n / 100; }
const bulky = b => { if (!b) return 0; const c = (b.x0 + b.x1) / 2, r = (b.x1 - b.x0) * 0.3, w = Math.min(1, c + r) - Math.max(-1, c - r), h = Math.min(1, b.y1) - Math.max(-1, b.y0); return w > 0 && h > 0 ? (w * h) / 4 : 0; }; // 一張圖自己（中間六成）占掉畫面幾成
// 看得懂＝主角整張圖九成以上在畫面裡、正在打的那隻七成以上在畫面裡（特別大的看得到下半身三格就算）、牠沒被蓋掉六成、主角沒被蓋掉四成。被切＝主角不到八成在畫面裡。
function judge(v, hero, H, foe, F, rest, a, see) {
  const h = boxOf(v, hero, H, a), f = boxOf(v, foe, F, a), near = rest.map(([p, s]) => boxOf(v, p, s, a)), hi = inFrame(h, see), seen = inFrame(boxOf(v, foe, [Math.min(F[0], 1.6), Math.min(F[1], 3)], a), see);
  return { cut: hi < 0.8, read: hi >= 0.9 && seen >= 0.7 && Math.max(over(h, f), ...near.map(m => over(m, f))) <= 0.6 && Math.max(over(f, h), ...near.map(m => over(m, h))) <= 0.4 };
}
// 九段：連戰、中等、單怪（3.9／5.2／9 秒一隻）× 空地、一路往東走、洞穴大廳，每段 4 分鐘。樣本小的話同一版會差 ±3%，看不出差別。gap 7＝弓手、法師，被打到的怪會走過來貼身（rAthena mob.cpp:1939-1988）。
const PLACES = [3900, 5200, 9000].flatMap(killMs => [{ killMs }, { killMs: killMs / 3, march: true, size: [2400, 400] }, { killMs, cave: true }]);
function stage(mod, place, { kinds = [1002], hero = FOOT, gap = 1.2, panels = 5 }, ms = 240000) {
  const c = place.cave ? caveWorld(true, 9) : null, o = { smooth: true, gap, chase: gap > 2 ? j => WALK[j] : null, ...place, body: j => (j === 'hero' ? hero : SIZE[j]) }, w = world(mod, { ...c, ...o }), snaps = [], frame = w.director.frame, mob = w.mob;
  w.cave = Boolean(c); w.panels = panels; w.mob = (id, x, y, job) => mob(id, x, y, job ?? kinds[id % kinds.length]);
  w.director.frame = t => { const r = frame.call(w.director, t); snaps.push(new Map([...w.mobs].map(([id, m]) => [id, [[...m.position], SIZE[m.job]]]))); return r; };
  w.director.set(true, w.tick); w.run(ms, c ? caveHunt(w, o) : hunt(w, o)); return { w, snaps };
}
// 一種情境跑九段，所有數字一起量：read／cut＝交手中（怪在身邊；遠程＝射程內）、不是離場與怪物視角的幀裡看得懂、主角被切的比例（分格時看主格露出來的那一塊）；cave＝洞穴三段的 read；cuts＝每分鐘幾刀硬切（畫面真的跳；整段都算）；leave＝弧與仰角環繞播完之後 [滑走、切走] 幾次；
// n8、n2a、sky、low＝佔非離場畫面幾成：仰角環繞、貼地弧、看得到地平線、「低機位（離地 ≤1.6 格）而且主角整個入鏡、看得到地平線」。
export function survey(mod, o = {}, places = PLACES) {
  const n = { all: 0, cut: 0, read: 0, cave: 0, inCave: 0, shot: 0, n8: 0, n2a: 0, sky: 0, low: 0 }, H = o.hero ?? FOOT, reach = o.gap > 2 ? o.gap + 1.5 : 2.5, leave = [0, 0]; let cuts = 0;
  for (const place of places) { const { w, snaps } = stage(mod, place, o); cuts += motion(w.frames).cutsPerMin / places.length;
    w.frames.forEach((f, i) => { if (!f.out || f.d.departing) return; const was = w.frames[i - 1]?.d.shot; if (/^N(8|2[ab])$/.test(was ?? '') && f.d.shot !== was) leave[f.out.cut ? 1 : 0]++; const v = f.out.main, main = f.out.comic?.panels[0], [x1, y1] = main ? [0, 1].map(k => Math.max(...main.poly.map(p => p[k]))) : [1, 1], [px, py] = main?.place ?? [0.5, 0.5], a = (w.aspect * x1) / y1, see = [-2 * px, 2 - 2 * px, 2 * py - 2, 2 * py],
        up = Math.atan2(v.aim[2] - v.eye[2], Math.hypot(v.aim[0] - v.eye[0], v.aim[1] - v.eye[1])) / DEG, sky = up + v.fov / 2 > 0;
      n.shot++; n.n8 += f.d.shot === 'N8'; n.n2a += f.d.shot === 'N2a'; n.sky += sky; n.low += sky && v.eye[2] - f.ground <= 1.6 && inFrame(boxOf(v, f.hero, H, a), see) >= 0.9;
      const m = snaps[i].get(f.d.foe); if (f.d.rig === 'D' || !m || Math.hypot(m[0][0] - f.hero[0], m[0][1] - f.hero[1]) > reach) return;
      const j = judge(v, f.hero, H, m[0], m[1], [...snaps[i]].filter(([id]) => id !== f.d.foe).map(([, x]) => x), a, see); n.all++; n.cut += j.cut; n.read += j.read; if (place.cave) { n.inCave++; n.cave += j.read; } }); }
  return { n: n.all, read: n.read / n.all, cut: n.cut / n.all, cave: n.cave / n.inCave, cuts, leave, ...Object.fromEntries(['n8', 'n2a', 'sky', 'low'].map(k => [k, n[k] / n.shot])) };
}
const pc = x => `${(100 * x).toFixed(1)}%`;
// 遠程（連戰、單怪、洞穴各一段）每次換到「不在畫面裡」的目標：鏡頭多久有動作（滑出去或切過去）。
export function reactions(mod) {
  const out = [];
  for (const place of [PLACES[0], PLACES[6], PLACES[2]]) { const { w, snaps } = stage(mod, place, { kinds: MIX, gap: 7, panels: 0 }); let foe = null, open = null;
    w.frames.forEach((f, i) => { const p = w.frames[i - 1]; if (!p) return;
      if (open && (f.d.cuts !== open.d.cuts || f.d.glides !== open.d.glides || f.d.departing || f.d.foe !== foe)) { if (!f.d.departing && f.d.foe === foe) out.push(f.at - open.at); open = null; }
      if (f.d.foe !== foe) { foe = f.d.foe; const m = snaps[i].get(foe); if (m && f.out && !f.d.departing && f.d.rig !== 'D' && Math.hypot(m[0][0] - f.hero[0], m[0][1] - f.hero[1]) > 3 && inFrame(boxOf(p.out.main, m[0], m[1], w.aspect)) < 0.3) open = { at: p.at, d: p.d }; } }); }
  return out.sort((a, b) => a - b);
}
// 遠程：站著打身邊那隻，等到 when 成立的那一刻目標換成 7 格外第 k 個方向的一隻（站著不動），回傳鏡頭過多久有動作（毫秒；5 秒都沒有＝Infinity）。
function react(mod, when, k) {
  const w = world(mod), a = k * 45 * DEG; w.pip = false; w.mob(50, 201.2, 200); w.director.set(true, w.tick); let next = 0, cut = 0, cuts = 0, shot = null, since = 0; const hit = id => t => { if (t >= next) { w.hit(1, id); next = t + 650; } };
  for (let i = 0; i < 1500; i++) { w.run(80, hit(50)); const { d } = w.frames.at(-1), s = d.shot.replace('G:', ''); if (d.cuts !== cuts) { cuts = d.cuts; cut = w.tick; } if (s !== shot) { shot = s; since = w.tick; } if (w.tick > 20000 && when({ sinceCut: w.tick - cut, age: w.tick - since, shot, slide: d.shot !== shot })) break; }
  w.kill(50); w.mob(51, 200 + Math.sin(a) * 7, 200 + Math.cos(a) * 7); w.run(400); const { d } = w.frames.at(-1), at = w.tick; next = 0; w.run(5000, hit(51)); return (w.frames.find(f => f.at > at && (f.d.cuts !== d.cuts || f.d.glides !== d.glides))?.at ?? Infinity) - at;
}
// 諸神黃昏斷界演一招：真的導演＋真的包裝層。可以斬 2 秒 → 按下 → 1.2 秒後定格 6 秒（不畫，世界照走照打）→ 跳數字 4.5 秒（圍著的一群都死了）→ 走，再看 4 秒。回傳每一幀 { ph 階段, ms 進這一段多久, seen 主角露出幾成, shot, step 鏡頭這一幀的位移 }。
function strikes(mod, reels, { hero, seed }) {
  let swung = -1e9, ph = null, at = 0, next = 14000 + seed * 1700, id = 9000, past = null; const size = () => [hero[0] + Math.max(0, 0.35 - (w.tick - swung) / 2000), hero[1]], out = []; // 揮手時圖馬上變寬、每秒縮回半格
  const w = world(mod, { smooth: true, body: j => (j === 'hero' ? size() : SIZE[j]) }), reel = reels.createReel({ now: () => w.tick, hero: () => w.hero.position, bring: v => mod.bring(v, w.hero.position, size(), w.aspect) }), hit = w.hit; w.hit = (...a) => { swung = w.tick; hit(...a); }; w.director = reel.wrap(w.director);
  const step = hunt(w, { smooth: true }); w.director.set(true, w.tick);
  while (w.tick < 720000) { w.tick += 16; const t = w.tick, go = p => { ph = p; at = t; }; w.pip = w.pov = !reel.busy(); w.panels = reel.busy() ? 0 : 5; step(t);
    if (!ph && t >= next && !reel.away()) { go('可以斬'); reel.ready(true); const h = w.hero.position; for (let i = 0; i < 12; i++) w.mob(++id, h[0] + Math.cos(i * 2.4 + seed) * (2.5 + (i % 5)), h[1] + Math.sin(i * 2.4 + seed) * (2.5 + (i % 5)), MIX[i % 5]); }
    else if (ph === '可以斬' && t - at >= 2000) { go('按下'); reel.stop(); } else if (ph === '按下' && t - at >= 1200) { go('定格'); reel.froze(); } else if (ph === '定格' && t - at >= 6000) { go('數字'); past = null; for (const k of [...w.mobs.keys()]) if (k >= 9000) w.kill(k); }
    else if (ph === '數字' && t - at >= 4500) { go('接回'); reel.ready(false); reel.go(); } else if (ph === '接回' && t - at >= 4000) { ph = null; next = t + 9000; }
    if (ph === '定格') continue; const s = w.director.frame(t), v = s?.main; if (!v) continue; const step3 = past && !s.cut ? v.eye.map((x, i) => x - past[i]) : null; past = [...v.eye];
    if (ph) out.push({ ph, ms: t - at, seen: inFrame(boxOf(v, w.hero.position, hero, w.aspect)), shot: w.director.diagnostics(t).shot, busy: reel.busy(), step: step3 }); }
  return out;
}
// 一群怪圍上來站著不走（正式站 R88 第 14 張：一隻怪貼在鏡頭前，整個畫面都是牠）：主角身邊一直有 30 隻、各停在 1.1～4.7 格的地方，照打照走。fierce＝牠們輪流打主角（圍毆＝出事，回主機）。
// blob＝一隻怪（中間六成）占掉畫面四成以上；hidden＝主角被所有的怪合起來蓋到只剩頭（七成五；兩三隻各擋一半也算）；各記佔幾成時間、最久連續幾毫秒（兩種混著算）。不算離場與怪物視角。
export function swarm(mod, fierce, seed, ms = 480000) {
  const w = world(mod, { smooth: true, body: j => (j === 'hero' ? FOOT : SIZE[j]) }), step = hunt(w, { smooth: true }), ring = new Map(), n = { all: 0, blob: 0, hidden: 0, most: 0 }, frame = w.director.frame; let id = 7000, next = 0, run = 0;
  w.director.frame = t => { const r = frame.call(w.director, t), d = w.director.diagnostics(t), h = w.hero.position; if (!r || d.departing || d.rig === 'D') { run = 0; return r; } const H = boxOf(r.main, h, FOOT, w.aspect), near = [...w.mobs.values()].map(m => boxOf(r.main, m.position, SIZE[m.job], w.aspect)), blob = Math.max(...near.map(bulky)), hidden = veiled(H, near);
    n.all++; n.blob += blob >= 0.4; n.hidden += hidden >= 0.75; run = blob >= 0.4 || hidden >= 0.75 ? run + 16 : 0; n.most = Math.max(n.most, run); return r; };
  w.panels = 5; w.director.set(true, w.tick); w.run(ms, t => { step(t); const h = w.hero.position;
    for (const k of ring.keys()) { const m = w.mobs.get(k); if (!m || Math.hypot(m.position[0] - h[0], m.position[1] - h[1]) > 16) { w.mobs.delete(k); ring.delete(k); } }
    while (ring.size < 30) { const a = id * 2.4 + seed, d = 5 + (id % 7); w.mob(++id, h[0] + Math.cos(a) * d, h[1] + Math.sin(a) * d, MIX[id % 5]); ring.set(id, 1.1 + (id % 9) * 0.45); }
    for (const [k, stop] of ring) { const m = w.mobs.get(k), dx = h[0] - m.position[0], dy = h[1] - m.position[1], d = Math.hypot(dx, dy), s = Math.min(16 / 300, d - stop) / (d || 1); if (s > 0) m.position = [m.position[0] + dx * s, m.position[1] + dy * s, 0]; }
    if (fierce && t >= next) { next = t + 280; w.event({ e: 'act', s: [...ring.keys()][((t / 280) | 0) % 5], t: 1, ty: 0 }); } });
  return { blob: n.blob / n.all, hidden: n.hidden / n.all, most: n.most };
}
// 一隻怪站到鏡頭前面不走：side 0＝正前方蓋住主角（兩邊是牆的窄通道、高崙），1＝偏一邊、沒蓋住誰，但占掉四成五以上的畫面（空地、直式橫式各半、含一種大隻的），2＝被三隻圍毆（出事，高位鏡），大隻的貼在主角旁邊、鏡頭那一側。24 個時刻，各過多久（毫秒）才換到看得到主角、牠也沒塞滿的畫面。
export function parked(mod, side) {
  const out = [];
  for (let k = 0; k < 24; k++) { const w = world(mod, { smooth: true, walkable: side === 0 ? (x, y) => Math.abs(Math.round(y) - 200) < 4 : () => true, body: j => (j === 'hero' ? FOOT : j === 1 ? HUGE : SIZE[j]) }); let next = 0; const hit = t => { if (t < next) return; w.hit(1, 7); next = t + 650; if (side === 2) for (const id of [7, 8, 9]) w.hit(id, 1); }; w.pip = false; if (side === 1 && k % 2) w.aspect = 2.16; w.mob(7, 201.2, 200); w.director.set(true, w.tick); w.run(6000 + k * 1700, hit);
    const bad = (v, p, s) => bulky(boxOf(v, p, s, w.aspect)) >= 0.4 || over(boxOf(v, p, s, w.aspect), boxOf(v, w.hero.position, FOOT, w.aspect)) >= 0.75; let spot = null;
    for (let i = 0; i < 400 && !spot; i++) { w.run(48, hit); const f = w.frames.at(-1), v = f.out.main; if (side < 2 && (/^G:|^N[56]|N2b/.test(f.d.shot) || v.eye[2] > 6)) continue; const h = f.hero, l = Math.hypot(h[0] - v.eye[0], h[1] - v.eye[1]), a = [(h[0] - v.eye[0]) / l, (h[1] - v.eye[1]) / l], H = boxOf(v, h, FOOT, w.aspect), E = boxOf(v, w.mobs.get(7).position, SIZE[1002], w.aspect);
      const at = (go, q) => [v.eye[0] + a[0] * go + a[1] * q, v.eye[1] + a[1] * go - a[0] * q, 0]; if (side !== 1) { spot = side ? [at(l - 1.4, 0), 1, HUGE] : [at(1.7, 0), 1040, SIZE[1040]]; break; }
      for (const [job, s] of [[1, HUGE], ...MIX.map(j => [j, SIZE[j]])]) for (let go = 1; go <= 6 && !spot; go += 0.5) for (let q = -2.5; q <= 2.5 && !spot; q += 0.25) { const b = boxOf(v, at(go, q), s, w.aspect); if (bulky(b) >= 0.45 && over(b, H) <= 0.3 && over(b, E) <= 0.4) spot = [at(go, q), job, s]; } }
    if (!spot) continue; w.mob(900, spot[0][0], spot[0][1], spot[1]); const from = w.tick; w.run(16000, hit); const g = w.frames.find(f => f.at > from && !bad(f.out.main, spot[0], spot[2])); out.push((g?.at ?? w.tick) - from); }
  return out.sort((x, y) => x - y);
}
// 耐打的怪（一隻打 40 秒）、每幾格一顆石頭：看不懂在打誰（主角沒整個入鏡、怪不在畫面裡、或一個蓋住另一個）最久連續幾毫秒。
export function stuckBlind(mod, every, hero, ms = 900000) {
  const rock = (x, y) => !(Math.round(x) % every === 0 && Math.round(y) % every === 0), { w, snaps } = stage(mod, { killMs: 40000, walkable: rock }, { kinds: MIX, hero }, ms); let run = 0, most = 0;
  w.frames.forEach((f, i) => { const m = snaps[i].get(f.d.foe), v = f.out?.main; if (!v || f.d.departing || f.d.rig === 'D') { run = 0; return; } const h = boxOf(v, f.hero, hero, w.aspect), e = m && Math.hypot(m[0][0] - f.hero[0], m[0][1] - f.hero[1]) < 2.5 ? boxOf(v, m[0], m[1], w.aspect) : null;
    run = inFrame(h) < 0.75 || (e && (inFrame(e) < 0.5 || over(e, h) > 0.45 || over(h, e) > 0.6)) ? run + 16 : 0; most = Math.max(most, run); }); return most;
}
// 看穿地面：近裁面是 1 格，畫面下半部哪一條視線在一格之內就碰到地面，那一塊地就被裁掉、露出底色。回傳被裁掉的面積佔畫面幾成（下半部 12 條 × 5 點）。
function holeOf(v, ground, aspect) {
  const d0 = v.aim.map((x, i) => x - v.eye[i]), l = Math.hypot(...d0), f = d0.map(x => x / l), g = Math.hypot(f[0], f[1]), r = [f[1] / g, -f[0] / g, 0], u = [-f[0] * f[2] / g, -f[1] * f[2] / g, g], k = Math.tan((v.fov / 2) * DEG); let n = 0;
  for (let j = 0; j < 12; j++) for (let i = -2; i <= 2; i++) { const d = [0, 1, 2].map(q => f[q] + r[q] * i * 0.45 * k * aspect + u[q] * (j / 12 - 1) * k); if ([0.25, 0.4, 0.55, 0.7, 0.85, 1].some(s => v.eye[2] + d[2] * s < ground(v.eye[0] + d[0] * s, v.eye[1] + d[1] * s))) n++; }
  return n / 120;
}
// 離場的小視窗：主角四周站著 many 隻怪，小視窗裡他被擋掉一半以上的時間比例（小視窗的寬高比 0.657）。
function pipShaded(mod, many) {
  let n = 0, bad = 0; const w = world(mod, { smooth: true, body: j => (j === 'hero' ? FOOT : SIZE[j]) }), step = hunt(w, { smooth: true }), ring = new Map(), frame = w.director.frame; let id = 7000;
  w.director.frame = t => { const r = frame.call(w.director, t); if (r?.pip && r.pipAlpha === 1) { n++; bad += veiled(boxOf(r.pip, w.hero.position, FOOT, 0.657), [...w.mobs.values()].map(m => boxOf(r.pip, m.position, SIZE[m.job], 0.657))) >= 0.5; } return r; };
  w.panels = 5; w.director.set(true, w.tick); w.run(480000, t => { step(t); const h = w.hero.position; for (const k of ring.keys()) { const m = w.mobs.get(k); if (!m || Math.hypot(m.position[0] - h[0], m.position[1] - h[1]) > 16) { w.mobs.delete(k); ring.delete(k); } }
    while (ring.size < many) { const a = id * 2.4, d = 5 + (id % 7); w.mob(++id, h[0] + Math.cos(a) * d, h[1] + Math.sin(a) * d, MIX[id % 5]); ring.set(id, 1.1 + (id % 9) * 0.45); }
    for (const [k, stop] of ring) { const m = w.mobs.get(k), dx = h[0] - m.position[0], dy = h[1] - m.position[1], d = Math.hypot(dx, dy), s = Math.min(16 / 300, d - stop) / (d || 1); if (s > 0) m.position = [m.position[0] + dx * s, m.position[1] + dy * s, 0]; } });
  return { n, bad: bad / n };
}
export const READ_RULES = [
  ['看得懂在打誰 ≥75%、主角被切 ≤7%、硬切 ≤2.5 刀／分，仰角環繞與低機位不比改前少（工作單第 3、4 項）：走路打波利、大小混雜、騎乘、弓手法師，各九段', mod => {
    // 改前（同一把尺）：看得懂 67／56／36／47%、被切 10／11／31／5%、每分鐘 4.9／4.9／4.9／4.3 刀；仰角環繞 12.0%、貼地弧 2.0%、低機位 45.2%、看得到地平線 85.1%、洞穴看得懂 55%
    // 仰角環繞的門檻 10.5%：同一版換一組節奏會差 ±1.5%；45 種節奏的大樣本 改前 12.1、現在 12.2（欠很多也不准切進去的話 9.2）
    const sum = { n8: 0, n2a: 0, sky: 0, low: 0, cave: 0 }, leave = [0, 0];
    for (const [name, o] of CASES) { const r = survey(mod, o); leave[0] += r.leave[0]; leave[1] += r.leave[1]; for (const k in sum) sum[k] += r[k] / CASES.length; assert.ok(r.n > 60000, `${name}：前提，交手中 ${r.n} 幀`);
      assert.ok(r.read >= 0.75, `${name}：看得懂在打誰只有 ${pc(r.read)}`); assert.ok(r.cut <= 0.07, `${name}：主角被切 ${pc(r.cut)}`); assert.ok(r.cuts <= 2.5, `${name}：每分鐘 ${r.cuts.toFixed(2)} 刀`); }
    assert.ok(sum.n8 >= 0.105 && sum.n2a >= 0.015, `仰角環繞 ${pc(sum.n8)}、貼地弧 ${pc(sum.n2a)}`); assert.ok(sum.low >= 0.45, `低機位而且主角整個入鏡、看得到地平線只有 ${pc(sum.low)}`); assert.ok(sum.sky >= 0.8, `看得到地平線 ${pc(sum.sky)}`);
    assert.ok(leave[1] <= (leave[0] + leave[1]) * 0.12, `弧與仰角環繞播完之後切走 ${leave[1]} 次、滑走 ${leave[0]} 次：沒有先留著找滑的路`);
    assert.ok(sum.cave >= 0.75, `洞穴裡看得懂的平均只有 ${pc(sum.cave)}`);
  }],
  ['怪群不塞滿畫面（中控 12/23；正式站 R88：一隻怪貼在鏡頭前，整個畫面都是牠）：一隻怪站到鏡頭前面——正前方蓋住主角、偏一邊占掉半個畫面、圍毆時大隻的擋在高位鏡那一側——2.6 秒內就換到看得到主角的畫面；30 隻圍著主角站著不走，塞滿、或合起來把主角蓋到只剩頭，連續不超過 3.6 秒（會打主角時 4.5 秒）；四面八方都被大怪擋住時不會一直切到同一個方位', mod => {
    // 改前（同一把尺）：正前方最久 8.0 秒、偏一邊 14.4 秒；30 隻圍著時一隻怪占畫面四成以上 30～37%、主角被蓋到只剩頭 52～58%，連續最久 25～28 秒，會打主角時 18 秒
    for (const [side, name] of ['正前方', '偏一邊', '圍毆時擋住高位鏡'].entries()) { const r = parked(mod, side); assert.ok(r.length >= 12, `${name}：前提，量到 ${r.length} 次`); assert.ok(r.at(-1) <= 2600, `${name}：最久 ${(r.at(-1) / 1000).toFixed(1)} 秒才看得到主角（中位 ${(r[r.length >> 1] / 1000).toFixed(1)}）`); }
    for (const fierce of [false, true]) { const r = swarm(mod, fierce, 0); assert.ok(r.most <= (fierce ? 4500 : 3600), `${fierce ? '會打主角' : '不打主角'}的 30 隻：連續 ${(r.most / 1000).toFixed(1)} 秒塞滿畫面或蓋住主角`); assert.ok(r.blob <= 0.06 && r.hidden <= 0.08, `一隻怪占畫面四成以上 ${pc(r.blob)}、主角被蓋住 ${pc(r.hidden)}`); }
    { const r = pipShaded(mod, 30); assert.ok(r.n > 3000, `前提：小視窗開了 ${r.n} 幀`); assert.ok(r.bad <= 0.7, `離場的小視窗裡主角被怪擋掉一半以上的時間 ${pc(r.bad)}`); } // 實量 52%；小視窗不看怪的話 95%
    { const w = world(mod, { smooth: true, body: j => (j === 'hero' ? FOOT : SIZE[j]) }); let next = 0; w.mob(7, 201.2, 200); for (let i = 0; i < 14; i++) { const a = (i / 14) * 2 * Math.PI, r = 1.2 + (i % 3) * 0.5; w.mob(100 + i, 200 + Math.cos(a) * r, 200 + Math.sin(a) * r, 1040); }
      w.director.set(true, w.tick); w.run(60000, t => { if (t < next) return; next = t + 500; w.hit(1, 7); for (const id of [100, 101, 102]) w.hit(id, 1); }); const cuts = w.frames.filter((f, i) => i && f.out?.cut).length; assert.ok(cuts <= 3, `四面八方都被擋住、哪個方位都一樣，一分鐘還切了 ${cuts} 刀`); }
  }],
  ['減少動態的玩家（不滑、只能切）：換鏡一樣要離上一刀滿 24 秒，四種節奏平均每分鐘 ≤7 刀（改前 16）；他走到畫面外、露出不到七成五，半秒多就切回來（最久 ≤1.2 秒，實量 0.5；不管的話 8 秒）', mod => {
    let cuts = 0; for (const killMs of [2700, 4500, 7500, 8100]) { const w = world(mod, { smooth: true, body: j => (j === 'hero' ? RIDER : [0.9, 2.2]) }); w.reduced = true; w.director.set(true, w.tick); w.run(300000, hunt(w, { smooth: true, killMs })); let run = 0, most = 0;
      for (const f of w.frames) { run = f.out && f.d.rig !== 'D' && inFrame(boxOf(f.out.main, f.hero, RIDER, w.aspect)) < 0.75 ? run + 16 : 0; most = Math.max(most, run); } cuts += w.frames.at(-1).d.cuts / 20; assert.ok(most <= 1200, `每 ${killMs / 1000} 秒一隻：主角連續 ${(most / 1000).toFixed(1)} 秒露出不到七成五`); }
    assert.ok(cuts <= 7, `每分鐘 ${cuts.toFixed(1)} 刀`);
  }],
  ['要切但現在還不能切（剛出手、十秒三刀切滿了）就等，不是每一格都重找一遍（找一次要試幾十個機位，手機會發熱）：主角一直被地物擋住時每秒最多找 6 次（實量 2.3；每格重找 31）', mod => {
    const w = world(mod, { smooth: true }), list = w.mobs[Symbol.iterator].bind(w.mobs); let n = 0; w.mobs[Symbol.iterator] = () => { n++; return list(); }; w.pip = false; w.blocked = true; w.director.set(true, w.tick); w.run(60000, hunt(w, { smooth: true }));
    const more = (n - w.frames.length) / 2 / 60; assert.ok(more > 0.5 && more <= 6, `每秒找 ${more.toFixed(1)} 次`); // 每格本來就問一次怪的清單，找一次機位多問兩次
  }],
  ['耐打的怪（一隻打 40 秒）、每 4～5 格一顆石頭：看不懂在打誰最久 10 秒——滿 8 秒還找不到滑的路就用切的，不等離上一刀滿 24 秒（實量最久 8.7 秒、改前 52～76 秒）', mod => {
    for (const every of [4, 5]) for (const [name, hero] of [['徒步', FOOT], ['騎乘', MOUNT]]) { const ms = stuckBlind(mod, every, hero); assert.ok(ms <= 10000, `每 ${every} 格一顆石頭、${name}：連續 ${(ms / 1000).toFixed(1)} 秒看不懂在打誰`); }
  }],
  ['高位鏡一切過去主角整個人就在畫面裡（出事時；怪離得遠、只有側面看得過去也一樣）：直式裝不下離六格的兩個人，看正中間的話他被擠到框外、馬上又判成看不到、又切', mod => {
    for (const gap of [2, 4, 6, 8]) { const w = world(mod, { tops: (x, y) => (x < 194 || x > 206 + gap ? 25 : 0) }); w.pip = false; w.mob(7, 200 + gap, 200); w.director.set(true, w.tick); let next = 0; const hit = t => { if (t >= next) { w.hit(1, 7); next = t + 650; } }; w.run(3000, hit); w.hp = 0.1; w.run(3000, hit);
      const f = w.frames.find(q => q.d.shot === 'N4-high'); assert.ok(f, `隔 ${gap} 格：前提，出事切到高位鏡`); assert.ok(inFrame(boxOf(f.out.main, f.hero, FOOT, w.aspect)) >= 0.99, `隔 ${gap} 格：切過去第一幀主角只露 ${pc(inFrame(boxOf(f.out.main, f.hero, FOOT, w.aspect)))}`); }
  }],
  ['四周有柱子（格子看不出來，只有原廠的遮擋查詢知道），洞穴裡站著打：記得哪個方向剛被擋過，不在兩根柱子之間一直切——八種缺口方向，各一分鐘最多 28 刀、被擋著的時間不到一半（實量 20 刀、33%；不記的話 45 刀、73%）', mod => {
    for (let k = 0; k < 8; k++) { const w = world(mod, { smooth: true }), open = k * 45 * DEG; let next = 0, hid = 0, n = 0; w.cave = true; w.pip = false; w.mob(7, 201.2, 200); w.director.set(true, w.tick);
      w.run(60000, t => { if (t >= next) { w.hit(1, 7); next = t + 650; } const e = w.frames.at(-1)?.out?.main.eye; if (!e) return; w.blocked = Math.cos(Math.atan2(e[0] - 200, e[1] - 200) - open) < Math.cos(50 * DEG); n++; hid += w.blocked; });
      const { cuts } = w.frames.at(-1).d; assert.ok(cuts <= 28 && hid / n < 0.5, `缺口在 ${k * 45} 度：一分鐘 ${cuts} 刀、${pc(hid / n)} 的時間被擋著`); }
  }],
  ['起伏地上不看穿地面（貼地弧、反打、離場回程）：畫面下緣露出底色（≥2% 畫面）的時間 ≤1%、不是離場的鏡頭最多不到 8% 的畫面（真地形實量 0.2%、4%；離場受速度上限管，陡坡上偶爾慢一點才抬起來；改前貼地弧 14% 的時間、最多半個畫面）', mod => {
    const hills = (x, y) => 2.2 * Math.sin(x / 3.1) * Math.cos(y / 3.7) + 3 * Math.sin(x / 19); let all = 0, seen = 0, most = 0;
    for (const aspect of [0.46, 2.16]) { const w = world(mod, { smooth: true, ground: hills, body: j => (j === 'hero' ? FOOT : SIZE[1002]) }); w.aspect = aspect; w.director.set(true, w.tick); w.run(420000, hunt(w, { smooth: true, killMs: 5200 }));
      w.frames.forEach((f, i) => { if (i % 5 || !f.out || f.d.shot === 'N6') return; const a = holeOf(f.out.main, hills, aspect); all++; seen += a >= 0.02; if (!f.d.departing) most = Math.max(most, a); }); }
    assert.ok(seen / all <= 0.01 && most < 0.08, `看得到洞 ${pc(seen / all)} 的時間、最大 ${pc(most)} 的畫面`);
  }],
  ['圖的外框、落在畫面裡幾成、誰蓋住誰（純函式）：近的蓋遠的才算、圖填不滿外框所以左右只算中間六成；站到鏡頭後面沒有外框；原廠像素外框換成格（波利 37×30 像素＝半寬 0.53、頂高 1.06 格），揮手馬上變大、每秒縮半格', mod => {
    const size = mod.spriteSize({ x1: -18.5, x2: 18.5, y1: 30, y2: -7 }, 5, 5, false), hero = mod.spriteSize({ x1: -17.5, x2: 17.5, y1: 61, y2: -5 }, 5, 5, true); [[size[0], 0.529], [size[1], 1.057], [hero[0], 0.7], [hero[1], 2.593]].forEach(([a, b], i) => assert.ok(Math.abs(a - b) < 0.001, `圖的大小第 ${i} 個：${a}，應為 ${b}`));
    const wide = { x1: -35, x2: 35, y1: 60, y2: -7 }, small = { x1: -18.5, x2: 18.5, y1: 30, y2: -7 }, up = mod.spriteSize(wide, 5, 5, false, [...size], 16), down = mod.spriteSize(small, 5, 5, false, [...up], 500), rest = mod.spriteSize(small, 5, 5, false, [...up], 5000), mine = [...up]; assert.equal(mod.spriteSize(small, 5, 5, false, mine, 500), mine, '寫回同一個陣列：每個角色每格都量，不每次配新的'); assert.ok(Math.abs(up[0] - 1) < 1e-9 && Math.abs(down[0] - 0.75) < 1e-9 && Math.abs(rest[0] - size[0]) < 1e-9, `揮手：${up[0]} → 半秒後 ${down[0]} → 5 秒後 ${rest[0]}`);
    const v = { eye: [0, -10, 1], aim: [0, 0, 1], fov: 90 }, at = (x, y, s = [1, 2], a = 1) => mod.frameBox(v, [x, y, 0], s, a), same = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-9, `${what}：${a}，應為 ${b}`), b = at(0, 0), front = at(0, -5);
    same(b.x0, -0.1, '左'); same(b.x1, 0.1, '右'); same(b.y1, 0.1, '頂（腳在地平線下 0.1、圖高 0.2）'); same(at(0, 0, [1, 2], 0.5).x1, 0.2, '直式畫面左右佔兩倍'); assert.equal(at(0, -10), null, '站在鏡頭上沒有外框');
    assert.equal(mod.part(b), 1); same(mod.part(at(10, 0)), 0.5, '一半在畫面外'); assert.equal(mod.part(at(12, 0)), 0); assert.equal(mod.part(null), 0); same(mod.part(b, { x0: 0, x1: 1, y0: -1, y1: 1 }), 0.5, '指定的框');
    assert.equal(mod.covers(front, b), 1, '同樣大、近一半距離：整個蓋住'); assert.equal(mod.covers(b, front), 0, '遠的蓋不到近的'); same(mod.covers(at(1, -5), b), 0.1, '近的那張站開一格：只有中間六成那一塊碰到'); assert.equal(mod.covers(at(2, -5), b), 0); assert.equal(mod.covers(null, b), 0);
  }],
  ['隔著打（弓手、法師）：打到不在畫面裡的怪，鏡頭馬上有動作——一半以上的時候不到四分之一秒（出手後 150 毫秒內不切），不是先等 0.4 秒、也不是一直等到能滑；法師一開始唱咒語就算', mod => {
    const r = reactions(mod); assert.ok(r.length >= 40, `前提：換到畫面外的目標 ${r.length} 次`); const in_ = ms => r.filter(x => x <= ms).length / r.length; assert.ok(in_(250) >= 0.5 && in_(1000) >= 0.7, `四分之一秒內有動作的只有 ${pc(in_(250))}、一秒內 ${pc(in_(1000))}`); // 實量 58%、76%（樣本 59 次）；先等 0.4 秒的話 7%、正在滑的不准馬上改道 45%
    // 上一刀已經超過 24 秒：滑得過去就滑，滑不過去就把那一刀用在這裡；正在播巡迴弧：不必硬轉完（剛切進弧，不准再切一刀，所以要等有路可以滑；硬轉完的話 5 秒內都沒動作）
    const free = Array.from({ length: 8 }, (_, k) => react(mod, x => x.sinceCut >= 24200 && !x.slide && x.age > 1500 && !/^N[268]/.test(x.shot), k)); assert.ok(free.filter(ms => ms <= 250).length >= 6, `離上一刀很久了，換到 7 格外的目標，八個方向的反應：${free.join('、')} 毫秒`);
    const arc = Array.from({ length: 8 }, (_, k) => react(mod, x => /^N2/.test(x.shot) && x.age > 500, k)); assert.ok(arc.every(ms => ms <= 4000) && arc.filter(ms => ms <= 1500).length >= 4, `正在播巡迴弧時換到 7 格外的目標，八個方向的反應：${arc.join('、')} 毫秒`);
    // 唱咒語的 2.5 秒裡沒有打中任何東西：三種時機 × 八個方向（牠站在 7 格外），一半以上鏡頭有動作（實量 18／24；等打中才算的話 0／24）
    let moved = 0; for (const ms of [33000, 41000, 52000]) for (let k = 0; k < 8; k++) { const w = world(mod), a = k * 45 * DEG; w.mob(50, 201.2, 200); w.director.set(true, w.tick); let next = 0; w.run(ms, t => { if (t >= next) { w.hit(1, 50); next = t + 650; } }); w.kill(50); w.mob(51, 200 + Math.sin(a) * 7, 200 + Math.cos(a) * 7); w.run(400);
      const d0 = w.frames.at(-1).d; w.event({ e: 'cast', s: 1, t: 51 }); w.run(2500); const d1 = w.frames.at(-1).d; if (d1.cuts !== d0.cuts || d1.glides !== d0.glides) moved++; }
    assert.ok(moved >= 12, `開始唱咒語之後 2.5 秒內鏡頭有動作的只有 ${moved}／24`);
  }],
  ['諸神黃昏斷界（中控 12/23；正式站 R85：按下那一刻主角剛好在框外，整招演完約 4 秒只有草地）：按下 0.9 秒後到跳完數字，主角一直看得到；接回的 2.5 秒九成五以上看得到、不跳；可以斬到接回之前沒有怪物視角；揮手不讓鏡頭一頓一頓', (mod, reels = REELS) => {
    // 正式站那一版（舊導演＋舊包裝層，tools/strike-hero.mjs 同一個劇本）：停著時看得到主角 85%／78%、接回的 2.5 秒 71%／61%；徒步 46 刀有 8 刀、騎乘 11 刀連續 1 秒以上看不到，最久 5.9 秒；接回那一幀最多跳 5.3 格
    for (const [name, hero] of [['徒步', FOOT], ['騎乘', MOUNT]]) { const all = [0, 1].flatMap(seed => strikes(mod, reels, { hero, seed })), held = all.filter(f => (f.ph === '按下' && f.ms >= 900) || f.ph === '數字'), back = all.filter(f => f.ph === '接回' && f.ms <= 2500 && !/N6/.test(f.shot)), share = list => list.filter(f => f.seen >= 0.75).length / list.length;
      assert.ok(held.length > 12000 && back.length > 5000, `${name}：前提，停著 ${held.length} 幀、接回 ${back.length} 幀`); assert.ok(share(held) >= 0.995 && held.every(f => f.seen >= 0.5), `${name}：停著時主角看得到的時間 ${pc(share(held))}、最少只露 ${pc(Math.min(...held.map(f => f.seen)))}`); assert.ok(share(back) >= 0.95, `${name}：接回的 2.5 秒主角看得到的時間 ${pc(share(back))}`);
      assert.ok(all.every(f => !f.busy || !/^N6$/.test(f.shot) || f.ph === '可以斬'), `${name}：接回之前進了怪物視角`);
      const jolt = (list, most, what) => list.forEach((f, i) => { const p = list[i - 1]; if (!p?.step || !f.step || f.ph !== p.ph || f.ms - p.ms !== 16) return; const j = Math.hypot(...f.step.map((x, k) => x - p.step[k])); assert.ok(j <= most, `${name}：${what}，鏡頭相鄰兩幀差 ${j.toFixed(2)} 格（${f.ph} ${f.ms} 毫秒、${f.shot}）`); }); jolt(held, 0.08, '停著'); jolt(back, 0.2, '接回'); }
    { const w = world(mod, { smooth: true, upshot: false }); w.pov = false; w.director.set(true, w.tick); w.run(300000, hunt(w, { killMs: 9000, smooth: true })); assert.equal(w.frames.at(-1).d.shots.N6 ?? 0, 0, '不准進怪物視角的時候（演出前後）還是進了'); } // 准的時候會進：「怪物視角」那條
    // bring（純函式）：主角在前後左右上下各處，挪完之後身體中間六成、頭到腳都在畫面裡、朝向不變；本來就整個在畫面裡的一點都不挪
    const v = { eye: [0, -6, 1.6], aim: [0, 0, 1.2], fov: 50 }; for (const p of [[0, 0, 0], [3, 0, 0], [-4, 2, 0], [0, -5.4, 0], [1, -8, 0], [0, 3, 6], [0, 2, -5]]) for (const s of [FOOT, MOUNT, SIZE[1040]]) { const m = mod.bring(v, p, s, 0.46), to = { ...v, eye: v.eye.map((x, i) => x + m[i]), aim: v.aim.map((x, i) => x + m[i]) }, b = boxOf(to, p, [s[0] * 0.6, s[1]], 0.46);
      assert.ok(inFrame(b) > 0.999, `主角在 ${p}、大小 ${s}：挪 ${m.map(x => x.toFixed(2))} 之後只露 ${pc(inFrame(b))}`); if (inFrame(boxOf(v, p, s, 0.46), [-0.9, 0.9, -0.9, 0.9]) === 1) assert.ok(Math.hypot(...m) < 1e-9, `本來就在畫面裡（${p}）還挪了 ${m}`); }
    assert.ok(Math.hypot(...mod.bring({ ...v, eye: [0, -12, 1.6] }, [0, 0, 0], FOOT, 0.46)) < 1e-9, '前提：站在畫面中間的不挪');
  }],
  ['鏡片守門：正在打的怪走到畫面邊（露出六成）時，鏡片放寬把牠留住，最多放寬 35%、人回來就收回去；減少動態不放寬', mod => {
    const counted = [0, 0];
    for (const far of [false, true]) { const w = world(mod, { body: j => (j === 'hero' ? FOOT : SIZE[1002]) }), foe = [200 + (far ? 6 : 1.2), 200, 0]; w.pip = false; w.mob(50, ...foe); w.director.set(true, w.tick); let next = 0, was = null; const hit = t => { if (t >= next) { w.hit(1, 50); next = t + 650; } }, part = (view, p) => inFrame(boxOf(view, p, SIZE[1002], w.aspect));
      for (let k = 0; k < 900 && counted[+far] < 2; k++) { w.run(100, hit); const f = w.frames.at(-1), v = f.out.main, l = Math.hypot(v.aim[0] - v.eye[0], v.aim[1] - v.eye[1]), right = [(v.aim[1] - v.eye[1]) / l, -(v.aim[0] - v.eye[0]) / l]; if (!/^N[134]$/.test(f.d.shot) || f.d.shot === was) continue; was = f.d.shot; // 剛到位的雙人鏡，每一鏡量一次
        const at = q => [foe[0] + right[0] * q, foe[1] + right[1] * q, 0]; let q = 0; while (q < 9 && part(v, at(q)) > 0.62) q += 0.05; if (q >= 9 || Math.hypot(at(q)[0] - 200, at(q)[1] - 200) > 7.5) continue; // 往畫面右邊挪到只露出六成
        w.mobs.get(50).position = at(q); w.run(1200, hit); const g = w.frames.at(-1); if (g.d.shot === f.d.shot) { counted[+far]++;
          assert.ok(part(g.out.main, at(q)) >= 0.85, `${f.d.shot}（${far ? '隔著打' : '近身'}）：怪站到畫面邊 1.2 秒後還是只露出 ${pc(part(g.out.main, at(q)))}`); assert.ok(Math.tan((g.out.main.fov / 2) * DEG) <= Math.tan((v.fov / 2) * DEG) * 1.36, `鏡片放寬到 ${g.out.main.fov.toFixed(1)}°（原本 ${v.fov.toFixed(1)}°）`); }
        w.mobs.get(50).position = [...foe]; } }
    assert.ok(Math.min(...counted) >= 1, `前提：近身量到 ${counted[0]} 次、隔著打 ${counted[1]} 次`);
  }],
  ['怪物視角（camera-polish 3、4）：眼睛在牠圖高的七成（離地 0.85～1.9 格）、而且高過牠前面 1.2 格的地面 0.85 格以上（近裁面 1 格，貼太低會看穿地面）；結束時從牠的眼睛一路退開、不切；離牠 2.6 格以上牠才在 0.3 秒內淡回來', mod => {
    for (const [job, eye] of [[1002, 0.85], [1015, 1.45], [1040, 1.9]]) { const bumps = (x, y) => 0.5 * Math.sin(x * 1.3) + 0.4 * Math.cos(y * 1.1), w = world(mod, { smooth: true, upshot: false, ground: job === 1002 ? bumps : () => 0, body: j => (j === 'hero' ? FOOT : SIZE[j]) }), mob = w.mob; w.mob = (id, x, y) => mob(id, x, y, job);
      w.director.set(true, w.tick); w.run(420000, hunt(w, { killMs: 9000, smooth: true })); let runs = 0, slid = 0, faded = 0;
      w.frames.forEach((f, i) => { const p = w.frames[i - 1]; if (f.d.shot !== 'N6' || p?.d.shot === 'N6') return; runs++; const e = f.out.main.eye, ahead = [0.4, 0.8, 1.2].map(k => { const d = Math.hypot(f.hero[0] - e[0], f.hero[1] - e[1]); return w.ground(e[0] + ((f.hero[0] - e[0]) / d) * k, e[1] + ((f.hero[1] - e[1]) / d) * k); });
        if (job !== 1002) assert.ok(Math.abs(e[2] - eye) < 0.02, `${job}：眼睛離地 ${e[2].toFixed(2)} 格，應為 ${eye}`); assert.ok(e[2] >= Math.max(...ahead) + 0.84, `${job}：前面的地面 ${Math.max(...ahead).toFixed(2)}、眼睛 ${e[2].toFixed(2)}`);
        const end = w.frames.findIndex((g, j) => j > i && g.d.shot !== 'N6'); if (end < 0 || w.frames[end].d.shot !== 'G:N6c') return; slid++; const id = f.d.foe, from = w.frames[end].at;
        assert.equal(w.frames[end].d.cuts, w.frames[end - 1].d.cuts, '怪物視角的收尾切了一刀'); const back = w.veils.filter(v => v.id === id && !v.on && v.there && v.at >= from && v.at < from + 4000); if (!back.length) return; // there：牠還在場上（途中死掉、被移除的沒有東西可冒出來）
        if (w.frames.slice(end, end + 200).some(g => g.d.shot !== 'G:N6c')) return;
        const at = g => w.frames.find(x => x.at >= g.at), gap = v => { const g = at(v).out.main.eye; return Math.hypot(g[0] - e[0], g[1] - e[1]); };
        faded++; assert.ok(back.length >= 10 && back[0].fade < 0.1 && gap(back[0]) >= 2.5, `牠在離鏡頭 ${back[0] ? gap(back[0]).toFixed(1) : '—'} 格時就冒出來（不透明 ${back[0]?.fade}）`); assert.ok(back.every((v, j) => !j || v.fade >= back[j - 1].fade) && back.at(-1).at - back[0].at <= 360 && (back.at(-1).fade === 1 || w.veils.some(v => v.id === id && !v.there && v.at > back[0].at)), '淡回來要一路變清楚、0.3 秒內完成（淡到一半被打死移除的除外）'); });
      // 正在牠眼睛裡時把牠打死、接著就起飛離場：牠倒下的 1.5 秒還在場上，一樣不准貼著鏡頭突然冒出來
      { const v = world(mod, { smooth: true, upshot: false, body: j => (j === 'hero' ? FOOT : SIZE[j]) }); let id = 700, next = 0, from = v.tick, died = null; v.mob(id, 201.2, 200, job); v.pip = false; v.director.set(true, v.tick); // pip 關＝先不離場，打死那一刻才開：0.9 秒後就起飛
        for (let i = 0; i < 30000 && !died; i++) { v.run(16, t => { if (t >= next) { v.hit(1, id); next = t + 650; } if (t - from >= 9000) { v.kill(id); v.mob(++id, 201.2, 200, job); from = t; } }); if (v.tick > 60000 && v.frames.at(-1).d.shot === 'N6' && v.frames.at(-40)?.d.shot === 'N6') { died = { at: v.tick, eye: v.frames.at(-1).out.main.eye }; v.pip = true; v.event({ e: 'out', id, why: 1 }); } }
        assert.ok(died, `${job}：前提，耐打的怪身上播過怪物視角`); v.run(1500); v.mobs.delete(id); v.run(2000); assert.ok(v.frames.some(q => q.at > died.at && q.d.departing), `${job}：前提，打死之後起飛`); for (const x of v.veils.filter(q => q.at >= died.at && !q.on && q.there)) { const g = v.frames.find(q => q.at >= x.at), far = Math.hypot(g.out.main.eye[0] - died.eye[0], g.out.main.eye[1] - died.eye[1]); assert.ok(far >= 2.5 || g.out.cut, `${job}：打死之後 ${x.at - died.at} 毫秒，牠在離鏡頭 ${far.toFixed(1)} 格時冒出來（不透明 ${x.fade}、${g.d.shot}）`); } }
      assert.ok(runs >= 2 && slid >= 1 && faded >= 1, `${job}：前提，怪物視角 ${runs} 次、滑出 ${slid} 次、看著牠淡回來 ${faded} 次`); }
  }],
];
