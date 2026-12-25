// G8L-211 W2-A（指令結果推送合約 v0.4 §7、§2、§12.1）：Web 伺服器端過渡版。
// F1 GET 讀到的 command view 與它的 frame 格式（§2.1/§2.2）；F3 relay R1＋commandSource；F7 在途名單不綁 viewer、
// dashboard 重啟後 GET 重新登記、終態由 Native command frame 送到；收據白名單（TP 一律 null、Kafra 用 JSON_REMOVE＋rx）；
// L5 配點 UNKNOWN_CLOSED；成本：沒有計時器、TTL 安靜移除。G8L-211 PK-W4：收到 PA_RESULT wake 不再讀指令表、結果只由
// Native command frame 送到（wake 0 讀由 test-pk-w4-no-wake-reread.mjs 守）。不連 DB、不連 Native。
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

// PK-W4: the Web no longer builds a frame from a wake read. The same view is the GET answer; buildCommandFrame (publishSettled) wraps it.
test('F1: GET 讀到的 CONFIRMED command view 與它的 frame 格式符合 §2.1；終態離開名單', async () => {
  need();
  const h = rig();
  try {
    assert.equal(h.push.register(7, ID(1), 'service_enter'), true);
    h.db.rows.set(ID(1), row(1, {expectedRevision: 64, status: 'CONFIRMED', resultingRevision: 66, confirmedAt: 1792208772782,
      resultJson: JSON.stringify({operation: 'SERVICE_ENTER', status: 'CONFIRMED', commandId: ID(1), serviceKind: 'MERCHANT'})}));
    const view = await h.push.readView({accountId: 1, characterId: 7}, 7, ID(1));
    const {frame, truncated} = push.buildCommandFrame(view, {epoch: null, aid: 1, ts: 1792208772800, mt: view.confirmedAt});
    assert.equal(truncated, false);
    assert.equal(frame.v, 1); assert.equal(frame.t, 'command'); assert.equal(frame.cid, 7);
    assert.equal(frame.aid, 1); assert.equal(typeof frame.ts, 'number'); assert.equal(frame.mt, 1792208772782);
    assert.ok(!('seq' in frame) && !('controller' in frame) && !('snapshot' in frame) && !('rt' in frame));
    assert.deepEqual(Object.keys(frame.command).sort(), ['action', 'charId', 'commandId', 'confirmedAt', 'expectedRevision', 'reasonCode', 'receipt', 'resultingRevision', 'status']);
    assert.deepEqual({...frame.command, receipt: undefined}, {commandId: ID(1), charId: 7, action: 'service_enter', status: 'CONFIRMED',
      reasonCode: null, expectedRevision: 64, resultingRevision: 66, confirmedAt: 1792208772782, receipt: undefined});
    assert.equal(frame.command.receipt.serviceKind, 'MERCHANT');
    assert.equal(h.push.has(7, ID(1)), false, '終態離開名單');
    assert.equal(h.db.calls.length, 1, 'GET 恰好 1 次讀');
  } finally { h.close(); }
});

// PK-W4: the per-(status, reason) push dedupe ran on the deleted wake read (retired). What GET still answers: the value, and
// that only a terminal leaves the list (UNCERTAIN keeps observing).
test('F1: GET 讀到 REJECTED 帶原因並離開名單；ACCEPTED(NULL)／UNCERTAIN 保留觀察；CANCELLED 離開', async () => {
  need();
  const h = rig();
  try {
    const read = (n) => h.push.readView({accountId: 1, characterId: 7}, 7, ID(n));
    h.push.register(7, ID(2), 'service_enter');
    h.db.rows.set(ID(2), row(2, {status: 'ACCEPTED'}));
    const accepted = await read(2);
    assert.deepEqual([accepted.status, accepted.reasonCode], ['ACCEPTED', null]);
    assert.equal(h.push.has(7, ID(2)), true, 'ACCEPTED(NULL) 不是終態');
    h.db.rows.set(ID(2), row(2, {status: 'REJECTED', reasonCode: 'SERVICE_ENTRY_ACTIVITY_BUSY'}));
    const rejected = await read(2);
    assert.deepEqual([rejected.status, rejected.reasonCode], ['REJECTED', 'SERVICE_ENTRY_ACTIVITY_BUSY']);
    assert.equal(h.push.has(7, ID(2)), false);

    h.push.register(7, ID(4), 'service_refine_item');
    h.db.rows.set(ID(4), row(4, {action: 'service_refine_item', reasonCode: 'REFINE_RESULT_UNKNOWN'}));
    assert.equal((await read(4)).status, 'ACCEPTED');
    assert.equal(h.push.has(7, ID(4)), true, 'UNCERTAIN 不是終態，名單保留');
    h.db.rows.set(ID(4), row(4, {action: 'service_refine_item', status: 'CANCELLED', reasonCode: 'REFINE_RESULT_UNKNOWN'}));
    assert.equal((await read(4)).status, 'CANCELLED');
    assert.equal(h.push.has(7, ID(4)), false);
  } finally { h.close(); }
});

test('F1: dashboard 接線：PA_RESULT 不接到推送讀取、INSERT 之前登記、瀏覽器路徑回 command view、內部呼叫者用 readOwnershipCommand', () => {
  assert.doesNotMatch(dashboardSource, /commandResultPush\.wake\(/, 'PK-W4：PA_RESULT wake 不再觸發指令表讀取');
  const queue = dashboardSource.slice(dashboardSource.indexOf('async function queueOwnershipCommand('));
  const register = queue.indexOf('commandResultPush.register(charId, commandId, action)');
  assert.ok(register > 0 && register < queue.indexOf('await sql(buildAgentCommandInsertSql('), 'INSERT 之前登記');
  assert.match(dashboardSource, /ownershipCommandMatch\[1\]\);\s*return json\(response, 200, \{\s*command: await getOwnershipCommandView\(/);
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

test('F3: R1 只看格式，不合格 drop 並計數、不斷線；commandSource=web（預設）也轉送 Native frame（PK-W4：唯一結果路徑）', () => {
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
  assert.equal(webGot.length, 1);
  assert.equal(web.metrics.droppedCommands, 0);
  web.setCommandSource('both');
  webTransport.emit({...base, command: good});
  assert.equal(webGot.length, 2);
  webTransport.emit({...base, command: {...good, charId: 8}});
  assert.equal(webGot.length, 2, 'web 一樣照 R1 丟不合格的 frame');
  assert.equal(web.metrics.droppedCommands, 1);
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

// PK-W4: the terminal reaches the page only as Native's command frame (relay → broker.publish), never a Web read.
const nativeCommand = (n, status, cid = 7) => ({v: 1, t: 'command', cid, epoch: 'e1', command: {commandId: ID(n), charId: cid, action: 'service_enter', status}});

test('F7: viewer 關閉後名單保留；重連的新 viewer 收到 Native 送來的終態', async () => {
  need();
  const h = rig();
  try {
    const first = h.viewer();
    h.push.register(7, ID(5), 'service_enter');
    h.broker.close([...h.broker.viewers][0]);
    assert.equal(h.push.has(7, ID(5)), true, '名單不跟 viewer 綁在一起');
    const second = h.viewer();
    h.transport.emit(nativeCommand(5, 'CONFIRMED'));
    assert.deepEqual(events(second, 'command').map((f) => `${f.command.commandId}:${f.command.status}`), [`${ID(5)}:CONFIRMED`]);
    assert.equal(events(first, 'command').length, 0);
    assert.equal(h.db.calls.length, 0, '送到結果不讀 DB');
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
    const reads = h.db.calls.length;
    h.transport.emit(nativeCommand(6, 'CONFIRMED'));
    assert.deepEqual(events(v, 'command').map((f) => `${f.command.commandId}:${f.command.status}`), [`${ID(6)}:CONFIRMED`]);
    assert.equal(h.db.calls.length, reads, '終態由 Native frame 送到，不再讀');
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
    // PK-W4: the Web pushes only its own settled results (publishSettled); the same cap applies there.
    h.push.publishSettled({commandId: ID(9), charId: 7, action: 'web_mail_read', status: 'CONFIRMED', reasonCode: null,
      expectedRevision: 1, resultingRevision: 2, confirmedAt: 5}, JSON.stringify({rewards: 'x'.repeat(3600)}));
    const [frame] = events(v, 'command');
    assert.equal(frame.command.commandId, ID(9));
    assert.equal(frame.command.receipt, null); assert.equal(frame.rt, 1);
    assert.ok(Buffer.byteLength(JSON.stringify(frame)) <= 4096);
    assert.equal(h.push.metrics.receiptTruncated, 1);
  } finally { h.close(); }
});

// PK-W4: replaces the old "0 viewers → 0 reads" wake case (reads are gone); 沒人看＝0 負擔 still holds for the Web's own results.
test('成本：沒有人看的角色，Web 自己的終態不打包、不推送，但照樣離開名單', async () => {
  need();
  const h = rig();
  try {
    h.push.register(7, ID(11), 'web_mail_read');
    h.push.publishSettled({commandId: ID(11), charId: 7, action: 'web_mail_read', status: 'CONFIRMED', reasonCode: null,
      expectedRevision: 1, resultingRevision: 2, confirmedAt: 5}, '');
    assert.equal(h.push.metrics.frames, 0, '0 viewers → 0 frames');
    assert.equal(h.push.has(7, ID(11)), false, 'the terminal still ends the entry');
    assert.equal(h.db.calls.length, 0);
  } finally { h.close(); }
});

test('成本：時鐘前進 10 分鐘 0 讀取（沒有計時器）；TTL 150 秒到期安靜移除', async () => {
  need();
  const h = rig();
  try {
    h.push.register(7, ID(10), 'service_enter');
    h.viewer();
    h.now.t += 10 * 60_000;
    await sleep(5);
    assert.equal(h.db.calls.length, 0, '沒有計時器');
    assert.equal(h.push.has(7, ID(10)), false, 'TTL 到期不讀，直接移除');
    assert.equal(h.db.calls.length, 0);
    assert.equal(push.COMMAND_PUSH_TTL_MS, 150_000);
  } finally { h.close(); }
});

test('上限：每角色 16、全域 4096', async () => {
  need();
  const h = rig();
  try {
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

// 12/25 使用者回報「搖桿是壞掉的」時查到的登記洞：正式服是 both，伺服器結果到了卻不離開名單，150 秒內轉 16 次搖桿就塞滿，
// 接著收信、關注市場這些網頁自己的指令被拒（COMMAND_PUSH_CAPACITY 429）。每種模式都要一到就離開，比對照舊。
for (const commandSource of ['web', 'both']) test(`上限：連推 40 次搖桿（${commandSource}），伺服器結果到了就離開名單，下一個網頁指令照樣登記得進去`, async () => {
  need();
  const settled = [], h = rig({settings: {commandSource}}), p = h.make({onSettled: (row) => settled.push(row.commandId)});
  try {
    for (let n = 1; n <= 40; n += 1) {
      assert.equal(p.register(7, ID(n), 'explore_move'), true, `第 ${n} 次登記`);
      p.observeNative({commandId: ID(n), charId: 7, action: 'explore_move', status: 'CONFIRMED', reasonCode: null, confirmedAt: h.now.t});
      h.now.t += 150;
    }
    assert.equal(p.size(), 0);
    assert.equal(p.metrics.registerRejected, 0);
    assert.equal(settled.length, 40, '每筆只結一次');
    assert.equal(p.register(7, ID(99), 'web_mail_read'), true);
    p.observeNative({commandId: ID(99), charId: 7, action: 'web_mail_read', status: 'ACCEPTED', reasonCode: null});
    assert.equal(p.has(7, ID(99)), true, '還沒結束的不離開');
  } finally { h.close(); }
});

test('both：離開名單後，網頁那一側讀到同一筆終態仍然比對得到、不重複結', async () => {
  need();
  const settled = [], h = rig({settings: {commandSource: 'both'}}), p = h.make({onSettled: (row) => settled.push(row.commandId)});
  try {
    p.register(7, ID(1), 'service_enter');
    const command = {commandId: ID(1), charId: 7, action: 'service_enter', status: 'CONFIRMED', reasonCode: null, confirmedAt: h.now.t};
    p.observeNative(command);
    h.db.rows.set(ID(1), row(1, {status: 'CONFIRMED', confirmedAt: h.now.t}));
    await p.readView({accountId: 1, characterId: 7}, 7, ID(1));
    assert.equal(p.metrics.sourceMatched, 1);
    assert.deepEqual(settled, [ID(1)]);
    assert.equal(p.size(), 0);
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

test('commandSource=native：W2 不登記', async () => {
  need();
  const h = rig({settings: {commandSource: 'native'}});
  try {
    h.viewer();
    assert.equal(h.push.register(7, ID(20), 'service_enter'), false);
    assert.equal(h.push.has(7, ID(20)), false);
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
