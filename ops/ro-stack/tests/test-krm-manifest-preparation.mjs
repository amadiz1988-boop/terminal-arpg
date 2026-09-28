import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {withNativeCommit} from '../../../scripts/prepare-krm-candidate-manifest.mjs';
import {manifestDigest,validateHeader,validateFiles} from '../web-complete-manifest.mjs';
import {KRM} from '../krm-release-identity.mjs';
import {fixture} from './krm-executor-fixture.mjs';
import {assertFiles,at,hash} from '../krm-executor-contract.mjs';

function setup(t) {
  const f=fixture();t.after(()=>fs.rmSync(f.base,{recursive:true,force:true}));
  const m=JSON.parse(fs.readFileSync(at(f.bundleRoot,'manifest.json')));
  return {f,m};
}
test('Native SHA change with stale digest is rejected by canonical header',t=>{
  const {m}=setup(t);m.candidate_native_commit='1'.repeat(40);m.manifest_digest=manifestDigest(m);
  m.candidate_native_commit=KRM.native.accepted_source_sha;
  assert.throws(()=>validateHeader(m),/MANIFEST_DIGEST_MISMATCH/);
});
test('Native SHA change recomputes canonical digest and preserves every other field',t=>{
  const {m}=setup(t);m.candidate_native_commit='1'.repeat(40);m.manifest_digest=manifestDigest(m);
  const original=structuredClone(m),next=withNativeCommit(m,KRM.native.accepted_source_sha);
  assert.notEqual(next.manifest_digest,m.manifest_digest);assert.doesNotThrow(()=>validateHeader(next));
  assert.deepEqual(m,original);
  assert.deepEqual(Object.keys(next).filter(k=>JSON.stringify(next[k])!==JSON.stringify(m[k])).sort(),
    ['candidate_native_commit','manifest_digest']);
});
test('modified payload rows with stale digest cannot masquerade as the same manifest',t=>{
  const {m}=setup(t);m.files[0].sha256=m.files[0].candidate_sha256='F'.repeat(64);
  assert.throws(()=>validateHeader(m),/MANIFEST_DIGEST_MISMATCH/);
  assert.throws(()=>withNativeCommit(m,KRM.native.accepted_source_sha),/INPUT_MANIFEST_DIGEST_MISMATCH/);
});
test('recomputed header cannot hide payload byte drift',t=>{
  const {f,m}=setup(t);const file=m.files[0];
  fs.appendFileSync(at(f.bundleRoot,'payload/'+file.path),'drift');
  m.manifest_digest=manifestDigest(m);
  const expected={paths:m.files.map(r=>r.path),tracked:new Set([file.path]),assets:new Map(m.files.slice(1).map(r=>[r.path,r]))};
  assert.throws(()=>validateFiles(m,{candidateRoot:at(f.bundleRoot,'payload'),productionRoot:f.root,expected}),/PRESTAGE_HASH_MISMATCH/);
});
for(const name of ['config','sql','payload'])test(`${name} exact-byte drift remains rejected`,t=>{
  const {f}=setup(t),relative={config:'native/conf/persistent_agent_commands.json',sql:'sql/0.sql',payload:'payload/ops/ro-stack/dashboard/app.js'}[name];
  const row={path:relative,sha256:hash(at(f.bundleRoot,relative))};
  fs.appendFileSync(at(f.bundleRoot,relative),'\r\n');
  assert.throws(()=>assertFiles(f.bundleRoot,[row]),/KRM_FILE_STATE_CHANGED/);
});
