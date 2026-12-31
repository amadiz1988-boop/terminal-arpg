import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {registerHooks} from 'node:module';
import {ITEM_ACTIONS, itemActionsFrom, COMMAND_TABLE} from '../../ops/ro-stack/command-table.mjs';
import ts from 'typescript';
import {CORE_SCRIPTS, resolveOrder} from '../../ops/ro-stack/dashboard-core-loader.mjs';
import {playerPageSource} from './player-page-source.mjs';

const dashboard = new URL('../../ops/ro-stack/dashboard/', import.meta.url);
// 'app.js' means the whole player page: its functions also live in player-items.js and the other classic files.
const read = name => name === 'app.js' ? playerPageSource() : readFileSync(new URL(name, dashboard), 'utf8');
const functions = [
  'inventoryIdentityOf', 'hasInventoryIdentity', 'inventoryMatchesIdentity', 'inventoryIdentityKey',
  'nodeInventoryIdentity', 'selectedCardIdentity', 'equipmentCardSlots', 'paintCardedEquipmentName', 'submitInventoryAction', 'insertedCards', 'groupCardTargets', 'paintInsertedCards', 'compatibleCardTargets', 'insertChosenCard', 'closeCardMergeDialog',
  'openCardMergeDialog', 'setupCardMergeDialog', 'characterCommandMeta', 'appCommandLaneFull',
  'resetAppCommandScope', 'appCommandScope', 'deliverAppCommand', 'rejectAppCommand',
  'setItemActionNotice', 'confirmItemAction', 'cardPickerFingerprint', 'freezeCardPickerEntry', 'cardPickerCurrent', 'endCardPicker',
];
const isCall = (node, receiver, member) => ts.isCallExpression(node)
  && ts.isPropertyAccessExpression(node.expression)
  && ts.isIdentifier(node.expression.expression) && node.expression.expression.text === receiver
  && node.expression.name.text === member;
// Each mutation: [dashboard file, [anchor, replacement]...]. Every anchor must match exactly once.
const MUTATIONS = {
  'delete-post': ['app.js', ["void api('/api/item-action', {", "void ((..._args) => Promise.resolve({}))('/api/item-action', {"]],
  'ignore-location': ['app.js', ['if (!matchingLocation) continue;', '']],
  'send-on-choice': ['app.js', ['      insert.disabled = false;\n', '      insert.disabled = false; insertChosenCard();\n']],
  'offer-worn': ['app.js', ['(item.equipped ? fit.worn : fit.targets).push(', 'fit.targets.push(']],
  'count-enchant': ['app.js', ['.slice(0, slots).filter((id) => Number(id) > 0)', '.filter((id) => Number(id) > 0)']],
  'merge-refine': ['app.js', ['inventoryGeneration, ...same }', 'inventoryGeneration, refine, ...same }']],
  'signed-as-cards': ['app.js', ['[254, 255].includes(Number(item.cardIds?.[0]));', 'false;']],
  'no-card-effect': ['app.js', ['kit?.renderDescription(effect,', 'void (effect,']],
  'handwritten-actions': ['app.js', ['globalThis.GhostIslandItemActions?.includes(action)', "['use', 'equip', 'unequip', 'card'].includes(action)"]],
  'ignore-identity': ['app.js', ['if (identity.itemId !== undefined) return Number(entry.itemId) === identity.itemId',
    'if (false) return Number(entry.itemId) === identity.itemId']],
  'ignore-fingerprint': ['app.js', ['return Boolean(entry) && cardPickerFingerprint(entry) === fingerprint;', 'return Boolean(entry);']],
  'fingerprint-no-refine': ['app.js', ['entry.inventoryIndex ?? null, Number(entry.refine ?? 0),', 'entry.inventoryIndex ?? null, 0,']],
  'fingerprint-no-cards': ['app.js', ['(entry.cardIds ?? []).map(Number), entry.inventoryGeneration ?? null]', '[], entry.inventoryGeneration ?? null]']],
  'fingerprint-no-generation': ['app.js', ['.map(Number), entry.inventoryGeneration ?? null]', '.map(Number), null]']],
  'no-push-invalidate': ['app.js', ['pushedStateWaiters.add(picker.watch);', '']],
  'write-back': ['app.js', ['const settled = await globalThis.StateDelta.settleItemCommand({', 'const cached = lastState?.inventory; const settled = await globalThis.StateDelta.settleItemCommand({'],
    ['const refusal = settled.rejected ?? null;', 'lastState = {...lastState, inventory: cached}; const refusal = settled.rejected ?? null;']],
  'no-release-on-result': ['app.js', ['if (confirmed !== null) release();', '']],
  'release-unguarded': ['app.js', ['if (released) return;', '']],
  'bag-cancels-deadline': ['app.js', ['onStatus: (status) => {', 'onStatus: (status) => { if ((lastState?.inventory?.[0]?.inventoryGeneration ?? 0) > 17) return;']],
  'touch-detail-at-once': ['app.js', ['const slot = source.closest(', "if (cardArtTouchMode()) return openCardArtPreview(source, true); const slot = source.closest("]],
  'no-tap-pair': ['app.js', ['if (cardArtTouchMode() && inventoryTapSlot === slot) {', 'if (false) {']],
  'no-sending-notice': ['app.js', ["setItemActionNotice('正在送出操作', true);", '']],
  'no-native-dedupe': ['app.js', ["event.target.closest?.('.inventory-item, .equip-slot.equipped'))\n      event.stopImmediatePropagation();", "false) void 0;"]],
  'ignore-result': ['state-delta-commands.js', ['deadlineMs: limitMs, signal, isCurrent, until: bus.isTerminal,', 'deadlineMs: limitMs, signal, isCurrent, until: () => false,']],
  'any-command-settles': ['state-delta-commands.js', ['const command = await followResult(commandId, {bus, charId,',
    'const command = await followResult(commandId, {bus: {...bus, wait: (_id, options) => new Promise(done => { bus.subscribe(row => { if (options.until(row)) done(row); }); })}, charId,']],
  'rejected-as-confirmed': ['state-delta-commands.js', ["bus.outcome(command) === 'CONFIRMED' ? {confirmed: command} : {rejected: command}", '{confirmed: command}']],
  'no-deadline-text': ['state-delta-commands.js', ["onDeadline: () => { if (!uncertain) onStatus('CHECKING'); }});", 'onDeadline: () => {}});']],
  'deadline-over-uncertain': ['state-delta-commands.js', ["onDeadline: () => { if (!uncertain) onStatus('CHECKING'); }});", "onDeadline: () => { onStatus('CHECKING'); }});"]],
};
function mutate(file, source, mutation) {
  if (!mutation) return source;
  if (!MUTATIONS[mutation]) throw Error(`Unknown mutation ${mutation}`);
  const [target, ...edits] = MUTATIONS[mutation];
  if (target !== file) return source;
  return edits.reduce((text, [anchor, replacement]) => {
    if (text.split(anchor).length !== 2) throw Error(`Mutation ${mutation} needs one anchor`);
    return text.replace(anchor, () => replacement);
  }, source);
}

// The Node loader supplies mutated source in memory; product files are never written.
async function loadedSource(file, mutation) {
  const url = `card-insert-source:${randomUUID()}`;
  const hook = registerHooks({
    resolve(specifier, context, next) {
      return specifier === url ? {url, shortCircuit: true} : next(specifier, context);
    },
    load(specifier, context, next) {
      return specifier === url ? {format: 'module', shortCircuit: true,
        source: `export default ${JSON.stringify(mutate(file, read(file), mutation))}`} : next(specifier, context);
    },
  });
  try { return (await import(url)).default; } finally { hook.deregister(); }
}

async function entrySource(mutation, names = functions, withDblclick = true) {
  const source = await loadedSource('app.js', mutation);
  const app = ts.createSourceFile('app.js', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const slices = app.statements.filter(node =>
    ts.isFunctionDeclaration(node) && names.includes(node.name?.text)
    || ts.isExpressionStatement(node) && isCall(node.expression, 'document', 'addEventListener')
      && withDblclick && ts.isStringLiteral(node.expression.arguments[0]) && node.expression.arguments[0].text === 'dblclick');
  for (const name of names) {
    if (!slices.some(node => ts.isFunctionDeclaration(node) && node.name?.text === name))
      throw Error(`Card fixture cannot load function ${name}`);
  }
  if (withDblclick && !slices.some(node => ts.isExpressionStatement(node))) throw Error('Card fixture cannot load dblclick entry');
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

// touchPreview: also load the real tap/detail entry (setupCardArtPreview) over a stand-in detail popup that, like the real
// clicked/phone #cardArtPreview, is a full-screen mask; open/close are stubs that only show/hide it and record when it opened.
const TOUCH_PREVIEW_HTML = '<meta name="viewport" content="width=device-width, initial-scale=1"><style>.hidden{display:none}'
  + '#cardArtPreview{position:fixed;inset:0;background:#0006}</style><div id="cardArtPreview" class="hidden">'
  + '<section id="cardArtPreviewPanel"><button id="cardArtPreviewAction" data-item-action="equip">穿上裝備</button></section></div>';
const touchPreviewScript = async mutation => `
      let cardArtPreviewAnchor = null, cardArtPreviewHideTimer = null, cardArtPreviewReturnFocus = null;
      globalThis.fixturePreviewOpens = [];
      function openCardArtPreview(anchor, forceMobile = cardArtTouchMode()) {
        cardArtPreviewAnchor = anchor;
        if (!forceMobile) return; // desktop hover preview: anchored beside the item, no mask
        fixturePreviewOpens.push({at: performance.now(), name: anchor.dataset.name});
        $('#cardArtPreview').classList.remove('hidden');
        $('#cardArtPreview').classList.add('mobile');
      }
      function closeCardArtPreview() { $('#cardArtPreview').classList.add('hidden'); $('#cardArtPreview').classList.remove('mobile'); }
      function positionCardArtPreview() {}
      function scheduleCardArtPreviewClose() {}
      ${await entrySource(mutation, ['armDetailItem', 'cardArtTouchMode', 'cardArtPreviewSourceNode', 'setupCardArtPreview'], false)}
      for (const node of document.querySelectorAll('#inventory .inventory-item')) node.dataset.cardArtSource = 'item';
      setupCardArtPreview();`;

export async function createCardInsertFixture(browser, {inventory = [CARD, ARMOR], mutation, extraItemAction, holdExperienceTrace = false,
  contextOptions = {}, touchPreview = false} = {}) {
  const context = await browser.newContext(contextOptions);
  try {
    // The page has no origin/server. These are browser DOM events, not calls to the handlers from the test.
    const page = await context.newPage();
    await page.setContent((touchPreview ? TOUCH_PREVIEW_HTML : '') + '<main id="inventory"></main><p id="itemNotice"></p><p id="equipmentItemNotice"></p>'
      + '<div id="itemDetailCards" hidden></div>' + /<section\s+id="cardMergeDialog"[\s\S]*?<\/section>/.exec(read('index.html'))[0]);
    await page.evaluate(({items, commandIds, actions, hold}) => {
      globalThis.fixtureTraceHeld = hold;
      globalThis.fixtureTraceWaiters = [];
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
    }, {items: inventory, hold: holdExperienceTrace, commandIds: Array.from({length: 16}, () => randomUUID()),
      actions: extraItemAction ? itemActionsFrom([...COMMAND_TABLE, {method: 'POST', path: '/api/item-action', match: {action: extraItemAction}}]) : ITEM_ACTIONS});
    for (const name of resolveOrder(['state-delta-commands']))
      await page.addScriptTag({content: await loadedSource(CORE_SCRIPTS[name].file, mutation)});
    await page.addScriptTag({content: read('item-optimistic.js')});
    await page.addScriptTag({content: read('ro-ui-kit.js')});
    // The real bus with its timers read when set, so a test's page.clock governs the 7 s deadline whenever it is installed.
    await page.evaluate(() => { const {StateDelta} = globalThis; StateDelta.commands = StateDelta.createCommandBus({setTimer: (fn, ms) => setTimeout(() => fn(), ms), clearTimer: id => clearTimeout(id)}); });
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
      // Card names and texts are looked up by ID, as the real resolver does.
      const cardTexts = {4001: ['波利卡片', ['LUK+2。', '完全迴避+1。', '系列 : 卡片', '裝置 : 鎧甲']], 4700: ['STR+1', ['STR+1。']]};
      window.roAssetResolver.loadItemDescription = async id => cardTexts[id]?.[1] ?? null;
      ${/const cardAffixes = [\s\S]*?const cardPostfixIds = .*;/u.exec(read('player-tables.js'))[0]}
      ${/^const cardPlaces = .*$/m.exec(read('app.js'))[0]}
      ${/^const isSignedGear = .*$/m.exec(await loadedSource('app.js', mutation))[0]}
      function localizedItemDisplayName(item) { return item.name ?? cardTexts[item.itemId]?.[0]; }
      const bindItemName = (node, item, format = name => name) => { node.textContent = format(localizedItemDisplayName(item)); return node; };
      function closeCardArtPreview() {}
      function beginExperienceTrace() { return null; }
      function markExperienceRequest() {}
      function markExperienceAuthoritative() {}
      async function settleExperienceTrace() { if (fixtureTraceHeld) await new Promise(resolve => fixtureTraceWaiters.push(resolve)); }
      function playCombatSound() {}
      function equipSoundKey() { return ''; }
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
      ${touchPreview ? await touchPreviewScript(mutation) : ''}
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
        candidates: [...document.querySelectorAll('.card-merge-candidate:enabled')].map(node => node.textContent),
        worn: [...document.querySelectorAll('.card-merge-candidate:disabled')].map(node => node.textContent),
        help: $('#cardMergeHelp').textContent, canInsert: !$('#cardMergeInsert').disabled,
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
      select: (index = 0) => page.locator('.card-merge-candidate').nth(index).click(),
      // Choose a piece, then 插入. The page has no stylesheet, so an ended picker can still be tapped: a stale choice leaves 插入 off.
      async choose(index = 0) {
        await this.select(index);
        if (await page.locator('#cardMergeInsert').isEnabled()) await page.locator('#cardMergeInsert').click();
      },
      snapshot: () => page.evaluate(() => globalThis.fixtureSnapshot()),
      async push(row, inventory) {
        await page.evaluate(payload => globalThis.fixturePush(payload), {row, inventory});
        // Drain the promise jobs created by the synchronous bus delivery; never sleep/poll for game state.
        await page.evaluate(() => Promise.resolve());
      },
      async releaseTraces() {
        await page.evaluate(() => { globalThis.fixtureTraceHeld = false; for (const resolve of globalThis.fixtureTraceWaiters.splice(0)) resolve(); });
        await page.evaluate(() => Promise.resolve());
      },
      close: () => context.close(),
    };
  } catch (error) { await context.close(); throw error; }
}
