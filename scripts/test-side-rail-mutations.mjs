// G8L-211 P1-D mutation check: each in-memory change to a served product file must turn the behaviour checks red.
// Nothing is written to the product directory (LESSONS C8); the browser is served the mutated text via request interception.
import assert from 'node:assert/strict';
import test from 'node:test';
import {runSideRailChecks} from './lib/side-rail-check.mjs';

const SOON = '<button type="button" class="side-rail-item" aria-disabled="true">';
const MUTANTS = [
  ['rail is shown on every page, not only in the lobby', '/', '<section id="lobby" class="panel active" aria-label="大廳">', '<section id="lobby" class="panel active" aria-label="大廳"></section><section>'],
  ['地圖情報 is back in the rail (P1-H moved it to the 掛機 toolbar)', '/', '<button type="button" class="side-rail-item" data-tab="rankings">', '<button type="button" class="side-rail-item" data-tab="mapInfo"><span class="side-rail-lbl">地圖情報</span></button><button type="button" class="side-rail-item" data-tab="rankings">'],
  ['排行榜 no longer switches page (no data-tab)', '/', 'class="side-rail-item" data-tab="rankings"', 'class="side-rail-item" data-go="rankings"'],
  ['拍賣場 opens the World Tree page instead of being greyed', '/', SOON, '<button type="button" class="side-rail-item" data-tab="quests">'],
  ['tapping a greyed entry shows no notice', '/side-rail.mjs', "hint.classList.add('show');", ''],
  ['greyed entries look like normal ones', '/side-rail.css', '.side-rail-item[aria-disabled="true"] { opacity: 0.5; filter: grayscale(1); }', '.side-rail-item[aria-disabled="true"] { opacity: 1; }'],
  ['rail floats 20px off the right edge', '/side-rail.css', 'right: max(4px, var(--edge-x-right), env(safe-area-inset-right));', 'right: 20px;'],
  ['rail ignores the right safe-area inset', '/side-rail.css', 'right: max(4px, var(--edge-x-right), env(safe-area-inset-right));', 'right: 4px;'],
  ['rail does not scroll on a short screen', '/side-rail.css', 'overflow-y: auto;', 'overflow-y: visible;'],
  ['rail may run over the bottom bar', '/side-rail.css', 'max-height: calc(100dvh - var(--top-bar-h) - var(--bottom-bar-h) - env(safe-area-inset-top) - env(safe-area-inset-bottom) - 16px);', 'max-height: none;'],
  ['更多 / bar no longer follow a page entered from the rail', '/mobile-nav.js', "const page = document.querySelector('[data-tab].active')?.dataset.tab;", 'const page = undefined;'],
  ['lobby stage mount wipes the rail', '/lobby-stage.mjs', 'panel.prepend(stage, ui.bar);', 'panel.replaceChildren(stage, ui.bar);'],
];

for (const [name, pathname, from, to] of MUTANTS) {
  test(`mutant killed: ${name}`, {timeout: 300000}, async () => {
    let applied = 0;
    const transform = (p, text) => {
      if (p !== pathname && !(pathname === '/' && p.endsWith('index.html'))) return text;
      assert.ok(text.includes(from), `mutation anchor not found in ${p}: ${from}`);
      applied++;
      return text.replace(from, to);
    };
    await assert.rejects(runSideRailChecks({transform}), error => {
      console.log(`  killed by: ${String(error.message).split('\n')[0]}`);
      return !/mutation anchor not found/.test(error.message);
    }, 'the behaviour checks must fail on this mutant');
    assert.ok(applied > 0, 'the mutant was served to the browser');
  });
}
