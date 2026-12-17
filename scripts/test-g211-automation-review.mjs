// PR #221: exercise shipped Native projection, dashboard merge/render and command handler offline.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import { playerPageSource } from './lib/player-page-source.mjs';
const app = playerPageSource();
const delta = ['state-delta.js', 'state-delta-view.js', 'command-tracking.js', 'state-delta-commands.js'] // index.html order
  .map(file => readFileSync(new URL('../ops/ro-stack/dashboard/' + file, import.meta.url), 'utf8')).join('\n');
const extract = name => {
  const start = app.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  return app.slice(start, app.indexOf('\n}', start) + 2);
};
function fixture(post = async () => ({})) {
  const nodes = new Map(), timers = new Set();
  const query = key => {if (!nodes.has(key)) nodes.set(key, {textContent: '', disabled: false}); return nodes.get(key);};
  // B2 (D31): the real app command scope (appCommandScope / itemCommandObservers) runs with the real bus and CommandTracking.
  const c = vm.createContext({console, AbortController, crypto: {randomUUID: () => 'start-1'}, $: query, lastState: {character: {charId: 7}, running: false, derived: {}},
    setTimeout(fn) {const timer = {fn}; timers.add(timer); return timer;}, clearTimeout: timer => timers.delete(timer),
    window: {dispatchEvent() {}}, Event: class {},
    document: {activeElement: null}, duration: () => '', taskInProgress: () => false, afkStatusLabel: () => '',
    farmTargetBlockedMessage: value => value, beginLatencyInteraction: () => ({}),
    completeLatencyInteraction: (_trace, value) => c.completed.push(value), completed: [], api: post,
    reconcilePendingStatCommands() {},
  });
  vm.runInContext(delta, c);
  c.stateStreamSession = c.StateDelta.createStreamSession(() => 'page.a');
  for (const name of ['applyCombatStreamState', 'mountCharacterConfigEditor', 'syncAdminSurfaceLink', 'renderAfkStatus',
    'setCharacter', 'renderMinimap', 'renderOnboarding', 'renderJobQuest', 'renderEden', 'setMusicContext',
    'setInventory', 'setEquipment', 'setServices', 'setLoot', 'setSupplyCycle', 'syncGrindTargetSummary']) c[name] = () => {};
  vm.runInContext(app.slice(app.indexOf('const characterBaseStatKeys'), app.indexOf('function characterCommandMeta')), c);
  const scopeStart = app.indexOf('const statCommandQueue = [];'), scopeEnd = app.indexOf('\nfunction trackStatIntent(', scopeStart);
  assert.ok(scopeStart > 0 && scopeEnd > scopeStart);
  vm.runInContext('const pendingItemCommands = new Map(), optimisticItemActions = new Map();\n' + app.slice(scopeStart, scopeEnd), c);
  vm.runInContext(['syncAutomationControls', 'applyAutomationController', 'applyStateBody'].map(extract).join('\n') +
    '\nasync ' + extract('act'), c);
  const client = c.StateDelta.createDeltaClient({getState: () => c.lastState, apply: c.applyStateBody,
    fullState: c.applyStateBody, reconnect: () => assert.fail('no reconnect')});
  c.stateDeltaClient = client;
  const start = app.indexOf("  stream.addEventListener('command', (event) => {");
  const end = app.indexOf("\n  for (const type", start);
  const stream = {addEventListener: (_name, fn) => {c.commandEvent = fn;}};
  Object.assign(c, {stream, stateStream: stream, seen() {}});
  vm.runInContext(app.slice(start, end), c);
  const frame = (type, seq, rev, phase, epoch = 'native.a', cid = 7) => client.handle(type,
    {cid, seq, epoch, f: {rev, phase, mode: phase === 'IDLE' ? 'PERSISTENT_IDLE' : 'AUTO_FARM'}});
  return {c, query, timers, frame, gone: (seq, epoch = 'native.a') => client.handle('gone', {cid: 7, seq, epoch}),
    command: data => c.commandEvent({data: JSON.stringify(data)})};
}
const flush = async () => {await Promise.resolve(); await Promise.resolve();};
const within = (promise, ms = 2000) => Promise.race([promise, new Promise((_, reject) =>
  setTimeout(() => reject(new Error(`act did not settle within ${ms} ms`)), ms).unref())]);
const controller = (revision, running, charId = 7) => ({charId, revision,
  actions: {startFarm: !running, stopFarm: running}, actionBlockers: {}});

test('F1 newer Native full/delta supersedes older same-character controller actions through actual merge/render', async () => {
  for (const type of ['full', 'delta']) for (const running of [false, true]) {
    const h = fixture(async () => ({controller: controller(10, !running)}));
    h.frame('full', 1, 10, running ? 'IDLE' : 'AUTO_FARM');
    // B2 (D31): the POST answer is admission only; act() settles on the pushed command row (W1 hotfix v2: the press keeps
    // #start/#stop locked until its own first result), so the press is closed by its pushed row before the frames below.
    const operation = h.c.act(running ? 'stop' : 'start');
    await flush();
    assert.equal(h.query('#start').disabled, true, 'press lock while waiting for the pushed row');
    assert.equal(h.query('#stop').disabled, true);
    h.command({characterId: 7, command: {commandId: 'start-1', charId: 7, status: 'CONFIRMED'}});
    await within(operation);
    h.frame(type, 2, 11, running ? 'AUTO_FARM' : 'IDLE');
    assert.equal(h.c.lastState.running, running);
    assert.equal(h.query('#start').disabled, running, `${type} start running=${running}`);
    assert.equal(h.query('#stop').disabled, !running, `${type} stop running=${running}`);
    // A late HTTP controller cannot repaint a newer Native revision.
    h.c.applyAutomationController(controller(10, !running));
    assert.equal(h.query('#start').disabled, running);
    assert.equal(h.query('#stop').disabled, !running);
    // Equal-revision authoritative gates remain in force.
    const gated = controller(11, running);
    gated.actions = {startFarm: false, stopFarm: false};
    gated.actionBlockers = {startFarm: 'task_already_active'};
    h.c.applyAutomationController(gated);
    h.frame('delta', 3, 11, running ? 'AUTO_FARM' : 'IDLE');
    assert.equal(h.query('#start').disabled, true);
    assert.equal(h.query('#stop').disabled, true);
    assert.equal(h.query('#start').title, 'task_already_active');
    // Revisions from another Native epoch are not comparable.
    const oldScope = h.c.lastState.automationNative;
    h.frame('full', 1, 1, 'IDLE', 'native.b');
    h.c.applyAutomationController(controller(999, true), oldScope);
    assert.equal(h.query('#start').disabled, false);
    assert.equal(h.query('#stop').disabled, true);
    h.c.applyAutomationController(controller(999, true, 8));
    assert.equal(h.query('#start').disabled, false, 'foreign character ignored');
  }
});
test('R1 full with controller actions -> gone removes old permissions; keys follow the last phase; a new full needs a fresh controller', () => {
  for (const running of [false, true]) {
    const h = fixture();
    h.frame('full', 1, 10, running ? 'AUTO_FARM' : 'IDLE');
    h.c.applyAutomationController(controller(10, running));
    assert.equal(h.query('#start').disabled, running);
    assert.equal(h.query('#stop').disabled, !running);
    assert.equal(h.gone(2), 'gone');
    // state-delta.js gone: availability is not behavior; Native's last phase stays, only a cold page defaults to OFFLINE.
    assert.equal(h.c.lastState.derived.runtimePhase, running ? 'AUTO_FARM' : 'IDLE');
    assert.equal(h.c.lastState.ownership, undefined, 'gone removes the previous controller');
    // W3-HF2: without a controller the keys follow Native's last phase; Native judges residency at the command (not_resident).
    assert.equal(h.query('#start').disabled, running, 'no controller: keys follow the last pushed phase');
    assert.equal(h.query('#stop').disabled, !running);
    // The next full advances Native's revision and needs a fresh lifecycle controller.
    h.frame('full', 3, 11, running ? 'IDLE' : 'AUTO_FARM');
    assert.equal(h.query('#start').disabled, !running);
    assert.equal(h.query('#stop').disabled, running);
    const gated = controller(11, !running);
    gated.actions = {startFarm: false, stopFarm: false};
    h.c.applyAutomationController(gated);
    assert.equal(h.query('#start').disabled, true, 'fresh server gate retained');
    assert.equal(h.query('#stop').disabled, true);
  }
});
// r2 M4: HTTP continuations carry the scope captured at the press (act does this), never the response-time scope.
// Native revisions are monotonic: rev 10 before gone, rev 11 on return. No artificial revision 999.
test('R1b a pre-gone revision cannot restore permissions or outlive the next monotonic full', () => {
  for (const running of [false, true]) {
    const h = fixture();
    h.frame('full', 1, 10, running ? 'AUTO_FARM' : 'IDLE');
    h.c.applyAutomationController(controller(10, running));
    const pressScope = h.c.lastState.automationNative;
    assert.equal(h.gone(2), 'gone');
    h.c.applyAutomationController(controller(9, !running), pressScope);
    assert.equal(h.c.lastState.ownership, undefined, `older response ignored running=${running}`);
    assert.equal(h.query('#start').disabled, running);
    assert.equal(h.query('#stop').disabled, !running);
    h.frame('full', 3, 11, running ? 'IDLE' : 'AUTO_FARM');
    h.c.applyAutomationController(controller(10, running), pressScope);
    assert.equal(h.c.lastState.ownership, undefined, 'old lifecycle cannot return after the new full');
    assert.equal(h.query('#start').disabled, !running);
    assert.equal(h.query('#stop').disabled, running);
  }
});
test('X3 same-revision opposite controller from a pre-gone press cannot flip Native controls', () => {
  for (const running of [false, true]) {
    const h = fixture();
    h.frame('full', 1, 10, running ? 'AUTO_FARM' : 'IDLE');
    const pressScope = h.c.lastState.automationNative;
    assert.equal(h.gone(2), 'gone');
    h.c.applyAutomationController(controller(10, !running), pressScope);
    assert.equal(h.query('#start').disabled, running, `X3 start running=${running}`);
    assert.equal(h.query('#stop').disabled, !running, `X3 stop running=${running}`);
    assert.equal(h.c.lastState.ownership, undefined, 'gone invalidates pre-gone permissions, not Native behavior');
    h.frame('full', 3, 11, running ? 'AUTO_FARM' : 'IDLE');
    h.c.applyAutomationController(controller(11, !running), pressScope);
    assert.equal(h.query('#start').disabled, running, 'even a current revision cannot revive a closed scope');
    assert.equal(h.query('#stop').disabled, !running);
    // A fresh current-lifecycle server gate is still allowed at the same revision.
    const gated = controller(11, running);
    gated.actions = {startFarm: false, stopFarm: false};
    h.c.applyAutomationController(gated, h.c.lastState.automationNative);
    assert.equal(h.query('#start').disabled, true);
    assert.equal(h.query('#stop').disabled, true);
  }
});

test('gone in a new Native epoch never labels the previous epoch revision as current', () => {
  const h = fixture();
  h.frame('full', 1, 10, 'IDLE');
  const pressScope = h.c.lastState.automationNative;
  assert.equal(h.gone(1, 'native.b'), 'gone');
  assert.equal(h.c.lastState.automationNative.revision, null, 'revisions from different Native epochs are incomparable');
  assert.equal(h.c.lastState.derived.runtimePhase, 'IDLE', 'availability does not invent new behavior');
  h.c.applyAutomationController(controller(10, true), pressScope);
  assert.equal(h.c.lastState.ownership, undefined);
  h.frame('full', 2, 1, 'IDLE', 'native.b');
  const gated = controller(1, false); gated.actions = {startFarm: false, stopFarm: false};
  h.c.applyAutomationController(gated, h.c.lastState.automationNative);
  assert.equal(h.query('#start').disabled, true, 'the new epoch may restart its revision counter');
  assert.equal(h.query('#stop').disabled, true);
});

test('F2 QUEUED automation follows the original pushed terminal even before POST, without another state push', async () => {
  for (const status of ['REJECTED', 'FAILED', 'CANCELLED', 'CONFIRMED'])
    for (const early of [false, true]) for (const withController of [false, true]) {
      let respond, reads = 0;
      const h = fixture(() => {reads++; return new Promise(resolve => {respond = resolve;});});
      h.frame('full', 1, 10, 'IDLE');
      const operation = h.c.act('start');
      const command = {commandId: 'start-1', charId: 7, status,
        reasonCode: status === 'REJECTED' ? 'revision_conflict' : status.toLowerCase()};
      const event = {characterId: 7, command,
        ...(withController ? {controller: controller(10, status === 'CONFIRMED')} : {})};
      if (early) h.command(event);
      respond({command: {commandId: 'start-1', charId: 7, status: 'QUEUED'}});
      await flush();
      if (!early) {
        assert.equal(h.query('#start').disabled, true);
        assert.equal(h.query('#stop').disabled, true);
        h.command({...event, characterId: 8});
        h.command({...event, command: {...command, commandId: 'other'}});
        await flush();
        assert.equal(h.query('#start').disabled, true, 'unrelated events ignored');
        h.command(event);
      }
      await within(operation);
      // G8L-211 W2-B B5 (指令結果推送合約 v0.4 §9.1): a pushed row is used as sent; a controller riding on it is not merged.
      // The controls follow the pushed live fields (F1 above), so the command alone never marks the farm running.
      const running = false;
      assert.equal(h.query('#start').disabled, running, `${status} early=${early} controller=${withController}`);
      assert.equal(h.query('#stop').disabled, !running);
      assert.match(h.query('#automationNotice').textContent,
        status === 'CONFIRMED' ? /\u78ba\u8a8d/ : /[\u4e00-\u9fff]/);
      if (status !== 'CONFIRMED') assert.doesNotMatch(h.query('#automationNotice').textContent, /[A-Za-z_]{4,}/, 'no English code in #automationNotice');
      assert.equal(h.c.completed.at(-1).success, status === 'CONFIRMED');
      assert.equal(h.timers.size, 0, 'terminal removes its one-shot waiter');
      assert.equal(reads, 1, 'only the automation POST');
    }
  // A late POST/command continuation cannot update a taken or replaced page scope.
  for (const invalidate of ['taken', 'generation', 'character', 'epoch']) for (const afterPost of [false, true]) {
    let respond;
    const h = fixture(() => new Promise(resolve => {respond = resolve;}));
    h.frame('full', 1, 10, 'IDLE');
    const operation = h.c.act('start');
    const posted = {command: {commandId: 'start-1', status: 'QUEUED'}, controller: controller(999, true)};
    if (afterPost) {respond(posted); await flush();}
    if (invalidate === 'taken') h.c.stateStreamSession.markTaken();
    if (invalidate === 'generation') {h.c.stateStreamSession.markTaken(); h.c.stateStreamSession.takeOver();}
    if (invalidate === 'character') h.c.lastState = {character: {charId: 8}, derived: {}};
    if (invalidate === 'epoch') h.frame('full', 1, 1, 'IDLE', 'native.b');
    h.query('#automationNotice').textContent = 'current-scope';
    if (!afterPost) respond(posted);
    h.command({characterId: 7, command: {commandId: 'start-1', charId: 7, status: 'CONFIRMED'}});
    await flush();
    for (const timer of h.timers) timer.fn();
    await within(operation);
    // W1 hotfix v2: a press that is no longer current only unlocks/redraws the controls from the current state; it draws
    // nothing of its own (no 已確認 text, no completion). The shown text is exactly the current-state rendering.
    const shown = h.query('#automationNotice').textContent;
    assert.notEqual(shown, '遊戲伺服器已確認掛機指令', invalidate);
    h.c.syncAutomationControls(h.c.lastState);
    assert.equal(h.query('#automationNotice').textContent, shown, `${invalidate}: only the current-state redraw`);
    assert.equal(h.c.completed.length, 0);
  }
});
