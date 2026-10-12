import {refinePayload,refineSelectionContext,receiptMatches,refineReadbackReady,uuid} from './refine-contract.mjs';
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const key=id=>`refine-pending-${id}`;
async function request(path,options) {
  const response=await fetch(path,{credentials:'same-origin',cache:'no-store',...options});
  const body=await response.json();
  if(!response.ok) throw Object.assign(Error(body.error||`HTTP ${response.status}`),{status:response.status});
  return body;
}
export class RefineController {
  constructor({request:send=request,storage=localStorage,wait=delay,newId=()=>crypto.randomUUID(),update=()=>{},now=()=>Date.now()}={}) {
    Object.assign(this,{request:send,storage,wait,newId,update,now,state:'IDLE',snapshot:null,pending:null,busy:false,checking:false,selection:null});
  }
  emit(state,detail=null) { this.state=state;this.detail=detail;this.update(state,this.snapshot,detail); }
  async read() {const s=await this.request('/api/refine');this.snapshot=s;this.loadedAt=this.now();return s;}
  async refresh() {
    if(this.pending||this.busy)return;
    await this.read();this.selection=null;this.emit('IDLE');
  }
  async resume() {
    if(this.busy||this.checking)return;
    await this.read();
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
    const intent=this.selection;
    try {
      if(this.now()-this.loadedAt>=this.snapshot.expiresInMs)throw Error('REFINE_SELECTION_STALE');
      const context=this.selectionContext;
      if(!context||refineSelectionContext(this.snapshot,intent).fingerprint!==context.fingerprint)throw Error('REFINE_SELECTION_STALE');
      if((context.risk.mayBreak||context.risk.mayDowngrade)&&riskConfirmed!==true)throw Error('REFINE_RISK_CONFIRMATION_REQUIRED');
      await this.read();
      if(!Number.isFinite(this.snapshot.expiresInMs)||this.snapshot.expiresInMs<=0)throw Error('REFINE_SELECTION_STALE');
      if(refineSelectionContext(this.snapshot,intent).fingerprint!==context.fingerprint)throw Error('REFINE_SELECTION_STALE');
      this.pending={...intent,charId:this.snapshot.charId,accountId:this.snapshot.accountId};
      // Persist before transmission; storage failure must stop the POST.
      this.storage.setItem(key(this.pending.charId),JSON.stringify(this.pending));
      this.emit('SUBMITTING');
      try {
        await this.request(`/api/ro/agents/${this.pending.charId}/ownership/commands`,{
          method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(intent)});
      } catch(error) {
        // Even HTTP errors retain the ID: only a terminal Native rejection unlocks it.
        this.emit('UNCERTAIN',error.message);return true;
      }
      await this.checkResult();return true;
    } catch(error) {
      if(this.pending){this.emit('UNCERTAIN',error.message);}
      else {this.selection=null;this.emit('REJECTED',error.message);}
      return false;
    } finally {this.busy=false;this.emit(this.state,this.detail);}
  }
  finish(state,detail) {
    this.storage.removeItem(key(this.pending.charId));this.pending=null;this.selection=null;this.emit(state,detail);
  }
  async checkResult() {
    if(!this.pending||this.pending.invalid||this.checking)return;
    this.checking=true;
    try {
      const p=this.pending;
      for(let n=0;n<20;n++) {
        const {command:c}=await this.request(`/api/ro/agents/${p.charId}/ownership/commands/${p.commandId}`);
        if(c?.commandId!==p.commandId || c.action!=='service_refine_item'){this.emit('UNCERTAIN','回執身分不符');return;}
        if(c.status==='REJECTED'){this.finish('REJECTED',c.reasonCode);return;}
        if(c.reasonCode==='REFINE_RESULT_UNKNOWN'){this.emit('UNCERTAIN','伺服器結果待核對');return;}
        if(c.status==='CONFIRMED') {
          if(!receiptMatches(c.receipt,p)||c.resultingRevision!==c.receipt.resultingRevision){this.emit('UNCERTAIN','回執尚未可核對');return;}
          await this.read();
          if(refineReadbackReady(this.snapshot,c.receipt,p)){this.finish('CONFIRMED',c.receipt);return;}
          this.emit('RECONCILING','等待背包與 Zeny 核對');
        } else if(['QUEUED','ACCEPTED'].includes(c.status))this.emit('WAITING_CONFIRMATION');
        else {this.emit('UNCERTAIN','交易狀態待確認');return;}
        await this.wait(750);
      }
      this.emit(this.state==='RECONCILING'?'RECONCILING':'UNCERTAIN','請使用「檢查結果」追蹤原交易');
    } catch(error){this.emit('UNCERTAIN',error.message);}
    finally{this.checking=false;this.emit(this.state,this.detail);}
  }
}
