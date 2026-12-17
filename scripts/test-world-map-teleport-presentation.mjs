import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import '../ops/ro-stack/dashboard/world-map-grid.js';
import { createWorldMapTeleportPresentation } from '../ops/ro-stack/dashboard/world-map-teleport-presentation.mjs';
import { NATIVE_COMBAT_EVENT_TYPES, nativeLifeEventLine } from '../ops/ro-stack/web-observation.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';
const turn = () => new Promise(resolve => setImmediate(resolve));
function fixture(rejectMedia = false) {
  const calls = []; let end;
  const presentation = createWorldMapTeleportPresentation({
    onStage: s => calls.push(['stage',s]), onComplete: d => calls.push(['complete',d]),
    onFailure: e => calls.push(['failure',e.message]),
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
test('native Fly ledger projects success only, not rejection', () => {
  assert.equal(NATIVE_COMBAT_EVENT_TYPES.includes('FLY_WING_RELOCATED'), true);
  assert.equal(NATIVE_COMBAT_EVENT_TYPES.includes('FLY_WING_REJECTED'), false);
  assert.equal(nativeLifeEventLine({ eventType: 'FLY_WING_RELOCATED' }),
    '蒼蠅翅膀傳送完成');
  assert.equal(nativeLifeEventLine({ eventType: 'FLY_WING_REJECTED' }), null);
});

test('browser wiring retains authoritative and nonconsumable gates', async () => {
  const source = await playerPageSource();
  assert.match(source, /worldMapTravelPresentation\.preflightAccepted/);
  assert.match(source, /worldMapTravelPresentation\.authoritativeArrival\(arrival\.player\.currentMap/);
  assert.doesNotMatch(source, /authoritativePositionChanged/, 'R3：道具指令只看本 commandId 的 Native 結果，不從背包或位置推定');
  assert.ok(/if \(confirmed\) \{[\s\S]*?action === 'use' && Number\(before\?\.itemId\) === 601/.test(source),
    'Fly sound follows confirmed item use');
  assert.match(source, /Number\(before\?\.itemId\) === 601/);
  assert.match(source, /!reset \|\| !\/\^\(\?:蒼蠅翅膀傳送完成\|Fly Wing relocated\)\$\//);
  assert.match(source, /worldMapTravelPresentation\?\.dispose\(\)/);
  assert.match(source, /session\.source\.onended = \(\) => settle\('ended'\)/);
  assert.match(source, /session\.audio\.onended = \(\) => settle\('ended'\)/);
  assert.match(source, /session\.source\.loop = loop/);
  assert.match(source, /session\.audio\.loop = loop/);
  assert.match(source, /session\.updateVolume\(\)/);
  assert.match(source, /worldMapTravelPresentation\?\.isTransitionActive\(\)/);
  assert.match(source, /if \(result\.reason === 'ALREADY_ON_TARGET_MAP'\) \{[\s\S]*?preflightRejected\(\)/);
  const townTravel = source.slice(source.indexOf('function selectTownWorldMap('), source.indexOf('\nfunction supplyTravelRefused('));
  const recovery = townTravel.match(/\.catch\(error => \{([\s\S]*?)\n      \}\);/);
  assert.ok(recovery, 'town travel retains its HTTP acceptance recovery handler');
  assert.match(recovery[1], /rejectAppCommand\(error, commandId, charId\)/);
  assert.match(recovery[1], /return arrivalPromise\.then\(arrival => \(\{arrival\}\)\)/);
  assert.doesNotMatch(recovery[1], /preflightRejected\(/, 'unknown acceptance waits for authority, never preflight rejection');
  assert.match(townTravel, /const arrivalPromise = waitForWorldMapAuthority\([\s\S]*?\{commandId, charId\}, travelSignal\)/);
  assert.match(townTravel, /body: JSON\.stringify\(\{mapId, requestId: commandId, commandId\}\)/);
  assert.match(source, /if \(commandRequest\) \{\s*const \{requestCommandResponseJson\}[\s\S]*?await requestCommandResponseJson\(fetch, url,/);
  assert.match(source, /for \(const session of travelCueSessions\.values\(\)\) session\.updateVolume\?\.\(\)/);
  assert.match(source, /session\.gain\.gain\.value = audible\(\) \? volume\(\) : 0/);
  assert.match(source, /session\.audio\.muted = !audible\(\)/);
  assert.match(source, /if \(!worldMapTravelPresentation\?\.isTransitionActive\(\) &&[\s\S]*?audioPrefs\.musicEnabled/);
  assert.match(source, /function setMusicContext\(context\) \{\s*if \(worldMapTravelPresentation\?\.isTransitionActive\(\)\) return;[^]*?const bgm = \$\('#bgm'\)/,
    'R4: a transition returns before the BGM element is touched or switched');
  assert.doesNotMatch(source, /playCombatSound\('warp'/);
});

test('destination list omits unknown town levels and preserves real and wild levels',async()=>{
 const core=globalThis.RainbowWorldMap;
 const source=await playerPageSource();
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
