// G8L-211 R-版面2 (12/06, user-shots/layout-gap.jpg): on a phone the hunt (一般) page's panels never draw under the floating bottom bar or the
// collapsed chat icon, every panel keeps its own height, and the last panel scrolls fully into view above them. A hidden chat icon gives its
// row back; a desktop page is untouched (the document still scrolls). Real dashboard page (world-tree fixture) and real CSS in real Chromium.
// Expected values come from the request, not the code: "所有面板內容在導覽列之上、可完整捲動到底，聊天圖示不壓字". Each rule has a mutant below
// (the stylesheet changed in memory and served instead of the file): each must turn a case red.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import test, {after, before} from 'node:test';
import {chromium} from 'playwright';
import {createFixture} from './world-tree-browser-fixture.mjs';

const ROOT = join(import.meta.dirname, '..'), DASH = join(ROOT, 'ops/ro-stack/dashboard');
const read = file => readFileSync(join(ROOT, file), 'utf8');
const css = file => readFileSync(join(DASH, file), 'utf8').replaceAll('\r\n', '\n');
let browser, fixture, origin;
before(async () => {
  browser = await chromium.launch();
  fixture = createFixture({realPage: {index: read('ops/ro-stack/dashboard/index.html'), registry: read('ops/ro-stack/dashboard/world-tree/registry.generated.mjs')}, services: []});
  await new Promise(resolve => fixture.server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${fixture.server.address().port}`;
});
after(async () => { await browser?.close(); fixture?.server.close(); });

// The hunt page at one size (overrides: file -> stylesheet text). iPhone sizes carry the safe-area insets the page sees in the home-screen app.
async function hunt(overrides, [width, height, safeTop], script) {
  const context = await browser.newContext({viewport: {width, height}});
  try {
    const page = await context.newPage();
    for (const [file, body] of Object.entries(overrides)) await page.route(`${origin}/${file}`, route => route.fulfill({contentType: 'text/css', body}));
    await page.clock.install();
    await page.goto(`${origin}/`);
    await page.locator('#selectEnter').click();
    await page.locator('#game:not(.hidden)').waitFor({timeout: 15000});
    if (width < 721) await (await context.newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', {insets: {top: safeTop, bottom: 34, left: 0, right: 0}});
    await page.evaluate(() => document.querySelector('#gameNavigation [data-tab="hunt"]').click());
    await page.clock.runFor(800);
    return await script(page);
  } finally { await context.close(); }
}
// Whether the hunt page is drawn at a point, in any layer (under the bar's keys or the chat icon too).
const look = page => page.evaluate(() => {
  const hunt = document.getElementById('hunt'), huntAt = (x, y) => document.elementsFromPoint(x, y).some(e => hunt.contains(e)); // any layer, also under the bar's keys
  const keys = [...document.querySelectorAll('#gameNavigation button.nav-primary')].map(e => e.getBoundingClientRect());
  const navTop = Math.min(...keys.map(b => b.top)), chatEl = document.getElementById('chatDockToggle');
  const chat = chatEl.hidden ? null : chatEl.getBoundingClientRect();
  const x = innerWidth / 2;
  return {navTop, chat: chat && {top: chat.top, bottom: chat.bottom},
    huntUnderBar: huntAt(x, navTop + 4), huntInChatRow: chat ? huntAt(x, (chat.top + chat.bottom) / 2) : null,
    huntAboveChatRow: chat ? huntAt(x, chat.top - 12) : huntAt(x, navTop - 12)};
});
const heights = page => page.evaluate(() => [...document.getElementById('hunt').children].filter(e => e.getBoundingClientRect().height).map(e => Math.round(e.getBoundingClientRect().height)));
// Each panel at the height it has with nothing holding the page to one screen (inline styles beat the stylesheet's own).
const natural = page => page.evaluate(() => {
  const game = document.getElementById('game'), hunt = document.getElementById('hunt');
  game.style.height = 'auto'; game.style.gridTemplateRows = 'none'; hunt.style.overflow = 'visible';
  const out = [...hunt.children].filter(e => e.getBoundingClientRect().height).map(e => Math.round(e.getBoundingClientRect().height));
  game.style.height = game.style.gridTemplateRows = hunt.style.overflow = '';
  return out;
});
// Scroll as a finger/wheel would, over the middle of the hunt page, until nothing moves any more.
async function wheelToEnd(page) {
  const box = await page.locator('#hunt').boundingBox(), y = Math.min(box.y + box.height / 2, 300);
  await page.mouse.move(box.x + box.width / 2, y);
  for (let i = 0, last = null; i < 40; i++) {
    await page.mouse.wheel(0, 400); await page.clock.runFor(50);
    const at = await page.evaluate(() => [scrollY, document.getElementById('hunt').scrollTop].join());
    if (at === last) break; last = at;
  }
}
const lastPanel = page => page.evaluate(() => {
  const kids = [...document.getElementById('hunt').children].filter(e => e.getBoundingClientRect().height), last = kids.at(-1), box = last.getBoundingClientRect();
  return {bottom: box.bottom, endShown: last.contains(document.elementFromPoint(box.left + box.width / 2, box.bottom - 3))};
});

const PHONES = [[390, 844, 47], [430, 932, 59]];
const phone = async (page, size) => {
  const first = await look(page);
  assert.ok(first.chat, `${size}: the chat icon shows on the hunt page`);
  assert.deepEqual({underBar: first.huntUnderBar, inChatRow: first.huntInChatRow, aboveChatRow: first.huntAboveChatRow},
    {underBar: false, inChatRow: false, aboveChatRow: true}, `${size}: at the top, no panel under the bar or the chat icon`);
  assert.deepEqual(await heights(page), await natural(page), `${size}: every panel keeps its own height`);
  await wheelToEnd(page);
  const end = await look(page), last = await lastPanel(page);
  assert.deepEqual({underBar: end.huntUnderBar, inChatRow: end.huntInChatRow, endShown: last.endShown, aboveChat: last.bottom <= end.chat.top, aboveBar: last.bottom <= end.navTop},
    {underBar: false, inChatRow: false, endShown: true, aboveChat: true, aboveBar: true}, `${size}: scrolled to the end, the last panel is whole above the chat icon and the bar`);
  await page.evaluate(() => { document.getElementById('chatDockToggle').hidden = true; });
  const noChat = await look(page);
  assert.deepEqual({underBar: noChat.huntUnderBar, rowBack: noChat.huntAboveChatRow}, {underBar: false, rowBack: true}, `${size}: no chat icon, its row is the page's again`);
};
const desktop = async page => {
  const before = await page.evaluate(() => scrollY);
  await wheelToEnd(page);
  assert.deepEqual(await page.evaluate(([before]) => ({before, documentScrolls: scrollY > 0, huntScrolls: document.getElementById('hunt').scrollTop > 0}), [before]),
    {before: 0, documentScrolls: true, huntScrolls: false}, 'desktop: the document scrolls as before');
};
const CASES = {
  '390x844': [PHONES[0], page => phone(page, '390x844')],
  '430x932': [PHONES[1], page => phone(page, '430x932')],
  '1280x800': [[1280, 800, 0], desktop],
};
for (const [name, [size, check]] of Object.entries(CASES)) void test(`hunt bottom ${name}`, {timeout: 90000}, () => hunt({}, size, check));

const mutate = (file, from, to) => { const source = css(file); assert.equal(source.split(from).length, 2, `mutation anchor: ${from}`); return {[file]: source.replace(from, () => to)}; };
const GLASS = 'game-glass.css', DOCK = 'chat-dock.css', PHONE_ONLY = 'html:not(.odin-explore-lock, .odin-fs) body.nav-float #game';
const MUTANTS = {
  notOneScreen: [mutate(GLASS, '#game:has(> #hunt.active) { height: 100dvh;', '#game:has(> #hunt.active) {'), '390x844'],
  noChatRow: [mutate(GLASS, 'calc(var(--bottom-reserve) + var(--chat-dock-lane, 0px))', 'var(--bottom-reserve)'), '430x932'],
  chatRowAlways: [mutate(DOCK, '#game:has(> #chatDockToggle:not([hidden]))', '#game'), '390x844'],
  panelsSquashed: [mutate(GLASS, ' grid-auto-rows: max-content;', ''), '390x844'],
  noScroll: [mutate(GLASS, '#hunt.active { min-height: 0; overflow-y: auto;', '#hunt.active { min-height: 0; overflow-y: hidden;'), '390x844'],
  // Both phone rules lose their phone-only mark (the bar floats only on a phone, body.nav-float).
  desktopToo: [{[GLASS]: (s => (assert.equal(s.split(PHONE_ONLY).length, 3, 'mutation anchor'), s.replaceAll(PHONE_ONLY, 'html:not(.odin-explore-lock, .odin-fs) body #game')))(css(GLASS))}, '1280x800'],
};
for (const [name, [overrides, key]] of Object.entries(MUTANTS)) void test(`mutant killed: ${name}`, {timeout: 90000}, async () => {
  const [size, check] = CASES[key];
  await assert.rejects(hunt(overrides, size, check), error => error?.code === 'ERR_ASSERTION', `survived: ${name}`);
});
