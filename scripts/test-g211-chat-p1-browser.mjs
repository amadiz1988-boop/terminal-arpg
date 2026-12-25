// G8L-211 chat p1 in a real Chromium against the static dashboard (no backend, Native or account):
// 1. roBrowserLegacy ChatBox.js:1390,1417-1419,1446-1455: new lines scroll only a reader who was at the bottom.
// 2. Keyboard like LINE / IG (READY 12/06): the sheet keeps its top and the messages shrink (at least 112px stay),
//    the latest line and the typed text stay visible, never a full-window input; closing restores the bar anchor.
// 3. Text emoji (the pad's 文字表情 tab): inserts at the caret, the keyboard stays down; 4-byte emoji open (R4c).
// 4. Liquid glass readability (user 12/06): every text in the chat composites to >=4.5:1 over white, black and
//    saturated backdrops, i.e. no text relies on the art behind the glass.
// 5. G8L-211 chat p2 (R4, mock g211-chat-p1/mock/chat-glass-r3.html): the emote / action pad takes the keyboard's
//    place, icon-only tabs, hunting hides actions, a tap dims the pad under a ring and never adds a chat line.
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
  await page.waitForFunction(() => window.GhostIslandChatUnread && document.getElementById('chatDock').dataset.dock && window.ChatEmotes?.picker);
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
    // 3. Text emoji from the pad.
    {
      const page = await openPhone(fixture.browser, url);
      await page.evaluate(() => { const i = document.getElementById('chatInput'); i.value = 'ab'; i.setSelectionRange(1, 1); });
      await page.click('#emotionToggle');
      assert.equal(await page.getAttribute('#emotionToggle', 'aria-expanded'), 'true');
      await page.click('#chatPad [data-pad-tab="text"]');
      const offered = await page.evaluate(() => [...document.querySelectorAll('#emojiPalette [data-emoji]')].map(b => b.dataset.emoji));
      assert.equal(offered.length, 32, 'the 32 of the approved mock');
      assert.ok(['😀', '🎉'].every(e => offered.includes(e)), '4-byte emoji offered');
      await page.click('#emojiPalette [data-emoji="🎉"]');
      assert.deepEqual(await page.evaluate(() => [document.getElementById('chatInput').value, document.activeElement.id]), ['a🎉b', 'emotionToggle'],
        'inserted at the caret, the keyboard stays down');
      assert.equal(await page.evaluate(() => window.ChatEmotes.textRefusal('好 😀🎉🐉')), null, 'send path checks the same rule');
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
      assert.equal(await page.evaluate(() => document.getElementById('chatFeed').textContent.includes('稱讚')), false, 'an emote is never a chat line');
      await page.click('#emotionToggle');
      await page.click('#chatPad [data-pad-tab="text"]');
      const worst = await page.evaluate(() => {
        const parse = c => { const m = c.match(/[\d.]+/g).map(Number); return [m[0], m[1], m[2], m[3] ?? 1]; };
        const lin = c => (c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
        const over = (top, under) => { const a = top[3]; return [0, 1, 2].map(i => top[i] * a + under[i] * (1 - a)).concat(1); };
        // 12/24 dark glass: the plate's own backdrop-filter darkens what is behind it (saturate, then brightness), so the backdrop goes through it first.
        const behind = (el, [r, g, b, a]) => {
          const f = getComputedStyle(el).backdropFilter, n = k => Number(f.match(new RegExp(`${k}\\(([\\d.]+)\\)`))?.[1] ?? 1), s = n('saturate'), l = 0.213 * r + 0.715 * g + 0.072 * b;
          return [r, g, b].map(c => Math.min(255, Math.max(0, l + (c - l) * s)) * n('brightness')).concat(a);
        };
        const out = [];
        for (const dock of [document.getElementById('chatDock'), document.getElementById('chatPad')]) {
        const walker = document.createTreeWalker(dock, NodeFilter.SHOW_TEXT);
        for (let n; (n = walker.nextNode());) {
          const el = n.parentElement;
          if (!n.textContent.trim() || !el.getClientRects().length || getComputedStyle(el).visibility === 'hidden') continue;
          const chain = [];
          for (let a = el; a; a = a.parentElement) { chain.push(a); if (a === dock) break; }
          for (const backdrop of [[255, 255, 255, 1], [0, 0, 0, 1], [255, 0, 0, 1], [0, 160, 0, 1], [0, 0, 255, 1]]) {
            let bg = behind(dock, backdrop);
            for (const a of chain.reverse()) bg = over(parse(getComputedStyle(a).backgroundColor), bg);
            chain.reverse();
            const fg = over(parse(getComputedStyle(el).color), bg), [l1, l2] = [lum(fg), lum(bg)];
            out.push({text: n.textContent.trim().slice(0, 10), backdrop: backdrop.join(','), ratio: (Math.max(l1, l2) + .05) / (Math.min(l1, l2) + .05)});
          }
        }
        }
        return out.sort((a, b) => a.ratio - b.ratio).slice(0, 5);
      });
      console.log('chat p1 worst composited contrast', JSON.stringify(worst));
      assert.ok(worst.length && worst[0].ratio >= 4.5, `text below 4.5:1: ${JSON.stringify(worst[0])}`);
      await page.context().close();
    }
    // 5. R2 layout = the approved mock (g211-chat-p1/mock/chat-glass.html): one header row, settings behind the title,
    //    channel chip in the compose row, bubbles, mic <-> send, byte count, quiet hints; R4 tab order 全部 → 全服.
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
      assert.ok(Math.abs(rows[2].left - rows[2].right) < 2 && rows[2].bg === 'rgba(5, 11, 26, 0.4)', `system: centred dark capsule ${JSON.stringify(rows[2])}`);
      assert.ok(rows[3].right < 10 && rows[3].left > 60 && rows[3].bg === 'rgb(30, 82, 200)', `mine: right on blue ${JSON.stringify(rows[3])}`);
      await page.click('#chatFeed .chat-line.voice .chat-voice-play');
      assert.match(await page.evaluate(() => window.__played), /\/api\/social\/voice\/v-1$/, 'voice: the play key plays the line');
      // Mic while empty, send and the byte count once typed; no emote row any more (R4: one pad key).
      await page.evaluate(() => document.activeElement?.blur());
      await page.waitForFunction(() => !document.body.classList.contains('chat-typing'));
      assert.equal(await page.evaluate(() => document.querySelector('.chat-emote-rail, #chatSit, #emojiToggle')), null, 'old emote row gone');
      assert.deepEqual([await shown('#voiceRecord'), await shown('#chatSend'), await shown('#chatByteCount')], [true, false, false], 'empty field: mic');
      // The static page has no server, so the channel switch above closed the field again (fail-closed readiness).
      await page.evaluate(() => { for (const id of ['chatInput', 'chatSend', 'voiceRecord']) document.getElementById(id).disabled = false; });
      await page.fill('#chatInput', '你好');
      assert.deepEqual([await shown('#voiceRecord'), await shown('#chatSend'), await page.textContent('#chatByteCount')], [false, true, '6/80'], 'typed: send and UTF-8 bytes');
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
      // R4 tab order: 全部, 全服, 一般, ...
      assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#chatChannels [data-chat-channel]')].slice(0, 3).map(b => b.dataset.chatChannel)),
        ['all', 'global', 'public']);
      // The pad follows the same readiness as the rest of the chat (fail closed until proven).
      const padDisabled = () => page.evaluate(() => [...document.querySelectorAll('#chatPad [data-pad-item]')].every(b => b.disabled));
      await page.evaluate(() => { document.getElementById('emotionToggle').disabled = false; });
      await page.focus('#chatInput');
      await page.click('#emotionToggle');
      assert.equal(await padDisabled(), true, 'no server: emotes closed');
      // The pad takes the keyboard's place: field blurred, full width at the bottom, the dock resting above it.
      const pad = await rect(page, '#chatPad'), dock = await rect(page, '#chatDock');
      assert.notEqual(await page.evaluate(() => document.activeElement.id), 'chatInput');
      assert.ok(Math.abs(pad.bottom - PHONE.h) < 1 && pad.height >= 250, `pad at the keyboard place ${JSON.stringify(pad)}`);
      assert.ok(dock.bottom <= pad.top + 1, 'dock above the pad');
      assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#chatPad [data-pad-tab]')].map(t => [t.getAttribute('aria-label'), t.textContent.trim(), !!t.querySelector('svg')])),
        [['常用', '', true], ['RO 表情', '', true], ['動作', '', true], ['文字表情', '', true]], 'icon-only tabs');
      assert.equal(await page.evaluate(() => document.querySelectorAll('#emotionPalette [data-pad-item]').length), 64);
      await page.evaluate(() => {
        authenticated = true; currentCharacterName = '我'; lastState = {...(lastState ?? {}), character: {...(lastState?.character ?? {}), charId: 150105}}; // the command scope's owner
        gameEntryBootstrap = {...(gameEntryBootstrap ?? {}), character: {accountId: 2000163, charId: 150105}}; // the command recovery owner
        chatCapabilities = {publicText: {outbound: true, inbound: true, reason: null}, emotion: {outbound: true, inbound: true, reason: null}};
        applyChatReadiness(true);
        window.ChatEmotes.picker.refresh();
      });
      assert.equal(await padDisabled(), false, 'emotion capability proven: the pad opens');
      // Hunting (title 掛機中) hides the action tab.
      await page.click('#chatPad [data-pad-tab="action"]');
      assert.equal(await page.evaluate(() => document.querySelectorAll('#chatPad .chat-pad-action [data-pad-item]').length), 5);
      await page.evaluate(() => { document.getElementById('status').textContent = '掛機中'; });
      await page.waitForFunction(() => document.querySelector('#chatPad [data-pad-tab="action"]').hidden);
      assert.equal(await shown('#chatPad .chat-pad-action'), false);
      await page.evaluate(() => { document.getElementById('status').textContent = '待機中'; });
      await page.waitForFunction(() => !document.querySelector('#chatPad [data-pad-tab="action"]').hidden);
      // A tap: one POST, the pad dims under the ring, no chat line.
      const posts = [];
      await page.route('**/api/social', route => { const body = JSON.parse(route.request().postData()); posts.push(body);
        route.fulfill({status: 202, contentType: 'application/json', body: JSON.stringify({commandId: body.commandId, status: 'QUEUED'})}); });
      const lines = await page.evaluate(() => document.querySelectorAll('#chatFeed .chat-line').length);
      await page.click('#chatPad [data-pad-tab="emo"]');
      await page.click('#emotionPalette [data-pad-item="e:3"]');
      await page.waitForFunction(() => document.getElementById('chatPad').classList.contains('cooling'));
      assert.equal(await shown('#chatPad .chat-pad-cool'), true, 'ring shown');
      assert.equal(await padDisabled(), true, 'cooling: keys closed');
      await page.waitForFunction(() => !document.getElementById('chatPad').classList.contains('cooling'), null, {timeout: 5000});
      assert.equal(posts.length, 1, 'one POST; status: ' + await page.textContent('#chatStatus'));
      assert.equal(posts[0].emotionId, 3);
      assert.equal(await page.evaluate(() => document.querySelectorAll('#chatFeed .chat-line').length), lines, 'no chat line for an emote');
      assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#chatPad .chat-pad-recent [data-pad-item]')].map(b => b.dataset.padItem)), ['e:3'], '常用 remembers');
      // Full screen: the chat key stays above the odin bar layer.
      await page.evaluate(() => document.documentElement.classList.add('odin-fs'));
      assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('chatDockToggle')).zIndex), '41');
      await page.click('#chatRoomOpen', {force: true}); // G8L-211 chat room P1: a real key; off an explorable town it explains itself
      assert.equal(await page.textContent('#chatStatus'), '待機中、在可探索的城鎮打開奧丁之眼，才能開聊天室', 'chat room key says where a room can open');
      await page.context().close();
    }
  } catch (error) { fixture.report(error); throw error; }
  finally { await fixture.close(); }
});
