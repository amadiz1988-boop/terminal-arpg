// G8L-211 P1-C mutation check: each in-memory change to a served product file must turn the behaviour checks red.
// Nothing is written to the product directory (LESSONS C8); the browser is served the mutated text via request interception.
import assert from 'node:assert/strict';
import test from 'node:test';
import {runLobbyBarChecks} from './lib/lobby-bar-check.mjs';

const MUTANTS = [
  ['bar keeps the old four-key list (大廳 not a bar key)', '/mobile-nav.js', "const primary = ['hunt', 'quests', 'lobby', 'equipment', 'inventory'];", "const primary = ['hunt', 'quests', 'inventory', 'equipment'];"],
  ['更多 button comes back beside the bar', '/mobile-nav.js', "tabs.id = 'gameNavigation';", "tabs.id = 'gameNavigation'; game.insertAdjacentHTML('beforeend', '<button class=\"nav-more-button\" type=\"button\">更多</button>');"],
  ['phone bar floats above the bottom edge again', '/mobile-nav.css', '  bottom: 0 !important;\n  z-index: 20 !important;', '  bottom: 14px !important;\n  z-index: 20 !important;'],
  ['phone bar ignores the bottom edge gap', '/mobile-nav.css', 'calc(var(--bottom-edge) - 2px) max(6.25vw, env(safe-area-inset-left))', '0 max(6.25vw, env(safe-area-inset-left))'],
  ['phone bar goes back to the Home-indicator inset (R5 a)', '/mobile-nav.css', 'calc(var(--bottom-edge) - 2px) max(6.25vw, env(safe-area-inset-left))', 'env(safe-area-inset-bottom) max(6.25vw, env(safe-area-inset-left))'],
  ['login lands on hunt again', '/', '<section id="lobby" class="panel active"', '<section id="lobby" class="panel"'],
  ['lobby panel stays visible on every page', '/lobby-stage.css', '#lobby.panel.active { display: block; }', '#lobby.panel { display: block; }'],
  ['lobby stage is never mounted', '/lobby-stage.mjs', 'if (panel) mountLobbyStage(panel);', ''],
];

for (const [name, pathname, from, to] of MUTANTS) {
  test(`mutant killed: ${name}`, {timeout: 240000}, async () => {
    let applied = 0;
    const transform = (p, text) => {
      if (p !== pathname && !(pathname === '/' && p.endsWith('index.html'))) return text;
      assert.ok(text.includes(from), `mutation anchor not found in ${p}: ${from}`);
      applied++;
      return text.replace(from, to);
    };
    await assert.rejects(runLobbyBarChecks({transform}), /AssertionError/, 'the behaviour checks must fail on this mutant');
    assert.ok(applied > 0, 'the mutant was served to the browser');
  });
}
