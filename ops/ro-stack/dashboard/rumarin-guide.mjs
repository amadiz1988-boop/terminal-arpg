const RANDOM_KEY='ghost-island.lobby-rumarin.random.v1', LAST_KEY=RANDOM_KEY+'.last', MODE_KEY='ghost-island.lobby-rumarin.mode.v1', FIXED_KEY=MODE_KEY+'.fixed';
export function guideWantsRandom() {
  try {
    const mode=localStorage.getItem(MODE_KEY);
    return mode==='random'||(mode===null&&localStorage.getItem(RANDOM_KEY)==='1');
  } catch { return false; }
}
export function guideWantsPlayback() {
  try {
    const mode=localStorage.getItem(MODE_KEY);
    return mode==='fixed'||mode==='random'||(mode===null&&localStorage.getItem(RANDOM_KEY)==='1');
  } catch { return false; }
}
export function lastGuideClip() {
  try { return localStorage.getItem(LAST_KEY); } catch { return null; }
}
export function chooseRandomGuide(pool,last,random=Math.random) {
  if (!pool.length) return null;
  if (pool.length===1) return pool[0];
  const eligible=pool.filter(clip=>clip.id!==last);
  return eligible.length ? eligible[Math.floor(random()*eligible.length)] : null;
}
// The host passes only the Hub public snapshot. The source rechecks ACL at playback.
export function hubWorks(snapshot, origin) {
  if (!origin || !Array.isArray(snapshot?.works)) return [];
  const host = new URL(origin);
  if (host.protocol !== 'https:' || host.username || host.password || host.pathname !== '/' || host.search || host.hash)
    throw new Error('Invalid configured Hub origin');
  const seen = new Set(), works = [];
  for (const work of snapshot.works) {
    if (typeof work?.name !== 'string' || !Array.isArray(work.subs)) continue;
    const subs = [];
    for (const sub of work.subs) {
      if (typeof sub?.name !== 'string' || !Array.isArray(sub.items)) continue;
      const items = [];
      for (const item of sub.items) {
        if (typeof item?.id !== 'string' || !/^[a-f0-9]{16}$/.test(item.id) || seen.has(item.id)) continue;
        seen.add(item.id);
        const src = new URL('/api/mzpub',host);
        src.searchParams.set('id',item.id);
        src.searchParams.set('p','main');
        items.push({id:item.id,w:item.w,h:item.h,title:sub.name+' · '+(items.length+1),src:src.href});
      }
      if(items.length)subs.push({name:sub.name,items});
    }
    if(subs.length)works.push({name:work.name,subs});
  }
  return works;
}

// One paused video, retained across lobby mounts in this page.
export function createGuidePreparation() {
  let entry;
  function clear() {
    if (!entry) return;
    const {video, failed} = entry;
    entry = null;
    video.removeEventListener('error', failed);
    video.removeAttribute('src');
    video.load();
  }
  const matches = clip => entry && entry.id === clip?.id && entry.src === clip?.src;
  return {
    clear,
    get id() { return entry?.id; },
    prepare(clip) {
      if (matches(clip)) return;
      clear();
      if (!clip) return;
      const video = document.createElement('video');
      video.muted = true; video.playsInline = true; video.preload = 'auto';
      const failed = () => { if (entry?.video === video) clear(); };
      entry = {id:clip.id, src:clip.src, video, failed};
      video.addEventListener('error', failed);
      video.src = clip.src;
      video.load();
    },
    reconcile(pool) { if (entry && !pool.some(matches)) clear(); },
    take(clip) {
      if (!matches(clip)) return null;
      const {video, failed} = entry;
      entry = null;
      video.removeEventListener('error', failed);
      return video;
    }
  };
}

// Single-player fallback: copy the tail frame without reading cross-origin pixels.
function coverGuideLoop(video, signal) {
  if (!video.requestVideoFrameCallback || !video.cancelVideoFrameCallback) return;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let frame, overlay, last, fadeStart, enabled = true;
  function reset() {
    if (frame !== undefined) video.cancelVideoFrameCallback(frame);
    frame = undefined; overlay?.remove(); overlay = null; last = fadeStart = undefined;
  }
  const allowed = () => enabled && !signal.aborted && !reduced.matches && !document.hidden &&
    !video.paused && !video.seeking && video.isConnected && video.loop;
  function render(now, {mediaTime:t}) {
    frame = undefined;
    if (video.seeking && overlay) return;
    if (!allowed()) return reset();
    const duration = video.duration;
    const fade = duration < 3 ? .25 : .5;
    if (!Number.isFinite(duration) || duration <= fade * 2) return reset();
    try {
      if (overlay && last > duration - .35 && t < fade) fadeStart = t;
      if (overlay && fadeStart !== undefined) {
        const fraction = (t - fadeStart) / fade;
        if (fraction >= 1) { overlay.remove(); overlay = null; fadeStart = undefined; }
        else overlay.style.opacity = String(1 - fraction);
      } else if (t >= duration - .25 && video.videoWidth && video.videoHeight) {
        if (!overlay) {
          overlay = document.createElement('canvas');
          const ratio = Math.min(1, 1080 / Math.max(video.videoWidth, video.videoHeight));
          overlay.width = Math.max(1, Math.round(video.videoWidth * ratio));
          overlay.height = Math.max(1, Math.round(video.videoHeight * ratio));
          overlay.className = 'rumarin-tail-cover';
          overlay.style.opacity = '0';
          overlay.setAttribute('aria-hidden','true');
          video.after(overlay);
        }
        overlay.getContext('2d').drawImage(video,0,0,overlay.width,overlay.height);
        if (t >= duration - .1) overlay.style.opacity = '1';
      }
    } catch { enabled = false; return reset(); }
    last = t;
    if (overlay || duration - t <= .55) frame = video.requestVideoFrameCallback(render);
  }
  function arm() {
    if (frame === undefined && allowed() && (overlay || video.duration - video.currentTime <= .55)) {
      frame = video.requestVideoFrameCallback(render);
    }
  }
  for (const type of ['timeupdate','playing','seeked']) video.addEventListener(type,arm,{signal});
  for (const type of ['pause','error','emptied']) video.addEventListener(type,reset,{signal});
  video.addEventListener('seeking',()=>{
    const wrapped=overlay && last > video.duration-.35 && video.currentTime < .5;
    if (!wrapped) reset();
  },{signal});
  const visibility = () => { if (document.hidden || reduced.matches) reset(); else arm(); };
  document.addEventListener('visibilitychange',visibility,{signal});
  reduced.addEventListener('change',visibility,{signal});
  signal.addEventListener('abort',reset,{once:true});
  arm();
}

export function mountRumarinGuide({panel, onBack, preparation, clips = [], catalog = null, hubOrigin, searchTerms, storage, random = Math.random, notify = () => {}, onPrepare = () => {}, onShow = () => {}}) {
  const localClips = clips.filter(clip => typeof clip.id === 'string' &&
    typeof clip.title === 'string' && /^\/preview\/rumarin\/media\/[\w.-]+\.(mp4|webm)$/.test(clip.src));
  let pending, active, elapsedEntry=false;
  let pool=[];
  const get=key=>{try{return (storage === undefined ? globalThis.localStorage : storage)?.getItem(key);}catch{return null;}};
  const save=(key,value)=>{try{(storage === undefined ? globalThis.localStorage : storage)?.setItem(key,value);}catch{}};

  const button = (label, click) => {
    const node = document.createElement('button');
    node.type = 'button'; node.textContent = label; node.addEventListener('click', click);
    return node;
  };
  const list = document.createElement('section');
  list.dataset.rumarinCatalog = '';
  const header = document.createElement('header');
  const levelBack = button('‹ 上一層', () => back());
  const title = document.createElement('strong');
  title.textContent = '乳瑪林指南';
  header.append(levelBack, title);
  let back = onBack;
  const status = document.createElement('p'); status.setAttribute('role','status');
  list.append(header,status);

  const stage = document.createElement('div');
  stage.dataset.rumarinGuide = '';
  const progress=document.createElement('p');
  progress.className='rumarin-progress'; progress.setAttribute('role','status'); progress.hidden=true;
  panel.append(stage,progress);
  function release(entry) {
    if (!entry) return;
    clearTimeout(entry.timer); entry.events.abort();
    if (entry.frame !== undefined) entry.video.cancelVideoFrameCallback?.(entry.frame);
    entry.video.pause(); entry.video.removeAttribute('src'); entry.video.load(); entry.video.remove();
  }
  function stop(notifyHost = true) {
    const was = Boolean(active);
    release(pending);release(active);active=pending=null;progress.hidden=true;status.textContent='';
    if (was && notifyHost) onShow(false);
  }
  function prepareNext() {
    if (!toggle.checked) return;
    const last=active?.id ?? pending?.id ?? get(LAST_KEY);
    if (pool.some(clip=>clip.id===preparation.id && (pool.length===1 || clip.id!==last))) return;
    preparation.prepare(chooseRandomGuide(pool,last,random));
  }
  async function play(clip, fixed = false) {
    release(pending);release(active);pending=active=null;
    onPrepare();
    if (fixed) preparation.clear();
    const prepared = fixed ? null : preparation.take(clip);
    const video = prepared ?? document.createElement('video');
    const events = new AbortController(), {signal} = events;
    const entry = { video, id: clip.id, events };
    pending=entry;
    if (!prepared) video.preload='none';
    video.muted=true;video.playsInline=true;video.loop=true;
    video.style.visibility='hidden';
    stage.prepend(video);
    const updateProgress=()=>{
      if (pending!==entry) return;
      let end=0;
      for(let i=0;i<video.buffered.length && video.buffered.start(i)<=end;i++) end=video.buffered.end(i);
      const duration=video.duration;
      const text=Number.isFinite(duration)&&duration>0&&video.buffered.length
        ? '載入中 · 已緩衝 '+Math.min(100,Math.floor(end/duration*100))+'%' : '載入中';
      if (progress.textContent!==text) progress.textContent=text;
    };
    progress.hidden=false; updateProgress();
    for(const event of ['progress','loadedmetadata','durationchange','loadeddata','canplay']) {
      video.addEventListener(event,updateProgress,{signal});
    }
    const fail=()=>{
      if (pending!==entry&&active!==entry) return;
      preparation.clear();
      const hadActive=Boolean(active);stop();if(!hadActive)onShow(false);status.textContent='影片無法播放，已回原展示';notify(status.textContent);
    };
    const shown=()=>{
      if(pending!==entry)return;
      clearTimeout(entry.timer);release(active);active=entry;pending=null;
      video.style.visibility='visible';progress.hidden=true;status.textContent='播放中';coverGuideLoop(video,signal);save(LAST_KEY,clip.id);if(fixed){save(FIXED_KEY,clip.id);save(MODE_KEY,'fixed');toggle.checked=false;}onShow(true);prepareNext();
    };
    video.addEventListener('error',fail,{once:true,signal});
    video.addEventListener('ended',fail,{once:true,signal});
    video.addEventListener('playing',()=>{
      if (video.requestVideoFrameCallback) entry.frame=video.requestVideoFrameCallback(shown);
      else if(video.readyState>=2) shown();
    },{once:true,signal});
    let stalled;
    video.addEventListener('waiting',()=>{if(active===entry){clearTimeout(stalled);stalled=setTimeout(fail,8000);entry.timer=stalled;}},{signal});
    video.addEventListener('playing',()=>clearTimeout(stalled),{signal});
    entry.timer=setTimeout(fail,8000);
    if (!prepared) video.src=clip.src;
    try{await video.play();}catch{fail();}
  }

  const choices=document.createElement('div'), search=document.createElement('input'), scope=document.createElement('p');
  search.type='search'; search.placeholder='搜尋影片：角色或作品';search.setAttribute('aria-label','搜尋影片：角色或作品');
  scope.setAttribute('role','status');
  const toolbar=document.createElement('div');
  toolbar.className='rumarin-toolbar';
  toolbar.append(search);
  const mode=document.createElement('label'), toggle=document.createElement('input');
  toggle.type='checkbox'; toggle.checked=(get(MODE_KEY)??(get(RANDOM_KEY)==='1'?'random':'original'))==='random';
  toggle.addEventListener('change',()=>{save(RANDOM_KEY,toggle.checked?'1':'0');save(MODE_KEY,toggle.checked?'random':get(FIXED_KEY)?'fixed':'original');if(toggle.checked)prepareNext();else preparation.clear();});
  toggle.setAttribute('aria-label','隨機播放（下次進大廳）');
  mode.append(toggle,' 隨機');
  toolbar.append(mode);
  choices.className='rumarin-grid';
  const pages=document.createElement('div'); pages.className='rumarin-pages';
  list.append(toolbar,scope,choices,pages);
  const thumbnails=new Map(), requestedThumbs=new Map();
  const visibleThumbs=new IntersectionObserver(entries=>{
    for (const {target,isIntersecting} of entries) {
      if (!isIntersecting || !target.isConnected) continue;
      const url=thumbnails.get(target);
      if (url) {
        requestedThumbs.set(url,target);
        if (requestedThumbs.size>32) requestedThumbs.delete(requestedThumbs.keys().next().value);
        target.src=url;
      }
      visibleThumbs.unobserve(target);
      thumbnails.delete(target);
    }
  },{root:choices});
  function tile(node, label, pick) {
    const result=button('',()=>pick(node));
    result.className='rumarin-tile';
    const clip=node.subs?.[0]?.items[0] ?? node.items?.[0] ?? node;
    if (clip && /^[a-f0-9]{16}$/.test(clip.id) && hubOrigin) {
      const thumb=new URL('/api/mzpub',hubOrigin);
      thumb.searchParams.set('id',clip.id);
      thumb.searchParams.set('p','thumb');
      const cached=requestedThumbs.get(thumb.href);
      if (cached) {
        requestedThumbs.delete(thumb.href); requestedThumbs.set(thumb.href,cached);
        result.append(cached);
      } else {
        const img=document.createElement('img');
        img.alt=''; img.referrerPolicy='no-referrer'; img.decoding='async';
        img.addEventListener('error',()=>{img.style.visibility='hidden';},{once:true});
        result.append(img);
        thumbnails.set(img,thumb.href);
        visibleThumbs.observe(img);
      }
    }
    const text=document.createElement('span'); text.textContent=label(node);
    result.append(text);
    return result;
  }
  const norm=s=>String(s).normalize('NFKC').toLowerCase().replace(/[\s_\p{P}\p{S}]+/gu,'');
  const match=(q,s)=>q===s||(q.length>=(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(q)?2:4)&&s.includes(q));
  function renderPages(page,total,go) {
    if (!total) { pages.replaceChildren(); return; }
    const pageButton=(text,name,to,disabled=false)=>{
      const node=button(text,()=>go(to));
      node.setAttribute('aria-label',name);
      node.disabled=disabled;
      return node;
    };
    const firstMiddle=Math.max(1,Math.min(page-1,total-4));
    const middle=Array.from({length:Math.min(3,Math.max(0,total-2))},(_,i)=>firstMiddle+i);
    const numbers=total===1?[0]:[0,...middle,total-1];
    const count=document.createElement('span');
    count.textContent=(page+1)+' / '+total;
    count.setAttribute('aria-label','第 '+(page+1)+' 頁，共 '+total+' 頁');
    pages.replaceChildren(pageButton('‹','上一頁',page-1,page===0),
      ...numbers.map((number,i)=>{
        const node=pageButton(String(number+1),'第 '+(number+1)+' 頁',number);
        if(number===page) node.setAttribute('aria-current','page');
        if(i && number-numbers[i-1]>1) node.classList.add('rumarin-page-gap');
        return node;
      }),
      pageButton('›','下一頁',page+1,page===total-1),count);
  }
  function rows(nodes,pick,label,parent,where,page=0){
    const start=page*16,count=nodes.length;
    const go=next=>rows(nodes,pick,label,parent,where,next);
    const restore=()=>{
      const scroll=choices.scrollTop;
      return ()=>{ go(page); choices.scrollTop=scroll; };
    };
    scope.textContent=where+' · '+(count?(start+1)+'–'+Math.min(count,start+16)+'／'+count:'沒有符合結果');
    back = parent ?? onBack;
    visibleThumbs.disconnect(); thumbnails.clear();
    choices.replaceChildren(...nodes.slice(start,start+16).map(node=>tile(node,label,item=>pick(item,restore()))));
    renderPages(page,Math.ceil(count/16),go);
    choices.scrollTop=0;
  }
  function showCatalog(next, terms=searchTerms){
    searchTerms=terms;
    const works=hubWorks(next,hubOrigin);
    pool=works.length?works.flatMap(work=>work.subs.flatMap(sub=>sub.items)):localClips;
    preparation.reconcile(pool);
    if ((active&&!pool.some(c=>c.id===active.id))||(pending&&!pool.some(c=>c.id===pending.id))) stop();
    const publicSearch=searchTerms && globalThis.MzSearchCore?.prepare(
      works.map(w=>({...w,video:true})), {v:1,d:[],r:[],f:searchTerms.f}, searchTerms);
    status.textContent=works.length||localClips.length?'':'尚未收到公開目錄';
    const top=()=>{
      const query=search.value?.trim()||'';
      const words=query.normalize('NFKC').split(/[\s_\p{P}\p{S}]+/u).map(norm).filter(Boolean);
      const where=query?'搜尋：'+query:'所有作品';
      if(!works.length)rows(localClips.filter(c=>words.every(q=>match(q,norm(c.title)))),clip=>void play(clip,true),c=>c.title,null,where);
      else if(!query) rows(works,showWork,w=>w.name,null,where);
      else if(publicSearch){
        const hits=publicSearch(query);
        const summary=hits.total>hits.length?' · 共 '+hits.total+' 支，先列最相關的 '+hits.length+' 支':'';
        rows(hits,clip=>void play(clip,true),c=>c.cat+' › '+c.title,null,where+summary);
      } else {
        const hits=works.map(w=>({...w,subs:w.subs.map(sub=>({...sub,items:
          words.every(q=>[w.name,sub.name].some(value=>match(q,norm(value))))?sub.items:[] })).filter(sub=>sub.items.length)})).filter(w=>w.subs.length);
        rows(hits,showWork,w=>w.name,null,where);
      }
    };
    const showWork=(w,backToWorks)=>rows(w.subs,(sub,backToSubs)=>showSub(sub,w,backToSubs),sub=>sub.name,backToWorks,w.name);
    const showSub=(sub,w,backToSubs)=>rows(sub.items,clip=>void play(clip,true),c=>c.title,backToSubs,w.name+' › '+sub.name);
    search.oninput=top;top();
    if (toggle.checked) prepareNext();
  }

  if (catalog || localClips.length) showCatalog(catalog);
  function enter() {
    if(elapsedEntry)return false;
    elapsedEntry=true;
    const mode=get(MODE_KEY)??(toggle.checked?'random':'original');
    const next=mode==='random'?(pool.find(clip=>clip.id===preparation.id) ?? chooseRandomGuide(pool,get(LAST_KEY),random)):
      mode==='fixed'?pool.find(clip=>clip.id===get(FIXED_KEY)):null;
    if(!next)return false;
    void play(next);
    return true;
  }
  return {view:list,enter,waiting(show){progress.textContent='載入中';progress.hidden=!show;},get showing(){return Boolean(active);},get playing(){return Boolean(active||pending);},resumeOriginal(){preparation.clear();save(MODE_KEY,'original');toggle.checked=false;stop(false);},stop,updateCatalog:showCatalog,showCatalogError(){preparation.clear();status.textContent='公開目錄暫時無法讀取，請重新進入大廳';},dispose(){stop(false);visibleThumbs.disconnect();thumbnails.clear();requestedThumbs.clear();list.remove();stage.remove();progress.remove();}};
}

