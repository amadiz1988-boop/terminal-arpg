import { it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { launchChrome } from '../../ops/ro-stack/krm-test-player-browser.mjs';
import { captureBrowserTree } from '../../ops/ro-stack/krm-browser-process-tree.mjs';
import { installPowershellDelay } from './helpers/delay-powershell.mjs';

// "Loaded host" is reproduced as latency inside every PowerShell query (helpers/delay-powershell.mjs), not as CPU pressure.
// 10.5s is above the 10s step budget cleanup gives a query and inside the 4-17s a saturated host was measured at.
const SLOW_QUERY_MS = 10500;
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const profiles = () => readdirSync(tmpdir()).filter(n => n.startsWith('krm-player-browser-'));

it('a slow but healthy process query is not killed by the caller step deadline', async () => {
  const restore = installPowershellDelay(4000);
  try { expect(await captureBrowserTree(join(tmpdir(), 'krm-no-such-profile'), Date.now() + 2000)).toEqual([]); } finally { restore(); }
}, 60_000);

it('Chrome teardown settles to a fully released state when every process query is slow', async () => {
  const before = profiles();
  const restore = installPowershellDelay(SLOW_QUERY_MS);
  try {
    const browser = await launchChrome(CHROME);
    const first = await browser.cleanup();
    const settled = await browser.settleCleanup();
    expect(settled).toEqual({ browser: true, listener: true, profile_removed: true });
    // The first stage is only the 15s timing report; under these delays it is allowed to miss, but never to lose the resources.
    expect([first.browser, first.listener, first.profile_removed].every(Boolean) || Boolean(first.retained_profile)).toBe(true);
  } finally { restore(); }
  expect(profiles()).toEqual(before);
}, 180_000);

it('source browser runner reports a clean cleanup from the settled state when process queries are slow', () => {
  const hook = fileURLToPath(new URL('./helpers/delay-powershell.mjs', import.meta.url));
  const runner = fileURLToPath(new URL('../../ops/ro-stack/tests/test-krm-source-browser-runner.mjs', import.meta.url));
  const r = spawnSync(process.execPath, ['--import', pathToFileURL(hook).href, '--test', '--test-timeout=540000', '--test-name-pattern=fixture mode headless run', runner],
    { encoding: 'utf8', env: { ...process.env, KRM_TEST_POWERSHELL_DELAY_MS: String(SLOW_QUERY_MS) }, timeout: 540_000 });
  expect(r.stdout + r.stderr).toMatch(/pass 1\b/);
  expect(r.status).toBe(0);
}, 560_000);
