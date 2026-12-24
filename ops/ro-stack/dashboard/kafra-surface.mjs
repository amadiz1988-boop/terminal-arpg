import {registerServiceEntry} from './service-entry.mjs';
import {KafraController,kafraReasonMessage,itemLabel} from './kafra-ui.mjs';
import {create,openSurface,closeSurface,roWindow,itemIcon,displayItem,quantityDialog,forgeSoundToggle} from './krm-frozen-shared.mjs';
import {KAFRA_ROTATION_STORAGE_KEY,resolveKafraTheme,takeKafraImage,takeKafraFilm,isKafraFilmTheme} from './kafra-themes.mjs';
import {kafraFilm} from './kafra-film.mjs';

const categories=[['item','消耗'],['cash','商城'],['armor','防具'],['weapon','武器'],['costume','服飾'],['throwable','投擲'],['card','卡片'],['etc','其他']];
function category(row){
  const item=window.roAssetResolver?.resolveItemAsset(row);
  if(item?.category==='costume')return 'costume';
  return ({Healing:'item',Usable:'item',DelayConsume:'item',Cash:'cash',Weapon:'weapon',Armor:'armor',Ammo:'throwable',Card:'card'})[item?.type]||'etc';
}
const readPreference=key=>{try{return localStorage.getItem(key);}catch{return null;}};
const savePreference=(key,value)=>{try{localStorage.setItem(key,value);}catch{/* Art preferences never block storage. */}};
export function resizeKafraBag(scene, frame) {
  const grip=create('div','kafra-bag-resize');
  grip.tabIndex=0;grip.setAttribute('role','separator');grip.setAttribute('aria-orientation','horizontal');
  grip.setAttribute('aria-label','道具欄高度，向上拖曳加高');grip.title='向上拖曳加高道具欄';frame.append(grip);
  let drag=null,height=220;
  const limits=()=>{
    const rect=scene.getBoundingClientRect();
    const nav=document.querySelector('#game > nav.tabs');
    const edge=nav&&getComputedStyle(nav).position==='fixed'?nav.getBoundingClientRect().top:window.innerHeight;
    const bottom=Math.min(rect.bottom-8,edge-8);
    const top=Math.max(rect.top+8,8);
    // Keep the bag inside the visible part of its scene, including after focus scroll.
    const max=Math.max(0,Math.min(scene.clientHeight-16,bottom-top));
    frame.style.bottom=`${Math.max(8,rect.bottom-bottom)}px`;scene.style.setProperty('--kafra-bag-bottom',frame.style.bottom); // phones: the storage window ends above the bag's default height
    return {min:Math.min(220,max),max};
  };
  const apply=value=>{
    const {min,max}=limits();height=Math.max(min,Math.min(max,value));
    scene.style.setProperty('--kafra-bag-height',`${height}px`);
    for(const [name,value] of Object.entries({min,max,now:Math.round(height)}))grip.setAttribute(`aria-value${name}`,String(value));
  };
  grip.addEventListener('pointerdown',event=>{
    if(event.button!==0||!event.isPrimary)return;
    drag={id:event.pointerId,y:event.clientY,height:frame.getBoundingClientRect().height};
    grip.setPointerCapture(event.pointerId);event.preventDefault();
  });
  grip.addEventListener('pointermove',event=>{if(drag?.id===event.pointerId)apply(drag.height+drag.y-event.clientY);});
  const stop=event=>{if(drag?.id===event.pointerId)drag=null;};
  grip.addEventListener('pointerup',stop);grip.addEventListener('pointercancel',stop);grip.addEventListener('lostpointercapture',stop);
  grip.addEventListener('keydown',event=>{
    if(!['ArrowUp','ArrowDown','Home','End'].includes(event.key))return;
    event.preventDefault();const {min,max}=limits();
    apply(event.key==='Home'?min:event.key==='End'?max:height+(event.key==='ArrowUp'?47:-47));
  });
  const refresh=()=>{if(scene.isConnected)apply(height);};
  const observer=new ResizeObserver(refresh);observer.observe(scene);
  window.addEventListener('scroll',refresh,{passive:true});
  window.addEventListener('resize',refresh);
  return ()=>{drag=null;observer.disconnect();window.removeEventListener('scroll',refresh);window.removeEventListener('resize',refresh);};
}
// New composition authorized by the user on 2026-09-28. Historical candidate
// assets are reused; this file does not claim an earlier UI approval.
export function kafraSurface(controller,manifest){
  const scene=create('div','town-service-scene kafra-scene');
  // One Storage presentation for everyone (the manifest default); no theme picker.
  const theme=resolveKafraTheme(manifest,null);
  let rotation;try{rotation=JSON.parse(readPreference(KAFRA_ROTATION_STORAGE_KEY));}catch{rotation=null;}
  let film=null;
  if(isKafraFilmTheme(manifest,theme)){
    // A different costume on every open; the shock segment plays on entry.
    const pick=takeKafraFilm(manifest,theme,rotation);
    film=kafraFilm(pick,scene);scene.classList.add('kafra-film-scene');scene.dataset.kafraImage=`${pick.theme}/${pick.film.id}`;
    // Phones show the film only at the top; a blurred still of the same costume
    // fills the rest so the glass panels have warm light to show through.
    const filmBackdrop=create('img','kafra-film-backdrop');filmBackdrop.alt='';filmBackdrop.src=pick.posterUrl;
    scene.append(filmBackdrop,film,forgeSoundToggle(film.sound,'卡普拉音效'));
    rotation=pick.rotation;savePreference(KAFRA_ROTATION_STORAGE_KEY,JSON.stringify(rotation));
  }
  const backdrop=create('img','kafra-backdrop'),art=create('img','kafra-art');backdrop.alt='';art.alt='卡普拉服務人員';
  if(!film)scene.append(backdrop,art);
  const setArt=()=>{
    if(film)return;
    const pick=takeKafraImage(manifest,theme,rotation);if(!pick)return;
    backdrop.src=art.src=pick.url;scene.dataset.kafraImage=`${pick.theme}/${pick.image.file}`;
    rotation=pick.rotation;savePreference(KAFRA_ROTATION_STORAGE_KEY,JSON.stringify(rotation));
  };
  setArt();

  const frame=roWindow('卡普拉倉庫',''),bagFrame=roWindow('道具欄','存入倉庫');frame.classList.add('town-service-storage-window');bagFrame.classList.add('town-service-bag-window');
  const body=create('div','town-service-storage-body'),categoryTabs=create('div','town-service-storage-tabs'),list=create('div','town-service-storage-list');categoryTabs.setAttribute('role','tablist');categoryTabs.setAttribute('aria-label','倉庫物品分類');
  const grid=create('div','town-service-bag-grid'),bagFoot=create('div','town-service-foot');
  const foot=create('div','town-service-foot'),count=create('span'),refresh=create('button','','更新');refresh.type='button';foot.append(count,refresh);
  const notice=create('p','town-service-notice');notice.id='kafraStatus';notice.setAttribute('role','status');notice.setAttribute('aria-live','polite');
  const check=create('button','','檢查交易結果');check.type='button';check.hidden=true;check.className='kafra-check';
  // G8L-287 A: per-storage usage of the main + extension storages; stays hidden while Native exports no extension storage.
  const breakdown=create('p','kafra-storage-breakdown');
  // The bag window sits on top of the storage window on phones: the status and its check button live in the bag, where nothing covers them.
  body.append(categoryTabs,list);frame.append(body,breakdown,foot);bagFrame.append(notice,check,grid,bagFoot);scene.append(frame,bagFrame);
  const disposeResize=resizeKafraBag(scene,bagFrame);
  let selectedCategory='item',active=true,lastReceipt=controller.state==='CONFIRMED'?controller.detail?.commandId:null;
  const blocked=()=>controller.busy||Boolean(controller.pending)||Boolean(controller.staleSnapshot)||!controller.snapshot?.available||!controller.snapshot?.consistent||controller.state==='UNCERTAIN';
  const transfer=(row,operation,from='')=>{
    if(blocked())return;
    const verb=operation==='DEPOSIT'?'存入':'領出',item=displayItem(row);
    quantityDialog(scene,verb,item,amount=>{
      if(blocked())return;
      // Pass the original row, including its full identity and exact index.
      // The controller owns generations, idempotency, receipt and readback.
      void controller.submit(row,operation,amount).catch(error=>{if(active)notice.textContent=kafraReasonMessage(error.message);});
    });
    const dialog=scene.querySelector('.town-service-quantity-body');
    const details=create('small','kafra-item-details',`${from?`${from}｜`:''}${itemLabel({...row,name:item.name})}`);dialog.append(details);
  };
  // G8L-211 F1 (Native #384): an extension storage's row withdraws like a main storage row (same transfer() and quantity
  // dialog); the controller names its storId and generation. Nothing deposits into an extension storage.
  const extensionRows=(extensions,disabled)=>extensions.flatMap(ext=>ext.storage.filter(row=>category(row)===selectedCategory).map(row=>{
    const item=displayItem(row),line=create('button','town-service-storage-row'),tag=create('small','kafra-ext-tag',`擴${ext.storId}`),name=`${item.refine?`+${item.refine} `:''}${item.name}`;
    line.type='button';line.disabled=disabled||!ext.available;line.dataset.index=String(row.storageIndex);line.dataset.operation='WITHDRAW';line.dataset.storId=String(ext.storId);
    line.title=`擴充倉 ${ext.storId}｜${itemLabel({...row,name:item.name})}`;line.setAttribute('aria-label',`領出 ${name}，擴充倉 ${ext.storId} 格 ${row.storageIndex}`);tag.setAttribute('aria-hidden','true');
    line.append(itemIcon(item),create('span','town-service-storage-name',name),tag,create('b','',String(row.amount)));line.addEventListener('click',()=>transfer(row,'WITHDRAW',`擴充倉 ${ext.storId}`));return line;
  }));
  const paint=()=>{
    const snapshot=controller.snapshot,disabled=blocked(),reading=controller.state==='IDLE'&&controller.busy;
    const extensions=(snapshot?.consistent&&snapshot.extensions)||[],storages=[snapshot,...extensions];
    const needsSnapshot=!snapshot?.consistent,needsCheck=needsSnapshot||Boolean(controller.staleSnapshot);
    for(const tab of categoryTabs.children)tab.setAttribute('aria-selected',String(tab.dataset.category===selectedCategory));
    const rows=(snapshot?.consistent?snapshot.storage:[])||[];
    list.replaceChildren(...rows.filter(row=>category(row)===selectedCategory).map(row=>{
      const item=displayItem(row),button=create('button','town-service-storage-row');button.type='button';button.disabled=disabled;button.dataset.index=String(row.storageIndex);button.dataset.operation='WITHDRAW';
      button.title=itemLabel({...row,name:item.name});button.setAttribute('aria-label',`領出 ${item.refine?`+${item.refine} `:''}${item.name}，倉庫格 ${row.storageIndex}`);
      button.append(itemIcon(item),create('span','town-service-storage-name',`${item.refine?`+${item.refine} `:''}${item.name}`),create('b','',String(row.amount)));button.addEventListener('click',()=>transfer(row,'WITHDRAW'));return button;
    }),...extensionRows(extensions,disabled));
    if(!list.children.length)list.append(create('span','town-service-empty',needsSnapshot?(reading?'讀取中':'尚無可顯示的倉庫資料，請核對'):'此分類沒有道具'));
    const inventory=(snapshot?.consistent?snapshot.inventory:[])||[];
    grid.replaceChildren(...inventory.map(row=>{
      const item=displayItem(row),button=create('button','town-service-slot');button.type='button';button.disabled=disabled;button.dataset.index=String(row.inventoryIndex);button.dataset.operation='DEPOSIT';
      button.title=itemLabel({...row,name:item.name});button.setAttribute('aria-label',`存入 ${item.refine?`+${item.refine} `:''}${item.name}，背包格 ${row.inventoryIndex}`);
      button.append(itemIcon(item),create('b','',row.amount>1?String(row.amount):''));button.addEventListener('click',()=>transfer(row,'DEPOSIT'));return button;
    }));
    count.textContent=needsSnapshot?(reading?'讀取中':'倉庫資料尚未核對'):`數量 ${storages.reduce((n,s)=>n+s.usedSlots,0)} / ${storages.reduce((n,s)=>n+s.capacity,0)}`;
    breakdown.hidden=needsSnapshot||!extensions.length;
    breakdown.textContent=breakdown.hidden?'':[`主倉 ${snapshot.usedSlots}/${snapshot.capacity}`,...extensions.map(e=>`擴充倉 ${e.storId} ${e.usedSlots}/${e.capacity}`)].join('・');
    bagFoot.textContent=needsSnapshot?(reading?'讀取中':'道具資料尚未核對'):`道具 ${inventory.length} 種 · 點選後輸入數量`;
    refresh.textContent=needsCheck?'核對':'更新';
    refresh.disabled=controller.busy||Boolean(controller.pending);check.hidden=!controller.pending;check.disabled=controller.busy;
  };
  categories.forEach(([id,label])=>{
    // Drawn category tabs in the shared glass style (replaces the RO tab bitmaps).
    const tab=create('button','',label);tab.type='button';tab.dataset.category=id;tab.title=label;tab.setAttribute('role','tab');tab.setAttribute('aria-label',label);
    tab.addEventListener('click',()=>{selectedCategory=id;paint();});categoryTabs.append(tab);
  });
  const states={IDLE:'讀取中',READY:'點選物品，選擇存入或領出的數量',SUBMITTING:'送出中',WAITING_CONFIRMATION:'等待伺服器確認與資料更新',CONFIRMED:'交易已確認，背包與倉庫已更新',REJECTED:'交易遭拒絕',UNCERTAIN:'結果待確認，請檢查同一筆交易',CHECKING:'結果確認中',CLOSED:'交易已結案'};
  const revealAboveNavigation=()=>{
    if(!active||!scene.isConnected)return;
    const nav=document.querySelector('#game > nav.tabs');
    if(!nav||getComputedStyle(nav).position!=='fixed')return;
    const overlap=scene.getBoundingClientRect().bottom-nav.getBoundingClientRect().top+8;
    if(overlap>0)window.scrollBy({top:overlap,behavior:'instant'});
  };
  scene.render=(state,snapshot,detail)=>{
    if(!active)return;scene.dataset.state=state;
    if(film&&state==='CONFIRMED'&&detail?.commandId&&lastReceipt!==detail.commandId){lastReceipt=detail.commandId;film.kafraShock();}
    notice.textContent=states[state]||'';
    if(typeof detail==='string')notice.textContent+=`：${kafraReasonMessage(detail)}`;
    if(snapshot?.reason&&!['REJECTED','UNCERTAIN','CHECKING','CLOSED'].includes(state))notice.textContent=kafraReasonMessage(snapshot.reason);
    if(!controller.pending&&!(state==='IDLE'&&controller.busy)){
      if(controller.staleSnapshot)notice.textContent=`${kafraReasonMessage(controller.staleSnapshot.reason)}${state==='UNCERTAIN'&&typeof detail==='string'?`；${kafraReasonMessage(detail)}`:''}`;
      else if(!snapshot?.consistent)notice.textContent=`${typeof detail==='string'?`${kafraReasonMessage(detail)}；`:''}背包與倉庫資料尚未核對，請按「核對」`;
    }
    paint();
    if(['READY','CONFIRMED','REJECTED','UNCERTAIN','CLOSED'].includes(state))requestAnimationFrame(revealAboveNavigation);
  };
  refresh.addEventListener('click',()=>void controller.open());check.addEventListener('click',()=>void controller.check());
  scene.dispose=()=>{active=false;disposeResize();};scene.render(controller.state,controller.snapshot,controller.detail);return scene;
}

export function mountKafra(){
  const tab=document.querySelector('[data-tab="kafra"]');if(!tab)return;let scene;
  const controller=new KafraController({update:(state,snapshot,detail)=>{if(scene?.isConnected)scene.render(state,snapshot,detail);}});
  // Fetch only presentation metadata; all transactional data comes from /api/kafra.
  const manifest=globalThis.CommandTracking.boundedAsset(async signal=>{
    const response=await fetch('/kafra-themes-manifest.json',{signal});signal.throwIfAborted();
    if(!response.ok)throw Error('卡普拉素材清單讀取失敗');
    const data=await response.json();signal.throwIfAborted();return data;
  });
  // Metadata may finish before a window opens; retain the failure for mount without an unhandled rejection.
  void manifest.catch(()=>{});
  registerServiceEntry('KAFRA', {preview:true,close:()=>{controller.detach();closeSurface();scene=null;}, mount:async({host,snapshot,isCurrent,pending=false})=>{
    const data=await manifest;
    if(!isCurrent())return;
    controller.snapshot=snapshot;scene=kafraSurface(controller,data);openSurface(scene,host);
    const activate=fresh=>{controller.snapshot=fresh;scene.render(controller.state,fresh,controller.detail);void controller.open();};
    if(pending)return activate;activate(snapshot);
  }});
}
