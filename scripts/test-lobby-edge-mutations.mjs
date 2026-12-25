// G8L-211 P1-G mutation check: each in-memory change to a served product file must turn the edge checks red.
// Nothing is written to the product directory (LESSONS C8); the browser is served the mutated text via request interception.
import assert from 'node:assert/strict';
import test from 'node:test';
import {runEdgeChecks} from './lib/lobby-edge-check.mjs';

const PHONE = ['iphone-393x852'], DESKTOP = ['desktop-1440x900'];
// [name, served file, anchor, replacement, viewports the mutant is judged in]
const MUTANTS = [
  ['page edge goes back to 4px', '/mobile-nav.css', 'padding-left: var(--edge-x);', 'padding-left: max(4px, env(safe-area-inset-left));', PHONE],
  ['right page edge goes back to 4px', '/mobile-nav.css', 'padding-right: var(--edge-x-right);', 'padding-right: max(4px, env(safe-area-inset-right));', PHONE],
  ['active panel card gap goes back to 8px', '/styles.css', '.panel.active {\n  display: grid;\n  gap: var(--card-gap);', '.panel.active {\n  display: grid;\n  gap: 8px;', PHONE],
  ['the three glass pages lose their 28px radius', '/pages-glass.css', '  border-radius: var(--lg-r-panel);\n  background: var(--lg-smoke) !important;', '  border-radius: 10px;\n  background: var(--lg-smoke) !important;', PHONE],
  ['the hunt windows lose their 18px glass radius', '/liquid-glass.css', 'border-radius: 18px !important;', '', PHONE],
  ['bottom reserve goes back to the old 96px', '/mobile-nav.css', 'padding-bottom: calc(var(--bottom-reserve) + var(--chat-dock-lane, 0px)) !important;', 'padding-bottom: calc(96px + env(safe-area-inset-bottom)) !important;', PHONE],
  ['the world tree leaves the row of the wallet strip twice', '/world-tree-portal.css', '@media (min-width: 721px) { .world-tree-window', '@media (min-width: 1px) { .world-tree-window', PHONE],
  ['bottom reserve forgets the bottom edge gap', '/game-glass.css', '--bottom-reserve: calc(var(--bottom-bar-h) + var(--bottom-edge) + var(--card-gap));', '--bottom-reserve: calc(var(--bottom-bar-h) + var(--card-gap));', PHONE],
  ['bottom reserve goes back to the Home-indicator inset (R5 b)', '/game-glass.css', '--bottom-reserve: calc(var(--bottom-bar-h) + var(--bottom-edge) + var(--card-gap));', '--bottom-reserve: calc(var(--bottom-bar-h) + env(safe-area-inset-bottom) + var(--card-gap));', PHONE],
  ['pet floor goes back to the old 94px', '/styles.css', '--pet-size-effective: min(var(--pet-size, 72px), 160px, calc(100vw - 32px));\n    bottom: var(--bottom-reserve);', '--pet-size-effective: min(var(--pet-size, 72px), 160px, calc(100vw - 32px));\n    bottom: calc(94px + env(safe-area-inset-bottom));', PHONE],
  ['pet bubble goes back to the old 94px', '/styles.css', '    right: 6px;\n    bottom: var(--bottom-reserve);', '    right: 6px;\n    bottom: calc(94px + env(safe-area-inset-bottom));', PHONE],
  ['status bar colour is the old green again', '/styles.css', '  background: #1e1238;\n}', '  background: #2d4926;\n}', PHONE],
  ['desktop card gap shrinks too', '/game-glass.css', '  --card-gap: 8px;\n  --card-radius: 10px;', '  --card-gap: 4px;\n  --card-radius: 10px;', DESKTOP],
  ['the three glass pages lose their 28px radius on a desktop too', '/pages-glass.css', '  border-radius: var(--lg-r-panel);\n  background: var(--lg-smoke) !important;', '  border-radius: 9px;\n  background: var(--lg-smoke) !important;', DESKTOP],
];

for (const [name, pathname, from, to, only] of MUTANTS) {
  test(`mutant killed: ${name}`, {timeout: 240000}, async () => {
    let applied = 0;
    const transform = (p, text) => {
      if (p !== pathname) return text;
      assert.ok(text.includes(from), `mutation anchor not found in ${p}: ${from}`);
      applied++;
      return text.replace(from, () => to);
    };
    await assert.rejects(runEdgeChecks({transform, only}), err => err instanceof assert.AssertionError && !/mutation anchor/.test(err.message), 'the edge checks must fail on this mutant');
    assert.ok(applied > 0, 'the mutant was served to the browser');
  });
}
