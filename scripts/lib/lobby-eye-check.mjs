// Public lobby entry with real private media. Clock owns UI deadlines, timeupdate owns media completion.
import assert from 'node:assert/strict';
import path from 'node:path';
import {withFolderLobby} from './lobby-folder-check.mjs';

// Escape is the keyboard equivalent of pointer recovery, including after focus was blurred.
export async function checkLobbyEyeKeyboard({transform = (_p, text) => text} = {}) {
  await withFolderLobby(async page => {
    const eye = page.locator('.lobby-eye');
    let tabs = 0;
    for (; tabs < 180; tabs++) {
      if (await eye.evaluate(e => e === document.activeElement)) break;
      await page.keyboard.press('Tab');
    }
    assert.ok(tabs < 180, 'RETURN_KEY_REACHED_BY_TAB');
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)));
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('body').evaluate(e => e.classList.contains('lobby-eye-off')), true, 'KEYBOARD_ENTERS_HIDDEN_MODE');
    await page.clock.runFor(3001);
    assert.equal(await eye.isVisible(), false, 'KEYBOARD_DEADLINE_HIDES_KEY');
    assert.equal(await eye.getAttribute('aria-hidden'), 'true');
    assert.equal(await eye.evaluate(e => getComputedStyle(e).pointerEvents), 'none');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Escape');
    assert.equal(await eye.isVisible(), true, 'KEYBOARD_CAN_RESTORE_RETURN_KEY');
    assert.equal(await eye.getAttribute('aria-hidden'), 'false', 'KEYBOARD_RESTORES_ACCESSIBILITY');
    assert.equal(await eye.evaluate(e => e === document.activeElement && e.tabIndex === 0), true, 'KEYBOARD_RESTORE_FOCUSES_KEY');
    await page.clock.runFor(2000);
    await page.keyboard.press('Escape');
    await page.clock.runFor(1001);
    assert.equal(await eye.isVisible(), true, 'KEYBOARD_REPLACES_DEADLINE');
    await page.clock.runFor(2000);
    assert.equal(await eye.isVisible(), false, 'KEYBOARD_NEW_DEADLINE_EXPIRES');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('body').evaluate(e => e.classList.contains('lobby-eye-off')), false, 'KEYBOARD_EXITS_HIDDEN_MODE');
    assert.equal(await page.locator('.lobby-show').isVisible(), true, 'KEYBOARD_RESTORES_HUD');
    await page.clock.runFor(3001);
    assert.equal(await eye.isVisible(), true, 'KEYBOARD_EXIT_CLEARS_DEADLINE');
    await page.keyboard.press('Tab');
    const focus = await page.evaluate(() => document.activeElement?.className);
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.activeElement?.className), focus, 'NORMAL_MODE_ESCAPE_DOES_NOT_STEAL_FOCUS');
  }, {
    viewport: {width: 1280, height: 900},
    configure: async context => {
      await context.clock.install();
      await context.route(/\/lobby-eye\.mjs(\?.*)?$/, async route => {
        const response = await route.fetch();
        await route.fulfill({response, body: transform('/lobby-eye.mjs', await response.text())});
      });
    },
  });
}

// R2 recovery must not depend on the shock policy, media availability or chat state.
export async function checkLobbyEyeRecovery({mode, transform = (_p, text) => text}) {
  await withFolderLobby(async page => {
    const eye = page.locator('.lobby-eye');
    await eye.waitFor();
    if (mode === 'empty') {
      await page.waitForLoadState('load');
      assert.equal(await page.locator('.lobby-stage video').count(), 0, 'MISSING_MANIFEST_NO_SHOWCASE');
    }
    if (mode === 'chat') {
      if (!await page.locator('#chatDockMinimize').isVisible()) await page.locator('#chatDockToggle').click();
      assert.equal(await page.locator('#chatDock').getAttribute('data-dock'), 'open', 'CHAT_OPEN_BLOCKS_SHOCK');
    } else if (await page.locator('#chatDockMinimize').isVisible()) await page.locator('#chatDockMinimize').click();
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)));
    await eye.click(); await page.clock.runFor(3000);
    assert.equal(await eye.isVisible(), false, 'RETURN_KEY_HIDDEN');
    if (mode === 'taken') {
      await page.evaluate(() => window.__eyePush('event: taken\ndata: {}\n\n'));
      await page.locator('#stateStreamTakenDialog:not(.hidden)').waitFor({state: 'attached'});
      const action = page.locator('#stateStreamTakenContinue');
      assert.equal(await action.isVisible(), true, 'SESSION_TAKEOVER_ACTION_REACHABLE');
      await action.click({trial: true}); // real hit testing, without claiming a session in this UI test
      assert.equal(await action.evaluate(e => {
        const r = e.getBoundingClientRect();
        return e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      }), true, 'SESSION_TAKEOVER_ACTION_HIT_TESTABLE');
      return;
    }
    await page.touchscreen.tap(4, 120);
    assert.equal(await eye.isVisible(), true, 'USER_CAN_RESTORE_RETURN_KEY');
    assert.equal(await eye.getAttribute('aria-hidden'), 'false', 'RESTORED_KEY_ACCESSIBLE');
    await page.clock.runFor(2000); await page.touchscreen.tap(4, 120);
    await page.clock.runFor(1000);
    assert.equal(await eye.isVisible(), true, 'POINTER_REPLACES_DEADLINE');
    await page.clock.runFor(2000);
    assert.equal(await eye.isVisible(), false, 'POINTER_DEADLINE_EXPIRES');
    await page.touchscreen.tap(4, 120); await eye.click();
    assert.equal(await page.locator('.lobby-show').isVisible(), true, 'OTHER_BUTTON_RESTORED');
    await page.locator('.lobby-show').click();
    assert.equal(await page.locator('.lobby-flyout').isVisible(), true, 'OTHER_BUTTON_OPERATES');
  }, {
    viewport: {width: 390, height: 844}, transform, waitForMedia: mode !== 'empty',
    configure: async context => {
      await context.clock.install();
      await context.route(/\/(lobby-eye\.mjs|lobby-stage\.css)(\?.*)?$/, async route => {
        const response = await route.fetch();
        await route.fulfill({response, body: transform(new URL(route.request().url()).pathname, await response.text())});
      });
      if (mode === 'empty') await context.route(/\/api\/auction\/assets\/.*\.json$/, route => route.fulfill({status: 404, contentType: 'application/json', body: '{}'}));
      if (mode === 'taken') await context.addInitScript(() => {
        const fetch = window.fetch.bind(window);
        window.fetch = async (...args) => {
          const response = await fetch(...args);
          const url = args[0] instanceof Request ? args[0].url : args[0].toString();
          if (!url.includes('/api/state-stream')) return response;
          const reader = response.body.getReader();
          const body = new ReadableStream({
            start(controller) {
              window.__eyePush = text => controller.enqueue(new TextEncoder().encode(text));
              void (async () => {
                try {
                  for (;;) {
                    const {done, value} = await reader.read();
                    if (done) { controller.close(); break; }
                    controller.enqueue(value);
                  }
                } catch (error) { controller.error(error); }
              })();
            },
            cancel(reason) { return reader.cancel(reason); },
          });
          return new Response(body, {status: response.status, headers: response.headers});
        };
      });
    },
  });
}

export async function checkLobbyEye({transform = (_p, text) => text, shotDir, stamp = '', insets = {top: 59, bottom: 34, left: 0, right: 0}} = {}) {
  await withFolderLobby(async page => {
    await (await page.context().newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', {insets});
    if (await page.locator('#chatDockMinimize').isVisible()) await page.locator('#chatDockMinimize').click();
    const video = page.locator('.lobby-stage video:not(.lobby-film-reaction)'), eye = page.locator('.lobby-eye');
    const pulse = async time => {
      await video.evaluate((v, t) => { v.pause(); v.currentTime = t; v.dispatchEvent(new Event('timeupdate')); }, time);
      await page.clock.runFor(32);
      await video.evaluate(v => v.pause());
    };
    const time = () => video.evaluate(v => v.currentTime);
    const key = async shown => {
      assert.equal(await eye.isVisible(), shown, shown ? 'RETURN_KEY_VISIBLE' : 'RETURN_KEY_HIDDEN');
      assert.equal(await eye.getAttribute('aria-hidden'), String(!shown), 'RETURN_KEY_ARIA');
      assert.equal(await eye.evaluate(e => e.tabIndex), shown ? 0 : -1, 'RETURN_KEY_KEYBOARD');
      if (!shown) assert.equal(await eye.evaluate(e => getComputedStyle(e).pointerEvents), 'none', 'RETURN_KEY_PASSES_TAPS');
    };
    const shot = async name => {
      if (!shotDir) return;
      const label = await page.evaluate(text => { const e = document.createElement('small'); e.textContent = text; e.style.cssText = 'position:fixed;z-index:2147483647;right:4px;bottom:38px;color:white;background:#000b;font:9px monospace;pointer-events:none'; document.body.append(e); return e.textContent; }, stamp);
      await page.screenshot({path: path.join(shotDir, name + '.png')});
      await page.evaluate(text => [...document.querySelectorAll('small')].find(e => e.textContent === text)?.remove(), label);
    };
    await pulse(1);
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)));
    await eye.click();
    const box = await eye.boundingBox();
    assert.ok(box);
    await key(true); await shot('hidden-0s');
    await page.clock.runFor(2999); await key(true);
    await page.clock.runFor(1); await key(false); await shot('hidden-3s');
    assert.equal(await eye.evaluate(e => { const r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); }), false, 'RETURN_KEY_NOT_HIT_TESTABLE');

    // The exact place formerly occupied by the key must now reach the real stage.
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    assert.ok(await time() >= 5, 'HIDDEN_STAGE_STARTS_SHOCK'); await key(false);
    await pulse(6);
    await page.mouse.click(4, 120); await key(true);
    assert.ok(await time() >= 5.9, 'PLAYING_CLICK_NEVER_REWINDS');
    await page.clock.runFor(2000);
    await page.mouse.click(4, 120);
    await page.clock.runFor(1000); await key(true); // the first deadline was replaced
    await page.clock.runFor(1999); await key(true);
    await page.clock.runFor(1); await key(false);
    await pulse(7.6); await pulse(1); await key(false); // completion never restores the key
    await page.mouse.click(4, 120);
    assert.ok(await time() < 5, 'COOLDOWN_NEVER_STARTS_SHOCK'); await key(true); await shot('cooldown-tap');
    await page.clock.runFor(3000); await key(false);
    await page.mouse.click(4, 120); await key(true);
    await page.clock.runFor(2100); // cooldown now expired, return key still visible
    await page.mouse.click(4, 120);
    assert.ok(await time() >= 5, 'VISIBLE_KEY_OUTSIDE_STARTS_SHOCK');
    await key(false); // immediately, not three seconds later
    await pulse(6); await pulse(7.6); await pulse(1); await key(false);

    // Independent approved Draconia v3 chest-mask centre (.5775, .43).
    const chest = await video.evaluate(v => {
      const r = v.getBoundingClientRect(), k = Math.max(r.width / v.videoWidth, r.height / v.videoHeight);
      const [px, py] = getComputedStyle(v).objectPosition.split(' ').map(n => parseFloat(n) / 100);
      return [r.x + (r.width - v.videoWidth * k) * px + .5775 * v.videoWidth * k, r.y + (r.height - v.videoHeight * k) * py + .43 * v.videoHeight * k];
    });
    await page.mouse.click(...chest);
    await page.locator('.lobby-film-reaction.is-on').waitFor({state: 'attached'});
    assert.equal(await page.locator('.lobby-film-reaction.is-on').count(), 1, 'CHEST_REACTS_FIRST');
    assert.ok(await time() < 5, 'CHEST_NEVER_SHOCKS'); await key(true);
    await page.clock.runFor(3000); await key(false); // pointer recovery applies to reactions too
    await page.locator('.lobby-film-reaction').evaluate(v => v.dispatchEvent(new Event('ended')));
    await pulse(1);
    await page.mouse.click(4, 120); await key(true);
    await eye.click();
    assert.equal(await page.locator('body').evaluate(e => e.classList.contains('lobby-eye-off')), false, 'RETURN_EXITS_HIDDEN_MODE');
    assert.equal(await page.locator('.lobby-show').isVisible(), true, 'CHROME_RESTORED');
    await eye.click();
    const old = await eye.elementHandle();
    await page.locator('[data-tab="hunt"]').first().evaluate(e => e.click());
    await page.locator('.lobby-controls').waitFor({state: 'detached'});
    await page.locator('[data-tab="lobby"]').first().click();
    await page.locator('.lobby-eye').waitFor();
    await page.clock.runFor(3001);
    assert.equal(await page.locator('body').evaluate(e => e.classList.contains('lobby-eye-off')), false, 'REENTRY_IS_NOT_HIDDEN');
    assert.equal(await old.evaluate(e => e.classList.contains('is-autohidden')), false, 'UNMOUNT_CLEARS_TIMER');
    assert.equal(await page.locator('.lobby-eye').isVisible(), true, 'REENTRY_HAS_NO_STALE_TIMER');
  }, {
    viewport: {width: 390, height: 844}, transform,
    configure: async context => {
      await context.clock.install();
      await context.route(/\/lobby-eye\.mjs(\?.*)?$/, async route => {
        const response = await route.fetch();
        await route.fulfill({response, body: transform('/lobby-eye.mjs', await response.text())});
      });
    },
  });
}
