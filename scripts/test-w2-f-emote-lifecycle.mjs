import test from 'node:test';
import assert from 'node:assert/strict';
import {mountEmotePicker} from '../ops/ro-stack/dashboard/chat-emotes.mjs';
import {EMOTION_CATALOG} from '../ops/ro-stack/dashboard/emotion-contract.mjs';
import {commandAdmissionRefused} from '../ops/ro-stack/dashboard/command-post.mjs';

function element() {
  const classes = new Set();
  const node = {children: [], dataset: {}, textContent: '', scrollHeight: 0,
    append(...items) {this.children.push(...items);},
    replaceChildren(...items) {this.children = items;},
    setAttribute() {}, remove() {}, focus() {},
    querySelector(selector) {return selector === '.chat-empty' ? null : this.message ??= {textContent: ''};},
    querySelectorAll() {return [];}};
  node.classList = {contains: key => classes.has(key), add: key => classes.add(key),
    remove: key => classes.delete(key), toggle: (key, on) => on ? classes.add(key) : classes.delete(key)};
  return node;
}
function fixture() {
  const nodes = new Map(), pending = new Map(), calls = [], tracked = [], order = [];
  let owner = 1, serial = 0;
  const $ = key => {if (!nodes.has(key)) nodes.set(key, element()); return nodes.get(key);};
  const picker = mountEmotePicker({$, doc: {createElement: element},
    show: (node, on) => node.classList.toggle('hidden', !on), pendingChatRows: pending,
    randomUUID: () => `11111111-2222-4333-8444-${String(++serial).padStart(12, '0')}`,
    socialNode: element, errorText: code => code,
    scope: () => {const captured = owner; return {isCurrent: () => captured > 0 && owner === captured};},
    trackChatCommand: (id, fail, scope) => {order.push('observe'); tracked.push({id, fail, scope});},
    state: () => ({capabilities: {emotion: {outbound: true, inbound: true}},
      transportReady: true, prerequisites: true, characterName: 'fixture'}),
    api: (url, options) => {
      order.push('post');
      return new Promise((resolve, reject) => calls.push({url, options, resolve, reject}));
    }});
  return {picker, $, pending, calls, tracked, order, changeOwner: value => {owner = value;},
    send: () => picker.send(EMOTION_CATALOG[0]),
    accept: index => calls[index].resolve({commandId: JSON.parse(calls[index].options.body).commandId})};
}

test('emote registers the original command before acceptance and uses command transport', async () => {
  const f = fixture(), work = f.send();
  try {
    assert.deepEqual(f.order, ['observe', 'post']);
    assert.equal(f.calls[0].url, '/api/social');
    assert.equal(f.calls[0].options.command, true);
    assert.equal(f.calls[0].options.isCurrent, f.tracked[0].scope.isCurrent);
    assert.deepEqual(JSON.parse(f.calls[0].options.body), {
      action: 'emotion', emotionId: EMOTION_CATALOG[0].id, commandId: f.tracked[0].id});
  } finally {f.accept(0); await work;}
});

for (const failure of [
  {status: 0}, {status: 503}, {status: 409, acceptanceUnknown: true},
  ...[200, 401, 403, 404, 409, 422, 429].map(status => ({status, code: 'NON_JSON_RESPONSE'})),
  {status: 422, acceptanceUnknown: true, data: {admission: 'refused'}},
  {status: 422, data: {code: 'EMOTION_BLOCKED'}},
]) test(`emote unknown acceptance ${JSON.stringify(failure)} retains the original observer and row`, async () => {
  const f = fixture(), work = f.send();
  f.calls[0].reject(Object.assign(Error('lost'), failure)); await work;
  assert.equal(f.tracked.length, 1);
  assert.equal(f.pending.size, 1);
  assert.equal(f.pending.get(f.tracked[0].id).classList.contains('error'), false);
  assert.match(f.$('#chatStatus').textContent, /確認|未定/);
  assert.equal(f.calls.length, 1);
});

test('foreign acceptance cannot fail or redirect the original emote', async () => {
  const f = fixture(); f.picker.setOpen(true);
  const work = f.send();
  f.calls[0].resolve({commandId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'}); await work;
  assert.equal(f.tracked.length, 1);
  assert.equal(f.pending.size, 1);
  assert.equal(f.pending.get(f.tracked[0].id).classList.contains('error'), false);
  assert.equal(f.$('#chatStatus').textContent, '結果確認中');
  assert.equal(f.$('#emotionPalette').classList.contains('hidden'), false);
  assert.equal(f.calls.length, 1);
});

test('terminal rejection before acceptance is not overwritten by the late acknowledgement', async () => {
  const f = fixture(), work = f.send();
  try {
    assert.equal(f.tracked.length, 1, 'the push observer must exist before POST returns');
    f.tracked[0].fail('EMOTION_RATE_LIMITED');
    assert.equal(f.pending.size, 0);
    assert.equal(f.$('#chatStatus').textContent, '表情使用過快，請稍候再送');
  } finally {f.accept(0); await work;}
  assert.equal(f.$('#chatStatus').textContent, '表情使用過快，請稍候再送');
});

for (const reject of [false, true]) test(`old emote ${reject ? 'catch' : 'success'} cannot change a new owner's screen`, async () => {
  const f = fixture(), work = f.send();
  f.changeOwner(2); f.$('#chatStatus').textContent = 'new owner'; f.picker.setOpen(true);
  if (reject) f.calls[0].reject(Object.assign(Error('EMOTION_BLOCKED'), {status: 422}));
  else f.accept(0);
  await work;
  assert.equal(f.$('#chatStatus').textContent, 'new owner');
  assert.equal(f.$('#emotionPalette').classList.contains('hidden'), false);
  assert.equal(f.pending.size, 1);
});

test('old emote callback cannot remove a replacement pending row', async () => {
  const f = fixture(), work = f.send(); f.accept(0); await work;
  const tracked = f.tracked[0], replacement = element();
  f.pending.set(tracked.id, replacement); f.$('#chatStatus').textContent = 'replacement';
  tracked.fail('EMOTION_BLOCKED');
  assert.equal(f.pending.get(tracked.id), replacement);
  assert.equal(replacement.classList.contains('error'), false);
  assert.equal(f.$('#chatStatus').textContent, 'replacement');
});

test('old finally cannot unlock a newer in-flight emote', async () => {
  const f = fixture(), first = f.send(); f.changeOwner(2);
  const second = f.send(); let third;
  try {
    assert.equal(f.calls.length, 2, 'a new owner is not held by the old scope');
    f.accept(0); await first;
    third = f.send();
    assert.equal(f.calls.length, 2, 'old finally must not release the new scope');
  } finally {for (let i = 0; i < f.calls.length; i++) f.accept(i); await Promise.all([first, second, third]);}
});

test('an invalid owner cannot create a pending row or start observing or posting', async () => {
  const f = fixture(); f.changeOwner(0);
  const work = f.send();
  try {
    assert.equal(f.calls.length, 0);
    assert.equal(f.tracked.length, 0);
    assert.equal(f.pending.size, 0);
  } finally {for (let i = 0; i < f.calls.length; i++) f.accept(i); await work;}
});

test('duplicate tap is single-flight and a proven refusal clears only its own row', async () => {
  const f = fixture(), first = f.send(), second = f.send();
  assert.equal(f.calls.length, 1);
  const refusal = Object.assign(Error('refused'), {status: 422, code: 'EMOTION_BLOCKED', data: {admission: 'refused'}});
  assert.equal(commandAdmissionRefused(refusal), true);
  f.calls[0].reject(refusal);
  await Promise.all([first, second]);
  assert.equal(f.pending.size, 0);
  assert.equal(f.$('#chatStatus').textContent, '角色目前無法使用表情');
});

test('a feed-confirmed emote is not put back into waiting by late acceptance', async () => {
  const f = fixture(), work = f.send();
  f.pending.clear(); f.$('#chatStatus').textContent = 'feed confirmed';
  f.accept(0); await work;
  assert.equal(f.pending.size, 0);
  assert.equal(f.$('#chatStatus').textContent, 'feed confirmed');
});
