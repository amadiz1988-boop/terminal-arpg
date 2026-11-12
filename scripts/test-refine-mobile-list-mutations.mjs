// G8L-211 UI-3: mutation check for the phone 精煉 list layout. Each mutant is applied in memory to the bytes the test
// server sends (nothing is written to the product directory) and the browser checks must fail for the named reason.
// One mutant per declaration of the fix in service-entry.css, plus the whole fix removed.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runRefineMobileListChecks} from './lib/refine-mobile-list-check.mjs';

const FILE = 'service-entry.css';
const GAME = 'body.nav-float #game:has(> #refine.active) { height: 100dvh; padding-bottom: calc(var(--bottom-bar-h) + var(--bottom-edge) - 2px) !important; }';
const HOST = '#refine.active > .service-entry-host[data-service-kind="REFINE"] { height: auto; border-bottom-width: 0; }';
const FRAME = '.service-entry-host[data-service-kind="REFINE"] .refine-scene .town-service-window.forge-window { height: calc(100% - 8px); max-height: none; }';
const BODY = '  .service-entry-host[data-service-kind="REFINE"] .forge-refine { display: flex; flex-direction: column; }\n';
const LIST = '.service-entry-host[data-service-kind="REFINE"] .forge-list:not(.collapsed) { flex: 1 1 0; min-height: 132px; }';
const ROWS = '  .service-entry-host[data-service-kind="REFINE"] .forge-list-rows { max-height: none; }\n';
const edit = (rule, from, to) => [rule, rule.replace(from, to)];
const source = readFileSync(new URL(`../ops/ro-stack/dashboard/${FILE}`, import.meta.url), 'utf8');
const FIX_START = source.indexOf('/* G8L-211 UI-3 phone 精煉');
assert.ok(FIX_START > 0, 'the fix block is in service-entry.css');

const MUTANTS = [
  ['the whole fix is removed (main before this change)', source.slice(FIX_START), '', /must meet the menu top/],
  ['page is not one screen high', ...edit(GAME, ' height: 100dvh;', ''), /Timeout/],
  ['page keeps the full bottom reserve under the host', ...edit(GAME, ' padding-bottom: calc(var(--bottom-bar-h) + var(--bottom-edge) - 2px) !important;', ''), /must meet the menu top|sits on the menu top/],
  ['host keeps its fixed 520px', ...edit(HOST, ' height: auto;', ''), /must meet the menu top/],
  ['host keeps its bottom border under the window', ...edit(HOST, ' border-bottom-width: 0;', ''), /sits on the menu top/],
  ['window keeps the 8px bottom margin', ...edit(FRAME, ' height: calc(100% - 8px);', ''), /must meet the menu top/],
  ['window keeps its old max-height', ...edit(FRAME, ' max-height: none;', ''), /must meet the menu top/],
  ['forge body is not a column that hands the rest to the list', BODY, '', /rows scroll inside the list/],
  ['list does not take the remaining height', ...edit(LIST, ' flex: 1 1 0;', ''), /a short list still reaches the menu top/],
  ['list has no floor on a short screen', ...edit(LIST, ' min-height: 132px;', ''), /at least two rows fit/],
  ['rows keep the old 170px cap', ROWS, '', /fill the list down to its bottom edge/],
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
