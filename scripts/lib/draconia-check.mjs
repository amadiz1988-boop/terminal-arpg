// Real lobby shell/registry/filmStage with private media replaced only at the HTTP boundary.
// Independent acceptance values: g211-lobby-shock-calm/prompt.txt (11/04 D31 default v2); both versions remain named Draconia.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createFixture} from '../world-tree-browser-fixture.mjs';
import {ensureFilm, installLobbyAssets} from './lobby-film-fixture.mjs';
const require = createRequire(import.meta.url), {chromium} = require('playwright');
const repo = path.resolve(import.meta.dirname, '../..');
const read = file => fs.readFileSync(path.join(repo, file), 'utf8');
export const NPC_MANIFEST = {npcs: [
  {id: 'draconia:v2', name: 'Draconia', video: 'npcs/makeup-v2/glam.mp4', poster: 'npcs/makeup-v2/glam-poster.jpg', timeline: {shockAt: 5, shockHit: 5.18, returnAt: 7.35}, idleFocus: [0.66, 0.42], shockFocus: [0.68, 0.40]},
  {id: 'draconia:v3', name: 'Draconia', video: 'npcs/makeup-v3/draconia.mp4', poster: 'npcs/makeup-v3/draconia-poster.jpg', timeline: {shockAt: 5, shockHit: 5.18, returnAt: 7.35}, idleFocus: [0.62, 0.42], shockFocus: [0.62, 0.40]},
]};
/**
 * @typedef {Omit<typeof import('../../ops/ro-stack/dashboard/lobby-showcase-layout.json'), 'defaultShowcase'> & {defaultShowcase?: string}} ShowcaseLayout
 * @param {(page: import('playwright').Page) => Promise<void>} check
 * @param {{transform?: (pathname: string, text: string) => string, saved?: string | null, day?: string, layoutPatch?: (layout: ShowcaseLayout) => void, manifest?: typeof NPC_MANIFEST}} [options]
 */
export async function withDraconia(check, {transform = (_p, text) => text, saved = null, day = '2026-10-28T15:59:59Z', layoutPatch, manifest = NPC_MANIFEST} = {}) {
  const media = await ensureFilm(process.env.LOBBY_OUT || path.join(repo, '.local/draconia'));
  const fixture = createFixture({realPage: {index: read('ops/ro-stack/dashboard/index.html'), registry: read('ops/ro-stack/dashboard/world-tree/registry.generated.mjs')}, services: []});
  const browser = await chromium.launch({args: ['--autoplay-policy=no-user-gesture-required']});
  let context;
  try {
    await new Promise(resolve => fixture.server.listen(0, '127.0.0.1', resolve));
    context = await browser.newContext({viewport: {width: 393, height: 805}, isMobile: true, hasTouch: true});
    await installLobbyAssets(context, media);
    await context.route(/\/(lobby-stage\.mjs|film-stage\.mjs|lobby-npc-registry\.mjs|lobby-showcase-layout\.json)(\?.*)?$/, async route => {
      const pathname = new URL(route.request().url()).pathname, response = await route.fetch();
      let body = await response.text();
      if (pathname.endsWith('layout.json')) { const value = JSON.parse(body); delete value.films; layoutPatch?.(value); body = JSON.stringify(value, null, 1); } // stand-in films: the slimmed names (films) are checked by lobby-batch2 / batch25 / reactions-registry
      await route.fulfill({response, body: transform(pathname, body)});
    });
    await context.route('**/api/auction/assets/npcs/**', route => {
      const url = route.request().url();
      if (url.endsWith('draconia-manifest.json')) return route.fulfill({contentType: 'application/json', body: JSON.stringify(manifest)});
      const body = url.endsWith('.mp4') ? media.film : url.endsWith('.png') ? media.cutout : media.poster;
      const match = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range || '');
      if (match) { const start = +match[1], end = match[2] ? Math.min(+match[2], body.length - 1) : body.length - 1; return route.fulfill({status: 206, headers: {'content-type': 'video/webm', 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${body.length}`}, body: body.subarray(start, end + 1)}); }
      return route.fulfill({contentType: url.endsWith('.mp4') ? 'video/webm' : url.endsWith('.png') ? 'image/png' : 'image/jpeg', body});
    });
    await context.clock.setFixedTime(new Date(day));
    if (saved !== null) await context.addInitScript(value => localStorage.setItem('ghost-island.lobby-showcase.v1', value), saved);
    const page = await context.newPage(), errors = [];
    page.setDefaultTimeout(15000);
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${fixture.server.address().port}/`);
    await page.locator('#selectEnter').click();
    await page.locator('#game:not(.hidden)').waitFor();
    await (await context.newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', {insets: {top: 0, bottom: 34, left: 0, right: 0}});
    await page.waitForFunction(() => document.querySelector('.lobby-stage video')?.readyState >= 2);
    await check(page);
    assert.deepEqual(errors, [], 'real page has no JavaScript errors');
  } finally {
    try { await context?.unrouteAll({ behavior: 'ignoreErrors' }); }
    finally { await context?.close(); await browser.close(); await new Promise(resolve => fixture.server.close(resolve)); }
  }
}
/** @param {import('playwright').Page} page */
export const filmSource = page => page.locator('.lobby-stage video').getAttribute('src');
/** @param {import('playwright').Page} page */
export async function checkDefault(page) {
  assert.equal(await filmSource(page), '/api/auction/assets/npcs/makeup-v2/glam.mp4');
}
