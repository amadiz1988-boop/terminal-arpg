// G8L-211 lobby character framing checks, shared by test-lobby-subject-browser.mjs and test-lobby-subject-mutations.mjs.
// The real index.html/app.js (real chrome from every P1 package) in a real Chromium, the seven sin films replaced by the synthetic
// subject films of scripts/lib/lobby-subject-fixture.mjs: a magenta body on the layout body box, a yellow face on the layout face rectangle, a cyan dot on its centre,
// film.py's shock camera burnt into the frames. Where the body and the dot really land is read back from screenshot pixels taken with
// the chrome hidden; the chrome rectangles are read from the DOM at the same moment. The clock is the video's own (seek, then a
// presented frame); nothing sleeps.
// Rules checked (user 10/29 r1 to r3, r7: no blur, no shrink, cover everywhere):
//   phone portrait: the video covers the whole screen (object-fit cover, nothing scaled below it), no blurred backdrop, one video only; the
//     FACE (not the body) is centred: its middle stays still in x through idle and the whole shock segment (the film's own camera is
//     compensated) within FACE_TOL px of the screen middle, unless the cover frame is too narrow to get it there (then it sits on the frame edge,
//     and the evidence says so); in idle and once the shock camera has settled the whole face rectangle is on the screen and clear of the
//     rectangles of the side rail and the left controls (read from the DOM, not written down); its y is on the visible stage. A frame that is as tall as the screen has no spare height, so y follows the film.
//   desktop: object-fit cover too. A layout-less sin plays on the old focus fit.
// `transform(pathname, text)` lets the mutation test change a served file in memory (nothing is written to the product tree).
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import {createFixture} from '../world-tree-browser-fixture.mjs';
import {IDS, NAMES, WEDNESDAY} from './lobby-film-fixture.mjs';
import {ensureSubjectFilms, installSubjectAssets, subjectManifest, SUBJECTS, TIMELINE} from './lobby-subject-fixture.mjs';
const require = createRequire(import.meta.url), {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright'), sharp = require('sharp');
const repo = path.resolve(import.meta.dirname, '../..');
const read = r => fs.readFileSync(path.join(repo, r), 'utf8');

export const FACE_TOL = 12;
export const VIEWPORTS = [
  {name: 'iphone-393x852', width: 393, height: 852, mobile: true, insets: {top: 59, bottom: 34, left: 0, right: 0}},
  {name: 'android-360x640', width: 360, height: 640, mobile: true, insets: {top: 24, bottom: 0, left: 0, right: 0}},
  {name: 'desktop-1440x900', width: 1440, height: 900, mobile: false, insets: null},
];
// Times: idle, then inside the shock segment (hit 5.18, return 7.35). The camera is strongest right after the hit, so the early samples
// only judge where the subject point is; the box checks use the settled ones (after hit + 0.6 s).
const IDLE_T = 2.0, SHOCK_EARLY = [TIMELINE.shockHit + 0.1, TIMELINE.shockHit + 0.35], SHOCK_SETTLED = [TIMELINE.shockHit + 0.9, (TIMELINE.shockHit + TIMELINE.returnAt) / 2, TIMELINE.returnAt - 0.15];
// Visible chrome, named from the design (top bar parts, left control column, right rail, chat icon, more button, bottom bar), not from the product's list.
const UI = '#game > #topBar .glass-pane, #game > #topBar .top-bar-actions button, #game .tabs, #chatDockToggle, #lobby .side-rail, #lobby .lobby-controls > :not(.lobby-hint):not(.lobby-menu)';
const CHROME = '#game > #topBar, #game .tabs, #chatDock, #chatDockToggle, #lobby .side-rail, #lobby .lobby-controls';
const HIDE_UI = `:is(${CHROME}), :is(${CHROME}) * { visibility: hidden !important; }`;

// Magenta bounding box, yellow face bounding box and cyan centroid of a PNG screenshot.
async function pixels(png) {
  const {data, info} = await sharp(png).raw().toBuffer({resolveWithObject: true});
  let n = 0, x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1, c = 0, cx = 0, cy = 0, f = 0, fx0 = 1e9, fy0 = 1e9, fx1 = -1, fy1 = -1;
  for (let i = 0; i < data.length; i += info.channels) {
    const r = data[i], g = data[i + 1], b = data[i + 2], px = (i / info.channels) % info.width, py = Math.floor(i / info.channels / info.width);
    if (r > 200 && g < 90 && b > 200) { n++; if (px < x0) x0 = px; if (px > x1) x1 = px; if (py < y0) y0 = py; if (py > y1) y1 = py; }
    else if (r < 90 && g > 200 && b > 200) { c++; cx += px; cy += py; }
    else if (r > 200 && g > 200 && b < 90) { f++; if (px < fx0) fx0 = px; if (px > fx1) fx1 = px; if (py < fy0) fy0 = py; if (py > fy1) fy1 = py; }
  }
  return {body: n > 200 ? {n, left: x0, top: y0, right: x1 + 1, bottom: y1 + 1} : null, dot: c > 4 ? {x: cx / c, y: cy / c} : null, face: f > 100 ? {left: fx0, top: fy0, right: fx1 + 1, bottom: fy1 + 1} : null};
}

// `ids` selects checks; `subjects` supplies measured rectangles and independent pivots/timing.
// Omitting NPC data preserves the original sin menu/assets, legacy probe and all check tolerances.
/**
 * @param {{transform?: (pathname: string, text: string) => string, viewports?: typeof VIEWPORTS, mediaDir?: string, sins?: string[], shotDir?: string | null, onlyOneSin?: boolean, legacy?: boolean, subjects?: typeof SUBJECTS, ids?: string[], npcManifest?: typeof import('./draconia-check.mjs').NPC_MANIFEST | null}} [options]
 */
export async function runSubjectChecks({transform = (_p, text) => text, viewports = VIEWPORTS, mediaDir = process.env.LOBBY_OUT || path.join(repo, '.local/lobby-subject'), sins = IDS, shotDir = null, onlyOneSin = false, legacy = true, subjects = SUBJECTS, ids = sins, npcManifest = null} = {}) {
  const films = await ensureSubjectFilms(mediaDir, {subjects});
  const realPage = {index: read('ops/ro-stack/dashboard/index.html'), registry: read('ops/ro-stack/dashboard/world-tree/registry.generated.mjs')};
  const fixture = createFixture({realPage, services: []});
  const contexts = new Set();
  let browser;
  try {
    browser = await chromium.launch({args: ['--autoplay-policy=no-user-gesture-required']});
    await new Promise(resolve => fixture.server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${fixture.server.address().port}/`;
    const errors = [], evidence = [];
    const session = async (vp, manifestBody, {noLayout = false} = {}) => {
      const context = await browser.newContext({viewport: {width: vp.width, height: vp.height}, isMobile: vp.mobile, hasTouch: vp.mobile});
      contexts.add(context);
      await context.route(/\/(index\.html)?$|\/(lobby-stage\.(mjs|css)|film-stage\.mjs|lobby-npc-registry\.mjs|lobby-showcase-layout\.json)(\?.*)?$/, async route => {
        const pathname = new URL(route.request().url()).pathname, response = await route.fetch();
        let body = await response.text();
        if (pathname.endsWith('layout.json')) { const value = JSON.parse(body); delete value.films; body = JSON.stringify(value, null, 1); } // the drawn films keep the manifest's names
        await route.fulfill({response, body: transform(pathname, body)});
      });
      if (noLayout) await context.route('**/lobby-showcase-layout.json', route => route.fulfill({status: 404, body: ''}));
      await installSubjectAssets(context, films, {...(manifestBody ? {manifestBody} : {}), ...(npcManifest ? {npcManifest} : {})});
      await context.clock.setFixedTime(new Date(WEDNESDAY));
      const page = await context.newPage();
      page.on('pageerror', e => errors.push(`${vp.name}: ${e.message}`));
      await page.goto(origin);
      await page.locator('#selectEnter').waitFor({state: 'visible'});
      await page.locator('#selectEnter').click();
      await page.locator('#game:not(.hidden)').waitFor();
      if (vp.insets) await (await context.newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', {insets: vp.insets});
      if (await page.locator('#chatDockToggle').isHidden()) await page.locator('#chatDockMinimize').click();
      await page.locator('#chatDockToggle').waitFor({state: 'visible'});
      return {context, page};
    };
    // The context clock is frozen at WEDNESDAY; a switch inside the 1 s cooldown is ignored, so move the frozen time past it before each pick.
    const picks = new WeakMap();
    const choose = async (page, id) => {
      const n = (picks.get(page) ?? 0) + 1;
      picks.set(page, n);
      await page.clock.setFixedTime(new Date(new Date(WEDNESDAY).getTime() + n * 1500));
      if (await page.locator('.lobby-flyout').isHidden()) await page.locator('.lobby-show').click();
      if (await page.locator('.lobby-list').isHidden()) await page.locator('.lobby-modes [data-lobby-mode-btn="npc"]').click();
      for (let depth = 0; depth < 3 && await page.locator('[data-lobby-back]').count(); depth++) await page.locator('[data-lobby-back]').click();
      assert.equal(await page.locator('[data-lobby-back]').count(), 0, '返回 reaches the root within the three-layer list');
      if (npcManifest?.npcs.some(npc => npc.id === id)) {
        // Same-name NPC versions must be selected by group/id, never by their shared label.
        await page.locator(`[data-group="${id.split(':')[0]}"]`).click();
        await page.locator(`[data-show="${id}"]`).click();
      } else {
        await page.locator('[data-group="guardians"]').click();
        await page.locator('[data-group="sins"]').click();
        await page.locator('.lobby-list .lobby-item', {hasText: new RegExp('^' + NAMES[IDS.indexOf(id)] + '$')}).click();
      }
      await page.waitForFunction(want => document.querySelector('.lobby-stage video.lobby-film')?.dataset.film === want && document.querySelector('.lobby-stage video.lobby-film').readyState >= 2, id, {timeout: 20000});
      // The chrome eases back from the previous shock step-back over 0.35 s; wait until the bar is back at its layout width (no transform left).
      await page.waitForFunction(() => !document.body.classList.contains('lobby-shock-back') && Math.abs(document.querySelector('#game .tabs').getBoundingClientRect().width - document.querySelector('#game .tabs').offsetWidth) < 1, null, {timeout: 20000});
    };
    const park = (page, t) => page.evaluate(time => (async () => {
      const v = document.querySelector('.lobby-stage video.lobby-film'), within = (what, wait) => Promise.race([wait, new Promise((_r, rej) => setTimeout(() => rej(new Error('stuck waiting for ' + what + ' at t=' + time)), 15000))]);
      v.pause();
      const seeked = new Promise(r => v.addEventListener('seeked', r, {once: true})), frame = new Promise(r => v.requestVideoFrameCallback((_now, meta) => r(meta.mediaTime)));
      v.currentTime = time;
      await within('seeked', seeked);
      return {at: v.currentTime, shown: await within('a presented frame', frame)};
    })(), t);
    // One sample: body and dot from pixels (chrome hidden), chrome rectangles and the video box from the DOM.
    const sample = async (page, label, t) => {
      const parked = await park(page, t);
      const dom = await page.evaluate(() => {
        // Where the film is really painted: the element's box (transforms included) with object-fit applied, as a rectangle of the page.
        const v = document.querySelector('.lobby-stage video.lobby-film'), r = v.getBoundingClientRect(), fit = getComputedStyle(v).objectFit;
        const k = fit === 'cover' ? Math.max(r.width / v.videoWidth, r.height / v.videoHeight) : fit === 'contain' ? Math.min(r.width / v.videoWidth, r.height / v.videoHeight) : null;
        const w = k === null ? r.width : v.videoWidth * k, h = k === null ? r.height : v.videoHeight * k;
        const left = r.left + (r.width - w) * 0.5, top = r.top + (r.height - h) * 0.5;   // only the covering extent matters, see the checks below
        return {video: {w: r.width, h: r.height, fit, painted: {left: Math.min(r.left, left), top: Math.min(r.top, top), right: Math.max(r.right, left + w), bottom: Math.max(r.bottom, top + h)}, covered: {left: Math.max(r.left, left), top: Math.max(r.top, top), right: Math.min(r.right, left + w), bottom: Math.min(r.bottom, top + h)}, style: v.style.cssText.slice(-150)},
          top: Math.max(0, ...[...document.querySelectorAll('#game > #topBar .glass-pane')].map(e => e.getBoundingClientRect().bottom)), bottom: document.querySelector('#game .tabs').getBoundingClientRect().top,
          // The side controls as they really are: the rail, and every visible control of the left column (its container also holds the fading hint line and the closed menu, which are not controls).
          controls: [...document.querySelectorAll('#lobby .side-rail, #lobby .side-rail *, #lobby .lobby-controls > :not(.lobby-hint):not(.lobby-menu), #lobby .lobby-controls > :not(.lobby-hint):not(.lobby-menu) *')].filter(e => getComputedStyle(e).visibility !== 'hidden' && getComputedStyle(e).display !== 'none').map(e => { const b = e.getBoundingClientRect(); return {name: e.className || e.tagName, left: b.left, top: b.top, right: b.right, bottom: b.bottom}; }).filter(b => b.right - b.left > 1 && b.bottom - b.top > 1)};
      });
      await page.addStyleTag({content: HIDE_UI}).then(h => h.evaluate(e => { e.id = 'hide-ui'; }));
      const png = await page.screenshot();
      if (shotDir) { fs.mkdirSync(shotDir, {recursive: true}); fs.writeFileSync(path.join(shotDir, `${label.replace(/[^a-z0-9.=-]+/gi, "_")}.png`), png); }
      const found = await pixels(png);
      await page.evaluate(() => document.getElementById('hide-ui').remove());
      assert.ok(found.body && found.dot && found.face, `${label}: the body, the face and the face centre are on the screen`);
      return {...found, ...dom, t, label: label + ' (frame ' + parked.shown.toFixed(2) + ')'};
    };

    for (const vp of viewports) {
      const phone = vp.width < 600;
      const {context, page} = await session(vp, subjectManifest());
      for (const sin of onlyOneSin ? ids.slice(0, 1) : ids) {
        await choose(page, sin);
        const timeline = subjects[sin].timeline;
        const earlyTimes = timeline ? [timeline.shockHit + 0.1, timeline.shockHit + 0.35] : SHOCK_EARLY;
        const settledTimes = timeline ? [timeline.shockHit + 0.9, (timeline.shockHit + timeline.returnAt) / 2, timeline.returnAt - 0.15] : SHOCK_SETTLED;
        const shots = {};
        const take = async (name, t) => { shots[name] = await sample(page, `${vp.name} ${sin} ${name} t=${t}`, t); return shots[name]; };
        const idle = await take('idle', IDLE_T);
        const early = [], settled = [];
        for (const t of earlyTimes) early.push(await take('shock t=' + t.toFixed(2), t));
        for (const t of settledTimes) settled.push(await take('shock t=' + t.toFixed(2), t));
        const label = `${vp.name} ${sin}`;
        if (phone) {
          const W = vp.width;
          // 1. The face centre is on the screen middle (FACE_TOL px) and inside the clear height, in idle and in every shock sample. A cover frame
          //    that is too narrow to put the face there holds the face on its edge instead (expected position computed from the layout; listed in the evidence).
          const coverW = vp.height * 16 / 9, expectX = fraction => Math.min(Math.max(W / 2, W - coverW * (1 - fraction)), coverW * fraction);   // 16:9 films
          const segFace = {idle: subjects[sin].idleFace, shock: subjects[sin].shockFace};
          const edgeLimited = {};
          for (const seg of ['idle', 'shock']) { const f = (segFace[seg][0] + segFace[seg][2]) / 2; edgeLimited[seg] = Math.abs(expectX(f) - W / 2) > 0.5 ? expectX(f) : null; }
          for (const s of [idle, ...early, ...settled]) {
            const seg = s === idle ? 'idle' : 'shock', want = edgeLimited[seg] ?? W / 2;
            assert.ok(Math.abs(s.dot.x - want) <= FACE_TOL, `${s.label}: face centre x ${s.dot.x.toFixed(1)} (${s.video.style}) is not within ${FACE_TOL}px of ${want.toFixed(1)}${edgeLimited[seg] === null ? ' (the screen middle)' : ' (the cover frame edge: too narrow to centre)'}`);
            assert.ok(s.dot.y > 0 && s.dot.y < vp.height, `${s.label}: subject y ${s.dot.y.toFixed(1)} is off the screen`);
            if (s === idle || settled.includes(s)) assert.ok(s.dot.y > s.top && s.dot.y < s.bottom, `${s.label}: subject y ${s.dot.y.toFixed(1)} is not between the top bar (${s.top}) and the bottom bar (${s.bottom})`);
          }
          // 1b. Idle and settled shock: the whole face rectangle is on the screen and clear of the side rail and the left controls.
          const hits = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
          for (const s of [idle, ...settled]) {
            const f = s.face;
            assert.ok(s.controls.length > 0, `${s.label}: the side controls were found in the page`);
            assert.ok(f.left >= 0 && f.top >= 0 && f.right <= vp.width && f.bottom <= vp.height, `${s.label}: the face ${JSON.stringify(f)} is not whole on the screen`);
            const hit = s.controls.find(c => hits(f, c));
            assert.ok(!hit, `${s.label}: the face ${JSON.stringify(f)} is under the control ${JSON.stringify(hit)}`);
          }
          // 2. The film's own camera pushes in and shakes right after the hit; the frame compensates sideways, so the point does not move in x.
          //    (A cover frame is as tall as the screen: it has no spare height to slide, so y is the film's own and only has to stay on the stage.)
          for (const s of [...early, ...settled]) {
            assert.ok(Math.abs(s.dot.x - idle.dot.x) <= 2, `${s.label}: subject x ${s.dot.x.toFixed(1)} moved from idle ${idle.dot.x.toFixed(1)} after the hit`);
          }
          // 3. Cover, everywhere in the segment: the painted film (object-fit applied to the element's real box) covers all four edges of the
          //    screen, no scaling below it, no push-in (one frame size for idle and shock), no blurred backdrop, a single video.
          for (const s of [idle, ...early, ...settled]) {
            const c = s.video.covered;
            assert.ok(c.left <= 0.5 && c.top <= 0.5 && c.right >= vp.width - 0.5 && c.bottom >= vp.height - 0.5, `${s.label}: the film does not cover the screen: ${JSON.stringify(c)} (${s.video.fit}; ${s.video.style})`);
            assert.ok(Math.abs(s.video.w - idle.video.w) < 0.5 && Math.abs(s.video.h - idle.video.h) < 0.5, `${s.label}: frame ${s.video.w}x${s.video.h} differs from idle ${idle.video.w}x${idle.video.h} (push-in)`);
          }
          const fill = await page.evaluate(() => ({videos: document.querySelectorAll('.lobby-stage video').length, backdrops: document.querySelectorAll('.lobby-stage [class*=backdrop]').length, blurred: [...document.querySelectorAll('.lobby-stage *')].filter(e => /blur/.test(getComputedStyle(e).filter + getComputedStyle(e).backdropFilter)).length}));
          assert.deepEqual(fill, {videos: 1, backdrops: 0, blurred: 0}, `${label}: one video, no backdrop, nothing blurred on the stage`);
          const faceX = s => (s.face.left + s.face.right) / 2;
          evidence.push({view: vp.name, sin, point: idle.dot, shockPoints: settled.map(s => s.dot), idleFaceX: faceX(idle), shockFaceX: settled.map(faceX), edgeLimited});
        } else {
          // Desktop keeps the cover fit: the video fills the screen with object-fit cover and nothing is sized by hand.
          const probe = await page.evaluate(() => { const v = document.querySelector('.lobby-stage video.lobby-film'), r = v.getBoundingClientRect(); return {w: r.width, h: r.height, fit: getComputedStyle(v).objectFit, width: v.style.width, extras: document.querySelectorAll('.lobby-stage [class*=backdrop]').length}; });
          assert.deepEqual([probe.w, probe.h, probe.fit, probe.width, probe.extras], [vp.width, vp.height, 'cover', '', 0], `${label}: desktop keeps the cover fit`);
          for (const s of [idle, ...early, ...settled]) assert.ok(Math.abs(s.video.w - vp.width) < 0.5, `${s.label}: desktop frame is the screen`);
        }
        if (shotDir) await fs.promises.mkdir(shotDir, {recursive: true});
      }
      try { await context.unrouteAll({ behavior: 'ignoreErrors' }); } finally { await context.close(); } contexts.delete(context);
    }

    if (legacy) {
      // Without a layout (file missing) the sins play on the old focus fit: no sizing by hand, still centred.
      const vp = VIEWPORTS[0], {context, page} = await session(vp, subjectManifest(), {noLayout: true});
      await choose(page, 'envy');
      await park(page, IDLE_T);
      const old = await page.evaluate(() => { const v = document.querySelector('.lobby-stage video.lobby-film'); return {width: v.style.width, objectPosition: v.style.objectPosition}; });
      assert.equal(old.width, '', 'no layout keeps the focus fit');
      assert.match(old.objectPosition, /%/, 'and still centres on the focus point');
      try { await context.unrouteAll({ behavior: 'ignoreErrors' }); } finally { await context.close(); } contexts.delete(context);
    }
    assert.deepEqual(errors, [], 'no page errors');
    return {evidence};
  } finally {
    try { await Promise.all([...contexts].map(async context => context.unrouteAll({ behavior: 'ignoreErrors' }))); }
    finally {
      try { await Promise.all([...contexts].map(async context => context.close())); }
      finally {
        try { await browser?.close(); }
        finally { fixture.server.closeAllConnections(); await new Promise(resolve => fixture.server.close(resolve)); }
      }
    }
  }
}
