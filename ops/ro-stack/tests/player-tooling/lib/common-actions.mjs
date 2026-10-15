// IDs and request encoders come from discovery; scenarios describe the expected
// authority and client state. No Web version or fixed character slots are used.
import { randomUUID } from 'node:crypto';
export function commonActionDefinitions(inventory, { mutation, stateBindings, stateDeclarations, stateAfter }) {
  const definitions = [];
  const syntheticPassword = randomUUID();
  const entryCharacter = { charId: 1, name: 'fixture', classId: 0, baseLevel: 30, jobLevel: 10,
    baseExp: 0, jobExp: 0, zeny: 100, str: 2, agi: 1, vit: 1, int: 1, dex: 1, luk: 1,
    hp: 600, maxHp: 1000, sp: 40, maxSp: 40, map: 'prt_fild08', x: 12, y: 34 };
  const entrySession = { account: { accountId: 1, username: 'fixture', characterId: 1, characterName: 'fixture' },
    character: entryCharacter, equipment: [] };
  const entry = (action, callback = null) => ({ actionId: action.id, sourceHash: action.sourceHash,
    status: 'READY', name: callback ? '登入表單及session角色讀回' : 'session與健康讀回及角色選擇', group: 'login',
    declarations: ['enter', 'readLoginHealth', 'show', 'hydrateCharacterSelectionEquipment'],
    bindings: { authenticated: false, accountCredentials: {}, characterAutonomyEligible: false, characterReleaseUsed: false,
      gameEntryBootstrap: null, characterShowcase: { equipment: [] }, jobNames: { 0: '初心者' }, releaseReauthVerified: false,
      window: {}, sessionStorage: { getItem: () => null }, latencyTrace: null,
      noops: ['applyObservationPolicy', 'applyWebExperienceTelemetry', 'syncSupportDebugBanner', 'syncDiscordUi', 'syncGoogleUi',
        'restartWebActivityHeartbeat', 'applyCombatStreamState', 'setAuthLoading', 'setMusicContext', 'renderCharacterSelectionSummary',
        'setCharacterSelectState', 'loadAccountAudio', 'scheduleGameplayModuleWarmup', 'paintRankingCharacter',
        'persistRememberedAccount', 'completeLatencyInteraction'],
      fixedReturns: { oauthReturnNotice: null, prepareCharacterSelectionCore: null, beginLatencyInteraction: null },
      selectors: Object.fromEntries(['#loginServerStatus', '#characterAutonomyNotice', '#selectPaperdoll', '#selectCharacterName',
        '#selectCharacterMeta', '#selectCharacterLevel', '#characterSelectError', '#authError', '#loginSubmit',
        '#auth', '#loginForm', '#characterForm', '#characterSelectForm', '#game', '#username', '#password'].map(selector =>
        [selector, { id: selector.slice(1), classes: ['hidden'], value: selector === '#username' ? 'fixture' : syntheticPassword }])) },
    ...(callback ? { callbackSource: callback, inputEvent: { preventDefault() {} }, authority: 'READBACK',
      authoritativeReadback: entrySession } : { executeExpression: 'enter()' }),
    exchanges: [ ...(callback ? [{ request: { url: '/api/account', method: 'POST', body: { username: 'fixture', password: syntheticPassword } },
      response: { account: { accountId: 1 } } }] : []),
    { request: { url: '/api/session?view=entry', method: 'GET', body: null }, response: entrySession },
    { request: { url: '/api/health', method: 'GET', body: null }, response: { ok: true } },
    { request: { url: '/api/session?view=equipment', method: 'GET', body: null }, response: entrySession }],
    stateChecks: [{ expression: 'authenticated', equals: true }, { expression: 'gameEntryBootstrap.character.charId', equals: 1 },
      { expression: 'gameEntryBootstrap.derived.hp', equals: 600 }, { expression: "$('#selectCharacterName').textContent", equals: 'fixture' },
      { expression: "$('#characterSelectForm').classList.contains('hidden')", equals: false },
      ...(callback ? [{ expression: "$('#loginSubmit').disabled", equals: false }] : [])] });
  const stateRequest = (action, name, bindings = {}, extra = {}) => ({
    actionId: action.id, sourceHash: action.sourceHash, status: 'READY', name,
    bindings: { ...stateBindings(), ...bindings }, declarations: stateDeclarations,
    expectedRequest: { url: action.owner === 'waitForState' ? '/api/state' :
      '/api/state?view=entry&interest=COMBAT_PAGE', method: 'GET', body: null },
    expectedResponse: stateAfter(extra), updateFunction: 'applyGameEntryLeanState',
    updateArguments: 'normalizeGameEntryState(__response)',
    stateChecks: [{ expression: 'lastState.character.charId', equals: 1 },
      { expression: 'lastState.derived.domainRevisions.inventory', equals: 11 }],
  });
  const tabAction = inventory.actions.find(a => a.kind === 'interaction' && a.event === 'click' &&
    a.file.endsWith('/app.js') && a.callbackSource?.includes("querySelectorAll('[data-tab],.panel')"));
  if (tabAction) for (const tab of ['inventory', 'equipment', 'skills', 'hunt']) {
    const bindings = stateBindings();
    Object.assign(bindings, { authenticated: true, taskCommandPendingUntil: 0, lastQuestFullRevision: null,
      inventoryItems: [], stateRefreshInFlight: null, stateRefreshInFlightFull: false, rankingState: { loaded: true },
      document: { visibilityState: 'visible', activeElement: null }, window: {}, loadSkillTrees: async () => {} });
    bindings.noops.push('playCombatSound', 'reportWebPresence', 'restartCombatDelivery', 'restartStatePolling',
      'mountCharacterConfigEditor', 'syncAdminSurfaceLink', 'setCharacter', 'renderOnboarding', 'renderJobQuest', 'renderEden',
      'setEquipment', 'setServices', 'setLoot', 'setSupplyCycle', 'syncGrindTargetSummary', 'applyControllerUi', 'renderInventory',
      'completeLatencyInteraction');
    Object.assign(bindings.fixedReturns, { beginLatencyInteraction: null, combatStreamAvailable: false });
    for (const selector of ['#tab', '#inventory', '#equipment', '#skills', '#hunt', '#worldMapOverlay', '#inventoryTotal',
      '#kills', '#deaths', '#baseExpGained', '#jobExpGained', '#duration', '#worldLamp', '#chatInput'])
      bindings.selectors[selector] = { classes: selector === '#worldMapOverlay' ? ['hidden'] : [], dataset: {} };
    bindings.selectors['#game'].classes = [];
    const response = { ...stateAfter(), startedAt: Date.now(), running: false, kills: 0, deaths: 0, baseExpGained: 0, jobExpGained: 0 };
    const interest = tab === 'hunt' ? 'COMBAT_PAGE' : 'INVENTORY_PAGE';
    const exchanges = tab === 'hunt' ? [] : [
      { request: { url: `/api/state?view=full&interest=${interest}`, method: 'GET', body: null }, response },
      { request: { url: '/api/ro/agents/1/controller', method: 'GET', body: null }, response: { available: true, revision: 11 } }];
    definitions.push({ actionId: tabAction.id, sourceHash: tabAction.sourceHash, status: 'READY', name: `玩家頁籤 ${tab}`, group: 'navigation',
      declarations: [...stateDeclarations, 'ObservationInterest', 'currentWebInterest', 'refresh', 'refreshOnce', 'taskInProgress',
        'duration', 'optimisticItemActions', 'setInventory', 'syncControllerStatus'], bindings,
      initialize: `const button=$('#tab'); button.dataset.tab='${tab}';
        document.querySelectorAll=()=>[button,$('#inventory'),$('#equipment'),$('#skills'),$('#hunt')];
        document.querySelector=()=>button;`, exchanges,
      stateChecks: [{ expression: `$('#${tab}').classList.contains('active')`, equals: true },
        { expression: 'currentWebInterest()', equals: interest },
        ...(tab === 'hunt' ? [] : [{ expression: 'inventoryItems[0].inventoryGeneration', equals: 8 },
          { expression: "$('#inventoryTotal').textContent", equals: '1 種' }, { expression: 'controllerState.revision', equals: 11 }])],
      evidenceLimit: '頁籤本機呈現及權威狀態投影；presence／音效／DOM繪製與其他排程另列未涵蓋' });
  }
  for (const action of inventory.actions) {
    if (action.kind !== 'request' || !action.file.endsWith('/app.js')) continue;
    if (['enter', 'readLoginHealth', 'hydrateCharacterSelectionEquipment'].includes(action.owner)) definitions.push(entry(action));
    if (action.endpoint === '/api/account' && action.method === 'POST') {
      const callback = inventory.actions.find(a => a.kind === 'interaction' && a.target === "$('#loginForm')" && a.event === 'submit');
      if (callback?.callbackSource) {
        definitions.push(entry(action, callback.callbackSource), { ...entry(callback, callback.callbackSource), name: '登入表單真實submit回呼' });
      }
    }
    if (action.owner === 'waitForState') definitions.push(stateRequest(action, '角色完整狀態讀回'));
    if (action.owner === 'loadGameEntryLeanState') definitions.push(stateRequest(action, '進入遊戲狀態讀回',
      { ObservationInterest: { COMBAT_PAGE: 'COMBAT_PAGE' }, latencyTrace: null }));
    if (['/api/world-map-teleport', '/api/grind-target'].includes(action.endpoint)) {
      const mapId = action.endpoint === '/api/grind-target' ? 'prt_fild08' : 'prontera';
      const requestId = stateBindings().fixedReturns['crypto.randomUUID'];
      const definition = mutation(action, action.endpoint === '/api/grind-target' ? '小地圖選擇掛機目的地' : '世界地圖移動到城鎮',
        { mapId, requestId }, { mapId }, { character: { ...stateAfter().character, map: mapId }, derived: {
          ...stateAfter().derived, playerMap: mapId, playerX: 12, playerY: 34, domainRevisions: { inventory: 11, position: 11 } } });
      definition.stateChecks.push({ expression: 'lastState.character.map', equals: mapId });
      definitions.push(definition);
    }
    if (action.owner === 'postOwnership') for (const operation of ['claim_agent', 'start_farm', 'stop_farm']) {
      const definition = mutation(action, `角色控制 ${operation}`, { action: operation, expectedRevision: 10 },
        { id: 1, action: operation, controllerState: { revision: 10 } });
      definition.expectedRequest.url = '/api/ro/agents/1/ownership/commands';
      definitions.push(definition);
    }
    if (action.owner === 'postAutomation') for (const operation of ['start', 'stop'])
      definitions.push(mutation(action, `自動操作 ${operation}`, { action: operation },
        { action: operation, latencyTrace: null }));
    if (action.owner === 'pollSocial') {
      const response = { events: [{ commandId: 'chat-1', type: 'chat', sender: 'fixture', channel: 'public', message: 'hello', own: true }], reset: false };
      definitions.push({ actionId: action.id, sourceHash: action.sourceHash, status: 'READY', name: '聊天接收與伺服器確認事件',
        declarations: ['renderSocialDelta', 'isInternalChatEvent', 'pendingChatKey'],
        bindings: { query: '', socialEvents: [], pendingChatRows: new Map(), currentCharacterName: 'fixture',
          fixedReturns: { socialNode: { dataset: {} } }, noops: ['applyChatFilter'],
          selectors: { '#chatFeed': { memoryChildren: true, childElementCount: 0, scrollHeight: 0 }, '#chatStatus': {} } },
        expectedRequest: { url: '/api/social', method: 'GET', body: null }, expectedResponse: response,
        updateFunction: 'renderSocialDelta', updateArguments: '__response.events,__response.reset',
        stateChecks: [{ expression: 'socialEvents[0].commandId', equals: 'chat-1' },
          { expression: "$('#chatFeed').childElementCount", equals: 1 },
          { expression: "$('#chatStatus').textContent", equals: '遊戲伺服器已確認送出。' }] });
    }
    if (action.endpoint === '/api/social' && action.argumentSource?.join('').includes("action: 'chat'")) {
      const d = mutation(action, '隊伍頻道聊天訊號及讀回',
        { action: 'chat', channel: 'party', message: 'fixture', commandId: '12345678-1234-4123-8123-123456789012' },
        { channel: 'party', message: 'fixture', commandId: '12345678-1234-4123-8123-123456789012' });
      definitions.push(d);
    }
    if (action.owner === 'loadFarmMapAvailability') {
      const response = { maps: [{ map: 'prt_fild08', farmSelectionAvailable: true }], towns: [],
        worldMap: { regions: [], maps: { prt_fild08: { normalMonsterCount: 10 } } } };
      definitions.push({ actionId: action.id, sourceHash: action.sourceHash, status: 'READY', name: '小地圖開放資料原始fetch解析',
        executeFunction: 'loadFarmMapAvailability', declarations: ['loadFarmMapAvailability'],
        bindings: { farmMapAvailabilityData: null, farmMapAvailabilityPromise: null, farmMapAvailabilityLoadedAt: 0 },
        expectedRequest: { url: '/api/farm-map-availability', method: 'GET', body: null }, expectedResponse: response,
        stateChecks: [{ expression: 'farmMapAvailabilityData.maps[0].farmSelectionAvailable', equals: true },
          { expression: 'farmMapAvailabilityLoadedAt > 0', equals: true }] });
    }
    if (action.endpoint === '/api/supply-cycle') {
      const interaction = inventory.actions.find(a => a.kind === 'interaction' && a.target === "$('#supplyForm')" && a.event === 'submit');
      if (!interaction?.callbackSource) continue;
      const settings = { enabled: true, returnWeight: 68, store: true, sell: true, buy: true, redPotionMin: 20, redPotionMax: 100, rules: [] };
      const definition = { sourceHash: action.sourceHash, actionId: action.id, status: 'READY',
        name: '補給設定送出及按鈕finally恢復', callbackSource: interaction.callbackSource,
        declarations: [], authority: 'READBACK', authoritativeReadback: { supplyCycle: settings },
        bindings: { supplyCycleSettings: null, supplyRuleSignature: 'old', noops: ['refresh'],
          document: { querySelectorAll: () => [] }, selectors: {
            '#saveSupply': { disabled: false }, '#supplyNotice': {}, '#supplyEnabled': { checked: true },
            '#supplyWeight': { value: '68' }, '#supplyStore': { checked: true }, '#supplySell': { checked: true },
            '#supplyBuy': { checked: true }, '#redPotionMin': { value: '20' }, '#redPotionMax': { value: '100' } } },
        inputEvent: { preventDefault() {} },
        expectedRequest: { url: '/api/supply-cycle', method: 'POST', body: settings },
        expectedResponse: { supplyCycle: settings },
        stateChecks: [{ expression: 'supplyCycleSettings', equals: settings },
          { expression: "$('#saveSupply').disabled", equals: false },
          { expression: 'supplyRuleSignature', equals: '' }],
      };
      definitions.push(definition, { ...definition, actionId: interaction.id, sourceHash: interaction.sourceHash,
        name: '補給表單真實submit回呼' });
    }
  }
  // Replay actual authoritative phase labels, including both outward and return legs.
  // This is client projection evidence, never a simulated Native supply success.
  const stateAction = inventory.actions.find(a => a.kind === 'request' && a.owner === 'waitForState');
  if (stateAction) for (const [phase, stage, label] of [
    ['SUPPLY', 'mapRoute', '補給中'], ['SUPPLY', 'buyAuto', '補給中'],
    ['RETURN_TO_FARM', 'route', '返回練功地圖'], ['AUTO_FARM', null, '掛機循環待命'],
  ]) {
    const definition = stateRequest(stateAction, `HP60補給往返投影 ${phase}/${stage ?? 'idle'}`, {},
      { supplyCycle: { enabled: true }, derived: { ...stateAfter().derived,
        runtimePhase: phase, supplyCycle: { stage }, domainRevisions: { inventory: 11 } } });
    definition.declarations = [...stateDeclarations, 'setSupplyCycle', 'supplyPhaseLabels', 'supplyStageLabels'];
    definition.bindings.selectors['#supplyStage'] = {};
    definition.projectionFunction = 'setSupplyCycle';
    definition.projectionArguments = '__response.supplyCycle,__response.derived,[]';
    definition.stateChecks.push({ expression: "$('#supplyStage').textContent", equals: label });
    definitions.push(definition);
  }
  return definitions;
}
