// Portrait lobby films on the real page in a real Chromium; only the private media is a stand-in (720x1246, 19 s, scripts/lib/lobby-film-fixture.mjs). What the player sees is read from
// screenshot pixels (red squares in the frame's corners, a magenta face, green regions) next to the element rectangles, so the fit is checked against the picture, not the product's arithmetic.
// Each negative control breaks one line of a served file in memory (never in the product tree) and the same check must go red. Every wait is a bounded condition on the page.
import assert from 'node:assert/strict';
import path from 'node:path';
import {createRequire} from 'node:module';
import {beforeAll, describe, it} from 'vitest';
import {ensurePortraitFilm, PORTRAIT_TIMELINE as T} from '../../scripts/lib/lobby-film-fixture.mjs';
import {ensureReactionMedia, HIDE_UI, manifestWith, park, showcaseChoice, withReactionLobby} from '../../scripts/lib/lobby-reaction-check.mjs';

type Page = import('playwright').Page;
type Vp = {name: string; width: number; height: number; mobile: boolean; insets: {top: number; bottom: number; left: number; right: number} | null};
const sharp = createRequire(import.meta.url)('sharp');
const dir = process.env.LOBBY_OUT || path.resolve(import.meta.dirname, '../../.local/lobby-portrait');
const ceiling = 180000;
const WIDE: Vp = {name: 'desktop-1280x720', width: 1280, height: 720, mobile: false, insets: null};
const TALL: Vp = {name: 'phone-390x844', width: 390, height: 844, mobile: true, insets: {top: 59, bottom: 34, left: 0, right: 0}};
const ID = 'draconia:v4', SAVED = showcaseChoice(ID);
const CHEST = [0.3, 0.38, 0.5, 0.46], HIP = [0.45, 0.6, 0.7, 0.74], EDGE = [0, 0.85, 0.2, 0.93];
const FACE = {idle: [0.45, 0.3], shock: [0.55, 0.28]};
const box = ([x, y]: number[]) => [x - 0.02, y - 0.02, x + 0.02, y + 0.02];
const CLIPS = ['npcs/a/wobble-bust-shy.mp4', 'npcs/b/wobble-bust-shy.mp4', 'npcs/c/wobble-bust-shy.mp4'];
const VIDEO = 'npcs/makeup-v4/anim.mp4';
const portraitManifest = (extra: Record<string, unknown> = {}) => {
  const base = manifestWith();
  return {...base, npcs: base.npcs.map(npc => npc.id !== ID ? npc : {...npc, ...extra, timeline: T, idleFocus: FACE.idle, shockFocus: FACE.shock, reactions: [CHEST, HIP, EDGE].map((region, i) => ({clip: CLIPS[i], region, startAt: 0}))})};
};
type LayoutLike = {npcs: Record<string, unknown>};
const portraitLayout = (cutout?: string) => (layout: LayoutLike) => { layout.npcs[ID] = {idle: {face: box(FACE.idle)}, shock: {face: box(FACE.shock)}, ...(cutout ? {shockCutout: cutout} : {})}; };
let media: Awaited<ReturnType<typeof ensureReactionMedia>>, film1080: Buffer;
beforeAll(async () => {
  const [{film, poster}, {clip}, large] = await Promise.all([ensurePortraitFilm(dir, {regions: [CHEST, HIP, EDGE], face: FACE}), ensureReactionMedia(dir, {}), ensurePortraitFilm(dir, {width: 1080, height: 1870, regions: [CHEST, HIP, EDGE], face: FACE})]);
  media = {films: {[VIDEO]: film}, clip, poster} as typeof media;
  film1080 = large.film;
}, ceiling);
type Options = {vp?: Vp; transform?: (pathname: string, text: string) => string; cutout?: string; extra?: Record<string, unknown>; film?: Buffer};
const lobby = (check: (ctx: {page: Page}) => Promise<void>, {vp = WIDE, transform, cutout, extra, film}: Options = {}) =>
  withReactionLobby(async ({page}: {page: Page}) => {
    // LOBBY_CPU_THROTTLE: the timing proof before delivery runs these checks with the page's CPU slowed down (CDP, no load on the machine).
    if (process.env.LOBBY_CPU_THROTTLE) await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', {rate: Number(process.env.LOBBY_CPU_THROTTLE)});
    await page.waitForFunction(id => document.querySelector<HTMLVideoElement>('.lobby-stage video.lobby-film:not(.lobby-film-reaction)')?.dataset.film === id, ID);
    await page.waitForFunction(() => [...document.querySelectorAll<HTMLVideoElement>('.lobby-stage video.lobby-film-reaction')].every(clip => clip.readyState >= 1));
    await check({page});
  }, {vp, manifest: portraitManifest(extra), saved: SAVED, media: film ? {...media, films: {[VIDEO]: film}} as typeof media : media, layoutPatch: portraitLayout(cutout), mediaDir: dir, ...(transform ? {transform} : {})});

const FILM = '.lobby-stage video.lobby-film:not(.lobby-film-reaction)';
type Rect = {left: number; top: number; width: number; height: number};
const rectOf = (page: Page, selector: string) => page.evaluate(s => { const r = document.querySelector(s)!.getBoundingClientRect(); return {left: r.left, top: r.top, width: r.width, height: r.height}; }, selector) as Promise<Rect>;
const near = (a: Rect, b: Rect, tolerance: number, label: string) => {
  for (const key of ['left', 'top', 'width', 'height'] as const) assert.ok(Math.abs(a[key] - b[key]) <= tolerance, `${label}: ${key} ${a[key]} vs ${b[key]}`);
};
// The screenshot with the UI out of the way: the bounding box and centre of one colour.
async function pixels(page: Page) {
  const style = await page.addStyleTag({content: HIDE_UI});
  const png = await page.screenshot();
  await style.evaluate((node: Element) => node.remove());
  const {data, info} = await sharp(png).raw().toBuffer({resolveWithObject: true});
  const find = ([r, g, b]: number[], tolerance = 50) => {
    let n = 0, x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1, sx = 0, sy = 0;
    for (let i = 0, p = 0; i < data.length; i += info.channels, p++) {
      if (Math.abs(data[i] - r) >= tolerance || Math.abs(data[i + 1] - g) >= tolerance || Math.abs(data[i + 2] - b) >= tolerance) continue;
      const x = p % info.width, y = Math.floor(p / info.width);
      n++; sx += x; sy += y; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    return n < 20 ? null : {n, left: x0, top: y0, right: x1 + 1, bottom: y1 + 1, cx: sx / n, cy: sy / n};
  };
  return {find};
}
// The quake moves the whole stage for 0.6 s after a jump over the hit frame; rectangles are read after it.
const quakeOver = (page: Page) => page.waitForFunction(() => !document.querySelector('.lobby-stage')!.classList.contains('lobby-quake'));
// What a tap on these visible-looking keys reaches while the UI is hidden: the stage, not the key.
const tapsReachStage = async (page: Page) => {
  const hits = await page.evaluate(() => ['.lobby-show', '#game .tabs button'].map(selector => {
    const r = document.querySelector(selector)!.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return selector + ' -> ' + (hit?.closest('.lobby-stage') ? 'stage' : hit?.tagName + '#' + hit?.id + '.' + hit?.className);
  }));
  assert.deepEqual(hits.filter(hit => !hit.endsWith('stage')), [], 'a hidden button takes no tap');
  return true;
};
const RED = [255, 0, 0], MAGENTA = [255, 0, 255];
const seen = (found: ReturnType<Awaited<ReturnType<typeof pixels>>['find']>, label: string) => { assert.ok(found, label); return found; };

// Whole frame: the element is the frame's rectangle, its four corners are all on the screen, and nothing sharp of the film is on the sides, which a blurred canvas of the same film fills.
async function checkWhole(page: Page, vp: Vp) {
  await page.emulateMedia({reducedMotion: 'no-preference'});
  for (const time of [1, 3, 9]) {   // the breathing, at its largest at a quarter of the idle part: never cropped
    await park(page, time);
    await page.waitForFunction(selector => document.querySelector<HTMLVideoElement>(selector)!.style.transform !== '', FILM);
    const r = await rectOf(page, FILM);
    assert.ok(r.top >= -0.5 && r.top + r.height <= vp.height + 0.5 && r.left >= 0 && r.left + r.width <= vp.width, `whole at ${time} s with the camera on: ${JSON.stringify(r)}`);
  }
  await page.emulateMedia({reducedMotion: 'reduce'});
  await page.waitForFunction(selector => document.querySelector<HTMLVideoElement>(selector)!.style.transform === '', FILM);
  await park(page, 2);
  const want = {left: (vp.width - vp.height * 720 / 1246) / 2, top: 0, width: vp.height * 720 / 1246, height: vp.height};
  near(await rectOf(page, FILM), want, 0.5, 'the film is the whole frame, centred');
  const red = seen((await pixels(page)).find(RED), 'corner marks');
  assert.ok(Math.abs(red.left - want.left) <= 3 && Math.abs(red.right - want.left - want.width) <= 3 && red.top <= 3 && red.bottom >= vp.height - 3, `all four corners on screen: ${JSON.stringify(red)}`);
  const side = await page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>('.lobby-stage > canvas.lobby-film-backdrop')!, r = c.getBoundingClientRect(), s = getComputedStyle(c);
    const a = c.getContext('2d')!.getImageData(c.width >> 1, c.height >> 1, 1, 1).data[3];
    return {left: r.left, right: r.right, top: r.top, bottom: r.bottom, filter: s.filter, display: s.display, alpha: a, vw: innerWidth, vh: innerHeight, before: c.nextElementSibling?.matches('video.lobby-film')};
  });
  assert.ok(side.left <= 0 && side.top <= 0 && side.right >= side.vw && side.bottom >= side.vh, 'the blur layer fills the screen: ' + JSON.stringify(side));
  assert.match(side.filter, /blur\(/); assert.match(side.filter, /brightness\(/);
  assert.notEqual(side.display, 'none');
  assert.equal(side.alpha, 255, 'the film has been drawn into it');
  assert.equal(side.before, true, 'it lies behind the film');
}
// Cover with the face in the middle, idle and shock: the frame overflows sideways, so two corners or fewer are on the screen.
async function checkCover(page: Page, vp: Vp) {
  await page.emulateMedia({reducedMotion: 'reduce'});
  for (const [time, label] of [[2, 'idle'], [15, 'shock']] as Array<[number, string]>) {
    await park(page, time);
    await quakeOver(page);
    near(await rectOf(page, FILM), {left: 0, top: 0, width: vp.width, height: vp.height}, 0.5, 'the film fills the stage');
    assert.equal(await page.evaluate(s => getComputedStyle(document.querySelector(s)!).objectFit, FILM), 'cover');
    const face = seen((await pixels(page)).find(MAGENTA), 'face');
    assert.ok(Math.abs(face.cx - vp.width / 2) <= 3, `${label}: the face is in the middle: ${face.cx}`);
    await page.waitForFunction(() => document.querySelector<HTMLElement>('.lobby-film-flash')!.style.opacity !== '1');
  }
  assert.equal(await page.locator('.lobby-stage > canvas.lobby-film-backdrop:visible').count(), 0, 'no blur layer');
  await page.emulateMedia({reducedMotion: 'no-preference'});
}

describe('fit', () => {
  it('1280x720: whole frame, centred, the sides are the blur layer', async () => { await lobby(({page}) => checkWhole(page, WIDE)); }, ceiling);
  it('844x390 (a phone on its side): whole frame too', async () => { const vp = {...TALL, width: 844, height: 390, insets: null}; await lobby(({page}) => checkWhole(page, vp), {vp}); }, ceiling);
  it('390x844 (safe area 59/34): cover, the face in the middle, no blur layer', async () => { await lobby(({page}) => checkCover(page, TALL), {vp: TALL}); }, ceiling);
  it('a turn switches at once, both ways', async () => {
    await lobby(async ({page}) => {
      await checkWhole(page, WIDE);
      await page.setViewportSize({width: TALL.width, height: TALL.height});
      await page.waitForFunction(s => document.querySelector<HTMLVideoElement>(s)!.style.width === '', FILM);
      await checkCover(page, {...TALL});
      await page.setViewportSize({width: WIDE.width, height: WIDE.height});
      await page.waitForFunction(s => document.querySelector<HTMLVideoElement>(s)!.style.width !== '', FILM);
      await checkWhole(page, WIDE);
    });
  }, ceiling);
  it('a landscape film keeps cover on the same wide screen: no blur layer, no flash, no hidden UI', async () => {
    await withReactionLobby(async ({page}: {page: Page}) => {
      await park(page, 5.3);
      assert.equal(await page.locator('.lobby-stage > canvas, .lobby-stage > .lobby-film-flash').count(), 0);
      assert.deepEqual(await page.evaluate(() => ['lobby-shock-hide', 'lobby-shock-fade'].filter(name => document.body.classList.contains(name))), [], 'no hide, and the old fade length');
      assert.equal(await page.evaluate(s => document.querySelector<HTMLVideoElement>(s)!.style.transform, FILM), '');
      near(await rectOf(page, FILM), {left: 0, top: 0, width: 1440, height: 900}, 0.5, 'fills the stage');
    }, {saved: SAVED, mediaDir: dir});
  }, ceiling);
});

describe('the cutout lies on the frame in both fits (at most 1 px)', () => {
  const frameOf = (page: Page) => page.evaluate(s => {
    const v = document.querySelector<HTMLVideoElement>(s)!, r = v.getBoundingClientRect(), k = Math.max(r.width / v.videoWidth, r.height / v.videoHeight), w = v.videoWidth * k, h = v.videoHeight * k;
    const [px, py] = v.style.objectPosition.split(' ').map(parseFloat);
    return {left: r.left + (r.width - w) * px / 100, top: r.top + (r.height - h) * py / 100, width: w, height: h};
  }, FILM) as Promise<Rect>;
  const placed = (page: Page) => page.evaluate(() => { const c = document.querySelector<HTMLImageElement>('.lobby-cutout')!; return {left: parseFloat(c.style.left), top: parseFloat(c.style.top), width: parseFloat(c.style.width), height: parseFloat(c.style.height), hidden: c.hidden, transform: c.style.transform}; });
  const check = async (page: Page) => {
    await park(page, 15);
    await page.waitForFunction(() => { const c = document.querySelector<HTMLImageElement>('.lobby-cutout'); return !!c && !c.hidden; });
    const front = await placed(page);
    near(front, await frameOf(page), 1, 'cutout on the frame');
    assert.equal(await page.evaluate(s => document.querySelector<HTMLVideoElement>(s)!.style.transform, FILM), '', 'a film with a cutout gets no stage camera');
    assert.equal(await page.evaluate(() => document.body.classList.contains('lobby-shock-hide')), false, 'and keeps its UI');
    assert.match(front.transform, /scale/);
  };
  it('1280x720 (whole frame)', async () => { await lobby(({page}) => check(page), {cutout: 'npcs/x/cut.png'}); }, ceiling);
  it('390x844 (cover)', async () => { await lobby(({page}) => check(page), {vp: TALL, cutout: 'npcs/x/cut.png'}); }, ceiling);
  it('after a turn', async () => {
    await lobby(async ({page}) => {
      await check(page);
      await page.setViewportSize({width: TALL.width, height: TALL.height});
      await page.waitForFunction(s => document.querySelector<HTMLVideoElement>(s)!.style.width === '', FILM);
      await park(page, 15.5);
      await page.waitForFunction(() => Math.abs(parseFloat(document.querySelector<HTMLImageElement>('.lobby-cutout')!.style.height) - innerHeight) < 1);
      near(await placed(page), await frameOf(page), 1, 'cutout on the frame after the turn');
    }, {cutout: 'npcs/x/cut.png'});
  }, ceiling);
});

const reactionSrc = (page: Page) => page.evaluate(() => document.querySelector<HTMLVideoElement>('.lobby-stage video.lobby-film-reaction.is-on')?.getAttribute('src') ?? null);
const reacting = (page: Page) => page.evaluate(() => document.querySelector<HTMLElement>('.lobby-stage')!.dataset.lobbyReaction ?? null);
const filmTime = (page: Page) => page.evaluate(s => document.querySelector<HTMLVideoElement>(s)!.currentTime, FILM);
// The shared endClip seeks the first clip of the page; with two regions the one playing may be another, which would then play its whole length into that helper's wait.
const endClip = async (page: Page) => {
  if (!await page.evaluate(() => !!document.querySelector<HTMLElement>('.lobby-stage')!.dataset.lobbyReaction)) return;
  await page.waitForFunction(() => !!document.querySelector('.lobby-stage video.lobby-film-reaction.is-on'));
  await page.evaluate(() => { const clip = document.querySelector<HTMLVideoElement>('.lobby-stage video.lobby-film-reaction.is-on')!; clip.currentTime = Math.max(0, clip.duration - 0.3); });
  await page.waitForFunction(() => !document.querySelector<HTMLElement>('.lobby-stage')!.dataset.lobbyReaction, null, {timeout: 6000});
};
const waitOn = (page: Page, clip: string) => page.waitForFunction(end => document.querySelector('.lobby-stage video.lobby-film-reaction.is-on')?.getAttribute('src')?.endsWith(end) ?? false, clip);
// Screen rectangles of the two green regions, from the pixels: the chest is the upper one.
async function regions(page: Page) {
  await park(page, 2);
  const style = await page.addStyleTag({content: HIDE_UI});
  const png = await page.screenshot();
  await style.evaluate((node: Element) => node.remove());
  const {data, info} = await sharp(png).raw().toBuffer({resolveWithObject: true});
  const row = (y: number) => {
    let n = 0, sx = 0;
    for (let x = 0; x < info.width; x++) { const i = (y * info.width + x) * info.channels; if (data[i] < 60 && data[i + 1] > 200 && data[i + 2] < 60) { n++; sx += x; } }
    return n > 10 ? sx / n : null;
  };
  const rows = Array.from({length: info.height}, (_, y) => row(y));
  const bands: Array<{top: number; bottom: number; x: number}> = [];
  rows.forEach((x, y) => { if (x === null) return; const last = bands.at(-1); if (last && last.bottom === y) last.bottom = y + 1; else bands.push({top: y, bottom: y + 1, x}); });
  return bands.map(b => [b.x, (b.top + b.bottom) / 2]);
}
const tapShock = async (page: Page, x: number, y: number) => {
  await page.clock.fastForward(5001);   // past the shock click cooldown
  await page.mouse.click(x, y);
  assert.equal(await reacting(page), null, 'no reaction');
  const t = await filmTime(page);
  assert.ok(t >= T.shockAt && t < T.shockAt + 1, `it shocks: ${t}`);
};

describe('idlePan (0.65): the idle part is framed there, the shock face is centred, a tap uses the same framing', () => {
  const pan = 0.65, FRAME_W = 844 * 720 / 1246;
  const framing = async (page: Page) => {
    await page.emulateMedia({reducedMotion: 'reduce'});
    await park(page, 2);
    const idle = seen((await pixels(page)).find(MAGENTA), 'the idle face');
    assert.ok(Math.abs(idle.cx - ((390 - FRAME_W) * pan + FACE.idle[0] * FRAME_W)) <= 3, `the idle face is where the pan puts it: ${idle.cx}`);
    await park(page, T.idleEnd + 1);
    assert.ok(Math.abs(seen((await pixels(page)).find(MAGENTA), 'the greeting face').cx - idle.cx) <= 2, 'the greeting has the same framing');
    await park(page, T.shockHit + 1);
    assert.ok(Math.abs(seen((await pixels(page)).find(MAGENTA), 'the shock face').cx - 195) <= 3, 'the shock face is in the middle');
    await page.emulateMedia({reducedMotion: 'no-preference'});
  };
  it('390x844', async () => { await lobby(({page}) => framing(page), {vp: TALL, extra: {idlePan: pan}}); }, ceiling);
  it('a tap on the chest as framed reacts; beside it, the shock', async () => {
    await lobby(async ({page}) => {
      const [chest] = await regions(page);
      await page.mouse.click(chest[0], chest[1]);
      await waitOn(page, CLIPS[0]);
      near(await rectOf(page, '.lobby-stage video.lobby-film-reaction.is-on'), await rectOf(page, FILM), 0.5, 'clip on the film');
      await endClip(page);
      await park(page, 2);
      await tapShock(page, chest[0], chest[1] + 60);
    }, {vp: TALL, extra: {idlePan: pan}});
  }, ceiling);
});

describe('a window over the lobby (#552): the list open across shockAt', () => {
  const crossing = async (page: Page) => {
    await page.locator('.lobby-show').click();
    await page.locator('.lobby-flyout:not([hidden])').waitFor();
    await page.evaluate(([selector, start]) => {
      const v = document.querySelector<HTMLVideoElement>(selector as string)!, flash = document.querySelector<HTMLElement>('.lobby-film-flash')!;
      const log = {hidden: 0, back: 0, scale: 0, flash: 0, wrapped: false};
      let last = 0;
      const sample = () => {
        if (document.body.classList.contains('lobby-shock-hide')) log.hidden++;
        if (document.body.classList.contains('lobby-shock-back')) log.back++;
        const t = getComputedStyle(v).transform;
        log.scale = Math.max(log.scale, t === 'none' ? 1 : new DOMMatrix(t).a);
        log.flash = Math.max(log.flash, +getComputedStyle(flash).opacity);
        if (v.currentTime < last - 1) log.wrapped = true;
        last = v.currentTime;
        requestAnimationFrame(sample);
      };
      (window as unknown as {crossing: typeof log}).crossing = log;
      v.currentTime = start as number;
      void v.play();
      requestAnimationFrame(sample);
    }, [FILM, T.shockAt - 0.8] as const);
    await page.waitForFunction(() => (window as unknown as {crossing: {wrapped: boolean}}).crossing.wrapped, null, {timeout: 15000});
    const log = await page.evaluate(() => (window as unknown as {crossing: Record<string, number>}).crossing);
    assert.equal(log.hidden, 0, 'the UI never hid');
    assert.equal(log.back, 0, 'the UI never stepped back');
    assert.ok(log.scale < 1.04, `no zoom beyond the breathing: ${log.scale}`);
    assert.equal(log.flash, 0, 'no flash');
  };
  it('the film turns back before the shock, with nothing of it shown', async () => { await lobby(({page}) => crossing(page), {vp: TALL}); }, ceiling);
  it('negative control: without the gate the same check goes red', async () => {
    await assert.rejects(lobby(({page}) => crossing(page), {vp: TALL, transform: (pathname, text) => pathname === '/lobby-stage.mjs' ? text.replace('{ canShock, onShockWindow:', '{ onShockWindow:') : text}),
      (error: unknown) => error instanceof assert.AssertionError || (error instanceof Error && /Timeout|waitForFunction/.test(error.message)));
  }, ceiling);
});

describe('reactions', () => {
  const twoRegions = async (page: Page) => {
    const [chest, hip] = await regions(page);
    await page.mouse.click(chest[0], chest[1]);
    await waitOn(page, CLIPS[0]);
    assert.ok((await reactionSrc(page))!.endsWith(CLIPS[0]), 'the chest plays the chest clip');
    await endClip(page);
    await park(page, 2);
    await page.mouse.click(hip[0], hip[1]);
    await waitOn(page, CLIPS[1]);
    assert.ok((await reactionSrc(page))!.endsWith(CLIPS[1]), 'the hip plays the hip clip');
    await endClip(page);
    await park(page, 2);
    await tapShock(page, chest[0] + 2, (chest[1] + hip[1]) / 2);   // between the two regions
  };
  it('two regions, each its own clip, outside goes to the shock: 390x844', async () => { await lobby(({page}) => twoRegions(page), {vp: TALL}); }, ceiling);
  it('the same on 1280x720', async () => { await lobby(({page}) => twoRegions(page)); }, ceiling);
  it('whole frame: the clip has the film\'s place and size, the blur layer keeps the paused film\'s frame', async () => {
    await lobby(async ({page}) => {
      const [chest] = await regions(page);
      await page.evaluate(s => document.querySelector<HTMLVideoElement>(s)!.play(), FILM);
      await page.mouse.click(chest[0], chest[1]);
      await waitOn(page, CLIPS[0]);
      near(await rectOf(page, '.lobby-stage video.lobby-film-reaction.is-on'), await rectOf(page, FILM), 0.5, 'clip on the film');
      const read = () => page.evaluate(() => { const c = document.querySelector<HTMLCanvasElement>('canvas.lobby-film-backdrop')!; return c.toDataURL(); });
      const before = await read(), clipAt = await page.evaluate(() => document.querySelector<HTMLVideoElement>('video.lobby-film-reaction.is-on')!.currentTime);
      await page.waitForFunction(at => document.querySelector<HTMLVideoElement>('video.lobby-film-reaction.is-on')!.currentTime > at + 0.3, clipAt);
      assert.equal(await read(), before, 'the blur layer holds still while the clip plays');
      assert.equal(await page.evaluate(s => document.querySelector<HTMLVideoElement>(s)!.paused, FILM), true);
      await endClip(page);
      await park(page, 15);
      await page.waitForFunction(old => document.querySelector<HTMLCanvasElement>('canvas.lobby-film-backdrop')!.toDataURL() !== old, before);
    });
  }, ceiling);
  it('a tap on the blur beside a region at the frame edge is not on the frame; just inside it is', async () => {
    await lobby(async ({page}) => {
      const all = await regions(page), edge = all.at(-1)!, film = await rectOf(page, FILM);
      await park(page, 2);
      await tapShock(page, film.left - 6, edge[1]);
      await park(page, 2);
      await page.mouse.click(film.left + 6, edge[1]);
      await waitOn(page, CLIPS[2]);
    });
  }, ceiling);
  it('the greeting (idleEnd to shockAt): a tap on the chest is the shock, before idleEnd it is the reaction', async () => {
    await lobby(async ({page}) => {
      const [chest] = await regions(page);
      await park(page, T.idleEnd + 2);
      await tapShock(page, chest[0], chest[1]);
      await park(page, T.idleEnd - 0.5);
      await page.mouse.click(chest[0], chest[1]);
      await waitOn(page, CLIPS[0]);
    }, {vp: TALL});
  }, ceiling);
});

describe('the shock of a portrait film without a cutout', () => {
  const scaleOf = (page: Page) => page.evaluate(s => { const t = getComputedStyle(document.querySelector(s)!).transform; return t === 'none' ? 1 : new DOMMatrix(t).a; }, FILM);
  const uiOpacity = (page: Page) => page.evaluate(() => +getComputedStyle(document.querySelector('#game .tabs')!).opacity);
  const flashOf = (page: Page) => page.evaluate(() => +getComputedStyle(document.querySelector('.lobby-film-flash')!).opacity);
  const watchQuake = (page: Page) => page.evaluate(() => {
    const scene = document.querySelector('.lobby-stage')!, seen = [] as string[];
    (window as unknown as {quakes: string[]}).quakes = seen;
    new MutationObserver(() => { if (scene.classList.contains('lobby-quake')) seen.push(getComputedStyle(scene).animationName); }).observe(scene, {attributes: true, attributeFilter: ['class']});
  });
  const waitScale = (page: Page, above: number) => page.waitForFunction(([s, v]) => { const t = getComputedStyle(document.querySelector(s as string)!).transform; return t !== 'none' && new DOMMatrix(t).a > (v as number); }, [FILM, above] as const);
  const flow = async (page: Page) => {
    await watchQuake(page);
    await park(page, 11);
    assert.equal(await uiOpacity(page), 1, 'the UI is there in the idle part');
    assert.ok(await scaleOf(page) < 1.033, 'only the breathing');
    await park(page, T.shockAt + 0.1);
    await page.waitForFunction(selector => /scale/.test(document.querySelector<HTMLVideoElement>(selector)!.style.transform), FILM);
    const push = await scaleOf(page);
    assert.ok(push <= 1.08, `the push-in stays within 8%: ${push}`);
    await page.waitForFunction(() => document.body.classList.contains('lobby-shock-back'));
    assert.deepEqual(await page.evaluate(() => ['lobby-shock-hide', 'lobby-shock-fade'].filter(name => document.body.classList.contains(name))), [], 'the UI steps back before the hit, not hidden yet, the old fade length');
    await park(page, T.shockHit);
    await waitScale(page, 1.15);
    const hit = await scaleOf(page);
    assert.ok(hit > 1.2 && hit < 1.28, `the punch over the drift: ${hit}`);
    const fxDrawn = await page.evaluate(() => { const c = document.querySelector<HTMLCanvasElement>('canvas.lobby-film-fx')!, d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n; });
    assert.ok(fxDrawn > 500, `the rays and the burst are on the canvas: ${fxDrawn} px`);
    assert.ok(await flashOf(page) > 0.8, 'the flash is up');
    await page.waitForFunction(() => document.body.classList.contains('lobby-shock-hide') && +getComputedStyle(document.querySelector('#game .tabs')!).opacity === 0);
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#game .tabs')!).transitionDuration.split(', ').at(-1)), '0.12s', 'the fade out is RECEDE_IN');
    assert.equal(await tapsReachStage(page), true, 'a hidden button takes no tap');
    await page.waitForFunction(() => (window as unknown as {quakes: string[]}).quakes.length > 0);
    assert.equal((await page.evaluate(() => (window as unknown as {quakes: string[]}).quakes))[0], 'lobby-impact-quake', 'the quake runs');
    await park(page, T.shockHit + 0.6);
    await page.waitForFunction(() => +getComputedStyle(document.querySelector('.lobby-film-flash')!).opacity === 0);
    assert.ok(await scaleOf(page) < hit - 0.1, 'the punch has decayed');
    await park(page, T.returnAt + 0.1);
    await page.waitForFunction(() => !document.body.classList.contains('lobby-shock-hide') && !document.body.classList.contains('lobby-shock-back') && +getComputedStyle(document.querySelector('#game .tabs')!).opacity === 1);
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#game .tabs')!).transitionDuration.split(', ').at(-1)), '0.2s', 'the fade back is RECEDE_OUT');
    await park(page, T.returnAt + 0.7);
    await page.waitForFunction(selector => { const t = getComputedStyle(document.querySelector(selector)!).transform; return t !== 'none' && new DOMMatrix(t).a <= 1.021; }, FILM);
  };
  it('390x844: UI hidden from hit to return, push-in, punch that decays, flash, quake', async () => { await lobby(({page}) => flow(page), {vp: TALL}); }, ceiling);
  it('1280x720 (whole frame): the same, and the blur layer does not move with the film', async () => {
    await lobby(async ({page}) => {
      const still = await rectOf(page, 'canvas.lobby-film-backdrop');
      await flow(page);
      await quakeOver(page);
      near(await rectOf(page, 'canvas.lobby-film-backdrop'), still, 0.5, 'the blur layer stays');
    });
  }, ceiling);
  it('reduced motion: the UI still hides; no scale, no flash, no quake', async () => {
    await lobby(async ({page}) => {
      await page.emulateMedia({reducedMotion: 'reduce'});
      await watchQuake(page);
      await park(page, T.shockAt + 0.1);
      assert.equal(await scaleOf(page), 1);
      await park(page, T.shockHit + 0.01);
      await page.waitForFunction(() => document.body.classList.contains('lobby-shock-hide') && +getComputedStyle(document.querySelector('#game .tabs')!).opacity === 0);
      assert.equal(await scaleOf(page), 1, 'no scale');
      assert.equal(await flashOf(page), 0, 'no flash');
      assert.deepEqual(await page.evaluate(() => (window as unknown as {quakes: string[]}).quakes), [], 'no quake');
      assert.equal(await page.evaluate(() => { const c = document.querySelector<HTMLCanvasElement>('canvas.lobby-film-fx')!, d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data; for (let i = 3; i < d.length; i += 4) if (d[i]) return false; return true; }), true, 'nothing on the effects canvas');
      await park(page, T.returnAt + 0.1);
      await page.waitForFunction(() => +getComputedStyle(document.querySelector('#game .tabs')!).opacity === 1);
    }, {vp: TALL});
  }, ceiling);
});

describe('no 8 second assumption', () => {
  it('a 19 s film plays past 8 s, reaches its own end and loops natively, the UI back', async () => {
    await lobby(async ({page}) => {
      assert.ok(Math.abs(await page.evaluate(s => document.querySelector<HTMLVideoElement>(s)!.duration, FILM) - 19) < 0.2, 'the stand-in is 19 s');
      await park(page, 7.9);
      await page.evaluate(s => document.querySelector<HTMLVideoElement>(s)!.play(), FILM);
      await page.waitForFunction(s => document.querySelector<HTMLVideoElement>(s)!.currentTime >= 8.6, FILM);
      await park(page, 18.6);
      await page.evaluate(s => document.querySelector<HTMLVideoElement>(s)!.play(), FILM);
      await page.waitForFunction(s => { const v = document.querySelector<HTMLVideoElement>(s)!; return v.currentTime < 1 && !v.paused; }, FILM);
      assert.equal(await page.evaluate(() => document.body.classList.contains('lobby-shock-back') || document.body.classList.contains('lobby-shock-hide')), false);
    }, {vp: TALL});
  }, ceiling);
});

const middle = (r: number[]) => [(r[0] + r[2]) / 2, (r[1] + r[3]) / 2];
const onFrame = (page: Page, [fx, fy]: number[]) => page.evaluate(([s, x, y]) => {
  const v = document.querySelector<HTMLVideoElement>(s as string)!, r = v.getBoundingClientRect(), k = Math.max(r.width / v.videoWidth, r.height / v.videoHeight), w = v.videoWidth * k, h = v.videoHeight * k;
  const [px, py] = (v.style.objectPosition || '50% 50%').split(/\s+/).map(parseFloat);
  return [r.left + (r.width - w) * px / 100 + (x as number) * w, r.top + (r.height - h) * py / 100 + (y as number) * h];
}, [FILM, fx, fy] as const) as Promise<[number, number]>;
const painted = (page: Page) => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const hasHide = (page: Page) => page.waitForFunction(() => document.body.classList.contains('lobby-shock-hide'), null, {timeout: 8000});

// The next film's size (1080x1870, the same shape): the face, the regions, the camera and a tap must not know it.
describe('a 1080x1870 film sits where a 720x1246 one does', () => {
  const read = async (page: Page) => {
    await page.emulateMedia({reducedMotion: 'reduce'});
    await page.waitForFunction(s => document.querySelector<HTMLVideoElement>(s)!.style.transform === '', FILM);
    await park(page, 2);
    const idle = await pixels(page), idleFace = seen(idle.find(MAGENTA), 'idle face'), green = seen(idle.find([0, 255, 0]), 'regions');
    await park(page, 15);
    await quakeOver(page);
    const shockFace = seen((await pixels(page)).find(MAGENTA), 'shock face');
    await page.emulateMedia({reducedMotion: 'no-preference'});
    // The stage reads the setting from the media query's change event, which comes with a real rendering frame; the page's animation frames run on the test clock and
    // can paint the hit frame before it. The camera is read only once the stage has taken the setting: the camera, cleared under reduced motion, is back on.
    await page.waitForFunction(s => document.querySelector<HTMLVideoElement>(s)!.style.transform !== '', FILM, {timeout: 4000});
    const camera = [];
    for (const t of [T.shockHit + 0.03, T.shockHit + 0.1, 2]) {
      await park(page, t);
      await painted(page);
      camera.push(await page.evaluate(s => { const m = new DOMMatrix(getComputedStyle(document.querySelector(s)!).transform); return [m.a, m.e, m.f]; }, FILM));
    }
    return {idleFace, shockFace, green, camera, width: await page.evaluate(s => document.querySelector<HTMLVideoElement>(s)!.videoWidth, FILM)};
  };
  it.each([['390x844', TALL, {}], ['390x844, idlePan 0.65', TALL, {idlePan: 0.65}], ['1280x720', WIDE, {}]] as Array<[string, Vp, Record<string, unknown>]>)('%s: the same place, the same camera', async (_label, vp, extra) => {
    let small: Awaited<ReturnType<typeof read>> | undefined, large: Awaited<ReturnType<typeof read>> | undefined;
    await lobby(async ({page}) => { small = await read(page); }, {vp, extra});
    await lobby(async ({page}) => { large = await read(page); }, {vp, extra, film: film1080});
    assert.equal(small!.width, 720); assert.equal(large!.width, 1080);
    for (const part of ['idleFace', 'shockFace', 'green'] as const) for (const key of ['cx', 'cy'] as const) assert.ok(Math.abs(small![part][key] - large![part][key]) <= 1.5, `${part} ${key}: ${small![part][key]} vs ${large![part][key]}`);
    small!.camera.forEach((matrix, i) => matrix.forEach((v: number, j: number) => assert.ok(Math.abs(v - large!.camera[i][j]) <= (j ? 2 : 0.02), `camera ${i}/${j}: ${v} vs ${large!.camera[i][j]}`)));
    // shockCamera in fractions of the frame: the shift on the screen is the same share of the drawn width on both.
    assert.ok(Math.hypot(small!.camera[0][1], small!.camera[0][2]) > 1, 'the camera does shift just after the hit');
  }, ceiling);
  it('a tap on the chest of the 1080 film reacts', async () => {
    await lobby(async ({page}) => {
      await park(page, 2);
      const [x, y] = await onFrame(page, middle(CHEST));
      await page.mouse.click(x, y);
      await waitOn(page, CLIPS[0]);
    }, {film: film1080});
  }, ceiling);
});

describe('leaving and coming back in the hidden shock', () => {
  it('leaving takes the hide and the fade with it', async () => {
    await lobby(async ({page}) => {
      await park(page, T.shockHit + 0.5);
      await hasHide(page);
      await page.evaluate(() => document.querySelector('#lobby')!.classList.remove('active'));
      for (const name of ['lobby-shock-hide', 'lobby-shock-fade', 'lobby-shock-back']) await page.waitForFunction(n => !document.body.classList.contains(n), name, {timeout: 5000});
    }, {vp: TALL});
  }, ceiling);
  it('a late event of the film that was left does not touch the UI of the one on the stage', async () => {
    await lobby(async ({page}) => {
      await park(page, T.shockHit + 0.5);
      await hasHide(page);
      await page.evaluate(s => { (window as unknown as {gone: Element | null}).gone = document.querySelector(s); document.querySelector('#lobby')!.classList.remove('active'); }, FILM);
      await page.waitForFunction(() => !document.body.classList.contains('lobby-shock-hide'), null, {timeout: 5000});
      await page.evaluate(() => document.querySelector('#lobby')!.classList.add('active'));
      await page.waitForFunction(s => { const v = document.querySelector<HTMLVideoElement>(s); return !!v && v !== (window as unknown as {gone: Element | null}).gone && v.readyState >= 1; }, FILM, {timeout: 8000});
      await park(page, T.shockHit + 0.5);
      await hasHide(page);
      await page.evaluate(() => (window as unknown as {gone: Element}).gone.dispatchEvent(new Event('seeked')));
      await painted(page);
      assert.deepEqual(await page.evaluate(() => ['lobby-shock-hide', 'lobby-shock-back'].filter(n => document.body.classList.contains(n))), ['lobby-shock-hide', 'lobby-shock-back']);
    }, {vp: TALL});
  }, ceiling);
});

describe('the hidden UI, by what the screen shows', () => {
  it('hidden right up to the return, the hints with it; back from the return', async () => {
    await lobby(async ({page}) => {
      await park(page, T.returnAt - 0.1);
      await hasHide(page);
      // A hint in the middle of its own fade and the floating companions (stand-ins of the same names: the fixture player has none on screen).
      const seen = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.lobby-hint.show, .side-rail-hint.probe, #petCompanion, .pet-reaction-message.probe')].map(n => [n.id || n.className, getComputedStyle(n).opacity]));
      await page.evaluate(() => {
        document.querySelector('.lobby-hint')!.classList.add('show');
        for (const [tag, name] of [['p', 'side-rail-hint probe'], ['div', 'pet-reaction-message probe']]) { const node = document.createElement(tag); node.className = name; document.querySelector('#lobby')!.insertAdjacentElement('beforeend', node); }
        if (!document.querySelector('#petCompanion')) { const pet = document.createElement('div'); pet.id = 'petCompanion'; document.querySelector('#lobby')!.insertAdjacentElement('beforeend', pet); }
      });
      const hiding = await seen();
      assert.equal(hiding.length, 4, 'every kind is on the page: ' + JSON.stringify(hiding));
      assert.deepEqual(hiding.filter(([, opacity]) => opacity !== '0'), [], 'none of them shows');
      await park(page, T.returnAt + 0.05);
      await page.waitForFunction(() => !document.body.classList.contains('lobby-shock-hide'), null, {timeout: 3000});
      assert.ok((await seen()).filter(([name]) => name !== 'lobby-hint glass-pane show').every(([, opacity]) => opacity !== '0'), 'back with the UI');
    }, {vp: TALL});
  }, ceiling);
  it('reduced motion turned on in the middle of the flash clears it, and off again the camera returns on the same picture', async () => {
    await lobby(async ({page}) => {
      await park(page, T.shockHit + 0.02);
      await page.waitForFunction(() => +document.querySelector<HTMLElement>('.lobby-film-flash')!.style.opacity > 0.5, null, {timeout: 4000});
      await page.emulateMedia({reducedMotion: 'reduce'});
      await page.waitForFunction(() => document.querySelector<HTMLElement>('.lobby-film-flash')!.style.opacity === '0', null, {timeout: 4000});
      await page.emulateMedia({reducedMotion: 'no-preference'});
      await page.waitForFunction(s => document.querySelector<HTMLVideoElement>(s)!.style.transform !== '', FILM, {timeout: 4000});
    }, {vp: TALL});
  }, ceiling);
  // The stage's mutation watch ignores the shock classes: hiding the UI must not recompute whether the lobby is idle (a scan of every window).
  it('the hide edge does not rescan the windows', async () => {
    await lobby(async ({page}) => {
      await page.evaluate(() => {
        const w = window as unknown as {scans: number}, all = Reflect.get(document, 'querySelectorAll') as (selector: string) => unknown;
        w.scans = 0;
        Object.defineProperty(document, 'querySelectorAll', {value: (selector: string) => { if (selector.includes('dialog')) w.scans++; return all.call(document, selector); }});
      });
      await park(page, 2);
      await painted(page);
      await page.evaluate(() => { (window as unknown as {scans: number}).scans = 0; });
      await park(page, T.shockHit + 0.5);
      await hasHide(page);
      await painted(page);
      await park(page, T.returnAt + 0.2);
      await page.waitForFunction(() => !document.body.classList.contains('lobby-shock-hide'));
      await painted(page);
      assert.equal(await page.evaluate(() => (window as unknown as {scans: number}).scans), 0);
    }, {vp: TALL});
  }, ceiling);
});

// The rays read back from the canvas: their strongest pixels mark the pivot, clipping at the screen edge does not pull that.
describe('the effects on the real canvas', () => {
  const inked = (page: Page) => page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>('canvas.lobby-film-fx')!, d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data, r = c.getBoundingClientRect(), k = c.width / r.width;
    let n = 0, sx = 0, sy = 0, red = 0, green = 0, blue = 0, top = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > top) top = d[i];
    for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) { const i = (y * c.width + x) * 4; if (d[i + 3] >= Math.max(3, top * 0.85)) { n++; sx += x; sy += y; red += d[i]; green += d[i + 1]; blue += d[i + 2]; } }
    const scene = document.querySelector('.lobby-stage')!.getBoundingClientRect();
    return {cx: sx / n / k, cy: sy / n / k, width: c.width, rect: {left: r.left, top: r.top, width: r.width, height: r.height}, scene: {left: scene.left, top: scene.top, width: scene.width, height: scene.height}, rgb: [red / n, green / n, blue / n]};
  });
  it('a 2x device: twice the pixels, the same CSS box, the rays on the shock face', async () => {
    await lobby(async ({page}) => {
      await (await page.context().newCDPSession(page)).send('Emulation.setDeviceMetricsOverride', {width: 390, height: 800, deviceScaleFactor: 2, mobile: true});
      await page.waitForFunction(() => document.querySelector<HTMLCanvasElement>('canvas.lobby-film-fx')!.width === 780, null, {timeout: 8000});
      await park(page, T.shockHit + 2);   // the rays alone: the burst is over
      await painted(page);
      const ink = await inked(page), [px, py] = await page.evaluate(s => document.querySelector<HTMLVideoElement>(s)!.style.transformOrigin.split(' ').map(parseFloat), FILM);
      near(ink.rect, ink.scene, 0.5, 'the canvas is the stage');
      assert.ok(Math.abs(ink.cx - px) < 40 && Math.abs(ink.cy - py) < 40, `on the pivot: ${JSON.stringify(ink)} vs ${px},${py}`);
    }, {vp: TALL});
  }, ceiling);
  it('whole frame: the rays are centred on the shock face on the screen, not on the left of the stage', async () => {
    await lobby(async ({page}) => {
      await park(page, T.shockHit + 2);
      await painted(page);
      const ink = await inked(page), [px] = await onFrame(page, FACE.shock);
      assert.ok(Math.abs(ink.cx - px) < 60, `on the pivot: ${ink.cx} vs ${px}`);
    });
  }, ceiling);
  it('fxTheme reaches the canvas: a red theme draws red rays, the default pale ones', async () => {
    const read = async (extra: Record<string, unknown>) => { let rgb: number[] = []; await lobby(async ({page}) => { await park(page, T.shockHit + 2); await painted(page); rgb = (await inked(page)).rgb; }, {vp: TALL, extra}); return rgb; };
    const red = await read({fxTheme: {main: [255, 0, 0], accent: [255, 0, 0]}}), plain = await read({});
    assert.ok(red[0] > 150 && red[1] < 40 && red[2] < 40, 'red: ' + red);
    assert.ok(plain[1] > 150 && plain[2] > 150, 'pale: ' + plain);
  }, ceiling);
});

describe('the film data hangs in the hidden shock', () => {
  it('the UI is back and takes taps without waiting for the browser to give up; a film that moves again takes the timeline up', async () => {
    await lobby(async ({page}) => {
      const body = (media.films as Record<string, Buffer>)[VIDEO], cut = Math.floor(body.length * (T.shockHit + 2) / 19), held: Array<() => void> = [];
      let connected = false;
      await page.context().route('**/' + VIDEO, route => {
        const m = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range || ''), start = m ? +m[1] : 0;
        const answer = (end: number) => route.fulfill({status: 206, headers: {'content-type': 'video/webm', 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end - 1}/${body.length}`}, body: body.subarray(start, end)});
        if (start > cut && !connected) return new Promise<void>(resolve => held.push(() => void answer(body.length).then(resolve)));   // not answered for now: what a dead connection looks like
        return answer(connected ? body.length : cut + 1);
      });
      await page.reload();
      await page.locator('#selectEnter').click();
      await page.locator('#game:not(.hidden)').waitFor();
      await page.waitForFunction(s => (document.querySelector<HTMLVideoElement>(s)?.readyState ?? 0) >= 2, FILM);
      await page.evaluate(s => { const v = document.querySelector<HTMLVideoElement>(s)!; v.playbackRate = 4; void v.play(); }, FILM);   // from the start: a seek would need the index past the cut
      await page.waitForFunction(() => document.body.classList.contains('lobby-shock-hide'), null, {timeout: 30000});
      await page.waitForFunction(() => !document.body.classList.contains('lobby-shock-hide') && +getComputedStyle(document.querySelector('#game .tabs')!).opacity === 1, null, {timeout: 20000});
      assert.equal(await page.evaluate(() => document.body.classList.contains('lobby-shock-back')), false, 'no step back either');
      const stuck = await page.evaluate(s => document.querySelector<HTMLVideoElement>(s)!.currentTime, FILM);
      assert.ok(stuck >= T.shockHit && stuck < T.returnAt, `it stopped inside the shock: ${stuck}`);
      const hit = await page.evaluate(() => { const r = document.querySelector('#game .tabs button')!.getBoundingClientRect(), node = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!node?.closest('#game .tabs'); });
      assert.equal(hit, true, 'a tap on the bar reaches the bar');
      connected = true;
      for (const answer of held) answer();
      await page.waitForFunction(([s, at]) => document.querySelector<HTMLVideoElement>(s as string)!.currentTime > (at as number), [FILM, stuck] as const, {timeout: 20000});
      await page.waitForFunction(() => document.body.classList.contains('lobby-shock-hide'), null, {timeout: 20000});
    }, {vp: TALL});
  }, ceiling);
});

// Each mutation: [name, served file, from, to, the check that must go red].
type Check = 'whole' | 'cover' | 'turn' | 'clip' | 'greeting' | 'shock' | 'reduced' | 'edge' | 'rays';
const whole: (page: Page) => Promise<void> = page => checkWhole(page, WIDE);
const CHECKS: Record<Check, {run: (page: Page) => Promise<void>; vp?: Vp}> = {
  whole: {run: whole},
  cover: {run: page => checkCover(page, TALL), vp: TALL},
  turn: {run: async page => { await checkWhole(page, WIDE); await page.setViewportSize({width: 390, height: 844}); await page.waitForFunction(s => document.querySelector<HTMLVideoElement>(s)!.style.width === '', FILM, {timeout: 4000}); }},
  clip: {run: async page => { const [chest] = await regions(page); await page.mouse.click(chest[0], chest[1]); await waitOn(page, CLIPS[0]); near(await rectOf(page, '.lobby-stage video.lobby-film-reaction.is-on'), await rectOf(page, FILM), 0.5, 'clip on the film'); }},
  greeting: {run: async page => { const [chest] = await regions(page); await park(page, T.idleEnd + 2); await tapShock(page, chest[0], chest[1]); }, vp: TALL},
  edge: {run: async page => { const edge = (await regions(page)).at(-1)!, film = await rectOf(page, FILM); await park(page, 2); await tapShock(page, film.left - 6, edge[1]); }},
  shock: {run: async page => {
    await park(page, T.shockHit);
    await page.waitForFunction(s => { const t = getComputedStyle(document.querySelector(s)!).transform; return t !== 'none' && new DOMMatrix(t).a > 1.2 && new DOMMatrix(t).a < 1.28; }, FILM, {timeout: 4000});
    await page.waitForFunction(() => +getComputedStyle(document.querySelector('.lobby-film-flash')!).opacity > 0.8 && +getComputedStyle(document.querySelector('#game .tabs')!).opacity === 0, null, {timeout: 4000});
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#game .tabs')!).transitionDuration.split(', ').at(-1)), '0.12s', 'the fade out is RECEDE_IN');
    assert.equal(await tapsReachStage(page), true, 'a hidden button takes no tap');
    await park(page, T.shockHit + 1);
    await page.waitForFunction(s => { const t = getComputedStyle(document.querySelector(s)!).transform; return t !== 'none' && new DOMMatrix(t).a < 1.13; }, FILM, {timeout: 4000});
    await park(page, T.returnAt + 0.1);
    await page.waitForFunction(() => +getComputedStyle(document.querySelector('#game .tabs')!).opacity === 1, null, {timeout: 4000});
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#game .tabs')!).transitionDuration.split(', ').at(-1)), '0.2s', 'the fade back is RECEDE_OUT');
  }, vp: TALL},
  reduced: {run: async page => {
    // The hit frame is judged only after the stage has taken the setting: its camera, on before, is cleared by the same reduced-motion read the UI signal uses.
    await page.waitForFunction(s => document.querySelector<HTMLVideoElement>(s)!.style.transform !== '', FILM, {timeout: 4000});
    await page.emulateMedia({reducedMotion: 'reduce'});
    await page.waitForFunction(s => document.querySelector<HTMLVideoElement>(s)!.style.transform === '', FILM, {timeout: 4000});
    await park(page, T.shockHit + 0.01);
    await page.waitForFunction(() => document.body.classList.contains('lobby-shock-hide'), null, {timeout: 4000});
    assert.equal(await page.evaluate(s => getComputedStyle(document.querySelector(s)!).transform, FILM), 'none');
  }, vp: TALL},
  rays: {run: async page => {
    await park(page, T.shockHit + 0.1);
    await page.waitForFunction(() => { const c = document.querySelector<HTMLCanvasElement>('canvas.lobby-film-fx')!, d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n > 500; }, null, {timeout: 4000});
  }, vp: TALL},
};
const MUTATIONS: Array<[string, string, string, string, Check]> = [
  ['a wide box is still covered', '/film-stage.mjs', 'contained = W - w > 0.5;', 'contained = false;', 'whole'],
  ['a narrow box is contained too', '/film-stage.mjs', 'contained = W - w > 0.5;', 'contained = true;', 'cover'],
  ['the frame is not centred', '/film-stage.mjs', "{left: (W - w) / 2 + 'px', top: '0px',", "{left: '0px', top: '0px',", 'whole'],
  ['no blur on the sides', '/lobby-stage.css', 'object-fit: cover; filter: blur(24px) brightness(0.45);', 'object-fit: cover;', 'whole'],
  ['the blur layer is not drawn', '/film-stage.mjs', "backdrop.getContext('2d')?.drawImage(video, 0, 0, backdrop.width, backdrop.height);", '', 'whole'],
  ['a resize does not re-fit', '/film-stage.mjs', "if (focusMode === 'subject') resizeWatch.observe(scene);", '', 'turn'],
  ['the clip keeps the whole stage', '/film-stage.mjs', 'for (const node of [video, ...clips.values()]) Object.assign(node.style, rect);', 'Object.assign(video.style, rect);', 'clip'],
  ['a tap in the greeting still reacts', '/film-stage.mjs', 'if (T.idleEnd !== undefined && !(video.currentTime < T.idleEnd)) return false;', '', 'greeting'],
  ['the registry drops idleEnd', '/lobby-npc-registry.mjs', '...(finite(tl.idleEnd) && tl.idleEnd > 0 && tl.idleEnd <= tl.shockAt ? {idleEnd: tl.idleEnd} : {})', '', 'greeting'],
  ['a tap beside the frame counts as the nearest edge', '/film-stage.mjs', 'const hit = at && reactions.find(', "if (at) at[0] = Math.max(0, at[0]);\n    const hit = at && reactions.find(", 'edge'],
  ['no camera on the film', '/film-stage.mjs', "video.style.transform = 'translate(' + cam.dx * w + 'px, ' + cam.dy * w + 'px) scale(' + cam.scale + ')';", '', 'shock'],
  ['the punch does not decay', '/film-stage.mjs', 'const punch = 1 + (cam.scale - 1) * settle', 'const punch = 1.16 + 0 * settle', 'shock'],
  ['no flash', '/film-stage.mjs', 'flash.style.opacity = cam.flash.toFixed(3);', '', 'shock'],
  ['the UI is not hidden', '/lobby-stage.mjs', "body.classList.toggle('lobby-shock-hide', hidden);", '', 'shock'],
  ['the hidden UI never comes back', '/lobby-stage.mjs', "body.classList.toggle('lobby-shock-hide', hidden);", "if (hidden) body.classList.add('lobby-shock-hide');", 'shock'],
  ['the hide class hides nothing', '/lobby-stage.css', 'body.lobby-shock-hide { --lobby-chrome-opacity: 0;', 'body.lobby-shock-hide {', 'shock'],
  ['the fade out keeps the old length', '/lobby-stage.css', '--lobby-chrome-opacity: 0; --lobby-chrome-fade: 0.12s;', '--lobby-chrome-opacity: 0;', 'shock'],
  ['the fade back keeps the old length', '/lobby-stage.css', 'body.lobby-shock-fade { --lobby-chrome-fade: 0.2s; }', '', 'shock'],
  ['the hidden keys still take taps', '/lobby-stage.css', "#lobby .lobby-controls > :not(.lobby-hint)) { pointer-events: none; }\nbody.lobby-live.lobby-shock-hide", "#lobby .lobby-controls > :not(.lobby-hint)) { }\nbody.lobby-live.lobby-shock-hide", 'shock'],
  ['the hidden keys\' container still takes taps', '/lobby-stage.css', 'body.lobby-shock-hide .lobby-controls { pointer-events: none; }', '', 'shock'],
  ['reduced motion keeps the camera', '/film-stage.mjs', "if (reducedMotion()) {\n      if (cameraOn)", "if (false) {\n      if (cameraOn)", 'reduced'],
  ['nothing is drawn on the effects canvas', '/film-stage.mjs', 'if (t >= T.hitAt && t <= T.shockEnd + SETTLE) {', 'if (false) {', 'rays'],
  ['reduced motion loses the UI signal', '/film-stage.mjs', 'const hide = impactOn() && !filmStuck && time', 'const hide = !reducedMotion() && impactOn() && !filmStuck && time', 'reduced'],
];
// The layers over the film are for the eye only: a tap, a long press or a right click lands on what is under them, on either fit.
describe('the layers a tap goes through', () => {
  const clipOn = (page: Page) => page.waitForFunction(() => document.querySelector('.lobby-stage')!.getAttribute('data-lobby-reaction') === 'playing', null, {timeout: 15000});
  const shocked = (page: Page) => page.waitForFunction(([s, at]) => document.querySelector<HTMLVideoElement>(s as string)!.currentTime >= (at as number), [FILM, T.shockAt] as const, {timeout: 15000});
  const backdropUp = (page: Page) => page.waitForFunction(() => { const b = document.querySelector<HTMLCanvasElement>('canvas.lobby-film-backdrop'); return !!b && !b.hidden; });
  const effectsUp = (page: Page) => page.waitForFunction(() => !!document.querySelector('canvas.lobby-film-fx') && !!document.querySelector('.lobby-film-flash'));
  const hits = (page: Page, x: number, y: number) => page.evaluate(([px, py]) => document.elementsFromPoint(px, py).map(e => e.getAttribute('class') ?? ''), [x, y]);
  const layers = /lobby-film-(backdrop|fx|flash)/;
  it('whole frame: a tap on the blur beside the frame reaches the stage and is the shock; on the chest it is the reaction', async () => {
    await lobby(async ({page}) => {
      await park(page, 2);
      await backdropUp(page);
      const [x, y] = await onFrame(page, middle(CHEST));
      await page.mouse.click(x, y);
      await clipOn(page);
    });
    await lobby(async ({page}) => {
      await park(page, 2);
      await backdropUp(page);
      await page.mouse.click(60, 360);
      await shocked(page);
    });
  }, ceiling);
  it('cover: a tap through the effects canvas and the flash layer on the chest is the reaction, elsewhere the shock', async () => {
    await lobby(async ({page}) => {
      await park(page, 2);
      await effectsUp(page);
      const [x, y] = await onFrame(page, middle(CHEST));
      await page.mouse.click(x, y);
      await clipOn(page);
    }, {vp: TALL});
    await lobby(async ({page}) => {
      await park(page, 2);
      await effectsUp(page);
      const [x, y] = await onFrame(page, [0.4, 0.53]);
      await page.mouse.click(x, y);
      await shocked(page);
    }, {vp: TALL});
  }, ceiling);
  it('no layer is ever what a point on the stage hits', async () => {
    await lobby(async ({page}) => {
      await park(page, 2);
      await backdropUp(page);
      await effectsUp(page);
      for (const [x, y] of [[60, 360], [640, 360], [1220, 360]]) {
        const under = await hits(page, x, y);
        assert.deepEqual(under.filter(name => layers.test(name)), [], `${x},${y}: ${under.join(' | ')}`);
      }
    });
    await lobby(async ({page}) => {
      await park(page, 2);
      await effectsUp(page);
      const under = await hits(page, 195, 422);
      assert.deepEqual(under.filter(name => layers.test(name)), [], under.join(' | '));
    }, {vp: TALL});
  }, ceiling);
  it('a turn to cover: the blur layer takes no room and shows nothing', async () => {
    await lobby(async ({page}) => {
      await park(page, 2);
      await backdropUp(page);
      await page.setViewportSize({width: 390, height: 844});
      await page.waitForFunction(() => document.querySelector<HTMLCanvasElement>('canvas.lobby-film-backdrop')!.hidden);
      assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('canvas.lobby-film-backdrop')!).display), 'none');
    });
  }, ceiling);
});
describe('negative controls on the product files (each served with one line broken, in memory)', () => {
  it.each(MUTATIONS)('%s', async (_name, file, from, to, check) => {
    let applied = 0;
    await assert.rejects(lobby(({page}) => CHECKS[check].run(page), {
      vp: CHECKS[check].vp,
      transform: (pathname, text) => { if (pathname !== file) return text; assert.ok(text.includes(from), 'mutation anchor exists: ' + from); applied++; return text.replace(from, () => to); },
    }), (error: unknown) => error instanceof assert.AssertionError || (error instanceof Error && /Timeout|waitForFunction/.test(error.message)));
    assert.ok(applied > 0, 'the broken line reached the real page');
  }, ceiling);
  it.each(Object.entries(CHECKS).filter(([name]) => name !== 'reduced'))('control: the check %s is green on the unbroken files', async (_name, {run, vp}) => {
    await lobby(({page}) => run(page), {vp});
  }, ceiling);
});
