import {refinePayload,refineSelectionContext,receiptMatches,refineReadbackReady,parseRefineTenReceipt,uuid} from './refine-contract.mjs';
import {followCommand,commandResults,commandOutcome,waitJoinPastDeadline} from './command-wait.mjs';
import {COMMAND_OUTCOME_TEXT, isNotDelivered} from './command-outcome.mjs';
import {stateFetch} from './state-write.mjs';
import {readResponseJson, requestResponseJson} from './http-read.mjs';
import {requestCommandResponseJson, commandAdmissionRefused, refusalReason} from './command-post.mjs';
// Capture the parent's writer independently of the HTTP helper's shorter lifetime.
function captureOwner() {
  const writer = globalThis.stateWriter, token = writer?.token();
  return () => globalThis.stateWriter === writer && writer?.token() === token && writer?.isCurrent?.() !== false;
}
const key=id=>`refine-pending-${id}`;
async function request(path,{commandPost = false, ...options} = {}) {
  // Reads/ordinary writes stay one-shot; only command acceptance opts into bounded same-ID resends.
  if (String(options?.method ?? 'GET').toUpperCase() === 'GET') {
    try {
      const {response, data} = await readResponseJson(stateFetch, path, {credentials: 'same-origin', cache: 'no-store', ...options});
      if (!response.ok) throw Object.assign(Error(data.error || `HTTP ${response.status}`), {status: response.status});
      return data;
    } catch (error) {
      if (error.code === 'READ_TIMEOUT') error.message = '讀取逾時，請手動重新讀取';
      throw error;
    }
  }
  const {response,data:body,acceptanceUnknown}=await (commandPost ? requestCommandResponseJson : requestResponseJson)(stateFetch,path,{credentials:'same-origin',cache:'no-store',...options});
  if(!response.ok) throw Object.assign(Error(body.error||`HTTP ${response.status}`),{status:response.status,code:body.code??body.error,data:body,acceptanceUnknown});
  return body;
}
export class RefineController {
  constructor({request:send=request,storage=localStorage,results=commandResults(),newId=()=>crypto.randomUUID(),update=()=>{},now=()=>Date.now()}={}) {
    Object.assign(this,{request:send,storage,results,newId,update,now,state:'IDLE',snapshot:null,pending:null,busy:false,checking:false,selection:null});
    this.generation = 0; this.waitAbort = new AbortController();
  }
  detach() { this.generation++; this.waitAbort.abort(); this.waitAbort = new AbortController(); this.busy = false; this.checking = false; }
  emit(state,detail=null) { this.state=state;this.detail=detail;this.update(state,this.snapshot,detail); }
  async read() {const owner=captureOwner(),generation=this.generation,s=await this.request('/api/refine', {signal: this.waitAbort.signal});if(generation!==this.generation||!owner())return s;this.snapshot=s;this.loadedAt=this.now();return s;}
  // G8L-211 W-C-16/17: Native pushes the window once a refine's result is committed (the page's `service` frame,
  // service-window-push.mjs; rAthena clif_refine, then clif_refineui_info). Kept when it is this window's and newer.
  listenWindows(target=globalThis) {this.windows=true;target.addEventListener?.('native:service',e=>this.acceptWindow(e.detail));}
  acceptWindow(data) {
    if(data?.serviceKind!=='REFINE')return;
    if(data.lost===true){this.windowLosses=(this.windowLosses??0)+1;this.windowWake?.();return;}
    const w=data.window,s=this.snapshot;
    if(!w?.consistent||w.charId!==s?.charId||w.accountId!==s?.accountId||w.revision<s.revision||(w.revision===s.revision&&!(w.inventoryGeneration>s.inventoryGeneration)))return;
    this.pushed=w;this.windowWake?.();
    if(!this.pending&&!this.busy&&!this.checking&&!this.selection){this.snapshot=w;this.loadedAt=this.now();this.emit(this.state,this.detail);}
  }
  // After CONFIRMED: the pushed window of that revision, else (lost, an older Native whose revision push came first, no push
  // channel) one read. Waits on pushes only (no timer, no second read).
  async settleWindow(p,revision,signal) {
    const pushed=()=>{const w=this.pushed;return w?.charId===p.charId&&w.accountId===p.accountId&&w.revision>=revision?w:null;};
    const losses=this.windowLosses??0;
    if(this.windows&&this.results?.waitJoin&&!pushed()){
      const wait=new AbortController(),end=()=>wait.abort(),settled=()=>Boolean(pushed())||(this.windowLosses??0)!==losses;
      signal.addEventListener('abort',end,{once:true});this.windowWake=()=>{if(settled())end();};
      try{await waitJoinPastDeadline(this.results,p.commandId,(_c,live)=>settled()||Number(live?.rev)>=revision,{charId:p.charId,timeoutMs:null,signal:wait.signal});}
      finally{this.windowWake=null;signal.removeEventListener('abort',end);}
    }
    if(signal.aborted)return;
    const w=pushed();
    if(w&&!(this.snapshot?.revision>w.revision)){this.snapshot=w;this.loadedAt=this.now();}
    else if(!w)await this.read();
  }
  async refresh() {
    if(this.pending||this.busy)return;
    const owner=captureOwner(),generation=this.generation;
    await this.read();if(generation!==this.generation||!owner())return;this.selection=null;this.emit('IDLE');
  }
  async resume() {
    if(this.busy||this.checking)return;
    const owner=captureOwner(),generation=this.generation;
    await this.read();if(generation!==this.generation||!owner())return;
    this.pending=null;
    const raw=this.storage.getItem(key(this.snapshot.charId));
    if(raw){
      try {const p=JSON.parse(raw);if(!uuid(p.commandId)||p.charId!==this.snapshot.charId||p.accountId!==this.snapshot.accountId)throw Error('PENDING_INVALID');this.pending=p;}
      catch {this.pending={invalid:true};this.emit('UNCERTAIN','待核對交易資料無效');return;}
      await this.checkResult();
    } else {this.selection=null;this.emit('IDLE');}
  }
  select(item,option,blessing,service) {
    if(this.busy||this.pending)return false;
    this.selection=null;this.selectionContext=null;
    const intent=refinePayload(this.snapshot,item,option,blessing,service,this.newId());
    this.selectionContext=refineSelectionContext(this.snapshot,intent);this.selection=intent;
    this.emit('READY');return true;
  }
  // 全身 +10: nothing to choose, so nothing to compare; Native alone decides (service, cooldown, what is worn).
  async raiseAll() {
    if(this.busy||this.pending||!this.snapshot?.consistent)return false;
    this.selection={action:'refine_ten',commandId:this.newId(),expectedRevision:this.snapshot.revision};
    return this.submit();
  }
  async submit({riskConfirmed=false}={}) {
    if(this.busy||this.pending||!this.selection)return false;
    this.busy=true;
    const owner=captureOwner(),intent=this.selection,generation=this.generation,frame=globalThis.CommandTracking.scope(this.waitAbort.signal),current=()=>generation===this.generation&&owner()&&!frame.signal.aborted;
    try {
      // How long the window was open is no reason to refuse (PK-N5 2a R6): the read below, compared with the selection, is the freshness gate.
      const context=this.selectionContext,ten=intent.action==='refine_ten';
      if(!ten){
      if(!context||refineSelectionContext(this.snapshot,intent).fingerprint!==context.fingerprint)throw Error('REFINE_SELECTION_STALE');
      if((context.risk.mayBreak||context.risk.mayDowngrade)&&riskConfirmed!==true)throw Error('REFINE_RISK_CONFIRMATION_REQUIRED');
      await this.read();if(!current())return false;
      if(!Number.isFinite(this.snapshot.expiresInMs)||this.snapshot.expiresInMs<=0)throw Error('REFINE_SELECTION_STALE');
      if(refineSelectionContext(this.snapshot,intent).fingerprint!==context.fingerprint)throw Error('REFINE_SELECTION_STALE');
      }
      this.pending={...intent,charId:this.snapshot.charId,accountId:this.snapshot.accountId};
      // Persist before transmission; storage failure must stop the POST.
      this.storage.setItem(key(this.pending.charId),JSON.stringify(this.pending));
      this.emit('SUBMITTING');
      const pending = this.pending;
      const observer = globalThis.CommandTracking.scope(this.waitAbort.signal);
      const transport = globalThis.CommandTracking.scope(this.waitAbort.signal);
      const owns = () => current() && !observer.signal.aborted && this.pending === pending;
      const following = this.results?.wait ? this.checkResult({...pending, status: 'QUEUED'}, observer.signal, transport.abort) : null;
      const finished = following?.then(() => { if (!owns()) transport.abort(); observer.abort(); });
      const sending = (async () => {
        try {
          const posted = await this.request(`/api/ro/agents/${pending.charId}/ownership/commands`, {
            method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(intent),
            signal: transport.signal, commandPost: true });
          if (!owns()) return;
          if (following) { if (posted?.command) this.results.deliver?.({command: posted.command}); await finished; }
          else await this.checkResult(posted?.command, observer.signal, transport.abort);
        } catch (error) {
          if (!owns()) return;
          if (transport.signal.aborted && (error?.name === 'AbortError' || error?.code === 'CANCELLED')) { if (finished) await finished; return; }
          // W2 fix21 (r4 M3): see card-synthesis-session.mjs; the final drawing must be made after checkResult ended.
          if (commandAdmissionRefused(error)) { observer.abort(); this.finish('REJECTED', refusalReason(error)); if (finished) await finished; }
          else this.emit('UNCERTAIN', error.message);
        } finally { transport.abort(); if (!following) observer.abort(); }
      })();
      await (finished ? Promise.race([sending, finished]) : sending);
      return true;
    } catch(error) {
      if(!current())return false;
      if(this.pending){this.emit('UNCERTAIN',error.message);}
      else {this.selection=null;this.emit('REJECTED',error.message);}
      return false;
    } finally {if(current()){this.busy=false;this.emit(this.state,this.detail);}frame.abort();} // W2 fix15: finish() cleared pending; the last drawing must see busy off
  }
  finish(state,detail) {
    this.storage.removeItem(key(this.pending.charId));this.pending=null;this.selection=null;this.emit(state,detail);
  }
  // G8L-211: no status polling. The POST response (C12) or one explicit read (resume), then the pushed `command` rows,
  // classified by commandOutcome (W2-B).
  async checkResult(first=null, signal=this.waitAbort.signal, onTerminal=()=>{}) {
    if(!this.pending||this.pending.invalid||this.checking)return;
    this.checking=true;
    const owner=captureOwner(),generation=this.generation,current=()=>generation===this.generation&&owner()&&!signal.aborted;
    try {
      const p=this.pending;
      if(first && first.commandId!==p.commandId){this.emit('UNCERTAIN','回執身分不符');return;}
      const {verdict}=await followCommand({first,
        read:async()=>(await this.request(`/api/ro/agents/${p.charId}/ownership/commands/${p.commandId}`, {signal: this.waitAbort.signal})).command,
        results:this.results,commandId:p.commandId,timeoutMs:15000,signal,isCurrent:current,
        onDeadline:()=>{if(current()){this.busy=false;this.emit('CHECKING',COMMAND_OUTCOME_TEXT.CHECKING);}}, // W2 fix4: keep awaiting the push
        decide:async c=>{
          if(isNotDelivered(c,p)){onTerminal();this.finish('REJECTED','沒有送達，請再試一次');return 'stop';}
          if(c?.status==='ABANDONED' || c?.commandId!==p.commandId || c.action!==p.action){this.emit('UNCERTAIN','回執身分不符');return 'stop';}
          const outcome=commandOutcome(c);
          if(['CONFIRMED','REJECTED','UNKNOWN_CLOSED'].includes(outcome))onTerminal();
          if(outcome==='REJECTED'){this.finish('REJECTED',c.reasonCode);return 'stop';}
          if(outcome==='UNKNOWN_CLOSED'){this.finish('CLOSED',COMMAND_OUTCOME_TEXT.UNKNOWN_CLOSED);return 'stop';}
          if(outcome==='UNCERTAIN'){this.emit('UNCERTAIN',COMMAND_OUTCOME_TEXT.UNCERTAIN);return 'wait';}
          if(c.status==='CONFIRMED'&&p.action==='refine_ten') { // a view command: no revision of its own, the pushed window follows
            if(!parseRefineTenReceipt(c.receipt)){this.emit('UNCERTAIN','回執尚未可核對');return 'stop';}
            await this.read();if(!current())return 'stop';
            this.finish('CONFIRMED',{...c.receipt,commandId:p.commandId});return 'stop';
          }
          if(c.status==='CONFIRMED') {
            if(!receiptMatches(c.receipt,p)||c.resultingRevision!==c.receipt.resultingRevision){this.emit('UNCERTAIN','回執尚未可核對');return 'stop';}
            await this.settleWindow(p,c.receipt.resultingRevision,signal);
            if(!current())return 'stop';
            if(refineReadbackReady(this.snapshot,c.receipt,p)){this.finish('CONFIRMED',c.receipt);return 'stop';}
            this.emit('RECONCILING','請使用「檢查結果」追蹤原交易');return 'stop';
          }
          if(outcome==='PENDING'){this.emit('WAITING_CONFIRMATION');return 'wait';}
          this.emit('UNCERTAIN','交易狀態待確認');return 'stop';
        }});
      if(current()&&verdict==='timeout')this.emit('UNCERTAIN','請使用「檢查結果」追蹤原交易'); // only without a push channel
    } catch(error){if(current())this.emit('UNCERTAIN',error.message);}
    finally{if(generation===this.generation&&owner()){this.checking=false;if(current())this.emit(this.state,this.detail);}}
  }
}
