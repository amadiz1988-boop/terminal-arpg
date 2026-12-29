// G8L-211 Odin G4 (UI): mutation check for test-g211-odin-g4-ui-browser.mjs. One delete and one changed value for every rule / attribute
// this change touched. Each mutant is applied in memory to the served file (nothing is written to the product tree) and the real-browser
// checks must fail with an assertion, not a crash. ODIN_G4_MUTANT=<substring> runs a subset.
import assert from 'node:assert/strict';
import test from 'node:test';
import {menuChecks, toggleChecks} from './lib/odin-g4-ui-browser-checks.mjs';

const WIDTH = 'width: min(568px, calc(100% - 8px));';
const RULE = `  #topBar .top-bar-menu { left: auto; right: max(var(--menu-edge-r), calc((100% - 980px) / 2)); ${WIDTH} }\n`;
const LABEL = ' aria-label="奧丁之眼"';
const fitOnly = options => menuChecks({...options, placement: false}); // the "nothing is cut off" checks alone, without the width / position check
/** @type {Array<[name: string, file: string, from: string, to: string, checks: typeof menuChecks, killedBy: RegExp]>} */
export const MUTANTS = [
  // top-bar.css, the desktop menu rule: its width declaration, then the whole rule.
  ['menu width: declaration deleted', 'top-bar.css', ` ${WIDTH}`, '', menuChecks, /^desktop-1280 sound: desktop menu is [\d.]+px wide/],
  ['menu width: back to 440px (the reported crop)', 'top-bar.css', WIDTH, 'width: min(440px, calc(100% - 8px));', menuChecks, /^desktop-1280 sound: desktop menu is 440px wide/],
  ['menu width: 440px, preview frame only', 'top-bar.css', WIDTH, 'width: min(440px, calc(100% - 8px));', options => fitOnly({...options, tabs: ['combat-display']}), /^desktop-1280 combat-display: preview frame is [\d.]+px wide, two columns need/],
  ['menu width: 550px', 'top-bar.css', WIDTH, 'width: min(550px, calc(100% - 8px));', menuChecks, /^desktop-1280 sound: desktop menu is 550px wide/],
  ['menu width: 550px has no room for a classic scrollbar (fit checks alone)', 'top-bar.css', WIDTH, 'width: min(550px, calc(100% - 8px));', fitOnly, /^desktop-1280-short-scrollbar combat-display: preview frame is [\d.]+px wide, two columns need/],
  ['menu width: 564px is 1px short of a 17px scrollbar (fit checks alone)', 'top-bar.css', WIDTH, 'width: min(564px, calc(100% - 8px));', fitOnly, /^desktop-721-scrollbar-17 combat-display: preview frame is 509px wide, two columns need 510/],
  ['menu width: wider, 700px', 'top-bar.css', WIDTH, 'width: min(700px, calc(100% - 8px));', menuChecks, /^desktop-1280 sound: desktop menu is 700px wide/],
  ['menu width: screen margin 8px -> 200px', 'top-bar.css', WIDTH, 'width: min(568px, calc(100% - 200px));', menuChecks, /^desktop-721-scrollbar-17 sound: desktop menu is 521px wide/],
  // The page now shrinks into a narrow menu instead of being cropped, so the width checks catch the rows above; this one keeps the crop check itself proven.
  ['preview frame wider than the menu: cut off', 'top-bar.css', RULE, `${RULE}  #damageFloatPreview { min-width: 640px; }\n`, fitOnly, /^desktop-1280 combat-display: controls cut off/],
  ['desktop menu rule deleted', 'top-bar.css', RULE, '', menuChecks, /^desktop-1280 sound: desktop menu is 1272px wide/],
  // index.html, the switch's accessible name.
  ['switch: aria-label deleted', 'index.html', LABEL, '', toggleChecks, /^phone-375-safe: one button named 奧丁之眼, not pressed/],
  ['switch: aria-label names one state only', 'index.html', LABEL, ' aria-label="打開奧丁之眼"', toggleChecks, /^phone-375-safe: one button named 奧丁之眼, not pressed/],
  ['switch: aria-label is empty', 'index.html', LABEL, ' aria-label=""', toggleChecks, /^phone-375-safe: one button named 奧丁之眼, not pressed/],
];

const only = process.env.ODIN_G4_MUTANT;
for (const [name, file, from, to, checks, killedBy] of MUTANTS) {
  if (only && !name.includes(only)) continue;
  await test(`mutant killed: ${name}`, {timeout: 240000}, async () => {
    const hits = new Set(); // occurrences in each served copy (every page and both browsers fetch the file)
    const transform = (served, body) => {
      if (served !== file) return body;
      hits.add(body.split(from).length - 1);
      return body.replace(from, () => to);
    };
    let seen;
    await assert.rejects(() => checks({transform}), error => {
      assert.deepEqual([...hits], [1], `mutation anchor must occur exactly once in ${file}: ${from}`);
      assert.ok(error instanceof assert.AssertionError, `killed by a crash, not an assertion: ${error?.message}`);
      seen = error.message;
      return true;
    }, `mutant survived: ${name}`);
    // The first failing check is on record, so a mutant cannot be "killed" by an unrelated row.
    assert.match(seen, killedBy, `killed by an unexpected check: ${seen}`);
    console.log(`KILLED ${name} :: ${seen.split('\n')[0]}`);
  });
}
