import {beginTiming} from '../../krm-timing.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const finishWrapperTiming=beginTiming('wrapper.publish-named-authority-once',true);
let wrapperTimingStatus='FAILED';
try {
const D=path.dirname(fileURLToPath(import.meta.url)),S='C:/Users/Administrator/.codex/worktrees/struct-w1-bounded-release-baseline';
const read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const ref=p=>{const b=fs.readFileSync(p);return {path:p,bytes:b.length,sha256:createHash('sha256').update(b).digest('hex')};};
const reviewPath=D+'/named-admission-review.json',r=read(reviewPath),env={...process.env,...r.environment};
for(const k of Object.keys(r.environment))assert.ok(['NODE_PATH','GIT_OBJECT_DIRECTORY','GIT_ALTERNATE_OBJECT_DIRECTORIES','GIT_OPTIONAL_LOCKS','GIT_NO_LAZY_FETCH'].includes(k));
delete env.GIT_INDEX_FILE;
assert.deepEqual(process.argv.slice(2),['--execute']);
const run=args=>spawnSync('git',['-C',S,...args],{env,windowsHide:true,maxBuffer:2*2**20,encoding:'utf8'});
const git=(...args)=>{const x=run(args);assert.equal(x.status,0,x.stderr);return x.stdout.trim();};
assert.equal(r.authority_child,'ac6c9d0ceadcb36f0f8a71e2094d3c200e7549fc');
assert.equal(git('rev-parse','HEAD'),r.source);assert.equal(git('status','--porcelain=v1'),'');
const {fixedExecutorIdentity}=await import('file:///'+S+'/ops/ro-stack/krm-release-data.mjs');
assert.equal(fixedExecutorIdentity(S).sha256,r.fingerprint);assert.equal(fixedExecutorIdentity(S).files.length,71);
assert.equal(ref(r.proposal.path).sha256,r.proposal.sha256);
assert.equal(git('rev-parse',r.authority_child+'^'),r.authority_parent);
const ap='docs/project-control/canonical-deployment-tooling-v2-authority.json';
assert.equal(git('diff','--name-only',r.authority_parent,r.authority_child),ap);
assert.deepEqual(JSON.parse(git('show',r.authority_child+':'+ap)),read(r.proposal.path));
const before=git('ls-remote','origin','refs/heads/codex/canonical-deployment-tooling-v2','refs/heads/codex/canonical-deployment-authority-v2');
assert.ok(before.includes(r.source+'\trefs/heads/codex/canonical-deployment-tooling-v2'));
assert.ok(before.includes(r.authority_parent+'\trefs/heads/codex/canonical-deployment-authority-v2'));
const intent={schema:'hunt-exact-named-authority-publication-v1',started:new Date().toISOString(),
 review:ref(reviewPath),source:r.source,parent:r.authority_parent,authority:r.authority_child,
 fingerprint:r.fingerprint,argv:r.publication_argv,scope:'Single named admission; source/tool/25 earlier admissions unchanged',production_touched:false};
fs.writeFileSync(D+'/named-publication.intent.json',JSON.stringify(intent,null,2)+'\n',{flag:'wx'});
const result=run(r.publication_argv);
fs.writeFileSync(D+'/named-publication.stdout.txt',result.stdout??'',{flag:'wx'});
fs.writeFileSync(D+'/named-publication.stderr.txt',result.stderr??'',{flag:'wx'});
const remote=run(['ls-remote','origin','refs/heads/codex/canonical-deployment-tooling-v2','refs/heads/codex/canonical-deployment-authority-v2']);
const matched=remote.status===0&&remote.stdout.includes(r.source+'\trefs/heads/codex/canonical-deployment-tooling-v2')&&
 remote.stdout.includes(r.authority_child+'\trefs/heads/codex/canonical-deployment-authority-v2');
const receipt={...intent,finished:new Date().toISOString(),push_exit:result.status,error:result.error?.message??null,
 remote_after:remote.stdout?.trim(),remote_after_exit:remote.status,result:result.status===0&&matched?'PUBLISHED_EXACT_NAMED_AUTHORITY':'FAILED_OR_UNKNOWN_NO_AUTO_RETRY',
 stdout:ref(D+'/named-publication.stdout.txt'),stderr:ref(D+'/named-publication.stderr.txt'),production_touched:false};
fs.writeFileSync(D+'/named-publication.json',JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({result:receipt.result,authority:r.authority_child,push_exit:result.status,publication:ref(D+'/named-publication.json')}));
if(receipt.result!=='PUBLISHED_EXACT_NAMED_AUTHORITY')process.exitCode=1;

wrapperTimingStatus=process.exitCode?'FAILED':'COMPLETED';
} finally {finishWrapperTiming(wrapperTimingStatus);}
