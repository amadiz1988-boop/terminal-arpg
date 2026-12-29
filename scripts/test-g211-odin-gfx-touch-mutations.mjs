// G8L-211 雨、沙、雪碰得到人：每條規則故意改壞一次，test-g211-odin-gfx-touch.mjs（與雨的 R4 那條）對應的測試必須紅。
// 改壞的那份只在記憶體（另開一個程序，registerHooks 換掉載進來的原文），不寫產品檔。錨點不是恰好一處＝工具錯誤，直接紅。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const ROOT = resolve(import.meta.dirname, '..'), TOUCH = 'odin-gfx-touch.mjs', PRINTS = 'odin-gfx-prints.mjs', GLSL = 'odin-gfx-touch-glsl.mjs', RAIN = 'odin-gfx-rain.mjs', GROUND = 'odin-ground-kinds.mjs', ANCHOR = 97;
const SELF = 'scripts/test-g211-odin-gfx-touch.mjs', RAINY = 'scripts/test-g211-odin-gfx-rain.mjs';
// [改壞什麼, 檔, 原文, 換成, 必須紅的測試（名字開頭）, 測試檔]
const MUTANTS = [
  // 開關與名單
  ['預設又關回去', TOUCH, "return q !== 'old';", "return q === 'new';", 'touch: 預設開'],
  ['鏡頭外的人也算', TOUCH, '|| !inView(e)) return;', ') return;', 'touch: 名單最多'],
  ['會飛的也有腳印', TOUCH, 'if (shape.low > TOUCH.hover) return null; ', '', 'touch: 腳印的種類'],
  // 晴天的草地、泥土、石板什麼都沒有（使用者 12/25）
  ['沒列到的地也有反應', GROUND, '& 0xffffff) ?? 0;', '& 0xffffff) ?? 1;', '地面種類'],
  ['草地、泥土、石板又有反應', TOUCH, 'return !k || wade(x, z) ? -1 : k; }, look =', 'return wade(x, z) ? -1 : k || LOOK.sand; }, look =', '晴天的草地'],
  // 腳印
  ['草地、石板也蓋腳印', TOUCH, 'if (soft(cx, cz)) world.stamp(', 'world.stamp(', '腳印: 只在沙地'],
  ['瞬間移動也一路蓋過去', TOUCH, 'if (d > T.jump) {', 'if (false) {', '腳印: 只在沙地'],
  ['左右腳不輪流', TOUCH, 'p.foot = -p.foot;', '', '腳印: 走路一步'],
  ['被擊退不留拖痕', TOUCH, 'was < 0.9 && p.slid >= 0.9', 'false', '腳印: 被擊退'],
  ['同一塊地越疊越深', PRINTS, 'fade(i, T.worn);', 'fade(i, 1);', '腳印表'],
  ['風大也一樣慢填平', PRINTS, 'clock += dt * (fill ?? 1 + T.gust * Math.max(0, gust - 0.35));', 'clock += dt;', '腳印表'],
  // 大招：坑
  ['腳印不抹平', PRINTS, 'fade(i, d < R * 0.8 ? 0 : 0.35);', 'fade(i, 1);', '大招: 範圍裡'],
  ['同一個地方每一波都另外疊一塊', PRINTS, 'const again = k >= 0;', 'k = -1; const again = false;', '大招: 範圍裡'],
  ['小招也整片翻亂', PRINTS, 'const big = R >= 6 || b.wave >= 3,', 'const big = true,', '大招: 一套規則'],
  ['第一波就全部挖出來', PRINTS, 'b.wave === 1 ? (big ? 4 : mid ? 3 : 1) : big ? 3 : 1', '99', '大招: 一套規則'],
  ['不先落在怪腳下', PRINTS, '? near.shift() : [0, 0]', '? null : [0, 0]', '大招: 一套規則'],
  ['下一塊沒地方放時舊的啪一下不見', PRINTS, '.length >= T.blasts) rush();', '.length >= 99) rush();', '大招: 一套規則'],
  ['畫的面積沒有上限', PRINTS, '> T.area && rush());', '> 1e9 && rush());', '大招: 一套規則'],
  ['名額滿了新的就挖不出來', PRINTS, 'let add = Math.min(most - b.pits.length,', 'let add = Math.min(12 - blasts.reduce((n, q) => n + (held(q) ? q.pits.length : 0), 0), most - b.pits.length,', '大招: 一套規則'],
  ['讓出名額的那塊不填平', PRINTS, 'if (b.hurry) b.late +=', 'if (false) b.late +=', '大招: 一套規則'],
  ['沙塊撒到圖外面被切一刀', PRINTS, 'Math.max(0, F - half * 0.85)', '9', '大招: 一套規則'],
  ['雪地也打出坑', TOUCH, 'if (world.look(x, z) === LOOK.sand) world.blast(', 'if (soft(x, z)) world.blast(', '大招: 照範圍'],
  ['坑長到草地上', PRINTS, 'if (gap > far && sandy(q[0] + x, q[1] + z))', 'if (gap > far)', '大招: 打在沙地和草地'],
  ['草地那一邊也畫', PRINTS, 'only ? Number(only(X, Z)) : ink', 'ink', '大招: 打在沙地和草地'],
  ['什麼都沒有的格子也畫', PRINTS, '(xa, xb, za, zb) => !b.marks.some(', '(xa, xb, za, zb) => false && !b.marks.some(', '大招: 一套規則'],
  ['光照實從畫面下方來（坑看成土堆）', PRINTS, 'up = Math.max(Math.abs(away), 0.35)', 'up = away', '大招: 光'],
  // 真的 WebGL2 印坑、貼地（那一條自己讀檔案，所以改壞的那一處用環境變數帶過去）
  ['不看太陽，沒有亮面暗面', PRINTS, 'uLamp.z * dot(g, uLamp.xy)', '0.0 * dot(g, uLamp.xy)', '大招: 真的 WebGL2'],
  ['填平時亮暗不重算', PRINTS, 'Math.abs(k - b.lit) > 0.02 ||', 'false ||', '大招: 真的 WebGL2'],
  ['子畫面的鏡頭也改到主畫面的光', PRINTS, 'if (main) { main = false; lampOf(view, sun, aim); }', 'lampOf(view, sun, aim);', '大招: 真的 WebGL2'],
  ['每一格都重印', PRINTS, 'for (const [x, z, r, kind, turn] of b.jobs.splice(0))', 'for (const [x, z, r, kind, turn] of b.jobs)', '大招: 真的 WebGL2'],
  ['印完沒把畫布還回去', PRINTS, 'gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.viewport(...view);', '', '大招: 真的 WebGL2'],
  ['填平後貼圖不還', PRINTS, 'if (b.tex && prints.left(b) <= 0.01) drop(b);', ';', '大招: 真的 WebGL2'],
  ['換圖不還腳印的緩衝', PRINTS, 'gl.deleteVertexArray(vao); gl.deleteBuffer(buf);', 'gl.deleteVertexArray(vao);', '大招: 真的 WebGL2'],
  // 大招：塵
  ['塵的片數沒有上限', TOUCH, 'if (sum <= PART.billow) break; a[o + 6]', 'break; a[o + 6]', '大招的塵: 貼地滾的'],
  ['怪一倒地就把大招的塵擠掉', TOUCH, 'if (on.wave && !under) ring(', 'if (on.wave) ring(', '大招的塵: 貼地滾的'],
  ['下雨的水圈也換成塵', TOUCH, 'const d = dusty(look), secs', 'const d = true, secs', '大招的塵: 貼地滾的'],
  ['大招的塵被白光蓋完就沒了', TOUCH, 'last: Object.freeze([0.55, 2.3, 2.3])', 'last: Object.freeze([0.55, 0.7, 0.7])', '著色器'],
  ['平衡器減量時塵還在', TOUCH, 'if (!any || given <= 0.5 || w.dirty || !usable()) return;', 'if (!any || w.dirty || !usable()) return;', '大招的塵: 畫在人物之前'],
  // 平衡器第 2 級起整組關
  ['整組關時人物之後還在畫', TOUCH, 'if (!(few > 0)) { if (logic.people.length) logic.clear(); return 0; }', '', '平衡器: 給 0 成'],
  ['整組關時地上的還在畫', TOUCH, 'if (!(given > 0)) return; if (on.print) {', 'if (on.print) {', '平衡器: 給 0 成'],
  ['關著時打中的回來才補', TOUCH, 'if (logic.people.length) logic.clear(); return 0;', 'return 0;', '平衡器: 給 0 成'],
  ['關著時腳印不會老', TOUCH, 'prints.prints.step(dt, plan.gust, field.deep > 0 ? field.fill : null); if (few > 0) logic.step(', 'if (few > 0) prints.prints.step(dt, plan.gust); if (few > 0) logic.step(', '平衡器: 給 0 成'],
  // 幾個人同時放大招
  ['疊在一起的大招每塊都整塊畫', PRINTS, 'if (big) bury(b, R * 0.9);', '', '大招: 大的整片翻過去'],
  ['小招也把大的挖掉', PRINTS, 'if (big) bury(b, R * 0.9);', 'bury(b, R * 0.9);', '大招: 大的整片翻過去'],
  // 長相（真的畫出來看，用這個檔自己的瀏覽器測試）
  ['雪地揚起來的塵是褐色', GLSL, 'look == 2 ? -u : u,', 'u,', '著色器'],
  // 雨與命中
  ['雨天每一步都濺', TOUCH, 'if (t - p.ringAt < T.ringMs) return;', '', '雨: 腳邊'],
  ['水花從腳邊也冒', TOUCH, 'if (y < E.top * T.shoulder) continue;', '', '雨: 頭肩'],
  ['沒打中也濺', TOUCH, 'if (!(damage > 0) || !e ||', 'if (!e ||', '命中'],
  ['同一隻連著濺', TOUCH, '< T.sameMs) continue;', '< 0) continue;', '命中'],
  ['沒有東西也送指令', TOUCH, 'q += logic.waves.n * PART.wave; if (!q || !usable()) return 0;', 'q += logic.waves.n * PART.wave; if (!usable()) return 0;', '成本: 沒下雨'],
  // R4
  ['不會下雨的圖每格又補建一次落點圖', RAIN, '&& (plan.target > 0 || needed())) start();', ') start();', 'odin-gfx-rain install: 不會下雨', RAINY],
  ['進圖就建', RAIN, 'if (!needed()) return; ', '', 'odin-gfx-rain install: 不會下雨', RAINY],
];
const hook = (file, from, to) => 'data:text/javascript,' + encodeURIComponent(`import { registerHooks } from 'node:module';
registerHooks({ load(url, context, next) { const r = next(url, context); if (!url.endsWith(${JSON.stringify(`/dashboard/${file}`)})) return r; const s = String(r.source), n = s.split(${JSON.stringify(from)}).length - 1; if (n !== 1) { console.error('ANCHOR', n); process.exit(${ANCHOR}); } return { ...r, source: s.replace(${JSON.stringify(from)}, () => ${JSON.stringify(to)}) }; } });`);
const run = (args, name, env = {}) => new Promise(done => { let out = ''; const c = spawn(process.execPath, ['--test-reporter=tap', `--test-name-pattern=^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, ...args], { cwd: ROOT, windowsHide: true, timeout: 90000, env: { ...process.env, NODE_OPTIONS: '', NODE_TEST_CONTEXT: '', ...env } }); for (const s of [c.stdout, c.stderr]) s.on('data', d => { out += d; }); c.on('close', code => done({ code, out })); }); // 選項要在檔名前面，放後面會變成整份都跑

void test('沒改壞時每一條都是綠的（名字對得到、真的有跑）', { timeout: 300000 }, async () => {
  for (const [file, name] of new Set(MUTANTS.map(m => [m[5] ?? SELF, m[4]].join('|')).values().map(x => x.split('|')))) { const r = await run([file], name); assert.equal(r.code, 0, `${name}\n${r.out.slice(-1500)}`); assert.match(r.out, new RegExp(`^ok \\d+ - ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'm'), `${name}：沒跑到`); }
});
for (const [what, file, from, to, name, in_ = SELF] of MUTANTS) void test(`改壞：${what} → ${name}`, { timeout: 120000 }, async () => {
  if (name.includes('WebGL2')) assert.equal(readFileSync(resolve(ROOT, 'ops/ro-stack/dashboard', file), 'utf8').split(from).length, 2, '錨點不是恰好一處');
  const r = await (name.includes('WebGL2') ? run([in_], name, { TOUCH_MUTANT: JSON.stringify({ file, from, to }) }) : run(['--import', hook(file, from, to), in_], name)); assert.notEqual(r.code, ANCHOR, '錨點不是恰好一處'); assert.notEqual(r.code, 0, '沒被抓到'); assert.match(r.out, /^not ok \d+ - /m); assert.match(r.out, /ERR_ASSERTION|TypeError|testTimeoutFailure/, r.out.slice(-1200));
});
