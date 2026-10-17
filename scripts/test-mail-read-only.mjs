// G8L-211 P-SOCIAL S4 (P-MAIL-READ, F070/F072): the main-screen mail tab reads mail only.
// Drives the real mail panel -> auction client -> auction service with a recording SQL fake:
//   - opening the tab must not rebuild the item catalog or read market/orders/watches (<=3 statements);
//   - the mail/attachment SQL is the snapshot's own SQL, so who sees which mail is unchanged;
//   - read/delete confirmations update the main badge from the local model (F072), with no extra GET;
//   - a pushed mailbox that carries only mail is accepted.
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {getRoAssetPublicSnapshot} from '../ops/ro-stack/ro-asset-resolver.mjs';
import * as auctionService from '../ops/ro-stack/auction-service.mjs';
import {createAuctionClient, auctionProjection} from '../ops/ro-stack/dashboard/auction-client.mjs';
import {createMailPanel, mailListModel, claimBlock} from '../ops/ro-stack/dashboard/mail-panel.mjs';
import {auctionCompletion, parseAuctionReceipt} from '../ops/ro-stack/dashboard/auction-contract.mjs';

const {createAuctionService, readAuctionCharacter, auctionCatalog} = auctionService;
const settle = () => new Promise(resolve => setImmediate(resolve));
const hex = value => Buffer.from(JSON.stringify(value), 'utf8').toString('hex');
const account = {accountId: 900001, characterId: 900101};
const entries = [
  {itemId: 501, type: 'Healing', translationStatus: 'verified-zh-hant', canonicalZhHant: '紅色藥水', stackable: true, weight: 7},
  {itemId: 1201, type: 'Weapon', weaponType: 'Dagger', translationStatus: 'verified-zh-hant', canonicalZhHant: '短劍', slots: 3, weight: 40},
];
const mails = [
  {id: '3', sender_kind: 'SYSTEM', sender_name: '拍賣場', title: '@auction.bought', body: JSON.stringify({nameid: 1201, amount: 1, total: 900}),
    read: 0, starred: 0, createdAt: 1700000300, protected: true},
  {id: '2', sender_kind: 'PLAYER', sender_name: '阿修羅', title: '哈囉', body: '週末見', read: 1, starred: 0, createdAt: 1700000200, protected: false},
  {id: '1', sender_kind: 'SYSTEM', sender_name: '拍賣場', title: '@auction.sold',
    body: JSON.stringify({nameid: 501, amount: 3, total: 300, tax: 15, net: 285}), read: 0, starred: 1, createdAt: 1700000100, protected: false},
];
const attachments = [
  {id: '31', mailId: '3', kind: 'ITEM', itemId: 1201, amount: 1, uniqueId: '77', itemJson: '{"refine":4,"cards":[0,0,0,0]}', zeny: 0,
    state: 'UNCLAIMED', version: '1', frozen: false},
  {id: '11', mailId: '1', kind: 'ZENY', itemId: 0, amount: 0, uniqueId: '0', itemJson: '{}', zeny: 285, state: 'CLAIMED', version: '2', frozen: false},
];
const character = (revision = '5') => ({charId: account.characterId, accountId: account.accountId, name: '測試員', revision, liveRevision: '5',
  characterRevision: '5', inventoryGeneration: '3', zeny: 1000, map: 'g8l_hub', resident: 1, owner: 'SERVER_AGENT', slots: 0, maxSlots: 100,
  weight: 0, maxWeight: 8000, guildLeader: 0, ageMs: 10});

function harness({revision, mailRows = mails, charRow} = {}) {
  const statements = [], catalogCalls = [], writes = [], gets = [];
  const sql = async query => {
    statements.push(query);
    if (query.includes('persistent_agent_live_inventory')) return '';
    if (query.includes("'liveRevision'")) return hex(charRow ?? character(revision));
    if (/FROM g8l_mail_attachment a JOIN g8l_mail m/.test(query)) return attachments.map(hex).join('\n');
    if (query.includes("'unclaimed'")) return hex({count: 3, unread: 2, warning: 0, full: 0, unclaimed: 1});
    if (/FROM g8l_mail m WHERE/.test(query)) return mailRows.map(hex).join('\n');
    return '';
  };
  const service = createAuctionService({
    sql, pool: null, wake() {},
    character: value => readAuctionCharacter(sql, value, 15000),
    catalog: () => { catalogCalls.push(1); return auctionCatalog(entries); },
    resolveItem: id => entries.find(entry => entry.itemId === id) ?? {},
  });
  const reply = value => ({ok: true, status: 200, json: async () => structuredClone(value)});
  const fetcher = async (url, options = {}) => {
    if (options.method === 'POST') { writes.push({url, body: JSON.parse(options.body)}); return reply({confirmed: true}); }
    gets.push(url);
    const path = url.split('?')[0];
    if (path === '/api/auction/snapshot') return reply(await service.snapshot(account, JSON.parse(new URL(url, 'http://x').searchParams.get('filter'))));
    if (path === '/api/auction/mail') return reply(await service.mailbox(account));
    throw Error('unexpected request ' + url);
  };
  const client = createAuctionClient({fetcher, storage: {getItem: () => null, setItem() {}, removeItem() {}}});
  return {sql, service, client, statements, catalogCalls, writes, gets};
}

class Element {
  constructor(tag) { this.tagName = tag; this.children = []; this.dataset = {}; this.className = ''; this.textContent = ''; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = [...nodes]; }
  querySelector(selector) { return this.find(node => node.className.split(' ').includes(selector.slice(1))); }
  find(match) {
    for (const child of this.children) {
      if (match(child)) return child;
      const nested = child.find?.(match);
      if (nested) return nested;
    }
    return null;
  }
}
const events = [];
function withDom(run) {
  return async () => {
    events.length = 0;
    globalThis.document = {createElement: tag => new Element(tag)};
    globalThis.window = {dispatchEvent: event => { events.push(event); return true; }};
    try { await run(); } finally { delete globalThis.document; delete globalThis.window; }
  };
}
const summaries = () => events.filter(e => e.type === 'auction:mail-summary').map(e => ({...e.detail}));
const mailStatements = list => list.filter(q => /FROM g8l_mail(_attachment)? [am]\b/.test(q) && !q.includes("'unclaimed'"));

test('S4: opening the mail tab reads mail only - no catalog, no market/orders/watch SQL, at most 3 statements', withDom(async () => {
  const h = harness();
  const panel = createMailPanel({host: new Element('main'), client: h.client});
  await panel.load();
  assert.equal(panel.model.total, 3, 'the mailbox rendered');
  const auctionReads = h.statements.filter(q => /g8l_auction_listing|g8l_auction_order|web_auction_watch/.test(q)).length;
  console.log(`mail-tab open: catalog()=${h.catalogCalls.length} market/orders/watch SQL=${auctionReads} SQL total=${h.statements.length}`);
  assert.deepEqual({catalog: h.catalogCalls.length, auctionReads, overBudget: Math.max(0, h.statements.length - 3)},
    {catalog: 0, auctionReads: 0, overBudget: 0}, 'SQL statements per mail-tab open: ' + h.statements.length);
  assert.deepEqual(h.gets, ['/api/auction/mail'], 'one GET to the mail-only route');
}));

test('S4 guard: the mail tab shows exactly the snapshot rows, read with the snapshot mail/attachment SQL', withDom(async () => {
  const reference = harness();
  const snapshot = await reference.service.snapshot(account, {});
  const expected = mailListModel(auctionProjection(snapshot));
  const h = harness();
  const panel = createMailPanel({host: new Element('main'), client: h.client});
  await panel.load();
  assert.deepEqual(panel.model, expected);
  assert.deepEqual(mailStatements(h.statements), mailStatements(reference.statements), 'same visibility SQL as GET snapshot');
  assert.equal(mailStatements(h.statements).length, 2);
}));

test('S4 guard: the claim gate still uses a consistent World Tree character read', withDom(async () => {
  const fresh = harness();
  await createMailPanel({host: new Element('main'), client: fresh.client}).load();
  const pending = [{id: 31}];
  assert.equal(claimBlock(fresh.client.raw, pending), null);
  assert.equal(fresh.client.raw.revision, 5);
  const stale = harness({revision: '6'});
  await createMailPanel({host: new Element('main'), client: stale.client}).load();
  assert.equal(claimBlock(stale.client.raw, pending), 'AUCTION_READ_MODEL_STALE');
}));

test('S4 F072: reading and deleting a mail update the main badge from the local model, without a GET', withDom(async () => {
  const h = harness();
  const host = new Element('main');
  const panel = createMailPanel({host, client: h.client});
  await panel.load();
  const getsAfterOpen = h.gets.length;
  host.find(node => node.dataset.mailId === '1').onclick();
  await settle(); await settle();
  assert.deepEqual(h.writes.map(w => w.body), [{id: 1, action: 'read', value: true}]);
  assert.equal(panel.model.mails.find(m => m.id === 1).read, true, 'the read mail is shown as read');
  assert.deepEqual(summaries(), [{count: 3, unread: 1}]);
  host.find(node => node.textContent === '← 信件列表').onclick();
  host.find(node => node.dataset.mailId === '2').onclick();
  host.find(node => node.textContent === '刪除').onclick();
  await settle(); await settle();
  assert.deepEqual(h.writes.map(w => w.body.action), ['read', 'delete']);
  assert.equal(panel.model.total, 2);
  assert.deepEqual(summaries(), [{count: 3, unread: 1}, {count: 2, unread: 1}]);
  assert.equal(h.gets.length, getsAfterOpen, 'no reload after read/delete');
}));

test('S4: a pushed mailbox that carries only mail is accepted and keeps the claim gate', withDom(async () => {
  const h = harness();
  const panel = createMailPanel({host: new Element('main'), client: h.client});
  await panel.load();
  const pushed = {accountId: account.accountId, charId: account.characterId,
    mail: [{id: '4', sender_kind: 'PLAYER', sender_name: '貝貝', title: '新信', body: '你好', read: 0, starred: 0, createdAt: 1700000400}], attachments: []};
  assert.equal(panel.push(pushed), true, 'mail-only push accepted');
  assert.deepEqual(panel.model.mails.map(m => m.id), [4]);
  assert.equal(h.client.raw.consistent, true);
  assert.equal(h.client.raw.map, 'g8l_hub');
  assert.equal(panel.push({...pushed, charId: account.characterId + 1}), false, 'another character is still rejected');
  assert.equal(panel.push({accountId: account.accountId, charId: account.characterId, mail: []}), false, 'attachments are still required');
}));

test('S4: mail item names equal the full catalog entries (central resolver, no catalog rebuild)', () => {
  assert.equal(typeof auctionService.mailItemCatalog, 'function', 'mailItemCatalog exported');
  const full = auctionCatalog([...entries]);
  assert.deepEqual(auctionService.mailItemCatalog([501, 1201, 99999999], id => entries.find(e => e.itemId === id) ?? {}),
    {501: full[501], 1201: full[1201]});
});

test('S4 guard: with the real asset index, every mail item entry equals the full catalog entry', () => {
  const {indexes} = getRoAssetPublicSnapshot();
  const full = auctionCatalog([...indexes.equipment, ...indexes.items]);
  const ids = Object.keys(full).map(Number);
  assert.ok(ids.length > 1000, 'real index loaded: ' + ids.length);
  assert.deepEqual(auctionService.mailItemCatalog(ids), full);
});

test('S4 guard: an id in both indexes resolves to the items entry, as the full catalog does', () => {
  const equipment = [{itemId: 7, type: 'Armor', translationStatus: 'verified-zh-hant', canonicalZhHant: '裝備版'}];
  const items = [{itemId: 7, type: 'Healing', translationStatus: 'verified-zh-hant', canonicalZhHant: '道具版'}];
  const byId = auctionService.itemIdIndex({equipment, items});
  assert.deepEqual(auctionService.mailItemCatalog([7], id => byId.get(id) ?? {}), auctionCatalog([...equipment, ...items]));
  assert.equal(byId.get(7).canonicalZhHant, '道具版');
});

test('S4 F072: a mailbox truncated at the 100-mail page does not guess the badge', withDom(async () => {
  const many = Array.from({length: 100}, (_, i) => ({id: String(200 - i), sender_kind: 'PLAYER', sender_name: '甲', title: 't' + i,
    body: '', read: i === 0 ? 0 : 1, starred: 0, createdAt: 1700000000 + i, protected: false}));
  const h = harness({mailRows: many});
  const host = new Element('main');
  const panel = createMailPanel({host, client: h.client});
  await panel.load();
  assert.equal(panel.model.total, 100);
  assert.equal(h.client.raw.mailComplete, false);
  host.find(node => node.dataset.mailId === '200').onclick();
  await settle(); await settle();
  assert.equal(panel.model.unread, 0, 'the local row is still marked read');
  assert.deepEqual(summaries(), [], 'no badge event: the true count may exceed this page');
}));

test('S4: Dashboard serves GET /api/auction/mail from auctionService.mailbox inside the auction error boundary', () => {
  const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
  const block = source.slice(source.indexOf("if (url.pathname.startsWith('/api/auction/')) {"), source.indexOf("if (url.pathname === '/api/config' && request.method === 'GET')"));
  assert.match(block, /url\.pathname === '\/api\/auction\/mail' && request\.method === 'GET'\)\s*\n\s*return json\(response, 200, await auctionService\.mailbox\(account\)/);
});

// Review #265 M1: #246 settles a claim by reading once after AWAITING_READBACK. On the mail tab that read must be
// the mail-only one, so its character gate carries what auctionCompletion checks: revision, inventoryGeneration, zeny.
const claimId = '11111111-1111-4111-8111-111111111111';
const claimCommand = {commandId: claimId, action: 'service_mail_claim', charId: account.characterId, status: 'CONFIRMED', resultingRevision: 6};
const claimReceipt = {commandId: claimId, action: 'service_mail_claim', charId: account.characterId, accountId: account.accountId,
  operation: 'MAIL_CLAIM', outcome: 'CONFIRMED', status: 'CONFIRMED', resultingRevision: 6, inventoryGenerationBefore: 3, inventoryGenerationAfter: 4,
  ops: [{intentId: '22222222-2222-4222-8222-222222222222', kind: 'MAIL_CLAIM', outcome: 'CONFIRMED', params: {}, itemId: 1201,
    itemAmountBefore: 0, itemAmountAfter: 1, zenyBefore: 1000, zenyAfter: 1285, resultId: null}]};
const afterClaim = {...character('6'), liveRevision: '6', characterRevision: '6', inventoryGeneration: '4', zeny: 1285};

test('S4 #246: a mail-only read after a confirmed claim completes it (zeny, inventoryGeneration in the gate)', async () => {
  const receipt = parseAuctionReceipt(claimReceipt, {commandId: claimId, action: 'service_mail_claim', ...account, charId: account.characterId});
  assert.ok(receipt, 'the receipt fixture is a valid Native claim receipt');
  const before = harness();
  await before.client.refreshMail();
  assert.equal(auctionCompletion(claimCommand, receipt, before.client.raw), 'AWAITING_READBACK', 'the pre-claim read is not proof');
  const after = harness({charRow: afterClaim});
  await after.client.refreshMail();
  assert.deepEqual({zeny: after.client.raw.zeny, inventoryGeneration: after.client.raw.inventoryGeneration}, {zeny: 1285, inventoryGeneration: 4});
  assert.equal(auctionCompletion(claimCommand, receipt, after.client.raw), 'CONFIRMED');
  const full = harness({charRow: afterClaim});
  await full.client.refresh();
  assert.equal(auctionCompletion(claimCommand, receipt, full.client.raw), 'CONFIRMED', 'same verdict as the full snapshot');
});

test('S4 #246: reread() repeats the read this client made last (mail tab -> mail route, auction page -> snapshot)', async () => {
  const h = harness();
  assert.equal(typeof h.client.reread, 'function', 'client.reread exported');
  await h.client.refreshMail(); await h.client.reread();
  assert.equal(h.client.raw.mailComplete, true, 'the reread raw is still a mailbox (F072 badge keeps working)');
  await h.client.refresh({market: {kind: 'card'}}); await h.client.reread();
  assert.deepEqual(h.gets.map(url => decodeURIComponent(url)), ['/api/auction/mail', '/api/auction/mail',
    '/api/auction/snapshot?filter={"market":{"kind":"card"}}', '/api/auction/snapshot?filter={"market":{"kind":"card"}}']);
});

test('S4 guard: the claim gate rejects a stale or incomplete mail-only character row', withDom(async () => {
  for (const [label, charRow] of [['ageMs over 15 s', {...character(), ageMs: 20000}], ['zeny missing', {...character(), zeny: null}],
    ['inventoryGeneration missing', {...character(), inventoryGeneration: null}]]) {
    const h = harness({charRow});
    await createMailPanel({host: new Element('main'), client: h.client}).load();
    assert.equal(claimBlock(h.client.raw, [{id: 31}]), 'AUCTION_READ_MODEL_STALE', label);
  }
}));

test('S4 guard: starring a mail changes its star only, locally', withDom(async () => {
  const h = harness();
  const host = new Element('main');
  const panel = createMailPanel({host, client: h.client});
  await panel.load();
  host.find(node => node.dataset.mailId === '2').onclick();
  host.find(node => node.textContent === '加上星號').onclick();
  await settle(); await settle();
  assert.deepEqual(h.writes.map(w => w.body), [{id: 2, action: 'star', value: true}]);
  assert.deepEqual(panel.model.mails.map(m => [m.id, m.read, m.star]), [[3, false, false], [2, true, true], [1, false, true]]);
}));

test('S4 guard: mailbox attachments are read for exactly the listed mails', async () => {
  const h = harness();
  await h.client.refreshMail();
  const query = h.statements.find(q => /FROM g8l_mail_attachment a JOIN g8l_mail m/.test(q));
  assert.ok(query.includes(`m.dest_char_id=${account.characterId} AND m.mail_id IN (3,2,1)`), query);
});
