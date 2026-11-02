// Independent oracle: g211-lobby-folder-order/prompt.txt:9-18 (user 11/02).
import assert from 'node:assert/strict';
import {it} from 'vitest';
import {withFolderLobby, openFolders, FOLDER_LABELS, CHOICE_KEY} from '../../scripts/lib/lobby-folder-check.mjs';
type Page = import('playwright').Page;

async function folderFlow(page: Page) {
  const groups = await page.evaluate<Array<{id: string; label: string; tag?: string}>>(`(async () => (await import('/lobby-npc-registry.mjs')).listGroups())()`);
  assert.deepEqual(groups.map(group => group.label), FOLDER_LABELS, 'registry names only categories');
  assert.ok(groups.every(group => group.tag === undefined), 'category is the label, not a tag');
  assert.deepEqual(groups.map(group => group.id), ['draconia', 'dracolina', 'sins', 'culture:norse', 'culture:east', 'culture:egypt', 'culture:three-kingdoms', 'culture:sengoku', 'culture:mesopotamia', 'culture:hero-myth', 'culture:angel-demon', 'kafra']);
  await openFolders(page);
  assert.deepEqual(await page.locator('.lobby-item-label').allTextContents(), ['隨機', ...FOLDER_LABELS], 'rendered first layer names only categories');
  assert.equal(await page.locator('.lobby-item-tag').count(), 0);
  assert.equal(await page.locator('.lobby-item-more').count(), FOLDER_LABELS.length, 'every folder has a chevron');
  assert.equal(await page.locator('.lobby-item[data-show]:not(.lobby-random)').count(), 0, 'no character is playable from the first layer');
  for (const [id, label, member, name] of [
    ['culture:mesopotamia', '美索不達米亞', 'gilgamesh:v1', '吉爾伽美什'],
    ['dracolina', '組隊（即將開放）', 'dracolina:v1', 'Dracolina'],
  ]) {
    assert.equal(await page.locator(`[data-check-group="${id}"]`).getAttribute('data-state'), 'none', 'saved off id still excludes the member');
    const before = await page.evaluate(key => localStorage.getItem(key), CHOICE_KEY);
    await page.locator(`[data-group="${id}"]`).click();
    assert.equal(await page.locator('.lobby-back-name').textContent(), label);
    assert.deepEqual(await page.locator('.lobby-item-label').allTextContents(), [name], 'single-member folder opens its second layer');
    assert.equal(await page.locator('.lobby-item').getAttribute('data-show'), member);
    assert.equal(await page.locator('.lobby-thumb').count(), 1);
    assert.equal(await page.locator('.lobby-check').getAttribute('data-state'), 'none');
    assert.equal(await page.evaluate(key => localStorage.getItem(key), CHOICE_KEY), before, 'opening folder does not select or persist');
    await page.locator('[data-lobby-back]').click();
    await page.locator(`[data-check-group="${id}"]`).click();
    assert.equal(await page.locator(`[data-check-group="${id}"]`).getAttribute('data-state'), 'all', 'group checkbox includes the single member');
    await page.locator(`[data-check-group="${id}"]`).click();
    assert.equal(await page.locator(`[data-check-group="${id}"]`).getAttribute('data-state'), 'none', 'group checkbox excludes it again');
  }
  assert.equal(await page.locator('[data-check-group="draconia"]').getAttribute('data-state'), 'some');
  await page.locator('[data-group="draconia"]').click();
  assert.deepEqual(await page.locator('.lobby-item').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-show'))), ['draconia:v2', 'draconia:v3', 'draconia:v4']);
  assert.deepEqual(await page.locator('.lobby-item-label').allTextContents(), ['Draconia', 'Draconia', 'Draconia']);
  assert.equal(new Set(await page.locator('.lobby-thumb').evaluateAll(nodes => nodes.map(node => node.getAttribute('src')))).size, 3);
  assert.equal(await page.locator('[data-show="draconia:v3"][aria-current="true"] .lobby-item-now').textContent(), '目前');
  const choice = await page.evaluate<{off: string[]}>(key => JSON.parse(localStorage.getItem(key)!), CHOICE_KEY);
  assert.deepEqual([...choice.off].sort(), ['dracolina:v1', 'draconia:v2', 'gilgamesh:v1']);
  const pool = await page.evaluate<string[]>(`(async () => { const {listGroups} = await import('/lobby-npc-registry.mjs'); const {poolOf, readChoice} = await import('/lobby-stage.mjs'); return poolOf(await listGroups(), readChoice().off); })()`);
  for (const id of choice.off) assert.ok(!pool.includes(id), 'saved version id excluded: ' + id);
  assert.ok(pool.includes('draconia:v3') && pool.includes('draconia:v4'));
  await page.locator('[data-lobby-back]').click();
  await page.locator('[data-group="culture:mesopotamia"]').click();
  await page.locator('[data-show="gilgamesh:v1"]').click();
  await page.waitForFunction(() => document.querySelector<HTMLVideoElement>('.lobby-stage video')?.dataset.film === 'gilgamesh:v1');
  await openFolders(page);
  await page.locator('[data-group="culture:mesopotamia"]').click();
  assert.equal(await page.locator('[data-show="gilgamesh:v1"][aria-current="true"] .lobby-item-now').textContent(), '目前');
}
it('all first-layer groups are category folders, single-member folders navigate and existing version exclusions survive', async () => {
  await withFolderLobby(folderFlow);
}, 120000);
