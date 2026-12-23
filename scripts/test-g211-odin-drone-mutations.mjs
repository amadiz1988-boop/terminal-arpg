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
  ['不露白快算少了地平線那一圈', 'dy *= ch / flat; dz = lo; }', 'dy *= ch / flat; }'],
  ['分桶漏掉外擴 r（跨桶邊上的方盒看不到）', 'i = (b[0] - r) >> 4; i <= (b[2] + r) >> 4', 'i = b[0] >> 4; i <= b[2] >> 4'],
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
  ['速度不平滑（瞬間到）', 'const k = dt > 0 ? 1 - Math.exp(-dt / (mx || my || lift ? DRONE.tau : input.brake || DRONE.brakeTau)) : 0;', 'const k = dt > 0 ? 1 : 0;'], // r3 錨點跟著放桿滑停改寫，變異不變
  ['貼邊不算高度上限', ' || world.hTop - moved.h <= t;', ';'],
  ['貼邊門檻 0（減速帶裡永遠碰不到）', 'const t = DRONE.touch, edge', 'const t = 0, edge'],
  // 控制器
  ['字卡：每幀都跳', 'if (out.edge && armed) { armed = false; notice = true;', 'if (out.edge) { notice = true;'],
  ['字卡：沒離開緩衝帶就重新計次', '} else if (!out.inBand) armed = true;', '} else armed = true;'],
  ['拖曳：往右拖偏航加', 'yawT -= ((x - drag.x)', 'yawT += ((x - drag.x)'],
  ['拖曳：俯仰不夾', 'pitchT = clamp(pitchT + ((y - drag.y) / Math.max(1, width)) * DRONE.yawPerWidth, DRONE.pitchMin, DRONE.pitchMax);', 'pitchT = pitchT + ((y - drag.y) / Math.max(1, width)) * DRONE.yawPerWidth;'],
  ['拖曳：往上拖變低頭（12/23 前的方向）', 'clamp(pitchT + ((y - drag.y)', 'clamp(pitchT - ((y - drag.y)'],
  ['遠裁面不跟高度上限', 'far: farOf(w.hTop), notice });', 'far: DRONE.farMin, notice });'],
  ['遠裁面公式：不取 1000 下限', 'Math.max(DRONE.farMin, DRONE.farK * top)', 'DRONE.farK * top'],
  ['farClip：只改 [10]', 'm[10] = (far + near) * nf; m[14] = 2 * far * near * nf;', 'm[10] = (far + near) * nf;'],
  ['Hmax：不乘 1.1', 'return groundMax + (DRONE.hmaxK * (D / 2)) / Math.min(tV, tH);', 'return groundMax + (D / 2) / Math.min(tV, tH);'],
  ['Hmax：只看垂直視角', '/ Math.min(tV, tH);', '/ tV;'],
  ['飛行框：不外擴', 'box = { x0: Math.max(walk[0] - pad, edge)', 'box = { x0: Math.max(walk[0], edge)'],
  ['景深：不是全清楚', 'mode: 0, a: null', 'mode: 1, a: null'],
  ['速度曲線：水平沒上限', 'clamp(8 + 0.08 * agl, 8, 80)', 'Math.max(8, 8 + 0.08 * agl)'],
  // r2（12/09 使用者三句話＋中控 ①②③；LESSONS M36：續輪新增的判斷點同輪補齊）
  ['r2 細物：門檻退回 4 根（1 格招牌又會擋）', 'thinArea: 16,', 'thinArea: 4,'],
  ['r2 動畫細物：不濾窄邊（旗幟會擋）', '    if (Math.min(x1 - x0, y1 - y0) < DRONE.thinWidth / DRONE.per && Math.max(x1 - x0, y1 - y0) < DRONE.wallLen / DRONE.per) continue;', '    if (false) continue;'],
  ['r2 動畫細物：長的薄牆也濾', '&& Math.max(x1 - x0, y1 - y0) < DRONE.wallLen / DRONE.per) continue;', ') continue;'],
  ['r2 follow3：沒有煞車曲線', 'lim = Math.min(vMax, (w * n) / Math.sqrt(1 + (w * w * n) / aMax))', 'lim = Math.min(vMax, w * n)'],
  ['r2 follow3：不限加速度', 'k = dn > aMax * dt ? (aMax * dt) / dn : 1', 'k = 1'],
  ['r2 follow3：到了不停', '  if (n > 0 && (out[0] - t[0]) * e[0] + (out[1] - t[1]) * e[1] + (out[2] - t[2]) * e[2] >= 0) return [[...t], [0, 0, 0]];', '  if (false) return [[...t], [0, 0, 0]];'],
  ['r2 roll 不鎖 0（右向量帶一點高度）', 'r = [Math.cos(y), Math.sin(y), 0]', 'r = [Math.cos(y), Math.sin(y), 0.05]'],
  ['r2 空白：朝天的視線也算落地', '  if (!(d[2] < 0)) return false;\n', ''],
  ['r2 空白：不看北邊界', '&& y <= rect.y1;', ';'],
  ['r2 俯仰下限：只看上面兩角（貼邊往下看時下緣出圖）', '[[-1, 1], [1, 1], [-1, -1], [1, -1]].every', '[[-1, 1], [1, 1]].every'],
  ['r2 俯仰下限：二分方向反了', 'if (ok(m)) hi = m; else lo = m;', 'if (ok(m)) lo = m; else hi = m;'],
  ['r2 腳印係數：只看垂直視角（橫向出圖）', '1.03 * Math.hypot(...halfTan(fov, aspect))', '1.03 * halfTan(fov, aspect)[0]'],
  ['r2 上升：線性固定係數（不是 8 秒到頂）', '/ DRONE.liftTime);', '/ (3 * DRONE.liftTime));'],
  ['r2 上升：step 不用 liftK', 'sv = (world.liftK > 0 ? world.liftK * (agl + DRONE.liftBase) : speedV(agl)) * spd', 'sv = speedV(agl) * spd'],
  ['r2 全圖上限：不壓到腳印放得進地圖', 'top = Math.min(hTop, g0 + (half - DRONE.edgePad - 1) / k)', 'top = hTop'],
  ['r2 飛行框：不隨高度內縮', 'const m = DRONE.edgePad + Math.max(0, h - g0) * k;', 'const m = DRONE.edgePad;'],
  ['r2 局部上限：不看這一點離邊多遠', 'const ceil = w.boxAt ? Math.max(w.ceilAt(pose.x, pose.y), Math.min(w.hTop, pose.h)) : 0;', 'const ceil = w.boxAt ? w.hTop : 0;'],
  ['r2 帶寬：不跟局部上限縮（貼邊升不上去）', 'hBand: Math.min(w.hBand, Math.max(1, 0.3 * (ceil - (w.gMax ?? 0))))', 'hBand: w.hBand'],
  ['r2 鏡頭不追機身（直接貼機身＝晃）', 'const [want, nv] = follow3(cam, [pose.x, pose.y, pose.h], camV, DRONE.camTime, Infinity, vCap / DRONE.camRamp, t);', 'const want = [pose.x, pose.y, pose.h], nv = [0, 0, 0];'],
  ['r2 鏡頭不過碰撞', 'const m = move({ x: cam[0], y: cam[1], h: cam[2] }, want[0] - cam[0], want[1] - cam[1], want[2] - cam[2], camWorld);', 'const m = { x: want[0], y: want[1], h: want[2] };'],
  ['r2 鏡頭速度用擋下後的位移算（被夾回框內就暴衝）', 'camV = nv; cam = [m.x, m.y, m.h];', 'camV = t > 0 ? [(m.x - cam[0]) / t, (m.y - cam[1]) / t, (m.h - cam[2]) / t] : nv; cam = [m.x, m.y, m.h];'],
  ['r2 自動轉向：轉錯邊（往外轉）', 'yawT -= Math.sign(off) * turn;', 'yawT += Math.sign(off) * turn;'],
  ['r2 自動轉向：城中間也轉', 'band = clamp(1 - room / (2 * DRONE.buffer), 0, 1)', 'band = 1'],
  ['r2 自動轉向：朝城內也轉', 'sOff = clamp((Math.abs(off) - 45) / 45, 0, 1)', 'sOff = clamp(Math.abs(off) / 45, 0, 1)'],
  ['r2 俯仰下限不預判', '        if (w.rect) for (const s of [0.25, 0.5, 1, 2]) ahead = Math.max(ahead, pitchFloor(cam.map((c, i) => c + camV[i] * s), yawT, aspect(), w.rect, w.g0));\n', ''],
  ['r2 目標不夾下限（往上拖到底有死區）', 'if (pitchT < ahead + lead) pitchT = Math.min(DRONE.pitchMax, ahead + lead);', 'if (false) pitchT = 0;'],
  ['r2 不硬夾下限（進場第一幀露白）', 'if (pose.pitch < floorP && !(glide > 0)) { pose.pitch = floorP;', 'if (false) { pose.pitch = floorP;'],
  // r3（12/09 22:45 中控：常數照 GUIDE §3／§9.1 電影檔）
  ['r3 電影檔速度：不跟斜距（固定最低速）', 'clamp(DRONE.flowK * Math.max(1, agl) / Math.sin(Math.max(DRONE.home - 180, pitch - 180) * DEG), DRONE.flowMin, DRONE.flowMax)', 'DRONE.flowMin'],
  ['r3 電影檔速度：沒上限', 'clamp(DRONE.flowK * Math.max(1, agl) / Math.sin(Math.max(DRONE.home - 180, pitch - 180) * DEG), DRONE.flowMin, DRONE.flowMax)', 'Math.max(DRONE.flowMin, DRONE.flowK * Math.max(1, agl) / Math.sin(Math.max(DRONE.home - 180, pitch - 180) * DEG))'],
  ['r3 電影檔速度：step 沒用（回到巡航曲線）', 'sh = speedCine(agl, pose.pitch) * spd, sv =', 'sh = speedH(agl) * spd, sv ='],
  ['drone-easy 抬頭速度暴衝（俯角下限回 5°）', 'Math.max(DRONE.home - 180, pitch - 180)', 'Math.max(5, pitch - 180)'],
  ['r3 搖桿曲線拿掉', 'const mx = expo(clamp(Number(input.mx) || 0, -1, 1)), my = expo(clamp(Number(input.my) || 0, -1, 1))', 'const mx = clamp(Number(input.mx) || 0, -1, 1), my = clamp(Number(input.my) || 0, -1, 1)'],
  ['r3 放桿不滑停（煞車跟推桿一樣快）', '(mx || my || lift ? DRONE.tau : input.brake || DRONE.brakeTau)', '(DRONE.tau)'],
  ['r3 follow3：回到兩段 min', 'lim = Math.min(vMax, (w * n) / Math.sqrt(1 + (w * w * n) / aMax))', 'lim = Math.min(vMax, w * n, Math.sqrt(aMax * n))'],
  // drone-easy（12/16 R2：左手移動右手看、高度自動、放手就停、跟手、1:1、看天空、按鈕精簡）
  ['drone-easy 可抬頭回 185（看不到天空）', 'pitchMin: 150,', 'pitchMin: 185,'],
  ['drone-easy 放桿煞停回 0.4 s（放手滑很久）', 'brakeTau: 0.08,', 'brakeTau: 0.4,'],
  ['drone-easy 視線不平滑（逐幀鋸齒）', 'const k = 1 - Math.exp(-t / (glide > 0 ? 0.5 : DRONE.aimTau));', 'const k = 1;'],
  ['drone-easy 視線平滑太慢（0.4 s）', 'aimTau: 0.04,', 'aimTau: 0.4,'],
  ['drone-easy 偏航不跟目標', '        pose.yaw += (yawT - pose.yaw) * k;', '        pose.yaw += 0;'],
  ['drone-easy 不往前看（撞牆才爬）', '    for (const s of DRONE.ahead) up = Math.max(', '    for (const s of []) up = Math.max('],
  ['drone-easy 爬不及也不放慢（撞上去）', 'const slow = up > sv ? sv / up : 1;', 'const slow = 1;'],
  ['drone-easy 越過後不降回', 'let up = (w.ground(pose.x, pose.y) + hold - pose.h) / DRONE.descend;', 'let up = 0;'],
  ['drone-easy 按升降不改定高', 'if (lift) { hold = agl; return { mx, my, lift }; }', 'if (lift) return { mx, my, lift };'],
  ['drone-easy 放手不懸停（還在自動升降）', '    if (!mx && !my) return { mx, my, lift: 0 };\n', ''],
  ['drone-easy 回正沒作用', 'level() { if (on && !exploring) pitchT = DRONE.home; },', 'level() {},'],
  ['drone-easy 天空罩不算（往上看都算空白）', '  if (d[2] / n <= lo || !(flat > 0)) return lands(eye, d, z0, rect);\n', '  return lands(eye, d, z0, rect);\n'],
  ['drone-easy 霧帶角度用 25°（地圖邊外露硬線）', 'haze: 15,', 'haze: 25,'],
];

const base = await import(url(SOURCE));
void test('未變異：規則表全過（否則下面的「被殺」沒有意義）', async () => { assert.equal(await verdict(base), null); });
for (const [name, from, to] of MUTANTS) void test(`mutant killed: 空拍機：${name}`, { timeout: 120000 }, async () => {
  assert.equal(SOURCE.split(from).length, 2, `anchor must be in odin-drone.mjs exactly once: ${from}`);
  assert.ok(await verdict(await import(url(SOURCE.replace(from, () => to)))), `SURVIVED: ${name}`);
});
