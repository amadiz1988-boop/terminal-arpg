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
        const inset = vp.insets.bottom, BOTTOM_EDGE = 5, H = m.innerHeight, scale = m.innerWidth / 393;
        assert.ok(m.floating, label + 'phone keys float over the page');
        assert.ok(m.fade.content !== 'none' && m.fade.position === 'absolute', label + 'a gradient layer exists');
        // r2 lobby-glass: the layer stays as a tap-through box but paints nothing (no dark haze behind the keys).
        assert.equal(m.fade.bgImage, 'none', label + `no haze gradient behind the keys (${m.fade.bgImage})`);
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
          assert.ok(transparent(k.bg), label + `${k.tab}: key has no fill (${k.bg})`);
          assert.equal(k.shadow, 'none', label + `${k.tab}: key has no shadow`);
        }

        // r4 lobby-glass: every floating key shares the NIKKE glass look - no panel, no haze, a solid glass silhouette icon. Exact values, no ranges.
        const hud = await page.evaluate(() => [...document.querySelectorAll('.ui-key, #game .tabs > button')].filter(e => e.getClientRects().length).map(e => {
          const svg = e.querySelector('svg.ui-ico'), solid = svg.querySelector('.ico-f'), glass = e.querySelector('.ico-glass');
          const gradient = /url\("?#([^")]+)"?\)/.exec(getComputedStyle(solid).fill)?.[1];
          const stops = gradient ? [...document.querySelectorAll('#' + gradient + ' stop')].map(t => Number(t.getAttribute('stop-opacity'))) : [];
          const g = getComputedStyle(glass);
          return {
            label: e.textContent.trim(), selected: e.matches(".active, .is-on, [aria-selected='true'], [aria-pressed='true'], [aria-expanded='true']"), bg: getComputedStyle(e).backgroundColor, image: getComputedStyle(e).backgroundImage,
            text: getComputedStyle(e.querySelector('.nav-lbl')).textShadow, icon: getComputedStyle(svg).filter,
            outlineShown: getComputedStyle(svg.querySelector('.ico-r')).display, solidShown: getComputedStyle(solid).display, fill: getComputedStyle(solid).fill, stops,
            glass: {display: g.display, mask: g.maskImage || g.webkitMaskImage, backdrop: g.backdropFilter || g.webkitBackdropFilter, bg: g.backgroundColor, image: g.backgroundImage, shadow: g.boxShadow},
            glassSvg: glass.style.getPropertyValue('--ico-mask').length > 0,
          };
        }));
        assert.equal(hud.length, 10, label + 'five side keys and five bottom keys share the HUD rule');
        for (const key of hud) {
          assert.ok(transparent(key.bg) && key.image === 'none', `${key.label}: no key panel`);
          const lengths = value => value.replace(/rgba?\([^)]*\)/g, '').trim().split(/\s+/).map(parseFloat);
          const textShadows = key.text.replace(/rgba?\([^)]*\)/g, '').split(',').map(lengths);
          const iconShadows = [...key.icon.replace(/rgba?\([^)]*\)/g, '').matchAll(/drop-shadow\(([^)]*)\)/g)].map(m => lengths(m[1]));
          // The only shadows are the two faint ones of the A look: a 1px blur all round and a 1px drop; no outline, no wide haze.
          assert.deepEqual(textShadows, [[0, 0, 1], [0, 1, 1]], `${key.label}: label shadow is exactly 0 0 1px + 0 1px 1px (${key.text})`);
          assert.deepEqual(iconShadows, [[0, 0, 1], [0, 1, 1]], `${key.label}: icon shadow is exactly 0 0 1px + 0 1px 1px (${key.icon})`);
          // The icon is a solid silhouette (the .ico-f drawing), not the outline, filled by a light gradient about 75% opaque that is lighter on top.
          assert.equal(key.outlineShown, 'none', `${key.label}: the outline drawing is not shown`);
          assert.equal(key.solidShown, 'inline', `${key.label}: the solid silhouette is shown`);
          if (key.selected) { assert.equal(key.fill, 'rgb(255, 255, 255)', `${key.label}: the current key is solid white`); } else {
          assert.ok(key.stops.length === 3 && key.stops[0] > key.stops[1] && key.stops[1] > key.stops[2], `${key.label}: silhouette fill is lighter on top (${key.stops})`);
          assert.deepEqual(key.stops, [0.86, 0.76, 0.66], `${key.label}: silhouette fill is white about 75% (${key.stops})`); }
          // Art tints through the glyph: a layer masked to the glyph's own shape with a backdrop filter, and nothing painted of its own.
          assert.equal(key.glass.display, 'block', `${key.label}: tint layer exists`);
          assert.ok(key.glassSvg && /^url\(/.test(key.glass.mask), `${key.label}: tint layer is masked to the glyph (${key.glass.mask.slice(0, 40)})`);
          assert.equal(key.glass.backdrop, 'blur(2px) saturate(1.9) brightness(1.2)', `${key.label}: tint layer lets the art through, brighter and more saturated`);
          assert.ok(transparent(key.glass.bg) && key.glass.image === 'none' && key.glass.shadow === 'none', `${key.label}: the tint layer paints nothing itself (no plate, no haze)`);
        }

        // Sizes against the NIKKE screenshot (393 wide numbers; x scales with the screen width, y does not).
        assert.ok(Math.abs(lobby.top - (H - BOTTOM_EDGE - 62)) <= TOLERANCE, label + `line y ${lobby.top} vs ${H - BOTTOM_EDGE - 62}`);
        // R5: with no safe area the label bottom is as far from the screen bottom as the top bar's first capsule is from the top (both 5px).
        if (!vp.insets.top && !vp.insets.bottom) {
          const topGap = await page.evaluate(() => Math.min(...[...document.querySelectorAll('#topBar *')].filter(e => { const r = e.getBoundingClientRect(); return r.width > 4 && r.height > 4 && getComputedStyle(e).visibility !== 'hidden'; }).map(e => e.getBoundingClientRect().top)));
          assert.ok(Math.abs(topGap - (H - lobby.label.bottom)) <= 1, label + `top bar capsule top ${topGap} vs label bottom to edge ${H - lobby.label.bottom}`);
        }
        for (const k of m.keys) {
          assert.ok(Math.abs(k.label.bottom - (H - BOTTOM_EDGE)) <= 0.5, label + `${k.tab}: label bottom ${k.label.bottom} vs ${H - BOTTOM_EDGE}`);
          assert.ok(Math.abs((k.label.bottom - k.top) - 62) <= TOLERANCE, label + `${k.tab}: line to label bottom ${k.label.bottom - k.top} vs 62`);
          assert.ok(Math.abs(k.bottom - (H - BOTTOM_EDGE + 2)) <= 0.5, label + `${k.tab}: key sits on the 5px bottom edge, no Home-indicator inset (${k.bottom} vs ${H - BOTTOM_EDGE + 2})`);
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
