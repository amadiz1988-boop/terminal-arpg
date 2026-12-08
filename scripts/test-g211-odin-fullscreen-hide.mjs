// G8L-211 the Odin eye's full screen 隱藏介面 (12/06 user spec, work order g211-fs-hide-ui 1-4 + R1b 5-6), on an iPhone in real WebKit (Playwright's
// iPhone 13, as test-g211-odin-fullscreen-ios.mjs) with the real odin-fullscreen.mjs, odin-explore.mjs, game-glass.css and odin-eye.css.
// Expected values come from the user's words: the eye button (open = shown) hides the top bar and the minimap, fading out (an opacity transition), the
// game alone; while hidden no drag, pinch or long press brings anything back; a tap (down to up within 300 ms, map-zoom.js TAP_MS, and not past 10 px,
// odin-explore.mjs LOOK_SLOP / Legacy Mobile.js:349) shows the eye button alone; pressing it within 3 s brings everything back, else it fades away at 3 s;
// portrait and landscape alike; every entry into full screen starts shown, leaving full screen shows it all again. R1b: in explore, hidden, the stick
// still walks (a drag, so no eye) and the portal's enter card still shows. Legacy has no such button (roBrowserLegacy: no full-screen bar at all).
// Touch: a tap is Playwright's real touchscreen tap (WebKit's touch -> pointer events); drags and pinches are touch PointerEvents on the picture, as
// test-g211-odin-camera-drag.mjs:539 (Playwright's WebKit has no touch move).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import test, { after, before } from 'node:test';
import { devices, webkit } from 'playwright';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard');
const read = path => readFileSync(join(DASH, path), 'utf8').replaceAll('\r\n', '\n');
const FS = 'odin-fullscreen.mjs', CSS = 'odin-eye.css';
const TYPES = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css' };
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, viewport-fit=cover">
<link rel="stylesheet" href="/game-glass.css"><link rel="stylesheet" href="/top-bar.css"><link rel="stylesheet" href="/${CSS}"></head>
<body style="margin:0;background:#1d2a1a"><main id="game"><section class="window combat-window" id="win" style="height:400px;box-sizing:border-box">
<div class="titlebar log-titlebar">LOG</div><div class="console" id="log" style="height:300px"><canvas id="c" width="320" height="240" style="width:100%;height:100%"></canvas></div>
<div class="odin-minimap"><canvas width="128" height="128"></canvas></div></section></main></body></html>`;
let browser;
before(async () => { browser = await webkit.launch(); });
after(async () => { await browser?.close(); });

async function run(overrides, script, { explore = false } = {}) {
  const ctx = await browser.newContext({ ...devices['iPhone 13'], viewport: { width: 390, height: 664 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('http://localhost/**', route => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname.slice(1)) || 'index.html';
    if (path === 'index.html') return route.fulfill({ contentType: 'text/html', body: PAGE });
    try { return route.fulfill({ contentType: TYPES[extname(path)] ?? 'application/octet-stream', headers: { 'cache-control': 'no-store' }, body: overrides[path] ?? readFileSync(join(DASH, path)) }); }
    catch { return route.fulfill({ status: 404, body: '' }); }
  });
  await page.clock.install({ time: 0 });
  await page.clock.pauseAt(1000);
  await page.goto('http://localhost/');
  await page.evaluate(async explore => {
    const w = document.getElementById('win');
    const { createOdinFullscreen } = await import('/odin-fullscreen.mjs');
    window.fs = createOdinFullscreen({ win: w, canvas: () => document.getElementById('c') });
    if (explore) {
      const { createOdinExplore } = await import('/odin-explore.mjs');
      window.posts = [];
      window.x = createOdinExplore({ win: w, charId: () => 1, viewerToken: () => 't', post: (cid, body) => { window.posts.push(body); return Promise.resolve({}); } });
    }
    w.classList.add('odin-eye-full'); w.dataset.odinEye = 'open';
    if (explore) window.x.update({ allowed: true, near: [{ id: 7, dst: 'prontera', d: 2 }] });
  }, explore);
  try {
    const out = await script(page);
    assert.deepEqual(errors, [], 'no page errors');
    return out;
  } finally { await ctx.close(); }
}

// What the player sees and can touch, once every fade has ended: the bar's buttons and the minimap that are shown (opacity above 0 up the tree)
// and are the thing under the finger at their centre. faded: the shown-or-hidden controls that change by an opacity transition (a fade, not a cut).
// through: the hidden ones let a finger at their centre reach the game picture (#log). struck: the eye icon is struck through (open eye = shown).
const look = page => page.evaluate(() => {
  for (const a of document.getAnimations()) a.finish();
  const seen = n => {
    const r = n.getBoundingClientRect();
    if (!r.width || n.closest('[hidden]')) return false;
    for (let e = n; e; e = e.parentElement) if (Number(getComputedStyle(e).opacity) === 0 || getComputedStyle(e).visibility === 'hidden') return false;
    return n.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  };
  const fades = n => { const s = getComputedStyle(n); return s.transitionProperty.split(', ').some((p, i) => (p === 'opacity' || p === 'all') && parseFloat(s.transitionDuration.split(', ')[i] ?? s.transitionDuration) > 0); };
  const bar = [...document.querySelectorAll('.odin-fs-bar > button')].filter(b => !b.hidden), map = document.querySelector('.odin-minimap');
  const zone = document.querySelector('.odin-explore-zone'), enter = document.querySelector('.odin-explore-enter');
  const log = document.getElementById('log'), center = n => { const r = n.getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); };
  const shut = document.querySelector('.odin-fs-eye .odin-fs-shut');
  return { mode: window.fs.mode(), bar: bar.filter(seen).map(b => b.getAttribute('aria-label')), minimap: seen(map),
    faded: [...bar, map].every(fades), through: [...bar, map].filter(n => !seen(n)).every(n => log.contains(center(n))),
    struck: !!shut && getComputedStyle(shut).display !== 'none', stick: zone ? seen(zone) : null, enter: enter ? seen(enter) : null };
});
async function tap(page, selector) { // a player's tap on a shown button: it must be the thing under the finger
  const at = await page.evaluate(s => { const n = document.querySelector(s), r = n?.getBoundingClientRect(); if (!r?.width) return null; const x = r.left + r.width / 2, y = r.top + r.height / 2;
    return document.elementFromPoint(x, y)?.closest('button') === n ? [x, y] : null; }, selector);
  assert.ok(at, `${selector} is under the finger`);
  await page.touchscreen.tap(at[0], at[1]);
}
const press = (page, label) => tap(page, `.odin-fs-bar button[aria-label="${label}"]`);
const turnPhone = async (page, wide) => {
  await page.evaluate(() => { window.turned = new Promise(resolve => matchMedia('(orientation: landscape)').addEventListener('change', resolve, { once: true })); });
  await page.setViewportSize(wide ? { width: 844, height: 390 } : { width: 390, height: 664 });
  await page.evaluate(() => window.turned);
};
const picture = page => page.evaluate(() => { const r = document.getElementById('log').getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]; });
const tapPicture = async page => { const [x, y] = await picture(page); await page.touchscreen.tap(x, y); };
// Touch pointers on the picture: [type, id, dx, dy] from its centre; wait: page clock ms before an event.
async function touches(page, steps) {
  const [x, y] = await picture(page);
  for (const [type, id, dx = 0, dy = 0, wait = 0] of steps) {
    if (wait) await page.clock.runFor(wait);
    await page.evaluate(([type, id, cx, cy]) => {
      const target = type === 'pointerdown' ? document.elementFromPoint(cx, cy) : document.getElementById('win');
      target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: id, pointerType: 'touch', isPrimary: id === 1, clientX: cx, clientY: cy }));
    }, [type, id, x + dx, y + dy]);
  }
}
// R4b (12/06): 收納 (the chevron) sits left of close.
const PORTRAIT = ['隱藏介面', '沉浸模式', '拍照', '轉橫向', '收起工具列', '關閉全螢幕'], LANDSCAPE = ['隱藏介面', '沉浸模式', '拍照', '轉直向', '收起工具列', '關閉全螢幕'];
const SHOWN = bar => ({ bar, minimap: true }), HIDDEN = { bar: [], minimap: false }, PEEK = { bar: ['隱藏介面'], minimap: false };
const ui = async page => { const v = await look(page); return { bar: v.bar, minimap: v.minimap }; };
const hidePortrait = async page => { await press(page, '全螢幕'); await press(page, '隱藏介面'); };
const hideLandscape = async page => { await press(page, '全螢幕'); await turnPhone(page, true); await press(page, '隱藏介面'); };

// 1 the eye hides the bar and the minimap by fading them out, portrait and landscape.
const hides = (enter, bar) => async page => {
  await press(page, '全螢幕'); if (enter === 'landscape') await turnPhone(page, true);
  const before = await look(page);
  assert.deepEqual([before.mode, before.bar, before.minimap, before.struck], [enter, bar, true, false], 'full screen starts shown (an open eye)');
  await press(page, '隱藏介面');
  const v = await look(page);
  assert.deepEqual([v.mode, v.bar, v.minimap, v.faded, v.through], [enter, [], false, true, true], 'hidden: the game alone, by a fade, touches go to the game');
  await turnPhone(page, enter === 'portrait');
  assert.deepEqual(await ui(page), HIDDEN, 'a turn keeps it hidden');
};
// 2 hidden: a drag (turn), a pinch, a long press bring nothing back; a press just past 10 px is a drag; 10 px is still a tap.
const dragsStayHidden = async page => {
  await hidePortrait(page);
  await touches(page, [['pointerdown', 1], ['pointermove', 1, 40, 0], ['pointermove', 1, 80, 5], ['pointerup', 1, 80, 5]]);
  assert.deepEqual(await ui(page), HIDDEN, 'a camera drag');
  await touches(page, [['pointerdown', 1, -30], ['pointerdown', 2, 30], ['pointermove', 2, 60], ['pointerup', 2, 60], ['pointerup', 1, -30]]);
  assert.deepEqual(await ui(page), HIDDEN, 'a pinch');
  await touches(page, [['pointerdown', 1, -30], ['pointerdown', 2, 30], ['pointerup', 2, 30], ['pointerup', 1, -30]]);
  assert.deepEqual(await ui(page), HIDDEN, 'two fingers that hardly moved');
  await touches(page, [['pointerdown', 1], ['pointerup', 1, 0, 0, 400]]);
  assert.deepEqual(await ui(page), HIDDEN, 'a long press');
  await touches(page, [['pointerdown', 1], ['pointermove', 1, 0, 11], ['pointerup', 1, 0, 0]]);
  assert.deepEqual(await ui(page), HIDDEN, 'past 10 px down and back');
  await touches(page, [['pointerdown', 1], ['pointermove', 1, -11, 0], ['pointerup', 1, 0, 0]]);
  assert.deepEqual(await ui(page), HIDDEN, 'past 10 px left and back');
  await touches(page, [['pointerdown', 1], ['pointerup', 1, 30, 0]]);
  assert.deepEqual(await ui(page), HIDDEN, 'up 30 px away with no move between');
  await touches(page, [['pointerdown', 7], ['pointercancel', 7]]);
  assert.deepEqual(await ui(page), HIDDEN, 'a cancelled touch (the browser took it)');
  await touches(page, [['pointerdown', 8], ['pointerup', 8, 0, 0, 1]]);
  assert.deepEqual(await ui(page), PEEK, 'a tap after a cancelled touch');
  await page.clock.runFor(3000);
  await touches(page, [['pointerdown', 1], ['pointermove', 1, 10, -10], ['pointerup', 1, 10, -10, 300]]);
  assert.deepEqual(await ui(page), PEEK, '10 px within 300 ms is a tap');
};
// 3 hidden: a tap shows the eye alone; at 3 s it fades away; a tap again, then the eye within 3 s brings it all back.
const tapPeeks = async page => {
  await hidePortrait(page);
  await tapPicture(page);
  const u = await look(page);
  assert.deepEqual([u.bar, u.minimap, u.struck, u.through], [['隱藏介面'], false, true, true], 'a tap shows the eye alone (struck through: hidden)');
  await page.clock.runFor(2000); await tapPicture(page); await page.clock.runFor(2000);
  assert.deepEqual(await ui(page), PEEK, 'a tap again starts the 3 s again');
  await page.clock.runFor(999);
  assert.deepEqual(await ui(page), PEEK, 'still there before 3 s');
  await page.clock.runFor(1);
  const v = await look(page);
  assert.deepEqual([v.bar, v.minimap, v.faded], [[], false, true], 'gone at 3 s, by a fade');
};
const peekRestores = (wide, bar) => async page => {
  await (wide ? hideLandscape : hidePortrait)(page);
  await tapPicture(page);
  await page.clock.runFor(2900);
  await press(page, '隱藏介面');
  assert.deepEqual(await ui(page), SHOWN(bar), 'the eye within 3 s brings it all back');
  await page.clock.runFor(5000);
  assert.deepEqual(await ui(page), SHOWN(bar), 'and it stays');
  await press(page, '隱藏介面');
  assert.deepEqual(await ui(page), HIDDEN, 'the eye hides again');
};
// 4 every way out of full screen shows it all again; every way in starts shown.
const leaveRestores = way => async page => {
  await hidePortrait(page);
  if (way === 'browser') await page.evaluate(() => document.dispatchEvent(new Event('fullscreenchange'))); // Esc / back: no full-screen element
  else await page.evaluate(() => document.getElementById('win').classList.remove('odin-eye-full')); // the eye closed
  const v = await look(page);
  assert.equal(v.minimap, true, `left by ${way}: the minimap shows`);
  if (way === 'eye') await page.evaluate(() => document.getElementById('win').classList.add('odin-eye-full'));
  await press(page, '全螢幕');
  assert.deepEqual(await ui(page), SHOWN(PORTRAIT), `in again after ${way}: shown`);
};
// R1b hidden in explore: the stick walks (its drag shows nothing) and the enter card still shows; a tap on the picture still shows the eye.
const exploreHidden = async page => {
  await hidePortrait(page);
  const v = await look(page);
  assert.deepEqual([v.bar, v.minimap, v.stick, v.enter], [[], false, true, true], 'the stick and the enter card stay');
  // The stick by real input (WebKit refuses a capture for a made-up touch pointer, and Playwright's WebKit has no touch move): pressed 30 px right of
  // its centre, pushed on, let go.
  const [x, y] = await page.evaluate(() => { const r = document.querySelector('.odin-explore-zone').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  await page.mouse.move(x + 30, y); await page.mouse.down(); await page.mouse.move(x + 36, y, { steps: 3 }); await page.mouse.up();
  await page.clock.runFor(1);
  assert.ok((await page.evaluate(() => window.posts)).some(body => body.action === 'explore_move' && Number.isInteger(body.dir)), 'the stick walked');
  const w = await look(page);
  assert.deepEqual([w.bar, w.minimap, w.stick, w.enter], [[], false, true, true], 'the stick wakes nothing');
  await tapPicture(page);
  assert.deepEqual(await ui(page), PEEK, 'a tap on the picture still shows the eye');
};

// R4b 收納 (12/06 user: too many on top): the chevron folds every button but close into itself and back; remembered (localStorage), open at first;
// the five slide (a width transition) rather than cut; the chevron points right (›) open and left (‹) folded. Expected values: the work order R4b.
const FOLDED = ['展開工具列', '關閉全螢幕'];
const fold = page => page.evaluate(() => { for (const a of document.getAnimations()) a.finish(); const b = document.querySelector('.odin-fs-fold'); return { expanded: b.getAttribute('aria-expanded'),
  drawn: [...document.querySelectorAll('.odin-fs-bar > button:not([hidden])')].filter(n => n.getBoundingClientRect().width > 0 && Number(getComputedStyle(n).opacity) > 0).length,
  turned: getComputedStyle(b.querySelector('svg')).transform !== 'none', kept: localStorage.getItem('ghost-island.odin-fs-fold.v1'),
  slides: ['eye', 'photo'].every(n => { const t = getComputedStyle(document.querySelector('.odin-fs-' + n)); return t.transitionProperty.includes('width') && parseFloat(t.transitionDuration) > 0; }) }; });
const foldsAndRemembers = wide => async page => {
  await press(page, '全螢幕');
  if (wide) await turnPhone(page, true);
  const open = wide ? LANDSCAPE : PORTRAIT;
  assert.deepEqual(await ui(page), SHOWN(open), 'open at first');
  assert.deepEqual(await fold(page), { expanded: 'true', drawn: open.length, turned: false, kept: null, slides: true }, 'chevron › open; the five slide');
  await press(page, '收起工具列');
  assert.deepEqual(await ui(page), SHOWN(FOLDED), 'folded: the chevron and close only, the minimap stays');
  assert.deepEqual(await fold(page), { expanded: 'false', drawn: 2, turned: true, kept: '1', slides: true }, 'chevron ‹ folded (nothing else drawn), kept');
  if (wide) { await turnPhone(page, false); assert.deepEqual(await ui(page), SHOWN(FOLDED), 'a turn keeps it folded'); }
  await press(page, '關閉全螢幕');
  await page.evaluate(async () => { // next visit: a new bar reads the kept state
    window.fs.destroy();
    const { createOdinFullscreen } = await import('/odin-fullscreen.mjs');
    window.fs = createOdinFullscreen({ win: document.getElementById('win'), canvas: () => document.getElementById('c') });
  });
  await press(page, '全螢幕');
  assert.deepEqual(await ui(page), SHOWN(FOLDED), 'the next full screen is still folded');
  await press(page, '展開工具列');
  assert.deepEqual(await ui(page), SHOWN(PORTRAIT), 'open again');
  assert.equal((await fold(page)).kept, '0');
};

const SCENARIOS = {
  foldsPortrait: [foldsAndRemembers(false)], foldsLandscape: [foldsAndRemembers(true)],
  hidesPortrait: [hides('portrait', PORTRAIT)], hidesLandscape: [hides('landscape', LANDSCAPE)],
  dragsStayHidden: [dragsStayHidden], tapPeeks: [tapPeeks],
  peekRestoresPortrait: [peekRestores(false, PORTRAIT)], peekRestoresLandscape: [peekRestores(true, LANDSCAPE)],
  leaveByBrowser: [leaveRestores('browser')], leaveByEye: [leaveRestores('eye')],
  exploreHidden: [exploreHidden, { explore: true }],
};
for (const [name, [scenario, stand]] of Object.entries(SCENARIOS)) void test(`full screen 隱藏介面: ${name}`, { timeout: 60000 }, () => run({}, scenario, stand));

const mutate = (path, from, to) => {
  const text = read(path);
  assert.ok(text.includes(from), `mutant anchor missing in ${path}: ${from}`);
  return { [path]: text.replace(from, to) };
};
const SET = "    if (!(screen && was)) hide(false); // 12/06 every way in or out shows it all; a turn keeps it hidden\n";
const TIMER = "view.setTimeout(() => button('eye').classList.remove('is-peek'), PEEK_MS)";
const NEAR = 'Math.abs(event.clientX - press.x) > TAP_SLOP || Math.abs(event.clientY - press.y) > TAP_SLOP';
const TAPPED = "if (press && event.type === 'pointerup' && view.performance.now() - press.at <= TAP_MS) peek();";
const BARE = 'html.odin-fs-bare #game .combat-window > .odin-fs-bar > button:not(.is-peek), html.odin-fs-bare #game .combat-window > .odin-minimap { opacity: 0; pointer-events: none; }';
const FOLD_RULE = '#game .combat-window > .odin-fs-bar.is-folded > :is(.odin-fs-eye, .odin-fs-immersive, .odin-fs-rec, .odin-fs-photo, .odin-fs-wide, .odin-fs-tall) {';
const MUTANTS = {
  // R4b 收納
  foldNotKept: [mutate(FS, "try { store?.setItem(FOLD_KEY, folded ? '1' : '0'); }", 'try { }'), 'foldsPortrait'],
  foldNotRead: [mutate(FS, "folded = store?.getItem(FOLD_KEY) === '1';", 'folded = false;'), 'foldsPortrait'],
  foldShowsAll: [mutate(CSS, FOLD_RULE, '#game .x {'), 'foldsLandscape'],
  foldCloseToo: [mutate(FS, "const FOLDABLE = new Set(['eye',", "const FOLDABLE = new Set(['close', 'eye',"), 'foldsPortrait'],
  foldNoSlide: [mutate(CSS, 'transition: width 200ms ease, margin 200ms ease, opacity 250ms ease, transform 200ms ease;', 'transition: opacity 250ms ease;'), 'foldsPortrait'],
  chevronNotTurned: [mutate(CSS, '.odin-fs-bar.is-folded .odin-fs-fold svg { transform: rotate(180deg); }', ''), 'foldsPortrait'],
  foldNoExpanded: [mutate(FS, "button('fold').setAttribute('aria-expanded', String(!folded));", ''), 'foldsPortrait'],
  // the button and what it does
  noEyeInPortrait: [mutate(FS, "['eye', 'portrait landscape',", "['eye', 'landscape',"), 'hidesPortrait'],
  noEyeInLandscape: [mutate(FS, "['eye', 'portrait landscape',", "['eye', 'portrait',"), 'hidesLandscape'],
  eyeOnlyHides: [mutate(FS, 'eye: () => hide(!bare)', 'eye: () => hide(true)'), 'peekRestoresPortrait'],
  eyeOnlyShows: [mutate(FS, 'eye: () => hide(!bare)', 'eye: () => hide(false)'), 'hidesPortrait'],
  noBareClass: [mutate(FS, "html.classList.toggle('odin-fs-bare', on);", ''), 'hidesLandscape'],
  hideKeepsPeek: [mutate(FS, "button('eye').classList.remove('is-peek'); button('eye')", "button('eye')"), 'peekRestoresLandscape'],
  noPressedState: [mutate(FS, "button('eye').setAttribute('aria-pressed', String(on));", ''), 'tapPeeks'],
  // in / out / turn
  leaveKeepsHidden: [mutate(FS, SET, ''), 'leaveByBrowser'],
  eyeCloseKeepsHidden: [mutate(FS, SET, "    if (screen && !was) hide(false);\n"), 'leaveByEye'],
  turnShows: [mutate(FS, SET, '    hide(false);\n'), 'hidesPortrait'],
  // the tap
  anyFingerCount: [mutate(FS, 'press = fingers.size === 1 ?', 'press = true ?'), 'dragsStayHidden'],
  fingersLeak: [mutate(FS, 'fingers.delete(event.pointerId);', ''), 'dragsStayHidden'],
  noMoveCheck: [mutate(FS, "win.addEventListener('pointermove', moved);", ''), 'dragsStayHidden'],
  noUpMoveCheck: [mutate(FS, '    moved(event);\n    if (press &&', '    if (press &&'), 'dragsStayHidden'],
  slopInclusive: [mutate(FS, NEAR, 'Math.abs(event.clientX - press.x) >= TAP_SLOP || Math.abs(event.clientY - press.y) >= TAP_SLOP'), 'dragsStayHidden'],
  slopNoX: [mutate(FS, NEAR, 'Math.abs(event.clientY - press.y) > TAP_SLOP'), 'dragsStayHidden'],
  slopNoY: [mutate(FS, NEAR, 'Math.abs(event.clientX - press.x) > TAP_SLOP'), 'dragsStayHidden'],
  cancelIsTap: [mutate(FS, TAPPED, 'if (press && view.performance.now() - press.at <= TAP_MS) peek();'), 'dragsStayHidden'],
  noCancelListener: [mutate(FS, "for (const type of ['pointerup', 'pointercancel']) win.addEventListener(type, up);", "win.addEventListener('pointerup', up);"), 'dragsStayHidden'],
  noTimeCheck: [mutate(FS, TAPPED, "if (press && event.type === 'pointerup') peek();"), 'dragsStayHidden'],
  timeExclusive: [mutate(FS, TAPPED, "if (press && event.type === 'pointerup' && view.performance.now() - press.at < TAP_MS) peek();"), 'dragsStayHidden'],
  tapMs299: [mutate(FS, 'export const TAP_MS = 300,', 'export const TAP_MS = 299,'), 'dragsStayHidden'],
  noPeek: [mutate(FS, TAPPED, ''), 'tapPeeks'],
  // the whole page's touches (capture: the stick stops its press, odin-explore.mjs zone pointerdown): the stick's push would count as a tap
  listensOnPage: [mutate(FS, "win.addEventListener('pointerdown', down); win.addEventListener('pointermove', moved);\n  for (const type of ['pointerup', 'pointercancel']) win.addEventListener(type, up);",
    "doc.addEventListener('pointerdown', down, true); doc.addEventListener('pointermove', moved, true);\n  for (const type of ['pointerup', 'pointercancel']) doc.addEventListener(type, up, true);"), 'exploreHidden'],
  // the peek's 3 s
  peekStays: [mutate(FS, TIMER, '0'), 'tapPeeks'],
  peekNotRestarted: [mutate(FS, "    view.clearTimeout(peekTimer);\n    peekTimer =", '    peekTimer ='), 'tapPeeks'],
  peek3001: [mutate(FS, 'export const PEEK_MS = 3000;', 'export const PEEK_MS = 3001;'), 'tapPeeks'],
  peek2999: [mutate(FS, 'export const PEEK_MS = 3000;', 'export const PEEK_MS = 2999;'), 'tapPeeks'],
  // the look
  noFade: [mutate(CSS, 'html.odin-fs #game .combat-window > .odin-fs-bar > button, html.odin-fs #game .combat-window > .odin-minimap { transition: opacity 250ms ease; }', ''), 'hidesPortrait'],
  noBareRule: [mutate(CSS, BARE, ''), 'hidesPortrait'],
  minimapStays: [mutate(CSS, BARE, BARE.replace(', html.odin-fs-bare #game .combat-window > .odin-minimap', '')), 'hidesLandscape'],
  hiddenStillTouchable: [mutate(CSS, BARE, BARE.replace(' pointer-events: none;', '')), 'hidesPortrait'],
  barCatchesTouches: [mutate(CSS, 'html.odin-fs-bare #game .combat-window > .odin-fs-bar { pointer-events: none; }', ''), 'hidesPortrait'],
  peekNotTouchable: [mutate(CSS, 'html.odin-fs-bare #game .combat-window > .odin-fs-bar > .is-peek { pointer-events: auto; }', ''), 'peekRestoresPortrait'],
  peekHidden: [mutate(CSS, 'button:not(.is-peek)', 'button'), 'tapPeeks'],
  eyeAlwaysStruck: [mutate(CSS, '.odin-fs-eye:not([aria-pressed="true"]) .odin-fs-shut { display: none; }', ''), 'hidesPortrait'],
  hidesStick: [mutate(CSS, BARE, `${BARE} html.odin-fs-bare .odin-explore-zone { opacity: 0; }`), 'exploreHidden'],
  hidesEnter: [mutate(CSS, BARE, `${BARE} html.odin-fs-bare .odin-explore-enter { opacity: 0; }`), 'exploreHidden'],
};
for (const [name, [overrides, key]] of Object.entries(MUTANTS)) void test(`mutant killed: ${name}`, { timeout: 120000 }, async () => {
  const [scenario, stand] = SCENARIOS[key];
  await assert.rejects(run(overrides, scenario, stand), error => error?.code === 'ERR_ASSERTION', `survived: ${name}`);
});
