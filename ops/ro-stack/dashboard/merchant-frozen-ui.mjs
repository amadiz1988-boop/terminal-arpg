import {registerServiceEntry} from './service-entry.mjs';
import {MerchantController} from './merchant-ui.mjs';
import {createSellPart,takeWish} from './bag-tidy.mjs';
import {createServiceShell,serviceDialog} from './service-shell.mjs';
import {create,zeny,openSurface,closeSurface,merchantFilm,merchantCheer,primeMerchantSounds,forgeSoundToggle,itemIcon,bindDoubleActivate,displayItem,lateNames} from './krm-frozen-shared.mjs';

// 商人: 購買 is the shop's own list, 販賣 the shared one (trade-list.mjs through bag-tidy.mjs). The frame is the shared service shell.
// quiet: the portable shop (portable-service.mjs), no film. leave: where × and 完成 go.
export function merchantSurface(controller,{mode:first='buy',title='商人',quiet=false,leave=()=>window.ServiceEntryContext?.close()}={}) {
  let film,mode=first,shop=null,lastSnapshot=null,lastOffers=null,lastReceipt=controller.state==='CONFIRMED'?controller.detail?.commandId:null;
  const shell=createServiceShell({title,quiet,tabs:[{id:'buy',label:'購買'},{id:'sell',label:'販賣'}],onTab:id=>show(id),onClose:leave,
    stage:quiet?null:node=>{film=merchantFilm();node.append(film,film.voice,forgeSoundToggle(film));}});
  const scene=shell.root;scene.classList.add('shop-scene');if(!quiet)scene.addEventListener('click',primeMerchantSounds);
  const list=create('div','svc-list lg-rim town-service-trade-list'),total=create('b'),notice=create('p','svc-note town-service-notice');
  notice.id='merchantStatus';notice.setAttribute('role','status');notice.setAttribute('aria-live','polite');
  const quantities=new Map();
  const rows=()=>shop?.buy??[];
  const pending=()=>controller.busy||Boolean(controller.pending);
  const loading=()=>controller.stateLoading||controller.categoryLoading;
  const updateTotal=()=>{total.textContent=zeny(rows().reduce((n,row)=>n+(quantities.get(row)||0)*row.unitPrice,0));};
  const foot=create('div','town-service-foot'),confirm=create('button','svc-key primary','確定');confirm.type='button';
  const wallet=create('span'),sumLabel=create('span','town-service-total','合計 ');sumLabel.append(total);foot.append(wallet,sumLabel,confirm);
  const submit=(row,quantity)=>void controller.submit(shop,row,'BUY',quantity).catch(e=>{notice.textContent=e.message;});
  // A non-stackable offer (equipment) is bought one at a time: a double tap goes straight to the question (Legacy NpcStore.js:1022).
  const askOne=(item,row)=>{
    const dialog=serviceDialog(scene,{title:'確認購買',okText:'確定購買',cancelText:'取消',onSubmit:()=>submit(row,1)}),line=create('div','svc-row');
    line.append(itemIcon(item),create('span','town-service-trade-name',`${item.name} ×1`),create('b','town-service-price',zeny(row.unitPrice)));dialog.body.append(line);dialog.ok.focus();
  };
  const askNames=lateNames(()=>{for(const line of list.children)line.rename?.();}); // in place: the player may be typing an amount
  const paintRows=()=>{
    const owned=new Map();for(const row of lastSnapshot?.inventory??[])owned.set(row.itemId,(owned.get(row.itemId)??0)+row.amount);
    list.replaceChildren(...rows().map(row=>{
      const item={...displayItem(row),...(row.icon?{icon:row.icon}:{})},line=create('label','svc-row town-service-trade-row'),name=create('span','town-service-trade-name',item.name),qty=create('input');
      line.rename=()=>{item.name=name.firstChild.data=displayItem(row).name;qty.setAttribute('aria-label',`${item.name} 數量`);};
      qty.type='number';qty.dataset.itemId=String(row.itemId);qty.dataset.index=String(row.inventoryIndex??'');
      qty.min='0';qty.max=String(row.maxQuantityPerCommand);qty.value=String(quantities.get(row)||0);qty.inputMode='numeric';qty.disabled=pending()||loading();
      qty.setAttribute('aria-label',`${item.name} 數量`);
      qty.addEventListener('input',()=>{
        const n=Math.max(0,Math.min(Number(qty.max),Math.floor(Number(qty.value)||0)));
        if(n>0){quantities.clear();for(const input of list.querySelectorAll('input'))if(input!==qty)input.value='0';}
        qty.value=String(n);quantities.set(row,n);updateTotal();
      });
      if(owned.has(row.itemId))name.append(create('small','',`持有 ${owned.get(row.itemId).toLocaleString('en-US')}`));
      if(window.roAssetResolver?.resolveItemAsset?.(row.itemId)?.stackable===false){
        line.title='雙擊購買';
        bindDoubleActivate(line,()=>{if(!pending()&&!loading()&&shop)askOne(item,row);});
      }
      line.append(itemIcon(item),name,create('span','town-service-price',zeny(row.unitPrice)),qty);
      return line;
    }));updateTotal();askNames(rows());
  };
  const categories=create('div','svc-chips town-service-tabs');categories.setAttribute('role','tablist');categories.setAttribute('aria-label','商品分類');
  const retry=create('button','svc-plain','重試分類');retry.type='button';retry.hidden=true;
  retry.addEventListener('click',()=>void (controller.scopeKey?controller.selectCategory(controller.category):controller.refresh()).catch(()=>{}));
  const sale=createSellPart(controller,leave);
  shell.body.append(categories,list,sale.element,notice,retry);shell.foot.append(foot);
  function show(id){
    if(sale.running)return;
    mode=id;shell.selectTab(id);quantities.clear();paintParts();paintRows();if(id==='sell'&&controller.state==='CONFIRMED')notice.hidden=true;
  }
  const paintParts=()=>{const buying=mode==='buy';categories.hidden=list.hidden=shell.foot.hidden=!buying;sale.element.hidden=buying||!shop;};
  const labels={SUBMITTING:'送出中',WAITING_CONFIRMATION:'等待伺服器確認',CONFIRMED:'伺服器已確認交易',REJECTED:'交易遭拒絕',UNCERTAIN:'結果待確認，請關閉後重新開啟以核對原交易',CHECKING:'結果確認中',CLOSED:'結果未定（已結案），請以目前的背包、倉庫與金錢為準'};
  scene.render=(state,snapshot,detail)=>{
    scene.dataset.state=state;
    // The bag changes with every kill while hunting: the amount typed stays as long as the offers are the same.
    const offers=quiet?snapshot?.shops?.[0]?.buy:snapshot;
    if(offers!==lastOffers||quiet&&state==='CONFIRMED'&&lastReceipt!==detail?.commandId){lastOffers=offers;quantities.clear();}
    lastSnapshot=snapshot;
    // Frozen UI has one shop. Do not invent a shop picker or silently choose one.
    shop=snapshot?.available&&snapshot?.shops?.length===1?snapshot.shops[0]:null;
    shell.setPlate(shop?.displayName??shop?.npcName??'');
    wallet.textContent=snapshot?.consistent?`持有 ${zeny(snapshot.zeny)}`:'讀取中';
    notice.textContent=labels[state]||'';
    if(typeof detail==='string')notice.textContent+=`：${detail}`;
    if(controller.categoryLoading)notice.textContent='讀取商品分類中';
    if(controller.categoryError)notice.textContent=`商品分類讀取失敗：${controller.categoryError}`;
    retry.hidden=!controller.categoryError;retry.disabled=pending()||loading();
    if(!snapshot?.consistent)notice.textContent=snapshot?.reason||'等待商店資料';
    else if(!shop)notice.textContent=snapshot.shops?.length>1?'目前有多個商店，入口對應待確認':'目前沒有可用商店';
    confirm.disabled=pending()||loading()||Boolean(controller.categoryError)||!shop;
    for(const tab of shell.nav.children)tab.disabled=pending();
    categories.replaceChildren(...(snapshot?.categories??[]).map(category=>{
      const selected=controller.category===category.id,button=create('button','',category.label);button.type='button';
      button.dataset.category=category.id;button.setAttribute('role','tab');button.setAttribute('aria-selected',String(selected));button.setAttribute('aria-pressed',String(selected));
      button.disabled=pending()||controller.stateLoading;
      button.addEventListener('click',()=>{quantities.clear();updateTotal();void controller.selectCategory(category.id);});
      return button;
    }));
    if(state==='CONFIRMED'&&detail?.commandId&&lastReceipt!==detail.commandId){lastReceipt=detail.commandId;if(film&&!sale.running)merchantCheer(film);}
    paintParts();paintRows();sale.update();
    // The list tells a sale's progress and result itself.
    notice.hidden=mode==='sell'&&(sale.running||state==='CONFIRMED');
    // Keep the selected category visible in the swipe row without moving the page.
    const active=mode==='buy'&&categories.querySelector('[aria-selected="true"]');
    if(active){const left=active.offsetLeft-categories.offsetLeft,right=left+active.offsetWidth;
      if(left<categories.scrollLeft)categories.scrollLeft=left;
      else if(right>categories.scrollLeft+categories.clientWidth)categories.scrollLeft=right-categories.clientWidth;}
  };
  confirm.addEventListener('click',()=>{
    if(pending()||loading()||controller.categoryError||!shop)return;
    const selected=rows().filter(row=>(quantities.get(row)||0)>0);
    if(selected.length!==1){notice.textContent='每次請選擇一項商品；數量可調整。';return;}
    submit(selected[0],quantities.get(selected[0]));
  });
  if(film)sale.onDone=()=>merchantCheer(film);
  const inventoryChanged=event=>controller.applyInventory(event.detail);
  window.addEventListener?.('inventory-state',inventoryChanged);
  scene.dispose=()=>{sale.close();window.removeEventListener?.('inventory-state',inventoryChanged);shell.dispose();};
  shell.selectTab(mode);scene.render(controller.state,controller.snapshot,controller.detail);return scene;
}

export function mountMerchant(){
  let scene=null;
  const controller=new MerchantController({update:(state,snapshot,detail)=>{if(scene?.isConnected)scene.render(state,snapshot,detail);}});
  window.addEventListener('merchant-scope-reset',()=>controller.reset());
  registerServiceEntry('MERCHANT', {preview:true,close:()=>{controller.detach();closeSurface();scene=null;}, mount:({host,snapshot,isCurrent,pending=false})=>{
    if(!isCurrent())return;
    // 整理背包 on the home asked to sell junk: the shop opens on 販賣, where the junk is already ticked.
    controller.snapshot=snapshot; scene=merchantSurface(controller,{mode:takeWish('MERCHANT')?'sell':'buy'});
    try{openSurface(scene,host);}catch(error){scene.dispose();scene=null;throw error;}
    const activate=fresh=>{controller.snapshot=fresh;scene.render(controller.state,fresh,controller.detail);
      void controller.resume(fresh).catch(e=>{if(scene?.isConnected)scene.querySelector('.town-service-notice').textContent=e.message;});};
    if(pending)return activate;activate(snapshot);
  }});
}
