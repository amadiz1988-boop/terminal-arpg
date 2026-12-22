// G8L-211 狩獵沉浸 camera-polish 3、4（使用者 12/22：主角整個入鏡、怪不擋住；剪接改成滑）的規則表：看得懂在打誰、主角不被切、每分鐘幾刀、低角度的佔比不變少、
// 怪物視角滑出來、遠程與洞穴。test-g211-odin-hunt-read.mjs 用它驗真程式、殺變異體；rule(導演)。
// 量法獨立於導演：投影自己算（針孔）、「誰蓋住誰」用怪的實際圖片大小（直接讀客戶端的 .spr/.act 量的：半寬、頂高）。改前的數字是同一把尺量 main 5ca539510。
import assert from 'node:assert/strict';
import { world, hunt } from './odin-hunt-rules.mjs';
import { caveWorld, caveHunt } from './odin-hunt-cave-rules.mjs';
import { motion } from './odin-hunt-rail-rules.mjs';

const DEG = Math.PI / 180;
// 圖有多大 [半寬, 頂高]（格）：波利、殭屍、骷髏、野狼、高崙；主角（含披風）站著、騎乘。走一格幾毫秒：rAthena db/re/mob_db.yml 的 WalkSpeed。
const SIZE = { 1002: [0.53, 1.06], 1015: [0.6, 2.07], 1076: [0.91, 2.24], 1013: [0.94, 1.5], 1040: [1.02, 3.11] }, WALK = { 1002: 400, 1015: 400, 1076: 200, 1013: 200, 1040: 300 };
const FOOT = [0.7, 2.6], MOUNT = [1.25, 3.4], MIX = [1002, 1015, 1076, 1013, 1040];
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
// 一種情境跑九段，所有數字一起量：read／cut＝交手中（怪在身邊；遠程＝射程內）、不是離場與怪物視角的幀裡看得懂、主角被切的比例（分格時看主格露出來的那一塊）；cave＝洞穴三段的 read；cuts＝每分鐘幾刀硬切（畫面真的跳；整段都算）；
// n8、n2a、sky、low＝佔非離場畫面幾成：仰角環繞、貼地弧、看得到地平線、「低機位（離地 ≤1.6 格）而且主角整個入鏡、看得到地平線」。
export function survey(mod, o = {}, places = PLACES) {
  const n = { all: 0, cut: 0, read: 0, cave: 0, inCave: 0, shot: 0, n8: 0, n2a: 0, sky: 0, low: 0 }, H = o.hero ?? FOOT, reach = o.gap > 2 ? o.gap + 1.5 : 2.5; let cuts = 0;
  for (const place of places) { const { w, snaps } = stage(mod, place, o); cuts += motion(w.frames).cutsPerMin / places.length;
    w.frames.forEach((f, i) => { if (!f.out || f.d.departing) return; const v = f.out.main, main = f.out.comic?.panels[0], [x1, y1] = main ? [0, 1].map(k => Math.max(...main.poly.map(p => p[k]))) : [1, 1], [px, py] = main?.place ?? [0.5, 0.5], a = (w.aspect * x1) / y1, see = [-2 * px, 2 - 2 * px, 2 * py - 2, 2 * py],
        up = Math.atan2(v.aim[2] - v.eye[2], Math.hypot(v.aim[0] - v.eye[0], v.aim[1] - v.eye[1])) / DEG, sky = up + v.fov / 2 > 0;
      n.shot++; n.n8 += f.d.shot === 'N8'; n.n2a += f.d.shot === 'N2a'; n.sky += sky; n.low += sky && v.eye[2] - f.ground <= 1.6 && inFrame(boxOf(v, f.hero, H, a), see) >= 0.9;
      const m = snaps[i].get(f.d.foe); if (f.d.rig === 'D' || !m || Math.hypot(m[0][0] - f.hero[0], m[0][1] - f.hero[1]) > reach) return;
      const j = judge(v, f.hero, H, m[0], m[1], [...snaps[i]].filter(([id]) => id !== f.d.foe).map(([, x]) => x), a, see); n.all++; n.cut += j.cut; n.read += j.read; if (place.cave) { n.inCave++; n.cave += j.read; } }); }
  return { n: n.all, read: n.read / n.all, cut: n.cut / n.all, cave: n.cave / n.inCave, cuts, ...Object.fromEntries(['n8', 'n2a', 'sky', 'low'].map(k => [k, n[k] / n.shot])) };
}
export const READ_RULES = [];
