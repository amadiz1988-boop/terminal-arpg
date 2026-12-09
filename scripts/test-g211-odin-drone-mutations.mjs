// G8L-211 城鎮空拍機第 1 包（g211-drone-cam PLAN §6 第 1 包驗收 11）：純計算 odin-drone.mjs 的判斷逐個在記憶體內變異（不寫檔：data: URL 載入，LESSONS C8），
// 必須被規則表 scripts/lib/odin-drone-rules.mjs 殺掉。一個判斷／比較／守衛一個變異：改條件或刪敘述（LESSONS M36）。寫法同 test-g211-odin-hunt-mutations.mjs。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { DRONE_RULES } from './lib/odin-drone-rules.mjs';

const SOURCE = readFileSync(join(import.meta.dirname, '../ops/ro-stack/dashboard/odin-drone.mjs'), 'utf8').replaceAll('\r\n', '\n');
const url = source => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
async function verdict(mod) {
  for (const [name, rule] of DRONE_RULES) { try { await rule(mod); } catch (error) { return String(name) + (error instanceof assert.AssertionError ? '' : ` (threw ${String(error?.name)})`); } }
  return null;
}

// [名稱, 原文（檔內恰一次）, 變異]
const MUTANTS = [
  // 柱高圖
  ['柱子：同一根取第一個三角形（不取最高）', 'if (v > top[at]) top[at] = v;', 'if (top[at] === EMPTY) top[at] = v;'],
  ['柱子：高度往下取整（屋頂高 0.1 格內的會被擦過）', 'Math.ceil(hi * DRONE.unit)', 'Math.floor(hi * DRONE.unit)'],
  ['柱子：不做細物過濾', '  if (ground) thin(top, PW, PH, ground, W);\n', ''],
  ['細物：只看 4 連通（斜著連的樹冠被拆碎清掉）', 'for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {', 'for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {'],
  ['細物：面積門檻含等號（剛好 1 格的也清）', 'if (part.length < area)', 'if (part.length <= area)'],
  ['細物：不看高出地面（矮的也算）', '>= DRONE.thinRise;\n  const seen', '>= -Infinity;\n  const seen'],
  ['加寬：只加寬橫向', 'for (let k = Math.max(0, y - rad), e = Math.min(PH - 1, y + rad); k <= e; k++) if (tmp[k * PW + x] > v) v = tmp[k * PW + x];', 'v = tmp[y * PW + x];'],
  ['加寬：半徑少一根', 'rad = Math.ceil(DRONE.r * DRONE.per)', 'rad = Math.ceil(DRONE.r * DRONE.per) - 1'],
  ['柱子查詢：GL 偏移忘了 0.5', 'i = Math.floor((x + 0.5) * P), j = Math.floor((y + 0.5) * P)', 'i = Math.floor(x * P), j = Math.floor(y * P)'],
  // 動畫模型盒子
  ['動畫盒子：不濾細物', 'if ((x1 - x0) * (y1 - y0) >= DRONE.thinArea / (DRONE.per * DRONE.per) && h1 - h0 >= DRONE.thinRise) out.push', 'out.push'],
  ['動畫盒子：不濾扁平', '&& h1 - h0 >= DRONE.thinRise) out.push', ') out.push'],
  ['動畫盒子：壞矩陣也收', "    if (![x0, x1, y0, y1, h0, h1].every(Number.isFinite)) continue;\n", ''],
  ['動畫盒子：高度沒取負', 'h0 = Math.min(h0, -gy); h1 = Math.max(h1, -gy);', 'h0 = Math.min(h0, gy); h1 = Math.max(h1, gy);'],
  ['動畫盒子：查詢不外擴 r', 'x >= x0 - DRONE.r && x <= x1 + DRONE.r', 'x >= x0 && x <= x1'],
  ['動畫盒子：重疊不取最高', '&& top > v) v = top;', ') v = top;'],
  // 碰撞
  ['floor：不加離地 2 格', '+ DRONE.clear;\n  if (h >=', ';\n  if (h >='],
  ['floor：地面只看中心（斜坡邊會擦到）', 'const r = DRONE.r, g = Math.max(world.ground(x, y), world.ground(x - r, y - r), world.ground(x + r, y - r), world.ground(x - r, y + r), world.ground(x + r, y + r)) + DRONE.clear;', 'const r = DRONE.r, g = world.ground(x, y) + DRONE.clear;'],
  ['floor：高空不略過柱子', '  if (h >= world.topMax + r + DRONE.roof) return g;\n', ''],
  ['floor：高空略過門檻少 r', 'if (h >= world.topMax + r + DRONE.roof) return g;', 'if (h >= world.topMax + DRONE.roof) return g;'],
  ['floor：屋頂不留 r', 'world.pillar(x, y) + r + DRONE.roof);', 'world.pillar(x, y) + DRONE.roof);'],
  ['移動：不切子步（一步跳過薄牆）', 'const n = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dh)) / DRONE.sub))', 'const n = 1'],
  ['移動：不沿牆滑（只 X）', "    else if (floorAt(world, x, ny, h) <= h) { y = ny; hitX = true; }\n", ''],
  ['移動：不沿牆滑（只 Y）', "    else if (floorAt(world, nx, y, h) <= h) { x = nx; hitY = true; }\n", ''],
  ['移動：水平不夾框', 'const nx = clamp(x + dx / n, b.x0, b.x1), ny = clamp(y + dy / n, b.y0, b.y1);', 'const nx = x + dx / n, ny = y + dy / n;'],
  ['移動：高度不夾上限', 'const nh = Math.min(world.hTop, h + dh / n);', 'const nh = h + dh / n;'],
  ['移動：高度不夾 floor（鑽地）', 'h = Math.max(nh, floorAt(world, x, y, nh));', 'h = nh;'],
  // 一幀
  ['dt 不設上限', 'dt = clamp(Number(dt) || 0, 0, DRONE.dtMax);', 'dt = Math.max(0, Number(dt) || 0);'],
  ['軟邊界：西／南邊不減速', 'vx * (vx < 0 ? edgeScale(x - b.x0, DRONE.buffer) :', 'vx * (vx < 0 ? 1 :'],
  ['軟邊界：東邊不減速', ': edgeScale(b.x1 - x, DRONE.buffer));', ': 1);'],
  ['軟邊界：北邊不減速', ': edgeScale(b.y1 - y, DRONE.buffer));', ': 1);'],
  ['軟邊界：往內也減速', 'vx * (vx < 0 ? edgeScale(x - b.x0, DRONE.buffer) : edgeScale(b.x1 - x, DRONE.buffer))', 'vx * Math.min(edgeScale(x - b.x0, DRONE.buffer), edgeScale(b.x1 - x, DRONE.buffer))'],
  ['軟邊界：高度上限不減速', 'const uh = vh > 0 ? vh * edgeScale(world.hTop - h, bh) : vh;', 'const uh = vh;'],
  ['軟邊界：倍率沒有 0.05 底（永遠到不了邊）', 'return Math.min(1, t * t * t + DRONE.slowFloor);', 'return Math.min(1, t * t * t);'],
  ['軟邊界：倍率線性', 'return Math.min(1, t * t * t + DRONE.slowFloor);', 'return Math.min(1, t + DRONE.slowFloor);'],
  ['軟邊界：壓到存著的速度（越壓越慢）', 'const ux = vx * (vx < 0', 'vx *= (vx < 0'],
  ['撞牆不清速度', '  if (moved.hitX) vx = 0; if (moved.hitY) vy = 0;\n', ''],
  ['搖桿不跟偏航（永遠朝北）', 'const yaw = pose.yaw * DEG, fx = -Math.sin(yaw)', 'const yaw = 0, fx = -Math.sin(yaw)'],
  ['速度不平滑（瞬間到）', 'const k = dt > 0 ? 1 - Math.exp(-dt / DRONE.tau) : 0;', 'const k = dt > 0 ? 1 : 0;'],
  ['貼邊不算高度上限', ' || world.hTop - moved.h <= t;', ';'],
  ['貼邊門檻 0（減速帶裡永遠碰不到）', 'const t = DRONE.touch, edge', 'const t = 0, edge'],
  // 控制器
  ['字卡：每幀都跳', 'if (out.edge && armed) { armed = false; notice = true;', 'if (out.edge) { notice = true;'],
  ['字卡：沒離開緩衝帶就重新計次', '} else if (!out.inBand) armed = true;', '} else armed = true;'],
  ['拖曳：往右拖偏航加', 'yawT -= ((x - drag.x)', 'yawT += ((x - drag.x)'],
  ['拖曳：俯仰不夾', 'pitchT = clamp(pitchT - ((y - drag.y) / Math.max(1, width)) * DRONE.yawPerWidth, DRONE.pitchMin, DRONE.pitchMax);', 'pitchT = pitchT - ((y - drag.y) / Math.max(1, width)) * DRONE.yawPerWidth;'],
  ['遠裁面不跟高度上限', 'far: farOf(w.hTop), notice };', 'far: DRONE.farMin, notice };'],
  ['遠裁面公式：不取 1000 下限', 'Math.max(DRONE.farMin, DRONE.farK * top)', 'DRONE.farK * top'],
  ['farClip：只改 [10]', 'm[10] = (far + near) * nf; m[14] = 2 * far * near * nf;', 'm[10] = (far + near) * nf;'],
  ['Hmax：不乘 1.1', 'return groundMax + (DRONE.hmaxK * (D / 2)) / Math.min(tV, tH);', 'return groundMax + (D / 2) / Math.min(tV, tH);'],
  ['Hmax：只看垂直視角', '/ Math.min(tV, tH);', '/ tV;'],
  ['飛行框：不外擴', 'box = { x0: Math.max(walk[0] - pad, edge)', 'box = { x0: Math.max(walk[0], edge)'],
  ['景深：不是全清楚', 'mode: 0, a: null', 'mode: 1, a: null'],
  ['速度曲線：水平沒上限', 'clamp(8 + 0.08 * agl, 8, 80)', 'Math.max(8, 8 + 0.08 * agl)'],
];

const base = await import(url(SOURCE));
void test('未變異：規則表全過（否則下面的「被殺」沒有意義）', async () => { assert.equal(await verdict(base), null); });
for (const [name, from, to] of MUTANTS) void test(`mutant killed: 空拍機：${name}`, { timeout: 120000 }, async () => {
  assert.equal(SOURCE.split(from).length, 2, `anchor must be in odin-drone.mjs exactly once: ${from}`);
  assert.ok(await verdict(await import(url(SOURCE.replace(from, () => to)))), `SURVIVED: ${name}`);
});
