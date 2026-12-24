// G8L-211 P1-G measurement shared by test-lobby-edge-browser.mjs, its mutation test and the before/after screenshot tool.
// Real index.html/app.js/CSS in a real Chromium against the synthetic fixture server; real login. Positions come only from
// getBoundingClientRect / elementFromPoint / computed style of the rendered page, never from reading CSS text.
// `transform(pathname, text)` lets the mutation test (or a "before" run) change a served file in memory.
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createFixture} from '../world-tree-browser-fixture.mjs';
const require = createRequire(import.meta.url), {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const repo = path.resolve(import.meta.dirname, '../..');
const read = r => fs.readFileSync(path.join(repo, r), 'utf8');
// The function pages P1-G covers (DESIGN 3 P1-G row). 大廳 is the stage page; 角色/系統 are P1-B/F.
export const PAGES = ['hunt', 'quests', 'equipment', 'inventory', 'mapInfo', 'rankings', 'mail'];
export const VIEWPORTS = [
  {name: 'iphone-393x852', width: 393, height: 852, mobile: true, insets: {top: 59, bottom: 34, left: 0, right: 0}},
  {name: 'android-412x915', width: 412, height: 915, mobile: true, insets: {top: 0, bottom: 0, left: 0, right: 0}},
  // 651-720px: mobile-nav.css (<=720) applies but the styles.css <=650 rules do not.
  {name: 'tablet-700x900', width: 700, height: 900, mobile: true, insets: {top: 0, bottom: 34, left: 0, right: 0}},
  {name: 'desktop-1440x900', width: 1440, height: 900, mobile: false, insets: null},
];
const SERVED = /\/(index\.html)?$|\/[\w.-]+\.(css|mjs|js)(\?.*)?$/;

// Runs in the page. Cards = visible direct children of the active panel; gaps are between vertically stacked cards.
function measurePage(panelId) {
  const shown = e => !!e && getComputedStyle(e).display !== 'none' && e.getClientRects().length > 0 && e.getBoundingClientRect().height > 0;
  const panel = document.getElementById(panelId), bar = document.querySelector('#game .tabs');
  const cards = [...panel.children].filter(shown);
  const rects = cards.map(c => c.getBoundingClientRect());
  const gaps = [];
  for (let i = 1; i < rects.length; i++) if (rects[i].top >= rects[i - 1].bottom - 0.5 && rects[i].left < rects[i - 1].right && rects[i].right > rects[i - 1].left) gaps.push(rects[i].top - rects[i - 1].bottom);
  // Scroll the page to its end, then look at the last card against the bottom bar.
  window.scrollTo(0, document.documentElement.scrollHeight);
  const tail = cards.at(-1), tr = tail?.getBoundingClientRect(), br = bar.getBoundingClientRect();
  const probeY = tr ? Math.min(tr.bottom - 2, br.top - 1) : 0;
  const hit = tr ? document.elementFromPoint(tr.left + tr.width / 2, probeY) : null;
  return {
    cards: cards.length,
    left: Math.min(...rects.map(r => r.left)), right: Math.min(...rects.map(r => innerWidth - r.right)),
    gaps, radii: cards.map(c => parseFloat(getComputedStyle(c).borderTopLeftRadius) || 0),
    lastBottom: tr ? tr.bottom : null, barTop: br.top, innerHeight,
    // Space between the last card's bottom edge and the top of the bottom bar after scrolling to the end.
    bottomGap: tr ? br.top - tr.bottom : null,
    // Covered = the bottom bar is what a tap at the card's lower edge hits (transient toasts are not layout).
    tailHit: !!hit && !bar.contains(hit), hitBy: hit ? hit.tagName + '.' + String(hit.className).slice(0, 40) : null, probe: tr ? [tr.left + tr.width / 2, probeY] : null,
    scrollable: document.documentElement.scrollHeight > innerHeight + 1,
    // The row kept free for the chat key above the bar (0 when there is none): a plate as high as the screen ends above it.
    pagePad: parseFloat(getComputedStyle(document.getElementById('game')).paddingBottom),
    chatLane: (() => { const probe = Object.assign(document.createElement('i'), { style: 'position:absolute;height:var(--chat-dock-lane, 0px)' }); panel.append(probe); const h = probe.getBoundingClientRect().height; probe.remove(); return h; })(),
  };
}

// Pet layer: its floor (layer bottom) and the reaction bubble are placed against the bottom bar, so measure them the same way.
function measurePets() {
  const layer = document.querySelector('.pet-companion-layer'), msg = layer.querySelector('.pet-reaction-message'), bar = document.querySelector('#game .tabs');
  layer.hidden = false; layer.style.setProperty('display', 'block', 'important'); msg.hidden = false; msg.style.setProperty('display', 'block', 'important'); msg.textContent = 'x';
  const l = layer.getBoundingClientRect(), m = msg.getBoundingClientRect(), b = bar.getBoundingClientRect();
  // layerReserve: how far the pet floor is lifted off the viewport bottom; bubbleReserve: how far the bubble sits above the layer floor
  // (the layer is the bubble's containing block); barH: the real bottom bar height.
  return {layerReserve: innerHeight - l.bottom, bubbleReserve: l.bottom - m.bottom, barH: innerHeight - b.top};
}

// Panels fill in asynchronously (minimap, logs), so wait until the geometry is identical on 3 consecutive frames (capped at 300 frames).
async function stable(page, id) {
  return page.evaluate(async i => {
    const sig = () => [...document.getElementById(i).children].map(c => { const r = c.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].join(','); }).join('|');
    let last = '', same = 0;
    for (let n = 0; n < 300 && same < 3; n++) { await new Promise(requestAnimationFrame); const now = sig(); same = now === last ? same + 1 : 0; last = now; }
    return same >= 3;
  }, id);
}

export async function measureEdges({transform = (_p, text) => text, viewports = VIEWPORTS, pages = PAGES, shotDir = null, shotTag = ''} = {}) {
  const realPage = {index: read('ops/ro-stack/dashboard/index.html'), registry: read('ops/ro-stack/dashboard/world-tree/registry.generated.mjs')};
  const browser = await chromium.launch();
  const out = [];
  try {
    for (const vp of viewports) {
      const fixture = createFixture({realPage, services: []});
      let context;
      try {
        await new Promise(resolve => fixture.server.listen(0, '127.0.0.1', resolve));
        context = await browser.newContext({viewport: {width: vp.width, height: vp.height}, isMobile: vp.mobile, hasTouch: vp.mobile});
        context.setDefaultTimeout(120000); // real browser on a shared CI box: never rely on the 30s default
        await context.route(SERVED, async route => {
          const pathname = new URL(route.request().url()).pathname;
          const response = await route.fetch();
          const type = response.headers()['content-type'] || '';
          if (!/text|javascript|css/.test(type)) return route.fulfill({response});
          await route.fulfill({response, body: transform(pathname, await response.text())});
        });
        const page = await context.newPage();
        await page.goto(`http://127.0.0.1:${fixture.server.address().port}/`);
        await page.locator('#selectEnter').waitFor({state: 'visible'});
        await page.locator('#selectEnter').click();
        await page.locator('#game:not(.hidden)').waitFor();
        if (vp.insets) await (await context.newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', {insets: vp.insets});
        const html = await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
        const rows = {};
        for (const id of pages) {
          if (!await page.evaluate(i => !!document.getElementById(i), id)) continue;
          // The bar for its five keys; the other pages have no bar key any more (G8L-211 P1-B retired 更多), so their hidden switcher button is clicked.
          await page.locator(`#game .tabs > button[data-tab="${id}"]`).evaluate(b => b.click());
          await page.locator(`#${id}.active`).waitFor();
          if (!await stable(page, id)) throw new Error(`layout of #${id} never settled`);
          await page.evaluate(() => window.scrollTo(0, 0));
          if (shotDir) await page.screenshot({path: path.join(shotDir, `${vp.name}-${id}${shotTag}.png`)});
          rows[id] = await page.evaluate(measurePage, id);
          if (shotDir) await page.screenshot({path: path.join(shotDir, `${vp.name}-${id}${shotTag}-scrolled.png`)});
        }
        const pets = await page.evaluate(measurePets);
        out.push({vp, html, rows, pets});
      } finally {
        try { await context?.unrouteAll({ behavior: 'ignoreErrors' }); }
        finally {
          try { await context?.close(); }
          finally { fixture.server.closeAllConnections(); await new Promise(resolve => fixture.server.close(resolve)); }
        }
      }
    }
  } finally { await browser.close(); }
  return out;
}
