// G8L-211: each way the portable storage and shop can go wrong, put in memory, must turn the browser check red. Nothing is written to the product directory.
import assert from 'node:assert/strict';
import test from 'node:test';
import {runPortableChecks} from './lib/portable-service-check.mjs';

const MUTANTS = [
  ['the × goes to the World Tree', '/portable-service.mjs', '{quiet: true, leave: close}', '{quiet: true}'],
  ['the film of the World Tree is loaded', '/portable-service.mjs', "merchantSurface(controller, {...options,", "merchantSurface(controller, {...options, quiet: false,"],
  ['上一頁 leaves the page', '/portable-service.mjs', '  holdBack(close);\n', ''],
  ['another tab leaves the window open', '/portable-service.mjs', "if (event.target.closest?.('[data-tab]')) close();", ''],
  ['the list does not follow the hunt', '/portable-service.mjs', "if (kind === 'KAFRA') controller.applyInventory(); later();", ''],
  ['a kill clears the amount typed', '/merchant-frozen-ui.mjs', 'if(cartOf!==(snapshot?.charId??cartOf)){', 'if(snapshot){'],
  ['equipment goes out without its identity', '/portable-session.mjs', '...(validItemIdentity(row.itemIdentity) ? {own: 1} : {})', ''],
  ['every storage is on one list', '/kafra-surface.mjs', "breakdown.hidden=side!=='WITHDRAW'||", 'breakdown.hidden=true||'],
  ['another storage is not asked for', '/portable-session.mjs', 'renew({storId, bag: false}', 'renew({storId: 0, bag: false}'],
  ['what cannot be stored can be ticked', '/kafra-surface.mjs', 'fixed:kept||', 'fixed:'],
  ['a refused kind stops the batch', '/trade-queue.mjs', 'if (!REFUSED_ITEM.has(code) || ', 'if (true || '],
  ['整理背包 flies to the merchant again', '/bag-tidy.mjs', "globalThis.openPortableService(kind, mode); return '';", "document.querySelector(`.world-tree-portal [data-tab=\"${kind.toLowerCase()}\"]`).click(); return '';"],
  ['整理背包 flies when the portable shop is off', '/bag-tidy.mjs', "return on === false ?", "return document.querySelector(`.world-tree-portal [data-tab=\"${kind.toLowerCase()}\"]`).click(), on === false ?"],
  ['賣雜物 opens on 購買', '/portable-service.mjs', "{...options, mode, title", "{...options, title"],
  ['the chat key lies on the board', '/liquid-glass.css', '> #chatDockToggle { visibility: hidden; }', '> #chatDockToggle { }'],
];
for (const [name, file, from, to] of MUTANTS) test(`mutant killed: ${name}`, {timeout: 200000}, async () => {
  let applied = 0;
  const transform = (pathname, raw) => {
    if (pathname !== file) return raw;
    const text = raw.replaceAll('\r\n', '\n'); assert.ok(text.includes(from), `mutation anchor not found in ${pathname}: ${from}`); applied++;
    return text.replace(from, () => to);
  };
  await assert.rejects(runPortableChecks({transform}), error => { console.log(`  killed by: ${String(error.message).split('\n')[0]}`); return !/mutation anchor not found/.test(error.message); });
  assert.ok(applied > 0, 'the mutant was served to the browser');
});
