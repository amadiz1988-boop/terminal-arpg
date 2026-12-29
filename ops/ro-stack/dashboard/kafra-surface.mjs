import {registerServiceEntry} from './service-entry.mjs';
import {KafraController,kafraReasonMessage} from './kafra-ui.mjs';
import {createTradeList} from './trade-list.mjs';
import {createTradeQueue,stopWhenAway} from './trade-queue.mjs';
import {JUNK_ITEMS} from './bag-junk-items.mjs';
import {NO_STORAGE_ITEMS} from './no-storage-items.mjs';
import {createServiceShell} from './service-shell.mjs';
import {create,openSurface,closeSurface,displayItem,lateNames,forgeSoundToggle} from './krm-frozen-shared.mjs';
import {KAFRA_ROTATION_STORAGE_KEY,resolveKafraTheme,takeKafraImage,takeKafraFilm,isKafraFilmTheme} from './kafra-themes.mjs';
import {kafraFilm} from './kafra-film.mjs';
import {readCell,saveCell} from './service-rotation.mjs';

const categories={Healing:'消耗',Usable:'消耗',DelayConsume:'消耗',Cash:'消耗',Weapon:'裝備',Armor:'裝備',Card:'卡片'};
// The rows of the shared list (trade-list.mjs). A key is the item itself, not its slot: Native sorts the storage between two trades. `row` stays the snapshot's own object.
const identityKey=row=>{const {internalId:_internalId,equip:_equip,equipSwitch:_equipSwitch,favorite:_favorite,...own}=row.itemIdentity;return JSON.stringify([row.itemId,own]);};
// rAthena storage_additem: the item, or a card in one of its slots, is NoStorage, or it is bound to more than the account (BOUND_ACCOUNT 1).
const unstorable=(row,asset)=>NO_STORAGE_ITEMS.has(row.itemId)||Number(row.itemIdentity.bound)>1||(row.itemIdentity.cards??[]).slice(0,asset?.slots??0).some(card=>NO_STORAGE_ITEMS.has(card));
export function kafraLines(snapshot,operation,display=displayItem){
  if(!snapshot?.consistent)return [];
  const deposit=operation==='DEPOSIT',seen=new Map(),line=(row,storage)=>{
    const item=display(row),storId=storage?.storId??snapshot.storId??0,key=`${storId}:${identityKey(row)}`,nth=(seen.get(key)??0)+1;seen.set(key,nth);
    const asset=window.roAssetResolver?.resolveItemAsset?.(row),locked=deposit&&Number(row.fv??row.itemIdentity.favorite)>0,kept=deposit&&unstorable(row,asset);
    return {key:`${key}:${nth}`,item,row,storId,quantity:row.amount,group:JUNK_ITEMS.has(row.itemId)?'雜物':asset?.category==='costume'?'裝備':categories[asset?.type]??'其他',
      locked,fixed:kept||Boolean(storage&&!storage.available),unsure:false,valuable:false,ticked:false,tag:kept?'不能存倉':storId?`擴充倉 ${storId}`:''};
  };
  if(deposit)return snapshot.inventory.filter(row=>!row.itemIdentity.equip&&!row.itemIdentity.equipSwitch).map(row=>line(row));
  return [...snapshot.storage.map(row=>line(row)),...(snapshot.extensions??[]).flatMap(ext=>ext.storage.map(row=>line(row,ext)))];
}
// The same item in the snapshot of now; `taken`: rows another line of the same command has.
export function kafraRow(snapshot,line,operation,taken=new Set()){
  const rows=operation==='DEPOSIT'?snapshot?.inventory:line.storId===(snapshot?.storId??0)?snapshot?.storage:snapshot?.extensions?.find(ext=>ext.storId===line.storId)?.storage;
  const same=(rows??[]).filter(row=>!taken.has(row)&&identityKey(row)===identityKey(line.row)),index=operation==='DEPOSIT'?'inventoryIndex':'storageIndex';
  return same.find(row=>row[index]===line.row[index])??same[0]??null;
}
const readPreference=readCell,savePreference=saveCell; // the same cell the World Tree home reads (kafra-themes.mjs peekKafra)
// The presentation manifest, loaded once by mountKafra; the World Tree home reads the next costume from it.
let manifestLoad=null;
export const kafraManifest=()=>manifestLoad??Promise.reject(Error('卡普拉素材清單尚未讀取'));
// quiet: the portable storage (portable-service.mjs), no film. leave: where × and 完成 go; say: the words of a refusal.
export function kafraSurface(controller,manifest,{title='倉庫',quiet=false,leave=()=>window.ServiceEntryContext?.close(),say=kafraReasonMessage}={}){
  // One Storage presentation for everyone (the manifest default); no theme picker.
  const theme=quiet?null:resolveKafraTheme(manifest,null);
  let rotation;try{rotation=JSON.parse(readPreference(KAFRA_ROTATION_STORAGE_KEY));}catch{rotation=null;}
  let film=null,shownImage='',active=true,side='DEPOSIT',lastReceipt=controller.state==='CONFIRMED'?controller.detail?.commandId:null;
  // One board: 存入 / 取出 over the shared list. The list, the ticks and the queue of each side stay while the other is shown.
  const shell=createServiceShell({title,quiet,tabs:[{id:'DEPOSIT',label:'存入'},{id:'WITHDRAW',label:'取出'}],onTab:id=>{if(parts[side].queue.running)return;side=id;paint();},
    onClose:leave,stage:quiet?null:stage=>{
      let pick;
      if(isKafraFilmTheme(manifest,theme)){
        // A different costume on every open; the shock segment plays on entry.
        pick=takeKafraFilm(manifest,theme,rotation);film=kafraFilm(pick,stage);stage.append(film,forgeSoundToggle(film.sound));shownImage=`${pick.theme}/${pick.film.id}`;
      }else{
        const art=create('img','kafra-art');art.alt='卡普拉服務人員';stage.append(art,forgeSoundToggle(null));
        pick=takeKafraImage(manifest,theme,rotation);if(!pick)return;
        art.src=pick.url;shownImage=`${pick.theme}/${pick.image.file}`;
      }
      rotation=pick.rotation;savePreference(KAFRA_ROTATION_STORAGE_KEY,JSON.stringify(rotation));
    }});
  const scene=shell.root;scene.classList.add('kafra-scene');scene.dataset.kafraImage=shownImage;
  const notice=create('p','town-service-notice');notice.id='kafraStatus';notice.setAttribute('role','status');notice.setAttribute('aria-live','polite');
  const refresh=create('button','lg-rim','核對'),check=create('button','lg-rim','檢查交易結果'),bar=create('div','kafra-state');refresh.type=check.type='button';bar.append(notice,refresh,check);
  // G8L-287 A: one key per storage with its use, and the list shows the chosen one only (user, 12/25). Hidden while there is only the main one. The portable storage gets
  // its page when chosen (controller.selectPage); the World Tree window has them all.
  const breakdown=create('div','svc-chips kafra-pages');let shown=0;breakdown.setAttribute('role','group');breakdown.setAttribute('aria-label','選擇倉庫');
  const pageOf=()=>controller.selectPage?controller.page:storages().some(s=>s.storId===shown)?shown:0;
  const choosePage=storId=>{if(parts.WITHDRAW.queue.running||storId===pageOf())return;if(controller.selectPage)void controller.selectPage(storId);else{shown=storId;paint();}};
  const blocked=()=>controller.busy||Boolean(controller.pending)||Boolean(controller.staleSnapshot)||!controller.snapshot?.available||!controller.snapshot?.consistent||controller.state==='UNCERTAIN';
  const storages=()=>controller.snapshot.pages??[controller.snapshot,...(controller.snapshot.extensions??[])];
  const unread=()=>controller.snapshot?.consistent?'':controller.arriving||controller.state==='IDLE'&&controller.busy?'讀取中':'倉庫資料尚未核對';
  const reading=()=>unread()==='讀取中';
  const meter=()=>{
    if(unread())return {text:reading()?'\u00a0':unread(),used:0,max:1}; // the list says 讀取中, once a page
    const used=storages().reduce((n,s)=>n+s.usedSlots,0),max=storages().reduce((n,s)=>n+s.capacity,0);return {text:`倉庫 ${used} / ${max} 格`,used,max};
  };
  const parts=Object.fromEntries([['DEPOSIT','存入'],['WITHDRAW','取出']].map(([operation,verb])=>{
    let list;const queue=createTradeQueue({controller,say,inOrder:true,rowOf:(line,taken)=>kafraRow(controller.snapshot,line,operation,taken),most:()=>controller.snapshot?.service?.batchMax,
      // The original row goes out, with its full identity and exact index; the controller owns generations, idempotency, receipt and readback.
      submit:picks=>picks.length>1?controller.submit(picks,operation):controller.submit(picks[0].row,operation,picks[0].quantity),
      changed:now=>{if(active)list.progress(now);if(!now.running&&now.done)film?.kafraShock();}});
    list=createTradeList({verb,start:lines=>queue.start(lines),stop:()=>queue.stop('你按了停止'),done:leave,meter,unread});
    return [operation,{list,queue,key:shell.nav.querySelector(`[data-view="${operation}"]`),unwatch:stopWhenAway(queue)}];
  }));
  shell.body.append(bar,breakdown,parts.DEPOSIT.list.element,parts.WITHDRAW.list.element);
  const askNames=lateNames(()=>{if(active)paint();});
  const paint=()=>{
    const snapshot=controller.snapshot,running=parts[side].queue.running,needsCheck=!snapshot?.consistent||Boolean(controller.staleSnapshot);
    for(const [operation,{list,key}] of Object.entries(parts)){key.disabled=running&&operation!==side;list.element.hidden=operation!==side;}
    shell.selectTab(side);parts[side].list.setReady(!blocked());if(!running){const lines=kafraLines(snapshot,side).filter(line=>side==='DEPOSIT'||line.storId===(controller.selectPage?snapshot.storId:pageOf()));parts[side].list.setLines(lines);askNames(lines.map(line=>line.row));}
    breakdown.hidden=side!=='WITHDRAW'||!snapshot?.consistent||storages().length<2;
    if(!breakdown.hidden){
      const places=storages();while(breakdown.children.length>places.length)breakdown.lastChild.remove();
      while(breakdown.children.length<places.length){const key=create('button');key.type='button';key.addEventListener('click',()=>choosePage(Number(key.dataset.storId)));breakdown.append(key);}
      places.forEach((place,i)=>{const key=breakdown.children[i];key.dataset.storId=place.storId;key.textContent=`${place.storId?`擴充倉 ${place.storId}`:'主倉'}・${place.usedSlots}/${place.capacity}`;
        key.setAttribute('aria-pressed',String(place.storId===pageOf()));key.disabled=running||controller.busy||Boolean(controller.pending);});
    }
    refresh.hidden=!needsCheck||reading();refresh.disabled=controller.busy||Boolean(controller.pending);check.hidden=!controller.pending||controller.busy;check.disabled=controller.busy;
  };
  const states={IDLE:'讀取中',READY:'',SUBMITTING:'送出中',WAITING_CONFIRMATION:'等待伺服器確認與資料更新',CONFIRMED:'',REJECTED:'交易遭拒絕',UNCERTAIN:'結果待確認，請檢查同一筆交易',CHECKING:'結果確認中',CLOSED:'交易已結案'};
  scene.render=(state,snapshot,detail)=>{
    if(!active)return;scene.dataset.state=state;
    // A batch cues the film once, at its end; a trade confirmed outside a batch (resumed on open) as before.
    if(state==='CONFIRMED'&&detail?.commandId&&lastReceipt!==detail.commandId){lastReceipt=detail.commandId;if(!parts[side].queue.running)film?.kafraShock();}
    notice.textContent=states[state]||'';
    if(typeof detail==='string')notice.textContent+=`：${kafraReasonMessage(detail)}`;
    if(snapshot?.reason&&!['REJECTED','UNCERTAIN','CHECKING','CLOSED'].includes(state))notice.textContent=kafraReasonMessage(snapshot.reason);
    if(!controller.pending&&!(state==='IDLE'&&controller.busy)){
      if(controller.staleSnapshot)notice.textContent=`${kafraReasonMessage(controller.staleSnapshot.reason)}${state==='UNCERTAIN'&&typeof detail==='string'?`；${kafraReasonMessage(detail)}`:''}`;
      else if(controller.arriving)notice.textContent='讀取中';
      else if(!snapshot?.consistent)notice.textContent=`${typeof detail==='string'?`${kafraReasonMessage(detail)}；`:''}背包與倉庫資料尚未核對，請按「核對」`;
    }
    parts[side].queue.step();paint();
    // The list tells a batch's progress and why it stopped; this line is for the rest.
    notice.hidden=!notice.textContent||notice.textContent==='讀取中'&&reading()||parts[side].queue.running&&!(state==='WAITING_CONFIRMATION'&&detail)||state==='REJECTED'&&Boolean(parts[side].queue.reason);
  };
  refresh.addEventListener('click',()=>void controller.open());check.addEventListener('click',()=>void controller.check());
  scene.dispose=()=>{active=false;for(const {queue,unwatch} of Object.values(parts)){queue.stop('已停止');unwatch();}shell.dispose();};scene.render(controller.state,controller.snapshot,controller.detail);return scene;
}

export function mountKafra(){
  const tab=document.querySelector('[data-tab="kafra"]');if(!tab)return;let scene;
  const controller=new KafraController({update:(state,snapshot,detail)=>{if(scene?.isConnected)scene.render(state,snapshot,detail);}});
  // Fetch only presentation metadata; all transactional data comes from /api/kafra.
  const manifest=manifestLoad=globalThis.CommandTracking.boundedAsset(async signal=>{
    const response=await fetch('/kafra-themes-manifest.json',{signal});signal.throwIfAborted();
    if(!response.ok)throw Error('卡普拉素材清單讀取失敗');
    const data=await response.json();signal.throwIfAborted();return data;
  });
  // Metadata may finish before a window opens; retain the failure for mount without an unhandled rejection.
  void manifest.catch(()=>{});
  registerServiceEntry('KAFRA', {preview:true,close:()=>{controller.detach();closeSurface();scene=null;}, mount:async({host,snapshot,isCurrent,pending=false})=>{
    const data=await manifest;
    if(!isCurrent())return;
    controller.snapshot=snapshot;controller.arriving=pending;scene=kafraSurface(controller,data);openSurface(scene,host);
    const activate=fresh=>{controller.arriving=false;controller.snapshot=fresh;scene.render(controller.state,fresh,controller.detail);void controller.open();};
    if(pending)return activate;activate(snapshot);
  }});
}
