const RANDOM_KEY='ghost-island.lobby-rumarin.random.v1', LAST_KEY=RANDOM_KEY+'.last', MODE_KEY='ghost-island.lobby-rumarin.mode.v1', FIXED_KEY=MODE_KEY+'.fixed';
export function guideWantsPlayback() {
  try {
    const mode=localStorage.getItem(MODE_KEY);
    return mode==='fixed'||mode==='random'||(mode===null&&localStorage.getItem(RANDOM_KEY)==='1');
  } catch { return false; }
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

export function mountRumarinGuide({menu, panel, clips = [], catalog = null, hubOrigin, searchTerms, storage, random = Math.random, notify = () => {}, onPrepare = () => {}, onShow = () => {}}) {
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
  const list = document.createElement('details');
  list.dataset.rumarinCatalog = '';
  const title = document.createElement('summary');
  title.textContent = '乳瑪林指南';
  const status = document.createElement('p'); status.setAttribute('role','status');
  list.append(title,status);

  const stage = document.createElement('div');
  stage.dataset.rumarinGuide = '';
  Object.assign(stage.style,{position:'fixed',inset:'0',zIndex:'2',pointerEvents:'none'});
  panel.append(stage);
  const close = button('返回原展示',()=>{save(MODE_KEY,'original');toggle.checked=false;stop();});
  Object.assign(close.style,{position:'absolute',right:'1rem',bottom:'max(1rem, env(safe-area-inset-bottom))',pointerEvents:'auto',zIndex:'1'});
  close.hidden=true;
  stage.append(close);
  function release(entry) {
    if (!entry) return;
    clearTimeout(entry.timer);
    if (entry.frame !== undefined) entry.video.cancelVideoFrameCallback?.(entry.frame);
    entry.video.pause(); entry.video.removeAttribute('src'); entry.video.load(); entry.video.remove();
  }
  function stop(notifyHost = true) {
    const was = Boolean(active);
    release(pending);release(active);active=pending=null;close.hidden=true;status.textContent='';
    if (was && notifyHost) onShow(false);
  }
  async function play(clip, fixed = false) {
    release(pending);release(active);pending=active=null;
    onPrepare();
    const video = document.createElement('video'), entry = { video, id: clip.id };
    pending=entry;
    video.preload='none';video.muted=true;video.playsInline=true;video.loop=true;
    Object.assign(video.style,{position:'absolute',inset:'0',width:'100%',height:'100%',objectFit:'contain',background:'#10131b',visibility:'hidden'});
    stage.prepend(video);
    status.textContent='讀取首幀中';
    const fail=()=>{
      if (pending!==entry&&active!==entry) return;
      const hadActive=Boolean(active);stop();if(!hadActive)onShow(false);status.textContent='影片無法播放，已回原展示';notify(status.textContent);
    };
    const shown=()=>{
      if(pending!==entry)return;
      clearTimeout(entry.timer);release(active);active=entry;pending=null;
      video.style.visibility='visible';close.hidden=false;status.textContent='播放中';save(LAST_KEY,clip.id);if(fixed){save(FIXED_KEY,clip.id);save(MODE_KEY,'fixed');toggle.checked=false;}onShow(true);
    };
    video.addEventListener('error',fail,{once:true});
    video.addEventListener('ended',fail,{once:true});
    video.addEventListener('playing',()=>{
      if (video.requestVideoFrameCallback) entry.frame=video.requestVideoFrameCallback(shown);
      else if(video.readyState>=2) shown();
    },{once:true});
    let stalled;
    video.addEventListener('waiting',()=>{if(active===entry){clearTimeout(stalled);stalled=setTimeout(fail,8000);entry.timer=stalled;}});
    video.addEventListener('playing',()=>clearTimeout(stalled));
    entry.timer=setTimeout(fail,8000);
    video.src=clip.src;
    try{await video.play();}catch{fail();}
  }

  const choices=document.createElement('div'), search=document.createElement('input'), scope=document.createElement('p');
  search.type='search'; search.placeholder='搜尋作品或角色';search.setAttribute('aria-label','搜尋作品或角色');
  scope.setAttribute('role','status');
  Object.assign(list.style,{padding:'.6rem',background:'rgba(25,32,49,.78)',borderRadius:'.7rem',backdropFilter:'blur(12px)',width:'100%',boxSizing:'border-box'});
  Object.assign(search.style,{width:'100%',boxSizing:'border-box',minHeight:'44px'});
  Object.assign(choices.style,{maxHeight:'min(42dvh,20rem)',overflowY:'auto',overscrollBehavior:'contain'});
  list.append(search,scope);
  const mode=document.createElement('label'), toggle=document.createElement('input');
  toggle.type='checkbox'; toggle.checked=(get(MODE_KEY)??(get(RANDOM_KEY)==='1'?'random':'original'))==='random';
  toggle.addEventListener('change',()=>{save(RANDOM_KEY,toggle.checked?'1':'0');save(MODE_KEY,toggle.checked?'random':get(FIXED_KEY)?'fixed':'original');});
  mode.append(toggle,' 隨機播放（下次進大廳）');
  list.append(mode,choices);
  const norm=s=>String(s).normalize('NFKC').toLowerCase().replace(/[\s_\p{P}\p{S}]+/gu,'');
  const match=(q,s)=>q===s||(q.length>=(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(q)?2:4)&&s.includes(q));
  function rows(nodes,pick,label,back,where,page=0){
    const start=page*16,count=nodes.length;
    scope.textContent=where+' · '+(count?(start+1)+'–'+Math.min(count,start+16)+'／'+count:'沒有符合結果');
    choices.replaceChildren(...(back?[button('返回',back)]:[]),
      ...nodes.slice(start,start+16).map(node=>button(label(node),()=>pick(node))),
      ...(page?[button('上一頁',()=>rows(nodes,pick,label,back,where,page-1))]:[]),
      ...(start+16<count?[button('下一頁',()=>rows(nodes,pick,label,back,where,page+1))]:[]));
    choices.scrollTop=0;
  }
  function showCatalog(next, terms=searchTerms){
    searchTerms=terms;
    const works=hubWorks(next,hubOrigin);
    pool=works.length?works.flatMap(work=>work.subs.flatMap(sub=>sub.items)):localClips;
    if ((active&&!pool.some(c=>c.id===active.id))||(pending&&!pool.some(c=>c.id===pending.id))) stop();
    const publicSearch=searchTerms && globalThis.MzSearchCore?.prepare(
      works.map(w=>({...w,video:true})), {v:1,d:[],r:[]}, searchTerms);
    status.textContent=works.length||localClips.length?'':'尚未收到公開目錄';
    const top=()=>{
      const query=search.value?.trim()||'';
      const words=query.normalize('NFKC').split(/[\s_\p{P}\p{S}]+/u).map(norm).filter(Boolean);
      const where=query?'搜尋：'+query:'所有作品';
      if(!works.length)rows(localClips.filter(c=>words.every(q=>match(q,norm(c.title)))),clip=>void play(clip,true),c=>c.title,null,where);
      else{
        const ids=query&&publicSearch ? new Set(publicSearch(query).map(item=>item.id)) : null;
        const hits=works.map(w=>({...w,subs:w.subs.map(sub=>({...sub,items:ids?sub.items.filter(item=>ids.has(item.id)):
          words.every(q=>[w.name,sub.name].some(value=>match(q,norm(value))))?sub.items:[] })).filter(sub=>sub.items.length)})).filter(w=>w.subs.length);
        rows(hits,showWork,w=>w.name,null,where);
      }
    };
    const showWork=w=>rows(w.subs,sub=>showSub(sub,w),sub=>sub.name,top,w.name);
    const showSub=(sub,w)=>rows(sub.items,clip=>void play(clip,true),c=>c.title,()=>showWork(w),w.name+' › '+sub.name);
    search.oninput=top;top();
  }

  showCatalog(catalog);
  function enter() {
    if(elapsedEntry)return false;
    elapsedEntry=true;
    const mode=get(MODE_KEY)??(toggle.checked?'random':'original');
    const next=mode==='random'?chooseRandomGuide(pool,get(LAST_KEY),random):
      mode==='fixed'?pool.find(clip=>clip.id===get(FIXED_KEY)):null;
    if(!next)return false;
    void play(next);
    return true;
  }
  menu.append(list);
  return {enter,get showing(){return Boolean(active);},stop,updateCatalog:showCatalog,showCatalogError(){status.textContent='公開目錄暫時無法讀取，請重新進入大廳';},dispose(){stop(false);list.remove();stage.remove();}};
}

