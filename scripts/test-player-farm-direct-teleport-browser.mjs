// Real shipped selection / confirmation clicks / Stop, with isolated server-push fixtures.
// rAthena clif packet dispatch + roBrowser NetworkManager callbacks: server decides, client reacts.
// Component integration only: no coordinator, runtime, DB, private assets or live Native acceptance.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { playerPageSource } from './lib/player-page-source.mjs';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dashboard = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const source = playerPageSource();
const slice = (a, b) => {
  const start = source.indexOf(a), end = source.indexOf(b, start);
  assert.ok(start > 0 && end > start, `${a} .. ${b}`); return source.slice(start, end);
};
const selection = slice('async function selectWorldMap(', '\nasync function ensureWorldMapTravelPresentation(');
const waiter = slice('const pushedStateWaiters = new Set();', '\nfunction selectTownWorldMap(');
const scope = slice('let appCommandController = null,', '\nfunction skillRefusalText(');
const stop = slice('async function act(', "\n$('#discordLoginButton')");
const helpers = slice('function farmMapAvailabilityFor(', '\nfunction renderMapInfo(')
  + slice('function setSelectedWorldMap(', '\nasync function selectWorldMap(')
  + slice('function worldMapRefusalText(', '\nfunction renderWorldMapNodes(')
  + slice('function showWorldMapNotice(', '\nasync function openWorldMap(')
  + slice('function syncAutomationControls(', '\nfunction applyGameEntryLeanState(');
assert.doesNotMatch(waiter, /setInterval|\bsleep\(|readAuthority|\/api\/state/);
const scripts = await Promise.all(['state-delta.js', 'state-delta-view.js', 'command-tracking.js', 'state-delta-commands.js', 'world-map-grid-config.js', 'world-map-grid.js', 'player-rainbow-bridge.js']
  .map(name => readFile(new URL(name, dashboard), 'utf8')));
const modules = new Map(await Promise.all(['http-read.mjs', 'reason-text.generated.mjs', 'world-map-teleport-presentation.mjs']
  .map(async name => ['/' + name, await readFile(new URL(name, dashboard), 'utf8')])));
const html = `<meta charset="utf-8"><style>.hidden{display:none}button{min-height:40px}</style>
  <div id="worldMapOverlay"><div class="world-map-stage"></div><div class="world-map-destinations"></div></div>
  <div id="worldMapDetailBackdrop" class="hidden"></div><div id="worldMapDetail" class="hidden"></div>
  <div id="worldMapNotice" class="hidden"></div><input id="worldMapRegionSearch">
  <div id="worldMapConfirm" class="hidden"><h3 id="worldMapConfirmTitle"></h3><p id="worldMapConfirmCost"></p>
  <button id="worldMapConfirmSubmit"></button><button id="worldMapConfirmCancel">取消</button></div>
  <div id="worldMapStatus"></div><div id="worldMapArrivalToast" class="hidden"></div><button id="closeWorldMap">關閉地圖</button>
  <div id="automationNotice"></div><button id="start">開始</button><button id="stop">停止</button>`;
const browser = await chromium.launch({ headless: true });
try {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    for (const outcome of ['arrival', 'refusal']) {
      const requests = [], errors = [], direct = viewport.width < 500;
      const context = await browser.newContext({ viewport, serviceWorkers: 'block',
        isMobile: viewport.width < 500, hasTouch: viewport.width < 500 });
      try {
        // Every request is fulfilled locally or aborted. Never fall through to DNS/runtime.
        await context.route('**/*', async route => {
          const request = route.request(), url = new URL(request.url()), path = url.pathname;
          if (url.origin !== 'https://farm-fixture.test') { errors.push(request.url()); return route.abort(); }
          if (request.method() === 'GET' && path === '/') return route.fulfill({ contentType: 'text/html', body: html });
          if (request.method() === 'GET' && modules.has(path))
            return route.fulfill({ contentType: 'text/javascript', body: modules.get(path) });
          requests.push({ path, method: request.method(), ...(request.postData() ? { body: request.postDataJSON() } : {}) });
          if (request.method() === 'POST' && ['/api/grind-target', '/api/automation'].includes(path)) {
            const { commandId } = request.postDataJSON();
            return route.fulfill({ status: 202, json: { command: { commandId, charId: 2, status: 'QUEUED',
              action: path === '/api/grind-target' ? 'world_map_teleport' : 'stop_farm', seq: path === '/api/grind-target' ? 4 : 5,
              ...(path === '/api/grind-target' ? { payload: { intentVersion: 2, kind: 'farm' } } : {}) } } });
          }
          if (request.method() === 'GET' && path === '/api/farm-map-availability')
            return route.fulfill({ json: { player: { currentMap: 'old_export', phase: 'IDLE' },
              maps: [{ map: 'pay_fild04', name: '斐揚原野' }] } });
          errors.push(`${request.method()} ${path}`); return route.abort();
        });
        const page = await context.newPage();
        page.on('pageerror', error => errors.push(error.message));
        page.setDefaultTimeout(10000);
        await page.goto('https://farm-fixture.test/');
        await page.evaluate(async () => { globalThis.ReasonText = (await import('/reason-text.generated.mjs')).ReasonText; });
        for (const content of scripts) await page.addScriptTag({ content });
        await page.addScriptTag({ content: `
          const $=s=>document.querySelector(s);
          const stateStreamSession=StateDelta.createStreamSession(()=> 'fixture-token');
          let lastState={character:{charId:2,map:'prontera'},derived:{runtimePhase:'IDLE'}}, farmMapAvailabilityLoadedAt;
          let farmMapAvailabilityData={worldMap:{maps:{pay_fild04:{id:'pay_fild04',name:'斐揚原野',normalMonsterCount:1,
            fullLevelRange:{min:1,max:10},primaryMonsters:[]}},regions:[]},
            maps:[{map:'pay_fild04',farmSelectionAvailable:true,buttonState:'AVAILABLE',minLevel:1,cost:0,cooldownSeconds:60}],
            destinationList:{wild:[{map:'pay_fild04'}]}};
          let selectedWorldMapId,worldMapDetailTrigger;
          const pendingItemCommands=new Map(),optimisticItemActions=new Map(),itemCommandObservers=new Map();
          const statCommandQueue=[],skillCommandProjections=new Map(); let statAuthoritativeState,statCharacterId;
          // Non-target view/media adapters only; no replacement of selection, waits, bus, scope, or Stop.
          const renderWorldMapNodes=()=>{},prepareWorldMapTravelFilm=()=>{};
          const closeWorldMap=()=>$('#worldMapOverlay').classList.add('hidden');
          const teleportBlockedMessage=x=>x,farmTargetBlockedMessage=x=>x;
          const farmTargetRouteBlockerMessages=ReasonText.scope('farmRoute');
          const beginLatencyInteraction=()=>null,completeLatencyInteraction=async()=>{},taskInProgress=()=>false,renderAfkStatus=()=>{};
          const api=(path,{command,isCurrent,latencyTrace,...options}={})=>{
            window.lastAdmission=fetch(path,options).then(async response=>{
              const data=await response.json();if(!response.ok)throw Object.assign(new Error(data.code),{status:response.status,data});return data;
            });return window.lastAdmission;
          };
          let worldMapTravelPresentation;
          ${scope}\n${helpers}\n${waiter}\n${selection}\n${stop}
          const stateDeltaClient=StateDelta.createDeltaClient({getState:()=>lastState,
            apply:partial=>{lastState={...lastState,...partial,character:{...lastState.character,...partial.character},
              derived:{...lastState.derived,...partial.derived}};syncAutomationControls(lastState);settlePushedStateWaiters();},
            fullState:()=>{},reconnect:()=>{throw Error('unexpected reconnect')}});
          let seq=0;
          window.pushState=(map,phase)=>stateDeltaClient.handle(seq===0?'full':'delta',
            {cid:2,seq:++seq,epoch:'native.fixture',f:{rev:seq,map,phase,mode:phase==='AUTO_FARM'?'AUTO_FARM':'PERSISTENT_IDLE'}});
          window.pushCommand=row=>StateDelta.commands.deliver({command:row});
          window.waiterCount=()=>pushedStateWaiters.size;
          window.startWait=id=>{window.settled=false;window.result=waitForWorldMapAuthority(
            s=>s.player.currentMap==='pay_fild04'&&s.player.phase==='AUTO_FARM',30000,{commandId:id,charId:2})
            .then(()=>{window.settled=true;},error=>{window.settled=true;return error.message;});};
          window.takeOver=()=>{stateStreamSession.markTaken();appCommandController.abort(new Error('COMMAND_SCOPE_STALE'));};
          $('#stop').onclick=()=>{window.stopResult=act('stop');};
          pushState('prontera','IDLE');
          window.setup=async()=>{
            const {createWorldMapTeleportPresentation}=await import('/world-map-teleport-presentation.mjs');
            worldMapTravelPresentation=createWorldMapTeleportPresentation({onStage:()=>{},pauseBgm:()=>{},resumeBgm:()=>{},
              playPresentation:async()=>{},stopPresentation:()=>{},onFailure:()=>{},onComplete:({name})=>showWorldMapArrival(name)});
            worldMapTravelPresentation.open();await selectWorldMap('pay_fild04',${JSON.stringify(direct)}?{from:$('#start')}:{});
          };
        ` });
        assert.deepEqual(errors, []); await page.evaluate(() => window.setup());
        // Desktop: the map's page, then 前往. Phone: the 前往 key of a list row, straight to the confirm step (12/24).
        const apply = page.locator('#worldMapDetail').getByRole('button', { name: '前往', exact: true });
        if (!direct) await apply.click();
        assert.equal(await page.locator('#worldMapDetail').isVisible(), !direct);
        assert.equal(await page.locator('#worldMapConfirmTitle').textContent(), '前往斐揚原野？');
        assert.equal(await page.locator('#worldMapConfirmCost').textContent(), '需要補給時會先去世界樹，補完再自動去掛機。\n傳送費用：免費');
        assert.deepEqual(requests, [], 'selection/first confirmation cannot submit');
        const submission = page.waitForResponse(response => new URL(response.url()).pathname === '/api/grind-target');
        await page.locator('#worldMapConfirm').getByRole('button', { name: '確認前往', exact: true }).click();
        await submission; await page.evaluate(() => window.lastAdmission);
        assert.equal(requests.length, 1, 'exactly one selection POST');
        const commandId = requests[0].body.commandId;
        assert.match(commandId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
        assert.deepEqual(requests[0], { path: '/api/grind-target', method: 'POST',
          body: { mapId: 'pay_fild04', requestId: commandId, commandId } });
        assert.equal(await page.locator('#worldMapStatus').textContent(), '已送出 斐揚原野，等待遊戲伺服器決定路線');
        assert.equal(await page.locator('#worldMapArrivalToast').isVisible(), false, '202 is not arrival');
        assert.equal(await page.evaluate(() => waiterCount()), 1);
        if (outcome === 'refusal') {
          await page.evaluate(id => pushCommand({commandId:id,charId:2,seq:4,action:'world_map_teleport',
            status:'REJECTED',reasonCode:'WORLD_MAP_BUSY'}), commandId);
          await page.locator('#worldMapNotice').waitFor({ state: 'visible' });
          assert.equal(await page.locator('#worldMapNotice').textContent(), '角色正在進行其他傳送或行動，請等目前動作結束後再重試。');
          assert.equal(await page.evaluate(() => waiterCount()), 0);
          if (!direct) assert.equal(await apply.isEnabled(), true);
          assert.equal(requests.length, 1, 'refusal cannot read authority or resend');
        } else {
          await page.evaluate(id => pushCommand({commandId:id,charId:2,seq:4,action:'world_map_teleport',status:'CONFIRMED',
            payload:{intentVersion:2,kind:'farm'},receipt:{route:'TRAVEL'},stage:'travel'}), commandId);
          assert.equal(await page.locator('#worldMapArrivalToast').isVisible(), false, 'routed receipt is not arrival');
          assert.equal(await page.locator('#worldMapStatus').textContent(), '正在前往 斐揚原野，抵達後自動開始掛機');
          await page.evaluate(() => pushState('pay_fild04','IDLE'));
          assert.equal(await page.evaluate(() => waiterCount()), 1, 'target map without farming is not arrival');
          assert.equal(requests.length, 1);
          await page.evaluate(id => {pushState('pay_fild04','AUTO_FARM');
            StateDelta.commands.observe(2,'delta',{closedThrough:4,arv:{cmd:id,st:'FARM_STARTED'}});}, commandId);
          await page.locator('#worldMapArrivalToast').waitFor({ state: 'visible' });
          assert.equal(await page.locator('#worldMapArrivalToast').textContent(), '已抵達 斐揚原野');
          assert.equal(await page.evaluate(() => waiterCount()), 0);
          assert.deepEqual(requests.slice(1), [{ path: '/api/farm-map-availability', method: 'GET' }], 'one cold availability read only after arrival');
          assert.deepEqual(errors, [], 'no browser handler failures before Stop');
          assert.equal(await page.locator('#stop').isEnabled(), true, JSON.stringify(await page.evaluate(() => ({state:lastState,behavior:stateDeltaClient.behavior(2)}))));
          await page.getByRole('button', { name: '停止', exact: true }).click();
          assert.deepEqual(errors, [], 'Stop handler must execute without an exception');
          await page.evaluate(() => window.lastAdmission);
          assert.equal(await page.evaluate(() => typeof window.stopResult?.then), 'function', 'real Stop act was invoked');
          assert.equal(requests.length, 3);
          const stopId = requests[2].body.commandId;
          assert.notEqual(stopId, commandId);
          assert.deepEqual(requests[2], { path: '/api/automation', method: 'POST', body: { action: 'stop', commandId: stopId } });
          assert.equal(await page.locator('#automationNotice').textContent(), '已送出，等待遊戲伺服器確認');
          await page.evaluate(id => pushCommand({commandId:id,charId:2,seq:5,action:'stop_farm',status:'CONFIRMED'}), stopId);
          await page.evaluate(() => window.stopResult);
          assert.equal(await page.locator('#automationNotice').textContent(), '遊戲伺服器已確認掛機指令');
          await page.evaluate(() => pushState('pay_fild04','IDLE'));
          assert.equal(await page.locator('#start').isEnabled(), true);
          assert.equal(await page.locator('#stop').isEnabled(), false);
          await page.evaluate(() => {startWait('takeover');takeOver();});
          assert.equal(await page.evaluate(() => window.result), '畫面已切換，停止等待傳送結果');
          assert.equal(await page.evaluate(() => waiterCount()), 0);
          assert.equal(requests.length, 3, 'Stop/takeover never resend or poll');
        }
        assert.deepEqual(errors, []);
        console.log(`BOUNDED_FARM_BROWSER_PASS viewport=${viewport.width}x${viewport.height} outcome=${outcome} selectionRequest=1 exactBody=1 realConfirmationClicks=2 notice=1 ${outcome === 'arrival' ? 'push-arrival=1 stop=1 takeover=1 cold-read=1' : 'refusal=1 cold-read=0'}`);
      } finally { await context.close(); }
    }
  }
} finally { await browser.close(); }
