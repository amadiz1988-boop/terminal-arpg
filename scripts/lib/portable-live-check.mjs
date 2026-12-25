// G8L-211 the portable storage and shop with a character that owns a lot, on a page already logged in (the release's live script, or the browser fixture). A small test role
// never showed that 407 storage slots or a sale of 48 pieces broke (R121), so a role with less than `least` is a failure, not a pass.
//   import {portableBig} from '<release>/scripts/lib/portable-live-check.mjs'; say(JSON.stringify(await portableBig(page, {trade: true})));
// Looks only, unless trade (stores up to 100 rows in one command and takes the same ones back) or sell (item ids that may be sold for good, 100 rows in one command) is given.
import assert from 'node:assert/strict';

export async function portableBig(page, {least = {bag: 100, storage: 400}, lookMs = 1000, tradeMs = 2000, trade = false, sell = []} = {}) {
  const out = {}, ready = state => document.querySelector('.svc-quiet')?.dataset.state === state;
  const look = async (name, start) => {
    const at = Date.now(); await start();
    await page.waitForFunction(() => ['READY', 'REJECTED'].includes(document.querySelector('.svc-quiet')?.dataset.state), null, {timeout: 20000}); out[name] = Date.now() - at;
    assert.ok(await page.evaluate(ready, 'READY'), `${name}: ${await page.locator('.svc-quiet').innerText()}`.slice(0, 300)); assert.ok(out[name] <= lookMs, `${name}: ${out[name]} ms`);
  };
  const listed = () => page.evaluate(() => { const count = key => Number(key.querySelector('small')?.textContent ?? 0), keys = [...document.querySelectorAll('.svc-quiet .trade-list:not([hidden]) .trade-tabs button')], all = keys.find(key => key.textContent.includes('全部'));
    return all ? count(all) : keys.reduce((n, key) => n + count(key), 0); });
  const shut = () => page.evaluate(() => document.querySelector('.svc-quiet .svc-x').click()).then(() => page.waitForFunction(() => !document.querySelector('.svc-quiet')));

  await look('openStorage', () => page.evaluate(() => window.openPortableService('KAFRA')));
  await page.locator('.svc-quiet .svc-seg button', {hasText: '取出'}).click(); out.pages = [];
  for (const [at, name] of (await page.locator('.svc-quiet .kafra-pages button').allTextContents()).entries()) {
    if (at) await look(name, () => page.evaluate(n => { document.querySelectorAll('.svc-quiet .kafra-pages button')[n].click(); }, at));
    const used = Number(/(\d+)\/\d+$/.exec(name)?.[1]), rows = await listed(); out.pages.push([name, rows]); assert.equal(rows, used, `${name}: every slot is listed`);
  }
  await shut(); await look('openShop', () => page.evaluate(() => window.openPortableService('MERCHANT'))); await shut();
  out.bag = await page.evaluate(() => lastState.inventory.length); out.storage = Math.max(0, ...out.pages.map(([, rows]) => rows));

  // The window's own controllers, without the window: one command for all the rows.
  if (trade || sell.length) out.trades = await page.evaluate(async ({trade, sell}) => {
    const {PortableStorage, PortableShop} = await import('/portable-session.mjs'), done = [], charId = Number(lastState.character.charId);
    const run = async (Kind, work) => {
      const view = new Kind({charId, live: () => lastState}), hear = event => view.flow.notice(event.detail), bag = () => view.applyInventory();
      addEventListener('native:service', hear); addEventListener('inventory-state', bag);
      const act = async (name, rows, send) => { const at = performance.now(); await send(rows.map(row => ({row, quantity: row.amount}))); done.push({name, rows: rows.length, moved: view.detail?.lines?.length ?? 0, state: view.state, detail: typeof view.detail === 'string' ? view.detail : null, stoppedAt: view.stoppedAt, ms: Math.round(performance.now() - at)}); };
      try { await view.open(); if (view.state !== 'READY') throw Error(`${view.state} ${view.detail}`); await work(view, act); } finally { removeEventListener('native:service', hear); removeEventListener('inventory-state', bag); view.close(); }
    };
    if (trade) await run(PortableStorage, async (view, act) => {
      const key = row => row.itemIdentity?.uniqueId && row.itemIdentity.uniqueId !== '0' ? row.itemIdentity.uniqueId : `${row.itemId}`, free = row => !row.itemIdentity?.equip && !row.itemIdentity?.equipSwitch && !row.itemIdentity?.favorite && !row.itemIdentity?.bound;
      const mine = new Map(view.snapshot.inventory.filter(free).filter(row => !view.snapshot.storage.some(other => key(other) === key(row))).slice(0, 100).map(row => [key(row), row]));
      await act('store', [...mine.values()], picks => view.submit(picks, 'DEPOSIT')); await act('take', view.snapshot.storage.filter(row => mine.has(key(row))).slice(0, 100), picks => view.submit(picks, 'WITHDRAW'));
    });
    if (sell.length) await run(PortableShop, async (view, act) => { await view.selectCategory('all').catch(() => {}); const shop = view.snapshot.shops[0]; await act('sell', shop.sell.filter(row => sell.includes(row.itemId) && !row.locked).slice(0, 100), picks => view.submit(shop, picks, 'SELL')); });
    return done;
  }, {trade, sell});
  for (const {name, rows, moved, state, detail, stoppedAt, ms} of out.trades ?? []) assert.ok(rows > 0 && state === 'CONFIRMED' && moved === rows && ms <= tradeMs, `${name} ${rows}: ${state} ${detail ?? ''} ${JSON.stringify(stoppedAt)} moved ${moved}, ${ms} ms`);
  assert.ok(out.bag >= least.bag && out.storage >= least.storage, `the role is too small to prove anything: bag ${out.bag}, storage ${out.storage}`);
  return out;
}
