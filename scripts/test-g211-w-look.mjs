// LOOK-CONTRACT §1.2, §4.3, §6.2: expectations are packet-order facts, not another converter.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import ts from 'typescript';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createPushReadModel} from '../ops/ro-stack/dashboard-push-read-model.mjs';
import {projectLiveSnapshot, projectGameEntryLeanSnapshot} from '../ops/ro-stack/web-observation.mjs';
import {createLookAssets} from '../ops/ro-stack/ro-asset-resolver.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const plain = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const tuple = [4008,23,1201,1,0,5016,0,8,2,10,1,0];
const named = {job:4008,hair:23,weapon:1201,shield:1,headBottom:0,headTop:5016,headMid:0,hairColor:8,clothesColor:2,robe:10,sex:1,body:0};
function client() {
  const ctx = vm.createContext({console, setTimeout, clearTimeout, structuredClone});
  loadDashboardCore({files: ['state-delta', 'state-delta-view'], autoRequires: false, context: ctx});
  const app = playerPageSource();
  vm.runInContext('const mapNames = {};\n' + app.slice(app.indexOf('const characterBaseStatKeys'), app.indexOf('function characterCommandMeta(')) + '\nglobalThis.merge = mergeDashboardState;', ctx);
  return ctx;
}
test('W-LOOK-01 full projects all twelve named fields and keeps gameplay job separate', () => {
  const ctx = client(), out = ctx.StateDelta.project({look:tuple,job:7},7,null,true);
  assert.deepEqual(plain(out.character.look), named);
  assert.equal(out.character.classId, 7);
});
for (const [id, fields, full, expected] of [
  ['02', {look:[0,1,0,0,0,0,0,0,0,0,0,1]}, false, {job:0,hair:1,weapon:0,shield:0,headBottom:0,headTop:0,headMid:0,hairColor:0,clothesColor:0,robe:0,sex:0,body:1}],
  ['03', {hp:[10,20]}, false, named],
  ['13', {look:[...tuple.slice(0,5),42,...tuple.slice(6)],map:'izlude'}, true, {...named,headTop:42}],
]) test(`W-LOOK-${id} projects through the shipped state merge`, () => {
  const ctx = client(), previous = {character:{charId:7,name:'same',look:named},derived:{}};
  const out = ctx.merge(previous, ctx.StateDelta.project(fields,7,previous,full), 'delta');
  assert.deepEqual(plain(out.character.look),expected);
  assert.equal(out.character.name,'same');
  assert.equal(previous.character.look,named);
});
for (const bad of [tuple.slice(0,11), [...tuple,0], tuple.map((v,i) => i===8 ? null : v), tuple.map((v,i) => i===2 ? '1201' : v), tuple.map((v,i) => i===1 ? 1.5 : v), null, {}, Array(12)])
  test('W-LOOK-04 invalid tuple preserves the entire old look: ' + JSON.stringify(bad), () => {
    const ctx = client(), previous = {character:{charId:7,look:named},derived:{}};
    for (const full of [false,true]) {
      const out = ctx.merge(previous,ctx.StateDelta.project({look:bad},7,previous,full),'delta');
      assert.deepEqual(plain(out.character.look),named);
    }
  });
test('server read model uses the same projection, retains invalid updates, and survives API allowlists', () => {
  let live = {epoch:'e1',seq:1,f:{look:tuple,job:7}};
  const model = createPushReadModel({mirror:() => live}), account = {characterId:7};
  model.accept({type:'full',cid:7,...live});
  assert.deepEqual(model.snapshot(account).look,named);
  assert.deepEqual(model.snapshot(account).look,plain(client().StateDelta.project(live.f,7,null,true).character.look));
  for (const project of [value => projectLiveSnapshot(value,'COMBAT_PAGE'),projectGameEntryLeanSnapshot])
    assert.deepEqual(project(model.snapshot(account)).look,named);
  live = {...live,seq:2,f:{look:[1,null]}};
  model.accept({type:'delta',cid:7,...live});
  assert.deepEqual(model.snapshot(account).look,named);
  live = {...live,seq:3,f:{look:[...tuple.slice(0,7),3,...tuple.slice(8)]}};
  model.accept({type:'full',cid:7,...live});
  assert.equal(model.snapshot(account).look.hairColor,3);
  assert.equal(model.snapshot(account).look.robe,10);
});

const catalog = {equipment:[
  {itemId:1201,type:'Weapon',weaponType:'Dagger',viewId:1,equipSlot:'rightHand'},
  {itemId:1101,type:'Weapon',weaponType:'1hSword',viewId:2,equipSlot:'rightHand'},
  {itemId:1117,type:'Weapon',weaponType:'2hSword',equipSlot:'rightHand',paperDollAsset:{key:'item1117',fallbackKey:'twoHandSword'}},
  {itemId:1118,type:'Weapon',weaponType:'2hSword',equipSlot:'rightHand',paperDollAsset:{key:'unavailable',fallbackKey:'twoHandSword'}},
  {itemId:2101,type:'Armor',viewId:1,equipSlot:'leftHand'},
  {itemId:5001,type:'Armor',viewId:100,equipSlot:'headTop'},
  {itemId:5002,type:'Armor',viewId:200,equipSlot:'costumeHeadTop'},
],items:[]};
const manifest = {
  body:{'novice-male':{key:'novice'},'swordsman-female':{key:'swordsman'}},
  hair:{'male-1':{key:'hair-1'},'female-23':{key:'hair-23'}},
  equipment:{headgearByView:{100:{slot:'headTop',male:{key:'ordinary'}},200:{slot:'headTop',male:{key:'costume'}}},
    weaponByView:{50:{'novice-male':{key:'sprite-50'}}},
    weapon:{dagger:{'novice-male':{key:'dagger'}},sword:{'novice-male':{key:'sword'}},
      item1117:{'novice-male':{key:'item1117'}},twoHandSword:{'novice-male':{key:'twoHandSword'}}},
    shield:{guard:{'novice-male':{key:'guard'}}}},
};
async function browser() {
  const ctx = vm.createContext({console,Date,CommandTracking:{boundedAsset:fn => fn({throwIfAborted(){}})},
    fetch:async () => ({ok:true,json:async () => ({version:'v1',indexes:catalog})})});
  ctx.window = ctx;
  vm.runInContext(read('ops/ro-stack/dashboard/ro-asset-resolver.js'),ctx);
  ctx.roAssetResolver.configureLookAssets?.(createLookAssets);
  await ctx.roAssetResolver.load();
  return ctx.roAssetResolver;
}
const baseLook = {job:0,hair:1,weapon:0,shield:0,headBottom:0,headTop:0,headMid:0,hairColor:0,clothesColor:0,robe:0,sex:1,body:0};
const resolveLook = (api,look,equipment=[]) => api.resolvePaperDoll({character:{classId:0,sex:'M',hair:1,look:{...baseLook,...look}},equipment},manifest);
for (const [id,look,equipment,layer,key] of [
  ['05',{headTop:100},[],'headTop','ordinary'],['05',{headTop:200},[],'headTop','costume'],
  ['06',{weapon:1201,shield:0},[{slot:'leftHand',itemId:2101}],'shield',null],
  ['06',{weapon:1201},[],'weapon','dagger'],
  ['06',{weapon:1117},[],'weapon','item1117'],['06',{weapon:1118},[],'weapon','twoHandSword'],
  ['07',{shield:1},[],'shield','guard'],
  ['08',{shield:2101},[],'shield','guard'],
  ['09',{shield:1},[{slot:'leftHand',equipMask:32,itemId:1201}],'shield','dagger'],
  ['12',{job:1,sex:0,hair:23},[],'body','swordsman'],
  ['14',{weapon:2},[],'weapon','sword'],['14',{weapon:50},[],'weapon','sprite-50'],
  ['14',{weapon:1201},[],'weapon','dagger'],
]) test(`W-LOOK-${id} Native look selects ${layer}=${key} rather than cold defaults`, async () => {
  const result = resolveLook(await browser(),look,equipment);
  assert.equal(result.layers[layer]?.key ?? null,key);
});
test('W-LOOK-15 invisible job suppresses body and other layers', async () => {
  const result = resolveLook(await browser(),{job:32767,weapon:1201});
  assert.equal(result.invisible,true);
  assert.equal(result.layers.body,null);
  assert.ok(Object.values(result.layers).every(value => value===null));
});
test('no look preserves the old cold hair/body and equipment selection exactly', async () => {
  const result = (await browser()).resolvePaperDoll({character:{classId:0,sex:'M',hair:1,hairColor:3},equipment:[]},manifest);
  assert.deepEqual(plain(result.layers),{body:{key:'novice'},hair:{key:'hair-1'},head:null,headTop:null,headMid:null,headLow:null,weapon:null,shield:null,garment:null,costume:null});
});
test('A0 dependent robe/palette values are retained without inventing unavailable layers', async () => {
  const result = resolveLook(await browser(),{robe:10,hairColor:3,clothesColor:2});
  assert.equal(result.layers.garment,null);
  assert.equal(result.layers.hair.key,'hair-1');
});
function declarations(path) {
  // G8L-211：玩家頁宣告分在 PLAYER_PAGE_FILES 各檔，依名稱找函式要讀整頁
  const source = path === 'ops/ro-stack/dashboard/app.js' ? playerPageSource() : read(path), ast = ts.createSourceFile(path,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
  return {source,ast,fn:name => ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name)?.getText(ast)};
}
test('/api/state entry, projected and full character assembly all carry the read-model look', () => {
  const {ast} = declarations('ops/ro-stack/state-route.mjs'), objects = [];
  function visit(node) {
    if (ts.isVariableDeclaration(node) && ['character','baseCharacter'].includes(node.name.getText(ast)) && node.initializer) {
      const value = ts.isConditionalExpression(node.initializer) ? node.initializer.whenTrue : node.initializer;
      if (ts.isObjectLiteralExpression(value) && value.properties.some(p => p.name?.getText(ast)==='hairColor')) objects.push(value);
    }
    ts.forEachChild(node,visit);
  }
  visit(ast);
  assert.equal(objects.length,3);
  for (const object of objects) {
    const fields = object.properties.filter(p => ts.isSpreadAssignment(p) || ['classId','sex','hair','hairColor'].includes(p.name?.getText(ast)));
    // Execute production appearance properties, not a hand-built API projection.
    const code = '({' + fields.map(p => p.getText(ast)).join(',') + '})';
    const account = {classId:7,sex:'M',hair:1,hairColor:0};
    const result = vm.runInNewContext(code,{derived:{jobId:7,look:named},account});
    assert.deepEqual(plain(result.look),named);
    assert.equal(result.classId,7);
    const cold = vm.runInNewContext(code,{derived:{jobId:7},account});
    assert.deepEqual(plain(cold),{classId:7,sex:'M',hair:1,hairColor:0});
  }
});
test('W-LOOK-15 shipped renderer hides the complete stage including fallback, then restores visibility', () => {
  const {fn} = declarations('ops/ro-stack/dashboard/app.js');
  const stage = {style:{},classList:{add(){}}}, characterShowcase = {manifest:{},character:{look:{job:32767}},assetsReady:false};
  const ctx = vm.createContext({performance:{now:() => 0},characterShowcase,$:() => stage});
  vm.runInContext(fn('renderCharacterShowcase') + '\nrenderCharacterShowcase();',ctx);
  assert.equal(stage.style.visibility,'hidden');
  characterShowcase.character = {look:{job:0}};
  vm.runInContext('renderCharacterShowcase();',ctx);
  assert.equal(stage.style.visibility,'');
});
for (const [name,look,hasBody,hasHair,fallback] of [
  ['Native hair zero', {job:0,hair:0}, true, false, false],
  ['Native missing nonzero hair', {job:0,hair:23}, true, false, true],
  ['cold missing hair', undefined, true, false, true],
  ['Native hair zero missing body', {job:0,hair:0}, false, false, true],
  ['Native loaded hair', {job:0,hair:23}, true, true, false],
  ['cold loaded hair', undefined, true, true, false],
]) test(`shipped renderer readiness: ${name}`, () => {
  const {fn} = declarations('ops/ro-stack/dashboard/app.js'), elements = new Map(), classes = new Set();
  const element = selector => {
    if (!elements.has(selector)) elements.set(selector,{style:{backgroundImage:'stale'},dataset:{showcaseFrame:'stale'},
      setAttribute(){},classList:{add:key => classes.add(key),toggle:(key,on) => on ? classes.add(key) : classes.delete(key)}});
    return elements.get(selector);
  };
  const layers = {body:hasBody ? {stand:{src:'body.png'}} : null,
    hair:hasHair ? {stand:{backSrc:'hair-back.png',frontSrc:'hair-front.png'}} : null};
  const characterShowcase = {manifest:{},character:{name:'fixture',look},assetsReady:true,action:'stand',direction:0};
  let confirmedReady;
  const ctx = vm.createContext({performance:{now:() => 0},characterShowcase,$:element,
    currentShowcaseLayers:() => layers,showcaseAsset:(layer,action) => layer?.[action],
    showcaseActionLabels:{stand:'stand'},showcaseDirectionLabels:['front'],document:{querySelectorAll:() => []},
    playConfirmedJobChangeSound:(_c,ready) => {confirmedReady=ready;}});
  vm.runInContext(['layerAnchorOffset','paintShowcaseLayer','showcasePose','renderCharacterShowcase'].map(fn).join('\n'),ctx);
  vm.runInContext('renderCharacterShowcase()',ctx);
  assert.equal(classes.has('showcase-fallback'),fallback);
  assert.equal(confirmedReady,!fallback);
  assert.equal(element('#paperdollBodyLayer').style.backgroundImage,hasBody ? 'url("body.png")' : '');
  assert.equal(element('#paperdollHairFrontLayer').style.backgroundImage,hasHair ? 'url("hair-front.png")' : '');
  assert.equal(element('#paperdollHairBackLayer').style.backgroundImage,hasHair ? 'url("hair-back.png")' : '');
});
test('look-only delta invalidates shipped preload identity', async () => {
  const {fn} = declarations('ops/ro-stack/dashboard/app.js');
  let calls = 0;
  const characterShowcase = {manifest:{},character:{classId:0,sex:'M',hair:1,look:baseLook},equipment:[],preloadGeneration:0};
  const ctx = vm.createContext({characterShowcase,$:() => ({classList:{add(){}}}),showcaseActionLabels:{stand:'stand'},
    currentShowcaseLayers:() => ({}),showcaseAsset(){},layerAnchorOffset(){},preloadShowcaseSource(){},applyShowcaseFit(){},renderCharacterShowcase(){},
    window:{RoPaperdollFit:{loadRig:async rig => {calls++; assert.equal(rig.isCurrent(),true); assert.equal(rig.look,characterShowcase.character.look); return {ready:true};}}}});
  vm.runInContext(fn('preloadCharacterShowcase'),ctx);
  await vm.runInContext('preloadCharacterShowcase()',ctx);
  await vm.runInContext('preloadCharacterShowcase()',ctx);
  assert.equal(calls,1);
  characterShowcase.character = {...characterShowcase.character,look:{...baseLook,headTop:200}};
  await vm.runInContext('preloadCharacterShowcase()',ctx);
  assert.equal(calls,2);
});
test('returning to the loaded look cancels a different pending rig', async () => {
  const {fn} = declarations('ops/ro-stack/dashboard/app.js');
  let pending;
  const characterShowcase = {manifest:{},character:{classId:0,sex:'M',hair:1,look:baseLook},equipment:[],preloadGeneration:0};
  const ctx = vm.createContext({characterShowcase,$:() => ({classList:{add(){}}}),showcaseActionLabels:{stand:'stand'},
    currentShowcaseLayers:() => ({}),showcaseAsset(){},layerAnchorOffset(){},preloadShowcaseSource(){},applyShowcaseFit(){},renderCharacterShowcase(){},
    window:{RoPaperdollFit:{loadRig:async rig => pending ? new Promise(resolve => {pending={rig,resolve};}) : {ready:true}}}});
  vm.runInContext(fn('preloadCharacterShowcase'),ctx);
  await vm.runInContext('preloadCharacterShowcase()',ctx);
  const originalSignature = characterShowcase.loadedSignature;
  characterShowcase.character = {...characterShowcase.character,look:{...baseLook,hair:23}};
  pending = true;
  const second = vm.runInContext('preloadCharacterShowcase()',ctx);
  characterShowcase.character = {...characterShowcase.character,look:baseLook};
  await vm.runInContext('preloadCharacterShowcase()',ctx);
  assert.equal(pending.rig.isCurrent(),false);
  pending.resolve(pending.rig.isCurrent() ? {ready:true} : null);
  await second;
  assert.equal(characterShowcase.loadedSignature,originalSignature);
});
test('Native hair zero is an intentionally absent layer, not a failed required sheet', async () => {
  const ctx = vm.createContext({window:{}});
  vm.runInContext(read('ops/ro-stack/dashboard/paperdoll-fit.js'),ctx);
  const layers = {body:{src:'body'},hair:null}, assetFor = layer => layer;
  assert.equal(ctx.window.RoPaperdollFit.rigLoaded(layers,new Set(),assetFor,{hair:0}),true);
  assert.equal(ctx.window.RoPaperdollFit.rigLoaded(layers,new Set(),assetFor),false);
  assert.equal(ctx.window.RoPaperdollFit.rigLoaded(layers,new Set(['body']),assetFor,{hair:0}),false);
  const rig = await ctx.window.RoPaperdollFit.loadRig({sources:['body'],isCurrent:()=>true,layers,assetFor,look:{hair:0},loadImage:async()=>{}});
  assert.equal(rig.ready,true);
});
test('W-LOOK-16 product diff does not implement forbidden appearance rules', () => {
  const diff = execFileSync('git',['diff','0186df3524820f08fc73fddd9caa094434c48a46','--','ops/ro-stack'],{cwd:new URL('..',import.meta.url),encoding:'utf8',maxBuffer:256*1024*1024});
  const added = diff.split('\n').filter(line => line.startsWith('+') && !line.startsWith('+++')).join('\n');
  assert.doesNotMatch(added,/EQP_COSTUME|nocostume|disable_showcostumes|viewId\s*\?\?\s*itemId/);
});
test('browser and Node use identical lookAsset outputs across value spaces', async () => {
  const api = await browser(), node = createLookAssets(catalog);
  assert.equal(typeof api.lookAsset,'function');
  for (const [kind,value,options] of [['weapon',2],['weapon',50],['weapon',1201],['shield',1],['shield',2101],['shield',1,{leftItemId:1201}],['headTop',200],['robe',0],['job',32767]])
    assert.deepEqual(plain(api.lookAsset(kind,value,options)),node.lookAsset(kind,value,options));
});
