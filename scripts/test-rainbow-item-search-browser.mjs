// G8L-236 Rainbow Bridge item search in the real index.html markup and stylesheets at
// phone and desktop widths. app.js is stripped (its login needs private assets); the list
// is driven through the same RainbowItemSearch.mountQuery call app.js makes. Synthetic HTTP only.
// Usage: PLAYWRIGHT_MODULE=<playwright-core> node scripts/test-rainbow-item-search-browser.mjs [--output <dir>]
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import { playerPageSource } from './lib/player-page-source.mjs';
const root = path.resolve(import.meta.dirname, '..');
const dashboard = path.join(root, 'ops/ro-stack/dashboard'), publicRoot = path.join(root, 'public');
const appSource = playerPageSource();
assert.match(appSource, /if \(globalThis\.RainbowItemSearch\?\.mountQuery\(list, input, farmMapAvailabilityData, selectWorldMap\)\) return;/);
assert.match(appSource, /RainbowWorldMap\.listRows\(rows, worldMaps\)/, 'map list no longer filters by name');
const html = fs.readFileSync(path.join(dashboard, 'index.html'), 'utf8')
  .replace(/<script[^>]*\bsrc="\/app\.js[^"]*"[^>]*><\/script>/, '');
assert.ok(!html.includes('/app.js'));
const mapInfo = JSON.parse(fs.readFileSync(path.join(publicRoot, 'ro/data/map-info.json'), 'utf8'));
const farm = ['prt_fild08', 'pay_fild04', 'gef_fild07', 'prt_maze01', 'prt_maze03'];
const data = {maps: farm.map((map) => ({map, farmSelectionAvailable: true})),
  destinationList: {wild: farm.slice(0, 3).map((map) => ({map})), caves: [{map: 'prt_maze01'}, {map: 'prt_maze03'}]},
  worldMap: {maps: Object.fromEntries(farm.map((id) => [id, {id, name: mapInfo.maps[id].name}]))}};
const types = {'.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json'};
const indexRequests = [];
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://fixture');
  if (url.pathname.startsWith('/ro/data/rainbow-item-drops')) indexRequests.push(url.pathname + url.search);
  if (url.pathname === '/') { res.writeHead(200, {'content-type': 'text/html'}); res.end(html); return; }
  const base = url.pathname.startsWith('/ro/') ? publicRoot : dashboard;
  const file = path.resolve(base, '.' + decodeURIComponent(url.pathname));
  if (!file.startsWith(base + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, {'content-type': types[path.extname(file)] ?? 'application/octet-stream'});
  res.end(fs.readFileSync(file));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const output = process.argv.includes('--output') ? process.argv[process.argv.indexOf('--output') + 1] : null;
if (output) fs.mkdirSync(output, {recursive: true});
const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
let browser;
const results = [], errors = [], loads = [];
try {
  browser = await chromium.launch({headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge'});
  for (const viewport of [{width: 360, height: 740}, {width: 390, height: 844}, {width: 1440, height: 1000}]) {
    const context = await browser.newContext({viewport, isMobile: viewport.width < 600, hasTouch: viewport.width < 600});
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(origin);
    await page.waitForFunction(() => globalThis.RainbowItemSearch && globalThis.RainbowWorldMap && globalThis.MapZoom);
    const selected = [];
    await page.exposeFunction('selectWorldMapFixture', (map) => { selected.push(map); });
    await page.evaluate((data) => {
      for (const id of ['auth', 'loginForm']) document.getElementById(id)?.classList.add('hidden');
      for (let node = document.querySelector('#worldMapOverlay'); node; node = node.parentElement) node.classList.remove('hidden');
      document.body.classList.add('world-map-open');
      const input = document.querySelector('#worldMapRegionSearch'), list = document.querySelector('#worldMapRegionIndex');
      input.oninput = () => RainbowItemSearch.mountQuery(list, input, data, (map) => globalThis.selectWorldMapFixture(map));
    }, data);
    // The index arrives as the pre-gzipped file (no Content-Encoding) and is decoded in the page.
    indexRequests.length = 0;
    const load = await page.evaluate(async () => {
      const start = performance.now();
      const index = await RainbowItemSearch.load();
      const entry = performance.getEntriesByType('resource').find((e) => e.name.includes('rainbow-item-drops'));
      return {ms: Math.round(performance.now() - start), items: index.items.length,
        transferBytes: entry?.encodedBodySize ?? null};
    });
    assert.deepEqual(indexRequests, ['/ro/data/rainbow-item-drops.json.gz?v=g236-v5']);
    assert.equal(load.transferBytes, fs.statSync(path.join(publicRoot, 'ro/data/rainbow-item-drops.json.gz')).size);
    loads.push({viewport: viewport.width, path: 'gzip', ...load});
    // The stripped page leaves the game header unpopulated; measure what the search adds.
    const baseWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    const meta = await page.evaluate(() => ({viewport: document.querySelector('meta[name=viewport]').content,
      placeholder: document.querySelector('#worldMapRegionSearch').placeholder,
      inputFont: parseFloat(getComputedStyle(document.querySelector('#worldMapRegionSearch')).fontSize)}));
    assert.match(meta.viewport, /maximum-scale=1/);
    assert.match(meta.viewport, /user-scalable=no/);
    assert.ok(meta.inputFont >= 16, 'iOS focus zoom stays off');
    assert.match(meta.placeholder, /搜尋道具/);
    for (const [query, itemId, card] of [['波利卡片', 4001, true], ['poring card', 4001, true], ['4001', 4001, true], ['傑勒比結晶', 909, false], ['Jellopy', 909, false],
      ['4147', 4147, true], ['Baphomet Card', 4147, true], ['923', 923, false], ['750', 750, false]]) {
      await page.locator('#worldMapRegionSearch').fill(query);
      await page.locator(`#worldMapRegionIndex .rainbow-item-result[data-item-id="${itemId}"]`).first().waitFor();
      const state = await page.evaluate(() => {
        const list = document.querySelector('#worldMapRegionIndex'), mobs = RainbowItemSearch.index.mobs;
        const rows = [...list.querySelectorAll('.rainbow-item-result')][0].querySelectorAll('.rainbow-item-drop');
        // Every map row lists each dropper with its rate; rows ascend by the lowest dropper level.
        const droppers = [...rows].map((row) => [...row.querySelectorAll('.rainbow-item-mob')]);
        return {mode: list.dataset.mode, rows: rows.length, first: list.querySelector('.rainbow-item-result')?.dataset.itemId,
          labels: [...rows].map((row) => row.getAttribute('aria-label')),
          maps: [...rows].map((row) => row.dataset.mapId),
          rates: droppers.flat().map((line) => line.querySelector('.rainbow-item-rate')?.textContent),
          dropperCounts: droppers.map((lines) => lines.length),
          levels: droppers.map((lines) => Math.min(...lines.map((line) => mobs[line.dataset.mobId][1]))),
          mobText: droppers.flat().map((line) => line.firstChild.textContent),
          text: rows[0]?.innerText, pageWidth: document.documentElement.scrollWidth,
          overlayOverflow: [...document.querySelectorAll('#worldMapOverlay .world-map-destinations, #worldMapOverlay .world-map-destinations *')]
            .filter((e) => e.getBoundingClientRect().right > innerWidth + 0.5).length,
          listOverflow: list.scrollWidth > list.clientWidth + 1,
          clipped: [...list.querySelectorAll('.rainbow-item-drop,.rainbow-item-result h4')].filter((e) => e.scrollWidth > e.clientWidth + 1 || e.getBoundingClientRect().right > innerWidth + 0.5).length};
      });
      assert.equal(state.mode, 'items');
      assert.ok(state.rows > 0, query);
      assert.ok(state.maps.every((map) => farm.includes(map)), 'Rainbow Bridge destinations only');
      assert.equal(new Set(state.maps).size, state.maps.length, 'one row per map');
      assert.ok(state.dropperCounts.every((n) => n > 0) && state.mobText.every((text) => /\S/.test(text)), 'every row names its dropper');
      for (let i = 1; i < state.levels.length; i++) assert.ok(state.levels[i - 1] <= state.levels[i], `${query} level order`);
      assert.equal(state.first, String(itemId), `${query} exact match ranks first`);
      // Cards show the fixed 5.00%; other items never show a rate, only 會掉 / MVP 獎勵.
      if (card) assert.ok(state.rates.every((rate) => rate === '5.00%'), query);
      else {
        assert.ok(state.rates.every((rate) => rate === '會掉' || rate === 'MVP 獎勵'), query);
        assert.ok(!/%/.test(state.text) && state.labels.every((label) => !/%/.test(label)), `${query} raw rate shown`);
      }
      if (itemId === 923) assert.deepEqual(state.rates, ['會掉', 'MVP 獎勵'], 'Baphomet gives Evil Horn as MVP reward');
      if (itemId === 750) assert.deepEqual(state.rates, ['MVP 獎勵']);
      if ([4147, 923, 750].includes(itemId)) {
        assert.deepEqual(state.maps, ['prt_maze03'], `${query} MVP dungeon is listed`);
        assert.ok(state.mobText.some((text) => /Lv\.\d+ MVP$/.test(text)), `${query} MVP dropper shown`);
      }
      if (itemId === 923) assert.equal(state.dropperCounts[0], 2, 'Baphomet Jr. and Baphomet share the map row');
      assert.equal(state.pageWidth, baseWidth, `${query} search widens the page`);
      assert.equal(state.overlayOverflow, 0, `${query} overlay wider than the viewport`);
      assert.equal(state.listOverflow, false, `${query} list overflow`);
      assert.equal(state.clipped, 0, `${query} clipped rows`);
      results.push({viewport, query, ...state});
    }
    await page.locator('#worldMapRegionSearch').fill('波利卡片');
    await page.locator('#worldMapRegionIndex .rainbow-item-drop').first().waitFor();
    if (output) await page.screenshot({path: path.join(output, `item-search-${viewport.width}.png`)});
    const target = await page.locator('#worldMapRegionIndex .rainbow-item-drop').first().getAttribute('data-map-id');
    await page.locator('#worldMapRegionIndex .rainbow-item-drop').first().click();
    assert.deepEqual(selected, [target], 'result click uses the existing select-map path');
    await page.locator('#worldMapRegionSearch').fill('zz-no-such-item');
    assert.match(await page.locator('#worldMapRegionIndex').innerText(), /找不到/);
    // G8L-212: the Rainbow Bridge stage still zooms inside its window, never the page.
    const zoom = await page.evaluate(() => ({attached: typeof MapZoom.attach === 'function',
      scale: visualViewport?.scale ?? 1}));
    assert.equal(zoom.attached, true);
    assert.equal(zoom.scale, 1);
    await context.close();
  }
  // Browsers without DecompressionStream (before iOS Safari 16.4) fetch the plain JSON.
  const context = await browser.newContext({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true});
  await context.addInitScript(() => { delete globalThis.DecompressionStream; });
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(origin);
  await page.waitForFunction(() => globalThis.RainbowItemSearch);
  indexRequests.length = 0;
  const fallback = await page.evaluate(async () => {
    const start = performance.now();
    const index = await RainbowItemSearch.load();
    const entry = performance.getEntriesByType('resource').find((e) => e.name.includes('rainbow-item-drops'));
    return {ms: Math.round(performance.now() - start), items: index.items.length, transferBytes: entry?.encodedBodySize ?? null,
      card: RainbowItemSearch.search(index, '4001')[0]?.rows[0]?.droppers[0]?.rateText};
  });
  assert.deepEqual(indexRequests, ['/ro/data/rainbow-item-drops.json?v=g236-v5']);
  assert.equal(fallback.items, loads[0].items);
  assert.equal(fallback.card, '5.00%');
  loads.push({viewport: 390, path: 'json-fallback', ...fallback});
  await context.close();
  assert.deepEqual(errors, []);
  console.log(`RAINBOW_ITEM_SEARCH_LOADS ${JSON.stringify(loads)}`);
  console.log(`RAINBOW_ITEM_SEARCH_BROWSER_PASS checks=${results.length}`);
} finally {
  if (output) fs.writeFileSync(path.join(output, 'item-search-browser.json'), JSON.stringify({scope: 'REAL_MARKUP_SYNTHETIC_HTTP', results, loads, errors, production: 'NOT_RUN'}, null, 2));
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
}
