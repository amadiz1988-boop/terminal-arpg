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
      const open = async () => {
        if (selector === '#chatDock' && await page.locator('#chatDock').getAttribute('data-dock') !== 'open') await page.locator('#chatDockToggle').dispatchEvent('click');
        if (selector === '.lobby-list' || selector === '.lobby-dialog') await page.locator('.lobby-flyout').evaluate((n: HTMLElement) => { n.hidden = false; });
        if (selector === '#worldMapDetail') await page.locator('#worldMapOverlay').evaluate(n => n.classList.remove('hidden'));
        if (selector === '#chatChannelSettings') await page.locator('#chatDockToggle').dispatchEvent('click');
        await page.locator(selector).evaluate((node, {attr, value}) => {
          if (attr === 'class') node.classList.remove('hidden');
          else if (value === null) node.removeAttribute(attr);
          else node.setAttribute(attr, value);
        }, {attr, value});
      };
      await park(page, 1);
      const previous = await page.locator(selector).getAttribute(attr);
      await open();
      try {
        idle(await tap(page), name + ' click');
        // An outside tap may close the window. Reopen it to exercise automatic progression while it is actually open.
        await open();
        await pulse(page, 5.6);
        await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
        idle(await page.locator('.lobby-stage video').first().evaluate((v: HTMLVideoElement) => v.currentTime), name + ' auto');
        assert.equal(await page.locator('.lobby-stage video').first().evaluate((v: HTMLVideoElement) => v.paused), true, name + ' compositor cannot advance into baked shock frames');
        assert.equal(await page.locator('body').evaluate(n => n.classList.contains('lobby-shock-back')), false, name + ' no shock chrome');
      } catch (e) { failures.push(String(e)); }
      await page.locator(selector).evaluate((node, {attr, previous}) => previous === null ? node.removeAttribute(attr) : node.setAttribute(attr, previous), {attr, previous});
      await page.locator('.lobby-flyout').evaluate((n: HTMLElement) => { n.hidden = true; });
      await page.locator('#worldMapOverlay').evaluate(n => n.classList.add('hidden'));
      await page.locator('#chatDockMinimize').dispatchEvent('click');
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
      try { idle(await page.locator('.lobby-stage video').first().evaluate((v: HTMLVideoElement) => v.currentTime), name + ' no queued replay'); } catch (e) { failures.push(String(e)); }
    }
    // A real native dialog and dynamically mounted service overlays, including a hidden ancestor negative control.
    for (const cls of ['service-entry-cinematic', 'world-tree-travel-overlay', 'town-service-surface', 'hs-sheet']) {
      await park(page, 1);
      await page.evaluate(c => { const n = document.createElement('div'); n.className = c; n.id = 'calm-overlay'; document.body.appendChild(n); }, cls);
      try { idle(await tap(page), cls); } catch (e) { failures.push(String(e)); }
      await page.locator('#calm-overlay').evaluate(n => n.remove());
    }
    await park(page, 1);
    await page.evaluate(() => { const d = document.createElement('dialog'); d.id = 'calm-dialog'; document.body.appendChild(d); d.show(); });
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

const cooldownFlow = (eye: boolean) => async ({page}: {page: Page}) => {
    if (await page.locator('#chatDockMinimize').isVisible()) await page.locator('#chatDockMinimize').click();
    if (eye) await page.locator('.lobby-eye').click();
    await park(page, 1);
    await page.clock.install({time: new Date('2026-11-04T02:00:00Z')});
    await page.clock.pauseAt(new Date('2026-11-04T02:00:01Z'));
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
};
for (const eye of [false, true]) it(`idle tap plays once; playing taps and the complete five-second cooldown are ignored (eye=${eye})`, async () => {
  await withReactionLobby(cooldownFlow(eye), options);
}, 120000);

it('opening chat during a shock removes it immediately, and closing chat cannot resume it', async () => {
  await withReactionLobby(async ({page}) => {
    if (await page.locator('#chatDockMinimize').isVisible()) await page.locator('#chatDockMinimize').click();
    await park(page, 1);
    assert.ok(await tap(page) >= 5);
    await pulse(page, 5.6);
    await page.locator('#chatDockToggle').dispatchEvent('click');
    await page.waitForFunction(() => (document.querySelector('.lobby-stage video') as HTMLVideoElement).currentTime < 5);
    assert.equal(await page.locator('body').evaluate(n => n.classList.contains('lobby-shock-back')), false);
    await page.locator('#chatDockMinimize').dispatchEvent('click');
    await pulse(page, 1);
    idle(await tap(page), 'interrupted playback still has cooldown');
  }, options);
}, 120000);

it.each([
  ['valkyrie', 'valkyrie:v1', 'valkyrie-film', 5],
  ['card-alchemist', 'card-alchemist', 'card-alchemist-film', 5],
  ['merchant', 'merchant', 'merchant-film', 4.7],
  ['kafra', 'kafra:k1', 'kafra-film', 5],
] as const)('legacy %s uses the same blocked entry, fallback and click cooldown policy', async (group, id, filmClass, shockAt) => {
  await withReactionLobby(async ({page, media}) => {
    await page.route('**/assets/{ui-themes,kafra-themes}/**', route => {
      if (!/\.mp4(?:\?|$)/.test(route.request().url())) return route.fulfill({contentType: 'image/jpeg', body: media.poster});
      const body = (media.films as Record<string, Buffer>)['npcs/makeup-v2/glam.mp4'];
      const range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range || '');
      if (!range) return route.fulfill({status: 200, headers: {'content-type': 'video/webm', 'accept-ranges': 'bytes'}, body});
      const start = +range[1], end = range[2] ? Math.min(+range[2], body.length - 1) : body.length - 1;
      return route.fulfill({status: 206, headers: {'content-type': 'video/webm', 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${body.length}`}, body: body.subarray(start, end + 1)});
    });
    if (await page.locator('#chatDock').getAttribute('data-dock') !== 'open') await page.locator('#chatDockToggle').dispatchEvent('click');
    await page.locator('.lobby-show').dispatchEvent('click');
    await page.locator('[data-lobby-mode-btn="npc"]').dispatchEvent('click');
    await page.locator(`[data-group="${group}"]`).dispatchEvent('click');
    await (group === 'kafra' ? page.locator('[data-show^="kafra:"]').first() : page.locator(`[data-show="${id}"]`)).dispatchEvent('click');
    await page.locator(`.lobby-stage video.${filmClass}`).waitFor();
    await page.waitForFunction(() => (document.querySelector('.lobby-stage video') as HTMLVideoElement)?.readyState >= 2);
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)));
    await page.clock.runFor(1600);
    const blocked = await page.locator('.lobby-stage video').evaluate((v: HTMLVideoElement) => ({time: v.currentTime, paused: v.paused}));
    assert.ok(blocked.time < shockAt, 'blocked entry never seeks to shock');
    assert.equal(blocked.paused, true, 'native media is held while covered');
    assert.equal(await page.locator('.card-alchemist-fly,.lobby-cutout:not([hidden])').count(), 0, 'no delayed shock decoration');
    await page.locator('#chatDockMinimize').dispatchEvent('click');
    await pulse(page, 1);
    // Hold media at idle while advancing only the cooldown; a full-loop merchant would otherwise naturally shock again.
    await page.clock.runFor(5001);
    assert.ok(await tap(page) >= shockAt, 'uncovered fresh click shocks');
    await pulse(page, 6); await page.clock.runFor(32);
    assert.ok(await tap(page) >= 5.9, 'playing click does not rewind');
    await pulse(page, 7.6); await page.clock.runFor(32); await pulse(page, 1);
    assert.ok(await tap(page) < shockAt, 'completed shock starts cooldown');
    await page.clock.runFor(5001);
    assert.ok(await tap(page) >= shockAt, 'fresh click after five seconds shocks');
  }, {...options, transform: (p, text) => p === '/lobby-npc-registry.mjs' ? text.replace('export const LOBBY_LIST = Object.freeze([', "export const LOBBY_LIST = Object.freeze([{id: 'valkyrie'}, {id: 'card-alchemist'}, {id: 'merchant'},") : text});
}, 120000);

it.each([
  ['gate call removed', '/lobby-stage.mjs', 'canShock: () => isLobbyIdle(panel), ', ''],
  ['gate always allows', '/lobby-stage.mjs', 'export function isLobbyIdle(panel) {', 'export function isLobbyIdle(panel) { return true;'],
  ['zero cooldown', '/lobby-npc-registry.mjs', 'SHOCK_CLICK_COOLDOWN_MS = 5000', 'SHOCK_CLICK_COOLDOWN_MS = 0'],
])('kills required in-memory mutation: %s', async (name, pathname, from, to) => {
  let applied = 0;
  const probe = name === 'zero cooldown' ? cooldownFlow(true) : async ({page}: {page: Page}) => {
    await park(page, 1);
    await page.locator('#chatDock').evaluate(n => n.setAttribute('data-dock', 'open'));
    idle(await tap(page), 'chat blocks shock');
  };
  await assert.rejects(withReactionLobby(probe, {...options, transform: (p: string, text: string) => {
    if (p !== pathname) return text;
    assert.ok(text.includes(from), 'mutation anchor exists'); applied++;
    return text.replace(from, to);
  }}), error => error instanceof assert.AssertionError && !error.message.includes('mutation anchor'));
  assert.ok(applied > 0, 'mutant reached the real Dashboard');
}, 120000);
