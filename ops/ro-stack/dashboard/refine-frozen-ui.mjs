import {registerServiceEntry} from './service-entry.mjs';
import {RefineController} from './refine-session.mjs';
import {refineRisk} from './refine-contract.mjs';
import {refineAssets} from './refine-assets.mjs';
import {create,openSurface,closeSurface,roWindow,forgeFilm,forgeSoundToggle,forgeQuake,forgeSparks,forgeSoundAllowed,forgeVolume,itemIcon,displayItem,FORGE_REACTION,REFINE_UI,REFINE_SOUND} from './krm-frozen-shared.mjs';
const asset=src=>refineAssets[src]||src;
// rAthena e_refine_cost_type (status.hpp:80): 0 normal, 1 HD, 2 enriched; named after their materials (高濃縮／濃縮).
const COST_NAMES=['一般精煉','高濃縮精煉','濃縮精煉'];

export function refineSurface(controller){
  const scene=create('div','town-service-scene refine-scene');
  const frame=roWindow('精煉','Sindri and Brok');frame.classList.add('forge-window');
  const stage=create('div','forge-stage'),video=forgeFilm(stage),reaction=create('img','forge-reaction');reaction.alt='';
  const flash=create('span','forge-flash'),plate=create('span','forge-plate'),risk=create('span','forge-risk');
  const riskIcon=create('img');riskIcon.src=asset(`${REFINE_UI}/ico_notice.png`);riskIcon.alt='';
  risk.append(riskIcon,create('span','',''));
  const slot=create('span','forge-slot forge-slot-item');slot.title='精煉中的裝備';
  const material=create('span','forge-slot forge-slot-material'),blessing=create('span','forge-slot forge-slot-blessing');blessing.title='鐵匠的祝福';
  const result=create('span','forge-result'),actions=create('div','forge-actions'),button=create('button','refine-button');button.type='button';button.setAttribute('aria-label','精煉');
  const cost=create('span','refine-cost');button.append(create('span','refine-verb','精煉'),cost);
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
    if(snapshot.services.length!==1){selectionProblem='精煉服務入口尚未唯一確認。';return;}
    service=snapshot.services[0];
    // A sole option can be previewed. Multiple options require an explicit choice.
    option=item.options.length===1?item.options[0]:null;
  };
  const optionsDialog=()=>{
    if(locked()||!selected()||!service)return;
    scene.querySelector('.town-service-quantity')?.remove();
    const snapshot=controller.snapshot,item=selected(),overlay=create('div','town-service-quantity');
    const form=create('form','window town-service-quantity-window'),body=create('div','town-service-quantity-body refine-options-body');
    form.setAttribute('role','dialog');form.setAttribute('aria-modal','true');form.setAttribute('aria-label','精煉方式');
    form.append(create('div','titlebar','精煉方式'));
    body.append(create('strong','',`+${item.currentRefine} ${displayItem(item).name}`));
    const options=create('div','refine-option-rows');options.setAttribute('role','radiogroup');options.setAttribute('aria-label','精煉選項');
    const useBlessing=create('input');useBlessing.type='checkbox';useBlessing.id='refineUseBlessing';
    const blessingLabel=create('label','refine-blessing-choice'),blessingText=create('span');blessingLabel.append(useBlessing,blessingText);
    const warning=create('p','refine-option-warning');warning.setAttribute('role','status');
    const actions=create('div','town-service-quantity-actions'),cancel=create('button','','返回'),confirm=create('button','primary','確定精煉');cancel.type='button';confirm.type='submit';confirm.disabled=true;
    const update=()=>{
      useBlessing.disabled=!option?.blessingAllowed||!option?.blessingEligible;
      if(useBlessing.disabled)useBlessing.checked=false;
      blessingText.textContent=option?`鐵匠的祝福：${option.blessingAllowed?`${displayItem({itemId:option.blessingItemId}).name} × ${option.blessingAmount}${option.blessingEligible?'（可用）':`（${option.blessingReason||'目前不可用'}）`}`:'此方式不支援'}`:'請先選擇精煉方式';
      const risk=refineRisk(option,useBlessing.checked);
      const risks=[...(risk.mayBreak===true?['裝備可能損毀']:[]),...(risk.mayDowngrade===true?['精煉等級可能降低']:[])];
      warning.textContent=!option?'請選擇精煉方式。':!risk.riskKnown?'目前精煉風險無法由伺服器確認，暫時無法提交精煉。':risks.length?`${risks.join('；')}。請確認接受上述風險後再精煉。`:'';
      confirm.textContent=risk.riskKnown&&risks.length?'確認風險並精煉':'確定精煉';
      confirm.disabled=!risk.riskKnown||locked()||!(useBlessing.checked?option?.blessingAllowed&&option?.blessingEligible:option?.eligible);
      paint();
    };
    for(const candidate of item.options){
      const label=create('label','refine-option-row'),radio=create('input');radio.type='radio';radio.name='refineOption';radio.value=String(candidate.costType);radio.checked=candidate===option;
      radio.addEventListener('change',()=>{if(controller.snapshot!==snapshot||selected()!==item){overlay.remove();controller.selection=null;option=null;notice.textContent='精煉資料已更新，請重新選擇裝備。';paint();return;}option=candidate;useBlessing.checked=false;update();});
      label.append(radio,create('span','',`${displayItem({itemId:candidate.materialItemId}).name} × ${candidate.materialAmount} · ${Number(candidate.zeny).toLocaleString('en-US')} Zeny${COST_NAMES[candidate.costType]?` · ${COST_NAMES[candidate.costType]}`:''}${candidate.eligible?'':`（${candidate.reason||'目前不可用'}）`}`));options.append(label);
    }
    useBlessing.addEventListener('change',update);
    cancel.addEventListener('click',()=>{overlay.remove();button.focus();});
    form.addEventListener('submit',event=>{
      event.preventDefault();if(locked())return;
      if(controller.snapshot!==snapshot||selected()!==item){overlay.remove();controller.selection=null;option=null;notice.textContent='精煉資料已更新，請重新選擇裝備。';paint();return;}
      update();if(confirm.disabled)return;
      try{
        const risk=refineRisk(option,useBlessing.checked);
        if(controller.select(item,option,useBlessing.checked,service)===false)return;
        overlay.remove();void controller.submit({riskConfirmed:risk.mayBreak===true||risk.mayDowngrade===true});
      }catch(error){warning.textContent=error.message;confirm.disabled=true;}
    });
    form.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();cancel.click();}});
    actions.append(cancel,confirm);body.append(options,blessingLabel,warning);form.append(body,actions);overlay.append(form);scene.append(overlay);update();
    options.querySelector('input')?.focus();
  };
  const paint=()=>{
    const item=selected(),view=item&&displayItem(item),phase=stage.dataset.phase;
    const busy=locked()||phase==='process'||phase.startsWith('result');
    plate.textContent=view?`+${view.refine} ${view.name}`:'請選擇要精煉的裝備';plate.classList.toggle('empty',!view);
    slot.replaceChildren(...(view?[itemIcon(view)]:[]));
    const mat=option&&displayItem({itemId:option.materialItemId});
    material.replaceChildren(...(mat?[itemIcon(mat)]:[]));material.title=mat?`精煉材料：${mat.name}`:'精煉材料';material.classList.toggle('filled',Boolean(mat));
    // No client safe-refine table: absent authoritative risk metadata stays unknown.
    risk.hidden=true;
    button.disabled=!item||!service||busy||Boolean(selectionProblem);button.dataset.state=button.disabled?'disable':'normal';
    cost.textContent=option?Number(option.zeny).toLocaleString('en-US'):'';button.setAttribute('aria-label',option?`精煉 ${cost.textContent} Zeny`:'精煉');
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
    if(['REJECTED','UNCERTAIN','CHECKING','RECONCILING','WAITING_CONFIRMATION','CLOSED'].includes(state)){
      notice.textContent=state==='REJECTED'&&detail==='讀取逾時，請手動重新讀取'?detail:state==='CLOSED'?String(detail||''):state==='CHECKING'?'結果確認中':state==='REJECTED'?`精煉遭拒絕：${/[一-鿿]/.test(String(detail||''))?detail:'請重新選擇後再試'}`:state==='UNCERTAIN'?'結果待確認，點此核對原交易；也可關閉後重新開啟。':'等待伺服器確認與資料核對';
      if(state==='REJECTED'||state==='CLOSED')setPhase(selected()?'ready':'wait');
    }else notice.textContent=state==='CONFIRMED'?'伺服器已確認精煉結果，背包與 Zeny 資料已核對。':selectionProblem||(!snapshot?.consistent?'等待精煉資料':'');
    paint();
  };
  const reset=()=>{
    if(locked())return;stage.querySelector('.forge-sparks')?.remove();result.textContent='';setPhase(selected()?'ready':'wait');controller.selection=null;choose();
    void video.play().catch(()=>{video.muted=true;return video.play();}).catch(()=>{});paint();
  };
  button.addEventListener('pointerdown',()=>{if(!button.disabled)button.dataset.state='press';});
  for(const type of ['pointerup','pointerleave'])button.addEventListener(type,()=>{if(!button.disabled)button.dataset.state='normal';});
  button.addEventListener('click',()=>{if(!button.disabled)optionsDialog();});
  again.addEventListener('click',()=>{reset();if(selected())button.click();});back.addEventListener('click',reset);
  listToggle.addEventListener('click',()=>{const collapsed=listPanel.classList.toggle('collapsed');listToggle.setAttribute('aria-expanded',String(!collapsed));});
  notice.tabIndex=0;const check=()=>{if(controller.pending)void controller.checkResult();};notice.addEventListener('click',check);notice.addEventListener('keydown',e=>{if(e.key==='Enter')check();});
  scene.dispose=()=>{active=false;timers.forEach(clearTimeout);for(const a of audio){a.pause();a.removeAttribute('src');a.load();}video.pause();};
  scene.render(controller.state,controller.snapshot,controller.detail);return scene;
}
export function mountRefine(){
  let scene;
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
