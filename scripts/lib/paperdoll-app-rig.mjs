// G8L-211 W-LOOK: the real app.js paperdoll path under node:vm (DESIGN g211-costume-paperdoll v5 §3.2.4, §6.2 W3/W4/W5).
// Real browser files: state-delta.js, paperdoll-fit.js, item-optimistic.js, ro-asset-resolver.js, costume-sprites.js.
// Real app.js pieces (extracted by name): the merge, applyStateBody/applyPushed, setInventory/setEquipment, the showcase
// (preload, paint, rAF loop), the tab click handler, the item double-click path, character selection.
// Fakes: DOM, fetch (static files), Image, requestAnimationFrame (stepped by the test), the item-action POST.
import vm from 'node:vm';
import { app, appFunction, appSlice, createDom, createFetch, createImage, exists, read } from './look-fixtures.mjs';

// The statement `const|let name = ...;` of app.js, ended by the first `;` at bracket depth 0 (strings/templates skipped).
export function appStatement(name, optional = false) {
  const match = new RegExp(`^(?:const|let) ${name}\\b`, 'm').exec(app);
  if (!match) {
    if (optional) return '';
    throw new Error(`ANCHOR:app.js statement ${name}`);
  }
  let depth = 0;
  const stack = [];
  for (let i = match.index; i < app.length; i += 1) {
    const ch = app[i];
    if (stack.length && stack.at(-1) !== '${') {
      const quote = stack.at(-1);
      if (ch === '\\') { i += 1; continue; }
      if (quote === '`' && ch === '$' && app[i + 1] === '{') { stack.push('${'); depth += 1; i += 1; continue; }
      if (ch === quote) stack.pop();
      continue;
    }
    if (ch === '/' && app[i + 1] === '/') { i = app.indexOf('\n', i); continue; }
    if (ch === '/' && app[i + 1] === '*') { i = app.indexOf('*/', i) + 1; continue; }
    if (ch === '"' || ch === "'" || ch === '`') { stack.push(ch); continue; }
    if ('([{'.includes(ch)) depth += 1;
    else if (')]}'.includes(ch)) {
      depth -= 1;
      if (stack.at(-1) === '${' && ch === '}') stack.pop();
    } else if (ch === ';' && depth === 0) return app.slice(match.index, i + 1);
  }
  throw new Error(`ANCHOR:app.js statement ${name} has no end`);
}
const fn = (name) => appFunction(name, true);

// Elements whose `.active` the tab handler toggles: one button per tab and one panel per tab.
const TABS = ['hunt', 'equipment', 'inventory', 'rankings', 'character'];

export function createPaperdollApp({ routes = {}, manifest, catalog = {}, broken = new Set(), hold = null, stubs = {} } = {}) {
  const dom = createDom();
  const net = createFetch(routes);
  const images = createImage({ broken, hold });
  const frames = [];
  const buttons = TABS.map((tab) => Object.assign(dom.$(`[data-tab="${tab}"]`), { dataset: { tab }, listeners: {},
    addEventListener(type, listener) { this.listeners[type] = listener; } }));
  for (const tab of TABS) dom.$(`#${tab}`);
  dom.$('#hunt').classList.add('active');
  dom.$('#paperdollEquipmentVisible').checked = true;
  dom.document.querySelectorAll = (selector) => {
    if (selector === '[data-tab]') return buttons;
    if (selector === '[data-tab],.panel') return [...buttons, ...TABS.map((tab) => dom.$(`#${tab}`))];
    return [];
  };
  const documentListeners = {};
  dom.document.addEventListener = (type, listener) => { documentListeners[type] = listener; };
  const equipmentCatalog = Object.entries(catalog).map(([itemId, viewId]) => ({ itemId: Number(itemId), viewId, assetStatus: 'ready', canonicalZhHant: `裝備${itemId}` }));
  // Static files (/ro/...) go to the fake file server; /api/ro-assets is the resolver catalog.
  const fetch = (url, options) => (String(url) === '/api/ro-assets'
    ? Promise.resolve({ ok: true, status: 200, json: async () => ({ version: 'fixture', indexes: { equipment: equipmentCatalog } }) })
    : net.fetch(url, options));
  const counters = { rigLoads: 0, posts: [], renderPaperdoll: 0 };
  const quiet = { log() {}, info() {}, debug() {}, warn() {}, error() {} };
  const c = vm.createContext({
    console: quiet, structuredClone, setTimeout, clearTimeout, setImmediate, queueMicrotask, Promise, Date, Math, JSON,
    performance: { now: () => c.__now }, __now: 0,
    document: dom.document, $: dom.$, fetch, Image: images.Image,
    requestAnimationFrame: (callback) => { frames.push(callback); return frames.length; },
    cancelAnimationFrame() {},
    ResizeObserver: class { observe() {} },
    localStorage: { getItem: () => null, setItem() {} },
    Event: class { constructor(type) { this.type = type; } }, CustomEvent: class {},
    crypto: { randomUUID: () => `cmd-${counters.posts.length + 1}` },
  });
  c.window = c;
  c.globalThis = c;
  c.dispatchEvent = () => {};
  for (const file of ['state-delta.js', 'paperdoll-fit.js', 'item-optimistic.js', 'ro-asset-resolver.js', 'costume-sprites.js'])
    if (exists(`ops/ro-stack/dashboard/${file}`)) vm.runInContext(read(`ops/ro-stack/dashboard/${file}`), c, { filename: file });
  // Count rig loads (a preload that really reloads sheets: the signature changed).
  if (c.RoPaperdollFit) {
    const real = c.RoPaperdollFit;
    c.RoPaperdollFit = Object.freeze({ ...real, loadRig: (rig) => { counters.rigLoads += 1; return real.loadRig(rig); } });
  }
  // Plain globals the extracted functions read or assign (app.js top-level lets).
  Object.assign(c, {
    lastState: null, inventoryItems: [], inventoryLoading: false, optimisticItemActions: new Map(), pendingItemCommands: new Set(),
    pushedStateWaiters: new Set(), selectedCardBinId: null, selectedCardItemKey: null, selectedCardInventoryIndex: null,
    gameEntryBootstrap: null, statCommandQueue: [], lastQuestFullRevision: null, sessionStartedAt: null, sessionEndedAt: null,
    currentRunning: false, pushApplyFailed: false, inventoryItemClickTimer: null, rankingState: { loaded: true },
    nonConsumableTravelItemIds: new Set([601, 602]), jobNames: { 0: '初心者', 1: '劍士' },
    stateStreamSession: { isTaken: () => false },
    ObservationInterest: { QUEST_PAGE: 'QUEST_PAGE', INVENTORY_PAGE: 'INVENTORY_PAGE', COMBAT_PAGE: 'COMBAT_PAGE' },
    currentWebInterest: () => 'COMBAT_PAGE',
  });
  const noop = () => {};
  for (const name of ['mountCharacterConfigEditor', 'syncAdminSurfaceLink', 'setAfkStatus', 'syncAutomationControls', 'setCharacter',
    'reconcilePendingStatCommands', 'renderMinimap', 'renderOnboarding', 'renderJobQuest', 'renderEden', 'setMusicContext', 'setServices',
    'setLoot', 'setSupplyCycle', 'syncGrindTargetSummary', 'show', 'renderInventory', 'attachItemDetailData', 'playCombatSound',
    'playConfirmedJobChangeSound', 'setItemActionNotice', 'closeCardArtPreview', 'openCardMergeDialog', 'markExperienceRequest',
    'markExperienceAuthoritative', 'reportWebPresence', 'restartCombatDelivery', 'restartStatePolling', 'loadRanking', 'reportPushApplyFailure',
    'applyGameEntryBootstrap', 'resetNativeLog', 'resetCompletedQuestSection', 'activateDeferredGameImages', 'applyChatReadiness',
    'selectChatChannel', 'selectChatSendChannel', 'loadOfficialDamageAssets', 'scheduleWorldMapWarmup', 'loadSocialOnce',
    'refreshCharacterResetInfo', 'refreshPersistentLife', 'closeCombatStream'])
    c[name] = noop;
  Object.assign(c, {
    taskInProgress: () => false, afkStatusLabel: () => '掛機中', duration: () => '', equipmentTooltip: () => '裝備資訊',
    inventoryIdentityOf: (entry) => ({ itemKey: entry?.itemKey ?? '', binId: entry?.binId ?? null, inventoryIndex: entry?.inventoryIndex ?? null }),
    beginExperienceTrace: () => null, beginLatencyInteraction: () => null, settleExperienceTrace: async () => {},
    completeLatencyInteraction: async () => {}, refresh: async () => {}, loadMapInfo: async () => {}, loadSkillTrees: async () => {},
    loadGameplayModules: async () => {}, hydrateGameEntryBackground: async () => {}, loadGameEntryLeanState: async () => {},
    loadCharacterSelectionAssets: async () => {}, characterCommandMeta: () => ({ commandId: 'cmd', characterId: 7 }),
    api: async (path, options) => { counters.posts.push({ path, body: options?.body ? JSON.parse(options.body) : null }); return c.__api(path, options); },
    __api: async () => ({ ok: true }),
  }, stubs);
  // app.js pieces. Optional ones are the names W-LOOK adds (absent before it).
  const consts = ['showcaseActionLabels', 'showcaseDirectionLabels', 'showcaseCycleDuration', 'showcaseManualPauseDuration',
    'showcasePreloads', 'characterShowcase', 'bodyAsset', 'paperdollAsset', 'equipmentSlotBits', 'noviceFallbackAllowed',
    'applyShowcaseFit', 'selectionShowcase', 'selectionGeneration', 'selectionRequested'];
  const functions = ['finiteNumber', 'showcaseAsset', 'showcaseLayersFor', 'currentShowcaseLayers', 'showcaseSources', 'showcaseSignature',
    'equipmentPageShown', 'preloadShowcaseSource', 'preloadCharacterShowcase', 'layerAnchorOffset', 'paintShowcaseLayer', 'paintGarmentLayers',
    'showcasePose', 'renderCharacterShowcase', 'selectShowcaseAction', 'rotateShowcase', 'loadCharacterShowcase', 'setupCharacterShowcase',
    'renderPaperdoll', 'costumeAssetsChanged', 'lookUsesViews', 'setupCostumeSprites', 'rankingLayerAsset', 'paintRankingLayer',
    'paintRankingCharacter', 'selectionPaperdollEntry', 'preloadCharacterSelectionFrame', 'prepareCharacterSelectionCore', 'paintSelectionPaperdoll',
    'hydrateCharacterSelectionEquipment', 'clearSelectionShowcase', 'buildCharacterEntry', 'enterGame', 'setInventory', 'setEquipment',
    'applyStateBody', 'applyPushed', 'settlePushedStateWaiters', 'awaitPushed', 'inventoryMatchesIdentity', 'inventoryIdentityKey',
    'hasInventoryIdentity', 'nodeInventoryIdentity', 'selectedCardIdentity', 'equipSoundKey', 'itemEquipmentEntry', 'equippedItemEntries',
    'authoritativePositionOf', 'authoritativePositionChanged', 'sameWornItem', 'confirmItemAction', 'entryErrorMessage', 'descriptionArtOf'];
  vm.runInContext(appSlice('const characterBaseStatKeys', 'function characterCommandMeta('), c, { filename: 'app.js#merge' });
  c.reportInvalidCharacterStatPayload = noop;
  const loaded = new Set();
  for (const name of consts) {
    const statement = appStatement(name, true);
    if (statement) { vm.runInContext(statement.replace(/^(?:const|let) /, 'var '), c, { filename: `app.js#${name}` }); loaded.add(name); }
  }
  for (const name of functions) {
    const source = fn(name);
    if (source) { vm.runInContext(source, c, { filename: `app.js#${name}` }); loaded.add(name); }
  }
  // The item double click and the tab click listeners (anonymous at top level): captured by the fake document/buttons.
  vm.runInContext(appSlice("document.addEventListener('dblclick', async (event) => {", '\n});\n') + '\n});', c, { filename: 'app.js#dblclick' });
  vm.runInContext(appSlice("document.querySelectorAll('[data-tab]').forEach((button) =>", '\n);\n') + '\n);', c, { filename: 'app.js#tabs' });
  if (manifest) c.characterShowcase.manifest = manifest;
  c.setupCostumeSprites?.();
  c.setupCharacterShowcase();
  // Real delta client applying through the real applyPushed (applyStateBody + the pushed-state waiters).
  const client = c.StateDelta.createDeltaClient({ getState: () => c.lastState, apply: (partial) => c.applyPushed(partial), fullState() {}, reconnect() {} });
  let seq = 0;
  const rig = {
    c, dom, net, images, frames, buttons, counters, loaded, client, documentListeners,
    async ready() { await c.roAssetResolver?.load(); },
    full(f, cid = 7) { seq += 1; return client.handle('full', { v: 1, t: 'full', cid, epoch: 'e1', seq, f: { phase: 'IDLE', hp: [10, 10], ...f } }); },
    delta(f, cid = 7) { seq += 1; return client.handle('delta', { v: 1, t: 'delta', cid, epoch: 'e1', seq, f }); },
    click(tab) { return buttons.find((button) => button.dataset.tab === tab).listeners.click(); },
    // One animation frame at time t (ms).
    frame(t) { c.__now = t; const pending = frames.splice(0); for (const callback of pending) callback(t); return pending.length; },
    costumeFetches: () => net.calls.filter((url) => url.startsWith('/ro/client/costume/')),
    costumeImages: () => images.created.filter((image) => String(image.src).startsWith('/ro/client/costume/')),
    layer: (id) => dom.$(`#${id}`).style.backgroundImage,
  };
  return rig;
}

// A bag row in the /api/state inventory shape (what the GET body and project() give).
export const bagRow = (inventoryIndex, itemId, extra = {}) => ({ inventoryIndex, itemId, amount: 1, category: 'equipment', equipped: false,
  equipMask: 0, equipTarget: 0, itemKey: `k${inventoryIndex}`, binId: 100 + inventoryIndex, inventoryGeneration: 1, ...extra });
