// Loopback-only, isolated presentation fixtures. No gameplay server connection.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, dirname, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const option = (key, fallback) => args.includes(key) ? args[args.indexOf(key) + 1] : fallback;
const prototype = option('--prototype-root', '');
if (!prototype) throw new Error('--prototype-root is required for read-only, licensed preview assets');
const dashboard = resolve(root, 'ops/ro-stack/dashboard');
const port = Number(option('--port', '18880'));
const fixtureSessions = new Map();
const fixtureItem = { inventoryIndex: 0, itemId: 1201, name: '短劍', refine: 4,
  icon: '/ro/client/items/Knife.png', material: { name: '強化武器金屬-級數一',
    icon: '/ro/client/items/Phracon.png' }, cost: 50 };
const fixture = () => ({ snapshot: { items: [structuredClone(fixtureItem)],
  inventoryGeneration: 1, zeny: 1000, materialAmount: 10 }, requests: 0, receipts: new Map() });
const mime = { '.html':'text/html', '.js':'text/javascript', '.mjs':'text/javascript',
  '.css':'text/css', '.json':'application/json', '.png':'image/png', '.jpg':'image/jpeg',
  '.mp4':'video/mp4', '.wav':'audio/wav', '.bin':'application/octet-stream', '.gz':'application/gzip' };
const licensed = JSON.parse(await readFile(resolve(dashboard, 'town-service-assets.json'), 'utf8'));
const privatePaths = new Set([
  ...licensed.assets.map(x => x.webPath), ...licensed.sounds.map(x => x.webPath),
  '/ro/maps/prontera.fld2.bin', '/ro/maps/prontera.fld2.gz',
  '/ro/maps/prt_in.fld2.bin', '/ro/maps/prt_in.fld2.gz',
  '/ro/client/items/Knife.png', '/ro/client/items/Phracon.png',
  ...['forge-loop.mp4','forge-poster.jpg','forge-success.jpg','forge-fail.jpg']
    .map(name => '/assets/ui-themes/forge-brothers/' + name),
]);
async function file(base, relative) {
  const target = resolve(base, relative);
  if (!target.startsWith(resolve(base) + sep)) return null;
  try { return await readFile(target); } catch { return null; }
}
http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://127.0.0.1');
    const send = (status, value, type='application/json') => {
      response.writeHead(status, {'content-type':type+'; charset=utf-8', 'cache-control':'no-store'});
      response.end(typeof value === 'object' && !Buffer.isBuffer(value) ? JSON.stringify(value) : value);
    };
    if (url.pathname === '/__fixture/session' && request.method === 'POST') {
      const id = randomUUID(); fixtureSessions.set(id, fixture()); return send(200, { id });
    }
    if (url.pathname.startsWith('/__fixture/')) {
      const state = fixtureSessions.get(url.searchParams.get('session'));
      if (!state) return send(404, { error:'fixture_session_missing' });
      if (url.pathname === '/__fixture/state') return send(200, {...state.snapshot, requestCount:state.requests});
      if (url.pathname === '/__fixture/execute' && request.method === 'POST') {
        let body=''; for await (const chunk of request) { body+=chunk; if(body.length>4096) return send(413,{}); }
        const input=JSON.parse(body), id=input.commandId;
        if (typeof id!=='string' || !id) return send(400,{error:'invalid_id'});
        if(state.receipts.has(id)) return send(200,state.receipts.get(id));
        state.requests++;
        const before=state.snapshot.items[0];
        let result;
        if(!before || input.inventoryGeneration!==state.snapshot.inventoryGeneration ||
          input.inventoryIndex!==before.inventoryIndex || input.itemId!==before.itemId)
          result={state:'REJECTED',reason:'裝備資料已更新，請重新選擇。'};
        else if (input.scenario==='rejected') result={state:'REJECTED',reason:'精煉材料不足。'};
        else {
          // Deterministic test fixture only, deliberately not RO gameplay rules.
          const fail=input.scenario==='failure';
          state.snapshot={items:fail?[]:[{...fixtureItem,refine:5}],inventoryGeneration:state.snapshot.inventoryGeneration+1,
            zeny:950,materialAmount:9};
          result={state:'EXECUTED',refineResult:fail?1:0};
        }
        state.receipts.set(id,result);
        await new Promise(resolve => setTimeout(resolve, 1400));
        return send(200,result);
      }
      return send(404,{});
    }
    if(url.pathname.startsWith('/api/')) return send(401,{error:'isolated_preview'});
    if(url.pathname==='/') {
      let html=await readFile(resolve(dashboard,'index.html'),'utf8');
      html=html.replace('<head>','<head><script>document.documentElement.dataset.townServicePreview="1";document.documentElement.dataset.refineFixture="1";</script>');
      html=html.replace('<script type="module" src="/town-service-ui.js?v=refine-authority-v1"></script>',
        '<script type="module" src="/__preview/refine-fixture.js"></script><script src="/__preview/refine-navigation.js"></script>');
      return send(200,html,'text/html');
    }
    const pathname=decodeURIComponent(url.pathname), relative=pathname.replace(/^\/+/, '');
    let data=pathname.startsWith('/__preview/')
      ? await file(resolve(root,'scripts/preview'),relative.slice('__preview/'.length))
      : pathname.startsWith('/ro/') ? await file(resolve(root,'public'),relative) : await file(dashboard,relative);
    if(!data && privatePaths.has(pathname)) data=await file(resolve(prototype,pathname.startsWith('/ro/')?'public':'ops/ro-stack/dashboard'),relative);
    if(!data) return send(404,{error:'not_found'});
    return send(200,data,mime[extname(pathname)]??'application/octet-stream');
  } catch { response.writeHead(500); response.end('fixture_error'); }
}).listen(port,'127.0.0.1',()=>console.log(`REFINE_FIXTURE http://127.0.0.1:${port}/`));
