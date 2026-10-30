// G8L-211 P1-A: a player who never scrolls opens a function page. mobile-nav.js aligns it in the next frame and keeps following size changes
// until its follow timer ends. Drive that real path with the page clock (no wheel, no sleep) and assert what the player sees afterwards.
// Expected positions come from the measured top bar and nav bar, not from the alignment formula under test.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {startServer, openPage, PHONE, PUSH_A} from './top-bar-browser-checks.mjs';
const require = createRequire(import.meta.url), {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const INSETS = [0, 24, 59]; // PWA (0), Android (24), notched iPhone (59): the top group is 63 / 82 / 117px tall
// The pages the nav bar opens through focusPanel: equipment is taller than the room above the nav bar, the rest fit in it.
// scrollY 0 is how they behaved before the alignment learned about the top bar, and must not change.
const FITTING = ['quests', 'inventory', 'mapInfo', 'rankings', 'mail'];

export async function topBarFollowChecks({transform} = {}) {
  const server = await startServer(transform), browser = await chromium.launch();
  try {
    for (const inset of INSETS) {
      const page = await openPage(browser, server, {...PHONE, height: 805, insets: {top: inset, bottom: 34, left: 0, right: 0}});
      // A smooth scroll is a browser animation outside the page clock. mobile-nav.js honours reduced motion with the same target and an instant
      // jump, so the end state is final as soon as the alignment frame has run and nothing waits on wall time.
      await page.emulateMedia({reducedMotion: 'reduce'});
      await page.evaluate(({c, derived}) => window.setCharacterHeader(c, derived), PUSH_A);
      await page.clock.install({time: 0}); await page.clock.pauseAt(1000); // frozen: timers and animation frames run only when the test advances the clock
      // The follow length is whatever mobile-nav.js arms in the frame after the tab click, not a number copied here.
      await page.evaluate(() => { window.__armed = []; const set = window.setTimeout; window.setTimeout = (fn, ms, ...rest) => { window.__armed.push(ms ?? 0); return set(fn, ms, ...rest); }; });
      const read = id => page.evaluate(id => {
        const panel = document.getElementById(id), bar = document.getElementById('topBar').getBoundingClientRect();
        const title = [...panel.querySelectorAll('span, h2, h3')].find(e => e.getClientRects().length && e.textContent.trim())?.getBoundingClientRect();
        return {active: panel.classList.contains('active'), barBottom: bar.bottom, panelTop: panel.getBoundingClientRect().top, panelBottom: panel.getBoundingClientRect().bottom, height: panel.getBoundingClientRect().height, titleTop: title?.top, titleBottom: title?.bottom, navTop: document.getElementById('gameNavigation').getBoundingClientRect().top, scrollY};
      }, id);
      const open = async (id, pinHeight) => { // the player taps the nav key and does nothing else for the whole follow
        // Test setup only (never the player): pin the page to a given height so it lands between "fits with margins" and "does not fit".
        if (pinHeight) await page.evaluate(({id, pinHeight}) => { const p = document.getElementById(id); p.style.setProperty('height', `${pinHeight}px`, 'important'); p.style.setProperty('overflow', 'hidden', 'important'); p.style.setProperty('margin-bottom', '600px', 'important'); }, {id, pinHeight}); // the margin keeps the document long enough that the alignment is never limited by the scroll range
        await page.evaluate(t => document.querySelector(`#game .tabs [data-tab="${t}"]`).click(), id);
        await page.waitForFunction(t => document.getElementById(t).classList.contains('active'), id);
        await page.evaluate(() => { window.__armed.length = 0; }); // timers armed by the click itself are not the follow
        await page.clock.runFor(32); // the alignment runs in the next animation frame
        const follow = Math.max(0, ...await page.evaluate(() => window.__armed));
        assert.ok(follow > 0, `opening ${id} arms a follow timer (${follow})`);
        const aligned = await read(id);
        await page.clock.fastForward(follow + 1); // jump past the follow: its end timer fires once, no need to replay every frame
        return {aligned, after: await read(id)};
      };

      // The page taller than the room above the nav bar: its title stays in view, below the fixed top group.
      const {aligned, after} = await open('equipment');
      assert.ok(after.active, `equipment stays the open page at inset ${inset}`);
      assert.notEqual(after.titleTop, undefined, `inset ${inset}: the open page still shows its content (title) after the follow`);
      assert.equal(after.scrollY, aligned.scrollY, `inset ${inset}: the page does not move once the follow has ended`);
      assert.ok(after.titleTop >= after.barBottom, `inset ${inset}: the page title (y=${after.titleTop}) is below the top group (bottom ${after.barBottom}), not hidden behind it`);
      assert.ok(after.titleBottom <= after.navTop, `inset ${inset}: the page title is above the nav bar`);
      const covered = await page.evaluate(() => { const a = document.getElementById('topBarAvatar').getBoundingClientRect(); return document.getElementById('topBarAvatar').contains(document.elementFromPoint(a.left + a.width / 2, a.top + a.height / 2)); });
      assert.ok(covered, `inset ${inset}: nothing of the page was scrolled over the avatar`);

      // The pages that fit are not scrolled at all (the alignment keeps them where the layout put them), before and after the follow.
      for (const id of FITTING) {
        const {aligned, after} = await open(id);
        assert.ok(after.active, `${id} is the open page at inset ${inset}`);
        assert.equal(aligned.scrollY, 0, `inset ${inset}: ${id} fits above the nav bar and is not scrolled`);
        assert.equal(after.scrollY, 0, `inset ${inset}: ${id} stays unscrolled after the follow`);
        assert.ok(after.panelTop >= after.barBottom, `inset ${inset}: ${id} starts below the top group (${after.panelTop} >= ${after.barBottom})`);
      }
      // Pages whose height falls between "fits above the nav bar with margins" and "taller than the room". The fixed top group takes room from
      // the page, so the room that counts is R, between the top group's bottom and the nav bar's top. None of these may leave its title behind the top group.
      const {navTop, barBottom} = await read('equipment'), room = navTop - barBottom;
      for (const [label, extra, endsAboveNav] of [
        ['a little shorter than the room, with a margin to spare', -12, true], // fits between the top group and the nav bar: it must not stick out below either
        ['a little shorter than the room', -4, false],
        ['slightly taller than the room', 24, false],
      ]) {
        await page.evaluate(() => scrollTo(0, 0)); // a programmatic jump, not a wheel/touch: the follow stays armed
        const {aligned, after} = await open('equipment', room + extra);
        assert.equal(after.height, room + extra, `inset ${inset}: the page is ${room + extra}px tall (${label})`);
        for (const [when, seen] of [['once aligned', aligned], ['after the follow', after]]) {
          assert.ok(seen.active, `inset ${inset}: ${label}: the page stays open ${when}`);
          assert.ok(seen.panelTop >= seen.barBottom, `inset ${inset}: ${label}: the page starts below the top group ${when} (${seen.panelTop} >= ${seen.barBottom})`);
          assert.ok(seen.titleTop >= seen.barBottom, `inset ${inset}: ${label}: the page title is not behind the top group ${when} (${seen.titleTop} >= ${seen.barBottom})`);
          if (endsAboveNav) assert.ok(seen.panelBottom <= seen.navTop, `inset ${inset}: ${label}: the page ends above the nav bar ${when} (${seen.panelBottom} <= ${seen.navTop})`);
        }
        assert.equal(after.scrollY, aligned.scrollY, `inset ${inset}: ${label}: the page does not move once the follow has ended`);
        await page.evaluate(() => { const p = document.getElementById('equipment'); p.style.removeProperty('height'); p.style.removeProperty('overflow'); p.style.removeProperty('margin-bottom'); });
      }
      assert.deepEqual(page.errors, [], `no page errors at inset ${inset}`);
      await page.close();
    }

    // Without a top bar there is nothing to clear: the alignment falls back to its original 8px margin above the page.
    const bare = await openPage(browser, server, {...PHONE, height: 805, insets: {top: 0, bottom: 34, left: 0, right: 0}});
    await bare.emulateMedia({reducedMotion: 'reduce'});
    await bare.evaluate(() => document.getElementById('topBar').remove());
    await bare.locator('#game .tabs [data-tab="equipment"]').click();
    await bare.waitForFunction(() => document.getElementById('equipment').classList.contains('active'));
    await bare.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    assert.equal(await bare.evaluate(() => document.getElementById('equipment').getBoundingClientRect().top), 8, 'no top bar: the tall page is aligned 8px from the top, as before');
    assert.deepEqual(bare.errors, [], 'no page errors without a top bar');
    await bare.close();
  } finally { await browser.close(); server.close(); }
}
