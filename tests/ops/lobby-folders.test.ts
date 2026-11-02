// Independent oracle: g211-lobby-folder-order/prompt.txt:9-18 and 28-33 (user 11/02).
import assert from 'node:assert/strict';
import {it} from 'vitest';
import {withFolderLobby, openFolders, FOLDER_LABELS, GUARDIAN_LABELS, CHOICE_KEY} from '../../scripts/lib/lobby-folder-check.mjs';
type Page = import('playwright').Page;
type Group = {id: string; label: string; tag?: string; versions: Array<{id: string}>; groups?: Group[]};
const labels = (page: Page) => page.locator('.lobby-item-label').allTextContents();
const back = (page: Page) => page.locator('[data-lobby-back]').click();
const enter = (page: Page, id: string) => page.locator(`[data-group="${id}"]`).click();
const check = (page: Page, id: string) => page.locator(`[data-check-group="${id}"]`);

// Independent oracle: g211-lobby-kafra-top/prompt.txt:2-5 (user 11/02).
async function kafraTopFlow(page: Page) {
  await openFolders(page);
  assert.deepEqual(await labels(page), ['隨機', '美容', '組隊（即將開放）', '守護神（即將開放）', '卡普拉']);
  assert.equal(await page.locator('[data-group="kafra"]').count(), 1, 'Kafra is a first-layer folder');
  assert.equal(await page.locator('.lobby-item[data-show]:not(.lobby-random)').count(), 0, 'first-layer entries never select a film');
  const before = await page.evaluate(key => localStorage.getItem(key), CHOICE_KEY);
  await enter(page, 'kafra');
  assert.equal(await page.locator('[data-show^="kafra:"]').count(), 12, 'Kafra films stay inside their folder');
  assert.equal(await page.evaluate(key => localStorage.getItem(key), CHOICE_KEY), before, 'opening Kafra does not select a film');
  await back(page);
  await enter(page, 'guardians');
  assert.deepEqual(await labels(page), ['七大罪', '北歐', '東方', '埃及', '三國', '戰國', '美索不達米亞', '英雄神話', '天使／惡魔']);
  assert.equal(await page.locator('[data-group="kafra"]').count(), 0, 'Kafra is not a guardian subcategory');
}
it('Kafra is a separate first-layer folder, after guardians, with films inside', async () => {
  await withFolderLobby(kafraTopFlow);
}, 120000);

it('kills moving Kafra back under guardians', async () => {
  let applied = 0;
  await assert.rejects(withFolderLobby(kafraTopFlow, {transform: (pathname: string, text: string) => {
    if (pathname !== '/lobby-npc-registry.mjs') return text;
    const root = "Object.freeze({id: 'guardians'}),\n  Object.freeze({id: 'kafra'}),";
    const children = "listGroups([{id: 'sins'}, {id: 'cultures'}], options)";
    assert.ok(text.includes(root) && text.includes(children), 'both hierarchy mutation anchors exist');
    applied++;
    return text.replace(root, "Object.freeze({id: 'guardians'}),").replace(children, "listGroups([{id: 'sins'}, {id: 'cultures'}, {id: 'kafra'}], options)");
  }}), error => error instanceof assert.AssertionError);
  assert.ok(applied > 0, 'mutated hierarchy reached the real browser');
}, 120000);

async function folderFlow(page: Page) {
  const groups = await page.evaluate<Group[]>(`(async () => (await import('/lobby-npc-registry.mjs')).listGroups())()`);
  assert.deepEqual(groups.map(group => group.label), FOLDER_LABELS, 'registry names only the four categories');
  assert.deepEqual(groups.map(group => group.id), ['draconia', 'dracolina', 'guardians', 'kafra']);
  const children = groups[2].groups!;
  assert.deepEqual(children.map(group => group.label), GUARDIAN_LABELS, 'guardian subcategories, not characters');
  assert.deepEqual(children.map(group => group.id), ['culture:seven-sins', 'culture:norse', 'culture:east', 'culture:egypt', 'culture:three-kingdoms', 'culture:sengoku', 'culture:mesopotamia', 'culture:hero-myth', 'culture:angel-demon']);
  assert.ok([...groups, ...children].every(group => group.tag === undefined), 'category is the label, not a tag');
  assert.deepEqual(groups[2].versions, children.flatMap(group => group.versions), 'parent ring covers all descendant versions');
  await openFolders(page);
  assert.deepEqual(await labels(page), ['隨機', ...FOLDER_LABELS]);
  assert.equal(await page.locator('.lobby-item-tag').count(), 0);
  assert.equal(await page.locator('.lobby-item-more').count(), 4, 'every folder has a chevron');
  assert.equal(await page.locator('.lobby-item[data-show]:not(.lobby-random)').count(), 0, 'no character is playable from the first layer');

  // Whole-parent and child toggles agree; return to the original saved exclusions afterwards.
  assert.equal(await check(page, 'guardians').getAttribute('data-state'), 'some');
  await check(page, 'guardians').click();
  assert.equal(await check(page, 'guardians').getAttribute('data-state'), 'all');
  await check(page, 'guardians').click();
  assert.equal(await check(page, 'guardians').getAttribute('data-state'), 'none');
  await enter(page, 'guardians');
  assert.deepEqual(await labels(page), GUARDIAN_LABELS);
  assert.deepEqual(await page.locator('.lobby-check').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-state'))), GUARDIAN_LABELS.map(() => 'none'));
  assert.equal(await page.locator('.lobby-item-more').count(), GUARDIAN_LABELS.length);
  await check(page, 'culture:mesopotamia').click();
  await back(page);
  assert.equal(await check(page, 'guardians').getAttribute('data-state'), 'some', 'child toggle updates parent');
  await check(page, 'guardians').click();
  await enter(page, 'guardians');
  await check(page, 'culture:mesopotamia').click();
  await back(page);

  for (const [id, label, member, name, nested] of [
    ['culture:mesopotamia', '美索不達米亞', 'gilgamesh:v1', '吉爾伽美什', true],
    ['dracolina', '組隊（即將開放）', 'dracolina:v1', 'Dracolina', false],
  ] as const) {
    if (nested) await enter(page, 'guardians');
    assert.equal(await check(page, id).getAttribute('data-state'), 'none', 'saved off id still excludes the member');
    const before = await page.evaluate(key => localStorage.getItem(key), CHOICE_KEY);
    await enter(page, id);
    assert.equal(await page.locator('.lobby-back-name').textContent(), label);
    assert.deepEqual(await labels(page), [name], 'single-member folder opens its character layer');
    assert.equal(await page.locator('.lobby-item').getAttribute('data-show'), member);
    assert.equal(await page.locator('.lobby-thumb').count(), 1);
    assert.equal(await page.locator('.lobby-check').getAttribute('data-state'), 'none');
    assert.equal(await page.evaluate(key => localStorage.getItem(key), CHOICE_KEY), before, 'opening folder does not select or persist');
    await back(page);
    assert.deepEqual(await labels(page), nested ? GUARDIAN_LABELS : ['隨機', ...FOLDER_LABELS], 'back returns exactly one level');
    await check(page, id).click();
    assert.equal(await check(page, id).getAttribute('data-state'), 'all');
    await check(page, id).click();
    assert.equal(await check(page, id).getAttribute('data-state'), 'none');
    if (nested) await back(page);
  }
  assert.equal(await check(page, 'draconia').getAttribute('data-state'), 'some');
  await enter(page, 'draconia');
  assert.deepEqual(await page.locator('.lobby-item').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-show'))), ['draconia:v2', 'draconia:v3', 'draconia:v4']);
  assert.deepEqual(await labels(page), ['Draconia', 'Draconia', 'Draconia']);
  assert.equal(new Set(await page.locator('.lobby-thumb').evaluateAll(nodes => nodes.map(node => node.getAttribute('src')))).size, 3);
  assert.equal(await page.locator('[data-show="draconia:v3"][aria-current="true"] .lobby-item-now').textContent(), '目前');
  const choice = await page.evaluate(key => JSON.parse(localStorage.getItem(key)!) as {off: string[]}, CHOICE_KEY);
  assert.deepEqual([...choice.off].sort(), ['dracolina:v1', 'draconia:v2', 'gilgamesh:v1']);
  const pool = await page.evaluate<string[]>(`(async () => { const {listGroups} = await import('/lobby-npc-registry.mjs'); const {poolOf, readChoice} = await import('/lobby-stage.mjs'); return poolOf(await listGroups(), readChoice().off); })()`);
  assert.equal(new Set(pool).size, pool.length, 'parent aggregation does not duplicate random candidates');
  for (const id of choice.off) assert.ok(!pool.includes(id), 'saved version id excluded: ' + id);
  assert.ok(pool.includes('draconia:v3') && pool.includes('draconia:v4'));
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
  assert.deepEqual(await labels(page), ['隨機', ...FOLDER_LABELS]);
}
it('four root folders, guardian subfolders and characters preserve navigation, recursive rings, current markers and stored version exclusions', async () => {
  await withFolderLobby(folderFlow);
}, 120000);

it.each(['valid', 'damaged'])('a pending Kafra manifest does not block the root folders, other subfolders or pinned films (%s)', async response => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  try {
    await withFolderLobby(async (page: Page) => {
      await openFolders(page);
      assert.deepEqual(await labels(page), ['隨機', ...FOLDER_LABELS]);
      assert.equal(await check(page, 'guardians').isDisabled(), false, 'independent Kafra metadata does not block the guardian parent toggle');
      assert.equal(await check(page, 'kafra').isDisabled(), true, 'unknown Kafra versions cannot be silently omitted from its whole-folder toggle');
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
        assert.equal(await check(page, 'kafra').isDisabled(), false, 'the whole-folder ring resumes with the complete validated Kafra versions');
        await enter(page, 'kafra');
        assert.equal(await page.locator('[data-show^="kafra:"]').count(), 12, 'the real metadata joins the menu when ready');
        await back(page);
      } else {
        assert.deepEqual(await labels(page), ['隨機', ...FOLDER_LABELS.filter(label => label !== '卡普拉')], 'damaged metadata removes only its own category');
      }
      assert.equal(await check(page, 'guardians').isDisabled(), false, 'the guardian parent ring keeps its complete validated descendants');
      assert.deepEqual(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!).off, CHOICE_KEY), ['gilgamesh:v1', 'dracolina:v1', 'draconia:v2']);
    }, {configure: async (context: import('playwright').BrowserContext) => {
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
  }, {viewport});
}, 120000);

it.each([
  ['beauty promoted to a character', '/lobby-npc-registry.mjs', "label: '美容'", "label: 'Draconia'"],
  ['party promoted to a character', '/lobby-npc-registry.mjs', "label: '組隊（即將開放）'", "label: 'Dracolina'"],
  ['single-member cultures promoted to characters', '/lobby-npc-registry.mjs', "label: group.label, versions}", "label: versions.length === 1 ? versions[0].label : group.label, versions}"],
  ['single-member folders become direct picks', '/lobby-stage.mjs', 'name.dataset.group = item.id;', 'if (item.versions.length === 1) name.dataset.show = item.versions[0].id; else name.dataset.group = item.id;'],
  ['folder chevrons disappear', '/lobby-stage.mjs', "name.append(el('span', 'lobby-item-more', '›'));", ''],
  ['saved exclusions are ignored', '/lobby-stage.mjs', 'versionIds(groups).filter(id => !off.includes(id))', 'versionIds(groups)'],
  ['group checkbox toggles a different version', '/lobby-stage.mjs', 'group.id === ringBtn.dataset.checkGroup', "group.id === 'draconia'"],
  ['Kafra category is omitted', '/lobby-npc-registry.mjs', "{id: 'kafra'}", "{id: 'missing'}"],
  ['back skips a level', '/lobby-stage.mjs', 'view.pop(); renderList();', 'view = []; renderList();'],
  ['parent ring covers only its first child', '/lobby-npc-registry.mjs', 'groups ? groups.flatMap(child => child.versions)', 'groups ? groups[0].versions'],
  ['current marker misses nested members', '/lobby-stage.mjs', 'item.versions.some(version => version.id === current)', '!item.groups && item.versions.some(version => version.id === current)'],
])('kills in-memory regression: %s', async (_name, file, from, to) => {
  let applied = 0;
  await assert.rejects(withFolderLobby(folderFlow, {transform: (pathname: string, text: string) => {
    if (pathname !== file) return text;
    assert.ok(text.includes(from), 'mutation anchor exists'); applied++;
    return text.replace(from, () => to);
  }}), error => error instanceof assert.AssertionError || (error instanceof Error && error.name === 'TimeoutError'));
  assert.ok(applied > 0, 'mutated response reached the browser');
}, 120000);
