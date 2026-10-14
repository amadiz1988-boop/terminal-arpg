import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {check,read,hash,at,STATE,reference,transactionPath} from './krm-executor-contract.mjs';
import {KRM_LEASE,KRM_PENDING} from './krm-successor-contract.mjs';
import {g95PayloadGate} from './krm-web-only-executor.mjs';

export function dashboardWebGate(args){
  const result=g95PayloadGate(args),tx=transactionPath(args.root,args.transactionId);
  const admission=read(at(tx,'admission.json')),manifest=read(args.manifestFile);
  const files=[STATE,KRM_LEASE,KRM_PENDING,...['journal.json','web-only-plan.json','admission.json','manifest.json','executor.lock.json'].map(n=>path.relative(args.root,at(tx,n)))];
  if(result.payload_recovery)files.push(...result.payload_recovery.evidence.map(r=>r.path));
  return {...result,transaction_id:args.transactionId,owner_task_id:args.owner,
    manifest_sha256:args.manifestSha256,native_git_sha:admission.baseline.release.native_sha,
    web_git_sha:manifest.web_git_sha??manifest.candidate_commit,
    executor_claim:read(at(tx,'executor.lock.json')),control_files:files.map(n=>reference(args.root,at(args.root,n)))};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    check(process.argv.length===8,'G95_WEB_GATE_ARGUMENTS');
    const [root,owner,transactionId,phase,manifestFile,manifestSha256]=process.argv.slice(2);
    check(fs.existsSync(manifestFile)&&hash(manifestFile).toLowerCase()===manifestSha256.toLowerCase(),'G95_DISPATCH_MANIFEST_CHANGED');
    process.stdout.write(JSON.stringify(dashboardWebGate({root,owner,transactionId,phase,manifestFile,manifestSha256}))+'\n');
  }catch(error){process.stderr.write((error?.message??String(error))+'\n');process.exitCode=1;}
}
