// ISOLATED PRESENTATION FIXTURE. No production HTTP, DB, controller, or live identity.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const iso = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if(!process.env.G95_FIXTURE_STATE || !process.env.G95_ASSET_ROOT) throw Error('EXPLICIT_ISOLATED_INPUTS_REQUIRED');
const assetRoot=path.resolve(process.env.G95_ASSET_ROOT);
const {getRoAssetPublicSnapshot}=await import('../ops/ro-stack/ro-asset-resolver.mjs');
let loggedIn=false; const telemetry={anonymous:0,authenticated:0};
const imp = (rel) => import(pathToFileURL(path.join(iso, rel)).href);
const { refineSnapshot } = await imp('ops/ro-stack/dashboard/refine-contract.mjs');
const refineFixture = await imp('scripts/fixtures/refine.mjs');
const kafraData = await imp('scripts/kafra-test-data.mjs');
const { defaultCanonicalConfig } = await imp('ops/ro-stack/dashboard/config-schema.mjs');
const recordedState = JSON.parse(fs.readFileSync(process.env.G95_FIXTURE_STATE, 'utf8')).endpoints['/api/state'].body;
const CHAR = 150001, HUB = 'g8l_hub', REV = 20;
const svcNpc = { MERCHANT: 'ToolDealer', REFINE: 'Hollgrehenn', KAFRA: 'kaf_hub' };
const commands = new Map();
function servicePayload(kind) {
  if (kind === 'merchant') return { charId: CHAR, revision: REV, inventoryGeneration: 10, zeny: 499366, map: HUB, available: true, consistent: true,
    inventory: [{ inventoryIndex: 4, inventoryGeneration: 10, itemId: 501, amount: 12 }, { inventoryIndex: 8, inventoryGeneration: 10, itemId: 1201, amount: 1 }],
    shops: [{ npcName: svcNpc.MERCHANT, targetMap: HUB, shopType: 'NORMAL_ZENY',
      buy: [{ itemId: 501, unitPrice: 50, maxQuantityPerCommand: 30000 }, { itemId: 502, unitPrice: 200, maxQuantityPerCommand: 30000 }, { itemId: 1201, unitPrice: 80, maxQuantityPerCommand: 30000 }],
      sell: [{ inventoryIndex: 4, inventoryGeneration: 10, itemId: 501, amount: 12, unitPrice: 25 }, { inventoryIndex: 8, inventoryGeneration: 10, itemId: 1201, amount: 1, unitPrice: 40 }] }] };
  if (kind === 'refine') {
    const s = refineSnapshot(refineFixture.input());
    return { ...s, charId: CHAR, revision: REV, map: HUB, services: (s.services || []).map((x) => ({ ...x, npcName: svcNpc.REFINE, targetMap: HUB })) };
  }
  const k = kafraData.snapshot();
  return { ...k, charId: CHAR, revision: REV, map: HUB, service: { ...k.service, npc: svcNpc.KAFRA, map: HUB } };
}
const web = path.join(iso, 'ops/ro-stack/dashboard');
const publics = [path.join(iso, 'public'), path.join(assetRoot,'public')];
const inject = ('').split(',').filter(Boolean);
const injectJs = ('').split(',').filter(Boolean);
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.json': 'application/json', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.gif': 'image/gif', '.bmp': 'image/bmp', '.woff2': 'font/woff2', '.mp4': 'video/mp4' };

const account = { username: 'isolated_g95', sex: 'F', characterId: 150001, characterName: 'IsolatedHero', classId: 1, hair: 18, hairColor: 1, baseLevel: 69, jobLevel: 50, headTop: 0, headMid: 0, headLow: 0, weapon: 0 };
const character = { name: 'IsolatedHero', classId: 1, sex: 'F', hair: 18, hairColor: 1, baseLevel: 69, jobLevel: 50, baseExp: 59975, jobExp: 109266, zeny: 499366, str: 98, agi: 6, vit: 2, int: 2, dex: 7, luk: 2, hp: 1, maxHp: 2497, sp: 180, maxSp: 180, map: 'prontera', x: 50, y: 50 };

function sendJson(res, body) {
  const bytes=JSON.stringify(body);res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store','content-length':Buffer.byteLength(bytes) });
  res.end(bytes);
}

http.createServer(async (req, res) => {
  let requestBytes='';for await(const chunk of req)requestBytes+=chunk;
  const url = new URL(req.url, 'http://x');
  const p = decodeURIComponent(url.pathname);
  if(p.split('/').includes('..')) {res.writeHead(400);return res.end();}
  if(p==='/__fixture/status')return sendJson(res,{isolated:true,telemetry,commands:[...commands.values()]});
  if (p.startsWith('/api/')) {
    if(p==='/api/account' && req.method==='POST'){loggedIn=true;return sendJson(res,{account,character});}
    if(p==='/api/logout'||(p==='/api/account'&&req.method==='DELETE')){loggedIn=false;return sendJson(res,{ok:true});}
    if(p==='/api/web-experience/telemetry'){telemetry[loggedIn?'authenticated':'anonymous']++;res.writeHead(loggedIn?200:401,{'content-type':'application/json'});return res.end('{}');}
    if(p==='/api/onboarding/advance') {res.writeHead(409,{'content-type':'application/json'});return res.end('{"error":"ISOLATED_UNEXPECTED_ADVANCE"}');}

    if (p === '/api/ro/agents/' + CHAR + '/ownership') return sendJson(res, { ownership: { charId: CHAR, owner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', agentEnabled: true, agentMode: 'PERSISTENT_IDLE', revision: REV } });
    if (p === '/api/ro/agents/' + CHAR + '/controller') return sendJson(res, { charId: CHAR, available: true, controller: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', agentEnabled: true, revision: REV, liveStatus: { fresh: true, resident: true, revision: REV, map: HUB } });
    if (p === '/api/ro/agents/' + CHAR + '/ownership/commands' && req.method === 'POST') {
      const b = JSON.parse(requestBytes);
      if (b.action === 'service_enter') commands.set(b.commandId, b);
      res.writeHead(202, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ command: { status: 'QUEUED', commandId: b.commandId } }));
    }
    const cm = p.match(/^\/api\/ro\/agents\/150001\/ownership\/commands\/([0-9a-f-]+)$/i);
    if (cm && commands.has(cm[1])) {
      const b = commands.get(cm[1]);
      return sendJson(res, { command: { commandId: b.commandId, charId: CHAR, action: 'service_enter', status: 'CONFIRMED', resultingRevision: REV,
        receipt: { operation: 'SERVICE_ENTER', status: 'CONFIRMED', commandId: b.commandId, serviceKind: b.serviceKind, npcName: svcNpc[b.serviceKind],
          targetMap: HUB, originMap: HUB, entryMode: 'SAME_MAP', x: 100, y: 100, travelMode: 'ALREADY_NEAR', ready: true, resultingRevision: REV } } });
    }
    if (['/api/merchant', '/api/refine', '/api/kafra'].includes(p)) return sendJson(res, servicePayload(p.slice(5)));
    if (p === '/api/config') return sendJson(res, { config: defaultCanonicalConfig(), source: 'fixture' });
    if (p === '/api/state') return sendJson(res, { ...recordedState, onboarding:{...recordedState.onboarding,complete:true,graduated:true,stage:3}, account, character: { ...character, charId: CHAR, statusPoint: 12, skillPoint: 3 }, derived: { ...recordedState.derived, ...character, jobId: 1, playerX: 50, playerY: 50, statusPoint: 12, strBonus: 5, dexBonus: 2, attack: 212, attackBonus: 45, def: 38, defBonus: 12, matkMin: 10, matkMax: 14, mdef: 2, mdefBonus: 1, hit: 76, flee: 75, fleeBonus: 1, critical: 3, aspd: 158 }, inventory: [], equipment: [] });

    if (p === '/api/rankings') return sendJson(res, { ranking: { entries: [], generatedAt: new Date().toISOString() } });
    if (p === '/api/health') return sendJson(res, { ok: true });
    if (p === '/api/session') return sendJson(res, { account:loggedIn?account:null, character:loggedIn?character:null, equipment: [], discord: { configured: true }, webExperienceTelemetry:{enabled:true,eligible:true} });
    if (p === '/api/preferences') return sendJson(res, { preferences: { musicEnabled: true, soundEnabled: true, musicVolume: 40, soundVolume: 70 } });
    if (p === '/api/ro-assets')return sendJson(res,getRoAssetPublicSnapshot());
    if(p==='/api/farm-map-availability')return sendJson(res,{maps:[]});
    if (req.method !== 'GET') return sendJson(res, { ok: true });
    return sendJson(res, {});
  }
  let file = null;
  if (p.startsWith('/ro/')) {
    for (const base of publics) { const f = path.join(base, p); if (fs.existsSync(f)) { file = f; break; } }
  } else {
    file = path.join(web, p === '/' ? 'index.html' : p);
    if (!fs.existsSync(file)) file = path.join(path.join(assetRoot,'ops/ro-stack/dashboard'), p);
  }
  if (!file || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
  let body = fs.readFileSync(file);
  const allowed=[web,...publics,path.join(assetRoot,'ops/ro-stack/dashboard')];
  if(!allowed.some(root=>path.resolve(file).startsWith(path.resolve(root)+path.sep))){res.writeHead(403);return res.end();}
  if (file.endsWith('index.html') && (inject.length || injectJs.length)) {
    const v = Date.now();
    body = Buffer.from(body.toString()
      .replace('</head>', inject.map((c) => '<link rel="stylesheet" href="/' + c + '?v=' + v + '" />').join('') + '</head>')
      .replace('</body>', injectJs.map((j) => '<script src="/' + j + '?v=' + v + '" defer></script>').join('') + '</body>'));
  }
  if(req.headers.range && /\.(mp4|mp3|ogg|wav)$/.test(file)){
    const m=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range);
    if(!m){res.writeHead(416,{'content-range':'bytes */'+body.length});return res.end();}
    const start=Number(m[1]),end=Math.min(m[2]?Number(m[2]):body.length-1,body.length-1);
    if(start>end){res.writeHead(416,{'content-range':'bytes */'+body.length});return res.end();}
    res.writeHead(206,{'content-type':mime[path.extname(file).toLowerCase()],'accept-ranges':'bytes','content-range':`bytes ${start}-${end}/${body.length}`,'content-length':end-start+1});return res.end(body.subarray(start,end+1));
  }
  res.writeHead(200, {'content-length':body.length,'accept-ranges':'bytes', 'content-type': mime[path.extname(file).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store' });
  res.end(body);
}).listen(Number(process.env.PREVIEW_PORT || 18980), '127.0.0.1', () => console.log('PREVIEW_READY'));
