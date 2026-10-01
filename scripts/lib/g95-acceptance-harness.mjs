import assert from 'node:assert/strict';

// Acceptance-only. Never imported by the shipped Dashboard. No live dispatch here.
export function assertAcceptanceIdentity(identity, {caseKind='UI_SWEEP'}={}) {
  assert.ok(['UI_SWEEP','EQUIPMENT','BUY','SELL','SERVICE_ENTRY'].includes(caseKind),'ACCEPTANCE_CASE_UNREVIEWED');
  assert.equal(identity?.isTest, true, 'ACCEPTANCE_PREREQUISITE_BLOCKED:not_test');
  assert.equal(identity?.canLogin, true, 'ACCEPTANCE_PREREQUISITE_BLOCKED:login');
  assert.equal(identity?.groupId, 0, 'ACCEPTANCE_PREREQUISITE_BLOCKED:not_player');
  assert.ok(Number.isSafeInteger(identity.accountId) && identity.accountId > 0, 'ACCOUNT_ID');
  assert.ok(Number.isSafeInteger(identity.charId) && identity.charId > 0, 'CHAR_ID');
  // Normal item/service authority has no blanket graduation prerequisite.
  // UI sweep stays passive: current renderOnboarding auto-submits for unfinished
  // novices. Stop before opening it; never fake state, suppress or replay errors.
  if(caseKind==='UI_SWEEP')assert.ok(identity.onboarding?.complete === true || identity.onboarding?.graduated === true,
    'UI_SWEEP_AUTO_ONBOARDING_RISK');
  assert.equal(identity.restorable, true, 'ACCEPTANCE_PREREQUISITE_BLOCKED:restoration');
  return identity;
}
export function sanitize(value) {
  if (Array.isArray(value)) return value.map(sanitize);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k,v]) =>
    [k, /password|cookie|token|authorization|secret|credential/i.test(k) ? '[REDACTED]' : sanitize(v)]));
  if (typeof value === 'string') return value.replace(/Bearer\s+[^\s";,]+/gi,'[REDACTED]');
  return value;
}
export class AcceptanceBarrier {
  constructor({now=()=>performance.now(),wait=ms=>new Promise(r=>setTimeout(r,ms))}={}) {
    this.now=now; this.wait=wait; this.stopped=false; this.inflight=null; this.observedAt=null;
  }
  async beforeAction() {
    assert.equal(this.stopped,false,'SWEEP_STOPPED');
    assert.equal(this.inflight,null,'OPERATION_IN_FLIGHT');
    if (this.observedAt!==null) {
      while(this.now()-this.observedAt < 8000) await this.wait(8000-(this.now()-this.observedAt));
    }
    assert.equal(this.stopped,false,'SWEEP_STOPPED');
  }
  begin(commandId) {
    assert.equal(this.stopped,false,'SWEEP_STOPPED');
    assert.equal(this.inflight,null,'DUPLICATE_OPERATION');
    assert.match(commandId,/^[0-9a-f-]{36}$/i); this.inflight=commandId;
  }
  observeTerminal(command,readback) {
    assert.equal(command?.commandId,this.inflight,'COMMAND_ID_MISMATCH');
    assert.equal(command?.status,'CONFIRMED','COMMAND_NOT_CONFIRMED');
    assert.ok(command.receipt && command.receipt.status==='CONFIRMED','RECEIPT_REQUIRED');
    assert.equal(command.receipt.commandId,command.commandId,'RECEIPT_ID_MISMATCH');
    assert.ok(Number.isSafeInteger(command.resultingRevision),'REVISION_REQUIRED');
    assert.equal(readback?.charId,command.charId,'READBACK_CHARACTER_MISMATCH');
    assert.ok(Number.isSafeInteger(readback?.revision) && readback.revision>=command.resultingRevision,'READBACK_REVISION_STALE');
    assert.equal(readback.verified,true,'AUTHORITATIVE_READBACK_REQUIRED');
    this.observedAt=this.now(); this.inflight=null;
  }
  halt(reason,commandId=this.inflight) { this.stopped=true; this.reason=reason; this.reconcileId=commandId; }
  async reconcile(query) {
    assert.equal(this.stopped,true,'ONLY_STOPPED_RECONCILE');
    assert.match(this.reconcileId??'',/^[0-9a-f-]{36}$/i);
    return query(this.reconcileId); // Only caller-supplied same-ID read; no retry/dispatch capability.
  }
}

// Record every API response; password/cookie/header values are never retained.
// Console/page errors are preserved verbatim and always gate completion.
export function attachEvidence(page,{width,phase=()=>'',now=()=>new Date().toISOString(),barrier=new AcceptanceBarrier()}={}) {
  const evidence={actions:[],requests:[],consoleErrors:[],pageErrors:[],failedRequests:[]};
  const requests=new WeakMap(), pending=new Set(); let action=null;
  page.on('console',m=>{if(m.type()==='error') evidence.consoleErrors.push({width,phase:phase(),message:m.text()})});
  page.on('pageerror',e=>evidence.pageErrors.push({width,phase:phase(),message:e.message}));
  page.on('requestfailed',r=>{evidence.failedRequests.push({width,path:new URL(r.url()).pathname,error:r.failure()?.errorText});if(new URL(r.url()).pathname.startsWith('/api/'))barrier.halt('REQUEST_FAILED')});
  page.on('request',r=>{
    const u=new URL(r.url()); if(!u.pathname.startsWith('/api/'))return;
    let body; try{body=r.postDataJSON()}catch{}
    const row={WIDTH:width,PAGE_PHASE:phase(),ACTION:action?.ACTION??'BACKGROUND',ACTION_START:action?.ACTION_START??null,ACTION_END:null,
      PATH:u.pathname,METHOD:r.method(),REQUEST_START:now(),RESPONSE_TIME:null,STATUS:null,
      COMMAND_ID:body?.commandId??u.pathname.match(/commands\/([0-9a-f-]{36})$/i)?.[1]??null,
      REVISION:null,TERMINAL_STATE:null,SANITIZED_RESPONSE_BODY:null,RETRY_AFTER:null,AUTH_READBACK:null};
    if(row.COMMAND_ID && r.method()==='POST') {
      if(barrier.inflight && barrier.inflight!==row.COMMAND_ID)barrier.halt('CONCURRENT_COMMAND',barrier.inflight);
      else if(!barrier.inflight)barrier.begin(row.COMMAND_ID);
    }
    requests.set(r,row);evidence.requests.push(row); if(action)action.rows.push(row);
  });
  page.on('response',r=>{
    const row=requests.get(r.request());if(!row)return;
    row.RESPONSE_TIME=now();row.STATUS=r.status(); row.RETRY_AFTER=r.headers()['retry-after']??null;
    if([401,409,429,404].includes(r.status()) || r.status()>=500)barrier.halt('HTTP_'+r.status(),row.COMMAND_ID??barrier.inflight);
    const p=(async()=>{
      try { if(!String(r.headers()['content-type']).includes('application/json')){row.SANITIZED_RESPONSE_BODY={capture:'NON_JSON_RESPONSE_NOT_BUFFERED'};return;} const b=await r.json();row.SANITIZED_RESPONSE_BODY=sanitize(b); const c=b.command;
        if(c){row.COMMAND_ID=c.commandId??row.COMMAND_ID;row.REVISION=c.resultingRevision??c.revision??null;row.TERMINAL_STATE=c.status??null;}
      } catch {row.SANITIZED_RESPONSE_BODY={capture:'UNAVAILABLE'};}
    })();pending.add(p);p.finally(()=>pending.delete(p));
  });
  return {evidence,barrier,async drain(){let timer;try{await Promise.race([Promise.all([...pending]),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('EVIDENCE_CAPTURE_TIMEOUT')),10000)})])}finally{clearTimeout(timer)}},
    async action(name,fn){assert.equal(barrier.stopped,false,'SWEEP_STOPPED');action={WIDTH:width,PAGE_PHASE:phase(),ACTION:name,ACTION_START:now(),ACTION_END:null,rows:[]};
      const row=action;evidence.actions.push(row);try{return await fn()}finally{row.ACTION_END=now();for(const r of row.rows)r.ACTION_END=row.ACTION_END;action=null;}},
    assertClean(){assert.equal(barrier.stopped,false,barrier.reason??'SWEEP_STOPPED');assert.deepEqual(evidence.consoleErrors,[]);assert.deepEqual(evidence.pageErrors,[]);assert.deepEqual(evidence.failedRequests.filter(r=>r.path.startsWith('/api/')),[]);}
  };
}
