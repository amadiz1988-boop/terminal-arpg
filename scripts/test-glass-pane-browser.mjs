// G8L-211 P1-0: shared .glass-pane surface and edge variables, checked through computed style in a real browser.
// Static dashboard files only: no backend, database, Native or player account.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url), {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dash = path.resolve(import.meta.dirname, '../ops/ro-stack/dashboard');
const types = {'.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json'};
// Independent source: the values the bottom nav had before the move (mobile-nav.css on origin/main 2df23817c) and DESIGN 6.3.
const GLASS = {
  backdropFilter: 'blur(24px) saturate(1.9)', backgroundColor: 'rgba(255, 255, 255, 0.3)', borderTopWidth: '1px', borderTopStyle: 'solid',
  borderTopColor: 'rgba(255, 255, 255, 0.6)', borderTopLeftRadius: '30px', borderBottomRightRadius: '30px',
  boxShadow: 'rgba(10, 20, 40, 0.28) 0px 12px 34px 0px, rgba(255, 255, 255, 0.7) 0px 1px 0px 0px inset',
};
const PROPS = Object.keys(GLASS);
const read = (el, props) => { const cs = getComputedStyle(el); return Object.fromEntries(props.map(p => [p, cs[p]])); };

test('glass pane and edge variables', {timeout: 120000}, async () => {
  const server = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname), f = path.join(dash, p === '/' ? 'index.html' : p);
    if (!f.startsWith(dash) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, {'content-type': types[path.extname(f)] || 'application/octet-stream'});
    fs.createReadStream(f).pipe(res);
  }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const browser = await chromium.launch();
  try {
    const open = async (width, height, mobile, insets) => {
      const page = await browser.newPage({viewport: {width, height}, isMobile: mobile, hasTouch: mobile});
      await page.goto(`http://127.0.0.1:${server.address().port}/`, {waitUntil: 'load'});
      if (insets) await (await page.context().newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', {insets});
      await page.evaluate(() => {
        document.getElementById('auth')?.classList.add('hidden'); document.getElementById('game').classList.remove('hidden');
        const probe = document.createElement('div'); probe.id = 'probe'; probe.className = 'glass-pane';
        probe.style.cssText = 'position:fixed;top:0;left:0;width:10px;height:10px';
        document.getElementById('game').append(probe);
      });
      await page.waitForFunction(() => document.querySelector('#game .nav-more-button'));
      return page;
    };
    const vars = page => page.evaluate(() => {
      const p = document.getElementById('probe'); p.style.paddingLeft = 'var(--edge-x)'; p.style.paddingRight = 'var(--edge-x-right)';
      p.style.rowGap = 'var(--card-gap)'; p.style.borderRadius = 'var(--card-radius)'; p.style.boxSizing = 'content-box'; p.style.height = 'var(--top-bar-h)'; p.style.width = 'var(--bottom-bar-h)';
      p.style.display = 'grid'; const cs = getComputedStyle(p);
      return {left: cs.paddingLeft, right: cs.paddingRight, gap: cs.rowGap, radius: cs.borderTopLeftRadius, top: cs.height, bottom: cs.width};
    });

    const phone = await open(393, 852, true, {top: 59, bottom: 34, left: 0, right: 0});
    const m = await phone.evaluate(([props, read]) => { const f = new Function('el', 'props', 'return (' + read + ')(el, props)');
      const tabs = document.querySelector('#game .tabs'); return {nav: f(tabs, props), probe: f(document.getElementById('probe'), props), cls: tabs.classList.contains('glass-pane')}; },
      [PROPS, read.toString()]);
    assert.ok(m.cls, 'phone nav carries glass-pane');
    // P1-C glues the bar to the bottom edge: only the radius changes (DESIGN 6.4: top corners 16px, bottom corners square).
    assert.deepEqual(m.nav, {...GLASS, borderTopLeftRadius: '16px', borderBottomRightRadius: '0px'}, 'phone nav keeps the approved glass values except the edge-glued radius');
    assert.deepEqual(m.probe, GLASS, 'a bare .glass-pane element gets the same values');
    assert.deepEqual(await vars(phone), {left: '2px', right: '2px', gap: '4px', radius: '8px', top: '44px', bottom: '56px'}, 'phone variables');
    await phone.evaluate(() => {});
    await (await phone.context().newCDPSession(phone)).send('Emulation.setSafeAreaInsetsOverride', {insets: {top: 0, bottom: 0, left: 20, right: 30}});
    const wide = await vars(phone);
    assert.equal(wide.left, '20px', '--edge-x follows the left safe-area inset when larger than 2px');
    assert.equal(wide.right, '30px', '--edge-x-right follows the right inset');

    // Crossing the breakpoint toggles the glass without a reload.
    await phone.setViewportSize({width: 1440, height: 900});
    await phone.waitForFunction(() => !document.querySelector('#game .tabs').classList.contains('glass-pane'));
    const d = await phone.evaluate(() => { const cs = getComputedStyle(document.querySelector('#game .tabs')); return {bf: cs.backdropFilter, bg: cs.backgroundColor, border: cs.borderTopWidth}; });
    assert.deepEqual(d, {bf: 'none', bg: 'rgba(0, 0, 0, 0)', border: '0px'}, 'desktop nav stays unglassed');
    assert.deepEqual(await vars(phone), {left: '0px', right: '0px', gap: '8px', radius: '10px', top: '48px', bottom: '60px'}, 'desktop variables');
    await phone.close();
  } finally { await browser.close(); server.close(); }
});
