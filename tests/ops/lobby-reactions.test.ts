// Lobby chest-tap reactions in a real browser (Draconia v3, v4 and Dracolina; never v2): the real page, shell, registry and film-stage; only the private media is a stand-in.
// Where the hot region is on screen is read from screenshot pixels (a green rectangle the stand-in film paints on the layout region), so the object-fit conversion is checked
// against what the player sees, not against the product's own arithmetic. Each mutation below breaks one line of a served file in memory (never in the product tree) and the same
// flow must go red.
import assert from 'node:assert/strict';
import {it, describe} from 'vitest';
import {
  withReactionLobby, reactionFlow, showcaseChoice, manifestWith, VIEWPORTS, LAYOUT, park, shot, stageState, isColour, GREEN, regionOf, endClip,
} from '../../scripts/lib/lobby-reaction-check.mjs';

type Page = import('playwright').Page;
const [DESKTOP, PHONE] = VIEWPORTS;
const SHOWCASES = ['draconia:v3', 'draconia:v4', 'dracolina:v1'];
const ceiling = 120000;

describe('geometry: a client point back to the frame (object-fit: cover at an object-position)', () => {
  type Fraction = (point: number[], box: {left: number; top: number; width: number; height: number}, size: {w: number; h: number}, position?: number[]) => number[] | null;
  const near = (got: number[] | null, want: number[], label: string) => { assert.ok(got, label); got.forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 0.0006, `${label}: ${got.map(n => n.toFixed(4)).join(',')} vs ${want.join(',')}`)); };
  const box = (left: number, top: number, width: number, height: number) => ({left, top, width, height});
  const FILM = {w: 1280, h: 720};
  // Hand-worked numbers. 1920x1080 box, 1280x720 film: scale 1.5, nothing overflows. 1440x900: scale 1.25, frame 1600x900, 160 px overflow sideways: at 57.5% the film
  // is shifted 92 px left (the middle of the screen is frame x 0.5075). 393x805 phone: scale 805/720 = 1.11806, frame 1431.11x805, 1038.11 px overflow: at 0% the left edge of the
  // screen is the frame's left edge, at 100% its right edge, at 51.04% the middle of the screen is frame x 0.5075.
  const check = (frameFractionAt: Fraction) => {
    near(frameFractionAt([960, 540], box(0, 0, 1920, 1080), FILM), [0.5, 0.5], 'desktop 16:9 centre');
    near(frameFractionAt([480, 270], box(0, 0, 1920, 1080), FILM), [0.25, 0.25], 'desktop 16:9 quarter');
    near(frameFractionAt([1060, 590], box(100, 50, 1920, 1080), FILM), [0.5, 0.5], 'the box origin is subtracted');
    near(frameFractionAt([720, 450], box(0, 0, 1440, 900), FILM, [57.5, 50]), [0.5075, 0.5], '1440x900 at 57.5%: the screen middle is frame x .5075');
    near(frameFractionAt([0, 0], box(0, 0, 1440, 900), FILM, [57.5, 50]), [92 / 1600, 0], '1440x900 left edge');
    near(frameFractionAt([1440, 900], box(0, 0, 1440, 900), FILM, [57.5, 50]), [1532 / 1600, 1], '1440x900 right edge');
    near(frameFractionAt([0, 300], box(0, 0, 393, 805), FILM, [0, 50]), [0, 300 / 805], 'phone at 0%: left edge is the frame edge');
    near(frameFractionAt([393, 300], box(0, 0, 393, 805), FILM, [0, 50]), [393 / 1431.111, 300 / 805], 'phone at 0%: right edge');
    near(frameFractionAt([393, 805], box(0, 0, 393, 805), FILM, [100, 50]), [1, 1], 'phone at 100%: right edge is the frame edge');
    near(frameFractionAt([196.5, 402.5], box(0, 0, 393, 805), FILM, [51.04, 50]), [0.5075, 0.5], 'phone at 51.04%: the screen middle is frame x .5075');
    near(frameFractionAt([196.5, 402.5], box(0, 0, 393, 805), FILM), [0.5, 0.5], 'the default object-position is the middle');
    near(frameFractionAt([30, 90], box(10, 20, 393, 805), FILM, [0, 50]), [20 / 1431.111, 70 / 805], 'phone with a box origin');
    assert.equal(frameFractionAt([1, 1], box(0, 0, 0, 805), FILM), null, 'no box yet: no answer');
    assert.equal(frameFractionAt([1, 1], box(0, 0, 393, 805), {w: 0, h: 0}), null, 'no frame size yet: no answer');
  };
  it('matches the hand-worked cases (desktop and phone portrait)', async () => {
    const {frameFractionAt} = await import('../../ops/ro-stack/dashboard/film-stage.mjs') as unknown as {frameFractionAt: Fraction};
    check(frameFractionAt);
  });
  it('is the inverse of coverFocusPosition: the point the lobby holds in the middle of the screen is at the middle of the screen', async () => {
    const {frameFractionAt, coverFocusPosition} = await import('../../ops/ro-stack/dashboard/film-stage.mjs') as unknown as {frameFractionAt: Fraction; coverFocusPosition: (f: number[], b: {w: number; h: number}, s: {w: number; h: number}) => number[]};
    for (const [w, h] of [[393, 805], [360, 640], [1440, 900], [1920, 1080], [1024, 1366]]) for (const f of [[0.5075, 0.17], [0.48, 0.2725], [0.6, 0.2]]) {
      const [px, py] = coverFocusPosition(f, {w, h}, FILM), at = frameFractionAt([w / 2, h / 2], box(0, 0, w, h), FILM, [px, py]);
      assert.ok(at);
      if (w / h < 16 / 9) assert.ok(Math.abs(at[0] - Math.min(1, Math.max(0, f[0]))) < 0.0006 || px === 0 || px === 100, `${w}x${h} x of ${f.join(',')}: ${at[0]}`);
      if (w / h > 16 / 9) assert.ok(Math.abs(at[1] - f[1]) < 0.0006 || py === 0 || py === 100, `${w}x${h} y of ${f.join(',')}: ${at[1]}`);
    }
  });
  // negative controls: the same table must go red on each wrong way to do the conversion
  const R = ([x, y]: number[], b: {left: number; top: number; width: number; height: number}, s: {w: number; h: number}, [px, py] = [50, 50]) => ({b, s, px, py, x, y});
  const WRONG: Array<[string, Fraction]> = [
    ['object-position ignored (always the middle)', (p, b, s) => { const {x, y} = R(p, b, s); const k = Math.max(b.width / s.w, b.height / s.h), w = s.w * k, h = s.h * k; return [(x - b.left - (b.width - w) / 2) / w, (y - b.top - (b.height - h) / 2) / h]; }],
    ['contain instead of cover', (p, b, s, pos = [50, 50]) => { const k = Math.min(b.width / s.w, b.height / s.h), w = s.w * k, h = s.h * k; return [(p[0] - b.left - (b.width - w) * pos[0] / 100) / w, (p[1] - b.top - (b.height - h) * pos[1] / 100) / h]; }],
    ['box origin ignored', (p, b, s, pos = [50, 50]) => { const k = Math.max(b.width / s.w, b.height / s.h), w = s.w * k, h = s.h * k; return [(p[0] - (b.width - w) * pos[0] / 100) / w, (p[1] - (b.height - h) * pos[1] / 100) / h]; }],
    ['axes swapped', (p, b, s, pos = [50, 50]) => { const k = Math.max(b.width / s.w, b.height / s.h), w = s.w * k, h = s.h * k; return [(p[1] - b.top - (b.height - h) * pos[1] / 100) / h, (p[0] - b.left - (b.width - w) * pos[0] / 100) / w]; }],
    ['no null guard for an unknown box or frame size', (p, b, s, pos = [50, 50]) => { const k = Math.max(b.width / s.w, b.height / s.h), w = s.w * k, h = s.h * k; return [(p[0] - b.left - (b.width - w) * pos[0] / 100) / w, (p[1] - b.top - (b.height - h) * pos[1] / 100) / h]; }],
  ];
  it.each(WRONG)('negative control: %s', (_name, wrong) => { assert.throws(() => check(wrong), assert.AssertionError); });
});

describe('the reaction, on desktop and on a phone in portrait', () => {
  it.each(SHOWCASES.flatMap(id => [DESKTOP, PHONE].map(vp => [id, vp] as const)))('%s on %s: taps inside react (edges included), taps outside shock, a tap while it plays is ignored, the film is back from 0 afterwards, a playing shock is not rewound', async (id, vp) => {
    await withReactionLobby(({page}) => reactionFlow({page, id}), {vp, saved: showcaseChoice(id)});
  }, ceiling);

  it('the region the player taps is the layout region of that version (v3, v4, Dracolina measured on their own clips), inside the body and below the face', () => {
    for (const id of SHOWCASES) {
      const entry = LAYOUT.npcs[id], [x0, y0, x1, y1] = regionOf(id), face = entry.idle.face, box = entry.idle.box;
      assert.ok(y0 >= face[3] - 0.02, `${id}: below the face`);
      assert.ok(x0 >= box[0] && x1 <= box[2] + 0.02 && y1 <= box[3], `${id}: on the body`);
      assert.ok(x0 < (face[0] + face[2]) / 2 && (face[0] + face[2]) / 2 < x1 + 0.05, `${id}: under the face, not off to the side`);
      assert.ok(x1 - x0 > 0.08 && y1 - y0 > 0.06, `${id}: big enough to hit with a finger`);
    }
    assert.equal(LAYOUT.npcs['draconia:v2'].reactions, undefined, 'v2 has no reaction');
    assert.equal(LAYOUT.defaultShowcase, 'draconia:v2', 'the no-choice default is v2');
  });
});

describe('v2 has no interaction', () => {
  const v2Flow = async ({page}: {page: Page}) => {
    await page.waitForFunction(() => document.querySelector<HTMLVideoElement>('.lobby-stage video.lobby-film')?.dataset.film === 'draconia:v2');
    await park(page, 2);
    const {green} = await shot(page);
    assert.ok(green, 'v2 film marker on screen');
    const cx = (green.left + green.right) / 2, cy = (green.top + green.bottom) / 2;
    await page.mouse.click(cx, cy);
    const s = await stageState(page);
    assert.equal(s.videos, 1, 'v2 has only its own film video: no clip video');
    assert.equal(s.reaction, null);
    assert.ok(s.filmTime >= 5 && s.filmTime < 5.6, 'a tap on the very place where v3 reacts shocks v2: ' + s.filmTime);
  };
  it('a tap where v3 would react only shocks v2, and there is no second video on the stage', async () => {
    await withReactionLobby(v2Flow, {vp: DESKTOP, saved: showcaseChoice('draconia:v2'), regions: {'npcs/makeup-v2/glam.mp4': regionOf('draconia:v3')}});
  }, ceiling);
  it('negative control: with a clip named and a region given for v2 the same check goes red', async () => {
    await assert.rejects(withReactionLobby(v2Flow, {
      vp: DESKTOP, saved: showcaseChoice('draconia:v2'), regions: {'npcs/makeup-v2/glam.mp4': regionOf('draconia:v3')},
      manifest: manifestWith({npcs: manifestWith().npcs.map(npc => npc.id === 'draconia:v2' ? {...npc, reactions: [{clip: 'npcs/makeup-v3/wobble-bust-shy.mp4', region: regionOf('draconia:v3'), startAt: 0.4}]} : npc)}),
    }), (error: unknown) => error instanceof assert.AssertionError);
  }, ceiling);
});

describe('the list and the default', () => {
  const listFlow = async ({page}: {page: Page}) => {
    await page.locator('.lobby-show').click();
    await page.locator('[data-lobby-mode-btn="npc"]').click();
    assert.deepEqual(await page.locator('.lobby-item-label').allTextContents(), ['美容', '組隊（即將開放）', '守護神（即將開放）', '卡普拉'], 'categories, never character names');
    assert.deepEqual(await page.locator('.lobby-item-tag').allTextContents(), [], 'categories are labels, not tags');
    await page.locator('[data-group="draconia"]').click();
    assert.deepEqual(await page.locator('.lobby-item-label').allTextContents(), ['時裝管理員A', '時裝管理員B', '時裝管理員C'], 'v2, v3 and v4 side by side under one name');
    const posters = await page.locator('.lobby-thumb').evaluateAll(nodes => nodes.map(node => new URL(node.getAttribute('src')!, location.href).pathname));
    assert.deepEqual(posters, ['/api/auction/assets/npcs/thumbs/draconia-v2.webp', '/api/auction/assets/npcs/thumbs/draconia-v3.webp', '/api/auction/assets/npcs/thumbs/draconia-v4.webp'], 'three different thumbnails');
    await page.locator('[data-lobby-back]').click();
    await page.locator('[data-group="dracolina"]').click();   // a single-version category is still a folder
    assert.deepEqual(await page.locator('.lobby-item-label').allTextContents(), ['Dracolina']);
    await page.locator('[data-show="dracolina:v1"]').click();
    await page.waitForFunction(() => document.querySelector<HTMLVideoElement>('.lobby-stage video.lobby-film')?.dataset.film === 'dracolina:v1');
    assert.equal(await page.locator('.lobby-stage video.lobby-film').first().getAttribute('src'), '/api/auction/assets/npcs/dracolina/anim.mp4');
  };
  it('the real two-layer menu lists categories, preserves Draconia thumbnails, and opens the single-member party folder before selecting Dracolina', async () => {
    await withReactionLobby(listFlow, {vp: PHONE});
  }, ceiling);
  it('a player with no saved choice sees Draconia v2 (Dracolina has no default)', async () => {
    await withReactionLobby(async ({page}) => {
      assert.equal(await page.locator('.lobby-stage video.lobby-film').first().getAttribute('src'), '/api/auction/assets/npcs/makeup-v2/glam.mp4');
    }, {vp: PHONE});
  }, ceiling);
  it('negative control: without the category label in the list the same check goes red', async () => {
    await assert.rejects(withReactionLobby(listFlow, {vp: PHONE, transform: (pathname, text) => pathname === '/lobby-npc-registry.mjs' ? text.replace("label: '美容'", "label: 'Draconia'") : text}), (error: unknown) => error instanceof assert.AssertionError);
  }, ceiling);
});

describe('Dracolina has no service entry', () => {
  it('showing and tapping her (inside the hot region, outside it, on the stage) asks the server for nothing but her media and opens no dialog', async () => {
    await withReactionLobby(async ({page, requests}) => {
      await page.waitForFunction(() => document.querySelector<HTMLVideoElement>('.lobby-stage video.lobby-film')?.dataset.film === 'dracolina:v1');
      const dialogs = () => page.locator('[role="dialog"]:visible, dialog[open], .sheet.open, .modal:visible').count();
      const before = requests.length, dialogsBefore = await dialogs();
      await park(page, 2);
      const {green} = await shot(page);
      assert.ok(green);
      await page.mouse.click((green.left + green.right) / 2, (green.top + green.bottom) / 2);   // reacts
      await endClip(page);
      await park(page, 2);
      await page.mouse.click(green.left - 15, (green.top + green.bottom) / 2);   // shocks
      await page.mouse.click(720, 700);   // elsewhere on the film
      const asked = requests.slice(before).filter(pathname => pathname.startsWith('/api/'));
      assert.deepEqual(asked.filter(pathname => !pathname.startsWith('/api/auction/assets/npcs/dracolina/')), [], 'nothing but her own media was asked for');
      assert.equal(await dialogs(), dialogsBefore, 'no window opened');
      assert.equal(await page.locator('.lobby-stage').getAttribute('data-lobby-mode'), 'npc');
    }, {vp: DESKTOP, saved: showcaseChoice('dracolina:v1')});
  }, ceiling);
});

// Each mutation: [name, served file, from, to]. The reaction flow (desktop) must be red on every one.
type Mutation = [name: string, file: string, from: string, to: string];
const REACT_HIT = "const hit = at && reactions.find(item => at[0] >= item.region[0] && at[0] < item.region[2] && at[1] >= item.region[1] && at[1] < item.region[3]);";
const MUTATIONS: Mutation[] = [
  ['any tap on the film hits (the region is not looked at)', '/film-stage.mjs', REACT_HIT, 'const hit = at && reactions[0];'],
  ['the object-position is ignored in the conversion', '/film-stage.mjs', '{w: video.videoWidth, h: video.videoHeight}, positionOf(video));', '{w: video.videoWidth, h: video.videoHeight}, [50, 50]);'],
  ['the cover fit is computed as contain', '/film-stage.mjs', 'export const coverSize = (box, size) => { const k = Math.max(', 'export const coverSize = (box, size) => { const k = Math.min('],
  ['a tap while a reaction plays is not ignored', '/film-stage.mjs', 'if (reacting) return true;   // playing: the click is dropped, not queued', ''],
  ['the film is not restarted from 0 when the clip ends', '/film-stage.mjs', 'video.currentTime = 0; play();   // the clip ends', 'play();   // the clip ends'],
  ['the film keeps running under the clip', '/film-stage.mjs', 'video.pause(); node.style.transitionDuration = fade(RECEDE_IN);', 'node.style.transitionDuration = fade(RECEDE_IN);'],
  ['the reaction also fires in the shock part of the film', '/film-stage.mjs', '!(video.currentTime < T.shockAt)', 'false'],
  ['the clip starts from 0, not from startAt', '/film-stage.mjs', 'node.currentTime = hit.startAt;', 'node.currentTime = 0;'],
  ['the clip ending does not end the reaction', '/film-stage.mjs', "for (const type of ['ended', 'error'])", "for (const type of ['error'])"],
  ['the clip is visible before any reaction', '/lobby-stage.css', '.lobby-stage > video.lobby-film-reaction { opacity: 0;', '.lobby-stage > video.lobby-film-reaction { opacity: 1;'],
  ['a scene click never asks the film for a reaction', '/lobby-npc-registry.mjs', "if (handle.react?.(event.clientX, event.clientY)) { policy.notify('reaction'); return; }", ''],
];
describe('negative controls on the product files (each served with one line broken, in memory)', () => {
  it.each(MUTATIONS)('%s', async (_name, file, from, to) => {
    let applied = 0;
    await assert.rejects(withReactionLobby(({page}) => reactionFlow({page, id: 'draconia:v3'}), {
      vp: DESKTOP, saved: showcaseChoice('draconia:v3'),
      transform: (pathname, text) => { if (pathname !== file) return text; assert.ok(text.includes(from), 'mutation anchor exists: ' + from); applied++; return text.replace(from, () => to); },
    }), (error: unknown) => error instanceof assert.AssertionError || (error instanceof Error && /Timeout|waitForFunction/.test(error.message)));
    assert.ok(applied > 0, 'the broken line reached the real page');
  }, ceiling);

  it('negative control: a layout region that is not where the film paints it goes red (the region comes from the layout file)', async () => {
    await assert.rejects(withReactionLobby(({page}) => reactionFlow({page, id: 'draconia:v3'}), {
      vp: DESKTOP, saved: showcaseChoice('draconia:v3'),
      layoutPatch: (layout: {npcs: Record<string, {reactions: Array<{region: number[]}>}>}) => { const r = layout.npcs['draconia:v3'].reactions[0].region; r[0] += 0.05; r[2] += 0.05; },
    }), (error: unknown) => error instanceof assert.AssertionError);
  }, ceiling);
  it('the layout startAt default is where the clip starts', async () => {
    await withReactionLobby(async ({page}) => {
      await page.waitForFunction(() => (document.querySelector<HTMLVideoElement>('.lobby-stage video.lobby-film-reaction')?.readyState ?? 0) >= 1);
      await park(page, 2);
      const {green} = await shot(page);
      assert.ok(green);
      await page.mouse.click((green.left + green.right) / 2, (green.top + green.bottom) / 2);
      await page.waitForFunction(() => document.querySelector<HTMLVideoElement>('.lobby-stage video.lobby-film-reaction')!.classList.contains('is-on'));
      assert.ok((await stageState(page)).clip!.time >= 1.0 && (await stageState(page)).clip!.time < 1.6, 'starts at the layout startAt 1.0 s');
    }, {vp: DESKTOP, saved: showcaseChoice('draconia:v3'), layoutPatch: (layout: {npcs: Record<string, {reactions: Array<{startAt: number}>}>}) => { layout.npcs['draconia:v3'].reactions[0].startAt = 1.0; }});
  }, ceiling);
});

it('the stand-in marker really is where the tests read it (control for the oracle): the idle film shows the green rectangle and the orange clip does not', async () => {
  await withReactionLobby(async ({page}) => {
    await park(page, 2);
    const {green, at} = await shot(page);
    assert.ok(green && isColour(at((green.left + green.right) / 2, (green.top + green.bottom) / 2), GREEN));
    await park(page, 6);
    assert.equal((await shot(page)).green, null, 'no marker in the shock part of the stand-in film');
  }, {vp: PHONE, saved: showcaseChoice('draconia:v4')});
}, ceiling);

