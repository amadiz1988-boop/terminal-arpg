import { it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

it('stops a stuck second initialization script with the outer 1000ms watchdog before the third runs', () => {
  const helper = pathToFileURL(path.resolve('ops/ro-stack/tests/player-tooling/lib/headless-client.mjs')).href;
  const source = `
    const first = mark('first');
    const middle = (() => { mark('middle'); while (true) {} })();
    const last = mark('last');
  `;
  const result = spawnSync(process.execPath, ['--max-old-space-size=2048', '--input-type=module', '-e', `
    import { createHeadlessClient } from ${JSON.stringify(helper)};
    const marks = [];
    try {
      createHeadlessClient(${JSON.stringify(source)}, {
        declarations: ['first', 'middle', 'last'], bindings: { mark: value => marks.push(value) }
      });
      process.exitCode = 1;
    } catch (error) {
      console.log(JSON.stringify({ marks, code: error.code, message: error.message }));
    }
  `], { encoding: 'utf8', windowsHide: true, timeout: 4500 });
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(0);
  expect(JSON.parse(result.stdout)).toEqual({ marks: ['first', 'middle'],
    code: 'ERR_SCRIPT_EXECUTION_TIMEOUT', message: 'Script execution timed out after 1000ms' });
});
