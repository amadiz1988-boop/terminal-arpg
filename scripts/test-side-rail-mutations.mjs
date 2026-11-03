// G8L-211 P1-D mutation check: each in-memory change to a served product file must turn the behaviour checks red.
// Nothing is written to the product directory (LESSONS C8); the browser is served the mutated text via request interception.
import assert from 'node:assert/strict';
import test from 'node:test';
import {runSideRailChecks} from './lib/side-rail-check.mjs';

const SOON = 'aria-disabled="true" data-icon="auction">';
const KEYS = '.side-rail-item { flex: none; }';
const MUTANTS = [
  ['rail is shown on every page, not only in the lobby', '/', '<section id="lobby" class="panel active" aria-label="大廳">', '<section id="lobby" class="panel active" aria-label="大廳"></section><section>'],
  ['地圖情報 is back in the rail (P1-H moved it to the 掛機 toolbar)', '/', '</nav><p class="side-rail-hint', '<button type="button" class="ui-key ui-swap side-rail-item" data-tab="mapInfo"><span class="nav-ico"></span><span class="nav-lbl side-rail-lbl">地圖情報</span></button></nav><p class="side-rail-hint'],
  ['排行榜 no longer switches page (no data-tab)', '/', 'data-tab="rankings" data-icon="rankings"', 'data-go="rankings" data-icon="rankings"'],
  ['拍賣場 opens the World Tree page instead of being announced only', '/', SOON, 'data-tab="quests" data-icon="auction">'],
  ['the order on screen is 排行榜, 拍賣場, 組隊 again', '/', '<nav class="side-rail" aria-label="大廳捷徑">', '<nav class="side-rail" aria-label="大廳捷徑" style="flex-direction: column-reverse">'],
  ['the rail covers the nav strip again (no --nav-strip-h)', '/side-rail.css', 'var(--top-bar-group-h, 58px) + var(--nav-strip-h, 0px) + var(--top-edge) + 8px', 'var(--top-bar-group-h, 58px) + var(--top-edge) + 8px'],
  ['tapping an announced entry shows no notice', '/side-rail.mjs', "hint.classList.add('show');", ''],
  ['the announced entries are dimmed and grey again (r3c: all equally bright)', '/side-rail.css', KEYS, KEYS + '\n.side-rail-item[aria-disabled="true"] { opacity: 0.5; filter: grayscale(1); }'],
  ['a glass panel is back behind the rail', '/side-rail.css', KEYS, KEYS + '\n.side-rail { background: rgb(255 255 255 / 30%); backdrop-filter: blur(12px); }'],
  ['the keys get a plate of their own', '/side-rail.css', KEYS, KEYS + '\n#game .side-rail .side-rail-item { background: rgb(255 255 255 / 30%) !important; }'],
  ['the keys have a colour of their own instead of the bottom keys\'', '/side-rail.css', KEYS, KEYS + '\n#game .side-rail .side-rail-item { color: #1c2a3a !important; }'],
  ['a finger on a key keeps the resting glass fill', '/mobile-nav.css', "[aria-expanded='true'], :active) .nav-ico .ui-ico .ico-f { fill: #fff; }", "[aria-expanded='true']) .nav-ico .ui-ico .ico-f { fill: #fff; }"],
  ['the lobby keys show no solid silhouette at rest', '/mobile-nav.css', '.nav-ico .ui-ico .ico-f { display: inline; fill: url(#uiGlassSolidA); }', '.nav-ico .ui-ico .ico-f { display: none; fill: url(#uiGlassSolidA); }'],
  ['the outline drawing is shown at rest again', '/mobile-nav.css', '#game .ui-key .nav-ico .ui-ico .ico-r { display: none; }', '#game .ui-key .nav-ico .ui-ico .ico-r { display: inline; }'],
  ['rail floats 20px off the right edge', '/side-rail.css', 'right: max(4px, var(--edge-x-right), env(safe-area-inset-right));', 'right: 20px;'],
  ['rail ignores the right safe-area inset', '/side-rail.css', 'right: max(4px, var(--edge-x-right), env(safe-area-inset-right));', 'right: 4px;'],
  ['rail does not scroll on a short screen', '/side-rail.css', 'overflow-y: auto;', 'overflow-y: visible;'],
  ['rail may run over the bottom bar', '/side-rail.css', 'max-height: calc(100dvh - var(--top-bar-group-h, 58px) - var(--nav-strip-h, 0px) - var(--bottom-bar-h) - var(--top-edge) - env(safe-area-inset-bottom) - 16px);', 'max-height: none;'],
  ['rail scroll budget keeps the old top inset (F2-d)', '/side-rail.css', 'max-height: calc(100dvh - var(--top-bar-group-h, 58px) - var(--nav-strip-h, 0px) - var(--bottom-bar-h) - var(--top-edge) - env(safe-area-inset-bottom) - 16px);', 'max-height: calc(100dvh - var(--top-bar-group-h, 58px) - var(--nav-strip-h, 0px) - var(--bottom-bar-h) - env(safe-area-inset-top) - env(safe-area-inset-bottom) - 16px);'],
  ['bar no longer follows a page entered from the rail', '/mobile-nav.js', "const page = document.querySelector('[data-tab].active')?.dataset.tab;", 'const page = undefined;'],
  ['lobby stage mount wipes the rail', '/lobby-stage.mjs', 'panel.prepend(stage, ui.bar);', 'panel.replaceChildren(stage, ui.bar);'],
];

for (const [name, pathname, from, to] of MUTANTS) {
  await test(`mutant killed: ${name}`, {timeout: 300000}, async () => {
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
