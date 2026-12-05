// G8L-211 R5（中控 12/05 裁定 1b＋B）：手機 390×844 真觸控連按奧丁之眼——連點停在第一段、停手 0.4 s 才換段（odin-eye-tap-browser.mjs）。
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const browserCheck = fileURLToPath(new URL('./odin-eye-tap-browser.mjs', import.meta.url));
// WebKit 走同一條 pointerdown 路徑但真 Canvas 每格慢約 4 倍（本機 211 s），只在 REPORT 手動實測；自動入口跑 Chromium。
for (const engine of ['chromium']) {
  it(`real touch rapid taps stay on the first segment: ${engine}`, () => {
    const run = spawnSync(process.execPath, ['--max-old-space-size=2048', browserCheck, engine], {
      encoding: 'utf8', windowsHide: true, timeout: 90000, maxBuffer: 1024 * 1024,
    });
    const output = (run.stdout ?? '') + (run.stderr ?? '');
    expect(run.error, output).toBeUndefined();
    expect(run.status, output).toBe(0);
    expect(output).toContain('PASS tap ' + engine);
  }, 100000);
}
