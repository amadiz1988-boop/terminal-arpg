// G8L-171: World Tree service pages (轉蛋, 拍賣場) close back to the World Tree page, not character select.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readDashboardTestFile as readFileSync } from './lib/dashboard-asset-version-test.mjs';
import { dashboardAssetUrl, dashboardModuleScriptUrl } from './lib/dashboard-asset-version-test.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';
const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
test('gacha and auction close to /?return=world-tree', () => {
  assert.match(read('ops/ro-stack/dashboard/poc/gacha-v1/app.js'), /location\.assign\('\/\?return=world-tree'\)/);
  assert.match(read('ops/ro-stack/dashboard/poc/auction-v1/live-bootstrap.mjs'), /location\.assign\('\/\?return=world-tree'\)/);
  for (const p of ['poc/gacha-v1/app.js', 'poc/auction-v1/live-bootstrap.mjs'])
    assert.doesNotMatch(read('ops/ro-stack/dashboard/' + p), /location\.assign\('\/(\?tab=quests)?'\)/);
});
test('dashboard consumes ?return=world-tree and opens the 世界樹 (quests) tab after entering the game', () => {
  const app = playerPageSource();
  assert.match(app, /params\.get\('return'\) !== 'world-tree'/);
  assert.match(app, /await enterGame\(\)/);
  assert.match(app, /\[data-tab="quests"\]/);
  assert.match(read('ops/ro-stack/dashboard/index.html'), /data-tab="quests">世界樹</);
});
test('gacha pages load versioned app.js, styles and gacha-client.mjs', () => {
  for (const p of ['index.html', 'live.html']) {
    const html = read('ops/ro-stack/dashboard/poc/gacha-v1/' + p);
    assert.equal(dashboardModuleScriptUrl(html, 'poc/gacha-v1/app.js', `/poc/gacha-v1/${p}`), dashboardAssetUrl('poc/gacha-v1/app.js')); assert.ok(html.includes(`href="${dashboardAssetUrl('poc/gacha-v1/styles.css').replace('/poc/gacha-v1/', '')}"`));
  }
  assert.match(read('ops/ro-stack/dashboard/poc/gacha-v1/app.js'), /from '\.\/gacha-client\.mjs\?v=g211-gacha-push'/);
});
test('gacha reveal reuses card synthesis sound and light-orb effects', () => {
  const app = read('ops/ro-stack/dashboard/poc/gacha-v1/app.js');
  assert.match(app, /import \{ BBCardEffects, primeCardSynthesisSound \} from '\.\.\/\.\.\/card-synthesis-effects\.mjs/);
  assert.match(app, /new BBCardEffects\(this\.stage/); assert.match(app, /this\.effects\.land\(i, target\)/);
  assert.match(app, /function pull\(key, n\) \{\s+primeCardSynthesisSound\(\)/);
});