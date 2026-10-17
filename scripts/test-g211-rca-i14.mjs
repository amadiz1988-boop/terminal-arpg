import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source = readFileSync(new URL('../ops/ro-stack/dashboard/voice-message-ui.mjs', import.meta.url), 'utf8');
const start = source.indexOf('async function poll()');
const end = source.indexOf("\nif (typeof document !== 'undefined')", start);
assert.ok(start > 0 && end > start);
function fixture(respond) {
  let hidden = true, reads = 0, renders = 0, gameObserver, pending;
  const rendered = [];
  const game = {classList: {contains: name => name === 'hidden' && hidden}};
  const listeners = new Map();
  const api = runInNewContext(`
    ${source.slice(source.indexOf('const FEATURE_CLOSED'), source.indexOf('const $ ='))}
    function setOpen(value) {open = value;}
    ${source.slice(start, end)}
    ({start, poll, active: () => active, isOpen: () => open});
  `, {
    $: selector => selector === '#game' ? game : null,
    document: {hidden: false, addEventListener: (name, fn) => listeners.set(name, fn)},
    window: {addEventListener() {}}, queueMicrotask,
    MutationObserver: class {
      constructor(fn) {this.fn = fn;}
      observe(node, options) {
        assert.equal(node, game); assert.equal(options.attributeFilter[0], 'class');
        gameObserver = this.fn;
      }
    },
    request: async path => {
      reads++;
      if (respond) return respond(path);
      assert.equal(path, '/api/social/voice-feed');
      if (pending) await pending;
      return {capability: {reason: null}, events: [], cursor: null};
    },
    render(events) {renders++; rendered.push(...events);}, status() {}, rowHidden() {},
    setTimeout: () => assert.fail('voice loading must stay event-driven'),
    setInterval: () => assert.fail('voice loading must stay event-driven'),
  });
  return {...api, reads: () => reads, renders: () => renders, rendered,
    show(value) {hidden = !value; gameObserver?.();},
    resume() {listeners.get('visibilitychange')?.();},
    defer(value) {pending = value;},
  };
}
const flush = () => new Promise(resolve => setImmediate(resolve));

test('I-14 startup, visibility resume and explicit load before authenticated entry send no voice request', async () => {
  const f = fixture(); f.start(); f.resume(); await f.poll(); await flush();
  assert.equal(f.reads(), 0);
});

test('I-14 entry loads once; redundant class mutations and visibility events do not refresh', async () => {
  const f = fixture(); f.start(); f.show(true); await flush();
  assert.equal(f.reads(), 1);
  f.show(true); f.resume(); await flush();
  assert.equal(f.reads(), 1);
  f.show(false); f.resume(); await f.poll();
  assert.equal(f.reads(), 1);
  f.show(true); await flush();
  assert.equal(f.reads(), 2);
});

test('I-14 logout during an in-flight load discards the response', async () => {
  const f = fixture(); let release;
  f.defer(new Promise(resolve => {release = resolve;}));
  f.start(); f.show(true); assert.equal(f.reads(), 1);
  f.show(false); release(); await flush();
  assert.equal(f.renders(), 0);
  assert.equal(f.active(), false);
});

test('R2 re-entry gets its own feed and old success/error/finally cannot alter the new generation', async () => {
  for (const staleError of [false, true]) for (const oldFinishesFirst of [false, true]) {
    const requests = [];
    const f = fixture(path => new Promise((resolve, reject) => requests.push({path, resolve, reject})));
    f.start(); f.show(true);
    f.show(false); f.show(true);
    assert.equal(requests.length, 2, 'B entry reads without waiting for A');
    assert.deepEqual(requests.map(r => r.path), ['/api/social/voice-feed', '/api/social/voice-feed']);
    const finishOld = () => staleError
      ? requests[0].reject(Object.assign(Error('old unauthorized'), {status: 401}))
      : requests[0].resolve({events: ['A'], cursor: 'cursor-A'});
    if (oldFinishesFirst) {
      finishOld(); await flush();
      await f.poll();
      assert.equal(requests.length, 2, 'A finally cannot unlock the pending B request');
    }
    requests[1].resolve({events: ['B'], cursor: 'cursor-B'}); await flush();
    if (!oldFinishesFirst) {finishOld(); await flush();}
    assert.deepEqual(f.rendered, ['B']);
    assert.equal(f.active(), true);
    assert.equal(f.isOpen(), true, 'old errors cannot close the new feed');
    const next = f.poll();
    assert.equal(requests[2].path, '/api/social/voice-feed?cursor=cursor-B');
    requests[2].resolve({events: [], cursor: 'cursor-B'}); await next;
    f.show(true); f.resume(); await flush();
    assert.equal(requests.length, 3, 'no redundant entry refresh');
  }
});
