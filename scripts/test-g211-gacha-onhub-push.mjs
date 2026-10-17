// G8L-211 W2 整合預演 A5：野外按轉蛋 5/5 失敗。回世界樹抵達（頁面從推送看到 map=g8l_hub）後馬上 GET /api/gacha，
// 伺服器的 onHub 卻看每 500 ms 匯出一次的 live status 列，還是野外地圖 → 「轉蛋暫時無法開啟」。
// 修正：onHub 用 relay mirror（頁面看到的同一份推送狀態，0 SQL）；沒有 mirror 才讀 live 列（使用者按鈕觸發的單次讀）。
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {FakeTransport, full, delta} from './g211-notify-fixtures.mjs';
import {PaNotifyRelay} from '../ops/ro-stack/pa-notify-relay.mjs';
import * as media from '../ops/ro-stack/gacha-media.mjs';

const dashboard = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const account = {accountId: 2000001, characterId: 7};
const EXPORT_MS = 500;

function rig() {
  const now = {t: 1_000_000};
  const transport = new FakeTransport(), relay = new PaNotifyRelay({transport, clock: () => now.t});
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
  const reader = media.gachaHubLive ? media.gachaHubLive((id) => relay.mirror(id), dbReadLive) : dbReadLive;
  return {now, transport, relay, db, arrive, reader, dbReadLive};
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
  assert.match(dashboard, /const gachaLive = gachaHubLive\(\(id\) => stateSseBroker\.relay\?\.mirror\(id\), jobChangeReaders\.readLive\);/);
  assert.match(dashboard, /readEntry: \(viewer\) => readGachaEntry\(viewer, gachaLive,/);
  assert.match(dashboard, /handleGachaRequest\(request, response, account, url, \{[^}]*readLive: gachaLive,/);
  assert.doesNotMatch(dashboard, /readGachaEntry\(viewer, jobChangeReaders\.readLive/);
});
