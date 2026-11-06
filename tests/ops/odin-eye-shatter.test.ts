// G8L-211 11/04: the approved v8 triangles must cover the seam and replay in reverse.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const browserCheck = fileURLToPath(new URL('./odin-shatter-browser.mjs', import.meta.url));
for (const behavior of ['seam', 'reverse']) {
  it(`real canvas public button: ${behavior}`, () => {
    const run = spawnSync(process.execPath, ['--max-old-space-size=2048', browserCheck, behavior], {
      encoding: 'utf8', windowsHide: true, timeout: 90000, maxBuffer: 1024 * 1024,
    });
    expect(run.error, run.stderr).toBeUndefined();
    expect(run.status, run.stdout + run.stderr).toBe(0);
  }, 100000);
}

it('real canvas mutations: reverse call and seam backing are both killed', () => {
  const mutations = fileURLToPath(new URL('./odin-shatter-mutations.mjs', import.meta.url));
  const run = spawnSync(process.execPath, ['--max-old-space-size=2048', '--test', '--test-timeout=130000', mutations], {
    encoding: 'utf8', windowsHide: true, timeout: 260000, maxBuffer: 4 * 1024 * 1024,
    env: { ...process.env, NODE_TEST_CONTEXT: undefined },
  });
  const output = (run.stdout ?? '') + (run.stderr ?? '');
  expect(run.error, output).toBeUndefined();
  expect(run.status, output).toBe(0);
  expect(output).toContain('KILLED reverse-call-removed');
  expect(output).toContain('KILLED seam-backing-removed');
}, 270000);

for (const scenario of ['settled-close', 'partial-close', 'partial-open', 'settled-open']) {
  it(`real ResizeObserver settles geometry and timeline together: ${scenario}`, () => {
    const run = spawnSync(process.execPath, ['--max-old-space-size=2048', browserCheck, 'resize-' + scenario], {
      encoding: 'utf8', windowsHide: true, timeout: 90000, maxBuffer: 1024 * 1024,
    });
    const output = (run.stdout ?? '') + (run.stderr ?? '');
    expect(run.error, output).toBeUndefined();
    expect(run.status, output).toBe(0);
    expect(output).toContain('PASS resize ' + scenario);
  }, 100000);
}
