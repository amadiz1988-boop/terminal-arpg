// Real split-view exchange component (renderExchangeIOS) from the gacha page, run on a small fake DOM with fake timers.
// Split out of test-gacha-transaction.mjs (R5 structure budget); no Production access.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { runInNewContext } from 'node:vm';
import { GACHA_POLICY } from '../ops/ro-stack/dashboard/poc/gacha-v1/gacha-client.mjs';

const appSource = fs.readFileSync(new URL('../ops/ro-stack/dashboard/poc/gacha-v1/app.js', import.meta.url), 'utf8');

// G8L-171 #177 review F4: run the real split-view component (renderExchangeIOS) on a small fake DOM with fake timers.
function fakeDom() {
  const listeners = new Map(), on = (target) => (ev, fn) => { const k = target + ':' + ev; listeners.set(k, [...(listeners.get(k) || []), fn]); };
  const off = (target) => (ev, fn) => { const k = target + ':' + ev; listeners.set(k, (listeners.get(k) || []).filter(x => x !== fn)); };
  class El {
    constructor(tag) { this.tag = tag; this.className = ''; this._text = ''; this.children = []; this.parent = null; this.attrs = {}; this.ls = {}; this.disabled = false; }
    set textContent(v) { this._text = String(v); this.children = []; }
    get textContent() { return this._text + this.children.map(c => typeof c === 'string' ? c : c.textContent).join(''); }
    append(...n) { for (const c of n) { if (typeof c === 'object') c.parent = this; this.children.push(c); } }
    replaceChildren(...n) { for (const c of this.children) if (typeof c === 'object') c.parent = null; this.children = []; this.append(...n); }
    remove() { if (this.parent) { this.parent.children = this.parent.children.filter(c => c !== this); this.parent = null; } }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    addEventListener(ev, fn) { (this.ls[ev] ||= []).push(fn); }
    fire(ev, extra = {}) { const e = { type: ev, target: this, preventDefault() {}, stopPropagation() { this.stopped = true; }, ...extra };
      for (let n = this; n && !e.stopped; n = n.parent) { if (n.inert) return; for (const fn of n.ls[ev] || []) fn(e); if (ev === 'click' && n.onclick && !e.stopped) n.onclick(e); }
      if (!e.stopped) for (const fn of listeners.get('document:' + ev) || []) fn(e); }
    get isConnected() { let n = this; while (n.parent) n = n.parent; return n.tag === 'main'; }
    removeAttribute(k) { delete this.attrs[k]; }
    click(detail = 1) { if (!this.disabled) this.fire('click', { detail }); }
    focus() { doc.activeElement = this; }
    has(c) { return this.className.split(/\s+/).includes(c); }
    all(pred = () => true) { return this.children.filter(c => typeof c === 'object').flatMap(c => [...(pred(c) ? [c] : []), ...c.all(pred)]); }
    querySelectorAll(sel) { return this.all(c => c.has(sel.slice(1))); }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  }
  let now = 0, seq = 0; const timers = new Map();
  const clock = { setTimeout: (fn, ms) => { timers.set(++seq, { fn, at: now + ms }); return seq; }, clearTimeout: (id) => timers.delete(id),
    tick(ms) { const end = now + ms; for (;;) { const next = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > end) break; timers.delete(next[0]); now = next[1].at; next[1].fn(); } now = end; }, pending: () => timers.size };
  const fireGlobal = (target, ev) => { for (const fn of listeners.get(target + ':' + ev) || []) fn({ type: ev }); };
  const doc = { activeElement: null, createElement: t => new El(t), addEventListener: on('document'), removeEventListener: off('document'),
    fire(ev, extra = {}) { const e = { type: ev, target: doc, preventDefault() {}, stopPropagation() {}, ...extra }; for (const fn of listeners.get('document:' + ev) || []) fn(e); },
    listenerCount: ev => (listeners.get('document:' + ev) || []).length };
  return { El, clock, fireGlobal, window: { addEventListener: on('window') }, document: doc };
}
function exchangeUi(items, opt = {}) {
  const a = appSource.indexOf('// One hold timer for the whole page.'), b = appSource.indexOf('let redeemSelection = null;');
  const c = appSource.indexOf('// G8L-171 card exchange, iOS-style'), d = appSource.indexOf('function renderExchangeIOS(');
  // #721 (b2fdefca9): card art goes through the page's real itemImage -> roAssetResolver (separate browser module, faked below).
  const e = appSource.indexOf('const itemImage = '), f = appSource.indexOf('\n', e);
  assert.ok(a > 0 && b > a && c > 0 && d > c && e > 0, 'exchange UI anchors moved: update this replay');
  const dom = fakeDom(), confirmed = [];
  dom.window.roAssetResolver = { createItemIconImage: () => dom.document.createElement('img') };
  const run = runInNewContext(`(() => { ${appSource.slice(e, f)}
    ${appSource.slice(c, b)}
    return renderExchangeIOS; })()`, { window: dom.window, document: dom.document, setTimeout: dom.clock.setTimeout, clearTimeout: dom.clock.clearTimeout, Math, Object, String });
  const root = new dom.El('main');
  const render = () => run(root, { variant: 'c', items, rates: GACHA_POLICY.rates, selection: opt.selection || (opt.selection = {}), onConfirm: (p, coins) => confirmed.push({ p, coins }) });
  render();
  const rowOf = name => root.querySelectorAll('.iosx-row').find(r => r.querySelector('.n').textContent === name);
  const count = name => Number(rowOf(name).querySelector('.iosx-step').children.find(c => c.tag === 'b').textContent);
  const btn = (name, cls) => rowOf(name).querySelector('.iosx-step').children.find(c => c.className === cls);
  return { dom, root, render, rowOf, count, btn, confirmed, sel: opt.selection, total: () => root.querySelector('.iosx-sum').children.find(c => c.tag === 'b').textContent };
}
const uiItems = [
  { key: 'inventory:3', name: '綠棉蟲卡片', tier: 'NORMAL', source: 'inventory', amount: 6 },
  { key: 'inventory:4', name: '幽靈波利卡片', tier: 'BOSS', source: 'inventory', amount: 1 },
  { key: 'storage:9', name: '盜蟲卡片', tier: 'NORMAL', source: 'storage', amount: 7 },
  { key: 'storage:10', name: '海盜之王卡片', tier: 'MVP', source: 'storage', amount: 2 }];
test('exchange UI: backpack and storage are two sections on one page; rows show only name and count, type by colour class', () => {
  const ui = exchangeUi(uiItems);
  const secs = ui.root.querySelectorAll('.iosx-sec');
  assert.deepEqual(secs.map(s => s.querySelector('.t').textContent), ['背包', '倉庫']);
  assert.deepEqual(secs[0].querySelectorAll('.iosx-row').length, 2); assert.deepEqual(secs[1].querySelectorAll('.iosx-row').length, 2);
  for (const r of ui.root.querySelectorAll('.iosx-row')) {
    assert.doesNotMatch(r.querySelector('.iosx-name').textContent, /背包|倉庫|NORMAL|BOSS|MVP/);
    assert.match(r.querySelector('.iosx-name').textContent, /^.+卡片×\d+$/);
  }
  assert.ok(ui.rowOf('綠棉蟲卡片').has('tier-normal')); assert.ok(ui.rowOf('幽靈波利卡片').has('tier-boss')); assert.ok(ui.rowOf('海盜之王卡片').has('tier-mvp'));
  assert.equal(ui.root.querySelectorAll('input').length, 0);
});
test('exchange UI: tapping selects multiple cards, highlights them and totals tokens with the real rates', () => {
  const ui = exchangeUi(uiItems);
  for (let i = 0; i < 3; i++) ui.rowOf('綠棉蟲卡片').click();
  ui.rowOf('幽靈波利卡片').click(); ui.rowOf('幽靈波利卡片').click(); // capped at owned (1)
  ui.rowOf('盜蟲卡片').fire('keydown', { key: 'Enter' });               // keyboard select (F5)
  assert.equal(ui.count('綠棉蟲卡片'), 3); assert.equal(ui.count('幽靈波利卡片'), 1); assert.equal(ui.count('盜蟲卡片'), 1);
  assert.ok(ui.rowOf('綠棉蟲卡片').has('sel') && ui.rowOf('盜蟲卡片').has('sel') && !ui.rowOf('海盜之王卡片').has('sel'));
  assert.ok(ui.rowOf('綠棉蟲卡片').querySelector('.iosx-step').has('on'));
  assert.equal(ui.total(), '+' + (3 * GACHA_POLICY.rates.NORMAL + 1 * GACHA_POLICY.rates.BOSS + 1 * GACHA_POLICY.rates.NORMAL));
  assert.match(ui.root.querySelector('.iosx-sum').textContent, /已選 5 張/);
});
test('exchange UI: +/- hold repeats and always stops (pointerup, cancel, leave, blur, hidden tab, re-render, bounds)', () => {
  const ui = exchangeUi(uiItems), { clock, fireGlobal } = ui.dom;
  ui.btn('盜蟲卡片', 'p').fire('pointerdown'); assert.equal(ui.count('盜蟲卡片'), 1);
  clock.tick(1000); const held = ui.count('盜蟲卡片'); assert.ok(held > 2, 'hold should repeat');
  fireGlobal('window', 'pointerup'); clock.tick(5000); assert.equal(ui.count('盜蟲卡片'), held); assert.equal(clock.pending(), 0);
  for (const stop of [() => fireGlobal('window', 'pointercancel'), () => fireGlobal('window', 'blur'), () => fireGlobal('document', 'visibilitychange'), () => ui.render()]) {
    ui.sel['storage:9'] = 1; ui.render();
    ui.btn('盜蟲卡片', 'p').fire('pointerdown'); clock.tick(400); const v = ui.count('盜蟲卡片');
    stop(); clock.tick(5000); assert.equal(ui.count('盜蟲卡片'), v); assert.equal(clock.pending(), 0);
  }
  ui.sel['storage:9'] = 1; ui.render(); const plus = ui.btn('盜蟲卡片', 'p');
  plus.fire('pointerdown'); plus.fire('pointerleave'); clock.tick(5000); assert.equal(ui.count('盜蟲卡片'), 2);
  ui.btn('盜蟲卡片', 'p').fire('pointerdown'); clock.tick(60000);                 // never released: stops itself at the cap
  assert.equal(ui.count('盜蟲卡片'), 7); assert.equal(clock.pending(), 0);
  ui.btn('盜蟲卡片', 'm').fire('pointerdown'); clock.tick(60000);
  assert.equal(ui.count('盜蟲卡片'), 0); assert.equal(clock.pending(), 0);
});
test('exchange UI: long-press opens a quantity sheet; 兌換 asks for confirmation before anything is sent', () => {
  const ui = exchangeUi(uiItems), { clock } = ui.dom;
  const row = ui.rowOf('盜蟲卡片'); row.fire('pointerdown'); clock.tick(500); row.fire('pointerup');
  const sheet = ui.root.querySelector('.iosx-sheet'); assert.ok(sheet);
  sheet.querySelector('.iosx-quick').children.find(b => b.textContent === '全部').click();
  assert.equal(ui.count('盜蟲卡片'), 7); assert.equal(ui.root.querySelector('.iosx-sheet'), null);
  ui.rowOf('綠棉蟲卡片').click();
  ui.root.querySelector('.iosx-go').click();
  const alert = ui.root.querySelector('.iosx-alert'); assert.ok(alert); assert.equal(ui.confirmed.length, 0);
  assert.match(alert.textContent, /將 8 張卡片換成 8 個轉蛋貨幣/);
  assert.deepEqual(alert.querySelectorAll('.iosx-confirm-list').flatMap(l => l.children).map(li => li.textContent), ['綠棉蟲卡片背包×1', '盜蟲卡片倉庫×7']);
  alert.querySelector('.iosx-alert-btns').children[0].click();                // 取消
  assert.equal(ui.root.querySelector('.iosx-alert'), null); assert.equal(ui.confirmed.length, 0);
  ui.root.querySelector('.iosx-go').click();
  ui.root.querySelector('.iosx-alert').querySelector('.iosx-alert-btns').children[1].click(); // 兌換
  assert.equal(ui.confirmed.length, 1); assert.equal(ui.confirmed[0].coins, 8);
  assert.deepEqual(ui.confirmed[0].p.map(x => [x.item.key, x.amount]), [['inventory:3', 1], ['storage:9', 7]]);
});

// G8L-171 #177 review 2 (N1-N6).
test('N1: keyboard focus returns to the same card row (by key) after each re-render', () => {
  const ui = exchangeUi(uiItems), doc = ui.dom.document;
  ui.rowOf('盜蟲卡片').focus();
  for (let i = 0; i < 3; i++) doc.activeElement.fire('keydown', { key: 'Enter' });
  assert.equal(ui.count('盜蟲卡片'), 3);
  assert.equal(doc.activeElement, ui.rowOf('盜蟲卡片')); assert.equal(doc.activeElement.attrs['data-key'], 'storage:9');
  doc.activeElement.fire('keydown', { key: ' ' }); assert.equal(ui.count('盜蟲卡片'), 4);
  ui.btn('盜蟲卡片', 'p').focus(); ui.btn('盜蟲卡片', 'p').click(0);
  assert.equal(doc.activeElement, ui.btn('盜蟲卡片', 'p'));                   // focus stays on the same + button
});
test('N2: +/- work from the keyboard and Enter on − does not bubble to the row', () => {
  const ui = exchangeUi(uiItems), doc = ui.dom.document;
  ui.sel['inventory:3'] = 3; ui.render();
  const minus = ui.btn('綠棉蟲卡片', 'm'); minus.focus();
  minus.fire('keydown', { key: 'Enter' }); assert.equal(ui.count('綠棉蟲卡片'), 3); // keydown alone never reaches the row
  minus.click(0); assert.equal(ui.count('綠棉蟲卡片'), 2);                           // browser keyboard click (detail 0)
  ui.btn('綠棉蟲卡片', 'm').click(0); ui.btn('綠棉蟲卡片', 'm').click(0); assert.equal(ui.count('綠棉蟲卡片'), 0);
  assert.equal(doc.activeElement, ui.rowOf('綠棉蟲卡片'));                           // − disabled at 0: focus falls back to the row
  ui.btn('綠棉蟲卡片', 'p').click(0); assert.equal(ui.count('綠棉蟲卡片'), 1);
  ui.btn('綠棉蟲卡片', 'p').click(1); assert.equal(ui.count('綠棉蟲卡片'), 1);       // pointer click is handled by pointerdown only
});
test('N3: Esc closes the confirm dialog and quantity sheet, focus moves in, dialogs never stack', () => {
  const ui = exchangeUi(uiItems), doc = ui.dom.document, { clock } = ui.dom;
  ui.rowOf('綠棉蟲卡片').click();
  const go = () => ui.root.querySelector('.iosx-go');
  go().click(); go().click(); go().click();
  assert.equal(ui.root.querySelectorAll('.iosx-ov').length, 1);
  const alert = ui.root.querySelector('.iosx-alert');
  assert.equal(doc.activeElement, alert.querySelector('.iosx-alert-btns').children[0]); // 取消 focused inside the dialog
  doc.activeElement.fire('keydown', { key: 'Escape' });
  assert.equal(ui.root.querySelectorAll('.iosx-ov').length, 0); assert.equal(ui.confirmed.length, 0);
  assert.equal(doc.activeElement, go());
  const row = ui.rowOf('盜蟲卡片'); row.fire('pointerdown'); clock.tick(500); row.fire('pointerup');
  assert.equal(doc.activeElement, ui.root.querySelector('.iosx-done'));
  go().click(); assert.equal(ui.root.querySelectorAll('.iosx-ov').length, 1);          // confirm cannot stack on the sheet
  const r2 = ui.rowOf('綠棉蟲卡片'); r2.fire('pointerdown'); clock.tick(500); r2.fire('pointerup');
  assert.equal(ui.root.querySelectorAll('.iosx-sheet').length, 1);                      // nor a second sheet
  doc.activeElement.fire('keydown', { key: 'Escape' });
  assert.equal(ui.root.querySelectorAll('.iosx-ov').length, 0); assert.equal(doc.activeElement, ui.rowOf('盜蟲卡片'));
});
test('N6: a row long-press timer is cleared on re-render and never fires for a detached row', () => {
  const ui = exchangeUi(uiItems), { clock } = ui.dom;
  ui.rowOf('盜蟲卡片').fire('pointerdown'); clock.tick(200);
  ui.render(); clock.tick(1000);
  assert.equal(ui.root.querySelector('.iosx-sheet'), null); assert.equal(clock.pending(), 0);
  ui.rowOf('盜蟲卡片').fire('pointerdown'); clock.tick(200);
  ui.rowOf('綠棉蟲卡片').fire('keydown', { key: 'Enter' });                          // internal draw() also clears it
  clock.tick(1000); assert.equal(ui.root.querySelector('.iosx-sheet'), null); assert.equal(clock.pending(), 0);
});

// G8L-171 #177 review 3 (N-A, N-B).
test('N-A: the confirm dialog makes the page inert and exchanges exactly what it showed', () => {
  const ui = exchangeUi(uiItems), doc = ui.dom.document;
  ui.rowOf('綠棉蟲卡片').click();
  ui.root.querySelector('.iosx-go').click();
  const main = ui.root.querySelector('.iosx-main'), row = ui.rowOf('盜蟲卡片');
  assert.equal(main.inert, true); assert.equal(main.attrs['aria-hidden'], 'true');
  row.focus(); row.fire('keydown', { key: 'Enter' }); row.click();                // Shift+Tab back to a row, then Enter/click
  assert.equal(ui.count('盜蟲卡片'), 0);
  ui.sel['storage:9'] = 5;                                                           // even if the live selection changes anyway
  ui.root.querySelector('.iosx-alert').querySelector('.iosx-alert-btns').children[1].click();
  assert.equal(ui.confirmed.length, 1);
  assert.deepEqual(ui.confirmed[0].p.map(x => [x.item.key, x.amount]), [['inventory:3', 1]]);
  assert.equal(ui.confirmed[0].coins, 1);
  assert.equal(ui.root.querySelector('.iosx-main').inert, false); assert.equal(ui.root.querySelector('.iosx-main').attrs['aria-hidden'], undefined);
});
test('N-A: the quantity sheet also makes the page inert until it closes', () => {
  const ui = exchangeUi(uiItems), { clock } = ui.dom;
  const r = ui.rowOf('盜蟲卡片'); r.fire('pointerdown'); clock.tick(500); r.fire('pointerup');
  assert.ok(ui.root.querySelector('.iosx-sheet')); assert.equal(ui.root.querySelector('.iosx-main').inert, true);
  ui.rowOf('綠棉蟲卡片').fire('keydown', { key: 'Enter' }); assert.equal(ui.count('綠棉蟲卡片'), 0);
  ui.root.querySelector('.iosx-done').click();
  assert.equal(ui.root.querySelector('.iosx-sheet'), null); assert.equal(ui.root.querySelector('.iosx-main').inert, false);
});
test('N-B: Esc on the document closes a dialog wherever focus is, and the listener is removed', () => {
  const ui = exchangeUi(uiItems), doc = ui.dom.document, { clock } = ui.dom;
  ui.rowOf('綠棉蟲卡片').click(); ui.root.querySelector('.iosx-go').click();
  doc.activeElement = null; assert.equal(doc.listenerCount('keydown'), 1);
  doc.fire('keydown', { key: 'Escape' });
  assert.equal(ui.root.querySelectorAll('.iosx-ov').length, 0); assert.equal(ui.confirmed.length, 0); assert.equal(doc.listenerCount('keydown'), 0);
  const r = ui.rowOf('盜蟲卡片'); r.fire('pointerdown'); clock.tick(500); r.fire('pointerup');
  doc.activeElement = null; doc.fire('keydown', { key: 'Escape' });
  assert.equal(ui.root.querySelectorAll('.iosx-ov').length, 0); assert.equal(doc.listenerCount('keydown'), 0);
  doc.fire('keydown', { key: 'Escape' }); assert.equal(ui.confirmed.length, 0);   // no dialog: Esc does nothing
});
