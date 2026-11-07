// Independent oracle: g211-lobby-folder-order/prompt.txt:9-18 and 28-33 (user 11/02).
import assert from 'node:assert/strict';
import {it} from 'vitest';
import {withFolderLobby, openFolders, FOLDER_LABELS, GUARDIAN_LABELS, CHOICE_KEY} from '../../scripts/lib/lobby-folder-check.mjs';
type Page = import('playwright').Page;
type Group = {id: string; label: string; tag?: string; versions: Array<{id: string}>; groups?: Group[]};
const labels = (page: Page) => page.locator('.lobby-item-label').allTextContents();
const back = (page: Page) => page.locator('[data-lobby-back]').click();
const enter = (page: Page, id: string) => page.locator(`[data-group="${id}"]`).click();

// Independent oracle: g211-lobby-no-kafra/prompt.txt:3-4,45-49 (user 11/05).
const KAFRA_FOLDER_LABELS = [...FOLDER_LABELS, '卡普拉'];
function withKafraList(pathname: string, text: string) {
  if (pathname !== '/lobby-stage.mjs') return text;
  const from = 'listGroups(undefined, {deferKafra: true})';
  assert.ok(text.includes(from), 'explicit Kafra fixture anchor exists');
  return text.replace(from, "listGroups([...(await import('./lobby-npc-registry.mjs')).LOBBY_LIST, {id: 'kafra'}], {deferKafra: true})");
}
async function kafraTopFlow(page: Page) {
  await openFolders(page);
  assert.deepEqual(await labels(page), ['美容', '組隊（即將開放）', '守護神（即將開放）']);
  assert.equal(await page.locator('[data-group="kafra"]').count(), 0, 'Kafra is not listed (user 11/05)');
  assert.equal(await page.locator('.lobby-item[data-show]').count(), 0, 'first-layer entries never select a film');
  await enter(page, 'guardians');
  assert.deepEqual(await labels(page), ['七大罪', '仙人', '北歐', '東方', '埃及', '三國', '戰國', '美索不達米亞', '英雄神話', '天使／惡魔', '七福神', '英雄']);
  assert.equal(await page.locator('[data-group="kafra"]').count(), 0, 'Kafra is not a guardian subcategory');
}
it('the default root and guardian folders do not list Kafra', async () => {
  await withFolderLobby(kafraTopFlow);
}, 120000);

it('an explicit Kafra folder keeps its films inside without selecting a film', async () => {
  await withFolderLobby(async (page: Page) => {
    await openFolders(page);
    assert.deepEqual(await labels(page), KAFRA_FOLDER_LABELS);
    assert.equal(await page.locator('.lobby-item[data-show]').count(), 0, 'first-layer entries never select a film');
    const before = await page.evaluate(key => localStorage.getItem(key), CHOICE_KEY);
    await enter(page, 'kafra');
    assert.equal(await page.locator('[data-show^="kafra:"]').count(), 12, 'Kafra films stay inside their folder');
    assert.equal(await page.evaluate(key => localStorage.getItem(key), CHOICE_KEY), before, 'opening Kafra does not select a film');
    await back(page);
    assert.deepEqual(await labels(page), KAFRA_FOLDER_LABELS);
  }, {transform: withKafraList});
}, 120000);

it('kills listing Kafra under guardians', async () => {
  let applied = 0;
  await assert.rejects(withFolderLobby(kafraTopFlow, {transform: (pathname: string, text: string) => {
    if (pathname !== '/lobby-npc-registry.mjs') return text;
    const children = "buildGroups([{id: 'sins'}, {id: 'cultures'}], options)";
    assert.ok(text.includes(children), 'guardian hierarchy mutation anchor exists');
    applied++;
    return text.replace(children, "buildGroups([{id: 'sins'}, {id: 'cultures'}, {id: 'kafra'}], options)");
  }}), error => error instanceof assert.AssertionError);
  assert.ok(applied > 0, 'mutated hierarchy reached the real browser');
}, 120000);

async function folderFlow(page: Page) {
  const groups = await page.evaluate<Group[]>(`(async () => (await import('/lobby-npc-registry.mjs')).listGroups())()`);
  assert.deepEqual(groups.map(group => group.label), FOLDER_LABELS, 'registry names only the three categories');
  assert.deepEqual(groups.map(group => group.id), ['draconia', 'dracolina', 'guardians']);
  const children = groups[2].groups!;
  assert.deepEqual(children.map(group => group.label), GUARDIAN_LABELS, 'guardian subcategories, not characters');
  assert.deepEqual(children.map(group => group.id), ['culture:seven-sins', 'culture:xian', 'culture:norse', 'culture:east', 'culture:egypt', 'culture:three-kingdoms', 'culture:sengoku', 'culture:mesopotamia', 'culture:hero-myth', 'culture:angel-demon', 'culture:lucky-gods', 'culture:heroes']);
  assert.ok([...groups, ...children].every(group => group.tag === undefined), 'category is the label, not a tag');
  assert.deepEqual(groups[2].versions, children.flatMap(group => group.versions), 'parent covers all descendant versions');
  await openFolders(page);
  assert.deepEqual(await labels(page), FOLDER_LABELS);
  assert.equal(await page.locator('.lobby-item-tag').count(), 0);
  assert.equal(await page.locator('.lobby-item-more').count(), 3, 'every folder has a chevron');
  assert.equal(await page.locator('.lobby-item[data-show]').count(), 0, 'no character is playable from the first layer');

  await enter(page, 'guardians');
  assert.deepEqual(await labels(page), GUARDIAN_LABELS);
  assert.equal(await page.locator('.lobby-item-more').count(), GUARDIAN_LABELS.length);
  assert.equal(await page.locator('.lobby-check').count(), 0, 'no pool rings: there is no random pool any more');
  await back(page);

  for (const [id, label, member, name, nested] of [
    ['culture:mesopotamia', '美索不達米亞', 'gilgamesh:v1', '吉爾伽美什', true],
    ['dracolina', '組隊（即將開放）', 'dracolina:v1', 'Dracolina', false],
  ] as const) {
    if (nested) await enter(page, 'guardians');
    const before = await page.evaluate(key => localStorage.getItem(key), CHOICE_KEY);
    await enter(page, id);
    assert.equal(await page.locator('.lobby-back-name').textContent(), label);
    assert.deepEqual(await labels(page), [name], 'single-member folder opens its character layer');
    assert.equal(await page.locator('.lobby-item').getAttribute('data-show'), member);
    assert.equal(await page.locator('.lobby-thumb').count(), 1);
    assert.equal(await page.evaluate(key => localStorage.getItem(key), CHOICE_KEY), before, 'opening folder does not select or persist');
    await back(page);
    assert.deepEqual(await labels(page), nested ? GUARDIAN_LABELS : FOLDER_LABELS, 'back returns exactly one level');
    if (nested) await back(page);
  }
  await enter(page, 'draconia');
  assert.deepEqual(await page.locator('.lobby-item').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-show'))), ['draconia:v2', 'draconia:v3', 'draconia:v4']);
  assert.deepEqual(await labels(page), ['時裝管理員A', '時裝管理員B', '時裝管理員C']);
  assert.equal(new Set(await page.locator('.lobby-thumb').evaluateAll(nodes => nodes.map(node => node.getAttribute('src')))).size, 3);
  assert.equal(await page.locator('[data-show="draconia:v3"][aria-current="true"] .lobby-item-now').textContent(), '目前');
  await back(page);
  await enter(page, 'guardians'); await enter(page, 'culture:mesopotamia');
  await page.locator('[data-show="gilgamesh:v1"]').click();
  await page.waitForFunction(() => document.querySelector<HTMLVideoElement>('.lobby-stage video')?.dataset.film === 'gilgamesh:v1');
  await openFolders(page);
  assert.equal(await page.locator('[data-group="guardians"][aria-current="true"] .lobby-item-now').textContent(), '目前在這群');
  await enter(page, 'guardians');
  assert.equal(await page.locator('[data-group="culture:mesopotamia"][aria-current="true"] .lobby-item-now').textContent(), '目前在這群');
  await enter(page, 'culture:mesopotamia');
  assert.equal(await page.locator('[data-show="gilgamesh:v1"][aria-current="true"] .lobby-item-now').textContent(), '目前');
  await back(page); await back(page);
  assert.deepEqual(await labels(page), FOLDER_LABELS);
}
it('three root folders, guardian subfolders and characters preserve navigation, current markers and the remembered guardian', async () => {
  await withFolderLobby(folderFlow);
}, 120000);

it.each(['valid', 'damaged'])('a pending Kafra manifest does not block the root folders, other subfolders or pinned films (%s)', async response => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  try {
    await withFolderLobby(async (page: Page) => {
      await openFolders(page);
      assert.deepEqual(await labels(page), KAFRA_FOLDER_LABELS);
      assert.equal(await page.locator('[data-group="kafra"]').isDisabled(), true, 'only the pending category waits for its own metadata');
      await enter(page, 'guardians');
      assert.deepEqual(await labels(page), GUARDIAN_LABELS);
      await enter(page, 'culture:mesopotamia');
      await page.locator('[data-show="gilgamesh:v1"]').click();
      await page.waitForFunction(() => document.querySelector<HTMLVideoElement>('.lobby-stage video')?.dataset.film === 'gilgamesh:v1');
      await openFolders(page);
      release();
      await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('[data-group="kafra"]')?.disabled);
      if (response === 'valid') {
        await enter(page, 'kafra');
        assert.equal(await page.locator('[data-show^="kafra:"]').count(), 12, 'the real metadata joins the menu when ready');
        await back(page);
      } else {
        assert.deepEqual(await labels(page), KAFRA_FOLDER_LABELS.filter(label => label !== '卡普拉'), 'damaged metadata removes only its own category');
      }
      assert.equal(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!).sin, CHOICE_KEY), 'gilgamesh:v1', 'the pinned guardian is remembered');
    }, {transform: withKafraList, configure: async (context: import('playwright').BrowserContext) => {
      await context.route('**/kafra-themes-manifest.json', async route => {
        const page = route.request().frame().page();
        await held;
        if (page.isClosed()) return;
        if (response === 'damaged') await route.fulfill({json: {defaultTheme: 'broken', themes: [{id: 'broken', kind: 'film', films: [null]}]}});
        else await route.continue();
      });
    }});
  } finally { release(); }
}, 120000);

it.each([{width: 393, height: 805}, {width: 1440, height: 900}])('Kafra fills the lobby stage without changing the warehouse crop at %j', async viewport => {
  await withFolderLobby(async (page: Page) => {
    await openFolders(page);
    await enter(page, 'kafra');
    await page.locator('[data-show^="kafra:"]').first().click();
    const video = page.locator('.lobby-stage > video.kafra-film');
    await video.waitFor();
    const stageBounds = await page.locator('.lobby-stage').boundingBox(), videoBounds = await video.boundingBox();
    assert.deepEqual(videoBounds, stageBounds, 'Kafra covers the entire lobby rather than the warehouse-sized crop');
    if (viewport.width < 500) {
      const warehouseHeight = await page.evaluate(() => {
        const host = document.createElement('div'); host.className = 'kafra-film-scene';
        const film = document.createElement('video'); film.className = 'kafra-film';
        host.appendChild(film); document.body.appendChild(host);
        const height = getComputedStyle(film).height; host.remove(); return height;
      });
      assert.equal(warehouseHeight, '250px', 'the existing warehouse crop stays unchanged');
    }
  }, {viewport, transform: withKafraList});
}, 120000);

it.each([
  ['beauty promoted to a character', '/lobby-npc-registry.mjs', "label: '美容'", "label: 'Draconia'"],
  ['party promoted to a character', '/lobby-npc-registry.mjs', "label: '組隊（即將開放）'", "label: 'Dracolina'"],
  ['single-member cultures promoted to characters', '/lobby-npc-registry.mjs', "label: group.label, versions}", "label: versions.length === 1 ? versions[0].label : group.label, versions}"],
  ['single-member folders become direct picks', '/lobby-stage.mjs', 'name.dataset.group = item.id;', 'if (item.versions.length === 1) name.dataset.show = item.versions[0].id; else name.dataset.group = item.id;'],
  ['folder chevrons disappear', '/lobby-stage.mjs', "name.append(el('span', 'lobby-item-more', '›'));", ''],
  ['Kafra category is added back to the default root', '/lobby-npc-registry.mjs', "Object.freeze({id: 'guardians'}),", "Object.freeze({id: 'guardians'}),\n  Object.freeze({id: 'kafra'}),"],
  ['back skips a level', '/lobby-stage.mjs', 'view.pop(); renderList();', 'view = []; renderList();'],
  ['parent ring covers only its first child', '/lobby-npc-registry.mjs', 'groups ? groups.flatMap(child => child.versions)', 'groups ? groups[0].versions'],
  ['current marker misses nested members', '/lobby-stage.mjs', 'item.versions.some(version => version.id === current)', '!item.groups && item.versions.some(version => version.id === current)'],
])('kills in-memory regression: %s', async (_name, file, from, to) => {
  let applied = 0;
  await assert.rejects(withFolderLobby(folderFlow, {transform: (pathname: string, text: string) => {
    if (pathname !== file) return text;
    assert.ok(text.includes(from), 'mutation anchor exists'); applied++;
    return text.replace(from, () => to);
  }}), error => error instanceof assert.AssertionError || (_name !== 'Kafra category is added back to the default root' && error instanceof Error && error.name === 'TimeoutError'));
  assert.ok(applied > 0, 'mutated response reached the browser');
}, 120000);
