import { it, expect } from 'vitest';
import vm from 'node:vm';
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
      const first = [1]
      const second = (first.push(2), first.length)
      function read() { return [first, second]; }
    `, { declarations: ['first', 'second', 'read'] });
  } finally { vm.runInContext = run; }
  expect(JSON.parse(JSON.stringify(client.call('read')))).toEqual([[1, 2], 2]);
  expect(watchdogs).toBe(1);
});
