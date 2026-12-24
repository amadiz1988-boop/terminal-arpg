// G8L-211 UI-3: mutation check for the phone 精煉 list layout. Each mutant is applied in memory to the bytes the test
// server sends (nothing is written to the product directory) and the browser checks must fail for the named reason.
// One mutant per declaration of the shared frame (liquid-glass.css) the list depends on.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runRefineMobileListChecks} from './lib/refine-mobile-list-check.mjs';

const FILE = 'liquid-glass.css';
const source = readFileSync(new URL(`../ops/ro-stack/dashboard/${FILE}`, import.meta.url), 'utf8');
const BOARD = '#game .svc-board { position: relative; z-index: 1; display: flex; flex-direction: column; gap: 8px; height: calc(100dvh - var(--svc-top) - var(--svc-bottom));';
const BODY = '#game .svc-body { display: flex; flex-direction: column; gap: 8px; flex: 1; min-height: 0; }';
const LIST = '#game .svc-list { position: relative; flex: 1; min-height: 0; padding: 0 12px; overflow: hidden auto;';
const FRAME = ' box-sizing: border-box; padding: 0 8px var(--svc-bottom);';
const edit = (rule, from, to) => [rule, rule.replace(from, to)];

const MUTANTS = [
  ['the board grows with its content', ...edit(BOARD, ' height: calc(100dvh - var(--svc-top) - var(--svc-bottom));', ''), /list|board|key/],
  ['the board runs under the menu', ...edit(FRAME, ' var(--svc-bottom)', ''), /board ends just above the menu|key is whole/],
  ['the body does not hand its height to the list', ...edit(BODY, ' flex: 1; min-height: 0;', ''), /list|board|key/],
  ['the list does not take the remaining height', ...edit(LIST, ' flex: 1; min-height: 0;', ' max-height: 170px;'), /ends right above the key/],
  ['the list does not scroll', ...edit(LIST, ' overflow: hidden auto;', ' overflow: clip;'), /last row/],
];

for (const [name, from, to, expected] of MUTANTS)
  await test(`mutant killed: ${name}`, {timeout: 240000}, async () => {
    assert.equal(source.split(from).length, 2, `mutation anchor must match exactly once in ${FILE}`);
    const transform = (served, text) => served === `/${FILE}` ? text.replace(from, () => to) : text;
    await assert.rejects(runRefineMobileListChecks({engine: 'chromium', transform}), error => {
      assert.match(error.message, expected, `killed for the wrong reason: ${error.message.slice(0, 300)}`);
      console.log(`KILLED ${name} :: ${error.message.split('\n')[0].slice(0, 200)}`);
      return true;
    });
  });
