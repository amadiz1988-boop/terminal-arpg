// G8L-239 / G8L-211 chat p2 emote and action pad lifecycle (chat-emotes.mjs mountChatPad) with a small DOM double:
// the result observer exists before the POST, the owner scope guards every late callback, one tap at a time,
// cooldown dims and blocks, hunting hides actions, nothing is ever written into the chat log.
import test from 'node:test';
import assert from 'node:assert/strict';
import {RECENT_KEY, mountChatPad} from '../ops/ro-stack/dashboard/chat-emotes.mjs';
import {commandAdmissionRefused} from '../ops/ro-stack/dashboard/command-post.mjs';

class Node {
  constructor(tag) {
    this.tagName = tag.toUpperCase(); this.children = []; this.parent = null; this.attrs = new Map(); this.dataset = {};
    this.hidden = false; this.disabled = false; this.textContent = ''; this.innerHTML = ''; this.listeners = {}; this.focused = false;
    const classes = this.classes = new Set();
    this.classList = {add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c),
      toggle: (c, on = !classes.has(c)) => (on ? classes.add(c) : classes.delete(c), on)};
    this.style = {props: {}, setProperty(k, v) {this.props[k] = v;}};
  }
  set className(v) {this.classes.clear(); for (const c of String(v).split(/\s+/).filter(Boolean)) this.classes.add(c);}
  get className() {return [...this.classes].join(' ');}
  setAttribute(k, v) {this.attrs.set(k, String(v));}
  getAttribute(k) {return this.attrs.get(k) ?? null;}
  append(...kids) {for (const k of kids) {k.parent = this; this.children.push(k);}}
  replaceChildren(...kids) {this.children = []; this.append(...kids);}
  insertAdjacentHTML() {}
  getContext() {return null;}
  *walk() {for (const c of this.children) {yield c; yield* c.walk();}}
  matches(sel) {
    const data = /^\[data-([a-z-]+)\]$/.exec(sel);
    if (data) return this.dataset[data[1].replace(/-([a-z])/g, (_, x) => x.toUpperCase())] !== undefined;
    return this.tagName === sel.toUpperCase();
  }
  querySelectorAll(sel) {return [...this.walk()].filter(n => n.matches(sel));}
  querySelector(sel) {return this.querySelectorAll(sel)[0] ?? null;}
  closest(sel) {for (let n = this; n; n = n.parent) if (n.matches(sel)) return n; return null;}
  addEventListener(type, fn) {(this.listeners[type] ??= []).push(fn);}
  dispatch(type, target = this) {
    const event = {type, target, key: undefined, preventDefault() {}};
    for (let n = this; n; n = n.parent) for (const fn of n.listeners[type] ?? []) fn(event);
  }
  click() {this.dispatch('click');}
  focus() {this.focused = true; this.dispatch('focus');}
  blur() {this.focused = false;}
}

function fixture({hunting = false, ready = true} = {}) {
  const nodes = {'#chatPad': new Node('section'), '#emotionToggle': new Node('button'), '#chatInput': new Node('input'),
    '#chatStatus': new Node('small'), '#chatLog': new Node('div')};
  nodes['#chatInput'].value = ''; nodes['#chatInput'].selectionStart = nodes['#chatInput'].selectionEnd = 0;
  nodes['#chatInput'].setRangeText = function (text, start, end) {this.value = this.value.slice(0, start) + text + this.value.slice(end);};
  nodes['#chatInput'].dispatchEvent = () => true;
  const body = new Node('body'), store = new Map(), frames = [], calls = [], tracked = [], order = [];
  let owner = 1, serial = 0, huntingNow = hunting;
  const pad = mountChatPad({
    $: key => nodes[key] ?? null, doc: {createElement: tag => new Node(tag), body},
    win: {requestAnimationFrame: fn => frames.push(fn)},
    fetch: async () => ({ok: false, status: 404}),
    storage: {getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v))},
    randomUUID: () => `11111111-2222-4333-8444-${String(++serial).padStart(12, '0')}`,
    errorText: code => code, hunting: () => huntingNow,
    scope: () => {const captured = owner; return {isCurrent: () => captured > 0 && owner === captured};},
    follow: (id, fail, scope) => {order.push('observe'); tracked.push({id, fail, scope});},
    state: () => ({capabilities: {emotion: {outbound: ready, inbound: ready}}, transportReady: true, prerequisites: true}),
    api: (url, options) => {order.push('post'); return new Promise((resolve, reject) => calls.push({url, options, resolve, reject}));},
  });
  const $ = key => nodes[key];
  const tab = name => $('#chatPad').querySelector('[data-pad-tab]') && $('#chatPad').querySelectorAll('[data-pad-tab]').find(n => n.dataset.padTab === name);
  const key = k => $('#chatPad').querySelectorAll('[data-pad-item]').find(n => n.dataset.padItem === k && !n.closest('.chat-pad-recent'));
  const page = name => $('#chatPad').querySelectorAll('div').find(n => n.classList.contains(`chat-pad-${name}`));
  return {pad, $, body, store, frames, calls, tracked, order, tab, key, page,
    changeOwner: value => {owner = value;}, setHunting: on => {huntingNow = on;},
    tap: k => {key(k).dispatch('click'); return Promise.resolve().then(() => Promise.resolve());},
    accept: index => calls[index].resolve({commandId: JSON.parse(calls[index].options.body).commandId}),
    settle: async () => {for (let i = 0; i < 10; i++) await Promise.resolve();}};
}
const ring = f => f.$('#chatPad').querySelectorAll('div').find(n => n.classList.contains('chat-pad-cool'));
const withClock = async (fn) => {
  const real = Date.now; let now = real.call(Date);
  Date.now = () => now;
  try {await fn(ms => {now += ms;});} finally {Date.now = real;}
};

test('emote and action register the observer before the POST and use the command transport', async () => {
  await withClock(async () => {
    const f = fixture(); f.pad.setOpen(true);
    const one = f.pad.send('e:3');
    assert.deepEqual(f.order, ['observe', 'post']);
    assert.equal(f.calls[0].url, '/api/social');
    assert.equal(f.calls[0].options.command, true);
    assert.equal(f.calls[0].options.isCurrent, f.tracked[0].scope.isCurrent);
    assert.deepEqual(JSON.parse(f.calls[0].options.body), {action: 'emotion', emotionId: 3, commandId: f.tracked[0].id});
    f.accept(0); await one;
  });
  await withClock(async () => {
    const f = fixture(); f.pad.setOpen(true);
    const two = f.pad.send('m:sit');
    assert.deepEqual(JSON.parse(f.calls[0].options.body), {action: 'emotion', motion: 'sit', commandId: f.tracked[0].id});
    f.accept(0); await two;
  });
});

test('no emote or action ever writes into the chat log', async () => {
  await withClock(async (advance) => {
    const f = fixture(); f.pad.setOpen(true);
    for (const k of ['e:3', 'm:sit']) {const w = f.pad.send(k); f.accept(f.calls.length - 1); await w; advance(5000);}
    f.tracked[0].fail('EMOTION_BLOCKED');
    assert.equal(f.$('#chatLog').children.length, 0);
    assert.equal(f.calls.length, 2);
  });
});

for (const failure of [
  {status: 0}, {status: 503}, {status: 409, acceptanceUnknown: true},
  ...[200, 401, 403, 404, 409, 422, 429].map(status => ({status, code: 'NON_JSON_RESPONSE'})),
  {status: 422, acceptanceUnknown: true, data: {admission: 'refused'}},
  {status: 422, data: {code: 'EMOTION_BLOCKED'}},
]) test(`unknown acceptance ${JSON.stringify(failure)} keeps the observer and says 結果確認中`, async () => {
  await withClock(async () => {
    const f = fixture(); f.pad.setOpen(true);
    const work = f.pad.send('e:3');
    f.calls[0].reject(Object.assign(Error('lost'), failure)); await work;
    assert.equal(f.tracked.length, 1);
    assert.equal(f.$('#chatStatus').textContent, '結果確認中');
    assert.equal(f.calls.length, 1, 'never resent');
  });
});

test('foreign acceptance cannot redirect the original emote', async () => {
  await withClock(async () => {
    const f = fixture(); f.pad.setOpen(true);
    const work = f.pad.send('e:3');
    f.calls[0].resolve({commandId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'}); await work;
    assert.equal(f.$('#chatStatus').textContent, '結果確認中');
    assert.equal(f.$('#chatPad').classList.contains('hidden'), false);
  });
});

test('a Native refusal before acceptance is not overwritten by the late acknowledgement', async () => {
  await withClock(async () => {
    const f = fixture(); f.pad.setOpen(true);
    const work = f.pad.send('m:bangbang');
    f.tracked[0].fail('ACTION_RATE_LIMITED');
    assert.equal(f.$('#chatStatus').textContent, '動作太快，請稍候再試');
    f.accept(0); await work;
    assert.equal(f.$('#chatStatus').textContent, '動作太快，請稍候再試');
  });
});

for (const reject of [false, true]) test(`old owner ${reject ? 'catch' : 'success'} cannot change the new owner's screen`, async () => {
  await withClock(async () => {
    const f = fixture(); f.pad.setOpen(true);
    const work = f.pad.send('e:3');
    f.changeOwner(2); f.$('#chatStatus').textContent = 'new owner';
    if (reject) f.calls[0].reject(Object.assign(Error('EMOTION_BLOCKED'), {status: 422}));
    else f.accept(0);
    await work;
    f.tracked[0].fail('EMOTION_BLOCKED');
    assert.equal(f.$('#chatStatus').textContent, 'new owner');
  });
});

test('an invalid owner neither observes, posts nor records 常用', async () => {
  const f = fixture(); f.changeOwner(0); f.pad.setOpen(true);
  void f.pad.send('e:3'); await f.settle();
  assert.deepEqual([f.calls.length, f.tracked.length, f.store.has(RECENT_KEY)], [0, 0, false]);
});

test('one tap at a time, then the cooldown dims and blocks until it ends', async () => {
  await withClock(async (advance) => {
    const f = fixture(); f.pad.setOpen(true);
    const first = f.pad.send('e:3'), second = f.pad.send('e:4');
    assert.equal(f.calls.length, 1, 'single flight');
    f.accept(0); await Promise.all([first, second]);
    assert.equal(f.$('#chatPad').classList.contains('cooling'), true);
    assert.equal(f.key('e:4').disabled, true);
    assert.equal(ring(f).hidden, false);
    assert.equal(ring(f).getAttribute('role'), 'progressbar');
    void f.pad.send('e:4'); await f.settle();
    assert.equal(f.calls.length, 1, 'cooling blocks');
    advance(1000); f.frames.shift()();
    assert.equal(ring(f).getAttribute('aria-valuenow'), '50');
    assert.equal(ring(f).style.props['--chat-pad-cool'], '50');
    advance(1001); f.frames.shift()();
    assert.equal(ring(f).hidden, true);
    assert.equal(f.$('#chatPad').classList.contains('cooling'), false);
    assert.equal(f.key('e:4').disabled, false);
    const third = f.pad.send('e:4');
    assert.equal(f.calls.length, 2);
    f.accept(1); await third;
  });
});

test('a proven refusal says why; the cooldown still holds', async () => {
  await withClock(async () => {
    const f = fixture(); f.pad.setOpen(true);
    const work = f.pad.send('e:3');
    const refusal = Object.assign(Error('refused'), {status: 422, code: 'EMOTION_BLOCKED', data: {admission: 'refused'}});
    assert.equal(commandAdmissionRefused(refusal), true);
    f.calls[0].reject(refusal); await work;
    assert.equal(f.$('#chatStatus').textContent, '角色目前無法使用表情');
    assert.equal(f.$('#chatPad').classList.contains('cooling'), true);
  });
});

test('not ready: keys disabled and nothing is sent', async () => {
  const f = fixture({ready: false}); f.pad.setOpen(true);
  assert.equal(f.key('e:3').disabled, true);
  void f.pad.send('e:3'); await f.settle();
  assert.equal(f.calls.length, 0);
});

test('hunting hides the action tab and actions in 常用 and refuses an action tap', async () => {
  await withClock(async (advance) => {
    const f = fixture(); f.pad.setOpen(true);
    for (const k of ['m:sit', 'e:3']) {const w = f.pad.send(k); f.accept(f.calls.length - 1); await w; advance(3000);}
    assert.deepEqual(JSON.parse(f.store.get(RECENT_KEY)), ['e:3', 'm:sit']);
    f.tab('action').click();
    assert.equal(f.page('action').hidden, false);
    f.setHunting(true); f.pad.render();
    assert.equal(f.tab('action').hidden, true);
    assert.equal(f.page('action').hidden, true, 'an open action page falls back to RO 表情');
    assert.equal(f.page('emo').hidden, false);
    assert.deepEqual(f.page('recent').querySelectorAll('[data-pad-item]').map(n => n.dataset.padItem), ['e:3']);
    void f.pad.send('m:sit'); await f.settle();
    assert.equal(f.calls.length, 2, 'no action while hunting');
    f.setHunting(false); f.pad.render();
    assert.equal(f.tab('action').hidden, false);
    assert.deepEqual(f.page('recent').querySelectorAll('[data-pad-item]').map(n => n.dataset.padItem), ['e:3', 'm:sit']);
  });
});

test('the pad takes the keyboard place: open blurs the field, the field closes it, text emoji insert', () => {
  const f = fixture();
  f.$('#chatInput').focused = true;
  f.$('#emotionToggle').click();
  assert.equal(f.pad.isOpen(), true);
  assert.equal(f.$('#chatInput').focused, false);
  assert.equal(f.body.classList.contains('chat-pad-open'), true);
  assert.equal(f.$('#emotionToggle').getAttribute('aria-expanded'), 'true');
  // Tabs: icon + aria-label only.
  assert.deepEqual(f.$('#chatPad').querySelectorAll('[data-pad-tab]').map(n => [n.getAttribute('aria-label'), n.textContent]),
    [['常用', ''], ['RO 表情', ''], ['動作', ''], ['文字表情', '']]);
  assert.equal(f.page('emo').querySelectorAll('[data-pad-item]').length, 64);
  assert.equal(f.page('action').querySelectorAll('[data-pad-item]').length, 5);
  f.tab('text').click();
  const emoji = f.page('text').querySelectorAll('[data-emoji]');
  assert.equal(emoji.length, 32);
  emoji.find(n => n.dataset.emoji === '🎉').click();
  assert.equal(f.$('#chatInput').value, '🎉');
  f.$('#chatInput').focus();
  assert.equal(f.pad.isOpen(), false);
  assert.equal(f.body.classList.contains('chat-pad-open'), false);
  f.$('#emotionToggle').click(); f.$('#emotionToggle').click();
  assert.equal(f.$('#chatInput').focused, true, 'the key again brings the keyboard back');
});
