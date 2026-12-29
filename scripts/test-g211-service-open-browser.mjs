// G8L-211（使用者 12/29 錄影）：人在世界樹按下服務，第一個畫面就是服務頁自己的外框寫「讀取中」：沒有遮罩、不寫「沒有東西」、不寫 0；伺服器確認前整頁按什麼都送不出去。
// Real page at phone size in Chromium, every animation frame looked at; synthetic character and data only (world-tree fixture), no Native, DB or Production transport.
import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {openPhonePage} from './lib/refine-mobile-list-check.mjs';

const TALL = {width: 390, height: 844, insets: {top: 47, bottom: 34, left: 0, right: 0}}, DELAY = 1500;
const KINDS = ['merchant', 'refine', 'kafra', 'card_synthesis', 'job_change', 'auction'];
const swap = (text, [from, to]) => { assert.equal(text.split(from).length, 2, `anchor once: ${from}`); return text.replace(from, () => to); };

async function check(kind, change) {
  const browser = await chromium.launch(); let phone;
  try {
    phone = await openPhonePage({vp: TALL, engine: 'chromium', items: 3, browser: {newContext: async options => {
      const context = await browser.newContext(options);
      if (change) await context.route(url => url.pathname === (change[2] ?? '/service-entry.mjs'), async route => { const response = await route.fetch(); await route.fulfill({response, body: swap(await response.text(), change)}); });
      return context;
    }}});
    const {page, fixture} = phone, posts = []; fixture.state.delayMs = DELAY; fixture.state.push = {mode: 'PERSISTENT_IDLE'}; fixture.state.job = {classId: 0, baseLevel: 12, jobLevel: 10};
    page.on('request', request => { if (request.method() === 'POST' && /\/api\/ro\/|\/api\/automation/.test(request.url())) posts.push(request.postDataJSON()?.action); });
    await page.evaluate(() => document.querySelector('#game .tabs > button[data-tab="quests"]').click());
    const card = page.locator(`.world-tree-portal [data-world-tree-service="${kind}"]`); await card.scrollIntoViewIfNeeded(); await page.waitForTimeout(600);
    await page.evaluate(id => {
      const frames = window.openFrames = [], panel = document.querySelector('#' + id);
      const look = () => {
        const host = panel.querySelector('.service-entry-host'), board = [...panel.querySelectorAll('.svc-board')].find(b => b.checkVisibility({visibilityProperty: true}));
        if (panel.classList.contains('active')) frames.push({cover: Boolean(panel.querySelector('.service-entry-transition')?.getClientRects().length), locked: host?.inert === true, title: board?.querySelector('h2')?.textContent ?? '',
          close: Boolean(board?.querySelector('.svc-x')), text: board?.innerText ?? '', film: getComputedStyle(panel.querySelector('.svc-film') ?? panel).backgroundColor, high: Math.round(board?.getBoundingClientRect().height ?? 0)});
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    }, kind);
    await card.tap(); await page.waitForFunction(() => window.openFrames.length > 5);
    // Everything on the page is pressed while Native has not answered: a finger on the screen, and the keys themselves.
    for (const box of await page.locator(`#${String(kind)} .service-entry-host button`).evaluateAll(keys => keys.map(k => k.getBoundingClientRect()).filter(r => r.width && r.top > 0 && r.bottom < innerHeight).map(r => [r.x + r.width / 2, r.y + r.height / 2]).slice(0, 12)))
      await page.touchscreen.tap(...box);
    const {length} = await page.evaluate(() => window.openFrames), early = (await page.evaluate(() => window.openFrames)).slice(0, length);
    assert.ok(early.every(f => f.locked), 'locked until Native confirms'); // still on its way: the answer takes DELAY
    for (const [i, f] of early.entries()) {
      assert.equal(f.cover, false, `frame ${i}: no cover`); assert.ok(f.title && f.close, `frame ${i}: the page's own title and ×`);
      assert.equal(f.text.split('讀取中').length, 2, `frame ${i}: 讀取中 once a page`); assert.doesNotMatch(f.text, /沒有東西|沒有可以|等待|尚未|(?:^|[^\d.])0(?:$|[^\d.%])/, `frame ${i}: nothing is claimed before the data`);
      assert.notEqual(f.film, 'rgba(0, 0, 0, 0)', `frame ${i}: the scene does not show through the picture's place`);
    }
    assert.deepEqual(posts, ['service_enter'], 'nothing but the entry goes out');
    assert.equal(await page.locator(`#${kind}.active`).count(), 1, 'the page is not left while the entry is on its way');
    await page.waitForFunction(id => { const panel = document.querySelector('#' + id); return panel.dataset.serviceState === 'ERROR' || panel.querySelector('.service-entry-host')?.inert === false; }, kind, {timeout: 10000});
    assert.equal(await page.locator('#' + kind).getAttribute('data-service-error'), null, 'the page opens');
    if (kind === 'job_change') { // its page is as high as its choices need: the room is there from the first picture on
      await page.locator('#job_change button.job-change-choice').first().waitFor();
      const high = await page.locator('#job_change .service-entry-host .svc-board').evaluate(board => Math.round(board.getBoundingClientRect().height));
      assert.ok(Math.abs(early.at(-1).high - high) <= 4, `the page does not grow when its choices come: ${early.at(-1).high} -> ${high}`);
    }
    assert.equal(posts.filter(a => a === 'service_enter').length, 1); assert.deepEqual(phone.errors, []);
  } finally { await phone?.close(); await browser.close(); }
}
for (const kind of KINDS) test(`${kind}: its own frame from the first picture on, locked until the server answers`, {timeout: 60000}, () => check(kind));
for (const [name, change, kind = 'kafra'] of [
  ['the cover is back', ["if(isCurrent()&&view.panel.dataset.serviceState==='LOCAL_PENDING')view.transition.hidden=true;", '']],
  ['not locked', ["view.host.inert=true;view.host.setAttribute('aria-busy','true');", '']],
  ['the page opens only after the answer', ['controllerHint:here,', '']],
  ['no room kept for the job choices', ["body.append(create('p', 'job-change-empty', '讀取中'), room); footer.hidden = false; return;", "body.append(create('p', 'job-change-empty', '讀取中')); return;", '/job-change-ui.mjs'], 'job_change'],
  ['a film without a first picture stops the page', ["poster ? root.querySelector('.svc-film') : null", "poster && root.querySelector('.svc-film')", '/service-ahead.mjs'], 'auction'],
]) test(`broken on purpose must fail: ${name}`, {timeout: 60000}, () => assert.rejects(check(kind, change), {code: 'ERR_ASSERTION'}));
