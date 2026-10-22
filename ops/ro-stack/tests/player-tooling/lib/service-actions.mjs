// Scenario data only. Payload construction, receipt validation and projection
// run the actual Merchant/Kafra controllers from the current discovered source.
const commandId = '12345678-1234-4123-8123-123456789012';
// W2-B: the POST and the command read now sit in anonymous callbacks (callback@N) inside submit()/checkResult()/poll(); the POST is the one
// aimed at the ownership command collection, so it keeps the role name 'submit' and every other request is driven as the follow-up.
const ownerRole = action => /\/ownership\/commands$/.test(action.endpoint ?? '') ? 'submit' : action.owner;
const request = (url, body) => ({ url, method: body ? 'POST' : 'GET', body: body ?? null });
const storageSetup = `const storage = new Map(); const localStorageAdapter = {
  getItem: k => storage.get(k) ?? null, setItem: (k,v) => storage.set(k,v), removeItem: k => storage.delete(k) };`;

// Controllers read the Native command through command-wait.mjs, classify it with command-outcome.mjs and send writes
// through state-write.mjs (G8L-211).
const commandSources = ['ops/ro-stack/dashboard/reason-text.generated.mjs', 'ops/ro-stack/dashboard/command-outcome.mjs', 'ops/ro-stack/dashboard/command-wait.mjs', 'ops/ro-stack/dashboard/state-write.mjs',
  'ops/ro-stack/dashboard/http-read.mjs', 'ops/ro-stack/dashboard/command-post.mjs'];
const commandDeclarations = ['DATA', 'ReasonText', 'PROGRESS_REASONS', 'UNCERTAIN_REASONS', 'TERMINAL', 'commandOutcome', 'isNotDelivered', 'isSettled', 'COMMAND_OUTCOME_TEXT', 'TERMINAL_STATUSES', 'isTerminalCommand', 'commandResults', 'waitForCommand', 'followCommand',
  'mutation', 'stateWriteOptions', 'stateFetch', 'responseJson', 'requestResponseJson', 'readResponseJson', 'requestCommandResponseJson',
  'GENERIC_REFUSAL', 'refusalReason', 'commandAdmissionRefused'];

function definition(action, name, group, declarations, files, before, expression, exchanges, checks, extra = {}) {
  return { actionId: action.id, sourceHash: action.sourceHash, status: 'READY', name, group,
    sourceFiles: files, declarations, bindings: { before },
    initialize: storageSetup + `const subject = new ${group === 'merchant' ? 'MerchantController' : 'KafraController'}({
      request: requestJson, storage: localStorageAdapter, wait: async()=>{}, newId:()=> '${commandId}' }); subject.snapshot=before;`,
    executeExpression: expression, exchanges,
    stateChecks: checks.map(([expression, equals]) => ({ expression, equals })), ...extra };
}

function merchantDefinitions(actions) {
  const files = ['ops/ro-stack/dashboard/merchant-contract.mjs', ...commandSources, 'ops/ro-stack/dashboard/merchant-ui.mjs'];
  const declarations = [...commandDeclarations, 'integer', 'merchantCatalogIdentity', 'merchantCommandPayload', 'merchantReadbackReady', 'parseMerchantReceipt', 'captureOwner', 'pendingKey', 'requestJson', 'MerchantController'];
  const row = { itemId: 501, inventoryIndex: 2, inventoryGeneration: 8, amount: 2, unitPrice: 10, maxQuantityPerCommand: 100, category: 'popular' };
  const shop = { npcName: '#G8L_HubShop', targetMap: 'g8l_hub', shopType: 'NORMAL_ZENY', buy: [row], sell: [row] };
  const before = { charId: 1, revision: 10, inventoryGeneration: 8, zeny: 100, consistent: true, available: true,
    map: shop.targetMap, catalogScope: { accountId: 1, charId: 1, sessionScope: 'protocol-fixture', npcName: shop.npcName, targetMap: shop.targetMap },
    contentVersion: 'a'.repeat(64), categories: [{ id: 'popular' }], category: 'popular', inventory: [row], shops: [shop] };
  const state = snapshot => ({ ...snapshot, shops: [{ ...snapshot.shops[0], buy: [] }] });
  const categoryPath = '/api/merchant?category=popular&npcName=%23G8L_HubShop&targetMap=g8l_hub';
  const result = [];
  for (const action of actions.filter(a => a.kind === 'request' && a.file === files.at(-1) && a.callee === 'this.request')) {
    if (action.owner === 'refresh' || action.owner === 'selectCategory') {
      const d = definition(action, action.owner === 'refresh' ? '商店開啟與商品讀回' : '商店分類商品讀回', 'merchant', declarations, files, before,
        action.owner === 'refresh' ? 'subject.refresh()' : "subject.selectCategory('popular')",
        [...(action.owner === 'refresh' ? [{ request: request('/api/merchant?view=state'), response: state(before) }] : []),
          { request: request(categoryPath), response: before }],
        [['subject.state', 'IDLE'], ['subject.snapshot.shops[0].buy[0].itemId', 501], ['subject.snapshot.zeny', 100]]);
      if (action.owner === 'selectCategory') d.initialize += 'subject.applyState(before);';
      result.push(d);
      continue;
    }
    const role = ownerRole(action);
    for (const operation of ['BUY', 'SELL']) {
      const after = { ...before, revision: 11, inventoryGeneration: 9, zeny: operation === 'BUY' ? 90 : 110,
        inventory: [{ ...row, inventoryGeneration: 9, amount: operation === 'BUY' ? 3 : 1 }],
        shops: [{ ...shop, sell: [{ ...row, inventoryGeneration: 9, amount: operation === 'BUY' ? 3 : 1 }] }] };
      const receipt = { commandId, status: 'CONFIRMED', operation, npcName: shop.npcName, targetMap: shop.targetMap,
        itemId: 501, quantity: 1, inventoryIndex: operation === 'BUY' ? -1 : 2, unitPrice: 10, totalAmount: 10,
        zenyBefore: 100, zenyAfter: after.zeny, inventoryGenerationBefore: 8, inventoryGenerationAfter: 9, resultingRevision: 11 };
      const payload = { action: operation === 'BUY' ? 'service_shop_buy' : 'service_shop_sell', commandId,
        expectedRevision: 10, npcName: shop.npcName, targetMap: shop.targetMap, itemId: 501, quantity: 1,
        ...(operation === 'SELL' ? { inventoryIndex: 2, inventoryGeneration: 8 } : {}) };
      const command = { commandId, action: payload.action, status: 'CONFIRMED', resultingRevision: 11, receipt };
      const exchanges = [{ request: request(`/api/ro/agents/1/ownership/commands/${commandId}`), response: { command } },
        { request: request('/api/merchant?view=state'), response: state(after) }];
      if (role === 'submit') exchanges.unshift({ request: request('/api/ro/agents/1/ownership/commands', payload),
        response: { commandId, status: 'QUEUED' }, status: 202 });
      const d = definition(action, `商店${operation === 'BUY' ? '購買' : '販售'} ${role}`, 'merchant', declarations, files, before,
        role === 'submit' ? `subject.submit(subject.snapshot.shops[0],subject.snapshot.shops[0].${operation === 'BUY' ? 'buy' : 'sell'}[0],'${operation}',1)`
          : 'subject.checkResult()', exchanges,
        [['subject.state', 'CONFIRMED'], ['subject.pending', null], ['subject.busy', false], ['subject.snapshot.zeny', after.zeny],
          ['subject.snapshot.inventory[0].amount', after.inventory[0].amount], ['subject.snapshot.inventoryGeneration', 9]],
        { terminal: { commandId, beforeRevision: 10, receiptRequired: true, receipt, readback: after }, commandResult: command });
      d.initialize += "subject.applyState(before); subject.cache.set(subject.scopeKey + ':popular', before.shops[0].buy); subject.applyState(before);";
      if (role !== 'submit') d.initialize += `subject.pending=${JSON.stringify({ charId: 1, commandId, operation })};`;
      result.push(d);
    }
  }
  return result;
}

function kafraDefinitions(actions) {
  const files = ['ops/ro-stack/dashboard/kafra-contract.mjs', ...commandSources, 'ops/ro-stack/dashboard/kafra-ui.mjs'];
  const declarations = [...commandDeclarations, 'int', 'uuid', 'canonical', 'isKafraAction', 'sameIdentity', 'validItemIdentity', 'normalizeKafraPayload',
    'kafraCommandPayload', 'SLOT_ARRAYS', 'transferable', 'parseKafraReceipt', 'receiptMatchesIntent', 'rowsMatch', 'slotMatches', 'sideMatches', 'kafraReadbackReady', 'captureOwner', 'key', 'requestJson', 'KafraController'];
  const identity = { internalId: 1, itemId: 501, equip: 0, identify: 1, refine: 0, attribute: 0, expireTime: 0,
    favorite: 0, bound: 0, equipSwitch: 0, enchantGrade: 0, uniqueId: '0', cards: [0, 0, 0, 0],
    options: Array.from({ length: 5 }, () => ({ id: 0, value: 0, param: 0 })) };
  const empty = { accountId: 1, charId: 1, storId: 0, revision: 10, inventoryGeneration: 8, storageGeneration: 4,
    inventory: [], storage: [], capacity: 600, usedSlots: 0, consistent: true, available: true,
    service: { npc: '#G8L_HubStorage', map: 'g8l_hub', storageMenuIndex: 1 } };
  const result = [];
  for (const action of actions.filter(a => a.kind === 'request' && a.file === files.at(-1) && a.callee === 'this.request')) {
    if (action.owner === 'readback') {
      const before = { ...empty, storage: [{ storageIndex: 0, itemId: 501, amount: 2, itemIdentity: identity }], usedSlots: 1 };
      result.push(definition(action, '倉庫開啟與容量讀回', 'kafra', declarations, files, before, 'subject.readback()',
        [{ request: request('/api/kafra'), response: before }],
        [['subject.snapshot.storage[0].amount', 2], ['subject.snapshot.capacity', 600], ['subject.snapshot.storageGeneration', 4]]));
      continue;
    }
    const role = ownerRole(action);
    for (const operation of ['DEPOSIT', 'WITHDRAW']) {
      const deposit = operation === 'DEPOSIT';
      const source = { amount: 2, itemIdentity: identity };
      const reduced = { ...source, amount: 1 }, destination = { ...source, amount: 1 };
      const before = { ...empty, inventory: deposit ? [{ ...source, itemId: 501, inventoryIndex: 0, inventoryGeneration: 8 }] : [],
        storage: deposit ? [] : [{ ...source, itemId: 501, storageIndex: 0 }], usedSlots: deposit ? 0 : 1 };
      const after = { ...before, revision: 11, inventoryGeneration: 9, storageGeneration: 5,
        inventory: [{ ...(deposit ? reduced : destination), itemId: 501, inventoryIndex: 0, inventoryGeneration: 9 }],
        storage: [{ ...(deposit ? destination : reduced), itemId: 501, storageIndex: 0 }], usedSlots: 1 };
      const receipt = { commandId, accountId: 1, charId: 1, storId: 0, operation, outcome: 'CONFIRMED', reason: 'OK',
        sourceIndex: 0, destinationIndex: 0, itemId: 501, amount: 1, itemIdentity: identity,
        sourceAmountBefore: 2, sourceAmountAfter: 1, destinationAmountBefore: 0, destinationAmountAfter: 1,
        inventoryGenerationBefore: 8, inventoryGenerationAfter: 9, storageGenerationBefore: 4, storageGenerationAfter: 5,
        resultingRevision: 11, capacityBefore: 600, capacityAfter: 600, zenyBefore: 100, zenyAfter: 100,
        storageTicketsBefore: 0, storageTicketsAfter: 0,
        inventoryBefore: deposit ? [source] : [null], inventoryAfter: deposit ? [reduced] : [destination],
        storageBefore: deposit ? [null] : [source], storageAfter: deposit ? [destination] : [reduced] };
      const payload = { action: deposit ? 'service_storage_deposit' : 'service_storage_withdraw', commandId, expectedRevision: 10,
        npcName: '#G8L_HubStorage', targetMap: 'g8l_hub', accountId: 1, charId: 1, storId: 0, itemId: 501, quantity: 1,
        inventoryGeneration: 8, storageGeneration: 4, storageMenuIndex: 1, [deposit ? 'inventoryIndex' : 'storageIndex']: 0, itemIdentity: identity };
      const command = { commandId, action: payload.action, status: 'CONFIRMED', resultingRevision: 11, receipt };
      const exchanges = [{ request: request(`/api/ro/agents/1/ownership/commands/${commandId}`), response: { command } },
        { request: request('/api/kafra'), response: after }];
      if (role === 'submit') exchanges.unshift({ request: request('/api/ro/agents/1/ownership/commands', payload),
        response: { commandId, status: 'QUEUED' }, status: 202 });
      const d = definition(action, `倉庫${deposit ? '存入' : '領取'} ${role}`, 'kafra', declarations, files, before,
        role === 'submit' ? `subject.submit(subject.snapshot.${deposit ? 'inventory' : 'storage'}[0],'${operation}',1)` : 'subject.poll()',
        exchanges, [['subject.state', 'CONFIRMED'], ['subject.pending', null], ['subject.busy', false],
          ['subject.snapshot.inventory[0].amount', after.inventory[0].amount], ['subject.snapshot.storage[0].amount', after.storage[0].amount],
          ['subject.snapshot.inventoryGeneration', 9], ['subject.snapshot.storageGeneration', 5]],
        { terminal: { commandId, beforeRevision: 10, receiptRequired: true, receipt, readback: after }, commandResult: command });
      if (role !== 'submit') d.initialize += `subject.pending=${JSON.stringify(payload)};`;
      result.push(d);
    }
  }
  return result;
}

export function serviceActionDefinitions(inventory) {
  return [...merchantDefinitions(inventory.actions), ...kafraDefinitions(inventory.actions)];
}
