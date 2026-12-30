import {ServiceEntrySession, standingAtHub} from './service-entry-session.mjs';
import {createServiceMedia} from './service-entry-heimdall.mjs';
import {paintFilmShare} from './heimdall-media.mjs';
import {serviceEntryMessage} from './service-entry-messages.mjs';
import {COMMAND_OUTCOME_TEXT} from './command-outcome.mjs';
import {teleportLock} from './world-tree-teleport-lock.mjs';
import {toWorldTree, holdBack, dropBack} from './service-back.mjs';
import {serviceAhead, picture, stillBehind} from './service-ahead.mjs';
import {WORLD_TREE_SERVICES, WORLD_TREE_ENTRY_KINDS} from './world-tree/registry.generated.mjs';
const titles = {MERCHANT:'商人', REFINE:'精煉', KAFRA:'倉庫', CARD_SYNTHESIS:'卡片合成', JOB_CHANGE:'轉職', AUCTION:'拍賣場', WARDROBE:'時裝圖鑑',
  ...Object.fromEntries(WORLD_TREE_SERVICES.filter(s => WORLD_TREE_ENTRY_KINDS.includes(s.kind)).map(s => [s.kind, s.title]))};
// G8L-227: retain character/service budgets within this page; reload starts fresh.
const SERVICE_ENTRY_MAX_RETRIES = 3;
const DEFINITE_REFUSALS = new Set(['SERVICE_ENTRY_COMBAT_RESTRICTED','SERVICE_ENTRY_DUEL_RESTRICTED','SERVICE_ENTRY_PK_RESTRICTED']);
const bindings = new Map();
let active = null, farm = null, marker = null, restoredCharacter = null;
let restoreRequest = null;
const failureKey = (id, kind) => `service-entry-failures-${id}-${kind}`;
const failureBudgets = new Map();
function clearRestoreRequest() {clearTimeout(restoreRequest?.timer);restoreRequest=null;}
const viewKey = id => `service-entry-view-${id}`;
const rememberView = (id, kind) => {try {if(kind)sessionStorage.setItem(viewKey(id),JSON.stringify({kind}));else sessionStorage.removeItem(viewKey(id));} catch { /* command persistence has its own fail-closed gate */ }};
const el = (tag, cls, text) => {const n=document.createElement(tag); n.className=cls; if(text)n.textContent=text; return n;};
let video, media, cinematic, mediaViewGeneration=0;
function ensureMedia() {
  if (media) return;
  video = el('video', 'service-entry-film'); video.hidden = true;
  video.setAttribute('playsinline',''); video.setAttribute('disablepictureinpicture','');
  cinematic=el('div','service-entry-cinematic');cinematic.hidden=true;
  const note=el('p','world-map-travel-cinematic-status hidden');cinematic.append(video,note);document.body.append(cinematic);
  media = createServiceMedia(video, {getAudio:() => window.getServiceEntryAudio?.() ?? {muted:true,volume:0}, covered:() => document.documentElement?.classList.contains('odin-fs') === true,
    waiting:share=>paintFilmShare(cinematic,note,'世界樹',share), skipButton:skipButton(), pending:() => active?.ahead?.pending() ?? 0});
}
// The one Heimdall film skip (heimdall-media.mjs createFilmSkip drives it); hidden until arrival is confirmed and nothing is left to load.
function skipButton(){const b=el('button','heimdall-skip','跳過');b.type='button';b.hidden=true;cinematic.append(b);return b;}
function stopMedia(){mediaViewGeneration++;media?.stop();if(cinematic)cinematic.hidden=true;document.body.classList.remove('service-entry-film-active');}
async function playMedia(){
  const ticket=++mediaViewGeneration;
  cinematic.hidden=false;document.body.classList.add('service-entry-film-active');
  try{return await media.play();}
  finally{if(ticket===mediaViewGeneration){cinematic.hidden=true;document.body.classList.remove('service-entry-film-active');}}
}
function isolateFarm() {
  if (farm) return;
  farm = document.querySelector('#hunt');
  if (!farm) throw Error('SERVICE_CONTEXT_UNAVAILABLE');
  marker = document.createComment('Farm context retained while service is active');
  farm.replaceWith(marker); farm.classList.remove('active');
}
function restoreFarm() {if(farm){marker.replaceWith(farm); farm=null; marker=null;}}
const session = typeof document === 'undefined' ? null : new ServiceEntrySession({update:paint});
teleportLock?.addEntries(...Object.keys(titles).map(kind => `[data-tab="${kind.toLowerCase()}"]`));
let serviceLock=null;
function lockEntries(locked) {
  for (const kind of Object.keys(titles)) {
    // A service may be reachable from its G95 nav tab and from the World Tree portal.
    for(const button of document.querySelectorAll(`[data-tab="${kind.toLowerCase()}"]`)){button.disabled=locked;button.setAttribute('aria-busy',String(locked));}
  }
  // The service transition/film is a teleport animation: lock every World Tree entry (G8L-197 6b).
  // run() claims the token before session.enter's first await; release() keeps other holders' lock.
  if(locked)serviceLock??=teleportLock.claim('service-entry');else{teleportLock.release(serviceLock);serviceLock=null;}
}
function paint(state, detail, {countFailure = true} = {}) {
  const view = active; if (!view) return;
  if(state==='CLOSED'){queueMicrotask(()=>{if(active===view)leaveToWorldTree();});return;} // nothing left to show (a finished job change after a reload)
  const readFailure=state==='CHECKING' && detail?.readError!==undefined;
  const generation=view.mountGeneration;
  const isCurrent=()=>active===view && view.mountGeneration===generation && view.panel.classList.contains('active') &&
    Number(window.getServiceEntryIdentity?.())===view.charId && view.arrived?.()!==false;
  if(state==='READY')view.arrived=detail?.isCurrent; // also ends a page opened with the press whose files come after the character left again
  lockEntries(!['READY','ERROR'].includes(state));
  view.panel.dataset.serviceState = state;
  view.retry.hidden = !['ERROR','CHECKING'].includes(state) || (state==='ERROR' && view.failures >= SERVICE_ENTRY_MAX_RETRIES);
  view.back.hidden = !['ERROR','CHECKING'].includes(state); view.shut.disabled = view.back.hidden;
  if(state === 'LOCAL_PENDING' && view.preview){
    view.host.inert=true;view.host.setAttribute('aria-busy','true');
    if(!view.previewMount)view.status.textContent='讀取中'; // seen only by a page whose own files are not here yet
    view.previewMount ??= Promise.resolve().then(()=>{if(isCurrent())return view.mount({host:view.host,snapshot:null,pending:true,isCurrent});}).then(activate=>{
        stillBehind(view.host);
        if(isCurrent()&&view.panel.dataset.serviceState==='LOCAL_PENDING')view.transition.hidden=true;
        return activate;
      });
    void view.previewMount.catch(()=>{}); // the frame stays up; READY says why the page could not open
    return;
  }
  if(['TRANSITION','CHECKING'].includes(state))view.transition.hidden=false;
  view.status.textContent = state === 'ERROR' ? '服務尚未就緒，請重試核對。' :
    state === 'WAITING_MEDIA' ? '角色已抵達，正在完成傳送。' : state === 'CHECKING' ? COMMAND_OUTCOME_TEXT.CHECKING : `正在前往${titles[view.kind]}，等待伺服器確認。`;
  if (state === 'ERROR' || readFailure) {
    const error=readFailure?detail.readError:detail;
    if(state==='ERROR'){
      stopMedia(); view.ahead?.drop(); view.transition.hidden=false; view.panel.dataset.serviceError = String(error || '');
      view.status.textContent = serviceEntryMessage(error);
    }
    // A failed explicit read shares the budget, but keeps CHECKING and the settled intent.
    if(countFailure && !DEFINITE_REFUSALS.has(error) && !view.failureCounted && view.failures<SERVICE_ENTRY_MAX_RETRIES){
      view.failureCounted=true;
      view.failures++;
      view.lastError=error;
      failureBudgets.set(failureKey(view.charId,view.kind),{count:view.failures,error});
    }
    if(DEFINITE_REFUSALS.has(error)){rememberView(view.charId,null);view.retry.hidden=true;}
    if(view.failures>=SERVICE_ENTRY_MAX_RETRIES){view.retry.hidden=true;view.status.textContent+=`（已達重試上限，請重新整理或${view.back.textContent}）`;}
  }
  if (state !== 'READY') return;
  view.status.textContent = '服務已就緒';
  // The original frozen surface becomes interactive only after both gates pass.
  Promise.resolve().then(async() => {
    if(!isCurrent())return;
    view.ahead?.opening();
    const entry={charId:view.charId,receipt:detail.receipt};
    if(view.previewMount){const activate=await view.previewMount;if(!isCurrent())return;await activate(detail.snapshot,entry);}
    else await view.mount({host:view.host,snapshot:detail.snapshot,entry,isCurrent});
  }).then(() => {
    stillBehind(view.host);
    if (isCurrent()) {
      view.openingFailed=false;view.failures=0;failureBudgets.delete(failureKey(view.charId,view.kind));
      view.transition.hidden=true;view.host.inert=false;view.host.setAttribute('aria-busy','false');
    }
  }).catch(error => {if(isCurrent()){view.openingFailed=true;paint('ERROR',error.message);}});
}
function leave({remember = false} = {}) {
  if (!active) return;
  if (remember) session.detach(); else session.leave(active.charId);
  stopMedia(); active.ahead?.drop(); active.close?.();
  if (!remember) rememberView(active.charId,null);
  active.panel.replaceChildren(); delete active.panel.dataset.serviceState;
  active = null; dropBack(); lockEntries(false); restoreFarm();
}
function enter(kind, {restore = false, identityFailure = null} = {}) {
  if (session.busy) return; // one shared transition across all service buttons
  if (active?.kind === kind) return; // rapid clicks never replay the command or film
  leave();
  const binding=bindings.get(kind), panel=document.querySelector(`#${kind.toLowerCase()}`);
  if (!binding || !panel) return;
  const charId=identityFailure?.charId ?? Number(window.getServiceEntryIdentity?.());
  globalThis.roNpcTalkEnd?.(); isolateFarm(); ensureMedia(); // 正在和 NPC 聊天：好好結束（app.js）
  // On the way, 結果確認中 and errors stand in the services' own frame (service-shell.mjs): the same board, title and ×.
  const host=el('div','service-entry-host'), transition=el('div','svc service-entry-transition'), board=el('section','svc-board lg-panel');
  const head=el('header','svc-head'), shut=el('button','svc-round svc-x lg-rim'), body=el('div','svc-body');
  shut.type='button';shut.disabled=true;shut.setAttribute('aria-label','關閉');shut.addEventListener('click',leaveToWorldTree);
  head.append(el('h2','',titles[kind]),el('div','svc-aside'),shut);board.append(head,body);
  host.dataset.serviceKind=kind;
  const status=el('p','service-entry-status'), retry=el('button','svc-key service-entry-retry','重試');
  const back=el('button','svc-plain service-entry-back','返回世界樹'); back.type='button'; back.hidden=true;
  status.setAttribute('role','status'); retry.type='button'; retry.hidden=true;
  body.append(status,retry,back); transition.append(board); panel.replaceChildren(host,transition);
  // Discard budgets persisted by older versions; command/receipt persistence is separate.
  sessionStorage.removeItem(failureKey(charId,kind));
  const failed=failureBudgets.get(failureKey(charId,kind))??{count:0};
  active={kind,charId,panel,host,transition,status,retry,back,shut,failures:failed.count,lastError:failed.error,...binding};
  const view=active;
  if(Number.isSafeInteger(charId)&&charId>0)rememberView(charId,kind);
  const run=(restoring=false)=>{
    if(session.busy || active!==view)return;
    if(view.failures>=SERVICE_ENTRY_MAX_RETRIES){paint('ERROR',view.lastError,{countFailure:false});return;}
    view.mountGeneration=(view.mountGeneration??0)+1;
    view.failureCounted=false;view.previewMount=null;view.arrived=null;view.restoring=restoring;
    if(Number(window.getServiceEntryIdentity?.())!==charId){paint('ERROR',identityFailure?.error ?? 'SERVICE_CHARACTER_UNAVAILABLE');return;}
    if(!serviceLock&&!(serviceLock=teleportLock.claim('service-entry'))){paint('ERROR','WORLD_TREE_TELEPORT_BUSY');return;}
    const here=standingAtHub(charId);
    view.ahead=serviceAhead(kind,charId,view.program,Boolean(here));
    globalThis.roWorldTreeAhead?.(view.ahead.files); // G8L-211 R7: off the World Tree this is a trip into it: its NPCs load behind the film (app.js)
    transition.hidden=false; retry.hidden=true; void session.enter(kind,charId,playMedia,
      {restore:restoring,controllerHint:here,retryOpening:view.openingFailed===true,owns:()=>teleportLock.owns(serviceLock),signal:serviceLock?.signal,arrived:()=>{media?.arrived();view.ahead.arrived();}});};
  active.run=run;
  retry.addEventListener('pointerdown',()=>{if(!session.busy)media.unlock();});
  retry.addEventListener('click',()=>run(Boolean(identityFailure) || view.restoring || view.panel.dataset.serviceState==='CHECKING' || view.openingFailed));
  back.addEventListener('click',leaveToWorldTree);
  if(identityFailure)paint('ERROR',identityFailure.error);else run(restore);
  holdBack(leaveToWorldTree);
}
// The quests tab's own click leaves the service (navigate below). false: a transition is running and cannot be left.
// 結果確認中 can last as long as the server takes: it can be left (the original command stays saved and is asked again next time, never sent twice).
const held=()=>session.busy && session.state!=='CHECKING';
function leaveToWorldTree(){if(held())return false;toWorldTree();return true;}
export function registerServiceEntry(kind, binding) {
  bindings.set(kind,binding);
  const unlock=()=>{if(session.busy || active?.kind===kind)return;ensureMedia();media.unlock();};
  for(const tab of document.querySelectorAll(`[data-tab="${kind.toLowerCase()}"]`)){
    tab.addEventListener('pointerdown',()=>{unlock();void picture(kind).catch(()=>{});});
    tab.addEventListener('keydown',event=>{if(['Enter',' '].includes(event.key))unlock();});
    tab.addEventListener('click',()=>{unlock();enter(kind,{restore:restoreRequest?.dispatching===true,
      identityFailure:restoreRequest?.error ? restoreRequest : null});});
  }
  window.ServiceEntryContext.restore(Number(window.getServiceEntryIdentity?.()));
}
if (typeof document !== 'undefined') {
  window.ServiceEntryContext = {
    // Existing renderers can update the retained DOM without mounting Farm behind services.
    query(selector) {return farm?.matches(selector) ? farm : farm?.querySelector(selector);},
    navigate(tab) {
      if(held())return false;
      if(restoreRequest && !restoreRequest.dispatching){restoredCharacter=restoreRequest.charId;clearRestoreRequest();}
      if(!Object.keys(titles).some(k=>k.toLowerCase()===tab))leave();
      return true;
    },
    film(on) {if(on)media?.resume();else media?.release();}, // phone-std 8a: the eye's full screen lets it go (app.js)
    close() {if(active)leaveToWorldTree();},
    restore(charId) {
      if (!Number.isSafeInteger(charId)||charId<=0) return;
      if(restoreRequest && restoreRequest.charId!==charId)clearRestoreRequest();
      if(restoredCharacter===charId)return;
      ensureMedia();media.scheduleLogin(globalThis.navigator?.connection,()=>!document.hidden);
      if(active && active.charId!==charId)leave({remember:true});
      let kind;try{
        const saved=sessionStorage.getItem(viewKey(charId));
        const view=saved?.startsWith('{')?JSON.parse(saved):{kind:saved};
        kind=view.kind;
      }catch{return;}
      if(kind && !bindings.has(kind))return;
      if(!kind){restoredCharacter=charId;clearRestoreRequest();return;}
      // Bootstrap renders the selected character before lastState/controller identity exists.
      // Reuse subsequent character renders as the readiness notification; never guess a delay.
      if(!restoreRequest){
        const request={charId,kind};restoreRequest=request;
        const panel=document.querySelector(`#${kind.toLowerCase()}`);
        if(panel)panel.dataset.serviceRestoreState='WAITING_IDENTITY';
        request.timer=setTimeout(()=>{
          if(restoreRequest!==request)return;
          restoredCharacter=charId;request.error='SERVICE_IDENTITY_WAIT_TIMEOUT';request.dispatching=true;
          // Select the existing service failure surface without starting entry or transition.
          try{document.querySelector(`[data-tab="${kind.toLowerCase()}"]`)?.click();
            if(panel)panel.dataset.serviceRestoreState='ERROR';}
          finally{clearRestoreRequest();}
        },12000); // Failure deadline only. It never starts a service command.
      }
      const request=restoreRequest;
      if(Number(window.getServiceEntryIdentity?.())!==charId || request.scheduled)return;
      request.scheduled=true;
      queueMicrotask(()=>{
        if(restoreRequest!==request)return;
        request.scheduled=false;
        if(Number(window.getServiceEntryIdentity?.())!==charId)return;
        const tab=document.querySelector(`[data-tab="${kind.toLowerCase()}"]`);
        if(!tab || session.busy)return;
        // One initial restoration only; subsequent PA updates never navigate.
        restoredCharacter=charId;request.dispatching=true;
        try{tab.click();document.querySelector(`#${kind.toLowerCase()}`).dataset.serviceRestoreState='RESTORED';}
        finally{clearRestoreRequest();}
      });
    },
  };
  window.addEventListener('pagehide',()=>{clearRestoreRequest();leave({remember:true});});
  window.addEventListener('pageshow',event=>{if(event.persisted){restoredCharacter=null; window.ServiceEntryContext.restore(Number(window.getServiceEntryIdentity?.()));}});
  // Visibility changes leave the selected route and receipt identity intact.
}
