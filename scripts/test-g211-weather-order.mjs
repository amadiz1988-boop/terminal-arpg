// G8L-211 隨時排一場天氣（scripts/weather-order.mjs → ops/ro-stack/weather-orders.mjs → 頁面的排程）：真的檔案、假時鐘、假的伺服器回覆。
// 守的：下單→線上收到→開演→取消立即停→過期清掉；伺服器重啟還在；測試場次只有名單看得到、不推人；固定場次與主播不被弄亂；硬排時當地真的是晚上。
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { afterEach } from 'node:test';
import { main, placesFor } from './weather-order.mjs';
import * as E from '../ops/ro-stack/dashboard/odin-weather-events.mjs';
import { KINDS } from '../ops/ro-stack/dashboard/odin-weather-spots.mjs';
import { atHour, eventOn, sway, tuned } from '../ops/ro-stack/dashboard/odin-weather-stage.mjs';
import { environment, gameHour } from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
import { createWeatherForce } from '../ops/ro-stack/weather-force.mjs';
import { createWeatherOrders } from '../ops/ro-stack/weather-orders.mjs';

const MIN = 60e3, FROM = Date.UTC(2026, 11, 30, 2, 31); // 台灣 10:31，遊戲裡是清晨 6 點
afterEach(() => E.setOrders([]));
async function shop(run) {
  const home = mkdtempSync(join(tmpdir(), 'weather-order-')), path = join(home, 'dashboard/weather-orders.json'), s = { ms: FROM, said: [], path, sent: 0 }, open = () => createWeatherOrders({ path, now: () => s.ms, warn() {} });
  s.server = open(); await s.server.reload(); s.restart = async () => { E.setOrders([]); s.server = open(); return s.server.reload(); };
  s.cli = async (...words) => { s.said = []; await main([...words, '--設定', home], { env: {}, now: s.ms, say: t => s.said.push(t), post: async (url, o) => { assert.deepEqual([url, o.method], ['http://127.0.0.1:8788/api/internal/config-reload', 'POST']); s.reply = await s.server.reload(); s.sent++; return { ok: true, json: async () => ({ weatherOrders: s.reply, stateSse: { weatherArt: true } }) }; } }); return s.said.join('\n'); };
  s.seen = (account = 1) => s.server.capability({ accountId: account }).orders ?? [];
  try { await run(s); } finally { rmSync(home, { recursive: true, force: true }); }
}
const on = (ms, map = 'payon') => E.eventsAt(ms, 0).current.find(e => e.ordered && e.map === map);

void test('下單→收到→重啟還在→開演→取消立即停；演完就不再送、下次下單清掉', () => shop(async s => {
  assert.match(await s.cli('流星雨', '斐揚', '馬上', '--硬排'), /排好了：斐揚流星雨[^]*不用重新整理/); assert.equal(s.reply.changed, true); const [o] = s.seen(); assert.deepEqual([o.kind, o.place, 'test' in o], ['meteors', '斐揚', false]);
  assert.equal((await s.restart()).ids[0], o.id); assert.equal(on(FROM).id, o.id); assert.equal((await s.server.reload()).changed, false, '沒變就不用再推');
  const e = on(FROM), n = E.noticesNow(e.phases.peak + 1).find(x => x.event.id === o.id); assert.equal(E.phaseAt(e, FROM + 3 * MIN), 'peak'); assert.deepEqual([n.moment, n.words[0].voice], ['now', true]); assert.ok(!E.noticesNow(FROM + MIN).some(x => x.event.id === o.id), '時間太近不預告');
  assert.deepEqual(E.eventsAt(FROM, 0).current.filter(x => x.map === 'payon').length, 1); assert.deepEqual([e.view.x, e.view.y], [s.server.view(o.id, 'payon').x, s.server.view(o.id, 'payon').y]); assert.equal(s.server.view(o.id, 'geffen'), null);
  await assert.rejects(s.cli('極光', '斐揚', '馬上', '--硬排'), /已經加排了流星雨/); assert.match(await s.cli('列出'), /斐揚流星雨/); await assert.rejects(s.cli('取消', 'x'), new RegExp(o.id));
  await s.cli('取消', o.id); assert.deepEqual([s.seen(), on(FROM)], [[], undefined]);
  await s.cli('流星雨', '斐揚', '馬上', '--硬排', '--最強', '5'); s.ms = on(FROM + MIN).phases.clear + 1; assert.deepEqual(s.seen(), []); await s.cli('落葉', '崑崙', '馬上', '--硬排'); assert.equal(JSON.parse(readFileSync(s.path, 'utf8')).orders.length, 1);
}));
void test('排在之後：預告與正在發生各一次、準時；同一地方的固定場次讓開，別的一件都不變', () => shop(async s => {
  const fixed = E.eventsBetween(FROM, FROM + 24 * 60 * MIN), was = fixed.find(e => !e.held && e.phases.peak > FROM + 90 * MIN && placesFor('fog').length && placesFor('meteors').includes(e.place)), hm = new Date(was.phases.peak + 8 * 3600e3).toISOString().slice(11, 16), hosts = E.cycleNotices(E.cycleAt(was.phases.peak));
  const word = new Date(was.phases.peak + 8 * 3600e3).getUTCDate() === 30 ? [hm] : ['明天', hm]; assert.match(await s.cli('流星雨', was.placeName, ...word, '--硬排'), new RegExp(`${was.name}讓給這一場`));
  const now = E.eventsBetween(FROM, FROM + 24 * 60 * MIN), mine = now.find(e => e.ordered); assert.ok(!now.some(e => e.id === was.id)); assert.deepEqual(now.filter(e => !e.ordered), fixed.filter(e => !((e.map === mine.map || e.place === mine.place) && e.phases.announce < mine.phases.clear && mine.phases.announce < e.phases.clear)));
  assert.deepEqual(E.cycleNotices(E.cycleAt(was.phases.peak)), hosts, '別場的主播不變'); const got = []; for (let t = FROM; t < mine.phases.clear;) { const n = E.nextNotice(t); if (n.event.ordered) got.push([n.moment, n.at]); assert.ok(n.at > t && n.event.id !== was.id); t = n.at; }
  assert.deepEqual(got, [['ahead', mine.phases.announce], ['now', mine.phases.peak]]);
}));
void test('測試帳號：沒開放的只能這樣排；只有名單看得到，伺服器的排程（推人）裡沒有', () => shop(async s => {
  await assert.rejects(s.cli('龍捲風', '夢羅克', '馬上', '--硬排'), /還沒開放/); await assert.rejects(s.cli('龍捲風', '夢羅克', '馬上', '--硬排', '--測試帳號'), /第一次要寫編號/);
  await s.cli('龍捲風', '夢羅克', '馬上', '--硬排', '--測試帳號', '7,8'); assert.equal(s.seen(7).length, 1); assert.deepEqual([s.seen(1), s.server.capability(undefined), on(FROM, 'moc_ruins')], [[], {}, undefined]); const [o] = s.seen(7); assert.ok(s.server.view(o.id, 'moc_ruins'), '名單上的人飛得過去');
  await s.cli('取消', '全部'); await s.cli('流星雨', '斐揚', '馬上', '--硬排', '--測試帳號'); assert.equal(s.seen(8).length, 1, '名單記得住');
}));
void test('不合的先提醒；打錯列出可選的；檔案壞了不動它、伺服器照用手上的', () => shop(async s => {
  await assert.rejects(s.cli('流星雨', '斐揚', '馬上'), /要在晚上才看得到.*--硬排/); await assert.rejects(s.cli('流星', '斐揚', '馬上'), /可以選：.*流星雨/); await assert.rejects(s.cli('落葉', '斐揚', '馬上'), /可以選：崑崙/); await assert.rejects(s.cli('流星雨', '斐揚', '09:00'), /已經過了/); await assert.rejects(s.cli('流星雨', '斐揚', '25:00'), /時間看不懂/);
  for (const bad of [['--強度', '5'], ['--最強', '0'], ['--最強', '90'], ['--什麼']]) await assert.rejects(s.cli('流星雨', '斐揚', '馬上', '--硬排', ...bad)); assert.equal(s.sent, 0, '被退的沒有寫、沒有推');
  assert.match(await s.cli('流星雨', '斐揚', '馬上', '--硬排'), /排好了/); writeFileSync(s.path, '{'); assert.deepEqual([(await s.server.reload()).ok, s.seen().length], [false, 1]); await assert.rejects(s.cli('取消', '全部'), /讀不懂/); assert.equal(readFileSync(s.path, 'utf8'), '{');
}));
void test('清單裡看不懂的那一筆跳過，不影響別筆', () => {
  const ok = { id: 'o1', kind: 'meteors', place: '斐揚', spot: 0, at: FROM, peak: FROM, minutes: 15, strength: 1 }; E.setOrders([null, { ...ok, kind: '新的' }, { ...ok, spot: 9 }, { ...ok, peak: 'x' }, ok]); assert.equal(E.eventsBetween(FROM, FROM).filter(e => e.ordered).length, 1); E.setOrders('x'); assert.ok(!on(FROM));
});
void test('硬排：每種天氣、一天裡任何時候，最強時當地都是看得見的時段；天色一路連續；固定場次一點都不動', () => {
  for (const kind of ['meteors', 'aurora', 'bloodmoon', 'eclipse', 'rainbow']) for (let h = 0; h < 24; h++) for (const minutes of [1, 15, 60]) {
    const at = FROM + h * 5 * MIN, id = `o${kind}${h}`; E.setOrders([{ id, kind, place: '吉芬', spot: 0, at, peak: at, minutes, strength: 1 }]); const e = eventOn('geffen', at), p = e.phases; let last = null;
    for (let ms = at; ms < p.clear; ms += ms < p.peak || ms > p.fade ? 1e3 : 10e3) { const env = atHour(environment('geffen', ms), e, ms), n = env.tod.night; if (last !== null) assert.ok(Math.abs(n - last) < 0.25, `${kind} ${h} 跳了一下 ${last}→${n}`); last = n; if (ms >= p.peak && ms < p.fade) assert.ok(KINDS[kind].hours[1] > 24 ? n > 0.95 : n < 0.3, `${kind} ${h} ${n}`); if (ms >= p.peak && ms < p.fade) assert.ok(tuned(env, e, ms).weather.rain < 0.05); }
    assert.ok(sway(e, at) < 0.01 && sway(e, p.warn) > 0.99, '從下單那一刻慢慢換');
  }
  E.setOrders([]); for (const e of E.eventsBetween(FROM, FROM + 72 * 60 * MIN)) { const env = environment(e.map, e.phases.peak); assert.equal(atHour(env, e, e.phases.peak), env); }
  assert.ok(gameHour(FROM) > 6 && gameHour(FROM) < 7);
});
void test('推人的那一種：取消了馬上告訴遊戲伺服器，只說一次', () => {
  const out = [], o = { id: 'o9', kind: 'tornado', place: '普隆德拉南門外', spot: 0, at: FROM, peak: FROM, minutes: 10, strength: 1 }; let ms = FROM + 90e3; const force = createWeatherForce({ now: () => ms, on: () => true, send: m => { out.push([m.type, m.id]); return true; }, setTimer: () => 1, clearTimer() {} });
  E.setOrders([o]); force.refresh(); assert.ok(out.some(m => m[0] === 'start' && m[1] === 'o9')); E.setOrders([]); force.refresh(); force.refresh(); assert.deepEqual(out.filter(m => m[0] === 'cancel'), [['cancel', 'o9']]);
});
