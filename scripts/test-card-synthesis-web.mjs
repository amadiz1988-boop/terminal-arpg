// CI-824-TW card synthesis Web contract + controller tests (no network, no runtime).
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync, readFileSync} from 'node:fs';
import {parsePools, cardSynthesisSnapshot, cardSynthesisPayload, validateCardSynthesisIntent, parseCardSynthesisReceipt,
  receiptMatches, cardSynthesisReadbackReady, CARD_SYNTHESIS_SERVICE, tier1BulkSelection} from '../ops/ro-stack/dashboard/card-synthesis-contract.mjs';
import {CardSynthesisController} from '../ops/ro-stack/dashboard/card-synthesis-session.mjs';
import {SERVICE_KINDS} from '../ops/ro-stack/dashboard/service-entry-contract.mjs';
let checks = 0;
const t = (name, fn) => { fn(); checks++; console.log('PASS', name); };
const at = async (name, fn) => { await fn(); checks++; console.log('PASS', name); };
const file = rel => new URL('../' + rel, import.meta.url);
const poolsText = readFileSync(file('ops/ro-stack/dashboard/card-synthesis-pools.json'), 'utf8');
const prov = JSON.parse(readFileSync(file('ops/ro-stack/dashboard/card-synthesis-pools.provenance.json'), 'utf8'));
const catalog = parsePools(JSON.parse(poolsText));

t('pools copy matches recorded Native provenance hash', () => {
  assert.equal(createHash('sha256').update(poolsText).digest('hex'), prov.sha256);
  const native = process.env.CARD_SYNTHESIS_NATIVE_ROOT;
  if (native && existsSync(native + '/conf/card_synthesis_pools.json'))
    assert.equal(readFileSync(native + '/conf/card_synthesis_pools.json', 'utf8'), poolsText);
});
t('catalog: 592 / 60 / 57 distinct cards, 5/3/3, 10000/100000/500000 Zeny', () => {
  assert.deepEqual(['NORMAL', 'BOSS', 'MVP'].map(n => catalog.pools[n].poolSize), [592, 60, 57]);
  assert.deepEqual(['NORMAL', 'BOSS', 'MVP'].map(n => catalog.pools[n].inputCount), [5, 3, 3]);
  assert.deepEqual(['NORMAL', 'BOSS', 'MVP'].map(n => catalog.pools[n].zenyCost), [10000, 100000, 500000]);
  assert.equal(catalog.poolOf.size, 709);
});
t('malformed pools fail closed', () => {
  const doc = JSON.parse(poolsText); doc.pools.BOSS.cards.push(doc.pools.NORMAL.cards[0]);
  assert.equal(parsePools(doc), null);
  assert.equal(parsePools({...JSON.parse(poolsText), schema: 'x'}), null);
});

const [n1, n2] = catalog.pools.NORMAL.cards, b1 = catalog.pools.BOSS.cards[0], m1 = catalog.pools.MVP.cards[0];
const base = ({map = 'g8l_hub', zeny = 1000000, gen = 7, rev = 40, inv} = {}) => ({
  charId: 9, accountId: 3, maxAgeMs: 5000, catalog,
  state: {charId: 9, accountId: 3, agentEnabled: true, controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', revision: rev},
  live: {resident: true, accountId: 3, ageMs: 100, zeny, revision: rev, map},
  model: {character: {revision: rev, inventoryGeneration: gen}, inventory: inv ?? [
    {inventoryIndex: 0, inventoryGeneration: gen, itemId: n1, amount: 3, equipMask: 0},
    {inventoryIndex: 1, inventoryGeneration: gen, itemId: n2, amount: 4, equipMask: 0},
    {inventoryIndex: 2, inventoryGeneration: gen, itemId: b1, amount: 3, equipMask: 0},
    {inventoryIndex: 3, inventoryGeneration: gen, itemId: m1, amount: 1, equipMask: 0},
    {inventoryIndex: 4, inventoryGeneration: gen, itemId: n1, amount: 2, equipMask: 2},
    {inventoryIndex: 5, inventoryGeneration: gen, itemId: 501, amount: 9, equipMask: 0}]}});
const snap = cardSynthesisSnapshot(base());
const svc = snap.services[0], id = '11111111-2222-4333-8444-555555555555';

t('snapshot lists only unequipped pool cards and the hub service', () => {
  assert.equal(snap.consistent, true); assert.equal(snap.available, true);
  assert.deepEqual(snap.holdings.map(h => [h.inventoryIndex, h.pool]), [[0, 'NORMAL'], [1, 'NORMAL'], [2, 'BOSS'], [3, 'MVP']]);
  assert.deepEqual(svc, CARD_SYNTHESIS_SERVICE);
});
t('snapshot away from hub is not available; stale generation is inconsistent', () => {
  assert.equal(cardSynthesisSnapshot(base({map: 'prontera'})).available, false);
  const s = base(); s.model.inventory[0].inventoryGeneration = 6;
  assert.equal(cardSynthesisSnapshot(s).consistent, false);
});
t('normal 5 from mixed names and duplicates', () => {
  const p = cardSynthesisPayload(snap, 'NORMAL', [{inventoryIndex: 0, itemId: n1, quantity: 3}, {inventoryIndex: 1, itemId: n2, quantity: 2}], svc, id);
  assert.deepEqual(Object.keys(p).sort(), ['action', 'commandId', 'expectedRevision', 'inputs', 'inventoryGeneration', 'npcName', 'pool', 'targetMap']);
  assert.equal(p.inputs.length, 2);
});
t('boss 3 accepted; count, cross-pool, over-quantity, equipped and Zeny rejected', () => {
  cardSynthesisPayload(snap, 'BOSS', [{inventoryIndex: 2, itemId: b1, quantity: 3}], svc, id);
  assert.throws(() => cardSynthesisPayload(snap, 'NORMAL', [{inventoryIndex: 0, itemId: n1, quantity: 3}, {inventoryIndex: 1, itemId: n2, quantity: 1}], svc, id), /INPUT_COUNT/);
  assert.throws(() => cardSynthesisPayload(snap, 'MVP', [{inventoryIndex: 2, itemId: b1, quantity: 3}], svc, id), /STALE/);
  assert.throws(() => cardSynthesisPayload(snap, 'NORMAL', [{inventoryIndex: 0, itemId: n1, quantity: 5}], svc, id), /STALE/);
  assert.throws(() => cardSynthesisPayload(snap, 'NORMAL', [{inventoryIndex: 4, itemId: n1, quantity: 2}, {inventoryIndex: 0, itemId: n1, quantity: 3}], svc, id), /STALE/);
  const poor = cardSynthesisSnapshot(base({zeny: 99999}));
  assert.throws(() => cardSynthesisPayload(poor, 'BOSS', [{inventoryIndex: 2, itemId: b1, quantity: 3}], poor.services[0], id), /ZENY/);
});
t('server intent check rejects client result, cost and unknown line fields', () => {
  const body = {action: 'service_card_synthesis', commandId: id, expectedRevision: 40, npcName: svc.npcName, targetMap: svc.targetMap,
    pool: 'BOSS', inventoryGeneration: 7, inputs: [{inventoryIndex: 2, itemId: b1, quantity: 3}]};
  assert.equal(validateCardSynthesisIntent(snap, body).pool, 'BOSS');
  assert.throws(() => validateCardSynthesisIntent(snap, {...body, resultItemId: b1}), /STALE/);
  assert.throws(() => validateCardSynthesisIntent(snap, {...body, zenyCost: 0}), /STALE/);
  assert.throws(() => validateCardSynthesisIntent(snap, {...body, inputs: [{...body.inputs[0], result: 1}]}), /STALE/);
  assert.throws(() => validateCardSynthesisIntent(snap, {...body, inventoryGeneration: 6}), /STALE/);
});
t('CARD_SYNTHESIS is a service-entry kind', () => assert.ok(SERVICE_KINDS.includes('CARD_SYNTHESIS')));

const intent = cardSynthesisPayload(snap, 'BOSS', [{inventoryIndex: 2, itemId: b1, quantity: 3}], svc, id);
const receipt = {commandId: id, npcName: svc.npcName, targetMap: svc.targetMap, operation: 'CARD_SYNTHESIS', pool: 'BOSS', inputCount: 3,
  inputs: intent.inputs, selection: 'EQUAL_CHANCE', poolSize: 60, resultItemId: catalog.pools.BOSS.cards[5], zenyCost: 100000,
  zenyBefore: 1000000, zenyAfter: 900000, inventoryGenerationBefore: 7, inventoryGenerationAfter: 8, resultingRevision: 41, status: 'CONFIRMED'};
const after = cardSynthesisSnapshot(base({zeny: 900000, gen: 8, rev: 41, inv: [{inventoryIndex: 6, inventoryGeneration: 8, itemId: receipt.resultItemId, amount: 1, equipMask: 0}]}));
t('receipt parse, match and readback', () => {
  assert.ok(parseCardSynthesisReceipt(receipt));
  assert.equal(parseCardSynthesisReceipt({...receipt, zenyAfter: 1}), null);
  const pending = {...intent, charId: 9, accountId: 3};
  assert.ok(receiptMatches(receipt, pending));
  assert.equal(receiptMatches({...receipt, pool: 'MVP'}, pending), false);
  assert.ok(cardSynthesisReadbackReady(after, receipt, pending));
  assert.equal(cardSynthesisReadbackReady(snap, receipt, pending), false);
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
await at('rapid double click sends one command', async () => {
  const h = harness({command: () => ({commandId: id, action: 'service_card_synthesis', status: 'REJECTED', reasonCode: 'ZENY_INSUFFICIENT'})});
  await h.c.read(); h.c.select('BOSS', lines, h.c.snapshot.services[0]);
  const [a, b] = await Promise.all([h.c.submit(), h.c.submit()]);
  assert.equal(h.posts.length, 1); assert.equal(b, false); assert.ok(a !== undefined);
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
  assert.equal(h.c.state, 'CONFIRMED'); assert.equal(h.c.detail.resultItemId, receipt.resultItemId); assert.equal(h.store.size, 0);
});
// G8L-108 Tier 1 bounded batch. The Browser only proposes complete groups; Native decides.
const [, , n3, n4] = catalog.pools.NORMAL.cards;
const bulkSnap = cardSynthesisSnapshot(base({inv: [
  {inventoryIndex: 0, inventoryGeneration: 7, itemId: n1, amount: 10, equipMask: 0},
  {inventoryIndex: 1, inventoryGeneration: 7, itemId: n2, amount: 13, equipMask: 0},
  {inventoryIndex: 2, inventoryGeneration: 7, itemId: n3, amount: 5, equipMask: 0, itemIdentity: {favorite: 1, bound: 0, expireTime: 0}},
  {inventoryIndex: 3, inventoryGeneration: 7, itemId: n4, amount: 5, equipMask: 0, itemIdentity: {favorite: 0, bound: 1, expireTime: 0}},
  {inventoryIndex: 4, inventoryGeneration: 7, itemId: n4, amount: 4, equipMask: 0, itemIdentity: {favorite: 0, bound: 0, expireTime: 99}},
  {inventoryIndex: 5, inventoryGeneration: 7, itemId: b1, amount: 3, equipMask: 0}]}));
t('tier labels: NORMAL is Tier 1 batch pool; BOSS/MVP are Tier 2/3 single', () => {
  assert.deepEqual(bulkSnap.pools.map(p => [p.name, p.tier, p.tierLabel, p.batch]), [['NORMAL', 1, '一階', true], ['BOSS', 2, '二階', false], ['MVP', 3, '三階', false]]);
});
t('bulk: 23 legal → 20 cards / 4 groups / 3 kept; favorite, bound and rental excluded', () => {
  const plan = tier1BulkSelection(bulkSnap);
  assert.equal(plan.eligible, 23); assert.equal(plan.groups, 4); assert.equal(plan.cards, 20); assert.equal(plan.remainder, 3); assert.equal(plan.zenyCost, 40000);
  assert.deepEqual(plan.lines, [{inventoryIndex: 0, itemId: n1, quantity: 10}, {inventoryIndex: 1, itemId: n2, quantity: 10}]);
  assert.equal(bulkSnap.lockedCount, 9); assert.ok(!bulkSnap.holdings.some(h => [3, 4].includes(h.inventoryIndex)));
  assert.equal(bulkSnap.holdings.find(h => h.inventoryIndex === 2).protected, true);
});
t('bulk is bounded by affordable groups and the 20-group cap', () => {
  const poor = cardSynthesisSnapshot({...base({zeny: 25000}), model: {...base().model, inventory: bulkSnap.inventory}});
  assert.equal(tier1BulkSelection(poor).groups, 2);
  const rich = cardSynthesisSnapshot(base({inv: [{inventoryIndex: 0, inventoryGeneration: 7, itemId: n1, amount: 30000, equipMask: 0}]}));
  assert.equal(tier1BulkSelection(rich).groups, 20); assert.equal(tier1BulkSelection(rich).cards, 100);
  const few = cardSynthesisSnapshot(base({inv: [{inventoryIndex: 0, inventoryGeneration: 7, itemId: n1, amount: 4, equipMask: 0}]}));
  assert.equal(tier1BulkSelection(few).groups, 0); assert.equal(tier1BulkSelection(few).reason, 'CARD_SYNTHESIS_INPUT_COUNT_INVALID');
});
const bulkPlan = tier1BulkSelection(bulkSnap), bulkSvc = bulkSnap.services[0];
t('batch payload carries batchCount; Tier 2/3, partial groups and >20 rejected', () => {
  const p = cardSynthesisPayload(bulkSnap, 'NORMAL', bulkPlan.lines, bulkSvc, id, 4);
  assert.equal(p.batchCount, 4); assert.equal(p.inputs.reduce((n, l) => n + l.quantity, 0), 20);
  assert.equal('batchCount' in cardSynthesisPayload(bulkSnap, 'NORMAL', [{inventoryIndex: 0, itemId: n1, quantity: 5}], bulkSvc, id), false);
  assert.throws(() => cardSynthesisPayload(bulkSnap, 'BOSS', [{inventoryIndex: 5, itemId: b1, quantity: 3}], bulkSvc, id, 2), /BATCH_INVALID/);
  assert.throws(() => cardSynthesisPayload(bulkSnap, 'NORMAL', bulkPlan.lines, bulkSvc, id, 3), /INPUT_COUNT/);
  assert.throws(() => cardSynthesisPayload(bulkSnap, 'NORMAL', bulkPlan.lines, bulkSvc, id, 21), /BATCH_INVALID/);
  const body = {action: 'service_card_synthesis', commandId: id, expectedRevision: 40, npcName: bulkSvc.npcName, targetMap: bulkSvc.targetMap,
    pool: 'NORMAL', inventoryGeneration: 7, inputs: bulkPlan.lines, batchCount: 4};
  assert.equal(validateCardSynthesisIntent(bulkSnap, body).batchCount, 4);
  assert.throws(() => validateCardSynthesisIntent(bulkSnap, {...body, batchCount: 1}), /STALE/);
  assert.throws(() => validateCardSynthesisIntent(bulkSnap, {...body, pool: 'BOSS', inputs: [{inventoryIndex: 5, itemId: b1, quantity: 3}], batchCount: 2}), /BATCH_INVALID/);
});
const batchIntent = cardSynthesisPayload(bulkSnap, 'NORMAL', bulkPlan.lines, bulkSvc, id, 4);
const results4 = catalog.pools.NORMAL.cards.slice(100, 104);
const batchReceipt = {commandId: id, npcName: bulkSvc.npcName, targetMap: bulkSvc.targetMap, operation: 'CARD_SYNTHESIS', pool: 'NORMAL',
  inputCount: 20, inputs: batchIntent.inputs, batchCount: 4, groupInputCount: 5, unitZenyCost: 10000, selection: 'EQUAL_CHANCE', poolSize: 592,
  resultItemId: results4[0], resultItemIds: results4, zenyCost: 40000, zenyBefore: 1000000, zenyAfter: 960000,
  inventoryGenerationBefore: 7, inventoryGenerationAfter: 8, resultingRevision: 41, status: 'CONFIRMED'};
t('batch receipt: one command, every result read back before success', () => {
  const pending = {...batchIntent, charId: 9, accountId: 3};
  assert.ok(parseCardSynthesisReceipt(batchReceipt)); assert.ok(receiptMatches(batchReceipt, pending));
  assert.equal(parseCardSynthesisReceipt({...batchReceipt, resultItemIds: results4.slice(0, 3)}), null);
  assert.equal(parseCardSynthesisReceipt({...batchReceipt, zenyCost: 10000, zenyAfter: 990000}), null);
  assert.equal(parseCardSynthesisReceipt({...batchReceipt, pool: 'BOSS'}), null);
  assert.equal(receiptMatches({...batchReceipt, batchCount: 1, resultItemIds: [results4[0]], inputCount: 5, zenyCost: 10000, zenyAfter: 990000, groupInputCount: 5}, pending), false);
  const inv = r => results4.slice(0, r).map((itemId, i) => ({inventoryIndex: 40 + i, inventoryGeneration: 8, itemId, amount: 1, equipMask: 0}));
  const partial = cardSynthesisSnapshot(base({zeny: 960000, gen: 8, rev: 41, inv: inv(3)}));
  const full = cardSynthesisSnapshot(base({zeny: 960000, gen: 8, rev: 41, inv: inv(4)}));
  assert.equal(cardSynthesisReadbackReady(partial, batchReceipt, pending), false);
  assert.ok(cardSynthesisReadbackReady(full, batchReceipt, pending));
});
await at('batch confirm posts exactly one command even on rapid repeat', async () => {
  const posts = []; const store = new Map();
  const c = new CardSynthesisController({wait: async () => {}, newId: () => id,
    storage: {getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k)},
    request: async (path, options) => {
      if (path === '/api/card_synthesis') return bulkSnap;
      if (options?.method === 'POST') { posts.push(JSON.parse(options.body)); return {}; }
      return {command: {commandId: id, action: 'service_card_synthesis', status: 'REJECTED', reasonCode: 'INVENTORY_FULL'}};
    }});
  await c.read(); c.select('NORMAL', bulkPlan.lines, bulkSnap.services[0], 4);
  await Promise.all([c.submit(), c.submit(), c.submit()]);
  assert.equal(posts.length, 1); assert.equal(posts[0].batchCount, 4); assert.equal(c.state, 'REJECTED');
});
t('server routes, actions and page wiring exist', () => {
  const server = readFileSync(file('ops/ro-stack/dashboard.mjs'), 'utf8');
  assert.match(server, /'\/api\/card_synthesis'/); assert.equal((server.match(/'service_card_synthesis',/g) || []).length, 2);
  assert.match(server, /validateCardSynthesisIntent\(snapshot, body\)/);
  const html = readFileSync(file('ops/ro-stack/dashboard/index.html'), 'utf8');
  assert.match(html, /data-tab="card_synthesis"/); assert.match(html, /id="card_synthesis"/); assert.match(html, /card-synthesis-ui\.mjs/);
  for (const f of ['card-synthesis-ui.mjs', 'card-synthesis-session.mjs', 'card-synthesis-contract.mjs'])
    assert.doesNotMatch(readFileSync(file('ops/ro-stack/dashboard/' + f), 'utf8'), /Math\.random\s*\(/);
});
console.log(`CARD_SYNTHESIS_WEB PASS checks=${checks}`);

