import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {parse} from 'acorn';
import {fixedExecutorIdentity,bytesHash} from '../krm-release-data.mjs';
import {classifyToolingDiff} from '../krm-tooling-continuation.mjs';

const root=fileURLToPath(new URL('../../../',import.meta.url));
const helpers=['runtime-guard.lib.ps1','runtime-identity.cs'].map(p=>'ops/ro-stack/'+p);
test('runtime identity dependencies are hashed by the real executor identity',()=>{
  const identity=fixedExecutorIdentity(root);
  for(const p of helpers){
    const row=identity.files.find(r=>r.path===p);
    assert.ok(row,`UNPINNED_RUNTIME_IDENTITY:${p}`);
    assert.equal(row.sha256,bytesHash(fs.readFileSync(new URL('../../../'+p,import.meta.url))));
  }
});
test('runtime identity dependencies are mandatory executor bundle rows',()=>{
  const source=fs.readFileSync(new URL('../krm-release-bundle.mjs',import.meta.url),'utf8');
  const ast=parse(source,{ecmaVersion:'latest',sourceType:'module'});
  const declaration=ast.body.flatMap(n=>n.declarations??[]).find(n=>n.id.name==='executorFiles');
  const files=declaration.init.callee.object.elements.map(n=>'ops/ro-stack/'+n.value);
  for(const p of helpers)assert.ok(files.includes(p),`UNBUNDLED_RUNTIME_IDENTITY:${p}`);
});
test('runtime identity changes cannot use a tooling-only continuation',()=>{
  for(const p of helpers)assert.equal(classifyToolingDiff([p],{changes:[]}).tooling_only,false,p);
});
