// Bounded component harness invoked by the G8L97 LEGACY adapter, not a runner.
import { execFileSync } from 'node:child_process';
import { mkdir,readFile,writeFile } from 'node:fs/promises';
import { resolve,join } from 'node:path';
import { createHash } from 'node:crypto';
const root='C:/Users/Administrator/source/ghost-island-rathena';
const out=resolve('.local/g8l93-native-source-tests/'+Date.now());await mkdir(out,{recursive:true});
const files=['src/map/persistent_agent.cpp','src/map/m1_acceptance_fixture.hpp','src/map/pa_autofarm_journal.hpp','tools/pa-command-contract/test-pa-durable-fixture.cpp','tools/pa-command-contract/test-pa-autofarm-fixture.py','tools/pa-command-contract/test-pa-autofarm-fixture.cpp'];
const hashes=async()=>Object.fromEntries(await Promise.all(files.map(async p=>[p,createHash('sha256').update(await readFile(join(root,p))).digest('hex')])));
const before=await hashes();
const contractOutput=execFileSync('powershell',['-NoProfile','-File',join(root,'tools/pa-command-contract/build-and-test-pa-contract.ps1')],{cwd:root,windowsHide:true,encoding:'utf8',timeout:25000,maxBuffer:1024*1024});
await writeFile(join(out,'command-contract.stdout.txt'),contractOutput);
console.log(contractOutput.trim().split(/\r?\n/).slice(-1).join('\n'));
for(const [name,script] of [['autofarm','test-pa-autofarm-fixture.py'],['refine','test-refine-fixture.py']]) {
  const stdout=execFileSync('python',[join(root,'tools/pa-command-contract',script),'--output',join(out,name)],{cwd:root,windowsHide:true,encoding:'utf8',timeout:25000,maxBuffer:1024*1024});
  console.log(stdout);
  if(name==='autofarm') {
    const trace=JSON.parse(stdout).stdout.split(/\r?\n/).find(line=>line.startsWith('PA_DECISION_TRACE '));
    if(!trace)throw new Error('COMPILED_NATIVE_TRACE_MISSING');
    const path=join(out,'compiled-native-synthetic.ndjson');await writeFile(path,trace+'\n');
    console.log(execFileSync(process.execPath,['--test','scripts/test-pa-native-decision.mjs'],{cwd:process.cwd(),
      env:{...process.env,PA_NATIVE_CAPTURE_PATH:path},windowsHide:true,encoding:'utf8',timeout:10000}));
  }
}
const after=await hashes();if(JSON.stringify(before)!==JSON.stringify(after))throw new Error('NATIVE_SOURCE_CHANGED_DURING_TEST');
console.log(JSON.stringify({NATIVE_SOURCE_HASHES:after,PRODUCTION_CANDIDATE:false,RUNTIME_STARTED:false,ARTIFACT_ROOT:out}));
