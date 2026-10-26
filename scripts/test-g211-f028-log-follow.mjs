import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createCombatLog, combatEventLine } from '../ops/ro-stack/dashboard/combat-log-push.mjs';
import { base, events, item, epoch } from './fixtures/g285-combat-frame.mjs';

// roBrowser ChatBox.shouldScrollDownBeforeAdd: measure once BEFORE the new row,
// follow only when the content is shorter than the window or within 5px of the bottom.
// https://github.com/MrAntares/roBrowserLegacy/blob/master/src/UI/Components/ChatBox/ChatBox.js
const TOLERANCE = 5;
const WINDOW = 100;
const ROW = 20;

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const app = read('ops/ro-stack/dashboard/app.js');
function extract(name) {
  const start = app.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  return app.slice(start, app.indexOf('\n}', start) + 2);
}

class Node {
  children = []; dataset = {}; textContent = ''; className = ''; title = '';
  classList = { add() {}, contains: () => false, toggle() {} };
  append(...nodes) { for (const node of nodes) { node.parent = this; this.children.push(node); } }
  insertBefore(node, reference) { node.parent = this; this.children.splice(this.children.indexOf(reference), 0, node); }
  get childElementCount() { return this.children.length; }
  get firstElementChild() { return this.children[0]; }
  get lastElementChild() { return this.children.at(-1); }
  querySelector(selector) { return selector === 'span' ? this.children[1] : null; }
  remove() { this.parent.children.splice(this.parent.children.indexOf(this), 1); }
}

// Layout stand-in for the real #log (.console is overflow:auto). scrollHeight grows with
// the rows; clientHeight stays the window. The decision must be read off these, not a flag.
class LogNode extends Node {
  #scrollTop = 0;
  clientHeight = WINDOW;
  get scrollHeight() { return this.children.length * ROW; }
  // A real overflow:auto box clamps scrollTop to the visible bottom. Without the clamp,
  // setting scrollTop to scrollHeight stays "at the bottom" even after a new row, so a
  // judgement made after the append would still pass.
  get scrollTop() { return this.#scrollTop; }
  set scrollTop(value) {
    const max = Math.max(0, this.scrollHeight - this.clientHeight);
    this.#scrollTop = Math.min(Math.max(0, value), max);
  }
  replaceChildren() { this.children = []; }
}

function rig() {
  const nodes = { '#log': new LogNode(), '#logLatency': new Node(), '#damageFloatLayer': new Node() };
  const c = vm.createContext({
    console, createCombatLog, combatEventLine, URLSearchParams, Date, Promise,
    document: { hidden: false, createElement: () => new Node() },
    performance: { now: () => 1 }, $: key => nodes[key],
  });
  vm.runInContext(read('ops/ro-stack/dashboard/native-log-presentation.js'), c);
  const start = app.indexOf('const nativeLogPresentationState =');
  const presentation = app.slice(start, app.indexOf('function shouldRenderPlayerLog(', start))
    .replace("import('/combat-log-push.mjs?v=g285-v1')", 'Promise.resolve({ createCombatLog, combatEventLine })');
  vm.runInContext(`
    const window = globalThis, authenticated = true, eventLines = [], nativeCombatEventIds = new Set();
    let nativeLogCharacterId = 150001, nativeLogGeneration = 1, nativeLogMap = 'prt_fild08', nativeLogGroup = '';
    let nativeLogSyncedAt = 0, nativeLogOccurredAt = 0, eventCursor = null, gameplayLogCursor = null;
    let gameplayStatusKey = null, nativeCombatEventId = '0', lastEventAt = 0, eventPollFailures = 0;
    const eventClass = () => '', localize = x => x, mapDisplayName = x => x;
    const shouldRenderPlayerLog = () => true;
    const playInterfaceEventSound = () => {}, requestAnimationFrame = fn => fn(), presentCombatEvent = () => {};
    const monsterDisplayName = () => '波利', localizedItemDisplayName = () => '道具';
    const damageAccumulation = { clear() {} };
    ${presentation.replace(
      /const \{[^}]*\} = window\.GhostIslandNativeLog\.createPresentation\(\{/,
      'const __presentation = window.GhostIslandNativeLog.createPresentation({',
    )}
    const { formatLogTime, eventNode, resetNativeLog, updateNativeLogMap,
      renderNativeLogFreshness, renderNativeCombatDelta, renderNativeCombatBatch,
      shouldFollowLog, followLogBottom } = __presentation;
    ${extract('renderEventDelta')}
    this.renderBatch = renderNativeCombatBatch;
    this.renderDelta = renderEventDelta;
    this.changeMap = updateNativeLogMap;
  `, c);
  const log = nodes['#log'];
  return {
    c, log,
    // Same function the combat listener calls (renderNativeCombatBatch). The frame→listener
    // wiring itself stays covered by test-g285-combat-push.mjs.
    pushCombat(cs) {
      c.renderBatch([{ kind: 'event', row: combatRow(cs) }]);
    },
  };
}

function combatRow(cs) {
  return {
    cursor: String(cs), eventId: `${epoch}:${cs}`, id: `combat:${epoch}:${cs}`,
    at: new Date(1760590000000).toISOString(), line: `攻擊 波利 (${cs}) 造成 37 傷害`,
    occurredAt: new Date(1760590000000).toISOString(), map: 'prt_fild08', replay: false,
    charId: 150001,
  };
}

function pinned(log) {
  return log.scrollTop + log.clientHeight >= log.scrollHeight - TOLERANCE;
}
function bottom(log) { return Math.max(0, log.scrollHeight - log.clientHeight); }

test('combat log stays at the bottom when it was already there, and a short log follows too', { timeout: 15000 }, () => {
  const { log, pushCombat } = rig();
  for (let cs = 1; cs <= 8; cs += 1) pushCombat(cs);
  assert.equal(log.childElementCount, 9, 'eight hits plus the group heading');
  assert.ok(pinned(log), 'content shorter than the window still follows');
  log.scrollTop = log.scrollHeight;
  const before = log.scrollTop;
  pushCombat(9);
  assert.equal(log.scrollTop, bottom(log));
  assert.ok(log.scrollTop > before, 'the new row extended the log and the view followed it');
  assert.ok(log.children.some(row => row.dataset?.combatCursor === '9'));
});

test('combat log holds its place when scrolled up, and follows again within 5px', { timeout: 15000 }, () => {
  const { log, pushCombat } = rig();
  for (let cs = 1; cs <= 12; cs += 1) pushCombat(cs);
  assert.ok(log.scrollHeight > log.clientHeight, 'the fixture must actually overflow the window');
  log.scrollTop = 0;
  const parked = log.scrollTop;
  const count = log.childElementCount;
  pushCombat(13);
  assert.equal(log.scrollTop, parked, 'more than 5px from the bottom does not pull the view down');
  assert.equal(log.childElementCount, count + 1);
  assert.ok(log.children.some(row => row.dataset?.combatCursor === '13'), 'the new row is still appended');

  log.scrollTop = log.scrollHeight - log.clientHeight - TOLERANCE;
  assert.ok(pinned(log));
  pushCombat(14);
  assert.equal(log.scrollTop, bottom(log), 'within 5px the next row follows to the bottom');
  assert.ok(log.children.some(row => row.dataset?.combatCursor === '14'));
});

test('one pixel past 5px stays put, and the 220-row cap still drops the oldest', { timeout: 15000 }, () => {
  const { log, pushCombat } = rig();
  for (let cs = 1; cs <= 12; cs += 1) pushCombat(cs);
  log.scrollTop = log.scrollHeight - log.clientHeight - (TOLERANCE + 1);
  const parked = log.scrollTop;
  pushCombat(13);
  assert.equal(log.scrollTop, parked, '6px from the bottom is not following');

  const fresh = rig();
  for (let cs = 1; cs <= 230; cs += 1) fresh.pushCombat(cs);
  assert.equal(fresh.log.childElementCount, 220, 'the row cap is unchanged');
  assert.equal(fresh.log.firstElementChild.dataset?.combatCursor, '11', 'the oldest rows, heading included, are the ones dropped');
  assert.ok(!fresh.log.children.some(row => row.dataset?.combatCursor === '1'));
  assert.ok(fresh.log.children.some(row => row.dataset?.combatCursor === '230'));
  assert.ok(pinned(fresh.log), 'filling past the cap while following still ends at the bottom');
});

test('a log stand-in that reports no window height keeps following, same as before', { timeout: 15000 }, () => {
  const { log, pushCombat } = rig();
  log.clientHeight = 0;
  for (let cs = 1; cs <= 12; cs += 1) pushCombat(cs);
  log.scrollTop = 0;
  pushCombat(13);
  assert.equal(log.scrollTop, bottom(log), 'no measured window is not "scrolled up"');
});

test('text log (renderEventDelta) uses the same follow rule', { timeout: 15000 }, () => {
  const { c, log } = rig();
  const lines = index => [`位置切換：普隆德拉野外 ${index}`];
  for (let i = 1; i <= 8; i += 1) c.renderDelta(lines(i));
  assert.ok(pinned(log));
  log.scrollTop = log.scrollHeight;
  c.renderDelta(lines(9));
  assert.equal(log.scrollTop, bottom(log));

  for (let i = 10; i <= 12; i += 1) c.renderDelta(lines(i));
  assert.ok(log.scrollHeight > log.clientHeight);
  log.scrollTop = 0;
  c.renderDelta(lines(13));
  assert.equal(log.scrollTop, 0, 'scrolled up: the text log does not jump');
  assert.ok([...log.children].some(row => row.children?.[1]?.textContent?.includes('13')));

  log.scrollTop = log.scrollHeight - log.clientHeight - TOLERANCE;
  c.renderDelta(lines(14));
  assert.equal(log.scrollTop, bottom(log), 'back within 5px: the text log follows again');
});

test('a map-change row uses the same follow rule, and the next combat row still follows', { timeout: 15000 }, () => {
  const { c, log, pushCombat } = rig();
  for (let cs = 1; cs <= 12; cs += 1) pushCombat(cs);
  assert.ok(log.scrollHeight > log.clientHeight);
  log.scrollTop = log.scrollHeight;
  const rows = log.childElementCount;
  c.changeMap('prt_fild07');
  assert.equal(log.childElementCount, rows + 1, 'the map-change row is appended');
  assert.ok([...log.children].some(row => row.children?.[1]?.textContent?.includes('位置切換')));
  assert.equal(log.scrollTop, bottom(log), 'already at the bottom: the map row follows');
  pushCombat(13);
  assert.equal(log.scrollTop, bottom(log), 'the next combat row still follows after the map row');

  log.scrollTop = 0;
  const parked = log.scrollTop;
  const held = log.childElementCount;
  c.changeMap('prt_fild06');
  assert.equal(log.scrollTop, parked, 'scrolled up: the map row does not pull the view down');
  assert.equal(log.childElementCount, held + 1);
  pushCombat(14);
  assert.equal(log.scrollTop, parked, 'scrolled up: the next combat row stays put too');
});
