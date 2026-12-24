// G8L-211 P1-A: top bar behaviour in a real browser. Static dashboard files only: no backend, database, Native or player account.
// The top bar is fed through the production setCharacterHeader / writeAfkStatus (what the Native push drives), never through the module API.
// Expected numbers are hand-computed from DESIGN 6.3/6.4 and the Native fields, not produced by the code under test.
import assert from 'node:assert/strict';
import {createDashboardFixture, startDashboardServer} from './dashboard-browser-fixture.mjs';

export const PHONE = {width: 393, height: 852, mobile: true, insets: {top: 59, bottom: 34, left: 0, right: 0}};
export const ANDROID = {width: 412, height: 915, mobile: true, insets: {top: 24, bottom: 0, left: 0, right: 0}};
export const DESKTOP = {width: 1440, height: 900, mobile: false, insets: null};

export const startServer = startDashboardServer;

export async function openPage(browser, server, {width, height, mobile, insets}) {
  const page = await browser.newPage({viewport: {width, height}, isMobile: mobile, hasTouch: mobile, reducedMotion: 'reduce'}); // boxes are read at rest, not while a sheet or a bar is still moving (glass-motion.css)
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
export const PUSH_BIG = {c: {name: 'Aria', classId: 0}, derived: {...PUSH_A.derived, baseLevel: 175, jobLevel: 120, baseExp: 99900, jobExp: 999, wallet: 1234}};

// WCAG 2.x contrast, computed here from the resolved CSS colors (the standard formula, not read from the code under test).
const lum = ([r, g, b]) => { const f = v => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
const contrast = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
const rgba = css => css.match(/[\d.]+/g).map(Number); // 'rgb(1, 2, 3)' / 'rgba(1, 2, 3, 0.5)'

// The user's NIKKE reference, measured on 393x852 with safe-area top 59 (user 10/29 20:3x). The top bar must land within TOL of it.
export const NIKKE = {avatarLeft: 11, avatarTop: 60, avatarSize: 40, groupBottom: 117, zenyTop: 66, zenyBottom: 90, rightEdgeGap: 0, tol: 4};
const PIECES = ['topBarAvatar', 'topBarName', 'topBarStatus', 'topBarVitals', 'topBarExp', 'topBarTokens', 'topBarTw', 'topBarZeny', 'quickAudio', 'topBarMail', 'topBarMore'];

// Rects of every visible piece of the bar.
export const measure = page => page.evaluate(pieces => {
  const r = el => { const b = el.getBoundingClientRect(); return {top: b.top, left: b.left, right: b.right, bottom: b.bottom, width: b.width, height: b.height}; };
  const out = {vw: innerWidth, bar: r(document.getElementById('topBar')), actions: r(document.querySelector('#topBar .top-bar-actions'))};
  for (const id of pieces) { const el = document.getElementById(id); if (el && el.getClientRects().length) out[id] = r(el); }
  out.groupBottom = Math.max(...pieces.map(id => out[id]?.bottom ?? 0));
  return out;
}, PIECES);

export async function topBarChecks({transform} = {}) {
  const fixture = await createDashboardFixture(transform), {server, browser} = fixture;
  try {
    const phone = await openPage(browser, server, PHONE);

    // 1. Native push drives name / Lv+EXP / vitals / zeny; a second push replaces them. The level word replaces the EXP / JOB label.
    await push(phone, PUSH_A);
    assert.equal(await text(phone, '#topBarName'), 'Aria', 'name follows the push');
    assert.equal(await text(phone, '#topBarBaseLabel'), 'Lv 99', 'EXP row label is the base level');
    assert.equal(await phone.evaluate(() => document.getElementById('topBarLevel')), null, 'no separate Lv / JLv spot any more');
    assert.equal(await text(phone, '#topBarHp'), '85%', 'HP 850/1000');
    assert.equal(await text(phone, '#topBarSp'), '25%', 'SP 30/120');
    assert.equal(await text(phone, '#topBarBaseExp'), '12.3%', 'base EXP 12345/100000 truncated to 0.1');
    assert.equal(await text(phone, '#topBarZeny'), '1.2M', 'zeny 1234567 abbreviated');
    const words = () => phone.evaluate(() => document.getElementById('topBar').innerText);
    const chip = id => phone.evaluate(i => document.getElementById(i)?.innerText.replace(/\s+/g, ' ').trim(), id);
    assert.equal(await chip('topBarVitals'), 'HP 85% SP 25%', 'capsule 1 holds HP and SP');
    // 12/24: job level is not shown to players, so the capsule holds the base level and its percentage and has nothing to fold.
    assert.equal(await chip('topBarExp'), 'Lv 99 12.3%', 'the level capsule holds Lv + EXP only');
    assert.match(await phone.evaluate(() => document.getElementById('topBarExp').getAttribute('aria-label')), /Lv 99 12\.3%$/, 'the accessible name says the same');
    assert.equal(await phone.evaluate(() => { const bar = document.getElementById('topBarBaseBar'); return Math.round(bar.getBoundingClientRect().width / bar.parentElement.getBoundingClientRect().width * 1000) / 10; }), 12.3, 'the bar is as full as the EXP ratio (12345/100000)');
    assert.doesNotMatch(await words(), /EXP|Job|50/i, 'no job level (50), no job word, no EXP word anywhere in the bar');
    await push(phone, PUSH_B);
    assert.equal(await text(phone, '#topBarName'), 'Bram', 'name replaced by the next push');
    assert.equal(await text(phone, '#topBarBaseLabel'), 'Lv 12', 'label follows a level change');
    assert.equal(await text(phone, '#topBarHp'), '0%', 'dead HP shows 0%');
    assert.equal(await text(phone, '#topBarSp'), '100%');
    assert.equal(await text(phone, '#topBarBaseExp'), 'MAX', 'max level shows MAX, not a percent');
    assert.equal(await text(phone, '#topBarZeny'), '999');
    await push(phone, PUSH_BIG);
    assert.equal(await text(phone, '#topBarBaseLabel'), 'Lv 175', 'three-digit base level');

    // 2. Zeny: tap shows the full number, tap again shortens.
    await push(phone, PUSH_A);
    await phone.click('#topBarZeny');
    assert.equal(await text(phone, '#topBarZeny'), '1,234,567', 'tap shows the full zeny');
    await push(phone, {c: PUSH_A.c, derived: {...PUSH_A.derived, zeny: 2345678}});
    assert.equal(await text(phone, '#topBarZeny'), '2,345,678', 'a push keeps the expanded view');
    await phone.click('#topBarZeny');
    assert.equal(await text(phone, '#topBarZeny'), '2.3M', 'tap again shortens');

    // 2b. (user 12/25) 轉蛋代幣 and TW代幣 stay on screen: a dash until the push has said a number, a real 0 is "0", and a read that carries no number never takes one away.
    const tokens = () => phone.evaluate(() => ['topBarTokens', 'topBarTw'].map(id => { const el = document.getElementById(id); return el.getClientRects().length ? el.innerText.replace(/\s+/g, ' ').trim() : null; }));
    const purse = (more, name = PUSH_A.c.name) => push(phone, {c: {...PUSH_A.c, name}, derived: {...PUSH_A.derived, ...more}});
    await purse({}, '別的角色');
    assert.deepEqual(await tokens(), ['—', '—'], 'nothing pushed yet: both capsules hold their place, no made-up number');
    await purse({wallet: 0}, '別的角色');
    assert.deepEqual(await tokens(), ['0', '0'], 'a real 0 is shown; a push without TW代幣 means 0');
    await purse({wallet: 12, walletTw: 3}, '別的角色');
    assert.deepEqual(await tokens(), ['12', '3'], 'each capsule shows its own number');
    await purse({}, '別的角色');
    assert.deepEqual(await tokens(), ['12', '3'], 'a read without the numbers (entering again) does not blank them');
    await purse({wallet: '12'}, '別的角色');
    assert.deepEqual(await tokens(), ['12', '3'], 'a non-number changes nothing');
    await push(phone, PUSH_A);
    assert.deepEqual(await tokens(), ['—', '—'], 'another character never shows the last one\'s tokens');
    await purse({wallet: 12345, walletTw: 67890});
    const open = async id => { await phone.click('#' + id); return phone.evaluate(() => ['topBarTokens', 'topBarTw'].map(id => { const el = document.getElementById(id); return [el.getAttribute('aria-expanded'), el.getAttribute('aria-label'), el.innerText.replace(/\s+/g, ' ').trim()]; })); };
    assert.deepEqual(await open('topBarTokens'), [['true', '轉蛋代幣 12,345', '轉蛋代幣 12,345'], ['false', 'TW代幣 67,890', '']], 'a tap shows the name and the full number; the other one folds to its picture');
    assert.deepEqual(await open('topBarTw'), [['false', '轉蛋代幣 12,345', ''], ['true', 'TW代幣 67,890', 'TW代幣 67,890']], 'one open at a time');
    assert.deepEqual((await open('topBarTw')).map(row => row[2]), ['12.3K', '67.8K'], 'tap again shortens');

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
        const first = [...document.getElementById('game').children].filter(e => e !== bar && (getComputedStyle(e).position !== 'fixed' || e.matches('.panel.active')) && e.getClientRects().length).map(e => e.getBoundingClientRect().top).sort((a, b) => a - b)[0];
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
    assert.ok(at59.topBarZeny.right <= at59.topBarVitals.left && at59.topBarVitals.right <= at59.actions.left, `zeny / vitals / buttons do not overlap (${at59.topBarZeny.right} ${at59.topBarVitals.left} ${at59.topBarVitals.right} ${at59.actions.left})`);
    assert.ok(at59.topBarExp.top >= at59.topBarVitals.bottom && at59.topBarExp.left === at59.topBarZeny.left, 'the exp capsule is the second row under the zeny capsule (the first capsule of the line; zeny now precedes vitals, r3)');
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
    // side rail's material). r3 (user 10/31): the text capsules carry the shared dark fill (--glass-chip-fill) and light inks, because dark inks on light glass fell below 4.5:1 over dark art.
    await push(phone, {c: PUSH_A.c, derived: {...PUSH_A.derived, wallet: 12}});
    const look = await phone.evaluate(() => ['topBarVitals', 'topBarExp', 'topBarZeny', 'topBarTokens', 'topBarTw'].map(id => { const e = document.getElementById(id), cs = getComputedStyle(e);
      return {h: e.getBoundingClientRect().height, radius: cs.borderTopLeftRadius, glass: cs.backdropFilter, fill: cs.backgroundColor, size: cs.fontSize, weight: cs.fontWeight, ink: cs.color}; }));
    for (const [i, id] of ['topBarVitals', 'topBarExp', 'topBarZeny', 'topBarTokens', 'topBarTw'].entries()) assert.deepEqual(id === 'topBarExp' ? {...look[i], fill: look[2].fill, ink: look[2].ink} : look[i], look[2], `${id} capsule looks like the zeny capsule (the level capsule only differs in the dark fill and the light ink, r3d)`);
    assert.equal(look[2].h, 24, 'capsules are 24px tall like the NIKKE resource bar');
    // r5: all four capsules carry .glass-pane and compute to exactly what a bare .glass-pane element (the side rail's material) computes to.
    const pane = await phone.evaluate(() => { const probe = document.createElement('div'); probe.className = 'glass-pane'; document.getElementById('game').append(probe); const cs = getComputedStyle(probe);
      const out = {fill: cs.backgroundColor, glass: cs.backdropFilter, border: cs.borderTopColor}; probe.remove(); return out; });
    const classes = await phone.evaluate(() => ['topBarVitals', 'topBarExp', 'topBarZeny', 'topBarTokens', 'topBarTw'].map(id => document.getElementById(id).classList.contains('glass-pane')));
    assert.deepEqual(classes, [true, true, true, true, true], 'HP/SP, EXP, Zeny and token capsules all use .glass-pane');
    for (const [i, id] of ['topBarVitals', 'topBarExp', 'topBarZeny', 'topBarTokens', 'topBarTw'].entries()) {
      const [r, g, b, a] = rgba(look[i].fill); // r3: every text capsule (level capsule since r3d) is the same dark translucent fill, white ink, and the very same blur
      assert.ok(r < 60 && g < 60 && b < 70 && a >= 0.55 && a <= 0.85, `${id} fill is the dark glass fill (${look[i].fill})`);
      assert.deepEqual(rgba(look[i].ink).slice(0, 3), [255, 255, 255], `${id} ink is the shared white`);
      assert.equal(look[i].glass, pane.glass, `${id} backdrop-filter is the shared glass`);
    }
    assert.ok(rgba(pane.fill)[3] <= 0.6 && rgba(pane.fill).slice(0, 3).every(v => v >= 200), 'a bare .glass-pane stays the light translucent one (only the top bar text capsules take the dark fill)');
    const colored = await phone.evaluate(o => Object.fromEntries(Object.entries(o).map(([k, s]) => [k, getComputedStyle(document.querySelector(s)).color])),
      {hp: '#topBarHp', sp: '#topBarSp', lv: '#topBarBaseLabel'});
    const fillOnWhite = (([r, g, b, a]) => [r, g, b].map(c => c * a + 255 * (1 - a)))(rgba(look[1].fill)); // the dark capsule over the lightest stage (white): its lightest possible look, the floor every ink must clear
    const hue = {hp: ([r, g, b]) => r > 200 && r > g + 60 && r > b + 60, sp: ([r, g, b]) => b > 200 && b > r + 60 && b > g + 30, lv: ([r, g, b]) => g > 200 && g > r + 40 && g > b + 30};
    const names = {hp: 'red', sp: 'blue', lv: 'light green'}, contrasts = {};
    for (const [k, css] of Object.entries(colored)) {
      const rgb = rgba(css).slice(0, 3);
      assert.ok(hue[k](rgb), `${k} text is ${names[k]}: ${css}`);
      contrasts[k] = +contrast(rgb, fillOnWhite).toFixed(2);
      assert.ok(contrasts[k] >= 4.5, `${k} contrast ${contrasts[k]} >= 4.5 on its glass over the lightest stage`);
    }
    const vars = await phone.evaluate(() => ['--top-bar-hp', '--top-bar-sp', '--top-bar-exp-lv'].map(v => getComputedStyle(document.getElementById('topBar')).getPropertyValue(v).trim()));
    assert.ok(vars.every(v => /^#[0-9a-f]{6}$/i.test(v)), `the three colors live in CSS variables: ${vars}`);
    const plain = +contrast(rgba(look[2].ink).slice(0, 3), fillOnWhite).toFixed(2);
    assert.ok(plain >= 4.5, `zeny / token text contrast ${plain}`);
    console.log('CONTRAST', JSON.stringify({...contrasts, plainInk: plain, worstCaseFill: fillOnWhite.map(Math.round)}));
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
    assert.ok(big.topBarZeny.right <= big.topBarVitals.left && big.topBarVitals.right <= big.actions.left && big.topBarExp.right <= big.topBarTokens.left && big.topBarTokens.right <= big.topBarTw.left && big.topBarTw.right <= big.actions.left && big.actions.right <= big.vw, `three-digit levels and a token chip fit without overlap (${JSON.stringify([big.topBarZeny.right, big.topBarVitals.left, big.topBarVitals.right, big.topBarTokens.left, big.topBarTokens.right, big.actions.left])})`);
    assert.ok(big.topBarExp.right <= big.actions.left, 'the exp capsule with Lv 175 stays left of the buttons');
    for (const id of ['topBarVitals', 'topBarExp', 'topBarZeny', 'topBarTokens', 'topBarTw']) assert.equal(await phone.evaluate(i => { const b = document.getElementById(i); return b.scrollWidth - b.clientWidth; }, id), 0, `${id} does not overflow itself`);
    // No two pieces overlap in the most crowded state: long name + three-digit levels + token chip + the longest status.
    await push(phone, {c: PUSH_LONG.c, derived: PUSH_BIG.derived});
    const crowd = await measure(phone), shown = PIECES.filter(id => crowd[id]);
    assert.ok(PIECES.every(id => shown.includes(id)), `every piece is on screen in the crowded state: ${shown.join(',')}`);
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
        const keys = await box(pwa, '#game > .tabs'); // the budget ends 8px (and the bar's own edge) above the bottom keys: a wrong top edge moves it while the Home inset is still clear
        const gap = keys.top - r.top - maxHeight;
        assert.ok(gap >= 7.5 && gap <= 11, `${sheet}: its full scroll budget ends just above the bottom keys (${r.top} + ${maxHeight} vs ${keys.top}, inset ${inset})`);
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
  } catch (error) { fixture.report(error); throw error; }
  finally { await fixture.close(); }
}

// G8L-211 (user 11/03, iPhone 390): the gacha token capsule slid under the sound button. Rule: no top bar piece overlaps another and every
// capsule number is on screen, at every width, whatever the numbers are. Widths x number sets is one table; the boxes are measured in the page.
const TINY_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
export const TOKEN_WIDTHS = [320, 360, 375, 390, 393, 430, 844, 1440];
const TOKEN_DERIVED = {baseLevel: 99, jobLevel: 50, jobId: 0, hp: 1000, maxHp: 1000, sp: 120, maxSp: 120, zeny: 436312, baseExp: 12345, baseExpMax: 100000, jobExp: 500, jobExpMax: 1000};
export const TOKEN_CASES = [ // [name, derived overrides]
  ['the reported case: 436.3K zeny, 128 tokens', {wallet: 128}],
  ['five-digit tokens, 100% vitals, three-digit levels', {wallet: 99999, walletTw: 99999, baseLevel: 175, jobLevel: 120, zeny: 999900000, baseExp: 99900}],
  ['empty purse', {wallet: 0, zeny: 12, baseLevel: 1, jobLevel: 1}],
];
const overlaps = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;

export async function topBarTokenChecks({transform} = {}) {
  const fixture = await createDashboardFixture(transform), {server, browser} = fixture;
  // The dashboard fixture has no gacha backend: answer the two currency pictures with a tiny PNG. The route has to exist before the page loads (the stylesheet asks for the picture while the page loads), so every new context gets it first.
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async options => { const context = await newContext(options); await context.route('**/api/gacha/assets/gods/item-icons/*-currency.png', route => route.fulfill({status: 200, contentType: 'image/png', body: Buffer.from(TINY_PNG, 'base64')})); return context; };
  try {
    for (const width of TOKEN_WIDTHS) {
      const mobile = width < 900;
      const page = await openPage(browser, server, {width, height: mobile ? 805 : 900, mobile, insets: mobile ? {top: 0, bottom: 34, left: 0, right: 0} : null});
      for (const [name, derived] of TOKEN_CASES) {
        const where = `${width}px, ${name}`;
        await push(page, {c: {name: 'Aaaaaaaaaabbbbbbbbbbcccc', classId: 0}, derived: {...TOKEN_DERIVED, ...derived}});
        await page.evaluate(() => window.writeAfkStatus('待機中'));
        const m = await measure(page), shown = PIECES.filter(id => m[id]);
        assert.ok(m.topBarTokens && m.topBarTw, `${where}: both token capsules are shown`);
        const tops = [...new Set(['topBarZeny', 'topBarVitals', 'topBarExp', 'topBarTokens', 'topBarTw'].map(id => Math.round(m[id].top)))];
        assert.equal(tops.length, 2, `${where}: two rows of capsules, never a third (${tops})`);
        assert.ok(m.topBarZeny.top === m.topBarVitals.top && m.topBarExp.top === m.topBarTokens.top && m.topBarExp.right <= m.topBarTokens.left && m.topBarTokens.right <= m.topBarTw.left, `${where}: the tokens stand right of the level, 轉蛋代幣 first`);
        for (const id of ['topBarTokens', 'topBarTw', 'topBarZeny']) { // tapped open, nothing slides under a button or into a third row
          await page.click('#' + id);
          const o = await measure(page), on = PIECES.filter(x => o[x]);
          for (const [i, x] of on.entries()) for (const y of on.slice(i + 1)) assert.ok(!overlaps(o[x], o[y]), `${where}: with ${id} open ${x} overlaps ${y}`);
          assert.equal(await page.evaluate(i => { const e = document.getElementById(i); return e.scrollWidth - e.clientWidth; }, id), 0, `${where}: ${id} open shows all of its text`);
          await page.click('#' + id);
        }
        // The token capsule against the three buttons (the reported bug), then every pair of pieces.
        for (const id of ['quickAudio', 'topBarMail', 'topBarMore']) assert.ok(!overlaps(m.topBarTokens, m[id]) && !overlaps(m.topBarTw, m[id]), `${where}: token capsule overlaps ${id}: ${JSON.stringify([m.topBarTokens.left, m.topBarTokens.top, m.topBarTokens.right, m.topBarTokens.bottom])} vs ${JSON.stringify([m[id].left, m[id].top, m[id].right, m[id].bottom])}`);
        for (const [i, x] of shown.entries()) for (const y of shown.slice(i + 1)) assert.ok(!overlaps(m[x], m[y]), `${where}: ${x} overlaps ${y}`);
        assert.ok(m.topBarZeny.left < m.topBarVitals.left || m.topBarZeny.top < m.topBarVitals.top, `${where}: zeny capsule comes before (left of) the HP/SP capsule`);
        // R4: the coin in front of the number is the gacha currency picture (not a CSS dot), served from the gacha asset path, small, and inside the capsule.
        for (const [id, count, picture] of [['topBarTokens', 'topBarTokenCount', 'gacha-currency'], ['topBarTw', 'topBarTwCount', 'tw-currency']]) {
        const coin = await page.evaluate(async id => {
          const chip = document.getElementById(id), cs = getComputedStyle(chip, '::before'), url = /url\(["']?([^"')]+)["']?\)/.exec(cs.backgroundImage)?.[1] ?? '';
          const loaded = url ? await new Promise(resolve => { const img = new Image(); img.onload = () => resolve(img.naturalWidth > 0); img.onerror = () => resolve(false); img.src = url; }) : false;
          return {url, loaded, width: parseFloat(cs.width), height: parseFloat(cs.height), size: cs.backgroundSize, chipHeight: chip.getBoundingClientRect().height};
        }, id);
        assert.ok(new URL(coin.url || 'http://x/', 'http://x/').pathname === `/api/gacha/assets/gods/item-icons/${picture}.png`, `${where}: the token coin is the gacha currency picture (${JSON.stringify(coin)})`);
        assert.ok(coin.loaded, `${where}: the token coin picture loads`);
        assert.ok(coin.width >= 12 && coin.width <= 18 && coin.height >= 12 && coin.height <= 18 && coin.height < coin.chipHeight && coin.size === 'contain', `${where}: the token coin is small and fits the capsule (${JSON.stringify(coin)})`);
        // The number is on screen and not cut off inside its capsule.
        const num = await page.evaluate(([id, count]) => { const c = document.getElementById(count), r = c.getBoundingClientRect(), chip = document.getElementById(id); return {left: r.left, right: r.right, top: r.top, bottom: r.bottom, text: c.textContent.trim(), clipped: chip.scrollWidth - chip.clientWidth, chipRight: chip.getBoundingClientRect().right}; }, [id, count]);
        assert.ok(num.text.length > 0 && num.left >= 0 && num.right <= m.vw && num.top >= 0, `${where}: token number is inside the screen (${JSON.stringify(num)})`);
        assert.ok(num.right <= num.chipRight + 0.5 && num.clipped <= 0, `${where}: token number is fully inside its capsule`);
        }
        // The capsules end above where the page content starts, so a taller wrap never covers the first card.
        const lowest = Math.max(...['topBarVitals', 'topBarZeny', 'topBarTokens', 'topBarTw', 'topBarExp'].map(id => m[id].bottom));
        const contentTop = await page.evaluate(() => { const g = document.getElementById('game'); return g.getBoundingClientRect().top + parseFloat(getComputedStyle(g).paddingTop); });
        assert.ok(lowest <= contentTop, `${where}: capsules (bottom ${lowest}) stay above the page content (top ${contentTop})`);
      }
      assert.deepEqual(page.errors, [], `${width}px: no page errors`);
      await page.close();
    }
  } catch (error) { fixture.report(error); throw error; }
  finally { await fixture.close(); }
}
