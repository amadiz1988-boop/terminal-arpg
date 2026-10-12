import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const origin = process.env.RO_DEMO_ORIGIN ?? 'http://127.0.0.1:8788';
const chrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const profile = mkdtempSync(join(tmpdir(), 'ro-map-info-'));
const debugPort = 19464;
const appSource = await readFile('ops/ro-stack/dashboard/app.js', 'utf8');
const styleSource = await readFile('ops/ro-stack/dashboard/styles.css', 'utf8');
const htmlSource = await readFile('ops/ro-stack/dashboard/index.html', 'utf8');
const index = JSON.parse(await readFile('public/ro/data/map-info.json', 'utf8'));
const dashboardSource = await readFile('ops/ro-stack/dashboard.mjs', 'utf8');
const openKoreInstanceSource = await readFile(
  'ops/ro-stack/openkore-instance.ps1',
  'utf8',
);
const detailFiles = (await readdir('public/ro/data/map-info')).filter((name) =>
  name.endsWith('.json'),
);

assert.ok(Object.keys(index.maps).length >= 69);
assert.equal(detailFiles.length, Object.keys(index.maps).length);
assert.equal(Object.values(index.maps).filter((map) => map.unlocked).length, 28);
assert.equal(index.maps.moc_fild11.totalMonsters, 318);
assert.deepEqual(index.maps.moc_fild20, {
  ...index.maps.moc_fild20,
  totalMonsters: 5,
  monsterTypes: 5,
  normalMonsterCount: 1,
  normalMonsterTypes: 1,
  combatMonsterCount: 1,
  combatMonsterTypes: 1,
  resourceMonsterCount: 0,
  bossCount: 4,
  bossTypes: 4,
  levelRange: { min: 132, max: 132 },
  fullLevelRange: { min: 132, max: 132 },
  grindable: false,
});
assert.equal(index.maps.pay_dun00.totalMonsters, 125);
for (const [mapId, floorLabel, order] of [
  ['pay_dun00', '1樓', 1],
  ['pay_dun01', '2樓', 2],
  ['pay_dun02', '3樓', 3],
  ['pay_dun03', '4樓', 4],
  ['pay_dun04', '5樓', 5],
]) {
  assert.equal(index.maps[mapId].dungeon.id, 'payon_cave');
  assert.equal(index.maps[mapId].dungeon.floorLabel, floorLabel);
  assert.equal(index.maps[mapId].dungeon.order, order);
  assert.equal(index.maps[mapId].availableForAfk, true);
}
for (const [mapId, floorLabel, order] of [
  ['moc_pryd01', '1樓', 1],
  ['moc_pryd02', '2樓', 2],
  ['moc_pryd03', '3樓', 3],
  ['moc_pryd04', '4樓', 4],
  ['moc_pryd05', '地下1樓', 5],
  ['moc_pryd06', '地下2樓', 6],
]) {
  assert.equal(index.maps[mapId].dungeon.id, 'morocc_pyramid');
  assert.equal(index.maps[mapId].dungeon.floorLabel, floorLabel);
  assert.equal(index.maps[mapId].dungeon.order, order);
  assert.equal(index.maps[mapId].availableForAfk, true);
}
const payonCaveRegion = index.worldMap.regions.find(
  (region) => region.mapId === 'pay_dun00',
);
assert.deepEqual(payonCaveRegion.availableMapIds, [
  'pay_dun00',
  'pay_dun01',
  'pay_dun02',
  'pay_dun03',
  'pay_dun04',
]);
for (const [mapId, floorLabel, order] of [
  ['iz_dun00', '1樓', 1],
  ['iz_dun01', '2樓', 2],
  ['iz_dun02', '3樓', 3],
  ['iz_dun03', '4樓', 4],
  ['iz_dun04', '5樓', 5],
  ['iz_dun05', '6樓', 6],
]) {
  assert.equal(index.maps[mapId].dungeon.id, 'undersea_tunnel');
  assert.equal(index.maps[mapId].dungeon.floorLabel, floorLabel);
  assert.equal(index.maps[mapId].dungeon.order, order);
  assert.equal(index.maps[mapId].availableForAfk, true);
}
const underseaRegion = index.worldMap.regions.find(
  (region) => region.mapId === 'iz_dun00',
);
assert.deepEqual(underseaRegion.availableMapIds, [
  'iz_dun00',
  'iz_dun01',
  'iz_dun02',
  'iz_dun03',
  'iz_dun04',
  'iz_dun05',
]);
const mocFild20 = JSON.parse(
  await readFile('public/ro/data/map-info/moc_fild20.json', 'utf8'),
);
assert.deepEqual(
  mocFild20.monsters.map((monster) => monster.id),
  [1918, 1919, 2744, 1920, 1921],
);
assert.deepEqual(
  mocFild20.monsters.map((monster) => monster.level),
  [132, 132, 132, 133, 134],
);
assert.equal(mocFild20.monsters.filter((monster) => monster.isBoss).length, 4);
assert.deepEqual(
  mocFild20.monsters.map((monster) => monster.respawnMinMs),
  [30000, 30000, 180000, 30000, 30000],
);
assert.equal(index.worldMap.width, 1280);
assert.equal(index.worldMap.height, 1024);
assert.equal(index.worldMap.regions.length, 249);
assert.equal(index.worldMap.regions.filter((region) => region.unlocked).length, 14);
assert.equal(
  index.worldMap.regions.filter((region) => !region.unlocked).length,
  235,
);
for (const summary of Object.values(index.maps)) {
  assert.equal(summary.availableForAfk, summary.grindable);
  assert.equal(summary.unlocked, summary.grindable);
  assert.equal(summary.selectable, summary.grindable);
  if (!summary.grindable) continue;
  assert.ok(summary.worldPosition);
  const detail = JSON.parse(
    await readFile(`public/ro/data/map-info/${summary.id}.json`, 'utf8'),
  );
  const combatMonsters = detail.monsters.filter(
    (monster) => !monster.isBoss && !monster.isResource,
  );
  const combatLevels = combatMonsters
    .filter((monster) => monster.level > 0)
    .map((monster) => monster.level);
  assert.deepEqual(summary.fullLevelRange, {
    min: Math.min(...combatLevels),
    max: Math.max(...combatLevels),
  });
  const minimum = Math.max(
    2,
    Math.ceil(combatMonsters.reduce((sum, monster) => sum + monster.count, 0) * 0.1),
  );
  const representative = combatMonsters.filter(
    (monster) => monster.count >= minimum,
  );
  const representativeLevels = (representative.length
    ? representative
    : combatMonsters
  ).map((monster) => monster.level);
  assert.deepEqual(summary.levelRange, {
    min: Math.min(...representativeLevels),
    max: Math.max(...representativeLevels),
  });
  assert.ok(detail.primaryMonsters.every((monster) =>
    combatMonsters.some((candidate) => candidate.id === monster.id),
  ));
  assert.equal(
    detail.normalMonsterCount,
    detail.monsters
      .filter((monster) => !monster.isBoss)
      .reduce((sum, monster) => sum + monster.count, 0),
  );
}
assert.doesNotMatch(appSource, /Object\.values\(mapInfoData\?\.maps/);
assert.doesNotMatch(appSource, /world-map-node/);
assert.doesNotMatch(styleSource, /\.world-map-node/);
assert.doesNotMatch(htmlSource, /world-map-nodes/);
assert.match(styleSource, /\.world-map-image[\s\S]*filter:\s*brightness\(0\.58\)/);
assert.match(styleSource, /\.world-map-region-crop[\s\S]*overflow:\s*hidden/);
assert.match(appSource, /dataset\.mapUnlocked = String\(unlocked\)/);
assert.match(appSource, /dataset\.mapSelected = String/);
assert.match(appSource, /syncMapInfoToLive\(live\)/);
assert.match(
  appSource,
  /setCharacter\(state\.character, state\.derived\);\s*renderMinimap\(state\.derived\);/,
);
assert.match(dashboardSource, /\/api\/grind-target/);
assert.match(
  dashboardSource,
  /!map\?\.availableForAfk[\s\S]*!map\.unlocked[\s\S]*!map\.selectable/,
);
assert.match(
  dashboardSource,
  /const routeSettings = \[[\s\S]*\['lockMap', savePointMatchesHub \? mapId : ''\][\s\S]*replaceConfigLine\(config, name, value\)/,
);
for (const coordinateSetting of [
  'lockMap_x',
  'lockMap_y',
  'lockMap_randX',
  'lockMap_randY',
])
  assert.ok(
    dashboardSource.includes(`[\'${coordinateSetting}\', \'\']`),
    `Changing the grind map must clear stale ${coordinateSetting}`,
  );
assert.match(dashboardSource, /\['route_warpByItem', '1'\]/);
assert.match(dashboardSource, /\['saveMap_warp', '1'\]/);
assert.match(dashboardSource, /readCharacterSavePoint\(account\.accountId\)/);
assert.match(dashboardSource, /savedGrindTarget\?\.mapId/);
for (const setting of [
  "'route_warpByItem' '1'",
  "'route_warpByItem_chaining' '0'",
  "'route_warpItem_minGain' '40'",
  "'saveMap_warp' '1'",
  "'saveMap_warp_minDistance' '80'",
])
  assert.ok(
    openKoreInstanceSource.includes(setting),
    `OpenKore route default missing: ${setting}`,
  );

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
  const requests = [];
  let requestId = 0;
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      pending.get(message.id)(message);
      pending.delete(message.id);
    }
    if (message.method === 'Runtime.exceptionThrown')
      errors.push(message.params?.exceptionDetails?.text ?? 'runtime error');
    if (message.method === 'Network.responseReceived') {
      const url = message.params?.response?.url ?? '';
      if (url.includes('/ro/data/map-info/')) requests.push(url);
    }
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
  const evaluate = async (expression, awaitPromise = false) =>
    (
      await call('Runtime.evaluate', {
        expression,
        awaitPromise,
        returnByValue: true,
      })
    ).result.result.value;

  await call('Runtime.enable');
  await call('Network.enable');
  await call('Page.enable');
  await call('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  });
  await call('Page.navigate', { url: origin });
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (await evaluate("typeof loadMapInfo === 'function'")) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const first = await evaluate(`(async()=>{
    document.querySelector('#auth').classList.add('hidden');
    document.querySelector('#game').classList.remove('hidden');
    document.querySelectorAll('.panel').forEach(node=>node.classList.remove('active'));
    document.querySelector('#mapInfo').classList.add('active');
    await loadMapInfo('moc_fild11');
    return {
      title:document.querySelector('#mapInfoTitle').textContent,
      total:document.querySelector('#mapInfoTotal').textContent,
      monsters:document.querySelectorAll('#mapMonsterList .monster-entry').length,
    };
  })()`, true);
  await evaluate(`renderMinimap({
    map:'pay_dun00',playerX:73,playerY:78,hp:100,
    monsters:[],players:[],mapPlayerCount:1
  })`);
  let second = null;
  for (let attempt = 0; attempt < 80; attempt += 1) {
    second = await evaluate(`({
      title:document.querySelector('#mapInfoTitle').textContent,
      total:document.querySelector('#mapInfoTotal').textContent,
      monsters:document.querySelectorAll('#mapMonsterList .monster-entry').length,
      source:document.querySelector('#mapInfoSource').textContent,
      width:document.querySelector('#mapInfo .window').getBoundingClientRect().right,
    })`);
    if (second.title === '斐揚洞穴 1樓' && second.monsters === 7) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  assert.deepEqual(first, {
    title: '蘇克拉特沙漠 11',
    total: '4 種／318 隻',
    monsters: 4,
  });
  assert.equal(second.title, '斐揚洞穴 1樓');
  assert.equal(second.total, '7 種／125 隻');
  assert.equal(second.monsters, 7);
  assert.match(second.source, /rAthena Renewal/);
  assert.ok(second.width <= 390);
  assert.ok(requests.some((url) => url.endsWith('/moc_fild11.json')));
  assert.ok(requests.some((url) => url.endsWith('/pay_dun00.json')));
  const bossMap = await evaluate(`(async()=>{
    await loadMapInfo('moc_fild20');
    return {
      title:document.querySelector('#mapInfoTitle').textContent,
      total:document.querySelector('#mapInfoTotal').textContent,
      monsters:document.querySelectorAll('#mapMonsterList .monster-entry').length,
      source:document.querySelector('#mapInfoSource').textContent,
      width:document.querySelector('#mapInfo .window').getBoundingClientRect().right,
    };
  })()`, true);
  assert.deepEqual(bossMap, {
    title: '蘇克拉特沙漠次元裂縫',
    total: '5 種／5 隻',
    monsters: 5,
    source: bossMap.source,
    width: bossMap.width,
  });
  assert.match(bossMap.source, /rAthena Renewal/);
  assert.ok(bossMap.width <= 390);
  assert.ok(requests.some((url) => url.endsWith('/moc_fild20.json')));
  const staleRequestGuard = await evaluate(`(async()=>{
    const originalFetch = window.fetch;
    window.fetch = async (...args) => {
      const url = String(args[0]);
      if (url.endsWith('/moc_fild01.json'))
        await new Promise(resolve => setTimeout(resolve, 120));
      return originalFetch(...args);
    };
    try {
      mapInfoCache.delete('moc_fild01');
      const stale = loadMapInfo('moc_fild01');
      await loadMapInfo('unknown_map');
      await stale;
      return {
        title:document.querySelector('#mapInfoTitle').textContent,
        total:document.querySelector('#mapInfoTotal').textContent,
        rendered:mapInfoRenderedId,
      };
    } finally {
      window.fetch = originalFetch;
    }
  })()`, true);
  assert.deepEqual(staleRequestGuard, {
    title: 'unknown_map',
    total: '無資料',
    rendered: 'unknown_map',
  });
  const worldMap = await evaluate(`(async()=>{
    lastState = {
      ...(lastState ?? {}),
      grindTarget:{mapId:'moc_fild11'},
      derived:{...(lastState?.derived ?? {}),map:'moc_fild11'},
    };
    await openWorldMap();
    const regions = [...document.querySelectorAll('.world-map-region')];
    const unlocked = regions.filter(node=>node.dataset.mapUnlocked==='true');
    const locked = regions.filter(node=>node.dataset.mapUnlocked==='false');
    const lockedNode = locked[0];
    const unlockedNode = document.querySelector('.world-map-region[data-map-id="pay_dun00"]');
    const unlockedVisual = {
      background:getComputedStyle(unlockedNode).backgroundColor,
      tapWidth:getComputedStyle(unlockedNode,'::after').width,
      previewFilter:getComputedStyle(unlockedNode.querySelector('.world-map-region-preview')).filter,
    };
    lockedNode.click();
    const lockedDetail = document.querySelector('#worldMapDetail').textContent;
    const lockedApplyCount = document.querySelectorAll('#worldMapDetail .controls button').length;
    await selectWorldMap('moc_fild11');
    const currentTargetButton = document.querySelector('#worldMapDetail .controls button');
    const currentTarget = {
      text:currentTargetButton.textContent,
      disabled:currentTargetButton.disabled,
    };
    await selectWorldMap('pay_dun00');
    const selectableButton = document.querySelector('#worldMapDetail .controls button');
    const payonFloorOne = {
      detail:document.querySelector('#worldMapDetail').textContent,
      selected:document.querySelector('.world-map-region.selected')?.dataset.mapId,
      selectedData:document.querySelector('.world-map-region.selected')?.dataset.mapSelected,
      selectableButton:{text:selectableButton.textContent,disabled:selectableButton.disabled},
    };
    await selectWorldMap('pay_dun04');
    const floorSelection = {
      labels:[...document.querySelectorAll('.world-map-floor-button')].map(button=>button.textContent),
      selectedLabel:document.querySelector('.world-map-floor-button.selected')?.textContent,
      selectedMapId:selectedWorldMapId,
      selectedRegion:document.querySelector('.world-map-region.selected')?.dataset.mapId,
      selectedData:document.querySelector('.world-map-region.selected')?.dataset.mapSelected,
      detail:document.querySelector('#worldMapDetail').textContent,
    };
    await selectWorldMap('iz_dun02');
    const underseaSelection = {
      labels:[...document.querySelectorAll('.world-map-floor-button')].map(button=>button.textContent),
      selectedLabel:document.querySelector('.world-map-floor-button.selected')?.textContent,
      selectedMapId:selectedWorldMapId,
      selectedRegion:document.querySelector('.world-map-region.selected')?.dataset.mapId,
      detail:document.querySelector('#worldMapDetail').textContent,
    };
    return {
      visible:!document.querySelector('#worldMapOverlay').classList.contains('hidden'),
      regions:regions.length,
      unlocked:unlocked.length,
      locked:locked.length,
      unlockedPreviews:document.querySelectorAll('.world-map-region-preview').length,
      oldMarkers:document.querySelectorAll('.world-map-node').length,
      overlayText:document.querySelector('#worldMapNodes').textContent.trim(),
      unlockedBackground:unlockedVisual.background,
      unlockedAriaDisabled:unlockedNode.getAttribute('aria-disabled'),
      unlockedTapWidth:unlockedVisual.tapWidth,
      lockedBackground:getComputedStyle(lockedNode).backgroundColor,
      mapImageFilter:getComputedStyle(document.querySelector('#worldMapImage')).filter,
      unlockedPreviewFilter:unlockedVisual.previewFilter,
      lockedAriaDisabled:lockedNode.getAttribute('aria-disabled'),
      lockedDetail,
      lockedApplyCount,
      currentTarget,
      payonFloorOne,
      floorSelection,
      underseaSelection,
      imageWidth:document.querySelector('#worldMapImage').naturalWidth,
      canvasWidth:document.querySelector('#worldMapCanvas').getBoundingClientRect().width,
      right:document.querySelector('.world-map-shell').getBoundingClientRect().right,
    };
  })()`, true);
  assert.equal(worldMap.visible, true);
  assert.equal(worldMap.regions, 249);
  assert.equal(worldMap.unlocked, 14);
  assert.equal(worldMap.locked, 235);
  assert.equal(worldMap.unlockedPreviews, 14);
  assert.equal(worldMap.oldMarkers, 0);
  assert.equal(worldMap.overlayText, '');
  assert.equal(worldMap.unlockedBackground, 'rgba(0, 0, 0, 0)');
  assert.equal(worldMap.unlockedAriaDisabled, 'false');
  assert.equal(worldMap.unlockedTapWidth, '38px');
  assert.equal(worldMap.lockedBackground, 'rgba(0, 0, 0, 0)');
  assert.match(worldMap.mapImageFilter, /brightness\(0\.58\)/);
  assert.equal(worldMap.unlockedPreviewFilter, 'none');
  assert.equal(worldMap.lockedAriaDisabled, 'true');
  assert.match(worldMap.lockedDetail, /此地圖尚未開放/);
  assert.equal(worldMap.lockedApplyCount, 0);
  assert.deepEqual(worldMap.currentTarget, {
    text: '目前掛機地圖',
    disabled: true,
  });
  assert.match(worldMap.payonFloorOne.detail, /pay_dun00/);
  assert.match(worldMap.payonFloorOne.detail, /設定為掛機地圖/);
  assert.match(worldMap.payonFloorOne.detail, /主要掛機怪物/);
  assert.equal(worldMap.payonFloorOne.selected, 'pay_dun00');
  assert.equal(worldMap.payonFloorOne.selectedData, 'true');
  assert.deepEqual(worldMap.payonFloorOne.selectableButton, {
    text: '設定為掛機地圖',
    disabled: false,
  });
  assert.equal(worldMap.floorSelection.labels.length, 5);
  assert.match(worldMap.floorSelection.labels[0], /^1樓/);
  assert.match(worldMap.floorSelection.labels[4], /^5樓/);
  assert.match(worldMap.floorSelection.selectedLabel, /^5樓/);
  assert.equal(worldMap.floorSelection.selectedMapId, 'pay_dun04');
  assert.equal(worldMap.floorSelection.selectedRegion, 'pay_dun00');
  assert.equal(worldMap.floorSelection.selectedData, 'true');
  assert.match(worldMap.floorSelection.detail, /pay_dun04/);
  assert.match(worldMap.floorSelection.detail, /原生樓層傳送點/);
  assert.equal(worldMap.underseaSelection.labels.length, 6);
  assert.match(worldMap.underseaSelection.labels[0], /^1樓/);
  assert.match(worldMap.underseaSelection.labels[5], /^6樓/);
  assert.match(worldMap.underseaSelection.selectedLabel, /^3樓/);
  assert.equal(worldMap.underseaSelection.selectedMapId, 'iz_dun02');
  assert.equal(worldMap.underseaSelection.selectedRegion, 'iz_dun00');
  assert.match(worldMap.underseaSelection.detail, /Map ID：iz_dun02/);
  assert.match(worldMap.underseaSelection.detail, /海底洞穴入口/);
  assert.equal(worldMap.imageWidth, 1280);
  assert.ok(worldMap.canvasWidth <= 390);
  assert.ok(worldMap.right <= 390);
  const screenshot = await call('Page.captureScreenshot', { format: 'png' });
  await writeFile(
    'tmp/world-map-mobile-regions.png',
    Buffer.from(screenshot.result.data, 'base64'),
  );
  assert.deepEqual(errors, []);
  socket.close();
  console.log(
    JSON.stringify(
      {
        result: 'MAP_INFO_SYNC_PASS',
        first,
        second,
        bossMap,
        staleRequestGuard,
        worldMap,
        requests,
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
  try {
    rmSync(profile, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  } catch {}
}
