// G8L-211 P1-B: 更多 -> system menu, in a real browser. Static dashboard files only: no backend, database, Native or player account.
// The menu holds the existing system page (#system), 登出 (#logout) and the server lamp (#worldLamp); they are driven through the
// production handlers (the logout click, setServices as the Native push calls it), never through the menu module.
// Expected numbers come from the task (44px tap area, flush left/right, Esc / outside tap closes) and DESIGN 6.3, not from the code under test.
import assert from 'node:assert/strict';
import {ANDROID, DESKTOP, PHONE, openPage} from './top-bar-browser-checks.mjs';
import {createDashboardFixture} from './dashboard-browser-fixture.mjs';

const SUBTABS = ['聲音', '戰鬥顯示', '介面／主題', '寵物', '帳號', '伺服器'];
const TAP = 44;
const state = page => page.evaluate(() => {
  const m = document.getElementById('topBarMenu'), more = document.getElementById('topBarMore'), r = m.getBoundingClientRect();
  return {hidden: m.hidden, shown: !m.hidden && m.getClientRects().length > 0, /* closed at once; its box fades for 180 ms more */ expanded: more.getAttribute('aria-expanded'), inMenu: m.contains(document.activeElement), onMore: document.activeElement === more,
    left: r.left, right: r.right, top: r.top, bottom: r.bottom, vw: innerWidth, vh: innerHeight};
});
const open = async page => { await page.click('#topBarMore'); assert.equal((await state(page)).shown, true, '更多 opens the menu'); };
// Visible controls the player can tap inside the menu.
const tapTargets = page => page.evaluate(() => [...document.querySelectorAll('#topBarMenu button, #topBarMenu [role=tab], #topBarMenu select')]
  .filter(el => el.getClientRects().length).map(el => ({id: el.id || el.textContent.trim(), height: el.getBoundingClientRect().height})));

export async function systemMenuChecks({transform} = {}) {
  const fixture = await createDashboardFixture(transform), {server, browser} = fixture;
  try {
    const phone = await openPage(browser, server, PHONE);
    const requests = [];
    await phone.route('**/api/**', route => { requests.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`); return route.fulfill({status: 200, contentType: 'application/json', body: '{}'}); });
    const activeTab = () => phone.evaluate(() => [document.querySelector('.tabs button.active')?.dataset.tab, document.querySelector('.panel.active')?.id]);
    const before = await activeTab();

    // 1. Closed at first; 更多 opens a menu holding the existing system page, 登出 and the server lamp, without changing the page underneath.
    assert.equal((await state(phone)).shown, false, 'menu starts closed');
    await open(phone);
    const inside = await phone.evaluate(() => {
      const m = document.getElementById('topBarMenu'), tabs = [...m.querySelectorAll('#system [data-subtabs] [data-subtab]')].map(b => b.textContent.trim());
      return {tabs, logout: m.contains(document.getElementById('logout')), lamp: m.contains(document.getElementById('worldLamp')), system: m.contains(document.getElementById('system')),
        sound: !!document.querySelector('#system [data-subtab-group=sound]:not([hidden]) #masterVolume, #system [data-subtab-group=sound]:not([hidden]) input[type=range]')};
    });
    assert.deepEqual(inside, {tabs: SUBTABS, logout: true, lamp: true, system: true, sound: true}, 'menu carries the existing system page, logout and lamp; 聲音 is the first sub-page');
    assert.deepEqual(await activeTab(), before, 'opening the menu does not switch the page underneath');
    assert.equal((await state(phone)).expanded, 'true');

    // 2. Phone: flush left / right (max(4px, inset)), every tap target >= 44px, the menu stays on screen and scrolls instead of overflowing.
    const s = await state(phone);
    assert.ok(Math.abs(s.left - 4) <= 1 && Math.abs(s.vw - s.right - 4) <= 1, `menu hugs both sides (4px): ${s.left} / ${s.vw - s.right}`);
    assert.ok(s.bottom <= s.vh - 34 + 0.5, `menu stays above the home indicator inset: ${s.bottom}`);
    for (const t of await tapTargets(phone)) assert.ok(t.height >= TAP - 0.5, `tap target ${t.id} is ${t.height}px, needs ${TAP}`);
    await (await phone.context().newCDPSession(phone)).send('Emulation.setSafeAreaInsetsOverride', {insets: {top: 0, bottom: 0, left: 20, right: 30}});
    const side = await state(phone);
    assert.ok(side.left >= 20 - 0.5 && side.right <= side.vw - 30 + 0.5, `menu respects side insets: ${side.left} ${side.right}`);
    await (await phone.context().newCDPSession(phone)).send('Emulation.setSafeAreaInsetsOverride', {insets: PHONE.insets});

    // 2b. (user 12/23) While the settings are open on a phone: they stop above the bottom keys, and nothing floats over them or shows under them
    // (the walking stick, the chat key, the page below); closing brings it all back.
    const around = () => phone.evaluate(() => { const see = el => getComputedStyle(el).visibility, nav = document.querySelector('#game .tabs').getBoundingClientRect();
      return {gap: nav.top - document.getElementById('topBarMenu').getBoundingClientRect().bottom, stick: see(document.querySelector('.odin-explore-zone')), chat: see(document.getElementById('chatDockToggle')), page: see(document.querySelector('#hunt > .window'))}; });
    await phone.keyboard.press('Escape');
    await phone.evaluate(() => { document.body.insertAdjacentHTML('beforeend', '<div class="odin-explore"><div class="odin-explore-zone"></div></div>'); document.querySelector('.tabs [data-tab=hunt]').click(); });
    const {gap: _closed, ...back} = await around();
    assert.deepEqual(back, {stick: 'visible', chat: 'visible', page: 'visible'}, 'the menu closed: the stick, the chat key and the page are there');
    await open(phone);
    await phone.click('#system [data-subtab=combat-display]'); // the longest page
    await phone.waitForTimeout(700);
    const {gap, ...over} = await around();
    assert.ok(gap >= 7.5, `the menu stops above the bottom keys: ${gap}`);
    assert.deepEqual(over, {stick: 'hidden', chat: 'hidden', page: 'hidden'}, 'the menu open: nothing floats over it or shows under it');
    await phone.keyboard.press('Escape');
    await phone.waitForTimeout(500);
    const {gap: _again, ...after} = await around();
    assert.deepEqual(after, back, 'closing the menu brings them back');
    await phone.evaluate(() => { document.querySelector('.odin-explore').remove(); document.querySelector('.tabs [data-tab=lobby]').click(); });
    await open(phone);
    await phone.click('#system [data-subtab=sound]');

    // 3. Server status rides the existing push: setServices (what the stream calls) updates the lamp and the 伺服器 page inside the menu.
    await phone.evaluate(() => setServices({online: true, onlinePlayers: 7}));
    assert.deepEqual(await phone.evaluate(() => [document.getElementById('worldLamp').textContent, document.getElementById('worldLamp').classList.contains('online')]), ['世界伺服器正常', true]);
    await phone.click('#system [data-subtab=server]');
    assert.equal(await phone.evaluate(() => document.getElementById('onlinePlayers').textContent), '7 人在線');
    assert.equal(await phone.evaluate(() => [...document.querySelectorAll('#onlinePlayers, #services')].every(el => el.getClientRects().length > 0)), true, 'server page is visible in the menu');
    await phone.click('#system [data-subtab=sound]');

    // 4. Outside tap closes (a tap inside does not); Esc closes and hands focus back to 更多.
    await phone.click('#system [data-subtab=account]');
    assert.equal((await state(phone)).shown, true, 'a tap inside keeps it open');
    await phone.mouse.click(1, Math.round(s.vh / 2));
    assert.deepEqual([(await state(phone)).shown, (await state(phone)).expanded], [false, 'false'], 'tap outside closes');
    await open(phone);
    assert.equal((await state(phone)).inMenu, true, 'focus moves into the menu when it opens');
    assert.notEqual(await phone.evaluate(() => document.activeElement.id), 'logout', 'focus starts on the sound tab, never on 登出 (a second Enter must not log out)');
    await phone.keyboard.press('Escape');
    assert.deepEqual([(await state(phone)).shown, (await state(phone)).expanded, (await state(phone)).onMore], [false, 'false', true], 'Esc closes and returns focus to 更多');
    await phone.keyboard.press('Escape');
    assert.equal((await state(phone)).shown, false, 'Esc with the menu closed does nothing');

    // 5. Keyboard only: Enter on 更多 opens, Tab / Shift+Tab never leave the menu, Enter on 登出 runs the original logout.
    await phone.focus('#topBarMore');
    await phone.keyboard.press('Enter');
    assert.equal((await state(phone)).shown, true, 'Enter on 更多 opens');
    const seen = new Set();
    for (let i = 0; i < 40; i++) { await phone.keyboard.press('Tab'); assert.equal((await state(phone)).inMenu, true, `Tab ${i + 1} stays in the menu`); seen.add(await phone.evaluate(() => document.activeElement.id || document.activeElement.textContent.trim())); }
    assert.ok(seen.has('logout') && seen.has('聲音'), `Tab reaches 登出 and the sub-page tabs: ${[...seen].slice(0, 8)}`);
    for (let i = 0; i < 40; i++) { await phone.keyboard.press('Shift+Tab'); assert.equal((await state(phone)).inMenu, true, `Shift+Tab ${i + 1} stays in the menu`); }
    await phone.keyboard.press('Escape');

    // 6. 登出 inside the menu is the original handler: one DELETE /api/account, no second implementation.
    await open(phone);
    requests.length = 0;
    await Promise.all([phone.waitForEvent('framenavigated', {timeout: 20000}).catch(() => null), phone.click('#logout')]);
    await phone.waitForFunction(() => true);
    assert.deepEqual(requests.filter(r => r.startsWith('DELETE')), ['DELETE /api/account'], 'logout sends the account DELETE once');
    assert.deepEqual(phone.errors, [], 'no page errors on the phone');
    await phone.close();

    // 7. The bottom navigation has no 更多 any more (phone and desktop), and 系統 is no longer a page tab.
    for (const [name, vp] of [['phone', PHONE], ['android', ANDROID], ['desktop', DESKTOP]]) {
      const page = await openPage(browser, server, vp);
      const nav = await page.evaluate(() => {
        const tabs = document.getElementById('gameNavigation'), visible = [...tabs.querySelectorAll('button')].filter(b => b.getClientRects().length).sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left); // left to right as the player sees it
        return {labels: visible.map(b => b.textContent.trim()), more: !!document.querySelector('.nav-more-button, .nav-backdrop'), moreText: tabs.textContent.includes('更多'),
          moreLabel: !!document.querySelector('#game .tabs [aria-label*="更多"]'), systemTab: !!document.querySelector('[data-tab="system"]'), sheet: document.body.classList.contains('nav-sheet-open'),
          dataTabs: [...tabs.querySelectorAll('[data-tab]')].map(b => b.dataset.tab)};
      });
      assert.equal(nav.more || nav.moreText || nav.moreLabel || nav.systemTab || nav.sheet, false, `${name}: no 更多 in the bottom navigation and no 系統 tab ${JSON.stringify(nav)}`);
      assert.deepEqual(nav.dataTabs, ['hunt', 'quests', 'lobby', 'equipment', 'inventory', 'mapInfo', 'rankings', 'mail'], `${name}: page tabs without 系統 (能力/技能 are the 角色 sheet's, P1-F)`);
      if (vp.mobile) assert.deepEqual(nav.labels, ['冒險', '世界樹', '大廳', '裝備', '道具'], `${name}: the bar shows the five keys`);
      assert.deepEqual(page.errors, [], `no page errors on the ${name}`);
      if (vp !== PHONE) {
        // 8. Other viewports: the menu opens right under the bar, inside the screen, with 44px targets.
        await open(page);
        const m = await state(page);
        assert.ok(m.left >= 0 && m.right <= m.vw && m.top >= 0 && m.bottom <= m.vh, `${name}: menu on screen ${JSON.stringify(m)}`);
        for (const t of await tapTargets(page)) assert.ok(t.height >= TAP - 0.5, `${name}: tap target ${t.id} is ${t.height}px`);
        if (!vp.mobile) assert.ok(m.right <= 1210 && m.right - m.left <= 608, `desktop: menu stays in the 980px column and is not full width: ${m.left}-${m.right}`);
        await page.keyboard.press('Escape');
        assert.equal((await state(page)).shown, false, `${name}: Esc closes`);
      }
      await page.close();
    }
  } catch (error) { fixture.report(error); throw error; }
  finally { await fixture.close(); }
}
