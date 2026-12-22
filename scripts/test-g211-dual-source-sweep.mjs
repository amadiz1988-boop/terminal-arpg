// G8L-211 雙來源掃蕩（使用者 12/01）：網頁顯示只讀 Native 推送值，沒有權威值就顯示未知／未設定，不回退別筆值。
// 同 #697（test-g211-farm-target-authoritative.mjs）：真函式切片放進 vm，舊來源（DB／Web 快取）放壞值，驗證畫面只吃 Native。
// DS_ROOT 可指向變異副本（內含 ops/ro-stack/…）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { playerPageSource } from './lib/player-page-source.mjs';

const here = fileURLToPath(new URL('..', import.meta.url));
const root = process.env.DS_ROOT ? resolve(process.env.DS_ROOT) : here;
const stack = join(root, 'ops/ro-stack');
const read = file => readFileSync(join(stack, file), 'utf8').replaceAll('\r\n', '\n');
const dash = read('dashboard.mjs');
const app = playerPageSource().replaceAll('\r\n', '\n');
const { worldMapTeleportDecision, worldMapTeleportCost } =
  await import(pathToFileURL(join(here, 'ops/ro-stack/persistent-agent/world-map-teleport-policy.mjs')));
const { projectNativeFarmStats } = await import(pathToFileURL(join(stack, 'web-observation.mjs')) + (process.env.DS_ROOT ? `?r=${Date.now()}` : ''));

const between = (text, a, b) => {
  const i = text.indexOf(a), j = text.indexOf(b, i + a.length);
  assert.ok(i >= 0 && j > i, `source boundary: ${a}`);
  return text.slice(i, j);
};
const fn = (name) => {
  const start = app.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `app.js 缺 ${name}`);
  return app.slice(start, app.indexOf('\n}', start) + 2);
};

// ---- 1/2 世界地圖：儲存據點、等級、Zeny 只讀 Native ----
const availabilitySource = between(read('persistent-agent/player-world-map-projection.mjs'), 'async function playerWorldMapAvailability(', '\n  return playerWorldMapAvailability;');
const townRow = { map: 'g8l_hub', name: '世界樹', kind: 'town', minLevel: 1 };
const farmRow = { map: 'moc_fild01', name: '田野', kind: 'farm', minLevel: 30 };
function availability({ push, savePoint, cooldown = '0', db = '10	100	%C	prontera	150	33', live = { fresh: true, map: 'prontera', zeny: 1, phase: 'IDLE', x: 1, y: 1 } }) {
  const queries = [];
  const get = vm.runInNewContext(availabilitySource + '\nplayerWorldMapAvailability', {
    // DB 放舊壞值：10 級、100 Zeny、存檔點 prontera（autosave 才寫的舊 char 表）。冷卻是 Native 寫在 char_reg_num 的值。
    sql: async text => { queries.push(text); return /save_map/.test(text) ? db.replace('%C', cooldown) : cooldown; },
    readPersistentAgentLiveStatusView: async () => live,
    pushReadModel: { snapshot: () => push, savePoint: () => savePoint },
    worldMapTownFlagMaps: new Set(['prontera']), worldMapTeleportDecision, worldMapTeleportCost,
    playerWorldMapProjection: { farmRows: new Map([[farmRow.map, farmRow]]), townRows: new Map([[townRow.map, townRow]]),
      worldMap: {}, destinationList: [] },
    Date, Number, String, Math,
  });
  return get({ accountId: 1, characterId: 7 }).then(result => ({ result, queries }));
}
const NATIVE = { baseLevel: 50, zeny: 5_000_000, map: 'prontera' };
const SAVE = { map: 'g8l_hub', x: 200, y: 170 };

test('儲存據點：Native authoritativeSavePoint 為準，DB save_map(prontera) 不介入', async () => {
  const { result } = await availability({ push: NATIVE, savePoint: SAVE });
  assert.equal(result.player.savedTown?.map, 'g8l_hub');
  assert.equal(result.player.savedTownSetupRequired, false);
  assert.equal(result.towns[0].saveAvailable, true);
});

test('沒有 Native 儲存據點：顯示未設定，不借 DB 的存檔點', async () => {
  const { result } = await availability({ push: NATIVE, savePoint: null, db: '10	100	%C	g8l_hub	200	170' });
  assert.equal(result.player.savedTown, null);
  assert.equal(result.player.savedTownSetupRequired, true);
});

test('等級門檻與 Zeny：用推送 lv／zeny，DB 的 10 級／100 Zeny 與 DB 匯出列的 zeny 都不介入', async () => {
  const { result } = await availability({ push: NATIVE, savePoint: SAVE });
  assert.equal(result.player.baseLevel, 50);
  assert.equal(result.player.zeny, 5_000_000);
  assert.equal(result.maps[0].buttonState, 'AVAILABLE', '50 級可去 30 級圖（DB 舊值 10 級會擋）');
  assert.equal(result.maps[0].currentZeny, 5_000_000);
});

test('Native 等級低於門檻照擋，DB 的高等級不救', async () => {
  const { result } = await availability({ push: { ...NATIVE, baseLevel: 12 }, savePoint: SAVE, db: '90	9000000	%C	g8l_hub	200	170' });
  assert.equal(result.maps[0].buttonState, 'LEVEL_TOO_LOW');
});

test('沒有 Native 推送：等級／Zeny 為未知，按鈕不可用，不回退 DB', async () => {
  const { result } = await availability({ push: null, savePoint: null });
  assert.equal(result.player.baseLevel, null);
  assert.equal(result.player.zeny, null);
  assert.equal(result.maps[0].buttonState, 'PLAYER_STATE_UNAVAILABLE');
});

test('推送缺 lv（null／0 之外的缺值）不被 Number(null)=0 當成 0 級或 0 Zeny', async () => {
  const { result } = await availability({ push: { map: 'prontera', baseLevel: null, zeny: undefined }, savePoint: SAVE });
  assert.equal(result.player.baseLevel, null);
  assert.equal(result.player.zeny, null);
});

// PK-N6（D31 授權）：原「缺口：冷卻」改正向驗證——Native 推冷卻到期（f.tpAt）後 0 句 SQL；舊 Native 沒帶時仍只讀這一欄。
test('冷卻：Native 推送到期時間為準，0 句 SQL；DB 的到期時間不介入', async () => {
  const { queries, result } = await availability({ push: { ...NATIVE, teleportAvailableAt: Math.floor(Date.now() / 1000) + 40 },
    savePoint: SAVE, cooldown: '0' });
  assert.equal(queries.length, 0);
  assert.equal(result.maps[0].buttonState, 'WORLD_MAP_TELEPORT_COOLDOWN');
});
test('冷卻：舊 Native 沒帶 tpAt，僅此一欄讀 char_reg_num 一次，且不選 DB 的等級／Zeny／存檔點', async () => {
  const { queries, result } = await availability({ push: NATIVE, savePoint: SAVE, cooldown: String(Math.floor(Date.now() / 1000) + 40) });
  assert.equal(queries.length, 1);
  assert.match(queries[0], /world_teleport_available_at/);
  assert.doesNotMatch(queries[0], /base_level|c\.zeny|save_map|save_x|save_y/);
  assert.equal(result.maps[0].buttonState, 'WORLD_MAP_TELEPORT_COOLDOWN');
});

// ---- 3 BGM ----
test('BGM：地圖以 lastState.derived.map 為準，不用開世界地圖時的快取 currentMap', () => {
  const c = vm.createContext({ lastState: { derived: { map: 'gef_dun01' } }, farmMapAvailabilityData: { player: { currentMap: 'prontera' } } });
  vm.runInContext(fn('musicMapContext') + '\nglobalThis.r = musicMapContext();', c);
  assert.equal(c.r, 'gef_dun01');
  c.lastState = { derived: {} };
  vm.runInContext('globalThis.r = musicMapContext();', c);
  assert.equal(c.r, undefined, '沒有 Native 地圖就不選曲');
  assert.doesNotMatch(app, /setMusicContext\([^;\n]*farmMapAvailabilityData/, '呼叫 setMusicContext 不得再帶 availability 快取');
  assert.doesNotMatch(app, /resumeBgm:[^\n]*farmMapAvailabilityData/);
});

// ---- 4 其他回退別筆值 ----
test('charId：進場角色只看 bootstrap，不借上一個角色的 lastState', () => {
  const c = vm.createContext({ gameEntryBootstrap: null, lastState: { character: { charId: 9 } } });
  vm.runInContext(fn('entryCharacterId') + '\nglobalThis.r = entryCharacterId();', c);
  assert.equal(c.r, 0);
  c.gameEntryBootstrap = { character: { charId: 7 } };
  vm.runInContext('globalThis.r = entryCharacterId();', c);
  assert.equal(c.r, 7);
  assert.doesNotMatch(app, /characterResetCharId = Number\([^;\n]*lastState/);
});

test('伺服器 character.baseLevel／jobLevel 只用推送值，不回退 OpenKore log 的 liveBase／liveJob', () => {
  assert.doesNotMatch(dash, /derived\.baseLevel \?\? (?:session\.projection\.)?liveBase/);
  assert.doesNotMatch(dash, /derived\.jobLevel \?\? (?:session\.projection\.)?liveJob/);
});

// ---- 6 潛在：舊 OpenKore log 的掉落／擊殺／死亡／經驗／開始時間 ----
const LOG = { kills: 99, deaths: 3, items: [{ name: '舊 log 的紅色藥水', amount: 5 }], baseExpGained: 777, jobExpGained: 888, visitedTargetMap: true };
test('Native 角色且帳本不可用：不顯示舊 OpenKore log 的擊殺／掉落／死亡／經驗', () => {
  const out = projectNativeFarmStats(LOG, { available: false }, { serverAgentReadModel: true, runtimePhase: 'IDLE' });
  for (const key of ['kills', 'deaths', 'items', 'baseExpGained', 'jobExpGained']) assert.equal(out[key], undefined, key);
  assert.equal(out.running, false);
});
test('非 Native 角色（無 serverAgentReadModel）維持原本的 log 投影', () => {
  assert.deepEqual(projectNativeFarmStats(LOG, { available: false }, {}), LOG);
});
test('帳本可用時照舊以帳本為準', () => {
  const out = projectNativeFarmStats(LOG, { available: true, active: true, kills: 4, deaths: 0, items: [], baseExp: 0, jobExp: 0 },
    { serverAgentReadModel: true, baseExp: 10, jobExp: 5, runtimePhase: 'COMBAT' });
  assert.equal(out.kills, 4);
  assert.deepEqual(out.items, []);
});
test('開始時間：Native 角色不用 OpenKore state.json 的 startedAt 當後備', () => {
  assert.doesNotMatch(dash, /nativeFarmStartedAt\(nativeFarm, session\.startedAt\)/);
});
