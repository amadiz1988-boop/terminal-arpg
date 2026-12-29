// G8L-211 fix7: bootstrap lifecycle with real page rendering, no server/network.
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import * as gacha from '../ops/ro-stack/dashboard/poc/gacha-v1/gacha-client.mjs';
import {readJson} from '../ops/ro-stack/dashboard/http-read.mjs';
import {commandAdmissionRefused} from '../ops/ro-stack/dashboard/command-post.mjs';
import {commandOutcome, isTerminalOutcome, COMMAND_OUTCOME_TEXT} from '../ops/ro-stack/dashboard/command-outcome.mjs';
import {gachaScript, pageShell} from './lib/service-page-source.mjs';
const source = readFileSync(new URL('../ops/ro-stack/dashboard/poc/gacha-v1/app.js', import.meta.url), 'utf8');
const flush = async () => {for (let i = 0; i < 16; i++) await new Promise(r => setImmediate(r));};
const reply = (data, status = 200) => ({ok: status < 400, status, json: async () => data});
const entry = {charId: 7, accountId: 8, onHub: true, available: true, native: {admission: {service_gacha_draw: true, service_gacha_redeem: true}, wallet: {balance: 5}}};
function node(tag = 'div', text = '') {
  const n = {tag, textContent: text, children: [], dataset: {}, style: {setProperty() {}}, classList: {contains: () => false, toggle() {}, add() {}, remove() {}},
    append(...v) {this.children.push(...v);}, replaceChildren(...v) {this.children = v;}, setAttribute() {}, addEventListener() {},
    querySelectorAll: () => [], querySelector: () => null, getBoundingClientRect: () => ({top: 0, right: 0}), play: async () => {}, paused: true};
  return n;
}
function rig({page = 'gacha', request, pending = false, live = true} = {}) {
  const nodes = new Map(), listeners = new Map(), requests = [], timers = new Map(); let timerId = 0;
  const tabs = ['gacha', 'exchange'].map(page => Object.assign(node('button'), {dataset: {page}}));
  const values = new Map();
  if (pending) values.set('ghost-island.gacha.pending.v1', JSON.stringify({charId: 7, operation: 'draw', body: {commandId: 'original'}, uncertain: true}));
  const storage = {getItem: k => values.get(k), setItem: (k,v) => values.set(k,v), removeItem: k => values.delete(k)};
  const getNode = s => {if (!nodes.has(s)) nodes.set(s, node()); return nodes.get(s);};
  const ctx = {...gacha, commandResults: () => null, waitJoinPastDeadline: null, AbortController, URLSearchParams, location: {pathname: live ? '/live.html' : '/index.html', search: '?page=' + page}, localStorage: storage,
    commandAdmissionRefused, commandOutcome, isTerminalOutcome, COMMAND_OUTCOME_TEXT, innerWidth: 1280, innerHeight: 720,
    createGachaClient: options => gacha.createGachaClient({...options, storage, request: (...args) => ctx.fetch(...args)}),
    readJson: (fetcher, url, options) => readJson(fetcher, url, {...options, setTimer: (fn, ms) => {timers.set(++timerId, {fn, ms}); return timerId;}, clearTimer: id => timers.delete(id)}),
    document: {querySelector: getNode, querySelectorAll: () => tabs, createElement: tag => node(tag), body: node(), documentElement: node(), addEventListener() {}},
    fetch: (url, options) => {requests.push({url, options}); return request ? request(url, options) : Promise.resolve(reply(data(url)));},
    addEventListener: (name, fn) => listeners.set(name, fn), requestAnimationFrame() {},
    window: {addEventListener() {}, roAssetResolver: {load: async () => {}, resolveItemAsset: () => ({name: '卡片'})}},
    connectServicePush: options => {h.push = options; h.pushStarts++; return {stop() {}};},
    globalThis: {StateDelta: {automationReasonText: () => '暫時無法使用'}}};
  const h = {ctx, nodes, tabs, listeners, requests, timers, pushStarts: 0,
    text: () => JSON.stringify(getNode('#page'), (k,v) => typeof v === 'function' ? undefined : v),
    button(label) {const walk = n => n && typeof n === 'object' ? [n, ...(n.children || []).flatMap(walk)] : []; return walk(getNode('#page')).find(n => n.tag === 'button' && n.textContent === label);},
    fire() {for (const [id, {fn}] of [...timers]) {timers.delete(id); fn();}},
    get(name) {return runInNewContext(name, ctx);}, hide() {listeners.get('pagehide')();}};
  ctx.page_ = {shell: pageShell(), query: 'page=' + page, LIVE: live, onClose() {}};
  runInNewContext(gachaScript(source), ctx);
  for (const tab of tabs) tab.onclick = () => runInNewContext('showPage(' + JSON.stringify(tab.dataset.page) + ')', ctx);
  return h;
}
test('push during successful Kafra read cannot create a sticky read failure', async () => {
  let finish;
  const h = rig({page: 'exchange', request: url => url === '/api/kafra' ? new Promise(r => {finish = r;}) : Promise.resolve(reply(data(url)))});
  await flush(); h.push.onService({serviceKind: 'GACHA', snapshot: entry});
  finish(reply(data('/api/kafra'))); await flush();
  assert.equal(h.get('gachaHub.recovery()'), null, 'successful read must not leave a push-induced failure');
  assert.equal(h.button('重新讀取轉蛋狀態'), undefined); h.hide();
});
test('abandoned Kafra read cannot poison draw after deliberate tab entry', async () => {
  const h = rig({page: 'exchange', request: url => url === '/api/kafra' ? new Promise(() => {}) : Promise.resolve(reply(data(url)))});
  await flush(); h.tabs[0].onclick(); await flush();
  h.push.onService({serviceKind: 'GACHA', snapshot: entry});
  assert.equal(h.get("canTransact('draw')"), true, 'canceled read is not a current failure');
  assert.equal(h.button('重新讀取轉蛋狀態'), undefined); h.hide();
});
test('BFCache after initialized catalog but canceled exchange read exposes manual-only recovery', async () => {
  let stuck = false;
  const h = rig({request: url => url === '/api/kafra' && stuck ? new Promise(() => {}) : Promise.resolve(reply(data(url)))});
  await flush(); assert.ok(h.get('cardCatalog')); stuck = true; h.tabs[1].onclick(); await flush(); h.hide(); await flush();
  const count = h.requests.length; h.listeners.get('pageshow')({persisted: true}); await flush();
  assert.equal(h.requests.length, count); assert.equal(h.pushStarts, 1);
  assert.ok(h.button('重新讀取轉蛋狀態'), 'missing exchange snapshot needs an exit even when manifests/catalog are ready');
  stuck = false; await h.button('重新讀取轉蛋狀態').onclick(); await flush();
  assert.equal(h.get('redeemSnapshot.consistent'), true); assert.equal(h.timers.size, 0); h.hide();
});
test('preview BFCache return preserves a completed preview without live error or reads', async () => {
  const h = rig({live: false}); await flush(); const before = h.text(), count = h.requests.length;
  h.hide(); h.listeners.get('pageshow')({persisted: true}); await flush();
  assert.equal(h.text(), before); assert.equal(h.requests.length, count); assert.equal(h.pushStarts, 0); h.hide();
});
for (const readback of [{consistent: false, accountId: 8, charId: 7}, {consistent: true, accountId: 99, charId: 7}, {consistent: true, accountId: 8, charId: 99}]) test(`unusable pushed readback ${JSON.stringify(readback)} invalidates old exchange snapshot without GET`, async () => {
  const h = rig({page: 'exchange'}); await flush(); assert.equal(h.get('redeemSnapshot.consistent'), true);
  const count = h.requests.length;
  h.push.onService({serviceKind: 'GACHA', snapshot: entry, readback});
  assert.equal(h.get('redeemSnapshot'), null, 'inconsistent/foreign readback cannot leave old cards selectable');
  assert.equal(h.get("canTransact('redeem')"), false); assert.ok(h.button('重新讀取轉蛋狀態'));
  assert.equal(h.requests.length, count); h.hide();
});
test('failed Kafra read then successful draw entry resets failure before a later snapshot-only push', async () => {
  const h = rig({page: 'exchange', request: url => url === '/api/kafra' ? new Promise(() => {}) : Promise.resolve(reply(data(url)))});
  await flush(); h.fire(); await flush(); assert.equal(h.get('readbackFailed'), true);
  h.tabs[0].onclick(); await flush(); h.push.onService({serviceKind: 'GACHA', snapshot: entry});
  assert.equal(h.get('readbackFailed'), false); assert.equal(h.get("canTransact('draw')"), true); h.hide();
});
test('canceled exchange read must not become a failure in a departed generation', async () => {
  const h = rig({page: 'exchange', request: url => url === '/api/kafra' ? new Promise(() => {}) : Promise.resolve(reply(data(url)))});
  await flush(); h.hide(); await flush();
  assert.equal(h.get('readbackFailed'), false); assert.equal(h.get('gachaHub.recovery()'), null);
  assert.equal(h.timers.size, 0);
});
function data(url) {
  if (url === '/api/gacha') return entry;
  if (url === '/api/kafra') return {consistent: true, charId: 7, accountId: 8, inventory: [], storage: []};
  if (url === '/gods/pools.json' || url.endsWith('/gods/pools.json')) return {machines: {multi: {label: '綜合', prizes: []}}, shared: []};
  if (url.endsWith('/gods/manifest-r2.json')) return {machines: [{name: '轉蛋', idleFocus: [0.5,0.5]}], timeline: {}};
  if (url.endsWith('/exchange/manifest.json')) return {scene: {name: '兌換', idleFocus: [0.5,0.5]}};
  return {};
}
for (const page of ['gacha', 'exchange']) test(`initial manifest pending: real ${page} tab handler cannot throw and has manual recovery`, async () => {
  const h = rig({request: () => new Promise(() => {})}); await flush();
  try {
    assert.doesNotThrow(() => h.tabs.find(b => b.dataset.page === page).onclick()); await flush(); h.fire(); await flush();
    assert.ok(h.button('重新讀取轉蛋狀態'), 'unfinished manifests need a reachable manual retry');
    assert.equal(h.timers.size, 0);
  } finally {h.hide();}
});
test('BFCache during initial bootstrap: no automatic reads/subscription, manual retry restores page', async () => {
  let recover = false;
  const h = rig({request: url => recover ? Promise.resolve(reply(data(url))) : new Promise(() => {})}); await flush();
  h.hide(); await flush(); const count = h.requests.length;
  h.listeners.get('pageshow')({persisted: true}); await flush();
  assert.equal(h.requests.length, count); assert.equal(h.pushStarts, 0);
  const button = h.button('重新讀取轉蛋狀態'); assert.ok(button, 'BFCache must expose a manual recovery exit');
  recover = true; await button.onclick(); await flush();
  assert.equal(h.get('liveEntry.charId'), 7); assert.equal(h.pushStarts, 1); assert.equal(h.timers.size, 0); h.hide();
});
test('Kafra timeout: GACHA push without readback cannot erase manual recovery; valid readback clears it', async () => {
  const h = rig({page: 'exchange', request: url => url === '/api/kafra' ? new Promise(() => {}) : Promise.resolve(reply(data(url)))});
  await flush(); h.fire(); await flush();
  assert.ok(h.button('重新讀取轉蛋狀態')); const count = h.requests.length;
  h.push.onService({serviceKind: 'GACHA', snapshot: entry}); await flush();
  assert.ok(h.button('重新讀取轉蛋狀態'), 'unrelated snapshot is not the missing Kafra readback');
  assert.match(h.text(), /讀取失敗/); assert.equal(h.get("canTransact('redeem')"), false);
  assert.equal(h.requests.length, count, 'push recovery must not read');
  h.push.onService({serviceKind: 'GACHA', snapshot: entry, readback: {consistent: true, accountId: 8, charId: 7, inventory: [], storage: []}});
  assert.equal(h.button('重新讀取轉蛋狀態'), undefined); assert.equal(h.get("canTransact('redeem')"), true); h.hide();
});
for (const failure of ['503', 'timeout']) test(`optional catalog ${failure}: draw entry and original command query remain accessible`, async () => {
  const h = rig({pending: true, request: url => url === '/card-synthesis-pools.json'
    ? failure === '503' ? Promise.resolve(reply({}, 503)) : new Promise(() => {})
    : url.includes('/commands/') ? Promise.resolve(reply({command: {commandId: 'original', charId: 7, status: 'CANCELLED', reasonCode: 'GACHA_RESULT_UNKNOWN'}})) : Promise.resolve(reply(data(url)))});
  await flush(); if (failure === 'timeout') {h.fire(); await flush();}
  assert.equal(h.get('liveEntry.charId'), 7);
  assert.equal(h.requests.filter(r => r.url === '/api/gacha/commands/original').length, 1, 'catalog cannot hold pending recovery hostage');
  assert.equal(h.timers.size, 0); assert.doesNotMatch(h.text(), /轉蛋資料讀取失敗/); h.hide();
});

test('RV67 initialized BFCache restores original-command query button',async()=>{
 const h=rig({pending:true,request:url=>url.includes('/commands/')?new Promise(()=>{}):Promise.resolve(reply(data(url)))});
 await flush();assert.ok(h.get('pools && gods && exchange && liveEntry && cardCatalog'));
 assert.equal(h.get('busy'),true);assert.equal(h.button('再確認一次'),undefined,'asked already: no button while the answer is on its way');
 h.hide();await flush();const count=h.requests.length;h.listeners.get('pageshow')({persisted:true});await flush();
 console.log('RV67 bfcache',JSON.stringify({busy:h.get('busy'),disabled:h.button('再確認一次')?.disabled,extraGets:h.requests.length-count}));
 try{assert.equal(h.button('再確認一次')?.disabled,false,'busy was reset but the restored DOM still disables manual recovery');}finally{h.hide();}
});
