// Ore exchange transaction session. Same lifecycle as RefineController: persist the
// command before POST, never auto-retry, confirm only from receipt plus fresh readback.
import {validateExchangeIntent,exchangeReceiptMatches,exchangeReadbackReady,uuid} from './refine-contract.mjs';
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const key=id=>'exchange-pending-'+id;
async function request(path,options) {
  const response=await fetch(path,{credentials:'same-origin',cache:'no-store',...options});
  const body=await response.json().catch(()=>({}));
  if(!response.ok) throw Object.assign(Error(body.error||'HTTP '+response.status),{status:response.status});
  return body;
}
export class ExchangeController {
  constructor({request:send=request,storage=localStorage,wait=delay,newId=()=>crypto.randomUUID(),update=()=>{}}={}) {
    Object.assign(this,{request:send,storage,wait,newId,update,state:'IDLE',detail:null,snapshot:null,pending:null,busy:false});
  }
  emit(state,detail=null){this.state=state;this.detail=detail;this.update(state,detail);}
  async read(){this.snapshot=await this.request('/api/refine');return this.snapshot;}
  async resume() {
    if(this.busy)return;
    const snapshot=this.snapshot??await this.read();
    const raw=this.storage.getItem(key(snapshot.charId));if(!raw)return;
    try{const p=JSON.parse(raw);if(!uuid(p.commandId)||p.charId!==snapshot.charId||p.accountId!==snapshot.accountId)throw Error('invalid');this.pending=p;}
    catch{this.emit('UNCERTAIN','待核對的兌換資料無效');return;}
    await this.checkResult();
  }
  // offer/service are matched by identity in a fresh snapshot, so stale objects cannot be replayed.
  async submit(offer,batches,service) {
    if(this.busy||this.pending)return false;
    this.busy=true;
    try {
      const snapshot=await this.read();
      const fresh=snapshot.exchanges?.find(e=>e.fromItemId===offer.fromItemId&&e.toItemId===offer.toItemId);
      const freshService=snapshot.services?.find(s=>s.npcName===service?.npcName&&s.targetMap===service?.targetMap);
      const intent=validateExchangeIntent(snapshot,{action:'service_ore_exchange',commandId:this.newId(),
        expectedRevision:snapshot.revision,inventoryGeneration:snapshot.inventoryGeneration,fromItemId:fresh?.fromItemId,
        toItemId:fresh?.toItemId,batches,npcName:freshService?.npcName,targetMap:freshService?.targetMap});
      this.pending={...intent,charId:snapshot.charId,accountId:snapshot.accountId};
      this.storage.setItem(key(snapshot.charId),JSON.stringify(this.pending));
      this.emit('SUBMITTING');
      try{await this.request('/api/ro/agents/'+snapshot.charId+'/ownership/commands',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(intent)});}
      catch(error){this.emit('UNCERTAIN',error.message);return true;}
      this.busy=false;await this.checkResult();return true;
    } catch(error) {
      if(this.pending)this.emit('UNCERTAIN',error.message);else this.emit('REJECTED',error.message);
      return false;
    } finally {this.busy=false;this.emit(this.state,this.detail);}
  }
  finish(state,detail){this.storage.removeItem(key(this.pending.charId));this.pending=null;this.emit(state,detail);}
  async checkResult() {
    if(!this.pending||this.checking)return;
    this.checking=true;
    try {
      const p=this.pending;
      for(let n=0;n<20;n++) {
        const {command:c}=await this.request('/api/ro/agents/'+p.charId+'/ownership/commands/'+p.commandId);
        if(c?.commandId!==p.commandId||c.action!=='service_ore_exchange'){this.emit('UNCERTAIN','回執身分不符');return;}
        if(c.status==='REJECTED'){this.finish('REJECTED',c.reasonCode);return;}
        if(c.reasonCode==='EXCHANGE_RESULT_UNKNOWN'){this.emit('UNCERTAIN','伺服器結果待核對');return;}
        if(c.status==='CONFIRMED') {
          if(!exchangeReceiptMatches(c.receipt,p)){this.emit('UNCERTAIN','回執尚未可核對');return;}
          for(let read=0;read<12;read++){
            await this.read();
            if(exchangeReadbackReady(this.snapshot,c.receipt,p)){this.finish('CONFIRMED',c.receipt);return;}
            this.emit('RECONCILING');await this.wait(750);
          }
          this.emit('UNCERTAIN','等待背包資料核對');return;
        }
        if(!['QUEUED','ACCEPTED'].includes(c.status)){this.emit('UNCERTAIN','交易狀態待確認');return;}
        this.emit('WAITING_CONFIRMATION');await this.wait(750);
      }
      this.emit('UNCERTAIN','兌換仍在處理中');
    } catch(error){this.emit('UNCERTAIN',error.message);}
    finally{this.checking=false;}
  }
}
