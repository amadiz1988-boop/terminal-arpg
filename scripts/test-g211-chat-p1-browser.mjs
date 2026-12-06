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
    // 5. R2 layout = the approved mock (g211-chat-p1/mock/chat-glass.html): one header row, settings behind the title,
    //    channel chip in the compose row, bubbles, one emote row with sit first, mic <-> send, byte count, quiet hints.
    {
      const page = await openPhone(fixture.browser, url);
      const box = sel => rect(page, sel);
      const shown = sel => page.evaluate(s => { const el = document.querySelector(s); return !!el && getComputedStyle(el).display !== 'none' && el.getClientRects().length > 0; }, sel);
      const [title, room, min] = [await box('#chatMenuToggle'), await box('#chatRoomOpen'), await box('#chatDockMinimize')];
      for (const [name, r] of [['chat room', room], ['collapse', min]])
        assert.ok(Math.abs((r.top + r.bottom) / 2 - (title.top + title.bottom) / 2) < 3, `header: ${name} on the title row`);
      assert.equal(await shown('#chatMenu'), false, 'view filter / display settings are folded away');
      await page.click('#chatMenuToggle');
      assert.ok(await shown('#chatChannel') && await shown('#chatFilterToggle'), 'title opens the menu with view and display settings');
      assert.equal(await page.getAttribute('#chatMenuToggle', 'aria-expanded'), 'true');
      await page.keyboard.press('Escape');
      assert.equal(await shown('#chatMenu'), false, 'Escape folds the menu');
      // Send channel: the chip left of the field follows the real select; the title shows the full name.
      const [chip, field] = [await page.evaluate(() => document.querySelector('.chat-send-channel').getBoundingClientRect().right), await page.evaluate(() => document.querySelector('.chat-field').getBoundingClientRect().left)];
      assert.ok(chip <= field, 'channel chip sits left of the field');
      await page.selectOption('#chatSendChannel', 'private');
      assert.deepEqual(await page.evaluate(() => [document.getElementById('chatSendShort').textContent, document.getElementById('chatTitleChannel').textContent]), ['密語', '密語']);
      await page.selectOption('#chatSendChannel', 'public');
      assert.equal(await page.textContent('#chatTitleChannel'), '一般（附近）');
      // Bubbles: name and time above the text; mine right on blue; system a centred dark capsule without name or time.
      await page.evaluate(() => {
        HTMLMediaElement.prototype.play = function () { window.__played = this.src; return Promise.resolve(); };
        window.renderSocialDelta([
          {at: Date.now(), type: 'chat', channel: 'public', sender: '阿明', message: '有人要組隊嗎？'},
          {at: Date.now(), type: 'voice', channel: 'public', sender: 'Ken', voiceId: 'v-1', durationMs: 7000},
          {at: Date.now(), type: 'chat', channel: 'system', sender: '系統', message: '已進入 普隆德拉'},
          {at: Date.now(), type: 'chat', channel: 'public', sender: '我', own: true, message: '好啊'},
        ], true);
      });
      const rows = await page.evaluate(() => {
        const feed = document.getElementById('chatFeed').getBoundingClientRect();
        return [...document.querySelectorAll('#chatFeed .chat-line')].map(row => {
          const r = row.getBoundingClientRect(), name = row.querySelector('b'), body = row.querySelector('span'), time = row.querySelector('time');
          return {left: r.left - feed.left, right: feed.right - r.right, bg: getComputedStyle(row).backgroundColor,
            below: body.getBoundingClientRect().top >= name.getBoundingClientRect().bottom - 1, nameShown: getComputedStyle(name).display !== 'none', timeShown: getComputedStyle(time).display !== 'none'};
        });
      });
      assert.equal(rows[0].below && rows[0].left < 10 && rows[0].right > 60, true, `others: left bubble, text under the name ${JSON.stringify(rows[0])}`);
      assert.equal(rows[2].nameShown || rows[2].timeShown, false, 'system: text only');
      assert.ok(Math.abs(rows[2].left - rows[2].right) < 2 && rows[2].bg === 'rgba(10, 18, 34, 0.78)', `system: centred dark capsule ${JSON.stringify(rows[2])}`);
      assert.ok(rows[3].right < 10 && rows[3].left > 60 && rows[3].bg === 'rgb(31, 84, 143)', `mine: right on blue ${JSON.stringify(rows[3])}`);
      await page.click('#chatFeed .chat-line.voice .chat-voice-play');
      assert.match(await page.evaluate(() => window.__played), /\/api\/social\/voice\/v-1$/, 'voice: the play key plays the line');
      // One emote row, sit first; mic while empty, send and the byte count once typed.
      await page.evaluate(() => document.activeElement?.blur());
      await page.waitForFunction(() => !document.body.classList.contains('chat-typing'));
      const emotes = await page.evaluate(() => [document.getElementById('chatSit'), ...document.querySelectorAll('#emotionPalette [data-emotion-id]')].map(b => b.getBoundingClientRect()).map(r => [r.top, r.left]));
      assert.ok(emotes.length > 20 && emotes.every(([top]) => top === emotes[0][0]) && emotes[0][1] < emotes[1][1], 'emotes: one row, sit first');
      assert.deepEqual([await shown('#voiceRecord'), await shown('#chatSend'), await shown('#chatByteCount')], [true, false, false], 'empty field: mic');
      // The static page has no server, so the channel switch above closed the field again (fail-closed readiness).
      await page.evaluate(() => { for (const id of ['chatInput', 'chatSend', 'voiceRecord']) document.getElementById(id).disabled = false; });
      await page.fill('#chatInput', '你好');
      assert.deepEqual([await shown('#voiceRecord'), await shown('#chatSend'), await page.textContent('#chatByteCount')], [false, true, '6/80'], 'typed: send and UTF-8 bytes');
      assert.equal(await shown('.chat-emote-rail'), false, 'typing folds the emote row');
      // Quiet hints: the channel hint is not a standing row, a refusal is shown.
      await page.evaluate(() => { document.getElementById('chatStatus').textContent = chatChannelHint('public'); });
      assert.equal(await shown('#chatStatus'), false, 'channel hint is quiet');
      await page.evaluate(() => { document.getElementById('chatStatus').textContent = '訊息太長，請縮短後再送'; });
      assert.equal(await shown('#chatStatus'), true, 'feedback is shown');
      // The › hint scrolls the tab row and goes away at its end.
      const rail = () => page.evaluate(() => { const row = document.getElementById('chatChannels'), more = row.parentElement.querySelector('.chat-rail-more');
        return {left: row.scrollLeft, end: row.scrollLeft + row.clientWidth >= row.scrollWidth - 2, more: !more.hidden && getComputedStyle(more).display !== 'none'}; });
      assert.deepEqual(await rail(), {left: 0, end: false, more: true}, 'tabs overflow: › shown');
      await page.click('#chatChannels + .chat-rail-more');
      await page.waitForFunction(() => document.getElementById('chatChannels').scrollLeft > 0);
      await page.evaluate(() => { const row = document.getElementById('chatChannels'); row.scrollLeft = row.scrollWidth; });
      await page.waitForFunction(() => document.querySelector('#chatChannels + .chat-rail-more').hidden);
      // The permanent emote row follows the same readiness as the rest of the chat (fail closed until proven).
      const emoteDisabled = () => page.evaluate(() => [...document.querySelectorAll('#emotionPalette [data-emotion-id]')].every(b => b.disabled));
      assert.equal(await emoteDisabled(), true, 'no server: emotes closed');
      await page.evaluate(() => {
        authenticated = true; currentCharacterName = '我';
        chatCapabilities = {publicText: {outbound: true, inbound: true, reason: null}, emotion: {outbound: true, inbound: true, reason: null}};
        applyChatReadiness(true);
      });
      assert.equal(await emoteDisabled(), false, 'emotion capability proven: emotes open without opening a picker');
      await page.click('#chatRoomOpen', {force: true}); // aria-disabled: still tappable, it explains itself
      assert.equal(await page.textContent('#chatStatus'), '聊天室下一期開放', 'chat room placeholder says it comes later');
      await page.context().close();
    }
  } catch (error) { fixture.report(error); throw error; }
  finally { await fixture.close(); }
});
