// G8L-211 chat p1 in a real Chromium against the static dashboard (no backend, Native or account):
// 1. roBrowserLegacy ChatBox.js:1390,1417-1419,1446-1455: new lines scroll only a reader who was at the bottom.
// 2. Keyboard like LINE / IG (READY 12/06): the sheet keeps its top and the messages shrink (at least 112px stay),
//    the latest line and the typed text stay visible, never a full-window input; closing restores the bar anchor.
// 3. Inline emoji picker: inserts at the caret without taking focus; only sendable symbols are offered.
// 4. Liquid glass readability (user 12/06): every text in the chat composites to >=4.5:1 over white, black and
//    saturated backdrops, i.e. no text relies on the art behind the glass.
import assert from 'node:assert/strict';
import test from 'node:test';
import {createDashboardFixture} from './lib/dashboard-browser-fixture.mjs';

const PHONE = {w: 390, h: 844};
const FEED_MIN = 112;

async function openPhone(browser, url) {
  const ctx = await browser.newContext({viewport: {width: PHONE.w, height: PHONE.h}, isMobile: true, hasTouch: true});
  const page = await ctx.newPage();
  await page.addInitScript(() => {
    window.__vv = {height: innerHeight, offsetTop: 0};
    for (const key of ['height', 'offsetTop']) Object.defineProperty(visualViewport, key, {get: () => window.__vv[key]});
  });
  await page.goto(url, {waitUntil: 'load'});
  await page.evaluate(() => { document.getElementById('auth')?.classList.add('hidden'); document.getElementById('game').classList.remove('hidden'); });
  await page.waitForFunction(() => window.GhostIslandChatUnread && document.getElementById('chatDock').dataset.dock && window.ChatEmotes?.emoji);
  await page.click('#chatDockToggle');
  await page.evaluate(() => {
    const now = Date.now();
    window.renderSocialDelta(Array.from({length: 30}, (_, i) => ({at: now + i, type: 'chat', channel: 'public', sender: '阿明', message: `第 ${i} 則訊息`})), true);
    for (const id of ['chatInput', 'chatSend', 'voiceRecord', 'emotionToggle']) document.getElementById(id).disabled = false;
  });
  return page;
}
const feedState = page => page.evaluate(() => {
  const f = document.getElementById('chatFeed'), last = f.lastElementChild.getBoundingClientRect(), box = f.getBoundingClientRect();
  return {top: f.scrollTop, atBottom: f.scrollTop + f.clientHeight >= f.scrollHeight - 5, lastVisible: last.bottom <= box.bottom + 1 && last.top >= box.top - 1, height: box.height};
});
const say = (page, text) => page.evaluate(text => window.renderSocialDelta([{at: Date.now(), type: 'chat', channel: 'public', sender: '小葵', message: text}]), text);
const rect = (page, sel) => page.evaluate(s => { const r = document.querySelector(s).getBoundingClientRect(); return {top: r.top, bottom: r.bottom, height: r.height}; }, sel);
const keyboard = (page, kb) => page.evaluate(kb => { window.__vv.height = innerHeight - kb; visualViewport.dispatchEvent(new Event('resize')); }, kb);

test('chat p1 behaviour', {timeout: 240000}, async () => {
  const fixture = await createDashboardFixture(), url = `http://127.0.0.1:${fixture.server.address().port}/`;
  try {
    // 1. Scroll follows only a reader at the bottom.
    {
      const page = await openPhone(fixture.browser, url);
      assert.equal((await feedState(page)).atBottom, true, 'reset lands on the latest line');
      await say(page, '新訊息 1');
      assert.equal((await feedState(page)).atBottom, true, 'at the bottom: a new line is followed');
      await page.evaluate(() => { const f = document.getElementById('chatFeed'); f.scrollTop = 0; f.dispatchEvent(new Event('scroll')); });
      await say(page, '新訊息 2');
      const reading = await feedState(page);
      assert.equal(reading.top, 0, 'reading older lines: a new line does not pull the reader down');
      assert.equal(reading.atBottom, false);
      await page.context().close();
    }
    // 2. Keyboard keeps the sheet top, shrinks the messages, keeps the latest line and the field visible.
    for (const kb of [336, 120]) {
      const page = await openPhone(fixture.browser, url);
      const rest = await rect(page, '#chatDock'), top = await rect(page, '#topBar');
      await page.focus('#chatInput');
      await page.waitForFunction(() => document.body.classList.contains('chat-typing'));
      await keyboard(page, kb);
      const edge = PHONE.h - kb;
      await page.waitForFunction(edge => document.getElementById('chatDock').getBoundingClientRect().bottom <= edge + 1, edge);
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      const box = await rect(page, '#chatDock'), feed = await feedState(page), input = await rect(page, '#chatInput');
      const label = `keyboard ${kb}px`;
      assert.ok(box.top > top.bottom, `${label}: not a full-window input (${box.top} > top bar ${top.bottom})`);
      assert.ok(box.top >= rest.top - 1 || feed.height >= FEED_MIN - 1, `${label}: keeps its top or keeps ${FEED_MIN}px of messages`);
      if (box.top < rest.top - 1) assert.ok(feed.height <= FEED_MIN + 1, `${label}: grows only to the message minimum (${feed.height})`);
      assert.ok(input.bottom <= edge + 1 && input.top >= box.top, `${label}: field above the keyboard`);
      assert.equal(feed.lastVisible, true, `${label}: latest line stays in view`);
      assert.equal(await page.evaluate(() => document.activeElement.id), 'chatInput');
      await page.evaluate(() => document.getElementById('chatInput').blur());
      await keyboard(page, 0);
      await page.waitForFunction(() => !document.body.classList.contains('chat-typing'));
      await page.waitForFunction(b => Math.abs(document.getElementById('chatDock').getBoundingClientRect().bottom - b) < 1, rest.bottom);
      await page.context().close();
    }
    // A reader who scrolled up keeps the place when the keyboard opens.
    {
      const page = await openPhone(fixture.browser, url);
      await page.evaluate(() => { const f = document.getElementById('chatFeed'); f.scrollTop = 0; f.dispatchEvent(new Event('scroll')); });
      await page.focus('#chatInput');
      await page.waitForFunction(() => document.body.classList.contains('chat-typing'));
      await keyboard(page, 336);
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      assert.equal((await feedState(page)).top, 0, 'not pulled to the bottom');
      await page.context().close();
    }
    // 3. Emoji picker.
    {
      const page = await openPhone(fixture.browser, url);
      await page.click('#emojiToggle');
      const offered = await page.evaluate(() => [...document.querySelectorAll('#emojiPalette [data-emoji]')].map(b => b.dataset.emoji));
      assert.ok(offered.length >= 20, 'emoji offered');
      assert.ok(offered.every(e => !/[\u{10000}-\u{10FFFF}]/u.test(e)), 'only symbols the server accepts now');
      assert.equal(await page.getAttribute('#emojiToggle', 'aria-expanded'), 'true');
      await page.focus('#chatInput');
      await page.evaluate(() => { const i = document.getElementById('chatInput'); i.value = 'ab'; i.setSelectionRange(1, 1); });
      await page.click('#emojiPalette [data-emoji="❤️"]');
      assert.deepEqual(await page.evaluate(() => [document.getElementById('chatInput').value, document.activeElement.id]), ['a❤️b', 'chatInput'], 'inserted at the caret, focus kept');
      assert.equal(await page.evaluate(() => window.ChatEmotes.textRefusal('好 😄')), 'CHAT_EMOJI_NOT_OPEN', 'send path checks the same rule');
      await page.keyboard.press('Escape');
      await page.context().close();
    }
    // 4. Every text in the open chat stays >= 4.5:1 whatever is behind the glass.
    {
      const page = await openPhone(fixture.browser, url);
      await page.evaluate(() => window.renderSocialDelta([
        {at: Date.now(), type: 'chat', channel: 'system', sender: '系統', message: '已進入 普隆德拉'},
        {at: Date.now(), type: 'chat', channel: 'private', sender: '小葵', target: '我', message: '密語'},
        {at: Date.now(), type: 'chat', channel: 'public', sender: '我', own: true, message: '我自己的話'},
        {at: Date.now(), type: 'emotion', channel: 'public', sender: '阿明', emotionId: 21, message: '稱讚'},
      ]));
      await page.click('#emojiToggle');
      const worst = await page.evaluate(() => {
        const parse = c => { const m = c.match(/[\d.]+/g).map(Number); return [m[0], m[1], m[2], m[3] ?? 1]; };
        const lin = c => (c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
        const over = (top, under) => { const a = top[3]; return [0, 1, 2].map(i => top[i] * a + under[i] * (1 - a)).concat(1); };
        const dock = document.getElementById('chatDock'), out = [];
        const walker = document.createTreeWalker(dock, NodeFilter.SHOW_TEXT);
        for (let n; (n = walker.nextNode());) {
          const el = n.parentElement;
          if (!n.textContent.trim() || !el.getClientRects().length || getComputedStyle(el).visibility === 'hidden') continue;
          const chain = [];
          for (let a = el; a; a = a.parentElement) { chain.push(a); if (a === dock) break; }
          for (const backdrop of [[255, 255, 255, 1], [0, 0, 0, 1], [255, 0, 0, 1], [0, 160, 0, 1], [0, 0, 255, 1]]) {
            let bg = backdrop;
            for (const a of chain.reverse()) bg = over(parse(getComputedStyle(a).backgroundColor), bg);
            chain.reverse();
            const fg = over(parse(getComputedStyle(el).color), bg), [l1, l2] = [lum(fg), lum(bg)];
            out.push({text: n.textContent.trim().slice(0, 10), backdrop: backdrop.join(','), ratio: (Math.max(l1, l2) + .05) / (Math.min(l1, l2) + .05)});
          }
        }
        return out.sort((a, b) => a.ratio - b.ratio).slice(0, 5);
      });
      console.log('chat p1 worst composited contrast', JSON.stringify(worst));
      assert.ok(worst.length && worst[0].ratio >= 4.5, `text below 4.5:1: ${JSON.stringify(worst[0])}`);
      await page.context().close();
    }
  } catch (error) { fixture.report(error); throw error; }
  finally { await fixture.close(); }
});
