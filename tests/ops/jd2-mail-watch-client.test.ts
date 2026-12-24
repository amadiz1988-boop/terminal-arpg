import {afterEach, expect, it, vi} from 'vitest';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import vm from 'node:vm';
import {createAuctionClient, auctionProjection} from '../../ops/ro-stack/dashboard/auction-client.mjs';
import {ReasonText} from '../../ops/ro-stack/dashboard/reason-text.generated.mjs';
import {createMailPanel} from '../../ops/ro-stack/dashboard/mail-panel.mjs';
import {ensureFreeMemory} from '../../scripts/lib/resource-wait.mjs';
import {loadDashboardCore} from '../../scripts/lib/load-dashboard-core.mjs';

const root = new URL('../../', import.meta.url);
function bus() {
  const context = vm.createContext({setTimeout, clearTimeout, ReasonText, console});
  loadDashboardCore({files: ['state-delta'], autoRequires: false, context: context});
  const commands = context.StateDelta.createCommandBus();
  vi.stubGlobal('StateDelta', {commands});
  return commands;
}
type Update = {state: string; commandId?: string; cells?: string[]; reason?: string; receipt?: unknown};
type Client = ReturnType<typeof createAuctionClient>;
type Options = Omit<NonNullable<Parameters<typeof createAuctionClient>[0]>, 'update'> & {update?: (value: Update) => void};
function createClient({update, ...options}: Options) {
  const client = createAuctionClient(options);
  if (update) client.setUpdate(update);
  return client;
}
function storage(): Storage {
  const values = new Map<string, string>();
  return {get length() {return values.size;}, clear: () => values.clear(), key: index => [...values.keys()][index] ?? null,
    getItem: key => values.get(key) ?? null, setItem: (key, value) => {values.set(key, value);}, removeItem: key => {values.delete(key);}};
}
const gate = () => { let resolve!: () => void; const promise = new Promise<void>(r => {resolve = r;}); return {promise, resolve}; };
function fixture() {
  return {accountId: 1, charId: 7, consistent: true, map: 'g8l_hub', revision: 1, items: {},
    mail: [{id: '11', read: false, starred: false, title: 'test'}], mailSummary: [{count: 1, unread: 1, unclaimed: 0}], attachments: [],
    watches: [], watchListings: [], watchOrders: [], market: [], orders: [], myListings: [], myOrders: [], inventory: []};
}
const cases = [
  ['mail/meta', {id: 11, action: 'read', value: true}, 'web_mail_read', {mailId: 11, isRead: true, unread: 0}],
  ['mail/meta', {id: 11, action: 'star', value: true}, 'web_mail_star', {mailId: 11, isStarred: true, unread: 1}],
  ['mail/meta', {id: 11, action: 'delete'}, 'web_mail_delete', {mailId: 11, deleted: true, unread: 0, count: 0}],
  ['watch', {kind: 'market', id: 21, enabled: true}, 'web_watch_add', {kind: 'market', id: 21, enabled: true, count: 1}],
  ['watch', {kind: 'orders', id: 22, enabled: false}, 'web_watch_remove', {kind: 'orders', id: 22, enabled: false, count: 0}],
] as const;
const clients: Client[] = [];
afterEach(() => {
  clients.splice(0).forEach(client => client.detach());
  (globalThis as typeof globalThis & {CommandTracking: {cancelAll(): void}}).CommandTracking.cancelAll();
  vi.unstubAllGlobals();
});

it.each(cases)('%s %j follows a pushed receipt, never a snapshot read', async (kind, fields, action, receipt) => {
  const commands = bus(), posted = gate(), response = gate(), updates: Update[] = [];
  const calls: Array<{url: string; method: string; body: Record<string, unknown>}> = [];
  const client = createClient({uuid: () => '11111111-1111-4111-8111-111111111111', storage: storage(),
    update: value => {updates.push(value);}, fetcher: async (url: string, options?: RequestInit) => {
      if (typeof options?.body !== 'string') throw Error('expected JSON command body');
      calls.push({url, method: options.method ?? 'GET', body: JSON.parse(options.body) as Record<string, unknown>});
      posted.resolve(); await response.promise;
      return new Response(JSON.stringify({command: {commandId: '11111111-1111-4111-8111-111111111111', charId: 7, action, status: 'QUEUED'}}), {status: 202});
    }});
  clients.push(client); client.acceptPush(fixture());
  const done = vi.fn(); const writing = client.write(kind, fields).then(value => {done(); return value;});
  await posted.promise;
  expect(calls[0].body).toEqual({...fields, commandId: '11111111-1111-4111-8111-111111111111'});
  response.resolve();
  // The terminal may cross the still-decoding HTTP 202; the bus must already observe its ID.
  commands.deliver({command: {commandId: calls[0].body.commandId, charId: 7, action, seq: 1, status: 'CONFIRMED', receipt}});
  expect((await writing)?.state).toBe('CONFIRMED');
  expect(done).toHaveBeenCalledTimes(1);
  expect(calls).toHaveLength(1);
  expect(calls[0].method).toBe('POST');
  if (action === 'web_mail_read') expect(client.raw.mail[0].read).toBe(true);
  if (action === 'web_mail_star') expect(client.raw.mail[0].starred).toBe(true);
  if (action === 'web_mail_delete') expect(client.raw.mail).toEqual([]);
  if (action === 'web_watch_add') expect(client.raw.watches).toContainEqual({kind: 'market', id: '21'});
  if ('unread' in receipt) expect(client.raw.mailSummary[0].unread).toBe(receipt.unread);
  expect(updates.some(value => value.cells?.includes(action.startsWith('web_mail_') ? 'mailMeta' : 'watchMeta'))).toBe(true);
});

class Element {
  children: Element[] = []; className = ''; textContent = ''; dataset = {}; type = '';
  append(...nodes: Element[]) { this.children.push(...nodes); }
  replaceChildren(...nodes: Element[]) { this.children = nodes; }
  querySelector(selector: string): Element | null {
    return this.children.find(node => node.className.split(' ').includes(selector.slice(1))) ??
      this.children.map(node => node.querySelector(selector)).find(Boolean) ?? null;
  }
}
it('production mailbox consumes another viewer\'s command through the same bus without reading', async () => {
  const commands = bus(), host = new Element(), calls: string[] = [];
  vi.stubGlobal('document', {createElement: () => new Element()});
  const client = createClient({storage: storage(), fetcher: async (url: string) => {
    calls.push(url); return new Response(JSON.stringify(fixture()), {status: 200});
  }});
  clients.push(client);
  const panel = createMailPanel({host, client}); await panel.load();
  expect(panel.model.unread).toBe(1);
  commands.deliver({command: {commandId: 'other-tab', charId: 7, seq: 3, action: 'web_mail_read', status: 'CONFIRMED', receipt: {mailId: 11, isRead: true, unread: 0}}});
  expect(panel.model.mails).toEqual([expect.objectContaining({read: true})]);
  expect(host.querySelector('.mail-count')?.textContent).toBe('1 封信');
  expect(calls).toHaveLength(1);
  panel.detach();
});

// Opening a letter marks it read by itself, so nothing is shown while that travels; what the player pressed (star) still says 處理中.
it.each([['web_mail_read', ''], ['web_mail_star', '處理中']])('%s shows "%s" while pending and nothing after its terminal receipt', async (action, pending) => {
  const commands = bus(), host = new Element(), posted = gate(), ack = gate(), id = '66666666-6666-4666-8666-666666666666';
  vi.stubGlobal('document', {createElement: () => new Element()});
  const client = createClient({uuid: () => id, storage: storage(), fetcher: async (_url: string, options?: RequestInit) => {
    if (options?.method !== 'POST') return new Response(JSON.stringify(fixture()));
    posted.resolve(); await ack.promise;
    return new Response(JSON.stringify({command: {commandId: id, charId: 7, action, status: 'QUEUED'}}), {status: 202});
  }}); clients.push(client);
  const snapshot = fixture(); if (action === 'web_mail_star') snapshot.mail[0].read = true;
  client.acceptPush(snapshot);
  const panel = createMailPanel({host, client}); panel.push(snapshot);
  const row = host.querySelector('.mail-row') as Element & {onclick(): void}; row.onclick();
  if (action === 'web_mail_star') (host.querySelector('.mail-actions')!.children[0] as Element & {onclick(): void}).onclick();
  await posted.promise;
  expect(host.querySelector('.mail-status')?.textContent).toBe(pending);
  commands.deliver({command: {commandId: id, charId: 7, action, status: 'CONFIRMED', seq: 1, receipt: action === 'web_mail_star' ? {mailId: 11, isStarred: true, unread: 1} : {mailId: 11, isRead: true, unread: 0}}}); ack.resolve();
  expect(host.querySelector('.mail-status')?.textContent).toBe('');
  panel.detach();
});
function listeningClient(update = vi.fn<(value: Update) => void>(), snapshot: Parameters<Client['acceptPush']>[0] = fixture()) {
  const commands = bus(), fetcher = vi.fn(async () => {throw Error('unexpected read');});
  const client = createClient({storage: storage(), fetcher, update});
  clients.push(client); client.acceptPush(snapshot);
  const deliver = (commandId: string, seq: number, receipt: unknown, extra = {}) => commands.deliver({command: {
    commandId, charId: 7, action: 'web_mail_read', seq, status: 'CONFIRMED', receipt, ...extra}});
  return {client, commands, fetcher, update, deliver};
}
it('duplicate and older receipts cannot overwrite newer values or unread totals', () => {
  const {client, deliver, update, fetcher} = listeningClient();
  const read = {mailId: 11, isRead: true, unread: 0};
  deliver('new', 3, read); deliver('new', 3, read);
  deliver('old', 2, {mailId: 11, isRead: false, unread: 1});
  expect(client.raw.mail[0].read).toBe(true);
  expect(client.raw.mailSummary[0].unread).toBe(0);
  expect(update).toHaveBeenCalledTimes(1); // Both duplicate and older values are silent.
  expect(fetcher).not.toHaveBeenCalled();
});
it('F6 late receipts for a different watch target cannot regress the kind count', () => {
  const {client,deliver,fetcher}=listeningClient();
  deliver('new-watch',3,{kind:'market',id:21,enabled:true,count:3},{action:'web_watch_add'});
  deliver('older-other-watch',2,{kind:'market',id:22,enabled:true,count:2},{action:'web_watch_add'});
  expect(client.raw.watchCounts.market).toBe(3);
  expect(client.raw.watches).toHaveLength(2); // Per-target freshness differs from summary freshness.
  expect(fetcher).not.toHaveBeenCalled();
});
it('F6 changing identity on reentry resets history before lower-seq receipts arrive', async () => {
  const commands=bus(),fetcher=vi.fn(async()=>new Response(JSON.stringify({...fixture(),charId:8})));
  const client=createClient({storage:storage(),fetcher});clients.push(client);client.acceptPush(fixture());
  const deliver=(commandId:string,charId:number,seq:number)=>commands.deliver({command:{commandId,charId,seq,action:'web_mail_read',status:'CONFIRMED',receipt:{mailId:11,isRead:true,unread:0}}});
  deliver('old-identity',7,100);
  client.detach();await client.refresh(); // One actual reentry read, not acceptPush (which fences identity changes).
  expect(client.raw.charId).toBe(8);expect(client.raw.mail[0].read).toBe(false);
  deliver('new-identity',8,1);
  expect(client.raw.mail[0].read).toBe(true);
  expect(client.raw.mailSummary[0].unread).toBe(0);
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it('other character, rejected, queued and invalid receipts never mutate the model', () => {
  const {client, deliver, fetcher} = listeningClient();
  deliver('foreign', 9, {mailId: 11, isRead: true, unread: 0}, {charId: 8});
  deliver('foreign-account', 9, {mailId: 11, isRead: true, unread: 0}, {accountId: 2});
  deliver('reject', 9, {mailId: 11, isRead: true, unread: 0}, {status: 'REJECTED', reasonCode: 'MAIL_PROTECTED_OR_MISSING'});
  deliver('queued', 9, {mailId: 11, isRead: true, unread: 0}, {status: 'QUEUED'});
  deliver('bad', 9, {mailId: 11, isRead: 'yes', unread: 0});
  expect(client.raw.mail[0].read).toBe(false);
  expect(client.raw.mailSummary[0].unread).toBe(1);
  expect(fetcher).not.toHaveBeenCalled();
});
it('detach and writer replacement fence late metadata and release the subscriber', () => {
  const owner = {token: () => 1, isCurrent: () => true}; vi.stubGlobal('stateWriter', owner);
  const {client, deliver, update} = listeningClient();
  vi.stubGlobal('stateWriter', {...owner});
  deliver('old-owner', 1, {mailId: 11, isRead: true, unread: 0});
  client.detach();
  deliver('detached', 2, {mailId: 11, isRead: true, unread: 0});
  expect(client.raw.mail[0].read).toBe(false); expect(update).not.toHaveBeenCalled();
});
it('a receipt-enriched terminal updates once through the original bus, without GET', () => {
  const {client, deliver, fetcher, update} = listeningClient();
  deliver('truncated', 1, undefined);
  expect(client.raw.mail[0].read).toBe(false);
  deliver('truncated', 1, {mailId: 11, isRead: true, unread: 0});
  expect(client.raw.mail[0].read).toBe(true);
  expect(update).toHaveBeenCalledTimes(1); expect(fetcher).not.toHaveBeenCalled();
});
it.each(['market', 'orders'] as const)('adding a %s watch keeps its already-loaded row in the watch projection', kind => {
  const row = {id: '21', version: '1', itemId: 501, state: 'ACTIVE', amount: 1, unitPrice: 10,
    quantityTotal: 1, quantityFilled: 0, quantityReserved: 0, expiresAt: Date.now() / 1000 + 100, itemJson: '{}'};
  const {client, deliver, fetcher} = listeningClient(undefined, {...fixture(), [kind]: [row]});
  deliver('watch-known', 1, {kind, id: 21, enabled: true, count: 1}, {action: 'web_watch_add'});
  const projected = auctionProjection(client.raw);
  expect(projected.watchCounts[kind]).toBe(1);
  expect(kind === 'market' ? projected.watchSnap[21] : projected.owatchSnap[21]).toEqual(expect.objectContaining({id: 21, state: 'ACTIVE'}));
  expect(fetcher).not.toHaveBeenCalled();
});
it('opening recovery applies the saved metadata receipt through the same bus', async () => {
  bus(); const saved = storage(), id = '33333333-3333-4333-8333-333333333333';
  saved.setItem('auction-command:1:7', JSON.stringify({commandId: id, action: 'web_mail_read'}));
  const fetcher = vi.fn(async () => new Response(JSON.stringify({command: {commandId: id, charId: 7,
    action: 'web_mail_read', status: 'CONFIRMED', seq: 1, receipt: {mailId: 11, isRead: true, unread: 0}}})));
  const client = createClient({storage: saved, fetcher}); clients.push(client); client.acceptPush(fixture());
  expect((await client.reconcile())?.state).toBe('CONFIRMED');
  expect(client.raw.mail[0].read).toBe(true); expect(client.raw.mailSummary[0].unread).toBe(0);
  expect(client.pending).toBeNull(); expect(fetcher).toHaveBeenCalledTimes(1);
});
it('C8 delete recovery does not decrement a snapshot that already excludes the deleted letter', async () => {
  bus(); const saved = storage(), id = '77777777-7777-4777-8777-777777777777';
  saved.setItem('auction-command:1:7', JSON.stringify({commandId: id, action: 'web_mail_delete'}));
  const snapshot = fixture(); snapshot.mail = [{...snapshot.mail[0], id: '12'}];
  const fetcher = vi.fn(async () => new Response(JSON.stringify({command: {commandId: id, charId: 7,
    action: 'web_mail_delete', status: 'CONFIRMED', seq: 1, receipt: {mailId: 11, deleted: true, unread: 1, count: 1}}})));
  const client = createClient({storage: saved, fetcher}); clients.push(client); client.acceptPush(snapshot);
  expect((await client.reconcile())?.state).toBe('CONFIRMED');
  expect(auctionProjection(client.raw).mailTotal).toBe(1);
  expect(client.raw.mail.map((mail: {id: string}) => mail.id)).toEqual(['12']);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

type Live = {client: Client; message(code: string): string; applyMetadata?: (value: Update) => void};
async function openBootstrap(showPage: (live: Live) => void = () => {}) {
  vi.resetModules(); bus(); vi.stubGlobal('stateWriter', undefined);
  const saved = storage(), id = '88888888-8888-4888-8888-888888888888';
  saved.setItem('auction-command:1:7', JSON.stringify({commandId: id, action: 'web_mail_read'}));
  const host = new EventTarget();
  vi.stubGlobal('window', host); vi.stubGlobal('sessionStorage', saved); vi.stubGlobal('localStorage', storage());
  vi.stubGlobal('location', {assign: vi.fn()});
  vi.stubGlobal('document', {hidden: false,
    createElement: () => new Element(), querySelector: () => new Element(), addEventListener: vi.fn(), removeEventListener: vi.fn()});
  const fetcher = vi.fn(async (url: string) => {
    if (url.startsWith('/api/auction/snapshot?')) return new Response(JSON.stringify(fixture()));
    if (url.startsWith('/api/state-stream?')) return new Response(new ReadableStream());
    if (url.includes('/commands/')) return new Response(JSON.stringify({command: {commandId: url.split('/').at(-1), charId: 7,
      action: 'web_mail_read', status: 'CONFIRMED', seq: url.endsWith(id) ? 1 : 2, receipt: {mailId: 11, isRead: true, unread: 0}}}));
    throw Error('unexpected request ' + url);
  });
  vi.stubGlobal('fetch', fetcher);
  const {auctionLife} = await import('../../ops/ro-stack/dashboard/poc/auction-v1/live-bootstrap.mjs');
  const {connectServicePush} = await import('../../ops/ro-stack/dashboard/service-push.mjs');
  let reenter!: () => void;
  const life = auctionLife({document, window: host, 
    connectServicePush: (options: {onReenter: () => void}) => { reenter = options.onReenter; return connectServicePush(options); },
    showPage: (live: Live) => { clients.push(live.client); showPage(live); }});
  await life.opened;
  return {live: life.live as Live, life, host, saved, id, fetcher, reenter: () => reenter()};
}

it('bootstrap C8 opening and resumed entry display each metadata receipt once', async () => {
  const paint = vi.fn(); let checking!: ReturnType<Client['reconcile']>;
  const {live, life, host, saved, id, fetcher, reenter} = await openBootstrap(shown => {
    shown.applyMetadata = paint; const original = shown.client.reconcile;
    shown.client.reconcile = () => (checking = original());
  });
  try {
    await checking;
    expect(paint).toHaveBeenCalledTimes(1);
    expect(live.client.raw.mail[0].read).toBe(true);
    (globalThis as unknown as {CommandTracking: {cancelAll(): void}}).CommandTracking.cancelAll(); // another device takes the character
    saved.setItem('auction-command:1:7', JSON.stringify({commandId: id + '-resume', action: 'web_mail_read'}));
    const projected = gate();
    host.addEventListener('auction:native-update', () => projected.resolve(), {once: true});
    reenter(); await projected.promise; await checking;
    expect(paint).toHaveBeenCalledTimes(2); // One receipt on each entry, not two callbacks per receipt.
    expect(live.client.raw.mail[0].read).toBe(true);
    expect(fetcher.mock.calls.filter(([url]) => url.includes('/commands/'))).toHaveLength(2);
  } finally {life.dispose();}
});

it('bootstrap uses the shared reason source for expiry, missing watch targets and unknown codes', async () => {
  const {live, life} = await openBootstrap();
  try {
    for (const code of ['WEB_COMMAND_EXPIRED', 'WATCH_TARGET_NOT_FOUND', 'UNKNOWN_AUCTION_CODE']) {
      expect(live.message(code)).toBe(ReasonText.text(code));
      expect(live.message(code)).not.toContain(code);
    }
  } finally {life.dispose();}
});

it('transport uncertainty stays in its metadata cell and a late receipt settles without reading', async () => {
  const commands = bus(), id = '44444444-4444-4444-8444-444444444444', update = vi.fn<(value: Update) => void>();
  const fetcher = vi.fn(async () => new Response(JSON.stringify({error: 'UNAVAILABLE'}), {status: 503}));
  const client = createClient({uuid: () => id, storage: storage(), fetcher, update}); clients.push(client); client.acceptPush(fixture());
  expect(await client.write('mail/meta', {id: 11, action: 'read', value: true})).toEqual(expect.objectContaining({state: 'UNCERTAIN', cells: ['mailMeta']}));
  commands.deliver({command: {commandId: id, charId: 7, action: 'web_mail_read', status: 'CONFIRMED', seq: 1, receipt: {mailId: 11, isRead: true, unread: 0}}});
  expect(client.raw.mail[0].read).toBe(true); expect(fetcher).toHaveBeenCalledTimes(1);
});
it('the PoC metadata callback paints only the affected mail/watch surface, preserving the trading sheet', () => {
  const source = readFileSync(new URL('ops/ro-stack/dashboard/poc/auction-v1/app.js', root), 'utf8');
  const effects: string[] = [], nodes = new Map([['#panel', {id: 'panel', hidden: false}], ['#homeMail', {id: 'homeMail', hidden: true}]]);
  const live: {isCurrent(): boolean; message(reason: string): string; applyMetadata?: (value: Update & {receipt: {kind?: string}}) => void} = {isCurrent: () => true, message: reason => reason};
  const state = {tab: 'market'};
  vm.runInNewContext(source.slice(source.indexOf('if (LIVE) LIVE.applyMetadata ='), source.indexOf('async function liveWork(')), {
    LIVE: live, S: state, $: (selector: string) => nodes.get(selector), liveApply: () => effects.push('apply'),
    mailBadge: () => effects.push('badge'), renderMail: () => effects.push('mail'), renderMarket: () => effects.push('market'),
    renderOrders: () => effects.push('orders'), render: () => effects.push('whole-page'), closeSheet: () => effects.push('sheet'), toast: () => effects.push('feedback')});
  live.applyMetadata!({state: 'CONFIRMED', cells: ['watchMeta'], receipt: {kind: 'market'}});
  expect(effects).toEqual(['apply', 'market']); effects.length = 0;
  state.tab = 'mail'; live.applyMetadata!({state: 'CONFIRMED', cells: ['mailMeta'], receipt: {}});
  expect(effects).toEqual(['apply', 'badge', 'mail']); effects.length = 0;
  live.applyMetadata!({state: 'REJECTED', cells: ['mailMeta'], reason: 'refused', receipt: {}});
  expect(effects).toEqual(['feedback']);
});
it('the PoC outer metadata write keeps the trade sheet and page intact', async () => {
  const source = readFileSync(new URL('ops/ro-stack/dashboard/poc/auction-v1/app.js', root), 'utf8'), effects: string[] = [];
  const context = vm.createContext({LIVE: {isCurrent: () => true, scope: () => {const scope = new AbortController(); return {signal: scope.signal, abort: () => scope.abort()};}},
    S: {tab: 'market'}, liveView: 0, document: {}, liveApply: () => effects.push('apply'), render: () => effects.push('page'), closeSheet: () => effects.push('sheet')});
  vm.runInContext(source.slice(source.indexOf('async function liveWork('), source.indexOf('const liveInventory')), context);
  const liveWork = context.liveWork as (button: null, work: () => Promise<Update>) => Promise<void>;
  await liveWork(null, async () => ({state: 'CONFIRMED', cells: ['watchMeta']}));
  expect(effects).toEqual([]);
});
it.each(['CONFIRMED', 'REJECTED'])('PoC batch unwatch keeps the metadata result and stops on %s as appropriate', async state => {
  const source = readFileSync(new URL('ops/ro-stack/dashboard/poc/auction-v1/app.js', root), 'utf8');
  const write = vi.fn(async () => ({state, cells: ['watchMeta']}));
  const context = vm.createContext({LIVE: {client: {write}}, liveWork: (_button: null, work: () => Promise<Update>) => work()});
  vm.runInContext(source.slice(source.indexOf('function liveClearWatches('), source.indexOf('const label =')), context);
  const clear = context.liveClearWatches as (kind: string, ids: number[]) => Promise<Update>;
  expect(await clear('market', [21, 22])).toEqual({state, cells: ['watchMeta']});
  expect(write).toHaveBeenCalledTimes(state === 'CONFIRMED' ? 2 : 1);
});
it('in-memory client mutations fail behavioral assertions, never syntax/anchor/timeouts', () => {
  const clientUrl = new URL('ops/ro-stack/dashboard/auction-client.mjs', root).href;
  const mutations = [
    ['wrong-command-id', 'return submit(action, {...body, commandId: uuid()}, path);', "return submit(action, {...body, commandId: '55555555-5555-4555-8555-555555555555'}, path);"],
    ['receipt-not-applied', 'if (!receipt || applied.has(command.commandId)) return;', 'if (true) return;'],
    ['receipt-triggers-read', 'latestRead += 1; // A response begun before this result must not overwrite its values.', 'void refresh(); latestRead += 1; // mutation: reread after a receipt'],
    ['writer-fence-removed', "if (life !== generation || !owner() || command.status !== 'CONFIRMED' ||", "if (life !== generation || command.status !== 'CONFIRMED' ||"],
    ['watch-count-seq-removed', 'if (newer(`watch:${receipt.kind}:count`))', 'if (true)'],
    ['identity-history-not-cleared', 'versions.clear(); applied.clear();', ''],
  ];
  const program = (from = '', to = '') => `
    import assert from 'node:assert/strict';
    import {readFileSync} from 'node:fs';
    import {registerHooks} from 'node:module';
    import vm from 'node:vm';
    const target = ${JSON.stringify(clientUrl)}, from = ${JSON.stringify(from)}, to = ${JSON.stringify(to)};
    if (from) registerHooks({load(url, context, next) {
      const loaded = next(url, context); if (url !== target) return loaded;
      const source = String(loaded.source);
      if (source.split(from).length !== 2) throw Error('MUTATION_ANCHOR');
      return {...loaded, source: source.replace(from, () => to)};
    }});
    const {createAuctionClient} = await import(target);
    const context = vm.createContext({setTimeout, clearTimeout, console});
    vm.runInContext(readFileSync(new URL('./state-delta.js', target), 'utf8'), context);
    globalThis.StateDelta = context.StateDelta;
    const snapshot = () => structuredClone(${JSON.stringify(fixture())});
    const id = '11111111-1111-4111-8111-111111111111', values = new Map(), calls = [];
    const storage = {getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key)};
    let posted; const ready = new Promise(resolve => {posted = resolve;});
    const client = createAuctionClient({uuid: () => id, storage, fetcher: async (_url, options) => {
      calls.push(options?.method ?? 'GET');
      if (!options?.body) return new Response(JSON.stringify(snapshot()));
      const body = JSON.parse(options.body); posted(body);
      return new Response(JSON.stringify({command: {commandId: body.commandId, charId: 7, action: 'web_mail_read', status: 'QUEUED'}}), {status: 202});
    }});
    try {
      client.acceptPush(snapshot());
      const writing = client.write('mail/meta', {id: 11, action: 'read', value: true});
      const body = await ready; assert.equal(body.commandId, id, 'JD2_COMMAND_ID');
      StateDelta.commands.deliver({command: {commandId: id, charId: 7, action: 'web_mail_read', status: 'CONFIRMED', seq: 1, receipt: {mailId: 11, isRead: true, unread: 0}}});
      assert.equal((await writing).state, 'CONFIRMED', 'JD2_TERMINAL');
      assert.deepEqual(calls, ['POST'], 'JD2_NO_READ'); assert.equal(client.raw.mail[0].read, true, 'JD2_RECEIPT');
      client.detach(); globalThis.stateWriter = {token: () => 1, isCurrent: () => true};
      const other = createAuctionClient({storage}); other.acceptPush(snapshot());
      globalThis.stateWriter = {token: () => 1, isCurrent: () => true};
      StateDelta.commands.deliver({command: {commandId: 'late-writer', charId: 7, action: 'web_mail_read', status: 'CONFIRMED', seq: 2, receipt: {mailId: 11, isRead: true, unread: 0}}});
      assert.equal(other.raw.mail[0].read, false, 'JD2_OWNER'); other.detach();
      globalThis.stateWriter=undefined;
      const fresh=createAuctionClient({storage,fetcher:async()=>new Response(JSON.stringify({...snapshot(),charId:8}))});fresh.acceptPush(snapshot());
      const deliver=(commandId,seq,action,receipt,charId=7)=>StateDelta.commands.deliver({command:{commandId,charId,seq,action,receipt,status:'CONFIRMED'}});
      deliver('watch-new',3,'web_watch_add',{kind:'market',id:21,enabled:true,count:3});
      deliver('watch-old-other',2,'web_watch_add',{kind:'market',id:22,enabled:true,count:2});
      assert.equal(fresh.raw.watchCounts.market,3,'JD2_WATCH_COUNT_SEQUENCE');
      deliver('identity-before',100,'web_mail_read',{mailId:11,isRead:true,unread:0});
      fresh.detach();await fresh.refresh();
      assert.equal(fresh.raw.charId,8,'JD2_REENTRY_IDENTITY');
      deliver('identity-after',1,'web_mail_read',{mailId:11,isRead:true,unread:0},8);
      assert.equal(fresh.raw.mail[0].read,true,'JD2_IDENTITY_HISTORY');fresh.detach();
    } catch (error) {
      if (error.code === 'ERR_ASSERTION') {console.error('JD2_BEHAVIOR_ASSERTION', error.message); process.exitCode = 1;}
      else throw error;
    } finally {client.detach(); CommandTracking.cancelAll();}
  `;
  for (const [name, from, to] of [['baseline', '', ''], ...mutations]) {
    ensureFreeMemory(6.4 * 2 ** 30);
    const child = spawnSync(process.execPath, ['--max-old-space-size=512', '--input-type=module', '-e', program(from, to)], {encoding: 'utf8', timeout: 10_000, windowsHide: true});
    expect(child.error, name).toBeUndefined();
    if (name === 'baseline') expect(child.status, child.stderr).toBe(0);
    else {expect(child.status, name).toBe(1); expect(child.stderr, name).toContain('JD2_BEHAVIOR_ASSERTION');}
    expect(child.stderr, name).not.toMatch(/MUTATION_ANCHOR|SyntaxError|ReferenceError|TypeError/);
  }
});
it('a queued response is not success; a rejected delete keeps the letter and displays its reason', async () => {
  const commands = bus(), posted = gate(), accepted = gate(), id = '22222222-2222-4222-8222-222222222222';
  const update = vi.fn<(value: Update) => void>();
  const client = createClient({uuid: () => id, update, storage: storage(),
    fetcher: async () => {posted.resolve(); await accepted.promise; return new Response(JSON.stringify({command: {commandId: id, charId: 7, action: 'web_mail_delete', status: 'QUEUED'}}), {status: 202});}});
  clients.push(client); client.acceptPush(fixture());
  const writing = client.write('mail/meta', {id: 11, action: 'delete'}), done = vi.fn(); void writing.then(done);
  await posted.promise; accepted.resolve();
  expect(done).not.toHaveBeenCalled(); expect(client.raw.mail).toHaveLength(1);
  commands.deliver({command: {commandId: id, charId: 7, action: 'web_mail_delete', status: 'REJECTED', reasonCode: 'MAIL_PROTECTED_OR_MISSING'}});
  expect((await writing)?.state).toBe('REJECTED');
  expect(client.raw.mail).toHaveLength(1); expect(client.pending).toBeNull();
  expect(update).toHaveBeenLastCalledWith(expect.objectContaining({state: 'REJECTED', reason: 'MAIL_PROTECTED_OR_MISSING'}));
});
