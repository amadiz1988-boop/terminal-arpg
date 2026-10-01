import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve,relative,isAbsolute} from 'node:path';

export const G97_SHA = '07e17a17653b69e482c6801679441b05fcec9515';
export const G97_EXECUTOR_DIGEST = 'ed5035778659b45a3b97ba3b3035655a6a51c4833fe4a6b47ed13b88e326bcd4';
const hash=b=>createHash('sha256').update(b).digest('hex');

// Lossless inspection of an ALREADY CAPTURED projection, never a live baseline.
// Existing parseLiveInventoryRows omits several required fields. Do not synthesize them.
export function inspectProjection(raw, identity) {
  const gaps=[];
  if(raw?.character?.charId!==identity.charId)gaps.push('WRONG_OR_MISSING_CHAR');
  if(raw?.account?.accountId!==identity.accountId)gaps.push('WRONG_OR_MISSING_ACCOUNT');
  const items=raw?.inventory;
  if(!Array.isArray(items))gaps.push('INVENTORY_MISSING');
  for(const [i,item]of(Array.isArray(items)?items:[]).entries()){
    if(!item||typeof item!=='object'){gaps.push('INVALID_INVENTORY_ROW');continue;}
    for(const k of ['instanceId','uniqueId','itemId','amount','inventoryIndex','inventoryGeneration','equipMask','refine','cardIds','bound','expiry','options','grade','equipSwitch']){
      if(!Object.hasOwn(item,k))gaps.push(`inventory[${i}].${k}:MISSING`);
    }
    for(const k of ['instanceId','uniqueId'])if(Object.hasOwn(item,k)&&typeof item[k]!=='string')gaps.push(`inventory[${i}].${k}:LOSSLESS_STRING_REQUIRED`);
  }
  // No current producer contract binds character/inventory/storage/config/HP/SP
  // into one observation/sequence/epoch. A matching revision alone is insufficient.
  gaps.push('COHERENT_FULL_NATIVE_PRODUCER_NOT_AVAILABLE');
  return {status:'BLOCKED',baseline:null,gaps,raw:structuredClone(raw),live:false};
}

async function referencedBytes(ref, root, Blocked) {
  if(!ref||typeof ref.path!=='string'||!/^[0-9a-f]{64}$/i.test(ref.sha256??''))throw new Blocked('REFERENCE_HASH_REQUIRED');
  const path=resolve(root,ref.path),rel=relative(resolve(root),path);
  if(!rel||isAbsolute(rel)||rel.startsWith('..'))throw new Blocked('REFERENCE_OUTSIDE_EVIDENCE_ROOT');
  let bytes;try{bytes=await readFile(path)}catch{throw new Blocked('REFERENCED_EVIDENCE_MISSING')}
  if(hash(bytes).toLowerCase()!==ref.sha256.toLowerCase())throw new Blocked('REFERENCED_EVIDENCE_HASH_MISMATCH');
  return {path,bytes};
}

// G97 adapter seam. The supplied g97 object is loaded from the pinned closure by
// the source test. This module contains no fetch, SQL, credentials or dispatch.
export function createG95ReadbackAdapter({g97,evidenceRoot,identity}) {
  const {Blocked}=g97;
  return {layers:['L2'],operations:['inspect','read'],mutates:()=>false,
    async run(op,input,ctx){
      if(ctx.identity.accountId!==identity.accountId||ctx.identity.charId!==identity.charId)throw new Blocked('IDENTITY_BINDING_MISMATCH');
      if(op==='inspect')return {value:inspectProjection(input.projection,identity),evidence:{G95_PROJECTION_AUDIT:{live:false,complete:false}},result:'BLOCKED',reason:'COHERENT_FULL_NATIVE_PRODUCER_NOT_AVAILABLE'};
      if(op!=='read')throw new Blocked('READ_ONLY_OPERATION_REQUIRED');
      for(const k of ['owner','auth','graduation','restore'])if(!input.references?.[k])throw new Blocked('MISSING_'+k.toUpperCase()+'_AUTHORITY');
      for(const k of ['owner','auth','graduation','restore']){
        const ref=input.references[k];
        if(ref.accountId!==identity.accountId||ref.charId!==identity.charId||ref.owner!=='G8L-95')throw new Blocked('REFERENCE_IDENTITY_OWNER_MISMATCH');
        const bound=await referencedBytes(ref,evidenceRoot,Blocked);
        let document;try{document=JSON.parse(bound.bytes)}catch{throw new Blocked('CANONICAL_REFERENCE_READER_UNAVAILABLE')}
        if(document.RECEIPT_SCHEMA==='ghost-island.test-receipt.v1'){
          // Reuse the actual G97 reader, then refuse to elevate TEST_EVIDENCE_ONLY.
          await g97.verifyTestReceipt(bound.path,{root:g97.root});
          throw new Blocked('G97_TEST_RECEIPT_IS_NOT_IDENTITY_AUTHORITY');
        }
        // No accepted canonical owner/session/restoration reader covers G95 yet.
        // Nonempty pcAck strings, valid hashes and caller flags never grant access.
        throw new Blocked('CANONICAL_G95_AUTHORITY_READER_UNAVAILABLE');
      }
      throw new Blocked('CANONICAL_G95_AUTHORITY_READER_UNAVAILABLE');
    }};
}
