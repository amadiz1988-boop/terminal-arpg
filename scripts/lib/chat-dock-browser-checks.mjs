// G8L-211 P1-E: behaviour checks for the chat dock, run in a real Chromium against the static dashboard files
// (no backend, database, Native or player account). `transform(path, text)` lets the mutation test serve altered
// bytes from memory; nothing is written to the product directory.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url), {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dash = path.resolve(import.meta.dirname, '../../ops/ro-stack/dashboard');
const types = {'.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json'};
const KEY = 'ghost-island.chat-dock.v1';
const WHISPER = '密語內容-只該在打開後看到';
const PUBLIC = '一般頻道訊息';
// Independent source: DESIGN 6.3/6.4 numbers (bar 56px on phones, 60px on desktop; 44px touch targets; 60dvh cap).
const PHONE = {w: 393, h: 852, insets: {top: 59, bottom: 34, left: 0, right: 0}, bar: 56};
const DESK = {w: 1440, h: 900, insets: null, bar: 60};

function serve(transform) {
  const server = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname), name = p === '/' ? 'index.html' : p.slice(1), f = path.join(dash, name);
    if (!f.startsWith(dash) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    const type = types[path.extname(f)] || 'application/octet-stream';
    res.writeHead(200, {'content-type': type});
    if (!transform || !/\.(html|css|m?js)$/.test(f)) return fs.createReadStream(f).pipe(res);
    res.end(transform(name, fs.readFileSync(f, 'utf8')));
  }).listen(0, '127.0.0.1');
  return new Promise(resolve => server.once('listening', () => resolve(server)));
}

export async function chatDockChecks({transform} = {}) {
  const server = await serve(transform), browser = await chromium.launch(), url = `http://127.0.0.1:${server.address().port}/`;
  try {
    // A fresh context per scenario: localStorage is the remembered state under test.
    const open = async (env) => {
      const ctx = await browser.newContext({viewport: {width: env.w, height: env.h}, isMobile: env === PHONE || !!env.insets, hasTouch: env === PHONE});
      const page = await ctx.newPage();
      await page.goto(url, {waitUntil: 'load'});
      if (env.insets) await (await ctx.newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', {insets: env.insets});
      await showGame(page);
      return page;
    };
    const showGame = async (page) => {
      await page.evaluate(() => { document.getElementById('auth')?.classList.add('hidden'); document.getElementById('game').classList.remove('hidden'); });
      await page.waitForFunction(() => document.querySelector('#game .tabs .nav-more-button') && window.GhostIslandChatUnread && document.getElementById('chatDock').dataset.dock);
    };
    const rect = (page, sel) => page.evaluate(s => { const r = document.querySelector(s).getBoundingClientRect(); return {left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height}; }, sel);
    // Is the element's centre really what a finger would hit?
    const hit = (page, sel) => page.evaluate(s => { const el = document.querySelector(s), r = el.getBoundingClientRect(); if (!r.width || !r.height) return false;
      return !!document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest(s); }, sel);
    const say = (page, channel, message) => page.evaluate(([channel, message]) =>
      renderSocialDelta([{at: Date.now(), type: 'chat', channel, sender: '小明', message}]), [channel, message]);
    const dockState = page => page.evaluate(() => document.getElementById('chatDock').dataset.dock);
    const dotHidden = page => page.evaluate(() => document.getElementById('chatDockDot').hidden);
    const activeTab = page => page.evaluate(() => document.querySelector('#chatChannels .active')?.dataset.chatChannel);

    // 1. Every page keeps the dock (collapsed icon, then the open window), service pages included.
    {
      const page = await open(PHONE);
      const pages = await page.evaluate(() => [...new Set([...document.querySelectorAll('#game .tabs [data-tab]')].map(b => b.dataset.tab))]);
      const services = await page.evaluate(() => [...new Set([...document.querySelectorAll('#game .world-tree-portal [data-tab]')].map(b => b.dataset.tab))]);
      assert.ok(pages.length >= 8 && services.length >= 4, `page table is real: ${pages} / ${services}`);
      for (const tab of [...pages, ...services]) {
        await page.evaluate(t => document.querySelector(`[data-tab="${t}"]`).click(), tab);
        assert.ok(await hit(page, '#chatDockToggle'), `${tab}: collapsed chat icon is on top and tappable`);
        assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('chatDock')).display), 'none', `${tab}: collapsed chat window is not shown`);
      }
      await page.click('#chatDockToggle');
      for (const tab of [...pages, ...services]) {
        await page.evaluate(t => document.querySelector(`[data-tab="${t}"]`).click(), tab);
        assert.ok(await hit(page, '#chatDock'), `${tab}: open chat window is on top`);
        assert.ok(await hit(page, '#chatDockMinimize'), `${tab}: minimise is tappable`);
      }
      await page.context().close();
    }

    // 2. First visit is collapsed; a whisper while collapsed shows a dot and never its text; opening lands on
    //    the whisper tab and clears the dot; other channels never raise the dot.
    {
      const page = await open(PHONE);
      assert.equal(await dockState(page), 'closed', 'first visit is collapsed');
      assert.equal(await dotHidden(page), true, 'no dot without unread');
      await say(page, 'public', PUBLIC);
      await page.waitForFunction(() => window.GhostIslandChatUnread.count('public') === 1);
      assert.equal(await dotHidden(page), true, 'a public message does not raise the whisper dot');
      await say(page, 'private', WHISPER);
      await page.waitForFunction(() => !document.getElementById('chatDockDot').hidden);
      assert.ok(await page.evaluate(() => getComputedStyle(document.getElementById('chatDockDot')).display !== 'none' && getComputedStyle(document.getElementById('chatDockToggle')).display !== 'none'), 'dot is rendered');
      const text = await page.evaluate(() => document.body.innerText);
      assert.ok(!text.includes(WHISPER) && !text.includes(PUBLIC), 'collapsed: no message text anywhere on screen');
      await page.click('#chatDockToggle');
      assert.equal(await activeTab(page), 'private', 'opens on the whisper tab');
      await page.waitForFunction(() => document.getElementById('chatDockDot').hidden && window.GhostIslandChatUnread.count('private') === 0);
      assert.ok(await page.evaluate(w => document.getElementById('chatFeed').innerText.includes(w), WHISPER), 'whisper text is readable once open');
      // Without a waiting whisper, opening keeps the tab the player left.
      await page.click('#chatDockMinimize');
      await page.evaluate(() => document.querySelector('[data-chat-channel="public"]').click());
      await page.click('#chatDockToggle');
      assert.equal(await activeTab(page), 'public', 'no unread whisper: tab stays');
      await page.context().close();
    }

    // 3. The state is remembered (key ghost-island.chat-dock.v1) and reload restores it.
    {
      const page = await open(PHONE), ctx = page.context();
      await page.click('#chatDockToggle');
      assert.equal(await page.evaluate(k => JSON.parse(localStorage.getItem(k)).open, KEY), true);
      await page.reload({waitUntil: 'load'});
      await showGame(page);
      assert.equal(await dockState(page), 'open', 'open survives reload');
      await page.click('#chatDockMinimize');
      assert.equal(await page.evaluate(k => JSON.parse(localStorage.getItem(k)).open, KEY), false);
      await page.reload({waitUntil: 'load'});
      await showGame(page);
      assert.equal(await dockState(page), 'closed', 'collapsed survives reload');
      await ctx.close();
    }

    // 4. Phone edges: flush left/right, sitting on the bar, 44px targets, 60dvh cap; typing drops to the Home bar.
    {
      const page = await open(PHONE);
      const barTop = PHONE.h - PHONE.bar - PHONE.insets.bottom;
      const icon = await rect(page, '#chatDockToggle');
      assert.equal(icon.left, 4, 'icon 4px from the left edge');
      assert.equal(icon.bottom, barTop - 8, 'icon rests 8px above the bar');
      assert.ok(icon.width >= 44 && icon.height >= 44, 'icon touch target >= 44');
      await page.click('#chatDockToggle');
      const win = await rect(page, '#chatDock');
      assert.deepEqual([win.left, win.right], [0, PHONE.w], 'sheet is flush left and right');
      assert.equal(win.bottom, barTop, 'sheet bottom sits on the bar top');
      assert.ok(win.height <= PHONE.h * 0.6 + 0.5, 'sheet height capped at 60dvh');
      const min = await rect(page, '#chatDockMinimize');
      assert.ok(min.width >= 44 && min.height >= 44, 'minimise touch target >= 44');
      assert.ok(min.top >= win.top && min.top < win.top + 44, 'minimise sits in the top row');
      assert.ok(win.right - min.right < 16, 'minimise hugs the right edge');
      await page.evaluate(() => { document.getElementById('chatInput').disabled = false; document.getElementById('chatInput').focus(); });
      await page.waitForFunction(() => document.body.classList.contains('chat-typing'));
      await page.waitForFunction(({h, b}) => Math.round(document.getElementById('chatDock').getBoundingClientRect().bottom) === h - b, {h: PHONE.h, b: PHONE.insets.bottom}, {timeout: 3000});
      await page.context().close();
      // A landscape notch moves the icon with the inset.
      const wide = await open({...PHONE, insets: {top: 0, bottom: 0, left: 44, right: 44}});
      assert.equal((await rect(wide, '#chatDockToggle')).left, 44, 'icon follows the left safe-area inset');
      await wide.context().close();
    }

    // 5. Desktop keeps a left panel above the bar and the same minimise.
    {
      const page = await open(DESK);
      const icon = await rect(page, '#chatDockToggle');
      assert.equal(icon.left, 16);
      assert.equal(icon.bottom, DESK.h - DESK.bar - 8);
      await page.click('#chatDockToggle');
      const win = await rect(page, '#chatDock');
      assert.deepEqual([win.left, win.width, win.bottom], [16, 440, DESK.h - DESK.bar - 8]);
      await page.click('#chatDockMinimize');
      assert.equal(await dockState(page), 'closed');
      await page.context().close();
    }

    // 6. The chat window no longer carries the generic fold button.
    {
      const page = await open(PHONE);
      assert.equal(await page.evaluate(() => document.querySelectorAll('#chatDock .window-fold-button').length), 0, 'chat has no generic fold button');
      assert.ok(await page.evaluate(() => document.querySelectorAll('#game .window:not(.social-window) > .titlebar .window-fold-button').length > 0), 'other windows still fold');
      await page.context().close();
    }
  } finally { await browser.close(); server.close(); }
}
