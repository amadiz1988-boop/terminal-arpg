import {registerServiceEntry} from './service-entry.mjs';
import {RefineController} from './refine-session.mjs';
import {refineRisk} from './refine-contract.mjs';
import {refineAssets} from './refine-assets.mjs';
import {MerchantController} from './merchant-ui.mjs';
import {ExchangeController} from './ore-exchange-session.mjs';
import {REFINE_METAL_SHOP} from './merchant-contract.mjs';
import {create,openSurface,closeSurface,roWindow,forgeFilm,forgeSoundToggle,forgeQuake,forgeSparks,forgeSoundAllowed,forgeVolume,itemIcon,displayItem,FORGE_REACTION,REFINE_UI,REFINE_SOUND} from './krm-frozen-shared.mjs';
const asset=src=>refineAssets[src]||src;
// Display names for refine materials the item index may not resolve. Names only:
// prices, success rates and legality always come from the Native projection.
const MATERIAL_NAMES={756:'神之金屬原石',757:'鋁原石',984:'神之金屬',985:'鋁',1010:'強化武器金屬-級數一',1011:'強化武器金屬-級數二',6240:'HD神之金屬',6241:'HD鋁',6635:'鐵匠的祝福',7619:'濃縮鋁',7620:'濃縮神之金屬'};
// Ore exchange display only. Native has no exchange transaction yet, so the
// action stays closed; the ratio mirrors the canonical rAthena refiner script.
const ORE_EXCHANGE=[{from:757,to:985},{from:756,to:984}],ORE_RATIO=5;
const MERCHANT_LABELS={SUBMITTING:'送出中',WAITING_CONFIRMATION:'等待伺服器確認與資料更新',CONFIRMED:'伺服器已確認購買，背包與 Zeny 已更新。',REJECTED:'購買遭拒絕',UNCERTAIN:'結果待確認，請關閉後重新開啟以核對原交易'};
const EXCHANGE_LABELS={SUBMITTING:'兌換送出中',WAITING_CONFIRMATION:'等待伺服器確認',RECONCILING:'等待背包資料核對',REJECTED:'兌換遭拒絕',UNCERTAIN:'結果待確認，請關閉後重新開啟以核對原交易'};
const EXCHANGE_REASONS={EXCHANGE_MATERIAL_INSUFFICIENT:'原石數量不足',EXCHANGE_CAPACITY:'背包空間或負重不足',EXCHANGE_SELECTION_STALE:'兌換資料已更新，請重新確認',EXCHANGE_SERVICE_INVALID:'精煉服務目前無法使用'};
const exchangeReason=code=>EXCHANGE_REASONS[code]||code;
const REASONS={
  REFINE_MATERIAL_MISSING:'背包沒有這種精煉材料。',
  REFINE_INSUFFICIENT_ZENY:'Zeny 不足，無法支付精煉費用。',
  REFINE_BLESSING_MISSING:'背包裡的鐵匠的祝福數量不足。',
  REFINE_BLESSING_INVALID:'目前的精煉階段不能使用鐵匠的祝福。',
  REFINE_LEVEL_UNAVAILABLE:'這件裝備已無法再精煉。',
  REFINE_ITEM_INVALID:'這件裝備目前無法精煉。',
  REFINE_OPTION_INVALID:'精煉材料與裝備不符。',
  REFINE_MATERIAL_OR_OPTION_INVALID:'精煉材料與裝備不符。',
  REFINE_SELECTION_STALE:'精煉資料已更新，請重新選擇。',
  REFINE_RISK_UNKNOWN:'目前精煉風險無法由伺服器確認，暫時無法精煉。',
  REFINE_RISK_CONFIRMATION_REQUIRED:'請先確認精煉風險。',
};
const reasonText=code=>REASONS[code]||(code?'目前無法精煉（'+code+'）。':'目前無法精煉。');
const zenyText=value=>Number(value).toLocaleString('en-US');
const named=itemId=>{const item=displayItem({itemId});return /^物品 #/.test(item.name)&&MATERIAL_NAMES[itemId]?{...item,name:MATERIAL_NAMES[itemId]}:item;};
// Native may project the database success rate (0~10000). Without it the UI shows no rate.
const chanceKnown=option=>Number.isSafeInteger(option?.chance)&&option.chance>=0&&option.chance<=10000;
const chanceText=option=>Number((option.chance/100).toFixed(2))+'%';
const owned=item=>(item?.options??[]).filter(o=>o.reason!=='REFINE_MATERIAL_MISSING');
function failureText(risk){
  if(!risk?.riskKnown)return '無法確認';
  if(risk.mayBreak&&risk.mayDowngrade)return '可能損毀或降級';
  if(risk.mayBreak)return '裝備可能損毀';
  if(risk.mayDowngrade)return '精煉等級可能降低';
  return '不會損毀或降級';
}

export function refineSurface(controller){
  const scene=create('div','town-service-scene refine-scene');
  const frame=roWindow('精煉','Sindri and Brok');frame.classList.add('forge-window');
  const stage=create('div','forge-stage'),video=forgeFilm(stage),reaction=create('img','forge-reaction');reaction.alt='';
  const flash=create('span','forge-flash'),plate=create('span','forge-plate');
  const slot=create('span','forge-slot forge-slot-item');slot.title='精煉中的裝備';
  const material=create('button','forge-slot forge-slot-material'),blessing=create('button','forge-slot forge-slot-blessing');
  material.type=blessing.type='button';
  const result=create('span','forge-result');
  stage.append(video,reaction,flash,plate,material,blessing,slot,result,forgeSoundToggle(video));
  // The film stays unobstructed; list, details and actions use the space below it.
  const listPanel=create('div','forge-list'),list=create('div','forge-list-rows');
  listPanel.append(create('div','forge-list-title','可精煉裝備'),list);
  const info=create('dl','forge-info');
  const notice=create('p','town-service-notice');notice.id='refineStatus';notice.setAttribute('role','status');notice.setAttribute('aria-live','polite');
  const actions=create('div','forge-actions'),button=create('button','refine-button');button.type='button';button.setAttribute('aria-label','精煉');
  const cost=create('span','refine-cost');button.append(cost);
  const again=create('button','forge-result-button forge-again','再次精煉'),back=create('button','forge-result-button forge-return','返回');again.type=back.type='button';actions.append(button,again,back);
  const foot=create('div','forge-detail-foot');foot.append(notice,actions);
  const detail=create('div','forge-detail');detail.append(info,foot);
  // Panel tabs: refine, refine-metal purchase (Merchant contract) and ore exchange.
  const tabBar=create('div','forge-tabs');tabBar.setAttribute('role','tablist');
  const tabButtons=[['refine','精煉'],['metal','購買金屬'],['ore','礦石兌換']].map(([id,label])=>{
    const tabButton=create('button','forge-tab',label);tabButton.type='button';tabButton.dataset.tab=id;tabButton.setAttribute('role','tab');
    tabButton.addEventListener('click',()=>selectTab(id));return tabButton;
  });
  tabBar.append(...tabButtons);
  const shopPane=create('div','forge-shop-pane'),shopNotice=create('p','town-service-notice forge-shop-notice');shopNotice.setAttribute('role','status');shopNotice.setAttribute('aria-live','polite');
  const panel=create('div','forge-panel');panel.append(tabBar,listPanel,detail,shopPane);
  const body=create('div','forge-refine');body.append(stage,panel);frame.append(body);scene.append(frame);
  const setPhase=phase=>{stage.dataset.phase=phase;body.dataset.phase=phase;};setPhase('wait');
  let selectedIndex=controller.pending?.inventoryIndex??null,option=null,useBlessing=false,remindOff=false,active=true,lastReceipt=controller.state==='CONFIRMED'?controller.detail?.commandId:null,animationUntil=0,startedCommand=null;
  let tab='refine',merchantLoaded=false,lastPurchase=null;
  const quantities=new Map();
  const merchant=new MerchantController({update:(state,snapshot,detail)=>{if(active)paintShop(state,detail);}});
  let exchangeLoaded=false,lastExchange=null;
  const exchangeQuantities=new Map();
  const exchange=new ExchangeController({update:state=>{
    if(!active)return;
    // A confirmed exchange changes the bag: refresh the refine snapshot so material slots follow Native.
    if(state==='CONFIRMED'&&exchange.detail?.commandId!==lastExchange){lastExchange=exchange.detail?.commandId;if(!locked())void controller.refresh().catch(()=>{});}
    paintShop();
  }});
  const exchangePending=()=>exchange.busy||Boolean(exchange.pending);
  const timers=new Set(),audio=new Set();
  const later=(fn,ms)=>{const id=setTimeout(()=>{timers.delete(id);if(active)fn();},ms);timers.add(id);return id;};
  const selected=()=>controller.snapshot?.items?.find(i=>i.inventoryIndex===selectedIndex);
  const service=()=>controller.snapshot?.services?.length===1?controller.snapshot.services[0]:null;
  const problem=()=>selected()&&!service()?'精煉服務入口尚未唯一確認。':'';
  const locked=()=>controller.busy||controller.checking||Boolean(controller.pending)||Date.now()<animationUntil;
  const busyNow=()=>locked()||stage.dataset.phase==='process'||stage.dataset.phase.startsWith('result');
  const sound=src=>{if(video.muted||!forgeSoundAllowed()||!active)return;const a=new Audio(asset(src));a.volume=Math.min(1,forgeVolume()/0.7);audio.add(a);a.addEventListener('ended',()=>audio.delete(a),{once:true});void a.play().catch(()=>{});};
  const hint=(text,target)=>{
    notice.textContent=text;
    if(!target)return;
    target.classList.remove('forge-hint');void target.offsetWidth;target.classList.add('forge-hint');
    later(()=>target.classList.remove('forge-hint'),1100);
  };
  const askEquipment=()=>hint('請先從下方清單選擇要精煉的裝備。',listPanel);
  const askMaterial=()=>hint('請先放置精煉材料：點擊左側藍色材料格。',material);
  // A placed material follows the current Native snapshot; a vanished option is cleared.
  const resolve=()=>{
    const item=selected();
    if(option&&!item?.options.includes(option)){
      const next=item?.options.find(o=>o.costType===option.costType&&o.materialItemId===option.materialItemId);
      option=next&&next.reason!=='REFINE_MATERIAL_MISSING'?next:null;
    }
    if(useBlessing&&!(option?.blessingAllowed&&option?.blessingEligible))useBlessing=false;
  };
  const dialog=title=>{
    scene.querySelector('.town-service-quantity')?.remove();
    const overlay=create('div','town-service-quantity'),form=create('form','window town-service-quantity-window refine-dialog');
    form.setAttribute('role','dialog');form.setAttribute('aria-modal','true');form.setAttribute('aria-label',title);
    const content=create('div','town-service-quantity-body refine-options-body'),buttons=create('div','town-service-quantity-actions');
    form.append(create('div','titlebar',title),content,buttons);overlay.append(form);scene.append(overlay);
    const close=()=>{overlay.remove();button.focus();};
    form.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();close();}});
    overlay.addEventListener('click',event=>{if(event.target===overlay)close();});
    return {overlay,form,content,buttons,close};
  };
  const placeMaterial=candidate=>{
    option=candidate;useBlessing=false;controller.selection=null;
    notice.textContent=candidate.eligible?'':reasonText(candidate.reason);
    paint();
  };
  const materialSummary=candidate=>{
    const parts=[zenyText(candidate.zeny)+' Zeny'];
    if(chanceKnown(candidate))parts.push('成功率 '+chanceText(candidate));
    parts.push('失敗時：'+failureText(refineRisk(candidate,false)));
    if(!candidate.eligible)parts.push(reasonText(candidate.reason));
    return parts.join(' · ');
  };
  const materialPicker=(item,choices)=>{
    const snapshot=controller.snapshot,{overlay,content,buttons,close}=dialog('選擇精煉材料');
    content.classList.add('refine-material-body');
    content.append(create('strong','','+'+item.currentRefine+' '+displayItem(item).name));
    for(const candidate of choices){
      const view=named(candidate.materialItemId),row=create('button','refine-material-row'),text=create('span','refine-material-text');
      row.type='button';row.classList.toggle('selected',candidate===option);
      text.append(create('b','',view.name+' × '+candidate.materialAmount),create('small','',materialSummary(candidate)));
      row.append(itemIcon(view),text);
      row.addEventListener('click',()=>{
        overlay.remove();
        if(controller.snapshot!==snapshot||selected()!==item){option=null;hint(reasonText('REFINE_SELECTION_STALE'));paint();return;}
        placeMaterial(candidate);material.focus();
      });
      content.append(row);
    }
    const cancel=create('button','','取消');cancel.type='button';cancel.addEventListener('click',close);buttons.append(cancel);
    content.querySelector('.refine-material-row')?.focus();
  };
  const materialClick=()=>{
    if(busyNow())return;
    const item=selected();if(!item){askEquipment();return;}
    const choices=owned(item);
    if(!choices.length){
      const need=[...new Set(item.options.map(o=>named(o.materialItemId).name))].join('、');
      hint('背包沒有精煉材料。這件裝備需要：'+need+'。',material);return;
    }
    if(choices.length===1){if(option===choices[0]){option=null;useBlessing=false;notice.textContent='已取下精煉材料。';paint();}else placeMaterial(choices[0]);return;}
    materialPicker(item,choices);
  };
  const blessingClick=()=>{
    if(busyNow())return;
    if(!selected()){askEquipment();return;}
    if(!option){askMaterial();return;}
    if(!option.blessingAllowed){hint('目前的精煉階段不使用鐵匠的祝福。');return;}
    if(!option.blessingEligible){hint(option.blessingReason==='REFINE_BLESSING_MISSING'?'鐵匠的祝福不足，此階段需要 '+option.blessingAmount+' 個。':reasonText(option.blessingReason),blessing);return;}
    useBlessing=!useBlessing;controller.selection=null;
    notice.textContent=useBlessing?'已放入鐵匠的祝福 × '+option.blessingAmount+'。':'已取下鐵匠的祝福。';paint();
  };
  const submitRefine=(item,candidate,riskConfirmed)=>{
    try{
      if(controller.select(item,candidate,useBlessing,service())===false)return;
      void controller.submit({riskConfirmed});
    }catch(error){hint(reasonText(error.message));paint();}
  };
  const confirmDialog=(item,candidate,risk,remind)=>{
    const snapshot=controller.snapshot,{overlay,form,content,buttons,close}=dialog('精煉確認');
    const view=named(candidate.materialItemId),risky=risk.mayBreak===true||risk.mayDowngrade===true;
    content.append(create('strong','','+'+item.currentRefine+' '+displayItem(item).name),
      create('p','refine-confirm-cost',view.name+' × '+candidate.materialAmount+' · '+zenyText(candidate.zeny)+' Zeny'));
    let quiet=null;
    if(remind){
      content.append(create('p','refine-confirm-blessing',candidate.blessingEligible?
        '未套用鐵匠的祝福（此階段可放入 '+candidate.blessingAmount+' 個），是否繼續精煉？':
        '未套用鐵匠的祝福（此階段需要 '+candidate.blessingAmount+' 個，背包數量不足），是否繼續精煉？'));
      const label=create('label','refine-blessing-choice');quiet=create('input');quiet.type='checkbox';
      label.append(quiet,create('span','','本次介面不再提醒'));content.append(label);
    }
    if(risky){
      const risks=[...(risk.mayBreak===true?['裝備可能損毀']:[]),...(risk.mayDowngrade===true?['精煉等級可能降低']:[])];
      const warning=create('p','refine-option-warning',risks.join('；')+'。請確認接受上述風險後再精煉。');warning.setAttribute('role','status');content.append(warning);
    }
    const cancel=create('button','','取消'),confirm=create('button','primary',risky?'確認風險並精煉':'繼續精煉');cancel.type='button';confirm.type='submit';
    const remember=()=>{if(quiet?.checked)remindOff=true;};
    cancel.addEventListener('click',()=>{remember();close();});
    form.addEventListener('submit',event=>{
      event.preventDefault();if(locked())return;remember();overlay.remove();
      if(controller.snapshot!==snapshot||selected()!==item||option!==candidate){hint(reasonText('REFINE_SELECTION_STALE'));paint();return;}
      submitRefine(item,candidate,risky);
    });
    buttons.append(cancel,confirm);confirm.focus();
  };
  const refineClick=()=>{
    if(button.disabled)return;
    resolve();
    const item=selected();if(!item){askEquipment();return;}
    if(!option){askMaterial();return;}
    if(useBlessing?!(option.blessingAllowed&&option.blessingEligible):!option.eligible){hint(reasonText(useBlessing?option.blessingReason:option.reason));return;}
    const risk=refineRisk(option,useBlessing);
    if(!risk.riskKnown){hint(reasonText('REFINE_RISK_UNKNOWN'));return;}
    const remind=option.blessingAllowed&&!useBlessing&&!remindOff;
    if(remind||risk.mayBreak===true||risk.mayDowngrade===true)confirmDialog(item,option,risk,remind);
    else submitRefine(item,option,false);
  };
  const infoRow=(label,value,className='')=>{const dt=create('dt',className,label),dd=create('dd',className,value);info.append(dt,dd);};
  const paint=()=>{
    resolve();
    const item=selected(),view=item&&displayItem(item),busy=busyNow();
    plate.textContent=view?'+'+view.refine+' '+view.name:'請選擇要精煉的裝備';plate.classList.toggle('empty',!view);
    slot.replaceChildren(...(view?[itemIcon(view)]:[]));
    const mat=option&&named(option.materialItemId);
    material.replaceChildren(...(mat?[itemIcon(mat)]:[]));material.classList.toggle('filled',Boolean(mat));
    material.classList.toggle('forge-awaiting',Boolean(item)&&!mat&&!busy);
    material.title=mat?'精煉材料：'+mat.name+'（點擊更換）':'精煉材料：點擊放置';material.setAttribute('aria-label',material.title);material.disabled=busy;
    const bless=option?.blessingAllowed?named(option.blessingItemId):null;
    blessing.replaceChildren(...(useBlessing&&bless?[itemIcon(bless),create('b','forge-slot-count',String(option.blessingAmount))]:[]));
    blessing.classList.toggle('filled',useBlessing);blessing.classList.toggle('available',Boolean(bless)&&!useBlessing);
    blessing.title=!option?'鐵匠的祝福':!option.blessingAllowed?'鐵匠的祝福：此階段不使用':useBlessing?'鐵匠的祝福：已放入（點擊取下）':'鐵匠的祝福：點擊放入';
    blessing.setAttribute('aria-label',blessing.title);blessing.disabled=busy;
    button.disabled=!item||!service()||busy;button.dataset.state=button.disabled?'disable':'normal';
    cost.textContent=option?zenyText(option.zeny):'';
    again.disabled=locked()||!controller.snapshot?.items?.some(i=>i.inventoryIndex===selectedIndex);
    info.replaceChildren();
    infoRow('精煉材料',mat?mat.name+' × '+option.materialAmount:item?'尚未放置':'—',item&&!mat?'pending':'');
    infoRow('費用',option?zenyText(option.zeny)+' Zeny':'—');
    if(option&&chanceKnown(option))infoRow('成功率',chanceText(option));
    infoRow('失敗時',option?failureText(refineRisk(option,useBlessing)):'—');
    infoRow('鐵匠的祝福',!option?'—':!option.blessingAllowed?'此階段不使用':useBlessing?'已放入 × '+option.blessingAmount:option.blessingEligible?'可放入 × '+option.blessingAmount:'需要 × '+option.blessingAmount+'（不足）');
    infoRow('持有 Zeny',controller.snapshot?.consistent?zenyText(controller.snapshot.zeny):'—');
    list.replaceChildren(...(controller.snapshot?.items??[]).filter(i=>i.options.length).map(candidate=>{
      const rowView=displayItem(candidate),row=create('button','forge-list-row');row.type='button';row.disabled=busy;row.dataset.index=String(candidate.inventoryIndex);
      row.classList.toggle('selected',candidate.inventoryIndex===selectedIndex);row.append(itemIcon(rowView),create('span','','+'+rowView.refine+' '+rowView.name));
      row.addEventListener('click',()=>{
        if(selectedIndex!==candidate.inventoryIndex){selectedIndex=candidate.inventoryIndex;option=null;useBlessing=false;}
        controller.selection=null;setPhase('ready');paint();
        notice.textContent=problem()||(option?'':owned(candidate).length?'點擊藍色材料格放置精煉材料。':'背包沒有這件裝備需要的精煉材料。');
      });
      return row;
    }));
    if(!list.children.length)list.append(create('span','town-service-empty','沒有可精煉的裝備'));
  };
  const metalShop=()=>{const snapshot=merchant.snapshot;return snapshot?.consistent&&snapshot.available?snapshot.shops.find(s=>s.npcName===REFINE_METAL_SHOP)??null:null;};
  const ownedCount=itemId=>(merchant.snapshot?.inventory??[]).filter(i=>i.itemId===itemId).reduce((sum,i)=>sum+(Number.isSafeInteger(i.amount)?i.amount:0),0);
  const shopPending=()=>merchant.busy||Boolean(merchant.pending);
  const shopRow=(fromId,toText,extra)=>{
    const view=named(fromId),row=create('div','forge-shop-row'),text=create('span','forge-shop-text');
    text.append(create('b','',view.name),create('small','',toText));
    row.append(itemIcon(view),text,...extra);return row;
  };
  function paintShop(state=merchant.state,detail=merchant.detail){
    if(tab==='refine')return;
    const snapshot=merchant.snapshot,busy=shopPending()||exchangePending();
    for(const button of tabButtons)button.disabled=busy&&button.dataset.tab!==tab;
    const head=create('div','forge-shop-head'),rows=create('div','forge-shop-rows');
    head.append(create('b','',tab==='metal'?'購買強化金屬':'礦石兌換'),create('span','forge-shop-wallet',snapshot?.consistent?'持有 '+zenyText(snapshot.zeny)+' Zeny':'讀取中'));
    shopNotice.textContent=MERCHANT_LABELS[state]||'';
    if(typeof detail==='string')shopNotice.textContent+='：'+(/ZENY/i.test(detail)?'Zeny 不足':/WEIGHT|CAPACITY|INVENTORY/i.test(detail)?'背包空間或負重不足':detail);
    if(tab==='metal'){
      const shop=metalShop();
      if(!snapshot)shopNotice.textContent='讀取商店資料中…';
      else if(!snapshot.consistent)shopNotice.textContent='等待商店資料（'+(snapshot.reason||'讀取中')+'）';
      else if(!shop)shopNotice.textContent='強化金屬商店尚未開放。';
      for(const offer of shop?.buy??[]){
        const quantity=create('input','forge-shop-quantity'),total=create('span','forge-shop-total'),buy=create('button','forge-shop-buy','購買');
        quantity.type='number';quantity.min='1';quantity.max=String(offer.maxQuantityPerCommand);quantity.step='1';quantity.inputMode='numeric';
        quantity.value=String(quantities.get(offer.itemId)??1);quantity.setAttribute('aria-label',named(offer.itemId).name+' 購買數量');buy.type='button';
        const amount=()=>{const value=Number(quantity.value);return Number.isSafeInteger(value)&&value>=1&&value<=offer.maxQuantityPerCommand?value:null;};
        // Display only: Native re-resolves price, Zeny and capacity at execution.
        const update=()=>{const value=amount();quantities.set(offer.itemId,value??1);total.textContent=value?'合計 '+zenyText(value*offer.unitPrice)+' Zeny':'數量 1～'+offer.maxQuantityPerCommand;buy.disabled=busy||!value;};
        quantity.addEventListener('input',update);
        buy.addEventListener('click',()=>{
          const value=amount();if(!value||shopPending())return;
          void merchant.submit(shop,offer,'BUY',value).catch(error=>{shopNotice.textContent=error.message==='MERCHANT_SELECTION_STALE'?'商店資料已更新，請重新確認。':error.message;});
        });
        update();quantity.disabled=busy;
        rows.append(shopRow(offer.itemId,'單價 '+zenyText(offer.unitPrice)+' Zeny · 持有 '+ownedCount(offer.itemId),[quantity,total,buy]));
      }
    }else{
      const refineSnapshot=controller.snapshot,offers=refineSnapshot?.consistent?refineSnapshot.exchanges??[]:[];
      const inventoryAmount=itemId=>(refineSnapshot?.inventory??[]).filter(i=>i.itemId===itemId).reduce((sum,i)=>sum+(Number.isSafeInteger(i.amount)?i.amount:0),0);
      head.lastChild.textContent=refineSnapshot?.consistent?'持有 '+zenyText(refineSnapshot.zeny)+' Zeny':'讀取中';
      if(offers.length){
        // Native projects each recipe, its ratio and the largest legal batch count.
        const exchangeBusy=exchangePending(),exchangeService=service();
        for(const offer of offers){
          const quantity=create('input','forge-shop-quantity'),total=create('span','forge-shop-total');
          quantity.type='number';quantity.min='1';quantity.max=String(Math.max(1,offer.maxBatches));quantity.step='1';quantity.inputMode='numeric';
          quantity.value=String(Math.min(exchangeQuantities.get(offer.fromItemId)??offer.maxBatches,offer.maxBatches)||1);
          quantity.setAttribute('aria-label',named(offer.toItemId).name+' 兌換數量');
          const exchangeOne=create('button','forge-shop-buy','兌換'),exchangeAll=create('button','forge-shop-buy','全部兌換');exchangeOne.type=exchangeAll.type='button';
          const amount=()=>{const value=Number(quantity.value);return Number.isSafeInteger(value)&&value>=1&&value<=offer.maxBatches?value:null;};
          const update=()=>{const value=amount();exchangeQuantities.set(offer.fromItemId,value??1);
            total.textContent=offer.maxBatches?(value?'用 '+zenyText(value*offer.ratio)+' 個換 '+value+' 個':'數量 1～'+offer.maxBatches):'原石不足 '+offer.ratio+' 個';
            exchangeOne.disabled=exchangeBusy||!exchangeService||!value;exchangeAll.disabled=exchangeBusy||!exchangeService||!offer.maxBatches;};
          quantity.addEventListener('input',update);quantity.disabled=exchangeBusy||!offer.maxBatches;
          const send=batches=>{if(!exchangePending())void exchange.submit(offer,batches,exchangeService);};
          exchangeOne.addEventListener('click',()=>{const value=amount();if(value)send(value);});
          exchangeAll.addEventListener('click',()=>send(offer.maxBatches));
          update();
          rows.append(shopRow(offer.fromItemId,offer.ratio+' 個換 1 個'+named(offer.toItemId).name+' · 持有 '+inventoryAmount(offer.fromItemId),[quantity,total,exchangeOne,exchangeAll]));
        }
        shopNotice.textContent=EXCHANGE_LABELS[exchange.state]||'';
        if(typeof exchange.detail==='string')shopNotice.textContent+='：'+exchangeReason(exchange.detail);
        else if(exchange.state==='CONFIRMED'&&exchange.detail)shopNotice.textContent='已兌換 '+exchange.detail.batches+' 個'+named(exchange.detail.toItemId).name+'，背包已核對。';
        if(!exchangeService)shopNotice.textContent='精煉服務入口尚未唯一確認。';
      }else{
        for(const recipe of ORE_EXCHANGE){
          // Closed until Native projects exchange offers in the refine catalog.
          const owned=inventoryAmount(recipe.from),batches=Math.floor(owned/ORE_RATIO);
          const quantity=create('input','forge-shop-quantity'),total=create('span','forge-shop-total',batches?'可換 '+batches+' 個':'原石不足 '+ORE_RATIO+' 個');
          quantity.type='number';quantity.value=String(Math.max(1,batches));quantity.disabled=true;quantity.setAttribute('aria-label',named(recipe.to).name+' 兌換數量');
          const exchangeOne=create('button','forge-shop-buy','兌換'),exchangeAll=create('button','forge-shop-buy','全部兌換');
          exchangeOne.type=exchangeAll.type='button';exchangeOne.disabled=exchangeAll.disabled=true;
          rows.append(shopRow(recipe.from,ORE_RATIO+' 個換 1 個'+named(recipe.to).name+' · 持有 '+(refineSnapshot?.consistent?owned:'—'),[quantity,total,exchangeOne,exchangeAll]));
        }
        shopNotice.textContent='礦石兌換尚未開放（等待伺服器提供兌換交易）。';
      }
    }
    head.insertBefore(shopNotice,head.lastChild);
    shopPane.replaceChildren(head,rows);
    // A confirmed purchase changes the bag: refresh the refine snapshot so placed materials follow Native.
    if(state==='CONFIRMED'&&detail?.commandId&&detail.commandId!==lastPurchase){lastPurchase=detail.commandId;if(!locked())void controller.refresh().catch(()=>{});}
  }
  const selectTab=id=>{
    if((shopPending()||exchangePending())&&id!==tab)return;
    tab=id;panel.dataset.tab=id;
    for(const button of tabButtons){button.classList.toggle('active',button.dataset.tab===id);button.setAttribute('aria-selected',String(button.dataset.tab===id));}
    if(id==='metal'&&!merchantLoaded){merchantLoaded=true;void merchant.resume().catch(error=>merchant.emit('UNCERTAIN',merchant.snapshot,error.message));}
    if(id==='ore'&&!exchangeLoaded){exchangeLoaded=true;exchange.snapshot=controller.snapshot;void exchange.resume().catch(error=>exchange.emit('UNCERTAIN',error.message));}
    paintShop();
  };
  const startAnimation=()=>{
    const id=controller.pending?.commandId;if(!id||id===startedCommand)return;startedCommand=id;animationUntil=Date.now()+1400;setPhase('process');
    [0,420,840].forEach((at,index)=>later(()=>{forgeQuake(stage,index===2);sound(REFINE_SOUND.strike[index]);},at));
    later(()=>{animationUntil=0;scene.render(controller.state,controller.snapshot,controller.detail);},1400);
  };
  const showResult=receipt=>{
    if(lastReceipt===receipt.commandId)return;lastReceipt=receipt.commandId;
    const success=receipt.outcome==='SUCCESS',item=displayItem({itemId:receipt.itemId});
    setPhase(success?'result-success':'result-fail');video.pause();reaction.src=asset(FORGE_REACTION[success?'success':'fail']);stage.querySelector('.forge-sparks')?.remove();
    if(success){stage.append(forgeSparks(28));result.textContent='精煉成功！ +'+receipt.refineLevelAfter+' '+item.name;}
    else if(receipt.outcome==='BREAK'){result.textContent='精煉失敗… +'+receipt.refineLevelBefore+' '+item.name+' 已損毀';selectedIndex=null;option=null;useBlessing=false;}
    else result.textContent='精煉失敗… '+(receipt.outcome==='DOWNGRADE'?'裝備降級':receipt.outcome==='PRESERVED'?'裝備受到保護':'裝備保留')+' +'+receipt.refineLevelAfter+' '+item.name;
    forgeQuake(stage,!success);sound(REFINE_SOUND[success?'success':'fail']);
  };
  scene.render=(state,snapshot,detail)=>{
    if(!active)return;scene.dataset.state=state;
    if(state==='SUBMITTING')startAnimation();
    if(state==='CONFIRMED'&&detail&&Date.now()>=animationUntil)showResult(detail);
    if(['REJECTED','UNCERTAIN','RECONCILING','WAITING_CONFIRMATION'].includes(state)){
      notice.textContent=state==='REJECTED'?'精煉遭拒絕：'+reasonText(detail||''):state==='UNCERTAIN'?'結果待確認，點此核對原交易；也可關閉後重新開啟。':'等待伺服器確認與資料核對';
      if(state==='REJECTED')setPhase(selected()?'ready':'wait');
    }else if(state==='CONFIRMED')notice.textContent='伺服器已確認精煉結果，背包與 Zeny 資料已核對。';
    else if(!snapshot?.consistent)notice.textContent='等待精煉資料';
    else if(problem())notice.textContent=problem();
    paint();if(tab!=='refine')paintShop();
  };
  const reset=()=>{
    if(locked())return;stage.querySelector('.forge-sparks')?.remove();result.textContent='';setPhase(selected()?'ready':'wait');controller.selection=null;useBlessing=false;notice.textContent=problem();
    void video.play().catch(()=>{video.muted=true;return video.play();}).catch(()=>{});paint();
  };
  button.addEventListener('pointerdown',()=>{if(!button.disabled)button.dataset.state='press';});
  for(const type of ['pointerup','pointerleave'])button.addEventListener(type,()=>{if(!button.disabled)button.dataset.state='normal';});
  button.addEventListener('click',refineClick);material.addEventListener('click',materialClick);blessing.addEventListener('click',blessingClick);
  again.addEventListener('click',()=>{reset();if(selected())refineClick();});back.addEventListener('click',reset);
  notice.tabIndex=0;const check=()=>{if(controller.pending)void controller.checkResult();};notice.addEventListener('click',check);notice.addEventListener('keydown',e=>{if(e.key==='Enter')check();});
  scene.dispose=()=>{active=false;timers.forEach(clearTimeout);for(const a of audio){a.pause();a.removeAttribute('src');a.load();}video.pause();};
  selectTab('refine');scene.render(controller.state,controller.snapshot,controller.detail);return scene;
}
export function mountRefine(){
  let scene;
  const controller=new RefineController({update:(state,snapshot,detail)=>{if(scene?.isConnected)scene.render(state,snapshot,detail);}});
  registerServiceEntry('REFINE', {preview:true,close:closeSurface, mount:({host,snapshot,isCurrent,pending=false})=>{
    if(!isCurrent())return;
    controller.snapshot=snapshot;scene=refineSurface(controller);openSurface(scene,host);
    const activate=fresh=>{controller.snapshot=fresh;scene.render(controller.state,fresh,controller.detail);
      void controller.resume().catch(e=>controller.emit('UNCERTAIN',e.message));};
    if(pending)return activate;activate(snapshot);
  }});
}
