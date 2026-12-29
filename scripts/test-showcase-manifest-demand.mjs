import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { setImmediate as turn } from 'node:timers/promises';
import test from 'node:test';
import vm from 'node:vm';
import { parse } from 'acorn';
import { PLAYER_PAGE_DIR, PLAYER_PAGE_FILES, playerPageSource, readPlayerPage } from './lib/player-page-source.mjs';

// G8L-211 M 包：變異掛在「錨點所在的那個頁面檔」（以前整頁只有 app.js），其餘頁面檔照 PLAYER_PAGE_FILES 順序串回整頁
const anchorFile = anchor => PLAYER_PAGE_FILES.find(name => readPlayerPage([name]).includes(anchor)) ?? 'app.js';
const source = playerPageSource();
const path = '/ro/client/showcase/manifest.json';
const manifest = { version: 'fixture', body: {}, hair: {} };
const character = { charId: 7, classId: 0, name: '測試角色' };
const noop = () => {};

function page(appSource, read, { refresh = noop, displayedCharacter = character } = {}) {
  const { body } = parse(appSource, { ecmaVersion: 'latest' });
  const names = ['applyPushed', 'applyStateBody', 'setEquipment', 'loadGameplayModules',
    'preloadCharacterShowcase', 'loadCharacterShowcase', 'loadRanking'];
  const buttons = ['lobby', 'equipment', 'rankings'].map(tab => ({ dataset: { tab }, classList: { add: noop },
    addEventListener(_event, click) { this.click = click; } }));
  const nodes = new Map();
  const $ = selector => {
    if (!nodes.has(selector)) nodes.set(selector, { classList: { add: noop }, value: '0' });
    return nodes.get(selector);
  };
  const requests = [], rigs = [], rankings = [], fallbacks = [], rankingReads = [];
  const context = vm.createContext({
    console, URLSearchParams, Object, $,
    document: { querySelectorAll: selector => selector === '[data-tab]' ? buttons : [], activeElement: null },
    window: { RoPaperdollFit: { liveCharacter: value => value, setFallbackBody: (_node, c, allowed) => fallbacks.push([c.classId, allowed]),
      loadRig: async data => { rigs.push(data.version); return { ready: displayedCharacter === character }; } } },
    readClassicAsset: async url => { requests.push(url); return read(requests.length); },
    characterShowcase: { character: displayedCharacter, equipment: [], preloadGeneration: 0 }, inventoryItems: [],
    lastState: { character: displayedCharacter, equipment: [] },
    loadCharacterSelectionAssets: noop, loadDeferredScript: noop, gameplayModulesPromise: null, petsEnabled: false,
    paperdollAsset: noop, jobNames: {}, showcaseLayersFor: () => ({}), currentShowcaseLayers: () => ({}),
    showcaseActionLabels: {}, showcaseAsset: noop, layerAnchorOffset: noop, preloadShowcaseSource: noop,
    applyShowcaseFit: noop, renderCharacterShowcase: noop,
    stateStreamSession: { isTaken: () => false }, mergeDashboardState: (last, incoming) => ({ ...last, ...incoming }),
    settlePushedStateWaiters: noop, pushApplyFailed: false, sessionStartedAt: null, sessionEndedAt: null,
    currentRunning: false, odinEyeSeen: false, taskInProgress: noop, statCommandQueue: [], optimisticItemActions: new Map(),
    mountCharacterConfigEditor: noop, syncAdminSurfaceLink: noop, renderAfkStatus: noop, syncAutomationControls: noop,
    duration: noop, setCharacter: noop, renderMinimap: noop, setMusicContext: noop, setInventory: noop,
    setSupplyCycle: noop, syncGrindTargetSummary: noop,
    currentWebInterest: () => activeTab === 'equipment' ? 'inventory' : 'lobby', ObservationInterest: { INVENTORY_PAGE: 'inventory' },
    refresh, reportWebPresence: noop, restartCombatDelivery: noop, restartStatePolling: noop,
    rankingState: {}, rankingJobIds: [0, 1], rankingSameJob: {}, captureClassicAccountScope: () => ({ isCurrent: () => true }),
    api: async url => { rankingReads.push(url); return { ranking: { entries: [character], generatedAt: null } }; },
    renderRanking: () => rankings.push(context.characterShowcase.manifest?.version),
  });
  let activeTab = 'lobby';
  const tabListener = body.find(node => appSource.startsWith("document.querySelectorAll('[data-tab]').forEach", node.start));
  const fallback = body.find(node => appSource.startsWith('const noviceFallbackAllowed =', node.start));
  const declarations = names.map(name => body.find(node => node.type === 'FunctionDeclaration' && node.id.name === name));
  vm.runInContext([...declarations, fallback, tabListener].map(node => appSource.slice(node.start, node.end)).join('\n'), context);
  return { requests, rigs, rankings, fallbacks, rankingReads, load: context.loadGameplayModules,
    selectRankingJob(job) { $('#rankingJob').value = String(job); return context.loadRanking(); },
    push() {
      assert.equal(context.applyPushed({ partial: true, kills: 1 }), true);
      assert.equal(context.pushApplyFailed, false);
    },
    open(tab) { activeTab = tab; return buttons.find(button => button.dataset.tab === tab).click(); } };
}

async function pushesDoNotRetry(appSource) {
  const view = page(appSource, () => { throw new Error('讀取逾時'); });
  // The gameplay loader and successive pushes get no showcase demand from the lobby.
  await view.load();
  for (let i = 0; i < 6; i++) { view.push(); await turn(); }
  assert.equal(view.requests.length, 0, '狀態推送與冷進遊戲不應取得隱藏展示清單');
}

test('冷進遊戲及連續六次狀態推送不抓展示清單', () => pushesDoNotRetry(source));

async function retryOnOpen(appSource) {
  const next = Promise.withResolvers();
  const view = page(appSource, count => {
    if (count === 1) throw new Error('讀取逾時');
    return next.promise;
  });
  await view.open('rankings');
  await turn();
  assert.deepEqual(view.requests, [path]);
  await view.open('lobby');
  view.push();
  await turn();
  assert.equal(view.requests.length, 1, '只回大廳及收到推送不重抓');

  await view.open('rankings');
  await turn();
  assert.equal(view.requests.length, 2, '從大廳重開排行榜可在失敗後重抓');
  await view.open('equipment');
  view.push();
  await turn();
  assert.deepEqual(view.requests, [path, path], '裝備、排行榜及推送共用在途請求');
  next.resolve(manifest);
  await turn();
  assert.equal(view.rankings.at(-1), manifest.version);
  assert.equal(view.rigs.at(-1), manifest.version);
  for (let i = 0; i < 6; i++) { view.push(); await turn(); }
  await view.open('equipment');
  await turn();
  assert.deepEqual(view.requests, [path, path], '成功後六次推送和再次開窗都沿用結果');
}

test('第一次失敗後從大廳重開展示，並共用在途及成功結果', () => retryOnOpen(source));

test('冷開裝備不等狀態讀取，清單晚到仍能恢復替代圖', async () => {
  const state = Promise.withResolvers(), asset = Promise.withResolvers();
  const view = page(source, () => asset.promise, { refresh: () => state.promise, displayedCharacter: { ...character, classId: 1 } });
  view.push();
  assert.deepEqual(view.fallbacks, [[1, false]]);
  const opening = view.open('equipment');
  assert.deepEqual(view.requests, [path], '裝備可見就讀素材，不等待狀態');
  asset.resolve(manifest);
  await turn();
  assert.deepEqual(view.fallbacks.at(-1), [1, true], '缺職業身體素材時恢復替代圖');
  state.resolve();
  await opening;
});

test('排行榜清單重試保留玩家所選職業和已載入榜單', async () => {
  const view = page(source, count => { if (count < 3) throw new Error('讀取逾時'); return manifest; });
  await view.open('rankings');
  await turn();
  await view.selectRankingJob(1);
  await view.open('lobby');
  await view.open('rankings');
  await turn();
  assert.deepEqual(view.requests, [path, path, path]);
  assert.deepEqual(view.rankingReads, ['/api/rankings?classId=0', '/api/rankings?classId=1']);
  assert.equal(view.rankings.at(-1), manifest.version);
});

for (const [name, anchor, replacement, scenario, error] of [
  ['推送重新讀取', 'else if (characterShowcase.manifest) void preloadCharacterShowcase();',
    'else void preloadCharacterShowcase();', pushesDoNotRetry, /狀態推送與冷進遊戲不應取得/],
  ['失敗後保留在途值', '.finally(() => { characterShowcase.loading = null; })',
    '', retryOnOpen, /從大廳重開排行榜可在失敗後重抓/],
]) {
  test(`變異：${name}`, async () => {
    const file = anchorFile(anchor), url = new URL(file, PLAYER_PAGE_DIR);
    url.searchParams.set('showcase-mutant', name);
    const hook = registerHooks({ load(href, context, next) {
      const result = next(href, context);
      if (href !== url.href) return result;
      const original = String(result.source);
      assert.equal(original.split(anchor).length, 2, '變異錨點必須唯一');
      return { ...result, format: 'module', source: `export default ${JSON.stringify(original.replace(anchor, replacement))}` };
    } });
    try {
      const { default: hooked } = await import(url.href);
      const mutant = PLAYER_PAGE_FILES.map(name => name === file ? hooked : readPlayerPage([name])).join('\n');
      await assert.rejects(scenario(mutant), { code: 'ERR_ASSERTION', message: error });
    } finally {
      hook.deregister();
    }
  });
}