// G8L-211 全服排程的颱風與夜光海真的接到海面：同一件事件每次都是同一個物件（一場的每一道浪只算一次）、長浪前後不跳、剛飛到觀賞點的人不會被沖倒、推人的時刻就是畫面上那一道
import assert from 'node:assert/strict'; import test from 'node:test';
import './lib/weather-all-on.mjs';
const D = '../ops/ro-stack/dashboard/', { cycleAt, cycleEvents, eventsAt } = await import(D + 'odin-weather-events.mjs'), { aimOf, eventOn, seaEvents, tuned } = await import(D + 'odin-weather-stage.mjs'), { EYE, SURGE, inland, lag, lead, shoreOf, surgeForces, surges, watchEvents, withEvents } = await import(D + 'odin-sea-event.mjs'), { natureOf } = await import(D + 'odin-nature-force.mjs'), { environment, weatherAt } = await import(D + 'odin-gfx-sky.mjs'), { KINDS } = await import(D + 'odin-weather-spots.mjs');
const MIN = 60e3, FROM = Date.UTC(2026, 11, 29), all = []; for (let c = cycleAt(FROM); c < cycleAt(FROM) + 400; c++) all.push(...cycleEvents(c)); const storms = all.filter(e => e.kind === 'typhoon'), glows = all.filter(e => e.kind === 'noctiluca');

test('排得到颱風和夜光海，都在有海的艾爾貝塔；颱風一定有瘋狗浪、夜光海一定在夜裡', () => {
  assert.ok(storms.length > 20 && glows.length > 20, `${storms.length} 場颱風、${glows.length} 場夜光`); assert.ok([...storms, ...glows].every(e => e.map === 'alberta')); assert.ok(!KINDS.typhoon.unseen && !KINDS.noctiluca.unseen);
  for (const e of storms) { assert.ok(shoreOf(e)); const list = surges(e); assert.equal(list.filter(w => w.rogue && w.at === e.rogueAt).length, 1); assert.ok(list.length >= 12 && list.length <= 60, `${list.length} 道`); }
  for (const e of glows) for (const t of [e.phases.peak, e.phases.fade]) assert.ok(environment('alberta', t).tod.night > 0.9, '夜光海的高峰是晚上');
});
test('交給海面的是排好的原物件，每次同一個；別張圖、別種天氣不給；前後多看一刻鐘，長浪才不會突然出現、突然不見', () => {
  for (const e of [...storms.slice(0, 12), ...glows.slice(0, 6)]) { const p = e.phases; assert.equal(seaEvents('alberta', p.peak).find(x => x.id === e.id), seaEvents('alberta', p.peak + 1).find(x => x.id === e.id)); assert.deepEqual(seaEvents('prontera', p.peak), []); assert.ok(eventsAt(p.peak, 0).current.some(x => x.id === e.id)); }
  for (const e of storms.slice(0, 12)) { const p = e.phases; let last = null; for (let t = p.announce - lead(p) - MIN; t < p.clear + lag(p) + MIN; t += 1e3) { const v = withEvents(seaEvents('alberta', t), 'alberta', t, weatherAt('alberta', t), u => weatherAt('alberta', u)).sea?.swell ?? 0; if (last !== null) assert.ok(Math.abs(v - last) < 0.02, `${e.id} 長浪一秒跳了 ${(v - last).toFixed(3)}`); last = v; } assert.equal(last, 0); }
});
test('飛過去看的觀賞點：離岸比沖得到的地方遠，剛到不會被推；鏡頭朝著海', () => {
  for (const e of storms) { const s = shoreOf(e), [d, side] = inland(s, e.view.x + 0.5, e.view.y + 0.5); assert.ok(d > SURGE.rogue.reach[1] && d < 20 && Math.abs(side) < s.half, `${e.view.x},${e.view.y} 離岸 ${d}`); const [near] = inland(s, e.x + 0.5, e.y + 0.5); assert.ok(near > 0 && near < Math.min(...surges(e).map(w => w.mid)), '事件中心就在浪打得到的地方');
    assert.ok(surgeForces(e).every(f => !(e.view.x >= f.box[0] && e.view.x <= f.box[2] && e.view.y >= f.box[1] && e.view.y <= f.box[3]))); const a = aimOf(e, e.phases.peak, {}); assert.ok(Math.abs(a.yaw + 90) < 15 && a.pitch > 180 && a.pitch < 200, `鏡頭 ${a.yaw} ${a.pitch}`); }
});
test('颱風眼：每場颱風一次、60～90 秒，在瘋狗浪退掉之後，過完高峰還剩一分鐘以上；眼裡雨停、浪照打', () => {
  for (const e of storms) { const { eye, rogueAt, phases: p } = e; assert.ok(eye.until - eye.from >= 60e3 && eye.until - eye.from <= 90e3); assert.ok(eye.from - EYE.before * 1e3 - rogueAt > 20e3, `${e.id} 瘋狗浪還沒退`); assert.ok(p.fade - eye.until - EYE.after * 1e3 > 50e3); const w = withEvents([e], 'alberta', eye.from + 5e3, weatherAt('alberta', eye.from + 5e3), u => weatherAt('alberta', u)); assert.deepEqual([w.eye, w.rain], [1, 0]); assert.ok(w.sea.swell > 0.6); }
  assert.ok(storms.some(e => surges(e).some(w => w.at > e.eye.from && w.at < e.eye.until)), '眼裡也有浪打上岸'); assert.ok(glows.every(e => e.eye === null));
});
test('推人的表＝畫面上那幾道浪；天氣與浪只疊一次（氣象舞台不再把颱風的天氣疊第二次）', () => {
  const e = storms[0]; assert.deepEqual(natureOf(e).force, surgeForces(e)); assert.equal(natureOf(e).most, undefined); assert.equal(natureOf(glows[0]), null); assert.equal(eventOn('alberta', e.phases.peak)?.id, e.id);
  const env = environment('alberta', e.phases.peak); assert.equal(tuned(env, eventOn('alberta', e.phases.peak), e.phases.peak), env);
  watchEvents(seaEvents); try { const w = environment('alberta', e.phases.peak + MIN).weather; assert.equal(w.kind, 'storm'); assert.ok(w.sea.swell > 0.6 && w.sea.surge); } finally { watchEvents(() => []); } assert.equal(environment('alberta', e.phases.peak + MIN).weather.sea, undefined);
});
