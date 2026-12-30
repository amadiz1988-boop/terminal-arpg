// G8L-211 點播天氣（odin-weather-orders.mjs＋scripts/weather-order.mjs）：指定時間在指定地點排一場，走完整流程（預報、形成、最強、減弱、播報）。
// 沒有點播單時自動天氣必須和原來一模一樣；撞到自動天氣沒加 --硬排 要拒絕、加了要蓋過去；測試專用的一般玩家收不到；每種打錯都要中文講清楚。
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { afterEach } from 'node:test';
import * as E from '../ops/ro-stack/dashboard/odin-weather-events.mjs';
import * as O from '../ops/ro-stack/dashboard/odin-weather-orders.mjs';
import { StateSseRollout } from '../ops/ro-stack/state-sse-rollout.mjs';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';
import { createWeatherForce } from '../ops/ro-stack/weather-force.mjs';
import { environment } from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
import { reloadServer, run } from './weather-order.mjs';

const MIN = 60e3, T0 = Date.UTC(2027, 0, 15, 2, 0); // 台灣時間 2027-01-15 10:00（用未來日期，重新讀設定那邊用真實時鐘也不會把單當過期）
afterEach(() => E.setWeatherOrders([]));
const snapshot = ms => JSON.stringify([E.eventsAt(ms), E.eventsAt(ms, 0), E.noticesNow(ms), E.nextNotice(ms), E.noticesBetween(ms, ms + 6 * 3600e3)]);

void test('沒有點播單：隨機 200 個時刻，結果和自動排程完全相同', () => {
  let seed = 123456789; const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const times = Array.from({ length: 200 }, () => T0 + Math.floor(rand() * 90 * 24 * 60) * MIN);
  E.setWeatherOrders([]);
  const before = times.map(snapshot);
  for (const ms of times) for (const e of E.eventsAt(ms).current) assert.match(e.id, /^[ws]\d/, '沒有點播單就只有自動排程的事件');
  E.setWeatherOrders([{ id: 9, kind: 'meteors', place: '斐揚', peakAt: T0 + 20 * MIN }]);
  assert.notEqual(snapshot(T0), JSON.stringify([E.eventsAt(T0), E.eventsAt(T0, 0), E.noticesNow(T0), E.nextNotice(T0), E.noticesBetween(T0, T0 + 6 * 3600e3)]).replace('o9', 'x'), '有點播單時真的有差（不然下面的相同是假的）'); assert.ok(snapshot(T0).includes('"o9"'));
  E.setWeatherOrders([]);
  assert.deepEqual(times.map(snapshot), before, '拿掉點播單就回到原來一模一樣');
  E.setWeatherOrders([{ id: 'x' }, null, { id: 1, kind: '不存在', place: '斐揚', peakAt: T0 }, { id: 2, kind: 'meteors', place: '斐揚', peakAt: T0 - 24 * 3600e3 }]);
  assert.deepEqual(times.map(snapshot), before, '壞掉的、過期的點播單當作沒有');
});

void test('點播單在預報、形成、最強、減弱各一個時刻都正確，播報照常', () => {
  const peak = T0 + 60 * MIN;
  E.setWeatherOrders([{ id: 1, kind: 'meteors', place: '斐揚', peakAt: peak, durationMin: 12, strength: 0.8 }]);
  const at = ms => E.eventsAt(ms, 0).current.find(e => e.id === 'o1');
  assert.equal(at(peak - 31 * MIN), undefined, '預報發布前還沒有');
  assert.deepEqual([peak - 20 * MIN, peak - 5 * MIN, peak + 5 * MIN, peak + 16 * MIN].map(ms => at(ms)?.phase), ['forecast', 'warn', 'peak', 'fade']);
  assert.equal(at(peak + 20 * MIN), undefined, '減弱完就解除');
  assert.equal(at(peak).intensity, 0.8, '強度照排的');
  assert.equal(at(peak).map, 'payon'); assert.ok(at(peak).view.x > 0, '有觀賞點，飛得到現場');
  const ahead = E.noticesNow(peak - 20 * MIN).find(n => n.id === 'o1:ahead'), now = E.noticesNow(peak).find(n => n.id === 'o1:now');
  assert.match(ahead.words.map(w => w.text).join(''), /斐揚.*流星雨/); assert.ok(ahead.words[0].voice, '預告第一句有錄音可念');
  assert.match(now.words.map(w => w.text).join(''), /斐揚.*流星/); assert.ok(now.words[0].voice, '正在發生第一句有錄音可念');
  assert.equal(E.nextNotice(peak - 40 * MIN).id, 'o1:ahead', '下一則播報就是這張單的預告（頁面鬧鐘睡得到那一刻）');
  assert.deepEqual(E.noticesBetween(peak - 40 * MIN, peak + MIN).filter(n => n.event.id === 'o1').map(n => n.moment), ['ahead', 'now'], '一件事預告、正在發生各一則');
});

void test('台灣時間：10:50 是今天、明天另外寫、過了就講清楚', () => {
  assert.equal(O.parseOrderTime('10:50', T0), Date.UTC(2027, 0, 15, 2, 50));
  assert.equal(O.parseOrderTime('明天 01:00', T0), Date.UTC(2027, 0, 15, 17, 0));
  assert.equal(O.parseOrderTime('馬上', T0), T0);
  assert.equal(O.formatTaipei(T0), '2027-01-15 10:00');
  assert.throws(() => O.parseOrderTime('09:00', T0), /時間已經過了.*明天 09:00/);
  assert.throws(() => O.parseOrderTime('25:00', T0), /不是真的時間/);
  assert.throws(() => O.parseOrderTime('下午三點', T0), /看不懂/);
});

void test('每種打錯都有中文訊息講清楚哪裡錯', async () => {
  const bad = [
    [{ kindName: '流星', placeName: '斐揚', timeText: '馬上' }, /沒有「流星」這種天氣.*流星雨/],
    [{ kindName: '龍捲風', placeName: '斐揚', timeText: '馬上' }, /畫面還沒做好.*不能點播/],
    [{ kindName: '流星雨', placeName: '斐揚市', timeText: '馬上' }, /沒有「斐揚市」這個地點.*斐揚/],
    [{ kindName: '櫻吹雪', placeName: '斐揚', timeText: '馬上' }, /不能出現在「斐揚」.*天津町/],
    [{ kindName: '流星雨', placeName: '斐揚', timeText: '09:00' }, /時間已經過了/],
    [{ kindName: '流星雨', placeName: '斐揚', timeText: '馬上', strengthText: '2' }, /強度「2」不行/],
    [{ kindName: '流星雨', placeName: '斐揚', timeText: '馬上', strengthText: '很強' }, /強度「很強」不行/],
    [{ kindName: '流星雨', placeName: '斐揚', timeText: '馬上', durationText: '0' }, /多久「0」不行/],
    [{ kindName: '流星雨', placeName: '斐揚', timeText: '馬上', durationText: '一整天' }, /多久「一整天」不行/],
  ];
  for (const [input, pattern] of bad) assert.throws(() => O.validateOrder(input, T0), pattern, JSON.stringify(input));
  const dir = mkdtempSync(join(tmpdir(), 'weather-order-'));
  try {
    const env = { RO_RUNTIME_ROOT: dir }, quiet = { env, now: T0, log: () => {}, reload: async () => ({ ok: true }) };
    await assert.rejects(run(['取消', '99'], quiet), /沒有編號 99 的點播單/);
    await assert.rejects(run(['取消'], quiet), /取消要填編號/);
    await assert.rejects(run(['流星雨', '斐揚', '馬上', '--很快'], quiet), /不認得的選項「--很快」/);
    await assert.rejects(run(['流星雨', '斐揚'], quiet), /要填三樣/);
    await assert.rejects(run(['流星雨', '斐揚', '馬上', '--強度'], quiet), /--強度 後面要填一個值/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

void test('指令：排、清單、取消；存進設定檔、請伺服器重新讀、編號不重用、原本的設定不動', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'weather-order-')), path = join(dir, 'dashboard', 'state-sse-rollout.json'), lines = [];
  let reloads = 0;
  const opts = { env: { RO_RUNTIME_ROOT: dir }, now: T0, log: s => lines.push(s), reload: async () => { reloads++; return { ok: true }; } };
  try {
    const { mkdirSync } = await import('node:fs'); mkdirSync(join(dir, 'dashboard'), { recursive: true });
    writeFileSync(path, JSON.stringify({ weatherArt: true, weatherForce: true, safetyNetMs: 7000 }));
    assert.equal(await run(['流星雨', '斐揚', '10:20', '--強度', '0.8', '--多久', '12'], opts), 0);
    assert.match(lines.join('\n'), /已排好編號 1：斐揚的流星雨，台灣時間 2027-01-15 10:20 最強/);
    assert.equal(reloads, 1, '排完有請伺服器重新讀設定');
    const saved = JSON.parse(readFileSync(path, 'utf8'));
    assert.deepEqual([saved.weatherArt, saved.weatherForce, saved.safetyNetMs], [true, true, 7000], '原本的設定原封不動');
    assert.deepEqual(saved.weatherOrders, [{ id: 1, kind: 'meteors', place: '斐揚', peakAt: '2027-01-15T10:20:00+08:00', durationMin: 12, strength: 0.8 }]);
    lines.length = 0; assert.equal(await run(['清單'], opts), 0); assert.match(lines[0], /編號 1：斐揚的流星雨.*預報中/);
    // 伺服器重開：重新讀設定檔，還沒到的單還在
    const rollout = new StateSseRollout({ configPath: path }), settings = await rollout.settings();
    assert.deepEqual(settings.weatherOrders.map(o => o.id), [1], '重開後單還在');
    E.setWeatherOrders(O.ordersForViewer(settings.weatherOrders, false));
    assert.ok(E.eventsAt(T0 + 20 * MIN, 0).current.some(e => e.id === 'o1'), '重開後照樣演');
    // 取消：立刻消失
    lines.length = 0; assert.equal(await run(['取消', '1'], opts), 0); assert.match(lines[0], /已取消編號 1/);
    const after = await new StateSseRollout({ configPath: path }).settings();
    assert.equal(after.weatherOrders, undefined, '取消後設定裡沒有了');
    E.setWeatherOrders(O.ordersForViewer(after.weatherOrders ?? [], false));
    assert.ok(!E.eventsAt(T0 + 20 * MIN, 0).current.some(e => e.id === 'o1'), '取消後立刻消失');
    // 編號不重用
    await run(['極光', '普隆德拉', '馬上', '--硬排'], opts); // 那個時刻普隆德拉剛好有自動的血月，硬排才排得下去
    assert.equal(JSON.parse(readFileSync(path, 'utf8')).weatherOrders[0].id, 2);
    // 過期自動清掉：把時刻改到過去，清單與重新讀設定都看不到，檔案也清掉
    const file = JSON.parse(readFileSync(path, 'utf8')); file.weatherOrders[0].peakAt = '2026-12-29T10:00:00+08:00'; writeFileSync(path, JSON.stringify(file));
    assert.equal((await new StateSseRollout({ configPath: path }).settings()).weatherOrders, undefined, '過期的讀的時候就清掉');
    lines.length = 0; await run(['清單'], opts); assert.match(lines[0], /目前沒有點播單/);
    assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')).weatherOrders, [], '清單順手把過期的從檔案清掉');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

void test('只有天黑看得到的（流星雨、極光、血月）：排在遊戲白天不收、列出最近三段天黑；--下一個天黑 直接排進去', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'weather-order-')), path = join(dir, 'dashboard', 'state-sse-rollout.json'), noon = T0 + 60 * MIN; // 11:00 遊戲裡是白天
  const opts = { env: { RO_RUNTIME_ROOT: dir }, now: noon, log: () => {}, reload: async () => ({ ok: true }) };
  const orders = () => JSON.parse(readFileSync(path, 'utf8')).weatherOrders;
  try {
    for (const name of ['流星雨', '極光', '血月']) await assert.rejects(run([name, '普隆德拉', '馬上', '--硬排'], opts), error => {
      assert.match(error.message, /只有遊戲裡天黑才看得到.*沒有排下去/); assert.equal(error.message.match(/\d\d:\d\d～\d\d:\d\d/g).length, 3); assert.match(error.message, /--下一個天黑/); return true;
    }, name);
    assert.throws(() => readFileSync(path), /ENOENT/, '沒收的什麼都不寫');
    assert.equal(await run(['流星雨', '斐揚', '--下一個天黑', '--硬排'], opts), 0);
    const peak = Date.parse(orders()[0].peakAt), night = ms => environment('payon', ms).tod.night;
    assert.ok(peak > noon && peak - noon <= 120 * MIN, '排在下一段，不是更後面'); assert.ok(night(noon) < 0.75 && night(peak) > 0.75, '那個時刻天空真的是黑的');
    assert.equal(await run(['日蝕', '普隆德拉', '馬上', '--硬排'], opts), 0, '白天的天氣照收');
    await assert.rejects(run(['日蝕', '普隆德拉', '--下一個天黑'], opts), /改用 --下一個白天/);
    await assert.rejects(run(['流星雨', '斐揚', '11:40', '--下一個天黑'], opts), /不用再填時間/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

void test('只有白天看得到的（日蝕、彩虹）：排在遊戲晚上不收、列出最近三段白天；--下一個白天 直接排進去', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'weather-order-')), path = join(dir, 'dashboard', 'state-sse-rollout.json'); // T0 10:00 遊戲裡是晚上
  const opts = { env: { RO_RUNTIME_ROOT: dir }, now: T0, log: () => {}, reload: async () => ({ ok: true }) };
  try {
    for (const name of ['日蝕', '彩虹']) await assert.rejects(run([name, '普隆德拉', '馬上', '--硬排'], opts), error => {
      assert.match(error.message, /只有遊戲裡白天才看得到.*是天黑，沒有排下去/); assert.equal(error.message.match(/\d\d:\d\d～\d\d:\d\d/g).length, 3); assert.match(error.message, /--下一個白天/); return true;
    }, name);
    assert.throws(() => readFileSync(path), /ENOENT/, '沒收的什麼都不寫');
    assert.equal(await run(['日蝕', '普隆德拉', '--下一個白天', '--硬排'], opts), 0);
    const peak = Date.parse(JSON.parse(readFileSync(path, 'utf8')).weatherOrders[0].peakAt), night = ms => environment('prontera', ms).tod.night;
    assert.ok(peak > T0 && peak - T0 <= 120 * MIN, '排在下一段，不是更後面'); assert.ok(night(T0) > 0.75 && night(peak) < 0.25, '那個時刻真的是白天');
    await assert.rejects(run(['流星雨', '斐揚', '--下一個白天'], opts), /改用 --下一個天黑/);
    await assert.rejects(run(['落葉', '普隆德拉', '--下一個白天'], opts), /不用等白天|不能出現在/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

void test('等伺服器重讀設定：回得慢也算成功、回了就不再等；真的沒回才講等了多久，不說成連不到', async () => {
  let delay = 300; const server = createServer((_, response) => { setTimeout(() => response.end('{"ok":true}'), delay); });
  await new Promise(done => { server.listen(0, '127.0.0.1', done); });
  const env = { RO_DASHBOARD_PORT: String(server.address().port) };
  try {
    const t = performance.now(); assert.deepEqual(await reloadServer(env), { ok: true }); assert.ok(performance.now() - t < 5000, '回了就結束，不等滿 15 秒');
    delay = 2000; const late = await reloadServer(env, 100); assert.equal(late.ok, false); assert.equal(late.down, false); assert.match(late.message, /等了 0.1 秒還沒回/);
  } finally { server.closeAllConnections(); await new Promise(done => { server.close(done); }); }
  const gone = createServer(); await new Promise(done => { gone.listen(0, '127.0.0.1', done); }); const { port } = gone.address(); await new Promise(done => { gone.close(done); });
  assert.equal((await reloadServer({ RO_DASHBOARD_PORT: String(port) })).down, true, '沒開才算連不到');
});

void test('撞到自動天氣：沒加 --硬排 拒絕並說明，加了蓋過去；撞到已排的也一樣', async () => {
  // 找一場自動天氣：高峰在台灣時間同一天、還沒到，指令才寫得出來
  let auto = null;
  for (let c = E.cycleAt(T0); c < E.cycleAt(T0) + 200 && !auto; c++) for (const e of E.cycleEvents(c)) {
    const now = e.phases.announce - 60 * MIN;
    if (!e.held && O.formatTaipei(now).slice(0, 10) === O.formatTaipei(e.phases.peak).slice(0, 10) && O.orderPlacesOf('meteors').includes(e.place)) auto = { e, now };
  }
  assert.ok(auto, '找得到一場可以撞的自動天氣');
  const { e, now } = auto, hhmm = O.formatTaipei(e.phases.peak).slice(11), dir = mkdtempSync(join(tmpdir(), 'weather-order-'));
  const opts = { env: { RO_RUNTIME_ROOT: dir }, now, log: () => {}, reload: async () => ({ ok: true }) };
  try {
    await assert.rejects(run(['流星雨', e.place, hhmm], opts), new RegExp(`已經有天氣了.*自動排程的「${e.name}」.*--硬排`, 's'), '沒硬排要拒絕並說明撞到誰');
    assert.equal(await run(['流星雨', e.place, hhmm, '--硬排'], opts), 0, '硬排排得下去');
    const saved = JSON.parse(readFileSync(join(dir, 'dashboard', 'state-sse-rollout.json'), 'utf8'));
    E.setWeatherOrders(O.normalizeOrders(saved.weatherOrders));
    const live = E.eventsAt(e.phases.peak, 0).current;
    assert.ok(live.some(x => x.id === 'o1'), '硬排的那場在演');
    assert.ok(!live.some(x => x.id === e.id), '被蓋掉的自動天氣不在了');
    await assert.rejects(run(['極光', e.place, hhmm], opts), /已經排好的編號 1/, '撞到已排的也要講清楚');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

void test('--測試帳號 的單：一般玩家收不到，伺服器端的事件表也沒有（不會推自然力給所有人）', () => {
  const orders = O.normalizeOrders([
    { id: 1, kind: 'meteors', place: '斐揚', peakAt: T0 + 30 * MIN, testOnly: true },
    { id: 2, kind: 'aurora', place: '普隆德拉', peakAt: T0 + 30 * MIN, hard: true },
  ]);
  assert.deepEqual(O.ordersForViewer(orders, false).map(o => o.id), [2], '一般玩家只收到公開的');
  assert.deepEqual(O.ordersForViewer(orders, true).map(o => o.id), [1, 2], '測試帳號兩張都收到');
  const broker = new StateSseBroker({ relay: null });
  broker.applySettings({ enabled: true, delta: true, weatherArt: true, weatherOrders: orders });
  const live = E.eventsAt(T0 + 30 * MIN, 0).current.map(e => e.id);
  assert.ok(live.includes('o2') && !live.includes('o1'), '伺服器端只有公開的');
  broker.applySettings({ enabled: true, delta: true, weatherArt: true });
  assert.ok(!E.eventsAt(T0 + 30 * MIN, 0).current.some(e => e.ordered), '設定拿掉就全部消失');
});

void test('自然力：事件被取消或蓋掉，已經送出去的收回來', () => {
  const event = { id: 'o1', kind: 'sandstorm', map: 'morocc', x: 100, y: 100, view: { x: 90, y: 100 }, strength: 1, phases: { announce: T0 - 30 * MIN, warn: T0 - 15 * MIN, peak: T0, fade: T0 + 15 * MIN, clear: T0 + 23 * MIN } };
  let list = [event]; const sent = [];
  const force = createWeatherForce({ on: () => true, now: () => T0, send: m => { sent.push(m); return true; }, events: () => ({ current: list, upcoming: [] }), setTimer: () => 1, clearTimer: () => {} });
  force.refresh(); assert.deepEqual(sent.map(m => m.type), ['start']);
  list = []; force.refresh();
  assert.deepEqual(sent.map(m => m.type), ['start', 'cancel'], '取消了就收回來');
  assert.equal(sent[1].id, 'o1');
});
