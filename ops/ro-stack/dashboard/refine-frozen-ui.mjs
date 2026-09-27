import {RefineController} from './refine-session.mjs';
import {refineAssets} from './refine-assets.mjs';
import {create,openSurface,roWindow,forgeFilm,forgeSoundToggle,forgeQuake,forgeSparks,forgeSoundAllowed,forgeVolume,itemIcon,displayItem,FORGE_REACTION,REFINE_UI,REFINE_SOUND} from './krm-frozen-shared.mjs';
const asset=src=>refineAssets[src]||src;

export function refineSurface(controller){
  const scene=create('div','town-service-scene refine-scene');
  const frame=roWindow('精煉','辛德里與布羅克');frame.classList.add('forge-window');
  const stage=create('div','forge-stage'),video=forgeFilm(stage),reaction=create('img','forge-reaction');reaction.alt='';
  const flash=create('span','forge-flash'),plate=create('span','forge-plate'),risk=create('span','forge-risk');
  const riskIcon=create('img');riskIcon.src=asset(`${REFINE_UI}/ico_notice.png`);riskIcon.alt='';
  risk.append(riskIcon,create('span','','超過安全精煉值，失敗時裝備會消失'));
  const slot=create('span','forge-slot forge-slot-item');slot.title='精煉中的裝備';
  const material=create('span','forge-slot forge-slot-material'),blessing=create('span','forge-slot forge-slot-blessing');blessing.title='鐵匠的祝福（預留位置）';
  const result=create('span','forge-result'),actions=create('div','forge-actions'),button=create('button','refine-button');button.type='button';button.setAttribute('aria-label','精煉');
  const cost=create('span','refine-cost');button.append(cost);
  const again=create('button','forge-result-button forge-again','再次精煉'),back=create('button','forge-result-button forge-return','返回');again.type=back.type='button';actions.append(button,again,back);
  const listPanel=create('div','forge-list'),listToggle=create('button','forge-list-toggle','可精煉裝備');listToggle.type='button';listToggle.setAttribute('aria-expanded','true');
  const list=create('div','forge-list-rows');listPanel.append(listToggle,list);
  const notice=create('p','town-service-notice');notice.id='refineStatus';notice.setAttribute('role','status');notice.setAttribute('aria-live','polite');
  stage.append(video,reaction,flash,plate,risk,material,blessing,slot,result,forgeSoundToggle(video));
  const body=create('div','forge-refine');body.append(stage,actions,listPanel);frame.append(body,notice);scene.append(frame);
  const setPhase=phase=>{stage.dataset.phase=phase;body.dataset.phase=phase;};setPhase('wait');
  let selectedIndex=controller.pending?.inventoryIndex??null,option=null,service=null,selectionProblem='',active=true,lastReceipt=controller.state==='CONFIRMED'?controller.detail?.commandId:null,animationUntil=0,startedCommand=null;
  const timers=new Set(),audio=new Set();
  const later=(fn,ms)=>{const id=setTimeout(()=>{timers.delete(id);if(active)fn();},ms);timers.add(id);return id;};
  const selected=()=>controller.snapshot?.items?.find(i=>i.inventoryIndex===selectedIndex);
  const locked=()=>controller.busy||controller.checking||Boolean(controller.pending)||Date.now()<animationUntil;
  const sound=src=>{if(video.muted||!forgeSoundAllowed()||!active)return;const a=new Audio(asset(src));a.volume=Math.min(1,forgeVolume()/0.7);audio.add(a);a.addEventListener('ended',()=>audio.delete(a),{once:true});void a.play().catch(()=>{});};
  const choose=()=>{
    const item=selected(),snapshot=controller.snapshot;option=null;service=null;selectionProblem='';
    if(!item)return;
    // Frozen UI has no option/service picker. Never choose a paid option silently.
    if(item.options.length!==1){selectionProblem='此裝備有多種精煉方式，封版選擇操作待確認。';return;}
    if(snapshot.services.length!==1){selectionProblem='精煉服務入口尚未唯一確認。';return;}
    option=item.options[0];service=snapshot.services[0];
    if(!option.eligible){selectionProblem=option.reason||'目前無法使用此精煉方式';return;}
    try{controller.select(item,option,false,service);}catch(e){selectionProblem=e.message;}
  };
  const paint=()=>{
    const item=selected(),view=item&&displayItem(item),phase=stage.dataset.phase;
    const busy=locked()||phase==='process'||phase.startsWith('result');
    plate.textContent=view?`+${view.refine} ${view.name}`:'請選擇要精煉的裝備';plate.classList.toggle('empty',!view);
    slot.replaceChildren(...(view?[itemIcon(view)]:[]));
    const mat=option&&displayItem({itemId:option.materialItemId});
    material.replaceChildren(...(mat?[itemIcon(mat)]:[]));material.title=mat?`精煉材料：${mat.name}`:'精煉材料';material.classList.toggle('filled',Boolean(mat));
    // No client safe-refine table: absent authoritative risk metadata stays unknown.
    risk.hidden=!item||busy||option?.breakOnFailure!==true;
    button.disabled=!controller.selection||busy||Boolean(selectionProblem);button.dataset.state=button.disabled?'disable':'normal';
    cost.textContent=option?Number(option.zeny).toLocaleString('en-US'):'';
    again.disabled=locked()||!controller.snapshot?.items?.some(i=>i.inventoryIndex===selectedIndex);
    list.replaceChildren(...(controller.snapshot?.items??[]).filter(i=>i.options.length).map(item=>{
      const view=displayItem(item),row=create('button','forge-list-row');row.type='button';row.disabled=busy;row.dataset.index=String(item.inventoryIndex);
      row.classList.toggle('selected',item.inventoryIndex===selectedIndex);row.append(itemIcon(view),create('span','',`+${view.refine} ${view.name}`));
      row.addEventListener('click',()=>{selectedIndex=item.inventoryIndex;controller.selection=null;notice.textContent='';setPhase('ready');choose();paint();if(selectionProblem)notice.textContent=selectionProblem;});return row;
    }));
    if(!list.children.length)list.append(create('span','town-service-empty','沒有可精煉的裝備'));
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
    if(success){stage.append(forgeSparks(28));result.textContent=`精煉成功！ +${receipt.refineLevelAfter} ${item.name}`;}
    else if(receipt.outcome==='BREAK'){result.textContent=`精煉失敗… +${receipt.refineLevelBefore} ${item.name} 已損毀`;selectedIndex=null;}
    else result.textContent=`精煉失敗… ${receipt.outcome==='DOWNGRADE'?'裝備降級':receipt.outcome==='PRESERVED'?'裝備受到保護':'裝備保留'} +${receipt.refineLevelAfter} ${item.name}`;
    forgeQuake(stage,!success);sound(REFINE_SOUND[success?'success':'fail']);
  };
  scene.render=(state,snapshot,detail)=>{
    if(!active)return;scene.dataset.state=state;
    if(state==='SUBMITTING')startAnimation();
    if(state==='CONFIRMED'&&detail&&Date.now()>=animationUntil)showResult(detail);
    if(['REJECTED','UNCERTAIN','RECONCILING','WAITING_CONFIRMATION'].includes(state)){
      notice.textContent=state==='REJECTED'?`精煉遭拒絕：${detail||''}`:state==='UNCERTAIN'?'結果待確認，點此核對原交易；也可關閉後重新開啟。':'等待伺服器確認與資料核對';
      if(state==='REJECTED')setPhase(selected()?'ready':'wait');
    }else notice.textContent=state==='CONFIRMED'?'伺服器已確認精煉結果，背包與 Zeny 資料已核對。':selectionProblem||(!snapshot?.consistent?'等待精煉資料':'');
    paint();
  };
  const reset=()=>{
    if(locked())return;stage.querySelector('.forge-sparks')?.remove();result.textContent='';setPhase(selected()?'ready':'wait');controller.selection=null;choose();
    void video.play().catch(()=>{video.muted=true;return video.play();}).catch(()=>{});paint();
  };
  button.addEventListener('pointerdown',()=>{if(!button.disabled)button.dataset.state='press';});
  for(const type of ['pointerup','pointerleave'])button.addEventListener(type,()=>{if(!button.disabled)button.dataset.state='normal';});
  button.addEventListener('click',()=>{if(!button.disabled)void controller.submit();});
  again.addEventListener('click',()=>{reset();if(selected())button.click();});back.addEventListener('click',reset);
  listToggle.addEventListener('click',()=>{const collapsed=listPanel.classList.toggle('collapsed');listToggle.setAttribute('aria-expanded',String(!collapsed));});
  notice.tabIndex=0;const check=()=>{if(controller.pending)void controller.checkResult();};notice.addEventListener('click',check);notice.addEventListener('keydown',e=>{if(e.key==='Enter')check();});
  scene.dispose=()=>{active=false;timers.forEach(clearTimeout);for(const a of audio){a.pause();a.removeAttribute('src');a.load();}video.pause();};
  scene.render(controller.state,controller.snapshot,controller.detail);return scene;
}
export function mountRefine(){
  const tab=document.querySelector('[data-tab="refine"]');if(!tab)return;let scene;
  const controller=new RefineController({update:(state,snapshot,detail)=>{if(scene?.isConnected)scene.render(state,snapshot,detail);}});
  tab.addEventListener('click',()=>queueMicrotask(()=>{scene=refineSurface(controller);openSurface(scene);void controller.resume().catch(e=>controller.emit('UNCERTAIN',e.message));}));
}
