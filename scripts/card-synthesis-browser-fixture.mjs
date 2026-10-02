// Loopback rendering fixture for card synthesis. No DB, Native runtime, Production or gameplay execution.
// The draw here is a fixture stand-in; real draws happen only in Native service_card_synthesis.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {existsSync, readFileSync} from 'node:fs';
import {randomInt} from 'node:crypto';
import {resolve, extname, normalize, sep} from 'node:path';
import {parsePools, cardSynthesisSnapshot, validateCardSynthesisIntent} from '../ops/ro-stack/dashboard/card-synthesis-contract.mjs';
const root = resolve(import.meta.dirname, '../ops/ro-stack/dashboard');
const catalog = parsePools(JSON.parse(readFileSync(resolve(root, 'card-synthesis-pools.json'), 'utf8')));
const csv = process.env.CARD_CLASSIFICATION_CSV;
const names = {};
if (csv && existsSync(csv)) for (const line of readFileSync(csv, 'utf8').split(/\r?\n/).slice(1)) { const [id, , name] = line.split(','); if (id) names[id] = name; }
const N = catalog.pools.NORMAL.cards, B = catalog.pools.BOSS.cards, M = catalog.pools.MVP.cards;
let mode = 'SUCCESS', postCount = 0, hold = false, world;
const reset = () => {
  world = {revision: 30, generation: 5, zeny: 600000, map: 'g8l_hub', inventory: [
    {inventoryIndex: 0, itemId: N[0], amount: 3, equipMask: 0}, {inventoryIndex: 1, itemId: N[1], amount: 4, equipMask: 0},
    {inventoryIndex: 2, itemId: N[2], amount: 1, equipMask: 0}, {inventoryIndex: 3, itemId: B[0], amount: 3, equipMask: 0},
    {inventoryIndex: 4, itemId: M[0], amount: 2, equipMask: 0}, {inventoryIndex: 5, itemId: N[0], amount: 1, equipMask: 4},
    {inventoryIndex: 6, itemId: 501, amount: 20, equipMask: 0},
    {inventoryIndex: 7, itemId: N[3], amount: 5, equipMask: 0, bound: 2}, {inventoryIndex: 8, itemId: N[4], amount: 5, equipMask: 0, expire: 1767225600}]};
  if (mode === 'POOR') world.zeny = 5000;
  commands.clear(); postCount = 0; hold = false;
};
const commands = new Map(); reset();
const snapshot = () => cardSynthesisSnapshot({charId: 7, accountId: 2, maxAgeMs: 15000, catalog,
  state: {charId: 7, accountId: 2, agentEnabled: true, controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', revision: world.revision},
  live: {resident: true, accountId: 2, ageMs: 200, zeny: world.zeny, revision: world.revision, map: world.map},
  model: {character: {revision: world.revision, inventoryGeneration: world.generation},
    inventory: world.inventory.map(({bound = 0, expire = 0, ...r}) => ({...r, inventoryGeneration: world.generation,
      itemIdentity: {itemId: r.itemId, bound, expireTime: expire, equip: r.equipMask}}))}});
const commit = (c) => {
  const p = c.intent, pool = catalog.pools[p.pool], result = pool.cards[randomInt(pool.cards.length)];
  for (const l of p.inputs) { const row = world.inventory.find(r => r.inventoryIndex === l.inventoryIndex); row.amount -= l.quantity; }
  world.inventory = world.inventory.filter(r => r.amount > 0);
  const stack = world.inventory.find(r => r.itemId === result && r.equipMask === 0);
  if (stack) stack.amount += 1; else world.inventory.push({inventoryIndex: Math.max(...world.inventory.map(r => r.inventoryIndex)) + 1, itemId: result, amount: 1, equipMask: 0});
  const before = world.zeny; world.zeny -= pool.zenyCost; const genBefore = world.generation; world.generation += 1; world.revision += 1;
  c.receipt = {commandId: p.commandId, npcName: p.npcName, targetMap: p.targetMap, operation: 'CARD_SYNTHESIS', pool: p.pool,
    inputCount: pool.inputCount, inputs: p.inputs, selection: 'EQUAL_CHANCE', poolSize: pool.poolSize, resultItemId: result,
    zenyCost: pool.zenyCost, zenyBefore: before, zenyAfter: world.zeny, inventoryGenerationBefore: genBefore,
    inventoryGenerationAfter: world.generation, resultingRevision: world.revision, status: 'CONFIRMED'};
  c.status = 'CONFIRMED'; c.resultingRevision = world.revision;
};
const json = (res, status, v) => { res.writeHead(status, {'Content-Type': 'application/json', 'Cache-Control': 'no-store'}); res.end(JSON.stringify(v)); };
// Same stylesheet set, in the same order, as the production page.
const styles = [...readFileSync(resolve(root, 'index.html'), 'utf8').matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map(m => `<link rel="stylesheet" href="${m[1]}">`).join('');
const page = `<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Card synthesis isolated acceptance</title>
${styles}
<style>body{display:block;margin:0;padding:12px}main{max-width:900px;margin:auto}main>p,#metrics{color:#f4e8c9}.fixture-controls{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:10px}#host{position:relative;min-height:560px}</style>
<main><p>隔離畫面驗收，無真實交易</p><div class="fixture-controls">
<button data-mode="SUCCESS">SUCCESS</button><button data-mode="REJECT">REJECT INVENTORY_FULL</button><button data-mode="REJECT_ZENY">REJECT ZENY_INSUFFICIENT</button><button data-mode="POOR">LOW ZENY</button><button data-mode="UNKNOWN">RESULT_UNKNOWN</button><button id="hold">暫停確認</button><button id="release">允許確認</button></div>
<output id="metrics">POST 0</output><div id="host" class="service-entry-host"></div>
<script>window.__names=${JSON.stringify(names)};window.roAssetResolver={resolveItemAsset:r=>({name:window.__names[r.itemId]||('物品 #'+r.itemId)})};</script>
<script type="module">
import {cardSynthesisSurface} from '/card-synthesis-ui.mjs';
import {CardSynthesisController} from '/card-synthesis-session.mjs';
import {openSurface} from '/krm-frozen-shared.mjs';
let scene;const c=new CardSynthesisController({update:(s,snap,d)=>{if(scene?.isConnected)scene.render(s,snap,d);}});
window.__controller=c;await c.read();scene=cardSynthesisSurface(c);openSurface(scene,document.getElementById('host'));await c.resume();
for(const b of document.querySelectorAll('[data-mode]'))b.onclick=async()=>{await fetch('/fixture/'+b.dataset.mode,{method:'POST'});localStorage.removeItem('card-synthesis-pending-7');location.reload();};
for(const id of ['hold','release'])document.getElementById(id).onclick=()=>fetch('/fixture/'+id,{method:'POST'});
setInterval(async()=>{const m=await(await fetch('/metrics')).json();document.querySelector('#metrics').textContent='POST '+m.postCount+' · commands '+m.commands;},300);
</script></main></html>`;
const server = createServer(async (req, res) => { try {
  const path = new URL(req.url, 'http://localhost').pathname;
  if (path === '/') { res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'}); res.end(page); return; }
  if (path === '/metrics') { json(res, 200, {postCount, commands: commands.size, mode}); return; }
  // Static view of the real page markup (no session, no app data) for the navigation/entry check.
  if (path === '/real-index') { res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'}); res.end(await readFile(resolve(root, 'index.html'))); return; }
  if (path.startsWith('/fixture/') && req.method === 'POST') {
    const flag = path.split('/').pop();
    if (['SUCCESS', 'REJECT', 'REJECT_ZENY', 'POOR', 'UNKNOWN'].includes(flag)) { mode = flag; reset(); }
    if (flag === 'hold') hold = true; if (flag === 'release') hold = false;
    json(res, 200, {mode}); return;
  }
  if (path === '/api/card_synthesis') { json(res, 200, snapshot()); return; }
  if (path === '/api/ro/agents/7/ownership/commands' && req.method === 'POST') {
    let raw = ''; for await (const chunk of req) raw += chunk; const p = JSON.parse(raw);
    if (!commands.has(p.commandId)) {
      try { validateCardSynthesisIntent(snapshot(), p); } catch { json(res, 409, {error: 'CARD_SYNTHESIS_SELECTION_STALE'}); return; }
      postCount++; commands.set(p.commandId, {commandId: p.commandId, action: p.action, status: 'ACCEPTED', polls: 0, intent: p, reasonCode: ''});
    }
    json(res, 202, {command: {commandId: p.commandId, status: 'QUEUED'}}); return;
  }
  if (path.startsWith('/api/ro/agents/7/ownership/commands/')) {
    const c = commands.get(path.split('/').pop()); if (!c) { json(res, 404, {error: 'command_not_found'}); return; }
    if (!hold && ++c.polls >= 3 && c.status === 'ACCEPTED') {
      if (mode === 'SUCCESS') commit(c);
      else if (mode === 'REJECT') { c.status = 'REJECTED'; c.reasonCode = 'INVENTORY_FULL'; }
      else if (mode === 'REJECT_ZENY') { c.status = 'REJECTED'; c.reasonCode = 'ZENY_INSUFFICIENT'; }
      else c.reasonCode = 'CARD_SYNTHESIS_RESULT_UNKNOWN';
    }
    const {intent, polls, ...view} = c; json(res, 200, {command: view}); return;
  }
  const file = normalize(resolve(root, '.' + decodeURIComponent(path)));
  if (file.startsWith(root + sep) && ['.mjs', '.js', '.css'].includes(extname(file)) && existsSync(file)) {
    res.writeHead(200, {'Content-Type': extname(file) === '.css' ? 'text/css' : 'text/javascript'}); res.end(await readFile(file)); return;
  }
  json(res, 404, {error: 'not_found'});
} catch (error) { json(res, 500, {error: error.message}); } });
const port = Number(process.env.CARD_SYNTHESIS_FIXTURE_PORT || 18931);
server.listen(port, '127.0.0.1', () => console.log(`card_synthesis_fixture=http://127.0.0.1:${port}/`));
