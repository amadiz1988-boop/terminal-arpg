import { it, expect } from 'vitest';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { createHeadlessClient } from './lib/headless-client.mjs';

it('initializes separate declaration scripts within one watchdog resource boundary', () => {
  const run = vm.runInContext;
  let watchdogs = 0;
  vm.runInContext = function (code, context, options) {
    if (options?.timeout && ++watchdogs > 1) throw new Error('WATCHDOG_RESOURCE_EXHAUSTED');
    return run(code, context, options);
  };
  let client;
  try {
    client = createHeadlessClient(`
      // CommandTracking is a classic script loaded before declarations.
      let classicAuthEpoch = 0;
      let classicAuthLifetime = null;
      function captureClassicAccountScope() { return classicAuthEpoch; }
      function beginClassicAuthIntent() { return ++classicAuthEpoch; }
      const first = [1]
      const second = (first.push(2), first.length)
      function read() { return [first, second]; }
    `, { declarations: ['first', 'second', 'read'], settleFunctions: ['read'] });
  } finally { vm.runInContext = run; }
  expect(JSON.parse(JSON.stringify(client.call('read')))).toEqual([[1, 2], 2]);
  expect(watchdogs).toBe(1);
  expect(client.evaluate('typeof CommandTracking.post')).toBe('function');
  expect(client.call('beginClassicAuthIntent')).toBe(1);
  expect(client.call('captureClassicAccountScope')).toBe(1);
});

it('preserves script ordering and lexical bindings after an initialization error', () => {
  expect(() => createHeadlessClient('const first = later(); function later() { return 1; }',
    { declarations: ['first', 'later'] })).toThrow('later is not defined');
  expect(() => createHeadlessClient('const first = second; const second = 2;',
    { declarations: ['first', 'second'] })).toThrow('second is not defined');
  const client = createHeadlessClient('const value = 2; function read() { return value; }',
    { declarations: ['value', 'read'] });
  expect(client.context.value).toBeUndefined();
  expect(() => client.evaluate('value = 3')).toThrow('Assignment to constant variable');
  expect(client.call('read')).toBe(2);
  expect(client.evaluate("'__initialiseClient' in globalThis || '__observeClient' in globalThis")).toBe(false);
});

it('keeps interleaved clients and mutable fixtures isolated, including after cache eviction', () => {
  const source = 'const count = 0; function touch() { state.items.push(state.items.length); state.seen.add(1); state.lookup.set("x", 2); return state.items.length; }';
  const fixture = { state: { items: [], seen: new Set(), lookup: new Map() } };
  const options = { bindings: fixture, declarations: ['count', 'touch'] };
  const first = createHeadlessClient(source, options);
  const second = createHeadlessClient(source, options);
  expect(first.call('touch')).toBe(1);
  expect(first.call('touch')).toBe(2);
  expect(second.call('touch')).toBe(1);
  expect(fixture.state.items).toEqual([]);
  expect(fixture.state.seen.size).toBe(0);
  expect(fixture.state.lookup.size).toBe(0);
  for (let n = 1; n <= 6; n++) {
    const client = createHeadlessClient(`const count = ${n};`, { declarations: ['count'] });
    expect(client.evaluate('count')).toBe(n);
  }
  expect(createHeadlessClient(source, options).evaluate('count')).toBe(0);
  expect(first.call('touch')).toBe(3);
});

it('observes detached work and rejects observers without a declared function', async () => {
  let complete;
  const finished = new Promise(resolve => { complete = resolve; });
  // Return a real host promise from the fixture; do not copy a promise into the VM.
  const observed = createHeadlessClient('async function detached() { await work(); return 7; }',
    { bindings: { work: () => finished }, declarations: ['detached'], settleFunctions: ['detached'] });
  const result = observed.call('detached');
  complete();
  await observed.settle();
  expect(await result).toBe(7);
  expect(() => createHeadlessClient('const value = 1;',
    { declarations: ['value'], settleFunctions: ['value'] })).toThrow('CLIENT_OBSERVER_SCENARIO_REQUIRED:value');
  expect(() => createHeadlessClient('function work() {}',
    { settleFunctions: ['work'] })).toThrow('CLIENT_OBSERVER_SCENARIO_REQUIRED:work');
});

for (const phase of ['initialization', 'call', 'request', 'event']) {
  it(`terminates an infinite ${phase} without losing the VM watchdog`, () => {
    const helper = pathToFileURL(path.resolve('ops/ro-stack/tests/player-tooling/lib/headless-client.mjs')).href;
    const body = phase === 'initialization'
      ? 'createHeadlessClient("const value = (() => { while (true) {} })();", { declarations: ["value"] });'
      : phase === 'request'
        ? 'createHeadlessClient("const api = () => { while (true) {} }; ").request([]);'
        : phase === 'event'
          ? 'createHeadlessClient("").event("() => { while (true) {} }", {});'
          : 'createHeadlessClient("function spin() { while (true) {} }", { declarations: ["spin"] }).call("spin");';
    const result = spawnSync(process.execPath, ['--max-old-space-size=2048', '--input-type=module', '-e', `
      import { createHeadlessClient } from ${JSON.stringify(helper)};
      try { ${body} process.exitCode = 1; }
      catch (error) { console.log(error.code); if (error.code !== 'ERR_SCRIPT_EXECUTION_TIMEOUT') process.exitCode = 2; }
    `], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe('ERR_SCRIPT_EXECUTION_TIMEOUT');
  });
}
