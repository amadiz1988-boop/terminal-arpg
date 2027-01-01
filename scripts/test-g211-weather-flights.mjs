// 登船廣播：誰在什麼時候看到、聽到哪一則（純函式，不開瀏覽器）
import assert from 'node:assert/strict'; import test from 'node:test'; import { readFileSync } from 'node:fs';
import { GAME_EPOCH } from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
import { flight } from '../ops/ro-stack/dashboard/odin-ship-motion.mjs';
import { BOARD_CLOSE, shutAt } from '../ops/ro-stack/dashboard/odin-ship-lines.mjs';
import { FLIGHT_LINES } from '../ops/ro-stack/dashboard/odin-flight-lines.mjs';
const FILE = 'odin-weather-flights.mjs', DIR = new URL('../ops/ro-stack/dashboard/', import.meta.url), load = async (from, to) => { let s = readFileSync(new URL(FILE, DIR), 'utf8'); if (from) { assert.equal(s.split(from).length, 2, `變異點：${from}`); s = s.replace(from, to); } return import(`data:text/javascript,${encodeURIComponent(s.replaceAll("from './", `from '${DIR}`))}`); };
const S = 1e3, F = await load(), at8 = kind => Array.from({ length: 200 }, (_, i) => flight(kind, 40000 + i, GAME_EPOCH)).find(f => new Date(f.openAt).getHours() === 8), air = at8('air'), ship = at8('ship') /* 早上八點：三小時不跨日，跨日本來就會多播一句 */, key = map => Object.values(F.PORTS).flatMap(p => Object.entries(p)).find(([m]) => m === map)[1].key;
function walk(M, map, { from = air.openAt - 600 * S, until = from + 3 * 3600 * S, xy = [0, 0], busy = () => false, store = { getItem: () => JSON.stringify({ day: new Date(from).toDateString() }), setItem() {} } } = {}) { // 真的照播報條那樣走：醒來 → 播沒播過的 → 睡到下一則
  const place = { map, x: xy[0], y: xy[1] }, source = M.withFlights({ place: () => place, store, busy }), done = new Set(), out = [];
  for (let t = from; t < until;) { const n = source.now(t).find(x => x.flight && !done.has(x.id)); if (n) { done.add(n.id); source.took(n); out.push({ ...n, t }); t += 15 * S; continue; } const next = source.next(t); t = Math.max(t + 20, Math.min(next?.at ?? Infinity, t + 600 * S)); }
  return out;
}
async function rules(M) {
  const city = walk(M, air.from, { xy: M.PORTS.air[air.from].board }), mine = city.filter(n => n.id.startsWith(`${air.id}:`)); assert.deepEqual(mine.map(n => n.id.split(':')[1]), ['pre', 'open', 'last', 'go'], '在那座城四步都有'); assert.deepEqual(mine.map(n => n.words[0].voice), [false, true, true, true], '飛空艇進站只有字');
  for (const n of mine) assert.ok(Math.abs(n.t - air.openAt - F.STEPS[n.id.split(':')[1]][0] * S) < 2 * S, '準時'); assert.equal(mine[0].flight.at, air.openAt); assert.equal(mine[1].flight.at, air.departAt); assert.equal(mine[2].flight.at, air.departAt - BOARD_CLOSE * S, '最後一分鐘倒數到停止登艇'); assert.equal(mine[2].at, air.departAt - (BOARD_CLOSE + 60) * S, '截止前一分鐘就播'); assert.ok(mine.slice(1).every(n => FLIGHT_LINES[`air-${key(air.from)}-${n.id.split(':')[1]}`].includes(n.words[0].text)), '念的就是錄好的那句');
  const port = walk(M, ship.from, { from: ship.openAt - 600 * S, xy: M.PORTS.ship[ship.from].board }).filter(n => n.id.startsWith('ship')), per = Map.groupBy(port, n => n.id.split(':')[0]); for (const [id, l] of per) assert.ok(l.filter(n => n.words[0].voice).length <= 3, `${id} 超過三句`); assert.ok(port.some(n => /:pre$/.test(n.id) && n.words[0].voice), '大船進港會播');
  assert.ok(walk(M, air.from).filter(n => /:last$/.test(n.id)).every(n => !n.words[0].voice), '不在登船口附近，最後一分鐘不出聲');
  const said = city.filter(n => /:open$/.test(n.id) && n.event.map === air.from).map(n => n.words[0].text); assert.ok(said.length > 2 && said.every((x, i) => x !== said[i - 1]), '不連續聽到同一句');
  const late = walk(M, air.from, { from: air.openAt + 200 * S, until: air.openAt + 210 * S }); assert.equal(late.length, 1); assert.equal(late[0].words[0].voice, false); assert.doesNotMatch(late[0].words[0].text, /九分鐘/, '晚進來不講錯時間');
  assert.deepEqual(walk(M, air.from, { busy: () => true }), [], '大型天氣正在發生：全部讓位');
  const [x, y] = M.PORTS.air[air.from].board; assert.deepEqual(M.flightView(`${air.id}:open`, air.from, air.openAt + 100 * S), { x, y }); assert.equal(M.flightView(`${air.id}:open`, 'prontera', air.openAt + 100 * S), null); for (const step of ['open', 'last']) assert.equal(M.flightView(`${air.id}:${step}`, air.from, air.departAt - BOARD_CLOSE * S + 1), null, '停止登艇就不帶過去'); assert.ok(M.flightView(`${air.id}:last`, air.from, air.departAt - BOARD_CLOSE * S - 1)); assert.equal(M.flightView(`${air.id}:go`, air.from, air.departAt + 10 * S), null); assert.equal(M.flightView('w1-2', air.from, air.openAt), null);
}
void test('誰看到、誰聽到、一班幾句、讓位、落點', () => rules(F));
// Each route contributes one flight to each half-open warp window.
for (const [kind, ports] of Object.entries(F.PORTS)) {
  for (let i = 0; i < Object.keys(ports).length; i++) {
    const f = flight(kind, 40000 + i, GAME_EPOCH);
    for (const [step, map, start, end] of [
      ['board', f.from, f.openAt, shutAt(f)],
      ['wait', f.to, f.departAt, f.arriveAt],
    ]) {
      const id = `${f.id}:${step}`, [x, y] = ports[map].board;
      void test(`${id} ${f.from} → ${f.to}: warp window and destination`, () => {
        assert.deepEqual([start - 1, start, end - 1, end].map(t => F.flightView(id, map, t)),
          [null, { x, y }, { x, y }, null]);
        for (const wrong of [...Object.keys(ports).filter(p => p !== map), 'prontera'])
          assert.equal(F.flightView(id, wrong, start), null, wrong);
      });
    }
  }
}

const REST = 15 * 60 * S, opening = f => f.openAt + F.STEPS.open[0] * S;
const voiceFor = (source, f, t) => source.now(t)
  .some(n => n.id === `${f.id}:open` && n.words[0].voice);
void test('remote voice shares a 15-minute cooldown across air and sea and alternates', () => {
  const t = opening(ship);
  const fromSeen = (kind, elapsed) => F.withFlights({
    place: () => ({ map: 'prontera', x: 0, y: 0 }), events: false,
    store: { getItem: () => JSON.stringify({ remote: { kind, at: t - elapsed } }) },
  });
  assert.equal(voiceFor(fromSeen('air', REST - 1), ship, t), false);
  assert.equal(voiceFor(fromSeen('ship', REST), ship, t), false);
  assert.equal(voiceFor(fromSeen('air', REST), ship, t), true);
});
void test('remote voice recurs at fresh openings as notices are consumed', () => {
  const spoken = walk(F, 'prontera', { store: null }).filter(n => n.words[0].voice);
  assert.ok(spoken.length >= 3, `expected recurring voice, got ${spoken.length}`);
  for (const [i, n] of spoken.entries()) {
    assert.match(n.id, /:open$/);
    const [kind, number] = n.id.split(':')[0].split('-');
    const start = opening(flight(kind, Number(number), GAME_EPOCH));
    assert.ok(n.t >= start && n.t < start + 12 * S);
    if (i === 0) continue;
    assert.ok(n.t - spoken[i - 1].t >= REST);
    assert.notEqual(kind, spoken[i - 1].id.split('-')[0]);
  }
});
void test('weather suppresses a fresh remote opening and clearing it never replays stale voice', () => {
  const t = opening(air), clear = t + 200 * S, place = () => ({ map: 'prontera', x: 0, y: 0 });
  const quiet = F.withFlights({ place, events: false });
  const weather = F.withFlights({ place, busy: ms => ms >= t && ms < clear });
  assert.equal(voiceFor(quiet, air, t), true);
  assert.ok(weather.now(t).every(n => !n.flight));
  const next = weather.next(t - 1);
  assert.ok(!next?.flight || next.at >= clear);
  assert.equal(voiceFor(weather, air, clear), false);
});

void test('天氣沒開：只報航班', () => { const s = F.withFlights({ place: () => ({ map: 'einbroch', x: 92, y: 278 }), events: false }), t0 = Date.UTC(2026, 11, 30); let any = 0; for (let t = t0; t < t0 + 6 * 3600e3; t += 60e3) { const L = s.now(t); any += L.length; assert.ok(L.every(n => n.flight)); const n = s.next(t); assert.ok(!n || n.flight); } assert.ok(any > 0); });
void test('台詞和核准的稿一致（54 句登船口）', () => { assert.equal(Object.values(FLIGHT_LINES).flat().length, 54); for (const [kind, p] of Object.entries(F.PORTS)) for (const { key: k } of Object.values(p)) for (const s of Object.keys(F.STEPS)) assert.ok(FLIGHT_LINES[`${kind}-${k}-${s}`]?.length >= 2); });
void test('變異：每一條都抓得到', async () => {
  for (const [a, b] of [['close && !spoke', '!spoke'], ['fresh = ms - from < FRESH', 'fresh = true'], ["step === 'pre' ? ship", "step === 'pre' ? true"], ['...(busy(ms) ? [] : at(ms, near(ms)))', '...at(ms, near(ms))'], ['to.map !== map', 'false'], ['DOCK - BOARD_CLOSE', 'DOCK']]) await assert.rejects(async () => rules(await load(a, b)), undefined, `沒抓到：${a}`);
});
