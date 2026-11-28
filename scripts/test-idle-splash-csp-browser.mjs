// G8L-211 idle-splash under the production CSP (style-src 'self', no unsafe-inline; copied from ops/ro-stack/dashboard.mjs).
// Real index.html + idle-splash.js/.css in a real Chromium against the synthetic fixture server; CSP is added to every response.
// Bug: the splash injected a <style>, CSP blocked it, CSS variables came back empty, canvas addColorStop threw, #splash never left
// and the page scrolled ~991px further. Judged by page errors, DOM presence of #splash and scrollHeight only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {createRequire} from 'node:module';
import {createFixture} from './world-tree-browser-fixture.mjs';
const require = createRequire(import.meta.url), {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const repo = path.resolve(import.meta.dirname, '..');
const read = r => fs.readFileSync(path.join(repo, r), 'utf8');
const PROD_CSP = /"(default-src 'self'; script-src 'self'; style-src 'self';[^"]*)"/.exec(read('ops/ro-stack/dashboard.mjs'))?.[1];
assert.ok(PROD_CSP && !/unsafe-inline/.test(PROD_CSP), 'production CSP not found in dashboard.mjs');

async function load(browser, {splash, blockCss = false}) {
  const fixture = createFixture({realPage: {index: read('ops/ro-stack/dashboard/index.html'), registry: read('ops/ro-stack/dashboard/world-tree/registry.generated.mjs')}, services: []});
  await new Promise(resolve => fixture.server.listen(0, '127.0.0.1', resolve));
  const context = await browser.newContext({viewport: {width: 393, height: 852}, isMobile: true, hasTouch: true});
  try {
    await context.route('**/*', async route => {
      if (blockCss && /\/idle-splash\.css$/.test(new URL(route.request().url()).pathname)) return route.abort();
      if (route.request().resourceType() !== 'document') return route.continue(); // CSP is a document header; the SSE stream cannot be fetched via route
      const response = await route.fetch();
      await route.fulfill({response, headers: {...response.headers(), 'content-security-policy': PROD_CSP}});
    });
    const page = await context.newPage(), errors = [], cspStyleElem = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error' && /style-src-elem/.test(m.text())) cspStyleElem.push(m.text()); });
    await page.goto(`http://127.0.0.1:${fixture.server.address().port}/${splash ? '?splash=1' : ''}`);
    await page.locator('#selectEnter').waitFor({state: 'visible'});
    await page.locator('#selectEnter').click();
    await page.locator('#game:not(.hidden)').waitFor();
    let seen = false;
    if (splash) {
      seen = await page.waitForSelector('#splash', {state: 'attached', timeout: 15000}).then(() => true, () => false);
      await page.waitForSelector('#splash', {state: 'detached', timeout: 15000});
    }
    const scrollHeight = await page.evaluate(() => document.documentElement.scrollHeight);
    return {errors, cspStyleElem, scrollHeight, seen, splashLeft: await page.locator('#splash').count()};
  } finally { await context.close(); await new Promise(resolve => fixture.server.close(resolve)); }
}

test('idle-splash under production CSP: no page error, #splash removed, scrollHeight unchanged', {timeout: 180000}, async () => {
  const browser = await chromium.launch();
  try {
    const base = await load(browser, {splash: false}); // webdriver = no splash: the layout the splash must not disturb
    const run = await load(browser, {splash: true});
    assert.deepEqual(run.errors, [], 'page errors');
    assert.deepEqual(run.cspStyleElem, [], 'splash must not need an injected <style>');
    assert.equal(run.seen, true, '#splash was never shown');
    assert.equal(run.splashLeft, 0, '#splash still in DOM');
    assert.equal(run.scrollHeight, base.scrollHeight, 'page scroll height changed by the splash');
  } finally { await browser.close(); }
});

test('idle-splash with its stylesheet missing: colours fall back, no page error, #splash still removed', {timeout: 180000}, async () => {
  const browser = await chromium.launch();
  try {
    const run = await load(browser, {splash: true, blockCss: true});
    assert.deepEqual(run.errors, [], 'page errors');
    assert.equal(run.splashLeft, 0, '#splash still in DOM');
  } finally { await browser.close(); }
});
