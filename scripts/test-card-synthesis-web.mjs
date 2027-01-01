// CI-824-TW card synthesis Web contract + controller tests (no network, no runtime).
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync, readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {parsePools, cardSynthesisSnapshot, cardSynthesisPayload, validateCardSynthesisIntent, parseCardSynthesisReceipt,
  receiptMatches, cardSynthesisReadbackReady, CARD_SYNTHESIS_SERVICE, tier1BulkSelection} from '../ops/ro-stack/dashboard/card-synthesis-contract.mjs';
import {CardSynthesisController} from '../ops/ro-stack/dashboard/card-synthesis-session.mjs';
import {SERVICE_KINDS} from '../ops/ro-stack/dashboard/service-entry-contract.mjs';
import {loadCardSynthesisCatalog} from '../ops/ro-stack/persistent-agent/card-synthesis-read-model.mjs';
import {cardSynthesisSurface} from '../ops/ro-stack/dashboard/card-synthesis-ui.mjs';
import {ownershipActionsFrom} from '../ops/ro-stack/command-table.mjs';
import {AUCTION_ACTIONS} from '../ops/ro-stack/dashboard/auction-contract.mjs';
import {CHAT_ACTIONS} from '../ops/ro-stack/dashboard/public-chat-contract.mjs';
import {VOICE_ACTION} from '../ops/ro-stack/dashboard/voice-message-contract.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';
let checks = 0;
const fixtureOnly = process.argv.includes('--diagnostic-fixture');
const t = (name, fn) => { if (!fixtureOnly) { fn(); checks++; console.log('PASS', name); } };
const at = async (name, fn) => { if (!fixtureOnly) { await fn(); checks++; console.log('PASS', name); } };
const file = rel => new URL('../' + rel, import.meta.url);
const poolsText = readFileSync(file('ops/ro-stack/dashboard/card-synthesis-pools.json'), 'utf8');
const prov = JSON.parse(readFileSync(file('ops/ro-stack/dashboard/card-synthesis-pools.provenance.json'), 'utf8'));
const catalog = parsePools(JSON.parse(poolsText));
assert.ok(loadCardSynthesisCatalog(() => '\uFEFF' + poolsText), 'Native pool copy tolerates UTF-8 BOM');

t('pools copy matches recorded Native provenance hash', () => {
  // LF-normalized so a CRLF checkout keeps the same Native byte identity.
  assert.equal(createHash('sha256').update(poolsText.replace(/\r\n/g, '\n')).digest('hex'), prov.sha256);
  const native = process.env.CARD_SYNTHESIS_NATIVE_ROOT;
  if (native && existsSync(native + '/conf/card_synthesis_pools.json'))
    assert.equal(readFileSync(native + '/conf/card_synthesis_pools.json', 'utf8').replace(/\r\n/g, '\n'), poolsText.replace(/\r\n/g, '\n'));
});
t('catalog: 592 / 60 / 57 distinct cards, 5/3/3, materials only', () => {
  assert.deepEqual(['NORMAL', 'BOSS', 'MVP'].map(n => catalog.pools[n].poolSize), [592, 60, 57]);
  assert.deepEqual(['NORMAL', 'BOSS', 'MVP'].map(n => catalog.pools[n].inputCount), [5, 3, 3]);
  assert.ok(['NORMAL', 'BOSS', 'MVP'].every(n => !Object.hasOwn(catalog.pools[n], 'zenyCost')));
  assert.equal(catalog.poolOf.size, 709);
});
t('upgrade: normal 10% to boss, boss 5% to mvp, mvp none', () => {
  assert.deepEqual(catalog.pools.NORMAL.upgrade, {targetPool: 'BOSS', chanceBasisPoints: 1000});
  assert.deepEqual(catalog.pools.BOSS.upgrade, {targetPool: 'MVP', chanceBasisPoints: 500});
  assert.equal(catalog.pools.MVP.upgrade, null);
  const doc = JSON.parse(poolsText);
  assert.equal(parsePools({...doc, schema: 'ghost-island-card-synthesis-pools/1'}), null);
  const down = JSON.parse(poolsText); down.pools.BOSS.upgrade.targetPool = 'NORMAL'; assert.equal(parsePools(down), null);
  const over = JSON.parse(poolsText); over.pools.NORMAL.upgrade.chanceBasisPoints = 10001; assert.equal(parsePools(over), null);
});
t('malformed pools fail closed', () => {
  const doc = JSON.parse(poolsText); doc.pools.BOSS.cards.push(doc.pools.NORMAL.cards[0]);
  assert.equal(parsePools(doc), null);
  assert.equal(parsePools({...JSON.parse(poolsText), schema: 'x'}), null);
});

const [n1, n2] = catalog.pools.NORMAL.cards, b1 = catalog.pools.BOSS.cards[0], m1 = catalog.pools.MVP.cards[0];
const idn = (itemId, bound = 0, expireTime = 0) => ({itemId, bound, expireTime, equip: 0});
const row = (inventoryIndex, gen, itemId, amount, equipMask = 0, identity = idn(itemId)) => ({inventoryIndex, inventoryGeneration: gen, itemId, amount, equipMask, itemIdentity: identity});
const base = ({map = 'g8l_hub', zeny = 1000000, gen = 7, rev = 40, inv} = {}) => ({
  charId: 9, accountId: 3, maxAgeMs: 5000, catalog,
  state: {charId: 9, accountId: 3, agentEnabled: true, controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', revision: rev},
  live: {resident: true, accountId: 3, ageMs: 100, zeny, revision: rev, map},
  model: {character: {revision: rev, inventoryGeneration: gen}, inventory: inv ?? [
    row(0, gen, n1, 3), row(1, gen, n2, 4), row(2, gen, b1, 3), row(3, gen, m1, 1), row(4, gen, n1, 2, 2), row(5, gen, 501, 9),
    row(6, gen, n2, 5, 0, idn(n2, 2)), row(7, gen, n1, 5, 0, idn(n1, 0, 1767225600)), row(8, gen, n2, 5, 0, null)]}});
const snap = cardSynthesisSnapshot(base());
const svc = snap.services[0], id = '11111111-2222-4333-8444-555555555555';

t('snapshot lists only unequipped pool cards and the hub service', () => {
  assert.equal(snap.consistent, true); assert.equal(snap.available, true);
  assert.deepEqual(snap.holdings.map(h => [h.inventoryIndex, h.pool]), [[0, 'NORMAL'], [1, 'NORMAL'], [2, 'BOSS'], [3, 'MVP'], [6, 'NORMAL'], [7, 'NORMAL'], [8, 'NORMAL']]);
  assert.deepEqual(svc, CARD_SYNTHESIS_SERVICE);
});
t('snapshot away from hub is not available; stale generation is inconsistent', () => {
  assert.equal(cardSynthesisSnapshot(base({map: 'prontera'})).available, false);
  const s = base(); s.model.inventory[0].inventoryGeneration = 6;
  assert.equal(cardSynthesisSnapshot(s).consistent, false);
});
t('bound, rental and identity-less copies are projected ineligible with Native reason codes', () => {
  const by = Object.fromEntries(snap.holdings.map(h => [h.inventoryIndex, h]));
  assert.deepEqual([0, 6, 7, 8].map(i => [by[i].synthesisEligible, by[i].ineligibilityReason]),
    [[true, null], [false, 'CARD_SYNTHESIS_INPUT_BOUND'], [false, 'CARD_SYNTHESIS_INPUT_RENTAL'], [false, 'CARD_SYNTHESIS_IDENTITY_UNAVAILABLE']]);
  assert.throws(() => cardSynthesisPayload(snap, 'NORMAL', [{inventoryIndex: 6, itemId: n2, quantity: 5}], svc, id), /INPUT_BOUND/);
  assert.throws(() => cardSynthesisPayload(snap, 'NORMAL', [{inventoryIndex: 7, itemId: n1, quantity: 5}], svc, id), /INPUT_RENTAL/);
  assert.throws(() => cardSynthesisPayload(snap, 'NORMAL', [{inventoryIndex: 8, itemId: n2, quantity: 5}], svc, id), /IDENTITY_UNAVAILABLE/);
  const body = {action: 'service_card_synthesis', commandId: id, expectedRevision: 40, npcName: svc.npcName, targetMap: svc.targetMap,
    pool: 'NORMAL', batchCount: 1, inventoryGeneration: 7, inputs: [{inventoryIndex: 6, itemId: n2, quantity: 5}]};
  assert.throws(() => validateCardSynthesisIntent(snap, body), /INPUT_BOUND/);
});
t('normal 5 from mixed names and duplicates', () => {
  const p = cardSynthesisPayload(snap, 'NORMAL', [{inventoryIndex: 0, itemId: n1, quantity: 3}, {inventoryIndex: 1, itemId: n2, quantity: 2}], svc, id);
  assert.deepEqual(Object.keys(p).sort(), ['action', 'batchCount', 'commandId', 'expectedRevision', 'inputs', 'inventoryGeneration', 'npcName', 'pool', 'targetMap']);
  assert.equal(p.inputs.length, 2);
});
t('batch: 2 normal needs 10 cards without Zeny; batch above 50 rejected', () => {
  const rich = cardSynthesisSnapshot(base({inv: [row(0, 7, n1, 6), row(1, 7, n2, 4)]})), s = rich.services[0];
  const ten = [{inventoryIndex: 0, itemId: n1, quantity: 6}, {inventoryIndex: 1, itemId: n2, quantity: 4}];
  assert.equal(cardSynthesisPayload(rich, 'NORMAL', ten, s, id, 2).batchCount, 2);
  assert.throws(() => cardSynthesisPayload(rich, 'NORMAL', [{inventoryIndex: 0, itemId: n1, quantity: 5}], s, id, 2), /INPUT_COUNT/);
  assert.throws(() => cardSynthesisPayload(rich, 'NORMAL', ten, s, id, 51), /STALE/);
  const poor = cardSynthesisSnapshot(base({zeny: 19999, inv: [row(0, 7, n1, 6), row(1, 7, n2, 4)]}));
  assert.equal(cardSynthesisPayload(poor, 'NORMAL', ten, poor.services[0], id, 2).batchCount, 2);
});
t('boss 3 accepted; count, cross-pool, over-quantity, equipped rejected; no balance requirement', () => {
  cardSynthesisPayload(snap, 'BOSS', [{inventoryIndex: 2, itemId: b1, quantity: 3}], svc, id);
  assert.throws(() => cardSynthesisPayload(snap, 'NORMAL', [{inventoryIndex: 0, itemId: n1, quantity: 3}, {inventoryIndex: 1, itemId: n2, quantity: 1}], svc, id), /INPUT_COUNT/);
  assert.throws(() => cardSynthesisPayload(snap, 'MVP', [{inventoryIndex: 2, itemId: b1, quantity: 3}], svc, id), /STALE/);
  assert.throws(() => cardSynthesisPayload(snap, 'NORMAL', [{inventoryIndex: 0, itemId: n1, quantity: 5}], svc, id), /STALE/);
  assert.throws(() => cardSynthesisPayload(snap, 'NORMAL', [{inventoryIndex: 4, itemId: n1, quantity: 2}, {inventoryIndex: 0, itemId: n1, quantity: 3}], svc, id), /STALE/);
  const poor = cardSynthesisSnapshot(base({zeny: 99999}));
  assert.equal(cardSynthesisPayload(poor, 'BOSS', [{inventoryIndex: 2, itemId: b1, quantity: 3}], poor.services[0], id).pool, 'BOSS');
});
t('server intent check rejects client result, cost and unknown line fields', () => {
  const body = {action: 'service_card_synthesis', commandId: id, expectedRevision: 40, npcName: svc.npcName, targetMap: svc.targetMap,
    pool: 'BOSS', batchCount: 1, inventoryGeneration: 7, inputs: [{inventoryIndex: 2, itemId: b1, quantity: 3}]};
  assert.equal(validateCardSynthesisIntent(snap, body).pool, 'BOSS');
  assert.throws(() => validateCardSynthesisIntent(snap, {...body, resultItemId: b1}), /STALE/);
  assert.throws(() => validateCardSynthesisIntent(snap, {...body, upgraded: true}), /STALE/);
  assert.throws(() => validateCardSynthesisIntent(snap, {...body, batchCount: 2}), /INPUT_COUNT/);
  assert.throws(() => validateCardSynthesisIntent(snap, {...body, zenyCost: 0}), /STALE/);
  assert.throws(() => validateCardSynthesisIntent(snap, {...body, inputs: [{...body.inputs[0], result: 1}]}), /STALE/);
  assert.throws(() => validateCardSynthesisIntent(snap, {...body, inventoryGeneration: 6}), /STALE/);
});
t('CARD_SYNTHESIS is a service-entry kind', () => assert.ok(SERVICE_KINDS.includes('CARD_SYNTHESIS')));

const intent = cardSynthesisPayload(snap, 'BOSS', [{inventoryIndex: 2, itemId: b1, quantity: 3}], svc, id);
const receipt = {commandId: id, npcName: svc.npcName, targetMap: svc.targetMap, operation: 'CARD_SYNTHESIS', pool: 'BOSS', batchCount: 1, inputCount: 3,
  inputs: intent.inputs, selection: 'EQUAL_CHANCE', poolSize: 60, upgrade: {targetPool: 'MVP', chanceBasisPoints: 500},
  results: [{itemId: catalog.pools.BOSS.cards[5], pool: 'BOSS', upgraded: false}],
  zenyBefore: 1000000, zenyAfter: 1000000, inventoryGenerationBefore: 7, inventoryGenerationAfter: 8, resultingRevision: 41, status: 'CONFIRMED'};
const after = cardSynthesisSnapshot(base({zeny: 1000000, gen: 8, rev: 41, inv: [row(9, 8, receipt.results[0].itemId, 1)]}));
t('receipt parse, match and readback', () => {
  assert.ok(parseCardSynthesisReceipt(receipt));
  assert.equal(parseCardSynthesisReceipt({...receipt, zenyAfter: 1}), null);
  assert.equal(parseCardSynthesisReceipt({...receipt, results: []}), null);
  assert.equal(parseCardSynthesisReceipt({...receipt, resultItemId: 1, results: undefined}), null);
  const pending = {...intent, charId: 9, accountId: 3};
  assert.ok(receiptMatches(receipt, pending));
  assert.equal(receiptMatches({...receipt, pool: 'MVP'}, pending), false);
  assert.ok(cardSynthesisReadbackReady(after, receipt, pending));
  assert.equal(cardSynthesisReadbackReady(snap, receipt, pending), false);
});
t('upgraded results must come from the target pool; plain results from the source pool', () => {
  const up = {...receipt, results: [{itemId: m1, pool: 'MVP', upgraded: true}]};
  assert.ok(parseCardSynthesisReceipt(up));
  assert.equal(parseCardSynthesisReceipt({...receipt, results: [{itemId: m1, pool: 'MVP', upgraded: false}]}), null);
  assert.equal(parseCardSynthesisReceipt({...receipt, results: [{itemId: n1, pool: 'NORMAL', upgraded: true}]}), null);
  assert.equal(parseCardSynthesisReceipt({...receipt, pool: 'MVP', upgrade: null, results: [{itemId: m1, pool: 'MVP', upgraded: true}]}), null);
  assert.equal(parseCardSynthesisReceipt({...receipt, results: [{itemId: m1, pool: 'MVP', upgraded: 'yes'}]}), null);
});
t('batch receipt: one result per batch, readback needs every result', () => {
  const two = {...receipt, batchCount: 2, inputCount: 6, inputs: [{inventoryIndex: 2, itemId: b1, quantity: 6}], zenyAfter: 1000000,
    results: [{itemId: b1, pool: 'BOSS', upgraded: false}, {itemId: m1, pool: 'MVP', upgraded: true}]};
  assert.ok(parseCardSynthesisReceipt(two));
  assert.equal(parseCardSynthesisReceipt({...two, results: two.results.slice(0, 1)}), null);
  const pending = {pool: 'BOSS', batchCount: 2, commandId: id, npcName: svc.npcName, targetMap: svc.targetMap, inputs: two.inputs,
    inventoryGeneration: 7, expectedRevision: 40, charId: 9, accountId: 3};
  const partial = cardSynthesisSnapshot(base({zeny: 1000000, gen: 8, rev: 41, inv: [row(9, 8, b1, 1)]}));
  const full = cardSynthesisSnapshot(base({zeny: 1000000, gen: 8, rev: 41, inv: [row(9, 8, b1, 1), row(10, 8, m1, 1)]}));
  assert.equal(cardSynthesisReadbackReady(partial, two, pending), false);
  assert.ok(cardSynthesisReadbackReady(full, two, pending));
  assert.equal(receiptMatches(two, {...pending, batchCount: 1}), false);
});

function harness(script) {
  const posts = [], store = new Map(); let snapshots = [snap];
  const request = async (path, options) => {
    if (path === '/api/card_synthesis') return snapshots.length > 1 ? snapshots.shift() : snapshots[0];
    if (options?.method === 'POST') { posts.push(JSON.parse(options.body)); if (script.post) return script.post(); return {}; }
    return {command: script.command()};
  };
  const storage = {getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k)};
  const c = new CardSynthesisController({request, storage, wait: async () => {}, newId: () => id});
  return {c, posts, store, setSnapshots: s => { snapshots = s; }};
}
const lines = [{inventoryIndex: 2, itemId: b1, quantity: 3}];
await at('partial deletion rejection clears pending but locks stale materials until authoritative inventory arrives', async () => {
  const h = harness({command: () => ({commandId: id, action: 'service_card_synthesis', status: 'REJECTED', reasonCode: 'CARD_SYNTHESIS_INPUT_DELETE_FAILED'})});
  h.c.snapshot = snap; h.c.select('BOSS', lines, svc); await h.c.submit();
  assert.equal(h.c.pending, null); assert.equal(h.store.size, 0); assert.equal(h.c.selection, null);
  assert.equal(h.c.inventoryBlocked, true);
  assert.equal(h.c.select('BOSS', lines, svc), false);
  const pushed = {character: {charId: 9}, inventoryGeneration: 8, inventory: after.inventory, automationNative: {revision: 41}};
  assert.equal(h.c.applyInventory({...pushed, character: {charId: 10}}), false);
  assert.equal(h.c.applyInventory({...pushed, inventoryGeneration: 7}), false);
  assert.equal(h.c.inventoryBlocked, true);
  assert.equal(h.c.applyInventory(pushed), true);
  assert.equal(h.c.inventoryBlocked, false); assert.equal(h.c.snapshot.inventoryGeneration, 8);
  assert.equal(h.c.snapshot.holdings.some(x => x.inventoryIndex === 2), false);
  assert.equal(h.c.applyInventory({...pushed, inventoryGeneration: 7, inventory: [row(0, 7, n1, 3)]}), false, 'a complete older projection must not rewind materials');
  assert.equal(h.posts.length, 1);
});
await at('inventory delta before rejection is retained; pending-free manual check works and stale reads cannot unlock', async () => {
  const h = harness({command: () => ({commandId: id, action: 'service_card_synthesis', status: 'REJECTED', reasonCode: 'CARD_SYNTHESIS_INPUT_DELETE_FAILED'})});
  h.c.snapshot = snap; h.c.pending = {...intent, charId: 9, accountId: 3};
  h.c.applyInventory({character: {charId: 9}, inventoryGeneration: 8, inventory: after.inventory, automationNative: {revision: 41}});
  await h.c.checkResult(); assert.equal(h.c.inventoryBlocked, false); assert.equal(h.c.snapshot.inventoryGeneration, 8);
  await h.c.read(); assert.equal(h.c.snapshot.inventoryGeneration, 8, 'older HTTP answer cannot replace pushed materials');
  h.c.snapshot = snap; h.c.pending = {...intent, charId: 9, accountId: 3}; await h.c.checkResult();
  assert.equal(h.c.pending, null); assert.equal(h.c.inventoryBlocked, true);
  await h.c.checkInventory(); assert.equal(h.c.inventoryBlocked, true, 'old manual answer remains locked');
  h.setSnapshots([after]); await h.c.checkInventory();
  assert.equal(h.c.inventoryBlocked, false); assert.equal(h.c.snapshot.inventoryGeneration, 8); assert.equal(h.posts.length, 0);
  h.c.detach(); h.setSnapshots([{...snap, charId: 10, inventoryGeneration: 1}]); await h.c.read();
  assert.equal(h.c.inventoryBlocked, false, 'another character cannot inherit the rejected character material lock');
});
await at('rapid double click sends one command', async () => {
  const h = harness({command: () => ({commandId: id, action: 'service_card_synthesis', status: 'REJECTED', reasonCode: 'INVENTORY_FULL'})});
  await h.c.read(); h.c.select('BOSS', lines, h.c.snapshot.services[0]);
  const [a, b] = await Promise.all([h.c.submit(), h.c.submit()]);
  assert.equal(h.posts.length, 1); assert.equal(b, false); assert.ok(a !== undefined);
});
await at('freshness check immediately signals busy and rapid 1/5/10 clicks retain one intent', async () => {
  for (const clicks of [1, 5, 10]) {
    let release, reads = 0, posts = 0;
    const gate = new Promise(resolve => { release = resolve; });
    const events = [], saved = new Map();
    const c = new CardSynthesisController({newId: () => id,
      storage: {setItem: (k, v) => saved.set(k, v), removeItem: k => saved.delete(k)},
      update: state => events.push(state), request: async (path, options) => {
        if (path === '/api/card_synthesis') { reads++; await gate; return snap; }
        if (options?.method === 'POST') { posts++; return {}; }
        return {command: {commandId: id, action: 'service_card_synthesis', status: 'REJECTED', reasonCode: 'INVENTORY_FULL'}};
      }});
    c.snapshot = snap; c.select('BOSS', lines, svc); events.length = 0;
    const pending = Array.from({length: clicks}, () => c.submit());
    assert.equal(c.busy, true); assert.equal(events[0], 'VALIDATING');
    assert.equal(reads, 1); assert.equal(posts, 0); assert.equal(saved.size, 0);
    release(); await Promise.all(pending);
    assert.equal(posts, 1); assert.equal(c.state, 'REJECTED'); assert.equal(saved.size, 0);
    assert.equal(events.includes('CONFIRMED'), false);
  }
});
await at('a selection older than one snapshot still submits after a fresh authoritative re-read', async () => {
  let clock = 0;
  const h = harness({command: () => ({commandId: id, action: 'service_card_synthesis', status: 'REJECTED', reasonCode: 'INVENTORY_FULL'})});
  h.c.now = () => clock;
  await h.c.read(); h.c.select('BOSS', lines, h.c.snapshot.services[0]);
  clock = 60000;
  await h.c.submit();
  assert.equal(h.posts.length, 1); assert.equal(h.c.state, 'REJECTED');
});
await at('a changed inventory between selection and submit is stale and sends nothing', async () => {
  const h = harness({command: () => ({})});
  await h.c.read(); h.c.select('BOSS', lines, h.c.snapshot.services[0]);
  h.setSnapshots([cardSynthesisSnapshot(base({gen: 8}))]);
  await h.c.submit();
  assert.equal(h.posts.length, 0); assert.equal(h.c.state, 'REJECTED'); assert.match(h.c.detail, /STALE/);
});
await at('network failure keeps the same command id; resume only re-reads it', async () => {
  let polls = 0;
  const h = harness({post: () => { throw Error('socket hang up'); }, command: () => { polls++; return {commandId: id, action: 'service_card_synthesis', status: 'QUEUED'}; }});
  await h.c.read(); h.c.select('BOSS', lines, h.c.snapshot.services[0]); await h.c.submit();
  assert.equal(h.c.state, 'UNCERTAIN'); assert.equal(h.posts.length, 1);
  assert.equal(JSON.parse(h.store.get('card-synthesis-pending-9')).commandId, id);
  const again = new CardSynthesisController({request: async (p, o) => { if (o?.method === 'POST') throw Error('must not repost'); return p === '/api/card_synthesis' ? snap : {command: {commandId: id, action: 'service_card_synthesis', status: 'REJECTED', reasonCode: 'INVENTORY_FULL'}}; },
    storage: {getItem: k => h.store.get(k) ?? null, setItem: (k, v) => h.store.set(k, v), removeItem: k => h.store.delete(k)}, wait: async () => {}});
  await again.resume();
  assert.equal(again.state, 'REJECTED'); assert.equal(again.detail, 'INVENTORY_FULL'); assert.equal(h.store.size, 0);
});
await at('RESULT_UNKNOWN stays uncertain and never reposts', async () => {
  const h = harness({command: () => ({commandId: id, action: 'service_card_synthesis', status: 'ACCEPTED', reasonCode: 'CARD_SYNTHESIS_RESULT_UNKNOWN'})});
  await h.c.read(); h.c.select('BOSS', lines, h.c.snapshot.services[0]); await h.c.submit();
  assert.equal(h.c.state, 'UNCERTAIN'); assert.equal(h.posts.length, 1); assert.ok(h.c.pending);
  await h.c.checkResult(); assert.equal(h.posts.length, 1);
});
await at('confirmed receipt with authoritative readback finishes', async () => {
  const h = harness({command: () => ({commandId: id, action: 'service_card_synthesis', status: 'CONFIRMED', resultingRevision: 41, receipt})});
  await h.c.read(); h.c.select('BOSS', lines, h.c.snapshot.services[0]);
  h.setSnapshots([snap, after]);
  await h.c.submit();
  assert.equal(h.c.state, 'CONFIRMED'); assert.deepEqual(h.c.detail.results, receipt.results); assert.equal(h.store.size, 0);
});

await at('fix26 ② r5 N4 → W-C-16/17: CONFIRMED receipt whose GET would be stale -> the window Native pushes finishes it without a readback', async () => {
  const root = {setTimeout, clearTimeout}; root.globalThis = root;
  runInNewContext(readFileSync(file('ops/ro-stack/dashboard/state-delta.js'), 'utf8'), root);
  const bus = root.StateDelta.createCommandBus(), store = new Map(), flush = async () => { for (let n = 0; n < 10; n++) await new Promise(r => setImmediate(r)); };
  let snapshots = [snap, snap, after], reads = 0;
  const c = new CardSynthesisController({results: bus, newId: () => id,
    storage: {getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k)},
    request: async path => {
      if (path === '/api/card_synthesis') { reads++; return snapshots.length > 1 ? snapshots.shift() : snapshots[0]; }
      return {command: {commandId: id, charId: 9, action: 'service_card_synthesis', status: 'CONFIRMED', resultingRevision: 41, receipt}};
    }});
  const page = new EventTarget(); c.listenWindows(page);
  store.set('card-synthesis-pending-9', JSON.stringify({...intent, charId: 9, accountId: 3}));
  const running = c.resume(); await flush();
  // Native: the window of the committed state first, then the revision push (one relay chunk, service-window-push.mjs)
  page.dispatchEvent(new CustomEvent('native:service', {detail: {type: 'service', serviceKind: 'CARD_SYNTHESIS', window: after}}));
  bus.observe(9, 'delta', {rev: 41}); await running;
  assert.equal(c.state, 'CONFIRMED'); assert.equal(reads, 1, 'only the opening read; no readback after the result'); assert.equal(store.size, 0);
});

await at('loading window mounts before fresh GET and starts reels only after confirmed readback', async () => {
  // Component DOM only: no Browser, layout timing, Native or gameplay claim.
  class Element {
    constructor() {
      this.children = []; this.dataset = {}; this.attributes = {}; this.listeners = {}; this.className = ''; this.style = {setProperty() {}};
      this.classList = {contains: c => this.className.split(' ').includes(c),
        add: (...cs) => { this.className = [...new Set([...this.className.split(' '), ...cs])].join(' '); },
        remove: (...cs) => { this.className = this.className.split(' ').filter(c => !cs.includes(c)).join(' '); },
        toggle: (c, on = !this.classList.contains(c)) => { if (on) this.classList.add(c); else this.classList.remove(c); }};
    }
    setAttribute(k, v) { this.attributes[k] = v; }
    removeAttribute(k) { delete this.attributes[k]; }
    addEventListener(k, fn) { this.listeners[k] = fn; }
    removeEventListener(k) { delete this.listeners[k]; }
    prepend(...nodes) { for (const n of nodes) n.parent = this; this.children.unshift(...nodes); }
    getContext() { return null; }
    play() { return Promise.resolve(); }
    pause() {}
    load() {}
    append(...nodes) { for (const n of nodes) { n.parent = this; this.children.push(n); } }
    replaceChildren(...nodes) { for (const n of this.children) n.parent = null; this.children = []; this.append(...nodes); }
    remove() { if (this.parent) this.parent.children = this.parent.children.filter(n => n !== this); this.parent = null; }
    querySelector(selector) { for (const n of this.children) { if (n.classList.contains(selector.slice(1))) return n; const found = n.querySelector(selector); if (found) return found; } return null; }
    get firstChild() { return this.children[0]; }
    getBoundingClientRect() { return {width: 84, height: 112}; }
    animate() { return {finished: new Promise(() => {}), cancel() {}, pause() {}, play() {}}; }
    focus() {}
  }
  const globals = ['document', 'window', 'Audio', 'requestAnimationFrame', 'cancelAnimationFrame', 'MutationObserver'];
  const prior = new Map(globals.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  globalThis.document = {createElement: () => new Element(), addEventListener() {}, removeEventListener() {}};
  const inventoryEvents = new EventTarget(), inventoryListeners = new Set();
  globalThis.window = {requestIdleCallback() {}, addEventListener: (name, fn) => { if (name === 'inventory-state') inventoryListeners.add(fn); inventoryEvents.addEventListener(name, fn); },
    removeEventListener: (name, fn) => { if (name === 'inventory-state') inventoryListeners.delete(fn); inventoryEvents.removeEventListener(name, fn); }};
  globalThis.Audio = Element;
  globalThis.requestAnimationFrame = () => 0; globalThis.cancelAnimationFrame = () => {};
  globalThis.MutationObserver = class {observe() {} disconnect() {}};
  let scene;
  try {
    {
      // A confirmed command restored after later play must not keep all controls disabled.
      const restored = harness({command: () => ({commandId:id,action:'service_card_synthesis',status:'CONFIRMED',resultingRevision:41,receipt})});
      const later = cardSynthesisSnapshot(base({gen:1567,rev:1746,zeny:1234}));
      restored.c.snapshot = later;
      scene = cardSynthesisSurface(restored.c);
      restored.c.update = (s, snapshot, d) => scene.render(s, snapshot, d);
      const saved = JSON.stringify({...intent,charId:9,accountId:3});
      restored.store.set('card-synthesis-pending-9', saved);
      restored.setSnapshots([later]);
      await restored.c.resume();
      assert.equal(restored.c.state,'CLOSED');
      assert.equal(restored.store.size,0);
      assert.equal(restored.c.pending,null);
      const auto=scene.querySelector('.card-synthesis-autofill');
      assert.equal(auto.disabled,false);
      auto.listeners.click();
      assert.equal(scene.querySelector('.card-synthesis-submit').disabled,false);
      assert.equal(restored.posts.length,0);
      scene.dispose();
      for(const invalid of [{revision:40},{inventoryGeneration:7},{consistent:false},{expiresInMs:0},
        {accountId:55},{charId:15},{revision:41,inventoryGeneration:8},{pools:[]}]) {
        const h=harness({command:()=>({commandId:id,action:'service_card_synthesis',status:'CONFIRMED',resultingRevision:41,receipt})});
        h.store.set('card-synthesis-pending-9', saved);
        h.setSnapshots([later,{...later,...invalid}]);
        await h.c.resume();
        assert.ok(h.c.pending,JSON.stringify(invalid));
        assert.equal(h.posts.length,0);
      }
    }
    // Reproduce the actual pending-preview activation with real surface/controller code.
    const preview = harness(); preview.c.snapshot = null;
    scene = cardSynthesisSurface(preview.c);
    const renderPreview = (snapshot, state = 'IDLE') => { preview.c.snapshot = snapshot; scene.render(state, snapshot, null); };
    const poolButtons = () => scene.querySelector('.card-synthesis-pools').children;
    assert.ok(scene.querySelector('.card-synthesis-submit').disabled, 'null preview cannot transact');
    for (const invalid of [{...snap, charId: undefined}, {...snap, accountId: 0}, {...snap, charId: '9'}, {...snap, consistent: false}, {...snap, expiresInMs: 0}]) {
      renderPreview(invalid); assert.ok(poolButtons().every(b => b.disabled), 'invalid initial identity stays locked');
    }
    renderPreview(snap);
    assert.equal(scene.dataset.state, 'IDLE', 'null preview must accept first authoritative identity');
    assert.ok(poolButtons().every(b => !b.disabled), 'loaded same actor can choose pools');
    scene.querySelector('.card-synthesis-autofill').listeners.click();
    assert.equal(scene.querySelector('.card-synthesis-submit').disabled, false, 'valid selection enables confirmation only');
    renderPreview({...snap, zeny: 0});
    assert.equal(scene.querySelector('.card-synthesis-submit').disabled, false, 'zero Zeny does not block a valid selection');
    renderPreview(snap);
    preview.c.pending = {commandId: id}; renderPreview(snap, 'WAITING_CONFIRMATION');
    assert.ok(poolButtons().every(b => b.disabled), 'pending command remains locked');
    assert.ok(scene.querySelector('.card-synthesis-submit').disabled);
    preview.c.pending = null; preview.c.checking = true; renderPreview(snap, 'RECONCILING');
    assert.ok(poolButtons().every(b => b.disabled), 'readback in progress remains locked');
    preview.c.checking = false; renderPreview(snap); assert.ok(poolButtons().every(b => !b.disabled));
    for (const field of ['charId', 'accountId']) {
      renderPreview({...snap, [field]: snap[field] + 1});
      assert.equal(scene.dataset.state, 'STALE_CHARACTER'); assert.ok(poolButtons().every(b => b.disabled));
      assert.ok(scene.querySelector('.card-synthesis-submit').disabled);
      renderPreview(snap);
    }
    scene.dispose(); const disposedState = scene.dataset.state;
    renderPreview({...snap, charId: 22}, 'CONFIRMED'); assert.equal(scene.dataset.state, disposedState, 'late render cannot revive disposed scene');
    preview.c.snapshot = null; scene = cardSynthesisSurface(preview.c); renderPreview(snap);
    assert.equal(scene.dataset.state, 'IDLE'); assert.ok(poolButtons().every(b => !b.disabled), 'reopened preview binds again');
    scene.dispose();
    const gate = () => { let release; const promise = new Promise(r => { release = r; }); return {promise, release}; };
    const fresh = gate(), post = gate(), command = gate(), readback = gate(); let reads = 0, posts = 0;
    const saved = new Map();
    const c = new CardSynthesisController({newId: () => id,
      storage: {setItem: (k, v) => saved.set(k, v), removeItem: k => saved.delete(k)},
      update: (s, snapshot, d) => scene?.render(s, snapshot, d), request: async (path, options) => {
        if (path === '/api/card_synthesis') { if (++reads === 1) { await fresh.promise; return snap; } await readback.promise; return after; }
        if (options?.method === 'POST') { posts++; await post.promise; return {}; }
        await command.promise; return {command: {commandId: id, action: 'service_card_synthesis', status: 'CONFIRMED', resultingRevision: 41, receipt}};
      }});
    c.snapshot = snap; c.select('BOSS', lines, svc); scene = cardSynthesisSurface(c);
    const operation = c.submit();
    const waiting = () => { assert.equal(scene.querySelector('.csr-stage')?.dataset.phase, 'LOADING'); assert.ok(scene.querySelector('.csr-panel')); assert.equal(scene.querySelector('.csr-lane'), null); assert.ok(scene.querySelector('.card-synthesis-submit').disabled); };
    waiting(); assert.equal(reads, 1); assert.equal(posts, 0);
    for (let n = 0; n < 10; n++) assert.equal(await c.submit(), false);
    fresh.release(); await new Promise(r => setImmediate(r)); waiting(); assert.equal(posts, 1); assert.equal(saved.size, 1);
    post.release(); await new Promise(r => setImmediate(r)); waiting();
    command.release(); await new Promise(r => setImmediate(r)); waiting(); assert.equal(reads, 2);
    readback.release(); await operation;
    assert.equal(c.state, 'CONFIRMED'); assert.equal(saved.size, 0); assert.equal(posts, 1);
    assert.equal(scene.querySelector('.csr-stage').dataset.phase, undefined);
    // This component stub has no WebGL/assets. The confirmed reveal must keep its
    // accessible result fallback; real reel rendering is covered by Browser tests.
    await new Promise(r => setImmediate(r));
    assert.match(scene.querySelector('.csr-status').textContent, /合成結果已確認/);
    assert.equal(scene.querySelector('.csr-actions').firstChild.textContent, '查看已確認卡片');
    const stages = scene.children.filter(n => n.classList.contains('csr-stage')); assert.equal(stages.length, 1);
    scene.dispose(); assert.equal(scene.querySelector('.csr-stage'), null);

    const partial = harness({command: () => ({commandId: id, action: 'service_card_synthesis', status: 'REJECTED', reasonCode: 'CARD_SYNTHESIS_INPUT_DELETE_FAILED'})});
    partial.c.snapshot = snap; scene = cardSynthesisSurface(partial.c);
    partial.c.update = (s, snapshot, d) => scene.render(s, snapshot, d);
    scene.querySelector('.card-synthesis-autofill').listeners.click();
    assert.equal(scene.querySelector('.card-synthesis-submit').disabled, false);
    partial.c.pending = {...intent, charId: 9, accountId: 3}; await partial.c.checkResult();
    assert.ok(scene.querySelector('.card-synthesis-submit').disabled);
    assert.ok(poolButtons().every(b => b.disabled), 'stale material lock also blocks pool selection');
    assert.match(scene.querySelector('.card-synthesis-count').children[0].textContent, /已選 0/);
    partial.setSnapshots([after]);
    scene.querySelector('.card-synthesis-notice').listeners.click();
    await new Promise(r => setImmediate(r));
    assert.equal(partial.c.snapshot.inventoryGeneration, 8, 'notice checks materials even with no pending command');
    assert.equal(partial.c.inventoryBlocked, false);
    const app = playerPageSource();
    const page = {window: {dispatchEvent: event => inventoryEvents.dispatchEvent(event)}, Event, CustomEvent, setTimeout, clearTimeout, structuredClone,
      lastState: {character: {charId: 9}, inventory: after.inventory, inventoryGeneration: 8}, resetAppCommandScope() {}};
    runInNewContext(readFileSync(file('ops/ro-stack/dashboard/state-delta.js'), 'utf8'), page);
    runInNewContext(readFileSync(file('ops/ro-stack/dashboard/state-delta-view.js'), 'utf8'), page);
    const mergeStart = app.indexOf('const characterBaseStatKeys'), mergeEnd = app.indexOf('function characterCommandMeta(', mergeStart);
    // Execute the real model/event phase of applyStateBody, before its unrelated dashboard DOM rendering.
    const applyStart = app.indexOf('function applyStateBody('), applyEnd = app.indexOf('  if (!incoming.partial', applyStart);
    assert.ok(mergeStart >= 0 && mergeEnd > mergeStart && applyStart >= 0 && applyEnd > applyStart);
    runInNewContext('const mapNames = {}; function primeNpcVoices(){} function paintHuntBuffIcons(){}\n' + app.slice(mergeStart, mergeEnd) + app.slice(applyStart, applyEnd) + '\n}', page);
    const projected = page.StateDelta.project({inv: {gen: 9, d: [{i: 1, id: n2, n: 0, eq: 0}]}}, 9, page.lastState);
    page.applyStateBody(projected);
    assert.equal(partial.c.snapshot.inventoryGeneration, 8, 'identity-poor app event preserves the service authority');
    assert.equal(partial.c.inventoryBlocked, true, 'real project/merge/app event locks uncertain material identities');
    assert.match(scene.querySelector('.card-synthesis-notice').textContent, /點此核對材料/);
    const checked = cardSynthesisSnapshot(base({gen: 9, rev: 41, inv: after.inventory.filter(i => i.inventoryIndex !== 1).map(i => ({...i, inventoryGeneration: 9}))}));
    partial.setSnapshots([checked]); scene.querySelector('.card-synthesis-notice').listeners.click();
    await new Promise(r => setImmediate(r));
    assert.equal(partial.c.inventoryBlocked, false, 'explicit complete authority settles the projection fence');
    assert.equal(partial.c.snapshot.inventoryGeneration, 9, 'manual authority advances visible materials');
    assert.equal(partial.c.snapshot.holdings.some(h => h.inventoryIndex === 1), false, 'Native removal reaches visible materials');
    const pushed = new Event('inventory-state');
    pushed.detail = {character: {charId: 9}, inventoryGeneration: 9, inventory: partial.c.snapshot.inventory};
    assert.ok(scene.querySelector('.card-synthesis-submit').disabled, 'new generation never reuses old chosen inputs');
    scene.dispose();
    pushed.detail = {...pushed.detail, inventoryGeneration: 10, inventory: []}; inventoryEvents.dispatchEvent(pushed);
    assert.equal(partial.c.snapshot.inventoryGeneration, 9, 'disposed surface cannot consume events');
    assert.equal(inventoryListeners.size, 0, 'dispose removes listeners rather than accumulating inactive closures');
    const applyBody = app.slice(app.indexOf('function applyStateBody('), app.indexOf('// A pushed frame is applied synchronously'));
    assert.match(applyBody, /if \(Array\.isArray\(incoming\.inventory\)\)[\s\S]*new CustomEvent\('inventory-state', \{detail: state\}\)/);

    // Failure and uncertainty preserve recovery controls while showing no result.
    const h = harness({command: () => ({})}); h.c.snapshot = snap; h.c.select('BOSS', lines, svc);
    scene = cardSynthesisSurface(h.c); h.c.update = (s, snapshot, d) => scene.render(s, snapshot, d);
    h.c.emit('VALIDATING'); h.c.pending = {...h.c.selection, charId: 9, accountId: 3}; h.c.emit('UNCERTAIN');
    assert.equal(scene.querySelector('.csr-stage').dataset.phase, 'LOADING'); assert.equal(scene.querySelector('.csr-lane'), null);
    assert.equal(scene.querySelector('.csr-actions').children[0].textContent, '核對原合成');
    h.c.emit('RECONCILING'); assert.equal(scene.querySelector('.csr-actions').children[0].textContent, '核對原合成');
    h.c.emit('REJECTED', 'INVENTORY_FULL'); assert.equal(scene.querySelector('.csr-stage'), null);
    h.c.emit('VALIDATING'); h.c.snapshot = {...snap, charId: 10}; h.c.emit('REJECTED', 'CARD_SYNTHESIS_SELECTION_STALE');
    assert.equal(scene.dataset.state, 'STALE_CHARACTER'); assert.equal(scene.querySelector('.csr-stage'), null);
  } finally { scene?.dispose(); for (const [key, descriptor] of prior) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } }
});
t('server routes, actions and page wiring exist', () => {
  const server = readFileSync(file('ops/ro-stack/dashboard.mjs'), 'utf8');
  assert.match(server, /'\/api\/card_synthesis'/);
  assert.match(server, /const ownershipActions = new Set\(ownershipActionsFrom\(/);
  const rollout = server.slice(server.indexOf('const rolloutGatedActions = new Set(['), server.indexOf('// CI-824-TW World Tree generated services'));
  assert.equal([...ownershipActionsFrom({AUCTION_ACTIONS, CHAT_ACTIONS, VOICE_ACTION})].filter(action => action === 'service_card_synthesis').length, 1);
  assert.equal((rollout.match(/'service_card_synthesis',/g) || []).length, 1);
  assert.match(server, /action === 'service_card_synthesis'/);
  assert.match(server, /validateCardSynthesisIntent\(snapshot, body\)/);
  const html = readFileSync(file('ops/ro-stack/dashboard/index.html'), 'utf8');
  assert.match(html, /data-tab="card_synthesis"/); assert.match(html, /id="card_synthesis"/); assert.match(html, /card-synthesis-ui\.mjs/);
  const nav = html.match(/<nav class="tabs">([\s\S]*?)<\/nav>/)[1];
  assert.doesNotMatch(nav, /card_synthesis/);
  assert.deepEqual([...nav.matchAll(/data-tab="([^"]+)"/g)].map(match => match[1]),
    ['hunt', 'quests', 'lobby', 'equipment', 'inventory', 'mapInfo', 'rankings', 'mail']); // 系統 is the 更多 menu now (G8L-211 P1-B)
  for (const f of ['card-synthesis-ui.mjs', 'card-synthesis-session.mjs', 'card-synthesis-contract.mjs'])
    assert.doesNotMatch(readFileSync(file('ops/ro-stack/dashboard/' + f), 'utf8'), /Math\.random\s*\(/);

});
t('G108 bulk keeps remainder and favorites manual-only; upper tiers have no bulk projection', () => {
  const inventory = [row(0, 7, n1, 10), row(1, 7, n2, 13), row(2, 7, n1, 5, 0, {...idn(n1), favorite: 1}),
    row(3, 7, n1, 5, 0, idn(n1, 1)), row(4, 7, n1, 4, 0, idn(n1, 0, 99))];
  const snapshot = cardSynthesisSnapshot(base({inv: inventory})), plan = tier1BulkSelection(snapshot);
  assert.deepEqual([plan.eligible, plan.cards, plan.groups, plan.remainder], [23, 20, 4, 3]);
  assert.deepEqual(snapshot.pools.map(p => [p.tier, p.batch]), [[1, true], [2, false], [3, false]]);
  assert.ok(!plan.lines.some(l => l.inventoryIndex >= 2));
  assert.equal(cardSynthesisPayload(snapshot, 'NORMAL', [{inventoryIndex: 2, itemId: n1, quantity: 5}], snapshot.services[0], id, 1).batchCount, 1);
});
t('all transport pools admit 1 and 50; missing/0/51/fraction/string batches reject', () => {
  for (const name of ['NORMAL', 'BOSS', 'MVP']) {
    const p = catalog.pools[name], snapshot = cardSynthesisSnapshot(base({zeny: 50000000, inv: [row(0, 7, p.cards[0], p.inputCount * 50)]}));
    for (const batchCount of [1, 50]) {
      const payload = cardSynthesisPayload(snapshot, name, [{inventoryIndex: 0, itemId: p.cards[0], quantity: p.inputCount * batchCount}], snapshot.services[0], id, batchCount);
      assert.equal(validateCardSynthesisIntent(snapshot, payload).batchCount, batchCount);
      for (const bad of [undefined, 0, 51, 1.5, '1', null]) assert.throws(() => validateCardSynthesisIntent(snapshot, {...payload, batchCount: bad}), /STALE/);
    }
  }
});
t('max 50 distinct input lines; bulk limit preserves every unused row', () => {
  const inventory = Array.from({length: 55}, (_, i) => row(i, 7, n1, 5));
  const snapshot = cardSynthesisSnapshot(base({inv: inventory})), plan = tier1BulkSelection(snapshot);
  assert.deepEqual([plan.lines.length, plan.groups, plan.cards, plan.remainder], [50, 50, 250, 25]);
  assert.equal(cardSynthesisPayload(snapshot, 'NORMAL', plan.lines, snapshot.services[0], id, 50).inputs.length, 50);
  assert.throws(() => cardSynthesisPayload(snapshot, 'NORMAL', inventory.slice(0, 51).map(r => ({inventoryIndex: r.inventoryIndex, itemId: n1, quantity: 1})), snapshot.services[0], id, 10), /STALE/);
});
t('readback rejects altered catalog upgrade/balance and missing duplicate output copies', () => {
  const pending = {...intent, charId: 9, accountId: 3};
  assert.equal(cardSynthesisReadbackReady(after, {...receipt, upgrade: null}, pending), false);
  assert.equal(cardSynthesisReadbackReady(after, {...receipt, zenyAfter: receipt.zenyBefore - 1}, pending), false);
  const doubled = {...receipt, batchCount: 2, inputCount: 6, inputs: [{...receipt.inputs[0], quantity: 6}], results: [...receipt.results, ...receipt.results], zenyAfter: 1000000};
  const post = cardSynthesisSnapshot(base({zeny: 1000000, gen: 8, rev: 41, inv: [row(9, 8, doubled.results[0].itemId, 1)]}));
  assert.equal(cardSynthesisReadbackReady(post, doubled, {...pending, batchCount: 2, inputs: doubled.inputs}), false);
});
t('G108 UI keeps NORMAL-only convenience and reveals confirmed receipt results', () => {
  // Source integration checks; accepted G106 Browser evidence covers the actual presentation.
  const ui = readFileSync(file('ops/ro-stack/dashboard/card-synthesis-ui.mjs'), 'utf8');
  const reveal = readFileSync(file('ops/ro-stack/dashboard/card-synthesis-reveal.mjs'), 'utf8');
  assert.deepEqual(['NORMAL', 'BOSS', 'MVP'].map(n => catalog.pools[n].batch), [true, false, false]);
  assert.match(ui, /rowA\.hidden = !p\?\.batch/);
  assert.match(ui, /autofill\.disabled = most\.disabled = busy \|\| !p\?\.batch/);
  assert.match(ui, /const maxBatch = \(\) => pool\(\)\?\.batch \? MAX_BATCH_GROUPS : 1/);
  const confirmation = ui.slice(ui.indexOf('  const confirmDialog ='), ui.indexOf('  const infoText ='));
  assert.match(confirmation, /serviceDialog\(scene, \{[^\n]*onSubmit: \(\) => \{/); // the shared sheet of service-shell.mjs calls it on submit only
  assert.match(confirmation, /controller\.select\(poolName, lines\(\), snapshot\.services\[0\], batch\)/);
  assert.match(confirmation, /void controller\.submit\(\)/);
  assert.doesNotMatch(confirmation, /new CardSynthesisReveal|reveal\.land/);
  const render = ui.slice(ui.indexOf('  scene.render ='), ui.indexOf('  const check ='));
  const confirmed = render.match(/if \(state === 'CONFIRMED' && detail\) \{([\s\S]*?)\} else if \(state === 'REJECTED'\)/)?.[1];
  assert.ok(confirmed, 'success presentation requires the confirmed receipt branch');
  assert.match(confirmed, /if \(revealed !== detail\.commandId\)/);
  assert.match(confirmed, /revealed = detail\.commandId/);
  assert.match(confirmed, /new CardSynthesisReveal\(\{host: scene, catalog: catalogOf\(snapshot\), sourcePool: detail\.pool/);
  assert.match(confirmed, /lanes: detail\.batchCount/);
  assert.match(confirmed, /reveal\.land\(detail\.results\)/);
  assert.equal((ui.match(/new CardSynthesisReveal/g) ?? []).length, 1);
  assert.equal((ui.match(/reveal\.land\(/g) ?? []).length, 1);
  assert.doesNotMatch(render.replace(confirmed, ''), /new CardSynthesisReveal|reveal\.land/);
  assert.match(render, /if \(!currentCharacter\(\)\) \{[\s\S]*?paint\(\); return;/);
  assert.match(render, /state === 'REJECTED'.*reveal\?\.fail/);
  assert.match(render, /state === 'UNCERTAIN'.*reveal\?\.uncertain/);
  assert.match(render, /\['SUBMITTING', 'WAITING_CONFIRMATION', 'RECONCILING'\]/);
  assert.match(reveal, /if \(res\.upgraded\)/);
});
t('Native JSON key ordering does not block upgrade readback', () => {
  assert.ok(cardSynthesisReadbackReady(after, {...receipt, upgrade: {chanceBasisPoints: 500, targetPool: 'MVP'}}, {...intent, charId: 9, accountId: 3}));
});
await at('fresh read switching character or account sends no command', async () => {
  for (const field of ['charId', 'accountId']) {
    const h = harness();
    await h.c.read(); h.c.select('BOSS', lines, h.c.snapshot.services[0]);
    h.setSnapshots([{...snap, [field]: snap[field] + 1}]);
    await h.c.submit();
    assert.equal(h.posts.length, 0); assert.equal(h.c.state, 'REJECTED');
  }
});
if (fixtureOnly) {
  const cases = [];
  for (const name of ['NORMAL', 'BOSS', 'MVP']) {
    const p = catalog.pools[name], snapshot = cardSynthesisSnapshot(base({zeny: 50000000, inv: [row(0, 7, p.cards[0], p.inputCount * 50)]}));
    for (const batch of [1, 50]) cases.push({name: `${name}-${batch}`, snapshot,
      body: cardSynthesisPayload(snapshot, name, [{inventoryIndex: 0, itemId: p.cards[0], quantity: p.inputCount * batch}], snapshot.services[0], id, batch)});
  }
  const snapshot = cardSynthesisSnapshot(base({inv: Array.from({length: 50}, (_, i) => row(i, 7, n1, 5))}));
  const selection = tier1BulkSelection(snapshot);
  cases.push({name: 'NORMAL-50-lines', snapshot, body: cardSynthesisPayload(snapshot, 'NORMAL', selection.lines, snapshot.services[0], id, 50)});
  console.log(JSON.stringify({layer: 'EXISTING_TEST_SNAPSHOT_FIXTURE', fullSuiteExecuted: false, cases}));
} else console.log(`CARD_SYNTHESIS_WEB PASS checks=${checks}`);
