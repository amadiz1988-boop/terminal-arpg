import {beginTiming} from '../../krm-timing.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import assert from 'node:assert/strict';
const finishWrapperTiming=beginTiming('wrapper.formal-admit-once',true);
let wrapperTimingStatus='FAILED';
try {
const D=path.dirname(fileURLToPath(import.meta.url)),S='C:/Users/Administrator/.codex/worktrees/struct-w1-bounded-release-baseline';
const read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const ref=p=>{const b=fs.readFileSync(p);return {path:p,bytes:b.length,sha256:createHash('sha256').update(b).digest('hex')};};
const packet=read(D+'/concentrated-admission-and-recovery.json'),review=read(D+'/named-admission-review.json');
const pub=read(D+'/named-publication.json');
assert.equal(pub.result,'PUBLISHED_EXACT_NAMED_AUTHORITY');
assert.equal(ref(packet.bundle.path).sha256,packet.bundle.sha256);
assert.equal(ref(packet.cutover.path).sha256,packet.cutover.sha256);
const argv=[packet.commands.executor,...packet.commands.admit],env={...process.env,...review.environment};
delete env.GIT_INDEX_FILE;
for(const k of Object.keys(review.environment))assert.ok(['NODE_PATH','GIT_OBJECT_DIRECTORY','GIT_ALTERNATE_OBJECT_DIRECTORIES','GIT_OPTIONAL_LOCKS','GIT_NO_LAZY_FETCH'].includes(k));
const prefix=D+'/formal-admit-attempt1',started=new Date().toISOString();
fs.writeFileSync(prefix+'.intent.json',JSON.stringify({schema:'hunt-exact-stage-attempt-v1',event:'EXACT_V2_ADMIT_ATTEMPT1_INTENT',
 attempt:1,started,owner:packet.owner,transaction:packet.transaction,source:packet.tool,
 authority:review.authority_child,argv,executable:process.execPath,production_touched:false},null,2)+'\n',{flag:'wx'});
const out=fs.openSync(prefix+'.stdout.txt','wx'),err=fs.openSync(prefix+'.stderr.txt','wx');
console.log(JSON.stringify({event:'FORMAL_ADMIT_STARTED',transaction:packet.transaction,started}));
const child=spawn(process.execPath,argv,{cwd:S,env,stdio:['ignore',out,err],windowsHide:true});
let error=null;child.on('error',e=>{error=e.message;});
const status=await new Promise(resolve=>child.on('close',(code,signal)=>resolve({code,signal})));
fs.closeSync(out);fs.closeSync(err);
const receipt={schema:'hunt-exact-stage-result-v1',started,finished:new Date().toISOString(),...status,error,
 stdout:ref(prefix+'.stdout.txt'),stderr:ref(prefix+'.stderr.txt'),intent:ref(prefix+'.intent.json'),
 transaction:packet.transaction,action:'v2-admit',production_touched:false};
fs.writeFileSync(prefix+'.execution.json',JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({event:'FORMAL_ADMIT_FINISHED',code:status.code,signal:status.signal,
 execution:ref(prefix+'.execution.json'),stdout:receipt.stdout,stderr:receipt.stderr}));
if(status.code!==0)process.exitCode=1;

wrapperTimingStatus=process.exitCode?'FAILED':'COMPLETED';
} finally {finishWrapperTiming(wrapperTimingStatus);}
