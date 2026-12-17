// G8L-211 review fixes, browser side: authoritative full, cid change, stats/inv/equipment/zeny deltas,
// label-only 補給中 hold, and the one-active-connection session (taken / resume / takeOver).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const context = { setTimeout, clearTimeout };
context.globalThis = context;
loadDashboardCore({files: ['state-delta', 'state-delta-view'], autoRequires: false, context: context});
const { createLabelHold, createDeltaClient, createStreamSession } = context.StateDelta;
const plain = (value) => JSON.parse(JSON.stringify(value));

function clientHarness(getState = () => null, extra = {}) {
  const log = { applied: [], fulls: [], reconnects: [], flashes: 0 };
  const client = createDeltaClient({
    getState,
    apply: (partial, meta) => log.applied.push({ partial, meta }),
    fullState: (body) => log.fulls.push(body),
    reconnect: (id) => log.reconnects.push(id),
    flashSupply: () => { log.flashes += 1; },
    ...extra,
  });
  return { client, log };
}
const fullEvent = (seq, f = {}, epoch = 'e1') => ({ v: 1, t: 'full', cid: 7, epoch, seq, f: { phase: 'AUTO_FARM', hp: [10, 10], ...f }, state: { character: { charId: 7 }, n: seq } });
const deltaEvent = (seq, f = {}, epoch = 'e1') => ({ v: 1, t: 'delta', cid: 7, epoch, seq, f });

test('full is an authoritative reset: map change / teleport / respawn overwrite the hot fields and restart the ids', () => {
  const { client, log } = clientHarness(() => ({ derived: {} }));
  client.handle('full', fullEvent(5, { map: 'prt_fild08', x: 10, y: 11, hp: [50, 100], zeny: 7 }));
  client.handle('delta', deltaEvent(6, { hp: [10, 100] }));
  // respawn on another map: the full carries a seq that is not above the last one
  assert.equal(client.handle('full', fullEvent(7, { map: 'prontera', x: 150, y: 180, hp: [100, 100], sp: [20, 20], zeny: 7 })), 'full');
  const projected = plain(log.applied.at(-1).partial);
  assert.equal(projected.character.map, 'prontera');
  assert.equal(projected.derived.playerX, 150);
  assert.equal(projected.character.hp, 100);
  assert.equal(projected.derived.hp, 100, 'derived is written too, so it cannot mask the reset');
  assert.equal(client.lastId(), 'e1:7');
  assert.equal(client.handle('delta', deltaEvent(8, { hp: [90, 100] })), 'applied', 'ids continue from the full');
  assert.equal(client.handle('delta', deltaEvent(8, { hp: [1, 100] })), 'dup');
  assert.equal(log.fulls.length, 2);
});

test('a full for another character restarts the ids and the supply baseline; lastCid follows the stream', () => {
  const { client, log } = clientHarness();
  assert.equal(client.lastCid(), null);
  client.handle('full', fullEvent(8, { cycles: { supply: 3 } }));
  assert.equal(client.lastId(), 'e1:8');
  assert.equal(client.lastCid(), 7);
  client.handle('full', { ...fullEvent(2, { cycles: { supply: 9 } }), cid: 8 });
  assert.equal(client.lastId(), 'e1:2');
  assert.equal(client.lastCid(), 8);
  assert.equal(log.flashes, 0, "another character's supply count is no news");
});

test('delta application covers zeny, stats, status points, items and equipment', () => {
  const { client, log } = clientHarness(() => ({ derived: {} }));
  client.handle('full', fullEvent(1));
  client.handle('delta', deltaEvent(2, { zeny: 1234 }));
  let out = plain(log.applied.at(-1).partial);
  assert.equal(out.character.zeny, 1234);
  assert.equal(out.derived.zeny, 1234);
  client.handle('delta', deltaEvent(3, { stats: { str: 12, agi: 9, points: 4 } }));
  out = plain(log.applied.at(-1).partial);
  assert.equal(out.character.str, 12);
  assert.equal(out.derived.agi, 9);
  assert.equal(out.derived.statusPoint, 4);
  assert.equal(out.character.statusPoint, 4);
  assert.equal(out.character.vit, undefined, 'untouched stats stay out of the partial');
  // Native wire (persistent_agent_notify.hpp item_json, glue EQUIP): slots {i,id,n,...}, equip [[pos,nameid,refine]].
  client.handle('delta', deltaEvent(4, { inv: { gen: 2, d: [{ i: 3, id: 501, n: 7 }] } }));
  assert.deepEqual(plain(log.applied.at(-1).partial.inventory), [{ i: 3, id: 501, n: 7, inventoryIndex: 3, itemId: 501,
    amount: 7, inventoryGeneration: 2, equipped: false, equipMask: 0, refine: 0, cardIds: [] }]);
  client.handle('delta', deltaEvent(5, { equip: [[2, 1201, 0]] }));
  assert.deepEqual(plain(log.applied.at(-1).partial.equipment).map(({ slot, itemId, equipMask }) => ({ slot, itemId, equipMask })),
    [{ slot: 'rightHand', itemId: 1201, equipMask: 2 }]);
  client.handle('delta', deltaEvent(6, { hp: [3, 4] }));
  assert.equal('inventory' in log.applied.at(-1).partial, false, 'a delta without inv leaves the inventory alone');
  assert.equal('equipment' in log.applied.at(-1).partial, false);
});

test('補給中 hold is label-only: the data of the next state is applied immediately', () => {
  let now = 0;
  const timers = [];
  const written = [];
  const hold = createLabelHold({
    minMs: 1500, now: () => now, write: (label) => written.push(label),
    setTimer: (fn, ms) => { timers.push({ fn, at: now + ms }); return timers.length; }, clearTimer: () => {},
  });
  const { client, log } = clientHarness(() => ({ derived: {} }), {
    apply: (partial, meta) => {
      log.applied.push({ partial, meta });
      if (partial.derived.runtimePhase) hold.show(partial.derived.runtimePhase === 'SUPPLY' ? '補給中' : '掛機中');
    },
  });
  client.handle('full', fullEvent(1));
  now = 100;
  client.handle('delta', deltaEvent(2, { phase: 'SUPPLY' }));
  now = 200;
  client.handle('delta', deltaEvent(3, { phase: 'AUTO_FARM', hp: [77, 100], zeny: 4321, stats: { str: 20 } }));
  const last = plain(log.applied.at(-1).partial);
  assert.equal(last.character.hp, 77, 'HP applied at once');
  assert.equal(last.character.zeny, 4321, 'zeny applied at once');
  assert.equal(last.character.str, 20);
  assert.equal(written.at(-1), '補給中', 'only the label is still held');
  now = 1700;
  timers.at(-1).fn();
  assert.equal(written.at(-1), '掛機中');
});

test('stream session: one token per connection, resume on reconnect, taken stops it, takeOver starts fresh', () => {
  let n = 0;
  const session = createStreamSession(() => `tok-${(n += 1)}`);
  assert.deepEqual(plain(session.connect()), { token: 'tok-1', resume: false });
  session.accepted();
  assert.deepEqual(plain(session.connect()), { token: 'tok-1', resume: true }, 'reconnect / screen back on: same token');
  assert.equal(session.isTaken(), false);
  session.markTaken();
  assert.equal(session.isTaken(), true);
  session.takeOver();
  assert.equal(session.isTaken(), false);
  assert.deepEqual(plain(session.connect()), { token: 'tok-2', resume: false }, 'button: fresh connect takes over');
});

test('app.js wiring: delta=1 + token, taken stops stream and polling, overlay text and button', () => {
  const source = playerPageSource();
  assert.match(source, /&delta=1&token=\$\{encodeURIComponent\(token\)\}/);
  assert.match(source, /\(resume \? '&resume=1' : ''\)/);
  assert.match(source, /stream\.addEventListener\('taken', \(\) => \{\s*if \(stateStream === stream\) stateStreamTakenOver\(\);/);
  const takenOver = source.slice(source.indexOf('function stateStreamTakenOver'), source.indexOf('function continueHere'));
  assert.match(takenOver, /closeStateStream\(\)/);
  assert.match(takenOver, /clearInterval\(streamWatchdog\)/);
  assert.match(source, /if \(stateStream !== stream \|\| stateStreamSession\.isTaken\(\)\) return;/, 'no auto-retry once taken');
  assert.match(source, /if \(stateStreamSession\.isTaken\(\)\) return;\s*if \(options\?\.pushed\)/, 'no refresh while taken');
  assert.match(source, /addEventListener\('click', continueHere\)/);
  const authLost = source.slice(source.indexOf("if (/登入/.test(error.message))"), source.indexOf("worldLamp').textContent = '無法連線'"));
  assert.match(authLost, /stateStreamSession\.takeOver\(\);\s*showStateStreamTaken\(false\)/, 'auth loss clears the taken overlay');
  const logout = source.slice(source.indexOf("$('#logout').onclick"), source.indexOf("location.reload()", source.indexOf("$('#logout').onclick")));
  assert.match(logout, /stateStreamSession\.takeOver\(\);\s*showStateStreamTaken\(false\)/, 'logout clears the taken overlay');
  const html = read('../ops/ro-stack/dashboard/index.html');
  assert.match(html, /id="stateStreamTakenDialog"[^>]*class="[^"]*hidden/);
  assert.match(html, /<b id="stateStreamTakenTitle">已在其他視窗開啟<\/b>/);
  assert.match(html, /id="stateStreamTakenContinue"[^>]*>在這裡繼續<\/button>/);
  const css = read('../ops/ro-stack/dashboard/character-create-glass.css');
  assert.match(css, /\.ro-taken-card \{ width: min\(360px, calc\(100vw - 24px\)\); \}/, 'fits a 390 px phone');
});
