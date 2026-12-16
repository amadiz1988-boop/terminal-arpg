// User 2026-11-04, R1b/R1c: only an unobstructed lobby shocks; the eye allows it, with five seconds after playback before another tap.
import assert from 'node:assert/strict';
import {it} from 'vitest';
import {withReactionLobby, showcaseChoice, park} from '../../scripts/lib/lobby-reaction-check.mjs';

type Page = import('playwright').Page;
const options = {saved: showcaseChoice('draconia:v2')};
declare global {
  interface Window {
    __lobbyCanShock: () => boolean;
    __lobbyQueries: number;
  }
}
const captureGate = (pathname: string, text: string) => pathname === '/lobby-npc-registry.mjs'
  ? text.replace('const allowed = () => canShock();', 'globalThis.__lobbyCanShock = canShock; const allowed = () => canShock();') : text;
const cachedOptions = {...options, transform: captureGate};
const gate = (page: Page) => page.evaluate(() => window.__lobbyCanShock());
const cacheFlow = async ({page}: {page: Page}) => {
  if (await page.locator('#chatDockMinimize').isVisible()) await page.locator('#chatDockMinimize').click();
  assert.equal(await gate(page), true, 'uncovered lobby');
  for (const [name, open, close] of [
    ['chat', '#chatDockToggle', '#chatDockMinimize'],
    ['pantheon', '.lobby-show', '.lobby-show'],
    ['inventory', '[data-tab="inventory"]', '[data-tab="lobby"]'],
    ['equipment', '[data-tab="equipment"]', '[data-tab="lobby"]'],
  ]) {
    await page.locator(open).first().dispatchEvent('click');
    assert.equal(await gate(page), false, name + ' blocks immediately');
    await page.locator(close).first().dispatchEvent('click');
    await page.locator('.lobby-stage video').waitFor();
    assert.equal(await gate(page), true, name + ' closing allows immediately');
  }
  // Dynamically mounted windows and their ancestors use the same invalidation path.
  await page.evaluate(() => {
    const host = document.createElement('div'); host.id = 'cache-host'; host.hidden = true;
    const child = document.createElement('div'); child.className = 'hs-sheet'; host.appendChild(child); document.body.appendChild(host);
  });
  assert.equal(await gate(page), true, 'a window under a hidden ancestor is not open');
  await page.locator('#cache-host').evaluate((node: HTMLElement) => { node.hidden = false; });
  assert.equal(await gate(page), false, 'ancestor visibility invalidates');
  await page.locator('#cache-host > div').evaluate(node => node.classList.remove('hs-sheet'));
  assert.equal(await gate(page), true, 'removing the window class invalidates');
  await page.locator('#cache-host > div').evaluate(node => node.setAttribute('role', 'dialog'));
  assert.equal(await gate(page), false, 'adding a dialog role invalidates');
  await page.locator('#cache-host').evaluate(node => node.remove());
  assert.equal(await gate(page), true, 'removing a window subtree invalidates');
  await page.evaluate(() => { const dialog = document.createElement('dialog'); dialog.id = 'cache-dialog'; document.body.appendChild(dialog); });
  assert.equal(await gate(page), true, 'closed native dialog');
  await page.locator('#cache-dialog').evaluate((node: HTMLDialogElement) => node.show());
  assert.equal(await gate(page), false, 'native open attribute invalidates');
  await page.locator('#cache-dialog').evaluate((node: HTMLDialogElement) => node.close());
  assert.equal(await gate(page), true, 'native dialog closes immediately');
  await page.locator('#cache-dialog').evaluate(node => node.remove());
};
const scanFlow = async ({page}: {page: Page}) => {
  if (await page.locator('#chatDockMinimize').isVisible()) await page.locator('#chatDockMinimize').click();
  await park(page, 4.4); // include the moving shock / cutout, not only the static idle crop
  const result = await page.evaluate(() => new Promise<{queries: number, frames: number, elapsed: number}>(resolve => {
    const original = Reflect.get(Document.prototype, 'querySelectorAll') as (selectors: string) => NodeListOf<Element>;
    window.__lobbyQueries = 0;
    Reflect.set(Document.prototype, 'querySelectorAll', new Proxy(original, {apply(target, receiver, args) {
      window.__lobbyQueries++;
      return Reflect.apply(target, receiver, args);
    }}));
    const video = document.querySelector('.lobby-stage video') as HTMLVideoElement;
    const start = video.currentTime;
    let frames = 0;
    const next: VideoFrameRequestCallback = (_now, meta) => {
      frames++;
      if (meta.mediaTime - start < 3) { video.requestVideoFrameCallback(next); return; }
      Reflect.set(Document.prototype, 'querySelectorAll', original);
      resolve({queries: window.__lobbyQueries, frames, elapsed: meta.mediaTime - start});
    };
    video.requestVideoFrameCallback(next);
    void video.play();
  }));
  process.stdout.write('lobby cache playback: ' + JSON.stringify(result) + '\n');
  assert.ok(result.frames > 1, 'real film frames were presented');
  assert.ok(result.elapsed >= 3, 'three seconds of real playback');
  assert.ok(result.queries <= 10, `three seconds must use at most 10 document scans, got ${result.queries}`);
};
it('cached canShock follows real chat, pantheon, inventory and equipment open/close controls', async () => {
  await withReactionLobby(cacheFlow, cachedOptions);
}, 120000);
it('three seconds of film playback do not repeatedly scan the document', async () => {
  await withReactionLobby(scanFlow, cachedOptions);
}, 120000);
it.each([
  ['cache invalidation removed', '    idle = isLobbyIdle(panel);', '', cacheFlow],
  ['film styles observed again', "'data-dock', 'role']", "'data-dock', 'role', 'style']", scanFlow],
] as const)('kills cache mutation in memory: %s', async (_name, from, to, check) => {
  let applied = 0;
  await assert.rejects(withReactionLobby(check, {...options, transform: (pathname, text) => {
    if (pathname !== '/lobby-stage.mjs') return captureGate(pathname, text);
    assert.ok(text.includes(from), 'cache mutation anchor exists'); applied++;
    return text.replace(from, to);
  }}), error => error instanceof assert.AssertionError && (_name === 'cache invalidation removed' ? /uncovered lobby|chat blocks immediately/.test(error.message) : error.message.includes('three seconds must use at most 10 document scans')));
  assert.ok(applied > 0, 'cache mutant reached the real lobby');
}, 120000);
const tap = async (page: Page) => {
  await page.locator('.lobby-stage').dispatchEvent('click', {clientX: 4, clientY: 120});
  return page.evaluate(() => { const v = document.querySelector('.lobby-stage video') as HTMLVideoElement; v.pause(); return v.currentTime; });
};
const pulse = (page: Page, time: number) => page.evaluate(t => {
  const v = document.querySelector('.lobby-stage video') as HTMLVideoElement;
  v.pause(); v.currentTime = t; v.dispatchEvent(new Event('timeupdate'));
}, time);
const idle = (time: number, label: string) => assert.ok(time < 5, `${label}: must stay before shockAt, got ${time}`);
// The film as it really runs while covered: playing, and the clock reaching just short of the shock on its own timeupdate.
const nearShockPulse = (page: Page, time: number) => page.evaluate(t => {
  const v = document.querySelector('.lobby-stage video') as HTMLVideoElement;
  v.play().catch(() => {}); v.currentTime = t; v.dispatchEvent(new Event('timeupdate'));
  return {time: v.currentTime, paused: v.paused};
}, time);
const legacyMount = async (page: Page, media: {poster: Buffer, films: unknown}, group: string, id: string, filmClass: string) => {
    // #818 asset-sw.js fetches hashed /assets/ files; only context routes see service-worker requests.
    await page.context().route('**/assets/{ui-themes,kafra-themes}/**', route => {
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
};
const legacyList = (p: string, text: string) => p === '/lobby-npc-registry.mjs' ? text.replace('export const LOBBY_LIST = Object.freeze([', "export const LOBBY_LIST = Object.freeze([{id: 'valkyrie'}, {id: 'card-alchemist'}, {id: 'merchant'}, {id: 'kafra'},") : text;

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
        assert.deepEqual(await nearShockPulse(page, 4.85), {time: 0, paused: false}, name + ' keeps playing and turns back before the baked shock frames');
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
    await legacyMount(page, media, group, id, filmClass);
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)));
    await page.clock.runFor(1600);
    const blocked = await page.locator('.lobby-stage video').evaluate((v: HTMLVideoElement) => ({time: v.currentTime, paused: v.paused}));
    assert.ok(blocked.time < shockAt, 'blocked entry never seeks to shock');
    assert.equal(blocked.paused, false, 'native media keeps playing while covered');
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
  }, {...options, transform: legacyList});
}, 120000);

// User 2026-11-04 13:15: covered means no shock, not no film. Films turn back shortly before shockAt; uncovering touches nothing.
type Film = {group: string | null, id: string, filmClass: string, shockAt: number, natural: boolean};
const FILMS: Record<string, Film> = {
  draconia: {group: null, id: 'draconia:v2', filmClass: 'lobby-film', shockAt: 5, natural: true},
  valkyrie: {group: 'valkyrie', id: 'valkyrie:v1', filmClass: 'valkyrie-film', shockAt: 5, natural: false},
  cardAlchemist: {group: 'card-alchemist', id: 'card-alchemist', filmClass: 'card-alchemist-film', shockAt: 5, natural: false},
  merchant: {group: 'merchant', id: 'merchant', filmClass: 'merchant-film', shockAt: 4.7, natural: true},
  kafra: {group: 'kafra', id: 'kafra:k1', filmClass: 'kafra-film', shockAt: 5, natural: false},
};
const coveredRun = (page: Page, shockAt: number) => page.evaluate(limit => new Promise<{paused: boolean, shocked: boolean, back: boolean, advanced: boolean}>(resolve => {
  const v = document.querySelector('.lobby-stage video') as HTMLVideoElement, from = limit - 0.9;
  v.play().catch(() => {}); v.currentTime = from;   // fast forward: the last stretch before the shock, on the film's own clock
  const seen = {paused: false, shocked: false, back: false, advanced: false};
  let low = Infinity;
  const giveUp = setTimeout(() => resolve(seen), 30000);
  const step = () => {
    const now = v.currentTime;
    seen.paused ||= v.paused; seen.shocked ||= now >= limit;
    if (now < from) { seen.back = true; low = Math.min(low, now); }
    seen.advanced = seen.back && now > low + 0.2;
    if (seen.paused || seen.shocked || seen.advanced) { clearTimeout(giveUp); resolve(seen); } else requestAnimationFrame(step);
  };
  step();
}), shockAt);
const setHidden = (page: Page, hidden: boolean) => page.evaluate(value => {
  Object.defineProperty(document, 'hidden', {configurable: true, get: () => value});
  document.dispatchEvent(new Event('visibilitychange'));
  return (document.querySelector('.lobby-stage video') as HTMLVideoElement).paused;
}, hidden);
const ambientFlow = ({group, id, filmClass, shockAt, natural}: Film) => async ({page, media}: {page: Page, media: {poster: Buffer, films: unknown}}) => {
  if (group) await legacyMount(page, media, group, id, filmClass);
  else if (await page.locator('#chatDock').getAttribute('data-dock') !== 'open') await page.locator('#chatDockToggle').dispatchEvent('click');
  assert.deepEqual(await coveredRun(page, shockAt), {paused: false, shocked: false, back: true, advanced: true}, id + ' plays on while covered, turning back before shockAt');
  assert.deepEqual(await nearShockPulse(page, shockAt - 0.15), {time: 0, paused: false}, id + ' turns back inside the guard, ahead of any ambient loop end');
  assert.equal(await setHidden(page, true), true, id + ' a hidden page still stops the film');
  assert.equal(await setHidden(page, false), false, id + ' and a visible page starts it again');
  // Back to idle: same media position, still running, no restart.
  const resume = shockAt - 0.8;
  await page.evaluate(t => new Promise(resolve => {
    const v = document.querySelector('.lobby-stage video') as HTMLVideoElement;
    v.addEventListener('seeked', resolve, {once: true}); v.currentTime = t;
  }), resume);
  await page.locator('#chatDockMinimize').dispatchEvent('click');
  const after = await page.locator('.lobby-stage video').first().evaluate((v: HTMLVideoElement) => ({time: v.currentTime, paused: v.paused}));
  assert.ok(after.time >= resume, id + ' uncovering does not rewind, got ' + after.time);
  assert.equal(after.paused, false, id + ' uncovering does not interrupt');
  if (natural) await page.waitForFunction(t => (document.querySelector('.lobby-stage video') as HTMLVideoElement).currentTime >= t, shockAt);
  else await page.waitForFunction(t => (document.querySelector('.lobby-stage video') as HTMLVideoElement).currentTime > t, after.time);
  if (!group) await page.waitForFunction(() => document.body.classList.contains('lobby-shock-back'));
};
it.each(Object.entries(FILMS))('covered %s plays its idle part, never reaches shockAt, and runs on untouched when uncovered', async (_name, film) => {
  await withReactionLobby(ambientFlow(film), film.group ? {...options, transform: legacyList} : options);
}, 120000);

it.each([
  ['pause restored', 'draconia', '/film-stage.mjs', 'const allowed = shockPolicy?.(video.currentTime) ?? true;', 'const allowed = shockPolicy?.(video.currentTime) ?? true; if (!allowed) video.pause();'],
  ['pause restored', 'cardAlchemist', '/card-alchemist-film.mjs', 'const allowed = shockPolicy?.(video.currentTime) ?? true;', 'const allowed = shockPolicy?.(video.currentTime) ?? true; if (!allowed) video.pause();'],
  ['pause restored', 'kafra', '/kafra-film.mjs', 'const allowed=shockPolicy?.(video.currentTime)??true;', 'const allowed=shockPolicy?.(video.currentTime)??true;if(!allowed)video.pause();'],
  ['pause restored', 'merchant', '/krm-frozen-shared.mjs', 'const allowed = shockPolicy?.(video.currentTime) ?? true;', 'const allowed = shockPolicy?.(video.currentTime) ?? true; if (!allowed) video.pause();'],
  ['turn-back removed', 'draconia', '/film-stage.mjs', 'nearShock(video, T.shockAt)', 'false'],
  ['turn-back removed', 'cardAlchemist', '/card-alchemist-film.mjs', 'nearShock(video, T.shockAt)', 'false'],
  ['turn-back removed', 'kafra', '/kafra-film.mjs', 'nearShock(video,KAFRA_FILM_TIMING.shockAt)', 'false'],
  ['turn-back removed', 'merchant', '/krm-frozen-shared.mjs', 'nearShock(video, MERCHANT_FILM.shoutAt - 0.2)', 'false'],
])('kills in-memory mutation: %s (%s)', async (_kind, name, pathname, from, to) => {
  let applied = 0;
  const film = FILMS[name];
  await assert.rejects(withReactionLobby(ambientFlow(film), {...options, transform: (p: string, text: string) => {
    if (p !== pathname) return film.group ? legacyList(p, text) : text;
    assert.ok(text.includes(from), 'mutation anchor exists'); applied++;
    return text.replace(from, to);
  }}), error => error instanceof assert.AssertionError && !error.message.includes('mutation anchor'));
  assert.ok(applied > 0, 'mutant reached the real Dashboard');
}, 120000);

it.each([
  ['gate call removed', '/lobby-stage.mjs', '{ canShock, onShockWindow:', '{ onShockWindow:'],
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
