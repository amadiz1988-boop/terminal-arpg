import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fixedExecutorIdentity,bytesHash} from '../krm-release-data.mjs';
import {HP60_SUCCESSOR as P,MAIN_TOOLING_REF,LEGACY_TOOLING_REF,
  toolingRefForRelease,assertHp60Contract} from '../krm-hp60-successor.mjs';
const here=path.dirname(fileURLToPath(import.meta.url)),root=path.resolve(here,'../../..');
function ps(file,args=[]){
  assert.equal(process.platform,'win32','Native PowerShell contract must execute on Windows');
  const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(here,file),...args],
    {encoding:'utf8',timeout:60000,windowsHide:true,maxBuffer:1024*1024});
  assert.ifError(r.error);assert.equal(r.status,0,r.stdout+'\n'+r.stderr);return r.stdout.trim();
}
test('actual Native snapshot, lease branch and gate transport: isolated PowerShell checks',()=>{
  assert.match(ps('test-g8l166-native-contract.ps1'),/G8L166_NATIVE_CONTRACT_PASS checks=38/);
});
// Pins were read from 56ba8214de58dd246f2a3d32bb91408fd9ae148e.
// A fresh checkout needs no historical object or private original files.
for(const [file,sha] of [
  ['job-breakaway-launch.ps1','239027d01407ac55e674c53d9ea0e7775ca49abc7f97ef95c0cb361330b2c40a'],
  ['krm-session-runner.ps1','6aaa486d00af98751d89dfa63c587578f65e07a32249bd1999b33c0fbd707293'],
  ['dashboard-caller-job.ps1','8e03f1be929e464eed0008d8f982f71706e66cd8a9a5f531cede5567b535a394'],
])test('content port preserves original helper '+file,()=>{
  const text=fs.readFileSync(path.join(here,'..',file),'utf8').replace(/^\uFEFF/,'').replace(/\r\n/g,'\n');
  assert.equal(createHash('sha256').update(text).digest('hex'),sha);
});
// G8L-179 re-pinned krm-dashboard-phase.ps1 (was a2bf1ff5...3f3a) after node gate stderr was kept out of JSON parsing.
for(const [file,fn,sha] of [
  ['krm-dashboard-phase.ps1',null,'fbff0ed3bbe9b71bb5c2a085bb01b2a170f4259b209aec2914993a37f2f3da68'],
  ['native-runtime-adapter.ps1','Get-Snapshot','d9391f615e502c706d660edb871813a7314b8fa8a35aaf50bf1039dd34753c9c'],
])test('executable token port preserves '+file+(fn?' '+fn:''),()=>{
  const args=['-File',path.join(here,'..',file)];if(fn)args.push('-Function',fn);
  assert.equal(ps('g8l166-port-tokens.ps1',args),sha);
});
test('executor fingerprint retains the missing helpers and binds the caller and main-pin module',()=>{
  const id=fixedExecutorIdentity(root);
  for(const p of ['krm-session-runner.ps1','krm-dashboard-phase.ps1','job-breakaway-launch.ps1',
    'dashboard-caller-job.ps1','native-runtime-adapter.ps1','krm-hp60-successor.mjs']){
    const rel='ops/ro-stack/'+p,row=id.files.find(r=>r.path===rel);
    assert.ok(row,rel);assert.equal(row.sha256,bytesHash(fs.readFileSync(path.join(root,rel))));
  }
});
function release(){return {release_id:P.transaction,kind:'NATIVE_SUCCESSOR',owner_task_id:P.owner,
  executor:{adapter:'canonical-krm-native'},sources:{native:{sha:P.native}},cutover:{mutation_scope:['NATIVE']},
  predecessor:{transaction:{transaction_id:P.predecessor,status:'APPLIED',fence:40,revision:12,receipt_sha256:P.journal}}};}
test('only the exact HP60 Native forward release switches its reviewed tooling ref to main',()=>{
  assert.equal(toolingRefForRelease(release()),MAIN_TOOLING_REF);
  assert.equal(toolingRefForRelease({release_id:'WEB_LATER',kind:'WEB_ONLY',sources:{native:{sha:P.native}}}),LEGACY_TOOLING_REF);
});
for(const [name,edit] of [
  ['release id',d=>d.release_id='other'],['owner',d=>d.owner_task_id='other'],
  ['native source',d=>d.sources.native.sha=P.parent],['adapter',d=>d.executor.adapter='other'],
  ['fence',d=>d.predecessor.transaction.fence=41],['revision',d=>d.predecessor.transaction.revision=13],
  ['journal hash',d=>d.predecessor.transaction.receipt_sha256='0'.repeat(64)],
  ['extra mutation',d=>d.cutover.mutation_scope.push('WEB')],
])test('main tooling ref rejects changed HP60 '+name,()=>{
  const d=release();edit(d);assert.throws(()=>toolingRefForRelease(d),/KRM_HP60_SUCCESSOR_/);
});
test('HP60 contract rejects changed retained configuration or overlays',()=>{
  const c={tooling_ref:MAIN_TOOLING_REF,web:{accepted_source_sha:P.web,release_commit:P.web},rollover:{native_mode:'APPLY',config:{mode:'ADOPT'},evidence_closure:'CURRENT_BASELINE_V1',
    predecessor:{lease_id:P.lease,owner_task_id:P.owner,terminal:'APPLIED',transaction_id:P.predecessor,
      journal_revision:12,journal_sha256:P.journal,release:{native_sha:P.parent},web_overlays:[]}}};
  assert.doesNotThrow(()=>assertHp60Contract(release(),c));
  for(const edit of [c=>c.rollover.config.mode='APPLY',c=>c.rollover.predecessor.web_overlays.push({}),
    c=>c.rollover.predecessor.lease_id='other',c=>c.tooling_ref=LEGACY_TOOLING_REF,c=>delete c.web.release_commit,
    c=>c.web.release_commit=P.native]){
    const next=structuredClone(c);edit(next);assert.throws(()=>assertHp60Contract(release(),next),/KRM_HP60_SUCCESSOR_/);
  }
});
