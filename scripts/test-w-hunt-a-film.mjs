// G8L-211 W-HUNT-a (I-75; control ruling 2): the rainbow-bridge farm press on the page.
// - The travel film starts only on Native's pushed frame carrying stage 'travel'; the 202 never starts it (START / SUPPLY: no film).
// - The wait ends on the arv under closedThrough (FARM_STARTED / FARM_BLOCKED) or REJECTED; I-75 was a v1 press that Native
//   parked in standby and the page waited forever. The real app.js functions run against the real browser CommandBus.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { playerPageSource } from './lib/player-page-source.mjs';

const app = playerPageSource();
const sources = ['state-delta.js', 'command-tracking.js', 'state-delta-commands.js'].map(file =>
  readFileSync(new URL('../ops/ro-stack/dashboard/' + file, import.meta.url), 'utf8'));
const CID = 7, ID = '123e4567-e89b-42d3-a456-000000000001';
const FARM = { action: 'world_map_teleport', payload: { intentVersion: 2, kind: 'farm' } };
const slice = (name, kind = 'function') => {
  const start = app.indexOf(`\n${kind} ${name}(`);
  assert.ok(start >= 0, `app.js has ${name}`);
  let depth = 0, i = app.indexOf('{', app.indexOf(')', start));
  for (; i < app.length; i += 1) { if (app[i] === '{') depth += 1; else if (app[i] === '}' && --depth === 0) break; }
  return app.slice(start, i + 1);
};

function page() {
  const status = { textContent: '' };
  const context = { setTimeout: () => 0, clearTimeout() {}, setInterval: () => { throw new Error('interval'); }, AbortController, Error, Number,
    Promise, fetch: () => { throw new Error('the press never reads'); } };
  context.globalThis = context;
  for (const source of sources) vm.runInNewContext(source, context);
  const bus = context.StateDelta.createCommandBus({ setTimer: () => 0, clearTimer() {} });
  context.StateDelta.commands = bus;
  let state = null, frameSeq = 0;
  const client = context.StateDelta.createDeltaClient({ apply(partial) { state = { ...state, ...partial }; }, fullState() {}, reconnect() {}, getState: () => state });
  Object.assign(context, { lastState: { character: { charId: CID } }, pushedStateWaiters: new Set(), $: () => status,
    appCommandScope: () => ({ isCurrent: () => true }), pushedPlayerView: () => ({ currentMap: 'prontera', phase: 'IDLE' }),
    worldMapTravelLifetime: new AbortController() });
  vm.runInNewContext([slice('worldMapFarmRoute'), slice('worldMapFarmRouteText'), slice('waitForWorldMapAuthority', 'async function'),
    'this.worldMapFarmRoute = worldMapFarmRoute; this.worldMapFarmRouteText = worldMapFarmRouteText; this.waitForWorldMapAuthority = waitForWorldMapAuthority;'].join('\n'), context);
  const full = fields => client.handle('full', { cid: CID, epoch: 'e', seq: ++frameSeq, f: { phase: 'IDLE', mode: 'STANDBY', resident: true, ...fields } });
  const delta = fields => client.handle('delta', { cid: CID, epoch: 'e', seq: ++frameSeq, f: fields });
  const push = (status, reasonCode = null, extra = {}) => bus.deliver({ command: { commandId: ID, charId: CID, ...FARM, status, reasonCode, ...extra } });
  return { context, bus, full, delta, push, status };
}
const flush = () => new Promise(resolve => setImmediate(resolve));

test('the 202 starts no film; the pushed frame with stage travel starts it once; START and SUPPLY never do', async () => {
  for (const [route, stage, filmExpected] of [['TRAVEL', 'travel', true], ['START', undefined, false], ['SUPPLY', undefined, false]]) {
    const p = page(), signal = new AbortController().signal;
    let films = 0, routed = null;
    p.full({ closedThrough: 99 });
    const filmed = p.context.worldMapFarmRoute(ID, CID, signal, () => { films += 1; }, row => { routed = row; });
    p.push('QUEUED', null, { seq: 100 }); // the 202 view
    await flush();
    assert.equal(films, 0, '202 is not a film signal');
    p.push('CONFIRMED', null, { seq: 100, receipt: { route }, ...(stage ? { stage } : {}) });
    p.push('CONFIRMED', null, { seq: 100, receipt: { route }, ...(stage ? { stage } : {}) });
    await flush();
    assert.equal(films, filmExpected ? 1 : 0, route);
    assert.equal(filmed(), filmExpected, route);
    assert.equal(routed?.receipt?.route, route, 'the routed receipt reaches the page');
  }
});

test('a final row never starts the film, even one that still carries stage travel', async () => {
  const p = page(), signal = new AbortController().signal;
  let films = 0;
  p.full({ closedThrough: 99 });
  const filmed = p.context.worldMapFarmRoute(ID, CID, signal, () => { films += 1; }, () => {});
  p.push('QUEUED', null, { seq: 100 });
  p.push('REJECTED', 'WORLD_MAP_BUSY', { seq: 100, stage: 'travel' });
  await flush();
  assert.equal(films, 0);
  assert.equal(filmed(), false);
});

test('route text is plain Chinese and never an English code', () => {
  const p = page(), text = p.context.worldMapFarmRouteText;
  assert.equal(text({ receipt: { route: 'TRAVEL' } }, '蘇克拉特沙漠'), '正在前往 蘇克拉特沙漠，抵達後自動開始掛機');
  assert.equal(text({ receipt: { route: 'START' } }, 'X'), '已在 X，正在開始掛機');
  assert.equal(text({ receipt: { route: 'SUPPLY' } }, 'X'), '已保留 X，正在完成補給並等待返程掛機');
  assert.equal(text({ routeReason: 'NEXT_DESTINATION_SET', receipt: { nextMap: 'x' } }, 'X'), '補給完成後會前往 X');
  for (const value of [text({ receipt: { route: 'TRAVEL' } }, 'X'), text({ routeReason: 'NEXT_DESTINATION_SET' }, 'X')])
    assert.equal(/[A-Z_]{4,}/.test(value), false, value);
});

test('I-75: Native routes the farm press, then FARM_BLOCKED under closedThrough ends the wait with the reason', async () => {
  const p = page();
  p.full({ closedThrough: 99 });
  p.push('QUEUED', null, { seq: 100 });
  const waiting = p.context.waitForWorldMapAuthority(() => false, 30000, { commandId: ID, charId: CID }, new AbortController().signal);
  let outcome = null;
  waiting.then(() => { outcome = 'resolved'; }, error => { outcome = error.message; });
  p.push('CONFIRMED', null, { seq: 100, receipt: { route: 'TRAVEL' }, stage: 'travel' });
  await flush();
  assert.equal(outcome, null, 'the route receipt is not the end of the press');
  p.delta({ closedThrough: 100, arv: { cmd: ID, st: 'FARM_BLOCKED', rc: 'FARM_MAP_LEVEL_TOO_LOW' } });
  await flush();
  assert.equal(outcome, 'FARM_MAP_LEVEL_TOO_LOW', 'the wait ends with Native\'s reason (the page shows it through the one reason table)');
});

test('NEXT_DESTINATION_UNCHANGED answers the press at once (it never enters closedThrough)', async () => {
  const p = page();
  p.full({ closedThrough: 99 });
  p.push('QUEUED', null, { seq: 100 });
  const waiting = p.context.waitForWorldMapAuthority(() => false, 30000, { commandId: ID, charId: CID }, new AbortController().signal);
  let outcome = null;
  waiting.then(() => { outcome = 'resolved'; }, error => { outcome = error.message; });
  p.push('CONFIRMED', 'NEXT_DESTINATION_UNCHANGED', { seq: 100 });
  await flush();
  assert.equal(outcome, '補給完成後會前往原本選擇的掛機地圖');
});

test('selectWorldMap farm submit: no film or route text from the 202 result; the old Web-decided reasons are gone', () => {
  const submit = slice('selectWorldMap', 'async function');
  const farm = submit.slice(submit.indexOf("api('/api/grind-target'") - 2000, submit.indexOf("api('/api/grind-target'") + 3000);
  assert.match(farm, /worldMapFarmRoute\(commandId, charId, travelSignal,/);
  const afterPost = farm.slice(farm.indexOf("api('/api/grind-target'"));
  const film = afterPost.indexOf('worldMapTravelPresentation.preflightAccepted');
  assert.equal(film, -1, 'preflightAccepted runs only from the stage-travel callback, never after the 202');
  for (const old of ['WORLD_MAP_FARM_START_QUEUED', 'WORLD_MAP_SUPPLY_QUEUED', "result.reason === 'ALREADY_ON_TARGET_MAP'"])
    assert.equal(farm.includes(old), false, old);
});

test('D9: a go-farm press inside the teleport cooldown counts it down on the page, from the pushed receipt only', () => {
  const p = page(), { context } = p, HUNT = 'a23e4567-e89b-42d3-a456-000000000009'; let at = 0, every = null, cleared = 0;
  const box = [], home = { append: node => { node.isConnected = true; box.push(node); } };
  Object.assign(context, { $: selector => (selector === '#game .combat-window' ? home : null),
    setInterval: fn => { every = fn; return 5; }, clearInterval: id => { if (id === 5) { every = null; cleared += 1; } },
    document: { createElement: () => ({ setAttribute() {}, isConnected: false, textContent: '', remove() { this.isConnected = false; box.splice(box.indexOf(this), 1); } }) },
    performance: { now: () => at }, roServerTime: { serverMs: 1_000_000, localMs: 0 } });
  let view = { currentMap: 'prontera', phase: 'IDLE' }; context.pushedPlayerView = () => view;
  vm.runInNewContext(`let closeFarmWait = () => {};\n${slice('showFarmWait')}\nStateDelta.commands.subscribe(showFarmWait);`, context);
  let n = 0; const press = (receipt, extra = {}) => p.bus.deliver({ command: { commandId: HUNT.slice(0, -1) + (++n), charId: CID, action: 'hunt', status: 'ACCEPTED', reasonCode: null, stage: 'travel', receipt, ...extra } });
  const words = () => box.map(node => node.textContent), wait = { route: 'TRAVEL', map: 'prt_fild08', cooldownUntil: 1040 }, state = next => { view = next; for (const waiter of [...context.pushedStateWaiters]) waiter(); };
  press({ route: 'TRAVEL', map: 'prt_fild08' }); press({ route: 'START', map: 'prontera', cooldownUntil: 1040 }); press(wait, { charId: CID + 1 }); press(wait, { status: 'REJECTED' });
  assert.deepEqual(words(), [], '沒有冷卻、不用傳送、別的角色、被拒絕：不出字'); assert.equal(every, null, '也不留計時');
  press(wait); assert.deepEqual(words(), ['傳送冷卻中\n40 秒後自動前往']);
  state({ currentMap: 'prontera', phase: 'AUTO_FARM' }); at = 15_000; every(); assert.deepEqual(words(), ['傳送冷卻中\n25 秒後自動前往'], '用伺服器時鐘在本機數');
  press(wait); assert.equal(box.length, 1, '再按一次不會疊兩塊');
  at = 40_000; every(); assert.deepEqual(words(), [], '時間到就收'); assert.equal(every, null); assert.equal(context.pushedStateWaiters.size, 0);
  at = 0; view = { currentMap: 'prontera', phase: 'AUTO_FARM' }; press(wait); state({ currentMap: 'prt_fild08', phase: 'AUTO_FARM' }); assert.deepEqual(words(), [], '換了圖馬上收，不等下一秒');
  view = { currentMap: 'prontera', phase: 'AUTO_FARM' }; press(wait); state({ currentMap: 'prontera', phase: 'IDLE' }); assert.deepEqual(words(), [], '停止掛機就收'); assert.equal(every, null); assert.ok(cleared >= 3);
});
