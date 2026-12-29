// G8L-211 P1-E: behaviour checks for the chat dock, run in a real Chromium against the static dashboard files
// (no backend, database, Native or player account). `transform(path, text)` lets the mutation test serve altered
// bytes from memory; nothing is written to the product directory.
import assert from 'node:assert/strict';
import {createDashboardFixture} from './dashboard-browser-fixture.mjs';
const KEY = 'ghost-island.chat-dock.v1';
const WHISPER = '密語內容-只該在打開後看到';
const PUBLIC = '一般頻道訊息';
// Independent source: DESIGN 6.3/6.4 numbers (bar 56px on phones, 60px on desktop; 44px touch targets; 60dvh cap).
const PHONE = {w: 393, h: 805, insets: {top: 0, bottom: 34, left: 0, right: 0}, bar: 64, edge: 5}; // edge = --bottom-edge (R5: the bar sits 5px off the bottom, no Home inset)
const DESK = {w: 1440, h: 900, insets: null, bar: 60};
// G8L-211 chat p1 R2 (approved mock g211-chat-p1/mock/chat-glass.html .sheet): on phones the sheet is a floating card 8px in
// from each side and 6px above the bar / Home bar / keyboard. The phone geometry checks below were migrated to it.
const CARD = {side: 8, gap: 6};

export async function chatDockChecks({transform} = {}) {
  const fixture = await createDashboardFixture(transform), {server, browser} = fixture, url = `http://127.0.0.1:${server.address().port}/`;
  try {
    // A fresh context per scenario: localStorage is the remembered state under test.
    const open = async (env) => {
      const ctx = await browser.newContext({viewport: {width: env.w, height: env.h}, isMobile: env === PHONE || !!env.insets, hasTouch: env === PHONE});
      const page = await ctx.newPage();
      if (env.visual) await page.addInitScript(() => {
        window.__chatViewport = {height: innerHeight, offsetTop: 0};
        for (const key of ['height', 'offsetTop']) Object.defineProperty(visualViewport, key, {get: () => window.__chatViewport[key]});
      });
      // Exercise the supported browser fallback without visualViewport/ResizeObserver. Nothing replaces
      // chat logic: viewport changes and (when available) ResizeObserver deliveries remain browser events.
      if (env.fallback) await page.addInitScript(() => {
        Object.defineProperty(window, 'visualViewport', {value: null, configurable: true});
        window.ResizeObserver = undefined;
      });
      if (env.beforeMount) {
        let release;
        const ready = new Promise(resolve => { release = resolve; });
        await page.route('**/chat-dock.mjs', async route => { await ready; await route.continue(); });
        await page.goto(url, {waitUntil: 'commit', timeout: 30000});
        try {
          await page.locator('#game').waitFor({state: 'attached', timeout: 30000});
          await page.evaluate(style => {
            document.getElementById('auth')?.classList.add('hidden');
            document.getElementById('game').classList.remove('hidden');
            Object.assign(document.getElementById('topBar').style, style);
          }, env.beforeMount);
        } finally { release(); }
        await page.waitForLoadState('load', {timeout: 30000});
      } else await page.goto(url, {waitUntil: 'load'});
      if (env.insets) await (await ctx.newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', {insets: env.insets});
      await showGame(page);
      return page;
    };
    const showGame = async (page) => {
      await page.evaluate(() => { document.getElementById('auth')?.classList.add('hidden'); document.getElementById('game').classList.remove('hidden'); });
      await page.waitForFunction(() => document.querySelector('#game #gameNavigation') && window.GhostIslandChatUnread && document.getElementById('chatDock').dataset.dock);
    };
    const rect = (page, sel) => page.evaluate(s => { const r = document.querySelector(s).getBoundingClientRect(); return {left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height}; }, sel);
    // Is the element's centre really what a finger would hit?
    const hit = (page, sel) => page.evaluate(s => { const el = document.querySelector(s), r = el.getBoundingClientRect(); if (!r.width || !r.height) return false;
      return !!document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest(s); }, sel);
    const say = (page, channel, message) => page.evaluate(([channel, message]) =>
      window.renderSocialDelta([{at: Date.now(), type: 'chat', channel, sender: '小明', message}]), [channel, message]);
    const dockState = page => page.evaluate(() => document.getElementById('chatDock').dataset.dock);
    const dotHidden = page => page.evaluate(() => document.getElementById('chatDockDot').hidden);
    const activeTab = page => page.evaluate(() => document.querySelector('#chatChannels .active')?.dataset.chatChannel);

    // r3e §9: the chat uses the SAME shared glass surface, dark header, light tabs and blue active/send.
    // Expectations come from r3d-pending.md:15, not the product implementation.
    // 12/24: the shared surface is the dark one of every page now (liquid-glass.css --lg-smoke), so the ink is white and the blue is the one key colour.
    {
      const page = await open(PHONE);
      assert.equal(await dockState(page), 'closed', 'first visit is collapsed');
      assert.ok(await hit(page, '#chatDockToggle'), 'collapsed chat icon is tappable above the bar');
      await page.click('#chatDockToggle');
      const skin = await page.evaluate(() => {
        const dock = document.getElementById('chatDock');
        const probe = document.createElement('div'); probe.style.cssText = 'background: var(--lg-smoke); backdrop-filter: var(--lg-smoke-blur)';
        dock.parentElement.append(probe);
        const style = el => { const s = getComputedStyle(el); return {background: s.backgroundColor, image: s.backgroundImage, blur: s.backdropFilter, color: s.color, radius: s.borderRadius}; };
        const result = {glass: dock.classList.contains('glass-pane'), dock: style(dock), shared: style(probe),
          title: style(dock.querySelector('.titlebar')), tab: style(document.querySelector('[data-chat-channel="public"]')),
          active: style(document.querySelector('#chatChannels .active')), send: style(document.getElementById('chatSend')),
          minimize: document.getElementById('chatDockMinimize').textContent,
          iconHidden: getComputedStyle(document.getElementById('chatDockToggle')).display === 'none'};
        probe.remove(); return result;
      });
      assert.equal(skin.glass, true, 'chat shares glass-pane');
      assert.deepEqual([skin.dock.background, skin.dock.blur], [skin.shared.background, skin.shared.blur], 'chat renders shared glass, not a second surface');
      assert.equal(skin.title.image, 'none', 'no dark blue title gradient');
      assert.equal(skin.title.color, 'rgb(255, 255, 255)', 'white readable title');
      assert.equal(skin.tab.radius, '20px', 'capsule channel tabs (40px high)');
      assert.equal(skin.active.color, 'rgb(255, 255, 255)', 'active channel white text');
      assert.equal(skin.active.background, 'rgb(30, 82, 200)', 'active channel blue fill');
      assert.equal(skin.send.background, 'rgb(30, 82, 200)', 'send shares the accessible blue fill');
      assert.equal(skin.minimize, '▾', 'round glass minimise chevron');
      assert.equal(skin.iconHidden, true, 'expanded chat hides collapsed icon');
      // Contrast follow-up: the full-width colon after a sender name is body text, so it takes the message's own colour
      // (it was a fixed grey #778089 = 3.7:1). Expectation = the message span's computed colour, per channel and type.
      const colons = await page.evaluate(() => {
        const rows = [['public', 'chat'], ['system', 'chat'], ['private', 'chat'], ['party', 'chat'], ['guild', 'chat'], ['public', 'emotion'], ['public', 'error']];
        window.renderSocialDelta(rows.map(([channel, type]) => ({at: Date.now(), type, channel, sender: channel === 'system' ? '系統' : '小明', message: '一起出發吧'})), true);
        return [...document.querySelectorAll('#chatFeed .chat-line')].map(line => {
          const body = line.querySelector('span'), name = line.querySelector('b');
          const marks = [getComputedStyle(name, '::after'), getComputedStyle(body, '::before')].filter(s => s.content.includes('：'));
          const shown = getComputedStyle(name).display !== 'none';
          return {cls: line.className, marks: marks.length, below: !shown || body.getBoundingClientRect().top >= name.getBoundingClientRect().bottom - 1};
        });
      });
      // G8L-211 chat p2 (user 12/06): an emote is never a chat line, so the emotion row is the one not drawn.
      assert.equal(colons.length, 6, 'every channel and type rendered, the emote dropped');
      // Migrated for G8L-211 chat p1 R2 (approved mock g211-chat-p1/mock/chat-glass.html): a message is a bubble with the
      // name and time as its header line and the text on the line below, so no colon follows the name any more.
      for (const row of colons) {
        assert.equal(row.marks, 0, `no colon after the name: ${row.cls}`);
        assert.equal(row.below, true, `message text sits below the name: ${row.cls}`);
      }
      await page.context().close();
    }

    // r3e §10: inject only browser viewport geometry, not a replacement chat implementation.
    {
      const page = await open({...PHONE, visual: true});
      await page.click('#chatDockToggle');
      await page.evaluate(() => { const input = document.getElementById('chatInput'); input.disabled = false; input.focus(); });
      for (const [height, offsetTop, event] of [[420, 0, 'resize'], [320, 0, 'resize'], [360, 22, 'scroll']]) {
        await page.evaluate(([height, offsetTop, event]) => {
          Object.assign(window.__chatViewport, {height, offsetTop}); visualViewport.dispatchEvent(new Event(event));
        }, [height, offsetTop, event]);
        await page.waitForFunction(edge => document.getElementById('chatDock').getBoundingClientRect().bottom <= edge + 1, height + offsetTop);
        const box = await rect(page, '#chatDock'), top = await rect(page, '#topBar');
        const input = await rect(page, '#chatInput'), tabs = await rect(page, '#chatChannels');
        assert.ok(box.top >= top.bottom - 1, `keyboard max-height clears actual top bar: ${box.top} >= ${top.bottom}`);
        assert.ok(input.bottom <= height + offsetTop + 1 && input.top >= box.top, 'input stays above visible keyboard edge');
        assert.ok(tabs.top >= box.top && tabs.bottom <= box.bottom, 'channel tabs remain visible with keyboard');
        assert.ok(await hit(page, '#chatInput'), 'keyboard input is hittable');
        assert.ok(await hit(page, '#chatChannels button.active'), 'keyboard channel tab is hittable');
        const overflowing = await page.evaluate(() => [...document.querySelectorAll('#chatDock > *')].filter(e => {
          const s = getComputedStyle(e); return s.display !== 'none' && ['auto', 'scroll'].includes(s.overflowY) && e.scrollHeight > e.clientHeight;
        }).map(e => e.id));
        assert.ok(overflowing.every(id => id === 'chatFeed'), 'only messages scroll vertically');
      }
      await page.evaluate(() => {
        document.getElementById('chatInput').blur();
        Object.assign(window.__chatViewport, {height: innerHeight, offsetTop: 0}); visualViewport.dispatchEvent(new Event('resize'));
      });
      await page.waitForFunction(() => !document.body.classList.contains('chat-typing'));
      assert.equal((await rect(page, '#chatDock')).bottom, PHONE.h - PHONE.bar - PHONE.edge - CARD.gap, 'keyboard close restores bar anchor');
      await page.context().close();
    }

    // r3e §11: page content keeps its width/flow; only trailing scroll space follows the real sheet height.
    {
      const page = await open(PHONE);
      const layout = () => page.evaluate(() => {
        const panel = document.querySelector('#game > .panel.active'), dock = document.getElementById('chatDock');
        const r = panel.getBoundingClientRect();
        return {padding: parseFloat(getComputedStyle(panel).paddingBottom), height: dock.getBoundingClientRect().height, left: r.left, width: r.width};
      });
      // Real product panels and their bottom-most cards: the hunt minimap and map-information service.
      for (const [tab, target] of [['hunt', '#hunt .map-window'], ['mapInfo', '#mapInfo > .window']]) {
        await page.evaluate(t => document.querySelector(`[data-tab="${t}"]`).click(), tab);
        // A static server has no map snapshot. Feed presentation data into the real renderer (no service,
        // chat, scroll, or observer logic is mocked) so this case exercises an actually long service page.
        if (tab === 'mapInfo') await page.evaluate(() => window.renderMapInfo('prontera', {
          id: 'prontera', name: '普隆德拉', totalMonsters: 12,
          monsters: Array.from({length: 12}, (_, i) => ({id: 1002 + i, name: `測試魔物 ${i + 1}`, level: 1,
            count: 1, hp: 50, element: '無', size: '小', race: '植物', baseExp: 1, jobExp: 1,
            attackMin: 1, attackMax: 2, respawnMinMs: 1000, respawnMaxMs: 1000, drops: []})),
        }));
        const closed = await layout();
        await page.click('#chatDockToggle');
        await page.evaluate(() => new Promise(requestAnimationFrame));
        const opened = await layout(), floating = await rect(page, '#chatDock');
        assert.deepEqual([floating.left, floating.right], [CARD.side, PHONE.w - CARD.side], `${tab}: sheet floats 8px in from left and right`);
        assert.ok(Math.abs(opened.padding - opened.height - CARD.gap) < 1, `${tab}: scroll reserve equals measured dock height (${opened.padding} / ${opened.height})`);
        assert.deepEqual([opened.left, opened.width], [closed.left, closed.width], `${tab}: opening preserves page layout`);
        // Content changes after opening must resize the reservation, not use the initial/canned height.
        await page.evaluate(() => { document.getElementById('chatDock').style.maxHeight = '300px'; });
        // ResizeObserver deliveries occur after layout, before paint; two rendering opportunities let
        // the browser deliver the real event without waiting for the expected product value to appear.
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const resized = await layout();
        assert.ok(resized.height < opened.height, 'test actually resizes the sheet');
        assert.ok(Math.abs(resized.padding - resized.height - CARD.gap) < 1, `${tab}: reserve follows ResizeObserver size changes`);
        // 12/06 R-版面2: the phone hunt page scrolls inside its own panel (it never draws under the bottom bar or the chat icon); other pages scroll the document.
        const scroller = "(() => { const p = document.querySelector('#game > .panel.active'); return ['auto', 'scroll'].includes(getComputedStyle(p).overflowY) ? p : document.scrollingElement; })";
        await page.evaluate(`${scroller}().scrollTop = 1e9`);
        const card = await rect(page, target), sheet = await rect(page, '#chatDock');
        assert.ok(card.bottom <= sheet.top + 1, `${tab}: last card clears chat (${card.bottom} <= ${sheet.top})`);
        assert.ok(await page.evaluate(s => {
          const el = document.querySelector(s), r = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(r.left + r.width / 2, r.bottom - 2));
        }, target), `${tab}: elementFromPoint hits the uncovered last card`);
        // Real user scroll outside the sheet stays a page scroll, with no chat interception.
        const before = await page.evaluate(`${scroller}().scrollTop`);
        assert.ok(before > 0, `${tab}: test page is genuinely scrollable (${before})`);
        // The minimap intentionally owns zoom gestures; use the page edge, outside both it and chat.
        const edge = await page.evaluate(`(s => s === document.scrollingElement ? 1 : s.getBoundingClientRect().left + 1)(${scroller}())`);
        await page.mouse.move(edge, Math.max(80, sheet.top - 30)); await page.mouse.wheel(0, -120);
        await page.waitForFunction(([y, f]) => (0, eval)(f)().scrollTop < y, [before, scroller]);
        await page.click('#chatDockMinimize');
        await page.evaluate(() => new Promise(requestAnimationFrame));
        assert.equal((await layout()).padding, closed.padding, `${tab}: collapse removes scroll reserve`);
        await page.evaluate(() => { document.getElementById('chatDock').style.removeProperty('max-height'); });
      }
      // The same reservation is inherited by every registered page, including empty data-driven services.
      await page.click('#chatDockToggle');
      const pageIds = await page.evaluate(() => [...document.querySelectorAll('#game > .panel')].map(p => p.id));
      for (const tab of pageIds) {
        await page.evaluate(t => document.querySelector(`[data-tab="${t}"]`)?.click(), tab);
        const active = await page.evaluate(() => document.querySelector('#game > .panel.active')?.id);
        assert.equal(active, tab, `${tab}: real navigation activates page`);
        const state = await layout();
        assert.ok(Math.abs(state.padding - state.height - CARD.gap) < 1, `${tab}: all-site measured scroll reserve`);
      }
      await page.context().close();
    }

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
      const barTop = PHONE.h - PHONE.bar - PHONE.edge;
      const icon = await rect(page, '#chatDockToggle');
      assert.equal(icon.left, 4, 'icon 4px from the left edge');
      assert.equal(icon.bottom, barTop - 8, 'icon rests 8px above the bar');
      assert.ok(icon.width >= 44 && icon.height >= 44, 'icon touch target >= 44');
      await page.click('#chatDockToggle');
      const win = await rect(page, '#chatDock');
      assert.deepEqual([win.left, win.right], [CARD.side, PHONE.w - CARD.side], 'sheet floats 8px in from left and right');
      assert.equal(win.bottom, barTop - CARD.gap, 'sheet bottom floats 6px above the bar top');
      assert.ok(win.height <= PHONE.h * 0.6 + 0.5, 'sheet height capped at 60dvh');
      const min = await rect(page, '#chatDockMinimize');
      assert.ok(min.width >= 44 && min.height >= 44, 'minimise touch target >= 44');
      assert.ok(min.top >= win.top && min.top < win.top + 44, 'minimise sits in the top row');
      assert.ok(win.right - min.right < 16, 'minimise hugs the right edge');
      await page.evaluate(() => { document.getElementById('chatInput').disabled = false; document.getElementById('chatInput').focus(); });
      await page.waitForFunction(() => document.body.classList.contains('chat-typing'));
      await page.waitForFunction(({h, b}) => Math.round(document.getElementById('chatDock').getBoundingClientRect().bottom) === h - b, {h: PHONE.h, b: PHONE.insets.bottom + CARD.gap}, {timeout: 3000});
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

    // r3f F2 m4: with no observer or visual viewport, the mount itself must budget the already-visible bar.
    // Hold only the module's network response until the real DOM is visible; do not invoke/mimic its helpers.
    {
      const page = await open({w: 393, h: 600, fallback: true, beforeMount: {height: '250px'}});
      await page.click('#chatDockToggle');
      const box = await rect(page, '#chatDock'), top = await rect(page, '#topBar');
      console.log('r3f initial-mount', JSON.stringify({box, top}));
      assert.ok(box.top >= top.bottom - 1, `initial mount clears already-visible top bar: ${box.top} >= ${top.bottom}`);
      await page.context().close();
    }

    // r3f F2 m2: resizing the real layout viewport is the fallback when visualViewport/RO do not exist.
    // The fixture bar moves with viewport height, so a stale top budget cannot pass by being conservative.
    {
      const page = await open({w: 393, h: 500, fallback: true, beforeMount: {top: 'calc(50vh - 100px)'}});
      await page.click('#chatDockToggle');
      const before = await rect(page, '#chatDock'), oldTop = await rect(page, '#topBar');
      assert.ok(before.top >= oldTop.bottom - 1, 'window resize fixture starts clear of top bar');
      await page.setViewportSize({width: 393, height: 600});
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const box = await rect(page, '#chatDock'), top = await rect(page, '#topBar');
      console.log('r3f window-resize', JSON.stringify({before, oldTop, box, top}));
      assert.ok(top.bottom > oldTop.bottom, 'window resize really moves the fixture top bar');
      assert.ok(box.top >= top.bottom - 1, `window resize refreshes top budget without visualViewport: ${box.top} >= ${top.bottom}`);
      assert.ok(await hit(page, '#chatInput'), 'window resize keeps input hittable');
      await page.context().close();
    }

    // r3f F2 m3: a late bar size change is not a viewport resize. Let the real ResizeObserver deliver it.
    {
      const page = await open({w: 393, h: 600});
      await page.click('#chatDockToggle');
      const before = await rect(page, '#chatDock');
      await page.evaluate(() => { document.getElementById('topBar').style.height = '250px'; });
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const box = await rect(page, '#chatDock'), top = await rect(page, '#topBar');
      console.log('r3f late-topbar', JSON.stringify({before, box, top}));
      assert.ok(box.top >= top.bottom - 1, `late top-bar resize refreshes chat budget: ${box.top} >= ${top.bottom}`);
      assert.ok(box.height < before.height, 'late top-bar resize actually shrinks chat');
      assert.ok(await hit(page, '#chatInput'), 'late top-bar resize keeps input hittable');
      await page.context().close();
    }

    // r3f F1/m1. Source: prompt.txt r3f §1 and r3d §10: no intrusion above the actual top bar;
    // input + channel tabs must stay inside the dock and remain hittable without entering typing mode.
    // Include both sides of 721px, a top inset, the reported wide/short case and a taller desktop control.
    {
      const failures = [];
      for (const env of [
        {w: 393, h: 300},
        {w: 393, h: 360, insets: {top: 24, bottom: 0, left: 0, right: 0}},
        {w: 720, h: 400}, {w: 721, h: 400},
        {w: 1440, h: 300}, {w: 1280, h: 400},
      ]) {
        const page = await open(env), label = `${env.w}x${env.h}`;
        await page.click('#chatDockToggle');
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const box = await rect(page, '#chatDock'), top = await rect(page, '#topBar');
        const input = await rect(page, '#chatInput'), tabs = await rect(page, '#chatChannels');
        const title = await rect(page, '#chatDock > .titlebar'), minimize = await rect(page, '#chatDockMinimize');
        const inputHit = await hit(page, '#chatInput'), tabHit = await hit(page, '#chatChannels button.active');
        const typing = await page.evaluate(() => document.body.classList.contains('chat-typing'));
        console.log('r3f non-typing-geometry', JSON.stringify({label, insets: env.insets, box, top, input, tabs, title, minimize, inputHit, tabHit, typing}));
        const check = (condition, message) => { if (!condition) failures.push(`${label}: ${message}`); };
        check(!typing, 'geometry is measured outside typing mode');
        check(box.top >= top.bottom - 1, `non-typing max-height clears actual top bar (${box.top} >= ${top.bottom})`);
        check(input.top >= box.top && input.bottom <= box.bottom + 1, `non-typing input stays inside dock (${input.bottom} <= ${box.bottom})`);
        check(tabs.top >= box.top && tabs.bottom <= box.bottom + 1, 'non-typing channel tabs stay inside dock');
        check(inputHit, 'non-typing input is hittable');
        check(tabHit, 'non-typing active channel tab is hittable');
        check(minimize.width >= 44 && minimize.height >= 44, 'non-typing minimise retains 44px touch target');
        check(minimize.top >= box.top && minimize.bottom <= box.bottom, 'non-typing minimise stays inside dock');
        check(await hit(page, '#chatDockMinimize'), 'non-typing minimise is hittable');
        await page.context().close();
      }
      assert.equal(failures.length, 0, failures.join('\n'));
    }
  } catch (error) { fixture.report(error); throw error; }
  finally { await fixture.close(); }
}
