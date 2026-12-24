// G8L-211 UI-3: mutation check for the phone 精煉 list layout. Each mutant is applied in memory to the bytes the test
// server sends (nothing is written to the product directory) and the browser checks must fail for the named reason.
// One mutant per declaration of the shared frame (liquid-glass.css) and of the strip (refine-ten.css) the list depends on.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runRefineMobileListChecks} from './lib/refine-mobile-list-check.mjs';

const FILES = ['liquid-glass.css', 'refine-ten.css'], sources = Object.fromEntries(FILES.map(f => [f, readFileSync(new URL(`../ops/ro-stack/dashboard/${f}`, import.meta.url), 'utf8')]));
const BOARD = '#game .svc-board { position: relative; z-index: 1; display: flex; flex-direction: column; gap: 8px; height: calc(100dvh - var(--svc-top) - var(--svc-bottom));';
const BODY = '#game .svc-body { display: flex; flex-direction: column; gap: 8px; flex: 1; min-height: 0; }';
const LIST = '#game .svc .refine-strip { position: relative; display: flex; align-items: center; gap: 6px; flex: none; height: 92px; padding: 0 10px; overflow: auto hidden;';
const LOW = '#game .svc .refine-cell .town-service-item-icon { width: 40px;';
const FRAME = ' box-sizing: border-box; padding: 0 8px var(--svc-bottom);';
const edit = (rule, from, to) => [rule, rule.replace(from, to)];

const MUTANTS = [
  ['the board grows with its content', ...edit(BOARD, ' height: calc(100dvh - var(--svc-top) - var(--svc-bottom));', ''), /does not jump|list|key/],
  ['the board runs under the menu', ...edit(FRAME, ' var(--svc-bottom)', ''), /board ends just above the menu|key is whole/],
  ['the body does not hand its height to the list', ...edit(BODY, ' flex: 1; min-height: 0;', ''), /own edge|list/],
  ['the strip does not scroll', ...edit(LIST, ' overflow: auto hidden;', ' overflow: clip;'), /last row/],
  ['the strip cuts its gear', ...edit(LIST, ' height: 92px;', ' height: 40px;'), /whole piece|last row/],
  ['a piece below +10 cannot be tapped', LOW, '#game .svc .refine-cell.low { pointer-events: none; }\n' + LOW, /Timeout|intercepts/],
];

for (const [name, from, to, expected] of MUTANTS)
  await test(`mutant killed: ${name}`, {timeout: 240000}, async () => {
    const file = FILES.find(f => sources[f].split(from).length === 2);
    assert.ok(file, 'mutation anchor must match exactly once');
    const transform = (served, text) => served === `/${file}` ? text.replace(from, () => to) : text;
    await assert.rejects(runRefineMobileListChecks({engine: 'chromium', transform}), error => {
      assert.match(error.message, expected, `killed for the wrong reason: ${error.message.slice(0, 300)}`);
      console.log(`KILLED ${name} :: ${error.message.split('\n')[0].slice(0, 200)}`);
      return true;
    });
  });
