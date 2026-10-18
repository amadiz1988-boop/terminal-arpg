import {refinePayload,refineSelectionContext,receiptMatches,refineReadbackReady,uuid} from './refine-contract.mjs';
import {followCommand,readbackAfterConfirm,commandResults,commandOutcome} from './command-wait.mjs';
import {COMMAND_OUTCOME_TEXT} from './command-outcome.mjs';
import {stateFetch} from './state-write.mjs';
import {readResponseJson, requestResponseJson} from './http-read.mjs';
const key=id=>`refine-pending-${id}`;
async function request(path,options) {
  // GET and POST are both one-shot with a single headers+body deadline; POST never retries.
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
  const {response,data:body}=await requestResponseJson(stateFetch,path,{credentials:'same-origin',cache:'no-store',...options});
  if(!response.ok) throw Object.assign(Error(body.error||`HTTP ${response.status}`),{status:response.status});
  return body;
}
export class RefineController {
  constructor({request:send=request,storage=localStorage,results=commandResults(),newId=()=>crypto.randomUUID(),update=()=>{},now=()=>Date.now()}={}) {
    Object.assign(this,{request:send,storage,results,newId,update,now,state:'IDLE',snapshot:null,pending:null,busy:false,checking:false,selection:null});
    this.generation = 0; this.waitAbort = new AbortController();
  }
  detach() { this.generation++; this.waitAbort.abort(); this.waitAbort = new AbortController(); this.busy = false; this.checking = false; }
  emit(state,detail=null) { this.state=state;this.detail=detail;this.update(state,this.snapshot,detail); }
  async read() {const generation=this.generation,s=await this.request('/api/refine', {signal: this.waitAbort.signal});if(generation!==this.generation)return s;this.snapshot=s;this.loadedAt=this.now();return s;}
  async refresh() {
    if(this.pending||this.busy)return;
    const generation=this.generation;
    await this.read();if(generation!==this.generation)return;this.selection=null;this.emit('IDLE');
  }
  async resume() {
    if(this.busy||this.checking)return;
    const generation=this.generation;
    await this.read();if(generation!==this.generation)return;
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
  async submit({riskConfirmed=false}={}) {
    if(this.busy||this.pending||!this.selection)return false;
    this.busy=true;
    const intent=this.selection,generation=this.generation,current=()=>generation===this.generation;
    try {
      if(this.now()-this.loadedAt>=this.snapshot.expiresInMs)throw Error('REFINE_SELECTION_STALE');
      const context=this.selectionContext;
      if(!context||refineSelectionContext(this.snapshot,intent).fingerprint!==context.fingerprint)throw Error('REFINE_SELECTION_STALE');
      if((context.risk.mayBreak||context.risk.mayDowngrade)&&riskConfirmed!==true)throw Error('REFINE_RISK_CONFIRMATION_REQUIRED');
      await this.read();if(!current())return false;
      if(!Number.isFinite(this.snapshot.expiresInMs)||this.snapshot.expiresInMs<=0)throw Error('REFINE_SELECTION_STALE');
      if(refineSelectionContext(this.snapshot,intent).fingerprint!==context.fingerprint)throw Error('REFINE_SELECTION_STALE');
      this.pending={...intent,charId:this.snapshot.charId,accountId:this.snapshot.accountId};
      // Persist before transmission; storage failure must stop the POST.
      this.storage.setItem(key(this.pending.charId),JSON.stringify(this.pending));
      this.emit('SUBMITTING');
      let posted;
      try {
        posted=await this.request(`/api/ro/agents/${this.pending.charId}/ownership/commands`,{
          method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(intent),signal:this.waitAbort.signal});
      } catch(error) {
        // Even HTTP errors retain the ID: only a terminal Native rejection unlocks it.
        if(current()) {
          this.emit('UNCERTAIN',error.message);
          if(error.code==='REQUEST_TIMEOUT'&&this.results?.wait&&!this.waitAbort.signal.aborted) {
            // Local first row is not a server acknowledgement or a terminal result.
            void this.checkResult({...this.pending,status:'QUEUED'})
              .catch(error=>{if(current())this.emit('UNCERTAIN',error.message);});
          }
        }
        return true;
      }
      if(!current())return true;
      await this.checkResult(posted?.command);return true;
    } catch(error) {
      if(!current())return false;
      if(this.pending){this.emit('UNCERTAIN',error.message);}
      else {this.selection=null;this.emit('REJECTED',error.message);}
      return false;
    } finally {if(current()){this.busy=false;this.emit(this.state,this.detail);}}
  }
  finish(state,detail) {
    this.storage.removeItem(key(this.pending.charId));this.pending=null;this.selection=null;this.emit(state,detail);
  }
  // G8L-211: no status polling. The POST response (C12) or one explicit read (resume), then the pushed `command` rows,
  // classified by commandOutcome (W2-B).
  async checkResult(first=null) {
    if(!this.pending||this.pending.invalid||this.checking)return;
    this.checking=true;
    const generation=this.generation,current=()=>generation===this.generation;
    try {
      const p=this.pending;
      const {verdict}=await followCommand({first,
        read:async()=>(await this.request(`/api/ro/agents/${p.charId}/ownership/commands/${p.commandId}`, {signal: this.waitAbort.signal})).command,
        results:this.results,commandId:p.commandId,timeoutMs:15000,signal:this.waitAbort.signal,isCurrent:current,
        onDeadline:()=>this.emit('CHECKING',COMMAND_OUTCOME_TEXT.CHECKING), // W2 fix4: keep awaiting the push
        decide:async c=>{
          if(c?.commandId!==p.commandId || c.action!=='service_refine_item'){this.emit('UNCERTAIN','回執身分不符');return 'stop';}
          const outcome=commandOutcome(c);
          if(outcome==='REJECTED'){this.finish('REJECTED',c.reasonCode);return 'stop';}
          if(outcome==='UNKNOWN_CLOSED'){this.finish('CLOSED',COMMAND_OUTCOME_TEXT.UNKNOWN_CLOSED);return 'stop';}
          if(outcome==='UNCERTAIN'){this.emit('UNCERTAIN',COMMAND_OUTCOME_TEXT.UNCERTAIN);return 'wait';}
          if(c.status==='CONFIRMED') {
            if(!receiptMatches(c.receipt,p)||c.resultingRevision!==c.receipt.resultingRevision){this.emit('UNCERTAIN','回執尚未可核對');return 'stop';}
            const ready=await readbackAfterConfirm({read:()=>this.read(),ready:()=>refineReadbackReady(this.snapshot,c.receipt,p),results:this.results});
            if(!current())return 'stop';
            if(ready){this.finish('CONFIRMED',c.receipt);return 'stop';}
            this.emit('RECONCILING','請使用「檢查結果」追蹤原交易');return 'stop';
          }
          if(outcome==='PENDING'){this.emit('WAITING_CONFIRMATION');return 'wait';}
          this.emit('UNCERTAIN','交易狀態待確認');return 'stop';
        }});
      if(current()&&verdict==='timeout')this.emit('UNCERTAIN','請使用「檢查結果」追蹤原交易'); // only without a push channel
    } catch(error){if(current())this.emit('UNCERTAIN',error.message);}
    finally{if(current()){this.checking=false;this.emit(this.state,this.detail);}}
  }
}
