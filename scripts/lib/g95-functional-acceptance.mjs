import assert from 'node:assert/strict';
import {AcceptanceBarrier,assertAcceptanceIdentity,sanitize} from './g95-acceptance-harness.mjs';

// Transport-free contract. The next PC-approved runner must bind actual Browser
// clicks and canonical same-ID reads. Supplying this contract does not authorize live actions.
export async function verifyFunctionalRoundtrip({identity,kind,contract,io,barrier=new AcceptanceBarrier()}) {
 assertAcceptanceIdentity(identity,{caseKind:kind});
 assert.ok(['EQUIPMENT','BUY','SELL'].includes(kind));
 assert.ok(contract?.pcAck && contract?.restorationId,'EXACT_RESTORATION_CONTRACT_REQUIRED');
 for(const key of ['readBaseline','browserAction','readCommand','readAuthority','assertDelta','browserReadback','restore','assertBaseline'])assert.equal(typeof io[key],'function',key);
 const result={kind,pass:false,baselineBefore:sanitize(await io.readBaseline()),commands:[],baselineAfterCleanup:null};
 const submitOnce=async(action)=>{
  await barrier.beforeAction();
  let submitted;
  try{submitted=await action()}catch(e){barrier.halt('AMBIGUOUS',e.commandId);throw e}
  const id=submitted?.commandId;
  if(!id || submitted.status!==202){barrier.halt('ADMISSION_'+submitted?.status,id);throw Error('SWEEP_STOPPED');}
  barrier.begin(id);
  // Bounded adapter reads ONLY this ID. It must never reopen a view or POST.
  let command;
  try{command=await io.readCommand(id)}catch(e){barrier.halt('COMMAND_READ_FAILED',id);throw e}
  if(command?.commandId!==id || command.status!=='CONFIRMED'){barrier.halt('AMBIGUOUS_COMMAND',id);throw Error('SWEEP_STOPPED');}
  const authority=await io.readAuthority();
  try{barrier.observeTerminal(command,authority)}catch(e){barrier.halt('READBACK_MISMATCH',id);throw e}
  result.commands.push(sanitize({commandId:id,command,authority}));
  return authority;
 };
 const after=await submitOnce(()=>io.browserAction(kind));
 await io.assertDelta(result.baselineBefore,after,kind);await io.browserReadback(after,kind);
 // Restoration is separately receipt-verified and disabled after any ambiguity.
 await submitOnce(()=>io.restore(contract));
 result.baselineAfterCleanup=sanitize(await io.readBaseline());
 await io.assertBaseline(result.baselineBefore,result.baselineAfterCleanup,contract);
 result.pass=true;return result;
}
