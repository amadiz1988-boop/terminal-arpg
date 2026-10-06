import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';

const app = fs.readFileSync('ops/ro-stack/dashboard/app.js', 'utf8').replaceAll('\r\n', '\n');
const renderers = source => source.slice(source.indexOf('function renderEventDelta('), source.indexOf('function renderGameplayLogDelta('));
const block = app.slice(app.indexOf('// ---- 奧丁之眼 (rift viewer)'), app.indexOf('// 奧丁之眼 mounts once'));
const fact = (n, line = 'You attack Monster 波利 (1) (Dmg: 5)') => ({ cursor: String(n), eventId: `123e4567-e89b-42d3-a456-426614174000:${n}`, id: `combat:123e4567-e89b-42d3-a456-426614174000:${n}`, at: '2026-09-30T00:00:00Z', line });
function harness(delayFor = () => 900) {
  const rows = [], sounds = [], pictures = [], timers = new Map(), listeners = new Map();
  let clock = 0, seq = 0, opened = false, resets = 0;
  const log = { append: row => rows.push(row), replaceChildren: () => rows.splice(0), get childElementCount() { return rows.length; }, scrollHeight: 1 };
  const document = { hidden: false, querySelector: () => ({ classList: { add() {} } }),
    addEventListener: (name, fn) => { if (!listeners.has(name)) listeners.set(name, []); listeners.get(name).push(fn); }, querySelectorAll: () => [] };
  const context = { document, window: { addEventListener: document.addEventListener }, nativeCombatEventId: '0', nativeCombatEventIds: new Set(), eventLines: [],
    damageAccumulation: new Map(), lastState: null, performance: { now: () => clock }, lastEventAt: 0,
    $: selector => selector === '#log' ? log : { replaceChildren() {}, textContent: '' },
    shouldRenderPlayerLog: () => true, eventNode: line => ({ line }), playInterfaceEventSound: line => sounds.push(line),
    presentCombatEvent() {}, requestAnimationFrame: fn => fn(),
    setTimeout: (fn, ms) => { timers.set(++seq, { fn, at: clock + ms }); return seq; }, clearTimeout: id => timers.delete(id),
    roRiftSources: { createPushSource: () => ({ pushLines: lines => pictures.push(...lines), pushEvents: events => pictures.push(...events.map(e => e.line)), pushLive() {}, pushPosition() {} }) },
    roRiftViewer: { createRiftViewer: options => ({ isOpen: () => opened, delay: () => 900, delayFor: serverMs => delayFor(serverMs), getTheme: () => 'c', setTheme: k => k,
      close() { opened = false; options.onClose?.(); }, reset() { resets++; }, setSource() { resets++; } }) },
  };
  vm.createContext(context); vm.runInContext(renderers(app) + '\n' + block + '\nensureOdinEye();', context);
  return { context, rows, sounds, pictures, timers, open: () => { opened = true; }, close: () => vm.runInContext('odinEye.close()', context),
    event: name => { for (const fn of listeners.get(name) ?? []) fn(); },
    tick(ms) { clock += ms; for (const [id, timer] of [...timers]) if (timer.at <= clock) { timers.delete(id); timer.fn(); } },
    resets: () => resets };
}

test('900ms boundary and overlap/same-batch duplicate IDs deliver each fact once', () => {
  const h = harness(); h.open();
  h.context.renderNativeCombatDelta([fact(1), fact(1), fact(2)]);
  h.context.renderNativeCombatDelta([fact(2), fact(3)]);
  assert.equal(h.pictures.length, 3);
  h.tick(899); assert.equal(h.rows.length, 0); assert.equal(h.sounds.length, 0);
  h.tick(1); assert.equal(h.rows.length, 3); assert.equal(h.sounds.length, 3);
  h.tick(2000); assert.equal(h.rows.length, 3); assert.equal(h.timers.size, 0);
});
test('close drains old native facts before newer immediate facts, without lost cursor events', () => {
  const h = harness(); h.open(); h.context.renderNativeCombatDelta([fact(1)]); h.close();
  h.context.renderNativeCombatDelta([fact(2)]); h.tick(900);
  assert.equal(h.rows.length, 2); assert.equal(h.sounds.length, 2); assert.equal(h.timers.size, 0);
});
test('reset discards pending old lines and facts, resets visual dedup and accepts the new stream', () => {
  const h = harness(); h.open(); h.context.renderEventDelta(['old line']); h.context.renderNativeCombatDelta([fact(1)]);
  h.context.renderNativeCombatDelta([], true); h.tick(900);
  assert.equal(h.rows.length, 0); assert.equal(h.sounds.length, 0); assert.equal(h.timers.size, 0);
  assert.ok(h.resets() > 0);
  h.context.renderNativeCombatDelta([fact(1)]); h.tick(900);
  assert.equal(h.rows.length, 1); assert.equal(h.pictures.length, 3);
});
test('closed LOG preserves two distinct identical text lines; reopen does not replay old events', () => {
  const h = harness(); h.context.renderEventDelta(['same', 'same']);
  assert.equal(h.rows.length, 2); assert.equal(h.sounds.length, 2);
  h.open(); h.context.renderNativeCombatDelta([fact(1)]); h.tick(900); h.close(); h.open();
  h.context.renderNativeCombatDelta([fact(1)]); h.tick(900);
  assert.equal(h.rows.length, 3); assert.equal(h.pictures.length, 1);
});
for (const event of ['visibilitychange', 'pagehide']) test(`${event} drains LOG once and clears deferred timers`, () => {
  const h = harness(); h.open(); h.context.renderNativeCombatDelta([fact(1)]);
  h.context.document.hidden = true; h.event(event);
  assert.equal(h.timers.size, 0); assert.equal(h.rows.length, 1);
  h.event(event); h.tick(900); assert.equal(h.rows.length, 1); assert.equal(h.sounds.length, 1);
});
test('same tab transition hook closes observation without a new observer or network request', () => {
  assert.match(app, /if\s*\(button\.dataset\.tab !== 'hunt'\) odinEye\?\.close\(\)/);
  assert.doesNotMatch(block, /createLiveSource|fetch\(|WebSocket|EventSource/);
});
test('invalid native events cannot become visual facts', () => {
  const h = harness(); h.open();
  h.context.renderNativeCombatDelta([{ ...fact(1), id: 'wrong' }, { ...fact(2), cursor: 'bad' }, { ...fact(3), at: '' }]);
  h.tick(900); assert.equal(h.rows.length, 0); assert.equal(h.pictures.length, 0);
});
test('conflicting IDs at the same cursor follow the frozen renderer admission order', () => {
  const h = harness(); h.open(); const conflicting = { ...fact(2), cursor: '1' };
  h.context.renderNativeCombatDelta([fact(1), conflicting]); h.tick(900);
  assert.equal(h.rows.length, 1); assert.equal(h.pictures.length, 1);
});
test('frozen LOG renderer bodies remain identical to the accepted input parent', () => {
  const base = execFileSync('git', ['show', '86430f46d8ca3623af22688beeccb2277c2cf7f5:ops/ro-stack/dashboard/app.js'], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }).replaceAll('\r\n', '\n');
  assert.equal(renderers(app), renderers(base));
});
test('push source repeated start/stop owns at most one timer and no network', () => {
  const active = new Set(); let seq = 0;
  const context = vm.createContext({ setInterval: () => { active.add(++seq); return seq; }, clearInterval: id => active.delete(id) });
  vm.runInContext(fs.readFileSync('ops/ro-stack/dashboard/rift-viewer/rift-sources.js', 'utf8'), context);
  const source = context.roRiftSources.createPushSource(), sink = { status() {} };
  source.start(sink); source.start(sink); assert.equal(active.size, 1);
  source.stop(); source.stop(); assert.equal(active.size, 0); assert.equal(source.isRunning(), false);
});

test('server-timed facts keep their spacing and never release out of cursor order', () => {
  // delayFor models the rift's server clock: later facts may map to shorter waits after a
  // faster delivery is observed; LOG release times must still never go backwards.
  const waits = [900, 1400, 1100];
  let call = 0;
  const h = harness(() => waits[call++]);
  h.open();
  h.context.renderNativeCombatDelta([fact(1), fact(2), fact(3)]);
  h.tick(900); assert.equal(h.rows.length, 1);
  h.tick(499); assert.equal(h.rows.length, 1);
  h.tick(1); assert.deepEqual(h.rows.map(row => row.line).length, 3);
  assert.equal(h.timers.size, 0);
});
