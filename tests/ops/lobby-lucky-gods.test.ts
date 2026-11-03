// G8L-211, user decision 11/03 and prompt.txt 11/04: the old guardian becomes
// 乙姬 (otohime:v1), while lg_benzaiten alone is 辯才天. Read through the public
// saved-choice API: a player must not lose their guardian when the Web id changes.
import {expect, it} from 'vitest';
import {withFolderLobby, openFolders} from '../../scripts/lib/lobby-folder-check.mjs';
type Page = import('playwright').Page;
const gods = [
  ['lg_bishamonten:v1', '毘沙門天'], ['lg_daikokuten:v1', '大黑天'],
  ['lg_fukurokuju:v1', '福祿壽'], ['lg_benzaiten:v1', '辯才天'],
  ['lg_ebisu:v1', '惠比壽'], ['lg_jurojin:v1', '壽老人'],
  ['lg_hotei:v1', '布袋'], ['lg_zerofuku:v1', '零福與波旬'],
];

it('reads an existing benzaiten choice as 乙姬 without rewriting player storage', async () => {
  const {readChoice, currentGuardian} = await import('../../ops/ro-stack/dashboard/lobby-stage.mjs');
  const saved = JSON.stringify({mode: 'npc', sin: 'benzaiten:v1', off: []});
  const storage = {getItem: () => saved, setItem: () => { throw new Error('reading must not write'); }};
  expect(readChoice(storage)).toEqual({sin: 'otohime:v1'});
  expect(currentGuardian(storage)).toBe('otohime:v1');
  expect(storage.getItem()).toBe(saved);
});

it('the real pantheon lists the eight approved gods in their own 七福神 folder', async () => {
  await withFolderLobby(async (page: Page) => {
    await openFolders(page);
    await page.locator('[data-group="guardians"]').click();
    expect(await page.locator('[data-group="culture:lucky-gods"]').count()).toBe(1);
    await page.locator('[data-group="culture:lucky-gods"]').click();
    expect(await page.locator('[data-show]').evaluateAll(rows => rows.map(row => row.getAttribute('data-show')))).toEqual(gods.map(([id]) => id));
    expect(await page.locator('[data-show] .lobby-item-name').allTextContents()).toEqual(gods.map(([, name]) => name));
  });
}, 120000);
