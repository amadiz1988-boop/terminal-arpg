// G8L-211 居民去看風景、搭船搭飛空艇（odin-sight-plan.mjs、odin-deck-life.mjs）：假的船班、假的台詞、假的甲板；岸上用公開的城鎮資料和走路格。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createSights } from '../ops/ro-stack/dashboard/odin-deck-life.mjs';
import { GAME_EPOCH } from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
import * as real from '../ops/ro-stack/dashboard/odin-sight-on.mjs';
import { lurch } from '../ops/ro-stack/dashboard/odin-sight-plan.mjs';
import { createTownLife } from '../ops/ro-stack/dashboard/odin-town-life.mjs';
import { createTown } from '../ops/ro-stack/dashboard/odin-town-plan.mjs';
import { createTravel } from '../ops/ro-stack/dashboard/odin-town-travel.mjs';
import { readCells } from './gen-town-life.mjs';

const json = f => JSON.parse(readFileSync(join(import.meta.dirname, '../public/ro/data/town-life', `${f}.json`), 'utf8')), data = json('sight'), travel = createTravel(json('travel'));
// 假船班：停 9 分、飛 5 分；雙數班次有亂流
const LOOP = { air: ['einbroch', 'yuno'], ship: ['alberta', 'izlude'] }, EVERY = 840000;
const flight = (kind, n, epoch) => { const L = LOOP[kind], openAt = epoch + n * EVERY; return { id: `${kind}-${n}`, kind, from: L[((n % 2) + 2) % 2], to: L[(((n + 1) % 2) + 2) % 2], openAt, departAt: openAt + 540000, arriveAt: openAt + EVERY }; };
const bump = f => (Number(f.id.split('-')[1]) % 2 ? null : { warn: 112, from: 115, to: 121, jolts: f.kind === 'air' ? [{ at: 115.4, dir: [0.5, 1] }, { at: 117.4, dir: [-0.5, 1] }, { at: 119.2, dir: [0.5, 1] }] : [] });
const ships = { epoch: GAME_EPOCH, flight, flightAt: (kind, ms, epoch) => flight(kind, Math.floor((ms - epoch) / EVERY), epoch), bump, NEAR: { air: 72, ship: 90 },
  voyage: (kind, ms, epoch) => { const f = ships.flightAt(kind, ms, epoch), s = (ms - f.departAt) / 1000; return { stage: s < 0 ? 'board' : s < 90 ? 'depart' : s < 228 ? 'cruise' : 'near' }; },
  BERTH: { air: { einbroch: { x: 90, y: 292 }, yuno: { x: 110, y: 263 } }, ship: { alberta: { x: 264, y: 85 } } }, GATES: { air: { einbroch: { gate: [88, 270, 97, 278], exit: [92, 278] }, yuno: { gate: [47, 203, 58, 209], exit: [52, 207] } }, ship: { alberta: { gate: [243, 76, 247, 84], exit: [243, 82] } } } };
// 假甲板：30 × 22 格，四邊是欄杆，中間一間艙房
const on = (x, y) => x >= 10 && x < 40 && y >= 10 && y < 32 && !(x >= 22 && x < 27 && y >= 18 && y < 22), FROM = [25, 14];
const cells = []; for (let x = 10; x < 40; x++) for (let y = 10; y < 32; y++) if (on(x, y)) cells.push({ x, y });
const rails = cells.flatMap(({ x, y }) => (x === 10 ? [{ x, y, d: 2, open: true }] : x === 39 ? [{ x, y, d: 6, open: true }] : y === 10 ? [{ x, y, d: 0, open: true }] : y === 31 ? [{ x, y, d: 4, open: true }] : []));
const moods = Object.fromEntries(data.riders.map((r, k) => [r.id, ['緊張', '暈', '新奇', '老手'][k % 4]])), say = Object.fromEntries(data.riders.map(r => [r.id, [{ n: 'a', on: '航行中', by: 'ask', if: '次=1', t: '假台詞一' }, { n: 'b', on: '航行中', by: 'ask', if: '次>=2', t: '假台詞二' }, { n: 'c', on: '登船', by: 'me', t: '假的自言自語' }]])), book = { moods, say, kinds: {} };
const make = (more = {}) => createSights({ data, book, ships, away: travel.away, decks: { deck: 'air' }, spots: () => ({ cells, rails, from: FROM }), ...more });
const N0 = Math.floor((Date.UTC(2026, 11, 30) - GAME_EPOCH) / EVERY / 2) * 2, flights = (kind, n, from = N0) => Array.from({ length: n }, (_, k) => flight(kind, from + k, GAME_EPOCH));
const crewed = make(), busyFlight = flights('air', 60).find(f => bump(f) && crewed.crew(f).length === 2); // 有亂流、有兩個人的一班
// 一座城（或甲板）從 a 到 b 每 step 毫秒走一遍；each(誰, 樣子, 時刻, 狀態)
function play(town, a, b, step, each) { for (let t = a; t < b; t += step) for (const lap of town.agents) { const g = town.now(lap, t), o = {}; if (g) town.where(g, t, o); each(lap.p, g && o.on ? o : null, t, g?.sight ? town.state(g, t) : null); } }

test('同一班次，兩支手機、不管幾點打開，每個人的位置都一樣', () => {
  const a = make().town('deck', null, on), b = make().town('deck', null, on), f = busyFlight, seen = [];
  play(a, f.openAt, f.arriveAt, 5000, (p, o, t) => { if (o) seen.push([p, t, o.x, o.y, o.d]); }); assert.ok(seen.length > 300);
  for (const [p, t, x, y, d] of seen.toReversed()) { const g = b.now(b.agents.find(l => l.p === p), t), o = {}; b.where(g, t, o); assert.deepEqual([o.x, o.y, o.d], [x, y, d]); }
});
test('★同一個人不會同時在兩艘船上，也不會剛下船又上下一班；都是整趟真的在外出的人', () => {
  const s = make(), all = [...flights('air', 200), ...flights('ship', 200)], rows = all.map(f => [f, s.crew(f)]); let some = 0;
  for (const [f, ids] of rows) { some += ids.length; for (const id of ids) { assert.ok(travel.away(id, f.openAt) && travel.away(id, f.arriveAt)); assert.equal(s.aboard(id, f.departAt), true); for (const [g, other] of rows) if (g !== f && g.openAt < f.arriveAt + 1000 && f.openAt < g.arriveAt + 1000) assert.ok(!other.includes(id), `${id} ${f.id} ${g.id}`); } }
  assert.ok(some > 300);
  assert.ok(flights('ship', 100).every(f => s.crew(f).length === (f.from === 'alberta' ? 1 : 0)), '有人看船的港口，每班都有一位旅行者上船');
});
test('★甲板上不傻站：兩分鐘內每個人至少換三種行動；同一刻很少兩個人做同一件；換地方至少走 6 格、不回剛站過的地方', () => {
  const s = make(), town = s.town('deck', null, on); let few = 0, all = 0, same = 0, both = 0;
  for (const f of flights('air', 40)) {
    const acts = new Map(); play(town, f.openAt + 90000, f.arriveAt - 72000, 2000, (p, o, t, st) => { if (st?.f.id === f.id) (acts.get(p) ?? acts.set(p, []).get(p)).push({ t, act: st.act, x: o.x, y: o.y }); });
    for (const L of acts.values()) for (let t = L[0].t; t < f.arriveAt - 192000; t += 10000) { all++; if (new Set(L.filter(v => v.t >= t && v.t < t + 120000 && v.act !== '走').map(v => v.act)).size < 3) few++; }
    for (const L of acts.values()) { const spots = L.filter(v => v.act !== '走' && v.act !== '扶').filter((v, k, M) => v.act !== M[k - 1]?.act); for (let k = 1; k < spots.length; k++) if (spots[k].t - spots[k - 1].t < 60000 && L.every(v => v.act !== '扶')) assert.ok(Math.hypot(spots[k].x - spots[k - 1].x, spots[k].y - spots[k - 1].y) >= 3.5, '走去又走回來'); }
    for (let t = f.openAt + 90000; t < f.departAt; t += 2000) { const now = [...acts.values()].flatMap(L => L.filter(v => v.t === t && v.act !== '走').map(v => v.act)); if (now.length > 1) { both++; if (new Set(now).size < now.length) same++; } }
  }
  assert.ok(all > 1000 && few / all < 0.05, `${few}/${all}`); assert.ok(same / both < 0.08, `${same}/${both}`);
});
test('★亂流：空地上的人滑半步、歪一下，趕去扶欄杆；抓著欄杆的人只晃一點；不瞬移，過了才站直', () => {
  const s = make(), town = s.town('deck', null, on), f = busyFlight, b = bump(f), at = x => f.departAt + x * 1000, tilt = new Map(), held = new Set(), was = new Map();
  play(town, at(b.from - 2), at(b.to + 6), 20, (p, o, t, st) => { if (!o || st?.f !== undefined && st.f.id !== f.id) return; const w = was.get(p); if (w) assert.ok(Math.hypot(w.x - o.x, w.y - o.y) < 0.14, `一格畫面跳了 ${Math.hypot(w.x - o.x, w.y - o.y)}`); was.set(p, { x: o.x, y: o.y }); tilt.set(p, Math.max(tilt.get(p) ?? 0, Math.abs(o.tilt))); assert.ok(on(Math.round(o.x), Math.round(o.y))); if (t > at(b.to) && t < at(b.to + 4)) { const x = Math.round(o.x), y = Math.round(o.y); if (x <= 11 || x >= 38 || y <= 11 || y >= 30) held.add(p); } });
  assert.equal(tilt.size, 2); for (const v of tilt.values()) assert.ok(v > 3 && v < 16); assert.equal(held.size, 2);
  play(town, at(b.to + 4), at(b.to + 20), 500, (p, o) => { if (o) assert.equal(o.tilt, 0); });
  const J = b.jolts, free = Math.max(...Array.from({ length: 90 }, (_, k) => Math.abs(lurch(J, 1, 115.4 + k / 50, true)?.x ?? 0))), grip = Math.max(...Array.from({ length: 90 }, (_, k) => Math.abs(lurch(J, 1, 115.4 + k / 50, false)?.x ?? 0))); assert.ok(free > 0.35 && grip < 0.1);
});
for (const [map, kind] of [['einbroch', 'air'], ['yuno', 'air'], ['alberta', 'ship']]) test(`★岸上 ${map}：每一班都有本地人來看；不憑空出現或消失、不跳格；停下來的地方站得住、不擋登船口；看完回到原本的行程`, () => {
  const base = createTown(json(map)), walk = readCells(map), s = make(), town = s.town(map, base, walk), [x0, y0, x1, y1] = ships.GATES[kind][map].gate; let locals = 0, n = 0;
  for (const f of flights(kind, 24).filter(v => v.from === map)) {
    n++; const was = new Map(), here = new Set();
    play(town, f.openAt - 300000, f.departAt + 300000, 250, (p, o, t, st) => {
      const w = was.get(p), mine = st !== null || w?.mine; if (mine && w) { if (w.o && o) assert.ok(Math.hypot(w.o.x - o.x, w.o.y - o.y) < 1.3, `${f.id} ${p} 跳格`); else if (w.o || o) assert.ok((w.o ?? o).a < 0.6, `${f.id} ${p} 憑空`); }
      if (st && o && st.act !== '走') { assert.ok(walk(Math.round(o.x), Math.round(o.y))); assert.ok(o.x < x0 - 1 || o.x > x1 + 1 || o.y < y0 - 1 || o.y > y1 + 1, `${f.id} 擋在登船口`); if (town.data.cast[p].local) here.add(p); }
      was.set(p, { o: o && { x: o.x, y: o.y, a: o.a }, mine: st !== null });
    });
    if (here.size) locals++; assert.ok(s.watching(map, f.id) >= 0);
  }
  assert.ok(locals >= n * 0.8, `${locals}/${n}`);
});
test('★沒輪到的人、別的城：和原本的劇本一模一樣', () => {
  const base = createTown(json('yuno')), plain = createTown(json('yuno')), s = make(), town = s.town('yuno', base, readCells('yuno')), f = flights('air', 4).find(v => v.from === 'yuno'); let free = 0;
  play(town, f.openAt - 60000, f.departAt, 5000, (p, o, t, st) => { if (st || p >= plain.data.cast.length) return; const a = plain.now(plain.agents.find(l => l.p === p), t), q = {}; if (a) plain.where(a, plain.time(t), q); assert.deepEqual(o && [o.x, o.y, o.d, o.a], a && q.on ? [q.x, q.y, q.d, q.a] : null); free++; }); assert.ok(free > 50); assert.equal(s.has('payon'), false);
});
test('主動開口：說現場的話、算進同一份每日次數；第二次遇到換句話；次數用完就不來', () => {
  const store = new Map(), told = []; let room = true; const s = make({ store: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) }, room: () => room, count: id => told.push(id) }), [f, g] = flights('air', 2), id = data.riders[0].id, on1 = { f, stage: '航行中' }, on2 = { f: g, stage: '航行中' };
  assert.equal(s.greets(id, on1), true); assert.deepEqual(s.hello(id, on1), { hi: '假台詞一', scene: true }); assert.equal(s.hello(id, on1).hi, '假台詞一'); assert.equal(s.hello(id, on2).hi, '假台詞二'); assert.deepEqual(told, [id, id, id]);
  assert.equal(s.greets(id, { f, stage: '亂流中' }), false); room = false; assert.equal(s.greets(id, on2), false);
  assert.deepEqual(s.doing(id, { ...on2, act: '抓', deck: true }), { at: 'airship-deck', leg: 'cruise', state: 'hold-rail', nth: 2 }); for (const v of Object.values(s.doing(id, { ...on1, act: '沒見過' })).slice(0, 3)) assert.match(v, /^[a-z][a-z0-9_-]{0,39}$/);
  const sea = make({ book: { moods, kinds: {}, say: { [id]: [{ on: '航行中', by: 'ask', if: '時段=黃昏', t: '傍晚' }, { on: '航行中', by: 'ask', if: '時段=其他', t: '白天' }] } } }); assert.equal(sea.hello(id, { ...on1, dusk: true }).hi, '傍晚'); assert.equal(sea.hello(id, on1).hi, '白天');
  assert.equal(s.may('deck', f.departAt + 30000), false); assert.equal(s.may('deck', f.departAt + 100000), true); assert.equal(make({ book: null }).greets(id, on1), false); // 抓不到台詞：只有動作
});
test('接上舞台：甲板上真的有人、會冒表情、亂流時身體歪；沒裝就沒有人', () => {
  const f = busyFlight; let server = f.openAt + 60000, clock = 0; const ents = new Map(), emos = [];
  const life = createTownLife({ map: 'g8l_hub', clock: () => server, hero: () => ({ position: [25, 20, 0] }), view: () => ({ direction: 0, modelView: [1, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, -25.5, -21, 0, 1], projection: [1 / 16, 0, 0, 0, 0, 1 / 16, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }), get: id => ents.get(id) ?? null, drop: id => ents.delete(id), evict() {}, restore() {}, height: () => 0, walkable: on, path: c => `${c}`, loaded: () => true, decode: (c, done) => done(), load: () => new Promise(() => {}), now: () => clock,
    emit: e => { if (e.e === 'emo') emos.push(e); else ents.set(e.id, { GID: e.id, position: [e.x, e.y, 0], direction: 0, action: 0, animation: { tick: 0 }, walk: { dist: 0 }, effectColor: [1, 1, 1, 1], files: { body: {} }, setAction(o) { this.action = o.action; } }); } });
  const run = (sec, each) => { for (let k = 0; k < sec * 20; k++) { clock += 50; server += 50; life.frame(); each?.(); } };
  life.enter('deck'); run(5); assert.equal(ents.size, 0); assert.equal(life.deck(), false); // 還沒裝
  life.sights(make()); assert.equal(life.deck(), true); run(120); assert.equal(life.diagnostics().broken, false); assert.ok(ents.size >= 2 && ents.size <= 6); assert.ok(emos.length > 0);
  server = f.departAt + 110000; let tilt = 0; run(14, () => { for (const e of ents.values()) tilt = Math.max(tilt, Math.abs(e.g8lLean ?? 0)); }); assert.ok(tilt > 5);
  life.clear(); assert.equal(ents.size, 0); assert.equal(life.diagnostics().broken, false);
});
test('登入時就站在港口：看風景的人晚載好也當場接上，本地人不會變兩個、已換手的不還回去', async () => {
  const f = flights('air', 40).find(v => v.from === 'yuno'), port = data.maps.yuno, back = []; let server = f.openAt - 20000, clock = 0; const ents = new Map(), walk = readCells('yuno'), home = json('yuno').cast.find(c => c.local);
  const life = createTownLife({ map: 'yuno', clock: () => server, hero: () => ({ position: [...port.center, 0] }), view: () => ({ direction: 0, modelView: [1, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, -port.center[0] - 0.5, -port.center[1] - 1, 0, 1], projection: [1 / 24, 0, 0, 0, 0, 1 / 24, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }), get: id => ents.get(id) ?? null, drop: id => ents.delete(id), evict() {}, restore: e => back.push(e), height: () => 0, walkable: walk, path: c => `${c}`, loaded: () => true, decode: (c, done) => done(), load: async name => json(name), now: () => clock,
    emit: e => { if (e.e !== 'emo') ents.set(e.id, { GID: e.id, cls: e.cls, position: [e.x, e.y, 0], direction: 0, action: 0, animation: { tick: 0 }, walk: { dist: 0 }, effectColor: [1, 1, 1, 1], files: { body: {} }, setAction(o) { this.action = o.action; } }); } });
  const run = sec => { for (let k = 0; k < sec * 20; k++) { clock += 50; server += 50; life.frame(); } }, near = () => [...ents.values()].filter(e => Math.hypot(e.position[0] - port.center[0], e.position[1] - port.center[1]) < 14).length;
  life.enter('yuno'); await new Promise(r => setTimeout(r, 0)); life.take({ e: 'in', kd: 'npc', id: 7, cls: home.id, x: home.at[0], y: home.at[1] }); run(5); const own = life.diagnostics().own; assert.ok(own > 0);
  life.sights(make()); assert.ok(life.diagnostics().own >= own); assert.equal(back.length, 0); let most = 0; for (let k = 0; k < 10; k++) { run(10); most = Math.max(most, near()); assert.equal(new Set([...ents.values()].map(e => e.GID)).size, ents.size); } assert.ok(most >= 2, `${most}`); assert.equal(life.diagnostics().broken, false);
});
test('長路資料是照現在的城鎮劇本產的', () => { execFileSync(process.execPath, [join(import.meta.dirname, 'gen-sight-routes.mjs'), '--check'], { stdio: 'pipe' }); });
test('自言自語：同一時間最多一個人出聲，只挑那時候有話說的人；亂流那幾秒一定有人叫出來', () => {
  const lines = ['登船', '剛起飛', '亂流中'].map((on, k) => ({ n: `m${k}`, on, by: 'me', t: on })), s = make({ book: { moods, kinds: {}, say: Object.fromEntries(data.riders.map(r => [r.id, lines])) } }), town = s.town('deck', null, on), f = busyFlight, said = new Map();
  play(town, f.openAt, f.arriveAt, 500, (p, o, t, st) => { const c = o?.cue; if (c?.stage && st?.f.id === f.id) said.set(`${p}:${c.t}`, [c.t, s.murmur(data.riders[p].id, f, c)?.text]); });
  const L = [...said.values()].sort((a, b) => a[0] - b[0]); assert.ok(L.length >= 3 && L.length <= 12 && L.every(v => v[1])); for (let k = 1; k < L.length; k++) assert.ok(L[k][0] - L[k - 1][0] > 2000); assert.ok(L.filter(v => v[1] === '亂流中').length >= 1);
});
test('岸上的自言自語：只有有話說的本地人出聲（照「城:編號:位子」查），不會白白抽到沒台詞的乘客', () => {
  const base = createTown(json('alberta')), key = c => `alberta:${c.id}:${c.at}`, say2 = Object.fromEntries(base.data.cast.filter(c => c.local).map(c => [key(c), [{ n: 'x', on: '船到了', by: 'me', t: '假的一句' }]])), s = make({ book: { moods, kinds: {}, say: say2 } }), town = s.town('alberta', base, readCells('alberta'));
  let berths = 0, spoke = 0; for (const f of flights('ship', 12).filter(v => v.from === 'alberta')) { const cues = new Map(), here = new Set(); play(town, f.openAt - 70000, f.departAt, 1000, (p, o, t, st) => { const c = town.data.cast[p]; if (st?.stage === '船到了') here.add(p); if (o?.cue?.stage) cues.set(`${p}:${o.cue.t}`, s.murmur(c.local ? key(c) : c.id, st.f, o.cue)?.text); });
    if (here.size) { berths++; if (cues.size) spoke++; } assert.ok([...cues.values()].every(Boolean), '抽到的人都真的有話'); }
  assert.ok(berths >= 4 && spoke >= berths - 1, `${spoke}/${berths} 班有人出聲`);
});
test('★接上真的船班：總開關關著什麼都不載；開著時甲板上有人、岸上的人跟著船轉身；海船也有人搭、有人等', async () => {
  let asked = 0; assert.equal(await real.mountShipSights({ on: () => true, open: false, mount: () => { asked++; } }), null); assert.equal(asked, 0);
  let on = true, got = null; const s = await real.mountShipSights({ on: () => on, open: true, attach: v => { got = v; }, away: travel.away, charId: () => 1, store: null, get: async url => (url.endsWith('sight.json') ? data : book) }); assert.equal(got, s);
  const deck = Object.keys(real.decks)[0], cells = readCells(deck), town = s.town(deck, null, cells); assert.deepEqual([s.has(deck), s.has('einbroch'), s.has('yuno'), s.has('alberta')], [true, true, true, true]);
  const first = Number(real.ships.flightAt('air', Date.UTC(2026, 11, 31), GAME_EPOCH).id.split('-')[1]), L = Array.from({ length: 24 }, (_, k) => real.ships.flight('air', first + k, GAME_EPOCH)); let seen = 0, moved = 0;
  for (const f of L) { const who = new Map(); play(town, f.openAt, f.arriveAt, 5000, (p, o, t, st) => { if (!o || st?.f.id !== f.id) return; assert.ok(cells(Math.round(o.x), Math.round(o.y)), '站在甲板上'); (who.get(p) ?? who.set(p, new Set()).get(p)).add(st.act); }); if (who.size) seen++; if ([...who.values()].every(v => v.size >= 3)) moved++; }
  assert.ok(seen >= 16, `${seen}/24 班有人搭`); assert.equal(moved, 24, '每個人都換過三種行動');
  const f = L.find(v => v.from === 'einbroch'), at = real.face('einbroch', f.departAt - 60000), b = real.ships.BERTH.air.einbroch; assert.ok(Math.hypot(at[0] - b.x, at[1] - b.y) < 3); assert.equal(real.face('yuno', f.departAt - 60000), null); assert.ok(real.quiet(f).length > 0 && real.quiet(f).every(([a, z]) => z > a));
  const sea = Object.keys(real.decks)[1], planks = readCells(sea), cabin = s.town(sea, null, planks), one = Number(real.ships.flightAt('ship', Date.UTC(2026, 11, 31), GAME_EPOCH).id.split('-')[1]); let sailed = 0;
  for (const v of Array.from({ length: 12 }, (_, k) => real.ships.flight('ship', one + k, GAME_EPOCH))) { let any = false; play(cabin, v.openAt, v.arriveAt, 5000, (p, o, t, st) => { if (!o || st?.f.id !== v.id) return; any = true; assert.ok(planks(Math.round(o.x), Math.round(o.y)), '站在海船甲板上'); }); if (any) sailed++; }
  assert.equal(sailed, 6, `從艾爾貝塔開的 6 班都有人搭（依斯魯得碼頭沒有排等船的人）`);
  assert.ok(L.some(v => s.crew(v).length)); on = false; assert.equal(s.has(deck), false);
});
void test('航班沒開時沒有人搭；頁面開著時才開航，同一班馬上有人（沒開的結果不記住）', () => {
  let on = false; const s = make({ runs: () => (on ? ['air', 'ship'] : []) }), [f] = flights('air', 1); assert.deepEqual(s.crew(f), []); on = true; assert.ok(s.crew(f).length >= 2); on = false; assert.deepEqual(s.crew(f), []);
});
void test('人在甲板上時航班關了：5 秒後對時間表，場上的乘客就離開', () => {
  let on2 = true; const s = make({ runs: () => (on2 ? ['air', 'ship'] : []) }), town = s.town('deck', null, on), f = busyFlight, here = t => town.agents.filter(a => { const g = town.now(a, t), o = {}; if (!g) return false; town.where(g, t, o); return o.on; }).length;
  assert.ok(here(f.departAt + 60000) >= 2); on2 = false; assert.equal(here(f.departAt + 66000), 0);
});
