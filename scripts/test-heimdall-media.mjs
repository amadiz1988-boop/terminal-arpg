import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHeimdallMedia, deferHeimdallPreload, HEIMDALL_ASSETS, HEIMDALL_ENDINGS, HEIMDALL_CLOSEUP,
  pickHeimdallEnding, closeupMix, createBackdropSync, prefetchHeimdallFilms, createFilmSkip, filmSkipReady } from '../ops/ro-stack/dashboard/heimdall-media.mjs';
const videoUrls = Object.values(HEIMDALL_ASSETS.videos).map(v => v.url);
const tick = ms => new Promise(r => setTimeout(r,ms));
class Element extends EventTarget {
  dataset = {}; attrs = {}; textContent = ''; classes = new Set();
  classList = {add: c=>this.classes.add(c),remove:c=>this.classes.delete(c),contains:c=>this.classes.has(c)};
  setAttribute(k,v){this.attrs[k]=v;}
}
function fixture({ready = true,reject = false,hang = false,random,wide = ()=>false,prefetch = ()=>{},skipButton,frame}={}) {
  const video = new Element(), overlay = new Element(), status = new Element(), body = new Element();
  let loads=0,plays=0;
  Object.assign(video,{readyState:ready?4:0,currentTime:0,paused:true,
    load(){loads++;}, pause(){this.paused=true;}, play(){plays++;this.paused=false;return reject?Promise.reject(Error('NotAllowedError')):hang?new Promise(()=>{}):Promise.resolve();}});
  const media=createHeimdallMedia({video,overlay,status,body,createImage:()=>({}),wide,
    timing:{login:10,readiness:15,load:40,playback:50},prefetch,...(random?{random}:{}),...(skipButton?{skipButton}:{}),...(frame?{frame,cancelFrame:()=>{}}:{})});
  return {media,video,overlay,status,body,loads:()=>loads,plays:()=>plays};
}
test('one preload identity, priority escalation and repeated opens do not reload',async()=>{
  const f=fixture();assert.equal(f.media.state,'NOT_REQUESTED');
  await Promise.all([f.media.preload(),f.media.preload('high'),f.media.preload()]);
  assert.equal(f.loads(),1);assert.equal(f.media.state,'READY');
  assert.ok(videoUrls.includes(f.video.src));assert.equal(f.video.attrs.fetchpriority,'high');f.media.dispose();
});
test('ending draw covers all three and never repeats the previous ending',()=>{
  assert.deepEqual(HEIMDALL_ENDINGS,['stern','wave','salute']);
  assert.deepEqual([0,0.5,0.99].map(r=>pickHeimdallEnding(()=>r)),['stern','wave','salute']);
  for(const prev of HEIMDALL_ENDINGS) for(const r of [0,0.5,0.99]) assert.notEqual(pickHeimdallEnding(()=>r,prev),prev);
});
test('each teleport draws a fresh ending; reopening without a teleport keeps the loaded film',async()=>{
  const f=fixture({random:()=>0});
  await f.media.preload();await f.media.preload();assert.equal(f.loads(),1);
  assert.equal(f.video.src,HEIMDALL_ASSETS.videos.stern.url);assert.equal(f.overlay.dataset.mediaEnding,'stern');
  const p=f.media.play({name:'吉芬'});await tick(1);f.video.dispatchEvent(new Event('ended'));await p;f.media.stop();
  assert.equal(f.media.state,'NOT_REQUESTED');await f.media.preload();
  assert.equal(f.loads(),2);assert.equal(f.video.src,HEIMDALL_ASSETS.videos.wave.url);f.media.dispose();
});
test('backdrop cross-fades to the close-up during the camera push and holds it',()=>{
  assert.equal(closeupMix(0),0);assert.equal(closeupMix(HEIMDALL_CLOSEUP.start),0);
  assert.equal(closeupMix(HEIMDALL_CLOSEUP.full),1);assert.equal(closeupMix(7.3),1);
  const mid=closeupMix((HEIMDALL_CLOSEUP.start+HEIMDALL_CLOSEUP.full)/2);assert.ok(mid>0.45&&mid<0.55);
  const vars={},backdrop={style:{setProperty:(k,v)=>{vars[k]=v;}}};let pending;
  const video={readyState:0,currentTime:0,duration:7.34};
  const sync=createBackdropSync({video,backdrop,wide:()=>true,frame:cb=>{pending=cb;return 1;},cancel:()=>{}});
  sync.start();assert.equal(vars['--heimdall-backdrop-closeup'],'0.000');
  for(const [t,want] of [[1,0],[5.3,1],[6.8,1]]){video.currentTime=t;pending();assert.equal(Number(vars['--heimdall-backdrop-closeup']),want);}
  sync.stop();assert.equal(vars['--heimdall-backdrop-closeup'],'0.000');assert.equal(vars['--heimdall-backdrop-light'],'0.000');
});
test('phone layout never starts the backdrop sync',()=>{
  let started=false;const sync=createBackdropSync({video:{readyState:0,currentTime:5},backdrop:{style:{setProperty(){}}},
    wide:()=>false,frame:()=>{started=true;return 1;},cancel:()=>{}});
  sync.start();assert.equal(started,false);
});
test('desktop layout loads the wide film of the drawn ending; phone loads the portrait film',async()=>{
  const d=fixture({random:()=>0.5,wide:()=>true});await d.media.preload();
  assert.equal(d.video.src,HEIMDALL_ASSETS.wideVideos.wave.url);assert.equal(d.overlay.dataset.mediaLayout,'wide');d.media.dispose();
  const m=fixture({random:()=>0.5});await m.media.preload();
  assert.equal(m.video.src,HEIMDALL_ASSETS.videos.wave.url);assert.equal(m.overlay.dataset.mediaLayout,'portrait');m.media.dispose();
  for(const e of HEIMDALL_ENDINGS) assert.notEqual(HEIMDALL_ASSETS.wideVideos[e].url,HEIMDALL_ASSETS.videos[e].url);
});
test('normal stable login defers preload; data saver and weak connections defer',async()=>{
  for(const connection of [{saveData:true},{effectiveType:'2g'},{effectiveType:'3g'}]) assert.equal(deferHeimdallPreload(connection),true);
  const f=fixture();f.media.scheduleLogin({saveData:true});await tick(15);assert.equal(f.loads(),0);
  f.media.scheduleLogin({});f.media.scheduleLogin({});await tick(15);assert.equal(f.loads(),1);f.media.dispose();
});
// 12/06 asset-speed: after login a phone also caches the two portrait endings the element is not loading, at idle, low priority.
test('login prefetches the other two portrait films at idle and low priority; desktop, data saver and hidden pages do not',async()=>{
  const asked=[],idles=[];
  const prefetch=except=>prefetchHeimdallFilms(except,{idle:fn=>idles.push(fn),
    fetchImpl:(url,init)=>{asked.push([url,init.priority]);return Promise.resolve({arrayBuffer:async()=>new ArrayBuffer(0)});}});
  const f=fixture({random:()=>0.5,prefetch});f.media.scheduleLogin({});await tick(15);
  assert.equal(f.loads(),1);assert.equal(f.video.src,HEIMDALL_ASSETS.videos.wave.url);
  assert.equal(asked.length,0,'nothing before the idle moment');assert.equal(idles.length,1);idles[0]();
  assert.deepEqual(asked,[[HEIMDALL_ASSETS.videos.stern.url,'low'],[HEIMDALL_ASSETS.videos.salute.url,'low']]);f.media.dispose();
  for(const [options,connection,visible] of [[{wide:()=>true},{},true],[{},{saveData:true},true],[{},{effectiveType:'3g'},true],[{},{},false]]){
    let calls=0;const g=fixture({...options,prefetch:()=>calls++});g.media.scheduleLogin(connection,()=>visible);await tick(15);
    assert.equal(calls,0,JSON.stringify([options.wide?'wide':'portrait',connection,visible]));g.media.dispose();
  }
  // A failed fetch or body read is swallowed: the film is simply asked for again when it plays.
  const failing=[];prefetchHeimdallFilms('stern',{idle:fn=>fn(),fetchImpl:url=>{failing.push(url);return Promise.reject(Error('offline'));}});
  assert.deepEqual(failing,[HEIMDALL_ASSETS.videos.wave.url,HEIMDALL_ASSETS.videos.salute.url]);await tick(1);
  assert.equal(prefetchHeimdallFilms('stern',{idle:()=>assert.fail('no fetch, no idle work'),fetchImpl:null}),undefined);
});
test('hidden login cancels preload opportunity',async()=>{
  const f=fixture();f.media.scheduleLogin({},()=>false);await tick(15);assert.equal(f.loads(),0);f.media.dispose();
});
test('not-ready tolerance resolves fallback, late canplay does not restart playback',async()=>{
  const f=fixture({ready:false});await f.media.play({name:'吉芬'});
  assert.equal(f.overlay.dataset.presentation,'waiting');assert.equal(f.plays(),0);
  f.video.dispatchEvent(new Event('canplay'));await tick(1);assert.equal(f.plays(),0);f.media.dispose();
});
test('404/decode error produces terminal failure without repeated download',async()=>{
  const f=fixture({ready:false});const p=f.media.preload();f.video.dispatchEvent(new Event('error'));await p;
  assert.equal(f.media.state,'FAILED');await f.media.play({mapId:'geffen'});assert.equal(f.loads(),1);assert.equal(f.plays(),0);f.media.dispose();
});
test('play rejection resolves fallback, not gameplay error',async()=>{
  const f=fixture({reject:true});assert.equal(await f.media.play({mapId:'geffen'}),'fallback');
  assert.equal(f.overlay.dataset.presentation,'waiting');f.media.dispose();
});
test('stalled play promise has bounded fallback',async()=>{
  const f=fixture({hang:true});assert.equal(await f.media.play({mapId:'geffen'}),'fallback');f.media.dispose();
});
test('unlock stays silent/hidden and does not rewind an accepted playing film',async()=>{
  const f=fixture();f.overlay.classList.add('hidden');f.media.unlock();
  assert.equal(f.video.muted,true);assert.equal(f.overlay.classList.contains('hidden'),true);
  const p=f.media.play({name:'吉芬'});await tick(1);assert.equal(f.video.paused,false);
  f.video.dispatchEvent(new Event('ended'));assert.equal(await p,'ended');assert.equal(f.overlay.dataset.presentation,'waiting');
  f.media.stop();assert.equal(f.body.classList.contains('heimdall-transfer-active'),false);
});
test('dispose during readiness wait cannot reveal a stale overlay',async()=>{
  const f=fixture({ready:false});const p=f.media.play({mapId:'geffen'});f.media.dispose();
  assert.equal(await p,'cancelled');assert.equal(f.overlay.classList.contains('hidden'),true);await tick(45);
});

// G8L-211 load-opt 5 R2 (使用者 12/15): one skip button for every Heimdall film; shown only when arrival is confirmed AND nothing is left to load.
const skipFake=()=>Object.assign(new EventTarget(),{hidden:true});
test('film skip is ready only for arrived===true and pending===0 (every other input hides it)',()=>{
  assert.equal(filmSkipReady({arrived:true,pending:0}),true);
  for(const [arrived,pending] of [[false,0],[true,1],[false,1],[undefined,0],[true,undefined],[true,'0'],['true',0],[1,0],[null,0],[true,null],[true,-1],[true,NaN],[{},{}]])
    assert.equal(filmSkipReady({arrived,pending}),false,JSON.stringify([arrived,pending]));
  assert.equal(filmSkipReady({}),false);assert.equal(filmSkipReady({arrived:true,pending:0,toString:1}),true);
});
test('createFilmSkip: no button before arrival, none while data is pending, shown when both hold, click ends once, reset hides',()=>{
  const button=skipFake();let pending=1,skips=0;
  const skip=createFilmSkip({button,pending:()=>pending,onSkip:()=>{skips++;}});
  assert.equal(button.hidden,true);skip.check();assert.equal(button.hidden,true,'not arrived');
  button.dispatchEvent(new Event('click'));assert.equal(skips,0,'a hidden button cannot skip');
  skip.arrive();assert.equal(button.hidden,true,'arrived but data pending');
  pending=0;skip.check();assert.equal(button.hidden,false,'arrived and nothing pending');
  button.dispatchEvent(new Event('click'));assert.equal(skips,1);
  skip.reset();assert.equal(button.hidden,true);pending=0;skip.check();assert.equal(button.hidden,true,'reset forgets the arrival');
});
test('travel film: skip appears only after arrival, a press ends the film at once; arrival asked early applies at start; stop forgets it',async()=>{
  const button=skipFake(),f=fixture({skipButton:button});
  const p=f.media.play({name:'吉芬'});await tick(1);
  f.video.dispatchEvent(new Event('timeupdate'));assert.equal(button.hidden,true,'playing, not arrived');
  f.media.arrived();assert.equal(button.hidden,false,'arrived, no pending load');
  button.dispatchEvent(new Event('click'));assert.equal(await p,'ended');assert.equal(button.hidden,true);
  f.media.stop();
  f.media.arrived();assert.equal(button.hidden,true,'no film playing: nothing to show');
  const q=f.media.play({name:'吉芬'});await tick(1);assert.equal(button.hidden,false,'arrival came before the film started');
  f.media.stop();assert.equal(await q,'cancelled');assert.equal(button.hidden,true);
  const r=f.media.play({name:'吉芬'});await tick(1);assert.equal(button.hidden,true,'stop() forgot the old arrival');f.media.stop();await r;f.media.dispose();
});
test('travel film held for the destination map: no skip until that map is loaded, then it shows on the next frame',async()=>{
  const button=skipFake(),frames=[];let loaded=false;
  const f=fixture({skipButton:button,frame:fn=>{frames.push(fn);return frames.length;}});
  const p=f.media.play({name:'吉芬'},{ready:()=>loaded,paint(){}});await tick(1);
  f.media.arrived();assert.equal(button.hidden,true,'arrived but the map is still loading');
  frames.shift()();assert.equal(button.hidden,true);
  loaded=true;frames.shift()?.();assert.equal(button.hidden,false,'map loaded');
  button.dispatchEvent(new Event('click'));assert.equal(await p,'ended');f.media.dispose();
});
// 12/29: see test-service-entry-web.mjs — the travel film is loaded ahead at login too.
test('travel film: a source lost while it waited is loaded again once and the film plays; held, it stays held; a second loss is the fallback',async()=>{
  const f=fixture(),v=f.video;v.load=()=>{v.error=null;v.currentTime=0;};let plays=0;v.play=()=>{plays++;return Promise.resolve();};
  const lose=()=>{v.error={code:2};v.dispatchEvent(new Event('error'));};
  const p=f.media.play({name:'吉芬'});await tick(1);lose();v.dispatchEvent(new Event('canplay'));await tick(1);
  assert.equal(plays,2);assert.equal(f.overlay.dataset.presentation,'playing');v.dispatchEvent(new Event('ended'));assert.equal(await p,'ended');f.media.stop();
  const q=f.media.play({name:'吉芬'});await tick(1);lose();v.dispatchEvent(new Event('canplay'));await tick(1);lose();assert.equal(await q,'fallback');f.media.stop();
  const frames=[];let ready=false;const g=fixture({frame:fn=>{frames.push(fn);return frames.length;}}),w=g.video;let runs=0;
  w.load=()=>{w.error=null;w.currentTime=0;};w.play=()=>{runs++;return Promise.resolve();};
  const r=g.media.play({name:'吉芬'},{ready:()=>ready,paint(){}});await tick(1);w.currentTime=3.5;frames.shift()();
  w.error={code:2};w.dispatchEvent(new Event('error'));w.dispatchEvent(new Event('canplay'));await tick(1);
  assert.equal(runs,1,'still held');assert.equal(w.currentTime,3.5);
  ready=true;frames.shift()();assert.equal(runs,2);w.dispatchEvent(new Event('ended'));assert.equal(await r,'ended');g.media.dispose();
});
