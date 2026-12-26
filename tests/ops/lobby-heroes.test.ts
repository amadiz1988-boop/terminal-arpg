// Oracle: approved hero manifest-draft.json (2026-11-04); exact source frames are 1280x854, never cropped to 720.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {it} from 'vitest';
import {withFolderLobby, openFolders} from '../../scripts/lib/lobby-folder-check.mjs';
import approvedHeroes from '../fixtures/lobby-heroes-assets.json';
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
    await context.route('**/api/gacha/assets/gods/item-icons/gacha-currency-72.webp', route => route.fulfill({contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64')}));
  }});
}, 120000);

async function pendingHeroes(transform = (_path: string, text: string) => text, savedId = 'draconia:v3') {
  let release!: () => void, requested = false;
  const held = new Promise<void>(resolve => { release = resolve; });
  try {
    await withFolderLobby(async (page: Page) => {
      assert.equal(await page.locator('.lobby-stage video[data-film]').getAttribute('data-film'), savedId);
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
    }, {...options, saved: {...options.saved, sin: savedId}, transform, configure: async (context: import('playwright').BrowserContext) => {
      await context.route('**/api/auction/assets/npcs/lobby-heroes-manifest.json', async route => {
        requested = true;
        await held;
        if (!context.pages()[0]!.isClosed()) await route.fallback();
      });
    }});
  } finally { release(); }
}
async function freshStoredHero(id: string, transform = (_path: string, text: string) => text, heroDelay = 0) {
  await withFolderLobby(async (page: Page) => {
    assert.equal(await page.locator('.lobby-stage video[data-film]').getAttribute('data-film'), id);
    assert.equal(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!).sin, 'ghost-island.lobby-showcase.v1'), id);
  }, {...options, saved: {...options.saved, sin: id}, transform, configure: async (context: import('playwright').BrowserContext) => {
    if (heroDelay) await context.route('**/api/auction/assets/npcs/lobby-heroes-manifest.json', async route => {
      await new Promise(resolve => setTimeout(resolve, heroDelay));
      if (!context.pages()[0]?.isClosed()) await route.fallback();
    });
  }});
}
it.each(heroes)('fresh stored $id survives its initially deferred manifest without falling back', async hero => {
  await freshStoredHero(hero.id);
}, 120000);

it.each(heroes)('slow stored $id stays pending until its own manifest is validated', async hero => {
  let probeError: unknown, observed = false;
  await withFolderLobby(async (page: Page) => {
    assert.ifError(probeError); assert.ok(observed);
    assert.equal(await page.locator('.lobby-stage video[data-film]').getAttribute('data-film'), hero.id);
  }, {...options, saved: {...options.saved, sin: hero.id}, configure: async (context: import('playwright').BrowserContext) => {
    await context.route('**/api/auction/assets/npcs/lobby-heroes-manifest.json', async route => {
      try {
        const page = context.pages()[0]!;
        const pending = await page.evaluate(`(async () => {
          const {listGroups} = await import('/lobby-npc-registry.mjs');
          const groups = await listGroups(undefined, {deferKafra: true});
          const hero = groups.find(group => group.id === 'guardians').groups.find(group => group.id === 'culture:heroes');
          return {pending: hero.pending, versions: hero.versions, members: hero.pendingMembers};
        })()`);
        assert.deepEqual(pending, {pending: true, versions: [], members: heroes.map(hero => hero.id)});
        assert.equal(await page.locator('.lobby-stage video[data-film]').count(), 0, 'no fallback film while the selected hero alone is pending');
        assert.equal(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!).sin, 'ghost-island.lobby-showcase.v1'), hero.id);
        observed = true;
      } catch (error) { probeError = error; }
      await route.fallback();
    });
  }});
}, 120000);

it.each(['404', 'malformed', '5xx', 'not-hero', 'missing-version'])('failed stored hero %s falls back to the unchanged default without waiting again', async response => {
  let requests = 0;
  await withFolderLobby(async (page: Page) => {
    assert.equal(await page.locator('.lobby-stage video[data-film]').getAttribute('data-film'), 'draconia:v2');
    assert.equal(requests, 1, 'one attempt for this selection, no implicit retry');
  }, {...options, saved: {...options.saved, sin: 'hero_odin:v1'}, configure: async (context: import('playwright').BrowserContext) => {
    await context.route('**/api/auction/assets/npcs/lobby-heroes-manifest.json', async route => {
      requests++;
      if (response === 'malformed') return route.fulfill({contentType: 'application/json', body: '{invalid'});
      if (response === 'not-hero') return route.fulfill({contentType: 'application/json', body: '{"npcs":[]}'});
      if (response === 'missing-version') {
        const body = {npcs: structuredClone(approvedHeroes.manifestDrafts.flatMap(draft => draft.npcs))};
        const npc = body.npcs.find(npc => npc.id === 'hero_odin:v1'); assert.ok(npc);
        npc.id = 'hero_odin:v999';
        return route.fulfill({contentType: 'application/json', body: JSON.stringify(body)});
      }
      return route.fulfill({status: response === '404' ? 404 : 503, body: ''});
    });
  }});
}, 120000);

// The manifests are asked together, so the heroes can arrive before the stage picks: hold them, or the mutant is never seen.
it('kills mutation: remove pending hero member ID forwarding', async () => {
  let applied = 0;
  const anchor = 'pendingMembers: group.members, ';
  await assert.rejects(freshStoredHero('hero_odin:v1', (pathname, text) => {
    if (pathname !== '/lobby-npc-registry.mjs') return text;
    assert.ok(text.includes(anchor), 'member forwarding mutation anchor exists'); applied++;
    return text.replace(anchor, '');
  }, 3000), error => { assert.ok(error instanceof assert.AssertionError && error.actual === 'draconia:v2' && error.expected === 'hero_odin:v1'); return true; });
  assert.ok(applied > 0);
}, 120000);

it.each(['draconia:v3', 'dracolina:v1', 'otohime:v1'])('pending optional 英雄 manifest preserves stored %s and old folders, then becomes ready in approved order', async id => {
  await pendingHeroes(undefined, id);
}, 120000);

it('kills mutation: await optional heroes again on the old shared lookup', async () => {
  let applied = 0;
  const from = 'const heroes = includeHeroes ? await (heroLoad ?? loadHeroes()).promise : null;';
  await assert.rejects(pendingHeroes((pathname, text) => {
    if (pathname !== '/lobby-npc-registry.mjs') return text;
    assert.ok(text.includes(from), 'mutation anchor exists'); applied++;
    return text.replace(from, 'const heroes = await loadHeroes().promise;');
  }), error => { assert.ok(error instanceof Error && error.name === 'TimeoutError' && error.message.includes('page.waitForFunction')); console.log('MUTANT_KILLED old stored video cannot mount while optional heroes are held'); return true; });
  assert.ok(applied > 0);
}, 120000);

it.each(['normal', '404', 'malformed', '5xx'].flatMap(response => ['draconia:v3', 'dracolina:v1', 'otohime:v1'].map(id => ({response, id}))))('$response 英雄 response preserves stored $id and old folders independently', async ({response, id}) => {
  await withFolderLobby(async (page: Page) => {
    assert.equal(await page.locator('.lobby-stage video[data-film]').getAttribute('data-film'), id);
    await openFolders(page);
    await page.locator('[data-group="draconia"]').click();
    assert.deepEqual(await page.locator('[data-show]').evaluateAll(rows => rows.map(row => row.getAttribute('data-show'))), ['draconia:v2', 'draconia:v3', 'draconia:v4']);
    await page.locator('[data-lobby-back]').click();
    await page.locator('[data-group="guardians"]').click();
    await page.locator('[data-group="culture:norse"]').click();
    assert.deepEqual(await page.locator('[data-show]').evaluateAll(rows => rows.map(row => row.getAttribute('data-show'))), ['freyja:v1', 'skadi:v1', 'idunn:v1', 'hel:v1'], 'old culture folder is usable');
    // A browser-source string keeps Vitest's import rewriting out of the real page.
    const heroIds = await page.evaluate(`(async () => {
      const registry = await import('/lobby-npc-registry.mjs');
      const groups = await registry.listGroups();
      return groups.find(group => group.id === 'guardians')?.groups?.find(group => group.id === 'culture:heroes')?.versions.map(item => item.id) ?? [];
    })()`);
    assert.deepEqual(heroIds, response === 'normal' ? heroes.map(hero => hero.id) : []);
    assert.equal(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!).sin, 'ghost-island.lobby-showcase.v1'), id, 'unrelated failure never rewrites storage');
  }, {...options, saved: {...options.saved, sin: id}, configure: async (context: import('playwright').BrowserContext) => {
    if (response !== 'normal') await context.route('**/api/auction/assets/npcs/lobby-heroes-manifest.json', route => response === 'malformed'
      ? route.fulfill({status: 200, contentType: 'application/json', body: '{invalid'})
      : route.fulfill({status: response === '404' ? 404 : 503, body: ''}));
  }});
}, 120000);

it.each(['404', 'malformed', '5xx'])('英雄 %s keeps the existing optional cache and user-action retry policy', async response => {
  let requests = 0;
  await withFolderLobby(async (page: Page) => {
    const before = requests;
    await page.evaluate(`(async () => {
      const registry = await import('/lobby-npc-registry.mjs');
      await registry.listGroups();
      await registry.listGroups();
    })()`);
    assert.equal(requests - before, response === '5xx' ? 2 : 0, 'only 5xx is retried once per new list action');
  }, {...options, configure: async (context: import('playwright').BrowserContext) => {
    await context.route('**/api/auction/assets/npcs/lobby-heroes-manifest.json', route => {
      requests++;
      return response === 'malformed' ? route.fulfill({status: 200, contentType: 'application/json', body: '{invalid'}) : route.fulfill({status: response === '404' ? 404 : 503, body: ''});
    });
  }});
}, 120000);

it.each([heroes[0], heroes[4], heroes[5]])('already resolved $name remains the selected film through a new deferred list load', async hero => {
  await withFolderLobby(async (page: Page) => {
    await heroFolder(page);
    await page.locator(`[data-show="${hero.id}"]`).click();
    await page.waitForFunction(id => document.querySelector<HTMLVideoElement>('.lobby-stage video[data-film]')?.dataset.film === id, hero.id);
    await page.locator('[data-tab="inventory"]').first().click();
    await page.locator('.lobby-stage').waitFor({state: 'detached'});
    await page.locator('[data-tab="lobby"]').first().click();
    await page.waitForFunction(id => document.querySelector<HTMLVideoElement>('.lobby-stage video[data-film]')?.dataset.film === id, hero.id);
  }, options);
}, 120000);

it.each(['switch', 'leave'])('late 英雄 readiness does not overwrite the UI after %s', async action => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  try {
    await withFolderLobby(async (page: Page) => {
      await openFolders(page);
      await page.locator('[data-group="guardians"]').click();
      assert.equal(await page.locator('[data-group="culture:heroes"]').isDisabled(), true);
      if (action === 'switch') {
        await page.locator('[data-lobby-back]').click();
        await page.locator('[data-group="dracolina"]').click();
        await page.locator('[data-show="dracolina:v1"]').click();
        await page.waitForFunction(() => document.querySelector<HTMLVideoElement>('.lobby-stage video[data-film]')?.dataset.film === 'dracolina:v1');
        await openFolders(page);
        await page.locator('[data-group="draconia"]').click();
      } else {
        await page.locator('[data-tab="inventory"]').first().click();
        await page.locator('.lobby-stage').waitFor({state: 'detached'});
      }
      release();
      await page.evaluate(`(async () => { await (await import('/lobby-npc-registry.mjs')).listGroups(); })()`);
      if (action === 'switch') {
        assert.equal(await page.locator('.lobby-stage video[data-film]').getAttribute('data-film'), 'dracolina:v1');
        assert.deepEqual(await page.locator('[data-show]').evaluateAll(rows => rows.map(row => row.getAttribute('data-show'))), ['draconia:v2', 'draconia:v3', 'draconia:v4'], 'late readiness cannot replace the current folder view');
      } else {
        assert.equal(await page.locator('.lobby-stage').count(), 0, 'late metadata cannot remount a disposed lobby');
        assert.equal(await page.locator('.lobby-list').count(), 0);
        await page.locator('[data-tab="lobby"]').first().click();
        await page.waitForFunction(() => document.querySelector<HTMLVideoElement>('.lobby-stage video[data-film]')?.dataset.film === 'draconia:v3');
      }
    }, {...options, configure: async (context: import('playwright').BrowserContext) => {
      await context.route('**/api/auction/assets/npcs/lobby-heroes-manifest.json', async route => {
        await held;
        if (!context.pages()[0]!.isClosed()) await route.fallback();
      });
    }});
  } finally { release(); }
}, 120000);

async function duplicateHero(context: import('playwright').BrowserContext, id: string, held: Promise<void> = Promise.resolve()) {
  await context.route('**/api/auction/assets/npcs/lobby-heroes-manifest.json', async route => {
    await held;
    const page = context.pages()[0]!;
    if (page.isClosed()) return;
    const duplicate = await page.evaluate(async target => {
      const file = target === 'draconia:v3' ? 'draconia-manifest.json' : target === 'dracolina:v1' ? 'draconia-manifest-r4.json' : 'lobby-batch25-manifest-r2.json';
      const manifest = await (await fetch('/api/auction/assets/npcs/' + file)).json() as {npcs: {id: string}[]};
      return manifest.npcs.find((npc: {id: string}) => npc.id === target || target === 'otohime:v1' && npc.id === 'benzaiten:v1');
    }, id);
    assert.ok(duplicate, 'duplicate comes from an actual legacy manifest');
    await route.fulfill({contentType: 'application/json', body: JSON.stringify({npcs: [...structuredClone(approvedHeroes.manifestDrafts.flatMap(draft => draft.npcs)), duplicate]})});
  });
}

it('stored draconia:v3 falls back to a visible default film when reopening after duplicate heroes settle', async () => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  try {
    await withFolderLobby(async (page: Page) => {
      assert.equal(await page.locator('.lobby-stage video[data-film]').getAttribute('data-film'), 'draconia:v3', 'pending heroes keep the saved legacy film');
      release();
      const expected = await page.evaluate<string>(`(async () => {
        const registry = await import('/lobby-npc-registry.mjs');
        await registry.listGroups();
        return (await registry.pick('rotate'))?.id;
      })()`);
      assert.ok(expected, 'the settled registry has a valid default film');
      assert.notEqual(expected, 'draconia:v3', 'the duplicate cannot be the settled default');
      await page.locator('[data-tab="inventory"]').first().click();
      await page.locator('.lobby-stage').waitFor({state: 'detached'});
      await page.locator('[data-tab="lobby"]').first().click();
      await page.waitForFunction(id => {
        const video = document.querySelector<HTMLVideoElement>('.lobby-stage video[data-film]');
        return video?.dataset.film === id && video.readyState >= 2;
      }, expected);
      assert.equal(await page.locator('.lobby-stage video[data-film]').getAttribute('data-film'), expected, 'the real shell replaces the invalid saved choice with a playing default, not a blank stage');
    }, {...options, configure: context => duplicateHero(context, 'draconia:v3', held)});
  } finally { release(); }
}, 120000);

async function settledDuplicate(id: string, transform = (_path: string, text: string) => text) {
  await withFolderLobby(async (page: Page) => {
    const result = await page.evaluate<{picked: string | null; ids: string[]}>(`(async () => {
      const registry = await import('/lobby-npc-registry.mjs');
      await registry.listGroups();
      const picked = await registry.pick(${JSON.stringify(id)});
      const groups = await registry.listGroups();
      return {picked: picked?.id ?? null, ids: groups.flatMap(group => group.versions.map(item => item.id))};
    })()`);
    assert.equal(result.picked, null, 'settled cross-manifest duplicate cannot be picked: ' + id);
    assert.ok(!result.ids.includes(id), 'settled cross-manifest duplicate is absent from folders: ' + id);
    for (const hero of heroes) assert.ok(result.ids.includes(hero.id), 'unambiguous hero remains listed: ' + hero.id);
  }, {...options, saved: {...options.saved, sin: 'draconia:v2'}, transform, configure: context => duplicateHero(context, id)});
}
it.each(['draconia:v3', 'dracolina:v1', 'otohime:v1'])('settled 英雄 manifest excludes duplicate %s from pick and folders without dropping six heroes', async id => {
  await settledDuplicate(id);
}, 120000);

it.each([
  ['always pass null heroes on old lookups', 'heroes: heroes ?? settledHeroes', 'heroes'],
  ['remove cross-manifest duplicate exclusion', 'entries.length === 1 ?', 'entries.length > 0 ?'],
])('kills mutation: %s', async (_label, from, to) => {
  let applied = 0;
  await assert.rejects(settledDuplicate('draconia:v3', (pathname, text) => {
    if (pathname !== '/lobby-npc-registry.mjs') return text;
    assert.ok(text.includes(from), 'R4 mutation anchor exists'); applied++;
    return text.replace(from, to);
  }), error => {
    assert.ok(error instanceof assert.AssertionError && error.actual === 'draconia:v3' && error.expected === null && error.message.includes('settled cross-manifest duplicate cannot be picked'));
    console.log('MUTANT_KILLED AssertionError', error.message);
    return true;
  });
  assert.ok(applied > 0);
}, 120000);

async function inflightHeroes(id: string, response = 'normal', transform = (_path: string, text: string) => text, culturesOnly = false) {
  let release!: () => void, requested = false, fulfilled = false;
  const held = new Promise<void>(resolve => { release = resolve; });
  try {
    await withFolderLobby(async (page: Page) => {
      const before = await page.evaluate<{picked: string[]; ids: string[]; pending: boolean}>(`(async () => {
        const registry = await import('/lobby-npc-registry.mjs');
        const groups = await registry.listGroups(undefined, {deferKafra: true});
        const picked = await Promise.all(['draconia:v3', 'dracolina:v1', 'otohime:v1'].map(async id => (await registry.pick(id))?.id));
        return {picked, ids: groups.flatMap(group => group.versions.map(item => item.id)), pending: groups.some(group => group.pending)};
      })()`);
      assert.ok(requested && !fulfilled, 'optional heroes remain held during legacy lookups and deferred folders');
      assert.deepEqual(before.picked, ['draconia:v3', 'dracolina:v1', 'otohime:v1']);
      for (const old of before.picked) assert.ok(before.ids.includes(old), 'unknown duplicates remain available in the deferred snapshot: ' + old);
      assert.equal(before.pending, true);
      await page.evaluate(`(async () => {
        const registry = await import('/lobby-npc-registry.mjs');
        window.r5InFlight = registry.listGroups(${culturesOnly ? "[{id: 'cultures'}]" : 'undefined'});
        await registry.pick('draconia:v2');
      })()`);
      assert.equal(fulfilled, false, 'complete list starts before the optional response is released');
      release();
      const result = await page.evaluate<{ids: string[]; pending: boolean}>(`(async () => {
        const groups = await window.r5InFlight;
        return {ids: groups.flatMap(group => group.versions.map(item => item.id)), pending: groups.some(group => group.pending)};
      })()`);
      assert.equal(fulfilled, true);
      assert.equal(result.pending, false);
      if (response === 'normal') {
        assert.equal(result.ids.includes(id), false, 'in-flight complete list excludes cross-manifest duplicate: ' + id);
        assert.deepEqual(result.ids.filter(item => item.startsWith('hero_')), heroes.map(hero => hero.id));
      } else {
        for (const old of before.picked) assert.ok(result.ids.includes(old), 'failed in-flight heroes preserve old folders: ' + old);
        assert.deepEqual(result.ids.filter(item => item.startsWith('hero_')), []);
      }
    }, {...options, transform, configure: async (context: import('playwright').BrowserContext) => {
      await context.route('**/api/auction/assets/npcs/lobby-heroes-manifest.json', async route => {
        requested = true;
        await held;
        if (context.pages()[0]!.isClosed()) return;
        if (response !== 'normal') {
          await route.fulfill(response === 'malformed' ? {contentType: 'application/json', body: '{invalid'} : {status: 500, body: ''});
        } else {
          const duplicate = await context.pages()[0]!.evaluate(async target => {
            const file = target === 'draconia:v3' ? 'draconia-manifest.json' : target === 'dracolina:v1' ? 'draconia-manifest-r4.json' : 'lobby-batch25-manifest-r2.json';
            const manifest = await (await fetch('/api/auction/assets/npcs/' + file)).json() as {npcs: {id: string}[]};
            return manifest.npcs.find(npc => npc.id === target || target === 'otohime:v1' && npc.id === 'benzaiten:v1');
          }, id);
          assert.ok(duplicate, 'in-flight duplicate comes from an actual legacy manifest');
          await route.fulfill({contentType: 'application/json', body: JSON.stringify({npcs: [...structuredClone(approvedHeroes.manifestDrafts.flatMap(draft => draft.npcs)), duplicate]})});
        }
        fulfilled = true;
      });
    }});
  } finally { release(); }
}
it.each(['draconia:v3', 'dracolina:v1', 'otohime:v1'])('in-flight 英雄 list uses one settled snapshot for duplicate %s and six heroes', async id => {
  await inflightHeroes(id);
}, 120000);

it('in-flight cultures-only list excludes duplicate from the same snapshot as its heroes', async () => {
  await inflightHeroes('otohime:v1', 'normal', undefined, true);
}, 120000);

it.each(['500', 'malformed'])('in-flight 英雄 %s response preserves all old folders', async response => {
  await inflightHeroes('draconia:v3', response);
}, 120000);

it('kills mutation: build old folders before the in-flight heroes response settles', async () => {
  let applied = 0;
  const from = 'if (heroLoad) await heroLoad.promise;';
  await assert.rejects(inflightHeroes('draconia:v3', 'normal', (pathname, text) => {
    if (pathname !== '/lobby-npc-registry.mjs') return text;
    assert.ok(text.includes(from), 'R5 snapshot mutation anchor exists'); applied++;
    return text.replace(from, '');
  }), error => {
    assert.ok(error instanceof assert.AssertionError && error.actual === true && error.expected === false && error.message.includes('in-flight complete list excludes cross-manifest duplicate'));
    console.log('MUTANT_KILLED AssertionError', error.message);
    return true;
  });
  assert.ok(applied > 0);
}, 120000);

function retrySnapshot(mutation: [string, string] | null = null) {
  return spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import fs from 'node:fs';
    import {registerHooks} from 'node:module';
    import {pathToFileURL} from 'node:url';
    const mutation = ${JSON.stringify(mutation)};
    let applied = 0;
    registerHooks({load(url, context, nextLoad) {
      const result = nextLoad(url, context);
      if (!mutation || !url.endsWith('/lobby-npc-registry.mjs')) return result;
      const source = String(result.source);
      if (!source.includes(mutation[0])) throw new Error('R6 mutation anchor missing');
      applied++;
      return {...result, source: source.replace(mutation[0], mutation[1])};
    }});
    const {resolveAuctionAssetRoot} = await import('./scripts/lib/auction-asset-root.mjs');
    const root = resolveAuctionAssetRoot(), read = file => JSON.parse(fs.readFileSync(root + '/' + file));
    const ids = groups => groups.flatMap(group => group.versions.map(item => item.id));
    const oldIds = ['draconia:v3', 'dracolina:v1', 'otohime:v1'];
    const heroIds = ${JSON.stringify(heroes.map(hero => hero.id))};
    const hero = read('npcs/lobby-heroes-manifest.json');
    for (const file of ['draconia-manifest.json', 'draconia-manifest-r4.json', 'lobby-batch25-manifest-r2.json']) {
      hero.npcs.push(...read('npcs/' + file).npcs.filter(npc => oldIds.includes(npc.id) || npc.id === 'benzaiten:v1'));
    }
    const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return {promise, resolve}; };
    const luckyHeld = deferred(), luckySeen = deferred(), heroHeld = deferred(), heroSeen = deferred();
    let heroRequests = 0, luckyRequests = 0;
    globalThis.document = {querySelector: selector => selector === 'meta[name="auction-asset-root"]' ? {content: '/api/auction/assets/'} : null};
    globalThis.fetch = async url => {
      if (url.endsWith('npcs/lobby-heroes-manifest.json')) {
        if (++heroRequests === 1) return new Response('', {status: 500});
        heroSeen.resolve(); await heroHeld.promise;
        return Response.json(hero);
      }
      if (url.endsWith('npcs/lobby-lucky-gods-manifest.json')) {
        if (++luckyRequests === 1) return new Response('', {status: 500});
        if (luckyRequests === 2) { luckySeen.resolve(); await luckyHeld.promise; }
      }
      if (url === '/lobby-showcase-layout.json') return Response.json(JSON.parse(fs.readFileSync('ops/ro-stack/dashboard/lobby-showcase-layout.json')));
      return Response.json(read(url.slice('/api/auction/assets/'.length)));
    };
    try {
      const registry = await import(pathToFileURL(process.cwd() + '/ops/ro-stack/dashboard/lobby-npc-registry.mjs'));
      const a = registry.listGroups();
      await luckySeen.promise;
      const oldPick = registry.pick('dracolina:v1');
      await new Promise(setImmediate);
      const b = registry.listGroups();
      await heroSeen.promise;
      heroHeld.resolve();
      await new Promise(setImmediate);
      luckyHeld.resolve();
      const [aGroups, bGroups] = await Promise.all([a, b]);
      const aIds = ids(aGroups), bIds = ids(bGroups);
      console.log(JSON.stringify({heroRequests, luckyRequests, applied, aIds, bIds}));
      for (const id of oldIds) assert.equal(aIds.includes(id), true, 'failed snapshot A retains old ID: ' + id);
      assert.deepEqual(aIds.filter(id => id.startsWith('hero_')), [], 'failed snapshot A cannot borrow retry B heroes');
      for (const id of oldIds) assert.equal(bIds.includes(id), false, 'retry snapshot B excludes duplicate: ' + id);
      assert.deepEqual(bIds.filter(id => id.startsWith('hero_')), heroIds, 'retry B has six approved heroes');
      assert.equal((await oldPick)?.id, 'dracolina:v1', 'old pick keeps its captured failed snapshot across the retry');
      assert.equal(heroRequests, 2, 'only the two top-level actions request heroes');
      if (mutation) assert.equal(applied, 1);
    } finally { heroHeld.resolve(); luckyHeld.resolve(); }
  `], {cwd: fileURLToPath(new URL('../../', import.meta.url)), encoding: 'utf8', timeout: 25000, env: {...process.env, NODE_OPTIONS: '--max-old-space-size=1024'}});
}
it('failed captured 英雄 snapshot stays isolated from a concurrent successful retry in every folder', () => {
  const result = retrySnapshot();
  assert.equal(result.status, 0, result.stdout + result.stderr);
}, 30000);

it.each([
  ['builder reads mutable global heroes', 'return npcShowcases(layout, ids, {base, extra, batch, batch2, lucky, heroes, xian, guifei});', 'return npcShowcases(layout, ids, {base, extra, batch, batch2, lucky, heroes: heroesRequest?.settled ? await heroesRequest.promise : heroes, xian, guifei});'],
  ['guardians recaptures instead of inheriting snapshot', "await buildGroups([{id: 'sins'}, {id: 'cultures'}], options)", "await listGroups([{id: 'sins'}, {id: 'cultures'}], options)"],
  ['failed null snapshot borrows a later retry', 'return npcShowcases(layout, ids, {base, extra, batch, batch2, lucky, heroes, xian, guifei});', 'return npcShowcases(layout, ids, {base, extra, batch, batch2, lucky, heroes: heroes ?? (heroesRequest?.settled ? await heroesRequest.promise : null), xian, guifei});'],
])('kills R6 registerHooks mutation: %s', (_label, from, to) => {
  const result = retrySnapshot([from, to]);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /"applied":1/);
  assert.match(result.stderr, /AssertionError \[ERR_ASSERTION\]: (failed snapshot A retains old ID|failed snapshot A cannot borrow retry B heroes)/);
  assert.ok(!result.stderr.includes('mutation anchor missing'));
  console.log('MUTANT_KILLED true child AssertionError', _label, result.stderr);
}, 30000);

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
