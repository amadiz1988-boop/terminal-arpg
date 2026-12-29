// G8L-211 W-C-19~22: the pushed gacha content (Native svcsnap GACHA) reaches the open gacha page as its entry, so /api/gacha is read
// once per opened page: a draw of 1, a draw of 10, an exchange and a reconnect read nothing more. Expected entries come from the other
// source: the export read (readGachaNativeModel's SQL path) of the same moment. Chain: scripts/lib/gacha-page-chain.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {chain, canDraw, flush, fireRetry} from './lib/gacha-page-chain.mjs';
import {browserRecoveryFixture} from './lib/browser-recovery-fixture.mjs';
import {readGachaEntry} from '../ops/ro-stack/gacha-media.mjs';
import {readGachaNativeModel, GACHA_MACHINES, gachaWeekStart} from '../ops/ro-stack/gacha-read-model.mjs';
import {GACHA_POLICY} from '../ops/ro-stack/dashboard/poc/gacha-v1/gacha-client.mjs';

// The command POST keeps its delivery identity in the browser's storage and locks: Node has neither.
const browser = browserRecoveryFixture();
Object.defineProperty(globalThis, 'localStorage', {value: browser.storage, configurable: true, writable: true});
Object.defineProperty(globalThis, 'navigator', {value: {locks: browser.locks}, configurable: true});

const CID = 7, AID = 8, NOW = 1792022400, clock = () => NOW * 1000;
const plain = (v) => JSON.parse(JSON.stringify(v));
const item = (itemId, amount, inventoryIndex, uniqueId = '0') => ({inventoryIndex, itemId, amount, equipMask: 0, identified: true, refine: 0, cardIds: [0, 0, 0, 0],
  itemIdentity: {internalId: inventoryIndex + 1, itemId, equip: 0, identify: 1, refine: 0, attribute: 0, expireTime: 0, favorite: 0, bound: 0, equipSwitch: 0,
    enchantGrade: 0, uniqueId, cards: [0, 0, 0, 0], options: Array.from({length: 5}, () => ({id: 0, value: 0, param: 0}))}});
// One moment of the character: what Native's svcsnap body says, what the mirror says and what the export rows say.
function world({rev = 20, gen = 10, coins = 1000, scrolls = 2, cards = 6, count = 65, map = 'g8l_hub'} = {}) {
  const inventory = [item(60000, coins, 0), item(6635, scrolls, 1, '21'), ...(cards ? [item(4001, cards, 2)] : [])];
  const machines = Object.fromEntries(GACHA_MACHINES.map((key) => [key, {
    prices: {weeklyCount: count, nextDraw: key === 'refine' ? 5 : null, tenDraw: key === 'refine' ? 75 : null, tenDrawPrices: key === 'refine' ? [5, 5, 5, 5, 5, 10, 10, 10, 10, 10] : []},
    admission: {canDraw: key === 'refine', canDrawTen: key === 'refine', reasonCode: key === 'refine' ? null : 'GACHA_COSTUME_LOCKED', tenReasonCode: key === 'refine' ? null : 'GACHA_COSTUME_LOCKED'}}]));
  const gacha = {schema: 'g8l125-gacha-read-model/1', accountId: AID, charId: CID, revision: rev, inventoryGeneration: gen, observedAtUnix: NOW - 1, maxAgeMs: 15000,
    weekStartUtc: gachaWeekStart(NOW), weekEndUtc: gachaWeekStart(NOW) + 604800, poolVersion: GACHA_POLICY.poolVersion,
    wallet: {itemId: 60000, balance: coins, source: 'inventory'}, machines, admission: {service_gacha_draw: true, service_gacha_redeem: true}};
  const status = {resident: true, hp: 500, maxHp: 900, sp: 40, maxSp: 80, zeny: 1000, map, x: 1, y: 1, runtimePhase: 'IDLE', weight: 120, maxWeight: 2400,
    inventorySlots: 3, inventoryMaxSlots: 100, controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', runtimeState: 'ACTIVE', agentMode: 'PERSISTENT_IDLE'};
  const character = {baseLevel: 50, jobLevel: 20, classId: 4, baseExp: 1, jobExp: 2, baseExpNext: 5, jobExpNext: 9, baseLevelMaxed: false, jobLevelMaxed: false,
    str: 1, agi: 1, vit: 1, int: 1, dex: 1, luk: 1, statusPoint: 0, skillPoint: 0};
  return {body: {schemaVersion: 1, serviceKind: 'GACHA', charId: CID, accountId: AID, revision: rev, inventoryGeneration: gen, status, character, inventory, skills: [], quests: [], gacha},
    f: {map, rev, zeny: 1000, weight: [120, 2400], job: 4, inv: {gen, n: inventory.length}}};
}
const account = {accountId: AID, characterId: CID};
// The export read of that moment: persistent rows + persistent_agent_live_gacha.
const exportNative = ({body}) => readGachaNativeModel(account, {
  sql: async () => [body.revision, body.inventoryGeneration, 0, NOW, Buffer.from(JSON.stringify(body.gacha)).toString('hex')].join('\t'),
  decodeHex: (hex) => Buffer.from(hex, 'hex').toString(),
  readState: async () => ({accountId: AID, charId: CID, agentEnabled: true, controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', revision: body.revision}),
  readLive: async () => ({fresh: true, accountId: AID, charId: CID, map: body.status.map, revision: body.revision}),
  readModel: async () => ({character: {revision: body.revision, inventoryGeneration: body.inventoryGeneration},
    inventory: body.inventory.map((row) => ({...row, inventoryGeneration: body.inventoryGeneration}))})});
const exportEntry = (w) => readGachaEntry(account, async () => ({fresh: true, map: w.body.status.map, revision: w.body.revision}), {enabled: true, readNative: () => exportNative(w)});

function drawReceipt(body, commandId, before, after) {
  const {commandId: _c, expectedRevision: _e, ...request} = body, n = request.drawCount;
  const prices = n === 1 ? [5] : [5, 5, 5, 5, 5, 10, 10, 10, 10, 10], cost = prices.reduce((a, b) => a + b);
  return {schema: 'g8l125-gacha-receipt/1', commandId, requestId: commandId, operation: 'GACHA_DRAW', accountId: AID, charId: CID, resultingRevision: after.body.revision,
    status: 'CONFIRMED', outcome: 'CONFIRMED', reason: 'OK', mutated: true, currencyItemId: 60000, currencySpent: cost, currencyDelta: -cost,
    currencyBefore: before.body.gacha.wallet.balance, currencyAfter: after.body.gacha.wallet.balance, inventoryGenerationBefore: before.body.inventoryGeneration, inventoryGenerationAfter: after.body.inventoryGeneration,
    weekStartUtc: gachaWeekStart(NOW), weeklyCountBefore: before.body.gacha.machines.refine.prices.weeklyCount, weeklyCountAfter: after.body.gacha.machines.refine.prices.weeklyCount,
    prices, rewards: Array.from({length: n}, () => ({itemId: 6635, amount: 1, tier: 'X'})), request};
}
const redeemReceipt = (body, commandId, before, after) => {
  const {commandId: _c, expectedRevision: _e, ...request} = body, [b, a] = [before, after].map((w) => w.body.gacha.wallet.balance);
  return {schema: 'g8l125-gacha-receipt/1', commandId, requestId: commandId, operation: 'GACHA_REDEEM', accountId: AID, charId: CID, resultingRevision: after.body.revision,
    status: 'CONFIRMED', outcome: 'CONFIRMED', reason: 'OK', mutated: true, currencyItemId: 60000, currencyDelta: a - b, currencyBefore: b, currencyAfter: a,
    inventoryGenerationAfter: after.body.inventoryGeneration, prices: [], rewards: [], request,
    picklog: [{itemId: 4001, amount: -request.amount, type: 'N'}, {itemId: 60000, amount: a - b, type: 'N'}],
    redeem: {source: 'inventory', sourceIndex: 2, itemId: 4001, amount: request.amount, itemIdentity: request.itemIdentity, inventoryGenerationBefore: before.body.inventoryGeneration,
      sourceAmountBefore: before.body.inventory[2].amount, sourceAmountAfter: before.body.inventory[2].amount - request.amount, storageGenerationBefore: null, storageGenerationAfter: null}};
};
const kafraOf = (w) => ({consistent: true, accountId: AID, charId: CID, revision: w.body.revision, inventoryGeneration: w.body.inventoryGeneration, storageGeneration: 3,
  inventory: w.body.inventory, storage: []});

// The page opened on the World Tree. The next world, the order of its frames and what is missing are the test's.
async function opened({now = world(), ...options} = {}) {
  const state = {now, sent: null};
  const h = chain({svc: true, clock, live: {map: now.f.map, revision: now.f.rev}, native: await exportNative(now), f: {phase: 'IDLE', mode: 'PERSISTENT_IDLE', ...now.f}, kafra: () => kafraOf(state.now),
    post: async (url, body) => { state.sent = {url, body}; return {command: {commandId: body.commandId, charId: CID, action: 'service_' + url.slice(5).replace('/', '_'), expectedRevision: body.expectedRevision, status: 'QUEUED', reasonCode: null, resultingRevision: null}}; }, ...options});
  for (let i = 0; i < 50 && !h.sse.length; i++) await flush();
  await flush();
  assert.equal(h.get('gachaHub.onHub()'), true); assert.equal(canDraw(h), true, 'usable from the one read');
  const reveals = []; h.reveals(reveals);
  let sid = 0;
  return Object.assign(h, {state, revealed: reveals,
    count: (url) => h.all.filter((u) => u === url).length,
    move(next) { state.now = next; h.hub.push(CID, next.f); },          // the state deltas of the change
    body(next = state.now) { h.content(next.body, ++sid); },
    hint(next = state.now) { h.hub.exportGacha(CID, {rev: next.body.revision, gen: next.body.inventoryGeneration, key: `${++sid}`}); },
    confirm(receipt) { h.bus.deliver({command: {commandId: receipt.commandId, charId: CID, action: state.sent.url, expectedRevision: state.sent.body.expectedRevision,
      status: 'CONFIRMED', reasonCode: null, resultingRevision: receipt.resultingRevision, confirmedAt: '2026-10-15T00:00:00Z', receipt}}); },
    async draw(n, next, order = ['body', 'hint', 'confirm']) {
      const before = state.now, done = h.get('liveTransaction')('draw', {machineId: 'refine', drawCount: n, poolVersion: GACHA_POLICY.poolVersion, inventoryGeneration: before.body.inventoryGeneration});
      await flush();
      const receipt = drawReceipt(state.sent.body, state.sent.body.commandId, before, next);
      h.move(next);
      for (const step of order) { if (step === 'confirm') h.confirm(receipt); else h[step](next); await flush(); }
      let ended = false; void done.then(() => { ended = true; }); await flush();
      assert.equal(ended, true, 'the last frame ends the wait, not its deadline');
      return done;
    },
    reconnect() { h.sse.at(-1).onerror(); return flush().then(() => { fireRetry(h.pushTimers); return flush(); }); }});
}
const one = {rev: 21, gen: 11, coins: 995, scrolls: 3, count: 66}, ten = {rev: 22, gen: 12, coins: 920, scrolls: 13, count: 76};

test('open, draw 1, draw 10, exchange, reconnect: /api/gacha is read once, at the opening; every entry equals the export read of that moment', async () => {
  const h = await opened();
  try {
    assert.equal((await h.draw(1, world(one))).ok, true);
    assert.equal(h.revealed.length, 1); assert.equal(h.revealed[0].results.length, 1); h.revealed[0].onClose();
    assert.deepEqual(plain(h.get('liveEntry')), plain(await exportEntry(world(one))), 'the pushed entry is GET /api/gacha\'s, field for field');
    assert.equal((await h.draw(10, world(ten))).ok, true);
    assert.equal(h.revealed.length, 2); assert.equal(h.revealed[1].results.length, 10); h.revealed[1].onClose();
    assert.equal(h.get('liveEntry.native.wallet.balance'), 920); assert.equal(h.get('client.pending'), null);
    assert.equal(h.count('/api/gacha'), 1); assert.equal(h.count('/api/kafra'), 0, 'the draw page needs no storage');
    await h.reconnect();
    assert.deepEqual(h.reentered, ['reconnect']);
    assert.equal(h.count('/api/gacha'), 1, 'a reconnect is answered by the server'); assert.equal(h.count('/api/kafra'), 0);
    assert.equal(h.get('liveEntry.native.revision'), 22);
    // Exchange: its page needs the storage, which the GACHA content does not carry: read when opened and once per change, never the entry.
    h.tab(1); await flush();
    assert.deepEqual([h.count('/api/gacha'), h.count('/api/kafra')], [1, 1]);
    const before = h.state.now, card = before.body.inventory[2];
    const done = h.get('liveTransaction')('redeem', {inventoryGeneration: 12, source: 'inventory', itemId: 4001, amount: 2, inventoryIndex: 2, itemIdentity: card.itemIdentity});
    await flush();
    const next = world({...ten, rev: 23, gen: 13, coins: 922, cards: 4});
    h.move(next); h.body(); await flush(); h.hint(); await flush();
    h.confirm(redeemReceipt(h.state.sent.body, h.state.sent.body.commandId, before, next)); await flush();
    assert.equal((await done).ok, true); assert.equal((await done).delta, 2);
    assert.deepEqual([h.count('/api/gacha'), h.count('/api/kafra')], [1, 2], 'one storage read for the exchange');
    assert.deepEqual(h.rereads, []); assert.deepEqual(h.logs, []); assert.equal(h.gachaPush.metrics.lost, 0);
    assert.equal(h.relayTimers.size, 0, 'no deadline is left running');
  } finally { h.stop(); }
});

for (const order of [['hint', 'body', 'confirm'], ['confirm', 'hint', 'body'], ['confirm', 'body', 'hint'], ['hint', 'confirm', 'body']])
  test(`a draw whose frames come as ${order.join(' → ')} reveals once and reads nothing`, async () => {
    const h = await opened();
    try {
      assert.equal((await h.draw(1, world(one), order)).ok, true);
      assert.equal(h.revealed.length, 1); assert.equal(h.count('/api/gacha'), 1); assert.equal(h.relayTimers.size, 0);
    } finally { h.stop(); }
  });

for (const order of [['body', 'hint'], ['hint', 'body']]) test(`${order.join(' then ')}: the change is drawn once; the same content again is not drawn`, async () => {
  const h = await opened();
  try {
    const plate = h.get("(() => { let n = 0; const real = renderPages; renderPages = () => { n++; real(); }; return () => n; })()");
    h.move(world(one)); await flush(); const base = plate();
    for (const step of order) { h[step](); await flush(); }
    assert.equal(plate() - base, 1); h.body(); await flush(); assert.equal(plate() - base, 1);
    assert.equal(h.get('liveEntry.native.revision'), 21); assert.equal(h.count('/api/gacha'), 1);
  } finally { h.stop(); }
});

test('an older content never replaces a newer one, and causes no read', async () => {
  const h = await opened();
  try {
    h.move(world(ten)); h.body(); await flush(); assert.equal(h.get('liveEntry.native.revision'), 22);
    h.body(world(one)); await flush();
    assert.equal(h.get('liveEntry.native.revision'), 22); assert.equal(h.count('/api/gacha'), 1);
  } finally { h.stop(); }
});

for (const [name, send, reason] of [
  ['Native could not send it', (h, w) => h.contentLost(w.body.revision, w.body.inventoryGeneration, 9), 'LOST'],
  ['its parts do not agree with each other', (h, w) => h.body({body: {...w.body, gacha: {...w.body.gacha, wallet: {...w.body.gacha.wallet, balance: 1}}}}), 'MISMATCH'],
  ['it is of another account', (h, w) => h.body({body: {...w.body, accountId: 9}}), 'MISMATCH'],
  ['it was announced and did not come', async (h) => { h.hint(); await flush(); assert.equal(h.count('/api/gacha'), 1, 'not before the deadline'); const [t] = [...h.relayTimers.keys()]; assert.equal(t.ms, 5000); h.relayTimers.delete(t); t.fn(); }, 'NOT_DELIVERED'],
]) test(`no usable content (${name}): exactly one read, with its reason noted on both sides; the result is right`, async () => {
  const h = await opened();
  try {
    const next = world(one); h.move(next); h.db.native = await exportNative(next);
    await send(h, next); await flush(64);
    assert.equal(h.count('/api/gacha'), 2); assert.deepEqual(h.rereads, ['GACHA_REREAD ' + reason]);
    assert.equal(h.logs.length, 1); assert.match(h.logs[0], new RegExp(`GACHA_CONTENT_LOST cid=7 reason=${reason}$`));
    assert.equal(h.get('liveEntry.native.revision'), 21); assert.equal(canDraw(h), true);
  } finally { h.stop(); }
});

test('a body of another character never becomes a content: the relay reports it lost, one read', async () => {
  const h = await opened();
  try {
    h.content({...h.state.now.body, charId: 99}, 5); await flush();
    assert.equal(h.get('liveEntry.charId'), 7); assert.equal(h.count('/api/gacha'), 2); assert.deepEqual(h.rereads, ['GACHA_REREAD LOST']);
  } finally { h.stop(); }
});

test('a draw whose content is lost settles from one read, not two', async () => {
  const h = await opened();
  try {
    const next = world(one); h.db.native = await exportNative(next);
    h.lose = () => h.contentLost(21, 11, 9);
    assert.equal((await h.draw(1, next, ['confirm', 'lose', 'hint'])).ok, true);
    assert.equal(h.revealed.length, 1); assert.equal(h.count('/api/gacha'), 2);
  } finally { h.stop(); }
});

test('reconnect after the character changed meanwhile: the content in hand is not confirmed, so the page reads once', async () => {
  const h = await opened();
  try {
    h.move(world(one)); h.body(); await flush();
    h.hub.f = {...h.hub.f, ...world(ten).f}; h.db.native = await exportNative(world(ten)); // changed while the page was away
    await h.reconnect();
    assert.equal(h.count('/api/gacha'), 2); assert.deepEqual(h.rereads, ['GACHA_REREAD RECONNECT']);
    assert.equal(h.get('liveEntry.native.revision'), 22);
  } finally { h.stop(); }
});

test('off the World Tree nothing is sent; the open-gacha list is bounded and does no SQL', async () => {
  const h = await opened();
  try {
    h.move(world({map: 'pay_dun00'})); await flush(); assert.equal(h.gachaPush.size(), 0);
    const sent = h.gachaPush.metrics.content + h.gachaPush.metrics.lost; h.body(); h.hint(); await flush();
    assert.equal(h.gachaPush.metrics.content + h.gachaPush.metrics.lost, sent); assert.equal(h.count('/api/gacha'), 1);
    for (let id = 1000; id < 1000 + 600; id++) h.gachaPush.opened({accountId: id, characterId: id});
    assert.equal(h.gachaPush.size(), 512);
    const text = readFileSync(new URL('../ops/ro-stack/persistent-agent/gacha-push.mjs', import.meta.url), 'utf8');
    assert.doesNotMatch(text, /setInterval|setTimeout|\bsql\s*\(|fetch\(/);
  } finally { h.stop(); }
});

// An exchange is checked against /api/kafra's rows, which may still be the old ones when the command is confirmed. Expected: the read
// after Native's notice settles that same exchange, once (150137's first exchange on Production stayed pending until the page was reopened).
const CATALOG = JSON.parse(readFileSync(new URL('../ops/ro-stack/dashboard/card-synthesis-pools.json', import.meta.url), 'utf8'));
const unwritten = () => ({consistent: false, available: false, accountId: AID, charId: CID, reason: 'KAFRA_READBACK_STALE'});
const NEXT = [world(), world({rev: 21, gen: 11, coins: 1002, cards: 4}), world({rev: 22, gen: 12, coins: 1004, cards: 2})];
async function exchangePage() {
  const rows = {answer: () => kafraOf(NEXT[0])}, timers = new Map();
  let receipt = null, id = 0;
  const h = await opened({page: 'exchange', catalog: CATALOG, kafra: () => rows.answer(), readCommand: () => ({command: h.command(receipt)}),
    busTimers: {setTimer: (fn, ms) => { timers.set(++id, {fn, ms}); return id; }, clearTimer: (t) => timers.delete(t)}});
  return Object.assign(h, {rows,
    command: (r) => ({commandId: r.commandId, charId: CID, action: 'service_gacha_redeem', expectedRevision: h.state.sent.body.expectedRevision,
      status: 'CONFIRMED', reasonCode: null, resultingRevision: r.resultingRevision, confirmedAt: '2026-10-15T00:00:00Z', receipt: r}),
    reads: () => h.count('/api/kafra'), message: () => h.get('transactionMessage'), pending: () => h.get('client.pending'),
    written(n) { rows.answer = () => kafraOf(NEXT[n]); },
    // Picks `count` × 2 cards; the caller sends the frames of the nth command with `frames`.
    async exchange(count = 1) {
      const card = h.state.now.body.inventory[2], pick = {source: 'inventory', itemId: 4001, itemIdentity: card.itemIdentity, amount: 2, name: '卡片', slot: 2}, state = {};
      void h.get('redeemBatch')(Array(count).fill(pick)).then((value) => { state.value = plain(value); });
      await flush(); return state;
    },
    async frames(n, order) {
      const {body} = h.state.sent; receipt = redeemReceipt(body, body.commandId, NEXT[n - 1], NEXT[n]);
      if (h.state.now !== NEXT[n]) h.move(NEXT[n]);
      for (const step of order) { if (step === 'confirm') h.confirm(receipt); else h[step](NEXT[n]); await flush(); }
    },
    deadline() { const due = [...timers].filter(([, t]) => t.ms === 6000); assert.equal(due.length, 1); timers.delete(due[0][0]); due[0][1].fn(); return flush(); }, timers});
}
async function exchangeAgain(h, n) { // the next exchange goes out at once and settles from rows that are written
  h.written(n); const next = await h.exchange(); await h.frames(n, ['body', 'hint', 'confirm']);
  assert.deepEqual(next.value, {done: 1, coins: 2, cards: 2, stopped: ''});
}

for (const [name, answer] of [['not consistent', unwritten], ['still those of before', () => kafraOf(NEXT[0])]])
  for (const order of [['body', 'confirm'], ['confirm', 'body'], ['confirm']])
    test(`exchange, rows ${name}, ${order.join(' → ')} → notice: settled once by the read after the notice, and the next one goes out`, async () => {
      const h = await exchangePage();
      try {
        h.rows.answer = answer;
        const batch = await h.exchange(); await h.frames(1, order);
        assert.notEqual(batch.value?.done, 1, 'not reported before the rows prove it'); assert.ok(h.pending()); const reads = h.reads();
        h.written(1);
        await h.frames(1, order.includes('body') ? ['hint'] : ['hint', 'body']);
        assert.equal(h.pending(), null, 'the command is settled: the next exchange is not blocked'); assert.deepEqual(batch.value, {done: 1, coins: 2, cards: 2, stopped: ''});
        assert.match(h.message(), /^兌換完成：2 張，轉蛋貨幣 \+2$/); assert.equal(h.revealed.length, 1); assert.equal(h.revealed[0].results[0].qty, 2);
        assert.ok(h.reads() - reads <= 1, 'one read for the notice');
        const settledReads = h.reads(); // the same frames again change nothing
        await h.frames(1, ['hint', 'body', 'confirm']);
        assert.equal(h.revealed.length, 1); assert.equal(h.reads(), settledReads); assert.equal(h.get('liveEntry.native.wallet.balance'), 1002);
        h.revealed[0].onClose(); assert.equal(h.get("canTransact('redeem')"), true);
        await exchangeAgain(h, 2); assert.equal(h.revealed.length, 2); assert.equal(h.count('/api/gacha'), 1);
      } finally { h.stop(); }
    });

test('exchange: the notice overtakes the answer that still says not consistent: one more read settles it', async () => {
  const h = await exchangePage();
  try {
    let answer; h.rows.answer = () => new Promise((resolve) => { answer = () => resolve(unwritten()); });
    const batch = await h.exchange(), reads = h.reads(); await h.frames(1, ['body', 'confirm', 'hint']);
    assert.equal(batch.value, undefined); h.written(1); answer(); await flush();
    assert.deepEqual(batch.value, {done: 1, coins: 2, cards: 2, stopped: ''}); assert.equal(h.reads() - reads, 2); assert.equal(h.revealed.length, 1);
  } finally { h.stop(); }
});

test('exchange whose rows are read when the character has already changed again: settled from its own receipt, not left pending', async () => {
  const h = await exchangePage();
  try {
    h.rows.answer = unwritten; const batch = await h.exchange(); await h.frames(1, ['body', 'confirm']);
    const later = world({rev: 25, gen: 13, coins: 1002, cards: 4}); h.rows.answer = () => kafraOf(later); h.move(later); h.body(later); h.hint(later); await flush();
    assert.equal(h.pending(), null); assert.deepEqual(batch.value, {done: 1, coins: 2, cards: 2, stopped: ''}); assert.equal(h.revealed.length, 1);
  } finally { h.stop(); }
});

test('exchange whose storage read fails outright: manual as before, no wait for a notice; the query settles it', async () => {
  const h = await exchangePage();
  try {
    h.rows.answer = () => { throw Error('network'); }; const batch = await h.exchange(); await h.frames(1, ['body', 'confirm']);
    assert.equal(batch.value?.done, 0); assert.ok(h.pending()); assert.equal([...h.timers.values()].filter((t) => t.ms === 6000).length, 0);
    const reads = h.reads(); h.written(1); await h.frames(1, ['hint']); assert.equal(h.reads(), reads, 'a failed read is not repeated by itself');
    h.button('查詢原指令').onclick(); await flush(); assert.equal(h.pending(), null); assert.match(h.message(), /兌換完成/);
  } finally { h.stop(); }
});

test('exchange of two picks: the first one\'s late rows do not end the batch', async () => {
  const h = await exchangePage();
  try {
    h.rows.answer = unwritten; const batch = await h.exchange(2); await h.frames(1, ['body', 'confirm']);
    h.written(1); await h.frames(1, ['hint']); assert.equal(batch.value, undefined);
    h.written(2); await h.frames(2, ['body', 'hint', 'confirm']);
    assert.deepEqual(batch.value, {done: 2, coins: 4, cards: 4, stopped: ''}); assert.equal(h.revealed.length, 1);
  } finally { h.stop(); }
});

for (const exit of ['the late notice', 'the manual query']) test(`exchange whose notice does not come: to be confirmed, nothing is read by time, not locked; ${exit} settles it once`, async () => {
  const h = await exchangePage();
  try {
    h.rows.answer = unwritten; const batch = await h.exchange(); await h.frames(1, ['body', 'confirm']); const reads = h.reads();
    await h.deadline();
    assert.equal(h.reads(), reads); assert.ok(h.pending()); assert.equal(h.revealed.length, 0); assert.equal(h.get('busy'), false);
    assert.match(h.message(), /確認/); assert.equal(h.button('查詢原指令').disabled, false); assert.equal(h.button('重試原指令').disabled, true);
    assert.equal([...h.timers.values()].filter((t) => t.ms === 6000).length, 0, 'one deadline, no repeat');
    h.written(1);
    if (exit === 'the late notice') await h.frames(1, ['hint']); else { h.button('查詢原指令').onclick(); await flush(); }
    assert.equal(h.pending(), null); assert.match(h.message(), /兌換完成，轉蛋貨幣 \+2/); assert.equal(batch.value.done, 0);
    const text = h.message(); await h.frames(1, ['hint', 'confirm']); assert.equal(h.message(), text); assert.equal(h.revealed.length, 0);
    await exchangeAgain(h, 2);
  } finally { h.stop(); }
});

for (const [name, leave] of [['the tab', async (h) => { await h.deadline(); h.tab(0); }], ['the page', (h) => h.leave()], ['the character', (h) => h.get('liveEntry = {...liveEntry, charId: 99}')]])
  test(`exchange waiting for its rows: leaving ${name} ends the wait; the notice reports nothing there`, async () => {
    const h = await exchangePage();
    try {
      h.rows.answer = unwritten; const batch = await h.exchange(); await h.frames(1, ['body', 'confirm']);
      await leave(h); await flush(); h.written(1); await h.frames(1, ['hint']);
      if (name === 'the tab') {
        assert.ok(h.pending(), 'left to the manual query'); h.button('查詢原指令').onclick(); await flush();
        assert.equal(h.pending(), null); assert.match(h.message(), /兌換完成，轉蛋貨幣 \+2/);
      }
      assert.equal(h.revealed.length, 0); assert.notEqual(batch.value?.done, 1);
      if (name !== 'the character') assert.deepEqual([batch.value.done, batch.value.stopped], [0, '已離開交易畫面']);
    } finally { h.stop(); }
  });

// Last: a taken-over page's lock is shared by every page of this process.
test('another device takes the character: the content of this page is not sent to it, and the first page is sent nothing more', async () => {
  const h = await opened();
  try {
    h.move(world(one)); h.body(); await flush(); assert.equal(h.gachaPush.size(), 1);
    const writes = [];
    h.broker.subscribe({response: {on() {}, once() {}, writeHead() {}, end() {}, removeListener() {}, write(x) { writes.push(String(x)); return true; }},
      accountId: AID, characterId: CID, optIn: true, token: 'other-device', sessionHash: 't'});
    await flush();
    assert.equal(h.gachaPush.size(), 0, 'the other device has not opened the gacha');
    const shown = h.get('liveEntry.native.revision'), reads = h.count('/api/gacha');
    h.move(world(ten)); h.body(); await flush();
    assert.equal(writes.join('').includes('"snapshot"'), false, 'no bag for a page without the gacha');
    assert.equal(h.get('liveEntry.native.revision'), shown); assert.ok(h.count('/api/gacha') <= reads + 1);
  } finally { h.stop(); }
});
