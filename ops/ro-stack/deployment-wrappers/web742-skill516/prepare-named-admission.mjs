import {beginTiming} from '../../krm-timing.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
const finishWrapperTiming=beginTiming('wrapper.prepare-named-admission',true);
let wrapperTimingStatus='FAILED';
try {
const D=path.dirname(fileURLToPath(import.meta.url)),R=path.dirname(path.dirname(D));
const S='C:/Users/Administrator/.codex/worktrees/struct-w1-bounded-release-baseline';
const read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const ref=p=>{const b=fs.readFileSync(p);return {path:p,bytes:b.length,sha256:createHash('sha256').update(b).digest('hex')};};
const put=(name,v)=>fs.writeFileSync(D+'/'+name,JSON.stringify(v,null,2)+'\n',{flag:'wx'});
const pkg=read('C:/Users/Administrator/.codex/visualizations/2026/10/11/01a12b50-2405-72a3-898d-9d41ab2aeb5b/e783-skill516-config-20261012/concentrated-package.json');
const reader=read(D+'/seal-reader-receipt.json'),d=read(reader.cutover.path);
const objectRoot=R+'/authority-objects',index=D+'/authority-admission.index',parent=pkg.authority;
assert.ok(fs.existsSync(objectRoot));assert.equal(reader.result,'SEALED_READER_AND_CUTOVER_BINDING_PASS');
const env={...process.env,...pkg.environment,GIT_OBJECT_DIRECTORY:objectRoot,
 GIT_ALTERNATE_OBJECT_DIRECTORIES:[pkg.environment.GIT_OBJECT_DIRECTORY,pkg.environment.GIT_ALTERNATE_OBJECT_DIRECTORIES].join(';'),
 GIT_INDEX_FILE:index};
const raw=(args,input)=>{const r=spawnSync('git',['-C',S,...args],{input,env,windowsHide:true,maxBuffer:8*2**20});
 assert.equal(r.status,0,r.stderr.toString());return r.stdout;};
const git=(...a)=>raw(a).toString().trim();
const authorityPath='docs/project-control/canonical-deployment-tooling-v2-authority.json';
const before=JSON.parse(git('show',parent+':'+authorityPath)),after=structuredClone(before);
assert.equal(before.tooling_sha,pkg.source);assert.equal(before.executor_fingerprint,pkg.fingerprint);
assert.equal(before.release_admissions[d.release_id],undefined);assert.equal(Object.keys(before.release_admissions).length,25);
const entry={status:'ACTIVE',owner_task_id:d.owner_task_id,manifest_digest:d.digest,product_version:d.cutover.product_version};
if(d.database.old_code_compatible===false){
 entry.post_start_recovery_accepted=true;entry.post_start_recovery=d.database.post_start_recovery;
 assert.deepEqual(entry.post_start_recovery,before.release_admissions.PC10_WEBB634_PRIVATE9DB_NATIVEB5FB_20261012.post_start_recovery);
}
after.release_admissions[d.release_id]=entry;
const stripped=structuredClone(after);delete stripped.release_admissions[d.release_id];assert.deepEqual(stripped,before);
put('authority-admission-proposal.json',after);
git('read-tree',parent);git('update-index','--add','--cacheinfo','100644',git('hash-object','-w',D+'/authority-admission-proposal.json'),authorityPath);
const child=git('commit-tree',git('write-tree'),'-p',parent,'-m','admit exact HUNT e783 Web742 recovery release');
assert.equal(git('diff','--name-only',parent,child),authorityPath);
fs.writeFileSync(D+'/authority-admission.diff',raw(['diff','--binary','--no-ext-diff',parent,child]),{flag:'wx'});
delete env.GIT_INDEX_FILE;
put('named-admission-review.json',{schema:'hunt-e783-web742-named-admission-review-v1',transaction:d.release_id,
 source:pkg.source,authority_parent:parent,authority_child:child,fingerprint:pkg.fingerprint,
 all25_prior_admissions_unchanged:true,new_entry:entry,bundle:reader.bundle,cutover:reader.cutover,
 producer_release:reader.producer_release,contract:reader.contract,native_import:reader.native_import,
 proposal:ref(D+'/authority-admission-proposal.json'),diff:ref(D+'/authority-admission.diff'),
 environment:{...pkg.environment,GIT_OBJECT_DIRECTORY:objectRoot,GIT_ALTERNATE_OBJECT_DIRECTORIES:env.GIT_ALTERNATE_OBJECT_DIRECTORIES},
 publication_argv:['push','--atomic','--force-with-lease=refs/heads/codex/canonical-deployment-authority-v2:'+parent,'origin',
  child+':refs/heads/codex/canonical-deployment-authority-v2'],
 status:'DRAFT_REQUIRES_PC_EXACT_ADOPTION_AND_PUBLICATION',production_touched:false,lease_acquired:false,
 recovery_proof:'OLD_WORKLINE_AND_12_SOURCE_HASHES_CHANGED_G124_CURRENT_PROOF_REQUIRED'});
console.log(JSON.stringify({result:'NAMED_AUTHORITY_DRAFT_READY',authority_child:child,transaction:d.release_id,
 reader:ref(D+'/seal-reader-receipt.json'),review:ref(D+'/named-admission-review.json'),productionTouched:false}));

wrapperTimingStatus=process.exitCode?'FAILED':'COMPLETED';
} finally {finishWrapperTiming(wrapperTimingStatus);}
