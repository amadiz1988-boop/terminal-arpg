// Oracle: delivery manifest-draft.json of 草莓仙 and 葡萄仙 (2026-11-06), captured in tests/fixtures/lobby-xian-fruits-assets.json; the films are 1080x1870 and only the chest reacts.
import assert from 'node:assert/strict';
import {it} from 'vitest';
import {withFolderLobby, openFolders} from '../../scripts/lib/lobby-folder-check.mjs';
import accepted from '../fixtures/lobby-xian-fruits-assets.json';
type Page = import('playwright').Page;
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
    return {x: box.left + (box.width - node.videoWidth * k) * px + x * node.videoWidth * k, y: box.top + (box.height - node.videoHeight * k) * py + y * node.videoHeight * k, left: box.left, width: box.width, videoWidth: node.videoWidth, videoHeight: node.videoHeight};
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

it.each(IDS)('%s plays at source size on 390x844 with the idle face inside the middle band', async id => {
  await withFolderLobby(async (page: Page) => {
    const at = await selectAndHold(page, id), face = await at(centre(accepted[id].faces.idle));
    assert.deepEqual([face.videoWidth, face.videoHeight], [1080, 1870]);
    const share = (face.x - face.left) / face.width;
    assert.ok(share >= .35 && share <= .65, `idle face at ${share}`);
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
    const at = await selectAndHold(page, id), point = await at([.5, .9]);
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
