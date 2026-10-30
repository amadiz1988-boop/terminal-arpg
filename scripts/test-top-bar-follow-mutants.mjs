// G8L-211 P1-A: mutation check for the unscrolled follow alignment test. Each mutant is applied in memory to the served mobile-nav.js
// (nothing is written to the product tree) and the real-browser checks must fail with an assertion, not a crash.
import assert from 'node:assert/strict';
import test from 'node:test';
import {topBarFollowChecks} from './lib/top-bar-follow-checks.mjs';

const FIX = 'r.top - (barBottom + GAP)';
const STOP = 'const stopFollow = () => {';
/** @type {Array<[name: string, from: string, to: string]>} */
const MUTANTS = [ // [name, from, to]
  ['alignment ignores the top group again', FIX, 'r.top - GAP'],
  ['alignment moves the page the wrong way past the top group', FIX, 'r.top - GAP + barBottom'],
  ['a tall page takes the fits-above-the-nav branch', 'r.height <= navTop - barBottom - GAP * 2 ?', 'true ?'],
  ['the fits check ignores the fixed top group', 'r.height <= navTop - barBottom - GAP * 2 ?', 'r.height <= navTop - GAP * 2 ?'],
  ['no top bar crashes the alignment instead of falling back', "document.getElementById('topBar')?.getBoundingClientRect().bottom ?? 0", "document.getElementById('topBar').getBoundingClientRect().bottom"],
  ['the end of the follow scrolls the page to the bottom', STOP, `${STOP} if (follow) scrollTo({top: 99999, behavior: 'instant'});`],
  ['the end of the follow closes the open page', STOP, `${STOP} if (follow) document.querySelector('.panel.active[id]:not(#lobby)')?.classList.remove('active');`],
  ['the end of the follow clears the page content', STOP, `${STOP} if (follow) document.querySelector('.panel.active[id]:not(#lobby)')?.replaceChildren();`],
];

for (const [name, from, to] of MUTANTS) {
  await test(`mutant killed: ${name}`, {timeout: 240000}, async () => {
    let hits = 0;
    const transform = (served, body) => {
      if (served !== 'mobile-nav.js') return body;
      hits += body.split(from).length - 1;
      return body.replace(from, () => to);
    };
    await assert.rejects(() => topBarFollowChecks({transform}), error => {
      assert.ok(hits >= 1, `mutation anchor not found in mobile-nav.js: ${from}`);
      assert.ok(error instanceof assert.AssertionError, `killed by a crash, not an assertion: ${error?.message}`);
      return true;
    }, `mutant survived: ${name}`);
  });
}

// Control: the follow length is read from the product, so a longer follow must not change the verdict.
await test('control: a longer follow still passes', {timeout: 240000}, async () => {
  let hits = 0;
  const transform = (served, body) => { if (served !== 'mobile-nav.js') return body; hits += body.split('setTimeout(stopFollow, 4000)').length - 1; return body.replace('setTimeout(stopFollow, 4000)', 'setTimeout(stopFollow, 9000)'); };
  await topBarFollowChecks({transform});
  assert.ok(hits >= 1, 'the follow length anchor exists');
});
