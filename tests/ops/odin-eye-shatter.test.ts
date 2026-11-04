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
