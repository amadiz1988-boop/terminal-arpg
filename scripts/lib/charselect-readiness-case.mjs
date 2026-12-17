// Real entry/mount/loader and gameplay resolver/rig; only DOM, network and decoded images are fixtures.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {parse} from 'acorn';
import {mountAppearancePaperdoll} from '../../ops/ro-stack/dashboard/appearance-paperdoll.mjs';
import {PROFILE, LIMITS, validateAppearanceRoot} from '../../ops/ro-stack/dashboard/appearance-pack.mjs';
import { playerPageSource } from './player-page-source.mjs';

export const appUrl = new URL('../../ops/ro-stack/dashboard/app.js', import.meta.url).href;
const source = playerPageSource();
const functions = appSource => {
  const tree = parse(appSource, {ecmaVersion:'latest', sourceType:'script'});
  return name => {const n = tree.body.find(n => n.type === 'FunctionDeclaration' && n.id.name === name); assert(n, name); return appSource.slice(n.start, n.end);};
};
const look = {job:12,hair:1,weapon:0,shield:0,headBottom:0,headTop:0,headMid:0,hairColor:0,clothesColor:0,robe:0,sex:1,body:0};
const bodyShard = 'shard/js-assassin-male.0000000000000000.json';
const root = {schema:'ro-appearance-root-v2',assetSet:'0'.repeat(64),client:'1'.repeat(64),generator:'ro-appearance-gen-v1',profile:PROFILE,jobs:['assassin'],jobMap:{12:'assassin'},hairMap:{M:{},F:{}},shards:{jobsex:{'assassin-male':bodyShard},hair:[],head:[],weapon:null,shield:null},limits:LIMITS};
validateAppearanceRoot(root);

export async function runMountFailureCase(scenario, appSource = source) {
  const fn = functions(appSource), requests = [], draws = [], warnings = [], nodes = new Map(), observers = [];
  const node = (tagName = 'DIV') => ({tagName, dataset:{direction:'0'}, style:{}, textContent:'', hidden:false, children:[], attributes:{'aria-label':'角色紙娃娃'},
    classList:{add(){},remove(){},toggle(){}}, setAttribute(k,v){this.attributes[k]=v;}, getClientRects(){return [{}];}, closest(){return null;}, parentElement:null,
    querySelector(sel){return this.children.find(c => sel === '#'+c.id || sel === '[data-appearance-notice]' && c.dataset.appearanceNotice !== undefined) ?? null;}, querySelectorAll(){return [];},
    append(c){this.children.push(c);c.parentElement=this;}, replaceChildren(){this.children=[];}});
  const $ = sel => {if(!nodes.has(sel)) nodes.set(sel,node()); return nodes.get(sel);};
  const stage = $('#selectPaperdoll');
  const ctx = {clearRect(){draws.length=0;},save(){},restore(){},translate(){},scale(){},rotate(){},drawImage(image){draws.push(image);}};
  let hidden = scenario === 'hidden-root-404';
  const document = {baseURI:'https://offline.invalid/',hidden:false,
    querySelectorAll(){return scenario==='no-root-link'?[]:[{href:'https://offline.invalid/ro/client/appearance/root.0000000000000000.json'}];},querySelector:$,
    createElement(tag){return {...node(tag.toUpperCase()),width:200,height:240,clientWidth:200,clientHeight:240,getContext(){return ctx;}};},addEventListener(){},removeEventListener(){}};
  stage.getClientRects = () => hidden ? [] : [{}];
  class Observer {constructor(cb){this.cb=cb;observers.push(this);}observe(){}disconnect(){}}
  const window = {IntersectionObserver:Observer,MutationObserver:Observer,ResizeObserver:Observer,performance,
    RoPaperdollFit:{fitLayout(){return {left:0,top:0,scale:1};}},RoAppearanceEnabled:scenario!=='no-root-link',RoAppearanceReady:Promise.resolve(),
    RoAppearanceLookApi:{lookAsset:(kind,value)=>({found:true,spriteId:value,assetKind:kind})}};
  let prepared;
  const mounted = new Promise(resolve => {prepared=resolve;});
  window.RoAppearanceModule = {mountAppearancePaperdoll:options => {
    const result = mountAppearancePaperdoll({...options,document,window});
    if(!result) return result;
    return {...result,get status(){return result.status;},update:async next => {await result.update(next);prepared();}};
  }};
  const character = {charId:7,name:'fixture',classId:12,sex:'M',look,baseLevel:63,jobLevel:11,baseExp:0,jobExp:0,zeny:0,hp:40,maxHp:40,sp:10,maxSp:10,str:1,agi:1,vit:1,int:1,dex:1,luk:1,map:'izlude'};
  const context = {$,console,window,characterShowcase:{},captureClassicAccountScope:()=>({isCurrent:()=>true}),beginClassicAuthIntent:()=>({isCurrent:()=>true}),
    gameEntryBootstrap:null,authenticated:false,disconnectedReturn:false,sessionResume:false,accountCredentials:{},characterAutonomyEligible:false,characterReleaseUsed:false,releaseReauthVerified:false,jobNames:{},LOGIN_REQUEST_TIMEOUT_MS:1000,
    api:async path => {assert.equal(path,'/api/session?view=entry');return {account:{characterId:7,characterName:'fixture'},character,equipment:[]};},
    readLoginHealth:async()=>({ok:true}),oauthReturnNotice:()=>null,show:(n,on=true)=>{n.hidden=!on;},sessionStorage:{getItem:()=>null}};
  for(const name of ['paintLoginServerStatus','applyObservationPolicy','applyWebExperienceTelemetry','syncSupportDebugBanner','syncDiscordUi','syncGoogleUi','setAuthLoading','setMusicContext','syncAudioControls','renderCharacterSelectionSummary','setCharacterSelectState','scheduleGameplayModuleWarmup','loadAccountAudio','hydrateCharacterSelectionEquipment','primeOdinMapEarly','primeHubLooksEarly']) context[name]=()=>{};
  context.odinSightWanted=false; // app.js enter: the login-time map / look preloads (#772, #832) read the eye intent; not this case's subject
  const oldFetch=globalThis.fetch,oldWarn=console.warn;
  globalThis.fetch=async url => {
    const href = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
    requests.push(href);
    const bodyRequest=href.endsWith(bodyShard),objectRequest=href.includes('/obj/');
    const level=objectRequest?'object':bodyRequest?'shard':'root';
    if(scenario.includes(level+'-reject')) throw new Error('offline rejection');
    let value = level==='root'?root:{schema:'ro-appearance-shard-v1',kind:'jobsex',key:'assassin-male',body:scenario==='body-entry-missing'?{}:{0:{stand:{obj:'obj/0000000000000000.rap',enc:8,dec:0}}},robe:{}};
    const invalid=scenario.includes(level+'-invalid-json');
    const status=scenario.includes(level+'-404')?404:200;
    value=invalid?'not json':JSON.stringify(value);
    return new Response(value,{status,headers:{'content-encoding':'br','content-length':String(Buffer.byteLength(value))}});
  };
  console.warn=(...args)=>warnings.push(args.join(' '));
  vm.createContext(context);
  try {
    vm.runInContext(['enter','prepareCharacterSelectionCore'].map(fn).join('\n'),context);
    await context.enter();
    if(scenario!=='no-root-link') await mounted;
    // Await the real visibility transition, not a wall-clock delay or repeated state update.
    if(hidden) {
      assert.equal(requests.length,0,'hidden selection must not fetch');
      assert.notEqual(window.RoSelectionPaperdoll.status,'ready');
      hidden=false;
      await observers[1].cb([]);
    }
    const result=await context.prepareCharacterSelectionCore(character);
    assert.equal(result,false,'mounting is not proof that body assets are ready');
    const notice=stage.querySelector('[data-appearance-notice]');
    assert.match(notice && !notice.hidden ? notice.textContent : stage.textContent,/紙娃娃素材尚未就緒/,'failed real loader must display an unavailable notice');
    assert.match(stage.attributes['aria-label'],/素材尚未就緒/);
    assert.equal(window.RoSelectionPaperdoll?.draw(0).commands.length??0,0);
    assert.equal(draws.length,0,'no substitute humanoid');
    assert.equal($('#characterSelectForm').hidden,false);
    assert.equal($('#game').hidden,true);
    return {scenario,result,requests,warnings};
  } finally {window.RoSelectionPaperdoll?.destroy();globalThis.fetch=oldFetch;console.warn=oldWarn;}
}

export async function runDeferredResolverCase(appSource = source) {
  const fn=functions(appSource), reads=[],images=[];
  const manifest={frameWidth:96,frameHeight:160,originX:48,originY:108,body:{'swordsman-female':{stand:{src:'https://offline.invalid/body.png'}}},hair:{'female-1':{stand:{src:'https://offline.invalid/hair.png'}}}};
  let resolveScript,scriptStarted;
  const deferredScript=new Promise(resolve=>{resolveScript=resolve;});
  const started=new Promise(resolve=>{scriptStarted=resolve;});
  const context={console,performance,CommandTracking:{boundedAsset:task=>task(new AbortController().signal)},fetch:async()=>new Response(JSON.stringify({version:'fixture',indexes:{}})),window:{RoAppearanceEnabled:false},document:{createElement(){return {getContext(){return {drawImage(){},getImageData(){const data=new Uint8ClampedArray(96*160*8*4);data[3]=255;return {data};}};}};}},
    characterShowcase:{character:{classId:1,sex:'F',hair:1,look:{...look,job:1,sex:0}},equipment:[],preloadGeneration:0},
    readClassicAsset:async path=>{reads.push(path);return manifest;},preloadImage:async src=>{images.push(src);return {src,naturalWidth:96,naturalHeight:1280};},showcasePreloads:new Map(),showcaseActionLabels:{stand:'stand'},$:()=>null,
    gameplayModulesPromise:null,petsEnabled:false,prefetchMapInfo:()=>{},
    loadDeferredScript:async path=>{if(!path.startsWith('/ro-asset-resolver.js'))return;scriptStarted();await deferredScript;vm.runInContext(readFileSync(new URL('../../ops/ro-stack/dashboard/ro-asset-resolver.js',import.meta.url),'utf8'),context);},
  };
  vm.createContext(context);
  vm.runInContext(readFileSync(new URL('../../ops/ro-stack/dashboard/paperdoll-fit.js',import.meta.url),'utf8'),context);
  vm.runInContext(['loadGameplayModules','loadCharacterSelectionAssets','loadRoAssetResolver','loadCharacterShowcase','preloadCharacterShowcase','preloadShowcaseSource','showcaseLayersFor','currentShowcaseLayers','showcaseAsset','layerAnchorOffset','renderCharacterShowcase'].map(fn).join('\n')+'\nconst applyShowcaseFit=()=>window.RoPaperdollFit.applyFit(null,characterShowcase.fitBounds,characterShowcase.manifest);',context,{filename:fileURLToPath(appUrl),importModuleDynamically:vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER});
  const loading=context.loadGameplayModules();
  await started;
  await context.preloadCharacterShowcase();
  assert.equal(reads.length,1);
  assert.equal(context.characterShowcase.assetsReady,false);
  assert.equal(images.length,0);
  resolveScript();
  await loading;
  assert.equal(context.characterShowcase.assetsReady,true,'resolver completion must recover the real rig without another state/preload');
  assert.deepEqual(images,['https://offline.invalid/body.png','https://offline.invalid/hair.png']);
  return {assetsReady:context.characterShowcase.assetsReady,images};
}
