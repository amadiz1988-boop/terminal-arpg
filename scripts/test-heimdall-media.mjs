import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeHuntDiag } from '../ops/ro-stack/dashboard/odin-hunt-diary.mjs';
import { createHeimdallMedia, wholeFilm, filmReel, filmTrip, deferHeimdallPreload, HEIMDALL_ASSETS, HEIMDALL_ENDINGS, HEIMDALL_CLOSEUP, HEIMDALL_TIMING,
  pickHeimdallEnding, closeupMix, createBackdropSync, prefetchHeimdallFilms, createFilmSkip, filmSkipReady } from '../ops/ro-stack/dashboard/heimdall-media.mjs';
const videoUrls = Object.values(HEIMDALL_ASSETS.videos).map(v => v.url);
const tick = ms => new Promise(r => setTimeout(r,ms));
class Element extends EventTarget {
  dataset = {}; attrs = {}; textContent = ''; classes = new Set();
  classList = {add: c=>this.classes.add(c),remove:c=>this.classes.delete(c),contains:c=>this.classes.has(c),toggle:(c,on)=>{if(on)this.classes.add(c);else this.classes.delete(c);}};
  style = {vars: {}, setProperty: (k,v)=>{this.style.vars[k]=v;}};
  setAttribute(k,v){this.attrs[k]=v;} removeAttribute(k){delete this[k];}
}
function fixture({ready = true,reject = false,hang = false,random,wide = ()=>false,prefetch = ()=>{},skipButton,frame,whole = async url=>url}={}) {
  const video = new Element(), overlay = new Element(), status = new Element(), body = new Element();
  let loads=0,plays=0;
  Object.assign(video,{readyState:ready?4:0,currentTime:0,paused:true,
    load(){if(this.src)loads++;}, pause(){this.paused=true;}, play(){plays++;this.paused=false;return reject?Promise.reject(Error('NotAllowedError')):hang?new Promise(()=>{}):Promise.resolve();}});
  const media=createHeimdallMedia({video,overlay,status,body,createImage:()=>({}),wide,whole,
    timing:{login:10,readiness:15,load:40,playback:50},prefetch,...(random?{random}:{}),...(skipButton?{skipButton}:{}),...(frame?{frame,cancelFrame:()=>{}}:{})});
  return {media,video,overlay,status,body,loads:()=>loads,plays:()=>plays};
}
test('one preload identity and repeated opens do not reload',async()=>{
  const asked=[],f=fixture({whole:async(url,{priority})=>{asked.push([url,priority]);return url;}});assert.equal(f.media.state,'NOT_REQUESTED');
  await Promise.all([f.media.preload(),f.media.preload('high'),f.media.preload()]);
  assert.equal(f.loads(),1);assert.equal(f.media.state,'READY');
  assert.ok(videoUrls.includes(f.video.src));assert.deepEqual(asked,[[f.video.src,'low']]);f.media.dispose();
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
// 使用者 12/29: the film always plays out. Pressed before it is all here, the real share is shown and then it plays.
test('pressed before the film is here: its real share on screen, then it plays; a film that never comes is the fallback',async()=>{
  let here,share;const f=fixture({whole:(url,{onShare})=>{share=onShare;return new Promise(ok=>{here=()=>ok(url);});}});
  const p=f.media.play({name:'吉芬'});share(12);await tick(25);
  assert.equal(f.status.textContent,'正在前往吉芬　12%');assert.equal(f.overlay.dataset.hold,'');assert.equal(f.overlay.style.vars['--travel-load'],'0.12');
  share(58);assert.equal(f.status.textContent,'正在前往吉芬　58%');assert.equal(f.plays(),0);assert.equal(f.overlay.dataset.presentation,'loading');
  f.video.readyState=0;here();await tick(1);assert.equal(f.status.textContent,'正在前往吉芬','all here, being opened: no share stands still');assert.equal(f.overlay.dataset.hold,undefined);
  f.video.dispatchEvent(new Event('canplay'));await tick(1);assert.equal(f.plays(),1);assert.equal(f.overlay.dataset.presentation,'playing');assert.equal(f.overlay.dataset.hold,undefined);assert.equal(f.status.classList.contains('hidden'),true);
  f.video.dispatchEvent(new Event('ended'));assert.equal(await p,'ended');f.media.stop();
  const q=f.media.play({name:'吉芬'});await tick(25);f.media.stop();here();assert.equal(await q,'cancelled');assert.equal(f.overlay.dataset.hold,undefined,'left while it was coming: no bar stays');f.media.dispose();
  const g=fixture({ready:false});await g.media.play({name:'吉芬'});assert.equal(g.overlay.dataset.presentation,'waiting');assert.equal(g.plays(),0);
  g.video.dispatchEvent(new Event('canplay'));await tick(1);assert.equal(g.plays(),0);g.media.dispose();
});
// The whole file is in memory before the element gets it; only silence ends the read, never a slow line.
test('whole film: every byte is read first, shares are real, a slow line is waited for, silence and an error are not; let go after it played',async t=>{
  t.mock.timers.enable({apis:['setTimeout']}); // the clock moves only when told: a busy machine is not silence
  const settle=async()=>{for(let i=0;i<20;i++)await new Promise(r=>setImmediate(r));},stall=8000;
  let line;const answer=(_,{signal})=>Promise.resolve(new Response(new ReadableStream({start(c){line=c;signal.addEventListener('abort',()=>c.error(signal.reason));}}),{headers:{'content-length':'400'}}));
  const shares=[],read=wholeFilm('/a.mp4',{stall,onShare:n=>shares.push(n),fetchImpl:answer});await settle();
  for(const n of [1,2,3,4]){t.mock.timers.tick(stall-1);line.enqueue(new Uint8Array(100).fill(n));await settle();}
  line.close();const src=await read;
  assert.match(src,/^blob:/);assert.deepEqual(shares,[25,50,75,99]);assert.equal((await (await fetch(src)).arrayBuffer()).byteLength,400);
  let gone=null;const silent=wholeFilm('/a.mp4',{stall,fetchImpl:answer}).catch(error=>{gone=error.name;});await settle();
  line.enqueue(new Uint8Array(100));await settle();t.mock.timers.tick(stall-1);await settle();assert.equal(gone,null,'not a moment early');
  t.mock.timers.tick(1);await silent;assert.equal(gone,'AbortError');
  await assert.rejects(wholeFilm('/a.mp4',{stall,fetchImpl:async()=>new Response('no',{status:404})}),/HTTP 404/);
  t.mock.timers.reset();
  const f=fixture({whole:async()=>src});const p=f.media.play({name:'吉芬'});await tick(1);assert.equal(f.video.src,src);f.video.dispatchEvent(new Event('ended'));await p;f.media.stop();
  assert.equal(f.video.src,undefined);await assert.rejects(fetch(src),undefined,'its memory is given back');f.media.dispose();
});
test('404/decode error: opening the map again does not download again, the press for a trip tries once more',async()=>{
  const f=fixture({ready:false});const p=f.media.preload();await tick(1);f.video.dispatchEvent(new Event('error'));await p;
  assert.equal(f.media.state,'FAILED');await f.media.preload();assert.equal(f.loads(),1);
  const q=f.media.play({mapId:'geffen'});await tick(1);assert.equal(f.loads(),2);f.video.dispatchEvent(new Event('error'));assert.equal(await q,'fallback');assert.equal(f.plays(),0);f.media.dispose();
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

// 中控 12/29 A: a download that stops cannot hold the trip: 8 s without a byte and it goes on without the film.
test('a film that stops coming is given up after the silence, not after its size; both entrances use 8 s',async()=>{
  assert.equal(HEIMDALL_TIMING.load,8000);
  const stuck=(_,{signal})=>Promise.resolve(new Response(new ReadableStream({start(c){c.enqueue(new Uint8Array(40));signal.addEventListener('abort',()=>c.error(signal.reason));}}),{headers:{'content-length':'100'}}));
  const f=fixture({whole:(url,options)=>wholeFilm(url,{...options,fetchImpl:stuck})});
  const p=f.media.play({name:'吉芬'});await tick(25);assert.equal(f.status.textContent,'正在前往吉芬　40%');
  assert.equal(await p,'fallback');assert.equal(f.overlay.dataset.hold,undefined);assert.equal(f.status.textContent,'正在前往吉芬','no share is left standing');assert.equal(f.plays(),0);f.media.dispose();
});
// 中控 12/29 B: an iPhone that refuses the copy in memory gets the film from its address, once; then the trip goes on.
test('refused by the element: once more from its own address, never a third time; what is counted is only how it went',async()=>{
  const {url}=HEIMDALL_ASSETS.videos.stern,run=async(bad,when)=>{
    const f=fixture({random:()=>0,ready:when==='play',whole:async()=>'blob:a'}),v=f.video,srcs=[];let error=null;Object.defineProperty(v,'error',{get:()=>error});
    const lose=()=>{error={code:4};v.dispatchEvent(new Event('error'));};
    v.load=()=>{error=null;if(!v.src)return;srcs.push(v.src);if(when==='load')setTimeout(()=>{if(bad(v.src))lose();else v.dispatchEvent(new Event('canplay'));},1);};
    v.play=()=>{if(bad(v.src)){lose();return Promise.reject(Error('NotSupportedError'));}setTimeout(()=>v.dispatchEvent(new Event('ended')),1);return Promise.resolve();};
    const result=await f.media.play({name:'吉芬'});f.media.stop();f.media.dispose();return [result,srcs];
  };
  for(const when of ['load','play']){
    assert.deepEqual(await run(()=>false,when),['ended',['blob:a']],when);
    const [ended,two]=await run(src=>src.startsWith('blob:'),when);assert.deepEqual([ended,two],['ended',['blob:a',url]],when);
    assert.deepEqual(await run(()=>true,when),['fallback',['blob:a',url]],when);
  }
  const counted=[],trip=async(results,error=null)=>{const v=Object.assign(new Element(),{error,load(){}}),reel=filmReel(v,async()=>'blob:a');await reel.put('/a');await filmTrip(reel,async()=>results.shift(),way=>counted.push(way));};
  await trip(['ended']);await trip(['failed','ended'],{code:4});await trip(['failed','failed'],{code:4});await trip(['failed']);await trip(['cancelled']);
  assert.deepEqual(counted,['blob','direct','none','none']);
  assert.deepEqual(normalizeHuntDiag({actionId:'immersive_hunt_diag',timestamp:1,rows:[{kind:'film',t:1,blob:3,direct:1,none:0,charName:'x'}]}).rows,[{kind:'film',t:1,blob:3,direct:1,none:0}]);
});
