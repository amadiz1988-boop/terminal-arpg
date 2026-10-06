import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import Module, {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {KRM} from '../krm-release-identity.mjs';
import {assertKrmRuntimeParserDependency,precheckKrmRelease,KRM_PRODUCTION} from '../krm-release-precheck.mjs';

const root=fileURLToPath(new URL('../../..',import.meta.url));
const helper=path.join(root,'ops/ro-stack/manifest-runtime-closure.mjs');
const missing=()=>Object.assign(Error('isolated missing parser'),{code:'MODULE_NOT_FOUND'});
function resolver(t,fn){
  const original=Module._resolveFilename;
  t.mock.method(Module,'_resolveFilename',function(request,parent,...rest){
    if(request==='acorn')return fn(parent);
    return original.call(this,request,parent,...rest);
  });
}

test('parser preflight resolves from the closure helper, not the caller cwd',t=>{
  const expected=path.join(root,'memory-only/acorn/dist/acorn.js');
  let calls=0;
  resolver(t,parent=>{calls++;assert.equal(parent.filename,helper);return expected;});
  assert.equal(assertKrmRuntimeParserDependency(root),expected);
  assert.equal(calls,1);
});

test('missing parser receives a dependency code and preserves its original cause',t=>{
  const original=missing();resolver(t,()=>{throw original;});
  assert.throws(()=>assertKrmRuntimeParserDependency(root),error=>{
    assert.equal(error.message,'KRM_TOOLING_DEPENDENCY_MISSING:acorn:MODULE_NOT_FOUND');
    assert.equal(error.cause,original);return true;
  });
});

test('non-resolution failures keep their original identity',t=>{
  const original=Object.assign(Error('isolated denied read'),{code:'EACCES'});
  resolver(t,()=>{throw original;});
  assert.throws(()=>assertKrmRuntimeParserDependency(root),error=>error===original);
});

test('actual source resolution agrees with the runtime helper without installing dependencies',()=>{
  let expected,error;
  try {expected=createRequire(helper).resolve('acorn');}catch(e){error=e;}
  if(!error)assert.equal(assertKrmRuntimeParserDependency(root),expected);
  else assert.throws(()=>assertKrmRuntimeParserDependency(root),e=>{
    assert.equal(error.code,'MODULE_NOT_FOUND');
    assert.equal(e.message,'KRM_TOOLING_DEPENDENCY_MISSING:acorn:MODULE_NOT_FOUND');
    assert.equal(e.cause.code,error.code);return true;
  });
});

test('missing parser fails before manifest reads, WEB, BASELINE and output creation',async t=>{
  resolver(t,parent=>{assert.equal(parent.filename,helper);throw missing();});
  const reads=[];
  const read=fs.readFileSync;
  t.mock.method(fs,'readFileSync',function(file,...args){reads.push(String(file));return read.call(this,file,...args);});
  for(const method of ['mkdirSync','writeFileSync'])t.mock.method(fs,method,()=>{assert.fail('precheck must not write');});
  const manifestPath=path.join(root,'not-created-runtime-dependency-manifest.json');
  await assert.rejects(precheckKrmRelease({manifestPath,productionRoot:KRM_PRODUCTION,owner:KRM.owner}),error=>{
    assert.equal(error.message,'KRM_TOOLING_DEPENDENCY_MISSING:acorn:MODULE_NOT_FOUND');
    assert.deepEqual(error.phase_timings.map(r=>[r.phase,r.status]),
      [['TOOLING_DEPENDENCIES','FAILED'],['PRECHECK_TOTAL','FAILED']]);
    for(const row of error.phase_timings)assert.ok(Number.isFinite(row.duration_ms)&&row.duration_ms>=0);
    return true;
  });
  assert.deepEqual(reads,[]);
});
