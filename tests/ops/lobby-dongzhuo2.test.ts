// Oracle: delivery manifest-draft.json (2026-11-07) and the frames read by 中控: the film's window starts at x = 292 of the 2432 wide picture at t = 0 and at x = 721 at t = 6.04. Real page, real registry, real private bytes in a real Chromium;
// only the dongzhuo2 manifest response is held or failed. Where the clip lands is read from screenshot pixels against the film's own frame, so the alignment is checked against the picture, not the product's arithmetic.
import assert from 'node:assert/strict';
import {appendFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {it} from 'vitest';
import {withFolderLobby, openFolders} from '../../scripts/lib/lobby-folder-check.mjs';
import accepted from '../fixtures/lobby-dongzhuo2-assets.json';
type Page = import('playwright').Page;
type Context = import('playwright').BrowserContext;
const sharp = createRequire(import.meta.url)('sharp');
const ID = 'dongzhuo2:v1', OTHERS = ['lubu:v1', 'zhuge:v1'], {chest: CHEST} = accepted.regions;
const MANIFEST = '**/api/auction/assets/npcs/lobby-dongzhuo2-manifest.json';
const options = {viewport: {width: 390, height: 844}, saved: {mode: 'npc', sin: 'draconia:v3', off: [] as string[]}};
const FILM = '.lobby-stage video:not(.lobby-film-reaction)', ON = '.lobby-film-reaction.is-on';
const centre = ([left, top, right, bottom]: number[]) => [(left + right) / 2, (top + bottom) / 2];
const rows = (page: Page) => page.locator('[data-show]').evaluateAll(items => items.map(item => item.getAttribute('data-show')));
// The manifest's own numbers, written out: from 0.1202 + span 0.1763 of 2432, smoothstep over 6.04 s.
const panPx = (t: number) => { const x = Math.min(t / 6.04, 1); return (0.1202 + 0.1763 * x * x * (3 - 2 * x)) * 2432; };

async function folder(page: Page) {
  await openFolders(page);
  await page.locator('[data-group="guardians"]').click();
  await page.locator('[data-group="culture:three-kingdoms"]').click();
}
async function dongzhuoFirst(page: Page) {
  await folder(page);
  assert.deepEqual(await rows(page), [ID, ...OTHERS], '董卓 first, the others in their old order');
  assert.equal((await page.locator('[data-show] .lobby-item-label').allTextContents())[0], '董卓');
  const image = page.locator(`[data-show="${ID}"] img`);
  assert.ok((await image.getAttribute('src'))?.includes('/npcs/thumbs/dongzhuo2-v1.webp'));
  assert.ok(await image.evaluate(async (node: HTMLImageElement) => { await node.decode(); return node.naturalWidth === 88 && node.naturalHeight === 56; }));
}
const holdAt = (page: Page, t: number) => page.locator(FILM).evaluate(async (node: HTMLVideoElement, time) => {
  node.pause(); node.currentTime = time;
  await new Promise<void>(resolve => node.requestVideoFrameCallback(() => resolve()));
}, t);
async function select(page: Page) {
  await dongzhuoFirst(page);
  await page.locator(`[data-show="${ID}"]`).click();
  await page.waitForFunction(id => document.querySelector<HTMLVideoElement>('.lobby-stage video')?.dataset.film === id, ID);
  await page.waitForFunction(selector => {
    const film = document.querySelector<HTMLVideoElement>(selector), clips = [...document.querySelectorAll<HTMLVideoElement>('.lobby-film-reaction')];
    return !!film && film.readyState >= 2 && clips.length === 2 && clips.every(clip => clip.readyState >= 1);
  }, FILM);
  await page.locator('.lobby-eye').click();
}
// The screen position of a point of the wide picture at film time t, from the element rectangle and object-position the film is drawn with.
const screenOf = (page: Page, [u, v]: number[], t: number) => page.locator(FILM).evaluate((node: HTMLVideoElement, [wideX, y, pan]) => {
  const box = node.getBoundingClientRect(), k = Math.max(box.width / node.videoWidth, box.height / node.videoHeight);
  const [px, py] = getComputedStyle(node).objectPosition.split(' ').map(part => parseFloat(part) / 100);
  return {x: box.left + (box.width - node.videoWidth * k) * px + (wideX - pan) * k, y: box.top + (box.height - node.videoHeight * k) * py + y * node.videoHeight * k};
}, [u * 2432, v, panPx(t)]);

const reactionPlaying = (page: Page) => page.waitForFunction(selector => { const video = document.querySelector<HTMLVideoElement>(selector); return !!video && !video.paused && video.currentTime > 0; }, ON);

it('三國 lists 董卓 first, with the Chinese name and generated thumbnail', async () => {
  await withFolderLobby(dongzhuoFirst, options);
}, 120000);

it.each([
  ['chest', 'react-chest-wide.mp4', CHEST, 0.2],
  ['chest', 'react-chest-wide.mp4', [0.31, 0.65, 0.374, 0.75], 1.5],
  ['hip', 'react-hip-wide.mp4', [0.5, 0.3, 0.55, 0.38], 3.02],
  ['hip', 'react-hip-wide.mp4', [0.5, 0.3, 0.6, 0.38], 5.5],
] as const)('tapping the %s region at its place in the wide picture plays %s, at t = %s below', async (_part, clip, region, t) => {
  await withFolderLobby(async (page: Page) => {
    await select(page);
    await holdAt(page, t);
    const point = await screenOf(page, centre([...region]), t);
    assert.ok(point.x > 0 && point.x < 390, `the point is on the screen: ${point.x}`);
    await page.mouse.click(point.x, point.y);
    await reactionPlaying(page);
    assert.ok((await page.locator(ON).getAttribute('src'))?.endsWith('/npcs/dongzhuo2/' + clip));
  }, options);
}, 120000);

it('the screen point of the chest at t = 0 is no longer the chest at t = 5.5: it goes to the shock', async () => {
  await withFolderLobby(async (page: Page) => {
    await select(page);
    await holdAt(page, 0.1);
    const point = await screenOf(page, centre(CHEST), 0.1);
    await holdAt(page, 5.5);
    await page.mouse.click(point.x, point.y);
    await page.waitForFunction(selector => document.querySelector<HTMLVideoElement>(selector)!.currentTime >= 12.08, FILM);
    assert.equal(await page.locator(ON).count(), 0);
  }, options);
}, 120000);

// What the film draws at t against what the clip draws on top of it, over the same screen rectangle. The clip's first frame is the idle picture, so a clip off by the pan is far off; a clip on it differs by the idle motion alone.
async function mismatch(a: Buffer, b: Buffer) {
  const area = {left: 0, top: 200, width: 390, height: 500};
  const [x, y] = await Promise.all([a, b].map(image => sharp(image).extract(area).raw().toBuffer()));
  let sum = 0;
  for (let i = 0; i < x.length; i++) sum += Math.abs(x[i] - y[i]);
  return sum / x.length;
}
const shot = (page: Page) => page.screenshot({animations: 'allow'});
const shotOfClip = async (page: Page) => {
  await page.waitForFunction(selector => { const video = document.querySelector<HTMLVideoElement>(selector); return !!video && getComputedStyle(video).opacity === '1'; }, ON);
  await page.locator(ON).evaluate((node: HTMLVideoElement) => { node.pause(); });
  return shot(page);
};
it.each([[0.1, 'phone'], [5.5, 'phone'], [0.1, 'desktop']] as const)('at t = %s on a %s the clip lands on the film\'s picture', async (t, device) => {
  const viewport = device === 'phone' ? {width: 390, height: 844} : {width: 1280, height: 844};
  await withFolderLobby(async (page: Page) => {
    await select(page);
    // No camera drift between the two pictures: the stage's own breathing transform is read off the same frame for both.
    await holdAt(page, t);
    await page.evaluate(() => new Promise(requestAnimationFrame));
    const film = await shot(page);
    const point = await screenOf(page, centre(t < 1 ? CHEST : [0.5, 0.3, 0.6, 0.38]), t);
    await page.mouse.click(point.x, point.y);
    const landed = await shotOfClip(page);
    // Negative control on the same pictures: the same clip moved by 40 screen pixels is visibly worse, so the number below can tell.
    const moved = await page.locator(ON).evaluate((node: HTMLVideoElement) => { node.style.transform = (node.style.transform || '') + ' translateX(40px)'; return node.style.transform; });
    assert.ok(moved.includes('translateX'));
    const off = await shot(page);
    const area = device === 'phone' ? [film, landed, off] : await Promise.all([film, landed, off].map(image => sharp(image).extract({left: 432, top: 0, width: 390, height: 844}).png().toBuffer()));
    const onFilm = await mismatch(area[0], area[1]), offFilm = await mismatch(area[0], area[2]);
    if (process.env.LOBBY_MUTANT_LOG) appendFileSync(process.env.LOBBY_MUTANT_LOG, `ALIGN ${device} ${t} ${onFilm.toFixed(2)} ${offFilm.toFixed(2)}\n`);
    assert.ok(onFilm < offFilm * 0.75, `on the film ${onFilm} vs moved 40 px ${offFilm}`);
  }, {...options, viewport});
}, 180000);

it('the clip over, the film goes on from the tap', async () => {
  await withFolderLobby(async (page: Page) => {
    await select(page);
    await holdAt(page, 1.5);
    const point = await screenOf(page, centre([0.31, 0.65, 0.374, 0.75]), 1.5);
    await page.mouse.click(point.x, point.y);
    await reactionPlaying(page);
    await page.locator(ON).evaluate((node: HTMLVideoElement) => { node.currentTime = node.duration - 0.05; });
    await page.waitForFunction(selector => !document.querySelector(selector), ON);
    const t = await page.locator(FILM).evaluate((node: HTMLVideoElement) => node.currentTime);
    assert.ok(t >= 1.5 && t < 3, `the film goes on from the tap, at ${t}`);
    await page.waitForFunction(selector => !document.querySelector<HTMLVideoElement>(selector)!.paused, FILM);
  }, options);
}, 120000);

// --- The shock sound. The click is dispatched inside one evaluate: the value read right after dispatchEvent returns is what the event handler left, nothing later has run. ---
const clickAndRead = (page: Page, x: number, y: number) => page.locator('.lobby-stage').evaluate((scene: HTMLElement, [clientX, clientY]) => {
  const film = scene.querySelector<HTMLVideoElement>('video:not(.lobby-film-reaction)')!;
  const before = film.muted;
  scene.dispatchEvent(new MouseEvent('click', {clientX, clientY, bubbles: true}));
  return {before, after: film.muted, time: film.currentTime, volume: film.volume};
}, [x, y]);
const muted = (page: Page) => page.locator(FILM).evaluate((node: HTMLVideoElement) => node.muted);
const NOWHERE = [0.42, 0.9];   // in the wide picture: under the hip, right of the chest
it('a tap off the regions: the shock speaks in the same event; it is muted again 0.7 s after the return', async () => {
  await withFolderLobby(async (page: Page) => {
    await select(page);
    await holdAt(page, 0.5);
    const point = await screenOf(page, NOWHERE, 0.5);
    const read = await clickAndRead(page, point.x, point.y);
    assert.deepEqual([read.before, read.after, read.time], [true, false, 12.08]);
    assert.equal(read.volume, 0.5, 'the shared sound level: 0.25 base, sound volume 70 against its reference 35');
    await page.waitForFunction(selector => !document.querySelector<HTMLVideoElement>(selector)!.paused, FILM);
    await page.locator(FILM).evaluate((node: HTMLVideoElement) => { node.currentTime = 18.32; });
    assert.equal(await muted(page), false, 'the tail after the return still speaks');
    await page.waitForFunction(selector => document.querySelector<HTMLVideoElement>(selector)!.muted, FILM);
    const t = await page.locator(FILM).evaluate((node: HTMLVideoElement) => node.currentTime);
    assert.ok(t < 11.58 || t >= 18.99, `muted at ${t}: the film is 18.87 s long, so the loop back to the idle part comes first; never inside the sound`);
  }, options);
}, 120000);

it('the film running into its shock by itself stays muted, and so does a tap on a region', async () => {
  await withFolderLobby(async (page: Page) => {
    await select(page);
    await page.locator(FILM).evaluate(async (node: HTMLVideoElement) => {
      node.currentTime = 12.2;
      await node.play();
      await new Promise<void>(resolve => { const seen = () => { if (node.currentTime >= 12.6) resolve(); else node.requestVideoFrameCallback(seen); }; seen(); });
    });
    assert.equal(await muted(page), true, 'automatic shock');
    await holdAt(page, 0.2);
    const point = await screenOf(page, centre(CHEST), 0.2);
    const read = await clickAndRead(page, point.x, point.y);
    assert.equal(read.after, true, 'the clip is not a shock');
    await reactionPlaying(page);
    assert.equal(await muted(page), true);
  }, options);
}, 120000);

it('the game\'s mute keeps the tapped shock silent', async () => {
  await withFolderLobby(async (page: Page) => {
    await select(page);
    await holdAt(page, 0.5);
    const point = await screenOf(page, NOWHERE, 0.5);
    await page.evaluate(() => (window as unknown as {roAudio: {set(patch: object): void}}).roAudio.set({muted: true}));
    const read = await clickAndRead(page, point.x, point.y);
    assert.deepEqual([read.after, read.time], [true, 12.08], 'silent, and the shock still plays');
  }, options);
}, 120000);

it('kills mutation: the registry stops reading the dongzhuo2 manifest', async () => {
  const from = '...(Array.isArray(dongzhuo2?.npcs) ? dongzhuo2.npcs : [])';
  let applied = 0;
  await assert.rejects(withFolderLobby(dongzhuoFirst, {...options, transform: (pathname: string, text: string) => {
    if (pathname !== '/lobby-npc-registry.mjs') return text;
    assert.ok(text.includes(from), 'mutation anchor exists'); applied++;
    return text.replace(from, '');
  }}), error => { assert.ok(error instanceof assert.AssertionError && !/anchor exists/.test(error.message)); console.log('MUTANT_KILLED', error.message); return true; });
  assert.ok(applied > 0);
}, 120000);

// --- A held or failed manifest in the real page. ---
function heldManifest() {
  let release!: () => void, seen!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; }), requested = new Promise<void>(resolve => { seen = resolve; });
  return {release, requested, configure: async (context: Context) => {
    await context.route(MANIFEST, async route => {
      seen();
      await held;
      await route.fallback().catch(() => {});
    });
  }};
}
const playing = (page: Page, id: string) => page.waitForFunction(want => {
  const video = document.querySelector<HTMLVideoElement>('.lobby-stage video');
  return video?.dataset.film === want && video.readyState >= 2;
}, id);

it('a held manifest: the old choice plays, every folder opens, 三國 holds its others, only 董卓 is not selectable', async () => {
  const gate = heldManifest();
  try {
    await withFolderLobby(async (page: Page) => {
      await gate.requested;
      await playing(page, 'draconia:v3');
      await folder(page);
      assert.deepEqual(await rows(page), OTHERS);
      await page.locator('[data-show="zhuge:v1"]').click();
      await playing(page, 'zhuge:v1');
      await openFolders(page);
      await page.locator('[data-group="guardians"]').click();
      assert.equal(await page.locator('[data-group="culture:three-kingdoms-dongzhuo2"]').isDisabled(), true, 'the waiting row cannot be entered');
      gate.release();
      await page.locator('[data-group="culture:three-kingdoms-dongzhuo2"]:not([disabled])').waitFor();
      await page.locator('[data-lobby-mode-btn="npc"]').click();
      await page.locator('.lobby-list').waitFor({state: 'hidden'});
      await page.locator('[data-lobby-mode-btn="npc"]').click();
      await page.locator('[data-group="guardians"]').click();
      assert.equal(await page.locator('[data-group="culture:three-kingdoms-dongzhuo2"]').count(), 0);
      await page.locator('[data-group="culture:three-kingdoms"]').click();
      assert.deepEqual(await rows(page), [ID, ...OTHERS]);
    }, {...options, configure: gate.configure});
  } finally { gate.release(); }
}, 120000);

it('a held manifest with 董卓 saved: the stage waits for the answer, the list stays usable, and the answer shows the film', async () => {
  const gate = heldManifest(), saved = {...options, saved: {mode: 'npc', sin: ID, off: [] as string[]}};
  try {
    await withFolderLobby(async (page: Page) => {
      await gate.requested;
      await folder(page);
      assert.deepEqual(await rows(page), OTHERS);
      assert.equal(await page.locator('.lobby-stage video').count(), 0, 'nothing else is substituted while the saved choice is undecided');
      gate.release();
      await playing(page, ID);
    }, {...saved, waitForMedia: false, configure: gate.configure});
  } finally { gate.release(); }
}, 120000);

it('a held manifest with 董卓 saved: choosing someone else plays them, and the late answer does not take the stage back', async () => {
  const gate = heldManifest();
  try {
    await withFolderLobby(async (page: Page) => {
      await gate.requested;
      await folder(page);
      await page.locator('[data-show="zhuge:v1"]').click();
      await playing(page, 'zhuge:v1');
      gate.release();
      assert.equal(await page.evaluate<string>(`(async () => { const show = await (await import('/lobby-npc-registry.mjs')).pick('${ID}'); await new Promise(requestAnimationFrame); return show?.id; })()`), ID);
      assert.equal(await page.locator('.lobby-stage video').first().getAttribute('data-film'), 'zhuge:v1');
    }, {...options, saved: {mode: 'npc', sin: ID, off: [] as string[]}, waitForMedia: false, configure: gate.configure});
  } finally { gate.release(); }
}, 120000);

it.each([['500', {status: 500, body: ''}], ['404', {status: 404, body: ''}], ['malformed', {contentType: 'application/json', body: '{invalid'}]] as const)('a %s manifest removes only 董卓; a saved 董卓 falls back to the default film', async (_label, response) => {
  await withFolderLobby(async (page: Page) => {
    await page.waitForFunction(() => (document.querySelector<HTMLVideoElement>('.lobby-stage video')?.readyState ?? 0) >= 2);
    assert.notEqual(await page.locator('.lobby-stage video').getAttribute('data-film'), ID);
    await folder(page);
    assert.deepEqual(await rows(page), OTHERS);
    await page.locator('.lobby-back').click();
    assert.equal(await page.locator('[data-group="culture:three-kingdoms-dongzhuo2"]').count(), 0);
  }, {...options, saved: {mode: 'npc', sin: ID, off: [] as string[]}, waitForMedia: false, configure: async (context: Context) => {
    await context.route(MANIFEST, route => route.fulfill(response));
  }});
}, 120000);
