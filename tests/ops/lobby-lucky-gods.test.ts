// G8L-211, user decision 11/03 and prompt.txt 11/04: the old guardian becomes
// 乙姬 (otohime:v1), while lg_benzaiten alone is 辯才天. Read through the public
// saved-choice API: a player must not lose their guardian when the Web id changes.
import assert from 'node:assert/strict';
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

async function luckyFolder(page: Page) {
  await openFolders(page);
  await page.locator('[data-group="guardians"]').click();
  assert.equal(await page.locator('[data-group="culture:lucky-gods"]').count(), 1);
  await page.locator('[data-group="culture:lucky-gods"]').click();
  assert.deepEqual(await page.locator('[data-show]').evaluateAll(rows => rows.map(row => row.getAttribute('data-show'))), gods.map(([id]) => id));
  assert.deepEqual(await page.locator('[data-show] .lobby-item-label').allTextContents(), gods.map(([, name]) => name));
}

it('the real pantheon lists the eight approved gods in their own 七福神 folder', async () => {
  await withFolderLobby(luckyFolder);
}, 120000);

async function reachableLuckyFolder(page: Page, top: number, bottom: number) {
  await (await page.context().newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', {insets: {top, bottom, left: 0, right: 0}});
  await openFolders(page);
  await page.locator('[data-group="guardians"]').click();
  const last = page.locator('[data-group]').last();
  await last.scrollIntoViewIfNeeded();
  const row = await last.boundingBox(), nav = await page.locator('#gameNavigation').boundingBox();
  assert.ok(row && nav && row.y + row.height <= nav.y, 'the full last folder scrolls above the bottom navigation and safe area');
  const list = await page.locator('.lobby-list:not([hidden])').boundingBox();
  assert.ok(list && nav && list.y + list.height <= nav.y, 'the flyout itself stops above the bottom navigation and safe area');
  const lucky = page.locator('[data-group="culture:lucky-gods"]');
  await lucky.scrollIntoViewIfNeeded();
  await lucky.click();
  assert.deepEqual(await page.locator('[data-show] .lobby-item-label').allTextContents(), gods.map(([, name]) => name));
}

it.each([[59, 34], [0, 0]])('the last 七福神 folder is pointer-reachable at 390px with safe area %s/%s', async (top, bottom) => {
  await withFolderLobby((page: Page) => reachableLuckyFolder(page, top, bottom), {viewport: {width: 390, height: 805}});
}, 120000);

it('kills a flyout mutation that stops reserving the bottom navigation and safe area', async () => {
  let applied = 0;
  await assert.rejects(withFolderLobby((page: Page) => reachableLuckyFolder(page, 59, 34), {
    viewport: {width: 390, height: 805},
    configure: async (context: import('playwright').BrowserContext) => {
      await context.route(/\/lobby-stage\.css(\?.*)?$/, async route => {
        const response = await route.fetch(), css = await response.text();
        const from = '- 8px - var(--bottom-reserve));';
        assert.ok(css.includes(from), 'flyout mutation anchor exists'); applied++;
        await route.fulfill({response, body: css.replace(from, '- 8px - 0px);')});
      });
    },
  }), error => error instanceof assert.AssertionError);
  assert.ok(applied > 0, 'mutated flyout CSS reached the real page');
}, 120000);

async function legacyGuardian(page: Page) {
  assert.equal(await page.evaluate(`import('/lobby-stage.mjs').then(m => m.currentGuardian())`), 'otohime:v1');
  await openFolders(page);
  assert.equal(await page.locator('.lobby-card-name').textContent(), '乙姬');
  await page.locator('[data-group="guardians"]').click();
  await page.locator('[data-group="culture:east"]').click();
  assert.equal(await page.locator('[data-show="otohime:v1"] .lobby-item-label').textContent(), '乙姬');
  assert.equal(await page.getByText('辯才天', {exact: true}).count(), 0);
  assert.equal(await page.locator('[data-show="benzaiten:v1"]').count(), 0);
  const names = await page.locator('.lobby-item-label, .lobby-card-name').allTextContents();
  assert.ok(names.every(name => !/[A-Za-z]/.test(name)), 'player guardian and item names are Chinese');
  await page.locator('[data-lobby-contribute]').click();
  await page.locator('[data-calc="1"]').click();
  await page.locator('[data-calc="ok"]').click();
  try {
    assert.equal(await page.locator('.lobby-confirm .lobby-dialog-coin').getAttribute('alt'), '轉蛋代幣');
  } catch (error) {
    console.error(await page.locator('.lobby-flyout').evaluate(node => node.outerHTML));
    throw error;
  }
  assert.ok(!/[A-Za-z]/.test(await page.locator('.lobby-confirm-text').innerText()));
}
const legacy = {saved: {mode: 'npc', sin: 'benzaiten:v1', off: [] as string[]},
  // The account fixture has no gacha media route, so the coin 404s and the product removes the failed <img>; the assertion then raced that removal (red on a loaded runner). Serve the icon the way lobby-heroes does.
  configure: async (context: import('playwright').BrowserContext) => {
    await context.route('**/api/gacha/assets/gods/item-icons/gacha-currency-72.webp', route => route.fulfill({contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64')}));
  }};
it('the saved old guardian really mounts as 乙姬 in 東方, with no English item name', async () => {
  await withFolderLobby(legacyGuardian, legacy);
}, 120000);

// Oracle: approved manifest-draft.json chest-mask centres, not registry-derived regions.
const chest = [[.620, .515], [.7435, .411], [.7035, .392], [.7085, .354], [.7375, .3675], [.698, .3315], [.6865, .3175], [.712, .462]];
it.each(gods.map(([id, name], i) => ({id, name, point: chest[i]})))('$name poster, idle and chest reaction load and play in the real lobby', async ({id, point}) => {
  await withFolderLobby(async (page: Page) => {
    await luckyFolder(page);
    await page.locator(`[data-show="${id}"]`).click();
    await page.waitForFunction(want => document.querySelector<HTMLVideoElement>('.lobby-stage video')?.dataset.film === want, id);
    await page.waitForFunction(() => [...document.querySelectorAll<HTMLVideoElement>('.lobby-stage video')].every(video => video.readyState >= 2));
    const info = await page.locator('.lobby-stage video:not(.lobby-film-reaction)').evaluate(async (node: HTMLVideoElement, [fx, fy]: number[]) => {
      node.pause();
      const poster = new Image(); poster.src = node.poster; await poster.decode();
      const box = node.getBoundingClientRect(), k = Math.max(box.width / node.videoWidth, box.height / node.videoHeight);
      const [px, py] = getComputedStyle(node).objectPosition.split(' ').map(part => parseFloat(part) / 100);
      return {width: node.videoWidth, height: node.videoHeight, posterWidth: poster.naturalWidth, x: box.left + (box.width - node.videoWidth * k) * px + fx * node.videoWidth * k, y: box.top + (box.height - node.videoHeight * k) * py + fy * node.videoHeight * k};
    }, point);
    expect([info.width, info.height]).toEqual([1280, 720]);
    expect(info.posterWidth).toBeGreaterThan(0);
    expect(info.x).toBeGreaterThan(0); expect(info.x).toBeLessThan(390);
    // Use the player's existing eye key: the right rail overlaps 壽老人's chest at 390px.
    await page.locator('.lobby-eye').click();
    await page.mouse.click(info.x, info.y);
    await page.waitForFunction(() => {
      const video = document.querySelector<HTMLVideoElement>('.lobby-film-reaction.is-on');
      return !!video && !video.paused && video.currentTime > 0;
    });
    expect(await page.locator('.lobby-film-reaction.is-on').getAttribute('src')).toContain(`/npcs/${id.split(':')[0]}/wobble-bust-shy.mp4`);
  }, {viewport: {width: 390, height: 805}});
}, 120000);

it.each([
  ['missing one god', '/lobby-npc-registry.mjs', '...(Array.isArray(lucky?.npcs) ? lucky.npcs : [])', "...(Array.isArray(lucky?.npcs) ? lucky.npcs.filter(npc => npc.id !== 'lg_bishamonten:v1') : [])", luckyFolder],
  ['old display name restored', '/lobby-npc-registry.mjs', 'const shown = layout?.displayNames?.[id];', "const shown = id === 'otohime:v1' ? '辯才天' : layout?.displayNames?.[id];", legacyGuardian],
  ['M36 legacy normalization call deleted', '/lobby-stage.mjs', 'canonicalId(saved.sin)', 'saved.sin', legacyGuardian],
] as const)('kills mutation: %s', async (_label, file, from, to, check) => {
  let applied = 0;
  await assert.rejects(withFolderLobby(check, {...legacy, transform: (pathname: string, text: string) => {
    if (pathname !== file) return text;
    assert.ok(text.includes(from), 'mutation anchor exists'); applied++;
    return text.replace(from, () => to);
  }}), error => error instanceof assert.AssertionError);
  assert.ok(applied > 0, 'mutated response reached the real page');
}, 120000);
