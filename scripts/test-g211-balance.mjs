// G8L-211 畫質平衡器的純邏輯（odin-balance.mjs；規則出處：g211-phone-std/BALANCER-PLAN.md，中控 12/22 21:3x 審過）。
// 假時鐘：給每幀毫秒與事件，看級數、原因、每一項幾成。不開瀏覽器、不量真的時間。每個判斷點一個變異，必須紅。
// 期望值出處：計畫第 2～5 節的數字（12／8 隻、1 秒、5 秒、1→2→4 分鐘、120／40／25 毫秒），不是從程式抄。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const read = file => readFileSync(join(import.meta.dirname, '../ops/ro-stack/dashboard', file), 'utf8'), SOURCE = read('odin-balance.mjs'), FEED = read('odin-balance-feed.mjs');
let seq = 0;
const load = (from, to, source = SOURCE) => { if (from !== undefined) assert.equal(source.split(from).length, 2, `變異錨點要剛好一處：${from}`); const text = from === undefined ? source : source.replace(from, () => to); return import(`data:text/javascript;base64,${Buffer.from(`${text}\n// ${seq++}`).toString('base64')}`); };
const F = 1000 / 60, LAST = 4, KNOBS = ['glow', 'card', 'shadow', 'glassFine', 'rain', 'dof', 'glassAir', 'touch', 'lamps', 'stone', 'seam', 'ridge', 'clouds', 'sealife', 'seacast', 'undersea', 'sea', 'spray', 'dots']; // touch：雨、沙、腳下的地碰到人的反應（12/24 新增：第 1 級減量、第 2 級起關）
// cost(級, 開始後幾毫秒)＝這一格幾毫秒；events：[幾毫秒, (平衡器, 現在) => …]；each：每格看一次
function run(mod, { phone = true, cost = () => F, seconds, events = [], each = () => {}, b = null, start = 5000 }) {
  const log = []; b ??= mod.createBalance({ phone, onLevel: (level, why, at, ms) => log.push({ level, why, at: at - start, ms }) });
  const left = [...events].sort((x, y) => x[0] - y[0]); let now = start;
  while (now - start < seconds * 1000) { const ms = cost(b.level, now - start); now += ms; while (left.length && left[0][0] <= now - start) left.shift()[1](b, now); b.frame(ms, now); each(b, now - start, ms); }
  return { b, log, whys: log.map(x => x.why), levels: log.map(x => x.level), now };
}
const full = b => KNOBS.every(k => b.amount(k) === 1) && b.level === 0;
const jitter = t => F + 1.5 * Math.sin(t / 37) + (Math.floor(t / 1000) % 20 === 7 && t % 1000 < 20 ? 17 : 0); // 每 20 秒掉一格：平常就會有
// 像真手機：螢幕節奏 beat（60 或低電量 30），主執行緒忙，每格開工晚 0～late 毫秒，零星掉一格（drop），偶爾一格晚 25 毫秒、下一格就變很短（stall）
const noisy = (beat, late, drop, stall = 0) => { let seed = 7, was = 0; const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff); return () => { const next = rnd() < stall ? 25 : rnd() * late, ms = beat * (rnd() < drop ? 2 : 1) + next - was; was = next; return ms; }; };
const crowd = (from, to) => [[from, (b, t) => b.mobs(20, t)], [to, (b, t) => b.mobs(3, t)], [to + 5100, (b, t) => b.mobs(3, t)]];
const quickly = [0, (b, t) => { for (let i = 8; i > 0; i--) b.seen(F, t - i * F); }]; // 載圖時看到連續幾格 60（odin-balance-feed.mjs look）

const RULES = {
  async 抬頭低頭來回(mod) { // 抬頭要第 3 級才順、低頭都順，每 20 秒換一次：試升沒撐滿 1 分鐘就又慢＝失敗，越等越久；以前撐 10～30 秒不算失敗、撐 30 秒還算成功，每分鐘升降一次
    const r = run(mod, { cost: (level, t) => (Math.floor(t / 20000) % 2 && level < 3 ? 30 : F), seconds: 600 }), ups = r.log.filter(x => x.why === 'try').map(x => x.at);
    assert.deepEqual(ups.slice(1).map((x, i) => Math.round((x - ups[i]) / 60000)), [2, 4], `${ups}`); assert.ok(r.log.every((x, i) => x.why !== 'slow' || !r.log[i - 1] || r.log[i - 1].why === 'slow'), '試升後又慢一律記成失敗');
  },
  async 剛降完不試升(mod) { // 150040 12/28 10:02 剛降 5 秒就升回去、09:42 隔 28 秒：間隔以前只從上次試升算起，很久沒試過的手機一降完就升，畫面來回變
    for (const at of [20000, 200000]) { const r = run(mod, { cost: (level, t) => (t >= at && t < at + 1500 ? 30 : F), seconds: at / 1000 + 90 }), down = r.log.filter(x => x.why === 'slow').at(-1), up = r.log.find(x => x.why === 'try');
      assert.ok(down && up, '降過、之後也升得回來'); assert.ok(up.at - down.at >= 60000 && up.at - down.at < 66000, `降完要滿 1 分鐘才試升，實際 ${up.at - down.at}`); assert.ok(full(r.b)); }
    const r = run(mod, { cost: (level, t) => (t > 200000 && t < 330000 && level < 2 && t % 40000 < 20000 ? 30 : F), seconds: 340 }); for (const [i, x] of r.log.entries()) if (x.why === 'try' && i && ['slow', 'retry'].includes(r.log[i - 1].why)) assert.ok(x.at - r.log[i - 1].at >= 60000, `降了 ${x.at - r.log[i - 1].at} 毫秒就升`);
  },
  async 平常不動(mod) {
    let moved = false; const r = run(mod, { cost: (_, t) => jitter(t), seconds: 600, each: b => { moved ||= !full(b); }, events: [[1000, (b, t) => b.mobs(8, t)], [60000, (b, t) => b.mobs(11, t)]] });
    assert.deepEqual([r.log, moved, r.b.effects()], [[], false, 140], '十分鐘、5～11 隻怪、偶爾掉一格：一直是原樣'); for (const ms of [1000 / 120, F, 1000 / 30]) assert.deepEqual(run(mod, { cost: (_, t) => ms + Math.sin(t) * 0.8, seconds: 120 }).log, [], `穩定 ${ms.toFixed(1)} 毫秒不算慢`);
  },
  async 一路穩定慢(mod) {
    for (const ms of [28, 36, 45, 60]) { const r = run(mod, { cost: () => ms, seconds: 60 }); assert.ok(r.log[0]?.at <= 1100 + ms, `${ms} 毫秒：約 1 秒就降，實際 ${r.log[0]?.at}`); assert.equal(r.b.level, LAST, '一直慢就降到底'); assert.ok(r.log.at(-1).at < 12000); assert.ok(r.levels.every((v, i) => v > (r.levels[i - 1] ?? 0)), '只往下，不來回'); }
    for (const ms of [28, 45, 60, 130, 400]) { const r = run(mod, { cost: () => ms, seconds: 20 }); assert.deepEqual(r.levels, [1, 2, 3, 4], `每格 ${ms} 毫秒：一次只降一級`); for (let i = 1; i < 4; i++) assert.ok(r.log[i].at - r.log[i - 1].at >= 3000 && r.log[i].at - r.log[i - 1].at < 3700, `兩次之間至少 3 秒，實際 ${r.log[i].at - r.log[i - 1].at}`); }
  },
  async 鎖30不算慢(mod) { // iPhone 低電量模式只給 30 格：每格開工早晚差幾毫秒、零星掉格都是常態，不准因此降級；怪群結束也回得來
    for (const args of [[0, 0], [3, 0], [8, 0], [3, 0.05], [5, 0.08], [4, 0.02, 0.01]]) { const r = run(mod, { cost: noisy(1000 / 30, ...args), seconds: 600, events: crowd(20000, 45000) }); assert.deepEqual([r.whys, full(r.b)], [['crowd', 'back'], true], `晚 ${args[0]} 毫秒、掉 ${args[1]}、偶爾晚 25：${args[2] ?? 0}`); assert.ok(r.log[1].at < 57000, '怪少了 5 秒＋穩定 5 秒就回來'); }
    for (const ms of [45, 67, 90]) { const lock = noisy(1000 / 30, 3, 0), r = run(mod, { cost: (_, t) => (t < 60000 ? lock() : ms), seconds: 64 }); assert.ok(r.log[0]?.at > 60000 && r.log[0].at <= 62000, `鎖 30 的手機真的變慢（每格 ${ms}）：2 秒內降，實際 ${r.log[0]?.at}`); }
  },
  async 零星掉格也回得來(mod) { // 真手機平常每秒就會掉幾格，和畫質無關；以前要求 5 秒內不到 2%，每秒掉 3 格的手機打完一場就再也回不來
    for (const drop of [0.03, 0.05, 0.08, 0.1]) { const r = run(mod, { cost: noisy(F, 3, drop), seconds: 600, events: crowd(20000, 45000) }); assert.deepEqual([r.whys, full(r.b)], [['crowd', 'back'], true], `掉 ${drop}`); assert.ok(r.log[1].at < 60000, `${r.log[1].at}`); }
  },
  async 別的螢幕節奏(mod) { // 120 赫茲手機跑 40 格＝每格 25.0、75 赫茲螢幕上限 60＝13.3×3＋26.7：都不算慢，怪群後也回得來
    for (const list of [[25], [40 / 3, 40 / 3, 40 / 3, 80 / 3], [13.9, 20.8, 13.9]]) { let i = 0; const late = noisy(0, 2, 0), r = run(mod, { cost: () => list[i++ % list.length] + late(), seconds: 200, events: crowd(20000, 45000) }); assert.deepEqual([r.whys, full(r.b)], [['crowd', 'back'], true], list.join('／')); }
  },
  async 撐不住的30不是鎖(mod) { // 看過這支手機跑得到 60：一路 33.3 是畫面太重
    const r = run(mod, { cost: level => (level >= 3 ? F : 1000 / 30), seconds: 300, events: [quickly] }); assert.equal(r.b.level, 3, '停在跑得到 60 的那級'); assert.ok(r.log.find(x => x.level === 3).at < 8000); assert.ok(r.log.filter(x => x.why === 'try').length <= 3, '試升失敗越等越久');
    assert.deepEqual(run(mod, { cost: () => 1000 / 30, seconds: 300 }).log, [], '沒看過它跑快：當成鎖 30，不動');
    const low = run(mod, { cost: (_, t) => (t < 60000 ? F : 1000 / 30), seconds: 420 }); assert.ok(low.levels.includes(LAST), '中途開低電量模式：分不出來，先收'); assert.ok(full(low.b) && low.log.at(-1).at < 60000 + 270000, '收到最低還是 30：認出是鎖，自己升回原樣'); assert.ok(!low.whys.includes('retry'));
  },
  async 試升要一樣穩(mod) { // 第 0 級四成的格掉格（平均 23 毫秒，沒有過「慢」的線）、第 1 級很順：不准升上去就賴著
    let i = 0; const r = run(mod, { cost: (level, t) => (t < 2000 ? 30 : level > 0 ? F : i++ % 5 < 2 ? 2 * F : F), seconds: 710 }), tries = r.log.filter(x => x.why === 'try' && x.level === 0);
    assert.ok(tries.length >= 2 && tries.length <= 4, `${tries.length}`); for (const x of tries) { const next = r.log.find(y => y.at > x.at); assert.deepEqual([next?.why, next?.level], ['retry', 1]); assert.ok(next.at - x.at > 9000 && next.at - x.at < 11500, `${next.at - x.at}`); } assert.equal(r.b.level, 1);
  },
  async 掉到一格也要降(mod) {
    for (const ms of [130, 200, 300, 450, 499]) { const r = run(mod, { cost: () => ms, seconds: 12 }); assert.ok(r.log[0].at <= 1100 + ms, `每格 ${ms} 毫秒：約 1 秒就降，實際 ${r.log[0]?.at}`); assert.equal(r.b.level, LAST); }
    for (const ms of [999, 1000, 1001, 1500, 3000]) { const r = run(mod, { cost: () => ms, seconds: ms * 6 / 1000 }); assert.ok(r.log[0].at <= Math.max(1100, ms), `${ms} 毫秒一格：第一格就降`); assert.ok(r.log.find(x => x.level >= 3).at <= 2 * ms + 1, '第二格起照慢處理'); assert.equal(r.b.level, LAST, '六格內到底'); }
    for (const ms of [700, 999, 1000, 1050, 1500]) { const r = run(mod, { cost: (_, t) => (t < 9000 ? F : ms), seconds: 20, events: [[1000, (b, t) => b.mobs(30, t)]] }); assert.ok(r.log[0].why === 'crowd' && r.log[1]?.at <= 9000 + F + 2000, `怪群已經讓到第 1 級，每格 ${ms}：2 秒內要再降，實際 ${r.log[1]?.at}`); }
  },
  async 偶發長格只降一級(mod) {
    for (const ms of [130, 250, 400, 499]) assert.deepEqual(run(mod, { cost: (_, t) => (t >= 3000 && t < 3000 + F ? ms : F), seconds: 30 }).log, [], `一格 ${ms} 毫秒：不動（多半是第一次編譯、解圖）`);
    for (const ms of [500, 900, 1500, 4000]) { const r = run(mod, { cost: (_, t) => (t >= 3000 && t < 3000 + F ? ms : F), seconds: 30 }); assert.deepEqual([r.levels, r.whys], [[1, 0], ['long', 'try']], `一格 ${ms} 毫秒：降一級、自己回來`); assert.ok(r.log[1].at - r.log[0].at < 7000); }
    const often = run(mod, { cost: (_, t) => (t % 15000 < F ? 600 : F), seconds: 600 }); assert.equal(Math.max(...often.levels), 1, '每 15 秒卡一格：不會被它帶下去'); assert.equal(Math.max(...run(mod, { cost: (_, t) => (t % 15000 < F ? 1200 : F), seconds: 600 }).levels), 2, '每 15 秒停 1.2 秒：最低第 2 級');
    for (const [ms, most] of [[600, 1], [900, 1], [1200, 2], [4000, 2]]) assert.equal(Math.max(...run(mod, { cost: (_, t) => (t >= 9000 && t < 9000 + F ? ms : F), seconds: 30, events: [[1000, (b, t) => b.mobs(30, t)]] }).levels), most, `怪群已經讓到第 1 級，只停一格 ${ms} 毫秒：最多再降一級`);
    { let i = 0; const r = run(mod, { cost: (_, t) => (t < 9000 ? F : i++ % 2 ? F : 600), seconds: 20, events: [[1000, (b, t) => b.mobs(30, t)]] }); assert.ok(r.log[1]?.at <= 9000 + 3000 && r.b.level === LAST, `每隔一格就停 600 毫秒：不是偶發，照慢處理，實際 ${r.log[1]?.at}`); } assert.deepEqual(run(mod, { cost: (_, t) => ((t >= 3000 && t < 3000 + F) || (t >= 10000 && t < 10000 + F) ? 600 : F), seconds: 12 }).levels, [1, 0], '回來之後 10 秒內又卡一格：不算');
  },
  async 持續吃力不震盪(mod) {
    let bad = 0, all = 0; const heavy = level => (level >= 3 ? F : 30), r = run(mod, { cost: heavy, seconds: 1500, each: (b, t, ms) => { all += ms; if (ms > 25) bad += ms; } });
    assert.ok(r.log.find(x => x.level === 3).at < 8000, '八秒內停在撐得住的那級'); const tries = r.log.filter(x => x.why === 'try').map(x => x.at), gaps = tries.slice(1).map((x, i) => Math.round((x - tries[i]) / 60000));
    assert.deepEqual(gaps.slice(0, 5), [2, 4, 4, 4, 4], '試升失敗：隔 2 分鐘、4 分鐘，之後都 4 分鐘'); assert.ok(r.log.filter(x => x.why === 'retry').every(x => x.level === 3), '失敗：退一級'); assert.ok(bad / all < 0.02, '慢的時間不到 2%');
    for (const t of tries) { const back = r.log.find(x => x.at > t); assert.ok(back.why === 'retry' && back.at - t < 2500); }
    const eased = run(mod, { b: r.b, start: r.now, seconds: 900 }); assert.ok(full(eased.b), '不吃力了：自己升回原樣');
  },
  async 升要一分鐘一次(mod) {
    const r = run(mod, { cost: (_, t) => (t < 8000 ? 30 : F), seconds: 400 }), ups = r.log.filter(x => x.why === 'try').map(x => x.at); assert.ok(r.log.filter(x => x.why === 'slow').length >= 3); for (let i = 1; i < ups.length; i++) assert.ok(ups[i] - ups[i - 1] >= 60000); assert.ok(ups.length >= 3 && full(r.b), '一級一級升回 0，每級都淡完');
  },
  async 忙完回到原樣(mod) {
    const events = [], ends = []; for (let i = 0; i < 10; i++) { events.push([i * 60000 + 2000, (b, t) => { b.mobs(20, t); assert.ok(b.level >= 1, '怪群一來先讓位，不等變卡'); }], [i * 60000 + 25000, (b, t) => b.mobs(3, t)], [i * 60000 + 30100, (b, t) => b.mobs(3, t)], [i * 60000 + 59000, b => ends.push(full(b))]); }
    const r = run(mod, { cost: (level, t) => (t % 60000 > 2000 && t % 60000 < 25000 && level < 4 ? 28 : F), seconds: 600, events, each: b => assert.equal(b.idle, KNOBS.every(k => b.amount(k) === 1), '沒在收＝每一項都淡完') }); assert.deepEqual(ends, Array(10).fill(true), '連續 10 輪都回到原樣（每一項剛好 1）');
    const first = r.log.filter(x => x.at < 60000); assert.deepEqual([first[0].why, first[0].level, Math.max(...first.map(x => x.level)), first.at(-1).why, first.at(-1).level], ['crowd', 1, 4, 'back', 0], '演出中因為慢再降的，也一次還'); assert.ok(first.at(-1).at > 35000 && first.at(-1).at < 36500, '怪少了 5 秒＋穩定 5 秒');
  },
  async 電腦不先讓位(mod) { const r = run(mod, { phone: false, seconds: 30, events: [[1000, (b, t) => { b.mobs(30, t); b.show('storm', true, t); }]] }); assert.deepEqual(r.log, []); const s = run(mod, { phone: false, cost: (l, t) => (t > 2000 && t < 10000 && l < 2 ? 30 : F), seconds: 40, events: [[1000, (b, t) => b.mobs(30, t)], [9000, (b, t) => b.mobs(0, t)], [14100, (b, t) => b.mobs(0, t)]] }); assert.deepEqual([s.whys[0], s.whys.at(-1), Math.max(...s.levels), full(s.b)], ['slow', 'back', 2, true], '真的慢照降，怪群走了還原'); },
  async 怪數來回跳不閃(mod) {
    let shadow = 1, flick = 0; const r = run(mod, { seconds: 90, events: Array.from({ length: 600 }, (_, i) => [2000 + i * 100, (b, t) => b.mobs(11 + (i * 7) % 3, t)]), each: b => { const v = b.amount('shadow'); if (v > shadow) flick++; shadow = v; } });
    assert.deepEqual([r.levels, flick, shadow], [[1], 0, 0], '11～13 來回跳一分鐘：只降一次、影子不閃'); const q = run(mod, { seconds: 20, events: [[1000, (b, t) => b.mobs(12, t)], [2000, (b, t) => b.mobs(7, t)], [6000, (b, t) => b.mobs(9, t)], [7000, (b, t) => b.mobs(7, t)], [11500, (b, t) => b.mobs(7, t)]] }); assert.deepEqual(q.b.shows, ['crowd'], '少於 8 隻要連續 5 秒'); run(mod, { b: q.b, start: q.now, seconds: 1, events: [[1, (b, t) => b.mobs(7, t)]] }); assert.deepEqual(q.b.shows, []);
  },
  async 不算慢的時候(mod) {
    const r = run(mod, { cost: (_, t) => (t > 5000 && t < 7900 ? 700 : F), seconds: 20, events: [[4900, (b, t) => b.hold(3000, t)]] }); assert.deepEqual(r.log, [], '載圖後 3 秒'); const away = run(mod, { cost: (_, t) => (t > 5000 && t < 5000 + F ? 30000 : F), seconds: 60, events: [[35000, (b, t) => b.hold(2000, t)]] }); assert.deepEqual(away.log, [], '切到背景 30 秒再回來');
    const s = run(mod, { cost: (_, t) => (t < 8000 ? 30 : F), seconds: 12, events: [[6000, (b, t) => b.hold(3000, t)]] }); assert.ok(s.b.level > 0, '等級不動，不會因為 hold 歸零');
    const cut = held => run(mod, { cost: (_, t) => (t > 5010 && t < 5010 + F ? 7000 : F), seconds: 20, events: held ? [[5005, (b, t) => b.hold(1, t)]] : [] }).whys[0]; assert.deepEqual([cut(true), cut(false)], [undefined, 'long'], '斷界定格 7 秒、場景沒畫（odin-rbl-stage.mjs minimapFrame 每格叫 hold）：不算；沒說的長格照算');
  },
  async 斷界(mod) { // 出招中（手指按下到演完）：泛光、點光源、景深不往下動；影子不因為斷界收（#958 之後沒有霧蓋住地面，收了玩家看得到），真的慢照降、演完一起還
    const seen = []; const r = run(mod, { cost: (l, t) => (t > 5000 && t < 12000 ? 28 : F), seconds: 40, each: (b, t) => seen.push([t, b.amount('glow'), b.amount('lamps'), b.amount('dof'), b.amount('shadow')]), events: [[2000, (b, t) => b.show('strike', true, t)], [14000, (b, t) => b.show('strike', false, t)]] });
    const at = t => seen.findLast(x => x[0] <= t); assert.ok(seen.filter(x => x[0] < 14000).every(x => x[1] === 1 && x[2] === 1 && x[3] === 1), '出招中：泛光、點光源、景深不往下動'); assert.ok(seen.filter(x => x[0] < 5900).every(x => x[4] === 1), '不慢：影子也留著'); assert.ok(r.levels.length > 1 && r.whys[0] === 'slow' && at(8000)[4] === 0, '真的慢還是有降別的'); assert.equal(at(14500)[1], 0, '演完還在低級：這才跟著收'); assert.ok(full(r.b) && r.whys.at(-1) === 'back', '演完、穩定後一次還');
    const quiet = run(mod, { seconds: 12, each: b => assert.ok(full(b)), events: [[1000, (b, t) => b.show('strike', true, t)], [6000, (b, t) => b.show('strike', false, t)]] }); assert.deepEqual(quiet.log, [], '不慢：整招什麼都沒動');
  },
  async 打很久也能升(mod) {
    const r = run(mod, { cost: (_, t) => (t > 3000 && t < 12000 ? 28 : F), seconds: 600, events: [[1000, (b, t) => b.mobs(15, t)]] }); assert.ok(Math.max(...r.levels) >= 4); assert.equal(r.b.level, 1, '怪群還在：升到開演時讓的那級為止'); run(mod, { b: r.b, start: r.now, seconds: 20, events: [[1, (b, t) => b.mobs(0, t)], [5100, (b, t) => b.mobs(0, t)]] }); assert.ok(full(r.b));
  },
  async 兩場疊在一起(mod) { const r = run(mod, { seconds: 60, events: [[1000, (b, t) => b.show('storm', true, t)], [5000, (b, t) => b.show('enter', true, t)], [8000, (b, t) => b.show('enter', false, t)], [40000, (b, t) => b.show('storm', false, t)]] }); assert.deepEqual(r.log.map(x => [x.why, x.level]).slice(0, 2), [['storm', 1], ['enter', 2]]); assert.ok(r.log.at(-1).why === 'back' && r.log.at(-1).at > 45000, '最後一場結束才還'); assert.ok(full(r.b)); },
  async 淡出淡入(mod) {
    const v = []; run(mod, { cost: () => 10, seconds: 30, events: [[1000, (b, t) => b.mobs(20, t)], [6000, (b, t) => b.mobs(0, t)], [11100, (b, t) => b.mobs(0, t)]], each: (b, t) => v.push([t, b.amount('shadow'), b.amount('glow')]) }); const span = (i, a, z) => { const part = v.filter(x => x[0] >= a && x[0] <= z && x[i] > 0 && x[i] < 1).map(x => x[0]); return part.at(-1) - part[0]; };
    assert.ok(Math.abs(span(1, 0, 6000) - 180) <= 20, '影子 200 毫秒淡出'); assert.ok(Math.abs(span(2, 0, 6000) - 380) <= 20, '其他 400'); assert.ok(Math.abs(span(1, 6000, 30000) - 180) <= 20); assert.ok(Math.abs(span(2, 6000, 30000) - 780) <= 20, '淡入 800'); assert.ok(v.some(x => x[1] === 0 && x[2] === 0) && v.at(-1)[1] === 1 && v.at(-1)[2] === 1, '剛好到 0 與 1');
  },
  async 發燙(mod) {
    const r = run(mod, { cost: (level, t) => (level === 0 && t > 150000 && Math.floor(t / F) % 20 === 0 ? 30 : F), seconds: 700 }); assert.deepEqual(r.whys.slice(0, 2), ['heat', 'try'], '同一級、慢幀從 0 變 5%：降一級'); assert.ok(r.log[1].at - r.log[0].at >= 300000, '守 5 分鐘才試'); assert.deepEqual(run(mod, { cost: (_, t) => (Math.floor(t / F) % 20 === 0 ? 30 : F), seconds: 700 }).log, [], '一開始就這樣的不是發燙');
    assert.deepEqual(run(mod, { cost: (_, t) => (t > 150000 && Math.floor(t / F) % 20 === 0 ? 30 : F), seconds: 600, events: [[100, (b, t) => b.show('strike', true, t)]] }).log, [], '重頭戲中不判');
  },
  async 共同原型被加東西(mod) { // 沉浸舞台收子母畫面時會把 render 寫回主角各部件的原型（odin-hunt-stage.mjs second），部件是普通物件時就寫到 Object.prototype 上
    let r, error = null; Object.defineProperty(Object.prototype, 'render', { value: undefined, enumerable: true, configurable: true }); try { r = run(mod, { seconds: 30, events: crowd(1000, 5000) }); } catch (e) { error = e; } finally { delete Object.prototype.render; }
    assert.equal(error, null, '每格丟錯＝畫面停住'); assert.ok(full(r.b) && r.whys.join() === 'crowd,back');
  },
  async 帶出幾毫秒(mod) { // 日記要知道當時多慢：連續慢是那一秒的平均，單格卡住是那一格
    const slow = run(mod, { cost: () => 40, seconds: 2 }).log[0]; assert.ok(slow.why === 'slow' && Math.abs(slow.ms - 40) < 0.5, JSON.stringify(slow)); const long = run(mod, { cost: (_, t) => (t >= 3000 && t < 3000 + F ? 900 : F), seconds: 5 }).log[0]; assert.ok(long.why === 'long' && long.ms === 900, JSON.stringify(long)); const crowded = run(mod, { seconds: 3, events: [[2000, (b, t) => b.mobs(20, t)]] }).log[0]; assert.ok(crowded.why === 'crowd' && Math.abs(crowded.ms - F) < 0.5, JSON.stringify(crowded));
  },
  async 資料表(mod) { const { KNOBS: K, EFFECTS: E } = mod; assert.deepEqual(Object.keys(K).sort(), [...KNOBS].sort()); for (const list of [...Object.values(K), E]) { assert.equal(list.length, LAST + 1); assert.ok(list.every((x, i) => i === 0 || x <= list[i - 1]), '越低級只會更少'); } for (const [k, list] of Object.entries(K)) assert.deepEqual([list[0], list[LAST]], [1, { rain: 0.5, lamps: 0.25, sea: 0.4, spray: 0.4 }[k] ?? 0], k); assert.ok(K.lamps.slice(0, LAST).every(v => v === 1) && KNOBS.filter(k => k !== 'lamps' && k !== 'dots').every(k => K[k][LAST - 1] === K[k][LAST]) && K.dots.slice(0, LAST).every(v => v === 1), '點光源和畫素倍率最後才收，而且不收到 0（使用者 12/23：整個場景變黑）'); assert.equal(E[0], 140); },
};
for (const [name, rule] of Object.entries(RULES)) void test(name, { timeout: 60000 }, async () => rule(await load()));

const BAD = [
  ['降完不重新計時', "if (why === 'slow') triedAt = now;", 'if (failed) triedAt = now;', '剛降完不試升'],
  ['撐過 10 秒就不算失敗', "trial && trial.from > level; trial = null;", "trial && !trial.held && trial.from > level; trial = null;", '抬頭低頭來回'],
  ['半分鐘就算成功', 'proveMs: 60000', 'proveMs: 10000', '抬頭低頭來回'],
  ['拿最近表現當標準', '? B.locked : B.fast;', '? B.locked : Math.max(B.fast, [...times].sort((x, y) => x - y)[times.length >> 2]);', '一路穩定慢'],
  ['沒有 40 毫秒底線', ' || weary) {', ') {', '底線'],
  ['30 格算慢', '? B.locked : B.fast;', '? B.fast : B.fast;', '平常不動'],
  ['抖動就不算鎖 30', 'lockSpread: 8', 'lockSpread: 2', '鎖30不算慢'],
  ['零星掉格就不算鎖 30', 'lockShare: 0.8', 'lockShare: 0.97', '鎖30不算慢'],
  ['28 毫秒也當鎖 30', ' && Math.abs(mean - B.locked) <= B.lockTolerance ?', ' ?', '一路穩定慢'],
  ['一格短的就當成沒鎖', 'quickRun: 5', 'quickRun: 1', '鎖30不算慢'],
  ['跑快過也當鎖 30', 'if (now - quickAt < B.quickForMs) return B.fast;', '', '撐不住的30不是鎖'],
  ['永遠記得跑快過', 'now - quickAt < B.quickForMs', 'quickAt > 0', '撐不住的30不是鎖'],
  ['穩定太嚴', 'calmShare: 0.15', 'calmShare: 0.02', '零星掉格也回得來'],
  ['試升只看平均', "if (slow.length > frames.length * B.calmShare) { drop('slow', now); return level; } trial.held = true;", 'trial.held = true;', '試升要一樣穩'],
  ['慢的線剛好壓在 40 格上', 'slowTimes: 1.65', 'slowTimes: 1.5', '別的螢幕節奏'],
  ['一次降兩級', 'longRun > 1 ? 2 : 1', '2', '一路穩定慢'],
  ['連著降不隔 3 秒', 'now - downAt >= B.gapMs || longRun > 1', 'true', '一路穩定慢'],
  ['整秒沒畫面也慢慢等', 'now - downAt >= B.gapMs || longRun > 1', 'now - downAt >= B.gapMs', '掉到一格也要降'],
  ['超過 1 秒當切背景', 'if (!(ms > 0) || now - ms < holdUntil)', 'if (!(ms > 0) || ms > 1000 || now - ms < holdUntil)', '掉到一格也要降'],
  ['連續長格不算慢', '(times.length > 2 || longRun > 1)', 'times.length > 2', '掉到一格也要降'],
  ['長格算進平均', 'sum += Math.min(ms, B.capMs);', 'sum += ms;', '偶發長格只降一級'],
  ['短短一格就降', 'longMs: 500', 'longMs: 120', '偶發長格只降一級'],
  ['長格降兩級', "drop('long', now)", "drop('long', now, 2)", '偶發長格只降一級'],
  ['長格一直算', 'now - longAt >= B.longEveryMs', 'true', '偶發長格只降一級'],
  ['長格帶到底', 'if (level < B.longLast + (ms >= B.windowMs ? 1 : 0)) drop', 'if (true) drop', '偶發長格只降一級'],
  ['單獨一格算進平均', 'if (lone && ms < B.longMs) {', 'if (false) {', '偶發長格只降一級'],
  ['下一格也卡還當單獨', 'if (lone && ms < B.longMs) {', 'if (lone) {', '掉到一格也要降'],
  ['停滿 1 秒也等第二格', 'B.longLast + (ms >= B.windowMs ? 1 : 0)', 'B.longLast', '掉到一格也要降'],
  ['停滿 1 秒的帶到底', 'ms >= B.windowMs ? 1 : 0', 'ms >= B.windowMs ? 9 : 0', '偶發長格只降一級'],
  ['試升失敗不加倍', 'wait = Math.min(wait + 1, B.tryMs.length - 1);', '', '持續吃力不震盪'],
  ['試升失敗一次退回', "set(level + n, failed ? 'retry' : why, now);", "set(level + (failed ? 2 : n), failed ? 'retry' : why, now);", '使用者那支手機'],
  ['成功後等待不還原', 'trial = null; wait = 0; }', 'trial = null; }', '等待還原'],
  ['升不等一分鐘', '|| now - triedAt < B.tryMs[wait]) return;', ') return;', '剛降完不試升'],
  ['還在淡就說沒在收', 'Object.values(eased).every(v => v === 1)', 'level === 0', '忙完回到原樣'],
  ['升不等穩定', 'if (now - calmFrom >= B.calmMs && slow.length <= frames.length * B.calmShare) calm(now);', 'calm(now);', '忙完回到原樣'],
  ['忙完不還', 'if (to < level) {', 'if (false) {', '忙完回到原樣'],
  ['怪群不先讓', "if (level < floor()) set(floor(), kind, now);", '', '忙完回到原樣'],
  ['電腦也讓', '(phone ? Math.max(0,', '(true ? Math.max(0,', '電腦不先讓位'],
  ['怪一少就算結束', 'if (n >= B.crowdOut) { fewSince = null; return; }', '', '怪數來回跳不閃'],
  ['怪少不用等', 'if (now - fewSince >= B.crowdOutMs) {', '{', '怪數來回跳不閃'],
  ['載圖照算', 'if (!(ms > 0) || now - ms < holdUntil)', 'if (!(ms > 0))', '不算慢的時候'],
  ['跨出那段的那格照算', 'now - ms < holdUntil', 'now < holdUntil', '不算慢的時候'],
  ['斷界時泛光照收', 'kept !== null && DURING_STRIKE.has(k) ? Math.min(level, kept) : level', 'level', '斷界'],
  ['斷界時影子也不准收', "new Set(['glow', 'dof', 'lamps'])", "new Set(['glow', 'dof', 'lamps', 'shadow'])", '斷界'],
  ['怪群中不能升', 'if (level <= floor() || trial', 'if (shows.size || level <= floor() || trial', '打很久也能升'],
  ['怪群中升過頭', 'if (level <= floor() || trial', 'if (level <= 0 || trial', '打很久也能升'],
  ['一場結束就還', 'if (!shows.size) {\n      if (base', 'if (true) {\n      if (base', '兩場疊在一起'],
  ['沒有淡', 'step = dt / ms;', 'step = 1;', '淡出淡入'],
  ['走到別人加的項目', 'for (const k of NAMES) {', 'for (const k in eased) {', '共同原型被加東西'],
  ['沒帶出幾毫秒', 'onLevel(level, why, now, ms);', 'onLevel(level, why, now);', '帶出幾毫秒'],
  ['單格卡住帶出平均', "why === 'long' ? latest : ", '', '帶出幾毫秒'],
  ['淡入太快', 'to < v ? B.downMs : B.upMs', 'B.downMs', '淡出淡入'],
  ['發燙不判', "coolUntil = now + H.restMs; drop('heat', now);", '', '發燙'],
  ['發燙不守', 'now < coolUntil || ', '', '發燙'],
];
RULES.等待還原 = async mod => { // 失敗過一次（等 2 分鐘），之後成功：再下一次只等 1 分鐘
  let need = 3; const r = run(mod, { cost: level => (level >= need ? F : 30), seconds: 700, events: [[100000, () => { need = 0; }]] }), ups = r.log.filter(x => x.why === 'try').map(x => x.at); assert.ok(r.whys.includes('retry')); assert.ok(ups.at(-1) - ups.at(-2) < 65000, `成功之後回到一分鐘一次：${ups.join(' ')}`);
};
void test('等待還原', { timeout: 60000 }, async () => RULES.等待還原(await load()));
RULES.使用者那支手機 = async mod => { // 12/23 15:36 iPhone（390×844、3 倍）世界樹抬頭的升降紀錄：滿畫質平均 28～34 毫秒、第 1～2 級 19～20；最後那幾秒每一級都慢，2.8 秒內 0→2→3→4（日記併成一筆「0→4」）
  let acc = 0; const mix = avg => (acc += (avg - F) / F, acc >= 1 ? (acc -= 1, 2 * F) : F), at = [[6400, 20], [7600, 28.4], [13400, 18.7], [19800, 20], [20800, 34.2], [23200, 19], [24400, 28.4], [28600, 18.4], [29200, 20.2], [36000, 19], [41200, 28]];
  const r = run(mod, { cost: (_, t) => mix((at.find(x => t < x[0]) ?? [0, 20])[1]), seconds: 60, events: [[0, (b, t) => b.show('load', true, t)], [24200, (b, t) => b.show('load', false, t)]] });
  assert.deepEqual([r.whys, r.levels], [['slow', 'slow', 'slow', 'back', 'retry', 'slow'], [1, 2, 3, 0, 1, 2]], '一次一級，那 5 秒的慢不會一路滑到底；載完一次還'); assert.ok(r.log[5].at - r.log[4].at >= 3000);
};
void test('使用者那支手機', { timeout: 60000 }, async () => RULES.使用者那支手機(await load()));
RULES.底線 = async mod => { const r = run(mod, { cost: (_, t) => (Math.floor(t / 45) % 12 === 0 ? 110 : 34), seconds: 30 }); assert.ok(r.b.level > 0, '九成是 33.3、但平均超過 40：還是慢'); };
void test('底線', { timeout: 60000 }, async () => RULES.底線(await load()));
for (const [name, from, to, rule] of BAD) void test(`變異 ${name} 必須紅`, { timeout: 60000 }, async () => {
  const mod = await load(from, to); await assert.rejects(async () => RULES[rule](mod), error => error instanceof assert.AssertionError || error instanceof TypeError, `${name} 沒被抓到`);
});

// 接到畫面上那層（odin-balance-feed.mjs）：假頁面（EventTarget）＋真的平衡器。只有 visibilitychange 算切背景；長格一律算慢（工作單、g211-stress FINDINGS 第一節）
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)';
function screen(feed, mod, { ua = IPHONE } = {}) {
  const page = Object.assign(new EventTarget(), { document: Object.assign(new EventTarget(), { visibilityState: 'visible' }), navigator: { userAgent: ua } }), log = [], raf = []; page.requestAnimationFrame = fn => raf.push(fn); let now = 1000, mobs = 0, storm = false, asked = 0, strike = false, heavy = false;
  const b = mod.createBalance({ phone: true, onLevel: (level, why) => log.push([level, why]) }), f = feed.feedBalance(b, { mobs: () => { asked++; return mobs; }, storm: () => storm, strike: () => strike, loading: () => heavy, now: () => now, page });
  return { b, f, log, raf, boot: (ms, n) => { while (n-- > 0) { now += ms; for (const fn of raf.splice(0)) fn(); } }, asked: () => asked, play: (seconds, ms = F) => { for (const end = now + seconds * 1000; now < end;) { now += ms; f.frame(); } }, set: (n, rain = false) => { mobs = n; storm = rain; }, cut: on => { strike = on; }, busy: on => { heavy = on; },
    away: ms => { page.document.visibilityState = 'hidden'; page.document.dispatchEvent(new Event('visibilitychange')); now += ms; page.document.visibilityState = 'visible'; page.document.dispatchEvent(new Event('visibilitychange')); }, say: type => page.dispatchEvent(new Event(type)), wait: ms => { now += ms; } };
}
const FEEDS = {
  async 畫素倍率(feed) { // 第 4 級 3 倍改 2.5 倍：先等遮住的時候，等滿 10 秒才在開畫前換；斷界中不換；關著＝完全不動
    const rig = (on = true) => { const s = { t: 0, want: false, covered: false, busy: false, jobs: [], sizes: [], page: new EventTarget() }; s.doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
      s.d = feed.createDots({ on, want: () => s.want, covered: () => s.covered, busy: () => s.busy, later: fn => s.jobs.push(fn), apply: () => s.sizes.push([Math.round(s.t / 100) / 10, s.d.cap(3)]), now: () => s.t, page: { document: s.doc } });
      s.play = (sec, run = true) => { for (const end = s.t + sec * 1000; s.t < end;) { s.t += F; if (run) for (const fn of s.jobs.splice(0)) fn(); s.d.frame(); } }; return s; };
    let s = rig(); s.play(5); s.want = true; s.play(9.5); assert.deepEqual([s.sizes, s.d.cap(3)], [[], 3], '還沒等滿：不換'); s.play(1); assert.deepEqual([s.sizes.length, s.d.cap(3), s.d.cap(2), s.sizes[0][0] >= 15], [1, 2.5, 2, true], '等滿 10 秒換一次；2 倍的手機不變');
    s.play(30); assert.equal(s.sizes.length, 1, '換過就不再重配'); s.want = false; s.play(9.5); assert.equal(s.d.cap(3), 2.5); s.play(1); assert.deepEqual([s.sizes.length, s.d.cap(3)], [2, 3], '升回也一樣等');
    for (const veil of [x => { x.covered = true; }, x => x.d.enter(), x => x.doc.dispatchEvent(new Event('visibilitychange'))]) { s = rig(); s.want = true; s.play(1); assert.equal(s.sizes.length, 0); veil(s); s.play(0.1); assert.deepEqual(s.sizes.map(x => x[1]), [2.5], '遮住的時候馬上換'); }
    s = rig(); s.d.enter(); s.play(1); s.want = true; s.play(1); assert.equal(s.sizes.length, 0, '進圖的第一格過了就不算遮住');
    s = rig(); s.want = true; s.busy = true; s.covered = true; s.play(30); assert.equal(s.sizes.length, 0, '斷界中不換'); s.busy = false; s.play(0.1); assert.equal(s.sizes.length, 1);
    s = rig(); s.want = true; s.covered = true; s.play(0.02, false); s.busy = true; s.play(1); assert.equal(s.sizes.length, 0, '排好之後斷界開演：也不換');
    s = rig(); s.want = true; s.play(5); s.want = false; s.play(1); s.want = true; s.play(6); assert.equal(s.sizes.length, 0, '中間回去過：重新等');
    s = rig(); s.want = true; s.covered = true; s.play(0.1, false); s.jobs.length = 0; s.play(1.5); assert.equal(s.sizes.length, 1, '排程被換圖清掉：重排');
    s = rig(false); s.want = true; s.covered = true; s.play(30); assert.deepEqual([s.sizes, s.jobs.length, s.d.cap(3)], [[], 0, 3], '關著：不動');
    const kept = new Map(), store = { getItem: k => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) }; assert.deepEqual(['', '?dots=new', '', '?dots=old', ''].map(q => feed.dotsChoice(q, store)), [false, true, true, false, false], '預設關；選過會記住');
  },
  async 切背景(feed, mod) {
    const s = screen(feed, mod); s.play(10); for (const ms of [999, 1001, 3000, 60000]) { s.away(ms); s.play(3); } s.away(200); s.play(1, 200); assert.deepEqual(s.log, [], '真的切背景回來、回來後頭 1 秒慢：不算'); s.play(2.5); s.wait(1500); s.f.frame(); assert.deepEqual(s.log, [[1, 'long']], '看得見的時候停 1.5 秒：算');
    const t = screen(feed, mod); t.play(5); t.play(4, 1001); assert.ok(t.b.level >= 3, '看得見、每格 1001 毫秒：四格內就降下來');
  },
  async 不算的時候(feed, mod) { for (const type of ['odin-gfx-hold', 'resize', 'orientationchange']) { const s = screen(feed, mod); s.play(5); s.say(type); s.wait(700); s.f.frame(); s.play(5); assert.deepEqual(s.log, [], type); } const s = screen(feed, mod); s.play(5); s.f.hold(3000); s.play(2.5, 300); s.play(5); assert.deepEqual(s.log, [], '載圖後'); },
  async 開機先看跑不跑得到60(feed, mod) {
    const s = screen(feed, mod); s.boot(F, 12); assert.equal(s.raf.length, 0, '看到就停，不一直跑'); s.play(3, 1000 / 30); assert.ok(s.b.level > 0, '跑得到 60 的手機一開場只剩 30：畫面太重，要降');
    const low = screen(feed, mod); low.boot(1000 / 30, 30); assert.equal(low.raf.length, 1); low.play(30, 1000 / 30); assert.deepEqual(low.log, [], '低電量模式：不動'); low.boot(1000 / 30, 1); assert.equal(low.raf.length, 0, '開始畫了就不再另外看');
    const idle = screen(feed, mod); idle.boot(1000 / 30, 700); assert.equal(idle.raf.length, 0, '載很久也只看 600 格');
  },
  async 怪與雨(feed, mod) { const s = screen(feed, mod); s.play(10); assert.ok(s.asked() <= 41, `怪數四分之一秒數一次：${s.asked()}`); s.set(20); s.play(0.3); assert.deepEqual(s.log, [[1, 'crowd']]); s.set(0); s.play(12); assert.equal(s.b.level, 0); s.set(0, true); s.play(0.3); assert.deepEqual(s.log.at(-1), [1, 'storm']); s.set(0); s.play(7); assert.equal(s.b.level, 0); },
  async 第一次沉浸(feed, mod) { const s = screen(feed, mod); s.play(5); s.f.enter(); assert.deepEqual(s.log, [[2, 'enter']]); s.play(9); assert.equal(s.b.level, 0, '穩定 5 秒就還'); s.f.enter(); s.play(1); assert.equal(s.log.length, 2, '只有第一次'); const a = screen(feed, mod, { ua: 'Mozilla/5.0 (Linux; Android 14)' }); a.play(5); a.f.enter(); assert.deepEqual(a.log, [], '只有 iPhone'); },
  async 斷界(feed, mod) { // 出招中才算；演完穩定 5 秒一次還
    const s = screen(feed, mod); s.play(5); s.cut(true); s.play(1); assert.deepEqual(s.b.shows, ['strike']); s.play(5, 28); assert.ok(s.b.level >= 2); assert.deepEqual([s.b.amount('glow'), s.b.amount('lamps')], [1, 1], '斷界自己的樣子不動'); s.cut(false); s.play(4.5); assert.ok(s.b.level >= 2); s.play(1.8); assert.deepEqual([s.b.level, s.b.shows], [0, []]);
  },
  // 使用者 12/23：iPhone 開頁不到一分鐘就收到第 4 級，角色待機、沒有怪。剛載完還在忙的那幾陣慢一路往下降，回來卻一分鐘一級
  async 開頁那段(feed, mod) {
    const s = screen(feed, mod); s.f.load(); s.busy(true); s.play(12, 70); s.busy(false); s.play(2.5, 70); assert.deepEqual(s.log, [], '東西還在載、剛載完 3 秒內：不算'); s.play(1); s.play(2, 40); assert.ok(s.b.level > 0, '之後真的慢照降'); s.play(9); assert.deepEqual([s.b.level, s.log.at(-1)[1], s.b.shows], [0, 'back', []], '那段收掉的，載完穩定了一次還，不必一分鐘一級');
    const slow = screen(feed, mod); slow.f.load(); slow.busy(true); slow.play(29, 50); assert.deepEqual(slow.log, []); slow.play(8, 50); assert.ok(slow.b.level >= 2, '載不完（4G 很慢）也只等 30 秒');
    const stuck = screen(feed, mod); stuck.f.load(); stuck.play(18); for (let i = 0; i < 400; i++) stuck.play(0.1, stuck.b.level < 2 ? 40 : F); const back = stuck.log.filter(x => x[1] === 'back').length, up = stuck.log.filter(x => x[1] === 'try').length; assert.ok(stuck.b.level === 2 && back <= 1 && up <= 1, `真的撐不住：還了又慢就退回、不來回跳 ${JSON.stringify(stuck.log)}`);
    const again = screen(feed, mod); again.play(5); again.play(3, 40); const was = again.b.level; assert.ok(was > 0); again.f.load(); again.play(6); again.play(3, 40); again.play(23); assert.ok(again.b.level <= was, '換圖前就在低級：還到換圖前那一級，不多降');
  },
  async 日記(feed) { const rows = [], diary = { level: x => rows.push([x.was, x.lv, x.step, x.avgMs, x.main]) }; feed.noteLevel(2, 'retry', 0, 27.5, 9, diary); feed.noteLevel(3, 'slow', 1400, 28, 24, diary); feed.noteLevel(4, 'slow', 2800, 29, 25, diary); feed.noteLevel(0, 'back', 9000, 16, 8, diary); assert.deepEqual(rows, [[0, 2, 'retry', 27.5, 9], [2, 3, 'slow', 28, 24], [3, 4, 'slow', 29, 25], [4, 0, 'back', 16, 8]], '每一步各一筆，連著降也不併（使用者 12/23 那份看不出中間）'); feed.noteLevel(3, 'slow', 14000, 43, 9, undefined); },
};
for (const [name, rule] of Object.entries(FEEDS)) void test(`接線：${name}`, { timeout: 60000 }, async () => rule(await load(undefined, undefined, FEED), await load()));
for (const [name, from, to, rule] of [
  ['切背景照算慢', "if (page.document.visibilityState === 'visible') hold(2000);", '', '切背景'],
  ['超過 1 秒當切背景', 'if (last !== null) balance.frame(t - last, t);', 'if (last !== null && t - last < 1000) balance.frame(t - last, t);', '切背景'],
  ['開設定頁照算慢', "['odin-gfx-hold', 'resize', 'orientationchange']", "['resize', 'orientationchange']", '不算的時候'],
  ['轉向照算慢', "['odin-gfx-hold', 'resize', 'orientationchange']", "['odin-gfx-hold', 'resize']", '不算的時候'],
  ['開機沒看', 'page.requestAnimationFrame?.(look);', '', '開機先看跑不跑得到60'],
  ['開始畫了還在看', ' && last === null && --tries > 0', ' && --tries > 0', '開機先看跑不跑得到60'],
  ['一直看下去', ' && --tries > 0', '', '開機先看跑不跑得到60'],
  ['每幀數怪', 'if (t - counted < SEEN_MS) return;', '', '怪與雨'],
  ['暴雨沒接', "balance.show('storm', storm(), t);", '', '怪與雨'],
  ['斷界沒接', "balance.show('strike', strike(), t);", '', '斷界'],
  ['每次沉浸都讓', 'entered = true; ', '', '第一次沉浸'],
  ['沉浸讓了不還', "if (enterAt !== null && t - enterAt > 1000) { enterAt = null; balance.show('enter', false, t); }", '', '第一次沉浸'],
  ['從哪級來沒跟上', 'told = level;', '', '日記'],
  ['載圖照算慢', "if (t - began < LOAD_MS && loading()) balance.hold(3000, t); else if", 'if', '開頁那段'],
  ['載不完就一直不看', 't - began < LOAD_MS && loading()', 'loading()', '開頁那段'],
  ['載完不還', "balance.show('load', true, began);", '', '開頁那段'],
  ['開頁那段沒有結束', "began = null; balance.show('load', false, t);", '', '開頁那段'],
  ['倍率不等遮住', 'masked || t - since >= DOTS.waitMs', 'true', '畫素倍率'],
  ['倍率等不到就永遠不換', 'masked || t - since >= DOTS.waitMs', 'masked', '畫素倍率'],
  ['斷界中換倍率', 'if (busy() || want() === low) return;', 'if (want() === low) return;', '畫素倍率'],
  ['遮住的那格一直算', 'hidden || covered(); hidden = false;', 'hidden || covered();', '畫素倍率'],
  ['排程掉了不重排', 't - asked < DOTS.lostMs', 'asked > 0', '畫素倍率'],
  ['倍率預設開', "return q === 'new';", "return q !== 'old';", '畫素倍率'],
  ['關著也換', 'if (!on) return; const t', 'const t', '畫素倍率'],
]) void test(`接線變異 ${name} 必須紅`, { timeout: 60000 }, async () => { const feed = await load(from, to, FEED), mod = await load(); await assert.rejects(async () => FEEDS[rule](feed, mod), error => error instanceof assert.AssertionError || error instanceof TypeError, `${name} 沒被抓到`); });
void test('守門：整個舞台只有一個平衡器；各特效只問 amount／effects，不自己量快慢、不自己存級數（以前四套各自降、三套只降不升）', () => {
  assert.equal(read('odin-rbl-stage.mjs').split('createBalance(').length, 2, '只建一個'); assert.ok(read('odin-rbl-stage.mjs').includes('cast: () => strike?.busy() === true') && read('odin-hunt-stage.mjs').includes('strike: cast,'), '斷界只算出招中：神力滿了等玩家出招可以等幾個小時，那段照樣要能降'); assert.ok(read('odin-rbl-stage.mjs').includes('installLazyPost({ PostProcess, keep: () => !balance.idle })'), '收掉最後一層後製時不重配場景深度'); assert.ok(read('odin-rbl-stage.mjs').includes('loading = () => texturesLoading() || looks !== null || gfx?.baking?.() === true;') && read('odin-hunt-stage.mjs').includes('if (teleport) pulse?.hold(3000); else pulse?.load();') && read('odin-hunt-stage.mjs').split('pulse?.load()').length === 4, '載圖、換圖、環境重建都要說；同一張圖瞬移不算');
  const USES = { 'odin-gfx.mjs': ["amount('glow')", "amount('stone')", "amount('seam')", "amount('lamps')", "amount('rain')", "amount('touch')"], 'odin-gfx-stage.mjs': ["amount('shadow')"], 'odin-glass-stage.mjs': ["amount('glassAir')", "amount('glassFine')"], 'odin-cinema-stage.mjs': ["amount('dof')", "amount('ridge')", "amount('clouds')"],  'odin-hero-field.mjs': ["amount('card')"], 'odin-undersea.mjs': ["amount('sealife')", "amount('seacast')", "amount('undersea')"], 'odin-sea.mjs': ["amount('sea')", "amount('spray')"], 'odin-rbl-stage.mjs': ['balance.effects()', "amount('dots')"] };
  assert.deepEqual(Object.values(USES).flat().filter(x => x.startsWith('amount')).map(x => x.slice(8, -2)).sort(), [...KNOBS].sort(), '表裡每一項都有人讀');
  for (const [file, list] of Object.entries(USES)) for (const x of list) assert.ok(read(file).includes(x), `${file}：${x}`);
  for (const file of ['odin-gfx.mjs', 'odin-gfx-light.mjs', 'odin-gfx-rain.mjs', 'odin-dof.mjs', 'odin-glass.mjs', 'odin-mob-swarm.mjs', 'odin-actor-shadow.mjs']) assert.doesNotMatch(read(file), /badWindow|nextLevel|slowRun|slowWindows|stuckMs|DOWN_FPS|UP_FPS|EXT_disjoint|TIME_ELAPSED|createBalance|onLevel/, file);
});
