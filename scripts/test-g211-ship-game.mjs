// 飛空艇寫進遊戲（畫面以外的部分）：誰在什麼時候說哪一句、句句有錄音、亂流的先沉／踉蹌／雲速、空服員走路、素材記錄對得上
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { GAME_EPOCH } from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
import { flight } from '../ops/ro-stack/dashboard/odin-ship-motion.mjs';
import { SWELL, bump, rush, setBumps, stagger, swell, sway } from '../ops/ro-stack/dashboard/odin-ship-sway.mjs';
import { CREW, cueNow, cuesOf, crewOf } from '../ops/ro-stack/dashboard/odin-ship-voyage.mjs';
import { createCrew } from '../ops/ro-stack/dashboard/odin-ship-crew.mjs';
import { VOICES, shoreFlight } from '../ops/ro-stack/dashboard/odin-ship-desk.mjs';
import { PACK, mul, rot } from '../ops/ro-stack/dashboard/odin-ship-draw.mjs';
import { bareShips } from '../ops/ro-stack/dashboard/odin-ship-bare.mjs';
import { LAST, shutAt } from '../ops/ro-stack/dashboard/odin-ship-lines.mjs';
import { STEPS, flightView } from '../ops/ro-stack/dashboard/odin-weather-flights.mjs';
import { gangway } from '../ops/ro-stack/dashboard/odin-ship-stage.mjs';
setBumps(true); // 顛簸、湧浪擱置中：算式照測

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'), list = p => JSON.parse(read(`docs/project-control/${p}-private-assets.json`)), trips = (fn, count = 240) => { for (let n = 0; n < count; n++) for (const storm of [false, true]) for (const legs of [0, 1]) fn(flight('air', n, GAME_EPOCH), { storm, legs }); };

test('每一句都錄好了；兩段話至少隔 40 秒（亂流提醒和「沒事了」是一組）；第一趟才有歡迎詞，坐過一段才有到站與送客', () => {
  const voices = new Set([...list('ship-voice-v1').files, ...list('weather-live-v1').files /* 機長那 21 句和氣象包同一份，索引指過去 */].map(f => f.path.match(/^(.+)-\d+\.[0-9a-f]{16}\.ogg$/)?.[1]).filter(Boolean)), said = new Set();
  trips((f, o) => {
    const L = cuesOf(f, o); for (const c of L) { assert.ok(voices.has(c.id), c.id); said.add(c.id); }
    L.forEach((c, i) => { const p = L[i - 1]; if (p && !(p.urgent && c.urgent)) assert.ok(c.at - p.at >= (p.urgent ? 40 : 48), `${f.id} ${p.id} → ${c.id} 只隔 ${c.at - p.at}`); });
    assert.equal(L.some(c => c.id.includes('-cap-hi-')), o.legs === 0); assert.equal(L.some(c => c.id.includes('-cap-arr-')), o.legs > 0); assert.ok(L.every(c => c.at < 285)); assert.equal(L.filter(c => c.urgent).length, bump(f, o) ? 2 : 0);
    if (!['einbroch', 'yuno'].includes(f.from)) assert.ok(!L.some(c => /-(u|o|l)-/.test(c.id))); // 沒有大地圖的航段不說「左邊看得到什麼」
  });
  assert.equal(new Set(Array.from({ length: 12 }, (_, n) => crewOf(flight('air', n, GAME_EPOCH)))).size, CREW.length); assert.ok(said.size > 60);
});
test('準時才說：晚了不補；導覽前 12 秒內互動先等', () => { const f = flight('air', 4, GAME_EPOCH), at = s => cueNow(f, f.departAt + s * 1000, { legs: 0, storm: false }); assert.match(at(12.5).cue.id, /cap-hi/); assert.equal(at(25).cue, null); assert.equal(at(5).quiet, true); assert.equal(at(-200).quiet, false); });
test('亂流：每一下之前先沉、站的人會站回原位、雲不會跳、關掉就全停', () => {
  let seen = 0; trips((f, { storm }) => {
    const b = bump(f, { storm }); if (!b) return; seen++; const ms = s => f.departAt + s * 1000; let p = null, far = 0;
    for (let s = b.from - 2; s < 285; s += 1 / 30) { const r = rush(f, ms(s), { storm }), g = stagger(f, ms(s), { storm })?.step ?? 0; assert.ok(Math.abs(g) <= 0.5 + 1e-9); if (p) assert.ok(Math.abs(r - p[0]) < 0.08 && Math.abs(g - p[1]) < 0.25, `${f.id} ${s}`); p = [r, g]; far = Math.max(far, r); assert.ok(sway(f, ms(s), { storm }).heave >= -0.3); }
    assert.ok(far > 5 && Math.abs(rush(f, ms(284.99), { storm })) < 0.01); for (const j of b.jolts) { const step = k => Math.abs(stagger(f, ms(j.at + 0.12), { storm, k })?.step ?? 0); assert.ok(step(1) > 0.49 && Math.abs(step(0.5) - 0.25) < 0.01 && step(0) === 0); }
    assert.equal(rush(f, ms(b.to), { storm, k: 0 }), 0); assert.equal(stagger(f, ms(b.to + 1), { storm }), null);
  }, 24); assert.ok(seen > 20);
});
test('海船的長浪：俯仰最多 3 度、左右最多 1.5 度，平常 0.6 度；船頭和右舷先抬；關掉搖晃船仍跟著水面上去；飛空艇沒有', () => {
  let seen = 0; const up = Math.sign(mul(rot(0, 0, 1), [0, 1, 0])[2]); // 左舷在 +y：roll 是正的時候左舷往哪邊
  for (let n = 0; n < 60; n++) { const f = flight('ship', n, GAME_EPOCH), b = bump(f), ms = s => f.departAt + s * 1000; assert.equal(swell(flight('air', n, GAME_EPOCH), ms(150)), null); let pitch = 0, roll = 0, flat = 0, lift = 0, was = null;
    for (let s = 0; s < 285; s += 1 / 10) { const q = sway(f, ms(s)), w = swell(f, ms(s)); assert.ok(b || !w); if (b && s > b.from && s < b.to) { pitch = Math.max(pitch, Math.abs(q.pitch)); roll = Math.max(roll, Math.abs(q.roll)); if (s < b.from + 4 && s > b.from + 2) { assert.ok(q.pitch > 0.5); assert.ok(q.roll * up < 0); } } else if (s > 3 && s < 282) flat = Math.max(flat, Math.abs(q.roll), Math.abs(q.pitch)); lift = Math.max(lift, w?.lift ?? 0); if (was) assert.ok(Math.abs(q.pitch - was[0]) < 0.4 && Math.abs((w?.lift ?? 0) - was[1]) < 0.7); was = [q.pitch, w?.lift ?? 0]; }
    assert.ok(flat <= 0.6, `${flat}`); if (!b) continue; seen++; const top = (b.from + b.to) / 2; assert.ok(pitch > 2.7 && pitch <= SWELL.pitch + 1e-6 && roll > 1.3 && roll <= SWELL.roll + 1e-6, `${pitch} ${roll}`); assert.ok(lift > 0.9 * SWELL.high && lift < SWELL.high);
    assert.equal(sway(f, ms(b.from + 3), { k: 0 }).pitch, 0); assert.ok(Math.abs(sway(f, ms(b.from + 3), { k: 0.5 }).pitch * 2 - sway(f, ms(b.from + 3)).pitch) < 1e-9); assert.ok(b.warn > 90 && b.to < 285 - 90 && swell(f, ms(top)).ahead ** 2 < 1e-6);
  } assert.ok(seen > 10);
});
test('空服員：走到乘客旁邊才叫一次；沒有這位的圖就不出現；被清掉會原地站回來', () => {
  let t = 0, made = 0, there = 0, live = null; const cells = Array.from({ length: 900 }, (_, i) => ({ x: i % 30, y: Math.floor(i / 30) })), ACTION = { IDLE: 0, WALK: 1 };
  const crew = createCrew({ make: who => (who === 'grape' ? (made++, live = { ACTION, action: 0, walk: {}, position: [0, 0, 0], setAction(a) { this.action = a.action; } }) : null), drop: () => { live = null; }, alive: e => e === live, me: () => [4, 4], walkable: (x, y) => x >= 0 && y >= 0 && x < 30 && y < 30, high: () => 0, spots: () => ({ cells, rails: [{ x: 0, y: 9 }] }), now: () => t, random: () => 0 });
  crew.set('kobayashi'); crew.frame(); assert.equal(live, null); crew.set('grape'); crew.frame(); const from = crew.at(); crew.visit(() => { there++; }); let prev = from, walked = false;
  for (; t < 25e3; t += 33) { crew.frame(); const at = crew.at(); assert.ok(Math.hypot(at[0] - prev[0], at[1] - prev[1]) < 0.3); prev = at; walked ||= live.action === 1; }
  assert.equal(there, 1); assert.ok(walked && live.action === 0 && Math.max(Math.abs(prev[0] - 4), Math.abs(prev[1] - 4)) <= 2.5); live = null; crew.frame(); assert.equal(made, 2); assert.deepEqual(crew.at(), prev);
});
test('空服員招呼時站在乘客旁邊，不和人疊在同一直線上；一開始就在那條線上也會走開；四面都擋著還是會招呼', () => {
  for (const [blocked, start] of [[false, [4, 6]], [false, [4, 2]], [true, [4, 6]]]) {
    let t = 0, there = 0, live = null; const ACTION = { IDLE: 0, WALK: 1 }, line = x => blocked || Math.abs(x - 4) < 1.2;
    const crew = createCrew({ from: () => start, make: () => (live = { ACTION, action: 0, walk: {}, position: [0, 0, 0], setAction(a) { this.action = a.action; } }), drop() {}, alive: e => e === live, me: () => [4, 4], walkable: (x, y) => x >= 0 && y >= 0 && x < 9 && y < 9, high: () => 0, hides: x => line(x), spots: () => ({ cells: [{ x: start[0], y: start[1] }], rails: [] }), now: () => t, random: () => 0 });
    crew.set('grape'); crew.frame(); crew.visit(() => { there++; }); for (; t < 20e3; t += 33) crew.frame();
    assert.equal(there, 1); const [x, y] = crew.at(); assert.ok(Math.max(Math.abs(x - 4), Math.abs(y - 4)) <= 2.5); if (!blocked) assert.ok(Math.abs(x - 4) >= 1.2, `${x}`);
  }
});
test('岸上看哪一班：快到的、剛到的（留 3 秒）、下一班；離登船口遠就不出', () => {
  const f = flight('air', 0, GAME_EPOCH), here = { map: f.from, x: 92, y: 278 }, at = ms => shoreFlight(here, ms); assert.equal(at(f.openAt - 60e3).come, true); assert.equal(at(f.openAt + 2e3).f.id, 'air--1'); assert.equal(at(f.openAt + 4e3).f.id, f.id); assert.equal(at(f.departAt + 1e3).f.id, 'air-4'); assert.equal(shoreFlight({ ...here, x: 200 }, f.openAt), null); assert.equal(shoreFlight({ ...here, map: 'prontera' }, f.openAt), null);
});
test('素材：檔名和記錄一致、不進公開 Git；開關關著時甲板地圖照原樣', async () => {
  for (const [name, url] of [['ship-v1', PACK], ['ship-voice-v1', VOICES]]) { const l = list(name); assert.equal(url, `/${l.relativeRoot}/${l.pack}`); assert.ok(read('.gitignore').split('\n').includes(`/public/${l.relativeRoot}/`)); assert.ok(l.files.some(f => f.path === l.pack)); }
  for (const n of ['ein', 'yuno', 'lhz', 'izl']) for (const k of ['city', 'top', 'wall']) assert.ok(list('ship-v1').files.some(f => f.path.startsWith(`${n}-${k}.`)), `四站都要有城：${n}-${k}`); for (const n of ['ein-yuno', 'lhz', 'izl']) assert.ok(list('ship-v1').files.some(f => f.path.startsWith(`land-${n}.`)), `四站都要有大地：${n}`);
  const { BUMPS_ON, shipsSetting } = await import('../ops/ro-stack/dashboard/odin-ship-on.mjs'); assert.equal(BUMPS_ON, false); assert.deepEqual([true, 'try', false, undefined, 1, 'yes'].map(shipsSetting), [{ ships: true }, { ships: 'try' }, {}, {}, {}, {}]);
  // 地面兩格：一格在甲板範圍裡、一格在外面；船：泊位旁的拿掉，遠處同款的留著
  const quad = x => [0, 1, 2, 3, 4, 5].flatMap(i => [x + (i > 2 ? 2 : 0), 0, 50 + (i > 2 ? 2 : 0), ...Array(9).fill(0)]), run = (on, map, list) => { class L { loadGroundTextures(world, ground) { return [world.models.length, ground.mesh.length / 72, ground.index.length]; } } bareShips(L, on); return new L().loadGroundTextures({ files: { gnd: `data\\${map}.gnd` }, models: list.map(([filename, x, y]) => ({ filename, position: [x - 100, 0, y - 100] })) }, { width: 100, height: 100, mesh: new Float32Array([...quad(230), ...quad(80)]), index: Uint32Array.from({ length: 12 }, (_, i) => i) }); };
  const deck = [['\xba\xf1\xb0\xf8\xc1\xa4\xba\xbb\xc3\xbc.rsm', 230, 50], ['\xc3\xb6\xc6\xc702.rsm', 230, 50], ['stairs.rsm', 230, 50], ['cabin.rsm', 80, 50]], port = [['a\\\xba\xf1\xb0\xf8\xc1\xa4.rsm', 92, 288], ['a\\\xba\xf1\xb0\xf8\xc1\xa4.rsm', 200, 288], ['a\\house.rsm', 92, 288]];
  const sail = [['¾Ëº£¸£Å¸\\\xb9\xfc\xbc\xb1.rsm', 212, 224], ['x\\\xb9\xfc.rsm', 212, 224]]; assert.deepEqual(run(true, 'izlude', sail), [1, 2, 12], '北碼頭原本那艘不載'); assert.deepEqual(run(false, 'izlude', sail), [2, 2, 12]); assert.deepEqual(run(true, 'alberta', sail), [2, 2, 12]); assert.deepEqual(run(true, 'guild_vs3', deck), [0, 1, 6]);
  assert.deepEqual(run(false, 'airplane2', deck), [4, 2, 12]); assert.deepEqual(run(true, 'airplane2', deck), [1, 1, 6]); assert.deepEqual(run(true, 'einbroch', port), [2, 2, 12]); assert.deepEqual(run(true, 'prontera', port), [3, 2, 12]);
});

test('停止登船只有一個時刻：廣播的「最後登艇」剛好在那一刻結束、之後不再叫人飛過來；登船板那之後才收', () => {
  for (const [kind, n] of [['air', 40], ['ship', 41]]) {
    const f = flight(kind, n, GAME_EPOCH), shut = shutAt(f); assert.equal(f.openAt + STEPS.last[1] * 1e3, shut); assert.equal(f.openAt + STEPS.open[1] * 1e3, shut - LAST * 1e3);
    assert.ok(flightView(`${f.id}:last`, f.from, shut - 1)); assert.equal(flightView(`${f.id}:last`, f.from, shut), null); assert.equal(flightView(`${f.id}:open`, f.from, shut), null);
    assert.equal(gangway(f, shut - 1).gang, 0); assert.ok(gangway(f, f.departAt).gang === 1 && gangway(f, f.departAt).rail === 1, '起飛前收好');
  }
});
test('船的疊圖不佔海面長住的格子（依斯魯得空港看得到海）', async () => {
  const unit = Number(/stack: (\d+)/.exec(read('ops/ro-stack/dashboard/odin-ship-draw.mjs'))[1]), { CAUSTIC } = await import('../ops/ro-stack/dashboard/odin-water-pack.mjs'); assert.ok(![7, 8, 9, CAUSTIC.unit, 16, 17].includes(unit) && unit < 18, `第 ${unit} 格`);
});
