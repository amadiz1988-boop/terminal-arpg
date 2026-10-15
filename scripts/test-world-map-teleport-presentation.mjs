import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import '../ops/ro-stack/dashboard/world-map-grid.js';
import { createWorldMapTeleportPresentation } from '../ops/ro-stack/dashboard/world-map-teleport-presentation.mjs';
import { NATIVE_COMBAT_EVENT_TYPES, nativeLifeEventLine } from '../ops/ro-stack/web-observation.mjs';
const turn = () => new Promise(resolve => setImmediate(resolve));
function fixture(rejectMedia = false) {
  const calls = []; let end;
  const presentation = createWorldMapTeleportPresentation({
    onStage: s => calls.push(['stage',s]), onComplete: d => calls.push(['complete',d]),
    onFailure: e => calls.push(['failure',e.message]),
    onPresentationEnd: d => calls.push(['ended',d]),
    onSupplyWait: d => calls.push(['supply',d]),
    pauseBgm: () => {}, resumeBgm: () => {},
    stopPresentation: () => { calls.push(['stop']); end?.(); },
    showFallback: () => calls.push(['fallback']),
    playPresentation: d => { calls.push(['play',d]); return rejectMedia ? Promise.reject(Error('media')) : new Promise(r => {end=r;}); },
  });
  return {presentation,calls,end:async()=>{end?.();await turn();},count:k=>calls.filter(c=>c[0]===k).length};
}
function accept(f) { f.presentation.open(); f.presentation.beginSubmission(); f.presentation.preflightAccepted({mapId:'geffen',name:'魔法之都 吉芬'}); }
test('open/selection/rejection never plays media; duplicate submissions rejected',()=>{
  const f=fixture();assert.equal(f.presentation.open(),true);assert.equal(f.presentation.open(),false);
  assert.equal(f.presentation.preflightAccepted({mapId:'geffen'}),false);
  f.presentation.beginSubmission();assert.equal(f.presentation.beginSubmission(),false);
  f.presentation.preflightRejected();assert.equal(f.count('play'),0);assert.equal(f.presentation.cancel(),true);
});
test('only ACCEPT starts one presentation',()=>{
  const f=fixture();accept(f);assert.equal(f.count('play'),1);
  assert.equal(f.presentation.preflightAccepted({mapId:'geffen'}),false);f.presentation.dispose();
});
test('arrival first waits for current film, preserving accepted A2 policy',async()=>{
  const f=fixture();accept(f);assert.equal(f.presentation.authoritativeArrival('geffen'),true);
  assert.equal(f.count('complete'),0);await f.end();assert.equal(f.count('complete'),1);
  assert.deepEqual(f.calls.at(-1)[1],{mapId:'geffen',name:'geffen'});
});
test('film end waits for authoritative matching map without replay',async()=>{
  const f=fixture();accept(f);await f.end();assert.equal(f.presentation.state,'WAIT_FOR_ARRIVAL');
  assert.equal(f.count('complete'),0);assert.equal(f.count('play'),1);
  assert.equal(f.presentation.authoritativeArrival('prontera'),false);
  assert.equal(f.presentation.authoritativeArrival('geffen'),true);assert.equal(f.count('complete'),1);
});
test('media rejection is black fallback, never gameplay failure',async()=>{
  const f=fixture(true);accept(f);await turn();assert.equal(f.count('failure'),0);
  assert.equal(f.presentation.state,'WAIT_FOR_ARRIVAL');assert.equal(f.count('fallback'),1);
  f.presentation.authoritativeArrival('geffen');assert.equal(f.count('complete'),1);
});
test('authority failure cancels media and never reports arrival',async()=>{
  const f=fixture();accept(f);f.presentation.failed(Error('authority timeout'));await turn();
  assert.equal(f.count('complete'),0);assert.equal(f.count('failure'),1);assert.equal(f.presentation.state,'IDLE');
});
test('dispose invalidates in-flight presentation and duplicate arrival',async()=>{
  const f=fixture();accept(f);f.presentation.dispose();await f.end();
  assert.equal(f.presentation.authoritativeArrival('geffen'),false);assert.equal(f.count('complete'),0);
});

test('queued travel waits for Native arrival; farming proceeds while the film is unfinished', async () => {
  const f=fixture(); f.presentation.open(); f.presentation.beginSubmission();
  let admit, farm; const command={commandId:'native-197',charId:150111}; let waits=0;
  const work=f.presentation.confirmFarmTravel({reason:'WORLD_MAP_TELEPORT_QUEUED',command},
    {mapId:'gef_fild00',name:'吉芬原野'}, (predicate, timeout, original) => {
      waits++; assert.equal(timeout,30000);
      if(waits===1) { assert.equal(original,command); return new Promise(r=>{admit=()=>{
        const state={player:{currentMap:'gef_fild00'}}; assert.equal(predicate(state),true); r(state);
      };}); }
      return new Promise(r=>{farm=()=>{const state={player:{currentMap:'gef_fild00',phase:'AUTO_FARM'}};
        assert.equal(predicate(state),true); r(state);};});
    });
  assert.equal(f.count('play'),0); admit(); await turn(); assert.equal(f.count('play'),1);
  farm(); await work; assert.equal(f.count('complete'),0);
  await f.end(); assert.equal(f.count('complete'),1);
  assert.equal(f.calls.at(-1)[1].name,'吉芬原野');
});

test('Native rejection starts no film and exposes the failure immediately', async () => {
  const f=fixture(); f.presentation.open(); f.presentation.beginSubmission();
  await assert.rejects(f.presentation.confirmFarmTravel({reason:'WORLD_MAP_TELEPORT_QUEUED',
    command:{commandId:'rejected',charId:150111}}, {mapId:'gef_fild00'},
    async()=>{throw Error('SUPPLY_POLICY_UNAVAILABLE');}), /SUPPLY_POLICY_UNAVAILABLE/);
  f.presentation.failed(Error('SUPPLY_POLICY_UNAVAILABLE'));
  assert.equal(f.count('play'),0); assert.equal(f.count('complete'),0); assert.equal(f.count('failure'),1);
});

test('actual API sanitization preserves World Map refusals for the actual Traditional Chinese mapper',async()=>{
  const server=await readFile('ops/ro-stack/dashboard.mjs','utf8');
  const app=await readFile('ops/ro-stack/dashboard/app.js','utf8');
  const sanitize=runInNewContext(`(${server.slice(server.indexOf('function publicErrorMessage('),server.indexOf('\nconst requestBodyCache'))})`,{Error});
  const start=app.indexOf('const farmTargetRouteBlockerMessages =');
  const map=runInNewContext(app.slice(start,app.indexOf('\nfunction renderMapInfo(',start))+'; farmTargetBlockedMessage');
  for(const code of ['WORLD_MAP_BUSY','WORLD_MAP_DESTINATION_UNAVAILABLE','WORLD_MAP_TELEPORT_COOLDOWN','WORLD_MAP_SUPPLY_LANDING_UNAVAILABLE']){
    assert.equal(sanitize(Error(code)),code);assert.match(map(code),/[\u4e00-\u9fff]/);assert.notEqual(map(code),code);
  }
  assert.equal(sanitize(Error('internal secret path')),'伺服器操作失敗');
});

test('Native teleport admission starts the film before arrival without waiting for farm confirmation', async () => {
  const f=fixture();f.presentation.open();f.presentation.beginSubmission();let finish;let waits=0;
  const command={commandId:'teleport',charId:150111};
  const work=f.presentation.confirmFarmTravel({reason:'WORLD_MAP_TELEPORT_QUEUED',command},
    {mapId:'gef_fild00'},async(predicate,timeout,original,options)=>{
      if(++waits===1){assert.equal(options.nativeAdmission,true);
        const step=await f.presentation.readCommand(original,async()=>({command:{action:'world_map_teleport',status:'ACCEPTED'}}),options);
        assert.equal(step.admitted,true);assert.equal(predicate({player:{currentMap:'g8l_hub'}}),false);return {nativeAdmitted:true};}
      return new Promise(resolve=>{finish=resolve;});
    });
  await turn();assert.equal(f.count('play'),1);assert.equal(f.count('complete'),0);
  finish({player:{currentMap:'gef_fild00',phase:'AUTO_FARM'}});await work;
  assert.equal(f.count('complete'),0);await f.end();assert.equal(f.count('complete'),1);
});

test('film end leaves the cinematic while late farm confirmation still cannot fabricate an arrival', async () => {
  const f=fixture(); f.presentation.open(); f.presentation.beginSubmission(); let farm; let waits=0;
  const work=f.presentation.confirmFarmTravel({reason:'WORLD_MAP_TELEPORT_QUEUED',command:{}},
    {mapId:'gef_fild00'},async()=>++waits===1 ? {player:{currentMap:'gef_fild00'}} :
      new Promise(resolve=>{farm=resolve;}));
  await turn(); await f.end(); assert.equal(f.count('ended'),1); assert.equal(f.count('complete'),0);
  farm({player:{currentMap:'gef_fild00',phase:'AUTO_FARM'}}); await work; assert.equal(f.count('complete'),1);
});

test('admitted supply plays once before completion and shows supply pending after the film', async () => {
  const f=fixture();f.presentation.open();f.presentation.beginSubmission();let finish;let waits=0;
  const command={commandId:'supply-197',charId:150111};
  const work=f.presentation.confirmFarmTravel({reason:'WORLD_MAP_SUPPLY_QUEUED',command},
    {mapId:'gef_fild00'},async(predicate,timeout,original,options)=>{
      assert.equal(original,command);assert.equal(timeout,300000);
      if(++waits===1){assert.equal(options.supplyTarget,'gef_fild00');return {supplyAdmitted:true};}
      return new Promise(resolve=>{finish=resolve;});
    });
  await turn();assert.equal(f.count('play'),1);await f.end();
  assert.equal(f.count('ended'),1);assert.equal(f.count('supply'),1);assert.equal(f.count('complete'),0);
  finish({player:{currentMap:'gef_fild00',phase:'AUTO_FARM'}});await work;
  assert.equal(f.count('play'),1);assert.equal(f.count('complete'),1);
});

test('the real authority waiter requires the original command confirmation even if a map already matches', async () => {
  const source=await readFile('ops/ro-stack/dashboard/app.js','utf8');
  const waiter=source.slice(source.indexOf('async function waitForWorldMapAuthority('),source.indexOf('\nfunction showWorldMapArrival('));
  let now=0, polls=0, reads=0;
  const context={Date:{now:()=>now},setTimeout:(cb,ms)=>{now+=ms;cb();},
    worldMapTravelPresentation:fixture().presentation,
    api:async()=>({command:{status:++polls===1?'QUEUED':'CONFIRMED'}}),
    fetch:async()=>({ok:true,json:async()=>{reads++;return {player:{currentMap:'gef_fild00'}};}}),
    farmMapAvailabilityData:null,farmMapAvailabilityLoadedAt:0};
  const wait=runInNewContext(`(${waiter})`,context);
  await wait(s=>s.player.currentMap==='gef_fild00',30000,{commandId:'native-197',charId:150111});
  assert.equal(polls,2); assert.equal(reads,3);
  context.api=async()=>({command:{status:'REJECTED',reasonCode:'SUPPLY_POLICY_UNAVAILABLE'}});
  await assert.rejects(wait(()=>true,30000,{commandId:'rejected',charId:150111}), /SUPPLY_POLICY_UNAVAILABLE/);
  const pending={commandId:'supply',targetMap:'gef_fild00',stage:'HUB_TRAVEL'};
  context.api=async path=>path.endsWith('/ownership')?{ownership:{targetRules:{_pendingFarmSwitch:pending}}}:{command:{status:'ACCEPTED'}};
  const admitted=await wait(()=>false,300000,{commandId:'supply',charId:150111},{supplyTarget:'gef_fild00'});
  assert.equal(admitted.supplyAdmitted,true);
  pending.stage='BLOCKED';pending.reason='SUPPLY_SERVICE_UNAVAILABLE';
  await assert.rejects(wait(()=>false,300000,{commandId:'supply',charId:150111},{supplyTarget:'gef_fild00'}),/SUPPLY_SERVICE_UNAVAILABLE/);
});

test('the real waiter follows stop to teleport and farm ids, tolerates an unqueued next id and immediately reports refusal',async()=>{
  const source=await readFile('ops/ro-stack/dashboard/app.js','utf8');
  const waiter=source.slice(source.indexOf('async function waitForWorldMapAuthority('),source.indexOf('\nfunction showWorldMapArrival('));
  const f=fixture();let now=0,teleports=0;
  const context={Date:{now:()=>now},setTimeout:(cb,ms)=>{now+=ms;cb();},worldMapTravelPresentation:f.presentation,
    farmMapAvailabilityData:null,farmMapAvailabilityLoadedAt:0,
    fetch:async()=>({ok:true,json:async()=>({player:{currentMap:'g8l_hub'}})}),
    api:async path=>{if(path.endsWith('/stop'))return {command:{status:'CONFIRMED',action:'stop_farm'}};
      if(++teleports===1)throw Object.assign(Error('command_not_found'),{status:404});
      return {command:{action:'world_map_teleport',status:'ACCEPTED'}};}};
  const wait=runInNewContext(`(${waiter})`,context);
  const teleport={charId:150111,commandId:'teleport'};
  const command=f.presentation.travelCommand({command:{charId:150111,commandId:'stop'},teleportCommand:teleport});
  assert.equal((await wait(()=>false,30000,command,{nativeAdmission:true})).supplyAdmitted,true);
  assert.ok(now<5000);assert.equal(teleports,2);
  context.api=async()=>({command:{status:'REJECTED',reasonCode:'WORLD_MAP_DESTINATION_UNAVAILABLE'}});
  await assert.rejects(wait(()=>false,30000,teleport,{nativeAdmission:true}),/WORLD_MAP_DESTINATION_UNAVAILABLE/);
  context.api=async path=>({command:{status:path.endsWith('/teleport')?'CONFIRMED':'REJECTED',reasonCode:'PROFILE_INVALID'}});
  await assert.rejects(wait(()=>false,30000,{...teleport,next:{charId:150111,commandId:'farm'}}),/PROFILE_INVALID/);
});

test('the real completion adapter switches to hunt and the toast distinguishes arrival from a right-corner error', async () => {
  const source=await readFile('ops/ro-stack/dashboard/app.js','utf8'); const calls=[]; const nodes=new Map();
  const node=id=>{if(!nodes.has(id)){const classes=new Set();nodes.set(id,{dataset:{},classList:{
    add:x=>classes.add(x),remove:x=>classes.delete(x),contains:x=>classes.has(x),
    toggle:(x,on)=>on?classes.add(x):classes.delete(x)},setAttribute(){},addEventListener(){},
    querySelector:()=>node('layout'),pause(){}});}return nodes.get(id);};
  const context={worldMapTravelPresentation:null,worldMapTravelModulePromise:Promise.resolve({createWorldMapTeleportPresentation}),
    ensureHeimdallMedia:async()=>({play:async()=>{},stop(){},showFallback(){}}),$:node,
    document:{body:{classList:{remove(){}}},querySelector:selector=>{assert.equal(selector,'[data-tab="hunt"]');return {click:()=>calls.push('hunt')};}},
    setMusicContext(){},farmMapAvailabilityData:null,lastState:null,worldMapTravelFilmTarget:'',
    showWorldMapTravelFilm(){},closeWorldMap:()=>calls.push('close'),refresh:async()=>{},
    showWorldMapNotice:message=>calls.push(message),farmTargetBlockedMessage:()=> '補給規則暫時無法確認',
    primeWorldMapTravelFilm(){},setTimeout:()=>0,clearTimeout(){},worldMapArrivalTimer:null};
  const start=source.indexOf('async function ensureWorldMapTravelPresentation()');
  const end=source.indexOf('\n// The retained media controller',start);
  const toast=source.slice(source.indexOf('function showWorldMapArrival('),source.indexOf('\nfunction selectTownWorldMap('));
  runInNewContext(`${toast}; globalThis.ensure = (${source.slice(start,end)});`,context);
  const presentation=await context.ensure(); presentation.open(); presentation.beginSubmission();
  await presentation.confirmFarmTravel({reason:'WORLD_MAP_TELEPORT_QUEUED',command:{}},
    {mapId:'gef_fild00',name:'吉芬原野'},async()=>({player:{currentMap:'gef_fild00',phase:'AUTO_FARM'}}));
  await turn(); assert.deepEqual(calls.slice(0,2),['hunt','close']);
  assert.equal(node('#worldMapArrivalToast').textContent,'已到達 吉芬原野');
  assert.equal(node('#worldMapArrivalToast').classList.contains('error'),false);
  presentation.open(); presentation.beginSubmission(); presentation.failed(Error('SUPPLY_POLICY_UNAVAILABLE'));
  assert.equal(node('#worldMapArrivalToast').textContent,'補給規則暫時無法確認');
  assert.equal(node('#worldMapArrivalToast').classList.contains('error'),true);
});
test('native Fly ledger projects success only, not rejection', () => {
  assert.equal(NATIVE_COMBAT_EVENT_TYPES.includes('FLY_WING_RELOCATED'), true);
  assert.equal(NATIVE_COMBAT_EVENT_TYPES.includes('FLY_WING_REJECTED'), false);
  assert.equal(nativeLifeEventLine({ eventType: 'FLY_WING_RELOCATED' }),
    'Fly Wing relocated');
  assert.equal(nativeLifeEventLine({ eventType: 'FLY_WING_REJECTED' }), null);
});

test('browser wiring retains authoritative and nonconsumable gates', async () => {
  const source = await readFile('ops/ro-stack/dashboard/app.js', 'utf8');
  assert.match(source, /worldMapTravelPresentation\.preflightAccepted/);
  assert.match(source, /worldMapTravelPresentation\.authoritativeArrival\(arrival\.player\.currentMap/);
  assert.match(source, /Number\(after\.amount\) === Number\(before\?\.amount\)/);
  assert.ok(/if \(confirmed\) \{[\s\S]*?action === 'use' && Number\(before\?\.itemId\) === 601/.test(source),
    'Fly sound follows confirmed item use');
  assert.match(source, /Number\(before\?\.itemId\) === 601/);
  assert.match(source, /!reset \|\| !\/\^Fly Wing relocated\$\//);
  assert.match(source, /worldMapTravelPresentation\?\.dispose\(\)/);
  assert.match(source, /session\.source\.onended = \(\) => settle\('ended'\)/);
  assert.match(source, /session\.audio\.onended = \(\) => settle\('ended'\)/);
  assert.match(source, /session\.source\.loop = loop/);
  assert.match(source, /session\.audio\.loop = loop/);
  assert.match(source, /session\.updateVolume\(\)/);
  assert.match(source, /worldMapTravelPresentation\?\.isTransitionActive\(\)/);
  assert.match(source, /if \(result\.reason === 'ALREADY_ON_TARGET_MAP'\) \{[\s\S]*?preflightRejected\(\)/);
  assert.match(source, /if \(error\?\.code === 'NON_JSON_RESPONSE'\) \{[\s\S]*?preflightRejected\(\)/);
  assert.match(source, /for \(const session of travelCueSessions\.values\(\)\) session\.updateVolume\?\.\(\)/);
  assert.match(source, /session\.gain\.gain\.value = audible\(\) \? volume\(\) : 0/);
  assert.match(source, /session\.audio\.muted = !audible\(\)/);
  assert.match(source, /if \(!worldMapTravelPresentation\?\.isTransitionActive\(\) &&[\s\S]*?audioPrefs\.musicEnabled/);
  assert.match(source, /if \(worldMapTravelPresentation\?\.isTransitionActive\(\)\) return;\s*const bgm/);
  assert.doesNotMatch(source, /playCombatSound\('warp'/);
});

test('destination list omits unknown town levels and preserves real and wild levels',async()=>{
 const core=globalThis.RainbowWorldMap;
 const source=await readFile('ops/ro-stack/dashboard/app.js','utf8');
 const html=await readFile('ops/ro-stack/dashboard/index.html','utf8');
 assert.doesNotMatch(html,/id="worldMapSaveCurrentTown"/);
 assert.doesNotMatch(source,/worldMapSaveCurrentTown|saveCurrentWorldMapTown|worldMapSavePending|api\('\/api\/saved-town'/);
 assert.match(html,/id="worldMapConfirmSubmit"/);
 assert.match(source,/startWorldMapCooldown\(notice, town,/);
 assert.match(source,/api\('\/api\/world-map-teleport'/);
 const start=source.indexOf('function renderWorldMapDestinationList() {');
 const end=source.indexOf('\nasync function ensureWorldMapTravelPresentation()',start);
 assert.ok(start>=0&&end>start);
 const element=()=>({dataset:{},children:[],value:'',textContent:'',
  classList:{toggle(){},add(){}},setAttribute(){},
  append(...children){this.children.push(...children);},replaceChildren(...children){this.children=children;}});
 const nodes=new Map();
 const towns=[{map:'prontera',name:'同名城鎮'},{map:'izlude',name:'同名城鎮'},
  {map:'geffen',name:'吉芬'}];
 const wild=[{map:'prt_fild01',name:'野外'},{map:'gef_fild00',name:'未知野外'}];
 const maps={prontera:{category:'TOWN'},izlude:{category:'TOWN'},
  geffen:{category:'TOWN',fullLevelRange:{min:10,max:20}},
  prt_fild01:{fullLevelRange:{min:3,max:14}},gef_fild00:{}};
 const selected=[];
 const context={RainbowWorldMap:core,document:{createElement:element},
  $:id=>{if(!nodes.has(id))nodes.set(id,element());return nodes.get(id);},
  selectedWorldMapCategory:'towns',
  farmMapAvailabilityData:{towns,destinationList:{towns,wild},worldMap:{maps},
   player:{currentMap:'prontera',savedTown:{map:'prontera',name:'普隆德拉'}}},
  selectTownWorldMap:id=>selected.push(['town',id]),selectWorldMap:id=>selected.push(['wild',id])};
 const render=runInNewContext(`(${source.slice(start,end)})`,context);
 render();
 assert.equal(nodes.get('#worldMapSavedTown').textContent,'儲存據點：普隆德拉');
 assert.equal(nodes.has('#worldMapSaveCurrentTown'),false);
 const list=nodes.get('#worldMapRegionIndex');
 const town=list.children.find(b=>b.dataset.mapId==='prontera');
 assert.equal(town.children[0].textContent,'同名城鎮 prontera');
 assert.equal(list.children.find(b=>b.dataset.mapId==='geffen').children[0].textContent,'吉芬（10～20）');
 assert.equal(list.children.some(b=>b.children[0].textContent.includes('等級資料未提供')),false);
 town.onclick();assert.deepEqual(selected,[['town','prontera']]);
 context.selectedWorldMapCategory='wild';render();
 assert.equal(list.children.find(b=>b.dataset.mapId==='prt_fild01').children[0].textContent,'野外（3～14）');
 assert.equal(list.children.find(b=>b.dataset.mapId==='gef_fild00').children[0].textContent,'未知野外（等級資料未提供）');
});
