// 眾神殿 (user 11/02, 11/03 18:2x; g211-roadmap/DECISIONS.md): the lobby's 展示 key becomes 眾神殿 and shows the guardian the player brought;
// the guardian can be switched at any time with a 1 second pause between switches; random / rotating showcase, 我的角色 and 背景 are gone.
// Real Dashboard, real private inventory bytes (scripts/lib/lobby-folder-check.mjs); only the in-memory account API is a fixture.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {it} from 'vitest';
import {withFolderLobby, openFolders, CHOICE_KEY} from '../../scripts/lib/lobby-folder-check.mjs';
type Page = import('playwright').Page;
type Context = import('playwright').BrowserContext;

const T0 = Date.UTC(2026, 10, 3, 10, 0, 0);
const COOLDOWN_NOTICE = '切換太快了，請等一秒再換';
const stored = (page: Page) => page.evaluate(key => JSON.parse(localStorage.getItem(key)!) as {sin?: string}, CHOICE_KEY);
const playing = (page: Page, id: string) => page.waitForFunction(want => document.querySelector<HTMLVideoElement>('.lobby-stage video')?.dataset.film === want, id);
const guardian = (page: Page) => page.evaluate(`import('/lobby-stage.mjs').then(m => m.currentGuardian())`) as Promise<string | null>;
const enter = (page: Page, id: string) => page.locator(`[data-group="${id}"]`).click();
// Tap through the real menu to a version of the beauty folder or of a guardian culture.
async function switchTo(page: Page, id: string) {
  await openFolders(page);
  if (id.startsWith('draconia:')) await enter(page, 'draconia');
  else { await enter(page, 'guardians'); await enter(page, 'culture:mesopotamia'); }
  await page.locator(`[data-show="${id}"]`).click();
}
// The harness seeds the saved choice on every page load, so a reload would overwrite what the product stored: put the stored value back first, as a browser's own storage would.
async function reload(page: Page) {
  const value = await page.evaluate(key => localStorage.getItem(key), CHOICE_KEY);
  await page.addInitScript(({key, value}) => { if (value !== null) localStorage.setItem(key, value); }, {key: CHOICE_KEY, value});
  await page.reload();
  await page.locator('#selectEnter').click();
}
const clockAt = (context: Context) => context.clock.setFixedTime(T0);
const options = {saved: {mode: 'npc', sin: 'draconia:v3', off: [] as string[]}, configure: clockAt}; // the older saved shape still reads

it('the key is 眾神殿 with the temple icon, and the panel holds only 清單', async () => {
  await withFolderLobby(async (page: Page) => {
    assert.equal(await page.locator('.lobby-show .nav-lbl').textContent(), '眾神殿');
    assert.equal(await page.getByText('展示', {exact: true}).count(), 0, 'the old key name is gone');
    const bank = await page.locator('.lobby-show .ui-ico .ico-r path').getAttribute('d');
    assert.ok(bank?.startsWith('M24,104H48v64H32'), 'the Phosphor bank (temple) drawing');
    await page.locator('.lobby-show').click();
    assert.deepEqual(await page.locator('.lobby-modes button').allTextContents(), ['清單'], '我的角色 and 背景 are gone');
    assert.equal(await page.locator('[data-lobby-mode-btn="background"], [data-lobby-mode-btn="character"]').count(), 0);
  }, options);
}, 120000);

it('the list has no 隨機 row and no pool rings', async () => {
  await withFolderLobby(async (page: Page) => {
    await openFolders(page);
    assert.equal(await page.getByText('隨機').count(), 0);
    assert.equal(await page.locator('.lobby-check, .lobby-random').count(), 0);
  }, options);
}, 120000);

it('switching sets the current guardian, shows it, and it is still there after a reload', async () => {
  await withFolderLobby(async (page: Page) => {
    assert.equal(await guardian(page), 'draconia:v3', 'the saved guardian is the single source');
    await switchTo(page, 'gilgamesh:v1');
    await playing(page, 'gilgamesh:v1');
    assert.equal((await stored(page)).sin, 'gilgamesh:v1');
    assert.equal(await guardian(page), 'gilgamesh:v1');
    await reload(page);
    await playing(page, 'gilgamesh:v1');
    assert.equal(await guardian(page), 'gilgamesh:v1', 'remembered after a reload');
    await openFolders(page);
    await enter(page, 'guardians'); await enter(page, 'culture:mesopotamia');
    assert.equal(await page.locator('[data-show="gilgamesh:v1"][aria-current="true"] .lobby-item-now').textContent(), '目前');
  }, options);
}, 120000);

it('a second switch 999 ms after the first is ignored with a visible notice; after a second it works', async () => {
  await withFolderLobby(async (page: Page) => {
    await switchTo(page, 'gilgamesh:v1');
    await playing(page, 'gilgamesh:v1');
    await page.clock.setFixedTime(T0 + 999);
    await switchTo(page, 'draconia:v2');
    assert.equal((await page.locator('.lobby-hint').textContent()), COOLDOWN_NOTICE, 'the notice is Chinese and visible');
    assert.ok(await page.locator('.lobby-hint.show').isVisible(), 'the notice is shown');
    assert.equal((await stored(page)).sin, 'gilgamesh:v1', 'the second switch did not happen');
    assert.equal(await guardian(page), 'gilgamesh:v1');
    assert.equal(await page.locator('.lobby-stage video').first().getAttribute('data-film'), 'gilgamesh:v1');
    await page.clock.setFixedTime(T0 + 1000);
    await page.locator('[data-show="draconia:v2"]').click();
    await playing(page, 'draconia:v2');
    assert.equal((await stored(page)).sin, 'draconia:v2', 'one second later the switch is taken');
  }, options);
}, 120000);

it('inside the pause a second pick has no effect; once the clock is moved past it the same pick takes', async () => {
  await withFolderLobby(async (page: Page) => {
    await switchTo(page, 'gilgamesh:v1');
    await playing(page, 'gilgamesh:v1');
    await page.clock.setFixedTime(T0 + 400);
    await switchTo(page, 'draconia:v2');
    assert.equal((await stored(page)).sin, 'gilgamesh:v1', 'ignored inside the pause');
    assert.equal(await guardian(page), 'gilgamesh:v1');
    await page.clock.setFixedTime(T0 + 1500);
    await page.locator('[data-show="draconia:v2"]').click();
    await playing(page, 'draconia:v2');
    assert.equal((await stored(page)).sin, 'draconia:v2', 'the same pick takes after the clock moved past the pause');
    assert.equal(await guardian(page), 'draconia:v2');
  }, options);
}, 120000);

it('tapping the current guardian again is not a switch and does not start the pause', async () => {
  await withFolderLobby(async (page: Page) => {
    await switchTo(page, 'draconia:v3');
    assert.equal(await page.locator('.lobby-hint.show').count(), 0, 'no notice');
    await switchTo(page, 'gilgamesh:v1');
    await playing(page, 'gilgamesh:v1');
    assert.equal((await stored(page)).sin, 'gilgamesh:v1', 'the first real switch was not delayed by the tap on the current one');
  }, options);
}, 120000);

// Every mutation is applied to a served response in memory, never to the product tree.
it.each([
  ['no pause between switches', '/lobby-stage.mjs', 'if (now - lastSwitch < SWITCH_COOLDOWN_MS) {', 'if (false) {'],
  ['the pause is shorter than a second', '/lobby-stage.mjs', 'SWITCH_COOLDOWN_MS = 1000', 'SWITCH_COOLDOWN_MS = 300'],
  ['the ignored switch is silent', '/lobby-stage.mjs', "announce('切換太快了，請等一秒再換'); return;", 'return;'],
  ['the notice is English', '/lobby-stage.mjs', '切換太快了，請等一秒再換', 'Too fast'],
  ['the switch is not remembered', '/lobby-stage.mjs', "choose({ sin: item.dataset.show }); closeFlyout();", "choice = { sin: item.dataset.show }; closeFlyout();"],
])('kills mutation: %s', async (_name, file, from, to) => {
  let applied = 0;
  await assert.rejects(withFolderLobby(async (page: Page) => {
    await switchTo(page, 'gilgamesh:v1');
    await playing(page, 'gilgamesh:v1');
    await page.clock.setFixedTime(T0 + 999);
    await switchTo(page, 'draconia:v2');
    assert.equal(await page.locator('.lobby-hint').textContent(), COOLDOWN_NOTICE);
    assert.equal((await stored(page)).sin, 'gilgamesh:v1');
    await reload(page);
    await playing(page, 'gilgamesh:v1');
  }, {...options, transform: (pathname: string, text: string) => {
    if (pathname !== file) return text;
    assert.ok(text.includes(from), 'mutation anchor exists: ' + from); applied++;
    return text.replace(from, () => to);
  }}), error => error instanceof assert.AssertionError || (error instanceof Error && error.name === 'TimeoutError'));
  assert.ok(applied > 0, 'the mutated response reached the real page');
}, 120000);

// R3 (user, after the screenshots): the beauty versions read 時裝管理員A／B／C (never the English working name), and every guardian in the list has a thumbnail that really loads.
// The list is walked through the real menu; each version's thumbnail URL is also fetched on its own, so a missing file or a wrong manifest path shows as a status, not only as a blank box.
type Row = {group: string, id: string, label: string, src: string | null, status: number, bytes: number, loaded: boolean};
async function walkList(page: Page, only = ['draconia', 'dracolina', 'guardians']): Promise<Row[]> {
  const rows: Row[] = [];
  const visit = async (trail: string[]) => {
    const groups = await page.locator('.lobby-item[data-group]').evaluateAll(els => els.map(el => (el as HTMLElement).dataset.group!));
    if (groups.length) {
      for (const group of groups.filter(group => trail.length || only.includes(group))) { await page.locator(`[data-group="${group}"]`).click(); await visit([...trail, group]); await page.locator('[data-lobby-back]').click(); }
      return;
    }
    const items = await page.locator('.lobby-item[data-show]').evaluateAll(els => els.map(el => ({id: (el as HTMLElement).dataset.show!, label: el.querySelector('.lobby-item-label')!.textContent!, src: el.querySelector('img')!.getAttribute('src')})));
    for (const item of items) {
      const probe = item.src ? await page.evaluate(async url => { const r = await fetch(url); return {status: r.status, bytes: (await r.arrayBuffer()).byteLength}; }, item.src) : {status: 0, bytes: 0};
      const loaded = await page.waitForFunction(id => { const img = document.querySelector<HTMLImageElement>(`[data-show="${id}"] img`); return !!img && img.complete && img.naturalWidth > 0; }, item.id, {timeout: 15000}).then(() => true, () => false);
      rows.push({group: trail.join('/'), ...item, ...probe, loaded});
    }
  };
  await openFolders(page);
  await visit([]);
  return rows;
}

it('the beauty versions are 時裝管理員A／B／C from the layout, and no English working name shows in the list', async () => {
  await withFolderLobby(async (page: Page) => {
    const rows = await walkList(page);
    const beauty = rows.filter(row => row.group === 'draconia');
    assert.deepEqual(beauty.map(row => [row.id, row.label]), [['draconia:v2', '時裝管理員A'], ['draconia:v3', '時裝管理員B'], ['draconia:v4', '時裝管理員C']]);
    assert.deepEqual(rows.filter(row => /draconia/i.test(row.label)), [], 'the player never sees the English name Draconia');
  }, options);
}, 180000);

it('every listed guardian has a thumbnail URL whose file is served (200, not empty) and loads as an image', async () => {
  await withFolderLobby(async (page: Page) => {
    const rows = await walkList(page);
    const guardians = rows.filter(row => row.group.startsWith('guardians/'));
    const layout = JSON.parse(readFileSync(new URL('../../ops/ro-stack/dashboard/lobby-showcase-layout.json', import.meta.url), 'utf8'));
    const listed = [...layout.lobbyGroupsBatch2, ...layout.lobbyGroups].flatMap((group: {members: string[]}) => group.members);
    assert.deepEqual(guardians.map(row => row.id).sort(), [...listed].sort(), 'every guardian the layout lists was walked');
    const bad = rows.filter(row => !(row.src && row.status === 200 && row.bytes > 0 && row.loaded));
    assert.deepEqual(bad.map(row => [row.id, row.src, row.status, row.bytes, row.loaded]), [], 'every version in the list has a loadable thumbnail');
    if (process.env.LOBBY_THUMB_REPORT) (await import('node:fs')).writeFileSync(process.env.LOBBY_THUMB_REPORT, JSON.stringify(rows, null, 1));
  }, options);
}, 240000);

it.each([
  ['the layout names are not read', '/lobby-npc-registry.mjs', 'layout?.displayNames?.[id]', 'undefined'],
])('kills mutation: %s', async (_name, file, from, to) => {
  await assert.rejects(withFolderLobby(async (page: Page) => {
    await openFolders(page);
    await enter(page, 'draconia');
    assert.deepEqual(await page.locator('.lobby-item-label').allTextContents(), ['時裝管理員A', '時裝管理員B', '時裝管理員C']);
  }, {...options, transform: (pathname: string, text: string) => pathname === file ? (assert.ok(text.includes(from), 'anchor'), text.replace(from, to)) : text}), (error: unknown) => error instanceof assert.AssertionError && !/anchor/.test((error as Error).message));
}, 120000);

it('a thumbnail that is never given its URL is reported as missing (the check can fail)', async () => {
  await withFolderLobby(async (page: Page) => {
    const rows = await walkList(page, ['draconia']);
    assert.equal(rows.length, 3);
    assert.ok(rows.every(row => row.src === null && !row.loaded), 'the walk sees the blank thumbnails');
  }, {...options, transform: (pathname: string, text: string) => pathname === '/lobby-stage.mjs' ? (assert.ok(text.includes('if (source) img.src = source;'), 'anchor'), text.replace('if (source) img.src = source;', '')) : text});
}, 120000);

// R4: the list reads the small derived thumbnail (npcs/thumbs/<id>.webp, 88x56, <= 8 KB), not the 1280 px poster; the poster stays the fallback and the lazy loading is unchanged.
const THUMB_URL = /\/api\/auction\/assets\/npcs\/thumbs\/[a-z0-9_-]+\.webp$/;
const MAX_THUMB_BYTES = 8192;
const thumbWidth = (page: Page, id: string) => page.evaluate(want => document.querySelector<HTMLImageElement>(`[data-show="${want}"] img`)?.naturalWidth ?? -1, id);

it('every listed version (32 guardians, 3 beauty, 1 Dracolina) shows its own small thumbnail: served 200, within 8 KB, decodes', async () => {
  await withFolderLobby(async (page: Page) => {
    const rows = await walkList(page);
    assert.equal(rows.length, 36);
    assert.deepEqual(rows.filter(row => !(row.src && THUMB_URL.test(row.src))).map(row => [row.id, row.src]), [], 'no row reads a poster');
    assert.deepEqual(rows.filter(row => !(row.status === 200 && row.bytes > 0 && row.bytes <= MAX_THUMB_BYTES && row.loaded)).map(row => [row.id, row.status, row.bytes, row.loaded]), []);
    assert.equal(new Set(rows.map(row => row.src)).size, 36, 'one thumbnail each');
  }, options);
}, 240000);

it('a version with no thumbnail entry falls back to its poster', async () => {
  await withFolderLobby(async (page: Page) => {
    const rows = await walkList(page, ['draconia']);
    assert.equal(rows.length, 3);
    assert.ok(rows.every(row => row.src && /poster\.jpg$/.test(row.src) && row.status === 200 && row.loaded), 'the poster is shown instead of a blank box');
  }, {...options, transform: (pathname: string, text: string) => pathname === '/lobby-npc-registry.mjs' ? (assert.ok(text.includes('layout?.thumbs?.[id]'), 'anchor'), text.replace('layout?.thumbs?.[id]', 'undefined')) : text});
}, 120000);

it('kills mutation: the list goes back to reading the poster', async () => {
  await assert.rejects(withFolderLobby(async (page: Page) => {
    const rows = await walkList(page, ['draconia']);
    assert.ok(rows.every(row => row.src && THUMB_URL.test(row.src)), 'the beauty rows read thumbnails');
  }, {...options, transform: (pathname: string, text: string) => pathname === '/lobby-stage.mjs' ? (assert.ok(text.includes('version.thumb || version.poster'), 'anchor'), text.replace('version.thumb || version.poster', 'version.poster')) : text}), (error: unknown) => error instanceof assert.AssertionError && !/anchor/.test((error as Error).message));
}, 120000);

it('kills mutation: one thumbnail file is gone (the check names it)', async () => {
  await assert.rejects(withFolderLobby(async (page: Page) => {
    const rows = await walkList(page);
    assert.deepEqual(rows.filter(row => !(row.status === 200 && row.bytes > 0 && row.loaded)).map(row => row.id), []);
  }, {...options, configure: async (context: Context) => { await clockAt(context); await context.route('**/npcs/thumbs/gilgamesh-v1.webp', route => route.fulfill({status: 404, body: ''})); }}), (error: unknown) => error instanceof assert.AssertionError && /gilgamesh:v1/.test((error as Error).message));
}, 240000);

it('the list is not left blank right after it opens', async () => {
  await withFolderLobby(async (page: Page) => {
    await openFolders(page);
    await enter(page, 'guardians');
    await enter(page, 'culture:mesopotamia');
    // No fixed waiting: the small thumbnails are decoded as soon as the page can use them.
    await page.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>('.lobby-item[data-show] img')].every(img => img.naturalWidth > 0), undefined, {timeout: 3000});
    assert.equal(await thumbWidth(page, 'gilgamesh:v1'), 88, 'the derived 88 px picture, not the 1280 px poster');
  }, options);
}, 120000);
