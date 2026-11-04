import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {createDashboardFixture} from './dashboard-browser-fixture.mjs';
import {readFileSync} from 'node:fs';

// Node's loader supplies the same classic-script bytes the browser receives.
// Mutations never touch the working tree or replace a product function with a stub.
async function appSource(mutant) {
  const url = new URL('../../ops/ro-stack/dashboard/app.js', import.meta.url).href;
  let hits = 0;
  const hook = registerHooks({load(specifier, context, next) {
    const result = next(specifier, context);
    if (!specifier.startsWith(url)) return result;
    let source = String(result.source);
    if (mutant === 'fallback') {
      const anchor = 'const displayName = localizedItemDisplayName(item);';
      assert.ok(source.includes(anchor), 'fallback mutation anchor');
      source = source.replace(anchor, 'const displayName = resolved?.name ?? item.name;');
      hits++;
    }
    return {...result, format: 'module', source: `export default ${JSON.stringify(source)}`};
  }});
  try {
    const source = (await import(`${url}?display-check=${encodeURIComponent(mutant ?? 'normal')}`)).default;
    if (mutant) assert.equal(hits, 1, 'mutant applied through registerHooks');
    return source;
  } finally { hook.deregister(); }
}

export async function itemDisplayChecks({scenario = 'missing', mutant, screenshot, head, base} = {}) {
  const source = await appSource(mutant);
  const payload = {version: 'item-display-check', indexes: Object.fromEntries(['items', 'equipment'].map(kind =>
    [kind, JSON.parse(readFileSync(new URL(`../../docs/ro-asset-index/${kind}.json`, import.meta.url), 'utf8')).entries]))};
  const fixture = await createDashboardFixture((file, body) => file === 'app.js' ? source : body);
  try {
    const page = await fixture.browser.newPage({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true});
    const missingNames = [];
    page.on('console', message => { if (message.text().includes('MISSING_ITEM_NAME')) missingNames.push(message.text()); });
    await page.route('**/api/ro-assets', route => route.fulfill({json: payload}));
    await page.goto(`http://127.0.0.1:${fixture.server.address().port}/`, {waitUntil: 'load'});
    await page.waitForFunction(() => typeof setEquipment === 'function');
    await page.evaluate(async () => {
      await loadRoAssetResolver();
      document.getElementById('auth').classList.add('hidden');
      document.getElementById('game').classList.remove('hidden');
      document.querySelector('[data-tab="appearance"]')?.click();
    });
    const itemId = scenario === 'known' ? 1264 : 999999999;
    await page.evaluate(id => setEquipment({charId: 150021, name: 'GateTwoNovice01', classId: 0, sex: 'M', hair: 1, hairColor: 0},
      [{itemId: id, slot: 'rightHand', refine: 10}]), itemId);
    const slot = page.locator('.equip-slot[data-slot="rightHand"]');
    if (scenario === 'known') {
      assert.equal(await slot.locator('b').textContent(), '+10 多變拳刃');
      assert.equal(await slot.locator('img').count(), 1, 'catalog gives the equipped weapon an icon');
      assert.ok((await slot.locator('img').getAttribute('src'))?.startsWith('/ro/'), 'real catalog icon URL');
    } else {
      assert.equal(await slot.locator('b').textContent(), `+10 未知物品 #${itemId}`);
      assert.doesNotMatch(await slot.getAttribute('title'), /undefined|Unknown|English/u);
      assert.equal(missingNames.length, 1, 'missing item name is diagnosed');
      await page.evaluate(id => setEquipment({name: 'GateTwoNovice01', classId: 0, sex: 'M'},
        [{itemId: id, slot: 'rightHand', refine: 10, name: 'Unknown English Weapon'}]), itemId);
      assert.equal(await slot.locator('b').textContent(), `+10 未知物品 #${itemId}`, 'no English runtime fallback');
      assert.equal(missingNames.length, 1, 'repeated name miss is deduplicated');
    }
    if (screenshot) {
      await page.evaluate(({head, base}) => {
        const label = document.createElement('small');
        label.textContent = `head ${head} · base ${base} · is_test 150021 · 推送重播`;
        label.style.cssText = 'position:fixed;bottom:38px;left:4px;z-index:99999;background:#111;color:white;font:9px monospace';
        document.body.append(label);
      }, {head, base});
      const cdp = await page.context().newCDPSession(page);
      for (const [name, top, bottom] of [['safe', 59, 34], ['plain', 0, 0]]) {
        await cdp.send('Emulation.setSafeAreaInsetsOverride', {insets: {top, bottom, left: 0, right: 0}});
        await page.screenshot({path: `${screenshot}-${name}.png`});
      }
    }
  } finally { await fixture.close(); }
}
