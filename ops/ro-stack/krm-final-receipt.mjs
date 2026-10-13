// A final receipt is verified in its serialized form before it becomes durable.
// A rejected receipt leaves no terminal file, so abort remains available.
import {writeNew,verifyKrmFinalReceipt} from './krm-executor-contract.mjs';
import {acceptanceVerifierIdentity} from './krm-v2-authority.mjs';
import {withFullVerification} from './krm-verified-snapshot.mjs';
import {timedSync} from './krm-timing.mjs';

export function finalVerifierProvenance(ctx,acceptedResults){
  const t=ctx.executionAuthority;
  return acceptanceVerifierIdentity(t?.acceptance_continuation||t?.tooling_continuation||
    acceptedResults?.user_visual?.disposition==='NOTIFICATION_ONLY'?t:null);
}
export function writeVerifiedFinalReceipt(ctx,finalPath,receipt,verify=verifyKrmFinalReceipt){
  // G8L-183: the durable receipt is never verified from a per-process snapshot.
  timedSync('finalReceipt.verifyBeforeWrite.full',()=>withFullVerification(()=>verify(JSON.parse(JSON.stringify(receipt)),ctx.root,{contract:ctx.contract,closureOptions:ctx.closureOptions})));
  writeNew(finalPath,receipt);
}
