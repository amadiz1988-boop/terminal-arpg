import {RefineController} from './refine-session.mjs';
const create=(tag,className='',text)=>{const n=document.createElement(tag);n.className=className;if(text!==undefined)n.textContent=text;return n;};
import {refineAssets as assetMap} from './refine-assets.mjs';
const asset=path=>assetMap[path]||path;
const FORGE_ART = '/assets/ui-themes/forge-brothers';
const FORGE_FILM = Object.freeze({
  src: `${FORGE_ART}/forge-loop.mp4`,
  poster: `${FORGE_ART}/forge-poster.jpg`,
  // Heavy strike inside the 7.2 s loop; the forge stage shakes with it.
  heavyStrikes: [5.85],
});
const FORGE_REACTION = Object.freeze({
  success: `${FORGE_ART}/forge-success.jpg`,
  fail: `${FORGE_ART}/forge-fail.jpg`,
});
const REFINE_UI = '/ro/client/town-service';
// Renewal refine UI sounds: data0.grf data/wav/effect/refine/ (town-service-assets.json).
const REFINE_SOUND = Object.freeze({
  strike: [`${REFINE_UI}/bs_refine_1.wav`, `${REFINE_UI}/bs_refine_2.wav`, `${REFINE_UI}/bs_refine_1.wav`],
  success: `${REFINE_UI}/bs_refine_success.wav`,
  fail: `${REFINE_UI}/bs_refine_failed.wav`,
});

function forgeSoundAllowed() {
  try {
    // audioPrefs is the Dashboard's global sound setting (app.js).
    // eslint-disable-next-line no-undef
    return audioPrefs.soundEnabled && !audioPrefs.muted && audioPrefs.soundVolume > 0;
  } catch { return true; }
}
function forgeVolume() {
  // eslint-disable-next-line no-undef
  try { return Math.max(0, Math.min(1, audioPrefs.soundVolume / 100)) * 0.7; } catch { return 0.5; }
}

function forgeQuake(target, strong = false) {
  target.classList.remove('forge-quake', 'forge-quake-strong');
  void target.offsetWidth;
  target.classList.add(strong ? 'forge-quake-strong' : 'forge-quake');
}

function forgeFilm(shakeTarget) {
  const video = create('video', 'forge-film');
  Object.assign(video, { loop: true, playsInline: true, preload: 'auto', poster: asset(FORGE_FILM.poster) });
  video.setAttribute('playsinline', '');
  video.setAttribute('disablepictureinpicture', '');
  video.src = asset(FORGE_FILM.src);
  // Try with sound first; browsers without a recent gesture fall back to muted.
  video.muted = !forgeSoundAllowed();
  video.volume = forgeVolume();
  // Playback starts only when the Refine panel becomes visible.
  let last = 0;
  video.addEventListener('timeupdate', () => {
    const now = video.currentTime;
    for (const at of FORGE_FILM.heavyStrikes) {
      const crossed = last <= now ? last < at && now >= at : now >= at || last < at;
      if (crossed && now - at <= 0.3) forgeQuake(shakeTarget);
    }
    last = now;
  });
  shakeTarget.addEventListener('animationend', (event) => {
    if (event.target === shakeTarget) shakeTarget.classList.remove('forge-quake', 'forge-quake-strong');
  });
  return video;
}

function forgeSoundToggle(video, label = '鍛造聲') {
  const sound = create('button', 'forge-sound');
  sound.type = 'button';
  const paint = () => {
    sound.textContent = video.muted ? '🔇' : '🔊';
    sound.title = video.muted ? `開啟${label}` : `關閉${label}`;
    sound.setAttribute('aria-label', sound.title);
  };
  sound.addEventListener('click', () => {
    video.muted = !video.muted;
    video.volume = forgeVolume();
    const phase = video.closest('.forge-stage')?.dataset.phase ?? '';
    if (video.paused && !phase.startsWith('result')) void video.play().catch(() => {});
  });
  video.addEventListener('volumechange', paint);
  paint();
  return sound;
}

function roWindow(title, subtitle) {
  return roWindowFrame(title, subtitle);
}

function roWindowFrame(title, subtitle) {
  const frame = create('section', 'window town-service-window');
  const bar = create('div', 'titlebar');
  bar.append(create('span', '', title), create('span', 'town-service-preview-tag', subtitle));
  const close = create('button', 'town-service-close', '×');
  close.type = 'button';
  close.title = '關閉';
  close.setAttribute('aria-label', '關閉');
  close.addEventListener('click', () => document.querySelector('[data-tab=inventory]')?.click());
  bar.append(close);
  frame.append(bar);
  return frame;
}

function itemIcon(item) {
  const holder = create('span', 'town-service-item-icon');
  const image = create('img');
  image.src = item.icon || ''; if (!item.icon) image.hidden = true;
  image.alt = '';
  image.addEventListener('error', () => { holder.dataset.iconStatus = 'missing'; image.remove(); });
  holder.append(image);
  return holder;
}


const labels={IDLE:'選擇裝備與精煉方式',READY:'已選擇，等待送出',SUBMITTING:'送出中',
 WAITING_CONFIRMATION:'等待伺服器確認',RECONCILING:'核對背包與 Zeny',CONFIRMED:'精煉結果已核對',
 REJECTED:'要求遭拒絕，請更新資料',UNCERTAIN:'結果待確認，請檢查原交易'};
const reasonText=value=>({
 REFINE_SELECTION_STALE:'裝備或精煉方式已更新，請重新讀取',REFINE_SNAPSHOT_STALE:'裝備資料已更新，請重新讀取',
 REFINE_READBACK_UNAVAILABLE:'等待最新裝備與金錢資料',REFINE_OWNER_UNAVAILABLE:'角色目前無法使用精煉服務',
 REFINE_SCHEMA_UNAVAILABLE:'精煉服務尚未就緒',REFINE_MATERIAL_MISSING:'材料不足',
 REFINE_INSUFFICIENT_ZENY:'Zeny 不足',REFINE_BLESSING_MISSING:'鐵匠的祝福不足',
 REFINE_BLESSING_INVALID:'此方式無法使用祝福',REFINE_LEVEL_UNAVAILABLE:'目前沒有可用精煉方式',
 REFINE_ITEM_INVALID:'此裝備無法精煉',REFINE_CHARACTER_UNAVAILABLE:'角色資料尚未就緒',
 REFINE_CATALOG_INVALID:'精煉資料尚未可用'
}[value] || (/^[A-Z_]+$/.test(value||'')?'資料尚未確認，請重新讀取':value||''));
const outcomes={SUCCESS:'精煉成功',FAILURE:'精煉失敗',DOWNGRADE:'精煉失敗，裝備降級',BREAK:'精煉失敗，裝備損毀',PRESERVED:'精煉失敗，裝備受到保護'};
function mount() {
 const panel=document.querySelector('#refine'),tab=document.querySelector('[data-tab="refine"]');
 if(!panel||!tab)return;
 const scene=create('div','town-service-scene refine-scene'),frame=roWindow('精煉','辛德里與布羅克');frame.classList.add('forge-window');
 const body=create('div','forge-refine'),stage=create('div','forge-stage'),video=forgeFilm(stage),reaction=create('img','forge-reaction');reaction.alt='';
 const plate=create('span','forge-plate'),slot=create('span','forge-slot forge-slot-item'),material=create('span','forge-slot forge-slot-material'),blessingSlot=create('span','forge-slot forge-slot-blessing'),result=create('span','forge-result');
 stage.append(video,reaction,plate,slot,material,blessingSlot,result,forgeSoundToggle(video));
 const actions=create('div','forge-actions'),submit=create('button','refine-button'),cost=create('span','refine-cost');submit.type='button';submit.setAttribute('aria-label','精煉');submit.append(cost);actions.append(submit);
 const listPanel=create('div','forge-list'),list=create('div','forge-list-rows');listPanel.append(create('div','forge-list-toggle','可精煉裝備'),list);
 body.append(stage,actions,listPanel);
 const controls=create('div','refine-options'),optionSelect=create('select'),serviceSelect=create('select'),blessing=create('input');blessing.type='checkbox';
 optionSelect.setAttribute('aria-label','精煉材料與費用');serviceSelect.setAttribute('aria-label','精煉服務');
 const optionLabel=create('label','','精煉方式'),serviceLabel=create('label','','服務'),blessingLabel=create('label'),blessingText=create('span');
 optionLabel.append(optionSelect);serviceLabel.append(serviceSelect);blessingLabel.append(blessing,blessingText);controls.append(serviceLabel,optionLabel,blessingLabel);
 const toolbar=create('div','refine-toolbar'),refresh=create('button','','更新裝備'),check=create('button','','檢查結果'),balance=create('span');toolbar.append(refresh,check,balance);
 const notice=create('p','town-service-notice');notice.setAttribute('role','status');notice.setAttribute('aria-live','polite');
 frame.append(body,controls,toolbar,notice);scene.append(frame);panel.append(scene);
 let selected=null;
 const icon=id=>({icon:assetMap[`/ro/client/items/${id===1201?'Knife':id===1010?'Phracon':''}.png`]||null});
 const name=id=>id===1201?'短劍':id===1010?'強化武器金屬-級數一':`物品 #${id}`; // presentation labels only
 const controller=new RefineController({update(state,snapshot,detail){
   panel.dataset.state=state;
   const pending=!!controller.pending||controller.busy||controller.checking;
   refresh.disabled=pending;check.hidden=!controller.pending;check.disabled=controller.busy||controller.checking;
   notice.textContent=(labels[state]||state)+(typeof detail==='string'?`：${reasonText(detail)}`:'');
   balance.textContent=snapshot?.consistent?`Zeny：${snapshot.zeny}`:'';
   if(state==='IDLE'||state==='REJECTED')selected=null;
   const phase=state==='CONFIRMED'?(detail.outcome==='SUCCESS'?'result-success':'result-fail'):
     pending?'process':selected?'ready':'wait';
   stage.dataset.phase=body.dataset.phase=phase;
   if(state==='CONFIRMED'){
     video.pause();reaction.src=asset(FORGE_REACTION[detail.outcome==='SUCCESS'?'success':'fail']);
     result.textContent=`${outcomes[detail.outcome]}${detail.itemPresentAfter?`：+${detail.refineLevelAfter} ${name(detail.itemId)}`:'，背包已確認移除'}`;
     selected=null;
   } else {result.textContent='';if(!document.hidden && panel.getClientRects().length)void video.play().catch(()=>{video.muted=true;return video.play();}).catch(()=>{});else video.pause();}
   list.replaceChildren();
   for(const item of snapshot?.items||[]){
     if(!item.options.length)continue;
     const row=create('button','forge-list-row',`+${item.currentRefine} ${name(item.itemId)} · 背包格 ${item.inventoryIndex}`);
     row.type='button';row.disabled=pending;row.dataset.index=item.inventoryIndex;
     row.classList.toggle('selected',selected?.inventoryIndex===item.inventoryIndex);
     row.prepend(itemIcon(icon(item.itemId)));row.addEventListener('click',()=>{selected=item;blessing.checked=false;renderOptions();choose();});list.append(row);
   }
   if(!snapshot?.consistent)notice.textContent=`裝備資料尚未可用：${reasonText(snapshot?.reason)||'讀取中'}`;
   if(!list.children.length)list.append(create('span','town-service-empty','目前沒有可精煉裝備'));
   optionSelect.disabled=pending||!selected;serviceSelect.disabled=pending;blessing.disabled=pending||!selected?.options[Number(optionSelect.value)]?.blessingAllowed;
   submit.disabled=pending||state!=='READY';submit.dataset.state=submit.disabled?'disable':'normal';
   plate.textContent=selected?`+${selected.currentRefine} ${name(selected.itemId)}`:'請選擇要精煉的裝備';
   slot.replaceChildren(...(selected?[itemIcon(icon(selected.itemId))]:[]));
   if(state==='IDLE'||state==='CONFIRMED'||state==='REJECTED')renderOptions();
 }});
 function renderOptions(){
   serviceSelect.replaceChildren(...(controller.snapshot?.services||[]).map((s,i)=>{const o=create('option','',s.label||s.npcName);o.value=i;return o;}));
   if(!serviceSelect.children.length)serviceSelect.append(create('option','','請先抵達精煉服務所在室內地圖'));
   optionSelect.replaceChildren(...(selected?.options||[]).map((o,i)=>{const n=create('option','',`${name(o.materialItemId)} × ${o.materialAmount} · ${o.zeny} Zeny · 選項 ${o.costType}${o.eligible?'':` · ${reasonText(o.reason)}`}`);n.value=i;return n;}));
   paintChoice();
 }
 function paintChoice(){
   const o=selected?.options[Number(optionSelect.value)];cost.textContent=o?String(o.zeny):'';
   material.replaceChildren(...(o?[itemIcon(icon(o.materialItemId))]:[]));
   material.title=o?`${name(o.materialItemId)} × ${o.materialAmount}`:'精煉材料';
   blessing.disabled=!o?.blessingAllowed||!!controller.pending||controller.busy;
   if(!o?.blessingAllowed)blessing.checked=false;
   blessingText.textContent=o?`鐵匠的祝福 × ${o.blessingAmount}：${o.blessingAllowed?'可選用':'不適用'}${o.blessingEligible?'':` ${reasonText(o.blessingReason)}`}`:'鐵匠的祝福';
 }
 function choose(){
   paintChoice();
   try {controller.select(selected,selected?.options[Number(optionSelect.value)],blessing.checked,controller.snapshot?.services[Number(serviceSelect.value)]);}
   catch(error){controller.selection=null;controller.state='IDLE';panel.dataset.state='IDLE';submit.disabled=true;submit.dataset.state='disable';notice.textContent=reasonText(selected?.options[Number(optionSelect.value)]?.[blessing.checked?'blessingReason':'reason']||error.message);}
 }
 optionSelect.addEventListener('change',choose);blessing.addEventListener('change',choose);serviceSelect.addEventListener('change',choose);
 submit.addEventListener('click',()=>void controller.submit());
 const fail=error=>controller.emit('UNCERTAIN',error.message);
 refresh.addEventListener('click',()=>void controller.refresh().catch(fail));check.addEventListener('click',()=>void controller.checkResult().catch(fail));
 tab.addEventListener('click',()=>void controller.resume().catch(fail));
 document.querySelectorAll('[data-tab]').forEach(t=>t.addEventListener('click',()=>{if(t!==tab)video.pause();}));
 document.addEventListener('visibilitychange',()=>{if(document.hidden)video.pause();});
 controller.emit('IDLE');
}
if(typeof document!=='undefined') mount();
