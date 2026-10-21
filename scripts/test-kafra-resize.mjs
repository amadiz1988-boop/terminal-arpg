import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const root=new URL('../ops/ro-stack/dashboard/',import.meta.url);
const source=readFileSync(new URL('kafra-surface.mjs',root),'utf8');
const resize=source.slice(source.indexOf('export function resizeKafraBag'),source.indexOf('// New composition')).replace('export ','');
function harness({top=493,bottom=1091,viewport=1000,navTop=null}={}) {
  const handlers={},listeners={},attrs={},style={};let observed,disconnected=false;
  const grip={setAttribute:(k,v)=>attrs[k]=v,addEventListener:(k,v)=>handlers[k]=v,setPointerCapture:()=>{}};
  const scene={isConnected:true,clientHeight:bottom-top,getBoundingClientRect:()=>({top,bottom}),style:{setProperty:(k,v)=>style[k]=v}};
  const frame={append:()=>{},style:{},getBoundingClientRect:()=>({height:Number.parseFloat(style['--kafra-bag-height']||220)})};
  const window={innerHeight:viewport,addEventListener:(k,v)=>listeners[k]=v,removeEventListener:k=>delete listeners[k]};
  const context={create:()=>grip,scene,frame,window,document:{querySelector:()=>navTop==null?null:{getBoundingClientRect:()=>({top:navTop})}},getComputedStyle:()=>({position:'fixed'}),ResizeObserver:class{constructor(fn){observed=fn;}observe(){}disconnect(){disconnected=true;}}};
  runInNewContext(resize+';this.dispose=resizeKafraBag(scene,frame);',context);
  const refresh=()=>observed();refresh();
  const key=key=>handlers.keydown({key,preventDefault(){}});
  const geometry=()=>({height:Number.parseFloat(style['--kafra-bag-height']),bottom:bottom-Number.parseFloat(frame.style.bottom)});
  return {attrs,key,geometry,handlers,listeners,refresh,move:(t,b)=>{top=t;bottom=b;scene.clientHeight=b-t;listeners.scroll();},viewport:value=>{window.innerHeight=value;listeners.resize();},dispose:()=>{context.dispose();assert.equal(disconnected,true);assert.equal(Object.keys(listeners).length,0);}};
}
for(const config of [{top:493,bottom:1091,viewport:1000},{top:10,bottom:708,viewport:844,navTop:760}]){
  const h=harness(config);const initial=h.geometry();assert.equal(initial.height,220);
  h.key('End');assert.ok(h.geometry().bottom<=Math.min(config.viewport,config.navTop??config.viewport)-8);
  assert.equal(h.geometry().bottom,initial.bottom);assert.ok(h.geometry().bottom-h.geometry().height>=8);
  h.key('Home');assert.equal(h.geometry().height,220);
  h.handlers.pointerdown({button:0,isPrimary:true,pointerId:1,clientY:600,preventDefault(){}});
  h.handlers.pointermove({pointerId:1,clientY:-500});assert.equal(h.geometry().height,Number(h.attrs['aria-valuemax']));
  h.handlers.pointerup({pointerId:1});h.move(20,718);assert.ok(h.geometry().bottom<=config.viewport-8);h.dispose();
}
const short=harness({top:750,bottom:1348,viewport:844,navTop:780});short.key('End');assert.ok(short.geometry().height<=14);short.dispose();
const resized=harness();resized.key('End');resized.viewport(800);assert.ok(resized.geometry().bottom<=792);assert.ok(resized.geometry().bottom-resized.geometry().height>=493);resized.dispose();
const job=readFileSync(new URL('job-change-ui.mjs',root),'utf8');
const names=job.slice(job.indexOf('export const JOB_NAMES'),job.indexOf('const reasonText')).replaceAll('export ','');
const jobs={};runInNewContext(names+';this.name=jobName;',jobs);
assert.equal(jobs.name(undefined),'讀取中');assert.equal(jobs.name(null),'讀取中');assert.equal(jobs.name(0),'初心者');assert.equal(jobs.name(6),'盜賊');
console.log('PASS desktop/mobile actual resize handlers, viewport/nav bounds, pointer, keyboard, scroll, disposal; missing job name');
// Optional self-contained component fixture, no server, account, API, or gameplay.
const output=process.argv[process.argv.indexOf('--fixture')+1];
if(process.argv.includes('--fixture')){
  assert.ok(output?.endsWith('.html'));
  const index=readFileSync(new URL('index.html',root),'utf8');
  const css=[...index.matchAll(/rel="stylesheet" href="\/([^"?]+)(?:\?[^"\s]*)?"/g)].map(m=>readFileSync(new URL(m[1],root),'utf8')).join('\n');
  writeFileSync(output,`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'"><title>G114 isolated viewport regression</title><style>${css}</style><main id="game" class="desktop"><div style="height:470px">隔離元件驗收，無帳號與遊戲連線</div><nav class="tabs"><button>測試導覽列</button></nav><div class="minimap-wrap town-service-open service-entry-host"><div class="town-service-surface"><div class="town-service-scene kafra-scene kafra-film-scene"><section class="window town-service-window town-service-bag-window"><div class="titlebar">道具欄</div><div class="town-service-bag-grid">${Array.from({length:40},(_,i)=>'<button class="town-service-slot">'+(i+1)+'</button>').join('')}</div><div class="town-service-foot">隔離資料</div></section></div></div></div><div style="height:500px">頁面捲動測試區</div></main><script>const create=(tag,cls)=>{const e=document.createElement(tag);e.className=cls;return e;};${resize}resizeKafraBag(document.querySelector('.kafra-scene'),document.querySelector('.town-service-bag-window'));document.querySelector('.service-entry-host').scrollIntoView({block:'end'});</script>`);
}
