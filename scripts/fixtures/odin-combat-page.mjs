import { eyeNumberNodes, fileOf, numberGpu, sizeOfFile } from '../lib/damage-gl-double.mjs';
import { playerPageSource } from '../lib/player-page-source.mjs';
const damageFile = /\/ro\/client\/damage\//;
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as damageModule from '../../ops/ro-stack/dashboard/damage-fx-view.mjs';
import { createCombatTimeline } from '../../ops/ro-stack/dashboard/combat-timeline.mjs';
import { item, atMs as epochMs } from './g285-combat-frame.mjs';
export const dashboard = new URL('../../ops/ro-stack/dashboard/', import.meta.url);
export const look = {job:0,hair:1,weapon:0,shield:0,headBottom:0,headTop:0,headMid:0,hairColor:0,clothesColor:0,robe:0,sex:1,body:0};
export const SELF = 2000001, MOB = 110000123;
// Authored showcase schema, consumed by the real resolver + app helpers + shell painter.
// Four body attack frames, two hair frames. Body anchor continues after hair holds.
export function showcaseFixture() {
  const asset = (kind,action,count) => ({src:`/ro/client/showcase/${kind}-${action}.png`,delay:100,
    frameCounts:Array(8).fill(count),anchors:Array.from({length:8},() => Array.from({length:count},(_,i) => ({offsetX:kind==='body'?i*2:1,offsetY:0})))});
  const layer = kind => ({stand:asset(kind,'stand',1),attack:asset(kind,'attack',kind==='body'?4:2)});
  return {manifest:{frameWidth:96,frameHeight:160,originX:48,originY:108,
    body:{'novice-male':layer('body')},hair:{'male-1':layer('hair')}},
    character:{charId:150001,classId:0,sex:'M',hair:1,look:null},equipment:[]};
}
export function page() {
  let time = 1000, serial = 0, sequence = 0, subscriptions = 0;
  // Q3: with the eye open a number is a quad in the eye's GL scene (damage-fx-gl.mjs). A canvas of this page answers 'webgl2' with a
  // counting WebGL2 double and the damage files decode as soon as they are asked for, like a warm cache; 2D contexts stay the page's own.
  const numberGl = numberGpu();
  const frames = new Map(), calls = [], listeners = new Map(), observers = [], failedImages = new Set();
  const context2d = () => new Proxy({createImageData:(w,h) => ({data:new Uint8ClampedArray(w*h*4)}),
    createLinearGradient:() => ({addColorStop(){}}),createRadialGradient:() => ({addColorStop(){}})}, {
    get:(o,k) => k in o ? o[k] : (...a) => calls.push([k,a]),set:(o,k,v) => (o[k]=v,true)});
  function element(tag) {
    const e = {tag,children:[],dataset:{},style:{setProperty(){},removeProperty(){}},classes:new Set(),offsetWidth:390,offsetHeight:410,clientWidth:390,clientHeight:410,
      setAttribute(){},getContext:kind => kind === 'webgl2' ? numberGl.gl : context2d(),toDataURL:() => 'data:image/png;base64,AA',
      addEventListener:(k,f) => {e[k]=f;},closest:() => win,
      before:c => win.append(c),after:c => win.append(c),contains:() => false,
      append:(...children) => {for(const child of children){child.parent=e;e.children.push(child);}},
      remove(){if(e.parent)e.parent.children.splice(e.parent.children.indexOf(e),1);}};
    e.classList = {add:c => e.classes.add(c),remove:c => e.classes.delete(c),contains:c => e.classes.has(c),toggle:(c,on) => on ? e.classes.add(c) : e.classes.delete(c)};
    if(tag === 'img') Object.defineProperty(e,'src',{get:() => e.url,set(url){e.url=url;if(!damageFile.test(url))return;[e.naturalWidth,e.naturalHeight]=sizeOfFile(fileOf(url));e.onload?.();}});
    return e;
  }
  const win = element('section'), log = element('div'), button = element('button');
  const document = {visibilityState:'visible',createElement:element,getElementById:id => id === 'log' ? log : button,
    addEventListener:(k,f) => listeners.set(k,f),removeEventListener:k => listeners.delete(k),querySelectorAll:() => []};
  const raf = fn => (frames.set(++serial,fn),serial);
  const timeline = createCombatTimeline({clock:{now:() => time,requestFrame:raf}}), subscribe = timeline.subscribe.bind(timeline);
  timeline.subscribe = (...args) => {subscriptions++;const off=subscribe(...args);return () => {subscriptions--;off();};};
  class Observer {constructor(fn){this.fn=fn;observers.push(this);}observe(){}disconnect(){}}
  const options = {document,window:win,log,button,now:() => time,requestAnimationFrame:raf,cancelAnimationFrame:id => frames.delete(id),storage:null};
  const globals = {document,performance:{now:() => time},MutationObserver:Observer,ResizeObserver:Observer,
    requestAnimationFrame:raf,cancelAnimationFrame:options.cancelAnimationFrame,console,Promise,
    Image:class {set src(value){this.url=value;if(failedImages.has(value))this.onerror?.();else this.onload?.();}}};
  const ctx = vm.createContext(globals);
  for(const file of ['odin-eye-damage.js','odin-eye-post.js','odin-eye-text.js','odin-eye.js'])
    vm.runInContext(fs.readFileSync(new URL(file,dashboard),'utf8'),ctx);
  const mount = ctx.roOdinEye.mount;
  let eye;
  ctx.roOdinEye = {mount:o => (eye=mount({...options,...o}))};
  const state = {character:{charId:150001,look:null},session:'one'},showcase=showcaseFixture();
  let preparations=0,damageSubscriptions=0;
  const damageLog=element('div'),prefs={damageFloatsEnabled:true};
  Object.assign(ctx,{odinDamageView:null,minimapLive:{map:'fixture',playerX:0,playerY:0,monsters:[{id:MOB,x:1,y:0},{id:MOB+1,x:1,y:0}]},minimapCombatObserved:true,minimapPlayerStale:false,minimapTracks:new Map(),mapField:null,
    damageModule,audioPrefs:prefs,damageFloatSequence:0,combatCueSinks:null,
    $:selector => selector==='#damageFloatLayer'?damageLog:log,
    reportCombatSound:()=>{},masterGain:()=>1,combatSoundBuffer:()=>null,combatAudioContext:null,
    lastState:state,characterShowcase:showcase,gameEntryBootstrap:{character:{accountId:SELF}},combatLogReady:Promise.resolve({timeline}),
    loadCharacterShowcase:async () => {preparations++;},loadRoAssetResolver:async () => {},stateWriter:{token:() => state.session}});
  ctx.window=ctx;
  vm.runInContext(fs.readFileSync(new URL('ro-asset-resolver.js',dashboard),'utf8'),ctx);
  // Only needed to exercise the pre-fix A0 composition; showcase must not call it.
  ctx.roAssetResolver={...ctx.roAssetResolver,appearanceLookAssets:async () => ({})};
  const step = async ms => {time+=ms;for(let pass=0;pass<3;pass++){calls.length=0;const due=[...frames.values()];frames.clear();for(const fn of due)fn(time);await settle();}};
  const send = (facts={},at=epochMs,extra={}) => {
    const event=item(++sequence,{eventType:'ATTACK_ACT',atMs:at,source:'rathena.clif.damage',facts:{s:SELF,t:MOB,sk:'pc',tk:'mob',sc:0,tc:1002,amo:500,dmo:300,dmg:100,dmg2:0,div:1,ty:0,skl:0,lv:0,...facts},...extra});
    timeline.ingest({frameTs:epochMs,receivedAt:1000,events:[{event,row:{occurredAt:new Date(at).toISOString()}}]});return event;
  };
  return {ctx,document,log,button,options,calls,timeline,state,step,send,element,failedImages,damageLog,prefs,
    // LOG numbers are elements; the eye's are what its GL layer last drew, in the same dataset/style fields (eyeNumberNodes).
    damageNumbers:() => [...[damageLog,...win.children].flatMap(e => e.children).filter(n => n.dataset.damageText),
      ...(ctx.combatCueSinks ? eyeNumberNodes(ctx.combatCueSinks.damage,numberGl) : [])].filter(n => n.style.visibility!=='hidden'),
    numberGl,
    subscriptions:() => subscriptions-damageSubscriptions,pendingFrames:() => frames.size,
    showcase,preparations:() => preparations,eye:() => eye,resize:() => observers.forEach(o => o.fn([])),visibility:() => listeners.get('visibilitychange')?.(),time:() => time,
    mountScene:async scene => {eye=mount({...options,scene});await settle();return eye;},
    async compose(importModule) {
      const source=ts.createSourceFile('app.js',playerPageSource(),ts.ScriptTarget.Latest,true);
      for(const node of source.statements) {
        if(ts.isFunctionDeclaration(node) && ['rankingLayerAsset','showcaseLayersFor','showcaseAsset','layerAnchorOffset'].includes(node.name?.text))
          vm.runInContext(node.getText(source),ctx);
        if(!ts.isExpressionStatement(node))continue;
        const expression=node.expression;
        const isScene=ts.isBinaryExpression(expression) && expression.left.getText(source)==='globalThis.roOdinScene';
        const isEye=ts.isCallExpression(expression) && expression.expression.getText(source)==='globalThis.roOdinEye?.mount';
        if(isScene || isEye) {
          // Link browser dynamic imports into this DOM VM, without changing the app
          // composition calls or assertions. No experimental VM module flag needed.
          ctx.importScene=specifier => importModule(new URL(specifier,dashboard).href);
          const linked=ts.transform(node,[context => function visit(n) {
            if(ts.isCallExpression(n) && n.expression.kind===ts.SyntaxKind.ImportKeyword)
              return ts.factory.updateCallExpression(n,ts.factory.createIdentifier('importScene'),n.typeArguments,n.arguments);
            return ts.visitEachChild(n,visit,context);
          }]);
          vm.runInContext(ts.createPrinter().printNode(ts.EmitHint.Unspecified,linked.transformed[0],source),ctx);
          linked.dispose();
        }
      }
      for(const node of source.statements)
        if(ts.isFunctionDeclaration(node) && ['connectCombatCues','presentCombatCue','createDamageFloat'].includes(node.name?.text))
          vm.runInContext(node.getText(source),ctx);
      vm.runInContext(`connectCombatCues(combatTimeline,
        {createCombatAudio:()=>({onCue(){}}),createSoundOutput:()=>({playAt(){}}),createWeaponTypeOf:()=>()=>0,createEffectSound:()=>({play(){}})},
        {createCombatActProfile:()=>()=>null},damageModule);`,Object.assign(ctx,{combatTimeline:timeline}));
      damageSubscriptions=1;await settle();return eye;
    }};
}
export async function settle(){for(let i=0;i<30;i++)await Promise.resolve();}
export function numbers(p){return [...p.calls.filter(([k,a]) => k==='fillText' && /^(?:\d+|MISS)$/.test(a[0])).map(([,a]) => a[0]),
  ...p.damageNumbers().filter(n => n.dataset.damageLayer==='eye').map(n => n.dataset.damageText)];}
export function heroSprites(p){return p.calls.filter(([k,a]) => k==='drawImage' && a[0]?.url?.includes('/showcase/')).map(([,a]) => ({source:a[0].url,sx:a[1],sy:a[2],x:a[5],y:a[6]}));}
