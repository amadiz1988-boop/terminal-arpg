// Oracle: approved hero manifest-draft.json (2026-11-04); exact source frames are 1280x854, never cropped to 720.
import assert from 'node:assert/strict';
import {it} from 'vitest';
import {withFolderLobby, openFolders} from '../../scripts/lib/lobby-folder-check.mjs';
type Page = import('playwright').Page;
const heroes = [
  {id: 'hero_odin:v1', name: '奧丁', face: [.395, .15], chest: [.443, .405]},
  {id: 'hero_qinshihuang:v1', name: '秦始皇', face: [.69, .17], chest: [.674, .431]},
  {id: 'hero_tesla:v1', name: '特斯拉', face: [.63, .22], chest: [.704, .474]},
  {id: 'hero_kojiro:v1', name: '小次郎', face: [.72, .22], chest: [.774, .395]},
  {id: 'hero_satan:v1', name: '撒旦', face: [.6, .21], chest: [.593, .387]},
  {id: 'hero_shakya:v1', name: '釋迦', face: [.635, .19], chest: [.644, .442]},
];
const options = {viewport: {width: 390, height: 844}, saved: {mode: 'npc', sin: 'draconia:v3', off: [] as string[]}};
async function heroFolder(page: Page) {
  await openFolders(page);
  await page.locator('[data-group="guardians"]').click();
  const folder = page.locator('[data-group="culture:heroes"]');
  assert.equal(await folder.count(), 1, '英雄 folder is registered');
  assert.equal(await folder.locator('.lobby-item-label').textContent(), '英雄');
  await folder.scrollIntoViewIfNeeded(); await folder.click();
  assert.deepEqual(await page.locator('[data-show]').evaluateAll(rows => rows.map(row => row.getAttribute('data-show'))), heroes.map(hero => hero.id));
  assert.deepEqual(await page.locator('[data-show] .lobby-item-label').allTextContents(), heroes.map(hero => hero.name));
  assert.ok((await page.locator('[data-show] .lobby-item-label').allTextContents()).every(name => !/[A-Za-z]/.test(name)), 'no English player-facing names');
  for (const hero of heroes) {
    const image = page.locator(`[data-show="${hero.id}"] img`);
    assert.ok((await image.getAttribute('src'))?.includes('/npcs/thumbs/' + hero.id.replace(':', '-') + '.webp'));
    assert.ok(await image.evaluate(async (node: HTMLImageElement) => { await node.decode(); return node.naturalWidth === 88 && node.naturalHeight === 56; }));
  }
}
it('pantheon 英雄 folder contains exactly the six approved heroes, names and generated thumbnails', async () => {
  await withFolderLobby(heroFolder, options);
}, 120000);

it('英雄 contribution shows only Chinese item names', async () => {
  await withFolderLobby(async (page: Page) => {
    await heroFolder(page);
    await page.locator('[data-show="hero_odin:v1"]').click();
    await page.waitForFunction(() => document.querySelector<HTMLVideoElement>('.lobby-stage video')?.dataset.film === 'hero_odin:v1');
    await page.locator('.lobby-stage video:not(.lobby-film-reaction)').evaluate((video: HTMLVideoElement) => { video.pause(); video.currentTime = .2; });
    await page.locator('.lobby-show').click();
    await page.locator('.lobby-card-name').filter({hasText: '奧丁'}).waitFor();
    await page.locator('[data-lobby-contribute]').click();
    await page.locator('[data-calc="1"]').click();
    await page.locator('[data-calc="ok"]').click();
    assert.equal(await page.locator('.lobby-confirm .lobby-dialog-coin').getAttribute('alt'), '轉蛋代幣');
    assert.ok(!/[A-Za-z]/.test(await page.locator('.lobby-confirm-text').innerText()));
  }, {...options, configure: async (context: import('playwright').BrowserContext) => {
    // This account fixture has no gacha media route; retain the real product alt/name logic with a decodable icon.
    await context.route('**/api/gacha/assets/gods/item-icons/gacha-currency.png', route => route.fulfill({contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64')}));
  }});
}, 120000);

it('pending optional 英雄 manifest does not block the stored old film or old folders, then becomes ready in approved order', async () => {
  let release!: () => void, requested = false;
  const held = new Promise<void>(resolve => { release = resolve; });
  try {
    await withFolderLobby(async (page: Page) => {
      assert.equal(await page.locator('.lobby-stage video').getAttribute('data-film'), 'draconia:v3');
      await openFolders(page);
      await page.locator('[data-group="draconia"]').click();
      assert.deepEqual(await page.locator('[data-show]').evaluateAll(rows => rows.map(row => row.getAttribute('data-show'))), ['draconia:v2', 'draconia:v3', 'draconia:v4']);
      await page.locator('[data-lobby-back]').click();
      await page.locator('[data-group="guardians"]').click();
      await page.locator('[data-group="culture:norse"]').waitFor();
      assert.ok(requested, 'heroes request is held while old choices are usable');
      const folder = page.locator('[data-group="culture:heroes"]');
      assert.ok(await folder.count() === 0 || await folder.isDisabled(), 'unresolved heroes cannot be selected');
      release();
      await page.waitForFunction(() => { const button = document.querySelector<HTMLButtonElement>('[data-group="culture:heroes"]'); return !!button && !button.disabled; });
      await folder.click();
      assert.deepEqual(await page.locator('[data-show]').evaluateAll(rows => rows.map(row => row.getAttribute('data-show'))), heroes.map(hero => hero.id));
      assert.deepEqual(await page.locator('[data-show] .lobby-item-label').allTextContents(), heroes.map(hero => hero.name));
    }, {...options, configure: async context => {
      await context.route('**/api/auction/assets/npcs/lobby-heroes-manifest.json', async route => {
        requested = true;
        await held;
        await route.fallback();
      });
    }});
  } finally { release(); }
}, 120000);

async function framing(page: Page, hero: typeof heroes[number], react = false) {
  await heroFolder(page);
  await page.locator(`[data-show="${hero.id}"]`).click();
  await page.waitForFunction(id => document.querySelector<HTMLVideoElement>('.lobby-stage video')?.dataset.film === id, hero.id);
  await page.waitForFunction(() => [...document.querySelectorAll<HTMLVideoElement>('.lobby-stage video')].every(video => video.readyState >= 2));
  // Wait for the presented idle frame, not a wall-clock estimate of playback.
  await page.locator('.lobby-stage video:not(.lobby-film-reaction)').evaluate(async (node: HTMLVideoElement) => {
    node.pause(); node.currentTime = .2;
    await new Promise<void>(resolve => node.requestVideoFrameCallback(() => resolve()));
  });
  const info = await page.locator('.lobby-stage video:not(.lobby-film-reaction)').evaluate(async (node: HTMLVideoElement, {face, chest}) => {
    const poster = new Image(); poster.src = node.poster; await poster.decode();
    const box = node.getBoundingClientRect(), k = Math.max(box.width / node.videoWidth, box.height / node.videoHeight);
    const [px, py] = getComputedStyle(node).objectPosition.split(' ').map(part => parseFloat(part) / 100);
    const point = ([x, y]: number[]) => ({x: box.left + (box.width - node.videoWidth * k) * px + x * node.videoWidth * k, y: box.top + (box.height - node.videoHeight * k) * py + y * node.videoHeight * k});
    return {width: node.videoWidth, height: node.videoHeight, posterWidth: poster.naturalWidth, face: point(face), chest: point(chest), left: box.left, boxWidth: box.width, reactionHeight: document.querySelector<HTMLVideoElement>('.lobby-film-reaction')?.videoHeight};
  }, hero);
  assert.deepEqual([info.width, info.height, info.reactionHeight], [1280, 854, 854]);
  assert.ok(info.posterWidth > 0);
  const fraction = (info.face.x - info.left) / info.boxWidth;
  assert.ok(fraction >= .35 && fraction <= .65, `${hero.name} face is within 35%-65%: ${fraction}`);
  // These six faces can be centred without clamping. Independent pixel oracle also kills a 720-height cover assumption hidden by the broad band.
  assert.ok(Math.abs(info.face.x - info.left - info.boxWidth / 2) < .2, `${hero.name} source-size face centre: ${info.face.x}`);
  if (react) {
    await page.locator('.lobby-eye').click();
    await page.mouse.click(info.chest.x, info.chest.y);
    await page.waitForFunction(() => { const video = document.querySelector<HTMLVideoElement>('.lobby-film-reaction.is-on'); return !!video && !video.paused && video.currentTime > 0; });
    assert.ok((await page.locator('.lobby-film-reaction.is-on').getAttribute('src'))?.includes(`/npcs/${hero.id.split(':')[0]}/wobble-bust-shy.mp4`));
  }
}
it.each(heroes)('$name original 1280x854 idle centres the face at 390x844 and chest reaction plays', async hero => {
  await withFolderLobby((page: Page) => framing(page, hero, true), options);
}, 120000);

it.each(['hero_odin', 'hero_satan', 'hero_shakya'].map(id => [`${id} omitted`, '...(Array.isArray(heroes?.npcs) ? heroes.npcs : [])', `...(Array.isArray(heroes?.npcs) ? heroes.npcs.filter(npc => npc.id !== '${id}:v1') : [])`]))('kills mutation: %s', async (_label, from, to) => {
  let applied = 0;
  await assert.rejects(withFolderLobby(heroFolder, {...options, transform: (pathname: string, text: string) => {
    if (pathname !== '/lobby-npc-registry.mjs') return text;
    assert.ok(text.includes(from), 'mutation anchor exists'); applied++;
    return text.replace(from, to);
  }}), error => { assert.ok(error instanceof assert.AssertionError && !/anchor exists|registration exists/.test(error.message)); console.log('MUTANT_KILLED', error.message); return true; });
  assert.ok(applied > 0);
}, 120000);

it('kills mutation: M36 英雄 folder registration deleted', async () => {
  let applied = 0;
  await assert.rejects(withFolderLobby(heroFolder, {...options, configure: async (context: import('playwright').BrowserContext) => {
    await context.route(/\/lobby-showcase-layout\.json(\?.*)?$/, async route => {
      const response = await route.fetch(), layout = await response.json();
      const index = layout.lobbyGroups.findIndex((group: {id: string}) => group.id === 'heroes');
      assert.ok(index >= 0, 'folder registration exists'); applied++;
      layout.lobbyGroups.splice(index, 1);
      await route.fulfill({response, json: layout});
    });
  }}), error => { assert.ok(error instanceof assert.AssertionError && !/anchor exists|registration exists/.test(error.message)); console.log('MUTANT_KILLED', error.message); return true; });
  assert.ok(applied > 0);
}, 120000);

it.each([heroes[0], heroes[4], heroes[5]])('kills mutation: $name 16:9 cover calculation on a real 1280x854 hero', async hero => {
  let applied = 0;
  await assert.rejects(withFolderLobby((page: Page) => framing(page, hero), {...options, configure: async (context: import('playwright').BrowserContext) => {
    await context.route(/\/film-stage\.mjs(\?.*)?$/, async route => {
      const response = await route.fetch(), text = await response.text();
      const from = 'setPosition(coverFocusPosition(at, {w: video.clientWidth, h: video.clientHeight}, {w: video.videoWidth, h: video.videoHeight}));';
      assert.ok(text.includes(from), 'mutation anchor exists'); applied++;
      await route.fulfill({response, body: text.replace(from, 'setPosition(coverFocusPosition(at, {w: video.clientWidth, h: video.clientHeight}, {w: 1280, h: 720}));')});
    });
  }}), error => { assert.ok(error instanceof assert.AssertionError && !/anchor exists|registration exists/.test(error.message)); console.log('MUTANT_KILLED', error.message); return true; });
  assert.ok(applied > 0);
}, 120000);
