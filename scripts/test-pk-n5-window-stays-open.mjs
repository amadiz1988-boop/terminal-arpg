// G8L-211 PK-N5 2a R6: a service window a player leaves open stays usable. Native writes persistent_agent_live_status only at a
// state transition (2a), so a row's updated_at is how long the state has lasted, not whether the character is alive; the proof of
// "now" is the push mirror (rAthena sends a list once, clif_storagelist storage.cpp:175, then only the changes: silence means
// unchanged). Everything here runs the real dashboard.mjs readers on a real relay + mirror; the clock is this file's own. The
// database side is what Native 2a leaves: live_status at the last transition, the refine / gacha / storage rows of a watched
// character rewritten every 10 s (kLiveWatchedServiceMs), nothing else refreshed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { createLiveProjection } from '../ops/ro-stack/pa-live-projection.mjs';
import * as serviceSnapshots from '../ops/ro-stack/persistent-agent/service-snapshots.mjs';
import { createLiveStatusView } from '../ops/ro-stack/persistent-agent/web-canary.mjs';
import { readRefineSnapshot as readRefineModel } from '../ops/ro-stack/persistent-agent/refine-read-model.mjs';
import { validateRefineIntent } from '../ops/ro-stack/dashboard/refine-contract.mjs';
import { readCardSynthesisSnapshot as readCardSynthesisModel, loadCardSynthesisCatalog } from '../ops/ro-stack/persistent-agent/card-synthesis-read-model.mjs';
import { merchantSnapshot } from '../ops/ro-stack/dashboard/merchant-contract.mjs';
import { kafraSnapshot, kafraServiceProjection, kafraItemStorable } from '../ops/ro-stack/dashboard/kafra-contract.mjs';
import { readGachaNativeModel, GACHA_MACHINES, gachaWeekStart } from '../ops/ro-stack/gacha-read-model.mjs';
import { GACHA_POLICY } from '../ops/ro-stack/dashboard/poc/gacha-v1/gacha-client.mjs';
import { readAuctionCharacter } from '../ops/ro-stack/auction-service.mjs';
import { createWorldTreeServer } from '../ops/ro-stack/dashboard/world-tree/server.mjs';
import * as exchangeHandler from '../ops/ro-stack/dashboard/world-tree/handlers/item_exchange.mjs';
import { FakeTransport } from './g211-notify-fixtures.mjs';

const CID = 7, AID = 8, EPOCH = 'e1', LANE_MS = 10_000, MINUTE = 60_000;
const OPENED = Date.UTC(2026, 11, 22, 4, 0, 0); // a Tuesday noon in Taipei: 60 s later is the same gacha week
const account = { characterId: CID, accountId: AID };
let now = OPENED;
Date.now = () => now;

const dashboard = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const cut = (from, to) => {
  const start = dashboard.indexOf(from), end = dashboard.indexOf(to, start);
  assert.ok(start >= 0 && end > start, from);
  return dashboard.slice(start, end + to.length);
};
const SOURCE = [
  cut('const serviceSnapshots = createServiceSnapshots(', '\n'), cut('const exportReaders = {', '};\n'), cut('const windowReaders = ', '\n'),
  ...['function parsePersistentAgentLiveStatusRow(', 'async function readPersistentAgentLiveStatusRow(', 'function parseLiveCharacterRow(',
    'function parseLiveInventoryRows(', 'function parseLiveSkillRows(', 'function parseLiveEntityRows(', 'function parseLiveQuestRows(',
    'async function readServerAgentReadModel(', 'async function readRefineSnapshot(', 'function gachaNativeReaders(',
    'async function readCardSynthesisSnapshot(', 'async function readMerchantSnapshot(', 'async function readKafraSnapshot('].map(name => cut(name, '\n}\n')),
  cut('const jobChangeReaders = {', '\n};\n'),
  `const auction = { ${cut('character: (account) => readAuctionCharacter(', ' });').slice(0, -' });'.length)} };`,
  '({ serviceSnapshots, windowReaders, readRefineSnapshot, readCardSynthesisSnapshot, readMerchantSnapshot, readKafraSnapshot, gachaNativeReaders, auction })',
].join('\n');

const hex = value => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('hex');
const identity = (itemId, uniqueId) => ({ internalId: 1, itemId, equip: 0, identify: 1, refine: 0, attribute: 0, expireTime: 0, favorite: 0,
  bound: 0, equipSwitch: 0, enchantGrade: 0, uniqueId, cards: [0, 0, 0, 0], options: Array.from({ length: 5 }, () => ({ id: 0, value: 0, param: 0 })) });
const cards = loadCardSynthesisCatalog().pools.NORMAL;
const EXCHANGE = { serviceId: 'exchange', kind: 'EXCHANGE', npcName: 'G8L_WtExchange', targetMap: 'g8l_hub', displayName: 'Clerk', title: '兌換',
  handlerId: 'item_exchange', action: 'service_item_exchange', operation: 'ITEM_EXCHANGE', open: 'ENABLED', fee: { status: 'SET', zeny: 5 },
  params: { inputItemId: 909, inputQuantity: 3 } };
const MAPS = { REFINE: 'prt_in', MERCHANT: 'prontera' };
const KINDS = ['AUCTION', 'GACHA', 'REFINE', 'CARD_SYNTHESIS', 'MERCHANT', 'KAFRA', 'JOB_CHANGE', 'EXCHANGE'];

// One character, one window kind: the game state (Native memory), what was last written to the database, and what was pushed.
function rig(kind) {
  now = OPENED;
  const game = { rev: 20, gen: 10, zeny: 1000, map: MAPS[kind] ?? 'g8l_hub', weight: 120, etc: 5 };
  const transport = Object.assign(new FakeTransport(), { svc: true });
  const relay = new PaNotifyRelay({ transport });
  const live = createLiveProjection({ relay });
  transport.up();
  let seq = 0, sid = 0;
  const statusReads = [];
  const inventory = g => [[0, 60000, 1000], [1, cards.cards[0], cards.inputCount], [3, 909, g.etc]].map(([inventoryIndex, itemId, amount]) => ({ inventoryIndex, itemId,
    amount, equipMask: 0, identified: true, refine: 0, cardIds: [0, 0, 0, 0], itemIdentity: identity(itemId, `90${inventoryIndex}`) }));
  const shop = g => ({ schemaVersion: 1, available: true, map: g.map, zeny: g.zeny, shops: [{ npcName: 'ToolDealer', targetMap: g.map, shopType: 'NORMAL_ZENY',
    buy: [{ itemId: 501, unitPrice: 50, maxQuantityPerCommand: 100 }], sell: [] }] });
  const refine = g => ({ schemaVersion: 1, available: true, accountId: AID, charId: CID, revision: String(g.rev), inventoryGeneration: String(g.gen),
    items: inventory(g).map(r => ({ inventoryIndex: r.inventoryIndex, itemId: r.itemId, inventoryGeneration: String(g.gen), currentRefine: 0,
      identity: { nameid: r.itemId }, eligible: true, reason: '', options: [{ costType: 0, materialItemId: 1010, materialAmount: 1, zeny: 50, eligible: true,
        reason: '', blessingAllowed: true, blessingItemId: 6635, blessingAmount: 2, blessingEligible: true, blessingReason: '' }] })) });
  const gacha = (g, at) => ({ schema: 'g8l125-gacha-read-model/1', accountId: AID, charId: CID, revision: g.rev, inventoryGeneration: g.gen,
    observedAtUnix: Math.floor(at / 1000), maxAgeMs: 15000, weekStartUtc: gachaWeekStart(at / 1000), weekEndUtc: gachaWeekStart(at / 1000) + 604800,
    poolVersion: GACHA_POLICY.poolVersion, wallet: { itemId: 60000, balance: 1000, source: 'inventory' },
    machines: Object.fromEntries(GACHA_MACHINES.map(key => [key, { prices: { weeklyCount: 0, nextDraw: 5, tenDraw: 50, tenDrawPrices: [] },
      admission: { canDraw: true, canDrawTen: true, reasonCode: null, tenReasonCode: null } }])),
    admission: { service_gacha_draw: true, service_gacha_redeem: true } });
  const storage = { schemaVersion: 1, accountId: AID, storId: 0, capacity: 600, usedSlots: 1,
    entries: [{ storageIndex: 0, itemId: 512, amount: 3, itemIdentity: identity(512, '13') }], service: { map: 'g8l_hub', npc: '#G8L_HubStorage', storageMenuIndex: 1 } };

  let written = null; // live_status as last written, and when
  const transition = () => { written = { ...game, at: now }; };
  const laneAt = () => Math.max(written.at, OPENED + Math.floor((now - OPENED) / LANE_MS) * LANE_MS);
  const liveReads = []; // every statement that names a persistent_agent_live_* table
  const sql = async query => {
    if (/persistent_agent_live_/.test(query)) liveReads.push(query);
    const w = written;
    if (query.includes("JOIN persistent_agent_live_status l")) {
      statusReads.push(query);
      return hex({ charId: CID, accountId: AID, name: 'Tester', revision: String(game.rev), liveRevision: String(w.rev), characterRevision: String(game.rev),
        inventoryGeneration: String(game.gen), zeny: w.zeny, map: w.map, resident: 1, owner: 'SERVER_AGENT', slots: 3, maxSlots: 100, weight: w.weight,
        maxWeight: 2400, guildLeader: 0, ageMs: now - w.at });
    }
    if (query.includes("JSON_OBJECT('inventoryIndex'")) return inventory(game).map(r => hex({ inventoryIndex: r.inventoryIndex, inventoryGeneration: String(game.gen),
      itemId: r.itemId, amount: r.amount, identityJson: JSON.stringify(r.itemIdentity) })).join('\n');
    if (query.includes("JSON_OBJECT('name'")) return hex({ name: 'Tester', revision: String(game.rev), owner: 'SERVER_AGENT', guildLeader: 0 });
    if (query.includes('information_schema')) return '1\t1';
    if (query.includes('FROM persistent_agent_live_status')) {
      statusReads.push(query);
      return [CID, AID, w.rev, '1', 500, 900, 40, 80, w.zeny, w.map, 150, 180, 'IDLE', 501, 2, 'SERVER_AGENT', 'SERVER_AGENT', 'ACTIVE', 'PERSISTENT_IDLE',
        '2026-12-22 12:00:00.000', now - w.at, w.weight, 2400, 'NULL'].join('\t');
    }
    if (query.includes('FROM persistent_agent_live_character')) return [game.rev, game.gen, 50, 20, 4, 1000, 200, 10, 11, 12, 13, 14, 15, 3, 1, 5000, 900, 0, 0].join('\t');
    if (query.includes('FROM persistent_agent_live_inventory')) return inventory(game).map(r => [r.inventoryIndex, game.gen, r.itemId, r.amount, 0, '1', 0, 0, 0, 0, 0,
      ...(query.includes('identity_json') ? [hex(r.itemIdentity)] : [])].join('\t')).join('\n');
    if (query.includes('persistent_agent_live_shop')) return [game.rev, game.gen, hex(shop(game))].join('\t');
    if (query.includes('persistent_agent_live_refine')) return [game.rev, game.gen, hex(refine(game)), now - laneAt()].join('\t');
    if (query.includes('persistent_agent_live_gacha')) return [game.rev, game.gen, now - laneAt(), Math.floor(now / 1000), hex(gacha(game, laneAt()))].join('\t');
    if (query.includes('stor_id=0')) return [game.rev, 41, 1, '', laneAt(), hex(storage)].join('\t');
    if (/stor_id BETWEEN|live_skill|live_quest|live_entity/.test(query)) return '';
    return assert.fail(`unexpected SQL: ${query}`);
  };
  const readAgentStateRow = async () => ({ charId: CID, accountId: AID, agentEnabled: true, controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT',
    revision: game.rev, agentMode: 'PERSISTENT_IDLE', targetRules: null });
  const decodeHexText = value => Buffer.from(String(value), 'hex').toString('utf8');
  const server = runInNewContext(SOURCE, { Number, JSON, Promise, String, Buffer, SyntaxError, Date, ...serviceSnapshots, sql, readAgentStateRow, decodeHexText,
    stateSseBroker: { relay, live }, LIVE_STATUS_MAX_AGE_MS: 15000, HttpError: Error, SUPPLY_TOWN_STORAGE: {}, createLiveStatusView, readRefineModel,
    readCardSynthesisModel, merchantSnapshot, kafraSnapshot, kafraServiceProjection, kafraItemStorable, readAuctionCharacter,
    catalogEntry: id => ({ name: `item-${id}` }), resolveItemAsset: () => null,
    persistentAgentReadModelSchemaUnavailable: () => false, persistentAgentLiveStatusSchemaUnavailable: () => false });
  const exchange = createWorldTreeServer({ services: [EXCHANGE], handlers: { item_exchange: { ...exchangeHandler, HANDLER: { ...exchangeHandler.HANDLER, status: 'READY' } } },
    readers: (charId, k) => server.windowReaders(charId, k), maxAgeMs: () => 15000, HttpError: class extends Error { constructor(status, code) { super(code); } } });

  const push = () => {
    const f = { rev: game.rev, resident: true, zeny: game.zeny, map: game.map, weight: [game.weight, 2400], job: '4', owner: 'SERVER_AGENT', own: 'SERVER_AGENT',
      inv: { gen: game.gen, n: 3, d: [] } };
    seq += 1;
    transport.emit({ v: 1, t: seq === 1 || relay.position(CID) === null ? 'full' : 'delta', cid: CID, epoch: EPOCH, seq, f });
  };
  // Native push_service_snapshot: the window's body as service_snapshot_json builds it, in 5,880-byte parts.
  const snapshot = ({ lost = null, edit = body => body } = {}) => {
    const status = { resident: true, hp: 500, maxHp: 900, sp: 40, maxSp: 80, zeny: game.zeny, map: game.map, x: 150, y: 180, runtimePhase: 'IDLE', supplyItemId: 501,
      supplyItemAmount: 2, inventorySlots: 3, inventoryMaxSlots: 100, weight: game.weight, maxWeight: 2400, supplyRequired: false, supplyReason: '',
      controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', runtimeState: 'ACTIVE', agentMode: 'PERSISTENT_IDLE' };
    const character = { baseLevel: 50, jobLevel: 20, classId: 4, baseExp: 1000, jobExp: 200, baseExpNext: 5000, jobExpNext: 900, baseLevelMaxed: false,
      jobLevelMaxed: false, str: 10, agi: 11, vit: 12, int: 13, dex: 14, luk: 15, statusPoint: 3, skillPoint: 1 };
    const extra = { MERCHANT: { shop: shop(game) }, REFINE: { refine: refine(game) }, GACHA: { gacha: gacha(game, now) },
      KAFRA: { storages: [{ storId: 0, revision: game.rev, storageGeneration: 41, available: true, activeCommandId: '', updatedAt: now, snapshot: storage }] } }[kind] ?? {};
    if (lost !== null) { sid += 1; transport.emit({ v: 1, t: 'svcsnap', cid: CID, epoch: EPOCH, serviceKind: kind, sid, rev: game.rev, gen: game.gen, ts: 1, part: 0, parts: 0, lost }); return; }
    const raw = Buffer.from(JSON.stringify(edit({ schemaVersion: 1, serviceKind: kind, charId: CID, accountId: AID, revision: game.rev, inventoryGeneration: game.gen,
      status, character, inventory: inventory(game), skills: [], quests: [], ...extra })));
    const parts = Math.ceil(raw.length / 5880);
    sid += 1;
    for (let i = 0; i < parts; i++) transport.emit({ v: 1, t: 'svcsnap', cid: CID, epoch: EPOCH, serviceKind: kind, sid, rev: game.rev, gen: game.gen, ts: 1,
      part: i + 1, parts, d: raw.subarray(i * 5880, (i + 1) * 5880).toString('base64') });
  };
  // What the server does when the player acts: the same read the window shows, then its admission rule. true = accepted.
  const act = async () => {
    const id = '11111111-1111-4111-8111-111111111111', head = { commandId: id, expectedRevision: game.rev, inventoryGeneration: game.gen };
    if (kind === 'AUCTION') return (await server.auction.character(account)).consistent === true;
    if (kind === 'GACHA') return (await readGachaNativeModel(account, { ...server.gachaNativeReaders(account) }))?.available === true;
    if (kind === 'REFINE') {
      const s = await server.readRefineSnapshot(account);
      if (!s.consistent) return false;
      return validateRefineIntent(s, { ...head, action: 'service_refine_item', inventoryIndex: 3, itemId: 909, materialItemId: 1010, costType: 0,
        useBlessing: false, npcName: 'Hollgrehenn', targetMap: 'prt_in' }).commandId === id;
    }
    if (kind === 'EXCHANGE') return exchange.payloadFor(account, { ...head, action: EXCHANGE.action, npcName: EXCHANGE.npcName, targetMap: EXCHANGE.targetMap,
      inputs: [{ inventoryIndex: 3, itemId: 909, quantity: 3 }] }).then(p => p.inputs.length === 1, () => false);
    if (kind === 'JOB_CHANGE') { // no server read model of its own: the window's readers are the whole check
      const readers = server.windowReaders(CID, kind), row = await readers.readLive(CID);
      return createLiveStatusView(row).fresh && row.revision === game.rev && (await readers.readModel(CID)).character.inventoryGeneration === game.gen;
    }
    const s = await { CARD_SYNTHESIS: server.readCardSynthesisSnapshot, MERCHANT: server.readMerchantSnapshot, KAFRA: server.readKafraSnapshot }[kind](account);
    return s.consistent === true && s.available === true;
  };
  // The player's own operation: Native commits it (revision, items, zeny, weight), pushes the change and writes the transition.
  const operate = () => { Object.assign(game, { rev: game.rev + 1, gen: game.gen + 1, zeny: game.zeny - 50, weight: game.weight - 1, etc: game.etc - 1 }); push(); transition(); };
  relay.subscribe(CID, 'page');
  transition(); push();
  const fallbacks = () => JSON.parse(JSON.stringify(server.serviceSnapshots.summary().fallbacks[kind] ?? {}));
  return { game, transport, relay, live, server, statusReads, liveReads, fallbacks, push, snapshot, act, operate, transition, sql };
}

for (const kind of KINDS) {
  test(`${kind}: the window opened 60 s ago and nothing changed: still usable, from the pushed snapshot, no live_status read`, async () => {
    const r = rig(kind);
    r.snapshot();
    assert.equal(await r.act(), true, 'just opened');
    for (const at of [14_999, 15_000, MINUTE, 60 * MINUTE]) { now = OPENED + at; assert.equal(await r.act(), true, `${at} ms`); }
    assert.deepEqual(r.statusReads, []);
  });

  test(`${kind}: after the player's own operation and another 60 s: still usable, read as before with the mirror as the proof`, async () => {
    const r = rig(kind);
    r.snapshot();
    now += MINUTE; r.operate();
    assert.equal(await r.act(), true, 'right after');
    now += MINUTE;
    assert.equal(await r.act(), true, '60 s later');
    assert.ok(r.statusReads.length > 0, 'the snapshot is the old revision: this is the export read');
  });

  test(`${kind}: a hub drop or a gap is not fresh, however equal the last values were; the next full is`, async () => {
    for (const end of ['down', 'gap']) for (const pushed of [true, false]) {
      const r = rig(kind);
      if (pushed) r.snapshot();
      now += MINUTE;
      if (end === 'down') r.transport.up(false);
      else r.transport.emit({ v: 1, t: 'delta', cid: CID, epoch: EPOCH, seq: 9, f: {} });
      assert.equal(await r.act(), false, `${end}, snapshot ${pushed}`);
      if (end === 'down') r.transport.up(true);
      r.transport.emit({ v: 1, t: 'full', cid: CID, epoch: EPOCH, seq: 10, f: { rev: 20, resident: true, zeny: 1000, map: r.game.map, weight: [120, 2400], job: '4', inv: { gen: 10, n: 3, d: [] } } });
      assert.equal(await r.act(), true, `${end}: the full after it`);
    }
  });

  test(`${kind}: a value the mirror has moved past is not fresh: neither the snapshot nor the old row`, async () => {
    for (const change of [{ zeny: 999 }, { weight: 121 }, { map: 'izlude' }, { rev: 21 }]) {
      const r = rig(kind);
      r.snapshot();
      now += MINUTE;
      Object.assign(r.game, change); r.push(); // pushed; live_status still holds the values of the last transition
      assert.equal(await r.act(), false, JSON.stringify(change));
      assert.ok(r.statusReads.length > 0, 'not served from the snapshot');
    }
  });
}

test('a snapshot is dropped, not kept, when only the bag or the job moved; the window then reads as before', async () => {
  for (const [name, move] of [['inventory generation', g => { g.gen += 1; }], ['job', null]]) {
    const r = rig('CARD_SYNTHESIS');
    r.snapshot();
    now += MINUTE;
    if (move) { move(r.game); r.push(); } else r.transport.emit({ v: 1, t: 'delta', cid: CID, epoch: EPOCH, seq: 2, f: { job: '7' } });
    assert.equal(r.server.windowReaders(CID, 'CARD_SYNTHESIS').snapshot, null, name);
    assert.equal(await r.act(), true, `${String(name)}: the row is confirmed, the bag is read`);
  }
});

test('clock went back: the snapshot is not trusted', async () => {
  const r = rig('MERCHANT');
  r.snapshot();
  now = OPENED - 1;
  assert.equal(r.server.windowReaders(CID, 'MERCHANT').snapshot, null);
  now = OPENED;
  assert.ok(r.server.windowReaders(CID, 'MERCHANT').snapshot);
});

test('no page, no mirror: a row counts by its own age, as before (15 s)', async () => {
  for (const kind of KINDS) {
    const r = rig(kind);
    r.relay.unsubscribe(CID);
    now += 15_000; assert.equal(await r.act(), true, `${kind} 15,000 ms`);
    now += 1; assert.equal(await r.act(), false, `${kind} 15,001 ms`);
  }
});

test('auction: without a confirmation the row still counts by its own age', async () => {
  const r = rig('AUCTION');
  now += 15_001;
  assert.equal((await readAuctionCharacter(r.sql, account)).consistent, false);
  assert.equal((await readAuctionCharacter(r.sql, account, 15000, null, () => true)).consistent, true);
});

test('gacha: a week that turned while the window stayed open is read again, never shown from the old snapshot', async () => {
  const r = rig('GACHA');
  now = (gachaWeekStart(OPENED / 1000) + 604800) * 1000 - 30_000; // Sunday 23:59:30 in Taipei
  r.transition(); r.snapshot();
  assert.ok(r.server.gachaNativeReaders(account).pushedRow);
  now += 29_000; assert.ok(r.server.gachaNativeReaders(account).pushedRow, 'the same week');
  now += 1_000;
  assert.equal(r.server.gachaNativeReaders(account).pushedRow, undefined, 'Monday 00:00');
  assert.equal(await r.act(), true, 'the export row is of the new week');
});

test('mirrorConfirms: every field must be the mirror\'s own; missing values confirm nothing', () => {
  const { mirrorConfirms } = serviceSnapshots;
  const f = { rev: 20, zeny: 0, map: 'prontera', weight: [120, 2400] }, row = { revision: 20, zeny: 0, map: 'prontera', weight: 120 };
  const live = value => ({ mirror: id => (id === CID && value ? { f: value } : null) });
  assert.equal(mirrorConfirms(live(f), CID, row), true);
  assert.equal(mirrorConfirms(live(f), String(CID), row), true, 'a character id as text');
  for (const [key, field] of [['revision', 'rev'], ['zeny', 'zeny'], ['map', 'map'], ['weight', 'weight']])
    for (const bad of [undefined, null, NaN, '', false, 1, '20', 'toString', '__proto__', 'constructor']) {
      assert.equal(mirrorConfirms(live(f), CID, { ...row, [key]: bad }), false, `row ${key}=${String(bad)}`);
      assert.equal(mirrorConfirms(live({ ...f, [field]: bad }), CID, row), false, `mirror ${field}=${String(bad)}`);
      if (key !== 'map' && bad !== 1) assert.equal(mirrorConfirms(live({ ...f, [field]: bad }), CID, { ...row, [key]: bad }), false, `both ${key}=${String(bad)}`);
    }
  for (const id of [8, 0, null, undefined, '', 'toString', '__proto__', 'constructor']) assert.equal(mirrorConfirms(live(f), id, row), false, `cid ${id}`);
  assert.equal(mirrorConfirms(null, CID, row), false);
  assert.equal(mirrorConfirms(live(null), CID, row), false);
});

// ---- PK-N5 2b: which windows still need the export tables, and why (service-snapshots.mjs FALLBACK_REASONS; health serviceSnapshots) ----
for (const kind of KINDS) {
  test(`2b ${kind}: content pushed = no persistent_agent_live_* statement at all, and nothing counted`, async () => {
    const r = rig(kind);
    r.snapshot();
    for (const at of [0, MINUTE, 60 * MINUTE]) { now = OPENED + at; assert.equal(await r.act(), true); }
    assert.deepEqual(r.liveReads, []);
    assert.deepEqual(r.fallbacks(), {});
  });

  test(`2b ${kind}: after a buy / store / listing the window needs Native's new content; with it no table, without it one counted export read`, async () => {
    for (const again of [true, false]) {
      const r = rig(kind);
      r.snapshot();
      now += MINUTE; r.operate();
      if (again) r.snapshot();
      assert.equal(await r.act(), true, `pushed again ${again}: never blank`);
      assert.equal(r.liveReads.length > 0, !again, `pushed again ${again}`);
      assert.deepEqual(r.fallbacks(), again ? {} : { MOVED: 1 });
    }
  });

  test(`2b ${kind}: content lost, too large, or never sent: the export opens the window, counted by reason`, async () => {
    for (const [reason, send] of [['LOST', r => r.snapshot({ lost: 1 })], ['TOO_LARGE', r => r.snapshot({ lost: 32 * 5880 + 1 })], ['NOT_PUSHED', () => {}],
      ['NO_CHANNEL', r => { r.snapshot(); r.transport.svc = false; }]]) {
      const r = rig(kind);
      send(r);
      assert.equal(await r.act(), true, `${String(reason)}: never blank`);
      assert.ok(r.liveReads.length > 0, reason);
      assert.deepEqual(r.fallbacks(), { [reason]: 1 });
    }
  });

  test(`2b ${kind}: content of another version than the mirror is not used, whichever is ahead`, async () => {
    const r = rig(kind);
    Object.assign(r.game, { rev: 21, gen: 11 });
    r.snapshot(); // Native sends the content first; the revision push follows it
    r.server.windowReaders(CID, kind);
    assert.deepEqual(r.fallbacks(), { AHEAD: 1 });
    r.push();
    assert.ok(r.server.windowReaders(CID, kind).snapshot, 'the push it waited for');
    r.game.zeny += 1; r.push();
    r.server.windowReaders(CID, kind);
    assert.deepEqual(r.fallbacks(), { AHEAD: 1, DIFFERS: 1 });
  });

  test(`2b ${kind}: another character never gets it; another device gets it after its own full; it goes with the last page`, async () => {
    const r = rig(kind);
    r.snapshot();
    assert.equal(r.server.windowReaders(CID + 1, kind).snapshot, null, 'the character switched to');
    assert.deepEqual(r.fallbacks(), { NOT_PUSHED: 1 });
    r.relay.subscribe(CID, 'phone'); // the device that takes over: nothing is trusted until its own first full
    r.relay.unsubscribe(CID, 'page');
    assert.equal(r.server.windowReaders(CID, kind).snapshot, null);
    assert.deepEqual(r.fallbacks(), { NOT_PUSHED: 1, NO_MIRROR: 1 });
    r.push();
    assert.equal(await r.act(), true);
    assert.deepEqual(r.liveReads, [], 'after its full: the content the character still has');
    r.relay.unsubscribe(CID, 'phone');
    assert.equal(r.server.windowReaders(CID, kind).snapshot, null);
    assert.deepEqual(r.fallbacks(), { NOT_PUSHED: 2, NO_MIRROR: 1 }, 'released with the last page');
  });
}

test('2b kafra: the storage row Native could not write at that moment: the export opens the storage, counted', async () => {
  for (const edit of [({ storages: _none, ...body }) => body, body => ({ ...body, storages: [{ ...body.storages[0], snapshot: null }] })]) {
    const r = rig('KAFRA');
    r.snapshot({ edit });
    assert.equal(await r.act(), true);
    assert.ok(r.liveReads.some(q => q.includes('persistent_agent_live_storage')));
    assert.deepEqual(r.fallbacks(), { NO_STORAGE_ROW: 1 });
  }
});

test('2b gacha: content of another week, or without its gacha part, is counted as such', async () => {
  const r = rig('GACHA');
  r.snapshot({ edit: ({ gacha: _none, ...body }) => body });
  assert.equal(await r.act(), true);
  assert.deepEqual(r.fallbacks(), { NO_GACHA_ROW: 1 });
});

test('2b auction: the pieces to list carry the pushed uniqueId, with no live table read; the bag push alone has none', async () => {
  const r = rig('AUCTION');
  r.snapshot();
  const s = await r.server.auction.character(account);
  assert.deepEqual([...s.inventory].map(v => v.itemIdentity.uniqueId), ['900', '901', '903']);
  assert.deepEqual(r.liveReads, []);
});

test('2b: the counts name kinds and reasons only, and only known reasons', async () => {
  const r = rig('MERCHANT');
  await r.act();
  const summary = JSON.parse(JSON.stringify(r.server.serviceSnapshots.summary()));
  assert.deepEqual(summary, { stored: 0, lost: 0, served: 0, missed: 1, held: 0, fallbacks: { MERCHANT: { NOT_PUSHED: 1 } } });
  for (const reason of Object.keys(summary.fallbacks.MERCHANT)) assert.ok(reason in serviceSnapshots.FALLBACK_REASONS);
  assert.match(dashboard, /serviceSnapshots: serviceSnapshots\.summary\(\)/, 'the loopback health answer');
});
