// PR #221: exercise shipped Native projection, dashboard merge/render and command handler offline.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const app = readFileSync(new URL('../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
const delta = readFileSync(new URL('../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8');
const extract = name => {
  const start = app.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  return app.slice(start, app.indexOf('\n}', start) + 2);
};
function fixture(post = async () => ({})) {
  const nodes = new Map(), timers = new Set();
  const query = key => {if (!nodes.has(key)) nodes.set(key, {textContent: '', disabled: false}); return nodes.get(key);};
  const c = vm.createContext({console, $: query, lastState: {character: {charId: 7}, running: false, derived: {}},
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
  return {c, query, timers, frame, command: data => c.commandEvent({data: JSON.stringify(data)})};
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
