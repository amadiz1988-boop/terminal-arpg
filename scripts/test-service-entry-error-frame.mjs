// G8L-228: the service-entry error page (G8L-227 retry/back surface) stays inside the game frame,
// its retry button sits on the first screen, and full-window cinematics/overlays are untouched.
import test from 'node:test';
import assert from 'node:assert/strict';
import {dashboardAssetUrl, readDashboardTestFile as readFileSync} from './lib/dashboard-asset-version-test.mjs';
const read = file => readFileSync(new URL(`../ops/ro-stack/dashboard/${file}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const rule = (css, selector) => {
  const at = css.indexOf(`${selector} {`); assert.notEqual(at, -1, `missing rule ${selector}`);
  return css.slice(at, css.indexOf('}', at));
};
const entryCss = read('service-entry.css');

// 使用者 12/29：等待、結果確認中、錯誤都站在服務頁共用的外框裡（service-shell.mjs 的同一塊板子），不再是一大片遮罩。
test('G8L-228: the waiting and error page is the services\' own board, inside the game frame and on the first screen', () => {
  const entry = read('service-entry.mjs'), shell = read('liquid-glass.css');
  assert.match(entry, /transition=el\('div','svc service-entry-transition'\), board=el\('section','svc-board lg-panel'\)/);
  assert.match(rule(shell, '#game .svc'), /position: fixed;[^}]*justify-content: flex-end;/); // the board stands above the menu, never below the fold
  assert.match(shell, /#game \.svc\[hidden\]/);
  for (const css of [entryCss, read('game-glass.css')]) assert.doesNotMatch(css, /service-entry-transition[^{]*\{[^}]*(?:background|inset|backdrop-filter)/, 'no cover of its own');
  assert.match(entryCss, /\[data-service-state\] \{ position: relative; \}/);
  assert.ok(read('index.html').includes(`href="${dashboardAssetUrl('service-entry.css')}"`));
});

test('G8L-228: teleport cinematics and world-tree overlay stay full-window', () => {
  assert.match(rule(entryCss, '.service-entry-cinematic'), /position: fixed; z-index: 1250; inset: 0;/);
  assert.match(rule(read('styles.css'), '.world-map-travel-cinematic'), /position: fixed;/);
  assert.match(rule(read('world-tree-portal.css'), '.world-tree-travel-overlay'), /position: fixed; inset: 0; z-index: 1250;/);
  assert.doesNotMatch(entryCss, /service-entry-cinematic[^{]*\{[^}]*align-content/);
});
