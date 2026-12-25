// G8L-211 fix6: real app handlers + command bus/C8; deterministic timers, no runtime or state reads.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { randomUUID } from 'node:crypto';
import {runClassicAppInContext} from './lib/classic-app-fixture.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';
export {harness, accept, flush};
const dash = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const read = name => readFileSync(new URL(name, dash), 'utf8');
const app = playerPageSource();
function between(source, start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, start); return source.slice(a, b);
}
const fn = name => { const a = app.indexOf(`function ${name}(`); assert.ok(a >= 0, name); return app.slice(a, app.indexOf('\n}', a) + 2); };
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve)); };
const base = () => ({ str: 1, agi: 1, vit: 1, int: 1, dex: 1, luk: 1, statusPoint: 100,
  domainRevisions: { stat: 1 }, skillPoint: 3, skills: [{ id: 1, level: 1 }, { id: 2, level: 4 }] });
function harness() {
  const timers = new Map(), nodes = new Map(), listeners = new Map(), requests = [], reads = [], refreshes = [], ui = [];
  let timerId = 0, taken = false;
  const node = key => { if (!nodes.has(key)) nodes.set(key, { textContent: '', classList: { toggle() {} } }); return nodes.get(key); };
  const c = {
    console, AbortController, crypto: { randomUUID }, performance,
    addEventListener: (type, fn) => { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn); },
    setTimeout: (fn, ms) => { const id = ++timerId; timers.set(id, { fn, ms }); return id; }, clearTimeout: id => timers.delete(id),
    setInterval() {}, clearInterval() {}, $: node,
    statCost: value => 2 + Math.floor((value - 1) / 10),
    characterCommandMeta: () => ({ commandId: randomUUID() }),
    beginExperienceTrace: () => null, markExperienceRequest() {}, markExperienceResponse() {}, markExperienceAuthoritative() {}, settleExperienceTrace() {},
    stopStatHold() {}, refresh: () => refreshes.push('full'),
    authoritativePositionOf: () => null, nonConsumableTravelItemIds: new Set(), localizedItemDisplayName: item => item.name, inventoryMatchesIdentity: (a, b) => a.id === b.id,
    pendingItemCommands: new Map(), optimisticItemActions: new Map(), setItemActionNotice: text => node('#itemNotice').textContent = text,
    setInventory() {}, setEquipment() {}, itemEquipmentEntry: item => item, equippedItemEntries: () => [],
    setCharacter: (character, derived) => { ui.push({ character: structuredClone(character), derived: structuredClone(derived) }); c.project(character, derived); },
    api: (path, options = {}) => new Promise((resolve, reject) => requests.push({ path, options, body: options.body ? JSON.parse(options.body) : null, resolve, reject })),
    stateStreamSession: { isTaken: () => taken, markTaken: () => { taken = true; }, takeOver: () => { taken = false; } },
    stateDeltaClient: null, // Command-only fixture has no Native stream; real release is exercised by skill-family browser cases.
    stateStreamWaiting: { cancel() {} }, closeStateStream() {}, stateStreamResubscribe: null, connectionLock: null,
    closeCombatStream() {}, afkLabelHold: null, streamWatchdog: null, showStateStreamTaken() {},
    window: { dispatchEvent() {} }, Event: class {}, applyWebExperienceTelemetry() {}, flushWebExperienceTelemetry() {},
    reportWebPresence: async () => {}, ObservationInterest: { NO_WEB: 'NO_WEB' }, location: { reload() {} },
  };
  c.globalThis = c;
  runInNewContext(read('item-optimistic.js'), c);
  loadDashboardCore({files: ['state-delta', 'state-delta-view'], autoRequires: false, context: c});
  if (existsSync(new URL('command-tracking.js', dash))) loadDashboardCore({files: ['command-tracking'], context: c});
  loadDashboardCore({files: ['state-delta-commands'], autoRequires: false, context: c});
  runClassicAppInContext(`let lastState = { character: { charId: 7 }, derived: ${JSON.stringify(base())} };
    let authenticated = true;
    ${between(app, 'const characterBaseStatKeys', '\nfunction characterCommandMeta')}
    ${between(app, 'let statHoldDelay =', '\nfunction stopStatHold()')}
    ${fn('stateStreamTakenOver')}
    ${between(app, "$('#logout').onclick =", '\ndocument.querySelectorAll')}
    ${between(app, "$('#skillList').onclick =", "\n$('#firstJobChoices').onclick")}
    this.project = statDisplayDerived;
    this.add = addStatusPoint;
    this.pendingIntents = () => statCommandQueue.length;
    this.state = () => lastState;
    this.change = charId => { lastState = { character: { charId }, derived: ${JSON.stringify(base())} }; renderStatQueueProjection(); };
    this.push = derived => { lastState = mergeDashboardState(lastState, { derived }, 'test-push'); renderStatQueueProjection(); };
    this.take = stateStreamTakenOver;
    const pushedStateWaiters = new Set(); let worldMapTravelLifetime = new AbortController();
    ${fn('pushedPlayerView')}
    async ${fn('waitForWorldMapAuthority')}
    this.worldWait = waitForWorldMapAuthority; this.worldWaiters = pushedStateWaiters;
    async ${fn('confirmItemAction')}
    this.itemConfirm = confirmItemAction;
  `, c, app);
  const bus = c.StateDelta.commands;
  const replay = c.StateDelta.createCommandReplay({ bus, charId: () => c.state().character.charId,
    read: async (cid, id) => { reads.push([cid, id]); const request = requests.find(r => r.body?.commandId === id);
      return { commandId: id, charId: cid, status: 'CONFIRMED',
        ...(request?.path === '/api/status-point' ? { action: 'allocate_stat_point', receipt: { stat: request.body.stat, value: 2, points: 98, applied: 1 } } : {}) }; } });
  return { c, bus, replay, timers, nodes, node, requests, reads, refreshes, ui,
    emit(type, event = {}) { for (const fn of listeners.get(type) ?? []) fn(event); },
    fire(ms) { const fired = [...timers].filter(([, value]) => value.ms === ms); for (const [id, value] of fired) { timers.delete(id); value.fn(); } return fired.length; },
    skill() { const button = { dataset: { skillId: '1' }, disabled: false }; return { button, done: node('#skillList').onclick({ target: { closest: () => button } }) }; },
    deliver(id, status, extra = {}) { bus.deliver({ command: { commandId: id, charId: 7, status, ...extra } }); },
    confirm(id, extra = {}) { const request = requests.find(r => r.body?.commandId === id);
      const receipt = { stat: request.body.stat, value: 2, points: 98, applied: 1 };
      bus.deliver({ command: { commandId: id, charId: 7, action: 'allocate_stat_point',
        status: 'CONFIRMED', receipt, ...extra } }); },
  };
}
function accept(h, i = 0) { const r = h.requests[i]; r.resolve({ commandId: r.body.commandId, accepted: true,
  command: { commandId: r.body.commandId, charId: 7, status: 'QUEUED' } }); return r.body.commandId; }

test('M3 register original stat command before POST resolves; C8 reconnect reads that id once, no extra POST/full read', async () => {
  const h = harness(), done = h.c.add('str'), id = h.requests[0].body.commandId;
  assert.deepEqual([...h.bus.pending()], [id], 'original command must be watched even while POST is pending');
  assert.equal(h.bus.charOf(id), 7);
  accept(h); await flush();
  h.c.push({ str: 2, statusPoint: 98, domainRevisions: { stat: 2 } });
  assert.equal(h.c.pendingIntents(), 1, 'delta alone cannot settle an unknown command');
  h.replay.opened(); assert.equal(h.replay.full({ epoch: 'reconnected' }), 1); await flush();
  assert.equal((await done).accepted, true);
  assert.deepEqual(h.reads, [[7, id]]); assert.equal(h.replay.full({ epoch: 'reconnected' }), 0);
  assert.equal(h.c.pendingIntents(), 0); assert.equal(h.requests.length, 1); assert.equal(h.refreshes.length, 0);
});

test('M3 deadline and UNCERTAIN preserve exact observer through temporary reconnect until rejection', async () => {
  const h = harness(), done = h.c.add('str'), id = accept(h); await flush();
  h.deliver(id, 'ACCEPTED', { reasonCode: 'RUNTIME_RESTARTED_RESULT_UNKNOWN' }); await flush();
  assert.deepEqual([...h.bus.pending()], [id]);
  assert.equal(h.fire(15000), 1); await flush();
  assert.deepEqual([...h.bus.pending()], [id]); assert.equal(h.timers.size, 0);
  assert.match(h.node('#statNotice').textContent, /結果確認中/);
  assert.equal(h.c.state().derived.str, 1, 'projection must not write authoritative base');
  h.deliver(id, 'REJECTED', { reasonCode: 'insufficient_points' }); await flush();
  assert.equal((await done).accepted, false); assert.equal(h.c.pendingIntents(), 0);
  assert.equal(h.requests.length, 1); assert.equal(h.refreshes.length, 0); assert.equal(h.timers.size, 0);
});

test('M3 terminal push before HTTP ACK remains confirmed after queued ACK and settles on delta', async () => {
  const h = harness(), done = h.c.add('str'), id = h.requests[0].body.commandId;
  h.confirm(id); await flush(); accept(h); await flush();
  h.c.push({ str: 2, statusPoint: 98, domainRevisions: { stat: 2 } }); await flush();
  assert.equal(h.c.pendingIntents(), 0, 'queued HTTP must not downgrade terminal result');
  assert.equal((await done).accepted, true); assert.equal(h.timers.size, 0);
});

for (const afterDeadline of [false, true]) for (const exit of ['character', 'taken', 'logout']) {
  test(`scope ${exit} ${afterDeadline ? 'after' : 'before'} deadline aborts stat and skill observers, settles promises, ignores same-character late rows`, async () => {
    const h = harness(), stat = h.c.add('str'), statId = accept(h), skill = h.skill(), skillId = accept(h, 1); await flush();
    assert.equal(h.bus.pending().length, 2);
    if (afterDeadline) { h.fire(15000); await flush(); assert.equal(h.bus.pending().length, 2); }
    if (exit === 'character') { h.c.change(8); h.c.change(7); }
    else if (exit === 'taken') h.c.take();
    else { void h.node('#logout').onclick(); await flush(); }
    await flush();
    assert.equal(h.bus.pending().length, 0, 'cancel must unwatch immediately, not merely guard side effects');
    assert.equal(h.c.pendingIntents(), 0); assert.equal(h.timers.size, 0);
    assert.equal((await stat).accepted, false); await skill.done;
    const before = JSON.stringify(h.c.state()), notice = h.node('#skillNotice').textContent;
    h.deliver(statId, 'CONFIRMED'); h.deliver(skillId, 'REJECTED', { reasonCode: 'DENIED' }); await flush();
    assert.equal(JSON.stringify(h.c.state()), before); assert.equal(h.node('#skillNotice').textContent, notice);
    assert.equal(h.refreshes.length, 0);
  });
}

for (const status of ['CONFIRMED', 'REJECTED', 'CANCELLED', 'FAILED']) for (const late of [false, true]) {
  test(`M4 skill ${status} ${late ? 'late' : 'immediate'} uses pushed fields only, no full refresh or extra request`, async () => {
    const h = harness(), skill = h.skill(), id = accept(h); await flush();
    if (late) { assert.equal(h.fire(15000), 1); await flush(); assert.equal(h.node('#skillNotice').textContent, '結果確認中'); }
    h.c.push({ skillPoint: 1, skills: [{ id: 1, level: 2 }, { id: 2, level: 5 }], hp: 77 });
    h.deliver(id, status, { reasonCode: status === 'CONFIRMED' ? null : 'insufficient_skill_points' }); await skill.done;
    assert.equal(h.refreshes.length, 0, 'terminal result must not refresh whole state');
    assert.equal(h.requests.length, 1); assert.equal(h.c.state().derived.hp, 77, 'other pushed fields survive rejection');
    assert.equal(h.c.state().derived.skills[1].level, 5, 'another skill push survives rejection');
    assert.equal(h.c.state().derived.skills[0].level, 2, 'pushed authoritative skill must survive even a refusal');
    assert.equal(h.c.state().derived.skillPoint, 1, 'already-pushed authoritative points must not receive a duplicate refund');
    assert.equal(h.bus.pending().length, 0); assert.equal(h.timers.size, 0); assert.equal(skill.button.disabled, false);
  });
}

for (const code of ['insufficient_skill_points', 'skill_max_level', 'DENIED', 'UNRECOGNIZED_SKILL_CODE']) {
  test(`m3 skill rejection ${code} is plain Chinese, not internal English`, async () => {
    const h = harness(), skill = h.skill(), id = accept(h); await flush();
    h.deliver(id, 'REJECTED', { reasonCode: code }); await skill.done;
    const text = h.node('#skillNotice').textContent;
    assert.match(text, /[㐀-鿿]/); assert.doesNotMatch(text, /[A-Za-z_]/);
    if (code === 'insufficient_skill_points') assert.match(text, /點數不足/);
    if (code === 'skill_max_level') assert.match(text, /上限/);
  });
}

test('M3 failures never retry POST automatically, including legacy 409 revision conflict', async () => {
  // fix9: a lost connection is an unknown result (observer kept); a received HTTP 409 is a proven pre-INSERT refusal (observer released).
  for (const [error, pending] of [[new Error('connection lost'), 1],
    [Object.assign(new Error('角色狀態已更新，請重試操作'), { status: 409, payload: { admission: 'refused' } }), 0]]) {
    const h = harness(); void h.c.add('str'); h.requests[0].reject(error); await flush();
    h.fire(150); await flush();
    assert.equal(h.requests.length, 1, 'never an automatic retry');
    assert.equal(h.bus.pending().length, pending, pending ? 'unknown result keeps original C8 observer' : 'received refusal ends the observation');
    h.c.change(8); await flush();
  }
});

test('M4 skill transport uncertainty retains Native value/observer until terminal, no retry or rollback', async () => {
  const h = harness(), skill = h.skill(), id = h.requests[0].body.commandId;
  h.requests[0].reject(new Error('connection lost')); await flush();
  assert.deepEqual([...h.bus.pending()], [id], 'watch the submitted id even if HTTP response is lost');
  assert.equal(h.c.state().derived.skills[0].level, 1); assert.equal(h.requests.length, 1);
  h.deliver(id, 'CONFIRMED'); await skill.done;
  assert.equal(h.node('#skillNotice').textContent, '伺服器已確認技能配點'); assert.equal(h.refreshes.length, 0);
});

test('M3 HTTP terminal snapshot releases observer as well as projected intent', async () => {
  const h = harness(), done = h.c.add('str'), id = h.requests[0].body.commandId;
  h.requests[0].resolve({ commandId: id, accepted: true, command: { commandId: id, charId: 7, action: 'allocate_stat_point', status: 'CONFIRMED',
    receipt: { stat: 'str', value: 2, points: 98, applied: 1 } },
    statState: { ...base(), str: 99, remainingStatPoints: 0, statRevision: 2 }, statRevision: 2 });
  await flush();
  assert.equal((await done).accepted, true); assert.equal(h.c.pendingIntents(), 0);
  assert.equal(h.bus.pending().length, 0); assert.equal(h.timers.size, 0, 'terminal HTTP must not leak a waiter');
});

test('m3 explicit HTTP skill refusal has Chinese reason and releases observer without retry', async () => {
  const h = harness(), skill = h.skill();
  h.requests[0].reject(Object.assign(new Error('SKILL_MAX_LEVEL'), { status: 409, payload: { rejected: true, code: 'skill_max_level', admission: 'refused' } }));
  await flush();
  assert.equal(h.bus.pending().length, 0, 'explicit HTTP refusal is terminal');
  await skill.done; assert.match(h.node('#skillNotice').textContent, /上限/);
  assert.equal(h.c.state().derived.skills[0].level, 1); assert.equal(h.requests.length, 1);
});

test('scope initialization does not cancel an unrelated active shared observer', async () => {
  const h = harness();
  if (!h.c.CommandTracking) return assert.fail('shared command tracking required');
  const unrelated = h.c.CommandTracking.scope();
  void h.c.add('str'); await flush();
  assert.equal(unrelated.signal.aborted, false, 'first app scope is not a character change');
  h.c.change(8); await flush(); assert.equal(unrelated.signal.aborted, true, 'real character change cancels all scopes');
});

test('world-map shared cancellation releases its outer push observer as well as command waiter', async () => {
  const h = harness(), id = randomUUID();
  const result = h.c.worldWait(() => false, 30000, { commandId: id, charId: 7 });
  const caught = result.catch(error => error);
  await flush(); assert.equal(h.c.worldWaiters.size, 1);
  h.c.CommandTracking.cancelAll(); await flush();
  assert.equal(h.c.worldWaiters.size, 0, 'outer state waiter must not survive cancellation of shared command observer');
  assert.equal(h.bus.pending().length, 0); assert.ok(await caught);
});

test('review skill authoritative points/level, including same-value push, are never refunded or overwritten on refusal', async () => {
  for (const points of [2, 3]) {
    const h = harness(), skill = h.skill(), id = accept(h); await flush();
    h.c.push({ skillPoint: points, skills: [{ id: 1, level: 7 }, { id: 2, level: 5 }] });
    h.deliver(id, 'REJECTED', { reasonCode: 'DENIED' }); await skill.done;
    assert.equal(h.c.state().derived.skillPoint, points); assert.equal(h.c.state().derived.skills[0].level, 7);
  }
});

test('review CONFIRMED before lost HTTP response never downgrades the terminal success notice', async () => {
  const h = harness(), skill = h.skill(), id = h.requests[0].body.commandId;
  h.deliver(id, 'CONFIRMED'); await skill.done;
  h.requests[0].reject(new Error('connection lost')); await flush();
  assert.equal(h.node('#skillNotice').textContent, '伺服器已確認技能配點'); assert.equal(h.bus.pending().length, 0);
});

test('review UNKNOWN_CLOSED stat closes observation without reverting optimism, newer authoritative stat state retires its projection', async () => {
  const h = harness(), done = h.c.add('str'), id = accept(h); await flush();
  h.deliver(id, 'FAILED', { reasonCode: 'RUNTIME_RESTARTED_RESULT_UNKNOWN' }); await flush();
  assert.equal(h.bus.pending().length, 0); assert.equal((await done).accepted, false);
  assert.equal(h.c.project(h.c.state().character, h.c.state().derived).str, 1, 'unknown closure retains Native values and stale capacity without rollback');
  assert.equal(h.c.pendingIntents(), 1, 'closed uncertainty retains shared lane capacity');
  h.c.push({ str: 2, statusPoint: 98, domainRevisions: { stat: 2 } }); await flush();
  assert.equal(h.c.project(h.c.state().character, h.c.state().derived).str, 2);
  assert.equal(h.c.pendingIntents(), 0); assert.equal(h.requests.length, 1);
});

test('review stale skill fields cannot replace Native-owned values across the cold fence or rejection', async () => {
  const h = harness(), skill = h.skill(), id = accept(h); await flush();
  h.c.push({ domainRevisions: { inventory: 2, vitals: 2 } });
  h.c.push({ skills: [{ id: 1, level: 7 }], skillPoint: 99, domainRevisions: { inventory: 1, vitals: 1 } });
  h.deliver(id, 'REJECTED', { reasonCode: 'DENIED' }); await skill.done;
  assert.equal(h.c.state().derived.skills[0].level, 1); assert.equal(h.c.state().derived.skillPoint, 3);
});

test('review stat UNKNOWN_CLOSED consumes its reflected delta before another pending press', async () => {
  const h = harness(), first = h.c.add('str'), firstId = accept(h);
  void h.c.add('str'); accept(h, 1); await flush();
  h.deliver(firstId, 'FAILED', { reasonCode: 'RUNTIME_RESTARTED_RESULT_UNKNOWN' }); await first; await flush();
  h.c.push({ str: 2, statusPoint: 98, domainRevisions: { stat: 2 } });
  assert.equal(h.c.project(h.c.state().character, h.c.state().derived).str, 2, 'new snapshot is authoritative, not an optimistic increment');
  assert.equal(h.c.pendingIntents(), 1, 'new snapshot retires only the UNKNOWN_CLOSED slot, not another unconfirmed press');
  h.c.change(8); await flush();
});

test('C8 stat admission preserves all eight original ids, refuses a ninth POST without cancelling submitted commands', async () => {
  const h = harness();
  try {
    for (let i = 0; i < 8; i++) { void h.c.add('str'); accept(h, i); }
    await flush();
    const ids = h.requests.map(r => r.body.commandId);
    const overflow = h.c.add('str');
    assert.equal(h.requests.length, 8, 'ninth in-flight stat must not leave the browser');
    assert.equal((await overflow).accepted, false); assert.match(h.node('#statNotice').textContent, /等待|稍候/);
    assert.deepEqual([...h.bus.pending()].sort(), [...ids].sort(), 'no submitted observer may be evicted to admit a ninth');
    h.replay.opened(); h.replay.full({ epoch: 'eight-pending' }); await flush();
    assert.deepEqual(h.reads.map(([, id]) => id).sort(), [...ids].sort(), 'C8 budget recovers every admitted original id');
    assert.equal(h.requests.length, 8); assert.equal(h.refreshes.length, 0);
  } finally { h.c.change(8); await flush(); }
});

for (const terminal of ['CONFIRMED', 'FAILED']) test(`D7 stale ${terminal} stat slot still consumes shared capacity without an active C8 observer`, async () => {
  const h = harness();
  try {
    for (let i = 0; i < 8; i++) { void h.c.add('str'); accept(h, i); }
    await flush(); const ids = h.requests.map(r => r.body.commandId);
    h.deliver(ids[0], terminal, terminal === 'FAILED' ? { reasonCode: 'RUNTIME_RESTARTED_RESULT_UNKNOWN' } : {}); await flush();
    assert.equal(h.c.pendingIntents(), 8, 'terminal without receipt retains its stale UI slot');
    assert.equal((await h.c.add('str')).reason, 'queue_full');
    assert.equal(h.requests.length, 8, 'stale slots count toward shared eight-entry capacity');
    assert.equal(h.bus.pending().length, 7, 'terminal rows release the C8 observer, not the UI slot');
    assert.equal(h.c.project(h.c.state().character, h.c.state().derived).str, 1);
    if (terminal === 'CONFIRMED') h.confirm(ids[0]);
    else h.c.push({ str: 2, statusPoint: 98, domainRevisions: { stat: 2 } });
    await flush();
    assert.equal(h.c.pendingIntents(), 7, 'receipt or newer Native push retires only its eligible stale slot');
    void h.c.add('str'); assert.equal(h.requests.length, 9); accept(h, 8); await flush();
    assert.equal(h.bus.pending().length, 8);
    assert.equal((await h.c.add('str')).reason, 'queue_full');
    assert.equal(h.requests.length, 9, 'ninth active command remains refused');
  } finally { h.c.change(8); await flush(); }
});

test('D7 stale terminal projections share the bounded eight-entry memory budget', async () => {
  const h = harness();
  try {
    for (let i = 0; i < 8; i++) {
      void h.c.add('str'); const id = accept(h, i); await flush();
      h.deliver(id, 'FAILED', { reasonCode: 'RUNTIME_RESTARTED_RESULT_UNKNOWN' }); await flush();
    }
    assert.equal(h.bus.pending().length, 0); assert.equal(h.c.pendingIntents(), 8);
    const overflow = h.c.add('str'); assert.equal(h.requests.length, 8, 'stale UI memory shares the lane bound');
    assert.equal((await overflow).accepted, false);
  } finally { h.c.change(8); await flush(); }
});

for (const exit of ['shared-cancel', 'taken']) test(`R5 item ${exit} on the same character has no false refusal, projection withdrawal, notice or full refresh`, async () => {
  const h = harness(), id = randomUUID(), entry = { id: 1, itemId: 1, amount: 1, equipped: false };
  h.c.state().inventory = [entry]; h.c.optimisticItemActions.set('slot', { action: 'equip' });
  h.node('#itemNotice').textContent = '既有提示';
  const pending = h.c.itemConfirm('equip', { id: 1 }, entry, null, 'slot', id); await flush();
  assert.equal(h.bus.pending().length, 1);
  if (exit === 'shared-cancel') h.c.CommandTracking.cancelAll(); else h.c.take();
  const result = await pending;
  assert.equal(result, null, 'cancellation is not refusal and outer caller must not withdraw');
  assert.equal(h.c.optimisticItemActions.has('slot'), true); assert.equal(h.refreshes.length, 0);
  assert.equal(h.node('#itemNotice').textContent, '既有提示'); assert.equal(h.c.worldWaiters.size, 0);
  assert.equal(h.bus.pending().length, 0); assert.equal(h.timers.size, 0);
  h.deliver(id, 'REJECTED', { reasonCode: 'slot_conflict' }); await flush();
  assert.equal(h.node('#itemNotice').textContent, '既有提示'); assert.equal(h.c.optimisticItemActions.has('slot'), true);
});

for (const status of ['CONFIRMED', 'REJECTED']) test(`R5 early item ${status} never performs a whole-state refresh`, async () => {
  const h = harness(), id = randomUUID(), entry = { id: 1, itemId: 1, amount: 1, equipped: false };
  h.c.state().inventory = [entry]; h.c.optimisticItemActions.set('slot', { action: 'equip' });
  const pending = h.c.itemConfirm('equip', { id: 1 }, entry, null, 'slot', id); await flush();
  h.deliver(id, status, { reasonCode: status === 'REJECTED' ? 'slot_conflict' : null });
  if (status === 'CONFIRMED') { h.c.state().inventory[0] = { ...entry, equipped: true }; for (const waiter of h.c.worldWaiters) waiter(); }
  assert.equal(await pending, status === 'CONFIRMED'); assert.equal(h.refreshes.length, 0);
  assert.equal(h.bus.pending().length, 0); assert.equal(h.c.worldWaiters.size, 0); assert.equal(h.timers.size, 0);
});

for (const transport of ['resolve', 'reject']) test(`review stat HTTP ${transport} UNKNOWN_CLOSED envelope retains optimism and native outcome`, async () => {
  const h = harness(), done = h.c.add('str'), id = h.requests[0].body.commandId;
  const payload = { accepted: false, rejected: false, reason: 'RUNTIME_RESTARTED_RESULT_UNKNOWN',
    command: { commandId: id, charId: 7, status: 'FAILED', reasonCode: 'RUNTIME_RESTARTED_RESULT_UNKNOWN' } };
  if (transport === 'resolve') h.requests[0].resolve(payload);
  else h.requests[0].reject(Object.assign(new Error(payload.reason), { status: 409, payload }));
  await flush(); assert.equal((await done).accepted, false);
  assert.equal(h.bus.outcome(h.bus.latest(id)), 'UNKNOWN_CLOSED');
  assert.equal(h.c.project(h.c.state().character, h.c.state().derived).str, 1, 'unknown closure retains the original Native value, not a rollback');
  assert.equal(h.node('#statNotice').textContent, h.c.StateDelta.COMMAND_OUTCOME_TEXT.UNKNOWN_CLOSED);
  assert.equal(h.bus.pending().length, 0); h.c.change(8); await flush();
});

test('review stat CONFIRMED before an explicit HTTP refusal never downgrades the outcome or projection', async () => {
  const h = harness(), done = h.c.add('str'), id = h.requests[0].body.commandId;
  h.confirm(id); await flush();
  h.requests[0].reject(Object.assign(new Error('insufficient_points'), { status: 409, payload: { rejected: true, reason: 'insufficient_points', admission: 'refused' } }));
  await flush(); assert.equal(h.bus.outcome(h.bus.latest(id)), 'CONFIRMED');
  assert.equal(h.c.project(h.c.state().character, h.c.state().derived).str, 1, 'receipt and late refusal cannot change Native values');
  assert.equal(h.c.state().derived.statusPoint, 100);
  h.c.push({ str: 2, statusPoint: 98, domainRevisions: { stat: 2 } }); await flush();
  assert.equal(h.c.project(h.c.state().character, h.c.state().derived).str, 2, 'only the Native field push applies the confirmed value');
  assert.equal(h.c.state().derived.statusPoint, 98);
  assert.equal((await done).accepted, true); assert.equal(h.c.pendingIntents(), 0);
});

for (const status of [500, 502, 503]) for (const field of ['code', 'error']) test(`review stat HTTP ${status} ${field}-only keeps uncertain original command`, async () => {
  const h = harness(), done = h.c.add('str'), id = h.requests[0].body.commandId;
  h.requests[0].reject(Object.assign(new Error('暫時無法確認'), { status, payload: { [field]: 'upstream_unavailable' } }));
  await flush(); assert.deepEqual([...h.bus.pending()], [id]);
  assert.equal(h.c.project(h.c.state().character, h.c.state().derived).str, 1);
  h.confirm(id); h.c.push({ str: 2, statusPoint: 98, domainRevisions: { stat: 2 } }); await flush();
  assert.equal((await done).accepted, true); assert.equal(h.requests.length, 1); assert.equal(h.refreshes.length, 0);
});

for (const transport of ['resolve', 'reject']) test(`review stat HTTP ${transport} nested-only FAILED closes unknown without refusal`, async () => {
  const h = harness(), done = h.c.add('str'), id = h.requests[0].body.commandId;
  const payload = { command: { commandId: id, charId: 7, status: 'FAILED', reasonCode: 'RUNTIME_RESTARTED_RESULT_UNKNOWN' } };
  if (transport === 'resolve') h.requests[0].resolve(payload);
  else h.requests[0].reject(Object.assign(new Error('暫時無法確認'), { status: 503, payload }));
  await flush(); assert.equal(h.bus.pending().length, 0); assert.equal(h.bus.outcome(h.bus.latest(id)), 'UNKNOWN_CLOSED');
  assert.equal((await done).accepted, false); assert.equal(h.c.project(h.c.state().character, h.c.state().derived).str, 1);
  assert.equal(h.node('#statNotice').textContent, h.c.StateDelta.COMMAND_OUTCOME_TEXT.UNKNOWN_CLOSED);
  assert.equal(h.requests.length, 1); assert.equal(h.refreshes.length, 0); h.c.change(8); await flush();
});

test('review stat HTTP rejection transfers its reflected press once, not again through a second settle pipeline', async () => {
  const h = harness();
  for (let i = 0; i < 3; i++) void h.c.add('str');
  accept(h, 1); accept(h, 2); await flush();
  h.c.push({ str: 2, statusPoint: 98, domainRevisions: { stat: 2 } });
  h.requests[0].reject(Object.assign(new Error('insufficient_points'), { status: 409, payload: { rejected: true, reason: 'insufficient_points', admission: 'refused' } }));
  await flush(); assert.equal(h.c.pendingIntents(), 2);
  assert.equal(h.c.project(h.c.state().character, h.c.state().derived).str, 2, 'one refusal cannot erase the actual push or fabricate a pending increment');
  assert.equal(h.bus.pending().length, 2); h.c.change(8); await flush();
});

test('review stat HTTP 429 admission refusal closes the original observer instead of awaiting a command never stored', async () => {
  const h = harness(), done = h.c.add('str');
  h.requests[0].reject(Object.assign(new Error('操作太快，這次沒有送出'), { status: 429, payload: { code: 'PLAYER_COMMAND_RATE_LIMITED', error: '操作太快，這次沒有送出', admission: 'refused' } }));
  await flush(); assert.equal(h.bus.pending().length, 0); assert.equal(h.c.pendingIntents(), 0);
  assert.equal((await done).accepted, false); assert.equal(h.c.project(h.c.state().character, h.c.state().derived).str, 1);
  assert.equal(h.requests.length, 1); assert.equal(h.refreshes.length, 0);
});

test('review skill HTTP 409 error-only admission refusal closes pending without changing Native values', async () => {
  const h = harness(), skill = h.skill();
  h.requests[0].reject(Object.assign(new Error('目前無法完成操作'), { status: 409, payload: { error: '目前無法完成操作', admission: 'refused' } }));
  await flush(); assert.equal(h.bus.pending().length, 0); await skill.done;
  assert.equal(h.c.state().derived.skills[0].level, 1); assert.equal(h.c.state().derived.skillPoint, 3);
  assert.match(h.node('#skillNotice').textContent, /[㐀-鿿]/); assert.equal(h.requests.length, 1); assert.equal(h.refreshes.length, 0);
});

test('review rebuilt skill button cannot submit a second projection for the same pending skill key', async () => {
  const h = harness(), first = h.skill(), firstId = accept(h); await flush();
  try {
    const rebuilt = h.skill();
    assert.equal(h.requests.length, 1, 'DOM replacement must not bypass the per-skill pending lock');
    await rebuilt.done; assert.equal(h.c.state().derived.skills[0].level, 1); assert.equal(h.c.state().derived.skillPoint, 3);
    h.deliver(firstId, 'REJECTED', { reasonCode: 'DENIED' }); await first.done;
    assert.equal(h.c.state().derived.skills[0].level, 1); assert.equal(h.c.state().derived.skillPoint, 3);
    const next = h.skill(); assert.equal(h.requests.length, 2, 'terminal result releases the skill key');
    h.deliver(h.requests[1].body.commandId, 'REJECTED', { reasonCode: 'DENIED' }); await next.done;
  } finally { h.c.change(8); await flush(); }
});

for (const afterDeadline of [false, true]) test(`BFCache stat pagehide/pageshow restores the original observer without another deadline, afterDeadline=${afterDeadline}`, async () => {
  const h = harness(), done = h.c.add('str'), id = accept(h); await flush();
  try {
    if (afterDeadline) { h.fire(15000); await flush(); }
    h.emit('pagehide', { persisted: true }); await flush();
    assert.equal(h.bus.pending().length, 0); assert.equal(h.c.pendingIntents(), 1);
    assert.equal(h.timers.size, 0); h.emit('pageshow', { persisted: false }); await flush();
    assert.equal(h.bus.pending().length, 0, 'ordinary pageshow is not BFCache re-entry');
    h.emit('pageshow', { persisted: true }); await flush();
    assert.deepEqual([...h.bus.pending()], [id], 'BFCache re-entry must restore the exact submitted id');
    assert.equal(h.timers.size, 0, 'resume cannot restart its expired or cancelled UI deadline');
    h.emit('pageshow', { persisted: true }); await flush();
    assert.deepEqual([...h.bus.pending()], [id]); assert.equal(h.requests.length, 1); assert.equal(h.reads.length, 0);
    h.replay.opened(); h.replay.full({ epoch: 'bfcache-resume' }); await flush();
    assert.deepEqual(h.reads, [[7, id]]); assert.equal(h.requests.length, 1); assert.equal(h.refreshes.length, 0);
    h.c.push({ str: 2, statusPoint: 98, domainRevisions: { stat: 2 } }); await flush();
    assert.equal((await done).accepted, true); assert.equal(h.c.pendingIntents(), 0);
  } finally { h.c.change(8); await flush(); }
});

for (const exit of ['taken', 'character']) test(`BFCache stat resume does not revive ${exit} scopes`, async () => {
  const h = harness(), done = h.c.add('str'); accept(h); await flush();
  h.emit('pagehide', { persisted: true }); await flush();
  if (exit === 'taken') h.c.take(); else h.c.change(8);
  h.emit('pageshow', { persisted: true }); await flush();
  assert.equal(h.bus.pending().length, 0); assert.equal(h.c.pendingIntents(), 0); assert.equal((await done).accepted, false);
  assert.equal(h.requests.length, 1); assert.equal(h.reads.length, 0); assert.equal(h.timers.size, 0);
});

for (const afterDeadline of [false, true]) for (const status of ['CONFIRMED', 'REJECTED']) test(`BFCache skill ${status} restores its original id with no new deadline, afterDeadline=${afterDeadline}`, async () => {
  const h = harness(), skill = h.skill(), id = accept(h); let finished = false; void skill.done.then(() => { finished = true; }); await flush();
  try {
    if (afterDeadline) { h.fire(15000); await flush(); }
    h.emit('pagehide', { persisted: true }); await flush();
    assert.equal(h.bus.pending().length, 0); assert.equal(h.timers.size, 0);
    assert.equal(finished, false, 'pagehide must retain the command continuation, not drop its original id');
    const rebuilt = h.skill(); assert.equal(h.requests.length, 1, 'the hidden in-flight skill key remains occupied'); await rebuilt.done;
    h.emit('pageshow', { persisted: false }); await flush(); assert.equal(h.bus.pending().length, 0);
    h.emit('pageshow', { persisted: true }); await flush();
    assert.deepEqual([...h.bus.pending()], [id]); assert.equal(h.timers.size, 0); assert.equal(h.reads.length, 0);
    h.emit('pageshow', { persisted: true }); await flush(); assert.deepEqual([...h.bus.pending()], [id]);
    if (status === 'CONFIRMED') { h.replay.opened(); h.replay.full({ epoch: 'skill-bfcache' }); await flush(); assert.deepEqual(h.reads, [[7, id]]); }
    else h.deliver(id, status, { reasonCode: 'DENIED' });
    await skill.done;
    assert.equal(h.c.state().derived.skills[0].level, 1);
    assert.equal(h.c.state().derived.skillPoint, 3);
    assert.equal(h.requests.length, 1); assert.equal(h.refreshes.length, 0); assert.equal(h.bus.pending().length, 0);
  } finally { h.c.change(8); await flush(); }
});

for (const exit of ['taken', 'character']) test(`BFCache skill ${exit} releases its parked continuation and never revives its old observer`, async () => {
  const h = harness(), skill = h.skill(), id = accept(h); await flush(); h.emit('pagehide', { persisted: true }); await flush();
  if (exit === 'taken') h.c.take(); else h.c.change(8);
  await skill.done; h.emit('pageshow', { persisted: true }); await flush();
  assert.equal(h.bus.pending().length, 0); assert.equal(h.timers.size, 0); assert.equal(h.requests.length, 1);
  const before = JSON.stringify(h.c.state()); h.deliver(id, 'REJECTED', { reasonCode: 'DENIED' }); await flush();
  assert.equal(JSON.stringify(h.c.state()), before);
});

test('scope hooks cover both state application paths and authentication loss, not stream close/reconnect', () => {
  for (const name of ['applyStateBody', 'applyGameEntryLeanState']) {
    assert.match(fn(name), /resetAppCommandScope\(/, name);
  }
  assert.match(fn('refreshOnce'), /resetAppCommandScope\(/, 'auth loss cancels observers');
  assert.doesNotMatch(fn('closeStateStream'), /resetAppCommandScope\(/, 'temporary disconnect must retain C8 ids');
});

test('skill receipt cannot overwrite Native level or points in either arrival order', {timeout: 10000}, async () => {
  for (const fieldFirst of [false, true]) {
    const h = harness(), skill = h.skill(), id = accept(h); await flush();
    if (fieldFirst) h.c.push({skills: [{id: 1, level: 7, up: false}], skillPoint: 2});
    h.deliver(id, 'CONFIRMED', {receipt: {skillId: 1, level: 99, points: 99}}); await skill.done;
    assert.equal(h.c.state().derived.skills[0].level, fieldFirst ? 7 : 1);
    assert.equal(h.c.state().derived.skillPoint, fieldFirst ? 2 : 3);
    assert.equal(h.requests.length, 1); assert.equal(h.refreshes.length, 0);
  }
});
