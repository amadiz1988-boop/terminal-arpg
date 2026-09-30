// G8L-97 readback plus explicitly admitted normal Player registration.
// No Native fixture grant, fixture write or gameplay command dispatch.
import { createSqlReader, createAuthorityReader } from '../farm/authority.mjs';
import { Blocked } from '../../unified-test/contracts.mjs';
import { provisionDedicated } from './provision.mjs';
import { readFile } from 'node:fs/promises';
import { inside } from '../../unified-test/evidence.mjs';
import { setTimeout as delay } from 'node:timers/promises';

export const DEDICATED_NAME='CI824_AUTOFARM_TEST';
export const DEDICATED_USERNAME='jobtest_ci824_autofarm';
export function inspectDedicatedIdentity(sql) {
  const rows=sql.select("SELECT c.char_id,c.account_id,c.name,l.userid,l.group_id,COALESCE(f.is_test,0) FROM `char` c JOIN login l ON l.account_id=c.account_id LEFT JOIN web_account_flags f ON f.account_id=c.account_id WHERE c.name='CI824_AUTOFARM_TEST' OR l.userid='jobtest_ci824_autofarm' LIMIT 10");
  if(rows.length!==1){
    const accounts=rows.length?null:sql.select("SELECT account_id FROM login WHERE userid='jobtest_ci824_autofarm' LIMIT 2");
    return {result:'BLOCKED',reason:rows.length?'DEDICATED_IDENTITY_AMBIGUOUS':'DEDICATED_IDENTITY_MISSING',matches:rows.length,accountMatches:accounts?.length??null};
  }
  const r=rows[0],identity={charId:Number(r[0]),accountId:Number(r[1]),name:r[2],username:r[3],group:Number(r[4]),isTest:r[5]==='1'};
  if(!Number.isSafeInteger(identity.charId)||identity.charId<=0||!Number.isSafeInteger(identity.accountId)||identity.accountId<=0||identity.name!==DEDICATED_NAME||identity.username!==DEDICATED_USERNAME||identity.group!==0||!identity.isTest||[150105,150107].includes(identity.charId))return {result:'BLOCKED',reason:'DEDICATED_IDENTITY_NOT_ADMITTED',identity};
  const agents=createAuthorityReader(sql).readAgentState(identity.charId);
  if(agents.length!==1||agents[0].controlOwner!=='SERVER_AGENT')return {result:'BLOCKED',reason:'DEDICATED_SERVER_AGENT_OWNERSHIP_REQUIRED',identity,agents};
  return {result:'PASS',identity,agent:agents[0],evidenceScope:'IDENTITY_READBACK_ONLY',autoFarmE2E:'NOT_RUN'};
}

export function paLiveReadbackAdapter({root,environment,identity,runtimeRoot,sqlFactory=createSqlReader,now=()=>performance.now()}={}) {
  let sql,reader,binding;
  const admit=()=>{
    if(environment?.kind!=='CANONICAL_READ_ONLY')throw new Blocked('PA_READBACK_REQUIRES_CANONICAL_TARGET');
    if(!sql){sql=sqlFactory({runtimeRoot});if(!sql.available())throw new Blocked('PA_READBACK_SQL_UNAVAILABLE');reader=createAuthorityReader(sql);}
  };
  return {layers:['L5'],operations:['identity','provision','sample'],mutates:op=>op==='provision',
    admit:async(action,ctx)=>action.OP==='provision'&&ctx.spec.FIXTURE_PROFILE==='PA_DEDICATED_NORMAL_REGISTRATION_V1'&&identity?.role==='TOOL_FIXTURE'&&environment?.kind==='CANONICAL_READ_ONLY'&&['http://127.0.0.1:8788','http://localhost:8788'].includes(environment.origin),
    async run(op,input,ctx){
    admit();
    if(op==='sample'&&input.waitMs!==undefined){
      if(!Number.isSafeInteger(input.waitMs)||input.waitMs<0||input.waitMs>5000)throw new Blocked('PA_SAMPLE_WAIT_BOUND');
      await delay(input.waitMs,undefined,{signal:ctx.signal});
    }
    const current=inspectDedicatedIdentity(sql);
    if(op==='provision') {
      if(current.result==='PASS')return {value:current,evidence:{PA_DEDICATED_IDENTITY:current}};
      if(current.reason!=='DEDICATED_IDENTITY_MISSING')throw new Blocked(current.reason);
      let rejectedRegistrationVerified=false;
      if(input.rejectedRunReport){
        const report=JSON.parse(await readFile(inside(root,input.rejectedRunReport),'utf8'));
        const failure=report.CASES?.[0];
        const accounts=sql.select("SELECT account_id FROM login WHERE userid='jobtest_ci824_autofarm' LIMIT 2");
        if(report.ENVIRONMENT?.origin!==environment.origin||failure?.FAILURE_CODE!=='PROVISION_HTTP_400'||report.RESULT!=='BLOCKED'||accounts.length!==0)throw new Blocked('PROVISION_REJECTION_OR_ACCOUNT_ABSENCE_UNPROVEN');
        rejectedRegistrationVerified=true;
      }
      const created=await provisionDedicated({root,origin:environment.origin,signal:ctx.signal,rejectedRegistrationVerified});
      const verified=inspectDedicatedIdentity(sql);
      // Browser adapter teardown is not proof of Native fixture cleanup.
      return {value:{...verified,provision:created},result:'BLOCKED',reason:verified.reason??'IDENTITY_READY_NATIVE_FIXTURE_RESIDUAL_UNPROVEN',evidence:{PA_DEDICATED_IDENTITY:verified}};
    }
    if(op==='identity')return {value:current,result:current.result,reason:current.reason,evidence:{PA_DEDICATED_IDENTITY:current}};
    if(current.result!=='PASS')throw new Blocked(current.reason);
    if(identity?.role!=='TEST_PLAYER'||identity.charId!==current.identity.charId||identity.accountId!==current.identity.accountId)throw new Blocked('PA_SAMPLE_EXACT_IDENTITY_REQUIRED');
    if(ctx.signal?.aborted)throw new Blocked('PA_SAMPLE_ABORTED');
    const before=now(),dbNow=reader.dbNowMs();
    const character=reader.readCharacter(identity.charId),agent=current.agent;
    if(!character||!agent.runtimeInstanceId)throw new Blocked('PA_SAMPLE_RUNTIME_READBACK_MISSING');
    if(!binding)binding={runtime:agent.runtimeInstanceId,revision:agent.revision};
    if(agent.runtimeInstanceId!==binding.runtime||agent.revision<binding.revision)throw new Blocked('PA_SAMPLE_SESSION_DRIFT');
    binding.revision=agent.revision;
    const value={caseId:ctx.caseId,runId:ctx.runId,identity:current.identity,character,agent,
      clock:{source:'DB_NOW',dbEpochMs:dbNow,collectorClockId:'g8l97-monotonic:'+ctx.runId,requestStartMs:before,responseEndMs:now(),offset:'NOT_MEASURED'},
      firstDecisionCycle:'NOT_AVAILABLE',cleanup:'NOT_APPLICABLE_READ_ONLY',autoFarmE2E:'NOT_RUN'};
    return {value,evidence:{PA_READBACK:value}};
  }};
}
