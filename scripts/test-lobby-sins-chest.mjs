// Approved delivery coordinates are an independent pixel oracle; the real page loads the real private manifests.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {withFolderLobby} from './lib/lobby-folder-check.mjs';
import {ensureReactionMedia, VIEWPORTS, park, shot, stageState, endClip} from './lib/lobby-reaction-check.mjs';
const expected = JSON.parse(readFileSync(new URL('./fixtures/lobby-sins-chest.json', import.meta.url)));
const record = JSON.parse(readFileSync(new URL('../docs/project-control/world-tree-auction-v1-private-assets.json', import.meta.url)));
const root = (await import('./lib/auction-asset-root.mjs')).resolveAuctionAssetRoot();
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const readAsset = name => {
  const bytes = readFileSync(path.join(root, name)), row = record.files.find(row => row.path === name);
  assert.ok(row, 'inventory admits ' + name);
  assert.equal(bytes.length, row.bytes, name); assert.equal(sha(bytes), row.sha256, name);
  return bytes;
};
const manifestPath = 'npcs/lobby-batch2-manifest.json';
const manifest = JSON.parse(readAsset(manifestPath));
const range = (route, body) => {
  const parts = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range || '');
  if (!parts) return route.fulfill({contentType: 'video/webm', body});
  const start = +parts[1], end = parts[2] ? Math.min(+parts[2], body.length - 1) : body.length - 1;
  return route.fulfill({status: 206, headers: {'content-type': 'video/webm', 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${body.length}`}, body: body.subarray(start, end + 1)});
};
async function flow(row, vp, mutate) {
  const npc = manifest.npcs.find(npc => npc.id === row.id + ':v1');
  assert.ok(npc, row.id + ' is registered');
  const media = await ensureReactionMedia(process.env.LOBBY_OUT || path.resolve('.local/lobby-sins-chest'), {[npc.video]: row.region});
  await withFolderLobby(async page => {
    await page.waitForFunction(id => document.querySelector('video.lobby-film:not(.lobby-film-reaction)')?.dataset.film === id, npc.id);
    await park(page, 2);
    const pixels = await shot(page), g = pixels.green;
    assert.ok(g, row.id + ': approved chest region is visible');
    const cx = (g.left + g.right) / 2, cy = (g.top + g.bottom) / 2;
    for (const [label, x, y] of [['left', g.left - 10, cy], ['right', g.right + 10, cy], ['top', cx, g.top - 10], ['bottom', cx, g.bottom + 10]]) {
      await park(page, 2); await page.mouse.click(x, y);
      assert.equal((await stageState(page)).reaction, null, row.id + ': outside ' + label + ' does not react');
    }
    for (const [label, x, y] of [['centre', cx, cy], ['left', g.left + 4, cy], ['right', g.right - 4, cy], ['top', cx, g.top + 4], ['bottom', cx, g.bottom - 4]]) {
      await park(page, 2);
      await page.evaluate(() => {
        const clip = document.querySelector('video.lobby-film-reaction');
        delete clip?.dataset.seekedStartAt;
        // Capture the completed seek before the product's seeked listener starts playback.
        clip?.addEventListener('seeked', () => { clip.dataset.seekedStartAt = String(clip.currentTime); }, {once: true, capture: true});
      });
      await page.mouse.click(x, y);
      assert.equal((await stageState(page)).reaction, 'playing', row.id + ': inside ' + label + ' reacts');
      await page.waitForFunction(() => document.querySelector('video.lobby-film-reaction')?.classList.contains('is-on'));
      assert.equal(await page.locator('video.lobby-film-reaction').getAttribute('data-seeked-start-at'), String(row.startAt), row.id + ': mounted reaction seeked origin equals approved startAt');
      assert.equal(await page.locator('video.lobby-film-reaction').getAttribute('src'), '/api/auction/assets/npcs/' + row.id + '/v2/wobble-bust-shy.mp4');
      await endClip(page);
    }
  }, {viewport: {width: vp.width, height: vp.height}, saved: {mode: 'npc', sin: npc.id}, configure: async context => {
    await context.route('**/api/auction/assets/npcs/**', route => {
      const rel = new URL(route.request().url()).pathname.slice('/api/auction/assets/'.length);
      if (rel === manifestPath && mutate) {
        const value = JSON.parse(readAsset(rel)); mutate(value.npcs.find(npc => npc.id === row.id + ':v1'));
        return route.fulfill({contentType: 'application/json', body: JSON.stringify(value)});
      }
      if (rel.endsWith('.mp4')) { readAsset(rel); return range(route, rel.endsWith('wobble-bust-shy.mp4') ? media.clip : media.films[npc.video]); }
      return route.fallback();
    });
  }});
}
for (const vp of VIEWPORTS) for (const row of expected.npcs) test(`${row.id}: inside reacts, four outside sides do not (${vp.name})`, {timeout: 120000}, () => flow(row, vp));
test('envy publishes v4 idle, retains the old shock, and all seven films/posters/clips use immutable v2 paths', () => {
  assert.equal(sha(readAsset('npcs/envy/v2/idle.png')), expected.envyIdleV4Sha256);
  assert.equal(sha(readAsset('npcs/envy/shock.png')), expected.envyShockRetainedSha256);
  for (const row of expected.npcs) {
    const npc = manifest.npcs.find(npc => npc.id === row.id + ':v1');
    assert.equal(npc.video, `npcs/${row.id}/v2/anim.mp4`); assert.equal(npc.poster, `npcs/${row.id}/v2/poster.jpg`);
    assert.deepEqual(npc.reactions, [{clip: `npcs/${row.id}/v2/wobble-bust-shy.mp4`, region: row.region, startAt: row.startAt}]);
  }
});
for (const [name, mutate] of [
  ['missing reactions', npc => { delete npc.reactions; }],
  ['shifted region', npc => { npc.reactions[0].region = [0.1, 0.1, 0.2, 0.2]; }],
]) test(`negative control: ${name} fails the same click behavior`, {timeout: 120000, concurrency: 2}, async t => {
  await Promise.all(VIEWPORTS.flatMap(vp => expected.npcs.map(row => t.test(`${row.id} (${vp.name})`, {timeout: 120000}, async () => {
    await assert.rejects(flow(row, vp, mutate), error => {
      const killed = error.name === 'AssertionError' && /inside centre reacts/.test(error.message);
      if (killed) console.log(`killed ${name} / ${row.id} / ${vp.name}: ${error.message.split('\n')[0]}`);
      return killed;
    });
  }))));
});
