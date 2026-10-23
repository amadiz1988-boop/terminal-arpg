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

test('G8L-228: error page is scoped to the service panel, not a fixed full viewport', () => {
  const overlay = rule(entryCss, '.service-entry-transition');
  assert.match(overlay, /position: absolute;/);
  assert.doesNotMatch(overlay, /position: fixed/);
  assert.match(entryCss, /\[data-service-state\] \{ position: relative; \}/);
  assert.ok(read('index.html').includes(`href="${dashboardAssetUrl('service-entry.css')}"`));
});

test('G8L-228: ERROR/CLOSED content is top-aligned so retry is on the first screen', () => {
  const placed = rule(entryCss, '[data-service-state="ERROR"] > .service-entry-transition, [data-service-state="CLOSED"] > .service-entry-transition');
  assert.match(placed, /align-content: start;/);
  // Non-error transition states keep centred content.
  assert.match(rule(entryCss, '.service-entry-transition'), /place-content: center;/);
});

test('G8L-228: teleport cinematics and world-tree overlay stay full-window', () => {
  assert.match(rule(entryCss, '.service-entry-cinematic'), /position: fixed; z-index: 1250; inset: 0;/);
  assert.match(rule(read('styles.css'), '.world-map-travel-cinematic'), /position: fixed;/);
  assert.match(rule(read('world-tree-portal.css'), '.world-tree-travel-overlay'), /position: fixed; inset: 0; z-index: 1250;/);
  assert.doesNotMatch(entryCss, /service-entry-cinematic[^{]*\{[^}]*align-content/);
});
