// G8L-211: 「＋」 instead of typing amounts (scripts/lib/shop-plus-check.mjs), and each way it can go wrong, put in memory, must turn that check red. The product directory is not written.
import assert from 'node:assert/strict';
import test from 'node:test';
import {runShopPlusChecks} from './lib/shop-plus-check.mjs';

for (const [width, height] of [[393, 852], [320, 568]]) test(`＋ ${width}x${height}`, {timeout: 90000}, () => runShopPlusChecks({viewport: {width, height}}));

const SHOP = '/merchant-frozen-ui.mjs', STEP = '/qty-stepper.mjs';
const MUTANTS = [
  ['a hold does not stop on release', STEP, "['pointerup', 'pointercancel', 'blur']", "['pointercancel']"],
  ['a hold never gets faster', STEP, 'tick < 10 ? 1 : tick < 25 ? 10 : 100', '1'],
  ['the click after a hold counts too', STEP, 'if (held) held = false; else set(value + way);', 'set(value + way);'],
  ['an empty box means 0', STEP, 'if (/^\\d+$/.test(typed)) set(Number(typed));', 'set(Number(typed));'],
  ['every kill makes new rows', SHOP, 'if(key!==shownRows){', 'if(true){'],
  ['money already promised is forgotten', SHOP, 'lastSnapshot.zeny-all.price+own*row.unitPrice', 'lastSnapshot.zeny'],
  ['equipment takes no place', SHOP, "if(single(row))limits.push([free,'背包滿了']);else ", ''],
  ['a new kind takes no place', SHOP, "if(!owned.has(row.itemId)&&free<1)limits.push([0,'背包滿了']);", ';'],
  ['one stack has no end', SHOP, 'STACK_MAX-(owned.get(row.itemId)??0)', 'Infinity'],
  ['no reason is said', SHOP, "told=wanted>quantity?", "told=false?"],
  ['what was paid stays in the list', SHOP, "if(detail.operation==='BUY')for", 'if(false)for'],
  ['the keys stay locked after a purchase', SHOP, 'tab.disabled=pending()||buying.running;', 'tab.disabled=pending()||buying.running||buying.done>0;'],
  ['a batch is sent kind by kind', SHOP, 'most:()=>controller.snapshot?.buyBatchMax,', ''],
  ['three swords in one row', SHOP, 'left-=row.maxQuantityPerCommand)parts.push({offer:row,item:displayItem(row),unitPrice:row.unitPrice,quantity:Math.min(left,row.maxQuantityPerCommand)})', 'left=0)parts.push({offer:row,item:displayItem(row),unitPrice:row.unitPrice,quantity:left})'],
  ['another group empties the list', SHOP, "chosen=null;told='';void controller.selectCategory(category.id);", "chosen=null;cart.clear();void controller.selectCategory(category.id);"],
  ['money spent meanwhile is not looked at', SHOP, 'if(sums().price>lastSnapshot.zeny)', 'if(false)'],
  ['the last groups are cut off without a sign', SHOP, "groups.toggleAttribute('data-on',rest>4)", ''],
  ['a kill redraws the list under the finger', '/trade-list.mjs', 'if (stepper?.busy && stepper.element.isConnected) return;', ''],
  ['the bag of a kill during a hold is lost', '/trade-list.mjs', 'if (next && next !== base) redraw();', ''],
  ['small keys', '/liquid-glass.css', null, null],
];
for (const [name, file, from, to] of MUTANTS) test(`mutant killed: ${name}`, {timeout: 90000}, async () => {
  let applied = 0;
  const transform = (pathname, raw) => {
    if (pathname !== file) return raw;
    const text = raw.replaceAll('\r\n', '\n'); applied++; if (!from) return `${text}\n#game .qty.qty.qty > button { width: 32px; height: 32px; min-height: 0; }`;
    assert.ok(text.includes(from), `mutation anchor not found in ${pathname}: ${from}`); return text.replace(from, () => to);
  };
  await assert.rejects(runShopPlusChecks({transform}), error => { console.log(`  killed by: ${String(error.message).split('\n')[0].slice(0, 160)}`); return !/mutation anchor not found|page\.goto/.test(error.message); /* a slow start proves nothing */ });
  assert.ok(applied > 0, 'the mutant was served to the browser');
});
