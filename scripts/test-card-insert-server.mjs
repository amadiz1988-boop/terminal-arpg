import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {registerHooks} from 'node:module';
import ts from 'typescript';
import * as commandTable from '../ops/ro-stack/command-table.mjs';
import {assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit} from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';

// Execute the real HTTP route and item handler without Dashboard startup SQL/runtime.
// Only authenticated account, authoritative inventory input and the Native queue boundary are fixtures.
const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8') + '\n' + readFileSync(new URL('../ops/ro-stack/character-query.mjs', import.meta.url), 'utf8');
const ast = ts.createSourceFile('dashboard.mjs', source, ts.ScriptTarget.Latest, true);
const functions = new Map(ast.statements.filter(ts.isFunctionDeclaration).map(node => [node.name.text, node]));
function route(path) {
  let result;
  const visit = node => {
    if (ts.isIfStatement(node) && node.expression.getText(ast).includes(`url.pathname === '${path}'`)) result = node;
    else ts.forEachChild(node, visit);
  };
  visit(functions.get('handleDashboardRequest'));
  if (!result) throw Error(`Missing public route ${path}`);
  return result.getText(ast);
}
const CARD = {itemId: 4001, inventoryIndex: 3, inventoryGeneration: 17, itemKey: 'card-instance', binId: 101, amount: 2};
const ARMOR = {itemId: 2302, inventoryIndex: 8, inventoryGeneration: 17, itemKey: 'armor-instance', binId: 202, amount: 1};
const input = () => ({action: 'card', itemId: 4001, inventoryIndex: 3, inventoryGeneration: 17,
  itemKey: CARD.itemKey, binId: 101, targetItemId: 2302, targetInventoryIndex: 8,
  targetItemKey: ARMOR.itemKey, targetBinId: 202, commandId: '17100000-0000-4000-8000-000000000001'});

async function fixture({inventory = [CARD, ARMOR], table = commandTable, mutation} = {}) {
  const queued = [];
  class HttpError extends Error {
    constructor(statusCode, message, _retry, reasonCode) { super(message); Object.assign(this, {statusCode, reasonCode}); }
  }
  const account = {accountId: 20, characterId: 7};
  const context = {URL, console, HttpError, ITEM_ACTIONS: table.ITEM_ACTIONS,
    assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit, STATE_REVISION: 23, runtimeMode: 'production',
    instanceId: () => 'fixture', currentCharacterLiveSnapshot: async () => ({serverAgentReadModel: true, inventory}),
    equipmentRestriction: () => null, validateCharacterCommandRevision: () => 23,
    queueOwnershipCommand: async (_account, _charId, command) => {queued.push(command); return {accepted: true};},
    queueCharacterCommand: async (_account, action) => {queued.push({action}); return {accepted: true};},
    requestBody: request => request.body,
    json: (response, status, body) => {response.writeHead(status, {'content-type': 'application/json'}); response.end(JSON.stringify(body));},
    isAdminSurfaceHost: () => false, supportContextView: () => null,
    discordAccountAuth: {view: async () => ({})}, googleAccountAuth: {view: async () => ({})},
    queryCharacter: async () => ({charId: 7}), pushReadModel: {snapshot: () => null}, accountCharacterReleaseUsed: async () => false,
    accountHasPassword: async () => true, characterAutonomyEligibility: () => ({}),
    publicObservationPolicy: () => ({}), webExperienceTelemetry: {publicConfig: () => ({})},
  };
  const names = ['findInventoryEntry', 'queueItemAction'];
  if (functions.has('inventoryRequestMatches')) names.push('inventoryRequestMatches');
  // The product functions and route run as a loaded module; registerHooks mutates only those loaded bytes.
  const code = `export default function bind({${Object.keys(context).join(',')}}) {
    ${names.map(name => functions.get(name).getText(ast)).join('\n')}
    return async (request, response) => {
      const url = new URL(request.url, 'http://fixture'); const account = ${JSON.stringify(account)};
      let supportRequestContext = null;
      ${route('/api/item-action')}
      ${route('/api/session')}
    };
  }\n// ${crypto.randomUUID()}`;
  const specifier = `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
  let changes = 0;
  const hooks = mutation ? registerHooks({load(url, options, nextLoad) {
    const loaded = nextLoad(url, options);
    if (url !== specifier) return loaded;
    let text = String(loaded.source);
    if (mutation === 'ignore-card-identity') text = text.replace(/!inventoryRequestMatches\(/g, match => {changes++; return `false && ${match}`;});
    if (mutation === 'ignore-target-seen') text = text.replace('if (!sameItem || !prefix) return sameItem;', () => {changes++; return 'return sameItem;';});
    if (mutation === 'handwritten-actions') text = text.replace('ITEM_ACTIONS.includes(action)', () => {changes++; return "['use', 'equip', 'unequip', 'card'].includes(action)";});
    return {...loaded, source: text};
  }}) : null;
  let dispatch;
  try {dispatch = (await import(specifier)).default(context);} finally {hooks?.deregister();}
  if (mutation) assert.equal(changes, mutation === 'ignore-card-identity' ? 2 : 1, 'mutation must hit the intended product nodes');
  const server = createServer(async (request, response) => {
    try {
      let body = ''; for await (const chunk of request) body += chunk;
      request.body = body ? JSON.parse(body) : {};
      await dispatch(request, response);
    } catch (error) {
      response.writeHead(error.statusCode ?? 500, {'content-type': 'application/json'});
      response.end(JSON.stringify({message: error.message, reasonCode: error.reasonCode}));
    }
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  return {queued,
    async post(body = input()) {const reply = await fetch(`${origin}/api/item-action`, {method: 'POST', body: JSON.stringify(body)}); return {status: reply.status, body: await reply.json()};},
    async bootstrap() {const reply = await fetch(`${origin}/api/session?view=entry`); return reply.json();},
    async close() {await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));},
  };
}

// Native process_card_insert validates both nameids at the supplied indices before pc_insert_card.
// Web must not rewrite the request to whichever item now occupies an old slot.
for (const {label, inventory} of [
  {label: 'source itemId changed at the same index', inventory: [{...CARD, itemId: 4002}, ARMOR]},
  {label: 'target itemId changed at the same index', inventory: [CARD, {...ARMOR, itemId: 2303}]},
  {label: 'source instance changed with the same itemId/index', inventory: [{...CARD, itemKey: 'replacement-card'}, ARMOR]},
  {label: 'target instance changed with the same itemId/index', inventory: [CARD, {...ARMOR, itemKey: 'replacement-armor'}]},
  {label: 'source bin changed', inventory: [{...CARD, binId: 102}, ARMOR]},
  {label: 'target bin changed', inventory: [CARD, {...ARMOR, binId: 203}]},
]) test(`POST /api/item-action refuses ${label} before Native enqueue`, {timeout: 10000}, async () => {
  const f = await fixture({inventory});
  try {
    const reply = await f.post();
    assert.equal(reply.status, 409, JSON.stringify(reply.body));
    assert.match(reply.body.message, /重新選擇/);
    assert.deepEqual(f.queued, []);
  } finally {await f.close();}
});

for (const moved of ['source', 'target']) test(`POST refuses a ${moved} moved to another index even when its instance key still matches`, {timeout: 10000}, async () => {
  const inventory = [{...CARD, itemKey: 'abc'}, {...ARMOR, itemKey: 'def'}];
  const body = {...input(), itemKey: 'abc', targetItemKey: 'def'};
  const control = await fixture({inventory});
  try {assert.equal((await control.post(body)).status, 202);} finally {await control.close();}
  inventory[moved === 'source' ? 0 : 1].inventoryIndex += 1;
  const f = await fixture({inventory});
  try {
    const reply = await f.post(body);
    assert.equal(reply.status, 409, JSON.stringify(reply.body));
    assert.equal(reply.body.reasonCode, 'INVENTORY_IDENTITY_MISMATCH');
    assert.match(reply.body.message, /重新選擇/);
    assert.deepEqual(f.queued, []);
  } finally {await f.close();}
});

test('POST card preserves the observed source/target nameids, indices and generation', {timeout: 10000}, async () => {
  const f = await fixture();
  try {
    const reply = await f.post();
    assert.equal(reply.status, 202, JSON.stringify(reply.body));
    assert.deepEqual(JSON.parse(JSON.stringify(f.queued)), [{action: 'card_insert', expectedRevision: 23,
      commandId: input().commandId, cardItemId: 4001, cardInventoryIndex: 3,
      targetItemId: 2302, targetInventoryIndex: 8, inventoryGeneration: 17}]);
  } finally {await f.close();}
});

// 上鎖 (item-lock.mjs): the slot, its item and the state wanted; no generation, a resend changes nothing.
test('POST lock sends the slot, its item and the wanted state; another item in that slot is refused', {timeout: 10000}, async () => {
  const f = await fixture(), lock = {action: 'lock', commandId: input().commandId, inventoryIndex: 8, itemId: 2302, locked: true};
  try {
    assert.equal((await f.post(lock)).status, 202);
    const {expectedRevision, ...sent} = JSON.parse(JSON.stringify(f.queued))[0];
    assert.deepEqual(sent, {action: 'item_lock', commandId: lock.commandId, itemId: 2302, inventoryIndex: 8, locked: true});
    const reply = await f.post({...lock, itemId: 2303}); assert.deepEqual([reply.status, reply.body.reasonCode, f.queued.length], [409, 'INVENTORY_IDENTITY_MISMATCH', 1]);
  } finally {await f.close();}
});

// R3 F1: what the picker froze for the target goes to the server, which compares it with its own snapshot before Native.
const seen = {targetRefine: 0, targetCardIds: [0, 0, 0, 0], targetInventoryGeneration: 17};
for (const {label, target, sent = seen} of [
  {label: 'refine', target: {...ARMOR, refine: 9}},
  {label: 'cards', target: {...ARMOR, cardIds: [4001, 0, 0, 0]}},
  {label: 'card id (differs only by a trailing zero)', target: {...ARMOR, cardIds: [4010]}, sent: {...seen, targetCardIds: [401, 0, 0, 0]}},
  {label: 'generation', target: {...ARMOR, inventoryGeneration: 18}},
]) test(`POST refuses a target whose ${label} changed since the picker froze it`, {timeout: 10000}, async () => {
  const f = await fixture({inventory: [CARD, target]});
  try {
    const reply = await f.post({...input(), ...sent});
    assert.equal(reply.status, 409, JSON.stringify(reply.body));
    assert.equal(reply.body.reasonCode, 'INVENTORY_IDENTITY_MISMATCH');
    assert.match(reply.body.message, /重新選擇/);
    assert.deepEqual(f.queued, []);
  } finally {await f.close();}
});

for (const {label, target} of [
  {label: 'unchanged, with its empty slots spelled out', target: {...ARMOR, refine: 0, cardIds: [0, 0, 0, 0]}},
  {label: 'unchanged, with no slot list in this snapshot', target: ARMOR},
  {label: 'unchanged, with no generation in this snapshot', target: {...ARMOR, inventoryGeneration: undefined}},
]) test(`POST accepts a target ${label}`, {timeout: 10000}, async () => {
  const f = await fixture({inventory: [CARD, target]});
  try {
    assert.equal((await f.post({...input(), ...seen})).status, 202);
    assert.equal(f.queued.length, 1);
  } finally {await f.close();}
});

test('mutation: dropping the frozen target comparison is killed through POST', {timeout: 10000}, async t => {
  const inventory = [CARD, {...ARMOR, refine: 9}];
  const control = await fixture({inventory});
  try {assert.equal((await control.post({...input(), ...seen})).status, 409);} finally {await control.close();}
  const mutant = await fixture({inventory, mutation: 'ignore-target-seen'});
  try {
    await assert.rejects(async () => assert.equal((await mutant.post({...input(), ...seen})).status, 409), {code: 'ERR_ASSERTION'});
    t.diagnostic('KILLED ignore-target-seen: POST enqueued a target the player did not see');
  } finally {await mutant.close();}
});

async function extendedTable() {
  const url = new URL('../ops/ro-stack/command-table.mjs', import.meta.url);
  const hooks = registerHooks({load(specifier, context, nextLoad) {
    const loaded = nextLoad(specifier, context);
    if (specifier.startsWith(url.href)) return {...loaded, source: String(loaded.source).replace(
      'export const COMMAND_TABLE = Object.freeze([', `export const COMMAND_TABLE = Object.freeze([
        {id: 'item.future', method: 'POST', path: '/api/item-action', match: {action: 'future_item_action'}},
        {id: 'other.future', method: 'PUT', path: '/api/item-action', match: {action: 'wrong_method'}},
      `)};
    return loaded;
  }});
  try {return await import(`${url.href}?extension=${crypto.randomUUID()}`);} finally {hooks.deregister();}
}

test('table extension reaches the existing browser bootstrap and POST admission, but not synthesis or another method', {timeout: 10000}, async () => {
  const table = await extendedTable();
  const f = await fixture({table});
  try {
    const bootstrap = await f.bootstrap();
    assert.deepEqual(bootstrap.itemActions, ['future_item_action', 'use', 'equip', 'unequip', 'card', 'lock']);
    assert.equal((await f.post({...input(), action: 'future_item_action'})).status, 202);
    assert.equal((await f.post({...input(), action: 'service_card_synthesis'})).status, 400);
    assert.equal((await f.post({...input(), action: 'wrong_method'})).status, 400);
    assert.deepEqual(JSON.parse(JSON.stringify(f.queued)), [{action: 'future_item_action'}]);
  } finally {await f.close();}
});

test('mutation: removing card identity verification is killed through POST', {timeout: 10000}, async t => {
  const inventory = [CARD, {...ARMOR, itemId: 2303}];
  const control = await fixture({inventory});
  try {assert.equal((await control.post()).status, 409);} finally {await control.close();}
  const mutant = await fixture({inventory, mutation: 'ignore-card-identity'});
  try {
    await assert.rejects(async () => assert.equal((await mutant.post()).status, 409), {code: 'ERR_ASSERTION'});
    t.diagnostic('KILLED ignore-card-identity: POST enqueued a replacement target');
  } finally {await mutant.close();}
});

test('mutation: restoring the handwritten action list is killed by table-extension POST', {timeout: 10000}, async t => {
  const table = await extendedTable();
  const control = await fixture({table});
  try {assert.equal((await control.post({...input(), action: 'future_item_action'})).status, 202);} finally {await control.close();}
  const mutant = await fixture({table, mutation: 'handwritten-actions'});
  try {
    await assert.rejects(async () => assert.equal((await mutant.post({...input(), action: 'future_item_action'})).status, 202), {code: 'ERR_ASSERTION'});
    t.diagnostic('KILLED handwritten-actions: new command-table item action was rejected');
  } finally {await mutant.close();}
});
