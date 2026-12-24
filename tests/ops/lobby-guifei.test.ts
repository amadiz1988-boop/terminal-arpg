// Oracle: delivery manifest-draft.json (2026-11-06); the delivered film is 1080x1870 (the lobby plays its 720x1246 copy, layout.films), regions are fractions of that frame. Real page, real registry, real private bytes; only the guifei manifest response is held or failed.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {it} from 'vitest';
import {resolveAuctionAssetRoot} from '../../scripts/lib/auction-asset-root.mjs';
import {withFolderLobby, openFolders} from '../../scripts/lib/lobby-folder-check.mjs';
import accepted from '../fixtures/lobby-guifei-assets.json';
type Page = import('playwright').Page;
type FramePoint = {x: number, y: number, pan: number, vw: number, vh: number};
type Context = import('playwright').BrowserContext;
const ID = 'guifei:v1', OTHERS = ['amaterasu:v1', 'otohime:v1', 'change:v1', 'zhinu:v1'];
const MANIFEST = '**/api/auction/assets/npcs/lobby-guifei-manifest.json';
const options = {viewport: {width: 390, height: 844}, saved: {mode: 'npc', sin: 'draconia:v3', off: [] as string[]}};
const FILM = '.lobby-stage video:not(.lobby-film-reaction)';
const centre = ([left, top, right, bottom]: number[]) => [(left + right) / 2, (top + bottom) / 2];
const rows = (page: Page) => page.locator('[data-show]').evaluateAll(items => items.map(item => item.getAttribute('data-show')));

async function eastFolder(page: Page) {
  await openFolders(page);
  await page.locator('[data-group="guardians"]').click();
  await page.locator('[data-group="culture:east"]').click();
}

async function guifeiFirst(page: Page) {
  await eastFolder(page);
  assert.deepEqual(await rows(page), [ID, ...OTHERS], '楊貴妃 first, the others in their old order');
  assert.equal((await page.locator('[data-show] .lobby-item-label').allTextContents())[0], '楊貴妃');
  const image = page.locator(`[data-show="${ID}"] img`);
  assert.ok((await image.getAttribute('src'))?.includes('/npcs/thumbs/guifei-v1.webp'));
  assert.ok(await image.evaluate(async (node: HTMLImageElement) => { await node.decode(); return node.naturalWidth === 88 && node.naturalHeight === 56; }));
}

// The real manifest's idlePan for an id (0 to 1): the film's idle framing the page must apply on a covering portrait frame.
const idlePanOf = (id: string) => JSON.parse(readFileSync(join(resolveAuctionAssetRoot(), 'npcs/lobby-guifei-manifest.json'), 'utf8')).npcs.find((npc: {id: string}) => npc.id === id).idlePan as number;
const inside = ([x, y]: number[], [left, top, right, bottom]: number[]) => x >= left && x <= right && y >= top && y <= bottom;
// Idle face frame [l,t,r,b] on screen: objectPosition x is idlePan*100 and both side edges lie between 0 and the viewport width.
async function assertIdleFaceOnScreen(at: (fraction: number[]) => Promise<FramePoint>, face: number[], idlePan: number) {
  const [left, , right] = face, y = (face[1] + face[3]) / 2, a = await at([left, y]), b = await at([right, y]);
  assert.ok(Math.abs(a.pan - idlePan * 100) < .001, `objectPosition x ${a.pan} is not idlePan*100 = ${idlePan * 100}`);
  assert.ok(a.x >= 0 && b.x <= a.vw && a.x < b.x, `idle face spans screen x ${a.x}..${b.x}, viewport 0..${a.vw}`);
}
// A source-frame point on row .9 that is on screen under the idlePan framing and in no reaction region (the one nearest the screen centre).
async function pointOutsideRegions(at: (fraction: number[]) => Promise<FramePoint>, regions: number[][]) {
  let best: {x: number, y: number, vw: number, vh: number} | undefined, bestGap = Infinity;
  for (let step = 1; step < 20; step++) {
    const fraction = [step / 20, .9], point = await at(fraction);
    if (regions.some(region => inside(fraction, region))) continue;
    if (!(point.x >= 8 && point.x <= point.vw - 8 && point.y >= 8 && point.y <= point.vh - 8)) continue;
    const gap = Math.abs(point.x - point.vw / 2);
    if (gap < bestGap) { best = point; bestGap = gap; }
  }
  assert.ok(best, 'no source-frame point outside every region lands on screen under the idlePan framing');
  return best;
}

// Selects the film, holds it on the presented idle frame and returns the screen position of a source-frame fraction.
async function selectAndHold(page: Page) {
  await guifeiFirst(page);
  await page.locator(`[data-show="${ID}"]`).click();
  await page.waitForFunction(id => document.querySelector<HTMLVideoElement>('.lobby-stage video')?.dataset.film === id, ID);
  await page.waitForFunction(selector => {
    const film = document.querySelector<HTMLVideoElement>(selector), clips = [...document.querySelectorAll<HTMLVideoElement>('.lobby-film-reaction')];
    return !!film && film.readyState >= 2 && clips.length === 2 && clips.every(clip => clip.readyState >= 1);
  }, FILM);
  await page.locator(FILM).evaluate(async (node: HTMLVideoElement) => {
    node.pause(); node.currentTime = .2;
    await new Promise<void>(resolve => node.requestVideoFrameCallback(() => resolve()));
  });
  await page.locator('.lobby-eye').click();
  return (fraction: number[]) => page.locator(FILM).evaluate((node: HTMLVideoElement, [x, y]) => {
    const box = node.getBoundingClientRect(), k = Math.max(box.width / node.videoWidth, box.height / node.videoHeight);
    const [px, py] = getComputedStyle(node).objectPosition.split(' ').map(part => parseFloat(part) / 100);
    return {x: box.left + (box.width - node.videoWidth * k) * px + x * node.videoWidth * k, y: box.top + (box.height - node.videoHeight * k) * py + y * node.videoHeight * k, left: box.left, width: box.width, videoWidth: node.videoWidth, videoHeight: node.videoHeight, pan: px * 100, vw: innerWidth, vh: innerHeight};
  }, fraction);
}

function heldManifest() {
  let release!: () => void, seen!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; }), requested = new Promise<void>(resolve => { seen = resolve; });
  return {release, requested, configure: async (context: Context) => {
    await context.route(MANIFEST, async route => {
      seen();
      await held;
      await route.fallback().catch(() => {});
    });
  }};
}
const playing = (page: Page, id: string) => page.waitForFunction(want => {
  const video = document.querySelector<HTMLVideoElement>('.lobby-stage video');
  return video?.dataset.film === want && video.readyState >= 2;
}, id);

it('東方 lists 楊貴妃 first, with the Chinese name and generated thumbnail', async () => {
  await withFolderLobby(guifeiFirst, options);
}, 120000);

it('the 720x1246 film plays at source size on 390x844 with objectPosition at the manifest idlePan and the whole idle face on screen', async () => {
  await withFolderLobby(async (page: Page) => {
    const at = await selectAndHold(page), face = await at(centre(accepted.faces.idle));
    assert.deepEqual([face.videoWidth, face.videoHeight], [720, 1246]);
    await assertIdleFaceOnScreen(at, accepted.faces.idle, idlePanOf(ID));
  }, options);
}, 120000);

it.each([['chest', 'react-chest.mp4', 0], ['hip', 'react-hip.mp4', 1]] as const)('tapping the %s region plays %s', async (_part, clip, index) => {
  await withFolderLobby(async (page: Page) => {
    const at = await selectAndHold(page), point = await at(centre(accepted.reactions[index].region));
    await page.mouse.click(point.x, point.y);
    await page.waitForFunction(() => { const video = document.querySelector<HTMLVideoElement>('.lobby-film-reaction.is-on'); return !!video && !video.paused && video.currentTime > 0; });
    assert.ok((await page.locator('.lobby-film-reaction.is-on').getAttribute('src'))?.endsWith('/npcs/guifei/' + clip));
  }, options);
}, 120000);

it('a tap outside both regions starts no reaction: it enters the shock segment', async () => {
  await withFolderLobby(async (page: Page) => {
    const at = await selectAndHold(page), point = await pointOutsideRegions(at, accepted.reactions.map(reaction => reaction.region));
    await page.mouse.click(point.x, point.y);
    await page.waitForFunction(selector => document.querySelector<HTMLVideoElement>(selector)!.currentTime >= 12.08, FILM);
    assert.equal(await page.locator('.lobby-film-reaction.is-on').count(), 0);
  }, options);
}, 120000);

it('kills mutation: the registry stops reading the guifei manifest', async () => {
  const from = '...(Array.isArray(guifei?.npcs) ? guifei.npcs : [])';
  let applied = 0;
  await assert.rejects(withFolderLobby(guifeiFirst, {...options, transform: (pathname: string, text: string) => {
    if (pathname !== '/lobby-npc-registry.mjs') return text;
    assert.ok(text.includes(from), 'mutation anchor exists'); applied++;
    return text.replace(from, '');
  }}), error => { assert.ok(error instanceof assert.AssertionError && !/anchor exists/.test(error.message)); console.log('MUTANT_KILLED', error.message); return true; });
  assert.ok(applied > 0);
}, 120000);

it('a held manifest: the old choice plays, every folder opens, 東方 holds its others, only 楊貴妃 is not selectable', async () => {
  const gate = heldManifest();
  try {
    await withFolderLobby(async (page: Page) => {
      await gate.requested;
      await playing(page, 'draconia:v3');
      await eastFolder(page);
      assert.deepEqual(await rows(page), OTHERS);
      await page.locator('[data-show="otohime:v1"]').click();
      await playing(page, 'otohime:v1');
      await openFolders(page);
      await page.locator('[data-group="guardians"]').click();
      assert.equal(await page.locator('[data-group="culture:east-guifei"]').isDisabled(), true, 'the waiting row cannot be entered');
      gate.release();
      // The waiting row of this list settles into a folder holding the checked entry; opening the list again gives the settled snapshot.
      await page.locator('[data-group="culture:east-guifei"]:not([disabled])').waitFor();
      await page.locator('[data-lobby-mode-btn="npc"]').click();
      await page.locator('.lobby-list').waitFor({state: 'hidden'});
      await page.locator('[data-lobby-mode-btn="npc"]').click();
      await page.locator('[data-group="guardians"]').click();
      assert.equal(await page.locator('[data-group="culture:east-guifei"]').count(), 0);
      await page.locator('[data-group="culture:east"]').click();
      assert.deepEqual(await rows(page), [ID, ...OTHERS]);
    }, {...options, configure: gate.configure});
  } finally { gate.release(); }
}, 120000);

it('a held manifest with 楊貴妃 saved: the stage waits for her, the list stays usable, and the answer shows her', async () => {
  const gate = heldManifest(), saved = {...options, saved: {mode: 'npc', sin: ID, off: [] as string[]}};
  try {
    await withFolderLobby(async (page: Page) => {
      await gate.requested;
      await eastFolder(page);
      assert.deepEqual(await rows(page), OTHERS);
      assert.equal(await page.locator('.lobby-stage video').count(), 0, 'nothing else is substituted while the saved choice is undecided');
      gate.release();
      await playing(page, ID);
    }, {...saved, waitForMedia: false, configure: gate.configure});
  } finally { gate.release(); }
}, 120000);

it('a held manifest with 楊貴妃 saved: choosing someone else plays them, and the late answer does not take the stage back', async () => {
  const gate = heldManifest();
  try {
    await withFolderLobby(async (page: Page) => {
      await gate.requested;
      await eastFolder(page);
      await page.locator('[data-show="otohime:v1"]').click();
      await playing(page, 'otohime:v1');
      gate.release();
      // The same answer the old stage call waits on; its continuation ran before this one, then a frame for anything it would have mounted.
      assert.equal(await page.evaluate<string>(`(async () => { const show = await (await import('/lobby-npc-registry.mjs')).pick('${ID}'); await new Promise(requestAnimationFrame); return show?.id; })()`), ID);
      assert.equal(await page.locator('.lobby-stage video').first().getAttribute('data-film'), 'otohime:v1');
    }, {...options, saved: {mode: 'npc', sin: ID, off: [] as string[]}, waitForMedia: false, configure: gate.configure});
  } finally { gate.release(); }
}, 120000);

it.each([['500', {status: 500, body: ''}], ['404', {status: 404, body: ''}], ['malformed', {contentType: 'application/json', body: '{invalid'}]] as const)('a %s manifest removes only 楊貴妃; a saved 楊貴妃 falls back to the default film', async (_label, response) => {
  await withFolderLobby(async (page: Page) => {
    await page.waitForFunction(() => (document.querySelector<HTMLVideoElement>('.lobby-stage video')?.readyState ?? 0) >= 2);
    assert.notEqual(await page.locator('.lobby-stage video').getAttribute('data-film'), ID);
    await eastFolder(page);
    assert.deepEqual(await rows(page), OTHERS);
    await page.locator('.lobby-back').click();
    assert.equal(await page.locator('[data-group="culture:east-guifei"]').count(), 0);
  }, {...options, saved: {mode: 'npc', sin: ID, off: [] as string[]}, waitForMedia: false, configure: async (context: Context) => {
    await context.route(MANIFEST, route => route.fulfill(response));
  }});
}, 120000);
