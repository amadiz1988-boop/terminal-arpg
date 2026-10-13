// Exercise the actual prepare branch with isolated I/O at its source boundary.
// Admission/baseline stand-ins do not constitute a Production acceptance proof.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {createHash} from 'node:crypto';

const source=fs.readFileSync(new URL('../krm-web-only-executor.mjs',import.meta.url),'utf8');
const start=source.indexOf("if(c.action==='prepare'){");
const end=source.indexOf("if(['precheck','admit'].includes(c.action))",start);
assert.ok(start>=0&&end>start,'prepare branch must be found');
const digest=b=>createHash('sha256').update(b).digest('hex').toUpperCase();

function prepare({rows,paths=[],privatePayload=new Map(),gitPayload=new Map()}){
  const root=path.resolve('isolated-production'),stage=path.resolve('isolated-candidate');
  const productionReads=[],writes=new Map(),gitReads=[];
  const c={action:'prepare',root,candidateRoot:stage,output:path.resolve('isolated-manifest.json'),
    sourceRoot:path.resolve('isolated-source'),privateRoot:path.resolve('isolated-private'),profile:{paths,added:[],deleted:[],sha:'a'.repeat(40),
      ref:'refs/heads/main',mode:'fixture',schema:'fixture'},transactionId:'SOURCE_TEST',owner:'SOURCE_TEST',
    releaseData:{private_assets:{manifest_sha256:'fixture',package_sha256:'fixture'},changes:[]}};
  const check=(ok,code)=>{if(!ok)throw Error(code);};
  const b={baseline:rows,release:{web_sha:'d'.repeat(40),native_sha:'b'.repeat(40),asset_sha:'c'.repeat(40)},
    product:{transaction_id:'PREDECESSOR',fence:1},current_fence:1,state_sha256:'state'};
  const run=vm.runInNewContext('async c=>{'+source.slice(start,end)+'}',{
    Buffer,path,check,digest,STATE:'state.json',at:path.join,exists:()=>false,outside:(_,p)=>p,
    phase:(_,__,f)=>f(),phaseSync:(_,__,f)=>f(),baseline:async()=>b,published:()=>{},historical:()=>{},
    isPrivateAddition:()=>false,readWebPrivateAddition:()=>privatePayload.size?{payload:privatePayload,proof:{read_contract:{}}}:null,
    privateAdditionProfile:()=>({tag:'fixture'}),privateAdditionRow:()=>null,now:()=> 'fixture',manifestDigest:()=> 'fixture',
    validateHeader:()=>{},admitScope:()=>{},hash:()=> 'state',sameHash:(a,b)=>a===b,
    refAbs:p=>({path:p}),writeNew:(p,m)=>writes.set(p,m),
    spawnSync:(_,args)=>{const name=args[2].slice(c.profile.sha.length+1);gitReads.push(name);
      return gitPayload.has(name)?{status:0,stdout:gitPayload.get(name)}:{status:1};},
    fs:{readFileSync:p=>{productionReads.push(p);return Buffer.from('production bytes');},
      mkdirSync:()=>{},writeFileSync:(p,bytes)=>writes.set(p,bytes)},
  });
  return {run:()=>run(c),root,stage,productionReads,writes,gitReads};
}
const row=(p,source_class='GIT_SOURCE')=>({path:p,source_class,sha256:digest(Buffer.from('production bytes'))});

test('normal complete prepare includes unchanged predecessor files alongside changed files',async()=>{
  const inherited=Buffer.from('production bytes'),changed=Buffer.from('changed Git bytes');
  const f=prepare({rows:[row('unchanged.js'),row('app.js')],paths:['app.js'],
    gitPayload:new Map([['unchanged.js',inherited],['app.js',changed]])});
  assert.equal((await f.run()).result,'PREPARED_NOT_ADMITTED');
  assert.deepEqual(f.productionReads,[]);
  assert.deepEqual(f.writes.get(path.join(f.stage,'unchanged.js')),inherited);
});

for(const sourceClass of ['GIT_SOURCE','PRIVATE_ASSET_RELEASE']){
  test('prepare rejects inherited '+sourceClass+' without reading matching Production bytes',async()=>{
    const r=row('missing.txt',sourceClass),f=prepare({rows:[r]});
    await assert.rejects(f.run(),{message:'G95_CANDIDATE_SOURCE_REQUIRED:'+r.path});
    assert.deepEqual(f.productionReads,[]);
    assert.equal(f.writes.size,0);
    assert.deepEqual(f.gitReads,[]);
  });
}

test('prepare uses exact Git materialization and private payload as candidate sources',async()=>{
  const gitBytes=Buffer.from('git bytes'),privateBytes=Buffer.from('private bytes');
  const f=prepare({rows:[row('app.js'),row('asset.png','PRIVATE_ASSET_RELEASE')],paths:['app.js'],
    gitPayload:new Map([['app.js',gitBytes]]),privatePayload:new Map([['asset.png',privateBytes]])});
  assert.equal((await f.run()).result,'PREPARED_NOT_ADMITTED');
  assert.deepEqual(f.productionReads,[]);
  assert.deepEqual(f.gitReads,['app.js']);
  assert.deepEqual(f.writes.get(path.join(f.stage,'app.js')),gitBytes);
  assert.deepEqual(f.writes.get(path.join(f.stage,'asset.png')),privateBytes);
});

test('prepare rejects unavailable Git bytes without a Production fallback',async()=>{
  const f=prepare({rows:[row('app.js')],paths:['app.js']});
  await assert.rejects(f.run(),{message:'G95_SOURCE_MATERIALIZATION_FAILED'});
  assert.deepEqual(f.productionReads,[]);
  assert.equal(f.writes.size,0);
});
