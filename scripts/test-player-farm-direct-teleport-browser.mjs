// Actual Browser handlers with an isolated in-memory coordinator transport.
// This is bounded UI wiring coverage, not Player/Native live acceptance.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { scenario } from './test-player-farm-coordinator-classification.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
const source = await readFile(new URL('../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
const selection = source.slice(source.indexOf('async function selectWorldMap(mapId)'), source.indexOf('function renderWorldMapDestinationList()', source.indexOf('async function selectWorldMap(mapId)')));
const stopHandler = source.slice(source.indexOf('async function act(action)'), source.indexOf('async function resumeOnboarding(', source.indexOf('async function act(action)')));
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const f = scenario(), requests = [];
    const context = await browser.newContext({ viewport, isMobile: viewport.width < 500, hasTouch: viewport.width < 500 });
    const page = await context.newPage();
    await page.exposeFunction('readAuthority', () => ({ player: { currentMap: f.observation.map, phase: f.observation.mode } }));
    await page.exposeFunction('requestAction', async (path, options) => {
      requests.push({ path, body: JSON.parse(options.body) });
      if (path === '/api/grind-target') return f.select();
      if (path === '/api/automation') {
        const result = await f.api.stop({ accountId: 1, characterId: 2 }, {}, { action: 'stop' });
        f.observation.mode = 'PERSISTENT_IDLE'; return result;
      }
      throw new Error('unexpected request');
    });
    await page.setContent(`<style>.hidden{display:none}button{min-height:40px}</style>
      <div id="worldMapNotice"></div><input id="worldMapRegionSearch"><div id="worldMapDetail" class="hidden"></div>
      <div id="worldMapConfirm" class="hidden"><h3 id="worldMapConfirmTitle"></h3><p id="worldMapConfirmCost"></p>
      <button id="worldMapConfirmSubmit"></button><button id="worldMapConfirmCancel">取消</button></div>
      <div id="worldMapStatus"></div><div id="status"></div><div id="automationNotice"></div>
      <button id="start">開始</button><button id="stop">停止</button>`);
    await page.addScriptTag({ content: `
      const $=s=>document.querySelector(s);
      const farmMapAvailabilityData={worldMap:{maps:{pay_fild04:{id:'pay_fild04',name:'斐揚原野',primaryMonsters:[]}},regions:[]},maps:[{map:'pay_fild04',farmSelectionAvailable:true}],destinationList:{wild:[{map:'pay_fild04'}]}};
      let selectedWorldMapCategory='wild',selectedWorldMapId,worldMapDetailTrigger;
      const setSelectedWorldMap=id=>selectedWorldMapId=id;
      const farmMapAvailabilityFor=()=>({buttonState:'AVAILABLE',minLevel:1,cost:0,cooldownSeconds:60});
      const farmMapSelectionAvailable=()=>true;
      const closeWorldMapDetail=()=>{};
      const showWorldMapDetail=()=>$('#worldMapDetail').classList.remove('hidden');
      const renderWorldMapDestinationList=()=>{},renderWorldMapNodes=()=>{},closeWorldMap=()=>{};
      const worldMapTravelPresentation={state:'MAP_PORTAL_OPEN',beginSubmission(){if(this.pending)return false;this.pending=true;return true},preflightAccepted(){},preflightRejected(){},authoritativeArrival(){window.arrived=true},failed(){return false}};
      const api=(...args)=>window.requestAction(...args);
      const waitForWorldMapAuthority=async predicate=>{for(let i=0;i<300;i++){if(predicate(await window.readAuthority()))return;await new Promise(r=>setTimeout(r,10));}throw Error('synthetic observation timeout')};
      const refresh=async()=>{$('#status').textContent=(await window.readAuthority()).player.phase};
      const beginLatencyInteraction=()=>null,completeLatencyInteraction=async()=>{},taskInProgress=()=>false;
      const showWorldMapNotice=text=>$('#worldMapNotice').textContent=text,farmTargetBlockedMessage=x=>x;
      ${selection}\n${stopHandler}
      $('#stop').onclick=()=>act('stop');
      void selectWorldMap('pay_fild04');
    ` });
    await page.getByRole('button', { name: '更換該地圖掛機', exact: true }).click();
    await page.getByRole('button', { name: '確定更換', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('#worldMapStatus').textContent.includes('等待'));
    assert.equal(requests.length, 1);
    assert.deepEqual(requests[0], { path: '/api/grind-target', body: { mapId: 'pay_fild04' } });
    assert.equal(f.calls.filter(c => c.action === 'start_farm').length, 0);
    Object.assign(f.observation, { map: 'pay_fild04', revision: 8 });
    await f.api.reconcile();
    assert.equal(f.calls.filter(c => c.action === 'start_farm').length, 1);
    f.observation.mode = 'AUTO_FARM';
    await page.waitForFunction(() => window.arrived === true);
    await page.getByRole('button', { name: '停止', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('#status').textContent === 'PERSISTENT_IDLE');
    await f.api.reconcile();
    assert.equal(requests.length, 2);
    assert.equal(f.calls.filter(c => c.action === 'start_farm').length, 1);
    console.log(`BOUNDED_FARM_BROWSER_PASS viewport=${viewport.width}x${viewport.height} selectionRequest=1 playerSecondStart=0 activation=1 stop=1`);
    await context.close();
  }
} finally { await browser.close(); }
