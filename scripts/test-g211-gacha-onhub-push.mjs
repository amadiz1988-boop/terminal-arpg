// G8L-211 W2 整合預演 A5：野外按轉蛋 5/5 失敗。回世界樹抵達（頁面從推送看到 map=g8l_hub）後馬上 GET /api/gacha，
// 伺服器的 onHub 卻看每 500 ms 匯出一次的 live status 列，還是野外地圖 → 「轉蛋暫時無法開啟」。
// 修正：onHub 用 relay mirror（頁面看到的同一份推送狀態，0 SQL）；沒有 mirror 才讀 live 列（使用者按鈕觸發的單次讀）。
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {FakeTransport, full, delta} from './g211-notify-fixtures.mjs';
import {PaNotifyRelay} from '../ops/ro-stack/pa-notify-relay.mjs';
import {createLiveProjection} from '../ops/ro-stack/pa-live-projection.mjs';
import * as media from '../ops/ro-stack/gacha-media.mjs';

const dashboard = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const account = {accountId: 2000001, characterId: 7};
const EXPORT_MS = 500;

function rig() {
  const now = {t: 1_000_000};
  const transport = new FakeTransport(), relay = new PaNotifyRelay({transport, clock: () => now.t});
  const live = createLiveProjection({relay, clock: () => now.t});
  transport.up();
  relay.subscribe(7, 'page.7');
  transport.emit(full(1, {map: 'pay_dun00', phase: 'AUTO_FARM', mode: 'PERSISTENT_AUTO_FARM'}));
  // The DB live row: Native exports it every 500 ms, so it lags the pushed frames.
  const db = {calls: 0, map: 'pay_dun00', changedAt: null};
  const dbReadLive = async () => {
    db.calls += 1;
    const map = db.changedAt !== null && now.t - db.changedAt >= EXPORT_MS ? db.map : 'pay_dun00';
    return {fresh: true, map, revision: 1, accountId: account.accountId, charId: 7};
  };
  const arrive = () => { transport.emit(delta(2, {map: 'g8l_hub', phase: 'IDLE', mode: 'PERSISTENT_IDLE'})); db.map = 'g8l_hub'; db.changedAt = now.t; };
  // The dashboard's reader after the fix; before the fix the dashboard passes the DB reader itself.
  const reader = media.gachaHubLive ? media.gachaHubLive((id) => live.mirror(id), dbReadLive) : dbReadLive;
  return {now, transport, relay, live, db, arrive, reader, dbReadLive};
}

test('A5：回世界樹抵達後 150 ms 內查 onHub＝true（推送狀態，不等 500 ms 匯出）、0 次 live 列讀取', async () => {
  const h = rig();
  try {
    h.arrive();
    h.now.t += 150;
    const entry = await media.readGachaEntry(account, h.reader, {enabled: false});
    assert.equal(entry.onHub, true, `抵達後 150 ms：onHub=${entry.onHub} map=${entry.map}`);
    assert.equal(entry.map, 'g8l_hub');
    assert.equal(h.db.calls, 0, '有 mirror 時 0 SQL');
  } finally { h.relay.stop(); }
});

test('A5：離開世界樹後 mirror 已是野外地圖時 onHub＝false（live 列還是 g8l_hub 也不算）', async () => {
  const h = rig();
  try {
    h.arrive();
    h.now.t += 1000;
    h.transport.emit(delta(3, {map: 'pay_dun00', phase: 'AUTO_FARM'}));
    const entry = await media.readGachaEntry(account, h.reader, {enabled: false});
    assert.equal(entry.onHub, false);
    assert.equal(entry.reason, 'GACHA_WORLD_TREE_REQUIRED');
  } finally { h.relay.stop(); }
});

test('A5：沒有 mirror（沒人看／等全量／gone）才讀 live 列一次', async () => {
  const h = rig();
  try {
    assert.equal(typeof media.gachaHubLive, 'function', 'gacha-media.mjs 要匯出 gachaHubLive');
    const entry = await media.readGachaEntry({...account, characterId: 8}, h.reader, {enabled: false});
    assert.equal(h.db.calls, 1);
    assert.equal(entry.onHub, false);
    h.transport.emit({v: 1, t: 'gone', cid: 7, epoch: 'e1', seq: 5, r: 'NOT_RESIDENT'});
    await media.readGachaEntry(account, h.reader, {enabled: false});
    assert.equal(h.db.calls, 2, 'gone 之後 mirror 不可信，改讀 live 列');
  } finally { h.relay.stop(); }
});

test('A5：dashboard 兩個 onHub 入口（GET /api/gacha、抽／換的 admission）都用推送優先的 reader', () => {
  assert.match(dashboard, /const gachaLive = gachaHubLive\(\(id\) => stateSseBroker\.live\.mirror\(id\), countedReadLive[,)]/);
  assert.match(dashboard, /readEntry: \(viewer\) => readGachaEntry\(viewer, gachaLive,/);
  assert.match(dashboard, /const countedReadLive = \(id\) => \{ serviceSnapshots\.fellBack\('GACHA_PLACE', 'NO_MIRROR'\); return jobChangeReaders\.readLive\(id\); \};/); // PK-N5 2b: the same row, counted
  assert.match(dashboard, /handleGachaRequest\(request, response, account, url, \{[^}]*readLive: gachaLive,/);
  assert.doesNotMatch(dashboard, /readGachaEntry\(viewer, jobChangeReaders\.readLive/);
});

// W2 fix3（整合預演 r2 §1，必過 2b 5/5 FAIL）：世界樹頁從 mirror 看到 g8l_hub 就換頁；頁面一離開它的 SSE 就關、relay 立刻刪 channel
// （mirror 沒了），轉蛋頁 +409 ms 的 GET /api/gacha 退回讀 live 列 → 還是 pay_dun00（fresh:true）→「請先前往世界樹」。
// 修正：最後一個 viewer 離開時 relay 留下最後推送的位置（有上限、短時效），viewer 離開瞬間不退回讀 live 列。
const r2Arrival = () => {
  const h = rig();
  h.now.t += 183;
  h.arrive();                       // 世界樹頁從 mirror 讀到 g8l_hub，換頁
  h.relay.unsubscribe(7);           // 頁面離開：最後一個 viewer 走了，channel 刪掉
  h.now.t += 226;                   // +409 ms：轉蛋頁的 GET /api/gacha（自己的 SUB full 還沒到）
  const reader = media.gachaHubLive((id) => h.live.mirror(id), h.dbReadLive, (id) => h.live.released?.(id) ?? null);
  return {...h, reader};
};

test('r2 §1：最後一個 viewer 在抵達世界樹後離開，226 ms 後查 onHub＝true（最後推送的位置），0 次 live 列讀取', async () => {
  const h = r2Arrival();
  try {
    const entry = await media.readGachaEntry(account, h.reader, {enabled: false});
    assert.equal(entry.onHub, true, `viewer 離開後 226 ms：onHub=${entry.onHub} map=${entry.map}`);
    assert.equal(entry.map, 'g8l_hub');
    assert.equal(h.db.calls, 0, 'viewer 離開瞬間不退回讀 live 列');
  } finally { h.relay.stop(); }
});

test('r2 §1：最後推送的位置有時效；過期後沒有 mirror 才讀 live 列一次', async () => {
  const h = r2Arrival();
  try {
    h.now.t += 10_000;
    const entry = await media.readGachaEntry(account, h.reader, {enabled: false});
    assert.equal(h.db.calls, 1, '過了時效：讀 live 列');
    assert.equal(entry.map, 'g8l_hub', '這時 live 列早就匯出了');
  } finally { h.relay.stop(); }
});

test('r2 §1：新的 viewer 收到自己的 full／gone 之後以它為準，不再用離開時留下的位置', async () => {
  const h = r2Arrival();
  try {
    h.relay.subscribe(7, 'gacha.7');
    h.transport.emit(full(3, {map: 'pay_dun00', phase: 'AUTO_FARM'}));
    assert.equal((await media.readGachaEntry(account, h.reader, {enabled: false})).onHub, false, 'mirror 優先');
    h.transport.emit(delta(9, {map: 'pay_dun00'}));        // gap → 等全量，mirror 不可信
    assert.equal(h.live.mirror(7), null);
    assert.equal(h.live.released(7), null, '新 channel 收到 full 後，離開時留下的位置就作廢');
    h.transport.emit({v: 1, t: 'gone', cid: 7, epoch: 'e1', seq: 4, r: 'NOT_RESIDENT'});
    const entry = await media.readGachaEntry(account, h.reader, {enabled: false});
    assert.equal(h.db.calls, 1, 'gone 之後 mirror 不可信、留下的位置也作廢 → 讀 live 列');
    assert.equal(entry.map, 'pay_dun00');
  } finally { h.relay.stop(); }
});

test('r2 §1：離開時留下的位置有上限（留最新、丟最舊），被別的連線接手（taken）的角色不留', () => {
  const transport = new FakeTransport(), relay = new PaNotifyRelay({transport, clock: () => 1_000_000});
  const live = createLiveProjection({relay, clock: () => 1_000_000});
  transport.up();
  try {
    assert.equal(typeof live.released, 'function', 'live 要提供 released(cid)');
    for (let cid = 1; cid <= 1100; cid += 1) {
      relay.subscribe(cid, 't.' + cid);
      transport.emit(full(1, {map: 'g8l_hub'}, 'e1', cid));
      relay.unsubscribe(cid);
    }
    const kept = Array.from({length: 1100}, (_, i) => live.released(i + 1)).filter(Boolean).length;
    assert.ok(kept <= 1024, `上限 1024，實際 ${kept}`);
    assert.equal(live.released(1), null, '最舊的先丟');
    assert.equal(live.released(1100)?.map, 'g8l_hub');
    relay.subscribe(2000, 'a.2000');
    transport.emit(full(1, {map: 'g8l_hub'}, 'e1', 2000));
    transport.taken(2000, 'a.2000');
    assert.equal(live.released(2000), null, '另一個連線持有角色：位置由它決定');
  } finally { relay.stop(); }
});

test('r2 §1：dashboard 的 onHub reader 帶入 live.released', () => {
  assert.match(dashboard, /const gachaLive = gachaHubLive\(\(id\) => stateSseBroker\.live\.mirror\(id\), countedReadLive, \(id\) => stateSseBroker\.live\.released\(id\) \?\? null\);/);
});

test('r2 §1：新 viewer 第一個收到的是 gone（角色不在 map）→ 留下的位置作廢；不可信的 mirror（hub 斷線等全量）離開時不留', async () => {
  const h = r2Arrival();
  try {
    h.relay.subscribe(7, 'gacha.7');
    h.transport.emit({v: 1, t: 'gone', cid: 7, epoch: 'e1', seq: 3, r: 'NOT_RESIDENT'});
    assert.equal(h.live.released(7), null);
    await media.readGachaEntry(account, h.reader, {enabled: false});
    assert.equal(h.db.calls, 1);
  } finally { h.relay.stop(); }
  const u = rig();
  try {
    u.arrive();
    u.transport.up(false);           // hub 斷線：事件會遺失，mirror 從這一刻起不可信
    u.relay.unsubscribe(7);
    assert.equal(u.live.released(7), null, '不可信的位置不留');
  } finally { u.relay.stop(); }
});
