import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { prepare } from './prepare-odin-predeploy-assets.mjs';
import { validateManifest, inspectAssets } from './materialize-web-runtime-assets.mjs';
const hash = b => crypto.createHash('sha256').update(b).digest('hex');
const root = fs.mkdtempSync(path.join(os.tmpdir(),'odin-assets-test-'));
const names = ['ops/ro-stack/dashboard/assets/odin-eye/c-closed.png','public/ro/client/monster-actions/poring.png','public/ro/client/rift-actions/manifest.json'];
const files = names.map(p=>({path:p,size:2,sha256:hash('{}'),source_kind:p.startsWith('public')?'AUTHORIZED_CLIENT_DERIVATIVE':'USER_PROVIDED_REFERENCE_DERIVATIVE'}));
const record = {record:'ODIN_EYE_RIFT_V1_PRIVATE_ASSETS',public_git_tracked:false,source_archive:{sha256:'a'.repeat(64)},file_count:3,total_bytes:6,
  asset_tree_sha256:hash(files.map(f=>`${f.path}\0${f.size}\0${f.sha256}\n`).join('')),files};
const base = {schema_version:1,assets:[],asset_count:0,package_required_asset_count:0,source_class_counts:{AUTHORIZED_CLIENT_SOURCE:0,PRIVATE_PACKAGE_REQUIRED:0},expected_package_tree_sha256:hash('')};
for(const f of files){fs.mkdirSync(path.dirname(path.join(root,f.path)),{recursive:true});fs.writeFileSync(path.join(root,f.path),'{}');}
const run = r => prepare({recordBytes:Buffer.from(JSON.stringify(r??record)),baseManifest:base,privateRoot:root,sourceSha:'1'.repeat(40)});
try {
  await test('three dynamic path groups validate and produce an additive full manifest',()=>{
    const r=run(); assert.equal(r.report.combined_asset_count,3);assert.equal(validateManifest(r.manifest),r.manifest.expected_package_tree_sha256);
    assert.equal(inspectAssets(root,r.manifest).ok,true);assert.equal(base.assets.length,0);
  });
  await test('missing/hash mismatch, extra files and path traversal fail closed',()=>{
    fs.writeFileSync(path.join(root,names[0]),'bad');assert.throws(()=>run(),/private_hash_mismatch/);fs.writeFileSync(path.join(root,names[0]),'{}');
    fs.writeFileSync(path.join(root,'extra'),'x');assert.throws(()=>run(),/unmanifested_private_file/);fs.unlinkSync(path.join(root,'extra'));
    const r=structuredClone(record);r.files[0].path='../../escape.png';assert.throws(()=>run(r),/invalid_record_file/);
    fs.renameSync(path.join(root,names[0]),path.join(root,'saved'));assert.throws(()=>run());fs.renameSync(path.join(root,'saved'),path.join(root,names[0]));
  });
  await test('new provenance kinds cannot admit arbitrary Dashboard files or unbound derivatives',()=>{
    const r=run().manifest;
    const changed=structuredClone(r);changed.assets[0].relative_path='ops/ro-stack/dashboard/assets/odin-eye/evil.js';assert.throws(()=>validateManifest(changed),/invalid_manifest_path/);
    delete r.assets[0].source_provenance.source_record_sha256;assert.throws(()=>validateManifest(r),/invalid_odin_provenance/);
  });
  await test('unlisted Odin files are detected by checkout inspection',()=>{
    const r=run();fs.writeFileSync(path.join(root,'ops/ro-stack/dashboard/assets/odin-eye/extra.png'),'{}');
    assert.equal(inspectAssets(root,r.manifest).unmanifested_required_asset_count,1);fs.unlinkSync(path.join(root,'ops/ro-stack/dashboard/assets/odin-eye/extra.png'));
  });
  await test('record count and source-kind mismatch cannot enter a proposal',()=>{
    assert.throws(()=>run({...record,file_count:4}),/record_totals_mismatch/);
    const r=structuredClone(record);r.files[0].source_kind='AUTHORIZED_CLIENT_DERIVATIVE';assert.throws(()=>run(r),/source_kind_mismatch/);
  });
} finally {
  const target=fs.realpathSync(root),temp=fs.realpathSync(os.tmpdir());
  if(!target.startsWith(temp+path.sep))throw Error('unsafe_cleanup');fs.rmSync(target,{recursive:true,force:true});
}
