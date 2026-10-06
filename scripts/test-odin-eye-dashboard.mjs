import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

// Dashboard integration contract for 奧丁之眼: the LOG renderers stay the
// frozen originals; while the eye is open the same call is released once,
// after the eye's delay, and the eye receives each line / ledger fact once.
const app = (await readFile('ops/ro-stack/dashboard/app.js', 'utf8')).replaceAll('\r\n', '\n');
const html = await readFile('ops/ro-stack/dashboard/index.html', 'utf8');
const block = app.slice(app.indexOf('// ---- 奧丁之眼 (rift viewer)'), app.indexOf('// 奧丁之眼 mounts once'));

function harness() {
  const calls = [];
  const pushed = [];
  const timers = [];
  const context = {
    calls, pushed, timers,
    lastState: null,
    nativeCombatEventIds: new Set(['old']),
    nativeCombatEventId: '0',
    performance: { now: () => 0 },
    document: { querySelector: () => ({ classList: { add() {} } }), addEventListener() {} },
    window: { addEventListener() {} },
    $: () => null,
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout() {},
    globalThis: {},
  };
  context.globalThis.roRiftSources = {
    createPushSource: () => ({ pushLines: (lines) => pushed.push(...lines), pushEvents: (events) => pushed.push(...events.map((e) => e.line)), pushLive() {}, pushPosition() {} }),
  };
  let open = false;
  context.globalThis.roRiftViewer = {
    createRiftViewer: () => ({ isOpen: () => open, delay: () => 900, delayFor: () => 900, getTheme: () => 'c', setTheme: (k) => k, reset() {} }),
  };
  vm.createContext(context);
  vm.runInContext('function renderEventDelta(lines, reset = false) { calls.push(["lines", lines.length, reset]); }\n' +
    'function renderNativeCombatDelta(events, reset = false) { calls.push(["native", events.length, reset]); }\n' +
    block + '\nensureOdinEye();', context);
  return { context, setOpen: (value) => { open = value; } };
}

test('closed eye leaves the LOG immediate and untouched', () => {
  const { context } = harness();
  context.renderEventDelta(['You attack Monster Poring (1) (Dmg: 5)'], false);
  context.renderNativeCombatDelta([{ eventId: 'a', line: 'x' }], false);
  assert.deepEqual(JSON.parse(JSON.stringify(context.calls)), [['lines', 1, false], ['native', 1, false]]);
  assert.equal(context.timers.length, 0);
  assert.equal(context.pushed.length, 0);
});

test('open eye feeds each fact once and releases each LOG fact at its own server-timed delay', () => {
  const { context, setOpen } = harness();
  setOpen(true);
  const event = { cursor: '1', eventId: '123e4567-e89b-42d3-a456-426614174000:1',
    id: 'combat:123e4567-e89b-42d3-a456-426614174000:1', at: '2026-09-30T00:00:00Z', line: 'hit' };
  context.renderEventDelta(['l1', 'l2'], false);
  context.renderNativeCombatDelta([{ eventId: 'old', line: 'seen' }, event], false);
  context.renderNativeCombatDelta([event], false);
  assert.deepEqual([...context.pushed], ['l1', 'l2', 'hit']);
  assert.equal(context.calls.length, 0);
  assert.deepEqual(context.timers.map((timer) => timer.ms), [900, 900]);
  for (const timer of context.timers) timer.fn();
  assert.deepEqual(JSON.parse(JSON.stringify(context.calls)), [['lines', 2, false], ['native', 1, false]]);
});

test('resets bypass the eye so the LOG clears at once', () => {
  const { context, setOpen } = harness();
  setOpen(true);
  context.renderEventDelta([], true);
  context.renderNativeCombatDelta([], true);
  assert.deepEqual(JSON.parse(JSON.stringify(context.calls)), [['lines', 0, true], ['native', 0, true]]);
});

test('frozen LOG renderers are not edited by the integration', () => {
  assert.equal((app.match(/function renderEventDelta\(lines, reset = false\) \{/g) ?? []).length, 1);
  assert.equal((app.match(/function renderNativeCombatDelta\(events, reset = false\) \{/g) ?? []).length, 1);
});

test('index.html loads the rift before app.js and offers the theme in System', () => {
  const rift = html.indexOf('/rift-viewer/rift-viewer.js');
  const appScript = html.indexOf('src="/app.js');
  assert.ok(html.indexOf('/rift-viewer/rift-core.js') > 0 && rift > 0 && rift < appScript);
  assert.match(html, /<select id="odinEyeTheme">\s*<option value="c">星空符文<\/option>/);
});
