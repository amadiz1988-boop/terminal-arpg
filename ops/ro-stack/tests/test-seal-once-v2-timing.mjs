import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';

// Execute the actual wrapper source with isolated module dependencies.
// The seal stub never reads Production or writes a release.
for(const scenario of ['seal-error','error-record-error','success'])test(`seal-once-v2 timing: ${scenario}`,()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'krm-wrapper-timing-'));
 const wrapper=new URL('../deployment-wrappers/web742-skill516/seal-once-v2.mjs',import.meta.url).href;
 const timing=new URL('../krm-timing.mjs',import.meta.url).href;
 const code=`
 import vm from 'node:vm';
 import fs from 'node:fs';
 import * as paths from 'node:path';
 import * as urls from 'node:url';
 import * as timing from ${JSON.stringify(timing)};
 const scenario=${JSON.stringify(scenario)},url=${JSON.stringify(wrapper)};
 const context=vm.createContext({process,console});
 const synthetic=async value=>{const m=new vm.SyntheticModule(Object.keys(value),function(){for(const [k,v] of Object.entries(value))this.setExport(k,v);},{context});await m.link(()=>{});await m.evaluate();return m;};
 const fakeFs={readFileSync(p){
  if(p.endsWith('concentrated-package.json'))return JSON.stringify({environment:{}});
  if(p.endsWith('bound-inputs-capped-v2.json'))return JSON.stringify({inputs:{owner:'test',manifestPath:'test',buildReceipt:'test'}});
  throw Error('UNEXPECTED_READ:'+p);
 },writeFileSync(p){if(scenario==='error-record-error'&&p.endsWith('seal-error-v2.json'))throw Error('TEST_RECORD_FAILURE');}};
 const source=new vm.SourceTextModule(fs.readFileSync(new URL(url),'utf8'),{context,identifier:url,
 initializeImportMeta(meta){meta.url=url;},
 importModuleDynamically:async spec=>{
  if(spec.endsWith('/krm-release-identity.mjs'))return synthetic({loadKrmSealBinding:()=>({})});
  if(spec.endsWith('/krm-release-bundle.mjs'))return synthetic({sealKrmBundle:async()=>{if(scenario!=='success')throw Error('TEST_SEAL_FAILURE');return {test:true};}});
  throw Error('UNEXPECTED_DYNAMIC_IMPORT:'+spec);
 }});
 await source.link(async spec=>{
  if(spec==='node:fs')return synthetic({default:fakeFs});
  if(spec==='node:path')return synthetic({default:paths});
  if(spec==='node:url')return synthetic({fileURLToPath:urls.fileURLToPath});
  if(spec==='../../krm-timing.mjs')return synthetic(timing);
  throw Error('UNEXPECTED_IMPORT:'+spec);
 });
 await source.evaluate();
 `;
 const result=spawnSync(process.execPath,['--experimental-vm-modules','--input-type=module','-e',code],{
  encoding:'utf8',windowsHide:true,env:{...process.env,KRM_TIMING_DIR:dir,KRM_VERBOSE:'1'}});
 assert.equal(result.status,scenario==='success'?0:1,result.stderr);
 const line=result.stderr.split(/\r?\n/).find(s=>s.startsWith('KRM_TIMING_SUMMARY '));
 assert.ok(line,result.stderr);
 const report=JSON.parse(line.slice('KRM_TIMING_SUMMARY '.length));
 assert.equal(report.steps.find(s=>s.phase==='wrapper.seal-once-v2').status,scenario==='success'?'COMPLETED':'FAILED');
 assert.equal(fs.readdirSync(dir).filter(f=>f.endsWith('.json')).length,1);
});
