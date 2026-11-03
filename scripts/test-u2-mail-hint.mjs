import assert from 'node:assert/strict';
import test from 'node:test';
import {registerHooks} from 'node:module';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';

// Service travel/film is outside mail consumption; all four mail modules stay real.
registerHooks({load(url, context, nextLoad) {
  if (url.endsWith('/service-entry.mjs')) return {format: 'module', source: 'export function registerServiceEntry() {}', shortCircuit: true};
  const result = nextLoad(url, context);
  // Equivalent SQL formatting must not change the service's attachment scope.
  if (url.endsWith('/auction-read-model.mjs')) return {...result, source: String(result.source)
    .replaceAll('where = `m.dest_char_id=${cid}`', 'where = `m.dest_char_id = ${cid}`')};
  return result;
}});

const flush = async () => { for (let i = 0; i < 8; i++) await new Promise(setImmediate); };
const response = data => ({ok: true, status: 200, json: async () => structuredClone(data)});
const snapshot = () => ({accountId: 8, charId: 7, consistent: true, revision: 10, map: 'g8l_hub', mail: [], attachments: [], items: {},
  mailSummary: [{count: 0, unread: 0, unclaimed: 0}], market: [], myListings: [], orders: [], myOrders: [], inventory: [], watches: [], watchListings: [], watchOrders: []});
function storage() { const m = new Map(); return {getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k)}; }
class Element extends EventTarget {
  constructor() { super(); this.children = []; this.dataset = {}; this.textContent = ''; this.className = ''; this.classList = {contains: () => false}; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  querySelector(selector) { return this.children.find(n => n.className?.split(' ').includes(selector.slice(1))) ?? null; }
}
function rig(t, {panel = false, auction = false} = {}) {
  t.mock.timers.enable({apis: ['setTimeout']});
  const elements = new Map(['#game', '#mainMailBadge', '#mailPanel', '#mail', '#auction', '#panel', '#sheetBody', '#sheetTitle', '#sheet', '.preview-note', '#closeBtn'].map(k => [k, new Element()]));
  let opened = false, snapshotRead = () => response(snapshot());
  const document = new EventTarget(); document.body = new Element(); document.hidden = true;
  document.createElement = () => new Element(); document.querySelectorAll = () => [];
  document.querySelector = selector => selector === '#mail.active' ? opened ? elements.get('#mail') : null : selector === '#mailPanel' && !panel ? null : elements.get(selector) ?? null;
  const window = new EventTarget(), requests = [], streams = [];
  window.getServiceEntryIdentity = () => 7;
  const values = {document, window, sessionStorage: storage(), localStorage: storage(), MutationObserver: class {observe() {}},
    location: {assign() {}}, fetch: async (url, options = {}) => {
      requests.push({url, options});
      if (url === '/api/auction/mail/summary') return response({count: 0, unread: 0});
      if (url === '/api/preferences') return response({preferences: {}});
      if (url.startsWith('/api/state-stream?')) return new Response(new ReadableStream());
      assert.match(url, /^\/api\/auction\/snapshot\?filter=/); return snapshotRead(url);
    }};
  const saved = new Map(Object.keys(values).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(values)) Object.defineProperty(globalThis, key, {value, writable: true, configurable: true});
  t.after(async () => {
    window.dispatchEvent(new Event('pagehide')); window.AUCTION_LIVE?.client.detach(); globalThis.CommandTracking?.cancelAll(); delete globalThis.stateWriter;
    await flush();
    for (const [key, descriptor] of saved) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; }
  });
  const emit = detail => window.dispatchEvent(new CustomEvent('native:mail', {detail}));
  return {document, window, requests, elements, streams, emit, read(fn) {snapshotRead = fn;},
    clickMail() { const event = new Event('click'); Object.defineProperty(event, 'target', {value: {closest: selector => selector === '[data-tab="mail"]'}}); document.dispatchEvent(event); },
    open(value) {opened = value; document.hidden = false;},
    async load() {
      if (auction) {
        // Use the real service consumer with an in-memory transport, not a second runtime.
        await import('../ops/ro-stack/dashboard/service-push.mjs');
        globalThis.StateDelta.StateEventSource = class extends EventTarget {
          constructor() { super(); streams.push(this); } close() {}
        };
        document.hidden = false;
        await import(new URL(`../ops/ro-stack/dashboard/poc/auction-v1/live-bootstrap.mjs?u2=${crypto.randomUUID()}`, import.meta.url));
      } else {
        await import(new URL(`../ops/ro-stack/dashboard/auction-shell.mjs?u2=${crypto.randomUUID()}`, import.meta.url));
        if (panel) await import(new URL(`../ops/ro-stack/dashboard/mail-panel.mjs?u2=${crypto.randomUUID()}`, import.meta.url));
      }
    }};
}

test('U2 in-flight hints merge into exactly one trailing read without a timer or loop', async t => {
  const h = rig(t, {panel: true}); loadDashboardCore({files: ['command-tracking'], mode: 'process-global'}); await h.load(); h.open(true);
  const pending = [];
  h.read(() => new Promise(resolve => pending.push(resolve)));
  h.clickMail(); await flush(); assert.equal(h.requests.length, 1);
  h.emit({cid: 7, mid: '1'}); h.emit({cid: 7, lost: 2});
  t.mock.timers.tick(100); await flush(); assert.equal(h.requests.length, 1);
  pending.shift()(response(snapshot())); await flush();
  assert.equal(h.requests.length, 2, 'U2_INFLIGHT_TRAILING_READ');
  assert.deepEqual(JSON.parse(new URL(h.requests[1].url, 'https://example.invalid').searchParams.get('filter')).sections,
    ['mail', 'attachments', 'mailSummary'], 'U2_TRAILING_MAIL_SECTIONS');
  // Even hints arriving in the supplemental read cannot form a read loop.
  h.emit({cid: 7, mid: '2'}); t.mock.timers.tick(100); await flush();
  pending.shift()(response({...snapshot(), mailSummary: [{count: 2, unread: 2}]})); await flush();
  t.mock.timers.tick(60_000); await flush();
  assert.equal(h.requests.length, 2, 'U2_TRAILING_BOUNDED');
  assert.match(h.elements.get('#mailPanel').querySelector('.mail-toolbar').children[0].textContent, /2 封信/);
});

for (const ended of ['closed', 'hidden', 'pagehide', 'writer']) test(`U2 dirty hint cannot follow a load after ${ended}`, async t => {
  const h = rig(t, {panel: true}); loadDashboardCore({files: ['command-tracking'], mode: 'process-global'}); await h.load(); h.open(true);
  let complete;
  h.read(() => new Promise(resolve => {complete = resolve;}));
  h.clickMail(); await flush(); h.emit({cid: 7, mid: '1'});
  if (ended === 'closed') h.open(false);
  if (ended === 'hidden') h.document.hidden = true;
  if (ended === 'pagehide') h.window.dispatchEvent(new Event('pagehide'));
  if (ended === 'writer') globalThis.stateWriter = {token: () => 'replacement', isCurrent: () => true};
  complete(response(snapshot())); await flush(); t.mock.timers.tick(60_000); await flush();
  assert.equal(h.requests.length, 1, 'U2_DIRTY_STALE_ZERO_GET');
});

for (const closedFirst of [false, true]) test(`U2 stale summary preserves newer hint when panel closes ${closedFirst ? 'before' : 'after'} hint`, async t => {
  const h = rig(t, {panel: true}); loadDashboardCore({files: ['command-tracking'], mode: 'process-global'}); await h.load(); h.open(true);
  let complete;
  h.read(() => new Promise(resolve => {complete = resolve;}));
  h.clickMail(); await flush();
  if (closedFirst) h.open(false);
  h.emit({cid: 7, mid: '9'});
  assert.equal(h.elements.get('#mainMailBadge').textContent, '●');
  if (!closedFirst) h.open(false);
  complete(response(snapshot())); await flush(); t.mock.timers.tick(60_000); await flush();
  assert.equal(h.requests.length, 1, 'stale summary protection never adds a GET');
  assert.equal(h.elements.get('#mainMailBadge').textContent, '●', 'R2_PROBE_STALE_SUMMARY_CLEARS_NEWER_HINT');
  assert.equal(h.elements.get('#game').dataset.auctionMailUnread, '1');
});

test('U2 stale trailing summary preserves a hint received during the supplemental read', async t => {
  const h = rig(t, {panel: true}); loadDashboardCore({files: ['command-tracking'], mode: 'process-global'}); await h.load(); h.open(true);
  const pending = [];
  h.read(() => new Promise(resolve => pending.push(resolve)));
  h.clickMail(); await flush(); h.emit({cid: 7, mid: '1'});
  pending.shift()(response(snapshot())); await flush();
  assert.equal(h.requests.length, 2, 'one immediate trailing read');
  const primaryBadge = h.elements.get('#mainMailBadge').textContent;
  h.emit({cid: 7, lost: 2});
  pending.shift()(response(snapshot())); await flush(); t.mock.timers.tick(60_000); await flush();
  assert.equal(h.requests.length, 2, 'supplemental read cannot chain or schedule');
  assert.equal(h.elements.get('#mainMailBadge').textContent, '●', 'R2_PROBE_TRAILING_STALE_CLEARS_BADGE');
  assert.equal(primaryBadge, '●', 'stale primary summary preserves hint');
  assert.equal(h.elements.get('#game').dataset.auctionMailUnread, '1');
});

test('U2 stale protection ignores malformed and other-character hints during a fresh read', async t => {
  const h = rig(t, {panel: true}); loadDashboardCore({files: ['command-tracking'], mode: 'process-global'}); await h.load(); h.open(true);
  let complete;
  h.read(() => new Promise(resolve => {complete = resolve;}));
  h.emit({cid: 7, mid: '1'}); t.mock.timers.tick(100); await flush();
  h.emit({cid: 8, mid: '2'}); h.emit({cid: 7, mid: 'x'}); h.emit({cid: 7, lost: 0});
  complete(response(snapshot())); await flush(); t.mock.timers.tick(60_000); await flush();
  assert.equal(h.requests.length, 1);
  assert.equal(h.elements.get('#mainMailBadge').textContent, '', 'invalid hints cannot block authoritative correction');
  assert.equal(h.elements.get('#game').dataset.auctionMailUnread, '0');
});

test('U2 authoritative load summary replaces the hint lower bound on the badge', async t => {
  const h = rig(t, {panel: true}); loadDashboardCore({files: ['command-tracking'], mode: 'process-global'}); await h.load(); h.open(true);
  const pending = [], summaries = [];
  h.read(() => new Promise(resolve => pending.push(resolve)));
  h.window.addEventListener('auction:mail-summary', event => summaries.push(event.detail));
  h.emit({cid: 7, mid: '1'}); assert.equal(h.elements.get('#mainMailBadge').textContent, '●');
  t.mock.timers.tick(100); await flush();
  pending.shift()(response(snapshot())); await flush();
  assert.equal(h.elements.get('#mainMailBadge').textContent, '', 'U2_AUTHORITY_BADGE_CLEAR');
  assert.deepEqual(summaries.at(-1), {count: 0, unread: 0});
  h.clickMail(); await flush();
  pending.shift()(response({...snapshot(), mailSummary: [{count: 7, unread: 3, unclaimed: 2}]})); await flush();
  assert.equal(h.elements.get('#game').dataset.auctionMailCount, '7');
  assert.equal(h.elements.get('#game').dataset.auctionMailUnread, '3');
  assert.deepEqual(summaries, [{count: 1, unread: 1}, {count: 0, unread: 0}, {count: 7, unread: 3}]);
  assert.equal(h.requests.length, 2, 'summary correction needs no additional GET');
});

test('U2 hint read requests only mail sections and executes three mailbox SQL statements', async t => {
  const h = rig(t, {panel: true}); loadDashboardCore({files: ['command-tracking'], mode: 'process-global'}); await h.load(); h.open(true);
  const {createAuctionService} = await import('../ops/ro-stack/auction-service.mjs');
  const queries = []; let characterReads = 0;
  const hex = row => Buffer.from(JSON.stringify(row)).toString('hex');
  const mail = {id: '31', sender_kind: 'SYSTEM', sender_name: '系統', title: '新信', body: '', createdAt: 1, read: false, starred: false};
  const service = createAuctionService({pool: {}, catalog: () => ({}), character: async () => {characterReads++; return snapshot();}, sql: async query => {
    queries.push(query);
    if (query.includes("'count',COUNT(*)")) return hex({count: 1, unread: 1, unclaimed: 1});
    if (query.includes('FROM g8l_mail m WHERE')) return hex(mail);
    if (query.includes('FROM g8l_mail_attachment a JOIN')) return hex({id: '41', mailId: '31', kind: 'ZENY', zeny: 100, state: 'UNCLAIMED', version: '1'});
    return '';
  }});
  h.read(async url => response(await service.snapshot({accountId: 8, characterId: 7}, JSON.parse(new URL(url, 'https://example.invalid').searchParams.get('filter')))));
  h.clickMail(); await flush();
  assert.equal(characterReads, 1, 'manual opening keeps the complete snapshot');
  assert.ok(queries.some(query => query.includes('UNION ALL')), 'manual opening retains marketCards');
  const before = queries.length;
  h.emit({cid: 7, mid: '31'}); t.mock.timers.tick(100); await flush();
  const filter = JSON.parse(new URL(h.requests.at(-1).url, 'https://example.invalid').searchParams.get('filter'));
  assert.deepEqual(filter.sections, ['mail', 'attachments', 'mailSummary'], 'U2_HINT_MAIL_SECTIONS');
  assert.equal(queries.length - before, 3, 'U2_HINT_THREE_SQL');
  assert.equal(characterReads, 1, 'hint does not reread character');
  assert.ok(queries.slice(before).every(query => !/g8l_auction_listing|g8l_auction_order|web_auction_watch|UNION ALL/.test(query)), 'U2_HINT_NO_MARKET_SQL');
  assert.equal(h.elements.get('#mailPanel').querySelector('.mail-list').children[0].dataset.mailId, '31');
  assert.equal(h.requests.length, 2);
});

test('U2 attachment scope survives equivalent owner SQL formatting in hint and full reads', async () => {
  const {createAuctionService} = await import('../ops/ro-stack/auction-service.mjs');
  const hex = row => Buffer.from(JSON.stringify(row)).toString('hex');
  const ids = ['31', '18446744073709551615'];
  for (const filter of [{sections: ['mail', 'attachments', 'mailSummary'], offset: 100}, {offset: 100}]) {
    const queries = [];
    const service = createAuctionService({pool: {}, catalog: () => ({}), character: async () => snapshot(), sql: async query => {
      queries.push(query);
      if (query.includes("'count',COUNT(*)")) return hex({count: 102, unread: 2});
      if (query.includes('FROM g8l_mail m WHERE')) return ids.map(id => hex({id})).join('\n');
      return '';
    }});
    await service.snapshot({accountId: 8, characterId: 7}, filter);
    const attachmentQueries = queries.filter(query => query.includes('FROM g8l_mail_attachment a JOIN'));
    assert.equal(attachmentQueries.length, 1);
    const query = attachmentQueries[0];
    assert.match(query, /WHERE m\.dest_char_id = 7\b/, 'equivalent owner formatting is exercised');
    assert.match(query, /c\.char_id=7 AND c\.account_id=8/);
    assert.match(query, /m\.mail_id IN \(31,18446744073709551615\)/, 'U2_ATTACHMENT_PAGE_SCOPE');
    assert.match(query, /LIMIT 100 OFFSET 0;/, 'attachment offset is independent of mail pagination');
    assert.match(queries.find(query => query.includes('FROM g8l_mail m WHERE') && !query.includes("'count',COUNT(*)")), /LIMIT 100 OFFSET 100;/);
    if (filter.sections) assert.equal(queries.length, 3);
  }
});

test('U2 attachment query validates bounded decimal mailIds without numeric precision loss', async () => {
  const {auctionReadQuery} = await import('../ops/ro-stack/auction-read-model.mjs');
  const account = {accountId: 8, characterId: 7};
  const query = mailIds => auctionReadQuery(account, 'attachments', {mailIds, limit: 100});
  assert.match(query(['18446744073709551615']), /m\.mail_id IN \(18446744073709551615\)/, 'U2_QUERY_MAIL_IDS');
  assert.match(query([]), /AND 1=0/, 'an empty explicit selection cannot mean all mail');
  assert.doesNotMatch(query(null), /m\.mail_id IN|AND 1=0/, 'omitted scope retains the existing query contract');
  assert.match(query(Array.from({length: 100}, (_, i) => String(i + 1))), /LIMIT 100 OFFSET 0;/);
  for (const mailIds of ['31', [31], [null], [{}], [''], ['1 OR 1=1'], ['1,2'], ['-1'], ['1.2'], ['9'.repeat(21)], Array(101).fill('31')]) {
    assert.throws(() => query(mailIds), {message: 'MAIL_ID_INVALID'}, 'U2_QUERY_INVALID_MAIL_IDS');
  }
  assert.throws(() => auctionReadQuery(account, 'attachments', {limit: 101}), {message: 'AUCTION_READ_INVALID'});
});

test('U2 mail sections preserve cached non-mail cells and do not change the manual filter', async t => {
  const h = rig(t); loadDashboardCore({files: ['command-tracking'], mode: 'process-global'}); await h.load();
  const {createAuctionClient} = await import('../ops/ro-stack/dashboard/auction-client.mjs');
  const client = createAuctionClient(); t.after(() => client.detach());
  const full = {...snapshot(), market: [{id: '91'}], inventory: [{itemId: 501}], map: 'g8l_hub'};
  h.read(() => response(full)); await client.refresh({market: {q: 'saved'}});
  h.read(() => response({accountId: 8, charId: 7, mail: [{id: '31'}], attachments: [], mailSummary: [{count: 1, unread: 1}], items: {},
    market: [], inventory: [], revision: 99}));
  await client.refresh(undefined, {sections: ['mail', 'attachments', 'mailSummary']});
  assert.deepEqual(client.raw.market, [{id: '91'}], 'U2_MAIL_PRESERVE_MARKET');
  assert.deepEqual(client.raw.inventory, [{itemId: 501}]); assert.equal(client.raw.revision, 10);
  assert.equal(client.raw.map, 'g8l_hub'); assert.deepEqual(client.raw.mail, [{id: '31'}]);
  h.read(() => response(full)); await client.refresh();
  assert.deepEqual(JSON.parse(new URL(h.requests.at(-1).url, 'https://example.invalid').searchParams.get('filter')), {market: {q: 'saved'}});
});

test('U2 mailbox section selection rejects widening and empty inbox uses two SQL statements', async () => {
  const {createAuctionService} = await import('../ops/ro-stack/auction-service.mjs'); const queries = [];
  const service = createAuctionService({pool: {}, catalog: () => ({}), character: () => assert.fail('mail hints cannot read character'), sql: async query => {queries.push(query); return '';}});
  const account = {accountId: 8, characterId: 7};
  for (const sections of [[], 'mail', ['mail'], ['mail', 'mail', 'mailSummary'], ['mail', 'attachments', 'market'], ['mail', 'attachments', 'mailSummary', 'orders']]) {
    await assert.rejects(service.snapshot(account, {sections}), {message: 'AUCTION_SECTION_INVALID', status: 422});
  }
  assert.equal(queries.length, 0);
  await assert.rejects(service.snapshot({accountId: 8, characterId: 0}, {sections: ['mail', 'attachments', 'mailSummary']}), {status: 401});
  const value = await service.snapshot(account, {sections: ['mail', 'attachments', 'mailSummary']});
  assert.deepEqual(value.mail, []); assert.deepEqual(value.attachments, []);
  assert.equal(queries.length, 2, 'U2_EMPTY_MAIL_TWO_SQL');
  assert.deepEqual(Object.keys(value).sort(), ['accountId', 'attachments', 'charId', 'fetchedAt', 'items', 'mail', 'mailSummary']);
});

test('U2 hint read does not reconcile saved auction commands or trigger their full snapshot', async t => {
  const h = rig(t, {panel: true}); loadDashboardCore({files: ['command-tracking'], mode: 'process-global'}); await h.load(); h.open(true);
  h.clickMail(); await flush();
  sessionStorage.setItem('auction-command:8:7', JSON.stringify({commandId: 'saved', action: 'auction_buy'}));
  h.emit({cid: 7, mid: '1'}); t.mock.timers.tick(100); await flush();
  assert.equal(h.requests.length, 2, 'U2_HINT_NO_COMMAND_RECONCILE');
  assert.ok(h.requests.every(request => request.url.startsWith('/api/auction/snapshot?filter=')));
});

test('U2 mid hint lights badge, dispatches summary, and repeated hints never add counts or GET', async t => {
  const h = rig(t); await h.load(); const summaries = [];
  h.window.addEventListener('auction:mail-summary', e => summaries.push(e.detail));
  h.emit({cid: 7, mid: '18446744073709551615'});
  assert.equal(h.elements.get('#mainMailBadge').textContent, '●', 'U2_MID_BADGE');
  assert.deepEqual(summaries, [{count: 1, unread: 1}]);
  h.emit({cid: 7, mid: '18446744073709551615'}); h.emit({cid: 7, mid: '2'});
  assert.equal(h.elements.get('#game').dataset.auctionMailCount, '1');
  assert.equal(h.elements.get('#game').dataset.auctionMailUnread, '1');
  assert.equal(h.requests.length, 0);
});

test('U2 lost hint lights badge without GET and preserves larger known counts', async t => {
  const h = rig(t); await h.load();
  h.emit({cid: 7, lost: 2});
  assert.equal(h.elements.get('#mainMailBadge').textContent, '●', 'U2_LOST_BADGE');
  h.emit({summary: {count: 18, unread: 4}}); h.emit({mid: '7'});
  assert.equal(h.elements.get('#game').dataset.auctionMailCount, '18');
  assert.equal(h.elements.get('#game').dataset.auctionMailUnread, '4');
  assert.equal(h.requests.length, 0);
});

test('U2 ignores malformed hints and keeps exact summary precedence', async t => {
  const h = rig(t); await h.load(); const summaries = [];
  h.window.addEventListener('auction:mail-summary', e => summaries.push(e.detail));
  for (const mid of [undefined, null, '', 'x', '-1', '1.5', '1\n', '1'.repeat(21), {}, ['1'], 1]) h.emit({mid});
  for (const lost of [undefined, 0, -1, '1', {}, NaN]) h.emit({lost});
  assert.equal(h.elements.get('#mainMailBadge').textContent, ''); assert.deepEqual(summaries, []);
  h.emit({mid: '5', summary: {count: 0, unread: 0}});
  assert.deepEqual(summaries, [{count: 0, unread: 0}]);
  assert.equal(h.elements.get('#mainMailBadge').textContent, ''); assert.equal(h.requests.length, 0);
});

test('U2 open panel debounces hints into exactly one load; closed panel performs zero GET', async t => {
  const h = rig(t, {panel: true}); loadDashboardCore({files: ['command-tracking'], mode: 'process-global'}); await h.load();
  h.emit({cid: 7, mid: '1'}); t.mock.timers.tick(1000); await flush();
  assert.equal(h.requests.length, 0, 'U2_CLOSED_ZERO_GET');
  h.open(true);
  h.emit({cid: 7, mid: '1'}); await flush(); t.mock.timers.tick(60);
  h.emit({cid: 7, mid: '2'}); await flush(); t.mock.timers.tick(60);
  h.emit({cid: 7, lost: 3}); await flush();
  assert.equal(h.requests.length, 0, 'U2_DEBOUNCE_NO_EARLY_GET');
  t.mock.timers.tick(100); await flush();
  assert.equal(h.requests.length, 1, 'U2_OPEN_ONE_LOAD');
  assert.match(h.requests[0].url, /^\/api\/auction\/snapshot\?filter=/);
  t.mock.timers.tick(60_000); await flush(); assert.equal(h.requests.length, 1, 'hint never polls');
  h.open(false); h.emit({cid: 7, mid: '3'}); t.mock.timers.tick(1000); await flush();
  assert.equal(h.requests.length, 1, 'previously opened is not currently open');
});

for (const ended of ['closed', 'hidden', 'pagehide', 'writer']) test(`U2 queued hint cannot read after ${ended}`, async t => {
  const h = rig(t, {panel: true}); loadDashboardCore({files: ['command-tracking'], mode: 'process-global'}); await h.load(); h.open(true);
  h.emit({cid: 7, mid: '3'});
  if (ended === 'closed') h.open(false);
  if (ended === 'hidden') h.document.hidden = true;
  if (ended === 'pagehide') h.window.dispatchEvent(new Event('pagehide'));
  if (ended === 'writer') globalThis.stateWriter = {token: () => 'replacement', isCurrent: () => true};
  t.mock.timers.tick(1000); await flush();
  assert.equal(h.requests.length, 0, 'U2_STALE_HINT_ZERO_GET');
});

test('U2 open panel ignores other characters and malformed hints; snapshot/summary do not GET', async t => {
  const h = rig(t, {panel: true}); loadDashboardCore({files: ['command-tracking'], mode: 'process-global'}); await h.load(); h.open(true);
  h.emit({cid: 8, mid: '3'}); h.emit({cid: 7, mid: {}}); h.emit({cid: 7, mid: 'x'});
  h.emit({characterId: 7, snapshot: snapshot(), mid: '3'}); h.emit({cid: 7, summary: {count: 0, unread: 0}, mid: '3'});
  t.mock.timers.tick(1000); await flush(); assert.equal(h.requests.length, 0);
  h.emit({characterId: 7, mid: '3'}); t.mock.timers.tick(100); await flush();
  assert.equal(h.requests.length, 1, 'legacy characterId is still accepted');
});

test('U2 auction live consumes mid/lost hints through real service mail events without GET', async t => {
  const h = rig(t, {auction: true}); await h.load();
  assert.equal(h.streams.length, 1);
  const client = h.window.AUCTION_LIVE.client, before = h.requests.length;
  let updates = 0; h.window.addEventListener('auction:native-update', () => updates++);
  const emit = data => { const event = new Event('mail'); event.data = JSON.stringify({cid: 7, ...data}); h.streams[0].dispatchEvent(event); };
  emit({mid: '2'});
  assert.equal(client.raw.mailSummary[0].unread, 1, 'U2_AUCTION_MID'); assert.equal(updates, 1);
  emit({mid: '2'}); emit({lost: 2});
  assert.equal(client.raw.mailSummary[0].count, 1); assert.equal(client.raw.mailSummary[0].unread, 1);
  emit({snapshot: {...snapshot(), revision: 11, mailSummary: [{count: 5, unread: 2, unclaimed: 3}]}, mid: '3'});
  assert.equal(client.raw.revision, 11); assert.deepEqual(client.raw.mailSummary, [{count: 5, unread: 2, unclaimed: 3}]);
  emit({mid: '4'}); assert.equal(client.raw.mailSummary[0].count, 5); assert.equal(client.raw.mailSummary[0].unclaimed, 3);
  emit({summary: {count: 0, unread: 0}, mid: '4'});
  assert.equal(client.raw.mailSummary[0].count, 0); assert.equal(client.raw.mailSummary[0].unread, 0);
  emit({lost: 1}); assert.equal(client.raw.mailSummary[0].unread, 1, 'U2_AUCTION_LOST');
  const updated = updates;
  emit({mid: {}}); emit({mid: 'x'}); emit({cid: 8, mid: '3'}); assert.equal(updates, updated);
  assert.equal(h.requests.length, before, 'U2_AUCTION_ZERO_GET');
});
