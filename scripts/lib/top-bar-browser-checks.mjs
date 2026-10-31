// G8L-211 P1-A: top bar behaviour in a real browser. Static dashboard files only: no backend, database, Native or player account.
// The top bar is fed through the production setCharacterHeader / writeAfkStatus (what the Native push drives), never through the module API.
// Expected numbers are hand-computed from DESIGN 6.3/6.4 and the Native fields, not produced by the code under test.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {createRequire} from 'node:module';
import {auctionAssetHtml} from '../../ops/ro-stack/auction-media.mjs';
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
    // Match the production HTML sender: the registry receives its asset-root configuration from the shared helper.
    const content = types[ext] ? fs.readFileSync(f, 'utf8') : fs.readFileSync(f);
    res.end(types[ext] ? transform(name, name === 'index.html' ? auctionAssetHtml(content).toString() : content) : content);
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
  await page.waitForFunction(() => document.querySelector('#game #gameNavigation') && typeof setCharacterHeader === 'function'); // not waiting for #topBar: a build without it must fail an assertion, not time out
  page.errors = errors;
  return page;
}

// What a Native push hands to setCharacterHeader (c = character row, derived = live fields).
export const PUSH_A = {c: {name: 'Aria', classId: 0}, derived: {baseLevel: 99, jobLevel: 50, jobId: 0, hp: 850, maxHp: 1000, sp: 30, maxSp: 120, zeny: 1234567, baseExp: 12345, baseExpMax: 100000, jobExp: 500, jobExpMax: 1000}};
export const PUSH_B = {c: {name: 'Bram', classId: 0}, derived: {baseLevel: 12, jobLevel: 7, jobId: 0, hp: 0, maxHp: 400, sp: 400, maxSp: 400, zeny: 999, baseExp: 1, baseExpMax: 3, jobExp: 0, jobExpMax: 0, baseLevelMaxed: true}};
const push = (page, p) => page.evaluate(({c, derived}) => window.setCharacterHeader(c, derived), p);
const text = (page, sel) => page.evaluate(s => document.querySelector(s)?.textContent.trim(), sel);
const box = (page, sel) => page.evaluate(s => { const r = document.querySelector(s).getBoundingClientRect(); return {top: r.top, left: r.left, right: r.right, bottom: r.bottom, width: r.width, height: r.height}; }, sel);

export const PUSH_LONG = {c: {name: 'Aaaaaaaaaabbbbbbbbbbcccc', classId: 0}, derived: PUSH_A.derived}; // 24 characters
export const PUSH_BIG = {c: {name: 'Aria', classId: 0}, derived: {...PUSH_A.derived, baseLevel: 175, jobLevel: 120, baseExp: 99900, jobExp: 999, gachaTokens: 1234}};

// WCAG 2.x contrast, computed here from the resolved CSS colors (the standard formula, not read from the code under test).
const lum = ([r, g, b]) => { const f = v => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
const contrast = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
const rgba = css => css.match(/[\d.]+/g).map(Number); // 'rgb(1, 2, 3)' / 'rgba(1, 2, 3, 0.5)'

// The user's NIKKE reference, measured on 393x852 with safe-area top 59 (user 10/29 20:3x). The top bar must land within TOL of it.
export const NIKKE = {avatarLeft: 11, avatarTop: 60, avatarSize: 40, groupBottom: 117, zenyTop: 66, zenyBottom: 90, rightEdgeGap: 0, tol: 4};
const PIECES = ['topBarAvatar', 'topBarName', 'topBarStatus', 'topBarVitals', 'topBarExp', 'topBarTokens', 'topBarZeny', 'quickAudio', 'topBarMail', 'topBarMore'];

// Rects of every visible piece of the bar.
export const measure = page => page.evaluate(pieces => {
  const r = el => { const b = el.getBoundingClientRect(); return {top: b.top, left: b.left, right: b.right, bottom: b.bottom, width: b.width, height: b.height}; };
  const out = {vw: innerWidth, bar: r(document.getElementById('topBar')), actions: r(document.querySelector('#topBar .top-bar-actions'))};
  for (const id of pieces) { const el = document.getElementById(id); if (el && el.getClientRects().length) out[id] = r(el); }
  out.groupBottom = Math.max(...pieces.map(id => out[id]?.bottom ?? 0));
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
    assert.equal(await text(phone, '#topBarJobLabel'), 'Job 50', 'JOB row label is the job level (r3d: the word Job)');
    assert.equal(await phone.evaluate(() => document.getElementById('topBarLevel')), null, 'no separate Lv / JLv spot any more');
    assert.equal(await text(phone, '#topBarHp'), '85%', 'HP 850/1000');
    assert.equal(await text(phone, '#topBarSp'), '25%', 'SP 30/120');
    assert.equal(await text(phone, '#topBarBaseExp'), '12.3%', 'base EXP 12345/100000 truncated to 0.1');
    assert.equal(await text(phone, '#topBarJobExp'), '50.0%', 'job EXP 500/1000');
    assert.equal(await text(phone, '#topBarZeny'), '1.2M', 'zeny 1234567 abbreviated');
    const words = () => phone.evaluate(() => document.getElementById('topBar').innerText);
    const chip = id => phone.evaluate(i => document.getElementById(i)?.innerText.replace(/\s+/g, ' ').trim(), id);
    assert.equal(await chip('topBarVitals'), 'HP 85% SP 25%', 'capsule 1 holds HP and SP');
    // r3d (user 10/30, mock4): the level capsule is folded by default: Lv and Job only, the percentages stay out of sight (but in the DOM and the accessible name);
    // a tap unfolds them, a tap anywhere else folds it again.
    assert.equal(await phone.evaluate(() => document.getElementById('topBarExp').tagName), 'BUTTON', 'the level capsule is a button');
    assert.equal(await phone.evaluate(() => document.getElementById('topBarExp').getAttribute('aria-expanded')), 'false', 'folded by default');
    assert.equal(await chip('topBarExp'), 'Lv 99 Job 50', 'folded: capsule 2 shows Lv and Job only, no percentage');
    assert.match(await phone.evaluate(() => document.getElementById('topBarExp').getAttribute('aria-label')), /Lv 99 12\.3%.*Job 50 50\.0%/, 'the percentages are in the accessible name while folded');
    await phone.locator('#topBarExp').click();
    assert.equal(await phone.evaluate(() => document.getElementById('topBarExp').getAttribute('aria-expanded')), 'true', 'a tap unfolds the capsule');
    assert.equal(await chip('topBarExp'), 'Lv 99 12.3% Job 50 50.0%', 'unfolded: capsule 2 holds Lv + EXP and Job + JEXP');
    const bars = await phone.evaluate(() => ['topBarBaseBar', 'topBarJobBar'].map(id => { const bar = document.getElementById(id); return Math.round(bar.getBoundingClientRect().width / bar.parentElement.getBoundingClientRect().width * 1000) / 10; }));
    assert.deepEqual(bars, [12.3, 50], 'each bar is as full as its EXP ratio (12345/100000, 500/1000)');
    await phone.locator('#topBarName').click({force: true});
    assert.equal(await phone.evaluate(() => document.getElementById('topBarExp').getAttribute('aria-expanded')), 'false', 'a tap anywhere else folds it again');
    await phone.locator('#topBarExp').click(); await phone.mouse.click(200, 400);
    assert.equal(await phone.evaluate(() => document.getElementById('topBarExp').getAttribute('aria-expanded')), 'false', 'a tap on the page folds it too');
    assert.equal(await chip('topBarExp'), 'Lv 99 Job 50', 'folded again: percentages gone');
    assert.doesNotMatch(await words(), /EXP|JOB/, 'the old EXP / JOB label words are gone');
    await push(phone, PUSH_B);
    assert.equal(await text(phone, '#topBarName'), 'Bram', 'name replaced by the next push');
    assert.equal(await text(phone, '#topBarBaseLabel'), 'Lv 12', 'label follows a level change');
    assert.equal(await text(phone, '#topBarJobLabel'), 'Job 7', 'label follows a job level change');
    assert.equal(await text(phone, '#topBarHp'), '0%', 'dead HP shows 0%');
    assert.equal(await text(phone, '#topBarSp'), '100%');
    assert.equal(await text(phone, '#topBarBaseExp'), 'MAX', 'max level shows MAX, not a percent');
    assert.equal(await text(phone, '#topBarJobExp'), '—', 'unknown exp requirement shows a dash');
    assert.equal(await text(phone, '#topBarZeny'), '999');
    await push(phone, PUSH_BIG);
    assert.equal(await text(phone, '#topBarBaseLabel'), 'Lv 175', 'three-digit base level');
    assert.equal(await text(phone, '#topBarJobLabel'), 'Job 120', 'three-digit job level');

    // 2. Zeny: tap shows the full number, tap again shortens.
    await push(phone, PUSH_A);
    await phone.click('#topBarZeny');
    assert.equal(await text(phone, '#topBarZeny'), '1,234,567', 'tap shows the full zeny');
    await push(phone, {c: PUSH_A.c, derived: {...PUSH_A.derived, zeny: 2345678}});
    assert.equal(await text(phone, '#topBarZeny'), '2,345,678', 'a push keeps the expanded view');
    await phone.click('#topBarZeny');
    assert.equal(await text(phone, '#topBarZeny'), '2.3M', 'tap again shortens');

    // 2b. Gacha tokens (reserved chip): hidden while the push has no number, shown with the number once it has one (a real 0 is a number).
    const tokens = () => phone.evaluate(() => { const el = document.getElementById('topBarTokens'); return {shown: !el.hidden && el.getClientRects().length > 0, text: el.innerText.replace(/\s+/g, ' ').trim()}; });
    assert.equal((await tokens()).shown, false, 'no gachaTokens in the push: no chip');
    await push(phone, {c: PUSH_A.c, derived: {...PUSH_A.derived, gachaTokens: 0}});
    assert.deepEqual(await tokens(), {shown: true, text: '0'}, 'a real 0 from the push is shown (only a missing value hides the chip)');
    await push(phone, {c: PUSH_A.c, derived: {...PUSH_A.derived, gachaTokens: 12}});
    assert.deepEqual(await tokens(), {shown: true, text: '12'}, 'gachaTokens 12 shows the chip');
    await push(phone, {c: PUSH_A.c, derived: {...PUSH_A.derived, gachaTokens: '12'}});
    assert.equal((await tokens()).shown, false, 'a non-number is not shown');
    await push(phone, PUSH_A);
    assert.equal((await tokens()).shown, false, 'the next push without a number hides it again');

    // 3. Status: only the three player labels ever appear; internal strings never reach the bar.
    const status = () => phone.evaluate(() => { const el = document.getElementById('topBarStatus'); return {text: el.textContent.trim(), hidden: el.hidden || getComputedStyle(el).display === 'none'}; });
    for (const label of ['掛機中', '補給中', '待機中']) {
      await phone.evaluate(l => window.writeAfkStatus(l), label);
      assert.deepEqual(await status(), {text: label, hidden: false}, `status ${label}`);
    }
    await phone.evaluate(() => window.writeAfkStatus('SUPPLY_TRAVEL'));
    assert.equal((await status()).hidden, true, 'an internal state string is not shown');
    await phone.evaluate(() => window.writeAfkStatus('掛機中'));
    await phone.evaluate(() => window.writeAfkStatus(null));
    assert.equal((await status()).hidden, true, 'no status after the push is gone');
    assert.doesNotMatch(await words(), /AUTO_FARM|IDLE|SUPPLY|STUCK|PERSISTENT|RESPAWN|DEAD/, 'no internal state code leaks into the bar');

    // 4. No new request: rendering reads only what the push already carried.
    const calls = await phone.evaluate(({a, b}) => {
      let n = 0; const f = window.fetch;
      // Preserve the original method for restoration; forward through an arrow with the actual XHR receiver,
      // never an unbound method or a method bound to XMLHttpRequest.prototype instead of the instance.
      const descriptor = Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, 'send');
      const send = (xhr, args) => Reflect.apply(descriptor.value, xhr, args);
      window.fetch = (...args) => { n++; return f.apply(window, args); }; XMLHttpRequest.prototype.send = function (...args) { n++; return send(this, args); };
      try { for (const p of [a, b, a]) { window.setCharacterHeader(p.c, p.derived); window.writeAfkStatus('掛機中'); } } finally { window.fetch = f; Object.defineProperty(XMLHttpRequest.prototype, 'send', descriptor); }
      return n;
    }, {a: PUSH_A, b: PUSH_B});
    assert.equal(calls, 0, 'rendering the top bar does not fetch');

    // 5. Mail dot follows the existing auction:mail-summary event.
    const dot = async detail => { await phone.evaluate(d => window.dispatchEvent(new CustomEvent('auction:mail-summary', {detail: d})), detail); return phone.evaluate(() => { const el = document.getElementById('topBarMailDot'); return el.hidden ? '' : el.textContent; }); };
    assert.equal(await dot({count: 2, unread: 1}), '●', 'unread mail shows the dot');
    assert.equal(await dot({count: 2, unread: 0}), '', 'read mail hides it');
    assert.equal(await dot({count: 150, unread: 0}), '!', 'a full mailbox shows !');

    // 6. Every bottom tab keeps the pieces on screen, in place, on top, and the page starts below them.
    await push(phone, PUSH_A); await phone.evaluate(() => window.writeAfkStatus('掛機中'));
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
    assert.ok(at59.topBarVitals.top >= 59 && at59.topBarExp.top >= 59, 'chips are below the notch');
    const plate = await phone.evaluate(() => { const cs = getComputedStyle(document.getElementById('topBar')); return {bg: cs.backgroundColor, bgImage: cs.backgroundImage, bf: cs.backdropFilter, shadow: cs.boxShadow, border: cs.borderTopWidth, pe: cs.pointerEvents}; });
    assert.deepEqual(plate, {bg: 'rgba(0, 0, 0, 0)', bgImage: 'none', bf: 'none', shadow: 'none', border: '0px', pe: 'none'}, 'no full-width plate behind the pieces; the gaps between them pass taps');
    const glass = await phone.evaluate(() => ['#topBarAvatar', '#topBarName', '#topBarVitals', '#topBarExp', '#topBarZeny'].map(s => { const el = document.querySelector(s); return el.classList.contains('glass-pane') && getComputedStyle(el).backdropFilter !== 'none'; }));
    assert.deepEqual(glass, [true, true, true, true, true], 'each floating piece carries the shared glass look');
    assert.ok(at59.topBarVitals.right <= at59.topBarZeny.left && at59.topBarZeny.right <= at59.actions.left, `vitals / zeny / buttons do not overlap (${at59.topBarVitals.right} ${at59.topBarZeny.left} ${at59.topBarZeny.right} ${at59.actions.left})`);
    assert.ok(at59.topBarExp.top >= at59.topBarVitals.bottom && at59.topBarExp.left === at59.topBarVitals.left, 'the exp capsule is the second row under the vitals capsule');
    // Icon buttons: 32px glyph inside a hit area of at least 40x44; the hit area must answer clicks at its corners.
    for (const id of ['quickAudio', 'topBarMail', 'topBarMore']) {
      const r = at59[id];
      assert.ok(r.width >= 40 && r.height >= 44, `${id} hit area >= 40x44 (${r.width}x${r.height})`);
      const ok = await phone.evaluate(i => { const e = document.getElementById(i), r = e.getBoundingClientRect();
        return [[3, 3], [r.width - 3, 3], [3, r.height - 3], [r.width - 3, r.height - 3]].every(([dx, dy]) => e.contains(document.elementFromPoint(r.left + dx, r.top + dy))); }, id);
      assert.ok(ok, `${id} answers taps across its whole hit area`);
    }
    assert.ok(at59.topBarZeny.height >= 24, 'zeny chip is at least 24px tall');

    // 7b. The HP/SP and EXP capsules are the Zeny capsule's twins (user r4): same height, radius, glass, font. r5: the glass is the shared .glass-pane (the
    // side rail's material), never a dark fill; the colored numbers are darker hues that read on that light glass.
    await push(phone, {c: PUSH_A.c, derived: {...PUSH_A.derived, gachaTokens: 12}});
    const look = await phone.evaluate(() => ['topBarVitals', 'topBarExp', 'topBarZeny', 'topBarTokens'].map(id => { const e = document.getElementById(id), cs = getComputedStyle(e);
      return {h: e.getBoundingClientRect().height, radius: cs.borderTopLeftRadius, glass: cs.backdropFilter, fill: cs.backgroundColor, size: cs.fontSize, weight: cs.fontWeight, ink: cs.color}; }));
    for (const [i, id] of ['topBarVitals', 'topBarExp', 'topBarZeny', 'topBarTokens'].entries()) assert.deepEqual(id === 'topBarExp' ? {...look[i], fill: look[2].fill, ink: look[2].ink} : look[i], look[2], `${id} capsule looks like the zeny capsule (the level capsule only differs in the dark fill and the light ink, r3d)`);
    assert.equal(look[2].h, 24, 'capsules are 24px tall like the NIKKE resource bar');
    // r5: all four capsules carry .glass-pane and compute to exactly what a bare .glass-pane element (the side rail's material) computes to.
    const pane = await phone.evaluate(() => { const probe = document.createElement('div'); probe.className = 'glass-pane'; document.getElementById('game').append(probe); const cs = getComputedStyle(probe);
      const out = {fill: cs.backgroundColor, glass: cs.backdropFilter, border: cs.borderTopColor}; probe.remove(); return out; });
    const classes = await phone.evaluate(() => ['topBarVitals', 'topBarExp', 'topBarZeny', 'topBarTokens'].map(id => document.getElementById(id).classList.contains('glass-pane')));
    assert.deepEqual(classes, [true, true, true, true], 'HP/SP, EXP, Zeny and token capsules all use .glass-pane');
    for (const [i, id] of ['topBarVitals', 'topBarExp', 'topBarZeny', 'topBarTokens'].entries()) {
      if (id === 'topBarExp') { // r3d: the same glass with a darker --glass-pane-fill: a dark translucent fill, white ink, and the very same blur
        const [r, g, b, a] = rgba(look[i].fill);
        assert.ok(r < 60 && g < 60 && b < 70 && a >= 0.55 && a <= 0.85, `the level capsule fill is the dark glass fill (${look[i].fill})`);
        assert.deepEqual(rgba(look[i].ink).slice(0, 3), [255, 255, 255], 'the level capsule ink is white');
        assert.equal(look[i].glass, pane.glass, 'the level capsule blur is the shared glass');
        continue;
      }
      assert.equal(look[i].fill, pane.fill, `${id} background is the shared glass (${look[i].fill}), not a dark fill`);
      assert.equal(look[i].glass, pane.glass, `${id} backdrop-filter is the shared glass`);
    }
    assert.ok(rgba(pane.fill)[3] <= 0.6 && rgba(pane.fill).slice(0, 3).every(v => v >= 200), 'the shared glass is the light translucent one (no r4 dark fill such as rgb(12 20 36 / 85%))');
    const onWhite = [255, 255, 255]; // glass over the lightest stage is white: the ceiling a dark ink must clear; darker stages are measured in REPORT
    const colored = await phone.evaluate(o => Object.fromEntries(Object.entries(o).map(([k, s]) => [k, getComputedStyle(document.querySelector(s)).color])),
      {hp: '#topBarHp', sp: '#topBarSp', lv: '#topBarBaseLabel', jlv: '#topBarJobLabel'});
    const fillOnWhite = (([r, g, b, a]) => [r, g, b].map(c => c * a + 255 * (1 - a)))(rgba(look[1].fill)); // the dark capsule over the lightest stage: its lightest possible look
    const hue = {hp: ([r, g, b]) => r > 120 && r > g + 70 && r > b + 70, sp: ([r, g, b]) => b > 110 && b > r + 80 && b > g + 40, lv: ([r, g, b]) => g > 200 && g > r + 40 && g > b + 30, jlv: ([r, g, b]) => r > 230 && g > 190 && b < 170 && r > b + 80};
    const names = {hp: 'red', sp: 'blue', lv: 'light green', jlv: 'light gold'}, contrasts = {};
    for (const [k, css] of Object.entries(colored)) {
      const rgb = rgba(css).slice(0, 3);
      assert.ok(hue[k](rgb), `${k} text is ${names[k]}: ${css}`);
      contrasts[k] = +contrast(rgb, k === 'lv' || k === 'jlv' ? fillOnWhite : onWhite).toFixed(2); // lv / jlv: light ink on the dark capsule
      assert.ok(contrasts[k] >= 4.5, `${k} contrast ${contrasts[k]} >= 4.5 on its glass over the lightest stage`);
    }
    const vars = await phone.evaluate(() => ['--top-bar-hp', '--top-bar-sp', '--top-bar-exp-lv', '--top-bar-exp-job'].map(v => getComputedStyle(document.getElementById('topBar')).getPropertyValue(v).trim()));
    assert.ok(vars.every(v => /^#[0-9a-f]{6}$/i.test(v)), `the four colors live in CSS variables: ${vars}`);
    const plain = +contrast(rgba(look[2].ink).slice(0, 3), onWhite).toFixed(2);
    assert.ok(plain >= 4.5, `zeny / token text contrast ${plain}`);
    console.log('CONTRAST', JSON.stringify({...contrasts, plainInk: plain, worstCaseFill: onWhite.map(Math.round)}));
    await push(phone, PUSH_A);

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
    assert.ok(longM.topBarName.width <= 43 + 0.5, `long name pill stays inside the avatar column, at most 43px (${longM.topBarName.width})`);
    assert.equal(await phone.evaluate(() => document.getElementById('topBarName').title), 'Aaaaaaaaaabbbbbbbbbbcccc', 'the full name stays reachable as the tooltip');
    for (const id of ['topBarAvatar', 'topBarZeny', 'quickAudio']) assert.deepEqual([longM[id].left, longM[id].top], [before[id].left, before[id].top], `${id} does not move for a long name`);
    assert.equal(longM.groupBottom, before.groupBottom, 'group height unchanged by a long name');
    await push(phone, PUSH_BIG); await phone.evaluate(() => window.writeAfkStatus('補給中'));
    const big = await measure(phone);
    assert.ok(big.topBarVitals.right <= big.topBarZeny.left && big.topBarZeny.right <= big.topBarTokens.left && big.topBarTokens.right <= big.actions.left && big.actions.right <= big.vw, `three-digit levels and a token chip fit without overlap (${JSON.stringify([big.topBarVitals.right, big.topBarZeny.left, big.topBarZeny.right, big.topBarTokens.left, big.topBarTokens.right, big.actions.left])})`);
    assert.ok(big.topBarExp.right <= big.actions.left, 'the exp capsule with Lv 175 / JLv 120 stays left of the buttons');
    for (const id of ['topBarVitals', 'topBarExp', 'topBarZeny', 'topBarTokens']) assert.equal(await phone.evaluate(i => { const b = document.getElementById(i); return b.scrollWidth - b.clientWidth; }, id), 0, `${id} does not overflow itself`);
    // No two pieces overlap in the most crowded state: long name + three-digit levels + token chip + the longest status.
    await push(phone, {c: PUSH_LONG.c, derived: PUSH_BIG.derived});
    const crowd = await measure(phone), shown = PIECES.filter(id => crowd[id]);
    assert.ok(['topBarAvatar', 'topBarName', 'topBarStatus', 'topBarVitals', 'topBarExp', 'topBarTokens', 'topBarZeny', 'quickAudio', 'topBarMail', 'topBarMore'].every(id => shown.includes(id)), `every piece is on screen in the crowded state: ${shown.join(',')}`);
    for (const [i, x] of shown.entries()) for (const y of shown.slice(i + 1)) {
      const a = crowd[x], b = crowd[y], apart = a.right <= b.left + 0.5 || b.right <= a.left + 0.5 || a.bottom <= b.top + 0.5 || b.bottom <= a.top + 0.5;
      assert.ok(apart, `${x} and ${y} overlap: ${JSON.stringify([a.left, a.top, a.right, a.bottom])} vs ${JSON.stringify([b.left, b.top, b.right, b.bottom])}`);
    }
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

    // r3e / r3d-7: installed iOS web app starts BELOW its opaque status bar. The content viewport is 393x805,
    // with top inset 0; the approved 5px margin is not an extra 59px pretend safe area. Notched browsers still respect their inset.
    const pwa = await openPage(browser, server, {...PHONE, height: 805, insets: {top: 0, bottom: 34, left: 0, right: 0}});
    await push(pwa, PUSH_A);
    for (const [inset, expected] of [[0, 5], [59, 59], [24, 24]]) {
      await (await pwa.context().newCDPSession(pwa)).send('Emulation.setSafeAreaInsetsOverride', {insets: {top: inset, bottom: 34, left: 0, right: 0}});
      const m = await measure(pwa);
      assert.equal(m.topBarAvatar.top, expected, `avatar top is max(5px, safe area ${inset})`);
      assert.equal(m.actions.top, expected, `right actions share the avatar top at inset ${inset}`);
      const rails = await pwa.evaluate(() => ['.lobby-controls', '.side-rail'].map(selector => {
        const e = document.querySelector(selector); return {selector, top: e.getBoundingClientRect().top};
      }));
      for (const rail of rails) assert.equal(rail.top, m.bar.bottom + 8, `${rail.selector} follows the actual top group at inset ${inset}, without a second safe-area margin`);
      // F2-a: a fixed lobby stage cannot reveal a missing flow offset. Enter a real scrolling page and measure its
      // content edge instead: at inset 0 the old env-only padding put it at 62px, underneath the 63px top group.
      await pwa.locator('#game .tabs [data-tab="equipment"]').click();
      await pwa.waitForFunction(() => document.getElementById('equipment').classList.contains('active'));
      // mobile-nav.js aligns the opened page in the next frame (smooth scroll, then follows size changes for 4s until the player scrolls).
      // Let that frame run, end the follow the way a player does (a wheel), then pin to the top and assert it directly: waiting for
      // scrollY === 0 raced the late alignment and, under a mutant, timed out instead of failing an assertion.
      await pwa.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
      await pwa.mouse.wheel(0, -1);
      await pwa.evaluate(() => scrollTo({top: 0, behavior: 'instant'}));
      assert.equal(await pwa.evaluate(() => scrollY), 0, `page pinned to the top before measuring its content edge at inset ${inset}`);
      const content = await box(pwa, '#equipment');
      assert.ok(content.top >= m.bar.bottom, `PWA page content clears the actual top group at inset ${inset}: ${content.top} >= ${m.bar.bottom}`);
      console.log('PWA-CONTENT', JSON.stringify({inset, contentTop: content.top, topGroupBottom: m.bar.bottom}));
      await pwa.locator('#game .tabs [data-tab="lobby"]').click();
    }
    // The sheets start below that same group and must keep clear of the Home inset, even on short screens.
    await pwa.setViewportSize({width: 393, height: 316});
    for (const inset of [0, 24, 59]) {
      await (await pwa.context().newCDPSession(pwa)).send('Emulation.setSafeAreaInsetsOverride', {insets: {top: inset, bottom: 34, left: 0, right: 0}});
      for (const [trigger, sheet] of [['#topBarMore', '#topBarMenu'], ['#topBarAvatar', '#topBarCharacter']]) {
        await pwa.locator(trigger).click();
        const r = await box(pwa, sheet), bar = await box(pwa, '#topBar');
        assert.ok(r.top >= bar.bottom + 4, `${sheet}: starts below actual top group at inset ${inset}`);
        assert.ok(r.bottom <= 316 - 34, `${sheet}: clears Home inset on a short PWA viewport (${r.bottom} <= 282, inset ${inset})`);
        const maxHeight = await pwa.locator(sheet).evaluate(e => parseFloat(getComputedStyle(e).maxHeight));
        assert.ok(r.top + maxHeight <= 316 - 34, `${sheet}: its full scroll budget clears Home inset (${r.top} + ${maxHeight} <= 282, inset ${inset})`);
        await pwa.locator(trigger).click();
      }
    }
    await pwa.close();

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
    assert.equal(await desk.evaluate(() => ['topBarVitals', 'topBarExp'].every(i => getComputedStyle(document.getElementById(i)).backdropFilter !== 'none')), true, 'desktop pieces are glass');
    assert.deepEqual(desk.errors, [], 'no page errors on the desktop');
    await desk.close();
  } finally { await browser.close(); server.close(); }
}
