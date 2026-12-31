// G8L-211 全服氣象事件接進遊戲（odin-weather-live.mjs、odin-weather-stage.mjs、伺服器總開關與觀賞點）。純函式與原始碼，不開瀏覽器；播報條在 test-g211-weather-news.mjs。
// 要守的：沒開＝和以前逐項相同；事件只在自己那張圖、自己那段時間；飛過去只到伺服器自己排的觀賞點；私有素材不進公開庫。變異在最後。
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import './lib/weather-all-on.mjs';
import * as Sky from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
import * as E from '../ops/ro-stack/dashboard/odin-weather-events.mjs';
import * as V from '../ops/ro-stack/dashboard/odin-weather-spots.mjs';
import { MOB_SHEET } from '../ops/ro-stack/dashboard/odin-weather-stage.mjs';
import { dustWallAt, signedDistance } from '../ops/ro-stack/dashboard/odin-gfx-dustwall.mjs';
import { windOf } from '../ops/ro-stack/dashboard/odin-weather-drift.mjs';
import { gustBurst, gustTravel } from '../ops/ro-stack/dashboard/odin-gfx-rain.mjs';
import { funnelShape } from '../ops/ro-stack/dashboard/odin-gfx-funnel.mjs';
import { funnelTrips } from '../ops/ro-stack/dashboard/odin-gfx-funnel-path.mjs';
import { VIEW_SPOTS } from '../ops/ro-stack/view-spots.mjs';
import { WONDERS } from '../ops/ro-stack/dashboard/odin-sky-wonders.mjs';
import { createCommandAdmission } from '../ops/ro-stack/command-admission.mjs';
import { COMMAND_TABLE } from '../ops/ro-stack/command-table.mjs';

const ROOT = new URL('../', import.meta.url), DASH = new URL('ops/ro-stack/dashboard/', ROOT), read = p => readFileSync(new URL(p, ROOT), 'utf8').replaceAll('\r\n', '\n');
const MIN = 60e3, FROM = Date.UTC(2026, 11, 29), DAYS = 30, events = [];
for (let t = FROM, seen = new Set(); t < FROM + DAYS * 1440 * MIN; t += 10 * MIN) for (const e of E.eventsAt(t, 0).current) if (!seen.has(e.id)) { seen.add(e.id); events.push(e); }
const flat = v => JSON.stringify(v), mid = e => (e.phases.peak + e.phases.fade) / 2;

async function rules(S, L) { // S：odin-weather-stage、L：odin-weather-live（變異會換成改過的）
  assert.ok(events.length > 200);
  const scheduled = new Set(events.map(e => e.kind)); for (const kind of scheduled) if (!['typhoon', 'noctiluca'].includes(kind)) /* 海上的兩種由海面自己畫：test-g211-typhoon-live.mjs */ assert.ok(S.LOCAL[kind] && (WONDERS.includes(kind) || S.FUNNEL_OF[kind] || kind === 'sandstorm' || ['fog', 'thunder', 'blizzard', 'petals', 'leaves'].includes(kind)), `${kind} 排了卻沒有畫面`);
  // 沒有事件：回傳的就是原來那一份物件；結束之後、別張圖也是
  const map = events[0].map, env = Sky.environment(map, FROM); assert.equal(S.tuned(env, null, FROM), env);
  for (const e of [...events.slice(0, 60), ...events.filter(x => x.kind === 'fog').slice(0, 5)]) {
    if (['typhoon', 'noctiluca'].includes(e.kind)) { const now = Sky.environment(e.map, mid(e)); assert.equal(S.tuned(now, e, mid(e)), now, '海上的兩種：天氣由海面自己疊，這裡不疊第二次'); continue; }
    const base = Sky.environment(e.map, mid(e)), was = flat(base); assert.equal(S.tuned(base, e, e.phases.clear), base, '解除就是原來那一份'); assert.equal(S.tuned(base, e, e.kind === 'meteors' ? e.phases.announce - 1 : e.phases.warn - 4 * MIN), base); // 流星雨預報期就讓開雲
    if (!base.indoor) { const out = S.tuned(base, e, mid(e)); assert.notEqual(out, base); assert.equal(flat(base), was, '不改原來那一份'); for (const [k, v] of Object.entries(out.weather)) if (typeof v === 'number') assert.ok(Number.isFinite(v), k); if (WONDERS.includes(e.kind)) assert.ok(out.weather.rain === 0 && out.weather.snow === 0, `${e.kind} 當地沒有雨雪`); }
    if (['blizzard', 'petals', 'leaves'].includes(e.kind) && !base.indoor) { const at = t => S.tuned(base, e, t).art; assert.equal(at(mid(e)).art, e.kind === 'blizzard' ? 1 : 0); if (e.kind !== 'blizzard') { const w = S.tuned(base, e, mid(e)).weather; assert.equal(w.petal + w.leaf, 0, '會飛的只有 odin-gfx-drift.mjs 那一層'); assert.deepEqual(w.windDir, windOf(e)); assert.ok(at(e.phases.warn + 1).lie[1] < 0.01 && at(e.phases.peak).lie[1] > 0.99 && at(e.phases.clear - 1).lie[1] < 0.01, '慢慢鋪滿、結束前退掉'); } }
    if (e.kind === 'sandstorm') { const gap = t => signedDistance(dustWallAt(S.shaped(e, t, 0), t), [e.view.x + 0.5, e.view.y + 0.5]); assert.ok(Math.abs(gap(e.phases.peak)) < 0.6, '高峰那一刻撞到觀賞點'); for (const s of [10, 20, 40, 70]) assert.ok(Math.abs(gap(e.phases.peak - s * 1e3) - 2 * s) < 1.5, `最後 ${s} 秒每秒走 2 格`); }
    assert.equal(S.eventOn(e.map, mid(e))?.map, e.map); assert.equal(S.eventOn('no_such_map', mid(e)), null);
    // 漏斗／沙牆的進度只會往前，兩頭是空的；離觀賞點夠遠
    if (e.kind === 'sandstorm' || e.kind === 'fog') { let before = -1; for (let t = e.phases.warn; t < e.phases.clear; t += MIN / 2) { const u = S.stageOf(e, t); assert.ok(u >= before && u <= 1); before = u; } assert.equal(S.stageOf(e, e.phases.warn - 1), null); assert.equal(S.stageOf(e, e.phases.clear), null); if (e.kind === 'fog') assert.ok(base.indoor || S.tuned(base, e, mid(e)).weather.fog < 0.02, '海霧期間原本的霧要關掉，不疊兩層'); else if (!e.focus) { const { pos } = S.placeOf(e); assert.ok(Math.hypot(pos[0] - e.view.x - 0.5, pos[1] - e.view.y - 0.5) > 8.9); } }
    // 漏斗：照算好的路線走，只在高峰到減弱之間出現（第一趟前 3 分鐘只有雲盤）；兩趟之間天還是陰的；怪物圖照自己那張圖
    if (S.FUNNEL_OF[e.kind]) { const trips = funnelTrips(e); assert.ok(trips.length >= 1); for (const t of trips) { const now = (t.start + t.end) / 2, a = S.shaped(e, now, 3); assert.deepEqual([a.id, a.start, a.end, a.ground, a.kind], [t.id, t.start, t.end, 3, S.FUNNEL_OF[e.kind]]); }
      const first = trips[0]; assert.equal(S.shaped(e, first.start - first.lead - 1, 0), null); assert.equal(S.shaped(e, trips.at(-1).end, 0), null); if (first.lead) assert.ok(funnelShape(S.shaped(e, first.start - MIN, 0), first.start - MIN).look.down < 0.05, '先有雲盤');
      if (e.kind !== 'dustdevil' && e.strength > 0.5 && !base.indoor) { const w = S.tuned(base, e, mid(e)).weather; assert.ok(w.cloud > 0.9 && w.sunDim < 0.75, `${e.kind} 天空沒有變陰 ${w.cloud} ${w.sunDim}`); }
      if (e.kind === 'tornado' && e.strength > 0.6 && !base.indoor) { const { sky } = S.tuned(base, e, e.phases.peak + MIN).tod, k = sky.map((v, i) => v / base.tod.sky[i]); assert.ok(k[0] < 0.6 && k[0] < k[1] * 0.7 && k[1] < 0.85, `逼近時天空要青綠又更暗 ${k}`); }
      if (e.kind === 'tornado' && !base.indoor) { const { peak, clear } = e.phases, gold = S.tuned(base, e, clear - 2 * MIN), k = gold.tod.sun.map((v, i) => v / base.tod.sun[i]); assert.ok(k[0] > 1.2 && k[2] < 0.75 && gold.weather.sunDim > 0.95 && gold.weather.puddle > 0.5, '散掉之後金光照濕路'); assert.ok(S.tuned(base, e, peak).weather.rain <= Math.max(0.01, base.weather.rain), '漏斗下來雨就停'); } }
    if (e.kind === 'tornado') assert.equal(S.mobList(e.map).length, 4); for (const m of S.mobList(e.map)) assert.ok(m.w > 0.3 && m.h < 2.5 && m.frames[0].every(v => v >= 0 && v <= 1));
    // 看得到的時間才有奇觀
    if (WONDERS.includes(e.kind) && e.kind !== 'meteors') assert.equal(S.wonderOf({ ...e, intensity: 0 }, e.phases.announce, { elev: 40, az: 100, night: 0, cover: 0 }), null);
    const a = S.aimOf(e, mid(e), { elev: 40, az: 100, night: 0, cover: 0 }); assert.ok(Number.isFinite(a.yaw) && a.pitch >= 90 && a.pitch <= 230);
    // 三種狀態與「去不去得了」
    assert.deepEqual([e.phases.announce, mid(e), e.phases.clear - 1].map(t => L.pinState(e, t)), ['soon', e.phases.clear - mid(e) < 4 * MIN ? 'ending' : 'live', 'ending']);
    assert.equal(L.tripFor(e, e.phases.clear, { map: 'x' }), null); const to = V.visitOf(e) ?? { map: 'spot_map', at: [1, 2], action: 'spot' }; assert.equal(V.visitOf(e) === null, /_fild\d/.test(e.map) && !VIEW_SPOTS[e.map], '沒有觀賞區的野外只播報'); if (VIEW_SPOTS[e.map]) assert.ok(VIEW_SPOTS[e.map].spots.some(s => s.x === e.view.x && s.y === e.view.y), '站位就是觀賞區那幾個點'); if (!V.visitOf(e)) assert.equal(L.tripFor(e, mid(e), { map: 'x' }), null, '沒有目的地就不出按鈕'); assert.equal(L.tripFor(e, mid(e), { map: 'x' }, null), null); assert.deepEqual(V.visitOf(e, [e.map]), { map: V.visitMapOf(e.map), at: [e.view.x, e.view.y], action: 'town' }, '填一筆就有；遺跡改飛夢羅克城鎮'); assert.match(L.tripFor(e, mid(e), { map: to.map }, to).why, /已經在/); assert.match(L.tripFor(e, e.phases.announce + 1, { map: 'x' }, to).why, /還沒開始/); if (e.kind !== 'meteors') assert.match(L.tripFor(e, e.phases.warn - 1, { map: 'x' }, to).why, /還沒開始/); else assert.equal(L.tripFor(e, e.phases.warn - 1, { map: 'x' }, to).why === null, Sky.environment(e.map, e.phases.warn - 1).tod.night > 0.75, '流星雨預報期天黑了就能去'); assert.deepEqual(L.tripFor(e, mid(e), { map: 'x' }, to), { text: '飛到現場看', why: null, to });
  }
  assert.equal(S.columnSeen([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, -1, 0, 0, -1, 0], [0, 500], 0, 10, 2), false, '在背後不畫');
}
const load = async (name, from, to) => { // 變異：放在同一個資料夾才找得到它匯入的檔
  const src = readFileSync(new URL(name, DASH), 'utf8').replaceAll('\r\n', '\n'); assert.equal(src.split(from).length, 2, `變異點不是剛好一處：${from}`);
  const file = new URL(`.mutant-${process.pid}-${Math.random().toString(36).slice(2)}.mjs`, DASH); writeFileSync(file, src.replace(from, to)); try { return await import(file.href); } finally { rmSync(file); }
};

void test('畫面規則：只在那張圖、那段時間；不改原來的環境；進度只往前；三種狀態與原因', async () => { await rules(await import('../ops/ro-stack/dashboard/odin-weather-stage.mjs'), await import('../ops/ro-stack/dashboard/odin-weather-live.mjs')); });
void test('沒有接上的時候：environment 逐字相同；接了又拿掉也一樣', async () => {
  const maps = [...new Set(events.map(e => e.map))].slice(0, 30), all = () => maps.map(m => [0, 7, 13].map(h => flat(Sky.environment(m, FROM + h * 3600e3)))).flat(), was = all();
  Sky.tuneEnvironment(env => ({ ...env, wind: 99 })); assert.notDeepEqual(all(), was); Sky.tuneEnvironment(null); assert.deepEqual(all(), was);
});
void test('頁面：伺服器開著就載、關著（或網址自己關）就一個氣象檔都不載；打包檔與首頁也沒有它們', () => {
  const app = read('ops/ro-stack/dashboard/app.js'), at = app.indexOf('let odinWeather = null'), code = app.slice(at, app.indexOf('function showWeatherInEye()', at)); let loads = 0;
  const run = (capabilities, search) => { loads = 0; vm.runInNewContext(`${code.replace("import('./odin-weather-live.mjs')", 'load()')}; applyWeather();`, { chatCapabilities: capabilities, location: { search }, load: () => { loads++; return new Promise(() => {}); }, odinSightWanted: false, weatherPage: {}, console }); return loads; };
  assert.deepEqual([[null, ''], [{}, '?weatherart=1'], [{ weather: { on: 4 } }, ''], [{ weather: { on: 4 } }, '?weatherart=0'], [{ weather: { on: true } }, '?weatherart=1'], [{ weather: { on: 4 } }, '?a=1']].map(a => run(...a)), [0, 0, 1, 0, 0, 1]);
  assert.deepEqual([[{ ships: { on: true } }, ''], [{ ships: { on: 'try' } }, ''], [{ ships: { on: 'try' } }, '?ships=1'], [{ ships: { on: 1 } }, '?ships=1'], [{}, '?ships=1']].map(a => run(...a)), [1, 0, 1, 0, 0], '航班：全開不用帶網址；試搭只有帶 ?ships=1 的看得到');
  const html = read('ops/ro-stack/dashboard/index.html'), preload = read('ops/ro-stack/dashboard/opening-preload.mjs'), stage = read('ops/ro-stack/dashboard/odin-rbl-stage.mjs');
  for (const f of ['odin-weather-live', 'odin-weather-stage', 'odin-weather-news', 'odin-weather-talk', 'odin-sky-wonders', 'odin-gfx-funnel', 'odin-gfx-dustwall']) { assert.ok(!html.includes(f), `首頁載了 ${f}`); assert.ok(!preload.includes(f), `預先下載了 ${f}`); assert.ok(!new RegExp(`^import .*${f}`, 'm').test(stage), `舞台直接載了 ${f}`); }
});
void test('伺服器總開關：預設沒有這個欄位；只認 true', async () => {
  const src = read('ops/ro-stack/dashboard.mjs'); for (const file of ['ops/ro-stack/dashboard.mjs', 'ops/ro-stack/dashboard-read-routes.mjs']) assert.equal(read(file).split('...weatherCapability(account)').length, 2, `${file} 推送與讀取兩條路都要有`); const { ordersForViewer } = await import('../ops/ro-stack/dashboard/odin-weather-orders.mjs'), capability = (settings, account) => vm.runInNewContext(`${/^const weatherCapability = .*$/m.exec(src)[0].replace('const ', 'var ')}\nJSON.stringify(weatherCapability(account))`, { stateSseBroker: { settings }, ordersForViewer, account }); assert.deepEqual([{}, { weatherArt: true }, { weatherArt: 1 }, { ships: true }, { ships: 'try' }].map(s => capability(s)), ['{}', '{"weather":{"on":4}}', '{}', '{"ships":{"on":true}}', '{"ships":{"on":"try"}}']);
  const gate = read('ops/ro-stack/state-sse-rollout.mjs'), broker = read('ops/ro-stack/state-sse.mjs'); for (const s of [gate, broker]) assert.match(s, /weatherArt === true \? \{ weatherArt: true \} : \{\}/);
});
void test('飛到現場：落點只由伺服器排的事件決定；過期、關著、圖對不上都拒絕；一般回城不變', async () => {
  const e = events.find(x => !/_fild\d/.test(x.map)), sent = [];
  const make = view => createCommandAdmission({ capabilities: { read: () => ({ controller: 'SERVER_AGENT', resident: true, rolloutAllowed: true }) }, currentRevision: () => 41, mapRow: (kind, id) => (kind === 'town' && id === e.map ? { landing: { x: 1, y: 2 } } : null), farmProfile: async () => ({}), enqueue: async (_a, _c, _b, payload) => { sent.push(payload); return { ok: true }; }, refuse: (status, code, mark) => Object.assign(new Error(code), { statusCode: status, code, mark }), weatherView: view });
  const row = COMMAND_TABLE.find(r => r.id === 'travel.town'), id = '123e4567-e89b-42d3-a456-000000000001', real = (eid, map) => E.eventsAt(mid(e), 0).current.find(x => x.id === eid && x.map === map)?.view ?? null;
  const press = async (view, body) => { try { await make(view).admitCommandRow(row, { characterId: 7, accountId: 1 }, { mapId: e.map, commandId: id, ...body }); return sent.pop(); } catch (error) { return error.code ?? error.message; } };
  const plain = await press(real, {}); assert.deepEqual([plain.anchorX, plain.anchorY], [1, 2]); const there = await press(real, { weatherEvent: e.id }); assert.deepEqual([there.anchorX, there.anchorY], [e.view.x, e.view.y]);
  assert.deepEqual({ ...there, anchorX: 1, anchorY: 2 }, plain, '只有落點不同'); assert.equal(await press(real, { weatherEvent: 'nope' }), 'WEATHER_EVENT_OVER'); assert.equal(await press(() => null, { weatherEvent: e.id }), 'WEATHER_EVENT_OVER');
  // 沒有 MF_TOWN 的城鎮（夢羅克）：觀賞點不是卡普拉存點，Native 會回 TOWN_DESTINATION_REQUIRED，落點退回存點；觀賞點剛好是存點就照用
  const noFlag = async view => { const sent2 = [], make2 = createCommandAdmission({ capabilities: { read: () => ({ controller: 'SERVER_AGENT', resident: true, rolloutAllowed: true }) }, currentRevision: () => 41, mapRow: (kind, mapId) => (kind === 'town' && mapId === 'morocc' ? { landing: { x: 156, y: 46 }, townFlag: false, saveDestinations: [{ x: 156, y: 46 }, { x: 157, y: 272 }] } : null), farmProfile: async () => ({}), enqueue: async (_a, _c, _b, payload) => { sent2.push(payload); return { ok: true }; }, refuse: (status, code, mark) => Object.assign(new Error(code), { statusCode: status, code, mark }), weatherView: () => view });
    await make2.admitCommandRow(row, { characterId: 7, accountId: 1 }, { mapId: 'morocc', commandId: id, weatherEvent: 'bloodmoon-test' }); return sent2.pop(); };
  const fellBack = await noFlag({ x: 66, y: 73 }); assert.deepEqual([fellBack.anchorX, fellBack.anchorY], [156, 46], '夢羅克觀賞點退回卡普拉存點');
  const atSave = await noFlag({ x: 157, y: 272 }); assert.deepEqual([atSave.anchorX, atSave.anchorY], [157, 272], '觀賞點是存點就照用');
  const text = JSON.parse(read('ops/ro-stack/dashboard/reason-text.json')); assert.ok(flat(text).includes('WEATHER_EVENT_OVER'));
});
void test('私有素材：公開庫只有清單，檔案被忽略；頁面認的索引就是清單那一份', async () => {
  const list = JSON.parse(read('docs/project-control/weather-live-v1-private-assets.json')), { PACK } = await import('../ops/ro-stack/dashboard/odin-weather-live.mjs'); assert.equal(PACK, `/${list.relativeRoot}/${list.pack}`); assert.ok(read('.gitignore').split('\n').includes(`/public/${list.relativeRoot}/`));
  assert.equal(list.files.filter(f => f.path.endsWith('.ogg')).length, 642, '氣象 51 句＋船與飛空艇 14 句各 7 位，登船 75 句、氣象補錄 112 句各一位'); for (const f of list.files) assert.ok(f.path.includes(`.${f.sha256.slice(0, 16)}.`), '檔名帶雜湊＝可以快取一年'); assert.ok(existsSync(new URL('scripts/build-weather-pack.mjs', ROOT)));
  assert.ok(list.files.some(f => `/${list.relativeRoot}/${f.path}` === MOB_SHEET.url), '怪物拼圖的檔名對得上清單');
  const { variantOf } = await import('../ops/ro-stack/dashboard/odin-weather-news.mjs'), v = { voice_id: 'a', audio: 'x.ogg', starts: [0], ready: true }; assert.equal(variantOf({ lines: [{ text: '好', variants: [v] }] }, '好', 'a'), v, '打包的索引只有內嵌 starts、沒有 timing，也要有聲音');
});
void test('變異：每一條都抓得到', async () => {
  const S = 'odin-weather-stage.mjs', L = 'odin-weather-live.mjs', list = [
    [S, 'if (!(q > 0)) return env;', ''], [S, "...Object.fromEntries(WONDERS.map(k => [k, ['clear', {}]]))", "...Object.fromEntries(WONDERS.map(k => [k, ['snow', {}]]))"], [S, 'e.map === map && (LOCAL[e.kind] || SEA[e.kind])', '(LOCAL[e.kind] || SEA[e.kind])'], [S, 'weather = { ...env.weather }', 'weather = env.weather'],
    [S, 'ms < e.phases.warn || ms >= e.phases.clear ? null : lerpAt', 'lerpAt'], [S, 'stormWeather(weather, storm)', '{ sunDim: 0.9 }'], [S, '(storm?.dark ?? 0)', '0'], [S, 'const RUSH = 75e3', 'const RUSH = 300e3'], [S, 'mix(weather.sunDim, 1, gold)', 'weather.sunDim'], [S, 'out.art = { art: lie ? 0 : q,', 'out.art = { art: 0,'], [S, 'petal: 0 }', '}'], [S, 'ms < t.end) ?? null', 'ms < t.end + 9e4) ?? null'], [S, 'ms >= t.start - t.lead', 'ms >= t.start'], [S, "fog: ['cloudy', { fog: 0,", "fog: ['cloudy', { fog: 0.6,"], [S, 'return !out.includes(n);', 'return true;'], [L, "ms >= p.fade || p.clear - ms < ENDING_MS ? 'ending'", "ms >= p.clear ? 'ending'"], [L, "ms < e.phases.warn && !early(e, ms) ? `", "false ? `"], [L, 'state.map === to.map ?', 'false ?'], [L, ' || !to) return null', ') return null'],
  ];
  for (const [file, from, to] of list) { const m = await load(file, from, to), other = await import(`../ops/ro-stack/dashboard/${file === S ? L : S}`); await assert.rejects(rules(...(file === S ? [m, other] : [other, m])), undefined, `沒抓到：${from}`); }
});
void test('日蝕照實錄：全食 3 分鐘、來時 45 秒、去時 15 秒，其餘是細月牙；全食那句台詞只在全黑時對', async () => {
  const { eclipseState } = await import('../ops/ro-stack/dashboard/odin-sky-wonders.mjs'), S = await import('../ops/ro-stack/dashboard/odin-weather-stage.mjs');
  let e = null; for (let c = E.cycleAt(Date.UTC(2026, 11, 29)); !e; c++) e = E.cycleEvents(c).find(x => x.kind === 'eclipse');
  const { warn, peak, fade, clear } = e.phases, at = ms => E.intensityAt(e, ms) / e.strength, line = V.LINES.find(l => l.when === 'total'), near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);
  for (const [ms, v] of [[warn, 0], [peak - 45e3, 0.9], [peak, 1], [peak + 170e3, 1], [peak + 195e3, 0.9], [fade, 0.7], [clear, 0]]) near(at(ms), v);
  for (let ms = warn; ms < peak; ms += 5e3) assert.ok(at(ms + 5e3) >= at(ms)); for (let ms = peak + 60e3; ms < clear; ms += 5e3) assert.ok(at(ms + 5e3) <= at(ms));
  assert.ok(eclipseState(at(peak + 60e3)).sky < 0.15 && eclipseState(at(peak + 200e3)).sky > 0.4, '細月牙時天是亮的');
  assert.deepEqual([peak - 1, peak, peak + 179e3, peak + 181e3].map(ms => E.lineFits(line, e, ms)), [false, true, true, false]);
  const w = ms => S.wonderOf({ ...e, intensity: E.intensityAt(e, ms) }, ms, { elev: 45, az: 180, night: 0, cover: 0 }).leaving; assert.deepEqual([w(peak + 60e3), w(peak + 185e3)], [false, true], '月亮從另一邊離開');
});

void test('落葉只在陣風裡往前跑，風停就停', () => {
  for (let t = 0; t < 600; t += 0.1) { const d = gustTravel(t + 0.1) - gustTravel(t); assert.ok(d >= -1e-9 && d < 0.8, `${t} 秒跳了 ${d} 格`); if (!gustBurst(t) && !gustBurst(t + 0.1)) assert.ok(d < 0.01); }
  assert.ok(Math.abs(gustTravel(600) - 420) < 1e-6);
});

void test('雷暴：閃電照時刻表畫、中間只暗一半；雲裡的只亮一側；平常那個打雷停下來', async () => {
  const { BOLT, boltGlow, boltVertices, installBolt } = await import('../ops/ro-stack/dashboard/odin-gfx-bolt.mjs'), { STORM } = await import('../ops/ro-stack/dashboard/odin-weather-storm.mjs'); assert.equal(BOLT.ms, STORM.flash, '時刻表和畫面同一個長度');
  let low = 1; for (let t = 50; t < 190; t += 5) low = Math.min(low, boltGlow(t)); assert.ok(low >= 0.45, '中間只暗一半'); assert.equal(boltGlow(BOLT.ms), 0);
  const drawn = [], glow = [], gl = new Proxy({}, { get: (_, k) => (/^[A-Z0-9_]+$/.test(String(k)) ? k : (...a) => { if (k === 'drawArrays') drawn.push(a[2]); if (k === 'uniform4f' && a[0] === 'uS') glow.push(a[2]); return k === 'getUniformLocation' ? a[1] : k.startsWith('create') || k.startsWith('get') ? {} : undefined; }) }), heard = [];
  const bolt = installBolt({ gl, glState: { on: {}, blend: [1, 0, 1, 0], program: null, depthMask: true, unit: 0, tex2d: new Map() }, WebGL: { createShaderProgram: () => ({}) } }), id = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -60, 1];
  const frame = (kind, more = {}) => { drawn.length = glow.length = 0; return bolt.frame({ strike: { id: kind, kind, at: 1000, x: 0, y: 30, seed: 7 }, now: 1050, view: id, proj: id, groundAt: () => 0, center: [0, 0], sound: d => heard.push(d), ...more }); };
  assert.equal(bolt.frame({ strike: null, now: 1, view: id, proj: id, groundAt: () => 0 }), 0); assert.equal(drawn.length, 0, '沒有閃電＝一個指令都不送');
  for (const kind of ['near', 'far']) { assert.equal(frame(kind), 2); assert.deepEqual(drawn, [6, boltVertices]); } assert.equal(frame('cloud'), 1); assert.deepEqual(drawn, [6]); frame('cloud'); assert.equal(heard.length, 3, '一道只響一次'); frame('near'); const [full] = glow; frame('near', { calm: true }); assert.equal(glow[0], full / 2, '減少動態減半');
  assert.equal(readFileSync(new URL('../ops/ro-stack/dashboard/odin-gfx.mjs', import.meta.url), 'utf8').includes('&& !env.ownThunder ? plan.tier : -1'), true);
});

void test('飛到現場：全部地點逐一查，出按鈕的一定飛得到（2026-12-31 夢羅克血月）', () => {
  // 彩虹橋飛得到的圖：有 MF_TOWN 的城鎮（任意落點）、夢羅克（沒有 MF_TOWN，落點退回存點）、觀賞區野外。清單外的一律不出按鈕
  const flyable = new Set(['alberta', 'prontera', 'payon', 'geffen', 'einbroch', 'amatsu', 'louyang', 'gonryun', 'morocc', ...V.WILD_VIEWS]);
  for (const [place, spots] of Object.entries(V.PLACES)) for (const s of spots) {
    if (s.todo) continue; // todo 不排，不會出按鈕
    const to = V.visitOf({ map: s.map, view: { x: s.view[0], y: s.view[1] } });
    if (/_fild\d/.test(s.map) && !V.WILD_VIEWS.includes(s.map)) { assert.equal(to, null, `${place} ${s.map} 沒有觀賞區不出按鈕`); continue; }
    assert.ok(to && flyable.has(to.map), `${place} ${s.map} 飛去 ${to?.map}，彩虹橋到不了`);
  }
  assert.equal(V.visitMapOf('moc_ruins'), 'morocc', '遺跡改飛夢羅克城鎮');
  assert.equal(V.visitOf({ map: 'moc_ruins', view: { x: 161, y: 67 } }).map, 'morocc');
});
