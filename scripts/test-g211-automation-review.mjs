// PR #221: exercise shipped Native projection, dashboard merge/render and command handler offline.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const app = readFileSync(new URL('../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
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
  const c = vm.createContext({console, AbortController, $: query, lastState: {character: {charId: 7}, running: false, derived: {}},
    setTimeout(fn) {const timer = {fn}; timers.add(timer); return timer;}, clearTimeout: timer => timers.delete(timer),
    statCommandQueue: [], optimisticItemActions: new Map(), window: {dispatchEvent() {}}, Event: class {},
    document: {activeElement: null}, duration: () => '', taskInProgress: () => false, afkStatusLabel: () => '',
    farmTargetBlockedMessage: value => value, beginLatencyInteraction: () => ({}),
    completeLatencyInteraction: (_trace, value) => c.completed.push(value), completed: [], api: post,
    reconcilePendingStatCommands() {},
  });
  vm.runInContext(delta, c);
  c.stateStreamSession = c.StateDelta.createStreamSession(() => 'page.a');
  for (const name of ['applyCombatStreamState', 'mountCharacterConfigEditor', 'syncAdminSurfaceLink', 'setAfkStatus',
    'setCharacter', 'renderMinimap', 'renderOnboarding', 'renderJobQuest', 'renderEden', 'setMusicContext',
    'setInventory', 'setEquipment', 'setServices', 'setLoot', 'setSupplyCycle', 'syncGrindTargetSummary']) c[name] = () => {};
  vm.runInContext(app.slice(app.indexOf('const characterBaseStatKeys'), app.indexOf('function characterCommandMeta')), c);
  vm.runInContext(['syncAutomationControls', 'applyAutomationController', 'applyStateBody'].map(extract).join('\n') +
    '\nasync ' + extract('act'), c);
  const client = c.StateDelta.createDeltaClient({getState: () => c.lastState, apply: c.applyStateBody,
    fullState: c.applyStateBody, reconnect: () => assert.fail('no reconnect')});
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
const controller = (revision, running, charId = 7) => ({charId, revision,
  actions: {startFarm: !running, stopFarm: running}, actionBlockers: {}});

test('F1 newer Native full/delta supersedes older same-character controller actions through actual merge/render', async () => {
  for (const type of ['full', 'delta']) for (const running of [false, true]) {
    const h = fixture(async () => ({controller: controller(10, !running)}));
    h.frame('full', 1, 10, running ? 'IDLE' : 'AUTO_FARM');
    await h.c.act(running ? 'stop' : 'start');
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

const flush = async () => {await Promise.resolve(); await Promise.resolve();};
test('R1 full with controller actions -> gone -> new full invalidates old permissions and keeps offline controls locked', () => {
  for (const running of [false, true]) {
    const h = fixture();
    h.frame('full', 1, 10, running ? 'AUTO_FARM' : 'IDLE');
    h.c.applyAutomationController(controller(10, running));
    assert.equal(h.query('#start').disabled, running);
    assert.equal(h.query('#stop').disabled, !running);
    assert.equal(h.gone(2), 'gone');
    assert.equal(h.c.lastState.derived.runtimePhase, 'OFFLINE');
    assert.equal(h.c.lastState.ownership, undefined, 'gone removes the previous controller');
    assert.equal(h.query('#start').disabled, true, 'non-resident cannot start');
    assert.equal(h.query('#stop').disabled, true, 'non-resident cannot stop');
    h.c.applyAutomationController(controller(999, true));
    assert.equal(h.query('#stop').disabled, true, 'late online response ignored');
    // Same epoch/revision still needs a new controller after the offline lifecycle.
    h.frame('full', 3, 10, running ? 'IDLE' : 'AUTO_FARM');
    assert.equal(h.query('#start').disabled, !running);
    assert.equal(h.query('#stop').disabled, running);
    const gated = controller(10, !running);
    gated.actions = {startFarm: false, stopFarm: false};
    h.c.applyAutomationController(gated);
    assert.equal(h.query('#start').disabled, true, 'fresh server gate retained');
    assert.equal(h.query('#stop').disabled, true);
  }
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
      await operation;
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
    await operation;
    assert.equal(h.query('#automationNotice').textContent, 'current-scope', invalidate);
    assert.equal(h.c.completed.length, 0);
  }
});
