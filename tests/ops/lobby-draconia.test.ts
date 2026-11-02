// Runs the real page against the existing in-memory HTTP fixture, never Native/DB/production.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {it} from 'vitest';
import {withDraconia, checkDefault, filmSource, NPC_MANIFEST} from '../../scripts/lib/draconia-check.mjs';

it('a player with no saved showcase sees Draconia v3', async () => {
  await withDraconia(checkDefault);
}, 90000);

it.each([
  ['pride', '/api/auction/assets/films/sin-1-pride.mp4'],
  ['draconia:v2', '/api/auction/assets/npcs/makeup-v2/glam.mp4'],
  ['draconia:v3', '/api/auction/assets/npcs/makeup-v3/draconia.mp4'],
  ['bad-id', '/api/auction/assets/npcs/makeup-v3/draconia.mp4'],
  ['rotate', '/api/auction/assets/npcs/makeup-v3/draconia.mp4'],
])('saved %s keeps a valid choice, otherwise uses the configured default', async (sin, want) => {
  await withDraconia(async page => assert.equal(await filmSource(page), want), {saved: JSON.stringify({mode: 'npc', sin})});
}, 60000);

it.each(['{bad', 'null', '{"mode":"npc"}'])('malformed stored choice %s uses v3', async saved => {
  await withDraconia(checkDefault, {saved});
}, 60000);

it.each(['2026-10-26', '2026-10-27', '2026-10-28', '2026-10-29', '2026-10-30', '2026-10-31', '2026-11-01'])('the default is v3 on %s, not a weekday rotation', async date => {
  await withDraconia(checkDefault, {day: date + 'T04:00:00Z'});
}, 60000);

it('changing only layout.defaultShowcase changes the default; deleting it restores Taipei weekday rotation', async () => {
  await withDraconia(async page => assert.equal(await filmSource(page), '/api/auction/assets/npcs/makeup-v2/glam.mp4'), {layoutPatch: value => { value.defaultShowcase = 'draconia:v2'; }});
  await withDraconia(async page => assert.equal(await filmSource(page), '/api/auction/assets/films/sin-3-envy.mp4'), {layoutPatch: value => { delete value.defaultShowcase; }});
}, 90000);

it('the real two-layer menu has two same-name thumbnails and both versions enter the random pool', async () => {
  await withDraconia(async page => {
    await page.locator('.lobby-show').click();
    await page.locator('[data-lobby-mode-btn="npc"]').click();
    assert.deepEqual(await page.locator('.lobby-item-label').allTextContents(), ['隨機', '美容', '守護神（即將開放）', '卡普拉']);
    await page.locator('[data-group="draconia"]').click();
    assert.deepEqual(await page.locator('.lobby-item-label').allTextContents(), ['Draconia', 'Draconia']);
    assert.deepEqual(await page.locator('.lobby-thumb').evaluateAll(nodes => nodes.map(node => node.getAttribute('src'))), ['/api/auction/assets/npcs/makeup-v2/glam-poster.jpg', '/api/auction/assets/npcs/makeup-v3/draconia-poster.jpg']);
    const pool = await page.evaluate<{candidates: string[], picks: string[]}>(`(async () => {
      const {listGroups} = await import('/lobby-npc-registry.mjs');
      const {poolOf, chooseRandom} = await import('/lobby-stage.mjs');
      const candidates = poolOf(await listGroups());
      return {candidates, picks: candidates.map((_id, i) => chooseRandom(candidates, null, () => (i + 0.5) / candidates.length))};
    })()`);
    const wanted = ['draconia:v2', 'draconia:v3', 'pride', 'wrath', 'envy', 'greed', 'lust', 'gluttony', 'sloth', 'kafra:k01', 'kafra:k02', 'kafra:k03', 'kafra:k04', 'kafra:k05', 'kafra:k06', 'kafra:k07', 'kafra:k08', 'kafra:k09', 'kafra:kdo', 'kafra:z01', 'kafra:zdo'];
    assert.deepEqual(pool.candidates, wanted); assert.deepEqual(pool.picks, wanted);
    await page.locator('[data-show="draconia:v2"]').click();
    await page.waitForFunction(() => document.querySelector<HTMLVideoElement>('.lobby-stage video')?.dataset.film === 'draconia:v2');
    assert.equal(await filmSource(page), '/api/auction/assets/npcs/makeup-v2/glam.mp4');
  });
}, 60000);

it('scene click seeks to the NPC manifest shockAt; control clicks do not; shock UI follows the same film clock', async () => {
  const manifest = structuredClone(NPC_MANIFEST);
  manifest.npcs[1].timeline = {shockAt: 4.5, shockHit: 4.7, returnAt: 6.9};
  await withDraconia(async page => {
    const result = await page.evaluate(() => {
      const scene = document.querySelector<HTMLElement>('.lobby-stage')!, video = scene.querySelector('video')!;
      video.pause(); video.currentTime = 2;
      const button = document.createElement('button'); scene.appendChild(button); button.click();
      const controlTime = video.currentTime; scene.click();
      return {controlTime, clickTime: video.currentTime, loop: video.loop, videos: scene.querySelectorAll('video').length, audio: scene.querySelectorAll('audio').length};
    });
    assert.deepEqual(result, {controlTime: 2, clickTime: 4.5, loop: true, videos: 1, audio: 0});
    await page.waitForFunction(() => document.body.classList.contains('lobby-shock-back'));
  }, {manifest});
}, 60000);

it('the NPC layout pins all four measured stills and the new private manifest', () => {
  const read = <T>(file: string) => JSON.parse(readFileSync(new URL('../../' + file, import.meta.url), 'utf8')) as T;
  const layout = read<typeof import('../../ops/ro-stack/dashboard/lobby-showcase-layout.json')>('ops/ro-stack/dashboard/lobby-showcase-layout.json');
  const record = read<typeof import('../../docs/project-control/world-tree-auction-v1-private-assets.json')>('docs/project-control/world-tree-auction-v1-private-assets.json');
  assert.equal(layout.defaultShowcase, 'draconia:v3');
  const npcManifest = record.files.find(row => row.path === 'npcs/draconia-manifest.json');
  assert.ok(npcManifest, 'private inventory includes the NPC manifest');
  assert.equal(layout.npcManifestSha256, npcManifest.sha256);
  for (const version of ['v2', 'v3'] as const) for (const segment of ['idle', 'shock'] as const) {
    const measured = layout.npcs[`draconia:${version}`][segment];
    const still = record.files.find(row => row.path === `npcs/makeup-${version}/${segment}.png`);
    assert.ok(still, `${version} ${segment}: private inventory includes the measured still`);
    assert.equal(measured.sourceSha256, still.sha256);
    for (const field of ['face', 'box'] as const) {
      const rect = measured[field];
      assert.ok(Array.isArray(rect) && rect.length === 4 && rect.every(value => Number.isFinite(value) && value >= 0 && value <= 1));
      assert.ok(rect[0] < rect[2] && rect[1] < rect[3]);
    }
  }
  assert.equal(layout.npcs['draconia:v3'].shock.measurementMethod, 'toonout-measure4-body-core');
  assert.deepEqual(layout.npcs['draconia:v3'].shock.originalFailure, {method: 'isnetis-measure4-body-core', maskMax: 5, foregroundPixelsAbove127: 0});
});

// Every mutation is applied to a served response in memory, never to the product tree.
it.each([
  ['default still rotates', '/lobby-npc-registry.mjs', 'if (preferred) return preferred;', 'if (false) return preferred;', 'default'],
  ['default hard-coded in JavaScript', '/lobby-npc-registry.mjs', 'const defaultShowcase = layout?.defaultShowcase;', "const defaultShowcase = 'draconia:v3';", 'layout'],
  ['default is not v3', '/lobby-showcase-layout.json', '"defaultShowcase": "draconia:v3"', '"defaultShowcase": "draconia:v2"', 'default'],
  ['Draconia excluded from random', '/lobby-stage.mjs', 'poolOf = (groups, off = []) => versionIds(groups).filter(id => !off.includes(id))', "poolOf = (groups, off = []) => versionIds(groups).filter(id => !id.startsWith('draconia:') && !off.includes(id))", 'pool'],
  ['scene click does not seek', '/lobby-npc-registry.mjs', 'handle.shock();', 'void handle;', 'click'],
])('kills mutation: %s', async (_name, file, from, to, probe) => {
  let applied = 0;
  await assert.rejects(withDraconia(async page => {
    if (probe === 'pool') {
      const ids = await page.evaluate<string[]>(`(async () => { const {listGroups} = await import('/lobby-npc-registry.mjs'); const {poolOf} = await import('/lobby-stage.mjs'); return poolOf(await listGroups()); })()`);
      assert.ok(ids.includes('draconia:v2') && ids.includes('draconia:v3'));
    } else if (probe === 'click') {
      const at = await page.evaluate(() => { const scene = document.querySelector<HTMLElement>('.lobby-stage')!, video = scene.querySelector('video')!; video.pause(); video.currentTime = 2; scene.click(); return video.currentTime; });
      assert.equal(at, 5);
    } else if (probe === 'layout') assert.equal(await filmSource(page), '/api/auction/assets/npcs/makeup-v2/glam.mp4');
    else await checkDefault(page);
  }, {
    ...(probe === 'layout' ? {layoutPatch: value => { value.defaultShowcase = 'draconia:v2'; }} : {}),
    transform: (pathname, text) => {
      if (pathname !== file) return text;
      assert.ok(text.includes(from), 'mutation anchor exists: ' + from); applied++;
      return text.replace(from, to);
    },
  }), error => error instanceof Error && error.name === 'AssertionError');
  assert.ok(applied > 0, 'mutated response actually reached the real page');
}, 60000);
