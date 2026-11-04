// User 2026-11-04, R1b/R1c: only an unobstructed lobby shocks; the eye allows it, with five seconds after playback before another tap.
import assert from 'node:assert/strict';
import {it} from 'vitest';
import {withReactionLobby, showcaseChoice, park} from '../../scripts/lib/lobby-reaction-check.mjs';

type Page = import('playwright').Page;
const options = {saved: showcaseChoice('draconia:v2')};
const tap = async (page: Page) => {
  await page.locator('.lobby-stage').dispatchEvent('click', {clientX: 4, clientY: 120});
  return page.evaluate(() => { const v = document.querySelector('.lobby-stage video') as HTMLVideoElement; v.pause(); return v.currentTime; });
};
const pulse = (page: Page, time: number) => page.evaluate(t => {
  const v = document.querySelector('.lobby-stage video') as HTMLVideoElement;
  v.pause(); v.currentTime = t; v.dispatchEvent(new Event('timeupdate'));
}, time);
const idle = (time: number, label: string) => assert.ok(time < 5, `${label}: must stay before shockAt, got ${time}`);

it('no saved guardian mounts beauty administrator A; an explicit choice is retained', async () => {
  await withReactionLobby(async ({page}) => {
    assert.equal(await page.locator('.lobby-stage video').first().getAttribute('data-film'), 'draconia:v2');
    assert.equal(await page.evaluate(() => localStorage.getItem('ghost-island.lobby-showcase.v1')), null);
  });
  await withReactionLobby(async ({page}) => {
    assert.equal(await page.locator('.lobby-stage video').first().getAttribute('data-film'), 'draconia:v3');
  }, {saved: showcaseChoice('draconia:v3')});
}, 120000);

it('every actual overlay blocks taps, automatic media progression, and deferred replay', async () => {
  await withReactionLobby(async ({page}) => {
    if (await page.locator('#chatDockMinimize').isVisible()) await page.locator('#chatDockMinimize').click();
    const failures: string[] = [];
    // Existing dashboard nodes, using the exact state their UI controllers write. No product policy is mocked.
    const cases = [
      ['chat', '#chatDock', 'data-dock', 'open'],
      ['pantheon', '.lobby-flyout', 'hidden', null],
      ['list', '.lobby-list', 'hidden', null],
      ['calculator', '.lobby-dialog', 'hidden', null],
      ['character sheet', '#topBarCharacter', 'hidden', null],
      ['menu sheet', '#topBarMenu', 'hidden', null],
      ...['worldMapOverlay', 'worldMapDetail', 'worldMapConfirm', 'worldMapTravelCinematic', 'cardArtPreview', 'cardMergeDialog', 'characterResetConfirm', 'connectionLock', 'stateStreamTakenDialog', 'chatChannelSettings'].map(id => [id, '#' + id, 'class', '']),
    ] as Array<[string, string, string, string | null]>;
    for (const [name, selector, attr, value] of cases) {
      await park(page, 1);
      const previous = await page.locator(selector).getAttribute(attr);
      await page.locator(selector).evaluate((node, {attr, value}) => value === null ? node.removeAttribute(attr) : node.setAttribute(attr, value), {attr, value});
      try {
        idle(await tap(page), name + ' click');
        await pulse(page, 5.6);
        await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
        idle(await page.locator('.lobby-stage video').first().evaluate((v: HTMLVideoElement) => v.currentTime), name + ' auto');
        assert.equal(await page.locator('body').evaluate(n => n.classList.contains('lobby-shock-back')), false, name + ' no shock chrome');
      } catch (e) { failures.push(String(e)); }
      await page.locator(selector).evaluate((node, {attr, previous}) => previous === null ? node.removeAttribute(attr) : node.setAttribute(attr, previous), {attr, previous});
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
      idle(await page.locator('.lobby-stage video').first().evaluate((v: HTMLVideoElement) => v.currentTime), name + ' no queued replay');
    }
    // A real native dialog and dynamically mounted service overlays, including a hidden ancestor negative control.
    for (const cls of ['service-entry-cinematic', 'world-tree-travel-overlay', 'town-service-surface', 'hs-sheet']) {
      await park(page, 1);
      await page.evaluate(c => { const n = document.createElement('div'); n.className = c; n.id = 'calm-overlay'; document.body.append(n); }, cls);
      try { idle(await tap(page), cls); } catch (e) { failures.push(String(e)); }
      await page.locator('#calm-overlay').evaluate(n => n.remove());
    }
    await park(page, 1);
    await page.evaluate(() => { const d = document.createElement('dialog'); d.id = 'calm-dialog'; document.body.append(d); d.show(); });
    try { idle(await tap(page), 'native dialog'); } catch (e) { failures.push(String(e)); }
    await page.locator('#calm-dialog').evaluate(n => n.remove());
    assert.deepEqual(failures, []);
  }, options);
}, 120000);

it('leaving the lobby or game releases playback instead of queueing a shock', async () => {
  await withReactionLobby(async ({page}) => {
    await page.locator('[data-tab="inventory"]').first().click();
    await page.locator('.lobby-stage').waitFor({state: 'detached'});
    assert.equal(await page.locator('.lobby-cutout').count(), 0);
    await page.locator('[data-tab="lobby"]').first().click();
    await page.locator('.lobby-stage video').waitFor();
    await page.locator('#game').evaluate(n => n.classList.add('hidden'));
    await page.locator('.lobby-stage').waitFor({state: 'detached'});
  }, options);
}, 120000);

for (const eye of [false, true]) it(`idle tap plays once; playing taps and the complete five-second cooldown are ignored (eye=${eye})`, async () => {
  await withReactionLobby(async ({page}) => {
    if (await page.locator('#chatDockMinimize').isVisible()) await page.locator('#chatDockMinimize').click();
    if (eye) await page.locator('.lobby-eye').click();
    await park(page, 1);
    await page.clock.install({time: new Date('2026-11-04T02:00:00Z')});
    await page.clock.pauseAt(new Date('2026-11-04T02:00:00Z'));
    assert.ok(await tap(page) >= 5, 'unobstructed idle click enters shock');
    await pulse(page, 6);
    await page.clock.runFor(32);
    for (let n = 0; n < 4; n++) assert.ok(await tap(page) >= 5.9, 'playing clicks cannot rewind the shock');
    await pulse(page, 7.6);
    await page.clock.runFor(32);
    await pulse(page, 1);
    idle(await tap(page), 'immediately after playback');
    await page.clock.runFor(4960);
    idle(await tap(page), 'before five seconds');
    await page.clock.runFor(80);
    assert.ok(await tap(page) >= 5, 'a fresh tap after five seconds plays');
  }, options);
}, 120000);
