// CI-824-TW World Tree isolated Browser fixture. Serves the real Dashboard modules and
// styles with a synthetic in-memory API. No SQL, Native, Production or player data;
// the TEST_ONLY service and its rewards exist only in this process.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import * as handler from '../ops/ro-stack/dashboard/world-tree/handlers/item_exchange.mjs';
import {serviceSnapshot, validateServiceIntent} from '../ops/ro-stack/dashboard/world-tree/core.mjs';
const dash = path.resolve(import.meta.dirname, '../ops/ro-stack/dashboard');
const mime = {'.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.html': 'text/html'};
export const FIXTURE_SERVICE = Object.freeze({serviceId: 'exchange_test_a', kind: 'EXCHANGE_TEST_A', npcName: 'G8L_WtExchangeA',
  targetMap: 'g8l_hub', displayName: 'Exchange Clerk A', title: '測試兌換 A', handlerId: 'item_exchange',
  action: 'service_item_exchange', operation: 'ITEM_EXCHANGE', open: 'ENABLED', fee: {status: 'SET', zeny: 500},
  environment: 'TEST_ONLY', params: {inputItemId: 909, inputQuantity: 3}});
const REWARDS = [607, 608, 985]; // fixture-only, chosen by the "server" from the command id
const page = String.raw`<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>World Tree fixture</title>
<link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/ro-ui-kit.css">
<link rel="stylesheet" href="/krm-frozen.css"><link rel="stylesheet" href="/world-tree/ui.css"></head>
<body><main><section class="panel active"><div class="service-entry-host" id="host"></div></section></main>
<script type="module" src="/fixture/app.mjs"></script></body></html>`;
const app = String.raw`import {WorldTreeServiceController} from '/world-tree/core.mjs';
import {serviceSurface} from '/world-tree/ui.mjs';
import * as handler from '/world-tree/handlers/item_exchange.mjs';
import * as ui from '/world-tree/handlers/item_exchange-ui.mjs';
import {openSurface, closeSurface} from '/krm-frozen-shared.mjs';
let scene;
window.openService = async () => {
  const service = await (await fetch('/fixture/service')).json();
  const controller = new WorldTreeServiceController({service, handler, pollMs: 250,
    update: (s, snap, d) => { if (scene?.isConnected) scene.render(s, snap, d); }});
  await controller.read();
  scene = serviceSurface(controller, ui, service); openSurface(scene, document.querySelector('#host'));
  await controller.resume(); window.controller = controller;
};
window.closeService = () => { closeSurface(); scene = null; };
await window.openService(); window.fixtureReady = true;`;

export function createFixture() {
  const state = {zeny: 10000, gen: 7, rev: 40, map: 'g8l_hub', mode: 'CONFIRM', delayMs: 1200, pending: false,
    inventory: [{inventoryIndex: 0, itemId: 909, amount: 2, equipMask: 0}, {inventoryIndex: 3, itemId: 909, amount: 5, equipMask: 0},
      {inventoryIndex: 5, itemId: 501, amount: 9, equipMask: 0}]};
  const commands = new Map(), metrics = {posts: 0, executions: {}};
  const service = () => state.pending ? {...FIXTURE_SERVICE, open: 'DISABLED', fee: {status: 'PENDING'}} : FIXTURE_SERVICE;
  const snapshot = () => serviceSnapshot({service: service(), handler, charId: 9, accountId: 3, maxAgeMs: 60000,
    state: {charId: 9, accountId: 3, agentEnabled: true, controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', revision: state.rev},
    live: {resident: true, accountId: 3, ageMs: 10, zeny: state.zeny, revision: state.rev, map: state.map},
    model: {character: {revision: state.rev, inventoryGeneration: state.gen}, inventory: state.inventory.map(r => ({...r, inventoryGeneration: state.gen}))}});
  const execute = c => {
    if (c.done) return;
    c.done = true; metrics.executions[c.commandId] = (metrics.executions[c.commandId] ?? 0) + 1;
    if (c.mode === 'INVENTORY_FULL') { c.status = 'REJECTED'; c.reasonCode = 'INVENTORY_FULL'; return; }
    if (c.mode === 'UNKNOWN') { c.status = 'ACCEPTED'; c.reasonCode = 'ITEM_EXCHANGE_RESULT_UNKNOWN'; return; }
    const before = {zeny: state.zeny, gen: state.gen};
    for (const l of c.body.inputs) { const r = state.inventory.find(x => x.inventoryIndex === l.inventoryIndex); r.amount -= l.quantity; }
    state.inventory = state.inventory.filter(r => r.amount > 0);
    const resultItemId = REWARDS[parseInt(c.commandId.slice(0, 8), 16) % REWARDS.length];
    state.inventory.push({inventoryIndex: 20 + Object.keys(metrics.executions).length, itemId: resultItemId, amount: 1, equipMask: 0});
    state.zeny -= 500; state.gen += 1; state.rev += 1;
    c.status = 'CONFIRMED'; c.resultingRevision = state.rev;
    c.receipt = {status: 'CONFIRMED', operation: 'ITEM_EXCHANGE', commandId: c.commandId, npcName: c.body.npcName, targetMap: c.body.targetMap,
      inputs: c.body.inputs, resultItemId, resultAmount: 1, zenyCost: 500, zenyBefore: before.zeny, zenyAfter: state.zeny,
      inventoryGenerationBefore: before.gen, inventoryGenerationAfter: state.gen, resultingRevision: state.rev};
  };
  const json = (res, body, status = 200) => { res.writeHead(status, {'content-type': 'application/json', 'cache-control': 'no-store'}); res.end(JSON.stringify(body)); };
  const read = req => new Promise(r => { let s = ''; req.on('data', d => s += d); req.on('end', () => r(s ? JSON.parse(s) : {})); });
  const server = createServer(async (req, res) => { try {
    const url = new URL(req.url, 'http://fixture'), p = url.pathname;
    if (p === '/' || p === '/fixture/page') { res.writeHead(200, {'content-type': 'text/html; charset=utf-8'}); return res.end(page); }
    if (p === '/fixture/app.mjs') { res.writeHead(200, {'content-type': 'text/javascript'}); return res.end(app); }
    if (p === '/fixture/service') return json(res, service());
    if (p === '/fixture/metrics') return json(res, {...metrics, zeny: state.zeny, inventory: state.inventory});
    if (p === '/fixture/config') { Object.assign(state, await read(req)); return json(res, {mode: state.mode}); }
    if (p === '/api/exchange_test_a') return json(res, snapshot());
    if (p === '/api/ro/agents/9/ownership/commands' && req.method === 'POST') {
      const body = await read(req); metrics.posts++;
      if (!commands.has(body.commandId)) {
        try { validateServiceIntent(snapshot(), handler, service(), body); }
        catch (error) { return json(res, {error: error.message}, 409); }
        commands.set(body.commandId, {commandId: body.commandId, action: body.action, body, status: 'QUEUED', mode: state.mode, at: Date.now()});
      }
      if (state.mode === 'DROP_POST') { commands.get(body.commandId).mode = 'CONFIRM'; return json(res, {error: 'gateway'}, 502); }
      return json(res, {command: {commandId: body.commandId, status: 'QUEUED'}}, 202);
    }
    const m = p.match(/^\/api\/ro\/agents\/9\/ownership\/commands\/([0-9a-f-]{36})$/);
    if (m) {
      const c = commands.get(m[1]); if (!c) return json(res, {error: 'command_not_found'}, 404);
      if (Date.now() - c.at >= state.delayMs) execute(c);
      const {body, done, mode, at, ...command} = c; return json(res, {command});
    }
    const file = path.join(dash, decodeURIComponent(p));
    if (!file.startsWith(dash)) { res.writeHead(403); return res.end(); }
    const bytes = await readFile(file);
    res.writeHead(200, {'content-type': mime[path.extname(file)] ?? 'application/octet-stream'}); res.end(bytes);
  } catch { res.writeHead(404); res.end(); } });
  return {server, state, metrics};
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const {server} = createFixture();
  const port = Number(process.env.WORLD_TREE_FIXTURE_PORT || 18961);
  server.listen(port, '127.0.0.1', () => console.log(`WORLD_TREE_FIXTURE http://127.0.0.1:${port}/fixture/page`));
}
