import {registerServiceEntry} from './service-entry.mjs';
import {MerchantController} from './merchant-ui.mjs';
import {create,zeny,openSurface,closeSurface,merchantFilm,merchantCheer,forgeSoundToggle,roWindow,itemIcon,tabs,previewBagWindow,quantityDialog,displayItem} from './krm-frozen-shared.mjs';

// Preserve the existing shop, film and bag composition; G8L90 adds category controls.
export function merchantSurface(controller) {
  const scene=create('div','town-service-scene shop-scene');
  const film=merchantFilm();scene.append(film,film.voice,forgeSoundToggle(film,'商人聲'));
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
  const bagWindow=previewBagWindow(bag,item=>{
    if(mode!=='sell'||pending())return;
    // Inventory index, never itemId alone, selects the authoritative sell row.
    const row=shop?.sell.find(r=>r.inventoryIndex===item.inventoryIndex&&r.itemId===item.itemId);
    if(!row)return;
    quantityDialog(scene,'販賣',item,amount=>{
      const input=[...list.querySelectorAll('input')].find(i=>i.dataset.index===String(row.inventoryIndex));
      if(input){input.value=String(Math.min(amount,row.amount));input.dispatchEvent(new Event('input',{bubbles:true}));}
    });
  },()=>mode==='sell'?'雙擊選擇販賣數量':'道具',{categories:true});
  const paintRows=()=>{
    list.replaceChildren(...rows().map(row=>{
      const item={...displayItem(row),...(row.name?{name:row.name}:{}),...(row.icon?{icon:row.icon}:{})},line=create('label','town-service-trade-row'),qty=create('input');
      qty.type='number';qty.dataset.itemId=String(row.itemId);qty.dataset.index=String(row.inventoryIndex??'');
      qty.min='0';qty.max=String(mode==='buy'?row.maxQuantityPerCommand:row.amount);qty.value=String(quantities.get(row)||0);qty.inputMode='numeric';qty.disabled=pending()||loading();
      qty.setAttribute('aria-label',`${item.name} 數量`);
      qty.addEventListener('input',()=>{
        const n=Math.max(0,Math.min(Number(qty.max),Math.floor(Number(qty.value)||0)));
        if(n>0){quantities.clear();for(const input of list.querySelectorAll('input'))if(input!==qty)input.value='0';}
        qty.value=String(n);quantities.set(row,n);updateTotal();
      });
      const owned=mode==='sell'?create('small','',`持有 ${row.amount}`):null;
      line.append(itemIcon(item),create('span','town-service-trade-name',item.name),...(owned?[owned]:[]),create('span','town-service-price',zeny(row.unitPrice)),qty);
      return line;
    }));updateTotal();bagWindow.render();
  };
  const tabbar=tabs([['buy','購買'],['sell','販賣']],id=>{mode=id;categories.hidden=mode!=='buy';categories.style.display=mode==='buy'?stripLayout():'none';quantities.clear();paintRows();});
  // Reuse the shop's existing brown tab component. Desktop shows all ten in a 5x2 grid and long
  // G8L-28 labels wrap inside their cell;
  // the fixed-height mobile host keeps one swipeable row so the item list stays usable.
  const narrow=()=>typeof matchMedia==='function'&&matchMedia('(max-width: 520px)').matches;
  const stripLayout=()=>narrow()?'flex':'grid';
  const categories=create('div','ro-subtabs town-service-tabs');categories.setAttribute('role','tablist');categories.setAttribute('aria-label','商品分類');
  // Long categories must shrink the item list, never the Buy/Sell tabs.
  tabbar.style.flexShrink='0';
  Object.assign(categories.style,{gridTemplateColumns:'repeat(5,minmax(0,1fr))',flexShrink:'0',maxWidth:'100%'});
  const retry=create('button','','重試分類');retry.type='button';retry.hidden=true;
  retry.addEventListener('click',()=>void (controller.scopeKey?controller.selectCategory(controller.category):controller.refresh()).catch(()=>{}));
  frame.append(tabbar,categories,list,foot,notice,retry);scene.append(frame,bagWindow.frame);
  const labels={SUBMITTING:'送出中',WAITING_CONFIRMATION:'等待伺服器確認與資料更新',CONFIRMED:'伺服器已確認，資料已更新',REJECTED:'交易遭拒絕',UNCERTAIN:'結果待確認，請關閉後重新開啟以核對原交易'};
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
        :{minWidth:'0',minHeight:'28px',padding:'2px',fontSize:'12px',lineHeight:'1.15',whiteSpace:'normal',textAlign:'center'});
      button.dataset.category=category.id;button.setAttribute('role','tab');button.setAttribute('aria-selected',String(selected));
      // Empty tabs stay visible but disabled; 全部商品 always lists every offer.
      button.disabled=pending()||controller.stateLoading||(category.id!=='all'&&category.count===0);
      button.addEventListener('click',()=>{quantities.clear();updateTotal();void controller.selectCategory(category.id);});
      return button;
    }));
    if(state==='CONFIRMED'&&detail?.commandId&&lastReceipt!==detail.commandId){lastReceipt=detail.commandId;merchantCheer(film);}
    paintRows();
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
  scene.render(controller.state,controller.snapshot,controller.detail);return scene;
}

export function mountMerchant(){
  let scene=null;
  const controller=new MerchantController({update:(state,snapshot,detail)=>{if(scene?.isConnected)scene.render(state,snapshot,detail);}});
  window.addEventListener('merchant-scope-reset',()=>controller.reset());
  registerServiceEntry('MERCHANT', {preview:true,close:()=>{controller.detach();closeSurface();scene=null;}, mount:({host,snapshot,isCurrent,pending=false})=>{
    if(!isCurrent())return;
    controller.snapshot=snapshot; scene=merchantSurface(controller);openSurface(scene,host);
    const activate=fresh=>{controller.snapshot=fresh;scene.render(controller.state,fresh,controller.detail);
      void controller.resume(fresh).catch(e=>{if(scene?.isConnected)scene.querySelector('.town-service-notice').textContent=e.message;});};
    if(pending)return activate;activate(snapshot);
  }});
}
