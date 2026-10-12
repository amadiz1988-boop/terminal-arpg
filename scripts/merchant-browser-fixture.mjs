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
let secondAmount = 3;
const intents=[];
let postCount = 0;
let nextMode = 'CONFIRMED';
const commands = new Map();
function snapshot() {
  return { charId: 7, revision, inventoryGeneration: generation, zeny,
    map: 'prontera', available: true, consistent: true,
    inventory: [{ inventoryIndex: 4, inventoryGeneration: generation, itemId: 501, amount },{inventoryIndex: 8, inventoryGeneration: generation, itemId: 1201, amount: secondAmount}],
    shops: [{ npcName: 'ToolDealer', targetMap: 'prontera', shopType: 'NORMAL_ZENY',
      buy: [{ itemId: 501, unitPrice: 50, maxQuantityPerCommand: 30000 },{ itemId: 1201, unitPrice: 80, maxQuantityPerCommand: 30000 }],
      sell: [{ inventoryIndex: 4, inventoryGeneration: generation, itemId: 501,
        amount, unitPrice: 25 },{ inventoryIndex: 8, inventoryGeneration: generation, itemId: 1201, amount: secondAmount, unitPrice: 40 }] }] };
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
  if (path === '/metrics') { json(response, 200, { postCount, revision, generation, zeny, amount, secondAmount, intents }); return; }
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
      const change=command.operation==='BUY'?command.receipt.quantity:-command.receipt.quantity;
      zeny += command.operation==='BUY'?-command.receipt.totalAmount:command.receipt.totalAmount;
      if(command.receipt.itemId===501)amount+=change;else secondAmount+=change;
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
    if(commands.has(payload.commandId)){json(response,202,{command:{status:'QUEUED',commandId:payload.commandId}});return;}
    if(![501,1201].includes(payload.itemId)||!Number.isSafeInteger(payload.quantity)||payload.quantity<1){json(response,400,{error:'INVALID'});return;}
    if (payload.expectedRevision !== revision ||
        (payload.action === 'service_shop_sell' &&
          (payload.inventoryIndex !== (payload.itemId===501?4:8) || payload.inventoryGeneration !== generation))) {
      json(response, 409, { error: 'MERCHANT_SELECTION_STALE' }); return;
    }
    postCount += 1;intents.push(payload);
    const operation = payload.action === 'service_shop_buy' ? 'BUY' : 'SELL';
    const unitPrice=payload.itemId===501?(operation==='BUY'?50:25):(operation==='BUY'?80:40);
    const mode = nextMode;
    nextMode = 'CONFIRMED';
    commands.set(payload.commandId, { operation, mode, polls: 0, completed: false,
      receipt: { commandId: payload.commandId, npcName: 'ToolDealer', targetMap: 'prontera',
        operation, itemId: payload.itemId, inventoryIndex: operation === 'BUY' ? -1 : payload.inventoryIndex,
        quantity: payload.quantity, unitPrice,
        totalAmount: unitPrice*payload.quantity,
        zenyBefore: zeny, zenyAfter: zeny,
        inventoryGenerationBefore: generation, inventoryGenerationAfter: generation,
        resultingRevision: revision, status: 'CONFIRMED' } });
    json(response, 202, { command: { status: 'QUEUED', commandId: payload.commandId } });
    return;
  }
  json(response, 404, { error: 'not_found' });
}).listen(port, '127.0.0.1', () => console.log(`merchant_fixture=http://127.0.0.1:${port}/`));
