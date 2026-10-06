import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fixture} from './krm-executor-fixture.mjs';
import {executeKrm,executorGate} from '../krm-release-executor.mjs';
import {at,read,hash} from '../krm-executor-contract.mjs';
import {KRM_LEASE} from '../krm-successor-contract.mjs';
import {dataHash} from '../krm-release-data.mjs';

// Isolated KRM fixture; the real readonly Native gate runs at the Native intent.
const timed=fn=>{const t=performance.now();const value=fn();return {value,ms:performance.now()-t};};
const receipts=ctx=>{const dir=at(ctx.txRoot,'bundle-verification');return fs.existsSync(dir)?fs.readdirSync(dir).map(n=>path.join(dir,n)):[];};
function rewrite(file,mutate,{redigest=true}={}){
  const {receipt_digest,...body}=read(file);mutate(body);
  fs.writeFileSync(file,JSON.stringify({...body,receipt_digest:redigest?dataHash(body):receipt_digest},null,2)+'\n');
}
test('Native gate reuses a matching same-lease verification receipt and falls back or rejects otherwise',async()=>{
  const f=fixture(),seen={};
  await executeKrm({...f.opts,action:'apply',afterDurable:async(point,ctx)=>{
    if(point!=='intent:native')return;
    const args={root:f.root,transactionId:f.opts.transactionId,owner:f.opts.owner,leaseId:ctx.lease.lease_id,nativeAction:'stop',testMode:true};
    const gate=()=>executorGate(args);
    assert.equal(receipts(ctx).length,0);
    const full=timed(gate);assert.equal(full.value.bundle_verification.mode,'FULL');
    ctx.recordBundleVerification();const [file]=receipts(ctx),original=fs.readFileSync(file);
    assert.equal(receipts(ctx).length,1);ctx.recordBundleVerification();assert.equal(receipts(ctx).length,1); // immutable, idempotent
    const reused=timed(gate);assert.equal(reused.value.bundle_verification.mode,'REUSED');
    seen.full_ms=full.ms;seen.reused_ms=reused.ms;seen.full_verify_ms=full.value.bundle_verification.ms;seen.reused_verify_ms=reused.value.bundle_verification.ms;
    const restore=()=>fs.writeFileSync(file,original);
    // Any binding mismatch keeps the complete verification.
    for(const [name,mutate] of [['bundle hash',b=>b.bundle_sha256='0'.repeat(64)],['bundle.json bytes',b=>b.bundle_json_sha256='0'.repeat(64)],
      ['lease',b=>b.lease_id='foreign'],['fence',b=>b.fencing_generation=(b.fencing_generation??0)+1],['journal',b=>b.journal_sha256='0'.repeat(64)],
      ['executor fingerprint',b=>b.executor_fingerprint='0'.repeat(64)],['executor sha',b=>b.executor_sha='f'.repeat(40)],['not reusable',b=>b.reusable=false],
      ['transaction',b=>b.transaction_id='foreign']]){
      rewrite(file,mutate);assert.equal(gate().bundle_verification.mode,'FULL',name);restore();
    }
    // A receipt edited without its digest is rejected.
    rewrite(file,b=>b.lease_id='foreign',{redigest:false});assert.throws(gate,/KRM_VERIFY_RECEIPT_TAMPERED/);restore();
    // A valid receipt never skips the staged Native payload bytes.
    const native=at(ctx.bundleRoot,ctx.bundle.native[0].source),bytes=fs.readFileSync(native);
    fs.appendFileSync(native,'x');assert.throws(gate,/KRM_STAGED_BYTES_CHANGED/);fs.writeFileSync(native,bytes);
    // Nor the live lease ownership check.
    const leaseFile=at(f.root,KRM_LEASE),lease=fs.readFileSync(leaseFile);
    fs.writeFileSync(leaseFile,JSON.stringify({...JSON.parse(lease),lease_id:'foreign'}));assert.throws(gate,/LEASE|OWNED/);fs.writeFileSync(leaseFile,lease);
    assert.equal(gate().bundle_verification.mode,'REUSED');
    seen.receipt=read(file);
  }});
  assert.ok(seen.receipt,'Native intent must be reached');
  assert.equal(seen.receipt.reusable,true);assert.equal(seen.receipt.journal_sha256.length,64);
  console.log('KRM_VERIFICATION_REUSE_TIMING '+JSON.stringify({gate_full_ms:+seen.full_ms.toFixed(3),gate_reused_ms:+seen.reused_ms.toFixed(3),
    bundle_verify_full_ms:seen.full_verify_ms,bundle_verify_reused_ms:seen.reused_verify_ms,scope:'ISOLATED_FIXTURE'}));
});
