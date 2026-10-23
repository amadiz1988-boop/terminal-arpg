// Actual Browser authority waiter, real command bus/session/scope, isolated pushed fixtures.
// No Web coordinator or repeated authority GET is reconstructed; not live Native acceptance.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const source = await readFile(new URL('../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
const slice = (a, b) => {
  const start = source.indexOf(a), end = source.indexOf(b, start);
  assert.ok(start > 0 && end > start); return source.slice(start, end);
};
const waiter = slice('async function waitForWorldMapAuthority(', '\nfunction showWorldMapArrival(');
const scope = slice('function appCommandScope(', '\nfunction deliverAppCommand(');
const player = slice('function pushedPlayerView(', '\n// W-HUNT-a:');
const scripts = await Promise.all(['state-delta.js', 'state-delta-commands.js', 'command-tracking.js'].map(name => readFile(new URL('../ops/ro-stack/dashboard/' + name, import.meta.url), 'utf8')));
const httpRead = await readFile(new URL('../ops/ro-stack/dashboard/http-read.mjs', import.meta.url), 'utf8');
assert.doesNotMatch(waiter, /setInterval|\bsleep\(|readAuthority|\/api\/state/);
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const requests = [], errors = [];
    const context = await browser.newContext({ viewport, isMobile: viewport.width < 500, hasTouch: viewport.width < 500 });
    await context.route('**/*', async route => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/') return route.fulfill({contentType: 'text/html', body: '<div id="worldMapStatus"></div>'});
      if (path === '/http-read.mjs') return route.fulfill({contentType: 'text/javascript', body: httpRead});
      requests.push({path, method: route.request().method()});
      if (path === '/api/farm-map-availability') return route.fulfill({json: {player: {currentMap: 'old_export', phase: 'IDLE'}}});
      errors.push(path); return route.abort();
    });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('http://farm-fixture.test/');
    for (const content of scripts) await page.addScriptTag({content});
    await page.addScriptTag({content: `
      const $=s=>document.querySelector(s), pushedStateWaiters=new Set();
      const stateStreamSession=StateDelta.createStreamSession(()=> 'fixture-token');
      const worldMapTravelLifetime=new AbortController();
      let lastState={character:{charId:2,map:'prontera'},derived:{runtimePhase:'IDLE'}};
      let appCommandCharId=null,appCommandController=null,farmMapAvailabilityData,farmMapAvailabilityLoadedAt;
      ${scope}\n${player}\n${waiter}
      window.startWait=(id)=>{
        window.settled=false;window.outcome=null;
        window.result=waitForWorldMapAuthority(s=>s.player.currentMap==='pay_fild04'&&s.player.phase==='AUTO_FARM',30000,{commandId:id,charId:2})
          .then(value=>{window.settled=true;window.outcome={ok:true,player:value.player};},error=>{window.settled=true;window.outcome={ok:false,error:error.message};});
      };
      window.pushState=(map,phase)=>{
        lastState={...lastState,character:{...lastState.character,map},derived:{map,runtimePhase:phase}};
        for(const check of [...pushedStateWaiters])check();
      };
      window.pushCommand=row=>StateDelta.commands.deliver({command:row});
      window.waiterCount=()=>pushedStateWaiters.size;
      window.takeOver=()=>{stateStreamSession.markTaken();appCommandController.abort(new Error('COMMAND_SCOPE_STALE'));};
    `});
    // HTTP admission and a routed Native receipt are progress, not arrival.
    await page.evaluate(()=>{
      startWait('journey-1');
      pushCommand({commandId:'journey-1',charId:2,action:'world_map_teleport',seq:4,status:'QUEUED',payload:{intentVersion:2,kind:'farm'}});
      pushCommand({commandId:'journey-1',charId:2,action:'world_map_teleport',seq:4,status:'CONFIRMED',payload:{intentVersion:2,kind:'farm'},receipt:{route:'TRAVEL'}});
    });
    assert.equal(await page.evaluate(()=>window.settled), false);
    assert.deepEqual(requests, [], 'admission/progress must not read authority');
    await page.evaluate(()=>pushState('pay_fild04','IDLE'));
    assert.equal(await page.evaluate(()=>window.settled), false, 'target map without farming is not arrival');
    await page.evaluate(()=>pushState('pay_fild04','AUTO_FARM'));
    await page.evaluate(()=>window.result);
    assert.deepEqual(await page.evaluate(()=>window.outcome), {ok:true,player:{currentMap:'pay_fild04',phase:'AUTO_FARM'}});
    assert.deepEqual(requests, [{path:'/api/farm-map-availability',method:'GET'}], 'one cold availability read after push, never authority polling');
    assert.equal(await page.evaluate(()=>waiterCount()),0);
    await page.evaluate(()=>{pushState('prontera','IDLE');startWait('journey-2');pushCommand({commandId:'journey-2',charId:2,seq:5,action:'world_map_teleport',status:'REJECTED',reasonCode:'WORLD_MAP_BUSY'});});
    await page.evaluate(()=>window.result);
    assert.deepEqual(await page.evaluate(()=>window.outcome),{ok:false,error:'WORLD_MAP_BUSY'});
    await page.evaluate(()=>{startWait('journey-3');takeOver();});
    await page.evaluate(()=>window.result);
    assert.equal((await page.evaluate(()=>window.outcome)).ok,false);
    assert.equal(await page.evaluate(()=>waiterCount()),0);
    assert.equal(requests.length,1,'rejection/takeover cannot trigger a cold read or resend');
    assert.deepEqual(errors,[]);
    console.log(`BOUNDED_FARM_BROWSER_PASS viewport=${viewport.width}x${viewport.height} admission-not-arrival=1 push-arrival=1 refusal=1 takeover=1 cold-read=1`);
    await context.close();
  }
} finally { await browser.close(); }
