import {registerServiceEntry} from './service-entry.mjs';
import {KafraController,kafraReasonMessage} from './kafra-ui.mjs';
import {createTradeList} from './trade-list.mjs';
import {createTradeQueue,stopWhenAway} from './trade-queue.mjs';
import {JUNK_ITEMS} from './bag-junk-items.mjs';
import {create,openSurface,closeSurface,roWindow,displayItem,forgeSoundToggle} from './krm-frozen-shared.mjs';
import {KAFRA_ROTATION_STORAGE_KEY,resolveKafraTheme,takeKafraImage,takeKafraFilm,isKafraFilmTheme} from './kafra-themes.mjs';
import {kafraFilm} from './kafra-film.mjs';
import {readCell,saveCell} from './service-rotation.mjs';

const categories={Healing:'消耗',Usable:'消耗',DelayConsume:'消耗',Cash:'消耗',Weapon:'裝備',Armor:'裝備',Card:'卡片'};
// The rows of the shared list (trade-list.mjs). A key is the item itself, not its slot: Native sorts the storage between two trades. `row` stays the snapshot's own object.
const identityKey=row=>{const {internalId,equip,equipSwitch,favorite,...own}=row.itemIdentity;return JSON.stringify([row.itemId,own]);};
export function kafraLines(snapshot,operation,display=displayItem){
  if(!snapshot?.consistent)return [];
  const deposit=operation==='DEPOSIT',seen=new Map(),line=(row,storage)=>{
    const item=display(row),storId=storage?.storId??0,key=`${storId}:${identityKey(row)}`,nth=(seen.get(key)??0)+1;seen.set(key,nth);
    const asset=window.roAssetResolver?.resolveItemAsset?.(row),locked=deposit&&Number(row.fv??row.itemIdentity.favorite)>0;
    return {key:`${key}:${nth}`,item,row,storId,quantity:row.amount,group:JUNK_ITEMS.has(row.itemId)?'雜物':asset?.category==='costume'?'裝備':categories[asset?.type]??'其他',
      locked,fixed:Boolean(storage&&!storage.available),unsure:false,valuable:false,ticked:false,tag:storId?`擴充倉 ${storId}`:''};
  };
  if(deposit)return snapshot.inventory.filter(row=>!row.itemIdentity.equip&&!row.itemIdentity.equipSwitch).map(row=>line(row));
  return [...snapshot.storage.map(row=>line(row)),...(snapshot.extensions??[]).flatMap(ext=>ext.storage.map(row=>line(row,ext)))];
}
// The same item in the snapshot of now; `taken`: rows another line of the same command has.
export function kafraRow(snapshot,line,operation,taken=new Set()){
  const rows=operation==='DEPOSIT'?snapshot?.inventory:line.storId?snapshot?.extensions?.find(ext=>ext.storId===line.storId)?.storage:snapshot?.storage;
  const same=(rows??[]).filter(row=>!taken.has(row)&&identityKey(row)===identityKey(line.row)),index=operation==='DEPOSIT'?'inventoryIndex':'storageIndex';
  return same.find(row=>row[index]===line.row[index])??same[0]??null;
}
const readPreference=readCell,savePreference=saveCell; // the same cell the World Tree home reads (kafra-themes.mjs peekKafra)
// The presentation manifest, loaded once by mountKafra; the World Tree home reads the next costume from it.
let manifestLoad=null;
export const kafraManifest=()=>manifestLoad??Promise.reject(Error('卡普拉素材清單尚未讀取'));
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

  // One board: 存入 / 取出 over the shared list. The list, the ticks and the queue of each side stay while the other is shown.
  const frame=roWindow('倉庫',''),content=create('div','kafra-content'),sides=create('div','kafra-sides');frame.className='kafra-board lg-panel lg-rim lg-over';sides.setAttribute('role','tablist');
  const notice=create('p','town-service-notice');notice.id='kafraStatus';notice.setAttribute('role','status');notice.setAttribute('aria-live','polite');
  const refresh=create('button','lg-rim','核對'),check=create('button','lg-rim','檢查交易結果'),bar=create('div','kafra-state');refresh.type=check.type='button';bar.append(notice,refresh,check);
  // G8L-287 A: per-storage usage of the main + extension storages; stays hidden while Native exports no extension storage.
  const breakdown=create('p','kafra-storage-breakdown');
  let active=true,side='DEPOSIT',lastReceipt=controller.state==='CONFIRMED'?controller.detail?.commandId:null;
  const blocked=()=>controller.busy||Boolean(controller.pending)||Boolean(controller.staleSnapshot)||!controller.snapshot?.available||!controller.snapshot?.consistent||controller.state==='UNCERTAIN';
  const storages=()=>[controller.snapshot,...(controller.snapshot.extensions??[])];
  const meter=()=>{
    if(!controller.snapshot?.consistent)return {text:controller.state==='IDLE'&&controller.busy?'讀取中':'倉庫資料尚未核對',used:0,max:1};
    const used=storages().reduce((n,s)=>n+s.usedSlots,0),max=storages().reduce((n,s)=>n+s.capacity,0);return {text:`倉庫 ${used} / ${max} 格`,used,max};
  };
  const parts=Object.fromEntries([['DEPOSIT','存入'],['WITHDRAW','取出']].map(([operation,verb])=>{
    let list;const queue=createTradeQueue({controller,say:kafraReasonMessage,rowOf:(line,taken)=>kafraRow(controller.snapshot,line,operation,taken),most:()=>controller.snapshot?.service?.batchMax,
      // The original row goes out, with its full identity and exact index; the controller owns generations, idempotency, receipt and readback.
      submit:picks=>picks.length>1?controller.submit(picks,operation):controller.submit(picks[0].row,operation,picks[0].quantity),
      changed:now=>{if(active)list.progress(now);if(!now.running&&now.done)film?.kafraShock();}});
    list=createTradeList({verb,start:lines=>queue.start(lines),stop:()=>queue.stop('你按了停止'),done:()=>document.querySelector('#game .tabs > button[data-tab="quests"]')?.click(),meter});
    const key=create('button','',verb);key.type='button';key.dataset.operation=operation;key.setAttribute('role','tab');
    key.addEventListener('click',()=>{if(parts[side].queue.running)return;side=operation;paint();});
    sides.append(key);return [operation,{list,queue,key,unwatch:stopWhenAway(queue)}];
  }));
  content.append(sides,bar,breakdown,parts.DEPOSIT.list.element,parts.WITHDRAW.list.element);frame.append(content);scene.append(frame);
  const paint=()=>{
    const snapshot=controller.snapshot,running=parts[side].queue.running,needsCheck=!snapshot?.consistent||Boolean(controller.staleSnapshot);
    for(const [operation,{list,key}] of Object.entries(parts)){key.setAttribute('aria-selected',String(operation===side));key.disabled=running&&operation!==side;list.element.hidden=operation!==side;}
    parts[side].list.setReady(!blocked());if(!running)parts[side].list.setLines(kafraLines(snapshot,side));
    breakdown.hidden=side!=='WITHDRAW'||!snapshot?.consistent||!snapshot.extensions?.length;
    breakdown.textContent=breakdown.hidden?'':[`主倉 ${snapshot.usedSlots}/${snapshot.capacity}`,...snapshot.extensions.map(e=>`擴充倉 ${e.storId} ${e.usedSlots}/${e.capacity}`)].join('・');
    refresh.hidden=!needsCheck;refresh.disabled=controller.busy||Boolean(controller.pending);check.hidden=!controller.pending||controller.busy;check.disabled=controller.busy;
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
      else if(!snapshot?.consistent)notice.textContent=`${typeof detail==='string'?`${kafraReasonMessage(detail)}；`:''}背包與倉庫資料尚未核對，請按「核對」`;
    }
    parts[side].queue.step();paint();
    // The list tells a batch's progress and why it stopped; this line is for the rest.
    notice.hidden=!notice.textContent||parts[side].queue.running||state==='REJECTED'&&Boolean(parts[side].queue.reason);
  };
  refresh.addEventListener('click',()=>void controller.open());check.addEventListener('click',()=>void controller.check());
  scene.dispose=()=>{active=false;for(const {queue,unwatch} of Object.values(parts)){queue.stop('已停止');unwatch();}};scene.render(controller.state,controller.snapshot,controller.detail);return scene;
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
    controller.snapshot=snapshot;scene=kafraSurface(controller,data);openSurface(scene,host);
    const activate=fresh=>{controller.snapshot=fresh;scene.render(controller.state,fresh,controller.detail);void controller.open();};
    if(pending)return activate;activate(snapshot);
  }});
}
