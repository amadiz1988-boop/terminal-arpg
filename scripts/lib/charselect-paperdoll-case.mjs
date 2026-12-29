// Offline public entry -> DOM -> real A0 controller/canvas boundary; no gameplay writes.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {parse} from 'acorn';
import {createAppearancePaperdoll} from '../../ops/ro-stack/dashboard/appearance-paperdoll.mjs';
import {PROFILE, LIMITS, validateAppearanceRoot} from '../../ops/ro-stack/dashboard/appearance-pack.mjs';
import {ITEM_ACTIONS} from '../../ops/ro-stack/command-table.mjs';
import { playerPageSource } from './player-page-source.mjs';

export const appUrl = new URL('../../ops/ro-stack/dashboard/app.js', import.meta.url).href;
export const appearanceUrl = new URL('../../ops/ro-stack/dashboard/appearance-paperdoll.mjs', import.meta.url).href;
const source = playerPageSource();
const profile = PROFILE;
const look = (job, sex, headTop) => ({job,hair:1,weapon:0,shield:0,headBottom:0,headTop,headMid:0,hairColor:0,clothesColor:0,robe:0,sex,body:0});
const ready = (anchor, image) => ({status:'ready',profile,objects:[{meta:{v:2,group:'stand',dir:0,groups:{stand:{d:[{iv:4,f:[{a:anchor,l:[[0,0,0,0,0,1,1,0]]}]}]}}},sprite:{indexedCount:1,frames:[{width:4,height:6}]},images:[image]}]});

export async function runSelectionCase(appSource = source, {job=12,sex=1,headTop=872,staleEquipment=false,appearanceEnabled=true} = {}) {
  const program = parse(appSource,{ecmaVersion:'latest',sourceType:'script'});
  const fn = name => {const n=program.body.find(n=>n.type==='FunctionDeclaration'&&n.id.name===name);assert(n,name);return appSource.slice(n.start,n.end);};
  const nodes = new Map(), calls=[], needs=[], painted=[], pending=[];
  let legacyPaints=0;
  const $ = selector => {
    if(!nodes.has(selector)) nodes.set(selector,{dataset:{direction:'0'},style:{},hidden:false,textContent:'',setAttribute(name,value){this[name]=value;},replaceChildren(){},classList:{add(){},remove(){},toggle(){}},querySelector:()=>$('layer'),querySelectorAll:()=>[],getClientRects:()=>[{}]});
    return nodes.get(selector);
  };
  const ctx = {clearRect(){painted.length=0;},save(){},restore(){},translate(x,y){painted.push({x,y});},scale(){},rotate(){},drawImage(image){painted.push({image});},globalAlpha:1};
  const canvas={width:200,height:240,clientWidth:200,clientHeight:240,dataset:{},getContext:()=>ctx};
  const jobs=['novice','swordsman','assassin'];
  const root={schema:'ro-appearance-root-v2',assetSet:'0'.repeat(64),client:'1'.repeat(64),generator:'ro-appearance-gen-v1',profile,jobs,limits:LIMITS,
    jobMap:{0:'novice',1:'swordsman',12:'assassin'},hairMap:{M:{1:1},F:{1:1}},
    shards:{jobsex:Object.fromEntries(jobs.flatMap(job=>['male','female'].map(sex=>[`${job}-${sex}`,`shard/js-${job}-${sex}.0000000000000000.json`]))),
      hair:[['shard/hair-1-42.0000000000000000.json',1,42]],head:[['shard/head-1-2000.0000000000000000.json',1,2000]],weapon:null,shield:null}};
  validateAppearanceRoot(root);
  const loader={snapshot:()=>({root}),request:async(_consumer,items)=>needs.push(...items),release(){},subscribe:()=>()=>{},peek:need=>ready(need.kind==='body'?[10,20]:[2,3],`${need.kind}:${need.id}:${need.sex}`)};
  const controller=createAppearancePaperdoll({loader,lookApi:{lookAsset:(kind,value)=>({found:true,spriteId:value,assetKind:kind})},canvas,fit:{fitLayout:()=>({left:0,top:0,scale:1})},ownRaf:false});
  const stage={active:true,update:next=>{const p=controller.update(next);pending.push(p);return p;},draw:controller.draw};
  const character={charId:7,name:'fixture',classId:0,sex:sex?'M':'F',hair:1,hairColor:0,look:look(job,sex,headTop),baseLevel:63,jobLevel:11,baseExp:0,jobExp:0,zeny:0,hp:40,maxHp:40,sp:10,maxSp:10,str:1,agi:1,vit:1,int:1,dex:1,luk:1,map:'izlude'};
  const session={account:{characterId:7,characterName:'fixture',classId:0,sex:'M'},character,equipment:[]};
  let equipmentComplete;
  const equipmentGate=new Promise(resolve=>{equipmentComplete=resolve;});
  let current=true;
  const context={$,console,window:{RoAppearanceEnabled:appearanceEnabled,RoAppearanceReady:Promise.resolve(),RoAppearanceModule:{mountAppearancePaperdoll:()=>stage}},globalThis:null,
    characterShowcase:{},gameEntryBootstrap:null,authenticated:false,disconnectedReturn:false,sessionResume:false,accountCredentials:{},characterAutonomyEligible:false,characterReleaseUsed:false,
    releaseReauthVerified:false,jobNames:{},LOGIN_REQUEST_TIMEOUT_MS:1000,
    beginClassicAuthIntent:()=>({isCurrent:()=>current}),captureClassicAccountScope:()=>({isCurrent:()=>current}),
    api:async path=>{calls.push(path);if(path==='/api/session?view=entry')return structuredClone(session);assert.equal(path,'/api/session?view=equipment');await equipmentGate;return {account:{characterId:7,classId:0,look:look(0,1,0)},equipment:[{itemId:999}]};},
    readLoginHealth:async()=>({ok:true}),oauthReturnNotice:()=>null,show:(node,on=true)=>{node.hidden=!on;},sessionStorage:{getItem:()=>null},
    // Old compositor can execute on the baseline, but cannot satisfy canvas assertions.
    loadCharacterSelectionAssets:async()=>{},loadCharacterShowcase:async()=>{},preloadShowcaseSource:async()=>{},bodyAsset:()=>'/novice.png',paintRankingCharacter(){legacyPaints++;},
  };
  context.globalThis=context;Object.assign(context,context.window);
  for(const name of ['paintLoginServerStatus','applyObservationPolicy','applyWebExperienceTelemetry','syncSupportDebugBanner','syncDiscordUi','syncGoogleUi','setAuthLoading','setMusicContext','syncAudioControls','renderCharacterSelectionSummary','setCharacterSelectState','scheduleGameplayModuleWarmup','loadAccountAudio','primeOdinMapEarly','primeHubLooksEarly']) context[name]=()=>{};
  context.odinSightWanted=false; // app.js enter: the login-time map / look preloads (#772, #832) read the eye intent; not this case's subject
  vm.createContext(context);
  vm.runInContext(['enter','prepareCharacterSelectionCore','hydrateCharacterSelectionEquipment'].map(fn).join('\n')+'\nglobalThis.enterPublic=enter;',context);
  await context.enterPublic();
  for(let i=0;i<30;i++) await Promise.resolve();
  await Promise.all(pending);
  if(!appearanceEnabled) {
    equipmentComplete();for(let i=0;i<30;i++)await Promise.resolve();
    assert.equal(legacyPaints,0,'unavailable A0 must not use a legacy novice substitute');
    assert.match($('#selectPaperdoll').textContent,/尚未就緒/);
    assert.equal($('#game').hidden,true);controller.destroy();return;
  }
  await controller.setVisible(true);
  const before=controller.draw(0);
  assert(needs.some(n=>n.kind==='body'&&n.id===(job===12?'assassin':job===1?'swordsman':'novice')&&n.sex===(sex?'male':'female')),'public entry must request authoritative job/sex body, not novice/cache');
  assert.equal($('#characterSelectForm').hidden,false);
  assert.equal($('#game').hidden,true);
  if(staleEquipment) current=false;
  equipmentComplete();
  for(let i=0;i<30;i++) await Promise.resolve();
  await Promise.all(pending);
  const after=controller.draw(0);
  assert.deepEqual(after.commands,before.commands,'equipment response must not replace entry look with cached account');
  assert(painted.some(p=>p.image===`body:${job===12?'assassin':job===1?'swordsman':'novice'}:${sex?'male':'female'}`),'real canvas must draw the selected body');
  for(const role of ['hair',...(headTop?['headTop']:[])]) {
    const command=after.commands.find(c=>c.role===role);assert(command,role);
    assert(Math.abs(command.x+2-10)<=1 && Math.abs(command.y+3-20)<=1,`${role} ACT anchor must coincide with body within 1px`);
  }
  assert.deepEqual(calls,['/api/session?view=entry','/api/session?view=equipment']);
  controller.destroy();
  return {job,sex,headTop,needs,frames:after.frames};
}

// Gameplay still owns its legacy manifest when selection no longer initializes it.
export async function runColdGameplayShowcaseCase() {
  const program=parse(source,{ecmaVersion:'latest',sourceType:'script'});
  const fn=name=>{const n=program.body.find(n=>n.type==='FunctionDeclaration'&&n.id.name===name);assert(n,name);return source.slice(n.start,n.end);};
  const manifest={version:1},reads=[],rigs=[];
  const characterShowcase={character:{classId:0,sex:'M',hair:1},equipment:[],preloadGeneration:0};
  const context={characterShowcase,window:{RoAppearanceEnabled:false,RoPaperdollFit:{loadRig:async options=>{rigs.push(options);return {ready:false};}}},
    readClassicAsset:async path=>{reads.push(path);return manifest;},$:()=>({classList:{add(){}}}),currentShowcaseLayers:()=>({}),showcaseActionLabels:{},showcaseAsset:()=>null,layerAnchorOffset:()=>null,preloadShowcaseSource:()=>null};
  vm.createContext(context);
  vm.runInContext(['loadCharacterShowcase','preloadCharacterShowcase'].map(fn).join('\n'),context);
  await vm.runInContext('preloadCharacterShowcase()',context);
  assert.deepEqual(reads,['/ro/client/showcase/manifest.json'],'cold gameplay must initialize its own legacy manifest');
  assert.equal(rigs.length,1,'cold gameplay must reach the real rig composition boundary');
  assert.equal(characterShowcase.manifest,manifest);
  await vm.runInContext('preloadCharacterShowcase()',context);
  assert.equal(reads.length,1,'the existing shared manifest cache must be reused');
  assert.equal(rigs.length,2);
}

// Saved SQL row -> shipped /api/session branch, with only DB/auth edges substituted.
export async function runSessionProjection({effectiveLook}={}) {
  const server=readFileSync(new URL('../../ops/ro-stack/dashboard.mjs',import.meta.url),'utf8');
  const tree=parse(server,{ecmaVersion:'latest',sourceType:'module'});
  let route;
  const visit=node=>{if(!node||typeof node!=='object')return;if(node.type==='IfStatement'&&server.slice(node.test.start,node.test.end)==="url.pathname === '/api/session'")route=node;for(const value of Object.values(node))if(Array.isArray(value))value.forEach(visit);else if(value&&typeof value==='object')visit(value);};visit(tree);
  assert(route);
  const query=tree.body.find(n=>n.type==='FunctionDeclaration'&&n.id.name==='queryCharacter');assert(query);
  const lookHelper=tree.body.find(n=>n.type==='FunctionDeclaration'&&n.id.name==='charLookFromColumns');assert(lookHelper);
  const row=[7,'fixture',12,'F',16,8,63,11,0,0,0,1,1,1,1,1,1,40,40,10,10,0,0,'izlude',1,1,0,'thief',16,0,872,40,0,0,0,12];
  const context={ITEM_ACTIONS,request:{},url:new URL('http://fixture/api/session?view=entry'),account:{accountId:3,characterId:7,classId:0},response:{},supportRequestContext:null,
    sql:async()=>row.join('\t'),sceneOf:map=>map,readCharacterMeta:async()=>({}),pushReadModel:{snapshot:()=>effectiveLook?{look:effectiveLook}:null},
    isAdminSurfaceHost:()=>false,discordAccountAuth:{view:async()=>({})},googleAccountAuth:{view:async()=>({})},accountCharacterReleaseUsed:async()=>false,accountHasPassword:async()=>false,characterAutonomyEligibility:()=>({}),publicObservationPolicy:()=>({}),webExperienceTelemetry:{publicConfig:()=>({})},json:(_res,status,body)=>({status,body})};
  vm.createContext(context);
  const result=await vm.runInContext(server.slice(lookHelper.start,lookHelper.end)+'\n'+server.slice(query.start,query.end)+'\n(async()=>{'+server.slice(route.start,route.end)+'})()',context);
  assert.equal(result.status,200);
  assert.equal(result.body.character.classId,12);
  assert(result.body.character.look,'public entry API must include a complete appearance look');
  assert.deepEqual(JSON.parse(JSON.stringify(result.body.character.look)),effectiveLook??{job:12,hair:16,weapon:16,shield:0,headBottom:0,headTop:872,headMid:40,hairColor:8,clothesColor:0,robe:0,sex:0,body:0});
  return result;
}
