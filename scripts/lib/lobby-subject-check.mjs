// G8L-211 lobby character framing checks, shared by test-lobby-subject-browser.mjs and test-lobby-subject-mutations.mjs.
// The real index.html/app.js (real chrome from every P1 package) in a real Chromium, the seven sin films replaced by the synthetic
// subject films of scripts/lib/lobby-subject-fixture.mjs: a magenta body on the manifest subject box, a cyan dot on the subject point,
// film.py's shock camera burnt into the frames. Where the body and the dot really land is read back from screenshot pixels taken with
// the chrome hidden; the chrome rectangles are read from the DOM at the same moment. The clock is the video's own (seek, then a
// presented frame); nothing sleeps.
// Rules checked (user 10/29 r1 to r5):
//   phone portrait: the subject point stays still and in the middle 40 to 60 percent of the width through idle and the whole shock
//     segment (the film's own camera is compensated); the body box (late shock and idle) touches no chrome rectangle; the frame is
//     scaled below cover, the same in idle and shock (no push-in); one video only, a blurred poster fills the rest.
//   desktop: object-fit cover. A manifest without subject fields plays on the old focus fit.
// `transform(pathname, text)` lets the mutation test change a served file in memory (nothing is written to the product tree).
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import {createFixture} from '../world-tree-browser-fixture.mjs';
import {IDS, NAMES, WEDNESDAY} from './lobby-film-fixture.mjs';
import {ensureSubjectFilms, installSubjectAssets, subjectManifest, TIMELINE} from './lobby-subject-fixture.mjs';
const require = createRequire(import.meta.url), {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright'), sharp = require('sharp');
const repo = path.resolve(import.meta.dirname, '../..');
const read = r => fs.readFileSync(path.join(repo, r), 'utf8');

export const VIEWPORTS = [
  {name: 'iphone-393x852', width: 393, height: 852, mobile: true, insets: {top: 59, bottom: 34, left: 0, right: 0}},
  {name: 'android-360x640', width: 360, height: 640, mobile: true, insets: {top: 24, bottom: 0, left: 0, right: 0}},
  {name: 'desktop-1440x900', width: 1440, height: 900, mobile: false, insets: null},
];
// Times: idle, then inside the shock segment (hit 5.18, return 7.35). The camera is strongest right after the hit, so the early samples
// only judge where the subject point is; the box checks use the settled ones (after hit + 0.6 s).
const IDLE_T = 2.0, SHOCK_EARLY = [TIMELINE.shockHit + 0.1, TIMELINE.shockHit + 0.35], SHOCK_SETTLED = [TIMELINE.shockHit + 0.9, (TIMELINE.shockHit + TIMELINE.returnAt) / 2, TIMELINE.returnAt - 0.15];
// Visible chrome, named from the design (top bar parts, left control column, right rail, chat icon, more button, bottom bar), not from the product's list.
const UI = '#game > #topBar .glass-pane, #game > #topBar .top-bar-actions button, #game .tabs, #game > .nav-more-button, #chatDockToggle, #lobby .side-rail, #lobby .lobby-controls > :not(.lobby-hint):not(.lobby-menu)';
const CHROME = '#game > #topBar, #game .tabs, #game > .nav-more-button, #chatDock, #chatDockToggle, #lobby .side-rail, #lobby .lobby-controls';
const HIDE_UI = `:is(${CHROME}), :is(${CHROME}) * { visibility: hidden !important; }`;

// Magenta bounding box and cyan centroid of a PNG screenshot.
async function pixels(png) {
  const {data, info} = await sharp(png).raw().toBuffer({resolveWithObject: true});
  let n = 0, x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1, c = 0, cx = 0, cy = 0;
  for (let i = 0; i < data.length; i += info.channels) {
    const r = data[i], g = data[i + 1], b = data[i + 2], px = (i / info.channels) % info.width, py = Math.floor(i / info.channels / info.width);
    if (r > 200 && g < 90 && b > 200) { n++; if (px < x0) x0 = px; if (px > x1) x1 = px; if (py < y0) y0 = py; if (py > y1) y1 = py; }
    else if (r < 90 && g > 200 && b > 200) { c++; cx += px; cy += py; }
  }
  return {body: n > 200 ? {n, left: x0, top: y0, right: x1 + 1, bottom: y1 + 1} : null, dot: c > 8 ? {x: cx / c, y: cy / c} : null};
}
const overlap = (a, r) => Math.max(0, Math.min(a.right, r.right) - Math.max(a.left, r.left)) * Math.max(0, Math.min(a.bottom, r.bottom) - Math.max(a.top, r.top));

export async function runSubjectChecks({transform = (_p, text) => text, viewports = VIEWPORTS, mediaDir = process.env.LOBBY_OUT || path.join(repo, '.local/lobby-subject'), sins = IDS, shotDir = null, onlyOneSin = false, legacy = true} = {}) {
  const films = await ensureSubjectFilms(mediaDir);
  const realPage = {index: read('ops/ro-stack/dashboard/index.html'), registry: read('ops/ro-stack/dashboard/world-tree/registry.generated.mjs')};
  const browser = await chromium.launch({args: ['--autoplay-policy=no-user-gesture-required']});
  const fixture = createFixture({realPage, services: []});
  await new Promise(resolve => fixture.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${fixture.server.address().port}/`;
  const errors = [], evidence = [];
  try {
    const session = async (vp, manifestBody, {noLayout = false} = {}) => {
      const context = await browser.newContext({viewport: {width: vp.width, height: vp.height}, isMobile: vp.mobile, hasTouch: vp.mobile});
      await context.route(/\/(index\.html)?$|\/(lobby-stage\.(mjs|css)|film-stage\.mjs|lobby-npc-registry\.mjs)(\?.*)?$/, async route => {
        const pathname = new URL(route.request().url()).pathname, response = await route.fetch();
        await route.fulfill({response, body: transform(pathname, await response.text())});
      });
      if (noLayout) await context.route('**/lobby-showcase-layout.json', route => route.fulfill({status: 404, body: ''}));
      await installSubjectAssets(context, films, manifestBody ? {manifestBody} : {});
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
    const choose = async (page, id) => {
      if (await page.locator('.lobby-menu').isHidden()) await page.locator('.lobby-switch').click();
      await page.locator('.lobby-menu button', {hasText: new RegExp('^' + NAMES[IDS.indexOf(id)] + '$')}).click();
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
      const dom = await page.evaluate(sel => {
        const rects = [...document.querySelectorAll(sel)].map(e => e.getBoundingClientRect()).filter(r => r.width > 0 && r.height > 0).map(r => ({left: r.left, top: r.top, right: r.right, bottom: r.bottom}));
        const v = document.querySelector('.lobby-stage video.lobby-film').getBoundingClientRect();
        return {rects, video: {w: v.width, h: v.height, style: document.querySelector('.lobby-stage video.lobby-film').style.cssText.slice(-150)}, top: Math.max(0, ...[...document.querySelectorAll('#game > #topBar .glass-pane')].map(e => e.getBoundingClientRect().bottom)), bottom: document.querySelector('#game .tabs').getBoundingClientRect().top};
      }, UI);
      await page.addStyleTag({content: HIDE_UI}).then(h => h.evaluate(e => { e.id = 'hide-ui'; }));
      const png = await page.screenshot();
      if (shotDir) { fs.mkdirSync(shotDir, {recursive: true}); fs.writeFileSync(path.join(shotDir, `${label.replace(/[^a-z0-9.=-]+/gi, "_")}.png`), png); }
      const found = await pixels(png);
      await page.evaluate(() => document.getElementById('hide-ui').remove());
      assert.ok(found.body && found.dot, `${label}: the body and the subject point are on the screen`);
      return {...found, ...dom, t, label: label + ' (frame ' + parked.shown.toFixed(2) + ')'};
    };

    for (const vp of viewports) {
      const phone = vp.width < 600;
      const {context, page} = await session(vp, subjectManifest());
      for (const sin of onlyOneSin ? sins.slice(0, 1) : sins) {
        await choose(page, sin);
        const shots = {};
        const take = async (name, t) => { shots[name] = await sample(page, `${vp.name} ${sin} ${name} t=${t}`, t); return shots[name]; };
        const idle = await take('idle', IDLE_T);
        const early = [], settled = [];
        for (const t of SHOCK_EARLY) early.push(await take('shock t=' + t.toFixed(2), t));
        for (const t of SHOCK_SETTLED) settled.push(await take('shock t=' + t.toFixed(2), t));
        const label = `${vp.name} ${sin}`;
        if (phone) {
          const W = vp.width;
          // 1. The subject point is in the middle 40 to 60 percent of the width and inside the clear height, in idle and in every shock sample.
          for (const s of [idle, ...early, ...settled]) {
            assert.ok(s.dot.x >= W * 0.4 && s.dot.x <= W * 0.6, `${s.label}: subject x ${s.dot.x.toFixed(1)} (${s.video.style}) is not in ${W * 0.4}..${W * 0.6}`);
            assert.ok(s.dot.y > s.top && s.dot.y < s.bottom, `${s.label}: subject y ${s.dot.y.toFixed(1)} is not between the top bar (${s.top}) and the bottom bar (${s.bottom})`);
          }
          // 2. The film's own camera pushes in and shakes right after the hit; the frame compensates, so the point does not move.
          for (const s of [...early, ...settled]) {
            const first = settled[0];
            assert.ok(Math.abs(s.dot.x - first.dot.x) <= 2 && Math.abs(s.dot.y - first.dot.y) <= 2, `${s.label}: subject moved (${s.dot.x.toFixed(1)}, ${s.dot.y.toFixed(1)}) vs (${first.dot.x.toFixed(1)}, ${first.dot.y.toFixed(1)}) after the hit`);
          }
          // 3. The body box (idle and settled shock) is clear of every chrome rectangle.
          for (const s of [idle, ...settled]) {
            for (const r of s.rects) assert.equal(overlap(s.body, r), 0, `${s.label}: chrome rect ${JSON.stringify(r)} covers the body ${JSON.stringify(s.body)} (${s.video.style})`);
          }
          // 4. One scale for idle and shock (no push-in), smaller than cover.
          const cover = Math.max(vp.width / 1280, vp.height / 720) * 1280;
          for (const s of [idle, ...early, ...settled]) assert.ok(Math.abs(s.video.w - idle.video.w) < 0.5, `${s.label}: frame width ${s.video.w} differs from idle ${idle.video.w} (push-in)`);
          assert.ok(idle.video.w < cover - 1, `${label}: frame width ${idle.video.w} is not below the cover width ${cover}`);
          // 5. Blurred poster, one video, no bare edge.
          const fill = await page.evaluate(() => {
            const b = document.querySelector('.lobby-stage .lobby-backdrop'), r = b?.getBoundingClientRect(), cs = b && getComputedStyle(b);
            return {videos: document.querySelectorAll('.lobby-stage video').length, backdrops: document.querySelectorAll('.lobby-stage .lobby-backdrop').length, filter: cs?.filter, image: cs?.backgroundImage, display: cs?.display, covers: !!r && r.left <= 0 && r.top <= 0 && r.right >= innerWidth && r.bottom >= innerHeight, poster: document.querySelector('.lobby-stage video.lobby-film').getAttribute('poster')};
          });
          assert.equal(fill.videos, 1, `${label}: exactly one video element on the stage`);
          assert.equal(fill.backdrops, 1, `${label}: one blurred backdrop`);
          assert.match(fill.filter, /blur\(/, `${label}: the backdrop is blurred`);
          assert.ok(fill.image.includes(fill.poster), `${label}: the backdrop is the same film's poster (${fill.image} vs ${fill.poster})`);
          assert.ok(fill.display !== 'none' && fill.covers, `${label}: the backdrop is shown and covers the screen`);
          evidence.push({view: vp.name, sin, point: idle.dot, frameW: Math.round(idle.video.w), bodyW: idle.body.right - idle.body.left, settledBody: settled.map(s => [s.body.left, s.body.top, s.body.right, s.body.bottom])});
        } else {
          // Desktop keeps the cover fit: the video fills the screen with object-fit cover and nothing is sized by hand.
          const probe = await page.evaluate(() => { const v = document.querySelector('.lobby-stage video.lobby-film'), r = v.getBoundingClientRect(), b = document.querySelector('.lobby-stage .lobby-backdrop'); return {w: r.width, h: r.height, fit: getComputedStyle(v).objectFit, width: v.style.width, backdrop: b ? getComputedStyle(b).display : 'none'}; });
          assert.deepEqual([probe.w, probe.h, probe.fit, probe.width, probe.backdrop], [vp.width, vp.height, 'cover', '', 'none'], `${label}: desktop keeps the cover fit`);
          for (const s of [idle, ...early, ...settled]) assert.ok(Math.abs(s.video.w - vp.width) < 0.5, `${s.label}: desktop frame is the screen`);
        }
        if (shotDir) await fs.promises.mkdir(shotDir, {recursive: true});
      }
      await context.close();
    }

    if (legacy) {
      // Without a layout (file missing) the sins play on the old focus fit: no sizing by hand, no backdrop, still centred.
      const vp = VIEWPORTS[0], {context, page} = await session(vp, subjectManifest(), {noLayout: true});
      await choose(page, 'envy');
      await park(page, IDLE_T);
      const old = await page.evaluate(() => { const v = document.querySelector('.lobby-stage video.lobby-film'); return {width: v.style.width, objectPosition: v.style.objectPosition, backdrops: document.querySelectorAll('.lobby-backdrop').length}; });
      assert.deepEqual([old.width, old.backdrops], ['', 0], 'no layout keeps the focus fit');
      assert.match(old.objectPosition, /%/, 'and still centres on the focus point');
      await context.close();
    }
    assert.deepEqual(errors, [], 'no page errors');
    return {evidence};
  } finally {
    await browser.close(); fixture.server.close();
  }
}
