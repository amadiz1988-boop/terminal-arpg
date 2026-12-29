// G8L-211 怪群開得起來（第 3 項）：忙完一定恢復、連打 5 波不累積。
// 規則（工作單 g211-swarm-ready 第 3 項）：30 隻打 60 秒 → 剩 0 隻，10 秒內每格工作量回到開始時的水準；連續 5 波，貼圖、特效、數字、監聽器…數量回到起點。
// 真舞台、真原廠畫面迴圈、真的特效與傷害模組（lib/swarm-recovery-page.mjs）；步進時鐘，量次數不量毫秒。改壞的版本（MUTANTS）同一套判定必須紅。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';
import { leakProbe } from './lib/leak-probe.mjs';
import { compileLog, glCounter, recoveryServer, stepClock } from './lib/swarm-recovery-page.mjs';

let browser;
before(async () => { browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }); });
after(async () => { await browser?.close(); });

// 先打一小波：著色器、共用貼圖這些只建一次的先建好，再放掉快取（原廠檔案快取 30 秒、特效類別 10 秒），這時候才是「起點」
const battle = async ([seconds, waves]) => {
  const { run, away, swarm, look } = window.__page.do, rest = async () => { swarm(0); await run(5000); await away(45000); }; // 先演完，再等原廠的檔案快取清掉（MemoryManager.js：每 10 秒看一次、30 秒沒用到的）
  swarm(30); await run(3000); await rest();
  const start = await look(); swarm(30); await run(12000); const early = await look(8000); await run(seconds * 1000 - 28000); const busy = await look(8000); swarm(0); // 12 秒暖好；招式、倒下、補怪 8 秒輪一圈，比整圈才公平
  const back = []; for (let s = 1; s <= 10; s++) back.push(await look());
  await away(45000); const wave = [];
  for (let w = 0; w < waves; w++) { swarm(30); await run(4000); await rest(); wave.push(await look()); }
  return { start, early, busy, back, wave };
};
async function scene({ mutate, play = battle, args = [60, 5] } = {}) {
  const server = await recoveryServer({ mutate }), context = await browser.newContext({ viewport: { width: 160, height: 208 } }), page = await context.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    for (const f of [stepClock, leakProbe, glCounter, compileLog]) await page.addInitScript(f);
    await page.goto(server.url);
    for (const end = Date.now() + 240000; ;) { const s = await page.evaluate(() => ({ ready: window.__page?.ready, error: window.__page?.error })); assert.ok(!s.error, s.error); if (s.ready) break; assert.ok(Date.now() < end, '舞台四分鐘沒開起來'); await new Promise(r => setTimeout(r, 500)); }
    const seen = await page.evaluate(play, args);
    return { ...seen, errors };
  } finally { await context.close(); await server.close(); }
}
const near = (now, was) => now <= was * 1.02 + 0.5; // 主角待機動作每秒的張數不一定整除，差一筆以內算一樣
const sameSky = (start, rest) => { for (const r of rest) assert.equal(r.sky, start.sky, '測試中途換了天氣，每格工作量不能比（lib/swarm-recovery-page.mjs START 另挑一個時刻）'); };
function judge({ start, early, busy, back, wave, errors }) {
  sameSky(start, [early, busy, ...back, ...wave]);
  for (const k of ['effects', 'numbers', 'counted', 'events']) assert.equal(start.live[k], 0, `起點就要乾淨：${k} ${start.live[k]}`);
  assert.ok(busy.work.draws > start.work.draws * 3 && busy.live.actors > 20 && busy.live.textures > start.live.textures, `有在忙：${JSON.stringify(busy)}`);
  for (const k of ['calls', 'draws', 'uploads']) assert.ok(busy.work[k] <= early.work[k] * 1.1, `越打越多：每格 ${k} ${early.work[k]} → ${busy.work[k]}`);
  for (const x of [start, busy]) assert.deepEqual([x.level, x.cap], [1, 0], '技能光開著、平衡器沒有收東西');
  const at = back.findIndex(b => Object.keys(start.work).every(k => near(b.work[k], start.work[k])) && ['effects', 'numbers', 'counted', 'events', 'actors'].every(k => b.live[k] <= start.live[k]));
  assert.ok(at >= 0, `10 秒內沒有回到開始時的水準：開始 ${JSON.stringify([start.work, start.live])} 第 10 秒 ${JSON.stringify([back[9].work, back[9].live])}`);
  for (const b of back.slice(at)) for (const k of Object.keys(start.work)) assert.ok(near(b.work[k], start.work[k]), `回來之後又變多：${k} ${b.work[k]}`);
  for (const [i, w] of wave.entries()) {
    // 著色器、緩衝：怪離場時原廠直接清掉牠身上的特效，那種特效共用的一支著色器、一個緩衝留著給下次（EffectManager.js:335-356），最多差用過的種類數
    for (const k of Object.keys(start.live)) assert.ok(w.live[k] <= start.live[k] + (k === 'programs' || k === 'buffers' ? w.kinds : 0), `第 ${i + 1} 波之後 ${k}：${start.live[k]} → ${w.live[k]}`);
    for (const k of Object.keys(start.work)) assert.ok(near(w.work[k], start.work[k]), `第 ${i + 1} 波之後每格 ${k}：${start.work[k]} → ${w.work[k]}`);
  }
  assert.deepEqual(errors, []);
  return at + 1;
}

test('30 隻打 60 秒再清空：10 秒內每格工作量回到開始時；再打 5 波，存活數都回到起點', { timeout: 900000 }, async () => {
  const seen = await scene(), at = judge(seen), line = r => JSON.stringify({ ...r.work, ...r.live });
  console.log(`開始 ${line(seen.start)}\n第 12～20 秒 ${line(seen.early)}\n最後 8 秒 ${line(seen.busy)}\n清空後第 ${at} 秒回到開始時\n第 5 波之後 ${line(seen.wave[4])}`);
});

// 斷界定格約 7 秒、合上時 30 隻同一刻倒下（工作單第 4 項）：那 7 秒不是卡，兩支降級都不准動；倒下之後 10 秒內回到開始時
const strike = async () => { const { run, swarm, look, freeze } = window.__page.do, cuts = []; await run(3000); const start = await look(); for (let i = 0; i < 3; i++) { swarm(30); await run(4000); await freeze(6920); const after = await look(); await run(9000); cuts.push({ after, later: await look() }); } swarm(0); return { start, cuts }; };
function judgeStrike({ start, cuts, errors }) {
  sameSky(start, cuts.flatMap(c => [c.after, c.later]));
  for (const [i, { after, later }] of cuts.entries()) {
    assert.deepEqual([after.level, after.cap], [1, 0], `第 ${i + 1} 刀：定格那段被當成卡，畫面增強 ${after.level}、平衡器 ${after.cap}`); assert.ok(after.live.actors > 20, '30 隻正在倒下');
    for (const k of ['effects', 'numbers', 'counted', 'events', 'actors']) assert.ok(later.live[k] <= start.live[k], `第 ${i + 1} 刀之後 10 秒 ${k}：${start.live[k]} → ${later.live[k]}`); for (const k of Object.keys(start.work)) assert.ok(near(later.work[k], start.work[k]), `第 ${i + 1} 刀之後 10 秒每格 ${k}：${start.work[k]} → ${later.work[k]}`);
  }
  assert.deepEqual(errors, []);
}
test('斷界定格 7 秒、30 隻同一刻倒下，連續三刀：不降級，10 秒內回到開始時', { timeout: 600000 }, async () => { judgeStrike(await scene({ play: strike })); });
test('改壞也抓得到：定格那段當成卡（場景沒畫沒有告訴降級器）', { timeout: 600000 }, async () => {
  const seen = await scene({ play: strike, mutate: { 'odin-rbl-stage.mjs': ['if (drawn === shown) balance.hold(1, performance.now()); else dots.frame(); shown = drawn;', 'if (drawn !== shown) dots.frame(); shown = drawn;'] } }); assert.throws(() => judgeStrike(seen), /定格那段被當成卡/);
});

// FPS-4 g（12/23 切頁不畫）：切到背包等頁（眼睛暫停→stage.away；回來眼睛每格都叫 size），怪照打、事件照收，畫面一秒最多畫一格；清單不積、平衡器不降級；回來下一格就是新畫面
const turned = async ([seconds]) => {
  const { run, swarm, look, stage } = window.__page.do, N = window.__gl, frames = async n => { let painted = 0; for (let i = 0; i < n; i++) { const was = N.draws; await run(1000 / 60); if (N.draws !== was) painted++; } return painted; };
  swarm(30); await run(12000); const seen = await look(8000), before = await frames(60); stage.away(true); const per = []; for (let s = 0; s < 6; s++) per.push(await frames(60));
  const early = await look(8000); await run(seconds * 1000); const late = await look(8000); stage.size(160, 208, 1, 80, 110); const back = [await frames(1), await frames(60)]; const after = await look(8000); swarm(0); return { seen, before, per, early, late, back, after };
};
function judgeTurned({ seen, before, per, early, late, back, after, errors }) {
  assert.deepEqual(errors, []); assert.equal(before, 60); assert.ok(per.every(n => n <= 1) && per.reduce((a, n) => a + n) >= 5, `切走之後每秒畫幾格：${per}`); assert.deepEqual(back, [1, 60], '回來下一格就畫，之後照常 60 格');
  for (const [name, x] of [['切走一陣子', early], ['切走很久', late]]) { assert.ok(x.live.actors > 20 && x.live.actors <= seen.live.actors + 30, `${name}的怪數 ${seen.live.actors} → ${x.live.actors}`); for (const k of ['effects', 'counted', 'numbers']) assert.ok(x.live[k] <= seen.live[k] * 1.25 + 20, `${name}和看著的時候差不多：${k} ${seen.live[k]} → ${x.live[k]}`); assert.ok(x.work.draws < seen.work.draws / 20, `${name}每格畫幾筆 ${seen.work.draws} → ${x.work.draws}`); }
  for (const x of [early, late]) assert.ok(x.live.events <= seen.live.events * 2 + 40, `排著的事件 ${seen.live.events} → ${x.live.events}（一秒才收一次，最多多一秒份）`);
  for (const k of ['actors', 'effects', 'numbers', 'counted', 'textures', 'buffers', 'listeners']) assert.ok(late.live[k] <= early.live[k] * 1.25 + 20, `越積越多：${k} ${early.live[k]} → ${late.live[k]}`);
  assert.deepEqual([early.level, early.cap, late.level, late.cap, after.level, after.cap], [1, 0, 1, 0, 1, 0], '切頁不是卡，平衡器不降級'); assert.ok(after.work.draws > seen.work.draws * 0.8 && after.work.draws < seen.work.draws * 1.2, `回來每格畫幾筆 ${seen.work.draws} → ${after.work.draws}`);
}
test('切到背包等頁一分鐘：每秒最多畫一格、怪與特效不積、平衡器不降級，回來下一格就是新畫面', { timeout: 900000 }, async () => { const seen = await scene({ play: turned, args: [Number(process.env.AWAY_SECONDS ?? 60)] }), line = r => JSON.stringify({ ...r.work, ...r.live }); console.log(`看著 ${line(seen.seen)}${String.fromCharCode(10)}切走後 ${line(seen.early)}${String.fromCharCode(10)}切走最後 ${line(seen.late)}${String.fromCharCode(10)}回來 ${line(seen.after)}`); judgeTurned(seen); });
for (const [name, mutate, why] of [
  ['切走照畫', { 'odin-hunt-stage.mjs': ['if (away() && tick >= paintedAt', 'if (false && tick >= paintedAt'] }, /每秒畫幾格/], ['切走完全不畫', { 'odin-hunt-stage.mjs': ['AWAY_MS = 1000;', 'AWAY_MS = Infinity;'] }, /每秒畫幾格|怪數|越積越多/], ['沒畫的格當成卡', { 'odin-rbl-stage.mjs': ['if (drawn === shown) balance.hold(1, performance.now()); else dots.frame(); shown = drawn;', 'if (drawn !== shown) dots.frame(); shown = drawn;'] }, /不降級/], ['回來沒收回', { 'odin-rbl-stage.mjs': ['      away = false;' + String.fromCharCode(10), ''] }, /回來下一格|每秒畫幾格|Expected values/],
]) test(`改壞也抓得到（切頁）：${name}`, { timeout: 600000 }, async () => { const seen = await scene({ play: turned, args: [15], mutate }); assert.throws(() => judgeTurned(seen), why); });

// FPS-1（使用者 12/23：忽然卡）：地圖出來之後，第一次抬頭、第一次打怪、停打再打、第一次打雷、第一次進沉浸、換一張圖，都不再當場編著色器（擋風玻璃自己的那幾支歸玻璃的工作單，不算）
const surprises = async () => {
  const { run, swarm, stage, enter } = window.__page.do, seen = {}; let gfx = null; stage.probe(({ parts }) => { gfx = parts().gfx; });
  const during = async (name, act, ms = 1500) => { const n = window.__compiled.length; await act(); await run(ms); seen[name] = window.__compiled.slice(n).filter(file => !file.startsWith('odin-glass') && file !== 'odin-gfx.mjs<odin-gfx-touch.mjs'); }; // odin-gfx-touch：設計成背景編、沒好就先不畫（buildLater；test-g211-entry-stall.mjs 守著）
  await during('第一次抬頭', async () => { for (let y = 190; y > 60; y -= 10) { stage.cameraLook(80, y); await run(17); } stage.cameraLook(null); });
  for (let y = 60; y < 200; y += 10) { stage.cameraLook(80, y); await run(17); } stage.cameraLook(null); await run(1500); // 放手後鏡頭留在天空（設計如此）：拉回來，不然怪與特效在畫面外不畫，後面幾步什麼都量不到
  await during('第一次打怪', () => swarm(8), 3000);
  await during('停打 12 秒再打', async () => { swarm(0); await run(12000); swarm(8); }, 3000);
  await during('第一次打雷', async () => { gfx.forceWeather('storm'); await run(500); gfx.forceThunder(); });
  swarm(0); document.documentElement.classList.add('odin-fs'); await run(5000); // 全螢幕穩定 3 秒後的閒置預熱（odin-hunt-stage.mjs WARM_MS：景深、小格）是設計好的
  await during('第一次進沉浸', () => stage.immersive(true)); stage.immersive(false);
  await during('換一張圖再打', async () => { await enter('prt_fild05'); swarm(8); }, 3000);
  return { seen };
};
const judgeSurprises = ({ seen, errors }) => { assert.deepEqual(errors, []); assert.deepEqual(seen, Object.fromEntries(Object.keys(seen).map(k => [k, []]))); assert.equal(Object.keys(seen).length, 6); };
test('遊玩中一支著色器都不編：第一次抬頭、第一次打怪、停打 12 秒再打、第一次打雷、第一次進沉浸、換一張圖', { timeout: 600000 }, async () => { judgeSurprises(await scene({ play: surprises })); });
for (const [name, mutate, when] of [
  ['同一支不留著', { 'odin-rbl-stage.mjs': ['  programs = keepPrograms(Renderer.gl);', '  programs = true;'] }, ['停打 12 秒再打', '換一張圖再打']],
  ['技能特效沒有先編', { 'odin-rbl-stage.mjs': [' warmEffects(Renderer.gl, lookIdle);', ''] }, ['第一次打怪']],
  ['天空沒有先編', { 'odin-rbl-stage.mjs': ['hunt?.warm(Renderer.gl);', ''], 'odin-cinema-stage.mjs': ['    else { skyDome.warm(gl); ridge?.warm(gl); }\n', ''] }, ['第一次抬頭']],
]) test(`改壞也抓得到（遊玩中才編）：${name}`, { timeout: 600000 }, async () => { const { seen } = await scene({ play: surprises, mutate }); for (const k of when) assert.ok(seen[k].length, `${k} 沒抓到：${JSON.stringify(seen)}`); });

// [改壞什麼, 檔, 原文, 換成, 要抓到什麼]：每一種「放大」或「不還」都要被同一套判定抓到，而且是抓到那一樣
const MUTANTS = [
  ['晚一步放的特效從來沒放（技能光）', 'odin-gfx-light.mjs', 'for (const [f, self, args] of owed.splice(0)) f.apply(self, args); }', '}', /textures|effects/],
  ['演完的傷害數字沒刪貼圖', 'vendor/rbl/Renderer/Effects/Damage.js', 'if (damage.isDisposable) {\n\t\t\t\t\tgl.deleteTexture(damage.texture);\n\t\t\t\t}', '', /textures/],
  ['怪群特效名額沒還', 'odin-mob-swarm.mjs', 'if (mine === gen) { effects--; if (byHero) own--; }', '', /counted/],
  ['每加一個特效就多掛一個監聽', 'odin-gfx-light.mjs', '    return fxAdd.apply(this, arguments); // oxlint-disable-line', '    window.addEventListener("resize", () => effect); return fxAdd.apply(this, arguments); // oxlint-disable-line', /listeners/],
  ['補畫的清單沒清乾淨（每格多重畫兩個以前的）', 'odin-gfx-light.mjs', 'let r, list, after; calls = [];', 'let r, list, after; calls = (globalThis.__keep ??= []); calls.length = Math.min(calls.length, frames * 2);', /越打越多/],
];
for (const [name, file, from, to, what] of MUTANTS) test(`改壞也抓得到：${name}`, { timeout: 600000 }, async () => {
  const seen = await scene({ mutate: { [file]: [from, to] }, args: [28, 2] }); let why = '';
  try { judge(seen); } catch (error) { why = String(error.message).split('\n')[0]; }
  assert.match(why, what, '沒有抓到那一樣'); console.log(`抓到｜${name}｜${why.slice(0, 160)}`);
});
