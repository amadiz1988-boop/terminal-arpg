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
  await page.waitForFunction(() => document.querySelector('#game .tabs .nav-more-button') && typeof setCharacterHeader === 'function'); // not waiting for #topBar: a build without it must fail an assertion, not time out
  page.errors = errors;
  return page;
}

// What a Native push hands to setCharacterHeader (c = character row, derived = live fields).
export const PUSH_A = {c: {name: 'Aria', classId: 0}, derived: {baseLevel: 99, jobLevel: 50, jobId: 0, hp: 850, maxHp: 1000, sp: 30, maxSp: 120, zeny: 1234567, baseExp: 12345, baseExpMax: 100000, jobExp: 500, jobExpMax: 1000}};
export const PUSH_B = {c: {name: 'Bram', classId: 0}, derived: {baseLevel: 12, jobLevel: 7, jobId: 0, hp: 0, maxHp: 400, sp: 400, maxSp: 400, zeny: 999, baseExp: 1, baseExpMax: 3, jobExp: 0, jobExpMax: 0, baseLevelMaxed: true}};
const push = (page, p) => page.evaluate(({c, derived}) => setCharacterHeader(c, derived), p);
const text = (page, sel) => page.evaluate(s => document.querySelector(s)?.textContent.trim(), sel);
const box = (page, sel) => page.evaluate(s => { const r = document.querySelector(s).getBoundingClientRect(); return {top: r.top, left: r.left, right: r.right, bottom: r.bottom, width: r.width, height: r.height}; }, sel);

export const PUSH_LONG = {c: {name: 'Aaaaaaaaaabbbbbbbbbbcccc', classId: 0}, derived: PUSH_A.derived}; // 24 characters
export const PUSH_BIG = {c: {name: 'Aria', classId: 0}, derived: {...PUSH_A.derived, baseLevel: 175, jobLevel: 120, baseExp: 99900, jobExp: 999}};

// The user's NIKKE reference, measured on 393x852 with safe-area top 59 (user 10/29 20:3x). The top bar must land within TOL of it.
export const NIKKE = {avatarLeft: 11, avatarTop: 60, avatarSize: 40, groupBottom: 117, zenyTop: 66, zenyBottom: 90, rightEdgeGap: 0, tol: 4};
const PIECES = ['topBarAvatar', 'topBarName', 'topBarStatus', 'topBarZeny', 'quickAudio', 'topBarMail', 'topBarMore'];

// Rects of every visible piece of the bar (the stats block has no id, so it is looked up by class).
export const measure = page => page.evaluate(pieces => {
  const r = el => { const b = el.getBoundingClientRect(); return {top: b.top, left: b.left, right: b.right, bottom: b.bottom, width: b.width, height: b.height}; };
  const out = {vw: innerWidth, bar: r(document.getElementById('topBar')), stats: r(document.querySelector('#topBar .top-bar-stats')), actions: r(document.querySelector('#topBar .top-bar-actions'))};
  for (const id of pieces) { const el = document.getElementById(id); if (el && el.getClientRects().length) out[id] = r(el); }
  out.groupBottom = Math.max(...pieces.map(id => out[id]?.bottom ?? 0), out.stats.bottom);
  return out;
}, PIECES);

export async function topBarChecks({transform} = {}) {
  const server = await startServer(transform), browser = await chromium.launch();
  try {
    const phone = await openPage(browser, server, PHONE);

    // 1. Native push drives name / Lv+EXP / JLv+JEXP / vitals / zeny; a second push replaces them. The level word replaces the EXP / JOB label.
    await push(phone, PUSH_A);
    assert.equal(await text(phone, '#topBarName'), 'Aria', 'name follows the push');
    assert.equal(await text(phone, '#topBarBaseLabel'), 'Lv 99', 'EXP row label is the base level');
    assert.equal(await text(phone, '#topBarJobLabel'), 'JLv 50', 'JOB row label is the job level');
    assert.equal(await phone.evaluate(() => document.getElementById('topBarLevel')), null, 'no separate Lv / JLv spot any more');
    assert.equal(await text(phone, '#topBarHp'), '85%', 'HP 850/1000');
    assert.equal(await text(phone, '#topBarSp'), '25%', 'SP 30/120');
    assert.equal(await text(phone, '#topBarBaseExp'), '12.3%', 'base EXP 12345/100000 truncated to 0.1');
    assert.equal(await text(phone, '#topBarJobExp'), '50.0%', 'job EXP 500/1000');
    assert.equal(await text(phone, '#topBarZeny'), '1.2M', 'zeny 1234567 abbreviated');
    const words = () => phone.evaluate(() => document.getElementById('topBar').innerText);
    assert.doesNotMatch(await words(), /EXP|JOB/, 'the old EXP / JOB label words are gone');
    await push(phone, PUSH_B);
    assert.equal(await text(phone, '#topBarName'), 'Bram', 'name replaced by the next push');
    assert.equal(await text(phone, '#topBarBaseLabel'), 'Lv 12', 'label follows a level change');
    assert.equal(await text(phone, '#topBarJobLabel'), 'JLv 7', 'label follows a job level change');
    assert.equal(await text(phone, '#topBarHp'), '0%', 'dead HP shows 0%');
    assert.equal(await text(phone, '#topBarSp'), '100%');
    assert.equal(await text(phone, '#topBarBaseExp'), 'MAX', 'max level shows MAX, not a percent');
    assert.equal(await text(phone, '#topBarJobExp'), '—', 'unknown exp requirement shows a dash');
    assert.equal(await text(phone, '#topBarZeny'), '999');
    await push(phone, PUSH_BIG);
    assert.equal(await text(phone, '#topBarBaseLabel'), 'Lv 175', 'three-digit base level');
    assert.equal(await text(phone, '#topBarJobLabel'), 'JLv 120', 'three-digit job level');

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
    assert.doesNotMatch(await words(), /AUTO_FARM|IDLE|SUPPLY|STUCK|PERSISTENT|RESPAWN|DEAD/, 'no internal state code leaks into the bar');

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

    // 6. Every bottom tab keeps the pieces on screen, in place, on top, and the page starts below them.
    await push(phone, PUSH_A); await phone.evaluate(() => writeAfkStatus('掛機中'));
    const tabs = await phone.evaluate(() => [...document.querySelectorAll('#game .tabs [data-tab]')].map(b => b.dataset.tab));
    assert.ok(tabs.length >= 5, `bottom tabs found: ${tabs}`);
    for (const tab of tabs) {
      await phone.evaluate(t => document.querySelector(`#game .tabs [data-tab="${t}"]`).click(), tab);
      await phone.waitForFunction(t => document.getElementById(t)?.classList.contains('active'), tab);
      const m = await phone.evaluate(() => {
        scrollTo(0, 0);
        const bar = document.getElementById('topBar'), cs = getComputedStyle(bar), r = bar.getBoundingClientRect();
        const onTop = ['topBarAvatar', 'topBarName', 'topBarZeny', 'quickAudio', 'topBarMore'].every(id => { const b = document.getElementById(id).getBoundingClientRect(); return document.getElementById(id).contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)); });
        const first = [...document.getElementById('game').children].filter(e => e !== bar && getComputedStyle(e).position !== 'fixed' && e.getClientRects().length).map(e => e.getBoundingClientRect().top).sort((a, b) => a - b)[0];
        return {top: r.top, left: r.left, width: r.width, onTop, visible: cs.visibility === 'visible' && cs.display !== 'none', position: cs.position, firstContent: first, vw: innerWidth};
      });
      const g = (await measure(phone)).groupBottom;
      assert.ok(m.visible && m.onTop, `top bar pieces visible and on top at tab ${tab}`);
      assert.deepEqual([m.position, m.top, m.left, m.width], ['fixed', 0, 0, m.vw], `top bar is anchored to the top/left/right edges at tab ${tab}`);
      assert.ok(m.firstContent >= g - 0.5, `page content starts below the pieces at tab ${tab} (${m.firstContent} < ${g})`);
    }

    // 7. Safe-area top 59: every piece sits below the notch. The bar itself has no plate: no background, blur, shadow, border.
    const at59 = await measure(phone);
    for (const id of PIECES) if (at59[id]) assert.ok(at59[id].top >= 59, `${id} top ${at59[id].top} is below the 59px safe area`);
    assert.ok(at59.stats.top >= 59, 'stats block is below the notch');
    const plate = await phone.evaluate(() => { const cs = getComputedStyle(document.getElementById('topBar')); return {bg: cs.backgroundColor, bgImage: cs.backgroundImage, bf: cs.backdropFilter, shadow: cs.boxShadow, border: cs.borderTopWidth, pe: cs.pointerEvents}; });
    assert.deepEqual(plate, {bg: 'rgba(0, 0, 0, 0)', bgImage: 'none', bf: 'none', shadow: 'none', border: '0px', pe: 'none'}, 'no full-width plate behind the pieces; the gaps between them pass taps');
    const glass = await phone.evaluate(() => ['#topBarAvatar', '#topBarName', '#topBar .top-bar-stats', '#topBarZeny'].map(s => { const el = document.querySelector(s); return el.classList.contains('glass-pane') && getComputedStyle(el).backdropFilter !== 'none'; }));
    assert.deepEqual(glass, [true, true, true, true], 'each floating piece carries the shared glass look');
    assert.ok(at59.stats.right <= at59.topBarZeny.left && at59.topBarZeny.right <= at59.actions.left, `stats / zeny / buttons do not overlap (${at59.stats.right} ${at59.topBarZeny.left} ${at59.topBarZeny.right} ${at59.actions.left})`);
    // Icon buttons: 32px glyph inside a hit area of at least 40x44; the hit area must answer clicks at its corners.
    for (const id of ['quickAudio', 'topBarMail', 'topBarMore']) {
      const r = at59[id];
      assert.ok(r.width >= 40 && r.height >= 44, `${id} hit area >= 40x44 (${r.width}x${r.height})`);
      const ok = await phone.evaluate(i => { const e = document.getElementById(i), r = e.getBoundingClientRect();
        return [[3, 3], [r.width - 3, 3], [3, r.height - 3], [r.width - 3, r.height - 3]].every(([dx, dy]) => e.contains(document.elementFromPoint(r.left + dx, r.top + dy))); }, id);
      assert.ok(ok, `${id} answers taps across its whole hit area`);
    }
    assert.ok(at59.topBarZeny.height >= 24, 'zeny chip is at least 24px tall');

    // 8. Edge spacing equals the user's NIKKE reference (393x852, safe-area top 59), within 4px.
    const near = (actual, want, what) => assert.ok(Math.abs(actual - want) <= NIKKE.tol, `${what}: ${actual} vs NIKKE ${want} (tolerance ${NIKKE.tol})`);
    near(at59.topBarAvatar.left, NIKKE.avatarLeft, 'avatar left edge x');
    near(at59.topBarAvatar.top, NIKKE.avatarTop, 'avatar top edge y');
    near(at59.topBarAvatar.width, NIKKE.avatarSize, 'avatar diameter');
    near(at59.groupBottom, NIKKE.groupBottom, 'bottom edge of the whole top group');
    near(at59.topBarZeny.top, NIKKE.zenyTop, 'zeny chip top');
    near(at59.topBarZeny.bottom, NIKKE.zenyBottom, 'zeny chip bottom');
    near(at59.vw - at59.actions.right, NIKKE.rightEdgeGap, 'right button group distance to the screen right edge');
    console.log('NIKKE-COMPARE', JSON.stringify({avatarLeft: at59.topBarAvatar.left, avatarTop: at59.topBarAvatar.top, groupBottom: at59.groupBottom, zenyTop: at59.topBarZeny.top, zenyBottom: at59.topBarZeny.bottom, rightGap: at59.vw - at59.actions.right}));
    // The name sits directly under the avatar (same column, touching), as in the reference.
    assert.ok(at59.topBarName.left >= at59.topBarAvatar.left - 1 && at59.topBarName.top >= at59.topBarAvatar.bottom - 1 && at59.topBarName.top - at59.topBarAvatar.bottom <= 4, 'name sits right under the avatar');

    // 9. Long name (24 chars) is cut with an ellipsis and never widens or moves the pieces; three-digit levels still fit.
    const before = await measure(phone);
    await push(phone, PUSH_LONG);
    const longName = await phone.evaluate(() => { const b = document.getElementById('topBarName'); return {cut: b.scrollWidth > b.clientWidth, overflow: getComputedStyle(b).textOverflow, wrap: getComputedStyle(b).whiteSpace}; });
    assert.deepEqual(longName, {cut: true, overflow: 'ellipsis', wrap: 'nowrap'}, '24-character name is shortened with an ellipsis, one line');
    const longM = await measure(phone);
    assert.equal(longM.topBarName.height, before.topBarName.height, 'long name does not grow the pill');
    assert.ok(longM.topBarName.width <= 76 + 0.5, `long name pill stays at most 76px wide (${longM.topBarName.width})`);
    for (const id of ['topBarAvatar', 'topBarZeny', 'quickAudio']) assert.deepEqual([longM[id].left, longM[id].top], [before[id].left, before[id].top], `${id} does not move for a long name`);
    assert.equal(longM.groupBottom, before.groupBottom, 'group height unchanged by a long name');
    await push(phone, PUSH_BIG); await phone.evaluate(() => writeAfkStatus('補給中'));
    const big = await measure(phone);
    assert.ok(big.stats.right <= big.topBarZeny.left && big.topBarZeny.right <= big.actions.left && big.actions.right <= big.vw, `three-digit levels fit without overlap (${JSON.stringify([big.stats.right, big.topBarZeny.left, big.topBarZeny.right, big.actions.left])})`);
    assert.equal(await phone.evaluate(() => { const b = document.getElementById('topBarStats') ?? document.querySelector('#topBar .top-bar-stats'); return b.scrollWidth - b.clientWidth; }), 0, 'stats block does not overflow itself');
    await push(phone, PUSH_A);

    // 10. 更多 entry keeps the existing logout and server lamp reachable.
    assert.equal(await phone.evaluate(() => document.getElementById('topBarMenu').hidden), true, 'menu starts closed');
    await phone.click('#topBarMore');
    const menu = await phone.evaluate(() => { const m = document.getElementById('topBarMenu'), r = m.getBoundingClientRect(), l = document.getElementById('logout').getBoundingClientRect();
      return {hidden: m.hidden, inside: m.contains(document.getElementById('logout')) && m.contains(document.getElementById('worldLamp')), onScreen: r.right <= innerWidth && r.left >= 0 && r.top >= document.getElementById('topBar').getBoundingClientRect().height - 1, logoutVisible: l.width > 0 && m.contains(document.elementFromPoint(l.left + l.width / 2, l.top + l.height / 2)), expanded: document.getElementById('topBarMore').getAttribute('aria-expanded'),
        adminAnchor: document.querySelector('#game header.brand > div:last-child') === m}; });
    assert.deepEqual(menu, {hidden: false, inside: true, onScreen: true, logoutVisible: true, expanded: 'true', adminAnchor: true}, '更多 opens the menu holding 登出 and the server lamp');
    await phone.click('#topBarMore');
    assert.equal(await phone.evaluate(() => document.getElementById('topBarMenu').hidden), true, '更多 toggles closed');

    // 11. Side insets (landscape notch): pieces leave the inset.
    await (await phone.context().newCDPSession(phone)).send('Emulation.setSafeAreaInsetsOverride', {insets: {top: 0, bottom: 0, left: 20, right: 30}});
    const side = await measure(phone);
    assert.ok(side.topBarAvatar.left >= 20 && side.actions.right <= side.vw - 30 + 0.5, // 0.5px: device-pixel rounding of the injected inset
     `side insets respected: ${JSON.stringify([side.topBarAvatar.left, side.actions.right, side.vw])}`);
    assert.deepEqual(phone.errors, [], 'no page errors on the phone');
    await phone.close();

    // 12. Android 412x915 (inset 24) and desktop 1440x900 (no inset, pieces in the 980px column).
    const android = await openPage(browser, server, ANDROID); await push(android, PUSH_A);
    const a = await measure(android);
    assert.ok(a.topBarAvatar.top >= 24 && Math.abs(a.topBarAvatar.top - 25) <= 4 && Math.abs(a.groupBottom - 82) <= 4, `android pieces start right below the 24px inset: ${a.topBarAvatar.top} / ${a.groupBottom}`);
    assert.equal(412 - a.actions.right, 0, 'android buttons flush right');
    await android.close();
    const desk = await openPage(browser, server, DESKTOP); await push(desk, PUSH_A);
    const d = await measure(desk);
    assert.deepEqual([d.bar.top, d.bar.left, d.bar.width], [0, 0, 1440], 'desktop bar spans the top edge');
    assert.ok(d.topBarAvatar.left >= 230 && d.actions.right <= 1210, `desktop pieces stay in the 980px column: ${d.topBarAvatar.left} ${d.actions.right}`);
    assert.equal(await desk.evaluate(() => getComputedStyle(document.getElementById('topBar')).backdropFilter), 'none', 'desktop has no plate either');
    assert.equal(await desk.evaluate(() => getComputedStyle(document.querySelector('#topBar .top-bar-stats')).backdropFilter !== 'none'), true, 'desktop pieces are glass');
    assert.deepEqual(desk.errors, [], 'no page errors on the desktop');
    await desk.close();
  } finally { await browser.close(); server.close(); }
}
