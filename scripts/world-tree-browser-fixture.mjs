// CI-824-TW World Tree isolated Browser fixture. Serves the real Dashboard modules and
// styles with a synthetic in-memory API. No SQL, Native, Production or player data;
// the TEST_ONLY service and its rewards exist only in this process.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import path from 'node:path';
import * as handler from '../ops/ro-stack/dashboard/world-tree/handlers/item_exchange.mjs';
import {serviceSnapshot, validateServiceIntent} from '../ops/ro-stack/dashboard/world-tree/core.mjs';
import {defaultCanonicalConfig} from '../ops/ro-stack/dashboard/config-schema.mjs';
import {jobChangePayload, jobChangeSnapshot} from '../ops/ro-stack/dashboard/job-change-contract.mjs';
import {cardSynthesisSnapshot, validateCardSynthesisIntent} from '../ops/ro-stack/dashboard/card-synthesis-contract.mjs';
import {loadCardSynthesisCatalog} from '../ops/ro-stack/persistent-agent/card-synthesis-read-model.mjs';
import {VALKYRIE_BGM} from '../ops/ro-stack/dashboard/valkyrie-film.mjs';
import {CARD_ALCHEMIST_BGM} from '../ops/ro-stack/dashboard/card-alchemist-film.mjs';
import {auctionAssetHtml} from '../ops/ro-stack/auction-media.mjs';
const dash = path.resolve(import.meta.dirname, '../ops/ro-stack/dashboard');
const mime = {'.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.html': 'text/html', '.mp3': 'audio/mpeg', '.wav': 'audio/wav'};
// Only these incidental sounds are outside the two G108 acceptance contracts. Required BGM and
// levelUp never use this substitute: absence is HTTP 404 and the browser checks the received SHA256.
const incidentalAudio = new Set([
  '/ro/client/bgm/01-title.mp3',
  '/ro/client/bgm/tw-login_bgm.42813e54e4bff988.mp3', // the World Tree's own first song (player-tables.js)
  '/ro/client/sfx/official/ui_button_original.wav',
  VALKYRIE_BGM.src,
  CARD_ALCHEMIST_BGM.src,
  '/ro/client/effects/bbonline-card-synthesis/audio/EFF32-high-kept-650Hz.wav',
  '/ro/client/effects/bbonline-card-synthesis/audio/EFF33.MP3',
]);
const blankWav = Buffer.alloc(44 + 8000 * 2);
blankWav.write('RIFF', 0); blankWav.writeUInt32LE(blankWav.length - 8, 4); blankWav.write('WAVEfmt ', 8);
blankWav.writeUInt32LE(16, 16); blankWav.writeUInt16LE(1, 20); blankWav.writeUInt16LE(1, 22);
blankWav.writeUInt32LE(8000, 24); blankWav.writeUInt32LE(16000, 28); blankWav.writeUInt16LE(2, 32); blankWav.writeUInt16LE(16, 34);
blankWav.write('data', 36); blankWav.writeUInt32LE(8000 * 2, 40);
const missingAsset = (res, p, metrics) => {
  metrics.missingAssets.push(p);
  if (incidentalAudio.has(p)) { res.writeHead(200, {'content-type': 'audio/wav', 'content-length': blankWav.length, 'accept-ranges': 'bytes'}); return res.end(blankWav); }
  res.writeHead(/\.(wav|mp3)$/i.test(p) ? 404 : 204); return res.end();
};
// Private assets stay out of public Git. Both browser suites supply the actual acceptance audio.
export function loadFixtureAudioSources() {
  const repo = path.resolve(dash, '../../..');
  const music = JSON.parse(readFileSync(path.join(repo, 'docs/ro-user-map-music-g108.json'), 'utf8'));
  const rows = JSON.parse(readFileSync(path.join(repo, 'docs/project-control/web-asset-classification-v6.json'), 'utf8')).assets;
  const sources = Object.fromEntries(music.assets.map(asset => {
    const bytes = readFileSync(asset.source);
    if (bytes.length !== asset.bytes || createHash('sha256').update(bytes).digest('hex') !== asset.sha256) throw Error(`FIXTURE_AUDIO_HASH ${asset.url}`);
    return [asset.url, bytes];
  }));
  for (const url of ['/ro/client/bgm/12-streamside.mp3', '/ro/client/bgm/08-prontera.mp3', '/ro/client/sfx/official/level_up.wav']) {
    const row = rows.find(asset => asset.path === 'public' + url);
    if (row?.classification !== 'CURRENT_RUNTIME_REQUIRED') throw Error(`FIXTURE_AUDIO_CLASSIFICATION ${url}`);
    const bytes = execFileSync('git', ['cat-file', 'blob', row.git_blob], {cwd: repo, timeout: 30_000, maxBuffer: row.size + 1024});
    if (bytes.length !== row.size || createHash('sha256').update(bytes).digest('hex') !== row.sha256) throw Error(`FIXTURE_AUDIO_HASH ${url}`);
    sources[url] = bytes;
  }
  return sources;
}
export const FIXTURE_SERVICE = Object.freeze({serviceId: 'exchange_test_a', kind: 'EXCHANGE_TEST_A', npcName: 'G8L_WtExchangeA',
  targetMap: 'g8l_hub', displayName: 'Exchange Clerk A', title: '測試兌換 A', handlerId: 'item_exchange',
  action: 'service_item_exchange', operation: 'ITEM_EXCHANGE', open: 'ENABLED', fee: {status: 'SET', zeny: 500},
  environment: 'TEST_ONLY', params: {inputItemId: 909, inputQuantity: 3}});
const REWARDS = [607, 608, 985]; // fixture-only, chosen by the "server" from the command id
// G8L-108 fixture-only mirror of the Native rule table shape. Native owns the real table.
const LEGACY_NPCS = {AUCTION: 'G8L_HubAuction', JOB_CHANGE: 'G8L_HubJobChange', CARD_SYNTHESIS: 'G8L_HubCardSynth',
  MERCHANT: 'G8L_HubMerchant', WARDROBE: 'G8L_HubWardrobe', KAFRA: '#G8L_HubStorage', REFINE: 'G8L_HubRefine'};
const JOB_RULES = [[0, [[1, '劍士'], [2, '魔法師'], [3, '弓箭手'], [4, '服事'], [5, '商人'], [6, '盜賊']], 10],
  [1, [[7, '騎士'], [14, '十字軍']], 40], [6, [[12, '刺客'], [17, '流氓']], 40]];
export function fixtureJobOptions({classId, baseLevel, jobLevel, skillPoint = 0}) {
  const rule = JOB_RULES.find(([current]) => current === classId);
  const out = {policyVersion: 'FIXTURE_ONLY', available: true, currentJob: classId, baseLevel, jobLevel, skillPoint, options: [], missing: []};
  if (!rule) return {...out, reason: 'NO_NEXT_JOB'};
  const need = rule[2];
  if (baseLevel >= need && jobLevel >= need && skillPoint === 0) return {...out, reason: 'OK', options: rule[1].map(([nextJob, displayNameZh]) => ({nextJob, displayNameZh}))};
  if (baseLevel < need) out.missing.push(`Base Lv 還需要 ${need - baseLevel} 級`);
  if (jobLevel < need) out.missing.push(`Job Lv 還需要 ${need - jobLevel} 級`);
  if (skillPoint > 0) out.missing.push(`還有 ${skillPoint} 點技能點數，請先配點再轉職`);
  return {...out, reason: skillPoint > 0 ? 'JOB_CHANGE_SKILL_POINTS_UNSPENT' : 'LEVEL_REQUIRED', requiredBaseLv: need, requiredJobLv: need};
}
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
import '/state-delta.js';
// Same command bus and character guard as the real Dashboard; subscribe before any resume or intent.
const stream = new EventSource('/api/state-stream');
stream.addEventListener('command', event => {
  const data = JSON.parse(event.data);
  if (Number(data.characterId) === 9) globalThis.StateDelta.commands.deliver(data);
});
await new Promise((resolve, reject) => {
  stream.addEventListener('open', resolve, {once: true});
  stream.addEventListener('error', reject, {once: true});
});
window.addEventListener('pagehide', () => stream.close(), {once: true});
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

export function createFixture({realPage = null, services = [FIXTURE_SERVICE], beforeState = async()=>{}, newAccount = false, userAudioSources = {}, windows = {}, // windows: {KIND: () => svcsnap body} pushed between an entry's receipt and its revision, as Native does
 
  publicRoot = process.env.WORLD_TREE_FIXTURE_PUBLIC_ROOT ?? path.resolve(dash, '../../../public')} = {}) {
  publicRoot = path.resolve(publicRoot);
  if (/ghost-island-production/i.test(publicRoot)) throw Error('FIXTURE_PRODUCTION_PATH_FORBIDDEN');
  const state = {zeny: 10000, gen: 7, rev: 40, map: 'g8l_hub', mode: 'CONFIRM', delayMs: 1200, pending: false,
    created: !newAccount, x: 10, y: 13,
    job: {classId: 0, baseLevel: 1, jobLevel: 1}, jobEntry: null, historicalTargetJob: null,
    inventory: [{inventoryIndex: 0, itemId: 909, amount: 2, equipMask: 0}, {inventoryIndex: 3, itemId: 909, amount: 5, equipMask: 0},
      {inventoryIndex: 5, itemId: 501, amount: 9, equipMask: 0}]};
  const commands = new Map(), viewers = new Set(), timers = new Set();
  let seq = 0; // One authority/epoch across all connections, including same-page reconnects.
  const metrics = {posts: 0, entryPosts: [], pollIds: [], executions: {}, missingAssets: [], jobPosts: [], cardPosts: [],
    commandEvents: [], jobServiceGets: [], createPosts: [], onboardingRequests: [], questRequests: []};
  const liveFields = () => ({map:state.map,rev:state.rev,owner:'SERVER_AGENT',own:'SERVER_AGENT',resident:true,
    job:state.job.classId,lv:[state.job.baseLevel,state.job.jobLevel],skp:state.job.skillPoint??0, ...state.push}); // state.push: more Native fields a test wants on the stream (inv, slots, potion)
  const publicCommand = c => {
    const {body: _body, done: _done, mode: _mode, at: _at, ...row} = c;
    return row;
  };
  const publishCommand = c => {
    const data = {characterId: 9, command: publicCommand(c)};
    metrics.commandEvents.push(data);
    const delta = {cid: 9, epoch: 'fixture', seq: ++seq, f: liveFields()};
    const kind = c.status === 'CONFIRMED' && c.receipt?.serviceKind, window = kind && windows[kind]?.();
    for (const viewer of viewers) {
      viewer.write(`event: command\ndata: ${JSON.stringify(data)}\n\n`);
      if (window) viewer.write(`event: service\ndata: ${JSON.stringify({type: 'service', cid: 9, epoch: 'fixture', serviceKind: kind, sid: seq, ...window})}\n\n`);
      viewer.write(`event: delta\ndata: ${JSON.stringify(delta)}\n\n`);
    }
  };
  const pushFields = f => { for (const viewer of viewers) viewer.write(`event: delta\ndata: ${JSON.stringify({cid: 9, epoch: 'fixture', seq: seq + 1, f: {...liveFields(), ...f}})}\n\n`); seq += 1; };
  const admit = (body, mode = state.mode) => {
    if (!commands.has(body.commandId)) {
      const c = {commandId: body.commandId, charId: 9, action: body.action, body, status: 'QUEUED', mode, at: Date.now()};
      commands.set(c.commandId, c);
      const timer = setTimeout(() => { timers.delete(timer); execute(c); }, state.delayMs);
      timers.add(timer);
    }
    return commands.get(body.commandId);
  };
  const admission = (res, c) => state.mode === 'DROP_POST' ? json(res, {error: 'gateway'}, 502)
    : json(res, {command: publicCommand(c)}, 202);
  const catalog = loadCardSynthesisCatalog();
  // A card row the test does not mark keeps a plain unbound identity. identityIneligibility (card-synthesis-contract.mjs)
  // refuses a row whose itemIdentity.itemId is not its own itemId, so an unmarked row used to be offered as none.
  const withIdentity = r => r.itemIdentity?.itemId === r.itemId ? r.itemIdentity
    : {...r.itemIdentity, itemId: r.itemId, favorite: r.itemIdentity?.favorite ?? 0, bound: r.itemIdentity?.bound ?? 0, expireTime: r.itemIdentity?.expireTime ?? 0};
  // historicalTargetJob mirrors a legacy terminal_target_job$ row still projected as targetJob.
  const stateBody = () => ({
    account: {username: 'fixture', characterId: 9, targetJob: state.historicalTargetJob},
    character: {charId: 9, name: 'G107 Fixture', classId: state.job.classId, baseLevel: state.job.baseLevel, jobLevel: state.job.jobLevel,
      targetJob: state.historicalTargetJob,
      hp: 100, maxHp: 100, sp: 50, maxSp: 50, zeny: state.zeny, map: state.map, x: state.x, y: state.y,
      hair: state.hair ?? 1, hairColor: state.hairColor ?? 0, sex: 'M', ...(state.look ? {look: state.look} : {}),
      str: 1, agi: 1, vit: 1, int: 1, dex: 1, luk: 1, statusPoint: 0},
    derived: {map: state.map, playerX: state.x, playerY: state.y, hp: 100, maxHp: 100, sp: 50, maxSp: 50, players: []},
    ...(state.hunting ? {inventoryGeneration: state.gen, automationNative: {charId: 9, epoch: 'fixture', revision: state.rev}} : {}), // state-delta.js project(): which push the bag is of
    partial: true, running: false, kills: 0, deaths: 0, baseExpGained: 0, jobExpGained: 0,
    inventory: state.inventory.map(r => ({...r, itemIdentity: withIdentity(r), inventoryGeneration: r.inventoryGeneration ?? state.gen})), equipment: [], items: [], world: [], supplyCycle: null, grindTarget: null,
    // Dashboard projection for a G8L-108 character: onboarding retired and reported complete.
    onboarding: {source: 'fixture', quests: [], currentIndex: -1, complete: true, retired: true, graduated: false, stage: 0}});
  const owner = () => ({charId: 9, accountId: 3, agentEnabled: true, controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', revision: state.rev});
  const liveRow = () => ({resident: true, fresh: true, accountId: 3, ageMs: 10, zeny: state.zeny, revision: state.rev, map: state.map});
  const modelRow = () => ({character: {revision: state.rev, inventoryGeneration: state.gen, classId: state.job.classId,
    baseLevel: state.job.baseLevel, jobLevel: state.job.jobLevel},
    inventory: state.inventory.map(r => ({...r, itemIdentity: withIdentity(r), inventoryGeneration: r.inventoryGeneration ?? state.gen}))});
  const jobSnap = () => {
    const r=state.jobEntry;
    const s = jobChangeSnapshot({command:r?{action:'service_enter',charId:9,commandId:r.commandId,status:'CONFIRMED',resultingRevision:r.resultingRevision,receipt:r}:null,
      intent:{action:'service_enter',charId:9,accountId:3,commandId:r?.commandId,expectedRevision:r?.resultingRevision-1,serviceKind:'JOB_CHANGE'},live:liveFields()});
    if (s.consistent) s.services = [{npcName: s.npcName, targetMap: s.targetMap}];
    return s;
  };
  const cardSnap = () => cardSynthesisSnapshot({charId: 9, accountId: 3, state: owner(), live: liveRow(), model: modelRow(), catalog, maxAgeMs: 60000});
  const service = () => state.pending ? {...FIXTURE_SERVICE, open: 'DISABLED', fee: {status: 'PENDING'}} : FIXTURE_SERVICE;
  const snapshot = (selected = service()) => serviceSnapshot({service: selected, handler, charId: 9, accountId: 3, maxAgeMs: 60000,
    state: {charId: 9, accountId: 3, agentEnabled: true, controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', revision: state.rev},
    live: {resident: true, accountId: 3, ageMs: 10, zeny: state.zeny, revision: state.rev, map: state.map},
    model: {character: {revision: state.rev, inventoryGeneration: state.gen}, inventory: state.inventory.map(r => ({...r, inventoryGeneration: state.gen}))}});
  const execute = c => {
    if (c.done) return;
    c.done = true;
    // Walking up to a service spends nothing: only what buys, exchanges or changes a job counts as an execution (metrics.entryPosts has the entries).
    if (c.action !== 'service_enter') metrics.executions[c.commandId] = (metrics.executions[c.commandId] ?? 0) + 1;
    try {
    if (c.action === 'service_enter') {
      const kind = c.body.serviceKind;
      const s = services.find(s => s.kind === kind) ?? {npcName: LEGACY_NPCS[kind]};
      state.rev++;
      const jobChange = kind === 'JOB_CHANGE' ? fixtureJobOptions(state.job) : undefined;
      c.status = 'CONFIRMED'; c.resultingRevision = state.rev;
      c.receipt = {status: 'CONFIRMED', operation: 'SERVICE_ENTER', commandId: c.commandId,
        serviceKind: kind, npcName: s.npcName, targetMap: 'g8l_hub', x: 10, y: 13, travelMode: 'HUB_DIRECT', ready: true,
        originMap: 'g8l_hub', entryMode: 'SAME_MAP', resultingRevision: state.rev, ...(jobChange ? {jobChange} : {})};
      if (jobChange) state.jobEntry = {...c.receipt, ready: true};
      return;
    }
    if (c.action === 'service_job_change') {
      if ((state.job.skillPoint ?? 0) > 0) { c.status = 'REJECTED'; c.reasonCode = 'JOB_CHANGE_SKILL_POINTS_UNSPENT'; return; }
      const before = {...state.job};
      state.job = {...state.job, classId: c.body.nextJob, jobLevel: 1}; state.rev += 1;
      c.status = 'CONFIRMED'; c.resultingRevision = state.rev;
      c.receipt = {operation: 'JOB_CHANGE', status: 'CONFIRMED', commandId: c.commandId, charId: 9, accountId: 3,
        npcName: LEGACY_NPCS.JOB_CHANGE, targetMap: 'g8l_hub', policyVersion: 'FIXTURE_ONLY', currentJob: before.classId,
        requestedNextJob: c.body.nextJob, resultingJobId: c.body.nextJob, baseLevelBefore: before.baseLevel, jobLevelBefore: before.jobLevel,
        baseLevelAfter: state.job.baseLevel, jobLevelAfter: 1, readback: true, reason: 'OK', resultingRevision: state.rev};
      return;
    }
    if (c.action === 'service_card_synthesis') {
      // The current contract (card-synthesis-contract.mjs parseCardSynthesisReceipt) draws one result per batch and
      // keeps zeny unchanged. The old fixture charged pool.zenyCost, which the catalog no longer has.
      const before = {zeny: state.zeny, gen: state.gen}, batch = c.body.batchCount ?? 1, pool = catalog.pools[c.body.pool];
      for (const l of c.body.inputs) state.inventory.find(x => x.inventoryIndex === l.inventoryIndex).amount -= l.quantity;
      state.inventory = state.inventory.filter(r => r.amount > 0);
      const drawn = Array.from({length: batch}, (_, i) => pool.cards[(parseInt(c.commandId.slice(0, 6), 16) + i * 37) % pool.cards.length]);
      for (const id of drawn) {
        const row = state.inventory.find(r => r.itemId === id);
        if (row) row.amount += 1; else state.inventory.push({inventoryIndex: 60 + state.inventory.length, itemId: id, amount: 1, equipMask: 0});
      }
      state.gen += 1; state.rev += 1;
      c.status = 'CONFIRMED'; c.resultingRevision = state.rev;
      c.receipt = {status: 'CONFIRMED', operation: 'CARD_SYNTHESIS', commandId: c.commandId, npcName: c.body.npcName, targetMap: c.body.targetMap,
        pool: c.body.pool, selection: 'EQUAL_CHANCE', inputCount: pool.inputCount * batch, inputs: c.body.inputs, batchCount: batch,
        poolSize: pool.poolSize, results: drawn.map(itemId => ({itemId, upgraded: false, pool: c.body.pool})),
        upgrade: pool.upgrade ? {targetPool: pool.upgrade.targetPool, chanceBasisPoints: pool.upgrade.chanceBasisPoints} : null,
        zenyBefore: before.zeny, zenyAfter: state.zeny, inventoryGenerationBefore: before.gen,
        inventoryGenerationAfter: state.gen, resultingRevision: state.rev};
      return;
    }
    if (c.mode === 'INVENTORY_FULL') { c.status = 'REJECTED'; c.reasonCode = 'INVENTORY_FULL'; return; }
    if (c.mode === 'UNKNOWN') { c.status = 'ACCEPTED'; c.reasonCode = 'RUNTIME_RESTARTED_RESULT_UNKNOWN'; return; } // a reason the page knows (command-outcome.mjs UNCERTAIN_REASONS)
    const before = {zeny: state.zeny, gen: state.gen};
    for (const l of c.body.inputs) { const r = state.inventory.find(x => x.inventoryIndex === l.inventoryIndex); r.amount -= l.quantity; }
    state.inventory = state.inventory.filter(r => r.amount > 0);
    const resultItemId = REWARDS[parseInt(c.commandId.slice(0, 8), 16) % REWARDS.length];
    state.inventory.push({inventoryIndex: 20 + Object.keys(metrics.executions).length, itemId: resultItemId, amount: 1, equipMask: 0});
    const selected = services.find(s => s.npcName === c.body.npcName);
    state.zeny -= selected.fee.zeny; state.gen += 1; state.rev += 1;
    c.status = 'CONFIRMED'; c.resultingRevision = state.rev;
    c.receipt = {status: 'CONFIRMED', operation: 'ITEM_EXCHANGE', commandId: c.commandId, npcName: c.body.npcName, targetMap: c.body.targetMap,
      inputs: c.body.inputs, resultItemId, resultAmount: 1, zenyCost: selected.fee.zeny, zenyBefore: before.zeny, zenyAfter: state.zeny,
      inventoryGenerationBefore: before.gen, inventoryGenerationAfter: state.gen, resultingRevision: state.rev};
    } finally { publishCommand(c); }
  };
  const json = (res, body, status = 200) => { res.writeHead(status, {'content-type': 'application/json', 'cache-control': 'no-store'}); res.end(JSON.stringify(body)); };
  const read = req => new Promise(r => { let s = ''; req.on('data', d => s += d); req.on('end', () => r(s ? JSON.parse(s) : {})); });
  const server = createServer(async (req, res) => { try {
    const url = new URL(req.url, 'http://fixture'), p = url.pathname;
    if (p === '/' || p === '/fixture/page') { res.writeHead(200, {'content-type': 'text/html; charset=utf-8'}); return res.end(auctionAssetHtml(realPage?.index ?? page)); }
    if (realPage && p === '/world-tree/registry.generated.mjs') { res.writeHead(200, {'content-type': 'text/javascript'}); return res.end(realPage.registry); }
    if (p === '/fixture/app.mjs') { res.writeHead(200, {'content-type': 'text/javascript'}); return res.end(app); }
    if (p === '/fixture/service') return json(res, service());
    if (p === '/fixture/metrics') return json(res, {...metrics, zeny: state.zeny, inventory: state.inventory});
    if (p === '/fixture/config') { Object.assign(state, await read(req)); return json(res, {mode: state.mode}); }
    // This fixture does not test skill artwork. Supply an explicitly empty index so
    // a missing generated/private manifest does not become an unrelated console 404.
    // renderSkillTree reads emptySlot.dataUrl for every blank cell. An empty object made the load look done and threw.
    if(realPage && p==='/skill-ui-assets.json')return json(res,{skills:{},emptySlot:{dataUrl:'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'},fixtureOnly:true});
    const selected = services.find(s => p === `/api/${s.serviceId}`);
    if (selected) return json(res, snapshot(selected === FIXTURE_SERVICE ? service() : selected));
    if (realPage && (p === '/api/job_change' || p === '/api/job_change/readback')) {
      metrics.jobServiceGets.push(p);return json(res,{error:'RETIRED_JOB_CHANGE_READ'},404);
    }
    if (realPage && p === '/api/card_synthesis') return json(res, cardSnap());
    // G8L-108 new-account path: the synthetic server mirrors the Dashboard creation contract
    // (South Gate spawn, onboarding RETIRED, direct Auto Farm pending on the server side).
    if (realPage && p === '/api/characters' && req.method === 'POST') {
      const body = await read(req); metrics.createPosts.push(body);
      Object.assign(state, {created: true, map: 'prt_fild08', x: 170, y: 375, hair: body.hair, hairColor: body.hairColor});
      return json(res, {characterName: body.name, serverAgentBootstrap: 'QUEUED', serverAgentOnboarding: 'RETIRED', directAutoFarm: 'PENDING_SERVER_AGENT'});
    }
    if (realPage && /^\/api\/(onboarding|eden)\//.test(p)) metrics.onboardingRequests.push(req.method + ' ' + p);
    if (realPage && /quest/i.test(p)) metrics.questRequests.push(req.method + ' ' + p);
    if (realPage && p === '/api/session' && !state.created) return json(res, {
      account: {accountId: 3, username: 'fixture', characterId: null, characterName: null, sex: 'M'}});
    if (realPage && p === '/api/session') return json(res, {
      account: {accountId: 3, username: 'fixture', characterId: 9, characterName: 'G107 Fixture', classId: 0, sex: 'M'},
      character: {charId: 9, name: 'G107 Fixture', classId: 0, sex: 'M', baseLevel: 1, jobLevel: 1,
        baseExp: 0, jobExp: 0, zeny: state.zeny, str: 1, agi: 1, vit: 1, int: 1, dex: 1, luk: 1,
        hp: 100, maxHp: 100, sp: 50, maxSp: 50, map: state.map, x: state.x, y: state.y}, equipment: []});
    // The dashboard updates the map from the push stream, not a timer. Without one frame here the page
    // treats the stream as down and never notices a later state.map change.
    if (p === '/api/state-stream') {
      res.writeHead(200, {'content-type': 'text/event-stream', 'cache-control': 'no-cache', 'connection': 'keep-alive'});
      res.write(': fixture\n\n');
      viewers.add(res);
      let sent = '';
      const push = () => {
        const body = JSON.stringify(stateBody());
        if (body !== sent) {
          sent = body;
          seq += 1;
          // state-delta.js accepts a full only with seq, epoch and cid, and applies data.state.
          const frame = JSON.stringify({seq, epoch: 'fixture', cid: 9, state: stateBody(), f: liveFields()});
          res.write(`event: full\ndata: ${frame}\n\n`);
        }
      };
      push();
      const timer = setInterval(push, 200);
      req.on('close', () => { clearInterval(timer); viewers.delete(res); });
      return;
    }
    if (realPage && p === '/api/state') {await beforeState();return json(res, stateBody());}
    if (realPage && p === '/api/ro/agents/9/controller') return json(res, {charId: 9, available: true, controller: 'SERVER_AGENT',
      ownershipState: 'SERVER_AGENT', agentEnabled: true, revision: state.rev,
      liveStatus: {fresh: true, resident: true, revision: state.rev, map: state.map, x: state.x, y: state.y}});
    if (realPage && p === '/api/ro/agents/9/ownership') return json(res, {ownership: {charId: 9, accountId: 3, owner: 'SERVER_AGENT',
      ownershipState: 'SERVER_AGENT', agentEnabled: true, agentMode: 'PERSISTENT_IDLE', revision: state.rev}});
    if (realPage && p === '/api/config') return json(res, {config: defaultCanonicalConfig(9), source: 'fixture', execution: state.execution});
    if (realPage && p === '/api/rankings') return json(res, {ranking: {entries: [], generatedAt: 'fixture'}});
    if (p === '/api/ro/agents/9/ownership/commands' && req.method === 'POST') {
      const body = await read(req);
      if (realPage && body.action === 'service_enter') {
        metrics.entryPosts.push(body);
        const s = services.find(s => s.kind === body.serviceKind && s.open === 'ENABLED') ??
          (LEGACY_NPCS[body.serviceKind] ? {kind: body.serviceKind, npcName: LEGACY_NPCS[body.serviceKind]} : null);
        if (!s) return json(res, {error: 'SERVICE_NOT_OPEN'}, 403);
        return admission(res, admit(body, 'CONFIRM'));
      }
      if (realPage && (body.action === 'service_job_change' || body.action === 'service_card_synthesis')) {
        (body.action === 'service_job_change' ? metrics.jobPosts : metrics.cardPosts).push(body);
        if (!commands.has(body.commandId)) {
          try {
            if (body.action === 'service_job_change') {
              jobChangePayload(body);
              if (!jobSnap().options?.some(o => o.nextJob === body.nextJob) || body.currentJob !== state.job.classId) throw Error('JOB_CHANGE_BRANCH_INVALID');
            } else validateCardSynthesisIntent(cardSnap(), body);
          } catch (error) { return json(res, {error: error.message}, 409); }
          admit(body, 'CONFIRM');
        }
        return admission(res, commands.get(body.commandId));
      }
      metrics.posts++;
      if (!commands.has(body.commandId)) {
        try { const s = services.find(s => s.npcName === body.npcName) ?? service(); validateServiceIntent(snapshot(s), handler, s, body); }
        catch (error) { return json(res, {error: error.message}, 409); }
        admit(body, state.mode === 'DROP_POST' ? 'CONFIRM' : state.mode);
      }
      return admission(res, commands.get(body.commandId));
    }
    const m = p.match(/^\/api\/ro\/agents\/9\/ownership\/commands\/([0-9a-f-]{36})$/);
    if (m) {
      metrics.pollIds.push(m[1]);
      const c = commands.get(m[1]); if (!c) return json(res, {error: 'command_not_found'}, 404);
      return json(res, {command: publicCommand(c)});
    }
    if (realPage && p.startsWith('/api/')) return json(res, {ok: true, available: false, online: true, events: [], messages: [], items: [], rows: [], maps: [], preferences: {}, cursor: null});
    if (Object.hasOwn(userAudioSources, p)) {
      const audio = userAudioSources[p];
      const body = Buffer.isBuffer(audio) ? audio : await readFile(audio);
      const type = mime[path.extname(p)] ?? 'application/octet-stream';
      // The media element probes with a Range request; answering 200 to it is ERR_REQUEST_RANGE_NOT_SATISFIABLE.
      const range = req.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
      if (range) {
        const start = Number(range[1]), end = range[2] === '' ? body.length - 1 : Math.min(Number(range[2]), body.length - 1);
        if (start > end || start >= body.length) { res.writeHead(416, {'content-range': `bytes */${body.length}`}); return res.end(); }
        res.writeHead(206, {'content-type': type, 'content-length': end - start + 1, 'content-range': `bytes ${start}-${end}/${body.length}`, 'accept-ranges': 'bytes'});
        return res.end(body.subarray(start, end + 1));
      }
      res.writeHead(200, {'content-type': type, 'content-length': body.length, 'accept-ranges': 'bytes'});
      return res.end(body);
    }
    const publicFile = p.startsWith('/ro/') ? path.resolve(publicRoot, '.' + decodeURIComponent(p)) : null;
    if (realPage && publicFile) {
      if (!publicFile.startsWith(publicRoot + path.sep)) throw Error('FIXTURE_PATH_ESCAPE');
      try { const bytes = await readFile(publicFile); res.writeHead(200, {'content-type': mime[path.extname(publicFile)] ?? 'application/octet-stream'}); return res.end(bytes); }
      catch { return missingAsset(res, p, metrics); }
    }
    const file = path.join(dash, decodeURIComponent(p));
    if (!file.startsWith(dash)) { res.writeHead(403); return res.end(); }
    let bytes;
    try { bytes = await readFile(file); }
    catch (error) {
      if (!realPage || !/\.(png|jpe?g|webp|bmp|mp[34]|wav|woff2?)$/i.test(p)) throw error;
      const asset = path.resolve(publicRoot, '.' + decodeURIComponent(p));
      if (!asset.startsWith(publicRoot + path.sep)) throw Error('FIXTURE_PATH_ESCAPE');
      try { bytes = await readFile(asset); }
      catch { return missingAsset(res, p, metrics); }
    }
    res.writeHead(200, {'content-type': mime[path.extname(file)] ?? 'application/octet-stream'}); res.end(bytes);
  } catch { res.writeHead(404); res.end(); } });
  server.on('close', () => { for (const timer of timers) clearTimeout(timer); timers.clear(); });
  return {server, state, metrics, viewers, pushFields, publishCommand};
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const {server} = createFixture();
  const port = Number(process.env.WORLD_TREE_FIXTURE_PORT || 18961);
  server.listen(port, '127.0.0.1', () => console.log(`WORLD_TREE_FIXTURE http://127.0.0.1:${port}/fixture/page`));
}
