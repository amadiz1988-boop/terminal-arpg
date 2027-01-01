// G8L-211: the portable storage and shop, opened over 道具 while the character hunts (user, 12/24).
import test from 'node:test';
import {runPortableChecks} from './lib/portable-service-check.mjs';

for (const paged of [true, false]) test(`${paged ? 'Native sends one storage page' : 'the older Native sends them all'}: 存入、取出、購買、販賣 over 道具, and every way out ends there`, {timeout: 200000}, async () => {
  console.log('MEASURE', JSON.stringify(await runPortableChecks({paged, shotDir: !paged ? null : process.env.SERVICE_SHOT_DIR || null})));
});

test('portable open refusal and deadline recover on buy, sell and storage', {timeout: 90000}, async () => {
  const {default: assert} = await import('node:assert/strict');
  const {createRequire} = await import('node:module');
  const {readFileSync} = await import('node:fs');
  const {rig, ids} = await import('./lib/portable-service-rig.mjs');
  const {portableWindow} = await import('../ops/ro-stack/persistent-agent/portable-window.mjs');
  const {projectMerchantCategory} = await import('../ops/ro-stack/merchant-category-projection.mjs');
  const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({viewport: {width: 390, height: 844}});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
      const {pathname} = new URL(route.request().url());
      if (pathname === '/') return route.fulfill({contentType: 'text/html', body: '<div id="game"></div>'});
      if (!/^\/[\w./-]+\.m?js$/.test(pathname)) return route.abort();
      return route.fulfill({contentType: 'text/javascript', body: readFileSync(new URL('../ops/ro-stack/dashboard' + pathname, import.meta.url))});
    });
    await page.goto('http://127.0.0.1/');
    for (const mode of ['buy', 'sell', 'storage']) {
      const kind = mode === 'storage' ? 'KAFRA' : 'MERCHANT';
      const {snapshots, w} = rig(kind);
      const snapshot = portableWindow(snapshots.latest(ids.charId, kind), {...ids, page: 0, view: snapshots.view(ids.charId, kind)});
      await page.route('**/api/portable?*', route => route.fulfill({json: kind === 'KAFRA' ? snapshot :
        projectMerchantCategory(snapshot, {accountId: ids.accountId, sessionScope: 's', params: new URL(route.request().url()).searchParams})}));
      for (const rejected of [true, false]) {
        const posts = [];
        await page.route('**/ownership/commands', async route => {
          const {commandId, action, charId} = route.request().postDataJSON();
          posts.push(action);
          const reply = posts.length > 1 ? {status: 'CONFIRMED'} : rejected ? {status: 'REJECTED', reasonCode: 'PORTABLE_BUSY'} : {status: 'QUEUED'};
          await route.fulfill({json: {command: {commandId, charId, action, ...reply}}});
          if (reply.status === 'CONFIRMED') await page.evaluate(serviceKind => window.dispatchEvent(new CustomEvent('native:service', {detail: {serviceKind}})), kind);
        });
        await page.evaluate(async ({kind, mode, live}) => {
          window.lastState = live;
          await import('/state-delta.js');
          await import('/portable-service.mjs');
          window.openPortableService(kind, mode);
        }, {kind, mode, live: {...w.state(), character: {charId: ids.charId}}});
        const panel = page.locator('.svc-quiet');
        await panel.getByText(rejected ? '角色正在補給或使用其他服務，請稍後再試' : '開啟服務逾時，請再試一次', {exact: true}).waitFor({timeout: 16000});
        assert.doesNotMatch(await panel.innerText(), /讀取中/);
        await panel.getByRole('button', {name: kind === 'KAFRA' ? '核對' : '更新', exact: true}).click();
        await page.locator('.svc-quiet[data-state="READY"] :is(.trade-row,.town-service-trade-row):visible').first().waitFor({timeout: 4000});
        assert.doesNotMatch(await panel.innerText(), /讀取中|開啟服務逾時|角色正在補給/);
        assert.deepEqual(posts, ['portable_open', 'portable_open']);
        await panel.locator('.svc-x').click();
        await page.unroute('**/ownership/commands');
      }
      await page.unroute('**/api/portable?*');
    }
    const town = await page.evaluate(async () => {
      const {merchantSurface} = await import('/merchant-frozen-ui.mjs');
      const {MerchantController} = await import('/merchant-ui.mjs');
      const controller = new MerchantController({update() {}, storage: null});
      const scene = merchantSurface(controller);
      scene.render('REJECTED', {consistent: false, reason: '商店資料尚未核對'});
      const note = scene.querySelector('#merchantStatus');
      return [note.hidden, note.textContent];
    });
    assert.deepEqual(town, [false, '商店資料尚未核對']);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
