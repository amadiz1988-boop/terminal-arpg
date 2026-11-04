import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {registerHooks} from 'node:module';
import {ITEM_ACTIONS, itemActionsFrom, COMMAND_TABLE} from '../../ops/ro-stack/command-table.mjs';
import ts from 'typescript';
import {CORE_SCRIPTS, resolveOrder} from '../../ops/ro-stack/dashboard-core-loader.mjs';

const dashboard = new URL('../../ops/ro-stack/dashboard/', import.meta.url);
const read = name => readFileSync(new URL(name, dashboard), 'utf8');
const functions = [
  'inventoryIdentityOf', 'hasInventoryIdentity', 'inventoryMatchesIdentity', 'inventoryIdentityKey',
  'nodeInventoryIdentity', 'selectedCardIdentity', 'compatibleCardTargets', 'closeCardMergeDialog',
  'openCardMergeDialog', 'setupCardMergeDialog', 'characterCommandMeta', 'appCommandLaneFull',
  'resetAppCommandScope', 'appCommandScope', 'deliverAppCommand', 'rejectAppCommand',
  'awaitPushed', 'setItemActionNotice', 'confirmItemAction',
];
const isCall = (node, receiver, member) => ts.isCallExpression(node)
  && ts.isPropertyAccessExpression(node.expression)
  && ts.isIdentifier(node.expression.expression) && node.expression.expression.text === receiver
  && node.expression.name.text === member;
function mutate(source, mutation) {
  const edits = {
    'delete-post': ["void api('/api/item-action', {", "void ((..._args) => Promise.resolve({}))('/api/item-action', {"],
    'ignore-location': ['if (!matchingLocation || slots <= occupied)', 'if (slots <= occupied)'],
    'handwritten-actions': ['globalThis.GhostIslandItemActions?.includes(action)', "['use', 'equip', 'unequip', 'card'].includes(action)"],
    'ignore-identity': ['if (identity.itemId !== undefined) return Number(entry.itemId) === identity.itemId',
      'if (false) return Number(entry.itemId) === identity.itemId'],
    'ignore-command-id': ["requireCommand: action === 'card'", 'requireCommand: false'],
  };
  if (!mutation) return source;
  const [anchor, replacement] = edits[mutation] ?? [];
  if (!anchor || source.split(anchor).length !== 2) throw Error(`Mutation ${mutation} needs one anchor`);
  return source.replace(anchor, replacement);
}

// The Node loader supplies mutated source in memory; product files are never written.
async function entrySource(mutation) {
  const url = `card-insert-app:${randomUUID()}`;
  const hook = registerHooks({
    resolve(specifier, context, next) {
      return specifier === url ? {url, shortCircuit: true} : next(specifier, context);
    },
    load(specifier, context, next) {
      return specifier === url ? {format: 'module', shortCircuit: true,
        source: `export default ${JSON.stringify(mutate(read('app.js'), mutation))}`} : next(specifier, context);
    },
  });
  let source;
  try { source = (await import(url)).default; } finally { hook.deregister(); }
  const app = ts.createSourceFile('app.js', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const slices = app.statements.filter(node =>
    ts.isFunctionDeclaration(node) && functions.includes(node.name?.text)
    || ts.isExpressionStatement(node) && isCall(node.expression, 'document', 'addEventListener')
      && ts.isStringLiteral(node.expression.arguments[0]) && node.expression.arguments[0].text === 'dblclick');
  for (const name of functions) {
    if (!slices.some(node => ts.isFunctionDeclaration(node) && node.name?.text === name))
      throw Error(`Card fixture cannot load function ${name}`);
  }
  if (!slices.some(node => ts.isExpressionStatement(node))) throw Error('Card fixture cannot load dblclick entry');
  return ts.createPrinter().printFile(ts.factory.updateSourceFile(app, slices));
}

export const CARD = Object.freeze({binId: 101, itemKey: 'card-4001', inventoryIndex: 3,
  inventoryGeneration: 17, itemId: 4001, category: 'card', name: '波利卡片', amount: 2});
export const ARMOR = Object.freeze({binId: 202, itemKey: 'armor-2302', inventoryIndex: 8,
  inventoryGeneration: 17, itemId: 2302, category: 'equipment', name: '棉襯衫', amount: 1,
  equippable: true, equipped: false, slots: 1, cardIds: [0, 0, 0, 0]});
export const KNIFE = Object.freeze({...ARMOR, binId: 203, itemKey: 'knife-1202', inventoryIndex: 9,
  itemId: 1202, name: '笨拙短劍'});
export const POTION = Object.freeze({binId: 301, itemKey: 'potion-501', inventoryIndex: 12,
  inventoryGeneration: 17, itemId: 501, category: 'consumable', name: '紅色藥水', amount: 3});

export async function createCardInsertFixture(browser, {inventory = [CARD, ARMOR], mutation, extraItemAction} = {}) {
  const context = await browser.newContext();
  try {
    // The page has no origin/server. These are browser DOM events, not calls to the handlers from the test.
    const page = await context.newPage();
    await page.setContent('<main id="inventory"></main><p id="itemNotice"></p><p id="equipmentItemNotice"></p>'
      + '<section id="cardMergeDialog" class="hidden"><h2 id="cardMergeTitle"></h2>'
      + '<div id="cardMergeList"></div><button id="cardMergeClose">關閉</button><button id="cardMergeCancel">取消</button></section>');
    await page.evaluate(({items, commandIds, actions}) => {
      globalThis.GhostIslandItemActions = actions;
      globalThis.fixtureItems = items;
      globalThis.fixtureRequests = [];
      globalThis.fixtureErrors = [];
      // about:blank is not a secure context; supply only the missing platform UUID facility.
      if (!crypto.randomUUID) crypto.randomUUID = () => {
        const id = commandIds.shift();
        if (!id) throw Error('Fixture UUID pool exhausted');
        return id;
      };
      addEventListener('error', event => globalThis.fixtureErrors.push(event.message));
      addEventListener('unhandledrejection', event => globalThis.fixtureErrors.push(String(event.reason)));
    }, {items: inventory, commandIds: Array.from({length: 16}, () => randomUUID()),
      actions: extraItemAction ? itemActionsFrom([...COMMAND_TABLE, {method: 'POST', path: '/api/item-action', match: {action: extraItemAction}}]) : ITEM_ACTIONS});
    for (const name of resolveOrder(['state-delta-commands']))
      await page.addScriptTag({content: read(CORE_SCRIPTS[name].file)});
    await page.addScriptTag({content: read('item-optimistic.js')});
    await page.addScriptTag({content: `
      const $ = selector => document.querySelector(selector);
      let inventoryItems = fixtureItems;
      let lastState = {character: {charId: 7}, inventory: inventoryItems, equipment: [],
        domainRevisions: {inventory: 23}, derived: {inventoryGeneration: 17}};
      let selectedCardBinId = null, selectedCardItemKey = null, selectedCardInventoryIndex = null;
      let cardMergeReturnFocus = null, inventoryItemClickTimer = null, inventoryLoading = false;
      let appCommandController = null, appCommandCharId = null, appCommandPageHidden = false;
      let statAuthoritativeState = null, statCharacterId = null;
      const pendingItemCommands = new Set(), optimisticItemActions = new Map(), pushedStateWaiters = new Set();
      const statCommandQueue = [], statCommandQueueLimit = 8;
      const skillCommandProjections = new Map(), itemCommandObservers = new Map();
      const stateStreamSession = {generation: () => 1, isTaken: () => false};
      const nonConsumableTravelItemIds = new Set();
      // Static, independent asset metadata: 4001 is Armor, 2302 is one-slot Armor, 1202 is a weapon.
      window.roAssetResolver = {
        resolveItemAsset: item => ({name: item.name, equipLocations: item.itemId === 4001 ? ['Armor'] : []}),
        resolveEquipmentAsset: item => ({name: item.name, slots: item.slots,
          equipLocations: item.itemId === 1202 ? ['Right_Hand'] : ['Armor']})
      };
      function createItemIcon() { return document.createElement('img'); }
      function closeCardArtPreview() {}
      function beginExperienceTrace() { return null; }
      function markExperienceRequest() {}
      function markExperienceAuthoritative() {}
      async function settleExperienceTrace() {}
      function playCombatSound() {}
      function equipSoundKey() { return ''; }
      function authoritativePositionOf() { return null; }
      function authoritativePositionChanged() { return false; }
      function itemEquipmentEntry(item) { return item; }
      function equippedItemEntries() { return inventoryItems.filter(item => item.equipped); }
      function setInventory(items) { inventoryItems = items; }
      function setEquipment() {}
      function settleStatIntent() { throw Error('Unexpected stat command'); }
      function api(path, options) {
        fixtureRequests.push({path, method: options.method, command: options.command, body: JSON.parse(options.body)});
        // HTTP acceptance does not confirm an action. The real bus/state waiter settles from an injected push.
        return Promise.resolve({accepted: true});
      }
      ${await entrySource(mutation)}
      for (const item of inventoryItems) {
        const node = document.createElement('button');
        node.className = 'inventory-item';
        node.dataset.category = item.category;
        node.dataset.action = item.category === 'card' ? 'card' : item.category === 'equipment' ? (item.equipped ? 'unequip' : 'equip') : 'use';
        for (const key of ['binId', 'itemKey', 'inventoryIndex', 'name'])
          if (item[key] != null) node.dataset[key] = String(item[key]);
        node.textContent = item.name;
        $('#inventory').append(node);
      }
      setupCardMergeDialog();
      // The injected transport delivers authoritative fields and command rows. The observation/settlement stays real.
      globalThis.fixturePush = ({row, inventory}) => {
        if (inventory) {
          lastState = {...lastState, inventory};
          inventoryItems = inventory;
          for (const waiter of [...pushedStateWaiters]) waiter();
        }
        if (row) StateDelta.commands.deliver({command: row});
      };
      globalThis.fixtureSnapshot = () => ({requests: fixtureRequests, errors: fixtureErrors,
        notice: $('#itemNotice').textContent, equipmentNotice: $('#equipmentItemNotice').textContent,
        candidates: [...document.querySelectorAll('.card-merge-candidate')].map(node => node.textContent),
        dialogHidden: $('#cardMergeDialog').classList.contains('hidden'),
        pending: [...pendingItemCommands], observers: [...itemCommandObservers.keys()],
        selection: selectedCardIdentity(), inventory: lastState.inventory});
    `});
    return {
      page,
      doubleClick: item => {
        const selector = item.itemKey ? `[data-item-key="${item.itemKey}"]`
          : Number.isInteger(item.inventoryIndex) ? `[data-inventory-index="${item.inventoryIndex}"]`
            : `[data-bin-id="${item.binId}"]`;
        return page.locator(`#inventory ${selector}`).dispatchEvent('dblclick');
      },
      choose: (index = 0) => page.locator('.card-merge-candidate').nth(index).click(),
      snapshot: () => page.evaluate(() => globalThis.fixtureSnapshot()),
      async push(row, inventory) {
        await page.evaluate(payload => globalThis.fixturePush(payload), {row, inventory});
        // Drain the promise jobs created by the synchronous bus delivery; never sleep/poll for game state.
        await page.evaluate(() => Promise.resolve());
      },
      close: () => context.close(),
    };
  } catch (error) { await context.close(); throw error; }
}
