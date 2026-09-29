// Isolated browser presentation fixture. No rAthena, MariaDB, or Production access.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'ops', 'ro-stack', 'dashboard');
const port = Number(process.env.MERCHANT_FIXTURE_PORT || 8917);
let revision = 20;
let generation = 10;
let zeny = 1000;
let amount = 2;
let postCount = 0;
let nextMode = 'CONFIRMED';
const commands = new Map();
function snapshot() {
  return { charId: 7, revision, inventoryGeneration: generation, zeny,
    map: 'prontera', available: true, consistent: true,
    inventory: [{ inventoryIndex: 4, inventoryGeneration: generation, itemId: 501, amount }],
    shops: [{ npcName: 'ToolDealer', targetMap: 'prontera', shopType: 'NORMAL_ZENY',
      buy: [{ itemId: 501, unitPrice: 50, maxQuantityPerCommand: 30000 }],
      sell: [{ inventoryIndex: 4, inventoryGeneration: generation, itemId: 501,
        amount, unitPrice: 25 }] }] };
}
function json(response, status, body) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store' });
  response.end(JSON.stringify(body));
}
const page = `<!doctype html><html lang="zh-Hant"><meta charset="utf-8">
<title>Merchant isolated browser fixture</title><link rel="stylesheet" href="/merchant-ui.css">
<style>body{background:#26364a;color:#f5e8c8;font:16px sans-serif;max-width:800px;margin:30px auto}
.window{background:#35455a;padding:16px;border:1px solid #9b8352}.titlebar{display:flex;justify-content:space-between}
button{padding:8px;margin:5px}.controls{margin:10px 0}</style>
<button data-tab="merchant">商店</button><section id="merchant" class="panel"><div class="window">
<div class="titlebar"><span>商店</span><span id="merchantStatus">開啟後讀取</span></div>
<div class="controls"><button id="merchantRefresh">更新商店資料</button>
<button id="merchantCheck" hidden>檢查結果</button></div>
<div id="merchantContent" class="merchant-content"></div></div></section>
<script type="module" src="/merchant-ui.mjs"></script></html>`;
createServer(async (request, response) => {
  const path = new URL(request.url, 'http://localhost').pathname;
  if (path === '/') { response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); response.end(page); return; }
  if (['/merchant-ui.mjs', '/merchant-contract.mjs', '/merchant-ui.css'].includes(path)) {
    const body = await readFile(join(root, path.slice(1)));
    response.writeHead(200, { 'content-type': path.endsWith('.css') ? 'text/css' : 'text/javascript' });
    response.end(body); return;
  }
  if (path === '/api/merchant') { json(response, 200, snapshot()); return; }
  if (path === '/metrics') { json(response, 200, { postCount, revision, generation, zeny, amount }); return; }
  if (path === '/test/next-stale') { nextMode = 'STALE'; json(response, 200, { nextMode }); return; }
  if (path === '/test/next-reject') { nextMode = 'REJECTED'; json(response, 200, { nextMode }); return; }
  if (/^\/api\/ro\/agents\/7\/ownership\/commands\/[0-9a-f-]+$/i.test(path)) {
    const command = commands.get(path.split('/').pop());
    if (!command) { json(response, 404, { error: 'command_not_found' }); return; }
    command.polls += 1;
    if (command.polls < 2) { json(response, 200, { command: { status: 'QUEUED' } }); return; }
    if (command.mode === 'REJECTED') {
      json(response, 200, { command: { status: 'REJECTED', reasonCode: 'INSUFFICIENT_ZENY' } });
      return;
    }
    if (!command.completed) {
      command.completed = true;
      revision += 1;
      generation += 1;
      if (command.operation === 'BUY') { zeny -= 50; amount += 1; }
      else { zeny += 25; amount -= 1; }
      command.receipt.resultingRevision = revision;
      command.receipt.inventoryGenerationAfter = generation;
      command.receipt.zenyAfter = zeny;
    }
    json(response, 200, { command: { status: 'CONFIRMED', receipt: command.receipt } });
    return;
  }
  if (path === '/api/ro/agents/7/ownership/commands' && request.method === 'POST') {
    let body = '';
    for await (const chunk of request) body += chunk;
    const payload = JSON.parse(body);
    if (nextMode === 'STALE') {
      nextMode = 'CONFIRMED';
      json(response, 409, { error: 'MERCHANT_SELECTION_STALE' }); return;
    }
    if (payload.expectedRevision !== revision ||
        (payload.action === 'service_shop_sell' &&
          (payload.inventoryIndex !== 4 || payload.inventoryGeneration !== generation))) {
      json(response, 409, { error: 'MERCHANT_SELECTION_STALE' }); return;
    }
    postCount += 1;
    const operation = payload.action === 'service_shop_buy' ? 'BUY' : 'SELL';
    const mode = nextMode;
    nextMode = 'CONFIRMED';
    commands.set(payload.commandId, { operation, mode, polls: 0, completed: false,
      receipt: { commandId: payload.commandId, npcName: 'ToolDealer', targetMap: 'prontera',
        operation, itemId: 501, inventoryIndex: operation === 'BUY' ? -1 : 4,
        quantity: 1, unitPrice: operation === 'BUY' ? 50 : 25,
        totalAmount: operation === 'BUY' ? 50 : 25,
        zenyBefore: zeny, zenyAfter: zeny,
        inventoryGenerationBefore: generation, inventoryGenerationAfter: generation,
        resultingRevision: revision, status: 'CONFIRMED' } });
    json(response, 202, { command: { status: 'QUEUED', commandId: payload.commandId } });
    return;
  }
  json(response, 404, { error: 'not_found' });
}).listen(port, '127.0.0.1', () => console.log(`merchant_fixture=http://127.0.0.1:${port}/`));
