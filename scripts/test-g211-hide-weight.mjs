// G8L-211: the weight system is retired (Native #309: every job MaxWeight 100M, the ratio stays near 0%).
// The player screens must carry no weight bar, no "current / max weight" readout, no item-weight line and no weight setting.
// The bag slot count (x/100) stays. Server fields (derived.weight / maxWeight) may still arrive; nothing reads them for display.
// Only two Native-owned capacity sentences keep the word until Native rewords them (pinned by test-w1-d7-reason-text).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { playerPageSource } from './lib/player-page-source.mjs';

const dash = (name) => readFileSync(new URL(`../ops/ro-stack/dashboard/${name}`, import.meta.url), 'utf8');
const WORDS = /負重|重量|Weight|overweight/i;
const ZH = /負重|重量/;
const NATIVE_PINNED = new Set(['INVENTORY_FULL_NO_STORAGE', 'INVENTORY_FULL_NOTHING_STORABLE']);

test('index.html: no weight element or wording on the status line or the character select', () => {
  const html = dash('index.html');
  assert.doesNotMatch(html, /id="weight"|selectCharacterWeight/);
  const visible = html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]*>/g, ' ');
  assert.doesNotMatch(visible, WORDS, 'visible text');
  assert.match(html, /id="zeny"/, 'Zeny stays on the status line');
});

test('app.js / ro-ui-kit.js: nothing writes a weight readout, an item weight line or weight wording to the page', () => {
  const app = playerPageSource();
  assert.doesNotMatch(app, /#weight|selectCharacterWeight/);
  assert.doesNotMatch(app, /[`'"][^`'"\n]*(負重|重量)/);
  assert.doesNotMatch(dash('ro-ui-kit.js'), /負重|重量/);
});

test('hunt-settings.js: the supply page has no weight setting and no weight wording', () => {
  assert.doesNotMatch(dash('hunt-settings.js'), /負重|重量|⚖/);
  assert.doesNotMatch(dash('hunt-settings.js'), /weightsEnabled = \(\) => (editable|false\b.*editable)/);
});

test('reason-text.json: no player sentence says weight, except the two Native-pinned capacity sentences', () => {
  const walk = (node, path, out) => {
    for (const [key, value] of Object.entries(node)) {
      if (value && typeof value === 'object') walk(value, path.concat(key), out);
      else if (typeof value === 'string' && ZH.test(value) && !NATIVE_PINNED.has(key)) out.push(`${path.concat(key).join('.')}: ${value}`);
    }
    return out;
  };
  assert.deepEqual(walk(JSON.parse(dash('reason-text.json')), [], []), []);
});

test('app.js phase labels: a blocked-capacity phase reads as bag space, never weight', () => {
  const source = playerPageSource();
  const start = source.indexOf('const supplyPhaseLabels = Object.freeze({');
  const labels = runInNewContext(`(${source.slice(start + 'const supplyPhaseLabels = '.length, source.indexOf('});', start) + 2)})`);
  assert.ok(labels.INVENTORY_CAPACITY_BLOCKED);
  for (const text of Object.values(labels)) assert.doesNotMatch(text, WORDS);
});
