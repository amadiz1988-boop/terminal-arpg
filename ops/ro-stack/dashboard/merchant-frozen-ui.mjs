import {registerServiceEntry} from './service-entry.mjs';
import {MerchantController} from './merchant-ui.mjs';
import {createSellPart} from './bag-tidy.mjs';
import {createServiceShell} from './service-shell.mjs';
import {createTradeQueue,stopWhenAway} from './trade-queue.mjs';
import {createStepper} from './qty-stepper.mjs';
import {ReasonText} from './reason-text.generated.mjs';
import {create,zeny,openSurface,closeSurface,merchantFilm,merchantCheer,primeMerchantSounds,forgeSoundToggle,itemIcon,displayItem,lateNames} from './krm-frozen-shared.mjs';

const STACK_MAX=30000; // Native MAX_AMOUNT (map.hpp): one stack
const count=value=>Number(value).toLocaleString('en-US');

// Quote one standalone stat line from the index. The full effect stays in the description.
const bonusStat = /(?:STR|AGI|VIT|INT|DEX|LUK|ATK|MATK|DEF|MDEF|MHP|MSP|HIT|FLEE|CRI|ASPD)\s*[+-]\s*\d+(?:\.\d+)?%?/iu;
const bonusLine = new RegExp(String.raw`^${bonusStat.source}(?:\s*[,，、]\s*${bonusStat.source})*[。.]?$`, 'iu');

function addEquipmentPreview(line, itemId, weapons) {
  const assets = window.roAssetResolver;
  // A name can belong to multiple versions with different slots.
  const gear = assets?.resolveEquipmentAsset?.({itemId});
  if (Number(gear?.itemId) !== Number(itemId) || !(weapons || gear.category === 'equipment' || gear.type === 'Weapon' || gear.type === 'Armor')) return;
  const slots = Number.isInteger(gear.slots) ? `${gear.slots} 槽` : '槽數未知';
  const bonus = String(gear.description ?? '').replace(/\^[0-9a-f]{6}/giu, '')
    .split('\n').map(text => text.trim()).find(text => bonusLine.test(text));
  const preview = create('button', 'weapon-preview');
  preview.type = 'button';
  preview.append(create('span', '', slots));
  if (gear.attack > 0) preview.append(create('span', '', `攻擊 ${gear.attack}`));
  if (gear.defense > 0) preview.append(create('span', '', `防禦 ${gear.defense}`));
  if (bonus) preview.append(create('span', '', `說明摘錄 ${bonus}`));
  preview.append(create('span', '', '看說明 ›'));
  preview.setAttribute('aria-expanded', 'false');
  const description = create('div', 'weapon-description');
  description.hidden = true;
  preview.addEventListener('click', async () => {
    description.hidden = !description.hidden;
    preview.setAttribute('aria-expanded', String(!description.hidden));
    if (description.hidden || description.hasChildNodes()) return;
    description.textContent = '載入中…';
    const lines = await assets.loadItemDescription?.(itemId) ?? [gear.description || '尚無說明'];
    const kit = window.RoOriginalUiKit?.RoItemDetail;
    if (kit) kit.renderDescription(description, lines);
    else description.textContent = lines.join('\n');
  });
  line.append(preview, description);
}

// 商人: 購買 is the shop's own list, 販賣 the shared one (trade-list.mjs through bag-tidy.mjs). The frame is the shared service shell.
// quiet: the portable shop (portable-service.mjs), no film. mode 'sell' (整理背包, bag-tidy.mjs): opens on 販賣, where the junk is already ticked. leave: where × and 完成 go.
export function merchantSurface(controller,{mode:first='buy',title='商人',quiet=false,leave=()=>window.ServiceEntryContext?.close()}={}) {
  let film,mode=first,shop=null,lastSnapshot=null,lastReceipt=controller.state==='CONFIRMED'?controller.detail?.commandId:null;
  const shell=createServiceShell({title,quiet,tabs:[{id:'buy',label:'購買'},{id:'sell',label:'販賣'}],onTab:id=>show(id),onClose:leave,
    stage:quiet?null:node=>{film=merchantFilm();node.append(film,film.voice,forgeSoundToggle(film));}});
  const scene=shell.root;scene.classList.add('shop-scene');if(!quiet)scene.addEventListener('click',primeMerchantSounds);
  const list=create('div','svc-list town-service-trade-list'),notice=create('p','svc-note town-service-notice');
  notice.id='merchantStatus';notice.setAttribute('role','status');notice.setAttribute('aria-live','polite');
  const pending=()=>controller.busy||Boolean(controller.pending);
  const loading=()=>controller.stateLoading||controller.categoryLoading;
  // What the player put in with ＋, over every category: itemId -> {row, quantity}. A confirmed purchase takes its amount out; closing the window forgets the rest.
  const cart=new Map(),amountOf=row=>cart.get(row.itemId)?.quantity??0;
  let chosen=null,told='',lines=new Map(),shownRows='',owned=new Map(),cartOf=null,seenGroup='',shownGroups='';
  const rows=()=>chosen??shop?.buy??[];
  const single=row=>row.maxQuantityPerCommand===1; // Native: an item that does not stack
  const bag=()=>{const d=typeof lastState==='undefined'?null:lastState?.derived;return Number.isSafeInteger(d?.inventorySlots)&&d.inventoryMaxSlots>0?{used:d.inventorySlots,max:d.inventoryMaxSlots}:null;};
  const sums=()=>[...cart.values()].reduce((all,{row,quantity})=>({count:all.count+quantity,price:all.price+quantity*row.unitPrice,slots:all.slots+(single(row)?quantity:owned.has(row.itemId)?0:1)}),{count:0,price:0,slots:0});
  // The amount this row may have, and why not more.
  const most=row=>{
    const own=amountOf(row),all=sums(),space=bag(),limits=[];
    if(lastSnapshot?.consistent&&row.unitPrice>0)limits.push([Math.floor((lastSnapshot.zeny-all.price+own*row.unitPrice)/row.unitPrice),'Zeny 不夠']);
    if(space){
      const free=space.max-space.used-all.slots+(single(row)?own:own&&!owned.has(row.itemId)?1:0);
      if(single(row))limits.push([free,'背包滿了']);else if(!owned.has(row.itemId)&&free<1)limits.push([0,'背包滿了']);
    }
    if(!single(row))limits.push([STACK_MAX-(owned.get(row.itemId)??0),`同一種最多帶 ${count(STACK_MAX)} 個`]);
    const [amount,why]=limits.reduce((a,b)=>(b[0]<a[0]?b:a),[Infinity,'']);return {amount:Math.max(0,amount),why};
  };
  const change=(row,wanted)=>{
    const {amount,why}=most(row),quantity=Math.min(wanted,Math.max(amount,Math.min(wanted,amountOf(row)))); // fewer is always taken
    if(quantity)cart.set(row.itemId,{row,quantity});else cart.delete(row.itemId);
    told=wanted>quantity?`${why}，${quantity?`最多買 ${count(quantity)} 個`:'不能再加'}`:'';
    paint();return quantity;
  };
  const foot=create('div','town-service-foot'),confirm=create('button','svc-key primary','購買');confirm.type='button';
  const wallet=create('span','town-service-wallet'),money=create('b'),room=create('small');wallet.append(money,room);
  const picked=create('button','town-service-total'),pieces=create('small'),total=create('b');picked.type='button';picked.append(pieces,total);foot.append(wallet,picked,confirm);
  const buying=createTradeQueue({controller,say:code=>ReasonText.display(code,'serviceEntry',''),
    rowOf:line=>({offer:line.offer,unitPrice:cart.get(line.offer.itemId)?.row.unitPrice??line.unitPrice,amount:line.quantity}),
    most:()=>controller.snapshot?.buyBatchMax, // Native buys all kinds of one command or none; absent: one kind per command
    submit:picks=>(picks.length>1?controller.submit(shop,picks.map(({row,quantity})=>({row:row.offer,quantity})),'BUY'):controller.submit(shop,picks[0].row.offer,'BUY',picks[0].quantity)),
    changed:queue=>{
      if(queue.running)return;
      const got=queue.doneLines.reduce((n,line)=>n+line.quantity,0),cost=queue.doneLines.reduce((n,line)=>n+line.quantity*line.unitPrice,0);
      told=(got?`買好了 ${count(got)} 件，花了 ${zeny(cost)}。`:'')+(queue.reason?`${got?'剩下的沒買':'沒有買成'}：${queue.reason}。`:'');
      if(got&&film)merchantCheer(film);
    }});
  const unwatch=stopWhenAway(buying);
  const askNames=lateNames(()=>{for(const line of lines.values())line.rename();});
  // The rows are made once per list of offers and then only repainted: a hunting character's bag changes with every kill, also under a finger that holds ＋.
  const paintRows=()=>{
    const shown=rows(),key=shown.map(row=>row.itemId).join();
    if(key!==shownRows){
      shownRows=key;lines=new Map(shown.map(row=>{
        const item={...displayItem(row),...(row.icon?{icon:row.icon}:{})},line=create('div','svc-row town-service-trade-row'),name=create('span','town-service-trade-name'),title=create('b','',item.name);
        const price=create('span','town-service-price'),have=create('small'),badge=create('i','town-service-badge'),icon=itemIcon(item),made={row,line};
        const stepper=createStepper({name:item.name,value:amountOf(row),change:wanted=>change(made.row,wanted)});
        line.dataset.itemId=String(row.itemId);badge.setAttribute('aria-hidden','true');icon.append(badge);name.append(title,price,have);line.append(icon,name,stepper.element);
        addEquipmentPreview(line, row.itemId, controller.category === 'weapons');
        made.rename=()=>{item.name=title.textContent=displayItem(row).name;stepper.show({name:item.name});};
        made.paint=()=>{
          const n=amountOf(made.row);line.toggleAttribute('data-chosen',n>0);badge.textContent=n>999?'999+':n||'';price.textContent=zeny(made.row.unitPrice);
          have.textContent=owned.has(row.itemId)?`持有 ${count(owned.get(row.itemId))}`:'';
          stepper.show({value:n,full:most(made.row).amount<=n,disabled:pending()||buying.running||!shop});
        };
        return [row.itemId,made];
      }));list.replaceChildren(...[...lines.values()].map(({line})=>line));list.scrollTop=0;askNames(shown);
    }
    for(const row of shown){const line=lines.get(row.itemId);line.row=row;line.paint();}
  };
  const paintFoot=()=>{
    const all=sums(),space=bag(),known=lastSnapshot?.consistent;
    money.textContent=known?`${all.count?'買完剩':'持有'} ${zeny(lastSnapshot.zeny-all.price)}`:'\u00a0'; // the note above says 讀取中, once a page
    room.textContent=space?`背包 ${all.slots?`${space.used} → ${space.used+all.slots}`:space.used}／${space.max}`:'';
    pieces.textContent=all.count?`${count(all.count)} 件`:'還沒選';total.textContent=all.count?zeny(all.price):'';
    picked.disabled=!all.count&&!chosen;picked.setAttribute('aria-pressed',String(Boolean(chosen)));picked.setAttribute('aria-label',chosen?'回到商品清單':`只看選好的 ${count(all.count)} 件，合計 ${zeny(all.price)}`);
    confirm.disabled=pending()||loading()||buying.running||Boolean(controller.categoryError)||!shop||!all.count;
  };
  const paintNotice=()=>{
    notice.textContent=buying.running?(buying.total>buying.sending?`正在買 ${buying.done+1}／${buying.total}`:'正在買'):told||labels[scene.dataset.state]||'';
    if(!buying.running&&!told&&typeof controller.detail==='string')notice.textContent+=`：${controller.detail}`;
    if(controller.categoryLoading)notice.textContent='讀取中';
    if(controller.categoryError)notice.textContent=`商品分類讀取失敗：${controller.categoryError}`;
    if(!lastSnapshot?.consistent)notice.textContent=lastSnapshot?.reason||'讀取中';
    else if(!shop)notice.textContent=lastSnapshot.shops?.length>1?'目前有多個商店，入口對應待確認':'目前沒有可用商店';
    // The list tells a sale's progress and result itself.
    // The portable frame already displays the failed open and its retry button.
    const failedOpen=quiet&&!lastSnapshot?.consistent&&controller.staleSnapshot&&!controller.busy;
    notice.hidden=Boolean(failedOpen)||(mode==='sell'&&(sale.running||controller.state==='CONFIRMED'));
  };
  const paint=()=>{paintRows();paintFoot();paintNotice();};
  // 選好的: the same rows, only what is in the cart; pressed again, back to the offers.
  picked.addEventListener('click',()=>{chosen=chosen?null:[...cart.values()].map(({row})=>row);paint();});
  const categories=create('div','svc-chips town-service-tabs');categories.setAttribute('role','tablist');categories.setAttribute('aria-label','商品分類');
  // More groups than fit: the row fades out at that end and an arrow stands there; it also swipes.
  const groups=create('div','svc-swipe'),ends=[['‹','前面的分類',-1],['›','後面的分類',1]].map(([sign,label,way])=>{
    const key=create('button',way<0?'svc-swipe-back':'svc-swipe-on',sign);key.type='button';key.setAttribute('aria-label',label);
    key.addEventListener('click',()=>categories.scrollBy({left:way*categories.clientWidth*.7,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'}));return key;
  });
  const paintEnds=()=>{const rest=categories.scrollWidth-categories.clientWidth-categories.scrollLeft;groups.toggleAttribute('data-back',categories.scrollLeft>4);groups.toggleAttribute('data-on',rest>4);};
  categories.addEventListener('scroll',paintEnds,{passive:true});if(typeof ResizeObserver==='function')new ResizeObserver(paintEnds).observe(categories); /* shown, turned */ groups.append(categories,...ends);
  const retry=create('button','svc-plain','重試分類');retry.type='button';retry.hidden=true;
  retry.addEventListener('click',()=>void (controller.scopeKey?controller.selectCategory(controller.category):controller.refresh()).catch(()=>{}));
  const sale=createSellPart(controller,leave);
  shell.body.append(groups,list,sale.element,notice,retry);shell.foot.append(foot);
  function show(id){
    if(sale.running||buying.running)return;
    mode=id;shell.selectTab(id);told='';paintParts();paint();
  }
  const paintParts=()=>{const buy=mode==='buy';groups.hidden=list.hidden=shell.foot.hidden=!buy;sale.element.hidden=buy||!shop;};
  const labels={SUBMITTING:'送出中',WAITING_CONFIRMATION:'等待伺服器確認',CONFIRMED:'伺服器已確認交易',REJECTED:'交易遭拒絕',UNCERTAIN:'結果待確認，請關閉後重新開啟以核對原交易',CHECKING:'結果確認中',CLOSED:'結果未定（已結案），請以目前的背包、倉庫與金錢為準'};
  scene.render=(state,snapshot,detail)=>{
    scene.dataset.state=state;
    if(cartOf!==(snapshot?.charId??cartOf)){cartOf=snapshot.charId;cart.clear();chosen=null;}
    if(state==='CONFIRMED'&&detail?.commandId&&lastReceipt!==detail.commandId){
      lastReceipt=detail.commandId; // also a late answer to a purchase that was given up on
      if(detail.operation==='BUY')for(const [itemId,quantity] of detail.lines??[[detail.itemId,detail.quantity]]){const bought=cart.get(itemId);if(bought&&(bought.quantity-=quantity)<=0)cart.delete(itemId);}
    }
    lastSnapshot=snapshot;owned=new Map();for(const row of snapshot?.inventory??[])owned.set(row.itemId,(owned.get(row.itemId)??0)+row.amount);
    // Frozen UI has one shop. Do not invent a shop picker or silently choose one.
    shop=snapshot?.available&&snapshot?.shops?.length===1?snapshot.shops[0]:null;
    for(const row of shop?.buy??[])if(cart.has(row.itemId))cart.get(row.itemId).row=row; // the offer and price of now
    if(state!=='IDLE'&&state!=='READY'&&state!=='CONFIRMED'&&!buying.running)told='';
    buying.step();if(buying.running)scene.dataset.state='WAITING_CONFIRMATION'; // several kinds are one purchase on screen; before the keys below ask whether it still runs
    shell.setPlate(shop?.displayName??shop?.npcName??'');
    retry.hidden=!controller.categoryError;retry.disabled=pending()||loading();
    for(const tab of shell.nav.children)tab.disabled=pending()||buying.running;
    const off=pending()||buying.running||controller.stateLoading,chips=JSON.stringify([snapshot?.categories,controller.category,off]); // the same keys stay under a finger
    if(chips!==shownGroups){shownGroups=chips;categories.replaceChildren(...(snapshot?.categories??[]).map(category=>{
      const selected=controller.category===category.id,button=create('button','',category.label);button.type='button';
      button.dataset.category=category.id;button.setAttribute('role','tab');button.setAttribute('aria-selected',String(selected));button.setAttribute('aria-pressed',String(selected));
      button.disabled=off;
      button.addEventListener('click',()=>{chosen=null;told='';void controller.selectCategory(category.id);});
      return button;
    }));}
    paintParts();paint();sale.update();
    // Keep the selected category visible in the swipe row without moving the page.
    const active=mode==='buy'&&categories.querySelector('[aria-selected="true"]');
    if(active&&seenGroup!==controller.category){seenGroup=controller.category;const left=active.offsetLeft-40,right=active.offsetLeft+active.offsetWidth+40; // clear of the arrows
      if(left<categories.scrollLeft)categories.scrollLeft=left;
      else if(right>categories.scrollLeft+categories.clientWidth)categories.scrollLeft=right-categories.clientWidth;}
    paintEnds();
  };
  confirm.addEventListener('click',()=>{
    if(confirm.disabled)return;
    if(sums().price>lastSnapshot.zeny){told='Zeny 不夠，請先減少幾個';return paint();} // spent meanwhile
    told='';chosen=null;buying.start([...cart.values()].flatMap(({row,quantity})=>{ // one command, one kind, at most what Native takes at once
      const parts=[];for(let left=quantity;left>0;left-=row.maxQuantityPerCommand)parts.push({offer:row,item:displayItem(row),unitPrice:row.unitPrice,quantity:Math.min(left,row.maxQuantityPerCommand)});
      return parts;}));
    paint();
  });
  if(film)sale.onDone=()=>merchantCheer(film);
  const inventoryChanged=event=>controller.applyInventory(event.detail);
  window.addEventListener?.('inventory-state',inventoryChanged);
  scene.dispose=()=>{buying.stop('已停止');unwatch();sale.close();window.removeEventListener?.('inventory-state',inventoryChanged);shell.dispose();};
  shell.selectTab(mode);scene.render(controller.state,controller.snapshot,controller.detail);return scene;
}

export function mountMerchant(){
  let scene=null;
  const controller=new MerchantController({update:(state,snapshot,detail)=>{if(scene?.isConnected)scene.render(state,snapshot,detail);}});
  window.addEventListener('merchant-scope-reset',()=>controller.reset());
  registerServiceEntry('MERCHANT', {preview:true,close:()=>{controller.detach();closeSurface();scene=null;}, mount:({host,snapshot,isCurrent,pending=false})=>{
    if(!isCurrent())return;
    controller.snapshot=snapshot; scene=merchantSurface(controller);
    try{openSurface(scene,host);}catch(error){scene.dispose();scene=null;throw error;}
    const activate=fresh=>{controller.snapshot=fresh;scene.render(controller.state,fresh,controller.detail);
      void controller.resume(fresh).catch(e=>{if(scene?.isConnected)scene.querySelector('.town-service-notice').textContent=e.message;});};
    if(pending)return activate;activate(snapshot);
  }});
}
