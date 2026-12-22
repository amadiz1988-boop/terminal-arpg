// G8L-211 狩獵沉浸 camera-polish 3、4（使用者 12/22：主角整個入鏡、怪不擋住；剪接改成滑）的規則表：看得懂在打誰、主角不被切、鏡頭先到打架的地方等他、
// 怪物視角滑出來、每分鐘幾刀、低角度的佔比不變少。test-g211-odin-hunt-read.mjs 用它驗真程式、殺變異體；rule(導演, 航線)。
// 量法獨立於導演：投影自己算（針孔）、「誰蓋住誰」用怪的實際圖片大小（量法與大小出處：g211-camera-polish/tools/body-core.py，直接讀客戶端的 .spr/.act）。
import assert from 'node:assert/strict';
import { world, hunt } from './odin-hunt-rules.mjs';
import { caveWorld, caveHunt } from './odin-hunt-cave-rules.mjs';
import { motion } from './odin-hunt-rail-rules.mjs';

const DEG = Math.PI / 180;
// 圖有多大 [半寬, 頂高]（格）：波利、殭屍、骷髏、野狼、高崙；主角（含披風）站著、騎乘。走一格幾毫秒：rAthena db/re/mob_db.yml 的 WalkSpeed。
const SIZE = { 1002: [0.53, 1.06], 1015: [0.6, 2.07], 1076: [0.91, 2.24], 1013: [0.94, 1.5], 1040: [1.02, 3.11] }, WALK = { 1002: 400, 1015: 400, 1076: 200, 1013: 200, 1040: 300 };
const FOOT = [0.7, 2.6], MOUNT = [1.25, 3.4], PORING = [1002], MIX = [1002, 1015, 1076, 1013, 1040];
// 腳底在 p、大小 [半寬, 頂高] 的一張圖在畫面上的外框（−1～1 是畫面邊緣；圖永遠正對鏡頭、從腳底往上長）。
function boxOf(v, p, [w, top], aspect) {
  const dx = v.aim[0] - v.eye[0], dy = v.aim[1] - v.eye[1], dz = v.aim[2] - v.eye[2], l = Math.hypot(dx, dy, dz), f = [dx / l, dy / l, dz / l], g = Math.hypot(f[0], f[1]), r = [f[1] / g, -f[0] / g, 0], u = [-f[0] * f[2] / g, -f[1] * f[2] / g, g];
  const d = p.map((x, i) => x - v.eye[i]), z = d[0] * f[0] + d[1] * f[1] + d[2] * f[2]; if (z <= 0.5) return null;
  const k = z * Math.tan((v.fov / 2) * DEG), x = (d[0] * r[0] + d[1] * r[1]) / (k * aspect), y = (d[0] * u[0] + d[1] * u[1] + d[2] * u[2]) / k; return { x0: x - w / (k * aspect), x1: x + w / (k * aspect), y0: y - 0.1 / k, y1: y + top / k, z };
}
const cross = (b, x0, x1, y0, y1) => { const w = Math.min(x1, b.x1) - Math.max(x0, b.x0), h = Math.min(y1, b.y1) - Math.max(y0, b.y0); return w > 0 && h > 0 ? (w * h) / ((b.x1 - b.x0) * (b.y1 - b.y0)) : 0; };
const inFrame = b => (b ? cross(b, -1, 1, -1, 1) : 0);
// a 站在 b 前面時蓋掉 b 幾成：圖填不滿外框，左右只算中間六成。
const over = (a, b) => { if (!a || !b || a.z >= b.z) return 0; const c = (a.x0 + a.x1) / 2, r = (a.x1 - a.x0) * 0.3; return cross(b, c - r, c + r, a.y0, a.y1); };
// 看得懂＝主角整張圖九成以上在畫面裡、正在打的那隻七成以上在畫面裡（特別大的看得到下半身三格就算）、牠沒被蓋掉六成、主角沒被蓋掉四成。被切＝主角不到八成在畫面裡。
function judge(v, hero, H, foe, F, rest, a) {
  const h = boxOf(v, hero, H, a), f = boxOf(v, foe, F, a), near = rest.map(([p, s]) => boxOf(v, p, s, a)), hi = inFrame(h), seen = inFrame(boxOf(v, foe, [Math.min(F[0], 1.6), Math.min(F[1], 3)], a));
  return { cut: hi < 0.8, read: hi >= 0.9 && seen >= 0.7 && Math.max(over(h, f), ...near.map(m => over(m, f))) <= 0.6 && Math.max(over(f, h), ...near.map(m => over(m, h))) <= 0.4 };
}
// 四個場景：單怪（9 秒一隻）、連戰（3.9 秒）、一路往東走、洞穴大廳。gap 7＝弓手、法師，被打到的怪會走過來貼身（rAthena mob.cpp:1939-1988）。
const PLACES = [{ killMs: 9000 }, { killMs: 3900 }, { killMs: 1300, march: true, size: [2400, 400] }, { cave: true }];
export function stage(mod, place, { kinds = PORING, hero = FOOT, gap = 1.2, ms = 240000, panels = 0, body = null } = {}) {
  const c = place.cave ? caveWorld(true, 9) : null, o = { smooth: true, gap, chase: gap > 2 ? j => WALK[j] : null, ...place, body: body ?? (j => (j === 'hero' ? hero : SIZE[j])) }, w = world(mod, { ...c, ...o }), snaps = [], frame = w.director.frame, mob = w.mob;
  w.cave = Boolean(c); w.panels = panels; w.mob = (id, x, y, job) => { const h = w.hero.position, k = place.spread ?? 1; mob(id, h[0] + (x - h[0]) * k, h[1] + (y - h[1]) * k, job ?? kinds[id % kinds.length]); };
  w.director.frame = t => { const r = frame.call(w.director, t); snaps.push(new Map([...w.mobs].map(([id, m]) => [id, [[...m.position], SIZE[m.job]]]))); return r; };
  w.director.set(true, w.tick); w.run(ms, c ? caveHunt(w, o) : hunt(w, o)); return { w, snaps };
}
// 交手中（怪在身邊；遠程＝射程內）、不是離場、不是怪物視角、不是分格的每一幀，各判一次。
export function readable(mod, o = {}) {
  const n = { all: 0, cut: 0, read: 0 }, gap = o.gap ?? 1.2;
  for (const place of o.places ?? PLACES) { const { w, snaps } = stage(mod, place, o); w.frames.forEach((f, i) => { const m = snaps[i].get(f.d.foe); if (!f.out || f.d.departing || f.out.comic || f.d.rig === 'D' || !m || Math.hypot(m[0][0] - f.hero[0], m[0][1] - f.hero[1]) > (gap > 2 ? gap + 1.5 : 2.5)) return;
    const j = judge(f.out.main, f.hero, o.hero ?? FOOT, m[0], m[1], [...snaps[i]].filter(([id]) => id !== f.d.foe).map(([, v]) => v), w.aspect); n.all++; n.cut += j.cut; n.read += j.read; }); }
  return { cut: n.cut / n.all, read: n.read / n.all, n: n.all };
}
// 開打那一刻（第一下出手之後 0.2 秒內）看得懂的場次比例：鏡頭有沒有先到打架的地方等他。
export function ready(mod, o = {}) {
  let n = 0, read = 0;
  for (const place of o.places ?? PLACES) { const { w, snaps } = stage(mod, place, o); let foe = null, from = 0;
    w.frames.forEach((f, i) => { if (f.d.foe !== foe) { foe = f.d.foe; from = 0; } const m = snaps[i].get(foe); if (!m || !f.out || from === null) return; const near = Math.hypot(m[0][0] - f.hero[0], m[0][1] - f.hero[1]) <= 1.6; if (!near) return; if (!from) { from = f.at; return; } if (f.at - from < 350) return; from = null; if (f.d.departing || f.out.comic || f.d.rig === 'D') return;
      n++; read += judge(f.out.main, f.hero, o.hero ?? FOOT, m[0], m[1], [...snaps[i]].filter(([id]) => id !== foe).map(([, v]) => v), w.aspect).read; }); }
  return { n, read: read / n };
}
// 每分鐘幾刀硬切（畫面真的跳；四個場景平均，離場與分格都算在內）。
export const cutRate = (mod, o = {}, places = o.places ?? PLACES) => places.reduce((sum, place) => sum + motion(stage(mod, place, o).w.frames).cutsPerMin, 0) / places.length;
// 佔非離場畫面幾成：仰角環繞、貼地弧、「低機位（離地 ≤1.6 格）而且主角整個入鏡、看得到地平線」、看得到地平線。
export function angles(mod, o = {}) {
  const n = { all: 0, n8: 0, n2a: 0, best: 0, sky: 0 };
  for (const place of PLACES) for (const killMs of [3900, 8000]) { const { w } = stage(mod, { ...place, killMs: place.march ? place.killMs : killMs }, { ms: 480000, ...o });
    for (const f of w.frames) { if (!f.out || f.d.departing) continue; const v = f.out.main, up = Math.atan2(v.aim[2] - v.eye[2], Math.hypot(v.aim[0] - v.eye[0], v.aim[1] - v.eye[1])) / DEG, sky = up + v.fov / 2 > 0; n.all++; n.n8 += f.d.shot === 'N8'; n.n2a += f.d.shot === 'N2a'; n.sky += sky; n.best += sky && v.eye[2] - f.ground <= 1.6 && inFrame(boxOf(v, f.hero, o.hero ?? FOOT, w.aspect)) >= 0.9; } }
  return Object.fromEntries(Object.entries(n).map(([k, x]) => [k, x / n.all]));
}
const pc = x => `${(100 * x).toFixed(1)}%`;

export const READ_RULES = [
  ['看得懂在打誰 ≥75%、主角被切 ≤7%（工作單第 3 項；改前 63%、53%、29%、43%）：走路打波利、打大小混雜的怪、騎乘、弓手法師，四個場景合計', mod => {
    for (const [name, o] of [['走路打波利', {}], ['大小混雜', { kinds: MIX }], ['騎乘', { kinds: MIX, hero: MOUNT }], ['弓手法師', { kinds: MIX, gap: 7 }]]) {
      const r = readable(mod, o); assert.ok(r.n > 15000, `${name}：前提，交手中 ${r.n} 幀`); assert.ok(r.read >= 0.75, `${name}：看得懂在打誰只有 ${pc(r.read)}`); assert.ok(r.cut <= 0.07, `${name}：主角被切 ${pc(r.cut)}`); }
  }],
];
void motion;
