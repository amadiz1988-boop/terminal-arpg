// G8L-211 城鎮自動探索（g211-town-auto）：判斷逐個在記憶體內變異（不寫檔：data: URL 載入，LESSONS C8），必須被規則表 scripts/lib/odin-drone-auto-rules.mjs 指名的那一條殺掉。
// 每條規則至少一個變異。寫法同 test-g211-odin-drone-mutations.mjs。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { AUTO_RULES } from './lib/odin-drone-auto-rules.mjs';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard'), FILES = { auto: join(DASH, 'odin-drone-auto.mjs'), drone: join(DASH, 'odin-drone.mjs'), rail: join(DASH, 'odin-rail.mjs'), bake: join(import.meta.dirname, 'lib/odin-drone-auto-bake.mjs') };
const SOURCE = Object.fromEntries(Object.entries(FILES).map(([k, f]) => [k, readFileSync(f, 'utf8').replaceAll('\r\n', '\n')]));
const load = (k, source) => import(`data:text/javascript;base64,${Buffer.from(source.replaceAll(/from '(\.[^']+)'/g, (_, p) => `from '${new URL(p, pathToFileURL(FILES[k]))}'`)).toString('base64')}`);
const real = Object.fromEntries(await Promise.all(Object.keys(FILES).map(async k => [k, await load(k, SOURCE[k])])));

// [規則名開頭, 檔, 名稱, 原文（檔內恰一次）, 變異]
const MUTANTS = [
  ['一鏡到底', 'auto', '驗路只驗到倒數第二秒（最後一秒會撞）', 'for (let n = 0; n < (all.length - 3) * 80; n++) { if (n % 20 === 0) yield;', 'for (let n = 0; n < 0; n++) {'],
  ['開場朝城外', 'auto', '不轉向城裡', 'const back = about();', 'const back = null;'],
  ['開場朝城外', 'auto', '抬著頭也快轉', 'Math.max(AUTO.openPitch + 4, w.pitchMin(p, yaw) + AUTO.blank)', '(w.pitchMin(p, yaw) + AUTO.blank)'],
  ['一鏡到底', 'auto', '收尾不管接不接得了保底', 'const exit = yield* coast(all, false, true); if (!exit.ok) return null;', 'const exit = { out: [] };'],
  ['一鏡到底', 'drone', '不露白只看平地、不看邊界真地面', 'w.edge ??= { ...w.rect, ground: (rim ??= rimOf(w.ground, w.rect)) };', 'w.edge ??= { x0: -900, y0: -900, x1: 1200, y1: 1200 };'],
  ['防暈與平滑', 'auto', '偏航不限加速度', "turn(want[k - 1].yaw, want[k].yaw), AUTO.yawRate, AUTO.yawAccel)], AUTO.yawAccel); yaw += vy;\n      out.push([...path", "turn(want[k - 1].yaw, want[k].yaw), AUTO.yawRate, AUTO.yawAccel)], 99); yaw += vy;\n      out.push([...path"],
  ['防暈與平滑', 'auto', '偏航上限放寬', 'yawRate: 7,', 'yawRate: 12,'],
  ['防暈與平滑', 'auto', '位置一步到速', 'Math.max(1.2, top / AUTO.ramp)', '99'],
  ['尺度節奏與變化', 'auto', '拍完近的不拉遠', 'W.wide * (wantFar || since >= 2 ? 8 : 0.4)', '0'],
  ['尺度節奏與變化', 'auto', '不穿門洞', "['gate', near.length && !recent('gate', 5) ? W.gate : 0]", "['gate', 0]"],
  ['主體認得出', 'auto', '用過的招式與主體不降分', 'const recent = (key, n) => log.slice(-n)', 'const recent = (key, n) => [].slice(-n)'],
  ['主體認得出', 'auto', '不管看不看得到主體', "      if (got && (got.seen < 0.3 || got.weak)) { if (!poor || worth(got) > worth(poor)) poor = got; } else if (got) good.push([(0.15 + got.seen) ** 2 * (0.1 + Math.min(0.5, got.house)) * Math.exp(-Math.max(0, got.blind - 2) / 2), got]);", '      if (got) good.push([1.3 - got.seen, got]);'],
  ['一鏡到底', 'auto', '終點就在旁邊的招也收（幾乎不動）', 'dist(Array.isArray(p[0]) ? p.at(-1) : p, e) >= 14', 'true'],
  ['一鏡到底', 'auto', '只剩牆與天空也收', 'if (got && (got.seen < 0.3 || got.weak))', 'if (got && got.seen < 0.3)'],
  ['這個角度看得到什麼', 'auto', '黑地不算黑', 'if (kind(x, yy) === 1) out.black +=', 'if (kind(x, yy) === 9) out.black +='],
  ['這個角度看得到什麼', 'auto', '被擋住的也算看得到', 'if (b > hi) { const part', 'if (true) { const part'],
  ['這個角度看得到什麼', 'auto', '近物不看距離', '< 7) out.near += part;', '< 0) out.near += part;'],
  ['純黑地面', 'bake', '最外圈光照全黑的邊不標', '(pitch > per * 0.1 && rim(i))', 'false'],
  ['一鏡到底', 'auto', '貼著牆看也收', 'if (wall > 1 || slow > 1 || (wall && k === out.length - 1)) return null;', 'if (slow > 1) return null;'],
  ['每次不同', 'auto', '種子沒有用', 'let a = seed >>> 0;', 'let a = 7;'],
  ['每次不同', 'auto', '開場記憶不設上限', '[...readOpen(storage), name].slice(-AUTO.openKeep)', '[...readOpen(storage), name].slice(0, AUTO.openKeep)'],
  ['拖曳不中斷', 'drone', '一碰就把路線停掉', 'if (!hand) autoStats.hands++;', 'if (!hand) autoStats.hands++; pilot = null;'],
  ['拖曳不中斷', 'drone', '停手一秒就搶回來', 'handIdle: 4,', 'handIdle: 1,'],
  ['拖曳不中斷', 'drone', '轉回時用跳的', 'handBack: Object.freeze([2, 3])', 'handBack: Object.freeze([0.05, 0.05])'],
  ['轉回途中再碰', 'drone', '再碰時從舊角度接（跳）', 'if (!hand || clock - hand.at > DRONE.handIdle) {', 'if (!hand) {'],
  ['轉回途中再碰', 'drone', '按著不動算放手', 'if (hand && drag?.moved) hand.at = clock;', ''],
  ['轉回途中再碰', 'drone', '點一下也算操作', 'if (drag && (x !== drag.x || y !== drag.y)) touch();', 'touch();'],
  ['轉回途中再碰', 'drone', '手抖也算操作', '!(Math.hypot(Number(dYaw) || 0, Number(dPitch) || 0) > DRONE.gyroIdle * 0.016)', 'false'],
  ['轉回途中再碰', 'drone', '放大不會自己回來', 'Math.min(1, Math.abs(hand.diff) / 90); zoomT = 1;', 'Math.min(1, Math.abs(hand.diff) / 90);'],
  ['切到主動', 'drone', '接手時急停', 'brake: glide > 0 ? DRONE.glideTau : 0', 'brake: 0'],
  ['切到主動', 'drone', '自動中搖桿也推得動', 'stick(x, y) { if (exploring) return; mx', 'stick(x, y) { if (exploring) { cam[0] += x; return; } mx'],
  ['進出都用滑的', 'drone', '進場硬切', 'shift = from ? { from, t: 0, T: DRONE.intro } : null; last = tick;', 'shift = null; last = tick;'],
  ['進出都用滑的', 'drone', '滑回時不越過建築', 'rise = Math.max(rise, Math.min(80, need / (4 * u * (1 - u))));', 'rise = 0;'],
  ['切走 App', 'drone', '回來時快轉補飛', 't = clamp(dt, 0, DRONE.dtMax), slid', 't = Math.max(0, dt), slid'],
  ['沒有烘焙表也飛', 'auto', '主體太少不現場找', 'base.length < 5 ? [...base, ...terrainSubjects(w)', 'false ? [...base, ...terrainSubjects(w)'],
  ['跟路人', 'auto', '不算排路要等的那幾秒', 'const sec = Math.min(k + wait, o.secs);', 'const sec = Math.min(k + wait, 0);'],
  ['排路分幀', 'auto', '一格排完整招', 'work(rush ? budget * 3 : budget);', 'work(9999);'],
  ['烘焙', 'bake', '樹冠也算門', 'if (!over.length || over.every(i => TREE.test(i.name))) continue;', ''],
  ['烘焙', 'bake', '洞頂不留空拍機半徑', 'top = Math.min(top, g + c - DRONE.r - 0.2);', 'top = Math.min(top, g + c);'],
  ['烘焙', 'drone', '門洞不分高低、寬度', 'return h <= g.top + 0.05 && u >= 0 && u <= L &&', 'return u >= 0 && u <= L &&'],
  ['滑軌', 'rail', '折線（加速度不連續）', 'const basis = u => { const v = 1 - u, u2 = u * u, u3 = u2 * u; return [(v * v * v) / 6, (3 * u3 - 6 * u2 + 4) / 6, (-3 * u3 + 3 * u2 + 3 * u + 1) / 6, u3 / 6]; };', 'const basis = u => [(1 - u) / 6, (4 - 3 * u) / 6, (1 + 3 * u) / 6, u / 6];'],
  ['滑軌', 'rail', '起步不接速度', 'p.map((x, k) => x + v[k])];', 'p.map(x => x)];'],
];
void test('未變異：規則表全過；每條規則至少一個變異', async () => {
  for (const [, rule] of AUTO_RULES) await rule(real);
  for (const [name] of AUTO_RULES) assert.ok(MUTANTS.some(m => name.startsWith(m[0])), `沒有變異：${name}`);
});
for (const [head, file, name, from, to] of MUTANTS) void test(`mutant killed: ${head}：${name}`, { timeout: 120000 }, async () => {
  assert.equal(SOURCE[file].split(from).length, 2, `anchor must be in ${file} exactly once: ${from}`);
  const rule = AUTO_RULES.find(([n]) => n.startsWith(head)); assert.ok(rule, head);
  const mod = { ...real, [file]: await load(file, SOURCE[file].replace(from, () => to)) };
  await assert.rejects(async () => { await rule[1](mod); }, `SURVIVED: ${name}`);
});
