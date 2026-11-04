// G8L-211 P1-C behaviour checks, shared by test-lobby-bottom-bar-browser.mjs and test-lobby-bottom-bar-mutations.mjs.
// Real index.html/app.js in a real Chromium against the synthetic fixture server; real login (character select -> enter).
// Positions are judged with getBoundingClientRect and elementFromPoint only, never by reading CSS or source text.
// `transform(pathname, text)` lets the mutation test change a served file in memory.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createFixture} from '../world-tree-browser-fixture.mjs';
const require = createRequire(import.meta.url), {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const repo = path.resolve(import.meta.dirname, '../..');
const read = r => fs.readFileSync(path.join(repo, r), 'utf8');
// Independent source: DECISIONS 2026-10-29 "大廳＋全站介面改版" (bar = hunt, quests, lobby, equipment, inventory) and DESIGN 4.3 / 4.13.
const BAR = ['hunt', 'quests', 'lobby', 'equipment', 'inventory'];
const ALL = [...BAR, 'mapInfo', 'rankings', 'mail']; // 能力/技能 live in the 角色 sheet (P1-F), 系統 in the 更多 menu (P1-B)
const VIEWPORTS = [
  {name: 'iphone-393x852', width: 393, height: 852, mobile: true, insets: {top: 59, bottom: 34, left: 0, right: 0}},
  {name: 'android-412x915', width: 412, height: 915, mobile: true, insets: {top: 0, bottom: 0, left: 0, right: 0}},
  {name: 'desktop-1440x900', width: 1440, height: 900, mobile: false, insets: null},
];

export async function runLobbyBarChecks({transform = (_p, text) => text, shotDir = null} = {}) {
  const realPage = {index: read('ops/ro-stack/dashboard/index.html'), registry: read('ops/ro-stack/dashboard/world-tree/registry.generated.mjs')};
  const browser = await chromium.launch();
  try {
    for (const vp of VIEWPORTS) {
      const fixture = createFixture({realPage, services: []});
      let context;
      try {
        await new Promise(resolve => fixture.server.listen(0, '127.0.0.1', resolve));
        context = await browser.newContext({viewport: {width: vp.width, height: vp.height}, isMobile: vp.mobile, hasTouch: vp.mobile});
        await context.route(/\/(index\.html)?$|\/(mobile-nav\.js|mobile-nav\.css|styles\.css|lobby-stage\.(mjs|css))(\?.*)?$/, async route => {
          const pathname = new URL(route.request().url()).pathname;
          const response = await route.fetch();
          await route.fulfill({response, body: transform(pathname, await response.text())});
        });
        const page = await context.newPage();
        const origin = `http://127.0.0.1:${fixture.server.address().port}/`;
        const login = async () => {
          await page.goto(origin);
          await page.locator('#selectEnter').waitFor({state: 'visible'});
          await page.locator('#selectEnter').click();
          await page.locator('#game:not(.hidden)').waitFor();
          if (vp.insets) await (await context.newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', {insets: vp.insets});
        };
        const probe = () => page.evaluate(() => {
          const box = e => { const r = e.getBoundingClientRect(); return {left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height}; };
          const shown = e => !!e && getComputedStyle(e).display !== 'none' && e.getClientRects().length > 0;
          const bar = document.querySelector('#game .tabs');
          const keys = [...bar.querySelectorAll('button')].filter(shown).map(b => ({tab: b.dataset.tab, ...box(b),
            hit: (() => { const r = b.getBoundingClientRect(), t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!t && b.contains(t); })()}));
          const more = document.querySelector('.nav-more-button, .nav-backdrop');
          return {
            active: [...document.querySelectorAll('.panel')].filter(shown).map(p => p.id),
            activeTab: document.querySelector('.tabs [data-tab].active')?.dataset.tab,
            bar: box(bar), keys: keys.sort((a, b) => a.left - b.left), innerWidth, innerHeight,
            more: !!more,
            stage: (() => { const s = document.querySelector('#lobby .lobby-stage'); return s && {shown: shown(s), height: s.getBoundingClientRect().height}; })(),
          };
        });
        const label = `${vp.name}: `;
        await login();

        // Login always lands in the lobby: only #lobby is shown, its stage is rendered, and the bar highlights 大廳.
        let m = await probe();
        assert.deepEqual(m.active, ['lobby'], label + 'login shows only the lobby panel');
        assert.equal(m.activeTab, 'lobby', label + 'lobby key is the selected one');
        assert.ok(m.stage?.shown && m.stage.height > 0, label + 'lobby stage (background) is rendered');
        if (shotDir) await page.screenshot({path: path.join(shotDir, `${vp.name}-lobby.png`)});

        // Bottom bar: exactly five keys in this order on every width; the old 更多 control is retired (G8L-211 P1-B: 更多 is the top bar's system menu).
        assert.deepEqual(m.keys.map(k => k.tab), BAR, label + 'five bar keys in order');
        assert.ok(m.keys.every(k => k.hit), label + 'every key is hit by a tap at its centre (nothing covers it)');
        assert.equal(m.more, false, label + 'no 更多 control (nor its backdrop) beside the bar any more');
        if (vp.mobile) {
          assert.equal(Math.round(m.bar.left), 0, label + 'bar touches the left edge');
          assert.equal(Math.round(m.bar.right), m.innerWidth, label + 'bar touches the right edge');
          assert.equal(Math.round(m.bar.bottom), m.innerHeight, label + 'bar is glued to the bottom edge (no floating gap)');
          assert.ok(m.keys.every(k => k.bottom <= m.innerHeight - 3 + 0.5), label + 'keys end 3px above the bottom (5px label gap, --bottom-edge), no Home-indicator inset');
          assert.ok(m.keys.every(k => k.width >= 44 && k.height >= 44), label + 'every key tap area is at least 44x44');
        }

        // Pages that left the bar keep their tab button in the DOM (hidden) for the page switcher; their own entrances (角色 sheet, side rail, hunt toolbar) are tested by their packages.
        const hidden = await page.locator('#game .tabs > button[data-tab]').evaluateAll(bs => bs.filter(b => !b.getClientRects().length).map(b => b.dataset.tab));
        assert.deepEqual([...hidden, ...m.keys.map(k => k.tab)].sort(), [...ALL].sort(), label + 'every page is either a bar key or a hidden switcher button');
        await page.locator('#game .tabs > button[data-tab="mapInfo"]').evaluate(b => b.click());
        await page.locator('#mapInfo.active').waitFor();
        assert.deepEqual((await probe()).active, ['mapInfo'], label + 'a page reached off the bar shows its own content only');

        // Another bar key shows that page's original content and the lobby stage is gone.
        await page.locator('#game .tabs > button[data-tab="hunt"]').click();
        await page.locator('#hunt.active').waitFor();
        m = await probe();
        assert.deepEqual(m.active, ['hunt'], label + 'hunt shows only its own panel');
        assert.ok(!m.stage?.shown, label + 'lobby stage disappears on other pages');
        const hunt = await page.evaluate(() => {
          const shown = e => !!e && e.getClientRects().length > 0 && e.getBoundingClientRect().height > 0;
          const text = sel => [...document.querySelectorAll(sel)].filter(shown).map(e => e.textContent.trim());
          return {
            subtabs: text('#hunt .hunt-toolbar .ro-subtabs button'), actions: text('#hunt .hunt-actions button'),
            log: shown(document.querySelector('#hunt .combat-window')), stats: shown(document.querySelector('#hunt .hunt-stats-window')),
            map: shown(document.querySelector('#hunt .map-window')),
          };
        });
        assert.deepEqual(hunt.subtabs, ['監控', '設定'], label + 'hunt monitor/settings tabs');
        // 角色自主 is only shown while a player hunt runs, so it is not part of the idle row.
        assert.deepEqual(hunt.actions, ['玩家狩獵', '彩虹橋', '地圖情報'], label + 'hunt action row');
        assert.ok(hunt.log && hunt.stats && hunt.map, label + 'hunt log, statistics and minimap are shown');
        if (shotDir) await page.screenshot({path: path.join(shotDir, `${vp.name}-hunt.png`)});

        // Not remembered: login again from the hunt page still lands in the lobby.
        await login();
        assert.deepEqual((await probe()).active, ['lobby'], label + 're-login lands in the lobby again');
      } finally {
        try { await context?.unrouteAll({ behavior: 'ignoreErrors' }); }
        finally {
          try { await context?.close(); }
          finally { fixture.server.closeAllConnections(); await new Promise(resolve => fixture.server.close(resolve)); }
        }
      }
    }
  } finally { await browser.close(); }
}
