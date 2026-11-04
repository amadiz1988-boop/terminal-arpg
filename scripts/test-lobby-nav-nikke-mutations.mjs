// G8L-211 P1-I mutation check: each in-memory change to a served product file must turn the behaviour checks red.
// Nothing is written to the product directory (LESSONS C8); the browser is served the mutated text via request interception.
import assert from 'node:assert/strict';
import test from 'node:test';
import {runNavNikkeChecks} from './lib/lobby-nav-nikke-check.mjs';
import {measureNavGlass, assertNoNavGlass} from './lib/lobby-nav-glass-check.mjs';

// Restore the removed layer in served responses, never on disk. The masked case is the
// original defect candidate; the unmasked case is a positive control for pixel sensitivity.
function restoreGlass(masked) {
  return (pathname, text) => {
    if (pathname === '/ui-icons.js') {
      const anchor = "return pair ? '<svg";
      assert.ok(text.includes(anchor), 'restored layer JS anchor exists');
      return text.replace(anchor, `const mask = d => "url('data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">' + d + '</svg>') + "')";
    return pair ? '<span class="ico-glass" style="--ico-mask:' + mask(pair[1]) + '"></span><svg`);
    }
    if (pathname === '/mobile-nav.css') return text + `\nbody.nav-float #game .tabs .ico-glass, #game .ui-key .ico-glass {
      display: block; width: 38px; height: 38px;
      ${masked ? '-webkit-mask: var(--ico-mask) center / 100% 100% no-repeat; mask: var(--ico-mask) center / 100% 100% no-repeat;' : ''}
      -webkit-backdrop-filter: blur(2px) saturate(190%) brightness(1.2);
      backdrop-filter: blur(2px) saturate(190%) brightness(1.2);
    }`;
    return text;
  };
}

for (const engine of ['webkit', 'chromium']) await test(`mutant killed: original masked ico-glass restored in ${engine}`, {timeout: 240000}, async () => {
  const result = await measureNavGlass({engine, transform: restoreGlass(true)});
  assert.ok(result.filters.length > 0, 'restored filter reaches the rendered DOM');
  assert.throws(() => assertNoNavGlass(result), /no backdrop-filter|no square outside/);
});

await test('mutant killed: prefixed-only backdrop filter in WebKit', {timeout: 240000}, async () => {
  const result = await measureNavGlass({engine: 'webkit', transform: (p, text) => p === '/mobile-nav.css'
    ? text + '\n#game .ui-key .nav-ico { -webkit-backdrop-filter: brightness(1.2); }' : text});
  assert.ok(result.filters.length > 0, 'WebKit recognizes the prefixed property');
  assert.throws(() => assertNoNavGlass(result), /no backdrop-filter|no square outside/);
});

await test('pixel positive control: unmasked ico-glass paints squares in Chromium', {timeout: 240000}, async () => {
  const result = await measureNavGlass({engine: 'chromium', transform: restoreGlass(false)});
  assert.throws(() => assertNoNavGlass(result), /no square outside the silhouette/);
});

// Every mutant is judged on the iPhone viewport (it has the Home inset).
const MUTANTS = [
  ['the bar panel shadow comes back', '/mobile-nav.css', '  box-shadow: none !important;\n  -webkit-backdrop-filter: none;', '  box-shadow: 0 12px 34px rgb(10 20 40 / 28%) !important;\n  -webkit-backdrop-filter: none;'],
  ['the bar gets a solid background again', '/mobile-nav.css', '  background: transparent !important;\n  box-shadow: none !important;\n  -webkit-backdrop-filter: none;\n  backdrop-filter: none;\n  pointer-events: none;', '  background: #23324a !important;\n  box-shadow: none !important;\n  -webkit-backdrop-filter: none;\n  backdrop-filter: none;\n  pointer-events: none;'],
  ['the dark haze gradient comes back behind the keys', '/mobile-nav.css', '  pointer-events: none;\n  background: none;', '  pointer-events: none;\n  background: linear-gradient(to top, rgb(6 4 16 / 80%) 0%, rgb(6 4 16 / 0%) 100%);'],
  ['the gradient layer takes taps', '/mobile-nav.css', '  pointer-events: none;\n  background: none;', '  pointer-events: auto;\n  background: none;'],
  ['the key container takes taps beside the keys', '/mobile-nav.css', '  pointer-events: none;\n  font-family', '  pointer-events: auto;\n  font-family'],
  ['the selected line vanishes', '/mobile-nav.css', '  width: 54px;\n  height: 1px;', '  width: 54px;\n  height: 0;'],
  ['the selected key is blue again', '/mobile-nav.css', "#game .ui-key[aria-pressed='true'] { color: #fff !important; }", "#game .ui-key[aria-pressed='true'] { color: #0a66d8 !important; }"],
  ['unselected keys are white too', '/mobile-nav.css', 'color: #d6d9df !important;', 'color: #fff !important;'],
  ['keys lose the bottom edge gap', '/mobile-nav.css', 'padding: 0 max(6.25vw, env(safe-area-inset-right)) calc(var(--bottom-edge) - 2px) max(6.25vw', 'padding: 0 max(6.25vw, env(safe-area-inset-right)) 0 max(6.25vw'],
  ['keys go back to the Home-indicator inset (R5 a)', '/mobile-nav.css', 'padding: 0 max(6.25vw, env(safe-area-inset-right)) calc(var(--bottom-edge) - 2px) max(6.25vw', 'padding: 0 max(6.25vw, env(safe-area-inset-right)) env(safe-area-inset-bottom) max(6.25vw'],
  ['old tall keys with spare space above and below', '/mobile-nav.css', '  height: 64px;\n  min-height: 64px;', '  height: 76px;\n  min-height: 76px;'],
  ['keys squeezed against the screen sides', '/mobile-nav.css', 'padding: 0 max(6.25vw, env(safe-area-inset-right)) calc(var(--bottom-edge) - 2px) max(6.25vw, env(safe-area-inset-left))', 'padding: 0 env(safe-area-inset-right) calc(var(--bottom-edge) - 2px) env(safe-area-inset-left)'],
  ['the text loses its faint shadow', '/mobile-nav.css', '  text-shadow: 0 0 1px rgb(0 0 0 / 75%),', '  text-shadow: none !important;\n  --removed-text-shadow: 0 0 1px rgb(0 0 0 / 75%),'],
  ['the label gets the heavy outline and haze back', '/mobile-nav.css', '  text-shadow: 0 0 1px rgb(0 0 0 / 75%), 0 1px 1px rgb(0 0 0 / 60%) !important;', '  text-shadow: 0 0 1px rgb(0 0 0 / 75%), 0 1px 1px rgb(0 0 0 / 60%), 0 0 6px rgb(0 0 0 / 85%) !important;'],
  ['the icons lose their faint shadow', '/mobile-nav.css', 'svg { width: 38px; height: 38px; overflow: visible; filter:', 'svg { width: 38px; height: 38px; overflow: visible; filter: none; --removed-filter:'],
  ['a solid panel returns behind the floating keys', '/mobile-nav.css', '  color: #d6d9df !important;', '  background: #222 !important;\n  color: #d6d9df !important;'],
  ['the icons get a wide dark haze', '/mobile-nav.css', 'drop-shadow(0 1px 1px rgb(0 0 0 / 40%)); }\n/* Glass icon', 'drop-shadow(0 1px 1px rgb(0 0 0 / 40%)) drop-shadow(0 0 6px rgb(0 0 0 / 85%)); }\n/* Glass icon'],
  ['icons go back to the outline drawing', '/mobile-nav.css', '.nav-ico .ui-ico .ico-f { display: inline; fill: url(#uiGlassSolidA); }', '.nav-ico .ui-ico .ico-f { display: none; fill: url(#uiGlassSolidA); }'],
  ['the outline drawing is shown over the silhouette', '/mobile-nav.css', '#game .ui-key .nav-ico .ui-ico .ico-r { display: none; }', '#game .ui-key .nav-ico .ui-ico .ico-r { display: inline; }'],
  ['a backdrop filter returns on the icon wrapper', '/mobile-nav.css', '.nav-ico { display: grid;', '.nav-ico { backdrop-filter: brightness(1.2); display: grid;'],
  ['a backdrop filter returns on the glyph', '/mobile-nav.css', 'svg { width: 38px; height: 38px; overflow: visible; filter:', 'svg { backdrop-filter: saturate(190%); width: 38px; height: 38px; overflow: visible; filter:'],
  ['a pseudo-element paints a rectangular tint', '/mobile-nav.css', '.ico-f { display: none; }', '.ico-f { display: none; }\n#game .ui-key .nav-ico::before { content: ""; width: 38px; height: 38px; backdrop-filter: brightness(1.2); }'],
  ['the silhouette fill turns nearly clear', '/', 'stop-color="#fff" stop-opacity="0.86"/><stop offset="0.5" stop-color="#f2f6fb" stop-opacity="0.76"', 'stop-color="#fff" stop-opacity="0.3"/><stop offset="0.5" stop-color="#f2f6fb" stop-opacity="0.2"'],
  ['the silhouette fill is lighter at the bottom than the top', '/', 'stop-color="#dfe6ef" stop-opacity="0.66"', 'stop-color="#dfe6ef" stop-opacity="0.9"'],
  ['icons go back to the small size', '/mobile-nav.css', 'svg { width: 38px; height: 38px;', 'svg { width: 25px; height: 25px;'],
];

for (const [name, pathname, from, to] of MUTANTS) {
  await test(`mutant killed: ${name}`, {timeout: 240000}, async () => {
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
