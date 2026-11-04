// Independent oracle: g211-lobby-no-kafra/prompt.txt:3-7, user 11/05: remove Kafra from the list, keep its stage and ids.
import assert from 'node:assert/strict';
import {it} from 'vitest';
import {withFolderLobby, openFolders, CHOICE_KEY} from '../../scripts/lib/lobby-folder-check.mjs';
type Page = import('playwright').Page;

async function noKafra(page: Page) {
  await openFolders(page);
  assert.deepEqual(await page.locator('.lobby-item-label').allTextContents(), ['美容', '組隊（即將開放）', '守護神（即將開放）']);
  assert.deepEqual(await page.locator('.lobby-item[data-group]').evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset.group)), ['draconia', 'dracolina', 'guardians']);
  const ids = await page.evaluate<string[]>(`(async () => (await (await import('/lobby-npc-registry.mjs')).listGroups()).flatMap(group => group.versions.map(version => version.id)))()`);
  assert.ok(ids.length > 0, 'the remaining listed versions load');
  assert.ok(ids.every((id: string) => !id.startsWith('kafra:')), 'unlisted Kafra films are not in the available pool');
}

it('the real first-layer list keeps beauty, party and guardians in order without Kafra', async () => {
  await withFolderLobby(noKafra);
}, 120000);

it.each([
  {sin: 'kafra:k01'},
  {mode: 'npc', sin: 'kafra:k01', off: []},
])('a saved Kafra choice falls back to the existing default without breaking the lobby: %j', async saved => {
  await withFolderLobby(async (page: Page) => {
    await noKafra(page);
    const result = await page.evaluate<{shown?: string; fallback?: string; kafra?: string}>(`(async () => {
      const registry = await import('/lobby-npc-registry.mjs');
      const fallback = await registry.pick('rotate');
      const kafra = await registry.pick('kafra:k01');
      return {shown: document.querySelector('.lobby-stage video')?.dataset.film, fallback: fallback?.id, kafra: kafra?.id};
    })()`);
    assert.ok(result.fallback && !result.fallback.startsWith('kafra:'), 'the existing default is a listed non-Kafra showcase');
    assert.equal(result.shown, result.fallback, 'unlisted saved id reads as nothing chosen at stage selection');
    assert.equal(result.kafra, 'kafra:k01', 'the original explicit pick id remains available');
    assert.deepEqual(JSON.parse((await page.evaluate(key => localStorage.getItem(key), CHOICE_KEY))!), saved, 'fallback does not erase the saved preference');
  }, {
    // The JS fixture infers required mode/off from its default; legacy stored records omit them.
    saved: saved as {mode: string; sin: string; off: string[]},
  });
}, 120000);

it('kills restoring Kafra to the first-layer list in memory', async () => {
  let applied = 0;
  await assert.rejects(withFolderLobby(noKafra, {transform: (pathname: string, text: string) => {
    if (pathname !== '/lobby-npc-registry.mjs') return text;
    const anchor = "Object.freeze({id: 'guardians'}),";
    assert.equal(text.split(anchor).length - 1, 1, 'one root-list mutation anchor');
    applied++;
    return text.replace(anchor, anchor + "\n  Object.freeze({id: 'kafra'}),");
  }}), error => error instanceof assert.AssertionError && error.message.includes('deep-equal'));
  assert.ok(applied > 0, 'the mutated registry reached the real browser');
}, 120000);
