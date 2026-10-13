// IDs and request encoders come from discovery; scenarios describe the expected
// authority and client state. No Web version or fixed character slots are used.
export function commonActionDefinitions(inventory, { mutation, stateBindings, stateDeclarations, stateAfter }) {
  const definitions = [];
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
  for (const action of inventory.actions) {
    if (action.kind !== 'request' || !action.file.endsWith('/app.js')) continue;
    if (action.owner === 'waitForState') definitions.push(stateRequest(action, '角色完整狀態讀回'));
    if (action.owner === 'loadGameEntryLeanState') definitions.push(stateRequest(action, '進入遊戲狀態讀回',
      { ObservationInterest: { COMBAT_PAGE: 'COMBAT_PAGE' }, latencyTrace: null }));
    if (['/api/world-map-teleport', '/api/grind-target'].includes(action.endpoint)) {
      const mapId = action.endpoint === '/api/grind-target' ? 'prt_fild08' : 'prontera';
      const definition = mutation(action, action.endpoint === '/api/grind-target' ? '小地圖選擇掛機目的地' : '世界地圖移動到城鎮',
        { mapId }, { mapId }, { character: { ...stateAfter().character, map: mapId }, derived: {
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
