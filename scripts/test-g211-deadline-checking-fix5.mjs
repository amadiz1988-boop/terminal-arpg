// G8L-211 W2 fix5（審查 rv-w2-fix34 MAJOR-1、MAJOR-2、MINOR-4；中控決定「指令期限到不回滾」，連線鐵律 8）。
// MAJOR-1：fix4 漏了轉蛋抽取／兌換（15 秒到就停聽、要玩家手動查）、服務入口（停止 12 秒／進入 90 秒到判失敗）、回世界樹
//   （75 秒到判失敗）。改成同一個共用函式：期限到顯示「結果確認中」、不回滾、不判失敗，同一個指令繼續等推送；沒有推送通道才照舊。
//   靜態守門：前端任何帶期限的指令等待都要走共用函式，避免之後再漏。
// MAJOR-2：道具期限後才被拒時，整包背包回到點擊當下的快照（等待期間推送來的其他格被蓋掉）。改成只撤銷被拒那一筆的樂觀顯示，
//   其餘照推送狀態。這裡把 app.js 的道具流程原樣抽出來跑（不是比對字串）。
// MINOR-4：期限後才到的結果不 GET 整包（refresh 0 次）要有行為測試保護。
// 計時器全部用假的；不真的等 7～90 秒。
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import * as commandWait from '../ops/ro-stack/dashboard/command-wait.mjs';
import { ServiceEntrySession } from '../ops/ro-stack/dashboard/service-entry-session.mjs';
import { createHubReturn, HUB_RETURN_MESSAGES } from '../ops/ro-stack/dashboard/world-tree-return.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import { ITEM_ACTIONS } from '../ops/ro-stack/command-table.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const dash = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const read = (name) => readFileSync(new URL(name, dash), 'utf8');
const CHECKING = '結果確認中';
const flush = async (n = 8) => { for (let i = 0; i < n; i += 1) await new Promise((resolve) => setImmediate(resolve)); };
const within = (promise, ms = 1000) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(`等待超過 ${ms} ms 沒有結束`)), ms).unref())]);
function fakeTimers() {
  const timers = new Map(); let next = 1;
  return { timers, setTimer: (fn, ms) => { const t = next++; timers.set(t, { fn, ms }); return t; }, clearTimer: (t) => timers.delete(t),
    fire(ms = null) { const all = [...timers].filter(([, v]) => ms === null || v.ms === ms); for (const [t] of all) timers.delete(t); for (const [, { fn }] of all) fn(); return all.length; } };
}
const busCtx = { setTimeout, clearTimeout, AbortController };
busCtx.globalThis = busCtx;
loadDashboardCore({files: ['state-delta'], autoRequires: false, context: busCtx});
const fakeBus = () => { const t = fakeTimers(); return { t, bus: busCtx.StateDelta.createCommandBus({ setTimer: t.setTimer, clearTimer: t.clearTimer }) }; };
const memory = () => { const m = new Map(); return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };

// ---------- MAJOR-1：共用函式 ----------
test('M1-0 共用：waitJoinPastDeadline 期限到呼叫 onDeadline 一次、不結束，之後推送到才結束；不再排計時器', async () => {
  assert.equal(typeof commandWait.waitJoinPastDeadline, 'function', 'command-wait.mjs 要提供 waitJoinPastDeadline');
  const { t, bus } = fakeBus(); let deadlines = 0, done = false;
  const join = commandWait.waitJoinPastDeadline(bus, 'c-1', (command) => command?.status === 'CONFIRMED',
    { charId: 7, timeoutMs: 5000, onDeadline: () => { deadlines += 1; } });
  void join.then(() => { done = true; });
  await flush();
  assert.equal(t.fire(5000), 1); await flush();
  assert.equal(deadlines, 1); assert.equal(done, false, '期限到不結束');
  assert.equal(t.timers.size, 0, '期限後不再排計時器');
  bus.deliver({ command: { commandId: 'c-1', charId: 7, status: 'CONFIRMED' } });
  assert.equal((await within(join)).command.status, 'CONFIRMED');
});

test('M1-0b 共用：期限到時畫面範圍已不在（isCurrent false）→ 回 null、不顯示確認中；沒有推送通道 → 立刻 null', async () => {
  const { t, bus } = fakeBus(); let deadlines = 0;
  const join = commandWait.waitJoinPastDeadline(bus, 'c-2', () => false, { charId: 7, timeoutMs: 5000, isCurrent: () => false, onDeadline: () => { deadlines += 1; } });
  await flush(); t.fire();
  assert.equal(await within(join), null); assert.equal(deadlines, 0);
  const wait = commandWait.waitPastDeadline(bus, 'c-3', { timeoutMs: 5000, isCurrent: () => false, onDeadline: () => { deadlines += 1; } });
  await flush(); t.fire();
  assert.equal(await within(wait), null); assert.equal(deadlines, 0);
  assert.equal(await commandWait.waitJoinPastDeadline(null, 'c-4', () => true, { timeoutMs: 1 }), null);
});

// ---------- MAJOR-1：服務入口 ----------
const enterId = '923e4567-e89b-42d3-a456-426614174000', stopId = '933e4567-e89b-42d3-a456-426614174000';
const hubReceipt = { operation: 'SERVICE_ENTER', status: 'CONFIRMED', commandId: enterId, serviceKind: 'KAFRA', npcName: '#G8L_HubStorage',
  targetMap: 'g8l_hub', originMap: 'g8l_hub', entryMode: 'SAME_MAP', x: 20, y: 18, travelMode: 'HUB_DIRECT', ready: true, resultingRevision: 51 };
const kafraSnapshot = { charId: 7, accountId: 8, revision: 51, consistent: true, available: true, map: 'g8l_hub',
  service: { npc: '#G8L_HubStorage', map: 'g8l_hub', storageMenuIndex: 1 }, inventory: [], storage: [] };
const enterRow = (status, extra = {}) => ({ commandId: enterId, charId: 7, action: 'service_enter', status, reasonCode: null,
  expectedRevision: 50, resultingRevision: null, confirmedAt: null, receipt: null, ...extra });
// server: the ownership row as the server has it when it is ahead of the push (every mode change there also advances the revision).
function entryHarness({ agentMode = 'PERSISTENT_IDLE', server = { agentMode, revision: 50 } } = {}) {
  const { t, bus } = fakeBus();
  globalThis.StateDelta = { commands: bus };
  const reads = [], sent = [], states = [], storage = memory();
  const request = async (path, options) => {
    reads.push(`${options?.method ?? 'GET'} ${path}`);
    if (path === '/api/ro/agents/7/ownership')
      return { ownership: { charId: 7, owner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', agentEnabled: true, ...server } };
    if (path === '/api/automation') return { command: { commandId: stopId, charId: 7, action: 'stop_farm', status: 'QUEUED', reasonCode: null } };
    if (path === '/api/ro/agents/7/ownership/commands' && options?.method === 'POST') {
      const body = JSON.parse(options.body); sent.push(body);
      if (body.expectedRevision !== server.revision) throw Object.assign(new Error('stale_revision'), { status: 409, data: { error: 'stale_revision', admission: 'refused' } });
      return { command: { ...enterRow('QUEUED'), commandId: body.commandId } };
    }
    if (path === '/api/kafra') return kafraSnapshot;
    throw new Error(`unexpected read ${path}`);
  };
  const ids = agentMode === 'SERVICE_FAILED' ? [stopId, enterId] : [enterId];
  const session = new ServiceEntrySession({ request, storage, newId: () => ids.shift(), update: (state, detail) => states.push([state, detail]) });
  bus.observe(7, 'full', { map: 'g8l_hub', mode: agentMode, rev: 50, owner: 'SERVER_AGENT', own: 'SERVER_AGENT', resident: true });
  return { t, bus, session, reads, sent, ids, states, storage };
}

test('M1-1 服務入口：90 秒期限到沒有結果 → 顯示確認中（CHECKING），不判失敗、保留指令；之後推送 CONFIRMED 照常開服務', async () => {
  const h = entryHarness();
  let done = false;
  const entering = h.session.enter('KAFRA', 7, async () => 'ended');
  void entering.then(() => { done = true; });
  await flush();
  assert.equal(h.t.fire(90000), 1, '90 秒期限');
  await flush();
  assert.equal(done, false, '期限到不結束');
  assert.equal(h.session.state, 'CHECKING');
  assert.ok(!h.states.some(([state]) => state === 'ERROR'), '不判失敗');
  assert.equal(JSON.parse(h.storage.getItem('service-entry-pending-7')).commandId, enterId, '不回滾：保留同一筆指令');
  assert.equal(h.t.timers.size, 0, '期限後不再排計時器');
  h.bus.observe(7, 'delta', { mode: 'SERVICE_INTERACTION', rev: 51 });
  h.bus.deliver({ command: enterRow('CONFIRMED', { resultingRevision: 51, receipt: hubReceipt, confirmedAt: 1 }) });
  assert.equal(await within(entering), true);
  assert.equal(h.session.state, 'READY');
  assert.deepEqual(h.reads, ['POST /api/ro/agents/7/ownership/commands'], '新進場不讀服務快照');
});

test('M1-2 服務入口：期限後才被拒 → 顯示原因並釋放指令；期限後換頁（detach）→ 晚到的結果沒有副作用', async () => {
  const h = entryHarness();
  const entering = h.session.enter('KAFRA', 7, async () => 'ended');
  await flush(); h.t.fire(90000); await flush();
  h.bus.deliver({ command: enterRow('REJECTED', { reasonCode: 'SERVICE_ENTRY_COMBAT_RESTRICTED' }) });
  assert.equal(await within(entering), false);
  assert.deepEqual(h.states.at(-1), ['ERROR', 'SERVICE_ENTRY_COMBAT_RESTRICTED']);
  assert.equal(h.storage.getItem('service-entry-pending-7'), null);
  const g = entryHarness();
  const left = g.session.enter('KAFRA', 7, async () => 'ended');
  await flush(); g.t.fire(90000); await flush();
  g.session.detach();
  const before = g.states.length;
  g.bus.observe(7, 'delta', { mode: 'SERVICE_INTERACTION', rev: 51 });
  g.bus.deliver({ command: enterRow('CONFIRMED', { resultingRevision: 51, receipt: hubReceipt, confirmedAt: 1 }) });
  assert.equal(await within(left), false);
  assert.equal(g.states.length, before, '換頁後晚到的結果不更新畫面');
  assert.ok(!g.reads.includes('GET /api/kafra'), '也不讀服務資料');
});

test('M1-2b 服務入口：期限前就換頁（detach）→ 期限到不顯示確認中、不再等，結束且沒有副作用', async () => {
  const h = entryHarness();
  const entering = h.session.enter('KAFRA', 7, async () => 'ended');
  await flush();
  h.session.detach();
  const before = h.states.length;
  h.t.fire(90000);
  assert.equal(await within(entering), false);
  assert.equal(h.states.length, before, '換頁後不顯示確認中');
  assert.equal(h.bus.pending?.().length ?? 0, 0, '不留觀察者');
});

test('M1-2c 服務入口：同一筆指令的結果列卻是別的角色／動作 → 立刻判不符，不等期限、不進入確認中', async () => {
  const h = entryHarness();
  const entering = h.session.enter('KAFRA', 7, async () => 'ended');
  await flush();
  h.bus.deliver({ command: { ...enterRow('ACCEPTED'), charId: 8 } });
  assert.equal(await within(entering), false);
  assert.deepEqual(h.states.at(-1), ['ERROR', 'SERVICE_RECEIPT_MISMATCH']);
  assert.ok(!h.states.some(([state]) => state === 'CHECKING'), '不進入確認中');
});

test('M1-3 服務入口（先解除 SERVICE_FAILED）：停止指令 12 秒期限到 → 確認中、不判失敗；之後推送停止完成才送進入指令', async () => {
  const h = entryHarness({ agentMode: 'SERVICE_FAILED' });
  let done = false;
  const entering = h.session.enter('KAFRA', 7, async () => 'ended');
  void entering.then(() => { done = true; });
  await flush();
  assert.equal(h.t.fire(12000), 1, '停止指令 12 秒期限');
  await flush();
  assert.equal(done, false);
  assert.equal(h.session.state, 'CHECKING');
  assert.ok(!h.states.some(([state]) => state === 'ERROR'), '不判 SERVICE_PREVIOUS_FAILURE_UNRESOLVED');
  h.bus.deliver({ command: { commandId: stopId, charId: 7, action: 'stop_farm', status: 'CONFIRMED', reasonCode: null, resultingRevision: 50 } });
  h.bus.observe(7, 'delta', { mode: 'PERSISTENT_IDLE', rev: 50 });
  await flush();
  assert.ok(h.reads.includes('POST /api/ro/agents/7/ownership/commands'), '停止完成後送進入指令');
  h.bus.observe(7, 'delta', { mode: 'SERVICE_INTERACTION', rev: 51 });
  h.bus.deliver({ command: enterRow('CONFIRMED', { resultingRevision: 51, receipt: hubReceipt, confirmedAt: 1 }) });
  assert.equal(await within(entering), true);
});

test('M1-3b 服務入口：推送還是待機、伺服器已是服務失敗（版本多一）→ 伺服器拒收、寫出原因、不留指令也不卡住；推送到了再按就照常解除並進場', async () => {
  const h = entryHarness({ server: { agentMode: 'SERVICE_FAILED', revision: 51 } });
  h.ids.splice(0, 1, '953e4567-e89b-42d3-a456-426614174000', stopId, enterId);
  assert.equal(await within(h.session.enter('KAFRA', 7, async () => 'ended')), false);
  assert.deepEqual(h.states.at(-1), ['ERROR', 'stale_revision']);
  assert.deepEqual(h.reads, ['POST /api/ro/agents/7/ownership/commands', 'GET /api/ro/agents/7/ownership'], '只送一次、只問一次，沒有扣款或別的指令');
  assert.equal(h.sent[0].expectedRevision, 50);
  assert.equal(h.storage.getItem('service-entry-pending-7'), null, '拒收的指令不留著');
  assert.equal(h.t.timers.size, 0, '不再等'); assert.equal(h.session.busy, false, '可以再按');
  h.bus.observe(7, 'delta', { mode: 'SERVICE_FAILED', rev: 51 });
  const again = h.session.enter('KAFRA', 7, async () => 'ended');
  await flush();
  h.bus.deliver({ command: { commandId: stopId, charId: 7, action: 'stop_farm', status: 'CONFIRMED', reasonCode: null, resultingRevision: 51 } });
  h.bus.observe(7, 'delta', { mode: 'PERSISTENT_IDLE', rev: 51 });
  await flush();
  h.bus.observe(7, 'delta', { mode: 'SERVICE_INTERACTION', rev: 52 });
  h.bus.deliver({ command: enterRow('CONFIRMED', { expectedRevision: 51, resultingRevision: 52, receipt: { ...hubReceipt, resultingRevision: 52 }, confirmedAt: 1 }) });
  assert.equal(await within(again), true);
  assert.equal(h.sent.at(-1).expectedRevision, 51);
});

test('M1-3c 服務入口：現行 Native 服務失敗就回待機、版本多一 → 推送還沒到也只多問一次，換新指令照常進場，玩家看不到錯誤', async () => {
  const h = entryHarness({ server: { agentMode: 'PERSISTENT_IDLE', revision: 51 } });
  h.ids.splice(0, 1, stopId, enterId);
  const entering = h.session.enter('KAFRA', 7, async () => 'ended');
  await flush();
  assert.deepEqual(h.sent.map(body => [body.commandId, body.expectedRevision]), [[stopId, 50], [enterId, 51]]);
  h.bus.observe(7, 'delta', { mode: 'SERVICE_INTERACTION', rev: 52 });
  h.bus.deliver({ command: enterRow('CONFIRMED', { expectedRevision: 51, resultingRevision: 52, receipt: { ...hubReceipt, resultingRevision: 52 }, confirmedAt: 1 }) });
  assert.equal(await within(entering), true);
  assert.ok(!h.states.some(([state]) => state === 'ERROR'));
});

test('M1-4 服務入口：沒有推送通道時沒有東西可等 → 照舊明確逾時（玩家手動核對）', async () => {
  const h = entryHarness();
  delete globalThis.StateDelta;
  assert.equal(await within(h.session.enter('KAFRA', 7, async () => 'ended')), false);
  assert.deepEqual(h.states.at(-1), ['ERROR', 'SERVICE_ENTRY_WAIT_TIMEOUT']);
});

test('M1-5 服務入口畫面：CHECKING 顯示「結果確認中」並維持傳送鎖', () => {
  const source = read('service-entry.mjs');
  assert.ok(/state === 'CHECKING' \? COMMAND_OUTCOME_TEXT\.CHECKING/.test(source), String(/state === 'CHECKING' \? COMMAND_OUTCOME_TEXT\.CHECKING/));
});

// ---------- MAJOR-1：回世界樹 ----------
const hubRequestId = '943e4567-e89b-42d3-a456-426614174000';
function hubHarness() {
  const { t, bus } = fakeBus();
  const log = [], storage = memory(), calls = [];
  let held = true;
  const lock = { claim: () => ({}), owns: () => held, release() { log.push('RELEASE'); } };
  const overlay = { show(text) { log.push(`SHOW:${text}`); }, hide() { log.push('HIDE'); } };
  const request = async (path, options) => {
    calls.push(path);
    if (path === '/api/ro/agents/7/controller') return { liveStatus: { fresh: true, map: 'prt_fild08' }, agentMode: 'AUTO_FARM' };
    if (path === '/api/world-map-teleport' && options?.method === 'POST')
      return { reason: 'WORLD_MAP_TELEPORT_QUEUED', command: { commandId: hubRequestId, charId: 7, action: 'stop_farm', status: 'QUEUED', reasonCode: null } };
    throw new Error(`unexpected read ${path}`);
  };
  const hub = createHubReturn({ request, overlay, notify: (text) => log.push(`NOTE:${text}`), results: bus, lock,
    newId: () => hubRequestId, storage });
  bus.observe(7, 'full', { map: 'prt_fild08', mode: 'AUTO_FARM', rev: 40 });
  return { t, bus, hub, log, storage, calls, drop: () => { held = false; } };
}

test('M1-6 回世界樹：75 秒期限到 → 傳送畫面改顯示「結果確認中」、不判失敗、不放鎖；之後推送抵達才結束', async () => {
  const h = hubHarness();
  let done = false;
  const run = h.hub.run(7);
  void run.then(() => { done = true; });
  await flush();
  assert.equal(h.t.fire(75000), 1, '75 秒期限');
  await flush();
  assert.equal(done, false, '期限到不結束');
  assert.ok(h.log.includes(`SHOW:${CHECKING}`), h.log.join(','));
  assert.ok(!h.log.includes('HIDE') && !h.log.includes('RELEASE'), '不收傳送畫面、不放鎖');
  assert.ok(!h.log.some((x) => x.includes(HUB_RETURN_MESSAGES.HUB_RETURN_TIMEOUT)), '不顯示逾時失敗');
  assert.equal([...h.storage.m.values()].filter((v) => v.includes(hubRequestId)).length, 1, '保留同一筆指令');
  h.bus.observe(7, 'full', { map: 'g8l_hub', mode: 'PERSISTENT_IDLE', rev: 42 });
  assert.deepEqual(await within(run), { status: 'ARRIVED' });
  assert.deepEqual(h.log.slice(-3), [`NOTE:${HUB_RETURN_MESSAGES.ARRIVED}`, 'HIDE', 'RELEASE'], '抵達後才收傳送畫面、放鎖');
  assert.deepEqual(h.calls, ['/api/ro/agents/7/controller', '/api/world-map-teleport'], '沒有多讀');
});

test('M1-7 回世界樹：期限後才被拒 → 顯示原因、清掉指令', async () => {
  const h = hubHarness();
  const run = h.hub.run(7);
  await flush(); h.t.fire(75000); await flush();
  h.bus.deliver({ command: { commandId: hubRequestId, charId: 7, action: 'world_map_teleport', status: 'REJECTED', reasonCode: 'WORLD_MAP_BUSY' } });
  const result = await within(run);
  assert.equal(result.status, 'FAILED'); assert.equal(result.reason, 'WORLD_MAP_BUSY');
  assert.equal([...h.storage.m.keys()].length, 0);
});

// ---------- MAJOR-1：轉蛋＋守門 ----------
test('M1-8 轉蛋抽取／兌換：期限到走共用 waitPastDeadline，顯示「結果確認中」並繼續等；不再直接 commands.wait 帶期限', () => {
  const gacha = read('poc/gacha-v1/app.js');
  assert.ok(!/StateDelta\?\.commands\?\.wait\(/.test(gacha), '不直接呼叫 commands.wait');
  assert.ok(/import \{[^}]*waitPastDeadline[^}]*\} from '\.\.\/\.\.\/command-wait\.mjs'/.test(gacha), String(/import \{[^}]*waitPastDeadline[^}]*\} from '\.\.\/\.\.\/command-wait\.mjs'/));
  assert.match(gacha, /const pendingResult = waitPastDeadline\(commandResults\(\), intent\.body\.commandId, \{timeoutMs: 15000,/);
  assert.ok(gacha.indexOf('const pendingResult = waitPastDeadline') < gacha.indexOf('const command = await pendingResult'), '原 ID 先掛觀察者再等待終態');
  assert.doesNotMatch(gacha, /await client\.submit\(/, 'POST headers/body 不得擋住觀察者');
  assert.ok(/onDeadline: \(\) => \{ late = true; busy = false; client\.expirePending\?\.\(\); transactionMessage = COMMAND_OUTCOME_TEXT\.CHECKING; renderPages\(\); \}/.test(gacha), '期限停止忙碌、記住過期並繼續等待白話終態');
});

// 守門：所有消費端指令等待（.wait／.waitJoin／waitForCommand，含 timeoutMs:null）都要走共用函式；
// 只有匯流排及共用等待核心可使用裸等，拍賣不再例外。
const SHARED = new Set(['command-wait.mjs', 'command-tracking.js', 'state-delta-commands.js', 'state-delta.js']);
const rawCommandWaits = (source) => [...source.matchAll(/(?:\.wait|\.waitJoin|\bwaitForCommand)\s*(?:\?\.)?\s*\(/g)]
  .map((match) => source.slice(match.index, match.index + 90).replace(/\s+/g, ' '));
function frontendSources(dir = new URL('.', dash), prefix = '') {
  const out = [];
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const url = new URL(name, dir);
    if (statSync(url).isDirectory()) out.push(...frontendSources(new URL(`${name}/`, dir), `${prefix}${name}/`));
    else if (/\.(m?js)$/.test(name)) out.push(`${prefix}${name}`);
  }
  return out;
}
test('M1-9 守門：所有消費端指令等待含無期限觀察者都走共用函式（拍賣無例外）', () => {
  const offenders = [];
  for (const file of frontendSources()) {
    if (SHARED.has(file)) continue;
    for (const call of rawCommandWaits(read(file))) offenders.push(`${file}: ${call}`);
  }
  assert.deepEqual(offenders, []);
});
test('M1-9b 守門本身：裸等不因 null 期限、短 id 名稱或省略 options 漏檢', () => {
  for (const call of ['bus.wait(id, {timeoutMs: null})', 'bus.waitJoin(id, predicate, {timeoutMs: null})',
    'waitForCommand(bus, id, {timeoutMs: null})', 'bus.wait(id, {timeoutMs: 30000})', 'bus.wait(id)',
    'bus?.wait?.(id, {timeoutMs: null})', 'bus.waitJoin (id, predicate, {timeoutMs: null})']) {
    assert.equal(rawCommandWaits(call).length, 1, call);
  }
});

// ---------- MAJOR-2／MINOR-4：app.js 道具流程原樣抽出來跑 ----------
const app = playerPageSource();
function slice(name) {
  const start = app.search(new RegExp(`^(?:async )?function ${name}\\(`, 'm'));
  assert.ok(start >= 0, `app.js 找不到 ${name}`);
  return braces(start);
}
function braces(start) {
  let i = app.indexOf('{', app.indexOf(')', start)), depth = 0;
  for (; i < app.length; i += 1) { if (app[i] === '{') depth += 1; else if (app[i] === '}' && --depth === 0) break; }
  return app.slice(start, i + 1);
}
const dblclickStart = app.indexOf("document.addEventListener('dblclick', async (event) => {");
const dblclick = braces(dblclickStart) + ');';
function itemHarness(inventory) {
  const t = fakeTimers();
  const ctx = { AbortController, console, Map, Set, Promise, Object, Number, Boolean, String, JSON, Math, Array, Error, performance };
  ctx.globalThis = ctx;
  ctx.setTimeout = (fn, ms) => t.setTimer(fn, ms);
  ctx.clearTimeout = (id) => t.clearTimer(id);
  runInNewContext(read('item-optimistic.js'), ctx);
  loadDashboardCore({files: ['state-delta', 'command-tracking', 'state-delta-commands'], autoRequires: false, context: ctx});
  const nodes = new Map();
  const node = (s) => { if (!nodes.has(s)) nodes.set(s, { textContent: '' }); return nodes.get(s); };
  let handler = null, ids = 0;
  const posts = [];
  Object.assign(ctx, {
    GhostIslandItemActions: Object.freeze([...ITEM_ACTIONS]),
    $: node, document: { addEventListener: (type, fn) => { if (type === 'dblclick') handler = fn; } },
    lastState: { character: { charId: 7 }, inventory, equipment: [] }, inventoryItems: [], inventoryLoading: false, inventoryItemClickTimer: null,
    optimisticItemActions: new Map(), pendingItemCommands: new Set(), pushedStateWaiters: new Set(), nonConsumableTravelItemIds: new Set(), localizedItemDisplayName: item => item.name ?? '',
    itemCommandObservers: new Map(), // fix9: the item click registers an observer per commandId
    statCommandQueue: [], skillCommandProjections: new Map(), statAuthoritativeState: null, statCharacterId: null,
    statCommandQueueLimit: 8,
    taken: false, stateStreamSession: { isTaken: () => ctx.taken },
    equipmentSlotBits: [[2, 'right_hand']], selectedCardBinId: null, selectedCardItemKey: null, selectedCardInventoryIndex: null,
    refreshes: 0, refresh() { ctx.refreshes += 1; }, renderInventory() {}, shownEquipment: [], setEquipment(character, list) { ctx.shownEquipment = list; },
    closeCardArtPreview() {}, openCardMergeDialog() {}, selectedCardIdentity: () => ({ itemKey: '', binId: null, inventoryIndex: null }),
    beginExperienceTrace: () => null, markExperienceRequest() {}, markExperienceAuthoritative() {}, settleExperienceTrace: async () => {},
    playCombatSound() {}, authoritativePositionOf: () => null, authoritativePositionChanged: () => false,
    characterCommandMeta: () => ({ commandId: `cmd-${++ids}`, charId: 7 }),
    api: async (path, options) => { const body = JSON.parse(options.body); posts.push(body); return { commandId: body.commandId, charId: 7, action: `${body.action}_item`, status: 'ACCEPTED', reasonCode: null }; },
  });
  const names = ['appCommandLaneFull', 'resetAppCommandScope', 'appCommandScope', 'deliverAppCommand', 'rejectAppCommand', 'hasInventoryIdentity', 'inventoryMatchesIdentity', 'inventoryIdentityKey', 'nodeInventoryIdentity', 'itemEquipmentEntry',
    'equippedItemEntries', 'setInventory', 'setItemActionNotice', 'confirmItemAction'];
  runInNewContext(`let appCommandController = null, appCommandCharId = null, appCommandPageHidden = false;\n${names.map(slice).join('\n')}\n${dblclick}`, ctx);
  ctx.setInventory(inventory);
  const press = async (itemKey, action, category = 'equipment') => {
    const item = { dataset: { blockedReason: '', action, itemKey, binId: '', inventoryIndex: '', category, name: '' }, textContent: '',
      classList: { add() {}, remove() {} } };
    const run = handler({ target: { closest: () => item } });
    await flush();
    return run;
  };
  // Mirrors applyPushed: the pushed inventory is the base, the pending projections go on top, then the pushed waiters run.
  const push = (next) => {
    ctx.lastState = { ...ctx.lastState, inventory: next, equipment: next.filter((i) => i.category === 'equipment' && i.equipped) };
    ctx.setInventory(ctx.lastState.inventory);
    ctx.setEquipment(ctx.lastState.character, ctx.optimisticItemActions.size ? ctx.equippedItemEntries() : ctx.lastState.equipment);
    for (const waiter of [...ctx.pushedStateWaiters]) waiter();
  };
  const result = (commandId, status, reasonCode = null) =>
    ctx.StateDelta.commands.deliver({ command: { commandId, charId: 7, action: 'equip_item', status, reasonCode, confirmedAt: 1 } });
  return { ctx, t, press, push, result, posts, notice: () => node('#itemNotice').textContent };
}
const potion = (amount) => ({ itemKey: 'p', binId: 1, itemId: 501, amount, category: 'consumable', equipped: false });
const sword = (equipped = false) => ({ itemKey: 's', binId: 2, itemId: 1101, amount: 1, category: 'equipment', equipped, equipTarget: 2, equipMask: equipped ? 2 : 0 });
const herb = { itemKey: 'h', binId: 3, itemId: 507, amount: 3, category: 'consumable', equipped: false };
const shown = (h, key) => h.ctx.inventoryItems.find((i) => i.itemKey === key) ?? null;

test('M2-1 重現：穿裝 7 秒後才被拒 → 只撤銷那件裝備；等待期間推送來的藥水數量、新撿到的道具都保留（不整包回到點擊當下）', async () => {
  const h = itemHarness([potion(10), sword(false)]);
  const run = h.press('s', 'equip');
  await flush();
  assert.equal(shown(h, 's').equipped, true, '送出即樂觀顯示');
  assert.equal(h.t.fire(7000), 1, '道具 7 秒期限'); await flush();
  assert.equal(h.notice(), CHECKING);
  h.push([potion(7), sword(false), herb]); // 期限後：自動喝藥、撿到新道具；那件裝備仍未穿上
  await flush();
  assert.equal(shown(h, 's').equipped, true, '結果未到前維持樂觀顯示');
  h.result(h.posts[0].commandId, 'REJECTED', 'slot_conflict');
  await within(run);
  assert.equal(shown(h, 's').equipped, false, '被拒的那件回到未穿');
  assert.equal(shown(h, 'p')?.amount, 7, '藥水照推送（7），不回到點擊當下的 10');
  assert.ok(shown(h, 'h'), '期限後撿到的道具還在');
  assert.equal(h.ctx.lastState.inventory.find((i) => i.itemKey === 'p').amount, 7, 'lastState 也照推送');
  assert.ok(h.ctx.lastState.inventory.some((i) => i.itemKey === 'h'));
  assert.ok(!h.ctx.shownEquipment.some((e) => e.itemKey === 's'), '裝備欄沒有那件');
  assert.equal(h.notice(), '這個部位已穿著其他裝備，請先卸下原本的裝備');
  assert.equal(h.ctx.refreshes, 0, 'MINOR-4：期限後才到的結果不 GET 整包');
});

test('M2-2 同時在途：喝藥先確認、穿裝後被拒 → 藥水保留確認值、裝備回未穿、期間的新道具保留', async () => {
  const h = itemHarness([potion(10), sword(false)]);
  const drink = h.press('p', 'use', 'consumable');
  const wear = h.press('s', 'equip');
  await flush();
  h.push([potion(9), sword(false)]); // 喝藥的那格推送到
  h.result(h.posts[0].commandId, 'CONFIRMED'); // R3：本 commandId 的結果才是喝藥確認
  await within(drink);
  assert.equal(shown(h, 'p').amount, 9);
  assert.equal(h.ctx.lastState.inventory.find((i) => i.itemKey === 's').equipped, false, '確認別筆時不把穿裝的樂觀顯示寫進推送狀態');
  h.t.fire(7000); await flush();
  h.push([potion(9), sword(false), herb]);
  h.result(h.posts[1].commandId, 'REJECTED', 'class_restricted');
  await within(wear);
  assert.equal(shown(h, 's').equipped, false);
  assert.equal(shown(h, 'p').amount, 9);
  assert.ok(shown(h, 'h'));
});

test('M2-3 MINOR-4：期限後才由本 commandId 的結果確認 → 那格照推送，不 GET 整包', async () => {
  const h = itemHarness([potion(10), sword(false)]);
  const run = h.press('s', 'equip');
  await flush(); h.t.fire(7000); await flush();
  h.push([potion(10), sword(true)]);
  h.result(h.posts[0].commandId, 'CONFIRMED');
  assert.equal(await within(run), undefined);
  assert.equal(shown(h, 's').equipped, true);
  assert.equal(h.notice(), '已穿上 道具');
  assert.equal(h.ctx.refreshes, 0);
});

test('M2-4 送出失敗（POST 被拒）也只撤銷那一筆，其他推送狀態不動；畫面顯示伺服器原字', async () => {
  const h = itemHarness([potion(10), sword(false)]);
  // fix11 (review10 M4): the server's own sentence is what the player reads when its code is not in the shared table.
  h.ctx.api = async () => { h.push([potion(8), sword(false), herb]); throw Object.assign(new Error('背包剛更新，請再操作一次'), {status: 409, code: 'inventory_changed_by_server', payload: {error: '背包剛更新，請再操作一次', code: 'inventory_changed_by_server', admission: 'refused'}}); };
  await within(h.press('s', 'equip'));
  assert.equal(shown(h, 's').equipped, false);
  assert.equal(shown(h, 'p').amount, 8);
  assert.ok(shown(h, 'h'));
  assert.equal(h.notice(), '背包剛更新，請再操作一次');
});

test('M2-4b 伺服器回的原因碼在共用對照表內 → 顯示對照表的白話字（不是英文碼）', async () => {
  const h = itemHarness([potion(10), sword(false)]);
  h.ctx.api = async () => { throw Object.assign(new Error('revision_conflict'), {status: 409, code: 'revision_conflict', payload: {error: 'revision_conflict', code: 'revision_conflict', admission: 'refused'}}); };
  await within(h.press('s', 'equip'));
  assert.equal(shown(h, 's').equipped, false);
  assert.equal(h.notice(), '角色狀態剛更新，請再按一次');
});

test('M4 補給中被拒：顯示伺服器的「補給中，完成後再操作」，不是通用字', async () => {
  const h = itemHarness([potion(10), sword(false)]);
  h.ctx.api = async () => { throw Object.assign(new Error('補給中，完成後再操作'), {status: 409, code: 'SUPPLY_IN_PROGRESS', payload: {error: '補給中，完成後再操作', code: 'SUPPLY_IN_PROGRESS', admission: 'refused'}}); };
  await within(h.press('s', 'equip'));
  assert.equal(shown(h, 's').equipped, false, '被拒就撤銷那一格');
  assert.equal(h.notice(), '補給中，完成後再操作');
});

test('M4 伺服器只回英文碼、表內也沒有 → 通用白話字，畫面不出現英文代碼', async () => {
  const h = itemHarness([potion(10), sword(false)]);
  h.ctx.api = async () => { throw Object.assign(new Error('SOME_INTERNAL_CODE'), {status: 409, code: 'SOME_INTERNAL_CODE', payload: {error: 'SOME_INTERNAL_CODE', code: 'SOME_INTERNAL_CODE', admission: 'refused'}}); };
  await within(h.press('s', 'equip'));
  assert.equal(h.notice(), '伺服器拒絕了這次道具操作');
});

test('M3 寫入前就確定的 503（帶 admission 欄位）= 拒絕：收尾、撤銷那一格、顯示原因', async () => {
  const h = itemHarness([potion(10), sword(false)]);
  h.ctx.api = async () => { throw Object.assign(new Error('背包資料尚未就緒，請稍後再試'), {status: 503, code: 'INVENTORY_INDEX_UNAVAILABLE', payload: {error: '背包資料尚未就緒，請稍後再試', code: 'INVENTORY_INDEX_UNAVAILABLE', admission: 'refused'}}); };
  await within(h.press('s', 'equip'));
  assert.equal(shown(h, 's').equipped, false);
  assert.equal(h.notice(), '背包資料尚未就緒，請稍後再試');
});

test('M3 沒有 admission 欄位的失敗（代理 502、503、連 4xx）= 結果未定：不撤銷、繼續等推送', async () => {
  for (const [status, payload] of [[502, {error: '<html>'}], [503, {error: '背包資料尚未就緒，請稍後再試', code: 'INVENTORY_INDEX_UNAVAILABLE'}], [409, {error: 'x', code: 'revision_conflict'}]]) {
    const h = itemHarness([potion(10), sword(false)]);
    h.ctx.api = async () => { throw Object.assign(new Error(payload.error), {status, code: payload.code ?? payload.error, payload}); };
    const run = h.press('s', 'equip');
    await flush();
    assert.equal(shown(h, 's').equipped, true, `${status}: 沒有欄位就不能說被拒絕，維持樂觀顯示`);
    assert.equal(h.notice(), '結果未定，繼續等候伺服器推送', String(status));
    h.ctx.resetAppCommandScope(); await run.catch(() => {});
  }
});

test('M2-5 期限後只先收到 CONFIRMED 列（那格推送還沒到）→ 收掉等待；背包照最新推送，不寫回推定值、不從背包消失、不 GET 整包；推送到才變', async () => {
  const h = itemHarness([potion(10), sword(false)]);
  const run = h.press('s', 'equip');
  await flush(); h.t.fire(7000); await flush();
  h.result(h.posts[0].commandId, 'CONFIRMED');
  await within(run);
  assert.equal(shown(h, 's')?.equipped, false, 'R3：沒有推送就不寫回');
  assert.equal(h.ctx.lastState.inventory.find((i) => i.itemKey === 's')?.equipped, false);
  assert.equal(shown(h, 'p').amount, 10);
  assert.equal(h.notice(), '已穿上 道具');
  assert.equal(h.ctx.refreshes, 0);
  h.push([potion(10), sword(true)]);
  assert.equal(shown(h, 's')?.equipped, true, '之後的推送照常顯示');
  assert.equal(h.ctx.lastState.inventory.find((i) => i.itemKey === 's')?.equipped, true);
});

test('M2-6 背包世代由推送蓋到每一格（state-delta.js inv 投影，P-EQUIP），確認後下一個操作不會因舊世代被拒', async () => {
  const h = itemHarness([{ ...potion(10), inventoryGeneration: 15 }, { ...sword(false), inventoryGeneration: 15 }]);
  const run = h.press('s', 'equip');
  await flush();
  h.push([{ ...potion(10), inventoryGeneration: 16 }, { ...sword(true), inventoryGeneration: 16 }]);
  h.result(h.posts[0].commandId, 'CONFIRMED');
  await within(run);
  assert.deepEqual(h.ctx.lastState.inventory.map((i) => [i.itemKey, i.inventoryGeneration]), [['p', 16], ['s', 16]]);
  assert.deepEqual(h.ctx.inventoryItems.map((i) => [i.itemKey, i.inventoryGeneration]), [['p', 16], ['s', 16]]);
});
