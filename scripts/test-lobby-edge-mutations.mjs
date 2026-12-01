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
  ['window card radius goes back to 10px', '/game-glass.css', 'border: 1px solid var(--glass-line) !important;\n  border-radius: var(--card-radius);\n  overflow: hidden;\n  background: var(--glass-fill) !important;\n  background-image: none !important;\n  -webkit-backdrop-filter: blur(16px) saturate(140%);\n  backdrop-filter: blur(16px) saturate(140%);\n  box-shadow: 0 10px 28px rgb(10 20 40 / 24%), inset 0 1px 0 rgb(255 255 255 / 55%);\n  color: var(--glass-ink);\n}\n\n#game .window:not(.ro-ui-primitive) > .titlebar', 'border: 1px solid var(--glass-line) !important;\n  border-radius: 10px;\n  overflow: hidden;\n  background: var(--glass-fill) !important;\n  background-image: none !important;\n  -webkit-backdrop-filter: blur(16px) saturate(140%);\n  backdrop-filter: blur(16px) saturate(140%);\n  box-shadow: 0 10px 28px rgb(10 20 40 / 24%), inset 0 1px 0 rgb(255 255 255 / 55%);\n  color: var(--glass-ink);\n}\n\n#game .window:not(.ro-ui-primitive) > .titlebar', PHONE],
  ['hunt toolbar keeps its 12px radius on a phone', '/game-glass.css', '#game .hunt-toolbar { border-radius: var(--card-radius) !important; }', '', PHONE],
  ['equipment window keeps a 10px radius on a phone', '/game-glass.css', '#game .ro-equipment-window {\n  border: 1px solid var(--glass-line) !important;\n  border-radius: var(--card-radius);', '#game .ro-equipment-window {\n  border: 1px solid var(--glass-line) !important;\n  border-radius: 10px;', PHONE],
  ['bottom reserve goes back to the old 96px', '/mobile-nav.css', 'padding-bottom: var(--bottom-reserve) !important;', 'padding-bottom: calc(96px + env(safe-area-inset-bottom)) !important;', PHONE],
  ['bottom reserve forgets the bottom edge gap', '/game-glass.css', '--bottom-reserve: calc(var(--bottom-bar-h) + var(--bottom-edge) + var(--card-gap));', '--bottom-reserve: calc(var(--bottom-bar-h) + var(--card-gap));', PHONE],
  ['bottom reserve goes back to the Home-indicator inset (R5 b)', '/game-glass.css', '--bottom-reserve: calc(var(--bottom-bar-h) + var(--bottom-edge) + var(--card-gap));', '--bottom-reserve: calc(var(--bottom-bar-h) + env(safe-area-inset-bottom) + var(--card-gap));', PHONE],
  ['pet floor goes back to the old 94px', '/styles.css', '--pet-size-effective: min(var(--pet-size, 72px), 160px, calc(100vw - 32px));\n    bottom: var(--bottom-reserve);', '--pet-size-effective: min(var(--pet-size, 72px), 160px, calc(100vw - 32px));\n    bottom: calc(94px + env(safe-area-inset-bottom));', PHONE],
  ['pet bubble goes back to the old 94px', '/styles.css', '    right: 6px;\n    bottom: var(--bottom-reserve);', '    right: 6px;\n    bottom: calc(94px + env(safe-area-inset-bottom));', PHONE],
  ['status bar colour is the old green again', '/styles.css', '  background: #1e1238;\n}', '  background: #2d4926;\n}', PHONE],
  ['desktop card gap shrinks too', '/game-glass.css', '  --card-gap: 8px;\n  --card-radius: 10px;', '  --card-gap: 4px;\n  --card-radius: 10px;', DESKTOP],
  ['desktop card radius shrinks too', '/game-glass.css', '  --card-gap: 8px;\n  --card-radius: 10px;', '  --card-gap: 8px;\n  --card-radius: 8px;', DESKTOP],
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
