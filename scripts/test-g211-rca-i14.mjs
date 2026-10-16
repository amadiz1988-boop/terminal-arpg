import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source = readFileSync(new URL('../ops/ro-stack/dashboard/voice-message-ui.mjs', import.meta.url), 'utf8');
const start = source.indexOf('async function poll()');
const end = source.indexOf("\nif (typeof document !== 'undefined')", start);
assert.ok(start > 0 && end > start);
function fixture() {
  let hidden = true, reads = 0, renders = 0, gameObserver, pending;
  const game = {classList: {contains: name => name === 'hidden' && hidden}};
  const listeners = new Map();
  const api = runInNewContext(`
    let cursor = null, open = false, pendingVoiceId = null, active = false, inFlight = false;
    const rows = new Map(), FEATURE_CLOSED = new Set(['VOICE_NATIVE_UNVERIFIED']);
    ${source.slice(start, end)}
    ({start, poll, active: () => active});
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
      reads++; assert.equal(path, '/api/social/voice-feed');
      if (pending) await pending;
      return {capability: {reason: null}, events: [], cursor: null};
    },
    setOpen() {}, render() {renders++;}, status() {}, rowHidden() {},
    setTimeout: () => assert.fail('voice loading must stay event-driven'),
    setInterval: () => assert.fail('voice loading must stay event-driven'),
  });
  return {...api, reads: () => reads, renders: () => renders,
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
