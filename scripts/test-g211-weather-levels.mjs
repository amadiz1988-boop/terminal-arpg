// G8L-211 天氣進行中，畫質平衡器升降到哪一級都不准消失（使用者 12/30：iPhone 10:49 半分鐘內降到第 4 級，日蝕演到一半變回完整的太陽）。
// 用假的顯示卡跑真的天氣舞台（odin-weather-stage.mjs）：每一種天氣從警戒走到解除，級別一直換，每一刻該有的都要在。不開瀏覽器。變異在最後。
import assert from 'node:assert/strict';
import test from 'node:test';
import { Sky, aimAt, eventOf, stageOf } from './lib/weather-fake-stage.mjs';
import { cameraOf, withMutant } from './sky-interact-lab/test-kit.mjs';

const LEVELS = [0, 1, 2, 3, 4], WONDERS = ['eclipse', 'meteors', 'bloodmoon', 'rainbow', 'aurora'];
const at = (e, step) => { const out = []; for (let t = e.phases.warn + 90e3; t < e.phases.clear - 60e3; t += step) out.push(t); return out; };

export const CHECKS = {
  日蝕血月極光彩虹流星每一秒都在而且級別怎麼換都一樣(W) {
    for (const kind of WONDERS) {
      const e = eventOf(kind), still = stageOf(W, e), moving = stageOf(W, e); let shown = 0; const list = at(e, 1000);
      for (const [i, t] of list.entries()) { const cam = aimAt(W, e, t); still.look(cam); moving.look(cam); still.level = 1; moving.level = LEVELS[i % 5]; const a = still.frame(t), b = moving.frame(t), when = `${kind} 高峰${((t - e.phases.peak) / 1000).toFixed(0)}秒 第 ${LEVELS[i % 5]} 級`; assert.equal(b.wonder, a.wonder, `${when}：天上的東西不見了`); assert.deepEqual(moving.env.tod, still.env.tod, `${when}：天色變了`); assert.equal(b.faults, 0, when); if (a.wonder) shown++; }
      assert.ok(shown > list.length * (kind === 'meteors' ? 0.3 : 0.6), `${kind} 只有 ${shown}/${list.length} 秒看得到`);
    }
  },
  日蝕從缺一角到復圓中途一秒都沒斷(W) {
    const e = eventOf('eclipse'), s = stageOf(W, e), on = []; for (const t of at(e, 1000)) { s.look(aimAt(W, e, t)); s.level = 4; if (s.frame(t).wonder) on.push(t); }
    for (let i = 1; i < on.length; i++) assert.equal(on[i] - on[i - 1], 1000, `斷在高峰後 ${(on[i] - e.phases.peak) / 1000} 秒`); assert.ok(on[0] <= e.phases.warn + 91e3 && on.at(-1) >= e.phases.clear - 90e3, '頭尾都在');
    assert.ok(s.frame(e.phases.peak + 60e3) && Math.max(...s.env.tod.sky) < 0.7 * Math.max(...Sky.environment(e.map, e.phases.peak + 60e3).tod.sky), '全蝕時天要暗');
  },
  流星一預報就畫得出來(W) { // 12/30 錄影抓到：預報期地上有光、天上沒有流星（那時強度是 0，被當成沒有事件）
    const e = eventOf('meteors'), from = e.phases.warn - 60e3; for (const camera of [aimAt(W, e, from), cameraOf(0, -50, 15, 390 / 699)]) { const s = stageOf(W, e), on = []; s.look(camera); for (let t = from - 5e3; t < e.phases.warn; t += 50) { const q = s.frame(t); assert.equal(q.wonder, q.falls.sky + q.falls.over > 0, '有流星就要畫'); if (q.wonder) on.push(t); } assert.ok(on.length > 60, `${on.length}`); let was = from - 5e3; for (const t of [...on, e.phases.warn]) { assert.ok(t - was < 12e3, `空窗 ${t - was}`); was = t; } }
  },
  其他天氣第四級也照畫(W) {
    for (const kind of Object.keys(W.LOCAL).filter(k => !WONDERS.includes(k))) { const e = eventOf(kind), count = lv => { const s = stageOf(W, e); s.level = lv; let n = 0; for (const t of at(e, 5000)) { s.look(aimAt(W, e, t)); const q = s.frame(t); assert.equal(q.faults, 0, `${kind} 第 ${lv} 級出錯`); if (q.draws > 0) n++; } return n; };
      const full = count(1), least = count(4); assert.ok(full > 0, `${kind} 假舞台沒畫到`); assert.equal(least, count(3), `${kind} 第 4 級要和第 3 級一樣`); assert.ok(least >= full * 0.8, `${kind} 第 4 級只剩 ${least}/${full}`); }
  },
};
const real = await import('../ops/ro-stack/dashboard/odin-weather-stage.mjs');
for (const [name, check] of Object.entries(CHECKS)) test(name, () => check(real));

const FILE = 'odin-weather-stage.mjs', MUTANTS = [
  ['第四級又不畫', 'const level = () => Math.min(3, Math.max(gfx.level(), Math.floor(balance.level) || 1));', 'const level = () => Math.max(gfx.level(), Math.min(4, Math.max(1, Math.floor(balance.level) || 1)));', '其他天氣第四級也照畫'],
  ['天象第四級關掉', 'WONDERS.includes(e.kind) && P.sky()) guard', 'WONDERS.includes(e.kind) && P.sky() && balance.level < 4) guard', '日蝕血月極光彩虹流星每一秒都在而且級別怎麼換都一樣'],
  ['第四級天色回到晴天', "if (!on || clean(map) === '') return env;", "if (!on || balance.level > 3 || clean(map) === '') return env;", '日蝕血月極光彩虹流星每一秒都在而且級別怎麼換都一樣'],
  ['預報期流星不畫', " || o.kind === 'meteors')) return null;", ')) return null;', '流星一預報就畫得出來', 'odin-sky-wonders.mjs'],
];
for (const [name, from, to, check, file = FILE] of MUTANTS) test(`變異：${name}`, () => withMutant(FILE, [file, from, to], W => assert.throws(() => CHECKS[check](W), { name: 'AssertionError' }, '改壞了要紅')));
