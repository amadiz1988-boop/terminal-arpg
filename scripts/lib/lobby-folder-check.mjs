// Real Dashboard and private inventory bytes; only the existing in-memory account API is a fixture.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import path from 'node:path';
import {createFixture} from '../world-tree-browser-fixture.mjs';
const require = createRequire(import.meta.url), {chromium} = require('playwright');
const repo = path.resolve(import.meta.dirname, '../..');
const read = file => readFileSync(path.join(repo, file), 'utf8');
export const FOLDER_LABELS = ['美容', '組隊（即將開放）', '守護神（即將開放）'];
export const GUARDIAN_LABELS = ['七大罪', '仙人', '北歐', '東方', '埃及', '三國', '戰國', '美索不達米亞', '英雄神話', '天使／惡魔', '七福神', '英雄'];
export const CHOICE_KEY = 'ghost-island.lobby-showcase.v1';
export async function openFolders(page) {
  await page.locator('.lobby-show').click();
  await page.locator('[data-lobby-mode-btn="npc"]').click();
  await page.locator('.lobby-list:not([hidden])').waitFor();
}
export async function withFolderLobby(check, {viewport = {width: 393, height: 805}, saved = {mode: 'npc', sin: 'draconia:v3', off: ['gilgamesh:v1', 'dracolina:v1', 'draconia:v2']}, transform = (_p, text) => text, configure = async _context => {}, waitForMedia = true} = {}) {
  const root = (await import('./auction-asset-root.mjs')).resolveAuctionAssetRoot();
  const inventory = JSON.parse(read('docs/project-control/world-tree-auction-v1-private-assets.json')).files;
  const fixture = createFixture({realPage: {index: read('ops/ro-stack/dashboard/index.html'), registry: read('ops/ro-stack/dashboard/world-tree/registry.generated.mjs')}, services: []});
  const browser = await chromium.launch({args: ['--autoplay-policy=no-user-gesture-required']});
  let context;
  try {
    await new Promise(resolve => fixture.server.listen(0, '127.0.0.1', resolve));
    context = await browser.newContext({viewport, isMobile: viewport.width < 500, hasTouch: viewport.width < 500});
    await context.addInitScript(({key, value}) => localStorage.setItem(key, JSON.stringify(value)), {key: CHOICE_KEY, value: saved});
    await context.route('**/api/auction/assets/**', route => {
      const relative = new URL(route.request().url()).pathname.slice('/api/auction/assets/'.length);
      const row = inventory.find(item => item.path === relative);
      if (!row) return route.fulfill({status: 404, body: ''});
      const bytes = readFileSync(path.join(root, relative));
      assert.equal(createHash('sha256').update(bytes).digest('hex'), row.sha256, 'private asset matches inventory: ' + relative);
      const contentType = relative.endsWith('.json') ? 'application/json' : relative.endsWith('.mp4') ? 'video/mp4' : relative.endsWith('.png') ? 'image/png' : relative.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
      const range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range || '');
      if (!range) return route.fulfill({contentType, body: bytes});
      const start = +range[1], end = range[2] ? Math.min(+range[2], bytes.length - 1) : bytes.length - 1;
      return route.fulfill({status: 206, headers: {'content-type': contentType, 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${bytes.length}`}, body: bytes.subarray(start, end + 1)});
    });
    await context.route(/\/(lobby-stage\.mjs|lobby-npc-registry\.mjs)(\?.*)?$/, async route => {
      const response = await route.fetch();
      await route.fulfill({response, body: transform(new URL(route.request().url()).pathname, await response.text())});
    });
    const page = await context.newPage(), errors = [];
    page.setDefaultTimeout(15000);
    page.on('pageerror', error => errors.push(error.message));
    await configure(context);
    await page.goto(`http://127.0.0.1:${fixture.server.address().port}/`);
    await page.locator('#selectEnter').click();
    await page.locator('#game:not(.hidden)').waitFor();
    if (viewport.width < 500) await (await context.newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', {insets: {top: 0, bottom: 34, left: 0, right: 0}});
    if (!waitForMedia) {
      await check(page);
      assert.deepEqual(errors, [], 'real page has no JavaScript errors');
      return;
    }
    await page.waitForFunction(() => document.querySelector('.lobby-stage video')?.readyState >= 2);
    await page.evaluate(() => document.querySelector('.lobby-stage video').pause());
    await check(page);
    assert.deepEqual(errors, [], 'real page has no JavaScript errors');
  } finally {
    try { await context?.unrouteAll({ behavior: 'ignoreErrors' }); }
    finally {
      await context?.close(); await browser.close();
      fixture.server.closeAllConnections();
      await new Promise(resolve => fixture.server.close(resolve));
    }
  }
}
