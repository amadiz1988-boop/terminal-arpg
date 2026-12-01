// Oracle: delivery manifest-draft.json (2026-11-06); the portrait film is 720x1246, regions are fractions of that frame.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {it} from 'vitest';
import {resolveAuctionAssetRoot} from '../../scripts/lib/auction-asset-root.mjs';
import {withFolderLobby, openFolders} from '../../scripts/lib/lobby-folder-check.mjs';
import accepted from '../fixtures/lobby-xian-assets.json';
type Page = import('playwright').Page;
type FramePoint = {x: number, y: number, pan: number, vw: number, vh: number};
const ID = 'blueberry:v1';
const options = {viewport: {width: 390, height: 844}, saved: {mode: 'npc', sin: 'draconia:v3', off: [] as string[]}};
const FILM = '.lobby-stage video:not(.lobby-film-reaction)';
const centre = ([left, top, right, bottom]: number[]) => [(left + right) / 2, (top + bottom) / 2];

async function guardianLabels(page: Page) {
  await openFolders(page);
  await page.locator('[data-group="guardians"]').click();
  return page.locator('[data-group] .lobby-item-label').allTextContents();
}

async function xianFolder(page: Page) {
  assert.deepEqual((await guardianLabels(page)).slice(0, 3), ['七大罪', '仙人', '北歐'], '仙人 sits after 七大罪 and before 北歐');
  await page.locator('[data-group="culture:xian"]').click();
  assert.deepEqual(await page.locator('[data-show]').evaluateAll(rows => rows.map(row => row.getAttribute('data-show'))), ['strawberry:v1', 'grape:v1', ID]);
  assert.deepEqual(await page.locator('[data-show] .lobby-item-label').allTextContents(), ['草莓仙', '葡萄仙', '藍莓仙']);
  const image = page.locator(`[data-show="${ID}"] img`);
  assert.ok((await image.getAttribute('src'))?.includes('/npcs/thumbs/blueberry-v1.webp'));
  assert.ok(await image.evaluate(async (node: HTMLImageElement) => { await node.decode(); return node.naturalWidth === 88 && node.naturalHeight === 56; }));
}

// The real manifest's idlePan for an id (0 to 1): the film's idle framing the page must apply on a covering portrait frame.
const idlePanOf = (id: string) => JSON.parse(readFileSync(join(resolveAuctionAssetRoot(), 'npcs/lobby-xian-manifest-r2.json'), 'utf8')).npcs.find((npc: {id: string}) => npc.id === id).idlePan as number;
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
  await xianFolder(page);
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

it('守護神 lists 仙人 second with 藍莓仙 third, the Chinese name and generated thumbnail', async () => {
  await withFolderLobby(xianFolder, options);
}, 120000);

it('the portrait film plays at source size on 390x844 with objectPosition at the manifest idlePan and the whole idle face on screen', async () => {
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
    assert.ok((await page.locator('.lobby-film-reaction.is-on').getAttribute('src'))?.endsWith('/npcs/blueberry/' + clip));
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

it('kills mutation: the registry stops reading the 仙人 manifest', async () => {
  const from = '...(Array.isArray(xian?.npcs) ? xian.npcs : [])';
  let applied = 0;
  await assert.rejects(withFolderLobby(xianFolder, {...options, transform: (pathname: string, text: string) => {
    if (pathname !== '/lobby-npc-registry.mjs') return text;
    assert.ok(text.includes(from), 'mutation anchor exists'); applied++;
    return text.replace(from, '');
  }}), error => { assert.ok(error instanceof assert.AssertionError && !/anchor exists/.test(error.message)); console.log('MUTANT_KILLED', error.message); return true; });
  assert.ok(applied > 0);
}, 120000);

it('a missing 仙人 manifest removes only that folder (optional file)', async () => {
  await withFolderLobby(async (page: Page) => {
    const labels = await guardianLabels(page);
    assert.deepEqual(labels.slice(0, 2), ['七大罪', '北歐']);
    assert.ok(!labels.includes('仙人'));
  }, {...options, configure: async (context: import('playwright').BrowserContext) => {
    await context.route('**/npcs/lobby-xian-manifest-r2.json', route => route.fulfill({status: 404, body: ''}));
  }});
}, 120000);

it.each([
  ['idleEnd missing', (npc: Record<string, unknown>) => { npc.timeline = {shockAt: 12.08, shockHit: 12.26, returnAt: 18.3}; }],
  ['idlePan and fxTheme missing', (npc: Record<string, unknown>) => { delete npc.idlePan; delete npc.fxTheme; }],
  ['unknown extra field', (npc: Record<string, unknown>) => { npc.futureField = {any: 1}; }],
])('registry validation keeps the entry whatever the portrait-only fields hold: %s', async (_label, edit) => {
  await withFolderLobby(xianFolder, {...options, configure: async (context: import('playwright').BrowserContext) => {
    await context.route('**/npcs/lobby-xian-manifest-r2.json', async route => {
      const manifest = JSON.parse(readFileSync(join(resolveAuctionAssetRoot(), 'npcs/lobby-xian-manifest-r2.json'), 'utf8'));
      edit(manifest.npcs[0]);
      await route.fulfill({json: manifest});
    });
  }});
}, 120000);
