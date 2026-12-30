// G8L-211 觀賞區：野外天氣事件「去看看」的網頁端。送出去的是空白複製圖的代號，玩家看到的永遠是原圖名。
// 用真的 command-admission、player-world-map-projection 和 app.js 的 selectTownWorldMap／odinExploreState；不開伺服器、不碰資料庫。
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { createCommandAdmission } from '../ops/ro-stack/command-admission.mjs';
import { COMMAND_TABLE } from '../ops/ro-stack/command-table.mjs';
import { buildPlayerWorldMapProjection, createPlayerWorldMapAvailability } from '../ops/ro-stack/persistent-agent/player-world-map-projection.mjs';
import { VIEW_SPOTS, sceneOf, viewRow } from '../ops/ro-stack/view-spots.mjs';

const root = join(import.meta.dirname, '..');
const read = file => readFileSync(join(root, file), 'utf8').replaceAll('\r\n', '\n');
const dashboard = read('ops/ro-stack/dashboard.mjs'), app = read('ops/ro-stack/dashboard/app.js');
const SCENES = Object.keys(VIEW_SPOTS), CODE = /g8lv_/;
const between = (text, from, to) => { const at = text.indexOf(from); assert.ok(at >= 0, from); return text.slice(at, text.indexOf(to, at + from.length)); };

test('四張圖、十一個點；代號和原圖一對一，換回來就是原圖，其他圖不變', () => {
  assert.deepEqual(SCENES, ['xmas_fild01', 'prt_fild08', 'pay_fild08', 'prt_fild05', 'yuno_fild03']);
  assert.equal(SCENES.reduce((n, scene) => n + VIEW_SPOTS[scene].spots.length, 0), 13);
  for (const scene of SCENES) assert.equal(sceneOf(VIEW_SPOTS[scene].targetMap), scene);
  for (const map of ['prontera', 'prt_fild08', '', null, undefined]) assert.equal(sceneOf(map), map);
  for (const map of ['prontera', 'g8lv_prt08', 'constructor']) assert.equal(viewRow(map), null);
});

// 真的 mapRow：從 dashboard.mjs 取出來跑
const mapRow = vm.runInNewContext(`(${between(dashboard, '(kind, mapId) => (kind === \'view\' ? viewRow', ',\n  farmProfile')})`,
  { viewRow, playerWorldMapProjection: { farmRows: new Map(SCENES.map(map => [map, { map }])), townRows: new Map([['prontera', { map: 'prontera', landing: { x: 156, y: 191 } }], ['prt_fild05', { map: 'prt_fild05', landing: { x: 274, y: 243 } }]]) } }); // prt_fild05 同時是城鎮目的地
async function press(id, mapId, view = false) {
  let sent = null;
  const admission = createCommandAdmission({ mapRow, farmProfile: async () => ({}), currentRevision: () => 7,
    capabilities: { read: () => ({ controller: 'SERVER_AGENT', rolloutAllowed: true }) },
    enqueue: async (account, charId, body, payload) => { sent = payload; return { commandId: body.commandId }; },
    refuse: (status, code) => Object.assign(new Error(code), { status }) });
  const commandId = '11111111-1111-4111-8111-111111111111';
  await admission.admitCommandRow(COMMAND_TABLE.find(row => row.id === id), { accountId: 1, characterId: 2 }, { mapId, commandId, requestId: commandId, ...(view && { view: true }) });
  return sent;
}

test('去看看送觀賞圖的代號和第一個點；一般城鎮、按狩獵都還是原來的圖', async () => {
  for (const scene of SCENES) {
    const sent = await press('travel.town', scene, true), { targetMap, spots: [at] } = VIEW_SPOTS[scene];
    assert.deepEqual([sent.targetMap, sent.kind, sent.anchorX, sent.anchorY], [targetMap, 'town', at.x, at.y]);
    assert.deepEqual([(await press('hunt.target', scene)).targetMap, (await press('hunt.target', scene)).kind], [scene, 'farm']);
  }
  assert.deepEqual([(await press('travel.town', 'prontera')).targetMap, (await press('travel.town', 'prontera')).anchorX], ['prontera', 156]);
  assert.deepEqual([(await press('travel.town', 'prt_fild05')).targetMap, (await press('travel.town', 'prt_fild05')).anchorX], ['prt_fild05', 274], '沒說要去觀賞區就是原本的城鎮目的地');
});

test('代號不能從網頁直接指定，沒有觀賞區的野外圖也不能當城鎮去', async () => {
  for (const map of ['g8lv_prt08', 'prt_fild01']) for (const view of [true, false]) await assert.rejects(press('travel.town', map, view), { message: 'WORLD_MAP_DESTINATION_UNAVAILABLE' });
  for (const [map, view] of [['prt_fild08', false], ['prontera', true]]) await assert.rejects(press('travel.town', map, view), { message: 'WORLD_MAP_DESTINATION_UNAVAILABLE' }, `${map} 不靠名字猜`);
  await assert.rejects(press('hunt.target', 'g8lv_prt08'), { message: 'WORLD_MAP_DESTINATION_UNAVAILABLE' });
  assert.equal(mapRow('farm', 'zz_none'), null);
  const bare = vm.runInNewContext(`(${mapRow})`, { viewRow, playerWorldMapProjection: { farmRows: new Map(), townRows: new Map() } });
  assert.equal(bare('farm', 'prt_fild08'), null, '狩獵清單沒有的圖，不能借觀賞區那一列去狩獵');
});

// 真的產生器建的那一欄（其餘輸入空的）
const { viewRows } = buildPlayerWorldMapProjection({ mapInfo: { maps: {}, worldMap: { regions: [] } }, catalog: new Map(), mapCache: new Map(), townFlagMaps: new Set(), sourceIndex: { maps: [] }, savedPointSources: [] });
const farmRow = map => ({ map, name: `${map} 的中文名`, kind: 'farm', minLevel: 1 });
const availability = (map, { availableAt = 0, fresh = true } = {}) => createPlayerWorldMapAvailability({ worldMapTownFlagMaps: new Set(['prontera']),
  playerWorldMapProjection: { farmRows: new Map(SCENES.map(scene => [scene, farmRow(scene)])), townRows: new Map([['prontera', { map: 'prontera', name: '普隆德拉', kind: 'town' }]]), viewRows },
  pushReadModel: { snapshot: () => ({ baseLevel: 50, zeny: 0, teleportAvailableAt: availableAt }), savePoint: () => null },
  readPersistentAgentLiveStatusView: async () => ({ fresh, map, x: 1, y: 1, agentMode: 'PERSISTENT_IDLE' }), sql: async () => '' })({ accountId: 1, characterId: 2 });

test('目的地清單：觀賞區自成一欄、不混進城鎮，沒有代號；人在同一張野外圖也能去，冷卻中照說', async () => {
  const at = await availability('prt_fild08');
  assert.deepEqual(at.viewSpots.map(row => [row.map, row.name, row.buttonState, row.cost]), SCENES.map(scene => [scene, `${scene} 的中文名`, 'AVAILABLE', 0]));
  assert.deepEqual(at.towns.map(row => row.map), ['prontera']);
  assert.doesNotMatch(JSON.stringify(at), CODE);
  assert.equal(at.maps.find(row => row.map === 'prt_fild08').buttonState, 'AVAILABLE', '在觀賞區按「在這裡附近狩獵」按得下去');
  const cooling = (await availability('prt_fild08', { availableAt: Math.floor(Date.now() / 1000) + 40 })).viewSpots[0];
  assert.equal(cooling.buttonState, 'WORLD_MAP_TELEPORT_COOLDOWN');
  assert.ok(cooling.cooldownRemaining > 30);
  assert.equal((await availability('prt_fild08', { fresh: false })).viewSpots[0].buttonState, 'PLAYER_STATE_UNAVAILABLE');
});

test('瀏覽器拿得到的檔案沒有代號；直接讀資料庫地圖名的兩處都換回原圖名', () => {
  const dir = join(root, 'ops/ro-stack/dashboard');
  const leaked = readdirSync(dir, { recursive: true }).filter(file => /\.(m?js|html|css|json)$/.test(file) && CODE.test(readFileSync(join(dir, file), 'utf8')));
  assert.deepEqual(leaked, []);
  assert.match(between(dashboard, 'async function queryCharacter(', '\n}\n'), /map: sceneOf\(row\[23\]\)/);
  assert.match(between(read('ops/ro-stack/admin-roster.mjs'), 'async function listAdminCharacters(', 'PK-N5 1a'), /r\[7\] = sceneOf\(r\[7\]\)/);
});

function page() {
  const element = () => { const classes = new Set(['hidden']); return { textContent: '', focus() {}, classList: { add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c) } }; };
  const elements = new Map(), arrived = [], posted = [], waiters = new Set();
  const $ = id => { if (!elements.has(id)) elements.set(id, element()); return elements.get(id); };
  const context = vm.createContext({ $, console, waiters, posted, player: { currentMap: 'prt_fild08' }, odinExplore: null, odinDamageView: null, odinRblStage: null, odinExploreField: null,
    settlePushedStateWaiters: () => { for (const check of [...waiters]) check(); },
    document: { activeElement: null }, crypto: { randomUUID: () => 'u1' }, clearInterval() {}, worldMapCooldownTimer: null,
    lastState: { character: { charId: 2 }, derived: {} }, supplyTravelRefused: () => false, prepareWorldMapTravelFilm() {}, showWorldMapNotice() {},
    CommandTracking: { scope: () => ({ signal: new AbortController().signal, abort() {} }) }, worldMapTravelLifetime: { signal: null },
    appCommandScope: () => ({ isCurrent: () => true }), deliverAppCommand() {}, settleWorldMapPressFailure: error => { throw error; },
    farmMapAvailabilityData: { towns: [{ map: 'prontera', name: '普隆德拉', buttonState: 'AVAILABLE' }, { map: 'prt_fild05', name: '普隆德拉西門外', kind: 'town', buttonState: 'AVAILABLE' }], viewSpots: [{ map: 'prt_fild08', name: '普隆德拉原野', kind: 'view', buttonState: 'AVAILABLE' }, { map: 'prt_fild05', name: '普隆德拉西門外', kind: 'view', buttonState: 'AVAILABLE' }] },
    worldMapTravelPresentation: { state: 'MAP_PORTAL_OPEN', beginSubmission: () => true, preflightAccepted: info => arrived.push(['出發', info.name]), authoritativeArrival: (map, name) => arrived.push(['抵達', map, name]) },
    api: async (url, init) => { posted.push([url, JSON.parse(init.body).mapId, JSON.parse(init.body).view === true]); return {}; } });
  vm.runInContext(`globalThis.waitForWorldMapAuthority = predicate => new Promise(done => { const check = () => { if (predicate({ player })) { waiters.delete(check); done({ player, towns: farmMapAvailabilityData.towns }); } }; waiters.add(check); check(); });
${between(app, 'function odinExploreState(', '\n}\n')}\n}\n${between(app, 'function selectTownWorldMap(', '\nfunction supplyTravelRefused(')}`, context);
  return { context, $, arrived, posted };
}
const settle = () => new Promise(done => setTimeout(done, 5));

test('頁面：在同名的狩獵圖上按去看看，等到伺服器說站在觀賞區才算抵達，名字是中文', { timeout: 5000 }, async () => {
  const h = page();
  h.context.selectTownWorldMap('prt_fild08', true);
  assert.equal(h.$('#worldMapConfirmTitle').textContent, '前往普隆德拉原野觀賞區？抵達後可以自由走動，不會遇到怪物。');
  assert.equal(h.$('#worldMapConfirmSubmit').textContent, '去看看');
  const done = h.$('#worldMapConfirmSubmit').onclick();
  await settle();
  assert.deepEqual(h.posted, [['/api/world-map-teleport', 'prt_fild08', true]]);
  h.context.odinExploreState({ explore: { allowed: false, mapExplorable: false } });
  await settle();
  assert.deepEqual(h.arrived, [['出發', '普隆德拉原野']], '還在狩獵圖上，不能說抵達');
  h.context.odinExploreState({ explore: { allowed: false, mapExplorable: true, viewSpot: true } });
  await done;
  assert.deepEqual(h.arrived.at(-1), ['抵達', 'prt_fild08', '普隆德拉原野']);
});

test('頁面：一般城鎮的字和到站判斷不變', { timeout: 5000 }, async () => {
  const h = page();
  h.context.selectTownWorldMap('prontera');
  assert.equal(h.$('#worldMapConfirmTitle').textContent, '前往普隆德拉？抵達後回城待機。');
  assert.equal(h.$('#worldMapConfirmSubmit').textContent, '前往城鎮');
  h.context.player = { currentMap: 'prontera' };
  await h.$('#worldMapConfirmSubmit').onclick();
  assert.deepEqual(h.arrived.at(-1), ['抵達', 'prontera', '普隆德拉']);
});

test('頁面：同時是城鎮又是觀賞圖（普隆德拉西門外），去看看去觀賞區，從城鎮清單按去城鎮', { timeout: 5000 }, async () => {
  for (const [visit, text] of [[true, '去看看'], [false, '前往城鎮']]) {
    const h = page();
    h.context.selectTownWorldMap('prt_fild05', visit);
    assert.equal(h.$('#worldMapConfirmSubmit').textContent, text);
    h.$('#worldMapConfirmSubmit').onclick();
    await settle();
    assert.deepEqual(h.posted, [['/api/world-map-teleport', 'prt_fild05', visit]]);
  }
});
test('觀賞點的遠近不帶去別張圖：原廠拖完幾秒才存檔，存在重連、換圖的半路上也一樣', async () => {
  const { createViewAim } = await import('../ops/ro-stack/dashboard/odin-view-camera.mjs'), prefs = { zoom: 125, indoorZoom: 90 }, late = Promise.resolve(), world = { view: true, at: ['yuno_fild03', 74, 268], indoor: false };
  const Camera = { angle: [230, 0], angleFinal: [230, 0], zoom: 125, zoomFinal: 125, init() { this.angleFinal = [230, 0]; void late.then(() => { this.zoomFinal = world.indoor ? prefs.indoorZoom : prefs.zoom; }); } };
  const aim = createViewAim({ Camera, prefs, viewing: () => world.view, settled: () => late, place: () => world.at }), save = () => { prefs[world.indoor ? 'indoorZoom' : 'zoom'] = Camera.zoomFinal; }, load = async () => { Camera.init(); await late.then(aim.aim); };
  const go = async (view, at, indoor = false) => { aim.enter(false, { x: at[1], y: at[2] }); save(); Object.assign(world, { view, at, indoor }); await load(); };
  await go(true, ['yuno_fild03', 74, 268]); assert.equal(Camera.zoomFinal, 165); aim.touch(); aim.enter(true, { x: 74, y: 268 }); save(); await load(); save(); assert.equal(Camera.zoomFinal, 165, '重連照玩家的'); assert.equal(aim.zoomBefore, 125);
  world.view = false; aim.flag(); await late; await late; assert.deepEqual([Camera.zoomFinal, prefs.zoom], [125, 125], '離開回原本的遠近');
  world.view = true; aim.flag(); save(); await go(false, ['prontera', 150, 150]); assert.deepEqual([Camera.zoomFinal, prefs.zoom], [125, 125], '換圖');
  await go(true, ['yuno_fild03', 74, 268]); save(); await go(false, ['geffen_in', 50, 50], true); assert.deepEqual([Camera.zoomFinal, prefs.zoom], [90, 125], '室內用室內的遠近');
  await go(true, ['yuno_fild03', 74, 268]); save(); await go(true, ['prontera', 150, 150]); world.view = false; aim.flag(); assert.deepEqual([Camera.zoomFinal, prefs.zoom], [125, 125], '旗標比地圖晚到');
});
test('甲板：一上船就放平看得到天空，玩家自己轉過就照他的，下船回原本的俯視和遠近；兩張甲板都有，站位在走得到的框裡', async () => {
  const { createViewAim, DECK_CELLS, VIEW_CELLS } = await import('../ops/ro-stack/dashboard/odin-view-camera.mjs'), { DECK } = await import('../ops/ro-stack/dashboard/odin-ship-now.mjs');
  assert.deepEqual(Object.keys(DECK_CELLS).sort(), Object.values(DECK).map(d => d.scene).sort());
  for (const { scene, box: [x0, y0, x1, y1] } of Object.values(DECK)) { assert.equal(Object.hasOwn(VIEW_CELLS, scene), false, '不是觀賞圖'); for (const c of DECK_CELLS[scene]) assert.ok(c.x >= x0 && c.x <= x1 && c.y >= y0 && c.y <= y1 && c.pitch < 226, '夠平才看得到天空'); }
  const [deck] = DECK_CELLS.airplane2, prefs = { zoom: 125 }, late = Promise.resolve(), world = { at: ['yuno', 47, 244] }, Camera = { angle: [230, 0], angleFinal: [230, 0], zoom: 125, zoomFinal: 125, init() { this.angleFinal = [230, 0]; void late.then(() => { this.zoomFinal = prefs.zoom; }); } };
  const aim = createViewAim({ Camera, prefs, viewing: () => Object.hasOwn(DECK_CELLS, world.at[0]), settled: () => late, place: () => world.at }), go = async (same, at) => { aim.enter(same, { x: at[1], y: at[2] }); world.at = at; Camera.init(); await late.then(aim.aim); };
  await go(false, ['airplane2', deck.x, deck.y]); assert.deepEqual([Camera.angleFinal[0], Camera.zoomFinal], [deck.pitch, deck.zoom]);
  aim.touch(); Camera.angleFinal = [200, 90]; await go(true, ['airplane2', deck.x, deck.y]); assert.deepEqual([...Camera.angleFinal], [200, 90], '重連照玩家轉的');
  await go(false, ['izlude', 201, 56]); assert.deepEqual([Camera.angleFinal[0], Camera.zoomFinal, prefs.zoom], [230, 125, 125]);
});
