import {registerServiceEntry} from './service-entry.mjs';
import {RefineController} from './refine-session.mjs';
import {refineRisk} from './refine-contract.mjs';
import {refineAssets} from './refine-assets.mjs';
import {audioControl,playServiceSound,primeServiceSounds,stopServiceSounds} from './service-audio.mjs';
import {createServiceShell,loadStyle} from './service-shell.mjs';
import {ReasonText} from './reason-text.generated.mjs';
import {create,zeny,openSurface,closeSurface,forgeFilm,forgeQuake,forgeSparks,itemIcon,displayItem,REFINE_SOUND} from './krm-frozen-shared.mjs';
const SOUND={strike:refineAssets[REFINE_SOUND.strike[0]],success:refineAssets[REFINE_SOUND.success],fail:refineAssets[REFINE_SOUND.fail]};
const LEVEL=10,SHOW_MS=1000,TEN_MS=1500;
const calm=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
const BIG=16; // from here a success shines one size larger (and from +18 the server tells everyone)
// The client's own item painting, cut out of its paper (/collection-cut/, G8L-211 item window); no cut copy: the painting itself; no painting: the bag icon, small and sharp.
const bigArt=view=>{
  const art=window.roAssetResolver?.resolveItemAsset(view)?.collectionArt,icon=()=>{const node=itemIcon(view);node.classList.add('refine-art-icon');return node;};
  if(art?.verified!==true||!art.webPath)return icon();
  const image=create('img','refine-art'),cut=art.webPath.replace(/\/ro\/client\/collection\/([^/?]+)\.png/,'/ro/client/collection-cut/$1.webp');
  image.alt='';image.decoding='async';image.dataset.detailItem=String(view.itemId);image.__detailItem=view; // the shared item window (item-window-services) reads these
  image.onerror=()=>{if(cut!==art.webPath&&!image.classList.contains('paper')){image.classList.add('paper');image.src=art.webPath;}else image.replaceWith(icon());};
  image.src=cut;return image;
};
const said=value=>ReasonText.display(value);
// Most gear names are asked by ID after the page opens (ro-asset-resolver.js). Until then, or when there is no Chinese name, a plain word stands in: never the number.
const unnamed=view=>view.name.startsWith('道具 #');
const named=(row,word='裝備')=>{const view=displayItem(row);return unnamed(view)?{...view,name:word}:view;};

// 精煉（使用者 12/24）：最上面「全身 +10」免費；+10 以上一件一件衝，只收 Zeny，失敗退一級、不會壞。數字全部由伺服器給，這裡不算機率。
export function refineSurface(controller){
  const stage=create('div','forge-stage');
  let video;
  const shell=createServiceShell({title:'精煉',onClose:()=>window.ServiceEntryContext?.close(),stage:film=>{video=forgeFilm(stage);film.append(stage,audioControl({media:video}).node);}});
  shell.setPlate('Sindri and Brok');
  const scene=shell.root;scene.classList.add('refine-scene');
  const flash=create('span','forge-flash'),slot=create('span','forge-slot forge-slot-item'),burst=create('span','refine-burst'),result=create('span','forge-result'),tenShow=create('div','refine-ten-show');
  tenShow.dataset.noDetail=''; // a tap here skips the show; it never opens an item window
  stage.append(video,flash,slot,burst,result,tenShow);
  const ten=create('button','svc-key refine-ten');ten.type='button';
  const card=create('div','refine-card lg-rim'),name=create('b','refine-name'),step=create('strong','refine-step'),facts=create('dl','refine-facts');card.append(name,step,facts);
  const list=create('div','refine-strip lg-rim');list.setAttribute('role','listbox');list.setAttribute('aria-label','裝備');
  const notice=create('p','svc-note town-service-notice');notice.id='refineStatus';notice.setAttribute('role','status');notice.setAttribute('aria-live','polite');
  const actions=create('div','forge-actions'),button=create('button','svc-key refine-button','強化');button.type='button';actions.append(button);
  shell.body.append(ten,card,list);shell.foot.append(notice,actions);
  const setPhase=phase=>{stage.dataset.phase=phase;};setPhase('wait');
  let selectedIndex=controller.pending?.inventoryIndex??null,active=true,lastReceipt=controller.state==='CONFIRMED'?controller.detail?.commandId:null,started=null,armed=null,tenAt=0,tenFrom=null,picked=false;
  const timers=new Set();
  const later=(fn,ms)=>{const id=setTimeout(()=>{timers.delete(id);if(active)fn();},ms);timers.add(id);return id;};
  const stop=id=>{clearTimeout(id);timers.delete(id);};
  const items=()=>(controller.snapshot?.items??[]).filter(i=>i.options.length||i.reason==='REFINE_TEN_ONLY'||i.inventoryIndex===selectedIndex);
  const worn=item=>Boolean(controller.snapshot?.inventory?.find(r=>r.inventoryIndex===item.inventoryIndex)?.equipMask);
  const selected=()=>items().find(i=>i.inventoryIndex===selectedIndex);
  // The server still sending materials (not switched over yet): its first payable way, never the blessing.
  const optionOf=item=>item&&(item.options.find(o=>o.eligible)??item.options[0]);
  const locked=()=>controller.busy||controller.checking||Boolean(controller.pending);
  const service=()=>controller.snapshot?.services?.length===1?controller.snapshot.services[0]:null;

  let showTimer=0,tenTimers=[];
  const clearShow=()=>{ // the next tap takes the last result away at once
    stop(showTimer);tenTimers.forEach(stop);tenTimers=[];tenShow.replaceChildren();stage.querySelector('.forge-sparks')?.remove();result.textContent='';burst.classList.remove('on','big');stage.classList.remove('forge-quake','forge-quake-strong');setPhase(selected()?'ready':'wait');
  };
  const sparkle=big=>{burst.classList.remove('on','big');if(!calm()){void burst.offsetWidth;burst.classList.toggle('big',Boolean(big));burst.classList.add('on');stage.append(forgeSparks(big?32:18));}};
  const showResult=receipt=>{
    if(lastReceipt===receipt.commandId)return;lastReceipt=receipt.commandId;clearShow();
    if(receipt.operation==='REFINE_TEN'){showTen(receipt.items);return;}
    const success=receipt.outcome==='SUCCESS',after=receipt.refineLevelAfter,broken=receipt.outcome==='BREAK';
    setPhase(success?'result-success':'result-fail');
    result.textContent=success?`成功！ +${after}`:broken?'失敗，裝備損毀':after<receipt.refineLevelBefore?`失敗，退回 +${after}`:`失敗，還是 +${after}`;
    if(broken)selectedIndex=null;
    if(success)sparkle(after>=BIG);else forgeQuake(stage,true);
    playServiceSound(success?SOUND.success:SOUND.fail);
    showTimer=later(clearShow,SHOW_MS);
  };
  const showTen=raised=>{
    setPhase('ten');playServiceSound(SOUND.success);sparkle();
    const lit=raised.map(([,itemId,before,after])=>{
      const cell=create('span','refine-ten-cell'),level=create('b','',`+${before}`);cell.append(itemIcon({itemId}),level);tenShow.append(cell);
      return ()=>{level.textContent=`+${after}`;cell.classList.add('lit');};
    });
    const all=()=>{tenTimers.forEach(stop);tenTimers=[];lit.forEach(run=>run());};
    if(calm())all();else tenTimers=lit.map((run,i)=>later(run,(i+1)*TEN_MS/(lit.length+1)));
    tenShow.onclick=()=>tenTimers.length?all():clearShow();
    result.textContent=`${raised.length} 件升到 +${LEVEL}`;showTimer=later(clearShow,TEN_MS+2500);
  };

  let tenTimer=0,shown='';
  const paintTen=()=>{
    const info=controller.snapshot?.refineTen;stop(tenTimer);
    ten.hidden=!info;if(!info)return; // an older server has no such command
    if(tenFrom!==info){tenFrom=info;tenAt=performance.now()+info.waitMs;}
    const wait=Math.ceil((tenAt-performance.now())/1000);
    ten.disabled=locked()||!info.count||wait>0||!service();
    ten.replaceChildren('全身一鍵 +10',create('small','',!info.count?'已經全部 +10':wait>0?`${wait} 秒後可以再按`:`免費，${info.count} 件`));
    if(info.count&&wait>0)tenTimer=later(paintTen,1000);
  };
  const fact=(label,value,alert=false)=>{const row=create('div',alert?'alert':'');row.append(create('dt','',label),create('dd','',value));return row;};
  let asked='';
  const askNames=()=>{
    const ids=items().filter(i=>unnamed(displayItem(i))).map(i=>i.itemId),key=ids.join();
    if(!key||key===asked)return;asked=key;
    void window.roAssetResolver?.ensureItemNames?.(ids).then(()=>{if(active)paint();});
  };
  const paint=()=>{
    if(!picked&&controller.snapshot?.consistent&&!selected()){const first=items().find(i=>i.options.length&&worn(i))??items().find(i=>i.options.length);if(first)selectedIndex=first.inventoryIndex;picked=true;}
    const item=selected(),view=item&&named(item),option=optionOf(item),snapshot=controller.snapshot,busy=locked(),low=item&&!item.options.length&&view.refine<LEVEL;
    const showing=view?`${view.inventoryIndex}:${view.itemId}`:'';if(showing!==shown){shown=showing;slot.replaceChildren(...(view?[bigArt(view)]:[]));}
    name.textContent=view?view.name:'選一件裝備';
    step.replaceChildren(...(!view?[]:low?[`+${view.refine}`]:!option?[`+${view.refine}　已經最高`]:[`+${view.refine}`,create('i','','→'),`+${view.refine+1}`]));
    const risk=option&&refineRisk(option,false),mayBreak=risk?.mayBreak===true;
    facts.classList.toggle('low',Boolean(low));
    facts.replaceChildren(...(low?[create('div','',worn(item)?`先按上面的「全身一鍵 +${LEVEL}」`:`先穿上，再按「全身一鍵 +${LEVEL}」`),create('div','',`升到 +${LEVEL} 之後就能在這裡強化`)]:!option?[]:[
      ...(option.chance===undefined?[]:[fact('成功率',`${option.chance/100}%`)]),
      fact('失敗',mayBreak?'裝備可能損毀':risk?.mayDowngrade===false?`不退級，還是 +${view.refine}（不會壞）`:`退 ${option.downgradeAmount??''} 級（裝備和卡片都不會壞）`.replace('  ',' '),mayBreak),
      fact('每次',`${option.materialItemId?`${named({itemId:option.materialItemId},'材料').name} × ${option.materialAmount}、`:''}${zeny(option.zeny)}（手上 ${Number(snapshot.zeny).toLocaleString('en-US')}）`,snapshot.zeny<option.zeny)]));
    button.disabled=busy||!option?.eligible||!service()||risk?.riskKnown!==true;button.dataset.state=button.disabled?'disable':'normal';
    button.textContent=armed===item&&mayBreak?'裝備可能損毀，再按一次確定':'強化';
    const at=list.scrollLeft;
    list.replaceChildren(...items().sort((a,b)=>worn(b)-worn(a)).map(entry=>{
      const v=named(entry),cell=create('button','refine-cell forge-list-row');cell.type='button';cell.disabled=busy;cell.dataset.index=String(entry.inventoryIndex);cell.setAttribute('role','option');cell.setAttribute('aria-label',`+${v.refine} ${v.name}${worn(entry)?'，穿著':''}`);
      cell.classList.toggle('selected',entry===item);cell.setAttribute('aria-selected',String(entry===item));cell.classList.toggle('low',!entry.options.length);cell.append(itemIcon(v),create('b','',`+${v.refine}`),...(worn(entry)?[create('small','','穿著')]:[]));
      cell.addEventListener('click',()=>{selectedIndex=entry.inventoryIndex;armed=null;controller.selection=null;notice.textContent='';clearShow();paint();});return cell;
    }));
    list.scrollLeft=at;
    if(!list.children.length)list.append(create('p','svc-note town-service-empty','沒有可以精煉的裝備'));
    paintTen();askNames();
  };
  scene.render=(state,snapshot,detail)=>{
    if(!active)return;scene.dataset.state=state;
    const id=controller.pending?.commandId;
    if(state==='SUBMITTING'&&id&&id!==started){started=id;clearShow();setPhase('process');}
    if(state==='CONFIRMED'&&detail)showResult(detail);
    if(state==='REJECTED'||state==='CLOSED')clearShow();
    notice.textContent=state==='REJECTED'||state==='CLOSED'?said(detail):state==='CHECKING'?'結果確認中':state==='UNCERTAIN'?'結果待確認，點這裡再查一次':state==='RECONCILING'?'等待資料更新，點這裡再查一次':
      !snapshot?.consistent?'正在讀取裝備':snapshot.services?.length!==1?'鐵匠不在，請重新打開':'';
    paint();
  };
  const press=()=>{primeServiceSounds(SOUND.success,SOUND.fail);clearShow();playServiceSound(SOUND.strike);forgeQuake(stage);}; // inside the tap, so iOS lets the result sound play later
  button.addEventListener('click',()=>{
    const item=selected(),option=optionOf(item);if(button.disabled||locked()||!option)return;
    // Only a server without the new table can still break an item: ask once more there.
    if(refineRisk(option,false).mayBreak&&armed!==item){armed=item;paint();return;}
    armed=null;
    try{if(controller.select(item,option,false,service())===false)return;}catch(error){notice.textContent=said(error.message);return;}
    press();void controller.submit({riskConfirmed:true});
  });
  ten.addEventListener('click',()=>{if(ten.disabled||locked())return;press();void controller.raiseAll();});
  notice.tabIndex=0;const check=()=>{if(controller.pending)void controller.checkResult();};notice.addEventListener('click',check);notice.addEventListener('keydown',e=>{if(e.key==='Enter')check();});
  scene.dispose=()=>{active=false;timers.forEach(clearTimeout);timers.clear();stopServiceSounds();video.pause();shell.dispose();};
  scene.render(controller.state,controller.snapshot,controller.detail);return scene;
}
export function mountRefine(){
  let scene;
  void loadStyle('/refine-ten.css');
  const controller=new RefineController({update:(state,snapshot,detail)=>{if(scene?.isConnected)scene.render(state,snapshot,detail);}});
  controller.listenWindows(); // W-C-16/17: the window Native pushes after each refine
  registerServiceEntry('REFINE', {preview:true,close:()=>{controller.detach();closeSurface();scene=null;}, mount:({host,snapshot,isCurrent,pending=false})=>{
    if(!isCurrent())return;
    controller.snapshot=snapshot;scene=refineSurface(controller);openSurface(scene,host);
    const activate=fresh=>{controller.snapshot=fresh;scene.render(controller.state,fresh,controller.detail);
      const generation=controller.generation;
      void controller.resume().catch(e=>{if(generation===controller.generation&&isCurrent())controller.emit('UNCERTAIN',e.message);});};
    if(pending)return activate;activate(snapshot);
  }});
}
