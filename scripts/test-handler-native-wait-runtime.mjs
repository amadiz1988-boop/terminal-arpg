// G8L-211 PR276 fix4: runtime half of the Native-result wait guard.
// Offline component/integration tests only: no Dashboard import, listener, SQL or Native startup.
// The coordinator runs this file serially with --max-old-space-size=2048 after committing pre-FAIL.
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import {expandNotifyCommand} from './lib/notify-command-fixture.mjs';
import { waitForCommandResult, createServerAgentStatQueue } from '../ops/ro-stack/persistent-agent/stat-command-queue.mjs';
import { createCrSupplyConfigTestRoute } from '../ops/ro-stack/cr-supply-config-test.mjs';
import { createAdminRescueRoute } from '../ops/ro-stack/dashboard/admin-rescue.mjs';
import { awaitLiveRevision } from '../ops/ro-stack/persistent-agent/await-live-revision.mjs';
import { createCommandResultWakeReceiver } from '../ops/ro-stack/persistent-agent/command-wakeup.mjs';
import { TcpHubTransport, PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { createCommandGate } from '../ops/ro-stack/command-gate.mjs';

const ROOT = new URL('../', import.meta.url);
const MODULE = new URL('../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs', import.meta.url);
const runtime = await import(MODULE.href).catch(error => ({ importError: error }));
const read = path => readFileSync(new URL(path, ROOT), 'utf8');
const diagnostics = () => {
  assert.equal(runtime.importError, undefined, 'the runtime module must exist and load without starting a runtime');
  assert.equal(typeof runtime.runWithHandlerNativeWaitContext, 'function');
  assert.equal(typeof runtime.assertHandlerNativeWaitAllowed, 'function');
  return runtime;
};
const run = (callback, options = {}) => diagnostics().runWithHandlerNativeWaitContext({ mode: 'test', ...options }, callback);
const isViolation = error => error?.code === 'HANDLER_NATIVE_WAIT_FORBIDDEN';
const expectViolation = async callback => assert.rejects(async () => callback(), isViolation);
const terminal = Object.freeze({ commandId: 'fixture-command', status: 'CONFIRMED' });
function commandWait(counters = {}) {
  return () => waitForCommandResult({
    getOwnershipCommand: async () => { counters.reads = (counters.reads ?? 0) + 1; return terminal; },
    resultWake: { subscribe() { counters.subscriptions = (counters.subscriptions ?? 0) + 1; return { close() {} }; } },
  }, { characterId: 9 }, 9, terminal.commandId);
}

// Extract *actual* source nodes, never import dashboard.mjs (its top level starts a server and DB).
// compileFunction keeps the source filename/line numbers, so exact callsite permits are exercised as real source.
function sourceFile(path) {
  const text = read(path);
  return { text, ast: ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS) };
}
function extractFunction(path, name, bindings, sourceTransform = text => text) {
  const text = sourceTransform(read(path));
  const ast = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  let found;
  function visit(node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) found = node;
    else ts.forEachChild(node, visit);
  }
  visit(ast);
  assert.ok(found, `real function ${path}#${name} exists`);
  const start = found.getStart(ast);
  const line = ast.getLineAndCharacterOfPosition(start).line;
  const declaration = text.slice(start, found.end).replace(/^export\s+/, '');
  const factory = vm.compileFunction(`${declaration}\nreturn ${name};`, Object.keys(bindings), {
    filename: fileURLToPath(new URL(path, ROOT)), lineOffset: line,
  });
  return factory(...Object.values(bindings));
}
function dashboardBindings(extra = {}) {
  return {
    ...diagnostics(),
    getOwnershipCommand: async () => terminal,
    readOwnershipCommand: async () => terminal, // main (W2) reads commands through readOwnershipCommand
    sleep: () => { throw Error('fixture must not sleep'); },
    persistentAgentResultWake: null,
    waitForCommandResult,
    stateSseBroker: { relay: null },
    awaitLiveRevisionOnRelay: awaitLiveRevision,
    farmOperations: { onSuperseded: () => () => {} },
    ...extra,
  };
}

test('ALS API exists; outside HTTP handlers real result waits remain legal', async () => {
  diagnostics();
  assert.equal(await commandWait()(), terminal);
  assert.equal(await awaitLiveRevision(null, 9, 1), false);
  assert.doesNotThrow(() => runtime.assertHandlerNativeWaitAllowed('fixture-background'));
});

test('real command wait checks at entry, before subscribe or authorized SQL read', async () => {
  const counters = {}, events = [];
  await expectViolation(() => run(commandWait(counters), { onViolation: event => events.push(event) }));
  assert.equal(events.length, 1, 'the actual entry reports exactly once before throwing');
  assert.equal(events[0].code, 'HANDLER_NATIVE_WAIT_FORBIDDEN');
  assert.deepEqual(counters, {}, 'even a terminal cached/DB row cannot hide a forbidden wait invocation');
});

test('real relay revision wait checks before mirror, fast-return, subscribe or timer', async () => {
  let effects = 0;
  const relay = { onEvent() { effects++; } }, live = { mirror() { effects++; return { f: { rev: 2 } }; } };
  await expectViolation(() => run(() => awaitLiveRevision(relay, 9, 1, undefined, { live })));
  await expectViolation(() => run(() => awaitLiveRevision(null, 9, 1)));
  assert.equal(effects, 0);
});

test('receiver constructed outside HTTP still checks subscribe().wait at invocation', async () => {
  const receiver = createCommandResultWakeReceiver(0); // Explicitly disabled: cannot bind UDP.
  const subscription = receiver.subscribe(9);
  try {
    await expectViolation(() => run(() => subscription.wait(0)));
  } finally { subscription.close(); receiver.close(); }
});

test('handmade Native result/relay promises cannot bypass the guarded seeds', async () => {
  const receiver = createCommandResultWakeReceiver(0);
  const transport = new TcpHubTransport({ port: 0 }); // Constructor only; never start or subscribe.
  const relay = new PaNotifyRelay({ transport });
  try {
    for (const register of [callback => receiver.listen(callback), callback => transport.onEvent(callback), callback => relay.onEvent(callback)]) {
      let rejectObserved;
      // Registration must reject synchronously inside the executor; no fake event or timeout is needed.
      await expectViolation(() => run(() => new Promise((resolve, reject) => {
        rejectObserved = reject;
        register(resolve);
        reject(Error('unguarded handmade wait registered'));
      })));
      assert.equal(typeof rejectObserved, 'function');
    }
  } finally { receiver.close(); transport.stop(); }
});

test('background stream listeners are not mistaken for HTTP Native-result waits', () => {
  const receiver = createCommandResultWakeReceiver(0);
  const transport = new TcpHubTransport({ port: 0 });
  const relay = new PaNotifyRelay({ transport });
  try {
    const offWake = receiver.listen(() => {});
    transport.onEvent(() => {});
    const offRelay = relay.onEvent(() => {});
    offWake(); offRelay();
  } finally { receiver.close(); transport.stop(); }
});

test('real dashboard W and ALR wrapper entries reject before delegating', async () => {
  for (const name of ['waitForResetCommand', 'awaitLiveRevision']) {
    let delegated = 0;
    const fn = extractFunction('ops/ro-stack/dashboard.mjs', name, dashboardBindings({
      waitForCommandResult() { delegated++; return terminal; },
      awaitLiveRevisionOnRelay() { delegated++; return false; },
    }));
    await expectViolation(() => run(() => fn({ characterId: 9 }, 9, 'fixture-command')));
    assert.equal(delegated, 0, `${name} must check its own entry, not rely on a lower layer`);
  }
});

const INVOCATIONS = [
  ['direct', W => W()],
  ['optional call', W => W?.()],
  ['call', W => W.call(null)],
  ['apply', W => W.apply(null, [])],
  ['bind', W => W.bind(null)()],
  ['bound alias', W => { const run = W.bind(null); return run(); }],
  ['destructuring alias', W => { const { go: run } = { go: W }; return run(); }],
  ['computed property', W => { const key = 'go'; return { [key]: W }[key](); }],
  ['symbol property', W => { const key = Symbol(); return { [key]: W }[key](); }],
  ['getter', W => ({ get go() { return W; } }).go()],
  ['factory returning callback', W => (() => W)()()],
  ['nested wrapper', W => { const inner = () => W(); const outer = () => inner(); return outer(); }],
  ['Promise callback', W => Promise.resolve().then(W)],
  ['queueMicrotask callback', W => new Promise((resolve, reject) => queueMicrotask(() => { Promise.resolve().then(W).then(resolve, reject); }))],
  ['Reflect.apply', W => Reflect.apply(W, null, [])],
  ['eval alias', W => { const e = eval; return e('globalThis.__nativeWaitRuntimeFixture()'); }],
  ['new Function', W => new Function('w', 'return w()')(W)],
  ['Function constructor alias', W => { const F = Function; return new F('w', 'return w()')(W); }],
  ['vm.runInNewContext', W => vm.runInNewContext('w()', { w: W })],
  ['catch-bound callable', W => { try { throw W; } catch (caught) { return caught(); } }],
  ['unknown call result', W => { const deps = { pick: () => W }; return deps.pick()(); }],
];
test('real guarded wait catches dynamic invocation forms without name-based decisions', async () => {
  for (const [label, invoke] of INVOCATIONS) {
    const W = commandWait();
    const prior = Object.getOwnPropertyDescriptor(globalThis, '__nativeWaitRuntimeFixture');
    Object.defineProperty(globalThis, '__nativeWaitRuntimeFixture', { configurable: true, value: W });
    try { await expectViolation(() => run(() => invoke(W))); }
    catch (error) { throw new Error(label, { cause: error }); }
    finally {
      if (prior) Object.defineProperty(globalThis, '__nativeWaitRuntimeFixture', prior);
      else delete globalThis.__nativeWaitRuntimeFixture;
    }
  }
});

test('computed dynamic import of the actual seed retains HTTP ALS context', async () => {
  await expectViolation(() => run(async () => {
    const path = '../ops/ro-stack/persistent-agent/' + 'stat-command-queue.mjs';
    const namespace = await import(path);
    return namespace['waitFor' + 'CommandResult']({ getOwnershipCommand: async () => terminal }, {}, 9, 'c');
  }));
});

test('every formerly fail-closed opaque case executes with a concrete Native-wait input or a negative control', async () => {
  diagnostics();
  const { fixture, RUNTIME_NATIVE_WAIT_CASES } = await import('./test-check-no-handler-native-wait.mjs?fixtures-only');
  assert.ok(RUNTIME_NATIVE_WAIT_CASES.length > 0, 'the static suite exports all migrated cases');
  const failures = [], visited = [];
  for (const row of RUNTIME_NATIVE_WAIT_CASES.flatMap(row => [row, ...(row.variants ?? [])])) {
    const directory = mkdtempSync(join(process.env.G211_HANDLER_WAIT_FIXTURE_ROOT ?? tmpdir(), 'g211-handler-native-wait-'));
    const key = '__g211RuntimeWaitFixture';
    const originals = new Map();
    const saveGlobal = (name, value) => {
      if (!originals.has(name)) originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
      Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    };
    const monitor = { attempts: 0, handlers: [] };
    const events = [];
    const W = () => { monitor.attempts++; return commandWait()(); };
    const inputs = row.inputs;
    const functions = {
      seed: W,
      returnSeed: () => W,
      loadSeed: async () => W,
      invokeGetter: object => object.get()(),
      returnWaitHandler: () => () => W(),
    };
    try {
      saveGlobal(key, monitor);
      for (const [name, kind] of Object.entries(inputs.globalFunctions ?? {})) {
        assert.equal(typeof functions[kind], 'function', `known global factory ${kind}`);
        saveGlobal(name, functions[kind]);
      }
      const files = fixture(row.runtimeSpec ?? row.spec);
      const commandModule = pathToFileURL(fileURLToPath(new URL('ops/ro-stack/persistent-agent/stat-command-queue.mjs', ROOT))).href;
      const relayModule = pathToFileURL(fileURLToPath(new URL('ops/ro-stack/persistent-agent/await-live-revision.mjs', ROOT))).href;
      for (const file of files) {
        let text = file.text;
        if (file.path.endsWith('/persistent-agent/stat-command-queue.mjs')) text =
          `import {waitForCommandResult as realWait} from ${JSON.stringify(commandModule)};\n` +
          `export function waitForCommandResult(){globalThis.${key}.attempts++;return realWait({getOwnershipCommand:async()=>({status:'CONFIRMED'})}, {}, 9, 'c');}\nexport function plain(){return 1;}\n`;
        if (file.path.endsWith('/persistent-agent/await-live-revision.mjs')) text =
          `import {awaitLiveRevision as realWait} from ${JSON.stringify(relayModule)};\n` +
          `export function awaitLiveRevision(){globalThis.${key}.attempts++;return realWait(null,9,1);}\n`;
        if (file.path === 'ops/ro-stack/fixture-server.mjs') text =
          `export const __runtimeTasks=[];\nconst setTimeout=(callback)=>{__runtimeTasks.push(Promise.resolve().then(callback));return 0;};\n` +
          text.replaceAll("from 'node:http'", "from './fixture-http.mjs'") + '\nexport {handle};\n';
        const target = join(directory, file.path);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, text, 'utf8');
      }
      writeFileSync(join(directory, 'ops/ro-stack/fixture-http.mjs'),
        `export function createServer(callback){if(typeof callback==='function')globalThis.${key}.handlers.push(callback);return {on(){return this;},once(){return this;},addListener(){return this;},prependListener(){return this;}};}\nexport default {createServer};\n`, 'utf8');
      const module = await import(pathToFileURL(join(directory, 'ops/ro-stack/fixture-server.mjs')).href);
      const request = {
        name: inputs.name, flag: inputs.flag, callback: functions[inputs.requestCallback],
        deps: { callback: functions[inputs.requestDepsCallback] },
      };
      for (const [name, kind] of Object.entries(inputs.depsFunctions ?? {})) {
        assert.equal(typeof functions[kind], 'function', `known dependency factory ${kind}`);
        request.deps[name] = functions[kind];
      }
      let caught;
      await run(async () => {
        try {
          if (row.dispatchCapturedHandler) {
            assert.equal(monitor.handlers.length, 1, 'the unresolved factory really registered one HTTP handler');
            await monitor.handlers[0](request, { end() {}, setHeader() {} });
          } else await module.handle(request, { end() {}, setHeader() {} });
        } catch (error) { caught = error; }
        const tasks = await Promise.allSettled(module.__runtimeTasks);
        for (const task of tasks) if (task.status === 'rejected') caught ??= task.reason;
      }, { onViolation: event => events.push(event) });
      if (row.expectedWait) {
        assert.ok(monitor.attempts > 0, 'the executable input must really invoke a Native wait');
        assert.ok(events.length > 0, 'runtime must report a violation even if handler code catches it');
        if (caught) assert.ok(isViolation(caught), `unexpected error: ${caught.stack}`);
      } else {
        assert.equal(monitor.attempts, 0, 'a callback returning a function is not a Native wait');
        assert.deepEqual(events, [], 'plain opaque code has no false positive');
        if (row.expectedError) assert.equal(caught?.name, row.expectedError);
        else assert.equal(caught, undefined);
      }
      visited.push(row.label);
    } catch (error) { failures.push(`${row.label}: ${error.stack}`); }
    finally {
      for (const [name, prior] of originals) {
        if (prior) Object.defineProperty(globalThis, name, prior);
        else delete globalThis[name];
      }
      rmSync(directory, { recursive: true, force: true });
    }
  }
  assert.deepEqual(failures, []);
  assert.equal(visited.length, RUNTIME_NATIVE_WAIT_CASES.reduce((count, row) => count + 1 + (row.variants?.length ?? 0), 0));
});

test('plain unknown functions/properties, callbacks, eval and vm are not violations', async () => {
  const events = [];
  const answer = await run(async () => {
    const deps = { arbitrary: () => 7 };
    const key = 'arbitrary';
    assert.equal(deps[key](), 7);
    assert.equal(await Promise.resolve().then(deps[key]), 7);
    assert.equal(new Function('return 7')(), 7);
    assert.equal(vm.runInNewContext('7'), 7);
    const waitForResetCommand = () => 7; // A familiar spelling is not evidence of Native waiting.
    assert.equal(waitForResetCommand(), 7);
    return 7;
  }, { onViolation: event => events.push(event) });
  assert.equal(answer, 7);
  assert.deepEqual(events, []);
});

test('real injection factories only create closures; new calls to the returned waiting handlers still reject', async () => {
  const events = [];
  let effects = 0;
  const unused = () => { effects++; throw Error('a closure-only factory must not execute its dependencies'); };
  // G8L-211 P-ASYNC-Q merge: the stat queue no longer waits (P-STAT removed), so it is checked as a control below, not here.
  const returned = await run(() => [
    createCrSupplyConfigTestRoute({ resolveAdminContext: unused, requestBody: unused, json: unused,
      enabled: unused, instancesRoot: 'unused-runtime-fixture', store: { read: unused, write: unused } }),
    createAdminRescueRoute({ sql: unused, escapeSql: unused, resolveContext: unused,
      originAllowed: unused, requestBody: unused, json: unused, issueGrant: unused, wake: unused,
      audit: unused, store: { read: unused, write: unused, backup: unused } }),
  ], { onViolation: event => events.push(event) });
  assert.deepEqual(events, [], 'building the two waiting factories is not a Native wait');
  assert.equal(effects, 0);
  for (const handler of returned) {
    assert.equal(typeof handler, 'function');
    await expectViolation(() => run(() => handler(), { onViolation: event => events.push(event) }));
  }
  assert.equal(events.length, returned.length, 'returned handlers require their own exact call edge');
  assert.equal(effects, 0, 'unlisted returned-handler entry rejects before dependency work');
});

test('P-ASYNC-Q: the stat queue handler is not a Native wait (no violation inside an HTTP scope)', async () => {
  const events = [];
  let effects = 0;
  const unused = () => { effects++; throw Error('the refusal comes before any dependency'); };
  class HttpError extends Error { constructor(status, message) { super(message); this.statusCode = status; } }
  const handler = await run(() => createServerAgentStatQueue({ HttpError, baseStats: new Set(['str']), commandIdPattern: /^x$/,
    queueOwnershipCommand: unused, STATE_REVISION: Symbol('rev') }), { onViolation: event => events.push(event) });
  await assert.rejects(() => run(() => handler({ characterId: 0 }, 'str'), { onViolation: event => events.push(event) }),
    error => error instanceof HttpError && error.statusCode === 409);
  assert.deepEqual(events, [], 'the stat queue raises no HANDLER_NATIVE_WAIT_FORBIDDEN');
  assert.equal(effects, 0);
});

test('production logs a structured violation but does not throw or change the wait result', async () => {
  const events = [], counters = {};
  const answer = await run(commandWait(counters), { mode: 'production', onViolation: event => events.push(event) });
  assert.equal(answer, terminal);
  assert.equal(counters.reads, 1);
  assert.equal(events.length, 1);
  assert.equal(events[0].code, 'HANDLER_NATIVE_WAIT_FORBIDDEN');
  assert.equal(typeof events[0].kind, 'string');
});

test('test/production modes are isolated per concurrent scope; outside scope stays unmarked', async () => {
  const production = [];
  const results = await Promise.allSettled([
    run(async () => { await Promise.resolve(); return commandWait()(); }),
    run(async () => { await Promise.resolve(); return commandWait()(); }, { mode: 'production', onViolation: event => production.push(event) }),
    Promise.resolve().then(commandWait()),
  ]);
  assert.equal(results[0].status, 'rejected');
  assert.ok(isViolation(results[0].reason));
  assert.equal(results[1].status, 'fulfilled');
  assert.equal(results[2].status, 'fulfilled');
  assert.equal(production.length, 1);
  assert.equal(await commandWait()(), terminal, 'a completed or rejected handler cannot leak into later work');
});

test('exceptions and nested callbacks cannot leak a genuinely consumed legacy permit to a sibling wait', async () => {
  const { call, receipt } = resetChain();
  const events = [];
  await expectViolation(() => run(async () => {
    assert.equal((await call()).command, receipt, 'first execute the real valid permit chain');
    assert.deepEqual(events, [], 'the real chain must be allowed, not merely caught');
    try { await Promise.resolve().then(commandWait()); } catch (error) { assert.ok(isViolation(error)); }
    return commandWait()();
  }, { onViolation: event => events.push(event) }));
  assert.equal(events.length, 2, 'only the two new sibling waits violate');
});

test('legacy exemption API cannot be used at a new callsite by copying an existing row', async () => {
  const { withLegacyHandlerNativeWaitPermit } = diagnostics();
  assert.equal(typeof withLegacyHandlerNativeWaitPermit, 'function');
  const list = JSON.parse(read('scripts/handler-native-wait-allowlist.json')).entries;
  const row = list.find(entry => entry.site.includes('waitForResetCommand::call:waitForCommandResult'));
  assert.ok(row);
  await expectViolation(() => run(() => withLegacyHandlerNativeWaitPermit(
    row.site, row.at, 'waitForCommandResult', commandWait(),
  )));
});

test('an unlisted call to an existing waiting wrapper is rejected before wrapper work', async () => {
  const bindings = dashboardBindings();
  // Calling through the *real* allowed wrapper must not inherit its old leaf exemption.
  const wrapper = extractFunction('ops/ro-stack/dashboard.mjs', 'queueCharacterReset', bindings);
  await expectViolation(() => run(() => wrapper({ characterId: 9 }, 'stat', 'new-command')));
});

function existingRouteCall(bindings, sourceTransform = text => text) {
  const path = 'ops/ro-stack/dashboard.mjs';
  const text = sourceTransform(read(path));
  const ast = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  let call;
  function visit(node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'queueCharacterReset'
      && node.arguments.map(arg => arg.getText(ast)).join(',') === 'account,type,commandId') call = node;
    ts.forEachChild(node, visit);
  }
  visit(ast);
  assert.ok(call, 'real /api/character-reset call exists');
  // Instrumentation wraps this original call, without granting the entire route or wrapper an exemption.
  for (let parent = call.parent; parent && !ts.isStatement(parent); parent = parent.parent) {
    if (ts.isCallExpression(parent) && parent.expression.getText(ast) === 'withLegacyHandlerNativeWaitPermit') { call = parent; break; }
  }
  const start = call.getStart(ast), location = ast.getLineAndCharacterOfPosition(start);
  const body = `return (\n${' '.repeat(location.character)}${call.getText(ast)}\n);`;
  return vm.compileFunction(body, Object.keys(bindings), {
    filename: fileURLToPath(new URL(path, ROOT)), lineOffset: location.line - 1,
  }).bind(null, ...Object.values(bindings));
}
// No stored command yet and the character is farming: queueCharacterReset reaches its safe-stop wait.
function stopPath() {
  class HttpError extends Error { constructor(statusCode, message) { super(message); this.statusCode = statusCode; } }
  let reads = 0;
  return { HttpError, SERVER_AGENT_OWNER: 'SERVER_AGENT',
    readOwnershipCommand: async () => { if (reads++ === 0) throw new HttpError(404, 'command_not_found'); return terminal; },
    readCharacterControllerStatus: async () => ({ available: true, controller: 'SERVER_AGENT' }),
    readCharacterResetCooldowns: async () => ({ stat: { available: true }, skill: { available: true } }),
    readAgentStateRow: async () => ({ agentMode: 'AUTO_FARM', revision: 8 }),
    queueOwnershipCommand: async () => ({ commandId: terminal.commandId, status: 'QUEUED' }) };
}
function resetChain(sourceTransform = text => text, wrapperTransform = text => text, extra = {}) {
  const receipt = { ...terminal, action: 'reset_character_stat' };
  const bindings = dashboardBindings({
    HttpError: class HttpError extends Error {},
    account: { characterId: 9 }, type: 'stat', commandId: terminal.commandId,
    commandIdPattern: /^fixture-command$/,
    refuseWhileSupplying() {},
    withStatCommandLock: (_id, work) => work(),
    getOwnershipCommand: async () => receipt,
    readOwnershipCommand: async () => receipt,
    pushReadModel: { reset: () => ({ available: true }) },
    ...extra,
  });
  bindings.waitForResetCommand = extractFunction('ops/ro-stack/dashboard.mjs', 'waitForResetCommand', bindings);
  bindings.queueCharacterReset = extractFunction('ops/ro-stack/dashboard.mjs', 'queueCharacterReset', bindings, wrapperTransform);
  return { bindings, call: existingRouteCall(bindings, sourceTransform), receipt };
}

test('exact existing route-to-wrapper-to-seed chain stays allowed across an await', async () => {
  const { call, receipt } = resetChain();
  const events = [];
  const result = await run(call, { onViolation: event => events.push(event) });
  assert.equal(result.command, receipt);
  assert.deepEqual(events, []);
});

test('one legacy ticket cannot authorize two same-kind waits inside its callback', async () => {
  const completed = [], events = [];
  let seedReads = 0, seedCompletions = 0;
  const { call } = resetChain(text => text, text => {
    const ast = ts.createSourceFile('dashboard.mjs', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    const reset = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'queueCharacterReset');
    assert.ok(reset?.body, 'the real queueCharacterReset body exists');
    const start = reset.body.getStart(ast), end = reset.body.end;
    const body = text.slice(start, end);
    // G8L-211 PK-W4: the replay and result waits are gone (202 + push); the safe-stop wait is the one permit left.
    const original = '() => waitForResetCommand(account, charId, stop.commandId)';
    assert.equal(body.split(original).length - 1, 1, 'one original safe-stop wait within queueCharacterReset');
    // Change only the callback, on its existing line: the permit issuer keeps its real source coordinates.
    const changed = body.replace(original, 'async () => { await waitForResetCommand(account, charId, stop.commandId); recordFirst(); return waitForResetCommand(account, charId, stop.commandId); }');
    return text.slice(0, start) + changed + text.slice(end);
  }, {
    ...stopPath(),
    recordFirst: () => completed.push('first completed'),
    waitForCommandResult: async (dependencies, ...args) => {
      const result = await waitForCommandResult({
        ...dependencies,
        getOwnershipCommand: (...readArgs) => {
          seedReads++;
          return dependencies.getOwnershipCommand(...readArgs);
        },
      }, ...args);
      seedCompletions++;
      return result;
    },
  });
  await expectViolation(() => run(call, { onViolation: event => events.push(event) }));
  assert.deepEqual(completed, ['first completed'], 'the original ticket authorized the first actual wait');
  assert.equal(seedReads, 1, 'only the first wait reaches the real command-result read dependency');
  assert.equal(seedCompletions, 1, 'the first real command-result wait completes before the second wrapper rejects');
  assert.equal(events.length, 1, 'the second same-kind wait is the sole violation');
  assert.equal(events[0].kind, 'waitForResetCommand');
});

test('same allowed wrapper called anew after the valid chain has no residual permit', async () => {
  const { call, bindings } = resetChain();
  await run(call);
  await expectViolation(() => run(() => bindings.queueCharacterReset(bindings.account, 'stat', terminal.commandId)));
});

test('adding another unlisted call in an existing allowed route is rejected', async () => {
  const { call, bindings } = resetChain();
  await expectViolation(() => run(async () => {
    await call();
    return bindings.waitForResetCommand(bindings.account, 9, terminal.commandId);
  }));
});

test('a new unlisted wait added inside an allowed wrapper still rejects', async () => {
  const { call } = resetChain(text => text, text => text.replace('  refuseWhileSupplying(account);',
    '  refuseWhileSupplying(account); await waitForResetCommand(account, charId, commandId);'));
  await expectViolation(() => run(call));
});

test('offline manifest verifies stable edges, accepts unrelated edits and rejects issuer drift', async () => {
  const { verifyHandlerNativeWaitManifest } = await import('./generate-handler-native-wait-manifest.mjs');
  const manifest = JSON.parse(read('ops/ro-stack/persistent-agent/handler-native-wait-manifest.json'));
  const files = manifest.files.map(({ path }) => ({ path, text: read(path) }));
  const valid = verifyHandlerNativeWaitManifest({ files });
  assert.equal(valid.ok, true, 'all unmodified source images must positively verify');
  assert.deepEqual(valid.errors, []);
  const path = 'ops/ro-stack/dashboard.mjs';
  const unrelated = verifyHandlerNativeWaitManifest({ files: files.map(file => file.path === path
    ? { path, text: '// unrelated shifted source\n' + file.text + '\n// changed source\n' } : file) });
  assert.equal(unrelated.ok, true, unrelated.errors.join('\n'));
  const entry = manifest.files.find(file => file.path === path).entries[0];
  const result = verifyHandlerNativeWaitManifest({ files: [{ path,
    text: read(path).replaceAll('\r\n', '\n').replace(entry.source, entry.source.replace('() =>', '() => /* issuer drift */')) }] });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some(error => String(error).includes('manifest source drift: ' + path)));
});

test('real dashboard HTTP callback marks its work even with latency tracing disabled', async () => {
  const path = 'ops/ro-stack/dashboard.mjs';
  const { ast } = sourceFile(path);
  const declaration = ast.statements.find(node => ts.isVariableStatement(node)
    && node.declarationList.declarations.some(decl => ts.isIdentifier(decl.name) && decl.name.text === 'dashboardServer'));
  assert.ok(declaration);
  let handler;
  const bindings = {
    ...diagnostics(),
    runWithHandlerNativeWaitContext: (_options, callback) => run(callback),
    createServer(callback) { handler = callback; return {}; },
    runWithWebLatencyTrace: (_request, _response, callback) => callback(),
    compressReadonly: (_request, _response, callback) => callback(),
    commandGate: createCommandGate({ mode: 'enforce' }),
    requestBody: async () => assert.fail('GET must not read a command body'),
    json: () => assert.fail('registered GET must reach the real handler'),
    handleDashboardRequest: commandWait(),
  };
  assert.equal(typeof bindings.commandGate?.request, 'function', 'HTTP fixture runs the command front door, not a bypass');
  vm.compileFunction(declaration.getText(ast), Object.keys(bindings))(...Object.values(bindings));
  assert.equal(typeof handler, 'function');
  await expectViolation(() => handler({ method: 'GET', url: '/api/health' }, {}));
});

test('second real HTTP root is marked; no TCP connect callback is made a new HTTP root', async () => {
  let handler;
  const events = [];
  const fn = extractFunction('ops/ro-stack/krm-source-browser-runner.mjs', 'createSourceServer', {
    ...diagnostics(),
    runWithHandlerNativeWaitContext: (_options, callback) => run(callback, { onViolation: event => events.push(event) }),
    createServer(callback) { handler = callback; return {}; },
    isExternalAsset: () => false,
    syntheticApi() { runtime.assertHandlerNativeWaitAllowed('fixture-native-wait'); return {}; },
  });
  fn({ blobs: new Map() });
  assert.equal(typeof handler, 'function');
  await handler({ method: 'GET', url: '/api/fixture' }, { writeHead() {}, end() {} });
  assert.equal(events.length, 1, 'the real source-server callback must mark the HTTP request before dispatch');
  for (const path of ['ops/ro-stack/dev-console/providers.mjs', 'ops/ro-stack/dashboard/public-world-health.mjs',
    'ops/ro-stack/ops-control-plane.mjs', 'ops/ro-stack/pa-notify-relay.mjs']) {
    assert.doesNotMatch(read(path), /runWithHandlerNativeWaitContext\s*\(/, `${path}: TCP connect is not an HTTP boundary`);
  }
});

test('runtime is a production dependency-free module; package/CI run both layers serially', () => {
  const text = read('ops/ro-stack/persistent-agent/handler-native-wait-context.mjs');
  assert.doesNotMatch(text, /(?:from\s*|import\s*\()\s*['"](?:typescript|\.\.\/.*scripts\/)/);
  const pkg = JSON.parse(read('package.json'));
  pkg.scripts['test:g211-notify'] = expandNotifyCommand(pkg.scripts['test:g211-notify']);
  assert.match(pkg.scripts['test:g211-notify'], /test-handler-native-wait-runtime\.mjs/);
  assert.match(pkg.scripts['test:handler-native-wait'] ?? '', /--max-old-space-size=2048/);
  assert.match(pkg.scripts['test:handler-native-wait'] ?? '', /--test-concurrency=1/);
  assert.match(pkg.scripts['test:handler-native-wait'] ?? '', /test-check-no-handler-native-wait\.mjs/);
  assert.match(pkg.scripts['test:handler-native-wait'] ?? '', /test-handler-native-wait-runtime\.mjs/);
  const ci = read('.github/workflows/ci.yml');
  assert.match(ci, /test-handler-native-wait-runtime\.mjs|npm run test:handler-native-wait/);
});

// ---- sync main (2026-10-20, DECISIONS 2026-10-19 row 1 `commandResultPush`) ----
// W2's admission read (command-result-push.mjs readAdmission) registers a hint listener on the result-wake receiver for the length of ONE
// SELECT: it only sets a flag, nothing awaits it. The receiver's `listen` is a runtime tripwire for hand-made Native waits, so it used to
// reject every command admission that ran inside an HTTP request (production: one error log per command). The real Dashboard wiring now hands
// the factory only that hint listener, behind an exact internal permit (no allowlist row, no exception).
function extractVariable(path, name, bindings) {
  const text = read(path);
  const ast = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const statement = ast.statements.find(node => ts.isVariableStatement(node)
    && node.declarationList.declarations.some(declaration => ts.isIdentifier(declaration.name) && declaration.name.text === name));
  assert.ok(statement, `real statement ${path}#${name} exists`);
  const start = statement.getStart(ast);
  const line = ast.getLineAndCharacterOfPosition(start).line;
  return vm.compileFunction(`${text.slice(start, statement.end)}\nreturn ${name};`, Object.keys(bindings), {
    filename: fileURLToPath(new URL(path, ROOT)), lineOffset: line,
  })(...Object.values(bindings));
}
async function realCommandResultPush(receiver) {
  const { createCommandResultPush } = await import('../ops/ro-stack/command-result-push.mjs');
  class HttpError extends Error {}
  return extractVariable('ops/ro-stack/dashboard.mjs', 'commandResultPush', {
    ...diagnostics(), createCommandResultPush, HttpError,
    sql: async () => '', stateSseBroker: { settings: { commandSource: 'web' }, byCharacter: new Map() },
    persistentAgentResultWake: receiver, STATIC_RECEIPT_ACTIONS: [], worldTree: { actions: [] }, farmOperations: { settleActivation() {} },
  });
}
const ADMISSION_ID = '11111111-1111-4111-8111-111111111111';
test('real Dashboard wiring: the admission read inside an HTTP request registers its hint listener without a violation (test and production mode)', async () => {
  const receiver = createCommandResultWakeReceiver(0);
  try {
    const push = await realCommandResultPush(receiver);
    const seen = [];
    assert.equal(await run(() => push.readAdmission({ accountId: 1 }, 5, ADMISSION_ID, 'hash')), null);
    assert.equal(await run(() => push.readAdmission({ accountId: 1 }, 5, ADMISSION_ID, 'hash'), { mode: 'production', onViolation: event => seen.push(event) }), null);
    assert.deepEqual(seen, [], 'production logs nothing for a normal command admission');
  } finally { receiver.close(); }
});
test('real Dashboard wiring: the hint permit is one use and one call; a hand-made listen in the same request is still a violation', async () => {
  const receiver = createCommandResultWakeReceiver(0);
  try {
    const push = await realCommandResultPush(receiver);
    await expectViolation(() => run(async () => { await push.readAdmission({ accountId: 1 }, 5, ADMISSION_ID, 'hash'); receiver.listen(() => {}); }));
    await expectViolation(() => run(async () => { receiver.listen(() => {}); }));
    await expectViolation(() => run(() => new Promise(resolve => { receiver.listen(resolve); })));
  } finally { receiver.close(); }
});
// G8L-211 PK-W4: the result wake read is gone, so the factory gets no hint listener at all (no resultWake option).
test('real Dashboard wiring: the factory is handed no result-wake listener and never the receiver (subscribe().wait stays out of reach)', async () => {
  const receiver = createCommandResultWakeReceiver(0);
  let handed;
  try {
    const { createCommandResultPush } = await import('../ops/ro-stack/command-result-push.mjs');
    class HttpError extends Error {}
    extractVariable('ops/ro-stack/dashboard.mjs', 'commandResultPush', {
      ...diagnostics(), createCommandResultPush: options => { handed = options; return createCommandResultPush(options); }, HttpError,
      sql: async () => '', stateSseBroker: { settings: { commandSource: 'web' }, byCharacter: new Map() },
      persistentAgentResultWake: receiver, STATIC_RECEIPT_ACTIONS: [], worldTree: { actions: [] }, farmOperations: { settleActivation() {} },
    });
    assert.equal(Object.hasOwn(handed, 'resultWake'), false, 'no result-wake option');
    assert.ok(Object.values(handed).every(value => value !== receiver && value !== receiver.listen), 'the receiver never reaches the factory');
  } finally { receiver.close(); }
});
