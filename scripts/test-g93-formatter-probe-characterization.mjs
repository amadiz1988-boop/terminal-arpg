// Fixed G97 component: two distinct observations, not a second test executor.
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {probe,sha256,FORMATTER_PATH,PRODUCTION_ROOT,PRODUCT_SOURCE} from './g93-formatter-live-readonly-probe.mjs';
async function main() {
const directory=resolve('.local/g93-formatter-probe/'+Date.now());await mkdir(directory,{recursive:true});
const candidateRoot=join(directory,'candidate-source');
await mkdir(join(candidateRoot,'ops/ro-stack'),{recursive:true});
const candidateBytes=execFileSync('git',['cat-file','--filters',`${PRODUCT_SOURCE}:${FORMATTER_PATH}`],{windowsHide:true});
await writeFile(join(candidateRoot,FORMATTER_PATH),candidateBytes,{flag:'wx'});
const candidateSha=sha256(candidateBytes);
const preimageSha=sha256(await readFile(join(PRODUCTION_ROOT,FORMATTER_PATH)));
if(candidateSha===preimageSha)throw Error('PRODUCTION_ALREADY_CANDIDATE_HARD_STOP');
const old=await probe({productionRoot:PRODUCTION_ROOT,mode:'preimage',expectedSha:preimageSha,out:join(directory,'preimage.json'),observe:true});
console.log(JSON.stringify({phase:'PREIMAGE',...old}));
if(old.status!=='FAIL_EXPECTED')throw Error('PREIMAGE_DEFECT_NOT_REPRODUCED');
const candidate=await probe({productionRoot:PRODUCTION_ROOT,candidateRoot,mode:'candidate',expectedSha:candidateSha,out:join(directory,'candidate.json'),observe:true});
console.log(JSON.stringify({phase:'CANDIDATE',...candidate}));
if(candidate.status!=='PASS')throw Error('CANDIDATE_LIVE_PROTOCOL_FAIL');
if(sha256(await readFile(join(PRODUCTION_ROOT,FORMATTER_PATH)))!==preimageSha)throw Error('PRODUCTION_FORMATTER_DRIFT');
await writeFile(join(directory,'summary.json'),JSON.stringify({preimage:old,candidate,production_unchanged:true,release_created:false},null,2),{flag:'wx'});
console.log('CHARACTERIZATION_EVIDENCE='+directory);
}
try {await main();}catch {console.error('CHARACTERIZATION_FAILED_CLOSED; database errors and credentials withheld');process.exitCode=1;}
