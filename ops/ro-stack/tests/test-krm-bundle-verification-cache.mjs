import test from 'node:test';
import assert from 'node:assert/strict';
import {createBundleVerificationCache} from '../krm-bundle-verification-cache.mjs';
test('same hash and context executes the full verifier once',()=>{
 const cache=createBundleVerificationCache();let calls=0;const run=()=>({calls:++calls});
 assert.deepEqual(cache('AA','root',undefined,run),{calls:1});
 assert.deepEqual(cache('aa','root',undefined,run),{calls:1});assert.equal(calls,1);
});
test('context, binding inputs and hash changes require full validation',()=>{
 const cache=createBundleVerificationCache();let n=0;const fn=()=>++n,b={inputs:{value:1}};
 cache('aa','root',b,fn);cache('aa','other',b,fn);cache('bb','other',b,fn);
 b.inputs.value=2;cache('bb','other',b,fn);cache('bb','other',{inputs:{value:2}},fn);
 assert.equal(n,5);
});
test('failure is not cached and a fresh process-local cache validates again',()=>{
 const cache=createBundleVerificationCache();let n=0;
 const fail=()=>{n++;throw Error('invalid');};
 assert.throws(()=>cache('aa','r',undefined,fail),/invalid/);assert.throws(()=>cache('aa','r',undefined,fail),/invalid/);
 assert.equal(n,2);cache('aa','r',undefined,()=>++n);
 createBundleVerificationCache()('aa','r',undefined,()=>++n);assert.equal(n,4);
});


test('cached nested objects and arrays cannot be poisoned by a caller',()=>{
 const cache=createBundleVerificationCache();let n=0;
 const run=()=>{n++;return {bundle:{files:[{sha256:'original'}]}};};
 const first=cache('aa','r',undefined,run);
 assert.ok(Object.isFrozen(first));assert.ok(Object.isFrozen(first.bundle.files));
 assert.throws(()=>{first.bundle.files[0].sha256='tampered';},TypeError);
 assert.throws(()=>first.bundle.files.push({}),TypeError);
 const next=cache('aa','r',undefined,run);
 assert.equal(next.bundle.files[0].sha256,'original');assert.equal(n,1);
});
