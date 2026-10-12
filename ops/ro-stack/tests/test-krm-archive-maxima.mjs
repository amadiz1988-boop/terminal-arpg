import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {FiniteArchiveSeal,verifyFiniteArchive} from '../krm-finite-archive.mjs';
const encode=v=>JSON.stringify(v,null,2)+'\n';
const make=()=>{
 const seal=new FiniteArchiveSeal();
 const preflight=seal.value('preflight.json',{});
 const base='.local/ro-stack/krm-transactions/prior/';
 const proof=(name,value,original)=>({...seal.value('proof/'+name+'.json',value),original_path:base+original});
 const old=proof('bundle',{},'bundle/bundle.json'),rollback=proof('rollback',{},'rollback.json');
 const journal=proof('journal',{rollback:{path:rollback.original_path,sha256:rollback.sha256}},'journal.json');
 const lease=proof('lease',{},'lease.json'),pending=proof('pending',{},'pending.json'),state=proof('state',{},'state.json');
 const refs=[old,rollback,journal,lease,pending,state];
 const predecessor={transaction_id:'prior',bundle_sha256:old.sha256,history:[old,rollback],journal,lease,pending,state};
 const bundle={preflight,predecessor,predecessor_evidence:{objects:refs},native:[],sql:[],files:[],config:[]};
 const closure=refs.map(r=>({path:r.original_path,sha256:r.sha256})).sort((a,b)=>a.path.localeCompare(b.path,'en'));
 return {seal,bundle,closure};
};
const planned=()=>{const f=make();return {...f,...f.seal.finish(f.bundle,f.closure,undefined,{planOnly:true})};};
const limits=p=>Object.fromEntries(['objects','references','physical_bytes'].map(k=>[k,p[k]]));
const write=f=>{
 const parent=fs.mkdtempSync(path.join(os.tmpdir(),'krm-maxima-')),root=path.join(parent,'seal');
 f.seal.write(root,(s,t)=>fs.copyFileSync(s,t),(p,v)=>fs.writeFileSync(p,encode(v)));
 return root;
};
const verify=(f,root,cap)=>verifyFiniteArchive(f.bundle,root,{rollover:{archive_limits:cap}},ref=>JSON.parse(fs.readFileSync(path.join(root,ref.path),'utf8')));

test('approved defaults are exactly last actual usage plus twenty percent rounded up',()=>{
 const dir=new URL('../deployment-wrappers/web742-skill516/',import.meta.url);
 const cap=JSON.parse(fs.readFileSync(new URL('archive-limits.json',dir)));
 const source=JSON.parse(fs.readFileSync(new URL('archive-limits-source.json',dir)));
 assert.deepEqual(cap,source.limits);
 for(const k of ['objects','references','physical_bytes'])assert.equal(BigInt(cap[k]),(BigInt(source.actual[k])*6n+4n)/5n);
 assert.match(source.source.sha256,/^[a-f0-9]{64}$/);assert.equal(source.source.status,'APPLIED');
});

test('exact limits and twenty percent headroom pass both seal and readback',()=>{
 for(const margin of [0,0.2]){
  const first=planned(),cap=Object.fromEntries(Object.entries(limits(first.plan)).map(([k,v])=>[k,Math.ceil(v*(1+margin))]));
  const f=make();Object.assign(f,f.seal.finish(f.bundle,f.closure,cap));
  assert.deepEqual(verify(f,write(f),cap),limits(f.plan));
 }
});

for(const key of ['objects','references','physical_bytes'])test(`one over ${key} rejects seal and readback`,()=>{
 const f=planned(),cap={...limits(f.plan),[key]:f.plan[key]-1};
 const fresh=make();assert.throws(()=>fresh.seal.finish(fresh.bundle,fresh.closure,cap),new RegExp('CAP:'+key));
 assert.throws(()=>verify(f,write(f),cap),new RegExp('CAP:'+key));
});

test('large approved maxima do not bypass source hashes',()=>{
 const f=planned(),root=write(f),cap={objects:999,references:999,physical_bytes:9999999};
 fs.writeFileSync(path.join(root,'proof/rollback.json'),'[]\n');
 assert.throws(()=>verify(f,root,cap),/FILE_CHANGED/);
});

test('large approved maxima do not bypass actual totals',()=>{
 const f=planned(),root=write(f);f.bundle.archive_plan.physical_bytes++;
 assert.throws(()=>verify(f,root,{objects:999,references:999,physical_bytes:9999999}),/TOTALS/);
});

test('large approved maxima do not permit unrelated predecessor references',()=>{
 const f=planned(),root=write(f);
 f.bundle.predecessor.history.push({path:'extra.json',sha256:'A'.repeat(64)});
 assert.throws(()=>verify(f,root,{objects:999,references:999,physical_bytes:9999999}),/UNRELATED_HISTORY/);
});

test('large approved maxima do not permit extra physical files',()=>{
 const f=planned(),root=write(f);fs.writeFileSync(path.join(root,'extra.json'),'{}');
 assert.throws(()=>verify(f,root,{objects:999,references:999,physical_bytes:9999999}),/EXTRA_PHYSICAL_FILE/);
});
