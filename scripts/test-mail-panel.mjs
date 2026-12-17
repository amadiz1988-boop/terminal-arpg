// G8L-112: the main-screen 郵件 tab is a standalone, mail-only panel.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { dashboardAssetUrl, dashboardModuleScriptUrl, readDashboardTestFile } from './lib/dashboard-asset-version-test.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';
const root = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const read = f => readDashboardTestFile(new URL(f, root), 'utf8');
// Import the production modules by file URL so new relative dependencies stay real.
const client = new URL('auction-client.mjs', root).href;
const panelSrc = read('mail-panel.mjs');
const {mailListModel, claimBlock, attachmentLabel, mailMessage} = await import(new URL('mail-panel.mjs', root));
const state = {items:{'501':{zh:'紅色藥水'}}, mails:[
  {id:1, kind:'PLAYER', from:'阿修羅', title:'哈囉', body:'週末見', read:true, star:false, at:1700000000, attachments:[]},
  {id:2, kind:'SYSTEM', from:'系統', title:'購買成功', body:'…', read:false, star:true, at:1700000500,
   attachments:[{id:9, kind:'ITEM', item:'501', amount:3, state:'UNCLAIMED'}, {id:10, kind:'ZENY', zeny:1200, state:'CLAIMED'}]},
]};
test('list model: newest first, unread count, pending attachments, delete guard', () => {
  const m = mailListModel(state);
  assert.deepEqual(m.mails.map(x => x.id), [2, 1]); assert.equal(m.unread, 1); assert.equal(m.total, 2);
  assert.equal(m.mails[0].pending.length, 1); assert.equal(m.mails[0].canDelete, false); assert.equal(m.mails[1].canDelete, true);
  assert.deepEqual(m.mails[0].attachments.map(a => a.label), ['紅色藥水 × 3', '1,200 Zeny']);
});
test('claim needs consistent data and the World Tree', () => {
  const p = [{id:9}];
  assert.equal(claimBlock({consistent:false, map:'g8l_hub'}, p), 'AUCTION_READ_MODEL_STALE');
  assert.equal(claimBlock({consistent:true, map:'prt_fild08'}, p), 'AUCTION_WORLD_TREE_REQUIRED');
  assert.equal(claimBlock({consistent:true, map:'g8l_hub'}, p), null);
  assert.equal(claimBlock({consistent:true, map:'g8l_hub'}, Array(21).fill({})), 'MAIL_ATTACHMENT_LIMIT');
  assert.match(mailMessage('AUCTION_WORLD_TREE_REQUIRED'), /世界樹/);
  assert.equal(attachmentLabel({kind:'ITEM', item:'7', amount:1, refine:4}, {}), '+4 道具 #7');
});
test('mail panel contains no auction feature and never opens the auction page', () => {
  const ui = panelSrc.replace(/^\/\/.*$/gm, '').replace(/MAIL_MESSAGES = Object\.freeze\(\{[\s\S]*?\}\);/, '');
  for (const word of ['拍賣', '寄售', '收購', '上架', '下架', 'market', 'listing', 'order', 'auction-v1', 'location.assign', 'openAuction'])
    assert.ok(!ui.includes(word), 'mail panel mentions ' + word);
  assert.match(panelSrc, /client\.write\('mail\/meta'/); assert.match(panelSrc, /client\.sendText\(/);
  assert.match(panelSrc, /service_mail_claim/);
});
test('Mail tab is not bound to the auction page any more', () => {
  const shell = read('auction-shell.mjs'), html = read('index.html');
  assert.ok(!/\[data-tab="mail"\][^\n]*openAuction/.test(shell)); assert.ok(!shell.includes('#mailOpen'));
  assert.ok(!html.includes('id="mailOpen"'));
  assert.match(html, /<section id="mail" class="panel">[\s\S]*?<div id="mailPanel" class="mail-panel"/);
  assert.equal(dashboardModuleScriptUrl(html, 'mail-panel.mjs'), dashboardAssetUrl('mail-panel.mjs')); assert.ok(html.includes(`href="${dashboardAssetUrl('mail-panel.css')}"`));
});

// G8L-257: replay the actual Dashboard tab handler and independent mail module.
const {auctionProjection} = await import(client);
const {ReasonText} = await import(new URL('reason-text.generated.mjs', root)); // the real table: the vm below runs the panel source with its imports stripped
const appSrc = playerPageSource();
const tabHandler = appSrc.match(/document\.querySelectorAll\('\[data-tab\]'\)\.forEach\([\s\S]*?\n\);/);
assert.ok(tabHandler, 'Dashboard tab handler must be found');
class MailElement {
  constructor(className = '', tab = null) {
    this.className = className; this.dataset = tab ? {tab} : {}; this.children = []; this.listeners = [];
    this.classList = {
      contains: value => this.className.split(' ').includes(value),
      add: value => { if (!this.classList.contains(value)) this.className += ' ' + value; },
      remove: value => { this.className = this.className.split(' ').filter(x => x !== value).join(' '); },
    };
  }
  append(...nodes) { for (const node of nodes) { node.parentNode = this; this.children.push(node); } }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  querySelector(selector) {
    return this.children.find(n => n.classList.contains(selector.slice(1))) ||
      this.children.map(n => n.querySelector(selector)).find(Boolean) || null;
  }
  addEventListener(type, fn) { assert.equal(type, 'click'); this.listeners.push(fn); }
  closest(selector) {
    return selector === '[data-tab="mail"]' && this.dataset.tab === 'mail' ? this : this.parentNode?.closest(selector);
  }
}
const tick = () => new Promise(resolve => setImmediate(resolve));
function mailTabFixture({active = 'hunt', serviceContext = true} = {}) {
  const tabs = Object.fromEntries(['hunt', 'mail'].map(tab => [tab, new MailElement(tab === active ? 'active' : '', tab)]));
  const panels = Object.fromEntries(['hunt', 'mail'].map(tab => [tab, new MailElement('panel' + (tab === active ? ' active' : ''))]));
  const host = new MailElement('mail-panel'), badge = new MailElement(); tabs.mail.append(badge);
  const documentClicks = [], events = new Map(), navigations = [];
  let loads = 0, presence = 0, polls = 0;
  let raw = {accountId:8,charId:7,items:{}, attachments:[], market:[], myListings:[], orders:[], myOrders:[], inventory:[],
    watches:[], watchListings:[], watchOrders:[], mail:[{id:'1', sender_kind:'PLAYER', sender_name:'阿修羅',
      title:'面板測試信件', body:'週末見', read:1, createdAt:1700000000}]};
  const document = {
    createElement: () => new MailElement(),
    querySelector(selector) {
      if (selector === '#mailPanel') return host;
      const panel = panels[selector.replace(/^#/, '').replace(/\.active$/, '')];
      return panel && (!selector.endsWith('.active') || panel.classList.contains('active')) ? panel : null;
    },
    querySelectorAll(selector) {
      assert.ok(['[data-tab]', '[data-tab],.panel'].includes(selector), selector);
      return selector === '[data-tab]' ? Object.values(tabs) : [...Object.values(tabs), ...Object.values(panels)];
    },
    addEventListener(type, fn) { assert.equal(type, 'click'); documentClicks.push(fn); },
  };
  const context = {
    document, $: selector => document.querySelector(selector), auctionProjection, ReasonText,
    AbortController, setTimeout, clearTimeout,
    createAuctionClient: () => ({get raw(){return raw;}, refresh:async () => { loads++; return raw; },
      // fix11 (m8): the real owner rule of auction-client acceptPush, not an always-true stub.
      acceptPush:snapshot=>{if(!snapshot||(raw&&(snapshot.charId!==raw.charId||snapshot.accountId!==raw.accountId)))return false;raw=snapshot;return true;}}),
    window: {
      addEventListener(type, fn) { assert.ok(['pagehide','g211-command-scope-end','native:mail'].includes(type),type); if(!events.has(type))events.set(type,[]);events.get(type).push(fn); },
      getServiceEntryIdentity:()=>7,
      ...(serviceContext ? {ServiceEntryContext:{navigate(tab) { navigations.push(tab); return true; }}} : {}),
    },
    location:{assign() { assert.fail('Mail must remain on the Dashboard'); }},
    fetch() { assert.fail('No network calls in this fixture'); },
    combatStreamSeenIds:new Set(), combatStreamAvailable:() => false,
    playCombatSound() {}, currentWebInterest: () => panels.mail.classList.contains('active') ? 'other' : 'combat',
    ObservationInterest:{COMBAT_PAGE:'combat', QUEST_PAGE:'quest', INVENTORY_PAGE:'inventory'},
    reportWebPresence() { presence++; }, restartCombatDelivery() {}, restartStatePolling() { polls++; },
    refresh() { assert.fail('Mail must use its own loader, without a full Dashboard refresh'); },
  };
  vm.createContext(context);
  loadDashboardCore({files: ['command-tracking'], context: context});
  vm.runInContext(tabHandler[0], context);
  vm.runInContext(panelSrc.replace(/^import [^\r\n]*\r?\n/gm, '').replace(/^export /gm, ''), context);
  return {tabs, panels, host, navigations, get loads() { return loads; }, get presence() { return presence; }, get polls() { return polls; },
    async click(tab, nested = false) {
      const pending = tabs[tab].listeners.map(fn => fn());
      for (const fn of documentClicks) fn({target:nested ? badge : tabs[tab]});
      await Promise.all(pending); await tick();
    },
    leave(type) { for (const fn of events.get(type) ?? []) fn(); },
    async pushMail(title='伺服器推送信件',owner={}) {
      const snapshot={...raw,...owner,mail:raw.mail.map(row=>({...row,title}))};
      for(const fn of events.get('native:mail')??[])fn({detail:{characterId:7,snapshot}});await tick();
    },
  };
}
for (const serviceContext of [true, false]) test('mail activates and loads the independent panel, service context=' + serviceContext, async () => {
  const f = mailTabFixture({serviceContext});
  assert.equal(f.loads, 0);
  await f.click('mail');
  assert.equal(f.tabs.mail.classList.contains('active'), true);
  assert.equal(f.panels.mail.classList.contains('active'), true);
  assert.equal(f.panels.hunt.classList.contains('active'), false);
  assert.equal(f.loads, 1); assert.equal(f.presence, 1); assert.equal(f.polls, 1);
  assert.deepEqual(f.navigations, serviceContext ? ['mail'] : []);
  assert.equal(f.host.querySelector('.mail-row-title')?.textContent, '面板測試信件');
});
// PK-W3 (W-C-51): the window is read once when first opened, then follows the push; leaving the page drops that copy.
test('nested mail badge clicks and repeated opens activate the mail panel and read it once; after pagehide once more', async () => {
  const f = mailTabFixture();
  await f.click('mail', true); await f.click('hunt'); await f.click('mail', true); await f.click('hunt'); await f.click('mail');
  assert.equal(f.loads, 1); assert.equal(f.panels.mail.classList.contains('active'), true);
  f.leave('pagehide'); await f.click('hunt'); await f.click('mail');
  assert.equal(f.loads, 2, 'a page left (or a command scope ended) reads once on the next opening');
  f.leave('g211-command-scope-end'); await f.click('mail');
  assert.equal(f.loads, 3);
  assert.equal(f.host.children.length, 3);
  assert.equal(f.host.querySelector('.mail-row-title')?.textContent, '面板測試信件');
});
// G8L-211 contract update: Native mail snapshots replace summary-triggered GETs.
// Opening remains one explicit read; event delivery only projects the pushed values.
test('mail Native snapshots update the independent panel with zero additional GETs', async () => {
  const f = mailTabFixture();
  await f.pushMail(); assert.equal(f.loads, 0);
  await f.click('mail'); assert.equal(f.loads, 1);
  await f.pushMail('即時新信件'); assert.equal(f.loads, 1);
  assert.equal(f.host.querySelector('.mail-row-title')?.textContent, '即時新信件');
  await f.click('hunt'); await f.pushMail(); assert.equal(f.loads, 1);
  assert.equal(f.panels.hunt.classList.contains('active'), true);
});
test('mail: a push that names another character or account is ignored, the panel keeps its own', async () => {
  const f = mailTabFixture();
  await f.click('mail'); assert.equal(f.loads, 1);
  const title = f.host.querySelector('.mail-row-title')?.textContent;
  await f.pushMail('別的角色的信', {charId: 8}); await f.pushMail('別的帳號的信', {accountId: 9});
  assert.equal(f.host.querySelector('.mail-row-title')?.textContent, title);
  assert.equal(f.loads, 1, 'and it triggers no read');
  await f.pushMail('自己的新信'); assert.equal(f.host.querySelector('.mail-row-title')?.textContent, '自己的新信');
});
test('an initially active mail panel loads without an auction page', async () => {
  const f = mailTabFixture({active:'mail'}); await tick();
  assert.equal(f.loads, 1);
  assert.equal(f.host.querySelector('.mail-row-title')?.textContent, '面板測試信件');
});
test('production mail badge preserves decorated tab contents and reuses one badge', () => {
  const start = appSrc.indexOf('function renderAuctionMailBadge(');
  assert.ok(start >= 0);
  const code = appSrc.slice(start, appSrc.indexOf("window.addEventListener('auction:mail-summary'", start));
  const button = {children:['圖示', '郵件'], append(node) { this.children.push(node); }};
  let badge;
  const context = {document:{
    querySelector: selector => selector === '#mainMailBadge' ? badge : button,
    createElement: () => badge = {setAttribute() {}},
  }};
  vm.createContext(context); vm.runInContext(code, context);
  const render = detail => context.renderAuctionMailBadge({detail});
  render({count:-1, unread:0}); assert.equal(button.children.length, 2);
  render({count:1, unread:1}); assert.equal(badge.textContent, '●');
  render({count:100, unread:0}); assert.equal(badge.textContent, '!');
  render({count:2, unread:0}); assert.equal(badge.textContent, '');
  assert.deepEqual(button.children.slice(0, 2), ['圖示', '郵件']);
  assert.equal(button.children.length, 3);
});
