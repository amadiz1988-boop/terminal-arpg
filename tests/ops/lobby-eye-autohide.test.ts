// User 2026-11-04 15:3x: hidden HUD has a three-second return key, never interrupts the animation.
import assert from 'node:assert/strict';
import {it} from 'vitest';
import {withFolderLobby} from '../../scripts/lib/lobby-folder-check.mjs';

it('hides the return key after exactly three seconds through the public lobby entry', async () => {
  await withFolderLobby(async (page: import('playwright').Page) => {
    if (await page.locator('#chatDockMinimize').isVisible()) await page.locator('#chatDockMinimize').click();
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)));
    await page.locator('.lobby-eye').click();
    await page.clock.runFor(2999);
    assert.equal(await page.locator('.lobby-eye').isVisible(), true, 'RETURN_KEY_BEFORE_DEADLINE');
    await page.clock.runFor(1);
    assert.equal(await page.locator('.lobby-eye').isVisible(), false, 'RETURN_KEY_DEADLINE');
  }, {configure: async (context: import('playwright').BrowserContext) => { await context.clock.install(); }});
}, 120000);
