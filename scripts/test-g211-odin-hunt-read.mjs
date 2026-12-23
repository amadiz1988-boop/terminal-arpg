// G8L-211 狩獵沉浸 camera-polish 3、4：看得懂在打誰、主角不被切、每分鐘幾刀、低角度佔比、遠程反應、斷界演出時看得到主角、鏡片守門、怪物視角（規則表 scripts/lib/odin-hunt-read-rules.mjs）與它的變異。
// 純邏輯、假時鐘：沒有瀏覽器、沒有牆鐘。變異體從 data: URL 載入，不寫檔（同 test-g211-odin-hunt-rail-mutations.mjs）；每個變異只跑「該抓到它的那一條」（整張表約一分鐘）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import * as director from '../ops/ro-stack/dashboard/odin-hunt-director.mjs';
import { READ_RULES } from './lib/odin-hunt-read-rules.mjs';

for (const [name, rule] of READ_RULES) void test(name, { timeout: 600000 }, () => rule(director));

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard');
const read = file => readFileSync(join(DASH, file), 'utf8').replaceAll('\r\n', '\n'), url = source => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const REEL = read('odin-strike-camera.mjs'), DIRECTOR = read('odin-hunt-director.mjs').replace("from './odin-hunt-flight.mjs';", `from ${JSON.stringify(url(read('odin-hunt-flight.mjs')))};`).replace("from './odin-hunt-comic.mjs';", `from ${JSON.stringify(url(read('odin-hunt-comic.mjs')))};`);
// [規則的開頭, 名稱, 原文（導演或斷界鏡頭檔內恰一次）, 變異]
const MUTANTS = [
  ['看得懂', '圖的大小一律當波利與站著的人', "const bulk = id => body(id) ?? (id === 'hero' ? SIZE.hero : SIZE.foe)", "const bulk = id => (id === 'hero' ? SIZE.hero : SIZE.foe)"],
  ['看得懂', '不管誰蓋住誰、主角有沒有被切', "if (part(H) < (strict ? 0.92 : 0.75)) return 'body';", "return '';"],
  ['看得懂', '越肩與反打不放低', 'for (const high of [back ? 1 : 1.5, 2.5])', 'for (const high of [2.5])'],
  ['看得懂', '欠很多的仰角環繞也不准切進去', " || (rows[0].key === 'B8' && now - cutAt >= HUNT.povRestMs && score(rows[0]) > 0.05)", ''],
  ['看得懂', '弧與仰角環繞轉完就硬切', '(tick - cutAt < HUNT.restMs || (!t?.must', '((take.push && tick - cutAt < HUNT.restMs) || (take.push && !t?.must'],
  ['怪群', '一隻怪占掉半個畫面不管', 'if (x > a || y > b || fills(M) > c) return true;', 'if (x > a || y > b) return true;'],
  ['怪群', '只看單獨一隻蓋住多少（兩三隻各擋一半不管）', 'return (onH > a && masked(H, near) > a) || (onE > b && masked(E, near) > b);', 'return false;'],
  ['怪群', '主角被怪蓋住不算看不到', ' || (buried !== null && tick - buried >= HUNT.buriedMs) ? lostSince', ' ? lostSince'],
  ['怪群', '出事時看不到主角也不換', '(calm ? due : lost && firm !== \'held\' && !comic && age >= HUNT.minShotMs)', '(calm && due)'],
  ['怪群', '小視窗不看怪有沒有擋住', ' && !shaded({ eye, aim: up(a, 1.2), fov: 40 })', ''],
  ['怪群', '高位鏡只有一個方位', 'least = 9; for (const k of [0, 4, 1, 7, 2, 6, 3, 5])', 'least = 9; for (const k of [0])'],
  ['怪群', '高位鏡只試左右兩側', 'least = 9; for (const k of [0, 4, 1, 7, 2, 6, 3, 5])', 'least = 9; for (const k of [0, 4])'],
  ['怪群', '哪個方位都擋著還一直切', ' else if (t && !take.pov && last && t.id === take.id && flat(t.view(tick).eye, last.eye) < 2) { if (!lost) side = -side; nextTry = tick + 500; }', ''],
  ['怪群', '看不到主角時一直換路重新起步', 'if (t?.glide && lost && sliding(tick)) t.glide = null;', ''],
  ['耐打的怪', '看不懂也等到離上一刀滿 24 秒', ' && !(badSince !== null && Math.min(tick - badSince, tick - cutAt) >= HUNT.unreadMs)', ''],
  ['高位鏡一切過去', '看兩個人的正中間', 'k = high ? Math.min(0.5, 1.5 / Math.max(1, flat(a, b))) : 0.5;', 'k = 0.5;'],
  ['四周有柱子', '不記得哪個方向剛被擋過', ' || walled(v.eye, now)) return', ') return'],
  ['起伏地上', '只看鏡頭正下方的地', '    for (const x of [-side, 0, side]) for (const s of [0.5, 1]) up =', '    for (const x of []) for (const s of [0.5, 1]) up ='],
  ['起伏地上', '不抬', 'speedCap === null ? sunk(v) : v', 'v'],
  ['圖的外框', '遠的也蓋得到近的', 'if (!a || !b || a.z > b.z - 0.05) return 0;', 'if (!a || !b) return 0;'],
  ['圖的外框', '外框整塊都算擋住', 'r = ((a.x1 - a.x0) / 2) * 0.6;', 'r = (a.x1 - a.x0) / 2;'],
  ['圖的外框', '直式畫面左右不加倍', 'x0: at.sx - w / (k * aspect), x1: at.sx + w / (k * aspect)', 'x0: at.sx - w / k, x1: at.sx + w / k'],
  ['圖的外框', '圖的大小沒算原廠抬的 0.2 格', '(b.y1 / 175) * ySize + 0.2 +', '(b.y1 / 175) * ySize +'],
  ['圖的外框', '主角的頭沒算進去', '(pc ? 0.65 : 0)', '0'],
  ['圖的外框', '揮手之後馬上縮回去（取景一伸一縮）', 'const less = Math.max(0, ms) / 2000;', 'const less = 99;'],
  ['圖的外框', '每次量都配新的陣列', 'pc, size = [0, 0], ms = 0) {\n', 'pc, size = [0, 0], ms = 0) {\n  size = [...size];\n'],
  ['減少動態的玩家', '換鏡不隔 24 秒', 'else if (!lost && !povOver && !t?.pov &&', 'else if (!lost && !povOver && !reduced() && !t?.pov &&'],
  ['減少動態的玩家', '人走出一半也不算看不到', " && (!reduced() || part(frameBox(last, h, bulk('hero'), aspect())) >= 0.75)", ''],
  ['要切但現在還不能切', '每一格都重找', 'else nextTry = Math.min(tick + 500, quiet(tick)', 'else if (false) nextTry = Math.min(tick + 500, quiet(tick)'],
  ['圖的外框', '不夾在畫面裡', 'const w = Math.min(q.x1, b.x1) - Math.max(q.x0, b.x0),', 'const w = b.x1 - b.x0,'],
  ['隔著打', '換到畫面外的目標先等 0.4 秒', 'if (blow && last && !dep && afar() &&', 'if (false &&'],
  ['隔著打', '滑不過去就一直等', ' && !(afar() && badSince !== null)))) nextTry', '))) nextTry'],
  ['隔著打', '唱咒語不算開打', 'setFoe(mine, tick, true); }', 'setFoe(mine, tick, blow); }'],
  ['隔著打', '正在滑的至少滑 2 秒才准改道', ': hold >= HUNT.subBeatMs || afar() ? HUNT.subBeatMs : HUNT.minShotMs);', ': hold >= HUNT.subBeatMs ? HUNT.subBeatMs : HUNT.minShotMs);'],
  ['隔著打', '巡迴弧硬要轉完', 'take.th && !afar() ? take.min', 'take.th ? take.min'],
  ['諸神黃昏斷界', '停著時不管主角在不在畫面裡', 'hug ||= still;', ''],
  ['諸神黃昏斷界', '接回時多移一倍', 'if (fresh && held && was) keep = off.map((v, i) => v - held.main.eye[i] + was.main.eye[i]); ', ''],
  ['諸神黃昏斷界', '時間到就放手（不等導演自己看得到他）', 'if (!still && k === 1 && Math.hypot(...slip) < 0.01) { hug = false;', 'if (!still && k === 1) { hug = false;'],
  ['諸神黃昏斷界', '一下子就挪過去', 'slip = ease(slip, still ? m.map(v => v * (1 - k)) : m, dt * 2);', 'slip = m;'],
  ['諸神黃昏斷界', '揮手時鏡頭一退一進', 'w = wide * 0.6, d = p.map(', 'w = wide, d = p.map('],
  ['諸神黃昏斷界', '不退遠（裝不下整個人）', 'const z = Math.max(on(f), w / (k * aspect), (top + 0.15) / (2 * k)),', 'const z = Math.max(on(f), 0.6),'],
  ['諸神黃昏斷界', '不左右挪', 'm = [on(r) - clamp(on(r), -side, side),', 'm = [0,'],
  ['諸神黃昏斷界', '不上下挪', 'on(u) - clamp(on(u), 0.15 - k * z, k * z - top)', '0'],
  ['諸神黃昏斷界', '可以斬的時候照進怪物視角', ' <= 6 && pov() && (!bridge', ' <= 6 && (!bridge'],
  ['鏡片守門', '鏡片不放寬', '        if (!take.pov) view = roomy(view, h);\n', ''],
  ['鏡片守門', '鏡片放寬沒有上限', 'clamp(need, base, base * 1.35)', 'Math.max(need * 1.5, base)'],
  ['怪物視角', '貼身的波利沒有怪物視角（退出來差半秒）', 'RAIL.maxMs + (out ? 1000 : 0)', 'RAIL.maxMs'],
  ['怪物視角', '眼睛固定貼地 0.45 格', 'clamp(bulk(foe)[1] * 0.7, 0.85, 1.9)]', '0.45]'],
  ['怪物視角', '眼睛不看前面的地面', '...[0.4, 0.8, 1.2].map(k => ground(f[0] + d[0] * k, f[1] + d[1] * k))', '-99'],
  ['怪物視角', '收尾用切的', 't.glide = glidePlan(t, now); return t; };\n  // 退開時', 't.glide = null; return t; };\n  // 退開時'],
  ['怪物視角', '牠死了就馬上放出來', 'attackers.delete(event.id);\n        if (event.id === self)', 'attackers.delete(event.id); if (hidden === event.id) unhide();\n        if (event.id === self)'],
  ['怪物視角', '牠一退開就冒出來', '(last && flat(last.eye, q) > 2.6)', 'true'],
  ['怪物視角', '牠突然整張出現（不淡入）', 'const k = (now - veil) / 300;', 'const k = 1;'],
  ['怪物視角', '大隻的怪收尾不退遠、不讓開', 'posts = [0.38, 0.65, 0.9].map(', 'posts = [0].map('],
];
for (const [part, name, from, to] of MUTANTS) void test(`mutant killed: ${name}`, { timeout: 600000 }, async () => {
  const reel = REEL.includes(from), source = reel ? REEL : DIRECTOR; assert.equal(source.split(from).length, 2, `anchor must be there exactly once: ${from}`);
  const [, rule] = READ_RULES.find(([n]) => n.startsWith(part)), mod = await import(url(source.replace(from, () => to)));
  assert.throws(() => (reel ? rule(director, mod) : rule(mod)), assert.AssertionError, `SURVIVED: ${name}`);
});
