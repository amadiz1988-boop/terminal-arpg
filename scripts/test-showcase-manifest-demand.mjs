import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { setImmediate as turn } from 'node:timers/promises';
import test from 'node:test';
import vm from 'node:vm';
import { parse } from 'acorn';

const app = new URL('../ops/ro-stack/dashboard/app.js', import.meta.url);
const source = readFileSync(app, 'utf8');
const path = '/ro/client/showcase/manifest.json';
const manifest = { version: 'fixture', body: {}, hair: {} };
const character = { charId: 7, classId: 0, name: '測試角色' };
const noop = () => {};

function page(appSource, read) {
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
  const requests = [], rigs = [], rankings = [];
  const context = vm.createContext({
    console, URLSearchParams, Object, $,
    document: { querySelectorAll: selector => selector === '[data-tab]' ? buttons : [], activeElement: null },
    window: { RoPaperdollFit: { liveCharacter: value => value, setFallbackBody: noop,
      loadRig: async data => { rigs.push(data.version); return { ready: true }; } } },
    readClassicAsset: async url => { requests.push(url); return read(requests.length); },
    characterShowcase: { character, equipment: [], preloadGeneration: 0 }, lastState: { character, equipment: [] },
    loadCharacterSelectionAssets: noop, loadDeferredScript: noop, gameplayModulesPromise: null, petsEnabled: false,
    noviceFallbackAllowed: () => true, paperdollAsset: noop, jobNames: {}, currentShowcaseLayers: () => ({}),
    showcaseActionLabels: {}, showcaseAsset: noop, layerAnchorOffset: noop, preloadShowcaseSource: noop,
    applyShowcaseFit: noop, renderCharacterShowcase: noop,
    stateStreamSession: { isTaken: () => false }, mergeDashboardState: (last, incoming) => ({ ...last, ...incoming }),
    settlePushedStateWaiters: noop, pushApplyFailed: false, sessionStartedAt: null, sessionEndedAt: null,
    currentRunning: false, odinEyeSeen: false, taskInProgress: noop, statCommandQueue: [], optimisticItemActions: new Map(),
    mountCharacterConfigEditor: noop, syncAdminSurfaceLink: noop, renderAfkStatus: noop, syncAutomationControls: noop,
    duration: noop, setCharacter: noop, renderMinimap: noop, setMusicContext: noop, setInventory: noop,
    setSupplyCycle: noop, syncGrindTargetSummary: noop, currentWebInterest: () => 'lobby', ObservationInterest: {},
    reportWebPresence: noop, restartCombatDelivery: noop, restartStatePolling: noop,
    rankingState: {}, rankingJobIds: [0], captureClassicAccountScope: () => ({ isCurrent: () => true }),
    api: async () => ({ ranking: { entries: [character], generatedAt: null } }),
    renderRanking: () => rankings.push(context.characterShowcase.manifest?.version),
  });
  const tabListener = body.find(node => appSource.startsWith("document.querySelectorAll('[data-tab]').forEach", node.start));
  const declarations = names.map(name => body.find(node => node.type === 'FunctionDeclaration' && node.id.name === name));
  vm.runInContext([...declarations, tabListener].map(node => appSource.slice(node.start, node.end)).join('\n'), context);
  return { requests, rigs, rankings, load: context.loadGameplayModules,
    push() {
      assert.equal(context.applyPushed({ partial: true, kills: 1 }), true);
      assert.equal(context.pushApplyFailed, false);
    },
    open: tab => buttons.find(button => button.dataset.tab === tab).click() };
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

for (const [name, anchor, replacement, scenario, error] of [
  ['推送重新讀取', 'else if (characterShowcase.manifest) void preloadCharacterShowcase();',
    'else void preloadCharacterShowcase();', pushesDoNotRetry, /狀態推送與冷進遊戲不應取得/],
  ['失敗後保留在途值', '.finally(() => { characterShowcase.loading = null; })',
    '', retryOnOpen, /從大廳重開排行榜可在失敗後重抓/],
]) {
  test(`變異：${name}`, async () => {
    const url = new URL(app);
    url.searchParams.set('showcase-mutant', name);
    const hook = registerHooks({ load(href, context, next) {
      const result = next(href, context);
      if (href !== url.href) return result;
      const original = String(result.source);
      assert.equal(original.split(anchor).length, 2, '變異錨點必須唯一');
      return { ...result, format: 'module', source: `export default ${JSON.stringify(original.replace(anchor, replacement))}` };
    } });
    try {
      const { default: mutant } = await import(url.href);
      await assert.rejects(scenario(mutant), { code: 'ERR_ASSERTION', message: error });
    } finally {
      hook.deregister();
    }
  });
}