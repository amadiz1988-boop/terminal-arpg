// G8L-211 PK-N5 2b: a service window opens from the snapshot Native pushes, on Native's own lines. The fixtures are what a real
// Notifier sent while the real service_enter ran to its end (Native tools/pa-command-contract/test-service-window-wire.py
// --source-ref <sha> --wire-out <file>), for every window that reads a list, inside the hub (SAME_MAP) and from another map
// (CROSS_MAP): native-service-window-wire.json pushes the snapshot once the READY result is committed, -442d0dba.json is the Native
// before that, whose snapshot carried the revision before the commit. The Web side is the product's own: relay, mirror, snapshot store, the dashboard.mjs
// readers, and the page's ServiceEntrySession on its command bus. The lines come one at a time and the page acts after each one, so
// nothing here depends on how they are chunked. rAthena: storage.cpp:164/175 storage_storageopen, then clif_storagelist.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { EventEmitter } from 'node:events';
import { TcpHubTransport, PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { createLiveProjection } from '../ops/ro-stack/pa-live-projection.mjs';
import * as serviceSnapshots from '../ops/ro-stack/persistent-agent/service-snapshots.mjs';
import { createLiveStatusView } from '../ops/ro-stack/persistent-agent/web-canary.mjs';
import { readRefineSnapshot as readRefineModel } from '../ops/ro-stack/persistent-agent/refine-read-model.mjs';
import { readCardSynthesisSnapshot as readCardSynthesisModel } from '../ops/ro-stack/persistent-agent/card-synthesis-read-model.mjs';
import { merchantSnapshot } from '../ops/ro-stack/dashboard/merchant-contract.mjs';
import { kafraSnapshot, kafraServiceProjection, kafraItemStorable } from '../ops/ro-stack/dashboard/kafra-contract.mjs';
import { readAuctionCharacter } from '../ops/ro-stack/auction-service.mjs';
import { ServiceEntrySession } from '../ops/ro-stack/dashboard/service-entry-session.mjs';
import { loadDashboardCore } from './lib/load-dashboard-core.mjs';

const wire = name => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8')).cases;
const AFTER = wire('native-service-window-wire'), BEFORE = wire('native-service-window-wire-442d0dba');
const KINDS = ['MERCHANT', 'KAFRA', 'AUCTION', 'REFINE', 'CARD_SYNTHESIS'], ENTRIES = ['SAME_MAP', 'CROSS_MAP'];
const find = (cases, kind, entry) => cases.find(c => c.kind === kind && c.entry === entry);
const type = line => JSON.parse(line).t;
const snapshotBody = c => JSON.parse(Buffer.from(c.lines.filter(l => type(l) === 'svcsnap').map(l => JSON.parse(l).d).join(''), 'base64').toString('utf8'));

const page = { setTimeout, clearTimeout }; page.globalThis = page;
loadDashboardCore({ files: ['state-delta'], autoRequires: false, context: page });
const flush = async () => { for (let i = 0; i < 12; i += 1) await new Promise(resolve => setImmediate(resolve)); };
const memory = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; };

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
    'async function readServerAgentReadModel(', 'async function readRefineSnapshot(', 'async function readCardSynthesisSnapshot(',
    'async function readMerchantSnapshot(', 'async function readKafraSnapshot('].map(name => cut(name, '\n}\n')),
  `const auction = { ${cut('character: (account) => readAuctionCharacter(', ' });').slice(0, -' });'.length)} };`,
  '({ serviceSnapshots, REFINE: readRefineSnapshot, CARD_SYNTHESIS: readCardSynthesisSnapshot, MERCHANT: readMerchantSnapshot, KAFRA: readKafraSnapshot, AUCTION: auction.character })',
].join('\n');

const hex = value => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('hex');
// The database at READY: the state row the commit wrote, and the export Native writes after it, both of the committed revision (the
// content is the pushed one of the Native that pushes after the commit: the same builders).
function database(c, sqlLog) {
  const b = snapshotBody(find(AFTER, c.kind, c.entry)), s = b.status, ch = b.character, rev = b.revision, gen = b.inventoryGeneration;
  const sql = async query => {
    if (!query.includes('information_schema')) sqlLog.push(...new Set(query.match(/persistent_agent_live_\w+/g)));
    if (query.includes('JOIN persistent_agent_live_status l')) return hex({ charId: b.charId, accountId: b.accountId, name: 'Tester', revision: String(rev),
      liveRevision: String(rev), characterRevision: String(rev), inventoryGeneration: String(gen), zeny: s.zeny, map: s.map, resident: 1, owner: 'SERVER_AGENT',
      slots: s.inventorySlots, maxSlots: s.inventoryMaxSlots, weight: s.weight, maxWeight: s.maxWeight, guildLeader: 0, ageMs: 5 });
    if (query.includes("JSON_OBJECT('inventoryIndex'")) return b.inventory.map(r => hex({ inventoryIndex: r.inventoryIndex, inventoryGeneration: String(gen),
      itemId: r.itemId, amount: r.amount, identityJson: JSON.stringify(r.itemIdentity) })).join('\n');
    if (query.includes("JSON_OBJECT('name'")) return hex({ name: 'Tester', revision: String(rev), owner: 'SERVER_AGENT', guildLeader: 0 });
    if (query.includes('information_schema')) return '1\t1';
    if (query.includes('FROM persistent_agent_live_status')) return [b.charId, b.accountId, rev, '1', s.hp, s.maxHp, s.sp, s.maxSp, s.zeny, s.map, s.x, s.y, s.runtimePhase,
      s.supplyItemId, s.supplyItemAmount, s.controlOwner, s.ownershipState, s.runtimeState, s.agentMode, '2026-12-22 12:00:00.000', 5, s.weight, s.maxWeight, 'NULL'].join('\t');
    if (query.includes('FROM persistent_agent_live_character')) return [rev, gen, ch.baseLevel, ch.jobLevel, ch.classId, ch.baseExp, ch.jobExp, ch.str, ch.agi, ch.vit,
      ch.int, ch.dex, ch.luk, ch.statusPoint, ch.skillPoint, ch.baseExpNext, ch.jobExpNext, 0, 0].join('\t');
    if (query.includes('FROM persistent_agent_live_inventory')) return b.inventory.map(r => [r.inventoryIndex, gen, r.itemId, r.amount, r.equipMask, '1', r.refine, ...r.cardIds,
      ...(query.includes('identity_json') ? [hex(r.itemIdentity)] : [])].join('\t')).join('\n');
    if (query.includes('FROM persistent_agent_live_shop')) return [rev, gen, hex(b.shop)].join('\t');
    if (query.includes('FROM persistent_agent_live_refine')) return [rev, gen, hex(b.refine), 5].join('\t');
    if (query.includes('stor_id=0')) { const m = b.storages[0]; return [m.revision, m.storageGeneration, 1, '', Date.now(), hex(m.snapshot)].join('\t'); }
    if (/stor_id BETWEEN|live_skill|live_quest|live_entity/.test(query)) return '';
    return assert.fail(`unexpected SQL: ${query}`);
  };
  const state = async () => ({ charId: b.charId, accountId: b.accountId, agentEnabled: true, controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT',
    revision: rev, agentMode: 'PERSISTENT_IDLE', targetRules: null });
  return { sql, state };
}

// One window, opened by the page over one captured run. `lines`: what of it arrives. Returns what the player and the database saw.
async function openWindow(c, lines = c.lines, onLine = () => {}) {
  const sqlLog = [], states = [], sockets = [];
  const transport = new TcpHubTransport({ port: 39113, clock: () => 1000, setTicker: () => 1, clearTicker() {}, setTimer: () => 1, clearTimer() {}, random: () => 0,
    connect: () => { const s = Object.assign(new EventEmitter(), { write: () => true, destroy() { this.emit('close'); } }); sockets.push(s); return s; } });
  const relay = new PaNotifyRelay({ transport });
  const live = createLiveProjection({ relay }), db = database(c, sqlLog), account = { characterId: c.cid, accountId: c.aid };
  const server = runInNewContext(SOURCE, { Number, JSON, Promise, String, Buffer, SyntaxError, Date, ...serviceSnapshots, sql: db.sql, readAgentStateRow: db.state,
    decodeHexText: v => Buffer.from(String(v), 'hex').toString('utf8'), stateSseBroker: { relay, live }, LIVE_STATUS_MAX_AGE_MS: 15000, HttpError: Error,
    SUPPLY_TOWN_STORAGE: {}, createLiveStatusView, readRefineModel, readCardSynthesisModel, merchantSnapshot, kafraSnapshot, kafraServiceProjection,
    kafraItemStorable, readAuctionCharacter, catalogEntry: id => ({ name: `item-${id}` }), resolveItemAsset: () => null,
    persistentAgentReadModelSchemaUnavailable: () => false, persistentAgentLiveStatusSchemaUnavailable: () => false });
  const bus = page.StateDelta.createCommandBus({ setTimer: () => 1, clearTimer() {} });
  globalThis.StateDelta = { commands: bus };
  // The browser's end of the stream (state-delta.js): live fields from full / delta, results from command.
  relay.onEvent(e => { if (e.type === 'full' || e.type === 'delta') bus.observe(c.cid, e.type, e.f); else if (e.type === 'command') bus.deliver({ command: e.command }); });
  transport.start(); relay.subscribe(c.cid, 'page'); sockets.at(-1).emit('connect');
  const say = line => sockets.at(-1).emit('data', `${line}\n`);
  say('CAPS SVC');
  let read = Promise.resolve(null), reads = 0;
  const session = new ServiceEntrySession({ storage: memory(), jobStorage: memory(), newId: () => c.command,
    update: state => { states.push(state); if (state === 'READY') { reads += 1; read = server[c.kind](account); } }, // the page reads its list once it opens
    request: async (path, options) => {
      if (path.endsWith('/ownership')) return { ownership: { charId: c.cid, accountId: c.aid, owner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', agentEnabled: true, revision: 41, agentMode: 'PERSISTENT_IDLE' } };
      if (options?.method === 'POST') return { command: { commandId: c.command, charId: c.cid, action: 'service_enter', status: 'QUEUED', reasonCode: null } };
      return assert.fail(`unexpected request ${path}`);
    } });
  const [first, ...rest] = lines;
  say(first);
  const entering = session.enter(c.kind, c.cid, async () => 'ended');
  await flush();
  for (const line of rest) { say(line); await flush(); onLine(type(line), { states: [...states], opened: reads > 0 }); }
  const window = await read;
  session.detach(); await entering;
  return { window, reads, states, sql: sqlLog, served: server.serviceSnapshots.metrics.served, relay };
}
const usable = (r, why) => { assert.equal(r.window?.consistent, true, `${why}: ${JSON.stringify(r.window)?.slice(0, 200)}`); if ('available' in r.window) assert.equal(r.window.available, true, why); };
const noFlash = (r, why) => { assert.ok(!r.states.some(s => ['ERROR', 'CHECKING', 'CLOSED'].includes(s)), `${why}: ${r.states}`); assert.equal(r.reads, 1, `${why}: one opening read`); };

for (const kind of KINDS) for (const entry of ENTRIES) test(`${kind} ${entry}: opens from the pushed snapshot, no live_status / live_inventory read, no flash`, async () => {
  const c = find(AFTER, kind, entry), b = snapshotBody(c), r = await openWindow(c);
  noFlash(r, 'opening');
  usable(r, 'opening');
  assert.deepEqual(r.sql, []);
  assert.equal(r.window.revision, b.revision);
  assert.equal(r.window.inventoryGeneration, b.inventoryGeneration);
  if (kind === 'MERCHANT') assert.deepEqual(r.window.shops[0].buy.map(x => x.itemId), [501]);
  if (kind === 'KAFRA') assert.deepEqual([r.window.storage.map(x => [x.itemId, x.amount]), r.window.storageGeneration, r.window.service.map], [[[501, 7]], b.storages[0].storageGeneration, 'g8l_hub']);
  if (kind === 'REFINE') assert.deepEqual(r.window.items.filter(x => x.eligible).map(x => x.itemId), [1201]);
  if (kind === 'CARD_SYNTHESIS') assert.equal(r.window.holdings.reduce((n, h) => n + h.amount, 0), 3);
  if (kind === 'AUCTION') assert.equal(r.window.inventory.length, 3);
});

test('READY first (SAME_MAP): the window waits for the push of the READY revision, which follows the snapshot; nothing is shown as failed meanwhile', async () => {
  for (const kind of KINDS) {
    const c = find(AFTER, kind, 'SAME_MAP'), seen = [];
    assert.deepEqual(c.lines.map(type).slice(-3), ['command', 'svcsnap', 'delta'], 'the order Native sends');
    await openWindow(c, c.lines, (t, now) => seen.push([t, now.opened, now.states.includes('ERROR') || now.states.includes('CHECKING')]));
    assert.deepEqual(seen.slice(-3), [['command', false, false], ['svcsnap', false, false], ['delta', true, false]], kind);
  }
});

test('the push of the READY revision is lost: the window waits without an error, and the next full opens it', async () => {
  for (const kind of KINDS) {
    const c = find(AFTER, kind, 'SAME_MAP'), events = c.lines.map(l => JSON.parse(l)), last = events.at(-1), seen = [];
    const f = Object.assign({}, ...events.filter(e => e.f).map(e => e.f)); // what the hub answers a reconnect with
    const full = JSON.stringify({ ...events[0], seq: last.seq + 1, ts: last.ts, f });
    const r = await openWindow(c, [...c.lines.slice(0, -1), full], (t, now) => seen.push([t, now.opened]));
    assert.deepEqual(seen.slice(-2), [['svcsnap', false], ['full', true]], kind);
    noFlash(r, kind); usable(r, kind);
  }
});

test('a character this server no longer controls is refused at the receipt, never held for its revision', async () => {
  const c = find(AFTER, 'KAFRA', 'SAME_MAP'), at = c.lines.map(type).indexOf('command'), before = JSON.parse(c.lines[at - 1]);
  const taken = JSON.stringify({ ...before, seq: before.seq + 1, f: { owner: 'CLIENT' } });
  const r = await openWindow(c, [...c.lines.slice(0, at), taken, c.lines[at]]);
  assert.equal(r.states.at(-1), 'ERROR'); assert.equal(r.reads, 0);
});

test('no revision pushed at all: the receipt alone opens the window, as before', async () => {
  const strip = line => { const e = JSON.parse(line); if (e.f) delete e.f.rev; return JSON.stringify(e); };
  for (const kind of KINDS) for (const entry of ENTRIES) {
    const c = find(AFTER, kind, entry), r = await openWindow(c, c.lines.map(strip));
    noFlash(r, `${kind} ${entry}`); usable(r, `${kind} ${entry}`);
    assert.equal(r.served, 0, 'nothing proves the snapshot current');
  }
});

test('the Native before (snapshot ahead of the commit): every window still opens, from the export read as before', async () => {
  for (const kind of KINDS) for (const entry of ENTRIES) {
    const r = await openWindow(find(BEFORE, kind, entry));
    noFlash(r, `${kind} ${entry}`); usable(r, `${kind} ${entry}`);
    assert.equal(r.served, 0); assert.ok(r.sql.length > 0, `${kind} ${entry}`);
  }
});

test('the push did not come, was lost, or carries no storage row: the window reads the export once and opens', async () => {
  const lost = c => JSON.stringify({ ...JSON.parse(c.lines.find(l => type(l) === 'svcsnap')), d: undefined, part: 0, parts: 0, lost: 300000 });
  for (const kind of KINDS) for (const entry of ENTRIES) {
    const c = find(AFTER, kind, entry);
    for (const [why, lines] of [['never came', c.lines.filter(l => type(l) !== 'svcsnap')], ['lost', c.lines.map(l => type(l) === 'svcsnap' ? lost(c) : l)]]) {
      const r = await openWindow(c, lines);
      noFlash(r, `${kind} ${entry} ${why}`); usable(r, `${kind} ${entry} ${why}`);
      assert.equal(r.served, 0); assert.ok(r.sql.length > 0, `${kind} ${entry} ${why}`);
    }
  }
  const c = find(AFTER, 'KAFRA', 'SAME_MAP'), body = snapshotBody(c); // Native sends none it could not write at this revision
  delete body.storages;
  const r = await openWindow(c, c.lines.map(l => type(l) === 'svcsnap' ? JSON.stringify({ ...JSON.parse(l), d: Buffer.from(JSON.stringify(body)).toString('base64') }) : l));
  noFlash(r, 'no storage row'); usable(r, 'no storage row');
  assert.ok(r.sql.some(q => q.includes('persistent_agent_live_storage')));
});
