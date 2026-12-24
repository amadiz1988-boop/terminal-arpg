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
    // R41 整合：#840 起遊戲內背景設定（含它自己的「隨機」磚）在閒置時預先建在隱藏面板裡；這裡只看玩家看得到的清單。
    assert.equal(await page.getByText('隨機').filter({visible: true}).count(), 0);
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

it('every listed version (50 guardians, 3 beauty, 1 Dracolina) shows its own small thumbnail: served 200, within 8 KB, decodes', async () => {
  await withFolderLobby(async (page: Page) => {
    const rows = await walkList(page);
    assert.equal(rows.length, 54);
    assert.deepEqual(rows.filter(row => !(row.src && THUMB_URL.test(row.src))).map(row => [row.id, row.src]), [], 'no row reads a poster');
    assert.deepEqual(rows.filter(row => !(row.status === 200 && row.bytes > 0 && row.bytes <= MAX_THUMB_BYTES && row.loaded)).map(row => [row.id, row.status, row.bytes, row.loaded]), []);
    assert.equal(new Set(rows.map(row => row.src)).size, 54, 'one thumbnail each');
  }, options);
}, 240000);

it('a version with no thumbnail entry falls back to its poster', async () => {
  await withFolderLobby(async (page: Page) => {
    const rows = await walkList(page, ['draconia']);
    assert.equal(rows.length, 3);
    assert.ok(rows.every(row => row.src && row.src.endsWith('poster.jpg') && row.status === 200 && row.loaded), 'the poster is shown instead of a blank box');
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

// R5: opening 清單 asks for all small thumbnails at once (before any group is entered), so the first frame of a group already shows them.
// The thumbnail route is held back 200 ms, so a picture that is only requested when its row appears cannot be ready in time: this proves the warm-up, not a fast local disk.
const SLOW_MS = 200;
// Resource Timing keeps only 250 entries and this page spends them before the list opens, so finished requests are counted from the test side.
const slowThumbs = () => {
  const seen = new Set<string>();
  let done!: () => void;
  const all = new Promise<void>((resolve, reject) => { done = resolve; setTimeout(() => reject(new Error(`only ${seen.size} of 54 thumbnails finished`)), 15000).unref(); });
  const configure = async (context: Context) => {
    await clockAt(context);
    await context.route('**/npcs/thumbs/*.webp', async route => { await new Promise(resolve => setTimeout(resolve, SLOW_MS)); await route.fallback(); });
    context.on('requestfinished', request => { if (/\/npcs\/thumbs\/[^/]+\.webp$/.test(request.url())) { seen.add(request.url()); if (seen.size >= 54) done(); } });
  };
  all.catch(() => {}); // only a test that awaits it sees the timeout
  return {all, configure};
};
// Tap into a group and read every thumbnail in the very first animation frame after the tap.
const firstFrame = (page: Page, group: string) => page.evaluate(async want => {
  (document.querySelector(`[data-group="${want}"]`) as HTMLElement).click();
  await new Promise(resolve => requestAnimationFrame(resolve));
  return [...document.querySelectorAll<HTMLImageElement>('.lobby-item[data-show] img')].map(img => ({complete: img.complete, width: img.naturalWidth}));
}, group);
const enterWarm = async (page: Page, all: Promise<void>) => {
  await openFolders(page);
  await all; // every small thumbnail has arrived; entering a group now must not have to ask again
  const beauty = await firstFrame(page, 'draconia');
  await page.locator('[data-lobby-back]').click();
  await enter(page, 'guardians');
  const mesopotamia = await firstFrame(page, 'culture:mesopotamia');
  return {beauty, mesopotamia};
};

it('after 清單 opens, any group shows its thumbnails in its first animation frame even when thumbnails take 200 ms to arrive', async () => {
  const slow = slowThumbs();
  await withFolderLobby(async (page: Page) => {
    const {beauty, mesopotamia} = await enterWarm(page, slow.all);
    assert.equal(beauty.length, 3);
    assert.ok(mesopotamia.length >= 1, 'the culture has its guardians');
    for (const frame of [beauty, mesopotamia]) assert.deepEqual(frame.filter(img => !(img.complete && img.width === 88)), [], 'complete and 88 px wide in the first frame');
  }, {...options, configure: slow.configure});
}, 120000);

it('kills mutation: the warm-up is taken out (the first frame is blank)', async () => {
  const slow = slowThumbs();
  await assert.rejects(withFolderLobby(async (page: Page) => {
    const {beauty} = await enterWarm(page, Promise.resolve()); // not waiting: the picture is not requested at all
    assert.deepEqual(beauty.filter(img => !(img.complete && img.width === 88)), [], 'first frame');
  }, {...options, configure: slow.configure, transform: (pathname: string, text: string) => pathname === '/lobby-stage.mjs' ? (assert.ok(text.includes('if (!url || warmed.has(url)) continue;'), 'anchor'), text.replace('if (!url || warmed.has(url)) continue;', 'continue;')) : text}), (error: unknown) => error instanceof assert.AssertionError && !/anchor/.test((error as Error).message));
}, 120000);

// R5 (PENDING-MERGE): what an older build stored (random pool, exclusion ring list, 背景 / 我的角色 mode) is read as the plain current guardian:
// the removed parts are ignored, nothing is written back on load, and no second film is requested for a removed mode.
type Saved = Record<string, unknown>;
const choiceWrites = (page: Page) => page.evaluate(() => (window as unknown as {__choiceWrites: string[]}).__choiceWrites);
const watchWrites = (context: Context) => context.addInitScript(key => { // registered after the harness seeded the value
  const original = Object.getOwnPropertyDescriptor(Storage.prototype, 'setItem')?.value as Storage['setItem'], writes: string[] = [];
  (window as unknown as {__choiceWrites: string[]}).__choiceWrites = writes;
  Storage.prototype.setItem = function (name: string, value: string) { if (name === key) writes.push(value); return original.call(this, name, value); };
}, CHOICE_KEY);
const filmOf = (page: Page) => page.locator('.lobby-stage video').first().getAttribute('data-film');
const REMOVED: [string, Saved, string | null][] = [
  ['background mode with the old random pick', {mode: 'background', sin: 'random', off: []}, null],
  ['background mode keeps only its guardian', {mode: 'background', sin: 'gilgamesh:v1', off: []}, 'gilgamesh:v1'],
  ['character mode with an exclusion list naming the guardian', {mode: 'character', sin: 'draconia:v3', off: ['draconia:v3']}, 'draconia:v3'],
  ['random pick with a pool', {mode: 'npc', sin: 'random', off: ['pride', 'wrath']}, null],
];
// What the page plays and requests when it starts from the plain stored form ({sin} only, or nothing stored): the removed forms must match it exactly.
type Run = {film: string | null, files: string[]};
async function startUp(saved: Saved | null, probe: (page: Page) => Promise<void>, transform?: (pathname: string, text: string) => string): Promise<Run> {
  const files = new Set<string>();
  let film: string | null = null;
  await withFolderLobby(async (page: Page) => { film = await filmOf(page); await probe(page); }, {...options, saved: saved as never, configure: async (context: Context) => {
    await clockAt(context); await watchWrites(context);
    context.on('request', request => { const url = new URL(request.url()).pathname; if (url.endsWith('.mp4')) files.add(url); });
  }, ...(transform ? {transform} : {})});
  return {film, files: [...files].sort()};
}
async function removedModeCheck(saved: Saved, guardianId: string | null, transform?: (pathname: string, text: string) => string) {
  const plain = await startUp(guardianId ? {sin: guardianId} : null, async () => {});
  const run = await startUp(saved, async page => {
    assert.equal(await page.locator('.lobby-stage').first().getAttribute('data-lobby-mode'), 'npc', 'no background or character stage');
    assert.equal(await guardian(page), guardianId, 'only a real version id is the current guardian');
    assert.equal(await page.evaluate(key => localStorage.getItem(key), CHOICE_KEY), JSON.stringify(saved), 'the stored value is left as it was');
    assert.deepEqual(await choiceWrites(page), [], 'nothing was written on load');
  }, transform);
  assert.equal(run.film, guardianId ?? plain.film, guardianId ? 'the stored guardian plays' : 'a removed pick falls back to the default film');
  assert.deepEqual(run.files, plain.files, 'the same films are requested as from the plain stored form');
}

it.each(REMOVED)('a removed mode in storage is ignored, not written back, no extra film: %s', async (_name, saved, guardianId) => {
  await removedModeCheck(saved, guardianId);
}, 240000);

it.each([
  ['the old random pick is taken as a film id', 'return versionIds(groups).includes(choice.sin) ? choice.sin : DEFAULT;', 'return choice.sin;'],
  ['the stored value is rewritten on load', 'syncControls(); void showFilm();', 'saveChoice(choice); syncControls(); void showFilm();'],
])('kills mutation (removed modes): %s', async (_name, from, to) => {
  await assert.rejects(async () => {
    for (const [, saved, guardianId] of REMOVED) {
      await removedModeCheck(saved, guardianId, (pathname, text) => pathname === '/lobby-stage.mjs' ? (assert.ok(text.includes(from), 'anchor'), text.replace(from, () => to)) : text);
    }
  }, (error: unknown) => (error instanceof assert.AssertionError || (error instanceof Error && error.name === 'TimeoutError')) && !/anchor/.test((error as Error).message));
}, 240000);

// 貢獻 (user 11/03 21:4x, 11/04): the guardian card has one button (coin picture + 貢獻); it opens a built-in number pad, 確定 opens a confirm step
// ("你確定要貢獻 X 個 [coin]？"), and confirming only says 尚未開放. Nothing is spent, sent or saved. The list rows carry no 貢獻 button.
const COIN_FILE = process.env.G8L_GACHA_COIN_PNG || 'C:/Users/Administrator/Pictures/ROIMG/gacha-lucky-gods/item-icons/gacha-currency.png';
const coinOptions = {...options, configure: async (context: Context) => {
  await clockAt(context);
  await context.route('**/api/gacha/assets/gods/item-icons/gacha-currency-72.webp', route => route.fulfill({contentType: 'image/png', body: readFileSync(COIN_FILE)}));
}};
const key = (page: Page, act: string) => page.locator(`.lobby-dialog [data-calc="${act}"]`);
const typed = async (page: Page, keys: string[]) => { for (const k of keys) await key(page, k).click(); };
const shown = (page: Page) => page.locator('.lobby-calc-display').textContent();

async function cardCheck(page: Page) {
  await page.locator('.lobby-show').click();
  const card = page.locator('.lobby-card:not([hidden])');
  await card.waitFor();
  assert.equal(await card.locator('.lobby-card-name').textContent(), '時裝管理員B', 'the current guardian name');
  const button = card.locator('[data-lobby-contribute]');
  assert.equal(await button.textContent(), '貢獻', 'the button text is 貢獻 only (no ×— quantity)');
  assert.equal(await button.locator('img').count(), 1, 'and the coin picture');
  assert.ok(await card.locator('.lobby-contrib-coin').evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0), 'the gacha coin picture loads');
  assert.equal(await card.locator('.lobby-level-lv').textContent(), 'Lv1');
  assert.equal(await card.locator('.lobby-level').getAttribute('aria-valuenow'), '0');
  assert.equal(await page.locator('.lobby-dialog').isVisible(), false, 'the pad is closed until 貢獻 is tapped');
}
it('貢獻 button: coin picture + 貢獻 only, no ×— ; the card keeps the name and the Lv1 bar', async () => {
  await withFolderLobby(cardCheck, coinOptions);
}, 120000);

it('no 貢獻 button on the list rows', async () => {
  await withFolderLobby(async (page: Page) => {
    await openFolders(page);
    await enter(page, 'draconia');
    assert.equal(await page.locator('.lobby-row').count(), 3, 'the three beauty rows are there');
    assert.equal(await page.locator('.lobby-row [data-lobby-contribute], .lobby-list [data-lobby-contribute]').count(), 0);
  }, coinOptions);
}, 120000);

async function padCheck(page: Page) {
  await page.locator('.lobby-show').click();
  await page.locator('.lobby-card:not([hidden]) [data-lobby-contribute]').click();
  const pad = page.locator('.lobby-calc');
  await pad.waitFor();
  assert.equal(await shown(page), '', 'empty at first');
  assert.equal(await key(page, 'ok').isDisabled(), true, '確定 is off while empty');
  await typed(page, ['1', '2', 'back', '3']);
  assert.equal(await shown(page), '13', '1, 2, ←, 3 shows 13');
  assert.equal(await key(page, 'ok').isDisabled(), false);
  await key(page, 'clear').click();
  assert.equal(await shown(page), '', '清除 empties it');
  assert.equal(await key(page, 'ok').isDisabled(), true);
  await typed(page, ['0', '0']);
  assert.equal(await shown(page), '', 'a leading 0 is not typed; 0 alone never enables 確定');
  assert.equal(await key(page, 'ok').isDisabled(), true);
  await typed(page, ['1', '2', '3', '4', '5']);
  assert.equal(await shown(page), '1234', 'at most 4 digits');
  assert.equal(await page.locator('.lobby-dialog input, .lobby-dialog textarea').count(), 0, 'no text field, so a phone keyboard never opens');
  const box = await page.locator('.lobby-dialog').boundingBox(), top = await page.locator('#topBar').boundingBox();
  assert.ok(box && top && box.y >= top.y + top.height - 1 && box.x + box.width <= (await page.evaluate(() => innerWidth)) - 60, 'inside the screen, under the top bar, left of the right rail keys');
}
it('number pad: digits, ← , 清除, 4-digit cap, 確定 off for empty or 0, no input field', async () => {
  await withFolderLobby(padCheck, coinOptions);
}, 120000);

async function flowCheck(page: Page, amount = ['2', '5']) {
  await page.locator('.lobby-show').click();
  const coins = await page.locator('#topBarTokenCount').textContent(), before = await page.evaluate(k => localStorage.getItem(k), CHOICE_KEY);
  await page.evaluate(() => { const w = window as unknown as {__writes: string[]}; w.__writes = []; const set = Object.getOwnPropertyDescriptor(Storage.prototype, 'setItem')?.value as Storage['setItem']; Storage.prototype.setItem = function (name: string, value: string) { w.__writes.push(name); return set.call(this, name, value); }; });
  const requests: string[] = [];
  page.on('request', request => { if (request.method() !== 'GET' || new URL(request.url()).pathname.startsWith('/api/')) requests.push(request.method() + ' ' + request.url()); }); // the page's own lazy picture loads are not ours
  await page.locator('.lobby-card:not([hidden]) [data-lobby-contribute]').click();
  await typed(page, amount);
  await key(page, 'ok').click();
  const confirm = page.locator('.lobby-confirm');
  assert.equal(await confirm.isVisible(), true, 'the confirm step opens');
  assert.equal(await page.locator('.lobby-calc').isVisible(), false);
  assert.equal(await page.locator('.lobby-confirm-text').textContent(), `你確定要貢獻 ${amount.join('')} 個  ？`, 'the text carries the typed number');
  assert.ok(await confirm.locator('.lobby-dialog-coin').evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0), 'with the coin picture');
  await confirm.locator('[data-confirm="ok"]').click();
  assert.equal(await page.locator('.lobby-hint').textContent(), '尚未開放');
  assert.equal(await page.locator('.lobby-dialog').isVisible(), false, 'confirming closes the dialog');
  await page.waitForTimeout(300);
  assert.deepEqual(requests, [], 'no API call and no non-GET request');
  assert.deepEqual((await page.evaluate(() => (window as unknown as {__writes: string[]}).__writes)).filter(name => name !== 'uiOriginalButtonStarted'), [], 'nothing is stored (the page-wide button-press flag is not ours)');
  assert.equal(await page.evaluate(k => localStorage.getItem(k), CHOICE_KEY), before);
  assert.equal(await page.locator('#topBarTokenCount').textContent(), coins, 'the coin count is unchanged');
}
it('confirm: 25 → confirm text with 25 and the coin → 確定 says 尚未開放; 0 requests, no storage, coins unchanged', async () => {
  await withFolderLobby(flowCheck, coinOptions);
}, 120000);

it('cancel paths: pad 取消 closes with nothing said; confirm 取消 returns to the pad with the number kept', async () => {
  await withFolderLobby(async (page: Page) => {
    await page.locator('.lobby-show').click();
    await page.locator('.lobby-card:not([hidden]) [data-lobby-contribute]').click();
    await typed(page, ['7']);
    await key(page, 'ok').click();
    await page.locator('[data-confirm="cancel"]').click();
    assert.equal(await page.locator('.lobby-calc').isVisible(), true, 'back on the pad');
    assert.equal(await shown(page), '7', 'the number is kept');
    await key(page, 'cancel').click();
    assert.equal(await page.locator('.lobby-dialog').isVisible(), false);
    assert.notEqual(await page.locator('.lobby-hint').textContent(), '尚未開放', 'cancelling says nothing');
    await page.locator('.lobby-card [data-lobby-contribute]').click();
    assert.equal(await shown(page), '', 'a fresh pad starts empty');
  }, coinOptions);
}, 120000);

const cases: [string, string, string, 'pad' | 'flow'][] = [
  ['confirming sends a request', 'closeDialog(); announce(CONTRIBUTE_NOTICE);', "void fetch('/api/gacha/contribute', {method: 'POST'}); closeDialog(); announce(CONTRIBUTE_NOTICE);", 'flow'],
  ['the ← key does nothing', "else if (act === 'back') entry = entry.slice(0, -1);", "else if (act === 'back') entry = entry;", 'pad'],
  ['the confirm text is a fixed number', '${Number(entry)} 個 `', '${25} 個 `', 'flow'],
];
it.each(cases)('kills mutation (貢獻): %s', async (_name, from, to, which) => {
  const transform = (pathname: string, text: string) => pathname === '/lobby-stage.mjs' ? (assert.ok(text.includes(from), 'anchor'), text.replace(from, () => to)) : text;
  await assert.rejects(() => withFolderLobby((page: Page) => which === 'pad' ? padCheck(page) : flowCheck(page, ['7', '3']), {...coinOptions, transform}),
    (error: unknown) => error instanceof assert.AssertionError && !/anchor/.test((error as Error).message));
}, 240000);
