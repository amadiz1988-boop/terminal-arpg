// G8L-171: World Tree service pages (轉蛋, 拍賣場) close back to the World Tree page, not character select.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readDashboardTestFile as readFileSync } from './lib/dashboard-asset-version-test.mjs';
import { dashboardAssetUrl, dashboardModuleScriptUrl } from './lib/dashboard-asset-version-test.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';
const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
test('gacha and auction close to the seven cards inside the page: no address change, no reload', () => {
  for (const p of ['gacha-shell.mjs', 'auction-shell.mjs']) assert.match(read('ops/ro-stack/dashboard/' + p), /onClose: toWorldTree\b/);
  assert.match(read('ops/ro-stack/dashboard/service-back.mjs'), /export const toWorldTree = \(\) => document\.querySelector\('\[data-tab="quests"\]'\)\?\.click\(\);/);
  for (const p of ['gacha-shell.mjs', 'auction-shell.mjs', 'service-back.mjs', 'service-shell.mjs', 'service-entry.mjs', 'poc/gacha-v1/app.js', 'poc/auction-v1/app.js', 'poc/auction-v1/live-bootstrap.mjs'])
    assert.doesNotMatch(read('ops/ro-stack/dashboard/' + p), /location\.(assign|replace|reload|href\s*=)/, p);
});
test('dashboard consumes ?return=world-tree and opens the 世界樹 (quests) tab after entering the game', () => {
  const app = playerPageSource();
  assert.match(app, /params\.get\('return'\) !== 'world-tree'/);
  assert.match(app, /await enterGame\(\)/);
  assert.match(app, /\[data-tab="quests"\]/);
  assert.match(read('ops/ro-stack/dashboard/index.html'), /data-tab="quests">世界樹</);
});
test('the old addresses forward by a versioned script; the preview page runs the same panel program', () => {
  for (const p of ['poc/gacha-v1/live.html', 'poc/auction-v1/live.html'])
    assert.ok(read('ops/ro-stack/dashboard/' + p).includes(`src="${dashboardAssetUrl('poc/live-redirect.js')}"`), p);
  const html = read('ops/ro-stack/dashboard/poc/gacha-v1/index.html');
  assert.equal(dashboardModuleScriptUrl(html, 'poc/gacha-v1/preview.mjs', '/poc/gacha-v1/index.html'), dashboardAssetUrl('poc/gacha-v1/preview.mjs'));
  assert.match(read('ops/ro-stack/dashboard/poc/gacha-v1/preview.mjs'), /import \{ mountGacha \} from '\.\/app\.js';/);
  assert.match(read('ops/ro-stack/dashboard/poc/gacha-v1/app.js'), /from '\.\/gacha-client\.mjs\?v=g211-gacha-push'/);
});
test('gacha reveal reuses card synthesis sound and light-orb effects', () => {
  const app = read('ops/ro-stack/dashboard/poc/gacha-v1/app.js');
  assert.match(app, /import \{ BBCardEffects, primeCardSynthesisSound \} from '\.\.\/\.\.\/card-synthesis-effects\.mjs/);
  assert.match(app, /new BBCardEffects\(this\.stage/); assert.match(app, /this\.effects\.land\(i, target\)/);
  assert.match(app, /function pull\(key, n\) \{\s+primeCardSynthesisSound\(\)/);
});