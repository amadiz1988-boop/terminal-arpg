// G8L-211 P1-A: top bar behaviour in a real browser. Static dashboard files only: no backend, database, Native or player account.
// The top bar is fed through the production setCharacterHeader / writeAfkStatus (what the Native push drives), never through the module API.
// Expected numbers are hand-computed from DESIGN 6.3/6.4 and the Native fields, not produced by the code under test.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url), {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dash = path.resolve(import.meta.dirname, '../../ops/ro-stack/dashboard');
const types = {'.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json'};

export const PHONE = {width: 393, height: 852, mobile: true, insets: {top: 59, bottom: 34, left: 0, right: 0}};
export const ANDROID = {width: 412, height: 915, mobile: true, insets: {top: 24, bottom: 0, left: 0, right: 0}};
export const DESKTOP = {width: 1440, height: 900, mobile: false, insets: null};

export async function startServer(transform = (_name, text) => text) {
  const server = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname), name = p === '/' ? 'index.html' : p.slice(1), f = path.join(dash, name);
    if (!f.startsWith(dash) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    const ext = path.extname(f);
    res.writeHead(200, {'content-type': types[ext] || 'application/octet-stream'});
    res.end(types[ext] ? transform(name, fs.readFileSync(f, 'utf8')) : fs.readFileSync(f));
  }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  return server;
}

export async function openPage(browser, server, {width, height, mobile, insets}) {
  const page = await browser.newPage({viewport: {width, height}, isMobile: mobile, hasTouch: mobile});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/`, {waitUntil: 'load'});
  if (insets) await (await page.context().newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', {insets});
  await page.evaluate(() => { document.getElementById('auth')?.classList.add('hidden'); document.getElementById('game').classList.remove('hidden'); });
  await page.waitForFunction(() => document.querySelector('#game .tabs .nav-more-button') && typeof setCharacterHeader === 'function' && document.getElementById('topBar'));
  page.errors = errors;
  return page;
}

// What a Native push hands to setCharacterHeader (c = character row, derived = live fields).
export const PUSH_A = {c: {name: 'Aria', classId: 0}, derived: {baseLevel: 99, jobLevel: 50, jobId: 0, hp: 850, maxHp: 1000, sp: 30, maxSp: 120, zeny: 1234567, baseExp: 12345, baseExpMax: 100000, jobExp: 500, jobExpMax: 1000}};
export const PUSH_B = {c: {name: 'Bram', classId: 0}, derived: {baseLevel: 12, jobLevel: 7, jobId: 0, hp: 0, maxHp: 400, sp: 400, maxSp: 400, zeny: 999, baseExp: 1, baseExpMax: 3, jobExp: 0, jobExpMax: 0, baseLevelMaxed: true}};
const push = (page, p) => page.evaluate(({c, derived}) => setCharacterHeader(c, derived), p);
const text = (page, sel) => page.evaluate(s => document.querySelector(s)?.textContent.trim(), sel);
const box = (page, sel) => page.evaluate(s => { const r = document.querySelector(s).getBoundingClientRect(); return {top: r.top, left: r.left, right: r.right, bottom: r.bottom, width: r.width, height: r.height}; }, sel);

export async function topBarChecks({transform} = {}) {
  const server = await startServer(transform), browser = await chromium.launch();
  try {
    const phone = await openPage(browser, server, PHONE);

    // 1. Native push drives name / level / vitals / exp / zeny; a second push replaces them.
    await push(phone, PUSH_A);
    assert.equal(await text(phone, '#topBarName'), 'Aria', 'name follows the push');
    assert.equal(await text(phone, '#topBarLevel'), 'Lv.99 / JLv.50', 'base and job level');
    assert.equal(await text(phone, '#topBarHp'), '85%', 'HP 850/1000');
    assert.equal(await text(phone, '#topBarSp'), '25%', 'SP 30/120');
    assert.equal(await text(phone, '#topBarBaseExp'), '12.3%', 'base EXP 12345/100000 truncated to 0.1');
    assert.equal(await text(phone, '#topBarJobExp'), '50.0%', 'job EXP 500/1000');
    assert.equal(await text(phone, '#topBarZeny'), '1.2M', 'zeny 1234567 abbreviated');
    await push(phone, PUSH_B);
    assert.equal(await text(phone, '#topBarName'), 'Bram', 'name replaced by the next push');
    assert.equal(await text(phone, '#topBarLevel'), 'Lv.12 / JLv.7');
    assert.equal(await text(phone, '#topBarHp'), '0%', 'dead HP shows 0%');
    assert.equal(await text(phone, '#topBarSp'), '100%');
    assert.equal(await text(phone, '#topBarBaseExp'), 'MAX', 'max level shows MAX, not a percent');
    assert.equal(await text(phone, '#topBarJobExp'), '—', 'unknown exp requirement shows a dash');
    assert.equal(await text(phone, '#topBarZeny'), '999');

    // 2. Zeny: tap shows the full number, tap again shortens.
    await push(phone, PUSH_A);
    await phone.click('#topBarZeny');
    assert.equal(await text(phone, '#topBarZeny'), '1,234,567', 'tap shows the full zeny');
    await push(phone, {c: PUSH_A.c, derived: {...PUSH_A.derived, zeny: 2345678}});
    assert.equal(await text(phone, '#topBarZeny'), '2,345,678', 'a push keeps the expanded view');
    await phone.click('#topBarZeny');
    assert.equal(await text(phone, '#topBarZeny'), '2.3M', 'tap again shortens');

    // 3. Status: only the three player labels ever appear; internal strings never reach the bar.
    const status = () => phone.evaluate(() => { const el = document.getElementById('topBarStatus'); return {text: el.textContent.trim(), hidden: el.hidden || getComputedStyle(el).display === 'none'}; });
    for (const label of ['掛機中', '補給中', '待機中']) {
      await phone.evaluate(l => writeAfkStatus(l), label);
      assert.deepEqual(await status(), {text: label, hidden: false}, `status ${label}`);
    }
    await phone.evaluate(() => writeAfkStatus('SUPPLY_TRAVEL'));
    assert.equal((await status()).hidden, true, 'an internal state string is not shown');
    await phone.evaluate(() => writeAfkStatus('掛機中'));
    await phone.evaluate(() => writeAfkStatus(null));
    assert.equal((await status()).hidden, true, 'no status after the push is gone');
    const words = await phone.evaluate(() => document.getElementById('topBar').innerText);
    assert.doesNotMatch(words, /AUTO_FARM|IDLE|SUPPLY|STUCK|PERSISTENT|RESPAWN|DEAD/, 'no internal state code leaks into the bar');

    // 4. No new request: rendering reads only what the push already carried.
    const calls = await phone.evaluate(({a, b}) => {
      let n = 0; const f = window.fetch, x = XMLHttpRequest.prototype.send;
      window.fetch = (...args) => { n++; return f.apply(window, args); }; XMLHttpRequest.prototype.send = function (...args) { n++; return x.apply(this, args); };
      try { for (const p of [a, b, a]) { setCharacterHeader(p.c, p.derived); writeAfkStatus('掛機中'); } } finally { window.fetch = f; XMLHttpRequest.prototype.send = x; }
      return n;
    }, {a: PUSH_A, b: PUSH_B});
    assert.equal(calls, 0, 'rendering the top bar does not fetch');

    // 5. Mail dot follows the existing auction:mail-summary event.
    const dot = async detail => { await phone.evaluate(d => window.dispatchEvent(new CustomEvent('auction:mail-summary', {detail: d})), detail); return phone.evaluate(() => { const el = document.getElementById('topBarMailDot'); return el.hidden ? '' : el.textContent; }); };
    assert.equal(await dot({count: 2, unread: 1}), '●', 'unread mail shows the dot');
    assert.equal(await dot({count: 2, unread: 0}), '', 'read mail hides it');
    assert.equal(await dot({count: 150, unread: 0}), '!', 'a full mailbox shows !');

    // 6. Every bottom tab keeps the bar on screen, in place, on top, and the page starts below it.
    await push(phone, PUSH_A);
    const tabs = await phone.evaluate(() => [...document.querySelectorAll('#game .tabs [data-tab]')].map(b => b.dataset.tab));
    assert.ok(tabs.length >= 5, `bottom tabs found: ${tabs}`);
    for (const tab of tabs) {
      await phone.evaluate(t => document.querySelector(`#game .tabs [data-tab="${t}"]`).click(), tab);
      await phone.waitForFunction(t => document.getElementById(t)?.classList.contains('active'), tab);
      const m = await phone.evaluate(() => {
        const bar = document.getElementById('topBar'), r = bar.getBoundingClientRect(), n = document.getElementById('topBarName').getBoundingClientRect();
        const hit = document.elementFromPoint(n.left + n.width / 2, n.top + n.height / 2);
        const first = [...document.getElementById('game').children].filter(e => e !== bar && getComputedStyle(e).position !== 'fixed' && e.getClientRects().length).map(e => e.getBoundingClientRect().top).sort((a, b) => a - b)[0];
        return {top: r.top, left: r.left, width: r.width, height: r.height, onTop: bar.contains(hit), visible: getComputedStyle(bar).visibility === 'visible' && getComputedStyle(bar).display !== 'none', firstContent: first, vw: innerWidth};
      });
      assert.ok(m.visible && m.onTop, `top bar visible and on top at tab ${tab}`);
      assert.deepEqual([m.top, m.left, m.width, m.height], [0, 0, m.vw, 44 + 59], `top bar is flush top/left/right and 44px + 59px inset tall at tab ${tab}`);
      assert.ok(m.firstContent >= m.height - 0.5, `page content starts below the bar at tab ${tab} (${m.firstContent} < ${m.height})`);
    }

    // 7. Safe-area top 59: the background reaches y=0 while every piece of content sits below the notch.
    const content = await phone.evaluate(() => ['topBarName', 'topBarLevel', 'topBarHp', 'topBarZeny', 'quickAudio', 'topBarMail', 'topBarMore'].map(id => [id, document.getElementById(id).getBoundingClientRect().top]));
    for (const [id, top] of content) assert.ok(top >= 59, `${id} top ${top} is below the 59px safe area`);
    const glass = await phone.evaluate(() => { const cs = getComputedStyle(document.getElementById('topBar')); return {pane: document.getElementById('topBar').classList.contains('glass-pane'), bf: cs.backdropFilter, radius: cs.borderTopLeftRadius, shadowWidth: cs.borderLeftWidth}; });
    assert.ok(glass.pane && glass.bf !== 'none', 'same glass as the bottom bar');
    assert.equal(glass.radius, '0px', 'flush bar has no corner radius');
    const over = await phone.evaluate(() => { const b = document.getElementById('topBar'); return b.scrollWidth - b.clientWidth; });
    assert.ok(over <= 0, `no horizontal overflow at 393px (${over})`);
    for (const id of ['quickAudio', 'topBarMail', 'topBarMore', 'topBarZeny']) {
      const r = await box(phone, '#' + id);
      assert.ok(r.width >= 32 && r.height >= 32, `${id} icon target >= 32px (${r.width}x${r.height})`);
    }
    // Tap target 44px: the button's hit area reaches 44px even though the icon is 32px.
    for (const id of ['quickAudio', 'topBarMail', 'topBarMore']) {
      const ok = await phone.evaluate(i => { const r = document.getElementById(i).getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        return [[-21, 0], [21, 0], [0, -21], [0, 21]].every(([dx, dy]) => document.getElementById(i).contains(document.elementFromPoint(cx + dx, cy + dy))); }, id);
      assert.ok(ok, `${id} is tappable within 44px`);
    }

    // 8. 更多 entry keeps the existing logout and server lamp reachable.
    assert.equal(await phone.evaluate(() => document.getElementById('topBarMenu').hidden), true, 'menu starts closed');
    await phone.click('#topBarMore');
    const menu = await phone.evaluate(() => { const m = document.getElementById('topBarMenu'), r = m.getBoundingClientRect(), l = document.getElementById('logout').getBoundingClientRect();
      return {hidden: m.hidden, inside: m.contains(document.getElementById('logout')) && m.contains(document.getElementById('worldLamp')), onScreen: r.right <= innerWidth && r.left >= 0 && r.top >= document.getElementById('topBar').getBoundingClientRect().height - 1, logoutVisible: l.width > 0 && m.contains(document.elementFromPoint(l.left + l.width / 2, l.top + l.height / 2)), expanded: document.getElementById('topBarMore').getAttribute('aria-expanded'),
        adminAnchor: document.querySelector('#game header.brand > div:last-child') === m}; });
    assert.deepEqual(menu, {hidden: false, inside: true, onScreen: true, logoutVisible: true, expanded: 'true', adminAnchor: true}, '更多 opens the menu holding 登出 and the server lamp');
    await phone.click('#topBarMore');
    assert.equal(await phone.evaluate(() => document.getElementById('topBarMenu').hidden), true, '更多 toggles closed');

    // 9. Side insets (landscape notch): content leaves the inset, background stays flush.
    await (await phone.context().newCDPSession(phone)).send('Emulation.setSafeAreaInsetsOverride', {insets: {top: 0, bottom: 0, left: 20, right: 30}});
    const side = await phone.evaluate(() => ({left: document.getElementById('topBarName').getBoundingClientRect().left, right: document.getElementById('topBarMore').getBoundingClientRect().right, bar: document.getElementById('topBar').getBoundingClientRect().width, vw: innerWidth}));
    assert.ok(side.left >= 20 && side.right <= side.vw - 30 && side.bar === side.vw, `side insets respected: ${JSON.stringify(side)}`);
    assert.deepEqual(phone.errors, [], 'no page errors on the phone');
    await phone.close();

    // 10. Android 412x915 (inset 24) and desktop 1440x900 (no inset, 48px bar).
    const android = await openPage(browser, server, ANDROID); await push(android, PUSH_A);
    const a = await box(android, '#topBar'); assert.deepEqual([a.top, a.left, a.width, a.height], [0, 0, 412, 44 + 24], 'android bar');
    assert.ok((await box(android, '#topBarName')).top >= 24, 'android content below the status bar inset');
    await android.close();
    const desk = await openPage(browser, server, DESKTOP); await push(desk, PUSH_A);
    const d = await box(desk, '#topBar'); assert.deepEqual([d.top, d.left, d.width, d.height], [0, 0, 1440, 48], 'desktop bar is full width, 48px');
    const dm = await desk.evaluate(() => ['topBarName', 'topBarMore'].map(id => document.getElementById(id).getBoundingClientRect()).map(r => [r.left, r.right]));
    assert.ok(dm[0][0] >= 230 && dm[1][1] <= 1210, `desktop content stays in the 980px column: ${JSON.stringify(dm)}`);
    assert.equal(await desk.evaluate(() => getComputedStyle(document.getElementById('topBar')).backdropFilter !== 'none'), true, 'desktop bar is glass too');
    assert.deepEqual(desk.errors, [], 'no page errors on the desktop');
    await desk.close();
  } finally { await browser.close(); server.close(); }
}
