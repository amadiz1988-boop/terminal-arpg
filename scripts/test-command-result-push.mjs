// G8L-211 W2-A（指令結果推送合約 v0.4 §7、§2、§12.1）：Web 伺服器端過渡版。
// F1 收到 PA_RESULT 後推出 CONFIRMED／REJECTED command frame；F3 relay R1＋commandSource；F7 在途名單不綁 viewer、
// dashboard 重啟後 GET 重新登記；收據白名單（TP 一律 null、Kafra 用 JSON_REMOVE＋rx）；L5 配點 UNKNOWN_CLOSED；
// 成本：0 人看 0 讀取、每次 wake 每個角色最多 1 次查詢、沒有計時器。不連 DB、不連 Native。
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {EventEmitter} from 'node:events';
import {FakeTransport, full} from './g211-notify-fixtures.mjs';

const load = async (env, path) => { try { return await import(process.env[env] ?? path); } catch (error) { return {missing: String(error?.message ?? error)}; } };
const push = await load('G211_CMD_PUSH', '../ops/ro-stack/command-result-push.mjs');
const outcome = await load('G211_CMD_OUTCOME', '../ops/ro-stack/dashboard/command-outcome.mjs');
const {PaNotifyRelay} = await import(process.env.G211_RELAY ?? '../ops/ro-stack/pa-notify-relay.mjs');
const {StateSseBroker} = await import(process.env.G211_STATE_SSE ?? '../ops/ro-stack/state-sse.mjs');
const stat = await import(process.env.G211_STAT_QUEUE ?? '../ops/ro-stack/persistent-agent/stat-command-queue.mjs');
const dashboardSource = readFileSync(new URL(process.env.G211_DASHBOARD ?? '../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const need = () => assert.equal(push.missing, undefined, `command-result-push.mjs 不存在：${push.missing}`);

const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const STORAGE_KEYS = ['inventoryBefore', 'inventoryAfter', 'storageBefore', 'storageAfter', 'reconciliation'];

// Fake DB: answers the ids named in the statement (and the char filter when present). It always returns the raw
// result_json, so the JS side of the receipt whitelist is what these tests exercise; the SQL text is checked separately.
function fakeDb() {
  const rows = new Map(), calls = [];
  let gate = null;
  const sql = async (statement) => {
    calls.push(statement);
    if (gate) await gate;
    const ids = [...statement.matchAll(/'([0-9a-f]{8}-[0-9a-f-]{27})'/g)].map((m) => m[1]);
    const cid = /c\.char_id=(\d+)/.exec(statement)?.[1];
    return ids.map((id) => rows.get(id)).filter((r) => r && (!cid || String(r.charId) === cid)).map((r) => [
      r.commandId, r.charId, r.action, r.expectedRevision ?? 1, r.status, r.reasonCode ?? '', r.resultingRevision ?? '',
      r.confirmedAt ?? '', Buffer.from(r.resultJson ?? '', 'utf8').toString('hex').toUpperCase(),
    ].join('\t')).join('\n');
  };
  return {rows, calls, sql, hold() { let open; gate = new Promise((r) => { open = r; }); return () => { gate = null; open(); }; }};
}
const row = (n, fields) => ({commandId: ID(n), charId: 7, action: 'service_enter', status: 'ACCEPTED', ...fields});

function rig({now = {t: 1_000_000}, settings = {}} = {}) {
  const db = fakeDb();
  const transport = new FakeTransport(), relay = new PaNotifyRelay({transport, clock: () => now.t});
  transport.up();
  const broker = new StateSseBroker({relay, clock: () => now.t, heartbeatMs: 600000, changeCheckMs: 600000,
    loadState: async () => ({status: 200, body: {character: {charId: 7}}}), log() {}});
  broker.applySettings({delta: true, safetyNetMs: 5000, ...settings});
  const viewer = (characterId = 7) => {
    const response = Object.assign(new EventEmitter(), {writes: [], writeHead() {}, write(x) { this.writes.push(String(x)); return true; }, end() { this.writableEnded = true; }});
    broker.subscribe({response, accountId: 1, characterId, optIn: true, token: `page.${characterId}.${Math.random().toString(36).slice(2)}`, sessionHash: 's'});
    return response;
  };
  const make = (options = {}) => push.createCommandResultPush({sql: db.sql, broker, clock: () => now.t, log() {}, ...options});
  return {db, now, transport, relay, broker, viewer, make, push: make(),
    close() { for (const v of [...broker.viewers]) broker.close(v); relay.stop(); }};
}
const events = (response, name) => response.writes.map((block) => block.split('\n')).filter((lines) => lines.includes(`event: ${name}`))
  .map((lines) => JSON.parse(lines.find((l) => l.startsWith('data: ')).slice(6)));

test('F1: PA_RESULT_V2 之後推出恰好 1 筆 CONFIRMED command frame（格式符合 §2.1）', async () => {
  need();
  const h = rig();
  try {
    const v = h.viewer();
    assert.equal(h.push.register(7, ID(1), 'service_enter'), true);
    h.db.rows.set(ID(1), row(1, {expectedRevision: 64, status: 'CONFIRMED', resultingRevision: 66, confirmedAt: 1792208772782,
      resultJson: JSON.stringify({operation: 'SERVICE_ENTER', status: 'CONFIRMED', commandId: ID(1), serviceKind: 'MERCHANT'})}));
    await h.push.wake({characterId: 7});
    const got = events(v, 'command');
    assert.equal(got.length, 1);
    const frame = got[0];
    assert.equal(frame.v, 1); assert.equal(frame.t, 'command'); assert.equal(frame.cid, 7); assert.equal(frame.characterId, 7);
    assert.equal(frame.aid, 1); assert.equal(typeof frame.ts, 'number'); assert.equal(frame.mt, 1792208772782);
    assert.ok(!('seq' in frame) && !('controller' in frame) && !('snapshot' in frame) && !('rt' in frame));
    assert.deepEqual(Object.keys(frame.command).sort(), ['action', 'charId', 'commandId', 'confirmedAt', 'expectedRevision', 'reasonCode', 'receipt', 'resultingRevision', 'status']);
    assert.deepEqual({...frame.command, receipt: undefined}, {commandId: ID(1), charId: 7, action: 'service_enter', status: 'CONFIRMED',
      reasonCode: null, expectedRevision: 64, resultingRevision: 66, confirmedAt: 1792208772782, receipt: undefined});
    assert.equal(frame.command.receipt.serviceKind, 'MERCHANT');
    // Terminal: removed, so a later wake costs nothing.
    const calls = h.db.calls.length;
    await h.push.wake({characterId: 7});
    assert.equal(h.db.calls.length, calls);
    assert.equal(events(v, 'command').length, 1);
  } finally { h.close(); }
});

test('F1: REJECTED 帶原因推出；ACCEPTED(NULL) 不推；PROGRESS 每變一次推一次；UNCERTAIN 推出但保留觀察', async () => {
  need();
  const h = rig();
  try {
    const v = h.viewer();
    h.push.register(7, ID(2), 'service_enter');
    h.db.rows.set(ID(2), row(2, {status: 'ACCEPTED'}));
    await h.push.wake({characterId: 7});
    assert.equal(events(v, 'command').length, 0, 'QUEUED→ACCEPTED(NULL) 不推');
    h.db.rows.set(ID(2), row(2, {status: 'REJECTED', reasonCode: 'SERVICE_ENTRY_ACTIVITY_BUSY'}));
    await h.push.wake({characterId: 7});
    assert.deepEqual(events(v, 'command').map((f) => [f.command.status, f.command.reasonCode]), [['REJECTED', 'SERVICE_ENTRY_ACTIVITY_BUSY']]);

    const kafra = (status, reasonCode) => row(3, {action: 'service_storage_deposit', status, reasonCode, resultJson: JSON.stringify({operation: 'DEPOSIT', sourceIndex: 3})});
    h.push.register(7, ID(3), 'service_storage_deposit');
    for (const [status, reason] of [['ACCEPTED', 'STORAGE_EXECUTING'], ['ACCEPTED', 'STORAGE_EXECUTING'], ['ACCEPTED', 'STORAGE_SAVE_PENDING'], ['CONFIRMED', null]]) {
      h.db.rows.set(ID(3), kafra(status, reason));
      await h.push.wake({characterId: 7});
    }
    assert.deepEqual(events(v, 'command').filter((f) => f.command.commandId === ID(3)).map((f) => f.command.reasonCode ?? f.command.status),
      ['STORAGE_EXECUTING', 'STORAGE_SAVE_PENDING', 'CONFIRMED'], '同一個 (status, reason) 只推一次');

    h.push.register(7, ID(4), 'service_refine_item');
    h.db.rows.set(ID(4), row(4, {action: 'service_refine_item', reasonCode: 'REFINE_RESULT_UNKNOWN'}));
    await h.push.wake({characterId: 7});
    assert.equal(h.push.has(7, ID(4)), true, 'UNCERTAIN 不是終態，名單保留');
    h.db.rows.set(ID(4), row(4, {action: 'service_refine_item', status: 'CANCELLED', reasonCode: 'REFINE_RESULT_UNKNOWN'}));
    await h.push.wake({characterId: 7});
    assert.deepEqual(events(v, 'command').filter((f) => f.command.commandId === ID(4)).map((f) => f.command.status), ['ACCEPTED', 'CANCELLED']);
    assert.equal(h.push.has(7, ID(4)), false);
  } finally { h.close(); }
});

test('F1: dashboard 接線：PA_RESULT 接到推送、INSERT 之前登記、瀏覽器路徑回 command view、內部呼叫者用 readOwnershipCommand', () => {
  assert.match(dashboardSource, /persistentAgentResultWake\.listen\(\(hint\) => (?:\{[\s\S]{0,200}?)?void commandResultPush\.wake\(hint\)/);
  const queue = dashboardSource.slice(dashboardSource.indexOf('async function queueOwnershipCommand('));
  const register = queue.indexOf('commandResultPush.register(charId, commandId, action)');
  assert.ok(register > 0 && register < queue.indexOf('await sql(buildAgentCommandInsertSql('), 'INSERT 之前登記');
  assert.match(dashboardSource, /ownershipCommandMatch\[1\]\);\s*return json\(response, 200, \{\s*command: await getOwnershipCommandView\(/);
  assert.match(dashboardSource, /\/api\/character-reset-command[\s\S]{0,500}await getOwnershipCommandView\(account, charId, commandId\)/);
  assert.match(dashboardSource, /async function readOwnershipCommand\(account, charId, commandId\)/);
});

test('F3: commandSource=both 時，awaitingFull／gone／換 epoch 期間的 Native command frame 仍轉送', () => {
  const transport = new FakeTransport(), relay = new PaNotifyRelay({transport, commandSource: 'both'});
  const got = [];
  relay.onEvent((event) => { if (event.type === 'command') got.push(event); });
  relay.subscribe(7, 'tok');
  const command = (n) => ({v: 1, t: 'command', cid: 7, epoch: 'e1', command: {commandId: ID(n), charId: 7, status: 'CONFIRMED'}});
  transport.emit(command(1)); // no full yet: awaitingFull
  transport.emit(full(1));
  transport.emit({v: 1, t: 'gone', cid: 7, epoch: 'e1', seq: 2});
  transport.emit(command(2)); // gone
  transport.emit({...command(3), epoch: 'e2'}); // another Native instance than the mirror
  assert.deepEqual(got.map((e) => e.command.commandId), [ID(1), ID(2), ID(3)]);
  assert.equal(got[0].cid, 7);
});

test('F3: R1 只看格式，不合格 drop 並計數、不斷線；commandSource=web（預設）丟掉 Native frame', () => {
  const transport = new FakeTransport(), relay = new PaNotifyRelay({transport, commandSource: 'native'});
  const got = [];
  relay.onEvent((event) => { if (event.type === 'command') got.push(event); });
  relay.subscribe(7, 'tok');
  transport.emit(full(1));
  const base = {v: 1, t: 'command', cid: 7, epoch: 'e1'};
  const good = {commandId: ID(1), charId: 7, status: 'REJECTED', reasonCode: 'X'};
  for (const bad of [{...good, commandId: 'not-a-uuid'}, {...good, charId: 8}, {...good, charId: '7'}, {...good, status: 'BOGUS'}, {...good, receipt: {pad: 'x'.repeat(4096)}}])
    transport.emit({...base, command: bad});
  transport.emit({...base, v: 2, command: good});
  assert.equal(got.length, 0);
  assert.equal(relay.metrics.droppedCommands, 6);
  assert.ok(relay.channels.has(7), '不合格的 frame 不會斷線');
  transport.emit({...base, command: good});
  assert.equal(got.length, 1);

  const webTransport = new FakeTransport(), web = new PaNotifyRelay({transport: webTransport});
  const webGot = [];
  web.onEvent((event) => { if (event.type === 'command') webGot.push(event); });
  web.subscribe(7, 'tok');
  webTransport.emit(full(1));
  webTransport.emit({...base, command: good});
  assert.equal(web.commandSource, 'web');
  assert.equal(webGot.length, 0);
  assert.equal(web.metrics.droppedCommands, 1);
  web.setCommandSource('both');
  webTransport.emit({...base, command: good});
  assert.equal(webGot.length, 1);
});

test('F3: rollout 的 commandSource 經 broker 傳到 relay；不認得的值當 web', () => {
  const transport = new FakeTransport(), relay = new PaNotifyRelay({transport});
  const broker = new StateSseBroker({relay, loadState: async () => ({status: 200, body: {}}), log() {}});
  broker.applySettings({delta: true, commandSource: 'both'});
  assert.equal(relay.commandSource, 'both'); assert.equal(broker.settings.commandSource, 'both');
  broker.applySettings({delta: true, commandSource: 'nope'});
  assert.equal(relay.commandSource, 'web'); assert.equal(broker.settings.commandSource, 'web');
  relay.stop();
});

test('F7: viewer 關閉後名單保留；重連的新 viewer 在下一個 wake 收到終態', async () => {
  need();
  const h = rig();
  try {
    const first = h.viewer();
    h.push.register(7, ID(5), 'service_enter');
    h.broker.close([...h.broker.viewers][0]);
    h.db.rows.set(ID(5), row(5, {status: 'CONFIRMED', resultingRevision: 9}));
    await h.push.wake({characterId: 7});
    assert.equal(h.db.calls.length, 0, '沒人看就不讀');
    assert.equal(h.push.has(7, ID(5)), true, '名單不跟 viewer 綁在一起');
    const second = h.viewer();
    await h.push.wake({characterId: 7});
    assert.deepEqual(events(second, 'command').map((f) => f.command.status), ['CONFIRMED']);
    assert.equal(events(first, 'command').length, 0);
  } finally { h.close(); }
});

test('F7: dashboard 重啟（新的推送實例）後，GET 讀到非終態就重新登記，之後收到終態；讀到終態不登記', async () => {
  need();
  const h = rig();
  try {
    const v = h.viewer();
    const restarted = h.make();
    h.db.rows.set(ID(6), row(6, {status: 'ACCEPTED', reasonCode: 'STORAGE_SAVE_PENDING', action: 'service_storage_withdraw'}));
    const view = await restarted.readView({accountId: 1, characterId: 7}, 7, ID(6));
    assert.equal(view.status, 'ACCEPTED');
    assert.equal(restarted.has(7, ID(6)), true);
    assert.match(h.db.calls.at(-1), /s\.account_id=1\b/, 'GET 仍以帳號權限讀');
    h.db.rows.set(ID(6), row(6, {status: 'CONFIRMED', action: 'service_storage_withdraw'}));
    await restarted.wake({characterId: 7});
    assert.deepEqual(events(v, 'command').map((f) => f.command.status), ['CONFIRMED']);
    h.db.rows.set(ID(7), row(7, {status: 'REJECTED', reasonCode: 'X'}));
    await restarted.readView({accountId: 1, characterId: 7}, 7, ID(7));
    assert.equal(restarted.has(7, ID(7)), false);
    assert.equal(await restarted.readView({accountId: 1, characterId: 7}, 7, ID(99)), null);
    assert.equal(restarted.has(7, ID(99)), false, '查不到的指令不留在名單');
  } finally { h.close(); }
});

test('收據白名單：TP 與白名單外一律 null；Kafra 拿掉 5 個陣列鍵並帶 rx；SQL 端用 JSON_REMOVE', () => {
  need();
  const allowed = new Set(push.STATIC_RECEIPT_ACTIONS);
  for (const action of ['service_job_change', 'service_shop_buy', 'service_shop_sell', 'service_refine_item', 'service_card_synthesis',
    'service_enter', 'service_storage_deposit', 'service_storage_withdraw', 'service_gacha_draw', 'service_gacha_redeem',
    'service_auction_list', 'service_auction_buy', 'service_auction_order_create', 'service_auction_order_fill', 'service_mail_claim', 'auction_cancel', 'auction_order_cancel'])
    assert.ok(allowed.has(action), action);
  assert.equal(allowed.has('world_map_teleport'), false);
  const base = {commandId: ID(1), charId: 7, expectedRevision: 1, status: 'CONFIRMED', reasonCode: null, resultingRevision: 2, confirmedAt: 5};
  const marker = JSON.stringify({activeSession: 'x', highwater: 9, receipt: {session: 's'}});
  assert.equal(push.buildCommandView({...base, action: 'world_map_teleport'}, marker, allowed).receipt, null);
  assert.equal(push.buildCommandView({...base, action: 'start_farm'}, '{"a":1}', allowed).receipt, null);
  assert.equal(push.buildCommandView({...base, action: 'service_enter'}, '{not json', allowed).receipt, null);
  const storage = {operation: 'DEPOSIT', sourceIndex: 3, destinationIndex: 12, inventoryGenerationAfter: 4,
    ...Object.fromEntries(STORAGE_KEYS.map((k) => [k, [null, {i: 1}]]))};
  const kafra = push.buildCommandView({...base, action: 'service_storage_deposit'}, JSON.stringify(storage), allowed);
  assert.deepEqual(kafra.receipt, {operation: 'DEPOSIT', sourceIndex: 3, destinationIndex: 12, inventoryGenerationAfter: 4});
  assert.deepEqual(kafra.rx, STORAGE_KEYS);
  assert.equal('rx' in push.buildCommandView({...base, action: 'service_enter'}, '{"a":1}', allowed), false);
  const statement = push.commandViewSql({ids: [ID(1)], charId: 7, receiptActions: allowed});
  assert.ok(statement.includes(`JSON_REMOVE(c.result_json,${STORAGE_KEYS.map((k) => `'$.${k}'`).join(',')})`), 'SQL 端拿掉的鍵＝JS 拿掉的鍵');
  // W-HUNT-a: the keyed journey receipt (hunt, v2 farm) sits between the whitelist and the NULL fallback (test-w-hunt-a-receipt.mjs).
  assert.match(statement, /WHEN c\.action IN \([^)]*'service_enter'[^)]*\) THEN c\.result_json WHEN \(c\.action='hunt' [^]*? ELSE NULL END/);
  const receiptProjection = statement.match(/HEX\(COALESCE\((CASE[\s\S]*? END),''\)\)/)?.[1];
  assert.ok(receiptProjection, 'receipt CASE must be present');
  // W-HUNT-a: only the keyed v2-farm journey branch names world_map_teleport; the whole-result_json whitelists never do.
  const wholeLists = [...receiptProjection.matchAll(/c\.action IN \(([^)]*)\)/g)].map(match => match[1]).join(',');
  assert.equal(wholeLists.includes('world_map_teleport'), false, 'travel never enters the receipt whitelist');
  const safeIntentProjection = "HEX(COALESCE(CASE WHEN c.action IN ('world_map_teleport','stop_farm') THEN " +
    "JSON_OBJECT('intentVersion',JSON_EXTRACT(c.payload,'$.intentVersion'),'kind',JSON_EXTRACT(c.payload,'$.kind')," +
    "'nextFarmMap',JSON_EXTRACT(c.payload,'$.nextFarmMap')) ELSE NULL END,''))";
  assert.ok(statement.includes(safeIntentProjection), 'travel may expose only the precise three-key intent projection');
  // W-HUNT-a: the only other mention is the v2-farm journey predicate (keyed receipt; v1 / town keep NULL, their result holds the TP fence).
  const journeyPredicate = "(c.action='hunt' OR c.action='world_map_teleport' AND JSON_EXTRACT(c.payload,'$.intentVersion')=2 AND " +
    "JSON_UNQUOTE(JSON_EXTRACT(c.payload,'$.kind'))='farm')";
  assert.ok(statement.includes(journeyPredicate), 'travel reaches the receipt only as v2 kind farm');
  assert.equal(statement.replace(safeIntentProjection, 'NULL').replace(journeyPredicate, 'NULL').includes('world_map_teleport'), false);
  // The journey predicate only tests intentVersion / kind; it projects nothing from the payload.
  assert.doesNotMatch(statement.replace(safeIntentProjection, 'NULL').replace(journeyPredicate, 'NULL'), /\bc\.payload\b/, 'no private payload outside safe projection');
  assert.match(statement, /c\.command_id IN \('00000000-0000-4000-8000-000000000001'\) AND c\.char_id=7/);
});

test('大小上限：收據超過 3584 bytes 時推送帶 receipt:null、rt:1；HTTP view 照常帶收據', async () => {
  need();
  const h = rig();
  try {
    const v = h.viewer();
    h.push.register(7, ID(8), 'service_gacha_draw');
    h.db.rows.set(ID(8), row(8, {action: 'service_gacha_draw', status: 'CONFIRMED', resultJson: JSON.stringify({rewards: 'x'.repeat(3600)})}));
    const view = await h.push.readView({accountId: 1, characterId: 7}, 7, ID(8));
    assert.equal(view.receipt.rewards.length, 3600);
    h.push.register(7, ID(8), 'service_gacha_draw');
    await h.push.wake({characterId: 7});
    const [frame] = events(v, 'command');
    assert.equal(frame.command.receipt, null); assert.equal(frame.rt, 1);
    assert.ok(Buffer.byteLength(JSON.stringify(frame)) <= 4096);
    assert.equal(h.push.metrics.receiptTruncated, 1);
  } finally { h.close(); }
});

test('成本：0 人看 0 讀取；沒有在途 0 讀取；時鐘前進 10 分鐘 0 讀取；TTL 150 秒到期安靜移除', async () => {
  need();
  const h = rig();
  try {
    h.push.register(7, ID(10), 'service_enter');
    for (let i = 0; i < 50; i += 1) { await h.push.wake({characterId: 7}); await h.push.wake(null); }
    assert.equal(h.db.calls.length, 0, '0 人看');
    h.viewer();
    await h.push.wake({characterId: 8});
    assert.equal(h.db.calls.length, 0, '別的角色、沒有在途');
    h.now.t += 10 * 60_000;
    await sleep(5);
    assert.equal(h.db.calls.length, 0, '沒有計時器');
    await h.push.wake({characterId: 7});
    assert.equal(h.db.calls.length, 0, 'TTL 到期不讀，直接移除');
    assert.equal(h.push.has(7, ID(10)), false);
    assert.equal(push.COMMAND_PUSH_TTL_MS, 150_000);
  } finally { h.close(); }
});

test('成本：每次 wake 每個角色最多 1 次查詢；查詢中再來的 wake 合併成最多 1 次', async () => {
  need();
  const h = rig();
  try {
    h.viewer();
    for (const n of [11, 12, 13]) { h.push.register(7, ID(n), 'service_enter'); h.db.rows.set(ID(n), row(n)); }
    await h.push.wake({characterId: 7});
    assert.equal(h.db.calls.length, 1, '3 筆在途也只查 1 次');
    const open = h.db.hold();
    const first = h.push.wake({characterId: 7});
    const more = [1, 2, 3, 4, 5].map(() => h.push.wake({characterId: 7}));
    await sleep(5);
    open();
    await Promise.all([first, ...more]);
    await sleep(5);
    assert.equal(h.db.calls.length, 3, '查詢中 5 個 wake → 最多再 1 次');
  } finally { h.close(); }
});

test('V1：只讀 30 秒內的在途、每次 ≤256 列、新的優先；上限：每角色 16、全域 4096', async () => {
  need();
  const h = rig();
  try {
    h.viewer();
    const wide = h.make({perCharacterLimit: 400});
    for (let n = 1; n <= 5; n += 1) wide.register(7, ID(1000 + n), 'service_enter');
    h.now.t += 40_000;
    for (let n = 1; n <= 300; n += 1) { wide.register(7, ID(n), 'service_enter'); h.now.t += 1; }
    await wide.wake(null);
    assert.equal(h.db.calls.length, 1);
    const ids = [...h.db.calls[0].matchAll(/'([0-9a-f]{8}-[0-9a-f-]{27})'/g)].map((m) => m[1]);
    assert.equal(ids.length, 256);
    assert.equal(ids[0], ID(300));
    assert.ok(!ids.some((id) => id.endsWith('1001') || id.endsWith('1005')), '30 秒以前的不讀');
    const windowed = h.make();
    for (let n = 1; n <= 5; n += 1) windowed.register(7, ID(2000 + n), 'service_enter');
    h.now.t += 40_000;
    for (let n = 1; n <= 3; n += 1) windowed.register(7, ID(3000 + n), 'service_enter');
    await windowed.wake(null);
    assert.deepEqual([...h.db.calls.at(-1).matchAll(/'([0-9a-f]{8}-[0-9a-f-]{27})'/g)].map((m) => m[1]).sort(), [ID(3001), ID(3002), ID(3003)]);

    const capped = h.make({globalLimit: 20});
    for (let n = 1; n <= 17; n += 1) assert.equal(capped.register(7, ID(n), 'service_enter'), n <= 16);
    for (let n = 1; n <= 5; n += 1) capped.register(8, ID(100 + n), 'service_enter');
    assert.equal(capped.register(9, ID(200), 'service_enter'), false);
    assert.equal(capped.metrics.registerRejected, 3);
    assert.equal(capped.size(), 20);
    assert.equal(push.createCommandResultPush({sql: h.db.sql, broker: h.broker}).limits.globalLimit, 4096);
    assert.equal(push.createCommandResultPush({sql: h.db.sql, broker: h.broker}).limits.perCharacterLimit, 16);
  } finally { h.close(); }
});

test('V1 單飛：沒有在途時的喚醒（同步跑完）之後，下一次有在途的 V1 喚醒一定讀 DB 並推送（預演 BLOCKER）', async () => {
  need();
  const h = rig();
  try {
    await h.push.wake(null); // 0 人看：recentIds() 空
    const v = h.viewer();
    await h.push.wake(null); // 有人看、沒有在途：recentIds() 空
    assert.equal(h.db.calls.length, 0);
    h.push.register(7, ID(40), 'service_enter');
    h.db.rows.set(ID(40), row(40, {status: 'CONFIRMED', resultingRevision: 2, confirmedAt: 1}));
    await h.push.wake(null);
    assert.equal(h.db.calls.length, 1, '空喚醒之後的 V1 喚醒要讀 1 次');
    assert.equal(events(v, 'command').length, 1, '而且推出 1 筆 command frame');
    assert.equal(h.push.has(7, ID(40)), false);
    // 查詢中的 V1 喚醒照常合併，跑完後再空喚醒、再有在途，仍然會讀。
    for (const n of [41, 42]) { h.push.register(7, ID(n), 'service_enter'); h.db.rows.set(ID(n), row(n)); }
    const open = h.db.hold();
    const first = h.push.wake(null);
    const more = [1, 2, 3].map(() => h.push.wake(null));
    await sleep(5);
    open();
    await Promise.all([first, ...more]);
    assert.equal(h.db.calls.length, 3, '查詢中 3 個 V1 wake → 最多再 1 次');
    for (const n of [41, 42]) h.push.unregister(7, ID(n));
    await h.push.wake(null);
    h.push.register(7, ID(43), 'service_enter');
    h.db.rows.set(ID(43), row(43, {status: 'REJECTED', reasonCode: 'SERVICE_ENTRY_ORIGIN_CHANGED'}));
    await h.push.wake(null);
    assert.equal(h.db.calls.length, 4);
    assert.equal(events(v, 'command').at(-1).command.commandId, ID(43));
  } finally { h.close(); }
});

test('m1: 同一指令 UNCERTAIN 之後晚到的 PENDING 不推；等級不下降才推；終態照常（拿掉守門會 FAIL）', async () => {
  need();
  const h = rig();
  try {
    const v = h.viewer();
    const kafra = (status, reasonCode) => row(5, {action: 'service_storage_deposit', status, reasonCode, resultJson: JSON.stringify({operation: 'DEPOSIT', sourceIndex: 3})});
    h.push.register(7, ID(5), 'service_storage_deposit');
    h.db.rows.set(ID(5), kafra('ACCEPTED', 'STORAGE_RESULT_UNKNOWN'));
    await h.push.wake({characterId: 7});
    h.db.rows.set(ID(5), kafra('ACCEPTED', 'STORAGE_EXECUTING')); // a stale read arriving late
    await h.push.wake({characterId: 7});
    assert.deepEqual(events(v, 'command').map((f) => f.command.reasonCode), ['STORAGE_RESULT_UNKNOWN'], '舊狀態不倒退');
    assert.equal(h.push.has(7, ID(5)), true, '名單仍保留觀察');
    h.db.rows.set(ID(5), kafra('CONFIRMED', null));
    await h.push.wake({characterId: 7});
    assert.deepEqual(events(v, 'command').map((f) => f.command.status), ['ACCEPTED', 'CONFIRMED']);
    assert.equal(h.push.has(7, ID(5)), false);
    // Equal rank still pushes when (status, reason) changes.
    h.push.register(7, ID(6), 'service_storage_deposit');
    for (const reason of ['STORAGE_EXECUTING', 'STORAGE_SAVE_PENDING']) {
      h.db.rows.set(ID(6), {...kafra('ACCEPTED', reason), commandId: ID(6)});
      await h.push.wake({characterId: 7});
    }
    assert.deepEqual(events(v, 'command').filter((f) => f.command.commandId === ID(6)).map((f) => f.command.reasonCode), ['STORAGE_EXECUTING', 'STORAGE_SAVE_PENDING']);
  } finally { h.close(); }
});

test('m3: 名單滿了 register 被拒時寫有上限的 log（比照 COMMAND_REASON_UNREGISTERED），指標照常累計', () => {
  need();
  const h = rig();
  try {
    const lines = [];
    const capped = h.make({perCharacterLimit: 1, log: (line) => lines.push(String(line))});
    assert.equal(capped.register(7, ID(1), 'service_enter'), true);
    for (let n = 2; n <= 60; n += 1) assert.equal(capped.register(7, ID(n), 'service_enter'), false);
    assert.equal(capped.metrics.registerRejected, 59);
    const rejected = lines.filter((line) => line.startsWith('COMMAND_PUSH_REGISTER_REJECTED'));
    assert.ok(rejected.length >= 1 && rejected.length <= 32, `log 有上限：${rejected.length}`);
    assert.match(rejected[0], /"characterId":7/);
    // The cap is per TTL window: still capped inside the window, renewed after it, never unbounded.
    h.now.t += 1000;
    for (let n = 100; n < 160; n += 1) capped.register(7, ID(n), 'service_enter');
    assert.equal(lines.filter((line) => line.startsWith('COMMAND_PUSH_REGISTER_REJECTED')).length, rejected.length, '同一視窗內不再多寫 log');
    h.now.t += 150_000;
    assert.equal(capped.register(7, ID(1), 'service_enter'), true);
    for (let n = 200; n < 260; n += 1) capped.register(7, ID(n), 'service_enter');
    const renewed = lines.filter((line) => line.startsWith('COMMAND_PUSH_REGISTER_REJECTED')).length - rejected.length;
    assert.ok(renewed >= 1 && renewed <= 32, `新視窗重新有 log 且有上限：${renewed}`);
  } finally { h.close(); }
});

test('m4: V2 讀取的 SQL 帶 char 過濾；V1 不帶（拿掉過濾會 FAIL）', async () => {
  need();
  const h = rig();
  try {
    h.viewer();
    h.push.register(7, ID(1), 'service_enter');
    await h.push.wake({characterId: 7});
    assert.match(h.db.calls.at(-1), /c\.char_id=7(?!\d)/, 'V2 查詢必須限定角色');
    await h.push.wake(null);
    assert.doesNotMatch(h.db.calls.at(-1), /c\.char_id=/, 'V1 沒有角色提示，不帶過濾');
  } finally { h.close(); }
});

test('commandSource=native：W2 不登記也不讀取', async () => {
  need();
  const h = rig({settings: {commandSource: 'native'}});
  try {
    h.viewer();
    assert.equal(h.push.register(7, ID(20), 'service_enter'), false);
    await h.push.wake({characterId: 7});
    assert.equal(h.db.calls.length, 0);
  } finally { h.close(); }
});

test('commandOutcome：五種分類與等級（§1.1、§1.4）', () => {
  assert.equal(outcome.missing, undefined, `command-outcome.mjs 不存在：${outcome.missing}`);
  const c = (status, reasonCode = null) => outcome.commandOutcome({status, reasonCode});
  assert.equal(c('CONFIRMED', '501;b=1'), 'CONFIRMED');
  assert.equal(c('REJECTED', 'X'), 'REJECTED');
  assert.equal(c('CANCELLED', 'stale_revision'), 'REJECTED');
  assert.equal(c('FAILED'), 'REJECTED');
  assert.equal(c('CANCELLED', 'STORAGE_RESULT_UNKNOWN'), 'UNKNOWN_CLOSED');
  assert.equal(c('CANCELLED', 'RUNTIME_RESTARTED_RESULT_UNKNOWN'), 'UNKNOWN_CLOSED');
  assert.equal(c('QUEUED'), 'PENDING');
  for (const reason of [null, 'GACHA_EXECUTING', 'STORAGE_EXECUTING', 'STORAGE_SAVE_PENDING', 'AUCTION_SAVE_PENDING']) assert.equal(c('ACCEPTED', reason), 'PENDING', reason);
  for (const reason of ['SERVICE_ENTRY_RESULT_UNKNOWN', 'STORAGE_ACCOUNT_CONFLICT', 'AUCTION_SESSION_DIVERGED', 'AGENT_QUARANTINED_RESULT_UNKNOWN']) assert.equal(c('ACCEPTED', reason), 'UNCERTAIN', reason);
  const unregistered = [];
  assert.equal(outcome.commandOutcome({status: 'ACCEPTED', reasonCode: 'NEW_CODE'}, {onUnregistered: (code) => unregistered.push(code)}), 'PENDING');
  assert.deepEqual(unregistered, ['NEW_CODE']);
  assert.deepEqual(['PENDING', 'UNCERTAIN', 'CONFIRMED', 'REJECTED', 'UNKNOWN_CLOSED'].map(outcome.outcomeRank), [0, 1, 2, 2, 2]);
  assert.equal(outcome.isSettled({status: 'ACCEPTED', reasonCode: 'GACHA_RESULT_UNKNOWN'}), true);
  assert.equal(outcome.isSettled({status: 'ACCEPTED', reasonCode: null}), false);
});

class HttpError extends Error { constructor(statusCode, message) { super(message); this.statusCode = statusCode; } }
// G8L-211 P-ASYNC-Q: the stat handler no longer waits, so the row it classifies is the one the accept returned: a fresh
// QUEUED view, or the stored row of a resend (the W2 admission read), which may already be terminal.
function statQueue(result) {
  return stat.createServerAgentStatQueue({HttpError, baseStats: new Set(['str']), commandIdPattern: /^[0-9a-f-]{36}$/,
    STATE_REVISION: Symbol('push-mirror.revision'),
    queueOwnershipCommand: async (_a, _c, body) => ({commandId: body.commandId, ...result})});
}
test('L5：配點結果是 UNKNOWN_CLOSED 時回 outcome UNKNOWN_CLOSED，不當一般的被拒', async () => {
  const closed = await statQueue({status: 'CANCELLED', reasonCode: 'AGENT_QUARANTINED_RESULT_UNKNOWN'})({characterId: 7}, 'str', {commandId: ID(30)});
  assert.equal(closed.outcome, 'UNKNOWN_CLOSED');
  assert.equal(closed.rejected, false);
  assert.equal(closed.accepted, false);
  assert.equal(closed.reason, 'AGENT_QUARANTINED_RESULT_UNKNOWN');
  const rejected = await statQueue({status: 'CANCELLED', reasonCode: 'insufficient_points'})({characterId: 7}, 'str', {commandId: ID(31)});
  assert.equal(rejected.outcome, 'REJECTED'); assert.equal(rejected.rejected, true); assert.equal(rejected.reason, 'insufficient_points');
  const confirmed = await statQueue({status: 'CONFIRMED', reasonCode: null})({characterId: 7}, 'str', {commandId: ID(32)});
  assert.equal(confirmed.outcome, 'CONFIRMED'); assert.equal(confirmed.accepted, true); assert.equal(confirmed.rejected, false);
  const queued = await statQueue({status: 'QUEUED', reasonCode: null})({characterId: 7}, 'str', {commandId: ID(33)});
  assert.equal(queued.outcome, 'PENDING'); assert.equal(queued.accepted, true); assert.equal(queued.rejected, false);
});
