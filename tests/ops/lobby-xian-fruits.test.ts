// Oracle: delivery manifest-draft.json of 草莓仙 and 葡萄仙 (2026-11-06), captured in tests/fixtures/lobby-xian-fruits-assets.json; the delivered films are 1080x1870 (the lobby plays their 720x1246 copies, layout.films) and only the chest reacts.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {it} from 'vitest';
import {resolveAuctionAssetRoot} from '../../scripts/lib/auction-asset-root.mjs';
import {withFolderLobby, openFolders} from '../../scripts/lib/lobby-folder-check.mjs';
import accepted from '../fixtures/lobby-xian-fruits-assets.json';
type Page = import('playwright').Page;
type FramePoint = {x: number, y: number, pan: number, vw: number, vh: number};
const IDS = Object.keys(accepted) as Array<keyof typeof accepted>;
const ORDER = ['strawberry:v1', 'grape:v1', 'blueberry:v1'], LABELS = ['草莓仙', '葡萄仙', '藍莓仙'];
const options = {viewport: {width: 390, height: 844}, saved: {mode: 'npc', sin: 'draconia:v3', off: [] as string[]}};
const FILM = '.lobby-stage video:not(.lobby-film-reaction)';
const centre = ([left, top, right, bottom]: number[]) => [(left + right) / 2, (top + bottom) / 2];
const READ = "const xian = await loadOptionalJson('lobby-xian', 'npcs/lobby-xian-manifest-r2.json');";

async function xianFolder(page: Page) {
  await openFolders(page);
  await page.locator('[data-group="guardians"]').click();
  await page.locator('[data-group="culture:xian"]').click();
  assert.deepEqual(await page.locator('[data-show]').evaluateAll(rows => rows.map(row => row.getAttribute('data-show'))), ORDER);
  assert.deepEqual(await page.locator('[data-show] .lobby-item-label').allTextContents(), LABELS);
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
async function selectAndHold(page: Page, id: string) {
  await xianFolder(page);
  await page.locator(`[data-show="${id}"]`).click();
  await page.waitForFunction(want => document.querySelector<HTMLVideoElement>('.lobby-stage video')?.dataset.film === want, id);
  await page.waitForFunction(selector => {
    const film = document.querySelector<HTMLVideoElement>(selector), clips = [...document.querySelectorAll<HTMLVideoElement>('.lobby-film-reaction')];
    return !!film && film.readyState >= 2 && clips.length === 1 && clips.every(clip => clip.readyState >= 1);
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

it('仙人 lists 草莓仙, 葡萄仙, 藍莓仙 in that order, each with its generated thumbnail', async () => {
  await withFolderLobby(async (page: Page) => {
    await xianFolder(page);
    for (const id of ORDER) {
      const image = page.locator(`[data-show="${id}"] img`);
      assert.ok((await image.getAttribute('src'))?.includes(`/npcs/thumbs/${id.replace(':', '-')}.webp`), id);
      assert.ok(await image.evaluate(async (node: HTMLImageElement) => { await node.decode(); return node.naturalWidth === 88 && node.naturalHeight === 56; }), id);
    }
  }, options);
}, 120000);

it.each(IDS)('%s plays at source size on 390x844 with objectPosition at the manifest idlePan and the whole idle face on screen', async id => {
  await withFolderLobby(async (page: Page) => {
    const at = await selectAndHold(page, id), face = await at(centre(accepted[id].faces.idle));
    assert.deepEqual([face.videoWidth, face.videoHeight], [720, 1246]);
    await assertIdleFaceOnScreen(at, accepted[id].faces.idle, idlePanOf(id));
  }, options);
}, 120000);

it.each(IDS)('tapping the chest of %s plays its react-chest clip', async id => {
  await withFolderLobby(async (page: Page) => {
    const at = await selectAndHold(page, id), point = await at(centre(accepted[id].reactions[0].region));
    await page.mouse.click(point.x, point.y);
    await page.waitForFunction(() => { const video = document.querySelector<HTMLVideoElement>('.lobby-film-reaction.is-on'); return !!video && !video.paused && video.currentTime > 0; });
    assert.ok((await page.locator('.lobby-film-reaction.is-on').getAttribute('src'))?.endsWith('/' + accepted[id].reactions[0].clip));
  }, options);
}, 120000);

it.each(IDS)('a tap outside the chest of %s starts no reaction: it enters the shock segment', async id => {
  await withFolderLobby(async (page: Page) => {
    const at = await selectAndHold(page, id), point = await pointOutsideRegions(at, accepted[id].reactions.map(reaction => reaction.region));
    await page.mouse.click(point.x, point.y);
    await page.waitForFunction(selector => document.querySelector<HTMLVideoElement>(selector)!.currentTime >= 12.08, FILM);
    assert.equal(await page.locator('.lobby-film-reaction.is-on').count(), 0);
  }, options);
}, 120000);

it.each([
  ['back to the old file name', "const xian = await loadOptionalJson('lobby-xian', 'npcs/lobby-xian-manifest.json');", /strawberry:v1/],
  ['the reading line deleted', '', /Timeout/],   // xian is then undefined, the list throws and the lobby never finishes loading
])('kills mutation: registry %s', async (_label, replacement, killedBy) => {
  let applied = 0;
  await assert.rejects(withFolderLobby(xianFolder, {...options, transform: (pathname: string, text: string) => {
    if (pathname !== '/lobby-npc-registry.mjs') return text;
    assert.equal(text.split(READ).length, 2, 'mutation anchor is unique'); applied++;
    return text.replace(READ, replacement);
  }}), error => { assert.match(String(error), killedBy); return true; });
  assert.ok(applied > 0);
}, 120000);
