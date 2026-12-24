// G8L-211 P1-H mutation check: each in-memory change to a served product file must turn the behaviour checks red.
// Nothing is written to the product directory (LESSONS C8); the browser is served the mutated text via request interception.
import assert from 'node:assert/strict';
import test from 'node:test';
import {runHubReturnCardChecks} from './lib/hub-return-card-check.mjs';

const CARD = '<button type="button" id="hubReturnService" class="world-tree-service" data-world-tree-service="hub">';
const TOOLBAR = '<button id="openMapInfo" type="button" class="hunt-action" data-tab="mapInfo">地圖情報</button>';
const MUTANTS = [
  ['opening the 世界樹 tab still travels', '/world-tree-return.mjs', 'if (event?.detail?.preservePendingTeleport === true) return press(event);', 'return press(event);'],
  ['回世界樹 card is not under the teleport lock', '/', CARD, CARD.replace(' data-world-tree-service="hub"', '')],
  ['the toolbar slot is 回世界樹 again', '/', TOOLBAR, '<button id="returnWorldTree" type="button" class="hunt-action">回世界樹</button>'],
  ['the toolbar 地圖情報 button does not switch page', '/', TOOLBAR, TOOLBAR.replace(' data-tab="mapInfo"', '')],
  ['the 回世界樹 card does nothing when pressed', '/world-tree-return.mjs', "button?.addEventListener('click', press);", ''],
  ['the 回世界樹 key is last, not at the top', '/', CARD, CARD.replace('id="hubReturnService"', 'id="hubReturnService" style="order:99"')],
];

for (const [name, pathname, from, to] of MUTANTS) {
  test(`mutant killed: ${name}`, {timeout: 300000}, async () => {
    let applied = 0;
    const transform = (p, text) => {
      if (p !== pathname && !(pathname === '/' && (p === '/' || p.endsWith('index.html')))) return text;
      assert.ok(text.includes(from), `mutation anchor not found in ${p}: ${from}`);
      applied++;
      return text.replace(from, to);
    };
    await assert.rejects(runHubReturnCardChecks({transform}), error => {
      console.log(`  killed by: ${String(error.message).split('\n')[0]}`);
      return !/mutation anchor not found/.test(error.message);
    }, 'the behaviour checks must fail on this mutant');
    assert.ok(applied > 0, 'the mutant was served to the browser');
  });
}
