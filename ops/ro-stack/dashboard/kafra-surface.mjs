import {registerServiceEntry} from './service-entry.mjs';
import {KafraController,reasons,itemLabel} from './kafra-ui.mjs';
import {create,openSurface,closeSurface,roWindow,itemIcon,displayItem,quantityDialog,forgeSoundToggle} from './krm-frozen-shared.mjs';
import {KAFRA_THEME_STORAGE_KEY,KAFRA_ROTATION_STORAGE_KEY,resolveKafraTheme,takeKafraImage,takeKafraFilm,isKafraFilmTheme,resetKafraRotation} from './kafra-themes.mjs';
import {kafraFilm} from './kafra-film.mjs';

const categories=[['item','消耗'],['cash','商城'],['armor','防具'],['weapon','武器'],['costume','服飾'],['throwable','投擲'],['card','卡片'],['etc','其他']];
function category(row){
  const item=window.roAssetResolver?.resolveItemAsset(row);
  if(item?.category==='costume')return 'costume';
  return ({Healing:'item',Usable:'item',DelayConsume:'item',Cash:'cash',Weapon:'weapon',Armor:'armor',Ammo:'throwable',Card:'card'})[item?.type]||'etc';
}
const readPreference=key=>{try{return localStorage.getItem(key);}catch{return null;}};
const savePreference=(key,value)=>{try{localStorage.setItem(key,value);}catch{/* Art preferences never block storage. */}};
function mountThemeSettings(manifest){
  const host=document.querySelector('#kafraThemeOptions');if(!host)return;
  let selected=resolveKafraTheme(manifest,readPreference(KAFRA_THEME_STORAGE_KEY));
  const labels={JENSEN:'黃仁勳',ORIGINAL:'原版',COMIC:'漫畫',KID:'童趣',MLF:'成熟'};
  const paint=()=>{for(const button of host.children){const on=button.dataset.theme===selected;button.setAttribute('aria-checked',String(on));button.classList.toggle('active',on);}};
  host.replaceChildren(...manifest.themes.map(theme=>{
    const button=create('button','',labels[theme.id]||theme.label);button.type='button';button.dataset.theme=theme.id;button.setAttribute('role','radio');
    button.addEventListener('click',()=>{
      if(selected!==theme.id){selected=theme.id;savePreference(KAFRA_THEME_STORAGE_KEY,selected);savePreference(KAFRA_ROTATION_STORAGE_KEY,JSON.stringify(resetKafraRotation(selected)));}paint();
    });return button;
  }));paint();
}

// New composition authorized by the user on 2026-09-28. Historical candidate
// assets are reused; this file does not claim an earlier UI approval.
export function kafraSurface(controller,manifest){
  const scene=create('div','town-service-scene kafra-scene');
  let theme=resolveKafraTheme(manifest,readPreference(KAFRA_THEME_STORAGE_KEY));
  let rotation;try{rotation=JSON.parse(readPreference(KAFRA_ROTATION_STORAGE_KEY));}catch{rotation=null;}
  let film=null;
  if(isKafraFilmTheme(manifest,theme)){
    // A different costume on every open; the shock segment plays on entry.
    const pick=takeKafraFilm(manifest,theme,rotation);
    film=kafraFilm(pick,scene);scene.classList.add('kafra-film-scene');scene.dataset.kafraImage=`${pick.theme}/${pick.film.id}`;
    scene.append(film,forgeSoundToggle(film.sound,'卡普拉音效'));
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
  body.append(categoryTabs,list);frame.append(body,foot,notice,check);bagFrame.append(grid,bagFoot);scene.append(frame,bagFrame);
  let selectedCategory='item',active=true,lastReceipt=controller.state==='CONFIRMED'?controller.detail?.commandId:null;
  const blocked=()=>controller.busy||Boolean(controller.pending)||!controller.snapshot?.available||!controller.snapshot?.consistent||controller.state==='UNCERTAIN';
  const transfer=(row,operation)=>{
    if(blocked())return;
    const verb=operation==='DEPOSIT'?'存入':'領出',item=displayItem(row);
    quantityDialog(scene,verb,item,amount=>{
      if(blocked())return;
      // Pass the original row, including its full identity and exact index.
      // The controller owns generations, idempotency, receipt and readback.
      void controller.submit(row,operation,amount).catch(error=>{if(active)notice.textContent=reasons[error.message]||error.message;});
    });
    const dialog=scene.querySelector('.town-service-quantity-body');
    const details=create('small','kafra-item-details',itemLabel({...row,name:item.name}));dialog.append(details);
  };
  const paint=()=>{
    const snapshot=controller.snapshot,disabled=blocked();
    const index=categories.findIndex(([id])=>id===selectedCategory);categoryTabs.style.backgroundImage=`url('${manifest.categoryTabs[index].url}')`;
    for(const tab of categoryTabs.children)tab.setAttribute('aria-selected',String(tab.dataset.category===selectedCategory));
    const rows=(snapshot?.consistent?snapshot.storage:[])||[];
    list.replaceChildren(...rows.filter(row=>category(row)===selectedCategory).map(row=>{
      const item=displayItem(row),button=create('button','town-service-storage-row');button.type='button';button.disabled=disabled;button.dataset.index=String(row.storageIndex);button.dataset.operation='WITHDRAW';
      button.title=itemLabel({...row,name:item.name});button.setAttribute('aria-label',`領出 ${item.refine?`+${item.refine} `:''}${item.name}，倉庫格 ${row.storageIndex}`);
      button.append(itemIcon(item),create('span','town-service-storage-name',`${item.refine?`+${item.refine} `:''}${item.name}`),create('b','',String(row.amount)));button.addEventListener('click',()=>transfer(row,'WITHDRAW'));return button;
    }));
    if(!list.children.length)list.append(create('span','town-service-empty',snapshot?.consistent?'此分類沒有道具':'讀取中'));
    const inventory=(snapshot?.consistent?snapshot.inventory:[])||[];
    grid.replaceChildren(...inventory.map(row=>{
      const item=displayItem(row),button=create('button','town-service-slot');button.type='button';button.disabled=disabled;button.dataset.index=String(row.inventoryIndex);button.dataset.operation='DEPOSIT';
      button.title=itemLabel({...row,name:item.name});button.setAttribute('aria-label',`存入 ${item.refine?`+${item.refine} `:''}${item.name}，背包格 ${row.inventoryIndex}`);
      button.append(itemIcon(item),create('b','',row.amount>1?String(row.amount):''));button.addEventListener('click',()=>transfer(row,'DEPOSIT'));return button;
    }));
    count.textContent=snapshot?.consistent?`數量 ${snapshot.usedSlots} / ${snapshot.capacity}`:'讀取中';bagFoot.textContent=`道具 ${inventory.length} 種 · 點選後輸入數量`;
    refresh.disabled=controller.busy||Boolean(controller.pending);check.hidden=!controller.pending;check.disabled=controller.busy;
  };
  categories.forEach(([id,label],index)=>{
    const tab=create('button');tab.type='button';tab.dataset.category=id;tab.title=label;tab.setAttribute('role','tab');tab.setAttribute('aria-label',label);tab.style.top=`${index*12.5}%`;
    tab.addEventListener('click',()=>{selectedCategory=id;paint();});categoryTabs.append(tab);
  });
  const states={IDLE:'讀取中',READY:'點選物品，選擇存入或領出的數量',SUBMITTING:'送出中',WAITING_CONFIRMATION:'等待伺服器確認與資料更新',CONFIRMED:'交易已確認，背包與倉庫已更新',REJECTED:'交易遭拒絕',UNCERTAIN:'結果待確認，請檢查同一筆交易'};
  const revealAboveNavigation=()=>{
    if(!active||!scene.isConnected)return;
    const nav=document.querySelector('#game > nav.tabs');
    if(!nav||getComputedStyle(nav).position!=='fixed')return;
    const overlap=scene.getBoundingClientRect().bottom-nav.getBoundingClientRect().top+8;
    if(overlap>0)window.scrollBy({top:overlap,behavior:'instant'});
  };
  scene.render=(state,snapshot,detail)=>{
    if(!active)return;scene.dataset.state=state;
    if(film&&state==='CONFIRMED'&&detail?.commandId&&lastReceipt!==detail.commandId){lastReceipt=detail.commandId;film.kafraShock(true);}
    notice.textContent=states[state]||'';
    if(typeof detail==='string')notice.textContent+=`：${reasons[detail]||detail}`;
    if(snapshot?.reason)notice.textContent=reasons[snapshot.reason]||'目前無法使用倉庫';paint();
    if(['READY','CONFIRMED','REJECTED','UNCERTAIN'].includes(state))requestAnimationFrame(revealAboveNavigation);
  };
  refresh.addEventListener('click',()=>void controller.open());check.addEventListener('click',()=>void controller.check());
  scene.dispose=()=>{active=false;};scene.render(controller.state,controller.snapshot,controller.detail);return scene;
}

export function mountKafra(){
  const tab=document.querySelector('[data-tab="kafra"]');if(!tab)return;let scene;
  const controller=new KafraController({update:(state,snapshot,detail)=>{if(scene?.isConnected)scene.render(state,snapshot,detail);}});
  // Fetch only presentation metadata; all transactional data comes from /api/kafra.
  const manifest=fetch('/kafra-themes-manifest.json').then(r=>{if(!r.ok)throw Error('卡普拉素材清單讀取失敗');return r.json();});
  void manifest.then(mountThemeSettings).catch(error=>{const note=document.querySelector('#kafraThemeNote');if(note)note.textContent=error.message;});
  registerServiceEntry('KAFRA', {close:closeSurface, mount:async({host,snapshot,isCurrent})=>{
    const data=await manifest;
    if(!isCurrent())return;
    controller.snapshot=snapshot;scene=kafraSurface(controller,data);openSurface(scene,host);void controller.open();
  }});
}
