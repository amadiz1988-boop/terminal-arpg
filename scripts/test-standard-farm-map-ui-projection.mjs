import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { tmpdir } from 'node:os';

const root = process.cwd();
const dashboardRoot = join(root, 'ops', 'ro-stack', 'dashboard');
const publicRoot = join(root, 'public');
const registry = JSON.parse(
  await readFile(
    join(
      root,
      'ops',
      'ro-stack',
      'persistent-agent',
      'standard-farm-map-release-registry.json',
    ),
    'utf8',
  ),
);
const mapInfo = JSON.parse(
  await readFile(join(publicRoot, 'ro', 'data', 'map-info.json'), 'utf8'),
);
const appSource = await readFile(join(dashboardRoot, 'app.js'), 'utf8');
const dashboardSource = await readFile(
  join(root, 'ops', 'ro-stack', 'dashboard.mjs'),
  'utf8',
);

const standardRows = registry.maps.filter(
  (row) => row.farmSelectionAvailable === true,
);
const holdRows = registry.maps.filter(
  (row) => row.availabilityReason === 'SPECIAL_TRANSPORT_PENDING',
);
const unknownRows = registry.maps.filter(
  (row) =>
    row.farmable &&
    !row.farmSelectionAvailable &&
    row.availabilityReason !== 'SPECIAL_TRANSPORT_PENDING',
);
const nonFarmableRows = registry.maps.filter((row) => !row.farmable);
const unavailableWorldMapRepresentative = (rows) =>
  rows.find((row) =>
    mapInfo.worldMap.regions.some(
      (region) =>
        region.mapIds?.includes(row.map) &&
        (region.availableMapIds?.length ?? 0) === 0,
    ),
  )?.map;
const holdBrowserMap = unavailableWorldMapRepresentative(holdRows);
const unknownBrowserMap = unavailableWorldMapRepresentative(unknownRows);

assert.equal(standardRows.length, 136);
assert.equal(holdRows.length, 24);
assert.equal(unknownRows.length, 161);
assert.equal(nonFarmableRows.length, 974);
assert.ok(holdBrowserMap, 'missing HOLD world-map representative');
assert.ok(unknownBrowserMap, 'missing UNKNOWN world-map representative');
for (const row of standardRows) {
  const summary = mapInfo.maps[row.map];
  assert.ok(summary, `missing map-info summary: ${row.map}`);
  assert.equal(summary.farmSelectionAvailable, true, row.map);
  assert.equal(summary.availabilityReason, 'STANDARD_ROUTE_READY', row.map);
  assert.equal(summary.routeClass, 'STANDARD', row.map);
  assert.ok(summary.levelRange, `missing monster level range: ${row.map}`);
  assert.ok(summary.combatMonsterCount > 0, `missing combat spawn: ${row.map}`);
  assert.ok(summary.category, `missing map category: ${row.map}`);
  await stat(join(publicRoot, 'ro', 'data', 'map-info', `${row.map}.json`));
  assert.ok(
    mapInfo.worldMap.regions.some((region) => region.mapIds.includes(row.map)),
    `missing world-map region: ${row.map}`,
  );
}
assert.equal(holdRows.filter((row) => row.farmSelectionAvailable).length, 0);
assert.equal(unknownRows.filter((row) => row.farmSelectionAvailable).length, 0);
assert.equal(nonFarmableRows.filter((row) => row.farmSelectionAvailable).length, 0);

for (const mapId of [
  'prt_fild05',
  'prt_fild07',
  'prt_fild08',
  'pay_dun00',
  'mjo_dun01',
])
  assert.equal(mapInfo.maps[mapId]?.farmSelectionAvailable, true, mapId);
assert.equal(mapInfo.maps.prontera?.farmSelectionAvailable, false);

const selectorSource = appSource.slice(
  appSource.indexOf('function renderWorldMapNodes()'),
  appSource.indexOf('async function openWorldMap()'),
);
assert.match(selectorSource, /farmMapSelectionAvailable\(mapId/);
assert.match(selectorSource, /region\?\.mapIds/);
assert.doesNotMatch(
  selectorSource,
  /prt_fild05|prt_fild07|prt_fild08|pay_dun00|mjo_dun01/,
);
assert.match(dashboardSource, /farm_map_not_released/);
assert.match(dashboardSource, /\/api\/farm-map-availability/);

const contentTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
};
const server = createServer(async (request, response) => {
  const url = new URL(request.url, 'http://127.0.0.1');
  if (url.pathname === '/api/farm-map-availability') {
    response.writeHead(200, { 'content-type': contentTypes['.json'] });
    return response.end(JSON.stringify(registry));
  }
  if (url.pathname === '/api/health') {
    response.writeHead(200, { 'content-type': contentTypes['.json'] });
    return response.end(JSON.stringify({ ok: true }));
  }
  if (url.pathname.startsWith('/api/')) {
    response.writeHead(401, { 'content-type': contentTypes['.json'] });
    return response.end(JSON.stringify({ error: 'not_authenticated' }));
  }
  const relative = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
  const base = relative.startsWith('ro/') ? publicRoot : dashboardRoot;
  const target = normalize(join(base, relative));
  if (!target.startsWith(normalize(base))) {
    response.writeHead(404);
    return response.end();
  }
  try {
    const content = await readFile(target);
    response.writeHead(200, {
      'content-type':
        contentTypes[extname(target).toLowerCase()] ??
        'application/octet-stream',
      'cache-control': 'no-store',
    });
    response.end(content);
  } catch {
    response.writeHead(404);
    response.end();
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const chrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const profile = mkdtempSync(join(tmpdir(), 'standard-farm-map-ui-'));
const debugPort = 20000 + Math.floor(Math.random() * 10000);
const browser = spawn(
  chrome,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${profile}`,
    'about:blank',
  ],
  { windowsHide: true },
);

try {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      if ((await fetch(`http://127.0.0.1:${debugPort}/json/version`)).ok) break;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const target = await fetch(
    `http://127.0.0.1:${debugPort}/json/new?about:blank`,
    { method: 'PUT' },
  ).then((response) => response.json());
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  const pending = new Map();
  const errors = [];
  let requestId = 0;
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      pending.get(message.id)(message);
      pending.delete(message.id);
    }
    if (message.method === 'Runtime.exceptionThrown')
      errors.push(message.params?.exceptionDetails?.text ?? 'runtime error');
  };
  await new Promise((resolve) => {
    socket.onopen = resolve;
  });
  const call = (method, params = {}) =>
    new Promise((resolve) => {
      const id = ++requestId;
      pending.set(id, resolve);
      socket.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression) =>
    (
      await call('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      })
    ).result.result.value;

  await call('Runtime.enable');
  await call('Page.enable');
  await call('Emulation.setDeviceMetricsOverride', {
    width: 1024,
    height: 768,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await call('Page.navigate', { url: origin });
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (await evaluate("typeof openWorldMap === 'function'")) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  const desktop = await evaluate(`(async()=>{
    document.querySelector('#auth').classList.add('hidden');
    document.querySelector('#game').classList.remove('hidden');
    lastState={grindTarget:{mapId:'moc_fild01'},derived:{map:'prontera'}};
    await openWorldMap();
    const regions=[...document.querySelectorAll('.world-map-region')];
    const shell=document.querySelector('.world-map-shell').getBoundingClientRect();
    return {
      visible:!document.querySelector('#worldMapOverlay').classList.contains('hidden'),
      status:document.querySelector('#worldMapStatus').textContent,
      regionCount:regions.length,
      selectableRegionCount:regions.filter(node=>node.dataset.mapSelectable==='true').length,
      standardCount:farmMapAvailabilityData.maps.filter(row=>row.farmSelectionAvailable && mapInfoData.maps[row.map]).length,
      standardReachable:farmMapAvailabilityData.maps.filter(row=>row.farmSelectionAvailable).every(row=>
        mapInfoData.maps[row.map] && mapInfoData.worldMap.regions.some(region=>region.mapIds.includes(row.map))),
      shellRight:shell.right,
      overflow:document.documentElement.scrollWidth-innerWidth,
    };
  })()`);

  const inspectMap = async (mapId) =>
    await evaluate(`(async()=>{
      await selectWorldMap(${JSON.stringify(mapId)});
      const action=document.querySelector('#worldMapDetail .controls button');
      return {
        selected:selectedWorldMapId,
        detail:document.querySelector('#worldMapDetail').textContent,
        actionText:action?.textContent ?? null,
        actionDisabled:action?.disabled ?? null,
        related:[...document.querySelectorAll('#worldMapDetail .world-map-floor-button')].map(button=>({
          mapId:button.dataset.mapId,
          disabled:button.disabled,
        })),
      };
    })()`);

  const standardSamples = {};
  for (const mapId of [
    'prt_fild05',
    'prt_fild07',
    'prt_fild08',
    'pay_dun00',
    'mjo_dun01',
  ]) {
    standardSamples[mapId] = await inspectMap(mapId);
    assert.equal(standardSamples[mapId].selected, mapId);
    assert.equal(standardSamples[mapId].actionText, '設定為掛機地圖');
    assert.equal(standardSamples[mapId].actionDisabled, false);
    assert.match(standardSamples[mapId].detail, /主要掛機怪物：Lv\./);
  }
  assert.ok(standardSamples.pay_dun00.related.length > 1);
  assert.ok(standardSamples.mjo_dun01.related.length > 1);

  const unavailableRegion = async (mapId) =>
    await evaluate(`(()=>{
      const node=[...document.querySelectorAll('.world-map-region')]
        .find(candidate=>candidate.dataset.mapIds.split(' ').includes(${JSON.stringify(mapId)}));
      return {found:Boolean(node),disabled:node?.disabled,mapSelectable:node?.dataset.mapSelectable,title:node?.title};
    })()`);
  const hold = await unavailableRegion(holdBrowserMap);
  const unknown = await unavailableRegion(unknownBrowserMap);
  assert.deepEqual(
    { found: hold.found, disabled: hold.disabled, mapSelectable: hold.mapSelectable },
    { found: true, disabled: true, mapSelectable: 'false' },
  );
  assert.deepEqual(
    {
      found: unknown.found,
      disabled: unknown.disabled,
      mapSelectable: unknown.mapSelectable,
    },
    { found: true, disabled: true, mapSelectable: 'false' },
  );

  const town = await inspectMap('prontera');
  assert.equal(town.actionText, '此地圖沒有可掛機怪物');
  assert.equal(town.actionDisabled, true);

  const persistence = await evaluate(`(async()=>{
    await selectWorldMap('prt_fild07');
    renderWorldMapNodes();
    const region=[...document.querySelectorAll('.world-map-region')]
      .find(node=>node.dataset.mapIds.split(' ').includes('prt_fild07'));
    return {selected:selectedWorldMapId,selectedRegion:region?.dataset.mapSelected};
  })()`);
  assert.deepEqual(persistence, {
    selected: 'prt_fild07',
    selectedRegion: 'true',
  });

  await call('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  });
  const mobile = await evaluate(`(()=>{
    renderWorldMapNodes();
    const shell=document.querySelector('.world-map-shell').getBoundingClientRect();
    return {
      width:innerWidth,
      shellLeft:shell.left,
      shellRight:shell.right,
      overflow:document.documentElement.scrollWidth-innerWidth,
      status:document.querySelector('#worldMapStatus').textContent,
    };
  })()`);

  assert.equal(desktop.visible, true);
  assert.equal(desktop.regionCount, 249);
  assert.equal(desktop.standardCount, 136);
  assert.equal(desktop.standardReachable, true);
  assert.match(desktop.status, /136 張可掛機地圖/);
  assert.ok(desktop.shellRight <= 1024);
  assert.ok(desktop.overflow <= 0);
  assert.equal(mobile.width, 390);
  assert.ok(mobile.shellLeft >= 0);
  assert.ok(mobile.shellRight <= 390);
  assert.ok(mobile.overflow <= 0);
  assert.match(mobile.status, /136 張可掛機地圖/);
  assert.deepEqual(errors, []);
  socket.close();

  console.log(
    JSON.stringify(
      {
        result: 'STANDARD_FARM_MAP_UI_PROJECTION_PASS',
        standardMapsExposed: desktop.standardCount,
        selectableRegions: desktop.selectableRegionCount,
        representativeMaps: Object.keys(standardSamples),
        holdBrowserMap,
        unknownBrowserMap,
        hold,
        unknown,
        persistence,
        desktop,
        mobile,
      },
      null,
      2,
    ),
  );
} finally {
  browser.kill();
  await Promise.race([
    new Promise((resolve) => browser.once('exit', resolve)),
    new Promise((resolve) => setTimeout(resolve, 2000)),
  ]);
  await new Promise((resolve) => server.close(resolve));
  try {
    rmSync(profile, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  } catch {}
}
