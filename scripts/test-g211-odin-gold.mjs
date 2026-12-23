// G8L-211 金色波利：規則（odin-gold-play.mjs）。node 就能跑；畫面與手指在真頁面的測試在 test-g211-odin-gold-page.mjs。
// 每條規則寫成 (模組) => 檢查，正本要全過，每個變異至少要讓一條變紅。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as real from '../ops/ro-stack/dashboard/odin-gold-play.mjs';

const SOURCE = readFileSync(new URL('../ops/ro-stack/dashboard/odin-gold-play.mjs', import.meta.url), 'utf8');
const seeded = seed => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
// 打完一整隻：blows 是每一下 [拳或刀, 第幾毫秒]，answer＝[幾枚, 第幾毫秒到]
function play(M, blows, [n, at] = [null, Infinity]) {
  const run = M.createRun(), out = [], log = []; let told = false;
  run.tick(0);
  for (const [kind, t] of blows) {
    if (!told && at <= t) { told = true; const r = run.answer(n, at); if (r) out.push(r); }
    const r = run.blow(kind, t); if (r) { out.push(r); log.push(r.drop ?? 0); }
  }
  if (!told && at < Infinity) { const r = run.answer(n, at); if (r) out.push(r); }
  return { run, out, log, total: out.reduce((s, r) => s + (r.drop ?? 0), 0), over: out.find(r => r.over) ?? null };
}
const punches = (count, from = 0, step = 100) => Array.from({ length: count }, (_, i) => ['punch', from + i * step]);

const RULES = {
  '代幣分在 12 下裡：一枚不多不少、最後一下至少三成、越打越多；只有 1 枚就全在最後'(M) {
    for (let n = 1; n <= 100; n++) {
      const cum = Array.from({ length: 13 }, (_, k) => M.paidAfter(n, k)), per = cum.slice(1).map((v, i) => v - cum[i]);
      assert.equal(cum[12], n); assert.equal(cum[1], 0, '第一下還不知道數字'); assert.ok(per.every(v => Number.isInteger(v) && v >= 0));
      assert.ok(per[11] >= Math.ceil(n * 0.3) && per[11] >= 1, `${n} 枚：最後一下 ${per[11]}`); assert.equal(cum[11] + per[11], n);
      const rest = cum[11]; for (let k = 2; k <= 11; k++) assert.ok(cum[k] <= rest * (k - 1) / 10 + 1e-9, `${n} 枚：第 ${k} 下就掉了 ${cum[k]}，沒有越後面越多`);
    }
    assert.deepEqual([1, 2, 5, 100].map(n => Array.from({ length: 12 }, (_, k) => M.paidAfter(n, k + 1) - M.paidAfter(n, k)).join(' ')), ['0 0 0 0 0 0 0 0 0 0 0 1', '0 0 0 0 0 0 0 0 0 0 1 1', '0 0 0 0 0 0 1 0 1 0 1 2', '0 1 4 5 6 7 7 9 9 11 11 30']);
  },
  '拳 1、刀 2：12 下爆；同一瞬間好幾下也都算，最後一下說得出是拳還是刀'(M) {
    let r = play(M, punches(12, 1000, 0), [30, 500]); assert.equal(r.out.length, 12); assert.deepEqual([r.over.over, r.over.total, r.total], ['punch', 30, 30]); assert.ok(!r.out.slice(0, 11).some(o => o.over));
    r = play(M, Array.from({ length: 6 }, (_, i) => ['slash', i * 90]), [5, 0]); assert.deepEqual([r.out.length, r.over.over, r.total], [6, 'slash', 5]);
    r = play(M, [...punches(11), ['slash', 1200]], [9, 50]); assert.deepEqual([r.over.over, r.total, r.run.count()], ['slash', 9, 12]);
    assert.equal(r.run.blow('punch', 1300), null, '爆了就沒有下一下'); assert.equal(r.out.filter(o => o.first).length, 1); assert.equal(r.out[0].first, true);
  },
  '數字晚到：第一下不等伺服器，到了之後的下一下把欠的一起掉；打完 12 下還沒到就撐著，到了才爆，一枚不少'(M) {
    let r = play(M, punches(12, 0, 100), [100, 650]); assert.deepEqual(r.log.slice(0, 7), [0, 0, 0, 0, 0, 0, 0]); assert.equal(r.log[7], M.paidAfter(100, 8)); assert.equal(r.total, 100);
    r = play(M, punches(5, 0, 100), [8, 50]); assert.equal(r.run.answer(80, 450), null); for (let i = 0; i < 7; i++) { const o = r.run.blow('punch', 500 + i); r.total += o.drop; } assert.equal(r.total, 8, '第一個數字才算');
    r = play(M, punches(14, 0, 50), [40, 3000]); assert.deepEqual([r.log.every(v => v === 0), r.total, r.over.over, r.over.drop], [true, 40, 'punch', 40]);
    r = play(M, punches(12, 0, 50)); assert.equal(r.run.phase(), 'wait'); assert.equal(r.run.tick(5549), null); assert.deepEqual(r.run.tick(5550), { gone: 'silent' }, '打完 5 秒還沒有回應就走'); assert.equal(r.run.answer(9, 9e9), null, '走了之後才到：不演'); assert.equal(r.total, 0);
  },
  '找 12 秒、打 8 秒：找不到就走；打了沒打完，時間到牠自己爆，剩下的一枚不少'(M) {
    let run = M.createRun(); assert.equal(run.tick(100), null); assert.equal(run.tick(12099), null); assert.deepEqual(run.tick(12100), { gone: 'late' }); assert.equal(run.blow('punch', 12101), null, '走了就打不到');
    run = M.createRun(); run.tick(0); run.blow('punch', 11999); run.answer(50, 12050); run.blow('slash', 12100); assert.equal(run.tick(19998), null);
    const end = run.tick(19999); assert.deepEqual([end.over, end.drop, end.total], ['time', 50 - M.paidAfter(50, 3), 50]); assert.equal(run.tick(30000), null);
    run = M.createRun(); run.tick(0); run.blow('punch', 0); assert.deepEqual(run.tick(8000), { drop: 0 }); assert.equal(run.phase(), 'wait'); assert.deepEqual(run.answer(6, 9000), { over: 'time', drop: 6, total: 6 });
    run = M.createRun(); run.tick(0); assert.deepEqual([run.left(5000), run.blow('punch', 6000).first, run.left(6000), run.left(10000), run.left(99999)], [1, true, 1, 0.5, 0], '金光只在打的時候變暗');
  },
  '伺服器不給：立刻走，之後說什麼都不演'(M) {
    const run = M.createRun(); run.tick(0); run.blow('punch', 10); assert.equal(run.leave(), true); assert.deepEqual([run.phase(), run.blow('punch', 20), run.answer(5, 30), run.tick(9e9), run.leave()], ['gone', null, null, null, false]);
  },
  '手指：停住或放開是拳、劃出去是刀；沒從牠身上開始的完全不碰'(M) {
    const got = [], near = (x, y) => Math.hypot(x - 100, y - 100) < 40, f = M.createFingers({ near, punch: (x, y) => got.push(['punch', x, y]), slash: (a, b, power) => got.push(['slash', power]) }), take = () => got.splice(0);
    assert.equal(f.down(1, 200, 200, 0), false); assert.deepEqual([f.has(1), f.move(1, 100, 100), f.up(1), take()], [false, false, false, []]);
    assert.equal(f.down(1, 105, 95, 0), true); assert.deepEqual(take(), []); assert.equal(f.up(1), true); assert.deepEqual(take(), [['punch', 105, 95]], '點一下＝一拳');
    f.down(1, 100, 100, 0); f.step(49); assert.deepEqual(take(), []); f.step(50); f.step(200); f.up(1); assert.deepEqual(take(), [['punch', 100, 100]], '按著只算一拳，放開不再算');
    f.down(1, 100, 100, 0); f.move(1, 127, 100); assert.deepEqual(take(), []); f.step(80); assert.deepEqual(take(), [], '正在劃：等它劃完'); f.move(1, 128, 100); assert.deepEqual(take(), [['slash', 2]]); f.move(1, 180, 100); f.up(1); assert.deepEqual(take(), [], '一直往前劃只是同一刀');
    f.down(1, 100, 100, 0); f.step(60); f.move(1, 140, 100); f.up(1); assert.deepEqual(take(), [['punch', 100, 100], ['slash', 1]], '先算成拳再劃出去：合起來剛好一刀');
    f.down(1, 100, 100, 0); for (const x of [130, 160, 131, 100, 70, 99, 130]) f.move(1, x, 100); f.up(1); assert.deepEqual(take(), [['slash', 2], ['slash', 2], ['slash', 2]], '不放手來回劃：每折返一次一刀');
    f.down(1, 100, 100, 0); f.move(1, 100, 140); f.move(1, 100, 300); f.move(1, 100, 260); f.up(1); assert.deepEqual(take(), [['slash', 2]], '在別的地方折返不算');
    f.down(1, 100, 100, 0); f.down(2, 90, 100, 0); f.up(2); f.up(1); assert.deepEqual(take(), [['punch', 90, 100], ['punch', 100, 100]], '兩根大拇指輪流點：每一下都算'); assert.equal(f.size(), 0);
    f.down(3, 100, 100, 0); f.clear(); assert.equal(f.up(3), false); assert.deepEqual(take(), []);
  },
  '點在牠附近、剛剛在的地方都算中；再久就不算'(M) {
    const t = M.createTrail(); assert.equal(t.near(0, 0, 0), false); t.push(0, 100, 100, 20); assert.deepEqual([t.near(0, 136, 100), t.near(0, 137, 100), t.near(5000, 100, 100)], [true, false, true], '最少 36 px；停著不動多久都算');
    t.push(100, 300, 100, 60); assert.deepEqual([t.near(150, 100, 100), t.near(151, 100, 100), t.near(151, 368, 100), t.near(151, 369, 100)], [true, false, true, false], '跳開 150 毫秒內點舊的地方也算；拉近時範圍跟著變大'); t.clear(); assert.equal(t.near(100, 300, 100), false);
  },
  '站的地方：離邊緣、按鈕、主角的臉有距離；走得到、看得到才去，偏好怪旁邊'(M) {
    const box = { x0: 0, y0: 0, x1: 400, y1: 600 }, at = (x, y, more) => M.roomy({ x, y: y + 20, cell: 40, front: true, ...more }, box);
    assert.deepEqual([at(200, 300), at(33, 300), at(34, 300), at(367, 300), at(200, 33), at(200, 567), at(200, 300, { front: false })], [true, false, true, false, false, false, false]);
    assert.equal(M.roomy({ x: 200, y: 320, cell: 80, front: true }, { x0: 137, y0: 0, x1: 400, y1: 600 }), false, '拉近時離得更遠'); assert.deepEqual([M.roomy({ x: 21, y: 320, cell: 40, front: true }, box, [], null, 0.6), M.roomy({ x: 20, y: 320, cell: 40, front: true }, box, [], null, 0.6)], [true, false], '特寫時放寬');
    const bar = [{ x0: 300, y0: 100, x1: 360, y1: 140 }], p = (x, y) => ({ x, y: y + 20, cell: 40, front: true }); assert.deepEqual([M.roomy(p(270, 120), box, bar), M.roomy(p(260, 120), box, bar), M.roomy(p(330, 170), box, bar), M.roomy(p(330, 180), box, bar)], [false, true, false, true]);
    const hero = { x: 200, y: 300, h: 100 }; assert.deepEqual([M.roomy(p(200, 220), box, [], hero), M.roomy(p(200, 171), box, [], hero), M.roomy(p(200, 169), box, [], hero), M.roomy(p(200, 290), box, [], hero)], [false, false, true, true], '不擋臉，腳邊可以');
    const big = { x: 200, y: 330, cell: 60, tall: 1.1 }, me = (x, y, cell = 40) => ({ x, y, cell, front: true }); assert.deepEqual([M.veiled(me(200, 320), [big]), M.veiled(me(234, 320), [big]), M.veiled(me(200, 360), [big]), M.veiled(me(200, 280), [big]), M.veiled(me(200, 320, 80), [big]), M.veiled(me(200, 320), [])], [true, false, false, false, false, false], '前面的大怪擋住才算；旁邊、上面、比牠後面的不算'); assert.equal(M.veiled(me(200, 260), [{ ...big, tall: 2.6 }]), true, '主角比較高');
    const rnd = seeded(7); let close = 0; for (let i = 0; i < 300; i++) { const c = M.nextCell({ from: [50, 50], reach: [2, 5], fit: (x, y) => x >= 50 && (x + y) % 2 === 0, crowd: [[53, 50]], rnd }); const d = Math.hypot(c[0] - 50, c[1] - 50); assert.ok(c[0] >= 50 && (c[0] + c[1]) % 2 === 0 && d > 1 && d < 6, String(c)); close += Math.hypot(c[0] - 53, c[1] - 50) < 2.4; }
    assert.ok(close > 200, `${close}/300 次在怪旁邊`); assert.equal(M.nextCell({ from: [50, 50], reach: [2, 5], fit: () => false, rnd }), null);
    const cam = (x, y) => ({ x: 30 * x - 20 * y + 5, y: 12 * x + 25 * y + 9 }), [gx, gy] = M.toGround(cam, [8, 9], 40, -13); assert.ok(Math.abs(30 * gx - 20 * gy - 40) < 1e-9 && Math.abs(12 * gx + 25 * gy + 13) < 1e-9); assert.deepEqual(M.toGround(() => ({ x: 1, y: 1 }), [0, 0], 5, 5), [0, 0]);
  },
  '上方的數字：從舊餘額一枚一枚往上加，演完等於伺服器的餘額；演出中別處改了也以伺服器為準'(M) {
    let p = M.createPurse(); assert.equal(p.shown(), null); p.server(12); assert.deepEqual([p.shown(), p.counting()], [12, false]);
    p.begin(); p.server(19); assert.equal(p.shown(), 12, '還不知道幾枚：先停在舊的'); p.credit(7, 12, 19); assert.equal(p.shown(), 12); p.land(2); assert.equal(p.shown(), 14); p.land(5); assert.equal(p.shown(), 19); p.land(3); assert.equal(p.shown(), 19); p.end(); assert.equal(p.shown(), 19);
    p = M.createPurse(); p.server(12); p.begin(); p.credit(7, 12, 19); assert.equal(p.shown(), 12, '回條比推送早到'); p.land(7); assert.equal(p.shown(), 19); p.end(); assert.deepEqual([p.shown(), p.counting()], [19, true], '演完了推送還沒到：停在回條的餘額，不掉回去'); p.server(19); assert.deepEqual([p.shown(), p.counting()], [19, false]);
    p = M.createPurse(); p.server(12); p.begin(); p.server(2); p.credit(7, 2, 9); assert.equal(p.shown(), 2, '打的時候剛好花掉 10 枚'); p.land(7); assert.equal(p.shown(), 9); p.server(9); assert.equal(p.shown(), 9);
    p = M.createPurse(); p.server(12); p.begin(); p.server(19); p.server(9); p.credit(7, 12, 19); p.land(3); assert.equal(p.shown(), 5, '推送比回條新：聽推送的'); p.land(4); p.end(); assert.equal(p.shown(), 9); p.begin(); p.credit(7, 9, 16); p.server(3); assert.equal(p.shown(), 0, '不出現負數'); p.land(7); assert.equal(p.shown(), 3);
    p = M.createPurse(); p.server(12); p.begin(); p.end(); p.server(30); assert.equal(p.shown(), 30, '伺服器不給：回到伺服器的數字'); p = M.createPurse(); p.begin(); p.credit(5, 0, 5); p.server(5); assert.equal(p.shown(), 5, '不知道原本幾枚：不演，照伺服器的'); p = M.createPurse(); p.server(0); p.begin(); p.credit(1, 0, 1); assert.deepEqual([p.counting(), p.shown()], [true, 0]);
  },
  '臨時代幣列：畫面頂端中間，不蓋小地圖和按鈕；代幣的弧線從牠飛到列上'(M) {
    const size = { w: 96, h: 28 }, map = { x0: 6, y0: 8, x1: 134, y1: 136 }; assert.deepEqual(M.barSpot({ ...size, W: 844 }), { x: 374, y: 8 });
    assert.deepEqual(M.barSpot({ ...size, W: 430, avoid: [{ x0: 144, y0: 8, x1: 426, y1: 52 }, map] }), { x: 167, y: 58 }); assert.deepEqual(M.barSpot({ ...size, W: 360, avoid: [map, { x0: 144, y0: 8, x1: 356, y1: 52 }] }), { x: 132, y: 142 }, '窄手機：中間被小地圖擠到就放它下面');
    assert.deepEqual(M.barSpot({ ...size, W: 844, top: 30, avoid: [{ x0: 500, y0: 8, x1: 840, y1: 52 }] }), { x: 374, y: 30 }); assert.deepEqual(M.barSpot({ ...size, W: 430, avoid: [{ x0: 144, y0: 8, x1: 426, y1: 52 }, { x0: 100, y0: 60, x1: 330, y1: 100 }] }), { x: 167, y: 106 }, '讓過一排又碰到下一排：再往下');
    const a = { x: 10, y: 500 }, b = { x: 200, y: 20 }, c = { x: 40, y: 100 }; assert.deepEqual([M.arc(a, c, b, 0), M.arc(a, c, b, 1)], [a, b]); assert.ok(M.arc(a, c, b, 0.5).y < 260);
  },
  '跳到一半改去別的地方：從半空中現在的位置接著跳，不會瞬間回到原點（12/23 沉浸近拍一直改目標，永遠跳不回畫面裡）'(M) {
    const b = {}; M.land(b, [2, 0]); assert.deepEqual([M.along(b), b.high], [[2, 0], 0], '站著就是站著'); M.leap(b, [0, 1], 400, 1); assert.deepEqual([M.along(b), b.t, b.ms, b.high], [[2, 0], 0, 400, 1]);
    b.t = 100; assert.deepEqual(M.along(b), [1.5, 0.25]); M.leap(b, [-1, 0.25], 200, 0.5); assert.deepEqual([M.along(b), [b.x, b.y]], [[1.5, 0.25], [1.5, 0.25]]); b.t = 100; assert.deepEqual(M.along(b), [0.25, 0.25]); b.t = 999; assert.deepEqual(M.along(b), [-1, 0.25], '到了就停在那裡');
    M.land(b, [2, 0]); for (let i = 0; i < 9; i++) { M.leap(b, [0, 0], 380, 1); b.t += 120; } assert.ok(M.along(b)[0] < 0.1, `每 120 毫秒改一次，九次之後還離目標 ${M.along(b)[0]} 格`);
  },
  '從鏡頭看過去被土坡擋住也算看不到；鏡頭自己貼在坡裡不算'(M) {
    const hill = (from, to, h, axis = 0) => (x, y) => { const v = axis ? y : x; return v >= from && v <= to ? h : 0; }, see = (ground, to = [10, 0, 0.5]) => !M.hilly([0, 0, 5], to, ground);
    assert.deepEqual([see(() => 0), see(hill(4.5, 5.5, 3)), see(hill(4.5, 5.5, 2.4)), see(hill(5, 5.7, 3))], [true, false, true, false], '坡比視線高才擋得住；窄窄一道也看得出來');
    assert.deepEqual([see(hill(4.5, 5.5, 3, 1), [0, 10, 0.5]), see(hill(4.5, 5.5, 3, 1))], [false, true], '兩個方向都算'); assert.equal(see(hill(-1, 1.3, 100)), true, '最靠鏡頭的那一小段不算'); assert.equal(see(() => 0, [200, 0, 0.5]), true);
  },
};
for (const [name, rule] of Object.entries(RULES)) test(name, () => rule(real));

// 每一條改壞之後至少一條規則要變紅
const MUTANTS = [
  ['第一下就掉', 'Math.max(0, k - 1) / (GOLD.blows - 2)', 'k / (GOLD.blows - 1)'], ['平均掉', 'u ** 1.6', 'u'], ['最後一下沒留三成', 'last: 0.3', 'last: 0.1'], ['最後一下沒有至少 1 枚', 'Math.max(1, Math.ceil(n * GOLD.last))', 'Math.floor(n * GOLD.last)'],
  ['刀只算一下', 'slash: 2,', 'slash: 1,'], ['十一下就爆', 'blows: 12', 'blows: 11'], ['找 8 秒', 'findMs: 12000', 'findMs: 8000'], ['打 12 秒', 'fightMs: 8000', 'fightMs: 12000'], ['沒數字也爆', "if (tokens === null) { phase = 'wait'; since = t; return { drop: 0 }; }", ''],
  ['時間到只是溜走', "return burst(t, 'time');", "{ phase = 'gone'; return { gone: 'late' }; }"], ['時間從出現算起', "if (first) { phase = 'fight'; since = t; }", "if (first) phase = 'fight';"], ['每一下都送指令', "const first = phase === 'find';", 'const first = true;'], ['晚到的數字不補', "return phase === 'wait' ? burst(t, by) : null; }", 'return null; }'], ['不等回應', 'waitMs: 5000', 'waitMs: 500000'],
  ['走了還能打', "if (phase !== 'find' && phase !== 'fight') return null;", ''], ['走了還演', "if (tokens !== null || phase === 'over' || phase === 'gone') return null; tokens = n;", 'tokens = n;'],
  ['沒碰到牠也算', 'if (!near(x, y)) return false; on.set', 'on.set'], ['按住算兩拳', '{ f.hit = true; punch(f.x, f.y); }', 'punch(f.x, f.y);'], ['先拳後刀算三下', 'f.hit ? GOLD.slash - GOLD.punch : GOLD.slash', 'GOLD.slash'], ['來回劃只算一刀', 'if (f.dir && dx * f.dir[0] + dy * f.dir[1] > 0)', 'if (f.dir)'], ['在別處折返也算', '(f.dir && ![0, 0.5, 1].some(k => near(f.x + dx * k, f.y + dy * k)))', 'false'], ['往前劃一直算', '{ f.x = x; f.y = y; return; } // 同一刀', '{ } // 同一刀'], ['劃的時候先算拳', ' && Math.hypot(f.nx - f.x, f.ny - f.y) < GOLD.still', ''], ['放手不算', "if (!f.hit && !f.dir) punch(f.x, f.y); return true;", 'return true;'],
  ['只算現在的位置', 't - p.t <= GOLD.trailMs', 'false'], ['停久了點不到', '(k === i || ', '(false || '], ['拉近時範圍沒變大', 'Math.max(GOLD.reach, cell * 0.9 + 14)', 'GOLD.reach'],
  ['改目標時回原點重跳', 'const [x, y] = along(b); return', 'const { fx: x, fy: y } = b; return'], ['跳過頭', 'Math.min(1, Math.max(0, b.t / b.ms))', 'b.t / b.ms'], ['站定還留著高度', 't: 1, ms: 1, high: 0', 't: 1, ms: 1'],
  ['看不出土坡', '> eye[2] + d[2] * k + 0.05', '> 1e9'], ['鏡頭貼地就什麼都看不到', 'let i = 3; i < n', 'let i = 0; i < n'], ['隔很遠才看一次', '/ 0.7)', '/ 3)'], ['只看一個方向', 'eye[1] + d[1] * k)', 'eye[1])'],
  ['不放寬', ' * k;', ';'], ['貼著邊緣', 'x > box.x1 - m', 'x > box.x1'], ['躲到按鈕下面', 'if (avoid.some(', 'if (false && avoid.some('], ['擋住臉', 'return !onFace(x, y, hero);', 'return true;'], ['站到鏡頭後面', '!p.front || ', ''], ['後面的怪也算擋住', 'q.cell > p.cell * 1.004 && ', ''], ['擋住也站', 'Math.abs(q.x - p.x) < q.cell * 0.55', 'false'], ['不挑怪旁邊', 'score += Math.max(0, 0.6', 'score += 0 * Math.max(0, 0.6'], ['站到走不到的地方', 'score > top && fit(x, y)', 'score > top'],
  ['數字馬上跳到總數', 'was === null ? server : air === null ? was : Math.max(0, server - air)', 'server'], ['回條先到時數字往下掉', 'if (!told || server === before) server = wallet;', ''], ['只看有沒有推送', '!told || server === before', '!told'], ['回條蓋掉比較新的推送', 'if (!told || server === before) server = wallet', 'server = wallet'], ['演完停在舊數字', 'if (told || air === null) rest(); else over = true;', ''], ['推送沒到就掉回去', 'if (told || air === null) rest(); else over = true;', 'rest(); server = told ? server : null;'], ['推送到了還停在演出', 'if (over) rest();', ''], ['出現負數', 'Math.max(0, server - air)', 'server - air'], ['落地不加', 'air = Math.max(0, air - n)', 'air = air'], ['多落的多加', 'Math.max(0, air - n)', 'air - n'],
  ['蓋住按鈕', 'y = Math.ceil(r.y1 + 6)', 'y = y'], ['沒照順序讓', '[...avoid].sort((a, b) => a.y0 - b.y0)', '[...avoid].reverse()'], ['反推地面算反', '(ax * dy - dx * ay) / det', '(dx * ay - ax * dy) / det'],
];
test(`${MUTANTS.length} 個變異全部抓到`, async () => {
  const alive = [];
  for (const [name, from, to] of MUTANTS) {
    assert.equal(SOURCE.split(from).length, 2, `變異「${name}」的錨點要剛好出現一次`);
    const M = await import(`data:text/javascript,${encodeURIComponent(SOURCE.replace(from, () => to))}`);
    if (Object.values(RULES).every(rule => { try { rule(M); return true; } catch { return false; } })) alive.push(name);
  }
  assert.deepEqual(alive, []);
});
