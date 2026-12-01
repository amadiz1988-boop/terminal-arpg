// Loopback rendering fixture for card synthesis. No DB, Native runtime, Production or gameplay execution.
// The draw here is a fixture stand-in; real draws happen only in Native service_card_synthesis.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {randomInt, createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {resolve, extname, normalize, sep} from 'node:path';
import {parsePools, cardSynthesisSnapshot, validateCardSynthesisIntent} from '../ops/ro-stack/dashboard/card-synthesis-contract.mjs';
import {resolveItemAsset} from '../ops/ro-stack/ro-asset-resolver.mjs';
import {CARD_ALCHEMIST_BGM, CARD_ALCHEMIST_FILM} from '../ops/ro-stack/dashboard/card-alchemist-film.mjs';
const root = resolve(import.meta.dirname, '../ops/ro-stack/dashboard');
// Same fixture and measurement hooks can serve the exact pre-change UI, without a checkout/copy.
const uiBaselineSha = process.env.CARD_SYNTHESIS_UI_BASELINE_SHA || '';
if (uiBaselineSha && !/^[0-9a-f]{40}$/.test(uiBaselineSha)) throw Error('FIXTURE_UI_BASELINE_SHA_INVALID');
const baselineUi = uiBaselineSha ? execFileSync('git', ['show', uiBaselineSha + ':ops/ro-stack/dashboard/card-synthesis-ui.mjs'],
  {cwd: resolve(import.meta.dirname, '..'), encoding: 'utf8'}) : null;
const catalog = parsePools(JSON.parse(readFileSync(resolve(root, 'card-synthesis-pools.json'), 'utf8')));
const csv = process.env.CARD_CLASSIFICATION_CSV;
const names = {};
if (csv && existsSync(csv)) for (const line of readFileSync(csv, 'utf8').split(/\r?\n/).slice(1)) { const [id, , name] = line.split(','); if (id) names[id] = name; }
const N = catalog.pools.NORMAL.cards, B = catalog.pools.BOSS.cards, M = catalog.pools.MVP.cards;
// Optional local original-client art (private, never committed): RO_CLIENT_PUBLIC points at a public/ dir
// holding /ro/client/items/*.png; the verified index decides which cards have card-art.
const clientPublic = process.env.RO_CLIENT_PUBLIC;
const privateManifestPath = process.env.CARD_ART_PRIVATE_MANIFEST;
const admittedArt = new Map();
if (privateManifestPath) {
  const bytes = readFileSync(privateManifestPath);
  if (createHash('sha256').update(bytes).digest('hex') !== process.env.CARD_ART_PRIVATE_MANIFEST_SHA256)
    throw Error('CARD_ART_PRIVATE_MANIFEST_HASH_MISMATCH');
  const manifest = JSON.parse(bytes);
  if (manifest.schema !== 'g106-card-art-private-admission-candidate/1' || !manifest.candidateOnly || manifest.productionAdmitted)
    throw Error('CARD_ART_PRIVATE_MANIFEST_SCOPE');
  for (const entry of manifest.entries) {
    const base = manifest.roots[entry.root];
    if (!base || !/^\/ro\/client\/items\//.test(entry.webPath) || !entry.webPath.endsWith('.png') ||
      !/^[0-9a-f]{64}$/.test(entry.sha256) || entry.relativePath.split(/[\\/]/).some(p => !p || p === '..' || p === '.') ||
      entry.relativePath.includes(':') || admittedArt.has(entry.webPath)) throw Error('CARD_ART_PRIVATE_ENTRY_INVALID');
    const file = resolve(base, entry.relativePath);
    if (!file.startsWith(resolve(base) + sep)) throw Error('CARD_ART_PRIVATE_PATH_ESCAPE');
    admittedArt.set(entry.webPath, {...entry, file});
  }
}
const assets = {};
const imageRoles = new Map();
if (privateManifestPath) {
  // Serialize the actual shared resolver's results, not a second ItemID-to-art mapping.
  for (const itemId of catalog.poolOf.keys()) {
    const r = resolveItemAsset({itemId});
    assets[itemId] = {name: r.name, asset: r.asset, cardArt: r.cardArt ?? null};
    for (const art of [r.asset, r.cardArt]) if (art?.webPath && !admittedArt.has(art.webPath))
      throw Error('CARD_ART_PRIVATE_BINDING_MISSING_' + itemId);
  }
} else if (clientPublic && existsSync(clientPublic)) {
  const idx = JSON.parse(readFileSync(resolve(import.meta.dirname, '../docs/ro-asset-index/items.json'), 'utf8'));
  for (const e of idx.entries) if (catalog.poolOf.has(e.itemId) && e.icon?.assetRole === 'card-art' && e.icon.verified && existsSync(resolve(clientPublic, '.' + e.icon.webPath)))
    assets[e.itemId] = {name: e.zhHantName, asset: {assetRole: 'card-art', verified: true, webPath: e.icon.webPath}};
}
const fixedArtResults = JSON.parse(process.env.CARD_SYNTHESIS_FIXTURE_ART_RESULTS || '{}');
for (const r of Object.values(assets)) for (const a of [r.asset, r.cardArt]) if (a?.webPath) {
  const role = a.assetRole;
  if (!['card-art', 'item-icon'].includes(role) || (imageRoles.has(a.webPath) && imageRoles.get(a.webPath) !== role))
    throw Error('FIXTURE_IMAGE_ROLE_CONFLICT');
  imageRoles.set(a.webPath, role);
}
for (const path of admittedArt.keys()) if (!imageRoles.has(path)) throw Error('FIXTURE_IMAGE_ROLE_UNKNOWN');
for (const [pool, itemId] of Object.entries(fixedArtResults))
  if (catalog.poolOf.get(itemId) !== pool || !assets[itemId]?.cardArt?.verified) throw Error('FIXTURE_ART_RESULT_NOT_ADMITTED');
let mode = 'SUCCESS', postCount = 0, hold = false, world, activeCharId = 7; let artRequests = 0;
const artRequestPaths = new Set();
let activeArtRequests = 0, maxActiveArtRequests = 0;
const imageStats = {'card-art': {requests: 0, active: 0, peak: 0}, 'item-icon': {requests: 0, active: 0, peak: 0}};
const imageTrace = [], activeImages = new Map();
// Opt-in deterministic transport delay and visible timing output for feedback audits.
const feedbackAuditMs = Number(process.env.CARD_SYNTHESIS_FEEDBACK_AUDIT_MS || 0);
if (!Number.isInteger(feedbackAuditMs) || feedbackAuditMs < 0 || feedbackAuditMs > 2000) throw Error('FIXTURE_FEEDBACK_DELAY_INVALID');
const concurrencyDelayMs = Number(process.env.CARD_ART_CONCURRENCY_DELAY_MS || 0);
if (!Number.isInteger(concurrencyDelayMs) || concurrencyDelayMs < 0 || concurrencyDelayMs > 1000) throw Error('FIXTURE_IMAGE_DELAY_INVALID');
let artDelayMs = 0, failArt = false;
const imageMetrics = () => ({imageRoles: Object.fromEntries(['card-art', 'item-icon'].map(r => [r, [...imageRoles.values()].filter(x => x === r).length])),
  imageStats, imageTrace, artRequests, maxActiveArtRequests, concurrencyDelayMs, postCount, mode});
const metricsOutput = process.env.CARD_ART_METRICS_OUTPUT;
const reset = () => {
  activeCharId = 7;
  world = {revision: 30, generation: 5, zeny: 600000, map: 'g8l_hub', inventory: [
    {inventoryIndex: 0, itemId: N[0], amount: 3, equipMask: 0}, {inventoryIndex: 1, itemId: N[1], amount: 4, equipMask: 0},
    {inventoryIndex: 2, itemId: N[2], amount: 1, equipMask: 0}, {inventoryIndex: 3, itemId: B[0], amount: 3, equipMask: 0},
    {inventoryIndex: 4, itemId: M[0], amount: 2, equipMask: 0}, {inventoryIndex: 5, itemId: N[0], amount: 1, equipMask: 4},
    {inventoryIndex: 6, itemId: 501, amount: 20, equipMask: 0},
    {inventoryIndex: 7, itemId: N[3], amount: 5, equipMask: 0, bound: 2}, {inventoryIndex: 8, itemId: N[4], amount: 5, equipMask: 0, expire: 1767225600},
    {inventoryIndex: 9, itemId: N[5], amount: 300, equipMask: 0}, {inventoryIndex: 10, itemId: B[1], amount: 12, equipMask: 0}]};
  if (mode === 'POOR') world.zeny = 5000;
  if (mode === 'UPGRADE' || mode === 'SUCCESS' || mode === 'ART') world.zeny = 30000000;
  if (mode === 'ART') world.inventory.find(r => r.itemId === M[0]).amount = 6;
  commands.clear(); postCount = 0; hold = false;
};
const commands = new Map(); reset();
const snapshot = () => cardSynthesisSnapshot({charId: activeCharId, accountId: 2, maxAgeMs: 15000, catalog,
  state: {charId: activeCharId, accountId: 2, agentEnabled: true, controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', revision: world.revision},
  live: {resident: true, accountId: 2, ageMs: 200, zeny: world.zeny, revision: world.revision, map: world.map},
  model: {character: {revision: world.revision, inventoryGeneration: world.generation},
    inventory: world.inventory.map(({bound = 0, expire = 0, ...r}) => ({...r, inventoryGeneration: world.generation,
      itemIdentity: {itemId: r.itemId, bound, expireTime: expire, equip: r.equipMask}}))}});
const commit = (c) => {
  // Fixture stand-in for Native: same upgrade-then-equal-chance shape; UPGRADE mode forces every roll.
  const p = c.intent, pool = catalog.pools[p.pool], batch = p.batchCount;
  const results = Array.from({length: batch}, () => {
    const upgraded = mode !== 'ART' && !!pool.upgrade && (mode === 'UPGRADE' || randomInt(10000) < pool.upgrade.chanceBasisPoints);
    const out = catalog.pools[upgraded ? pool.upgrade.targetPool : p.pool];
    return {itemId: mode === 'ART' ? fixedArtResults[out.name] : out.cards[randomInt(out.cards.length)], pool: out.name, upgraded};
  });
  for (const l of p.inputs) { const row = world.inventory.find(r => r.inventoryIndex === l.inventoryIndex); row.amount -= l.quantity; }
  world.inventory = world.inventory.filter(r => r.amount > 0);
  for (const {itemId} of results) {
    const stack = world.inventory.find(r => r.itemId === itemId && r.equipMask === 0);
    if (stack) stack.amount += 1; else world.inventory.push({inventoryIndex: Math.max(...world.inventory.map(r => r.inventoryIndex)) + 1, itemId, amount: 1, equipMask: 0});
  }
  const before = world.zeny; const genBefore = world.generation; world.generation += 1; world.revision += 1;
  c.receipt = {commandId: p.commandId, npcName: p.npcName, targetMap: p.targetMap, operation: 'CARD_SYNTHESIS', pool: p.pool,
    batchCount: batch, inputCount: pool.inputCount * batch, inputs: p.inputs, selection: 'EQUAL_CHANCE', poolSize: pool.poolSize,
    upgrade: pool.upgrade, results, zenyBefore: before, zenyAfter: world.zeny, inventoryGenerationBefore: genBefore,
    inventoryGenerationAfter: world.generation, resultingRevision: world.revision, status: 'CONFIRMED'};
  c.status = 'CONFIRMED'; c.resultingRevision = world.revision;
};
const viewers = new Set();
const commandView = ({intent, ...command}) => command;
const settle = c => {
  if (hold || c.status !== 'ACCEPTED' || commands.get(c.commandId) !== c) return;
  if (mode === 'SUCCESS' || mode === 'UPGRADE' || mode === 'ART' || mode === 'POOR') commit(c);
  else if (mode === 'REJECT') { c.status = 'REJECTED'; c.reasonCode = 'INVENTORY_FULL'; }
  else c.reasonCode = 'CARD_SYNTHESIS_RESULT_UNKNOWN';
  const data = JSON.stringify({characterId: c.charId, command: commandView(c)});
  for (const viewer of viewers) viewer.write(`event: command\ndata: ${data}\n\n`);
};
const json = (res, status, v) => { res.writeHead(status, {'Content-Type': 'application/json', 'Cache-Control': 'no-store'}); res.end(JSON.stringify(v)); };
// Same stylesheet set, in the same order, as the production page.
const styles = [...readFileSync(resolve(root, 'index.html'), 'utf8').matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map(m => `<link rel="stylesheet" href="${m[1]}">`).join('');
const page = `<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Card synthesis isolated acceptance</title>
${styles}
<style>body{margin:0;padding:12px}#game{max-width:900px;margin:auto}.fixture-bar{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:0 0 10px;padding:6px 10px;border:1px solid rgb(255 255 255/55%);border-radius:12px;background:rgb(255 255 255/35%);-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px);font:600 13px 'Microsoft JhengHei',sans-serif;color:#1c2a3a}.fixture-bar button{min-height:32px;padding:0 12px;border:1px solid rgb(255 255 255/70%);border-radius:16px;background:rgb(255 255 255/55%);font:inherit;color:inherit;cursor:pointer}.fixture-bar button[aria-pressed=true]{background:linear-gradient(#6f9ad6,#3f69a8);color:#fff}.fixture-qa{display:none}body.qa .fixture-qa{display:contents}#metrics{margin-left:auto;font-weight:400}</style>
<div id="game"><div class="fixture-bar"><span>預覽（模擬交易）</span>
<button data-mode="SUCCESS">一般機率</button><button data-mode="UPGRADE">必定升階</button>
<span class="fixture-qa"><button data-mode="ART">新卡圖驗證</button><button id="art-delay">圖片延遲</button><button id="art-fail">圖片失敗</button><button data-mode="REJECT">REJECT INVENTORY_FULL</button><button data-mode="POOR">LOW ZENY</button><button data-mode="UNKNOWN">RESULT_UNKNOWN</button><button id="hold">暫停確認</button><button id="release">允許確認</button><button id="switch-character">切換測試角色</button></span>
<output id="metrics">送出 0 次</output></div>
<section id="card_synthesis" class="panel active"><div id="host" class="service-entry-host" data-service-kind="CARD_SYNTHESIS"></div></section>
<script>window.__names=${JSON.stringify(names)};window.__assets=${JSON.stringify(assets)};window.roAssetResolver={resolveItemAsset:r=>({...window.__assets[r.itemId],name:window.__assets[r.itemId]?.name||window.__names[r.itemId]||('物品 #'+r.itemId)})};</script>
<script type="module">
import {cardSynthesisSurface} from '/card-synthesis-ui.mjs';
import {CardSynthesisController} from '/card-synthesis-session.mjs';
import {openSurface} from '/krm-frozen-shared.mjs';
import '/state-delta.js';
// Subscribe before creating the controller, as on the real Dashboard.
let scene,c;const stream=new EventSource('/api/state-stream');
stream.addEventListener('command',event=>{
  const data=JSON.parse(event.data);
  if(Number(data.characterId)===c?.snapshot?.charId)globalThis.StateDelta.commands.deliver(data);
});
await new Promise((resolve,reject)=>{
  stream.addEventListener('open',resolve,{once:true});
  stream.addEventListener('error',reject,{once:true});
});
window.addEventListener('pagehide',()=>stream.close(),{once:true});
c=new CardSynthesisController({update:(s,snap,d)=>{if(scene?.isConnected)scene.render(s,snap,d);}});
if(new URLSearchParams(location.search).has('qa'))document.body.classList.add('qa');
window.__controller=c;
if(new URLSearchParams(location.search).has('preview')) {
  scene=cardSynthesisSurface(c);openSurface(scene,document.getElementById('host'));
  await c.read();scene.render(c.state,c.snapshot,c.detail);
} else {await c.read();scene=cardSynthesisSurface(c);openSurface(scene,document.getElementById('host'));}
await c.resume();
if (${feedbackAuditMs} > 0) {
  const out=document.createElement('output'); out.id='feedback-timing'; out.setAttribute('aria-label','隔離延遲量測');
  out.style.cssText='max-width:100%;overflow-wrap:anywhere;min-width:0';
  document.querySelector('.fixture-bar').append(out);
  let start=0, timing=null, windowFramePending=false;
  const elapsed=()=>+(performance.now()-start).toFixed(2);
  const publish=()=>{out.textContent=JSON.stringify(timing);window.__cardSynthesisTiming=timing;};
  const send=c.request.bind(c);
  c.request=async(path,options)=>{
    const sample=timing;
    const phase=options?.method==='POST'?'POST':path==='/api/card_synthesis'?(c.state==='VALIDATING'?'FRESH_READ':'RESULT_READBACK'):'COMMAND';
    const entry=sample?{phase,startMs:elapsed()}:null;if(entry)sample.requests.push(entry);
    try {const body=await send(path,options);if(entry){entry.endMs=elapsed();if(body.command)entry.commandStatus=body.command.status;}return body;}
    catch(error){if(entry){entry.endMs=elapsed();entry.error=error.message;}throw error;}
    finally{if(sample===timing)publish();}
  };
  document.addEventListener('submit',event=>{
    if (!event.target.matches('.card-synthesis-confirm-body') && !event.target.querySelector('.card-synthesis-confirm-body')) return;
    if(c.busy||c.pending)return;
    start=performance.now(); windowFramePending=false;
    timing={layer:'ISOLATED_BROWSER',uiBaselineSha:${JSON.stringify(uiBaselineSha || 'WORKING_TREE')},injectedReadMs:${feedbackAuditMs},requests:[],windowVisibleDefinition:'visible .csr-stage/.csr-panel bounds after two requestAnimationFrame callbacks; paint opportunity, not pixel timestamp'};
  },true);
  new MutationObserver(()=>{
    if (!timing) return;
    if (timing.feedbackMs === undefined && ['VALIDATING','SUBMITTING','WAITING_CONFIRMATION'].includes(scene.dataset.state)) {
      timing.feedbackMs=+(performance.now()-start).toFixed(2);
      timing.feedbackText=scene.querySelector('.card-synthesis-notice').textContent;
      timing.controlsDisabled=scene.querySelector('.card-synthesis-submit').disabled;
    }
    const stage=scene.querySelector('.csr-stage'),panel=stage?.querySelector('.csr-panel');
    if(timing.windowDomMs===undefined&&stage){timing.windowDomMs=elapsed();timing.windowPhase=stage.dataset.phase||'CONFIRMED_REEL';timing.reelBeforeConfirmation=!!stage.querySelector('.csr-lane')&&scene.dataset.state!=='CONFIRMED';}
    if(timing.windowVisibleMs===undefined&&panel&&!windowFramePending){
      windowFramePending=true;const sample=timing;
      requestAnimationFrame(()=>requestAnimationFrame(()=>{
        if(sample!==timing)return;
        const current=scene.querySelector('.csr-stage .csr-panel'),rect=current?.getBoundingClientRect(),style=current&&getComputedStyle(current);
        if(rect?.width>0&&rect.height>0&&style.visibility!=='hidden'&&style.display!=='none'&&+style.opacity>0){timing.windowVisibleMs=elapsed();publish();}
        windowFramePending=false;
      }));
    }
    if (timing.reelVisibleMs === undefined && scene.querySelector('.csr-lane')) timing.reelVisibleMs=elapsed();
    if (timing.confirmedDomMs === undefined && scene.dataset.state==='CONFIRMED') timing.confirmedDomMs=+(performance.now()-start).toFixed(2);
    publish();
  }).observe(scene,{subtree:true,attributes:true,childList:true,characterData:true});
}

const current=(await(await fetch('/metrics')).json()).mode;
for(const b of document.querySelectorAll('[data-mode]')){b.setAttribute('aria-pressed',String(b.dataset.mode===current));b.onclick=async()=>{await fetch('/fixture/'+b.dataset.mode,{method:'POST'});localStorage.removeItem('card-synthesis-pending-7');location.reload();};}
for(const id of ['hold','release'])document.getElementById(id).onclick=()=>fetch('/fixture/'+id,{method:'POST'});
for(const id of ['art-delay','art-fail'])document.getElementById(id).onclick=()=>fetch('/fixture/'+id,{method:'POST'});
document.getElementById('switch-character').onclick=async()=>{await fetch('/fixture/switch-character',{method:'POST'});await c.read();scene.render(c.state,c.snapshot,c.detail);};
setInterval(async()=>{const m=await(await fetch('/metrics')).json();document.querySelector('#metrics').textContent='送出 '+m.postCount+' 次';},500);
</script></div></html>`;
const server = createServer(async (req, res) => { try {
  const path = new URL(req.url, 'http://localhost').pathname;
  const bbPrefix = '/ro/client/effects/bbonline-card-synthesis/';
  // 五疼遊戲 film: private local asset directory, two admitted files only.
  const filmPrefix = '/assets/ui-themes/card-alchemist/';
  if (path.startsWith(filmPrefix)) {
    const part = path.slice(filmPrefix.length), filmRoot = process.env.CARD_ALCHEMIST_FILM_ROOT;
    // Product requests the content-hash name; the private directory still stores the unhashed source.
    const admitted = new Map([
      [CARD_ALCHEMIST_FILM.src, 'wuteng-loop.mp4'],
      [CARD_ALCHEMIST_FILM.poster, 'wuteng-poster.jpg'],
      [CARD_ALCHEMIST_BGM.src, 'wuteng-bgm.mp3'],
    ].map(([url, source]) => [url.slice(filmPrefix.length), source]));
    if (!filmRoot || !admitted.has(part)) { json(res, 404, {error: 'not_admitted'}); return; }
    const bytes = await readFile(resolve(filmRoot, admitted.get(part)));
    const type = part.endsWith('.mp4') ? 'video/mp4' : part.endsWith('.mp3') ? 'audio/mpeg' : 'image/jpeg', range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    // Byte ranges let the browser seek straight to the shock segment, as the Dashboard media route does.
    if (range) {
      const start = range[1] ? Number(range[1]) : bytes.length - Number(range[2]), end = range[1] && range[2] ? Math.min(Number(range[2]), bytes.length - 1) : bytes.length - 1;
      res.writeHead(206, {'Content-Type': type, 'Content-Range': `bytes ${start}-${end}/${bytes.length}`, 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes'});
      res.end(bytes.subarray(start, end + 1)); return;
    }
    res.writeHead(200, {'Content-Type': type, 'Content-Length': bytes.length, 'Accept-Ranges': 'bytes'});
    res.end(bytes); return;
  }
  if (path.startsWith(bbPrefix)) {
    const part = path.slice(bbPrefix.length), privateRoot = process.env.BB_CARD_SYNTHESIS_ROOT;
    const allowed = ['assets.json', 'audio/EFF32.MP3', 'audio/EFF32-high-kept-650Hz.wav', 'audio/EFF33.MP3', 'textures/BLACK_BLACK.png', 'textures/CHEETAH_CAST_COLOR.png', 'textures/BEAR_BALL_A_COLOR.png'];
    if (!privateRoot || !allowed.includes(part)) { json(res, 404, {error: 'not_admitted'}); return; }
    const bytes = await readFile(resolve(privateRoot, part));
    res.writeHead(200, {'Content-Type': part.endsWith('.json') ? 'application/json' : part.endsWith('.MP3') ? 'audio/mpeg' : part.endsWith('.wav') ? 'audio/wav' : 'image/png'});
    res.end(bytes); return;
  }
  if (path === '/') { res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "img-src 'self' data:"}); res.end(page); return; }
  if (path === '/api/state-stream') {
    res.writeHead(200, {'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'Connection': 'keep-alive'});
    res.write(': fixture\n\n'); viewers.add(res);
    res.on('close', () => viewers.delete(res)); return;
  }
  if (path === '/metrics') { json(res, 200, {postCount, commands: commands.size, mode, artRequests,
    distinctArtRequests: artRequestPaths.size, activeArtRequests, maxActiveArtRequests, artDelayMs, failArt,
    admittedImages: admittedArt.size, activeCharId, delayedArtScope: 'FIXED_ART_RESULTS', concurrencyDelayMs,
    imageRoles: Object.fromEntries([...imageRoles.values()].map(r => [r, [...imageRoles.values()].filter(x => x === r).length])),
    imageStats, imageTrace}); return; }
  // Static view of the real page markup (no session, no app data) for the navigation/entry check.
  if (path === '/real-index') { res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'}); res.end(await readFile(resolve(root, 'index.html'))); return; }
  if (path.startsWith('/fixture/') && req.method === 'POST') {
    const flag = path.split('/').pop();
    if (['SUCCESS', 'UPGRADE', 'REJECT', 'POOR', 'UNKNOWN'].includes(flag)) { mode = flag; reset(); }
    if (flag === 'ART' && Object.keys(fixedArtResults).length === 3) { mode = flag; reset(); }
    if (flag === 'art-delay') { artDelayMs = artDelayMs ? 0 : 5000; failArt = false; }
    if (flag === 'art-fail') { failArt = !failArt; artDelayMs = 0; }
    if (flag === 'hold') hold = true;
    if (flag === 'release') { hold = false; for (const c of commands.values()) settle(c); }
    if (flag === 'switch-character') activeCharId = activeCharId === 7 ? 8 : 7;
    json(res, 200, {mode}); return;
  }
  if (path === '/api/card_synthesis') { if (feedbackAuditMs) await new Promise(resolve => setTimeout(resolve, feedbackAuditMs)); json(res, 200, snapshot()); return; }
  if (/^\/api\/ro\/agents\/(7|8)\/ownership\/commands$/.test(path) && req.method === 'POST') {
    if (Number(path.split('/')[4]) !== activeCharId) { json(res, 409, {error: 'FIXTURE_ACTIVE_CHARACTER_MISMATCH'}); return; }
    let raw = ''; for await (const chunk of req) raw += chunk; const p = JSON.parse(raw);
    if (!commands.has(p.commandId)) {
      try { validateCardSynthesisIntent(snapshot(), p); } catch { json(res, 409, {error: 'CARD_SYNTHESIS_SELECTION_STALE'}); return; }
      postCount++; const c = {commandId: p.commandId, charId: activeCharId, action: p.action, status: 'ACCEPTED', intent: p, reasonCode: ''};
      commands.set(p.commandId, c); setImmediate(() => settle(c));
    }
    const c = commands.get(p.commandId);
    json(res, 202, {command: {...commandView(c), status: c.status === 'ACCEPTED' ? 'QUEUED' : c.status}}); return;
  }
  if (/^\/api\/ro\/agents\/(7|8)\/ownership\/commands\//.test(path)) {
    const c = commands.get(path.split('/').pop()); if (!c) { json(res, 404, {error: 'command_not_found'}); return; }
    json(res, 200, {command: commandView(c)}); return;
  }
  const file = normalize(resolve(root, '.' + decodeURIComponent(path)));
  const admitted = admittedArt.get(path);
  if (admitted) {
    const role = imageRoles.get(path), stats = imageStats[role];
    stats.requests++; stats.active++; stats.peak = Math.max(stats.peak, stats.active);
    activeImages.set(path, (activeImages.get(path) || 0) + 1);
    if (imageTrace.length < 1000) imageTrace.push({event: 'start', at: Date.now(), path, itemId: admitted.itemId, role,
      active: stats.active, activeIllustrations: [...activeImages].filter(([p]) => imageRoles.get(p) === 'card-art')});
    artRequests++; artRequestPaths.add(path); activeArtRequests++;
    maxActiveArtRequests = Math.max(maxActiveArtRequests, activeArtRequests);
    try {
      if (role === 'card-art' && concurrencyDelayMs) await new Promise(resolve => setTimeout(resolve, concurrencyDelayMs));
      // Delay the selected result images only, so HTTP/1 fixture connection limits do not
      // turn the decode/fallback check into an unrelated command transport saturation test.
      if (artDelayMs && Object.values(fixedArtResults).includes(admitted.itemId))
        await new Promise(resolve => setTimeout(resolve, artDelayMs));
      if (failArt) { json(res, 503, {error: 'FIXTURE_ART_UNAVAILABLE'}); return; }
      const bytes = await readFile(admitted.file);
      if (bytes.length !== admitted.bytes || createHash('sha256').update(bytes).digest('hex') !== admitted.sha256)
        throw Error('CARD_ART_PRIVATE_BYTES_DRIFT');
      res.writeHead(200, {'Content-Type': 'image/png', 'Cache-Control': 'no-store'}); res.end(bytes); return;
    } finally {
      activeArtRequests--; stats.active--;
      const left = activeImages.get(path) - 1; if (left) activeImages.set(path, left); else activeImages.delete(path);
      if (imageTrace.length < 1000) imageTrace.push({event: 'end', at: Date.now(), path, itemId: admitted.itemId, role, active: stats.active});
      if (metricsOutput) writeFileSync(metricsOutput, JSON.stringify(imageMetrics(), null, 2));
    }
  }
  if (clientPublic && /^\/ro\/client\/(items|ui)\//.test(path) && ['.png', '.webp'].includes(extname(path))) {
    if (privateManifestPath && path.startsWith('/ro/client/items/')) { json(res, 404, {error: 'not_admitted'}); return; }
    const art = normalize(resolve(clientPublic, '.' + decodeURIComponent(path)));
    if (art.startsWith(resolve(clientPublic) + sep) && existsSync(art)) { if (path.startsWith('/ro/client/items/')) artRequests++; res.writeHead(200, {'Content-Type': extname(art) === '.webp' ? 'image/webp' : 'image/png'}); res.end(await readFile(art)); return; }
  }
  if (file.startsWith(root + sep) && ['.mjs', '.js', '.css'].includes(extname(file)) && existsSync(file)) {
    res.writeHead(200, {'Content-Type': extname(file) === '.css' ? 'text/css' : 'text/javascript'});
    res.end(path === '/card-synthesis-ui.mjs' && baselineUi !== null ? baselineUi : await readFile(file)); return;
  }
  json(res, 404, {error: 'not_found'});
} catch (error) { json(res, 500, {error: error.message}); } });
const port = Number(process.env.CARD_SYNTHESIS_FIXTURE_PORT || 18931);
server.listen(port, '127.0.0.1', () => console.log(`card_synthesis_fixture=http://127.0.0.1:${server.address().port}/`));
