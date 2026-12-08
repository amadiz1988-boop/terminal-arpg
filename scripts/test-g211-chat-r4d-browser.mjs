// G8L-211 chat p2 R4d (user 12/06: "任何地方開聊天窗，都不能被搖桿或「進入」按鈕擋住，不然沒辦法打字"), in a real Chromium against the
// static dashboard: on every page (lobby, 冒險, the Odin eye half open / fully open, explore with the stick and the enter card, full screen)
// in portrait 390x844 and landscape 844x390, the chat key, the field and the emote pad are the thing under the finger
// (elementFromPoint at their centre), the field takes typing, and the stepped-aside controls come back once the chat closes.
// SHOTS=<dir> also saves one picture per page and viewport with the pad open.
import assert from 'node:assert/strict';
import test from 'node:test';
import {createDashboardFixture} from './lib/dashboard-browser-fixture.mjs';

const VIEWS = {portrait: {width: 390, height: 844}, landscape: {width: 844, height: 390}};
const KEYBOARD = {portrait: 336, landscape: 170}; // an on-screen keyboard's height, as visualViewport reports it
const PAGES = ['lobby', 'hunt', 'eye-half', 'eye-full', 'explore', 'fs', 'fs-explore'];

async function openPage(browser, url, view, name) {
  const ctx = await browser.newContext({viewport: VIEWS[view], isMobile: true, hasTouch: true});
  const page = await ctx.newPage();
  await page.addInitScript(() => {
    window.__vv = {height: innerHeight, offsetTop: 0};
    for (const key of ['height', 'offsetTop']) Object.defineProperty(visualViewport, key, {get: () => window.__vv[key]});
  });
  await page.goto(url, {waitUntil: 'load'});
  await page.evaluate(() => { document.getElementById('auth')?.classList.add('hidden'); document.getElementById('game').classList.remove('hidden'); });
  await page.waitForFunction(() => window.ChatEmotes?.picker && document.getElementById('chatDock').dataset.dock);
  // No server behind the static page: no push stream, so no connection lock; the chat is proven open as a signed-in player sees it.
  await page.evaluate(() => {
    connectionLock = null; document.getElementById('connectionLock')?.remove();
    for (const id of ['chatInput', 'chatSend', 'voiceRecord', 'emotionToggle']) document.getElementById(id).disabled = false;
  });
  if (name !== 'lobby') await page.evaluate(() => document.querySelector('[data-tab="hunt"]').click());
  if (name.startsWith('eye') || name.includes('explore') || name.startsWith('fs')) await page.evaluate(async (name) => {
    const win = document.getElementById('log').closest('.combat-window');
    win.dataset.odinEye = 'open';
    if (name !== 'eye-half') win.classList.add('odin-eye-full');
    if (name.startsWith('fs')) {
      const {createOdinFullscreen} = await import('/odin-fullscreen.mjs');
      window.__fs = createOdinFullscreen({win, canvas: () => null});
      document.documentElement.requestFullscreen = undefined; document.documentElement.webkitRequestFullscreen = undefined; // iPhone: CSS layout only
      if (window.__fs.mode() === 'window') document.querySelector('.odin-fs-full').click();
    }
    if (name.includes('explore')) {
      const {createOdinExplore} = await import('/odin-explore.mjs');
      window.__x = createOdinExplore({win, charId: () => 1, viewerToken: () => 't', post: () => Promise.resolve({})});
      window.__x.update({allowed: true, near: [{id: 7, dst: 'prontera', d: 2}]});
    }
  }, name);
  return page;
}
// What a finger at the centre of selector reaches: true when it is the element itself (or inside it).
const onTop = (page, selector) => page.evaluate(sel => {
  const el = document.querySelector(sel), r = el?.getBoundingClientRect();
  if (!r?.width) return `${sel}: not shown`;
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return el.contains(hit) || `${sel} covered by ${hit?.tagName}.${hit?.className}`;
}, selector);
const tapCentre = async (page, selector) => {
  const r = await page.evaluate(sel => { const b = document.querySelector(sel).getBoundingClientRect(); return {x: b.left + b.width / 2, y: b.top + b.height / 2}; }, selector);
  await page.mouse.click(r.x, r.y);
};
const shown = (page, selector) => page.evaluate(sel => { const el = document.querySelector(sel); return !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'; }, selector);

for (const view of Object.keys(VIEWS)) test(`R4d open chat is never covered: ${view}`, {timeout: 300000}, async () => {
  const fixture = await createDashboardFixture(), url = `http://127.0.0.1:${fixture.server.address().port}/`;
  try {
    for (const name of PAGES) {
      const page = await openPage(fixture.browser, url, view, name), label = `${view}/${name}`;
      if (name.startsWith('fs')) assert.equal(await page.evaluate(() => document.documentElement.classList.contains('odin-fs')), true, `${label}: in full screen`);
      if (name.includes('explore')) assert.equal(await shown(page, '.odin-explore-zone'), true, `${label}: the stick is up`);
      assert.equal(await onTop(page, '#chatDockToggle'), true, `${label}: the chat key`);
      await tapCentre(page, '#chatDockToggle');
      await page.waitForFunction(() => document.getElementById('chatDock').dataset.dock === 'open');
      // The field: under the finger, takes the tap and the typing.
      assert.equal(await onTop(page, '#chatInput'), true, `${label}: the field`);
      await tapCentre(page, '#chatInput');
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'chatInput', `${label}: the tap focuses the field`);
      await page.keyboard.type('hi');
      assert.equal(await page.inputValue('#chatInput'), 'hi', `${label}: typing lands in the field`);
      assert.equal(await onTop(page, '#chatInput'), true, `${label}: the field while typing`);
      // The keyboard comes up: the field sits above it (a phone held sideways too).
      await page.evaluate(kb => { window.__vv.height = innerHeight - kb; visualViewport.dispatchEvent(new Event('resize')); }, KEYBOARD[view]);
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      const field = await page.evaluate(() => document.getElementById('chatInput').getBoundingClientRect().bottom);
      if (process.env.DBG) console.log('DBG', label, await page.evaluate(() => { const d = document.getElementById('chatDock'); return [d.dataset.kb, getComputedStyle(d).bottom, getComputedStyle(d).getPropertyValue('--chat-dock-kb'), d.getBoundingClientRect().bottom, document.body.className]; }));
      assert.ok(field <= VIEWS[view].height - KEYBOARD[view] + 1, `${label}: the field above the keyboard (bottom ${field})`);
      assert.equal(await onTop(page, '#chatInput'), true, `${label}: the field with the keyboard up`);
      await page.evaluate(() => { window.__vv.height = innerHeight; visualViewport.dispatchEvent(new Event('resize')); });
      for (const sel of ['.odin-explore-zone', '.odin-explore-enter', '.odin-fs-bar', '.odin-minimap'])
        assert.equal(await shown(page, sel), false, `${label}: ${sel} steps aside`);
      // The pad in the keyboard's place: its tabs and the field are reachable.
      await tapCentre(page, '#emotionToggle');
      await page.waitForFunction(() => document.body.classList.contains('chat-pad-open'));
      if (process.env.SHOTS) await page.screenshot({path: `${process.env.SHOTS}/r4d-${name}-${view}.png`});
      for (const sel of ['#chatInput', '#emotionToggle', '#chatPad [data-pad-tab="emo"]', '#chatPad [data-pad-tab="text"]'])
        assert.equal(await onTop(page, sel), true, `${label}: ${sel} with the pad up`);
      if (process.env.SHOTS) await page.screenshot({path: `${process.env.SHOTS}/r4d-${name}-${view}.png`});
      await tapCentre(page, '#chatInput'); // back to the keyboard: the pad goes down
      assert.equal(await page.evaluate(() => document.body.classList.contains('chat-pad-open')), false, `${label}: the field takes the pad down`);
      // Closing the chat brings everything back.
      await page.evaluate(() => document.getElementById('chatDockMinimize').click());
      await page.waitForFunction(() => document.getElementById('chatDock').dataset.dock === 'closed');
      if (name.includes('explore')) assert.equal(await shown(page, '.odin-explore-zone'), true, `${label}: the stick comes back`);
      if (name.startsWith('fs')) assert.equal(await shown(page, '.odin-fs-bar'), true, `${label}: the bar comes back`);
      await page.context().close();
    }
  } catch (error) { fixture.report(error); throw error; }
  finally { await fixture.close(); }
});
