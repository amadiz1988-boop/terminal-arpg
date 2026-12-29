// G8L-211 氣象事件在海上：颱風天大浪（高峰夾瘋狗浪）、夜光海的算式（odin-sea-event.mjs）
import assert from 'node:assert/strict'; import test from 'node:test';
const D = '../ops/ro-stack/dashboard/', { ROGUE, lag, lead, ramp, rogues, swellRamp, trial, watchEvents, withEvents } = await import(D + 'odin-sea-event.mjs'), sky = await import(D + 'odin-gfx-sky.mjs'), { ROAR, HERO, heroAt, heroHeight } = await import(D + 'odin-sea-crash.mjs');
const MIN = 60e3, T0 = 1798130850000, at = Object.freeze({ forecast: T0, watch: T0 + 30 * MIN, peak: T0 + 45 * MIN, fade: T0 + 60 * MIN, end: T0 + 75 * MIN }), storm = Object.freeze({ id: 'e1', kind: 'typhoon', map: 'alberta', x: 215, y: 188, strength: 1, at }), glow = { ...storm, id: 'g1', kind: 'glow' };
const was = t => sky.weatherAt('alberta', t), now = (list, ms, map = 'alberta') => withEvents(list, map, ms, was(ms), was), every = (from, to, step, f) => { for (let ms = from; ms <= to; ms += step) f(ms); };

test('沒有事件、別張圖、還沒到、已經結束：原本的天氣原封不動還回去（同一個物件）', () => {
  const w = was(T0); for (const [list, map, ms] of [[[], 'alberta', T0], [[storm], 'prontera', at.peak], [[storm], 'alberta', at.forecast - lead(at) - 1], [[storm], 'alberta', at.end + lag(at)]]) assert.equal(withEvents(list, map, ms, w, was), w);
  const same = sky.environment('alberta', at.peak); sky.setWeatherEvents(null); assert.deepEqual(sky.environment('alberta', at.peak), same); assert.equal(same.weather.sea, undefined);
});
test('漸強漸弱：從 0 慢慢長到 1、整段高峰維持 1、再收到 0；一秒最多變千分之二，不會跳', () => {
  let last = 0; every(at.forecast, at.end, 1000, ms => { const k = ramp(at, ms); assert.ok(Math.abs(k - last) < 0.002, `${(ms - T0) / MIN} 分 ${last} → ${k}`); if (ms <= at.peak) assert.ok(k >= last); if (ms >= at.fade) assert.ok(k <= last); if (ms >= at.peak && ms <= at.fade) assert.equal(k, 1); last = k; });
  assert.equal(ramp(at, at.forecast), 0); assert.ok(Math.abs(ramp(at, at.watch) - 0.3) < 1e-9); assert.equal(ramp(at, at.end), 0);
});
test('浪比風雨早到、晚走，也一樣不跳；高峰很短時中間不會凹下去', () => {
  every(at.forecast - lead(at), at.end + lag(at), 1000, ms => { assert.ok(swellRamp(at, ms) >= ramp(at, ms) - 1e-12); assert.ok(Math.abs(swellRamp(at, ms + 1000) - swellRamp(at, ms)) < 0.002); }); assert.ok(swellRamp(at, at.forecast) > 0.02 && ramp(at, at.forecast) === 0, '天還沒變，浪先來'); assert.ok(swellRamp(at, at.end) > 0.02);
  const brief = { ...at, fade: at.peak + MIN, end: at.peak + 16 * MIN }; every(brief.peak, brief.fade, 1000, ms => assert.equal(swellRamp(brief, ms), 1));
});
test('颱風天大浪：風雨雲霧一起往暴風推，高峰就是暴風；中間換天氣也不跳；強度小就停在下雨和暴風之間', () => {
  let last = now([storm], at.forecast); assert.deepEqual([last.wind, last.rain], [was(at.forecast).wind, was(at.forecast).rain], '剛發布：天還沒變');
  every(at.forecast, at.end + lag(at) - 1000, 1000, ms => { const w = now([storm], ms); if (ms <= at.end) for (const key of Object.keys(sky.WEATHER.storm)) assert.ok(Math.abs(w[key] - last[key]) < 0.01, `${key} 在 ${(ms - T0) / MIN} 分跳了 ${last[key]} → ${w[key]}`); last = w; });
  const top = now([storm], at.peak + MIN); for (const [key, v] of Object.entries(sky.WEATHER.storm)) assert.equal(top[key], v, key); assert.deepEqual([top.kind, top.blend, top.wet, top.sea.swell], ['storm', 1, 1, 1]);
  const weak = now([{ ...storm, strength: 0.4 }], at.peak + MIN); assert.ok(weak.wind > sky.WEATHER.rain.wind && weak.wind < 1 && weak.sea.swell > 0.8 && weak.sea.swell < 0.85); assert.deepEqual(now([storm], at.end + MIN).sea.swell > 0, true, '風雨停了，長浪還在'); assert.equal(now([storm], at.end + MIN).kind, was(at.end + MIN).kind);
});
test('瘋狗浪：只在高峰、約五分鐘一道、偏著來、每個人算出來一樣；撞完才換下一道', () => {
  for (let i = 0; i < 200; i++) { const e = { ...storm, id: `e${i}`, at: { ...at, fade: at.peak + (10 + i % 11) * MIN } }, list = rogues(e); assert.deepEqual(rogues({ ...e }), list); assert.ok(list.length >= 2 && list.length <= 4); let last = at.peak; for (const w of list) { assert.ok(w.hit > at.peak && w.hit < e.at.fade); assert.ok(w.hit - last > (w === list[0] ? 30e3 : 90e3), `兩道太近 ${(w.hit - last) / 1000}`); last = w.hit; assert.ok(w.turn >= ROGUE.turn[0] && w.turn <= ROGUE.turn[1]); assert.ok(w.tall >= 1.2 && w.tall <= 1.4); } }
  const [a, b] = rogues(storm); assert.equal(now([storm], at.forecast).sea.rogue.id, a.id); assert.equal(now([storm], a.hit + ROGUE.gone - 1).sea.rogue.id, a.id); assert.equal(now([storm], a.hit + ROGUE.gone).sea.rogue.id, b.id); assert.equal(now([storm], rogues(storm).at(-1).hit + ROGUE.gone).sea.rogue, null);
});
test('瘋狗浪前面的波谷深一倍、從更遠就開始隆起；平常打玩家那一道的形狀一點都沒變', () => {
  const wave = o => ({ at: [0, 0], n: [0, 1], hit: 100, amp: 10, wide: HERO.wide, far: HERO.from, deep: 0, ...o }), t = 98, row = H => Array.from({ length: 160 }, (_, i) => heroHeight(H, t, 0, i * 0.25)), low = row(wave()), deep = row(wave({ deep: 1 })), [pos, amp] = heroAt(wave(), t);
  low.forEach((h, i) => { const a = -i * 0.25 - pos; assert.ok(Math.abs(h - amp * (1 + 0.06 * Math.sin(1.3) + 0.045 * Math.sin(0.4)) * (Math.exp(-((a / (a > 0 ? 4.2 : 9)) ** 2)) - 0.30 * Math.exp(-(((a - 12) / 6) ** 2)))) < 1e-9); });
  assert.ok(Math.min(...deep) < 1.9 * Math.min(...low), `${Math.min(...deep)} ${Math.min(...low)}`); assert.ok(Math.max(...deep) > 0.97 * Math.max(...low)); assert.equal(heroAt(wave(), 92)[1], 0, '平常：八秒前還沒有'); assert.ok(heroAt(wave({ far: ROAR.from }), 92)[1] > 0.5);
});
test('夜光海：只有亮度，天氣一格都不動', () => { const w = now([glow], at.peak), { sea, ...rest } = w, { ...plain } = was(at.peak); assert.deepEqual(rest, plain); assert.deepEqual([sea.glow, sea.swell, sea.rogue], [1, 0, null]); assert.ok(now([glow], at.watch).sea.glow < 0.31); });
test('接上去：環境（天空、雨、玻璃、海都問它）跟著變、拿掉就原樣；試看進到一張圖才開始算，三分多鐘看完、夾一道瘋狗浪', () => {
  const plain = sky.environment('alberta', T0 + 60e3); watchEvents(trial('typhoon')); try {
    const first = sky.environment('alberta', T0), t = s => sky.environment('alberta', T0 + s * 1e3).weather; assert.equal(first.weather.wind, was(T0).wind); assert.ok(t(8).sea.swell > first.weather.sea.swell && first.weather.sea.swell > 0); assert.equal(t(60).wind, sky.WEATHER.storm.wind); assert.equal(t(60).sea.swell, 1); const { rogue } = t(41).sea; assert.ok(rogue.hit > T0 + 40e3 && rogue.hit < T0 + 160e3); assert.equal(t(210).kind, was(T0 + 210e3).kind); assert.ok(t(210).sea.swell > 0); assert.equal(t(217).sea, undefined);
    assert.equal(sky.environment('izlude', T0 + 300e3).weather.sea.ms, T0 + 300e3, '別張圖自己從頭算'); assert.equal(sky.environment('prontera', T0, null, true).weather.sea, undefined, '洞穴裡沒有');
  } finally { sky.setWeatherEvents(null); } assert.deepEqual(sky.environment('alberta', T0 + 60e3), plain);
});
