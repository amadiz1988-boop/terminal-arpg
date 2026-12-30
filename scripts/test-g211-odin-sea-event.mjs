// G8L-211 氣象事件在海上：颱風天大浪（高峰時一道一道打上岸、夾一道瘋狗浪）、夜光海的算式（odin-sea-event.mjs）。水怎麼漫：test-g211-odin-sea-surge.mjs
import assert from 'node:assert/strict'; import test from 'node:test';
const D = '../ops/ro-stack/dashboard/', { COMBAT_TIMELINE } = await import(D + 'combat-timeline.mjs'), { GLOW_SWELL, EYE, SHORES, SURGE, blowing, eyeAt, frontAt, inland, lag, late, lead, ramp, shoreOf, surgeForces, surges, swellRamp, trial, watchEvents, withEvents } = await import(D + 'odin-sea-event.mjs'), sky = await import(D + 'odin-gfx-sky.mjs'), { ASHORE, ROAR, HERO, createFury, heroAt, heroHeight } = await import(D + 'odin-sea-crash.mjs'), { createWaves } = await import(D + 'odin-sea-swell.mjs');
const MIN = 60e3, T0 = 1798130850000, phases = Object.freeze({ announce: T0, warn: T0 + 30 * MIN, peak: T0 + 45 * MIN, fade: T0 + 60 * MIN, clear: T0 + 75 * MIN }), storm = Object.freeze({ id: 'e1', kind: 'typhoon', map: 'alberta', x: 215, y: 188, strength: 1, phases, rogueAt: T0 + 52 * MIN }), glow = { ...storm, id: 'g1', kind: 'noctiluca', rogueAt: null };
const was = t => sky.weatherAt('alberta', t), now = (list, ms, map = 'alberta') => withEvents(list, map, ms, was(ms), was), every = (from, to, step, f) => { for (let ms = from; ms <= to; ms += step) f(ms); };
const many = Array.from({ length: 200 }, (_, i) => { const peak = 10 + i % 11, fade = phases.peak + peak * MIN; return { ...storm, id: `e${i}`, x: i % 3 ? 213 : 245, y: i % 3 ? 196 : 95, strength: 0.7 + 0.3 * (i % 7) / 6, phases: { ...phases, fade }, rogueAt: phases.peak + Math.round((0.2 + 0.6 * (i % 17) / 16) * peak * MIN) }; }); // 高峰 10～20 分鐘、兩段岸、各種強度

test('沒有事件、別張圖、還沒到、已經結束：原本的天氣原封不動還回去（同一個物件）', () => {
  const w = was(T0); for (const [list, map, ms] of [[[], 'alberta', T0], [[storm], 'prontera', phases.peak], [[storm], 'alberta', phases.announce - lead(phases) - 1], [[storm], 'alberta', phases.clear + lag(phases)]]) assert.equal(withEvents(list, map, ms, w, was), w);
  const same = sky.environment('alberta', phases.peak); sky.setWeatherEvents(null); assert.deepEqual(sky.environment('alberta', phases.peak), same); assert.equal(same.weather.sea, undefined);
});
test('漸強漸弱：從 0 慢慢長到 1、整段高峰維持 1、再收到 0；一秒最多變千分之二，不會跳', () => {
  let last = 0; every(phases.announce, phases.clear, 1000, ms => { const k = ramp(phases, ms); assert.ok(Math.abs(k - last) < 0.002, `${(ms - T0) / MIN} 分 ${last} → ${k}`); if (ms <= phases.peak) assert.ok(k >= last); if (ms >= phases.fade) assert.ok(k <= last); if (ms >= phases.peak && ms <= phases.fade) assert.equal(k, 1); last = k; });
  assert.equal(ramp(phases, phases.announce), 0); assert.ok(Math.abs(ramp(phases, phases.warn) - 0.3) < 1e-9); assert.equal(ramp(phases, phases.clear), 0);
});
test('浪比風雨早到、晚走，也一樣不跳；高峰很短時中間不會凹下去', () => {
  every(phases.announce - lead(phases), phases.clear + lag(phases), 1000, ms => { assert.ok(swellRamp(phases, ms) >= ramp(phases, ms) - 1e-12); assert.ok(Math.abs(swellRamp(phases, ms + 1000) - swellRamp(phases, ms)) < 0.002); }); assert.ok(swellRamp(phases, phases.announce) > 0.02 && ramp(phases, phases.announce) === 0, '天還沒變，浪先來'); assert.ok(swellRamp(phases, phases.clear) > 0.02);
  const brief = { ...phases, fade: phases.peak + MIN, clear: phases.peak + 16 * MIN }; every(brief.peak, brief.fade, 1000, ms => assert.equal(swellRamp(brief, ms), 1));
});
test('颱風天大浪：風雨雲霧一起往暴風推，高峰就是暴風；中間換天氣也不跳；強度小就停在下雨和暴風之間', () => {
  let last = now([storm], phases.announce); assert.deepEqual([last.wind, last.rain], [was(phases.announce).wind, was(phases.announce).rain], '剛發布：天還沒變');
  every(phases.announce, phases.clear + lag(phases) - 1000, 1000, ms => { const w = now([storm], ms); if (ms <= phases.clear) for (const key of Object.keys(sky.WEATHER.storm)) assert.ok(Math.abs(w[key] - last[key]) < 0.01, `${key} 在 ${(ms - T0) / MIN} 分跳了 ${last[key]} → ${w[key]}`); last = w; });
  const top = now([storm], phases.peak + MIN); for (const [key, v] of Object.entries(sky.WEATHER.storm)) assert.equal(top[key], v, key); assert.deepEqual([top.kind, top.blend, top.wet, top.sea.swell], ['storm', 1, 1, 1]);
  const weak = now([{ ...storm, strength: 0.4 }], phases.peak + MIN); assert.ok(weak.wind > sky.WEATHER.rain.wind && weak.wind < 1 && weak.sea.swell > 0.8 && weak.sea.swell < 0.85); assert.ok(now([storm], phases.clear + MIN).sea.swell > 0, '風雨停了，長浪還在'); assert.equal(now([storm], phases.clear + MIN).kind, was(phases.clear + MIN).kind);
});
test('颱風眼：那一分多鐘雨停、霧散、只剩微風，浪照樣大、照樣打上岸；進去前先收小、出來從反方向吹回來，都不跳；減弱時風向轉回原本的', () => {
  const eye = { from: phases.peak + 10 * MIN, until: phases.peak + 11 * MIN + 15e3 }, e = Object.freeze({ ...storm, eye }), at = ms => now([e], ms), plain = ms => now([storm], ms), turn = (a, b) => Math.acos(Math.min(1, Math.max(-1, a[0] * b[0] + a[1] * b[1]))) * 180 / Math.PI;
  every(eye.from, eye.until, 5e3, ms => { const w = at(ms), o = plain(ms); assert.deepEqual([w.eye, w.rain, w.fog], [1, 0, 0]); assert.ok(Math.abs(w.wind - EYE.wind) < 1e-9); assert.deepEqual(w.sea, o.sea, '浪和打上岸的那幾道一點都沒變'); assert.equal(w.wet, o.wet, '地面還是濕的'); assert.deepEqual([w.cloud, w.sunDim], [o.cloud, o.sunDim], '雲和天色由天空讀 weather.eye 去改'); });
  assert.deepEqual(surges(e).map(w => w.at), surges(storm).map(w => w.at)); assert.deepEqual(surgeForces(e), surgeForces(storm)); for (const ms of [phases.peak, eye.from - EYE.before * 1e3 - 1, eye.until + EYE.after * 1e3 + 1]) { const w = at(ms), o = plain(ms); assert.deepEqual([w.eye, w.rain, w.wind], [0, o.rain, o.wind]); }
  const back = at(eye.until + 30e3), before = at(eye.from - 30e3); assert.ok(turn(back.windDir, plain(eye.until + 30e3).windDir) > 179, '另一邊的牆：風從反方向來'); assert.ok(turn(before.windDir, plain(eye.from - 30e3).windDir) < 1e-6);
  let last = null; every(eye.from - 60e3, phases.clear + 60e3, 1e3, ms => { const w = at(ms), wind = w.wind; if (last) { assert.ok(Math.abs(w.rain - last.rain) < 0.26 && Math.abs(wind - last.wind) < 0.15, '不是一下子切掉'); assert.ok(turn(w.windDir, last.windDir) * wind < 1, `風還在吹就轉了 ${turn(w.windDir, last.windDir).toFixed(1)} 度`); assert.ok(Math.abs(Math.hypot(...w.windDir) - 1) < 1e-9); } last = w; }); assert.deepEqual(last.windDir, was(phases.clear + 60e3).windDir, '結束就是原本的風向');
  const t = trial('typhoon')('alberta', T0)[0]; assert.ok(t.eye.from > t.rogueAt + SURGE.calm[1] * 1e3 && t.eye.until + EYE.after * 1e3 < t.phases.fade); assert.equal(eyeAt(storm, phases.peak), 0); assert.equal(trial('glow')('alberta', T0)[0].eye, null);
});
test('打上岸的大浪：只在高峰、半分鐘左右一道、中間剛好一道瘋狗浪（就在排程說的那一刻，前後留空、從另一邊斜著來、更高更遠）；同一場事件誰算都一樣；下一道等上一道的水退完才換', () => {
  for (const e of many) {
    const list = surges(e), again = surges(structuredClone(e)); assert.deepEqual(again, list, '同一筆每次算出來都一樣'); assert.equal(surges(e), list, '一場只算一次'); assert.ok(list.length >= 13 && list.length <= 43, `${list.length} 道`); const roar = list.filter(w => w.rogue); assert.equal(roar.length, 1); assert.equal(roar[0].at, e.rogueAt); assert.ok(roar[0].slant < -5 && roar[0].shore.main > 0, '主浪從北邊來，它從南邊來');
    list.forEach((w, i) => { assert.ok(Number.isInteger(w.at) && w.at > e.phases.peak && w.at < e.phases.fade); if (i) assert.ok(w.at - list[i - 1].at >= 24e3 - 1, `隔 ${(w.at - list[i - 1].at) / 1e3} 秒`); const K = w.rogue ? SURGE.rogue : SURGE.plain; assert.ok(w.reach >= K.reach[0] && w.reach <= K.reach[1] && w.tall > 0.7 * K.tall[0] && w.tall <= K.tall[1] && w.reach >= w.mid, `${JSON.stringify(w)}`); if (!w.rogue) assert.ok(w.reach < roar[0].reach && w.tall < roar[0].tall && w.push < roar[0].push && w.mid < roar[0].mid); });
  }
  const list = surges(storm), i = list.findIndex(w => w.rogue), at = ms => now([storm], ms).sea.surge; assert.equal(at(phases.announce), list[0]); assert.equal(at(storm.rogueAt + SURGE.gone * 1e3 - 1), list[i]); assert.equal(at(storm.rogueAt + SURGE.gone * 1e3), list[i + 1]); assert.equal(at(list.at(-1).at + SURGE.gone * 1e3), null); assert.equal(surges({ ...storm, id: 'n', rogueAt: null }).filter(w => w.rogue).length, 0);
});
test('離事件最近的那段岸：碼頭最前端整段、東邊長堤一次 28 格；沒有平岸的圖就沒有（浪照樣有，只是不漫上來）', () => {
  assert.deepEqual(shoreOf({ map: 'alberta', x: 213, y: 196 }), { o: [216, 196], land: [-1, 0], along: [0, -1], half: 8, free: true, dir: 2, main: 18 }); const east = shoreOf({ map: 'alberta', x: 245, y: 95 }); assert.deepEqual([east.o, east.half, east.free], [[248, 95], 14, false]); assert.deepEqual(shoreOf({ map: 'alberta', x: 245, y: 20 }).o, [248, 47], '靠近頭就貼著頭'); assert.equal(shoreOf({ map: 'izlude', x: 1, y: 1 }), null);
  assert.deepEqual(inland(east, 246, 98), [2, -3]); assert.ok(surges({ ...storm, id: 'i', map: 'izlude' }).every(w => w.shore === null)); assert.deepEqual(surgeForces({ ...storm, id: 'i', map: 'izlude' }), []); for (const s of Object.values(SHORES).flat()) assert.ok(Object.isFrozen(s));
});
test('給遊戲伺服器推人的那一份：每場最多 96 筆；框都在陸地、不重疊；近的沖倒、再過去推退、更遠的不動；畫面上每個人都是水到腳邊之後 0～0.3 秒站不住（現場畫面晚 0.2 秒播，所以給伺服器的時刻提早一點）；一律往陸地推', () => {
  for (const e of many) {
    const all = surgeForces(e), list = surges(e); assert.ok(all.length <= 96, `${all.length} 筆`); let i = 0; assert.ok(new TextEncoder().encode(JSON.stringify(all)).length < 16384);
    for (const w of list) {
      const mine = all.slice(i, i += w.rogue ? 8 : 2), seen = new Map(), s = w.shore; for (const f of mine) {
        assert.deepEqual([f.act, f.dir, f.speed], ['gust', 2, SURGE.speed]); assert.ok([f.at, f.x, f.y, ...f.box].every(Number.isInteger)); assert.ok(inland(s, f.x, f.y)[0] < -50, '從外海推過來'); assert.ok(f.at > e.phases.announce); const [x0, y0, x1, y1] = f.box; assert.ok(x0 <= x1 && y0 <= y1);
        for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
          assert.ok(!seen.has(`${x},${y}`), '兩個框重疊'); seen.set(`${x},${y}`, f); const [d, side] = inland(s, x + 0.5, y + 0.5); assert.ok(d > 0 && d < w.mid && Math.abs(side) < s.half, `${x},${y}`); assert.equal(Boolean(f.fall), d < w.near); assert.equal(f.cells, d < w.near ? w.push : w.shove);
          const hit = f.at + Math.abs(x - f.x) / f.speed * 1e3, t = (hit - w.at) / 1e3 - late(w, side); let wet = 0; while (frontAt(w.reach, wet) < d) wet += 0.005; const gap = t + COMBAT_TIMELINE.playbackDelayMs / 1e3 - wet; assert.ok(gap > -0.06 && gap < 0.22, `${x},${y}：水到了 ${gap.toFixed(2)} 秒才倒（伺服器每 0.1 秒算一次，再加 0～0.1）`);
        }
      }
      assert.equal(seen.size, w.mid * 2 * s.half, '那一段的每一格都有');
    }
    assert.equal(i, all.length);
  }
  let last = 0; for (let t = 0; t < 6; t += 0.01) { const f = frontAt(9, t); assert.ok(f >= last && f <= 9 && f - last <= SURGE.speed * 0.01 + 1e-9, `${t}`); last = f; } assert.ok(last > 8.9);
});
test('瘋狗浪前面的波谷深一倍、從更遠就開始隆起；平常打玩家那一道的形狀一點都沒變', () => {
  const wave = o => ({ at: [0, 0], n: [0, 1], hit: 100, amp: 10, wide: HERO.wide, far: HERO.from, deep: 0, ...o }), t = 98, row = H => Array.from({ length: 160 }, (_, i) => heroHeight(H, t, 0, i * 0.25)), low = row(wave()), deep = row(wave({ deep: 1 })), [pos, amp] = heroAt(wave(), t);
  low.forEach((h, i) => { const a = -i * 0.25 - pos; assert.ok(Math.abs(h - amp * (1 + 0.06 * Math.sin(1.3) + 0.045 * Math.sin(0.4)) * (Math.exp(-((a / (a > 0 ? 4.2 : 9)) ** 2)) - 0.30 * Math.exp(-(((a - 12) / 6) ** 2)))) < 1e-9); });
  assert.ok(Math.min(...deep) < 1.9 * Math.min(...low), `${Math.min(...deep)} ${Math.min(...low)}`); assert.ok(Math.max(...deep) > 0.97 * Math.max(...low)); assert.equal(heroAt(wave(), 92)[1], 0, '平常：八秒前還沒有'); assert.ok(heroAt(wave({ far: ROAR.from }), 92)[1] > 0.5);
});
const came = [0.952, 0.305], walls = [...Array.from({ length: 120 }, (_, i) => [215.5, 100 + 1.5 * i, 1, 0, 4.6, 0.95, 0]), ...Array.from({ length: 40 }, (_, i) => [150 + 1.5 * i, 99, 0, -1, 4.6, 0.1, 1]), ...Array.from({ length: 12 }, (_, i) => [198 + 1.5 * i, 187.5, 0, -1, 4.6, 0.4, 1])], play = (surge, at, eye, { fight = false, yaw = Math.PI / 2, to = 420, crowd = [] } = {}) => { // 演一段：誰看到哪一道、玻璃什麼時候打到
  const set = createWaves(came), wet = [], few = [], from = [], deep = [], f = createFury({ came, ships: [], walls }, { me: () => (typeof at === 'function' ? at(T) : at), quiet: () => ({ fight }), ground: () => 4.6, splash: (way, some, soon) => { if (soon) return; (some ? few : wet).push(T); } }); let T = 0, last = null; for (; T < to; T += 1 / 30) { set.step(1, T); f.step(T, 1 / 30, 1, set, eye, yaw, 0.5, true, T < surge.hit + SURGE.gone ? surge : null, g => crowd.forEach(g)); if (f.hero && f.hero !== last) from.push([T, last = f.hero]); if (f.flood.on) deep.push([T, f.flood.t]); } return { wet, few, from, deep, mine: from.filter(([, h]) => h.id === surge.id) }; };
const ashore = (e, rogue) => { const w = surges(e).find(x => x.rogue === rogue); return { ...w, hit: 300 + SURGE.crest / 1e3 }; }; // 水在第 300 秒漫過岸邊
test('全服同一道：站在那段岸附近的人，不管站哪、朝哪看，都是同一刻、同一個地方、同樣高、同樣斜，水也同時漫上來；浪頂沿著岸每一點到的時刻和推人的那一份一樣', () => {
  for (const rogue of [false, true]) {
    const w = ashore(many[1], rogue), runs = [play(w, [213, 196], [204, 4, 196]), play(w, [206, 200], [197, 5, 203]), play(w, [213, 190], [220, 30, 170], { yaw: -0.7 }), play(w, [213, 196], [204, 4, 196], { fight: true })];
    for (const { mine, deep, from } of runs) { assert.equal(mine.length, 1, '一道只來一次'); const [[t, h]] = mine; assert.ok(Math.abs(w.hit - (rogue ? ROAR.lead : HERO.lead) - t) < 0.1); assert.deepEqual([h.hit, h.at, h.n, h.amp, h.deep], [w.hit, w.shore.o, runs[0].mine[0][1].n, 10.4 * w.tall, Number(rogue)]); assert.ok(Math.abs(deep[0][0] - 300) < 0.07 && Math.abs(deep[0][1]) < 0.07, `水漫上來 ${deep[0]}`); for (const [o] of from) assert.ok(o <= t || o > 300 + 60, `前 ${ROAR.quiet} 秒不另起平常的 ${o}`); }
    const { hero } = { hero: runs[0].mine[0][1] }, { o, along, land } = w.shore; for (const side of [-7, 0, 7]) { const x = o[0] + along[0] * side, z = o[1] + along[1] * side; let when = 0; for (let t = w.hit - 4; t < w.hit + 4; t += 0.002) if (-((x - hero.at[0]) * hero.n[0] + (z - hero.at[1]) * hero.n[1]) >= (t - hero.hit) * HERO.speed) when = t; assert.ok(Math.abs(when - w.hit - late(w, side)) < 0.05, `沿岸 ${side} 格：浪頂 ${when - w.hit}、推人 ${late(w, side)}`); assert.ok(land[0] === -1); }
  }
});
test('遠近：漫得到的範圍內整片沖刷（先看到人被沖走才蓋上來）、再過去幾格十幾滴、更遠沒事；平常的俯視也沖得到，拉到很遠看整座城只有幾滴；在打怪只看得到浪', () => {
  const w = ashore(many[1], false), near = play(w, [214, 196], [205, 4, 196]), mid = play(w, [211, 196], [202, 4, 196]), far = play(w, [205, 196], [196, 4, 196]), off = play(w, [198, 196], [189, 4, 196]), high = play(w, [213, 196], [196, 28, 179], { yaw: Math.PI / 4 }), top = play(w, [213, 196], [150, 80, 196]), busy = play(w, [213, 196], [204, 4, 196], { fight: true }), hit = r => r.wet.filter(t => t > 299 && t < 304);
  for (const [r, eye] of [[near, 205], [mid, 202], [high, 196]]) { assert.equal(hit(r).length, 1); const late1 = ASHORE.glass + (216 - eye) / ASHORE.speed; assert.ok(Math.abs(hit(r)[0] - 300 - late1) < 0.05, `${hit(r)[0]}`); assert.ok(late1 > (215.5 - (r === near ? 214 : r === mid ? 211 : 213)) / SURGE.speed + 0.3, '人先被沖到，水才蓋住畫面'); }
  for (const r of [far, off, top, busy]) assert.equal(hit(r).length, 0); const drops = r => r.few.filter(t => t > 299 && t < 304).length; assert.ok(drops(far) >= 1 && drops(top) >= 1); assert.equal(drops(off), 0); assert.equal(drops(busy), 0);
});
test('玻璃看的是水漫過岸邊那一刻站哪：被推到範圍外了照樣整片沖刷（樣片裡主角推了三格，玻璃只剩幾滴）；站在碼頭角上、最近的是旁邊那面牆，也算面向海；平常的俯視鏡頭在海那一側往陸地看（碼頭角），一樣沖刷、一樣先看到人被沖走；從海上拉到很遠就只有幾滴', () => {
  const w = ashore(many[1], true), gone = play(w, t => [t < 300.9 ? 208.5 : 205.5, 196], [193, 9, 192]), corner = play(w, [215.5, 188.5], [203.5, 28, 176.5], { yaw: Math.PI / 4 }), left = play(w, t => [t < 300.1 ? 208.5 : 198, 196], [193, 9, 192]), hit = r => r.wet.filter(t => t > 299 && t < 304);
  assert.ok(216 - 205.5 > w.mid + 1 && 216 - 208.5 < w.mid); assert.equal(hit(gone).length, 1); assert.equal(hit(corner).length, 1); assert.ok(Math.abs(hit(corner)[0] - 300 - ASHORE.glass - 12.5 / ASHORE.speed) < 0.05, `${hit(corner)[0]}`); assert.equal(hit(left).length, 0, '自己跑到水淹不到的地方：不沖');
  const sea = play(w, [215, 188], [232, 28, 171], { yaw: -Math.PI / 4 }), away = play(w, [215, 188], [275, 60, 128], { yaw: -Math.PI / 4 }); assert.equal(hit(sea).length, 1, '鏡頭在海那一側'); assert.ok(Math.abs(hit(sea)[0] - 300 - ASHORE.glass - 16 / ASHORE.speed) < 0.05, `${hit(sea)[0]}`); assert.equal(hit(away).length, 0); assert.ok(away.few.some(t => t > 299 && t < 304));
});
test('離那段岸很遠的人：平常那幾道看不到（自己這邊照舊），瘋狗浪從自己面前的迎浪碼頭打上來、水不漫上岸；最多斜 20 度；背風的牆不打；沒有平岸的圖也一樣', () => {
  const w = ashore(many[1], true), plain = ashore(many[1], false), none = { ...w, shore: null }; assert.equal(play(plain, [213, 130], [208, 4, 130]).mine.length, 0);
  for (const [surge, at, eye] of [[w, [213, 130], [208, 4, 130]], [w, [160, 101], [160, 4, 104]], [none, [213, 196], [208, 4, 196]]]) { const { mine, deep } = play(surge, at, eye); assert.equal(mine.length, 1); assert.equal(deep.length, 0); const [[, h]] = mine; assert.deepEqual([h.hit, h.amp, h.deep, h.at[0]], [w.hit, 10.4 * w.tall, 1, 215.5]); const slant = Math.abs(Math.atan2(h.n[1], h.n[0])) * 180 / Math.PI; assert.ok(slant > 5 && slant < ROAR.slant + 0.01, `斜 ${slant} 度`); }
});
test('夜光海：亮度，加上一點浪（晴天的夜裡海幾乎是平的，只亮得出淡淡一點）；天氣一格都不動', () => { const w = now([glow], phases.peak), { sea, ...rest } = w, { ...plain } = was(phases.peak); assert.deepEqual(rest, plain); assert.deepEqual([sea.glow, sea.swell, sea.surge], [1, GLOW_SWELL, null]); assert.ok(now([glow], phases.warn).sea.glow < 0.31); const early = now([glow], phases.announce + 2 * MIN).sea, late = now([glow], phases.clear).sea; assert.ok(early.swell / GLOW_SWELL > early.glow && late.swell > 0 && late.glow === 0, '浪比光早到、比光晚走'); assert.equal(now([glow, storm], phases.peak).sea.swell, now([storm], phases.peak).sea.swell, '颱風的浪不會被改小'); });
test('接上去：環境（天空、雨、玻璃、海都問它）跟著變、拿掉就原樣；試看進到一張圖才開始算，三分多鐘看完、夾一道瘋狗浪；會推人的只有颱風', () => {
  const plain = sky.environment('alberta', T0 + 60e3); watchEvents(trial('typhoon')); try {
    const first = sky.environment('alberta', T0), t = s => sky.environment('alberta', T0 + s * 1e3).weather; assert.equal(first.weather.wind, was(T0).wind); assert.ok(t(8).sea.swell > first.weather.sea.swell && first.weather.sea.swell > 0); assert.equal(t(60).wind, sky.WEATHER.storm.wind); assert.equal(t(60).sea.swell, 1); const { surge } = t(41).sea; assert.ok(surge.at > T0 + 40e3 && surge.at < T0 + 100e3); assert.equal(t(99).sea.surge.at, T0 + 100e3); assert.equal(t(210).kind, was(T0 + 210e3).kind); assert.ok(t(210).sea.swell > 0); assert.equal(t(217).sea, undefined);
    assert.deepEqual([10, 30, 199, 201].map(s => blowing('alberta', T0 + s * 1e3)), [false, true, true, false]); assert.equal(sky.environment('izlude', T0 + 300e3).weather.sea.ms, T0 + 300e3, '別張圖自己從頭算'); assert.equal(sky.environment('prontera', T0, null, true).weather.sea, undefined, '洞穴裡沒有'); watchEvents(trial('glow')); assert.equal(trial('glow')('alberta', T0)[0].kind, 'noctiluca'); assert.equal(blowing('alberta', T0 + 30e3), false);
  } finally { sky.setWeatherEvents(null); watchEvents(() => []); sky.setWeatherEvents(null); } assert.deepEqual(sky.environment('alberta', T0 + 60e3), plain);
});
