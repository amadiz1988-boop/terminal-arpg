import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHeimdallMedia, deferHeimdallPreload, HEIMDALL_ASSETS, HEIMDALL_ENDINGS, HEIMDALL_CLOSEUP,
  pickHeimdallEnding, closeupMix, createBackdropSync, prefetchHeimdallFilms, createFilmSkip, filmSkipReady } from '../ops/ro-stack/dashboard/heimdall-media.mjs';
const videoUrls = Object.values(HEIMDALL_ASSETS.videos).map(v => v.url);
const tick = ms => new Promise(r => setTimeout(r,ms));
class Element extends EventTarget {
  dataset = {}; attrs = {}; textContent = ''; classes = new Set();
  classList = {add: c=>this.classes.add(c),remove:c=>this.classes.delete(c),contains:c=>this.classes.has(c)};
  setAttribute(k,v){this.attrs[k]=v;} removeAttribute(k){delete this.attrs[k];if(k==='src')this.src='';}
}
// phone-std 8e: the next film is kept as bytes (fetched); the press puts it into the element. asked: every fetch; bytes: whether they arrive.
function fixture({ready = true,reject = false,hang = false,random,wide = ()=>false,prefetch = ()=>{},skipButton,frame,bytes = true}={}) {
  const video = new Element(), overlay = new Element(), status = new Element(), body = new Element();
  let loads=0,plays=0;const asked=[],idles=[];
  const fetchImpl=(url,init)=>{asked.push([url,init.priority]);return Promise.resolve({ok:bytes,status:bytes?200:404,blob:async()=>new Blob([url])});};
  Object.assign(video,{readyState:ready?4:0,currentTime:0,paused:true,src:'',
    load(){if(this.src)loads++;}, pause(){this.paused=true;}, play(){plays++;this.paused=false;return reject?Promise.reject(Error('NotAllowedError')):hang?new Promise(()=>{}):Promise.resolve();}});
  const media=createHeimdallMedia({video,overlay,status,body,createImage:()=>({}),wide,
    timing:{login:10,readiness:15,load:40,playback:50,unused:30},prefetch,fetchImpl,idle:fn=>idles.push(fn),turn:()=>{},covered:()=>false,...(random?{random}:{}),...(skipButton?{skipButton}:{}),...(frame?{frame,cancelFrame:()=>{}}:{})});
  return {media,video,overlay,status,body,loads:()=>loads,plays:()=>plays,asked,idle:()=>{for(const fn of idles.splice(0))fn();}};
}
test('one preload identity: repeated opens fetch the film once, and its element stays empty (no decoder) until the press',async()=>{
  const f=fixture();assert.equal(f.media.state,'NOT_REQUESTED');
  await Promise.all([f.media.preload(),f.media.preload('high'),f.media.preload()]);
  assert.equal(f.asked.length,1);assert.ok(videoUrls.includes(f.asked[0][0]));assert.equal(f.media.state,'READY');
  assert.deepEqual([f.loads(),f.video.src],[0,'']);f.media.dispose();
});
test('ending draw covers all three and never repeats the previous ending',()=>{
  assert.deepEqual(HEIMDALL_ENDINGS,['stern','wave','salute']);
  assert.deepEqual([0,0.5,0.99].map(r=>pickHeimdallEnding(()=>r)),['stern','wave','salute']);
  for(const prev of HEIMDALL_ENDINGS) for(const r of [0,0.5,0.99]) assert.notEqual(pickHeimdallEnding(()=>r,prev),prev);
});
test('each teleport draws a fresh ending; reopening without a teleport keeps the loaded film',async()=>{
  const f=fixture({random:()=>0});
  await f.media.preload();await f.media.preload();assert.equal(f.asked.length,1);
  assert.equal(f.asked[0][0],HEIMDALL_ASSETS.videos.stern.url);assert.equal(f.overlay.dataset.mediaEnding,'stern');
  const p=f.media.play({name:'吉芬'});await tick(1);assert.match(f.video.src,/^blob:/,'the kept bytes, not the network');
  f.video.dispatchEvent(new Event('ended'));await p;assert.equal(f.video.src,'','the film goes out as soon as it ends');f.media.stop();
  assert.equal(f.media.state,'NOT_REQUESTED');f.idle();await tick(1);
  assert.deepEqual(f.asked.map(a=>a[0]),[HEIMDALL_ASSETS.videos.stern.url,HEIMDALL_ASSETS.videos.wave.url]);assert.equal(f.media.state,'READY');f.media.dispose();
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
  assert.equal(d.asked[0][0],HEIMDALL_ASSETS.wideVideos.wave.url);assert.equal(d.overlay.dataset.mediaLayout,'wide');d.media.dispose();
  const m=fixture({random:()=>0.5});await m.media.preload();
  assert.equal(m.asked[0][0],HEIMDALL_ASSETS.videos.wave.url);assert.equal(m.overlay.dataset.mediaLayout,'portrait');m.media.dispose();
  for(const e of HEIMDALL_ENDINGS) assert.notEqual(HEIMDALL_ASSETS.wideVideos[e].url,HEIMDALL_ASSETS.videos[e].url);
});
test('normal stable login defers preload; data saver and weak connections defer',async()=>{
  for(const connection of [{saveData:true},{effectiveType:'2g'},{effectiveType:'3g'}]) assert.equal(deferHeimdallPreload(connection),true);
  const f=fixture();f.media.scheduleLogin({saveData:true});await tick(15);assert.equal(f.asked.length,0);
  f.media.scheduleLogin({});f.media.scheduleLogin({});await tick(15);assert.equal(f.asked.length,1);assert.equal(f.loads(),0,'bytes only');f.media.dispose();
});
// 12/06 asset-speed: after login a phone also caches the two portrait endings the element is not loading, at idle, low priority.
test('login prefetches the other two portrait films at idle and low priority; desktop, data saver and hidden pages do not',async()=>{
  const asked=[],idles=[];
  const prefetch=except=>prefetchHeimdallFilms(except,{idle:fn=>idles.push(fn),
    fetchImpl:(url,init)=>{asked.push([url,init.priority]);return Promise.resolve({arrayBuffer:async()=>new ArrayBuffer(0)});}});
  const f=fixture({random:()=>0.5,prefetch});f.media.scheduleLogin({});await tick(15);
  assert.deepEqual(f.asked,[[HEIMDALL_ASSETS.videos.wave.url,'low']]);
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
  const f=fixture();f.media.scheduleLogin({},()=>false);await tick(15);assert.equal(f.asked.length,0);f.media.dispose();
});
test('not-ready tolerance resolves fallback, late canplay does not restart playback',async()=>{
  const f=fixture({ready:false});await f.media.play({name:'吉芬'});
  assert.equal(f.overlay.dataset.presentation,'waiting');assert.equal(f.plays(),0);
  f.video.dispatchEvent(new Event('canplay'));await tick(1);assert.equal(f.plays(),0);f.media.dispose();
});
test('404/decode error produces terminal failure without repeated download',async()=>{
  const f=fixture({ready:false,bytes:false});await f.media.preload();assert.equal(f.media.state,'FAILED','404: no bytes');
  const p=f.media.play({mapId:'geffen'});assert.ok(videoUrls.includes(f.video.src),'no bytes in hand: the element asks for the file itself');
  f.video.dispatchEvent(new Event('error'));assert.equal(await p,'fallback');assert.deepEqual([f.loads(),f.plays(),f.video.src],[1,0,'']);f.media.dispose();
});
test('play rejection resolves fallback, not gameplay error',async()=>{
  const f=fixture({reject:true});assert.equal(await f.media.play({mapId:'geffen'}),'fallback');
  assert.equal(f.overlay.dataset.presentation,'waiting');f.media.dispose();
});
test('stalled play promise has bounded fallback',async()=>{
  const f=fixture({hang:true});assert.equal(await f.media.play({mapId:'geffen'}),'fallback');f.media.dispose();
});
test('unlock puts the film in inside the press, silent and hidden, and does not rewind an accepted playing film',async()=>{
  const f=fixture();await f.media.preload();f.overlay.classList.add('hidden');f.media.unlock();
  assert.match(f.video.src,/^blob:/);assert.equal(f.plays(),1,'in the same task as the press (iOS)');assert.equal(f.video.muted,true);assert.equal(f.overlay.classList.contains('hidden'),true);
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
