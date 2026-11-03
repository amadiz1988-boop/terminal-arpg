// G8L-211 P1-I behaviour checks, shared by test-lobby-nav-nikke-browser.mjs and test-lobby-nav-nikke-mutations.mjs.
// The five bottom keys must look like the NIKKE lobby the user sent (E:/codex-task-data/g211-lobby-design/ref/user-nikke-lobby-20261029.jpg, 869x1884,
// scaled to 393 wide): no panel behind the keys, only a fade-out gradient at the page bottom, selected key = thin line above + white, others grey.
// Reference numbers (DECISIONS 2026-10-29 20:1x, measured by the controller from that screenshot at 393x852 with Home inset 34):
//   selected line y 754 (= innerHeight - inset - 64), label bottom y 816 (= innerHeight - inset - 2), first/last key centre x 59 / 334, line 54px x 1px.
// Real index.html/app.js in a real Chromium against the synthetic fixture server; `transform(pathname, text)` lets the mutation test change a served file in memory.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createFixture} from '../world-tree-browser-fixture.mjs';
const require = createRequire(import.meta.url), {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const repo = path.resolve(import.meta.dirname, '../..');
const read = r => fs.readFileSync(path.join(repo, r), 'utf8');
const BAR = ['hunt', 'quests', 'lobby', 'equipment', 'inventory'];
const GLASS_FILL = 'rgba(255, 255, 255, 0.16)', GLASS_SHADOW = 'rgba(255, 255, 255, 0.7) 0px 1px 0px 0px inset'; // lobby glass keys: --glass-pane-fill and the pane's top highlight
const TOLERANCE = 4; // px, as given by the controller
const VIEWPORTS = [
  {name: 'iphone-393x852', width: 393, height: 852, mobile: true, insets: {top: 59, bottom: 34, left: 0, right: 0}},
  {name: 'android-412x915', width: 412, height: 915, mobile: true, insets: {top: 0, bottom: 0, left: 0, right: 0}},
  {name: 'desktop-1440x900', width: 1440, height: 900, mobile: false, insets: null},
];
const nums = css => (css.match(/-?\d*\.?\d+/g) || []).map(Number);
const transparent = css => nums(css).length === 4 && nums(css)[3] === 0;

// Runs in the page: everything is read from computed style and layout, never from CSS text.
function measure() {
  const shown = e => !!e && getComputedStyle(e).display !== 'none' && e.getClientRects().length > 0;
  const box = e => { const r = e.getBoundingClientRect(); return {left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height}; };
  const tabs = document.querySelector('#game .tabs'), cs = getComputedStyle(tabs), after = getComputedStyle(tabs, '::after');
  const keys = [...tabs.querySelectorAll('button')].filter(shown).map(b => {
    const line = getComputedStyle(b, '::before'), lbl = b.querySelector('.nav-lbl'), ico = b.querySelector('.nav-ico svg'), bs = getComputedStyle(b);
    return {tab: b.dataset.tab, ...box(b), color: bs.color, active: b.classList.contains('active'), bg: bs.backgroundColor, shadow: bs.boxShadow,
      lineContent: line.content, lineWidth: line.width, lineHeight: line.height, lineBg: line.backgroundColor, lineTop: line.top,
      label: box(lbl), labelSize: getComputedStyle(lbl).fontSize, labelWeight: getComputedStyle(lbl).fontWeight, icon: ico ? box(ico) : null};
  }).sort((a, b) => a.left - b.left);
  const tb = box(tabs);
  const reachesBar = (x, y) => { const t = document.elementFromPoint(x, y); return !!t && tabs.contains(t); };
  return {
    innerWidth, innerHeight, tabs: tb, keys, floating: document.body.classList.contains('nav-float'),
    panel: {bg: cs.backgroundColor, bgImage: cs.backgroundImage, borders: ['Top', 'Right', 'Bottom', 'Left'].map(s => cs['border' + s + 'Width']),
      shadow: cs.boxShadow, blur: cs.backdropFilter, radius: cs.borderTopLeftRadius},
    fade: {content: after.content, bgImage: after.backgroundImage, pointerEvents: after.pointerEvents, position: after.position, height: parseFloat(after.height)},
    // Taps beside the keys and on the gradient go to the page below, never to the bar.
    tapsPassThrough: !reachesBar(3, tb.top + 30) && !reachesBar(innerWidth / 2, tb.top - 12),
  };
}

export async function runNavNikkeChecks({transform = (_p, text) => text, shotDir = null, only = null} = {}) {
  const realPage = {index: read('ops/ro-stack/dashboard/index.html'), registry: read('ops/ro-stack/dashboard/world-tree/registry.generated.mjs')};
  const browser = await chromium.launch();
  try {
    for (const vp of VIEWPORTS.filter(v => !only || only.includes(v.name))) {
      const fixture = createFixture({realPage, services: []});
      let context;
      try {
        await new Promise(resolve => fixture.server.listen(0, '127.0.0.1', resolve));
        context = await browser.newContext({viewport: {width: vp.width, height: vp.height}, isMobile: vp.mobile, hasTouch: vp.mobile});
        await context.route(/\/(index\.html)?$|\/[\w.-]+\.(css|mjs|js)(\?.*)?$/, async route => {
          const pathname = new URL(route.request().url()).pathname;
          const response = await route.fetch();
          await route.fulfill({response, body: transform(pathname, await response.text())});
        });
        const page = await context.newPage();
        await page.goto(`http://127.0.0.1:${fixture.server.address().port}/`);
        await page.locator('#selectEnter').waitFor({state: 'visible'});
        await page.locator('#selectEnter').click();
        await page.locator('#game:not(.hidden)').waitFor();
        if (vp.insets) await (await context.newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', {insets: vp.insets});
        await page.waitForFunction(() => document.querySelector('#game .tabs .nav-lbl'));
        const m = await page.evaluate(measure);
        if (shotDir) await page.screenshot({path: path.join(shotDir, `${vp.name}-lobby.png`)});
        const label = `${vp.name}: `;

        // Every width: no panel behind the keys.
        assert.deepEqual(m.keys.map(k => k.tab), BAR, label + 'five keys in order');
        assert.ok(transparent(m.panel.bg), label + `key container has no background colour (${m.panel.bg})`);
        assert.equal(m.panel.bgImage, 'none', label + 'key container has no background image');
        assert.deepEqual(m.panel.borders, ['0px', '0px', '0px', '0px'], label + 'key container has no border');
        assert.equal(m.panel.shadow, 'none', label + 'key container has no shadow');
        assert.equal(m.panel.blur, 'none', label + 'key container has no blur glass');
        assert.equal(parseFloat(m.panel.radius), 0, label + 'key container has no rounded corners');
        if (!vp.mobile) { assert.equal(m.fade.content, 'none', label + 'desktop keeps no gradient layer'); continue; }

        // Phone: only the bottom gradient exists; it fades out upwards, covers the keys and the Home inset, and takes no taps.
        const inset = vp.insets.bottom, H = m.innerHeight, scale = m.innerWidth / 393;
        assert.ok(m.floating, label + 'phone keys float over the page');
        assert.ok(m.fade.content !== 'none' && m.fade.position === 'absolute', label + 'a gradient layer exists');
        const stops = (m.fade.bgImage.match(/rgba?\([^)]*\)/g) || []).map(nums);
        assert.ok(m.fade.bgImage.startsWith('linear-gradient(to top') && stops.length >= 2, label + `gradient runs bottom to top (${m.fade.bgImage})`);
        const alpha = c => c.length > 3 ? c[3] : 1;
        assert.ok(alpha(stops[0]) > 0 && alpha(stops[0]) <= 0.2 && alpha(stops.at(-1)) === 0, label + `gradient is only a faint (<=20%) shade at the bottom and fully clear at the top (${stops.map(alpha)})`);
        assert.ok(stops.slice(1).every((c, i) => alpha(c) <= alpha(stops[i])), label + 'gradient fades monotonically');
        assert.equal(m.fade.pointerEvents, 'none', label + 'gradient layer takes no taps');
        assert.ok(m.fade.height >= m.tabs.height, label + `gradient covers the keys and the Home inset (${m.fade.height} vs ${m.tabs.height})`);
        assert.ok(m.tapsPassThrough, label + 'taps beside the keys and on the gradient reach the page below');

        // Selected = line above + white; unselected = grey, no line, no key fill.
        const lobby = m.keys.find(k => k.tab === 'lobby');
        assert.ok(lobby.active, label + 'lobby key is the selected one');
        assert.deepEqual(nums(lobby.color).slice(0, 3), [255, 255, 255], label + 'selected key is white');
        assert.ok(lobby.lineContent !== 'none' && parseFloat(lobby.lineWidth) >= 50 && parseFloat(lobby.lineWidth) <= 58 && parseFloat(lobby.lineHeight) === 1,
          label + `selected key has a 54x1 line (${lobby.lineWidth} x ${lobby.lineHeight})`);
        assert.deepEqual(nums(lobby.lineBg).slice(0, 3), [255, 255, 255], label + 'the line is white');
        assert.ok(Math.abs(parseFloat(lobby.lineTop)) <= 1, label + 'the line sits on the top edge of the key');
        for (const k of m.keys.filter(k => !k.active)) {
          const [r, g, b] = nums(k.color);
          assert.equal(k.lineContent, 'none', label + `${k.tab}: unselected key has no line`);
          assert.ok(Math.max(r, g, b) - Math.min(r, g, b) <= 24 && r >= 120 && r <= 215, label + `${k.tab}: unselected key is grey (${k.color})`);
        }
        for (const k of m.keys) {
          assert.equal(k.bg, GLASS_FILL, label + `${k.tab}: key is see-through glass (${k.bg})`);
          assert.equal(k.shadow, GLASS_SHADOW, label + `${k.tab}: key has the glass highlight only, no drop shadow`);
        }

        // r3e: every floating key shares the HUD outline/halo, never its own button panel.
        const hud = await page.evaluate(() => [...document.querySelectorAll('.ui-key, #game .tabs > button')].filter(e => e.getClientRects().length).map(e => ({
          label: e.textContent.trim(), bg: getComputedStyle(e).backgroundColor, image: getComputedStyle(e).backgroundImage,
          text: getComputedStyle(e.querySelector('.nav-lbl')).textShadow, icon: getComputedStyle(e.querySelector('svg')).filter,
        })));
        assert.equal(hud.length, 10, label + 'five side keys and five bottom keys share the HUD rule');
        for (const key of hud) {
          assert.ok(key.bg === GLASS_FILL && key.image === 'none', `${key.label}: glass fill, no image`);
          const lengths = value => value.replace(/rgba?\([^)]*\)/g, '').trim().split(/\s+/).map(parseFloat);
          const textShadows = key.text.replace(/rgba?\([^)]*\)/g, '').split(',').map(lengths);
          const iconShadows = [...key.icon.replace(/rgba?\([^)]*\)/g, '').matchAll(/drop-shadow\(([^)]*)\)/g)].map(m => lengths(m[1]));
          for (const [kind, shadows] of [['text', textShadows], ['icon', iconShadows]]) {
            assert.ok(shadows.some(([x, y, blur]) => Math.max(Math.abs(x), Math.abs(y)) >= 1 && Math.max(Math.abs(x), Math.abs(y)) <= 2 && blur === 0), `${key.label}: 1-2px hard ${kind} halo`);
            assert.ok(shadows.every(([, , blur]) => blur === 0), `${key.label}: no soft ${kind} haze`);
          }
        }

        // Sizes against the NIKKE screenshot (393 wide numbers; x scales with the screen width, y does not).
        assert.ok(Math.abs(lobby.top - (H - inset - 64)) <= TOLERANCE, label + `line y ${lobby.top} vs ${H - inset - 64}`);
        for (const k of m.keys) {
          assert.ok(Math.abs(k.label.bottom - (H - inset - 2)) <= TOLERANCE, label + `${k.tab}: label bottom ${k.label.bottom} vs ${H - inset - 2}`);
          assert.ok(Math.abs((k.label.bottom - k.top) - 62) <= TOLERANCE, label + `${k.tab}: line to label bottom ${k.label.bottom - k.top} vs 62`);
          assert.ok(k.bottom <= H - inset + 0.5, label + `${k.tab}: key stays above the Home-indicator inset`);
          assert.ok(k.icon.height >= 36 && k.icon.height <= 40, label + `${k.tab}: icon is 36-40px (${k.icon.height})`);
          assert.ok(parseFloat(k.labelSize) >= 12 && parseFloat(k.labelSize) <= 13.5 && Number(k.labelWeight) >= 700, label + `${k.tab}: label 12-13px bold (${k.labelSize} ${k.labelWeight})`);
          assert.ok(Math.abs(k.width - m.keys[0].width) <= 1, label + `${k.tab}: keys share the width equally`);
        }
        const centre = k => (k.left + k.right) / 2;
        assert.ok(Math.abs(centre(m.keys[0]) - 59 * scale) <= TOLERANCE, label + `first key centre x ${centre(m.keys[0])} vs ${59 * scale}`);
        assert.ok(Math.abs(centre(m.keys.at(-1)) - 334 * scale) <= TOLERANCE, label + `last key centre x ${centre(m.keys.at(-1))} vs ${334 * scale}`);
        if (process.env.LOBBY_NAV_LOG) console.log(vp.name, JSON.stringify({line: lobby.top, labelBottom: lobby.label.bottom, firstX: centre(m.keys[0]), lastX: centre(m.keys.at(-1)), inset, H}));
      } finally {
        try { await context?.close(); }
        finally { fixture.server.closeAllConnections(); await new Promise(resolve => fixture.server.close(resolve)); }
      }
    }
  } finally { await browser.close(); }
}
