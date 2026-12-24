// G8L-211 fix7: execute the actual standalone bootstrap and its real client/push imports offline.
import assert from 'node:assert/strict';
import test from 'node:test';

const flush = async () => { for (let i = 0; i < 8; i++) await new Promise(setImmediate); };
const response = data => ({ok: true, status: 200, json: async () => data});
const snapshot = {accountId: 8, charId: 7, consistent: true, revision: 10, map: 'g8l_hub', mail: [], attachments: [], items: {},
  market: [], myListings: [], orders: [], myOrders: [], inventory: [], watches: [], watchListings: [], watchOrders: []};
function storage() { const m = new Map(); return {getItem: k => m.get(k) ?? null, setItem: (k,v) => m.set(k,v), removeItem: k => m.delete(k)}; }
class Element extends EventTarget {
  constructor(tag = 'div') { super(); this.tagName = tag.toUpperCase(); this.children = []; this.disabled = false; this.hidden = false; this.textContent = ''; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
}
function rig(t, stage) {
  t.mock.timers.enable({apis: ['setTimeout']});
  const elements = new Map(['.preview-note', '#panel', '#sheetBody', '#sheetTitle', '#sheet'].map(k => [k, new Element()]));
  const document = new EventTarget(); document.body = new Element('body'); document.hidden = false;
  document.querySelector = selector => { assert.ok(elements.has(selector), `unexpected selector ${selector}`); return elements.get(selector); };
  document.createElement = tag => new Element(tag);
  const window = new EventTarget(), requests = [], streams = [], navigations = [], late = [];
  let healthy = false;
  const replacements = {document, window, sessionStorage: storage(), localStorage: storage(),
    location: {assign: url => navigations.push(url), reload: () => { throw new Error('full page reload forbidden'); }},
    EventSource: class { constructor(url) { this.url = url; streams.push(this); } addEventListener() {} close() {} },
    fetch: async (url, options = {}) => {
      requests.push({url, options});
      if (url === '/api/preferences') return response({preferences: {}});
      if (url.startsWith('/api/state-stream?')) return new Response(new ReadableStream(), {status: 200});
      assert.match(url, /^\/api\/auction\/snapshot\?filter=/);
      if (healthy) return response(snapshot);
      const never = new Promise(resolve => late.push(resolve));
      return stage === 'fetch' ? never : {ok: true, json: () => never};
    }};
  const descriptors = new Map(Object.keys(replacements).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(replacements)) Object.defineProperty(globalThis, key, {value, writable: true, configurable: true});
  t.after(async () => {
    h.life?.dispose(); globalThis.CommandTracking?.cancelAll(); delete globalThis.stateWriter;
    await flush(); // Drain canceled read handlers before restoring the fixture globals.
    for (const [key, descriptor] of descriptors) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; }
  });
  const buttons = () => elements.get('#panel').children.filter(e => e.tagName === 'BUTTON');
  const h = {pages: [], elements, document, window, requests, streams, navigations, late, buttons, recover: () => { healthy = true; },
    async load() {
      const {connectServicePush} = await import('../ops/ro-stack/dashboard/service-push.mjs');
      const {auctionLife} = await import(new URL(`../ops/ro-stack/dashboard/poc/auction-v1/live-bootstrap.mjs?case=${stage}-${crypto.randomUUID()}`, import.meta.url));
      h.life = auctionLife({document, window, connectServicePush, showPage: live => h.pages.push(live)}); await h.life.opened;
    }};
  return h;
}
for (const stage of ['fetch', 'body']) test(`auction bootstrap ${stage}: opening timeout offers single-flight manual read, repeated timeout never retries, success boots once`, async t => {
  let opened = false;
  const h = rig(t, stage), opening = h.load().then(value => { opened = true; return value; }); await flush();
  assert.equal(h.requests.length, 1); t.mock.timers.tick(12_000); await flush();
  assert.equal(opened, true, 'opening GET must settle at its deadline'); await opening;
  assert.match(h.elements.get('.preview-note').textContent, /讀取.*逾時/);
  assert.doesNotMatch(h.elements.get('.preview-note').textContent, /READ_TIMEOUT/);
  assert.equal(h.buttons().length, 1, 'opening timeout must offer one manual read button');
  const first = h.buttons()[0]; assert.match(first.textContent, /重新讀取|重新整理/); assert.equal(first.disabled, false);
  assert.equal(typeof first.onclick, 'function');
  t.mock.timers.tick(60_000); await flush(); assert.equal(h.requests.length, 1); assert.equal(h.streams.length, 0);
  const retry = first.onclick(); first.onclick(); first.onclick(); await flush();
  assert.equal(first.disabled, true, 'manual read is visibly busy');
  assert.equal(h.requests.length, 2, 'rapid clicks must share one manual read');
  t.mock.timers.tick(12_000); await retry; await flush();
  assert.equal(h.buttons().length, 1); assert.equal(h.buttons()[0].disabled, false, 'timeout releases the manual button');
  t.mock.timers.tick(60_000); await flush(); assert.equal(h.requests.length, 2); assert.equal(h.streams.length, 0);
  h.recover(); const second = h.buttons()[0];
  const recovered = second.onclick(); second.onclick(); second.onclick(); await recovered; await flush();
  assert.equal(h.requests.filter(c => c.url.includes('/snapshot?')).length, 3);
  assert.equal(h.requests.filter(c => c.url === '/api/preferences').length, 0, 'the volume is the game page\'s own, already loaded');
  assert.equal(h.requests.filter(c => c.url.startsWith('/api/state-stream?')).length, 1, 'successful manual entry opens SSE once, not a retry/reopen cycle');
  assert.equal(h.pages.length, 1, 'the four pages are put up once');
  assert.equal(h.life.live.client.raw.revision, 10);
  for (const resolve of h.late) resolve(stage === 'fetch' ? response({...snapshot, revision: 99}) : {...snapshot, revision: 99});
  await flush(); assert.equal(h.life.live.client.raw.revision, 10);
  assert.deepEqual(h.navigations, []); assert.ok(h.requests.every(c => c.options.method !== 'POST'));
});

for (const stage of ['fetch', 'body']) test(`auction bootstrap ${stage}: close cancels manual opening without late error UI, SSE, script or navigation replay`, async t => {
  let opened = false, retrySettled = false;
  const h = rig(t, stage), opening = h.load().then(value => { opened = true; return value; });
  await flush(); t.mock.timers.tick(12_000); await flush();
  assert.equal(opened, true, 'opening GET must settle at its deadline'); await opening;
  assert.equal(h.buttons().length, 1, 'manual recovery must be available before closing');
  const button = h.buttons()[0], retry = button.onclick().then(() => { retrySettled = true; }); await flush();
  h.life.dispose(); const note = h.elements.get('.preview-note').textContent;
  await flush();
  assert.equal(retrySettled, true, 'close must release manual opening without waiting for its deadline');
  await retry; await flush();
  assert.equal(h.requests.at(-1).options.signal.aborted, true);
  assert.equal(h.elements.get('.preview-note').textContent, note, 'canceled generation must not redraw the error UI');
  const disabled = button.disabled;
  button.onclick(); assert.equal(button.disabled, disabled, 'closed view must not acquire opening busy state'); h.recover();
  for (const resolve of h.late) resolve(stage === 'fetch' ? response(snapshot) : snapshot);
  t.mock.timers.tick(60_000); await flush();
  assert.equal(h.requests.length, 2); assert.equal(h.streams.length, 0); assert.equal(h.pages.length, 0);
  assert.deepEqual(h.navigations, [], 'closing never leaves the game page'); assert.equal(h.life.live, null);
});
