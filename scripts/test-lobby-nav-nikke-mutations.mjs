// G8L-211 P1-I mutation check: each in-memory change to a served product file must turn the behaviour checks red.
// Nothing is written to the product directory (LESSONS C8); the browser is served the mutated text via request interception.
import assert from 'node:assert/strict';
import test from 'node:test';
import {runNavNikkeChecks} from './lib/lobby-nav-nikke-check.mjs';

// Every mutant is judged on the iPhone viewport (it has the Home inset).
const MUTANTS = [
  ['the bar panel shadow comes back', '/mobile-nav.css', '  box-shadow: none !important;\n  -webkit-backdrop-filter: none;', '  box-shadow: 0 12px 34px rgb(10 20 40 / 28%) !important;\n  -webkit-backdrop-filter: none;'],
  ['the bar gets a solid background again', '/mobile-nav.css', '  background: transparent !important;\n  box-shadow: none !important;\n  -webkit-backdrop-filter: none;\n  backdrop-filter: none;\n  pointer-events: none;', '  background: #23324a !important;\n  box-shadow: none !important;\n  -webkit-backdrop-filter: none;\n  backdrop-filter: none;\n  pointer-events: none;'],
  ['the dark haze gradient comes back behind the keys', '/mobile-nav.css', '  pointer-events: none;\n  background: none;', '  pointer-events: none;\n  background: linear-gradient(to top, rgb(6 4 16 / 80%) 0%, rgb(6 4 16 / 0%) 100%);'],
  ['the gradient layer takes taps', '/mobile-nav.css', '  pointer-events: none;\n  background: none;', '  pointer-events: auto;\n  background: none;'],
  ['the key container takes taps beside the keys', '/mobile-nav.css', '  pointer-events: none;\n  font-family', '  pointer-events: auto;\n  font-family'],
  ['the selected line vanishes', '/mobile-nav.css', '  width: 54px;\n  height: 1px;', '  width: 54px;\n  height: 0;'],
  ['the selected key is blue again', '/mobile-nav.css', "#game .ui-key[aria-pressed='true'] { color: #fff !important; }", "#game .ui-key[aria-pressed='true'] { color: #0a66d8 !important; }"],
  ['unselected keys are white too', '/mobile-nav.css', 'color: #aeb3bd !important;', 'color: #fff !important;'],
  ['keys drop under the Home indicator', '/mobile-nav.css', 'padding: 0 max(6.25vw, env(safe-area-inset-right)) env(safe-area-inset-bottom) max(6.25vw', 'padding: 0 max(6.25vw, env(safe-area-inset-right)) 0 max(6.25vw'],
  ['old tall keys with spare space above and below', '/mobile-nav.css', '  height: 64px;\n  min-height: 64px;', '  height: 76px;\n  min-height: 76px;'],
  ['keys squeezed against the screen sides', '/mobile-nav.css', 'padding: 0 max(6.25vw, env(safe-area-inset-right)) env(safe-area-inset-bottom) max(6.25vw, env(safe-area-inset-left))', 'padding: 0 env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)'],
  ['the text loses its HUD halo', '/mobile-nav.css', '  text-shadow: -1px -1px 0 rgb(0 0 0 / 55%),', '  text-shadow: none !important;\n  --removed-text-shadow: -1px -1px 0 rgb(0 0 0 / 55%),'],
  ['the icons lose their HUD halo', '/mobile-nav.css', 'svg { width: 38px; height: 38px; overflow: visible; filter:', 'svg { width: 38px; height: 38px; overflow: visible; filter: none; --removed-filter:'],
  ['a solid panel returns behind the floating keys', '/mobile-nav.css', '  color: #aeb3bd !important;', '  background: #222 !important;\n  color: #aeb3bd !important;'],
  ['icons go back to the small size', '/mobile-nav.css', 'svg { width: 38px; height: 38px;', 'svg { width: 25px; height: 25px;'],
];

for (const [name, pathname, from, to] of MUTANTS) {
  test(`mutant killed: ${name}`, {timeout: 240000}, async () => {
    let applied = 0;
    const transform = (p, text) => {
      if (p !== pathname) return text;
      assert.ok(text.includes(from), `mutation anchor not found in ${p}: ${from}`);
      applied++;
      return text.replace(from, to);
    };
    await assert.rejects(runNavNikkeChecks({transform, only: ['iphone-393x852']}), err => err.name === 'AssertionError' && !/mutation anchor/.test(err.message), 'the behaviour checks must fail on this mutant');
    assert.ok(applied > 0, 'the mutant was served to the browser');
  });
}
