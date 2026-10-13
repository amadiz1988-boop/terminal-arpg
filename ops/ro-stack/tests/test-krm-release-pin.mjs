import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {verifyReleasePin} from '../krm-release-pin.mjs';
import {verifyKrmSource} from '../krm-successor-contract.mjs';

const git=(cwd,...a)=>execFileSync('git',a,{cwd,encoding:'utf8',windowsHide:true,
  env:{...process.env,GIT_AUTHOR_NAME:'t',GIT_AUTHOR_EMAIL:'t@t',GIT_COMMITTER_NAME:'t',GIT_COMMITTER_EMAIL:'t@t'}}).trim();
function fixture(t){
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'krm-release-pin-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const origin=path.join(root,'origin.git'),work=path.join(root,'work'),source=path.join(root,'source');
  git(root,'init','-q','--bare','-b','main',origin);git(root,'clone','-q',origin,work);
  const commit=(name,text)=>{fs.writeFileSync(path.join(work,name),text);git(work,'add',name);git(work,'commit','-q','-m',name);return git(work,'rev-parse','HEAD');};
  commit('base.txt','base');git(work,'push','-q','origin','HEAD:main');
  git(work,'checkout','-q','-b','fix/feature');const accepted=commit('feature.txt','feature');
  git(work,'push','-q','origin','fix/feature');
  git(work,'checkout','-q','main');git(work,'merge','-q','--no-ff','-m','merge','fix/feature');
  const merge=git(work,'rev-parse','HEAD');git(work,'push','-q','origin','main');
  git(work,'push','-q','origin','--delete','fix/feature');
  git(root,'clone','-q',origin,source);git(source,'checkout','-q','--detach',accepted);
  return {root,origin,work,source,accepted,merge,commit};
}
const authority=f=>({repository:f.origin,release_ref:'refs/heads/main',release_commit:f.merge,accepted_source_sha:f.accepted});

test('deleted build branch: exact tip rule still fails, immutable main merge pin passes',t=>{
  const f=fixture(t);
  assert.throws(()=>verifyKrmSource(f.source,{...authority(f),release_ref:'refs/heads/fix/feature',release_commit:undefined}),/GIT_FAILED|KRM_RELEASE_REF_CHANGED/);
  assert.equal(verifyKrmSource(f.source,authority(f)),true);
  assert.deepEqual(verifyReleasePin(f.source,authority(f)),{ref:'refs/heads/main',tip:f.merge,pin:f.merge,source_sha:f.accepted});
});

test('pin stays valid while main advances and fails closed once main no longer contains it',t=>{
  const f=fixture(t);
  f.commit('later.txt','later');git(f.work,'push','-q','origin','HEAD:main');
  assert.equal(verifyReleasePin(f.source,authority(f)).pin,f.merge);
  // HP60 Native: main moved past the pinned merge; the source gate accepts the ancestor pin.
  assert.equal(verifyKrmSource(f.source,authority(f)),true);
  git(f.work,'checkout','-q','--orphan','rewritten');f.commit('other.txt','other');
  git(f.work,'push','-q','--force','origin','HEAD:main');
  assert.throws(()=>verifyReleasePin(f.source,authority(f)),/KRM_RELEASE_PIN_NOT_REACHABLE/);
});

test('pin must carry the accepted tree, exact mode requires the accepted commit itself',t=>{
  const f=fixture(t);
  const changed=f.commit('extra.txt','extra');git(f.work,'push','-q','origin','HEAD:main');
  git(f.source,'fetch','-q','origin','main');
  assert.throws(()=>verifyReleasePin(f.source,{...authority(f),release_commit:changed}),/KRM_RELEASE_PIN_CONTENT_CHANGED/);
  assert.throws(()=>verifyReleasePin(f.source,{...authority(f),exact:true}),/KRM_RELEASE_PIN_INVALID/);
  git(f.work,'push','-q','origin',f.accepted+':refs/heads/release');
  assert.equal(verifyReleasePin(f.source,{...authority(f),release_ref:'refs/heads/release',release_commit:f.accepted,exact:true}).pin,f.accepted);
  assert.throws(()=>verifyReleasePin(f.source,{...authority(f),release_commit:'0'.repeat(40)}),/KRM_RELEASE_PIN_COMMIT_MISSING/);
  assert.throws(()=>verifyReleasePin(f.source,{...authority(f),release_ref:'main'}),/KRM_RELEASE_PIN_INVALID/);
});

test('dirty or moved source root is rejected before any pin is accepted',t=>{
  const f=fixture(t);
  fs.writeFileSync(path.join(f.source,'untracked.txt'),'x');
  assert.throws(()=>verifyKrmSource(f.source,authority(f)),/KRM_SOURCE_NOT_CLEAN_EXACT_SHA/);
});
