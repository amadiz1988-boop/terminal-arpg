// G8L-211 P1-A: mutation check for the top bar behaviour test. Each mutant is applied in memory to the served file (nothing is written
// to the product tree) and the real-browser checks must fail with an assertion, not a crash.
import assert from 'node:assert/strict';
import test from 'node:test';
import {topBarChecks} from './lib/top-bar-browser-checks.mjs';

const MUTANTS = [
  ['plate behind the pieces comes back', 'top-bar.css', '  background: none !important;\n  box-shadow: none !important;', '  box-shadow: none !important;'],
  ['avatar left margin 11px -> 30px', 'top-bar.css', 'max(11px, env(safe-area-inset-left)', 'max(30px, env(safe-area-inset-left)'],
  ['pieces ignore the notch', 'top-bar.css', 'calc(env(safe-area-inset-top) + 1px) max(0px', '1px max(0px'],
  ['long name widens the pill', 'top-bar.css', '  max-width: 43px;\n  height: 16px;', '  max-width: none;\n  height: 16px;'],
  ['gaps between pieces swallow taps', 'top-bar.css', '  pointer-events: none; /* the gaps', '  /* the gaps'],
  ['EXP label word comes back', 'top-bar.mjs', "set('topBarBaseLabel', `Lv ${m.baseLevel ?? '—'}`)", "set('topBarBaseLabel', 'EXP')"],
  ['job level label never updates', 'top-bar.mjs', "set('topBarJobLabel', `JLv ${m.jobLevel ?? '—'}`)", "set('topBarJobLabel', 'JLv —')"],
  ['internal state string shown', 'top-bar.mjs', "known = STATUS_LABELS.includes(label);", 'known = true;'],
  ['status never pushed to the bar', 'app.js', '  globalThis.TopBar?.setStatus(label);\n', ''],
  ['header never rendered from the push', 'app.js', '  globalThis.TopBar?.render({', '  void ({'],
  ['HP text is no longer red', 'top-bar.css', '--top-bar-hp: #ff7a7a;', '--top-bar-hp: #ffffff;'],
  ['JLv gold too dark to read', 'top-bar.css', '--top-bar-jlv: #f2c14e;', '--top-bar-jlv: #7a5a00;'],
  ['capsule glass too light for the colored text', 'top-bar.css', '--top-bar-chip-fill: rgb(12 20 36 / 85%);', '--top-bar-chip-fill: rgb(255 255 255 / 30%);'],
  ['exp capsule loses the shared glass', 'index.html', 'top-bar-chip top-bar-exp glass-pane', 'top-bar-chip top-bar-exp'],
  ['exp capsule taller than the zeny capsule', 'top-bar.css', '  height: 24px;\n  margin: 0;\n  padding: 0 8px !important;', '  height: 28px;\n  margin: 0;\n  padding: 0 8px !important;'],
  ['status label slides under the buttons', 'top-bar.css', '  top: 45px;\n  right: 2px;', '  top: 38px;\n  right: 2px;'],
  ['name pill runs under the second capsule row', 'top-bar.css', 'max-width: 43px;', 'max-width: 76px;'],
  ['gacha token chip shown without data', 'top-bar.mjs', "$('topBarTokens').hidden = !finite(m.gachaTokens);", "$('topBarTokens').hidden = false;"],
  ['gachaTokens never handed to the bar', 'app.js', 'gachaTokens: derived?.gachaTokens, ', ''],
  ['numbers fall back to the page <b> size', 'top-bar.css', '#game #topBar .top-bar-chip b { font: inherit; }', '#game #topBar .top-bar-chip b { }'],
];

for (const [name, file, from, to] of MUTANTS) {
  test(`mutant killed: ${name}`, {timeout: 240000}, async () => {
    let hits = 0;
    const transform = (served, body) => {
      if (served !== file) return body;
      hits += body.split(from).length - 1;
      return body.replace(from, () => to);
    };
    await assert.rejects(() => topBarChecks({transform}), error => {
      assert.ok(hits >= 1, `mutation anchor not found in ${file}: ${from}`);
      assert.ok(error instanceof assert.AssertionError, `killed by a crash, not an assertion: ${error?.message}`);
      return true;
    }, `mutant survived: ${name}`);
  });
}
