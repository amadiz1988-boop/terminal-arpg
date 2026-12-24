import {registerServiceEntry} from './service-entry.mjs';
import {MerchantController} from './merchant-ui.mjs';
import {openSellList,takeWish} from './bag-tidy.mjs';
import {create,zeny,openSurface,closeSurface,merchantFilm,merchantCheer,primeMerchantSounds,forgeSoundToggle,roWindow,itemIcon,tabs,previewBagWindow,quantityDialog,tradeConfirmDialog,bindDoubleActivate,displayItem} from './krm-frozen-shared.mjs';

// Preserve the existing shop, film and bag composition; G8L90 adds category controls.
export function merchantSurface(controller) {
  const scene=create('div','town-service-scene shop-scene');
  scene.addEventListener('click',primeMerchantSounds);const film=merchantFilm();scene.append(film,film.voice,forgeSoundToggle(film,'商人聲'));
  const frame=roWindow('商店','');
  const list=create('div','town-service-trade-list'),total=create('b'),notice=create('p','town-service-notice');
  notice.id='merchantStatus';notice.setAttribute('role','status');notice.setAttribute('aria-live','polite');
  const quantities=new Map(),bag=[];let mode='buy',shop=null,lastSnapshot=null,lastReceipt=controller.state==='CONFIRMED'?controller.detail?.commandId:null;
  const rows=()=>mode==='buy'?shop?.buy??[]:shop?.sell??[];
  const pending=()=>controller.busy||Boolean(controller.pending);
  const loading=()=>controller.stateLoading||controller.categoryLoading;
  const sum=()=>rows().reduce((n,row)=>n+(quantities.get(row)||0)*row.unitPrice,0);
  const updateTotal=()=>{total.textContent=zeny(sum());};
  const foot=create('div','town-service-foot'),confirm=create('button','primary','確定');confirm.type='button';
  const wallet=create('span'),sumLabel=create('span','town-service-total','合計 ');sumLabel.append(total);foot.append(wallet,sumLabel,confirm);
  // G8L-211 U3/U4 (Legacy NpcStore.js:1022): a single or non-stackable item skips the quantity step; unknown stackability keeps it.
  const single=(itemId,amount)=>amount===1||window.roAssetResolver?.resolveItemAsset?.(itemId)?.stackable===false;
  const sellRow=item=>shop?.sell.find(r=>r.inventoryIndex===item.inventoryIndex&&r.itemId===item.itemId);
  const stop=()=>{queue.length=0;queueAwait=false;paintMulti();};
  const submit=(row,operation,quantity)=>void controller.submit(shop,row,operation,quantity).then(sent=>{if(sent===false)stop();},e=>{stop();notice.textContent=e.message;});
  // U3 multi-sell: Native sells one row per command, so the picked rows go out one after another, each after the previous
  // trade is confirmed and the pushed bag has refreshed the sell rows; a refusal or an unsure result stops the rest.
  const picked=new Map(),queue=[];let multi=false,queueAwait=false;
  const pickKey=item=>`${item.inventoryIndex}:${item.itemId}`;
  const pump=()=>{
    if(!queue.length||pending()||loading())return;
    if(queueAwait){
      if(controller.state==='CONFIRMED'){queueAwait=false;}
      else if(['REJECTED','UNCERTAIN','CLOSED','CHECKING'].includes(controller.state)){notice.textContent+=`（其餘 ${queue.length} 項未賣出）`;queue.length=0;queueAwait=false;return;}
      else return;
    }
    const next=queue[0],row=sellRow(next);
    if(row&&row.inventoryGeneration!==lastSnapshot?.inventoryGeneration)return; // wait for the pushed bag after the last trade
    queue.shift();
    if(!row){pump();return;}
    queueAwait=true;submit(row,'SELL',Math.min(next.amount,row.amount));
  };
  const bagWindow=previewBagWindow(bag,item=>{
    if(mode!=='sell'||pending())return;
    // Inventory index, never itemId alone, selects the authoritative sell row.
    const row=sellRow(item);
    if(!row)return;
    if(single(row.itemId,row.amount)){tradeConfirmDialog(scene,'販賣',[{item,quantity:row.amount,unitPrice:row.unitPrice}],()=>submit(row,'SELL',row.amount));return;}
    quantityDialog(scene,'販賣',item,amount=>{
      const input=[...list.querySelectorAll('input')].find(i=>i.dataset.index===String(row.inventoryIndex));
      if(input){input.value=String(Math.min(amount,row.amount));input.dispatchEvent(new Event('input',{bubbles:true}));}
    });
  },()=>mode==='sell'?'雙擊選擇販賣數量':'道具',{categories:true,select:{active:()=>multi&&mode==='sell',has:item=>picked.has(pickKey(item)),
    toggle:item=>{const key=pickKey(item);if(picked.has(key))picked.delete(key);else if(sellRow(item))picked.set(key,item);paintMulti();}}});
  const multiBar=create('div','town-service-foot town-service-multi'),multiToggle=create('button','','多選'),multiSell=create('button','primary','賣出所選');
  multiToggle.type='button';multiSell.type='button';multiBar.append(multiToggle,multiSell);
  const paintMulti=()=>{multiBar.hidden=mode!=='sell';multiToggle.setAttribute('aria-pressed',String(multi));multiToggle.textContent=multi?'取消多選':'多選';
    multiSell.hidden=!multi;multiSell.textContent=`賣出所選（${picked.size}）`;multiSell.disabled=!picked.size||pending()||loading()||queue.length>0;multiToggle.disabled=queue.length>0;};
  multiToggle.addEventListener('click',()=>{multi=!multi;picked.clear();paintMulti();bagWindow.render();});
  multiSell.addEventListener('click',()=>{
    const lines=[...picked.values()].flatMap(item=>{const row=sellRow(item);return row?[{item,row,quantity:row.amount,unitPrice:row.unitPrice}]:[];});
    if(!lines.length||pending())return;
    tradeConfirmDialog(scene,'販賣',lines,()=>{
      queue.splice(0,queue.length,...lines.map(({row})=>({inventoryIndex:row.inventoryIndex,itemId:row.itemId,amount:row.amount})));
      queueAwait=false;multi=false;picked.clear();paintMulti();bagWindow.render();pump();
    });
  });
  bagWindow.frame.append(multiBar);
  const paintRows=()=>{
    list.replaceChildren(...rows().map(row=>{
      const item={...displayItem(row),...(row.icon?{icon:row.icon}:{})},line=create('label','town-service-trade-row'),qty=create('input');
      qty.type='number';qty.dataset.itemId=String(row.itemId);qty.dataset.index=String(row.inventoryIndex??'');
      qty.min='0';qty.max=String(mode==='buy'?row.maxQuantityPerCommand:row.amount);qty.value=String(quantities.get(row)||0);qty.inputMode='numeric';qty.disabled=pending()||loading();
      qty.setAttribute('aria-label',`${item.name} 數量`);
      qty.addEventListener('input',()=>{
        const n=Math.max(0,Math.min(Number(qty.max),Math.floor(Number(qty.value)||0)));
        if(n>0){quantities.clear();for(const input of list.querySelectorAll('input'))if(input!==qty)input.value='0';}
        qty.value=String(n);quantities.set(row,n);updateTotal();
      });
      const owned=mode==='sell'?create('small','',`持有 ${row.amount}`):null;
      // U4: a non-stackable offer (equipment) is bought one at a time: double-click goes straight to the confirm window.
      if(mode==='buy'&&window.roAssetResolver?.resolveItemAsset?.(row.itemId)?.stackable===false){
        line.title='雙擊購買';
        bindDoubleActivate(line,()=>{if(!pending()&&!loading()&&shop)tradeConfirmDialog(scene,'購買',[{item,quantity:1,unitPrice:row.unitPrice}],()=>submit(row,'BUY',1));});
      }
      line.append(itemIcon(item),create('span','town-service-trade-name',item.name),...(owned?[owned]:[]),create('span','town-service-price',zeny(row.unitPrice)),qty);
      return line;
    }));updateTotal();bagWindow.render();
  };
  const tabbar=tabs([['buy','購買'],['sell','販賣']],id=>{mode=id;multi=false;picked.clear();paintMulti();categories.hidden=mode!=='buy';categories.style.display=mode==='buy'?stripLayout():'none';quantities.clear();paintRows();});
  // Reuse the shop's existing brown tab component. Desktop shows all nine in a 3x3 grid;
  // the fixed-height mobile host keeps one swipeable row so the item list stays usable.
  const narrow=()=>typeof matchMedia==='function'&&matchMedia('(max-width: 520px)').matches;
  const stripLayout=()=>narrow()?'flex':'grid';
  const categories=create('div','ro-subtabs town-service-tabs');categories.setAttribute('role','tablist');categories.setAttribute('aria-label','商品分類');
  // Long categories must shrink the item list, never the Buy/Sell tabs.
  tabbar.style.flexShrink='0';
  Object.assign(categories.style,{gridTemplateColumns:'repeat(3,minmax(0,1fr))',flexShrink:'0',maxWidth:'100%'});
  const retry=create('button','','重試分類');retry.type='button';retry.hidden=true;
  retry.addEventListener('click',()=>void (controller.scopeKey?controller.selectCategory(controller.category):controller.refresh()).catch(()=>{}));
  frame.append(tabbar,categories,list,foot,notice,retry);scene.append(frame,bagWindow.frame);
  const labels={SUBMITTING:'送出中',WAITING_CONFIRMATION:'等待伺服器確認',CONFIRMED:'伺服器已確認交易',REJECTED:'交易遭拒絕',UNCERTAIN:'結果待確認，請關閉後重新開啟以核對原交易',CHECKING:'結果確認中',CLOSED:'結果未定（已結案），請以目前的背包、倉庫與金錢為準'};
  scene.render=(state,snapshot,detail)=>{
    scene.dataset.state=state;
    if(snapshot!==lastSnapshot){lastSnapshot=snapshot;quantities.clear();bag.splice(0,bag.length,...(snapshot?.inventory??[]).map(displayItem));}
    // Frozen UI has one shop. Do not invent a shop picker or silently choose one.
    shop=snapshot?.available&&snapshot?.shops?.length===1?snapshot.shops[0]:null;
    frame.querySelector('.town-service-preview-tag').textContent=shop?.displayName??shop?.npcName??'';
    wallet.textContent=snapshot?.consistent?`持有 ${zeny(snapshot.zeny)}`:'讀取中';
    notice.textContent=labels[state]||'';
    if(typeof detail==='string')notice.textContent+=`：${detail}`;
    if(controller.categoryLoading)notice.textContent='讀取商品分類中';
    if(controller.categoryError)notice.textContent=`商品分類讀取失敗：${controller.categoryError}`;
    retry.hidden=!controller.categoryError;retry.disabled=pending()||loading();
    if(!snapshot?.consistent)notice.textContent=snapshot?.reason||'等待商店資料';
    else if(!shop)notice.textContent=snapshot.shops?.length>1?'目前有多個商店，入口對應待確認':'目前沒有可用商店';
    confirm.disabled=pending()||loading()||Boolean(controller.categoryError)||!shop;
    for(const t of tabbar.children)t.disabled=pending();
    const compact=narrow();
    categories.hidden=mode!=='buy';categories.style.display=mode==='buy'?stripLayout():'none';
    Object.assign(categories.style,compact?{overflowX:'auto',overflowY:'hidden',contain:''}:{overflow:'visible',contain:'none'});
    categories.replaceChildren(...(snapshot?.categories??[]).map(category=>{
      const selected=controller.category===category.id;
      const button=create('button',selected?'active':'',category.label);button.type='button';
      Object.assign(button.style,compact?{flex:'0 0 auto',minWidth:'64px',minHeight:'30px',padding:'3px 8px',fontSize:'12px',whiteSpace:'nowrap',textAlign:'center'}
        :{minWidth:'0',minHeight:'28px',padding:'3px 2px',fontSize:'12px',whiteSpace:'nowrap',textAlign:'center'});
      button.dataset.category=category.id;button.setAttribute('role','tab');button.setAttribute('aria-selected',String(selected));
      button.disabled=pending()||controller.stateLoading;
      button.addEventListener('click',()=>{quantities.clear();updateTotal();void controller.selectCategory(category.id);});
      return button;
    }));
    if(state==='CONFIRMED'&&detail?.commandId&&lastReceipt!==detail.commandId){lastReceipt=detail.commandId;merchantCheer(film);}
    paintRows();paintMulti();pump();
    if(compact&&mode==='buy'){
      // Keep the selected tab visible in the swipe row without moving the page.
      const active=categories.querySelector('[aria-selected="true"]');
      if(active){const left=active.offsetLeft-categories.offsetLeft,right=left+active.offsetWidth;
        if(left<categories.scrollLeft)categories.scrollLeft=left;
        else if(right>categories.scrollLeft+categories.clientWidth)categories.scrollLeft=right-categories.clientWidth;}
    }
  };
  confirm.addEventListener('click',()=>{
    if(pending()||loading()||controller.categoryError||!shop)return;
    const selected=rows().filter(row=>(quantities.get(row)||0)>0);
    if(selected.length!==1){notice.textContent='每次請選擇一項商品；數量可調整。';return;}
    void controller.submit(shop,selected[0],mode==='buy'?'BUY':'SELL',quantities.get(selected[0])).catch(e=>notice.textContent=e.message);
  });
  const inventoryChanged=event=>controller.applyInventory(event.detail);
  window.addEventListener?.('inventory-state',inventoryChanged);
  scene.dispose=()=>window.removeEventListener?.('inventory-state',inventoryChanged);
  scene.render(controller.state,controller.snapshot,controller.detail);return scene;
}

export function mountMerchant(){
  let scene=null,sale=null;
  // 整理背包: the home asked to sell junk, so its list opens once this visit has its prices (bag-tidy.mjs).
  const tidy=()=>{if(sale)sale.update();else if(scene?.isConnected&&controller.snapshot?.available&&!controller.busy&&!controller.pending&&!controller.stateLoading&&!controller.categoryLoading&&takeWish('MERCHANT'))sale=openSellList(controller);};
  const controller=new MerchantController({update:(state,snapshot,detail)=>{if(scene?.isConnected)scene.render(state,snapshot,detail);tidy();}});
  window.addEventListener('merchant-scope-reset',()=>{endSale();controller.reset();});
  const endSale=()=>{sale?.close();sale=null;};
  registerServiceEntry('MERCHANT', {preview:true,close:()=>{endSale();controller.detach();closeSurface();scene=null;}, mount:({host,snapshot,isCurrent,pending=false})=>{
    if(!isCurrent())return;
    controller.snapshot=snapshot; scene=merchantSurface(controller);
    try{openSurface(scene,host);}catch(error){scene.dispose();scene=null;throw error;}
    const activate=fresh=>{controller.snapshot=fresh;scene.render(controller.state,fresh,controller.detail);
      void controller.resume(fresh).catch(e=>{if(scene?.isConnected)scene.querySelector('.town-service-notice').textContent=e.message;});};
    if(pending)return activate;activate(snapshot);
  }});
}
