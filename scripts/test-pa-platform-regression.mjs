// Fixed offline component invoked by G97 LEGACY. Hash the test as data:
// its quoted import examples are fixtures, not executable source dependencies.
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { sourceClosure } from './lib/unified-test/evidence.mjs';
import { hash } from './lib/unified-test/contracts.mjs';
const path='scripts/test-unified-test-platform.mjs';
const sources=async()=>({testSha256:hash(await readFile(path)),executor:await sourceClosure(process.cwd(),['scripts/unified-test-executor.mjs'])});
const before=await sources();
console.log(execFileSync(process.execPath,['--test',path],{encoding:'utf8',windowsHide:true,timeout:25000}));
const after=await sources();if(hash(before)!==hash(after))throw new Error('PLATFORM_SOURCE_CHANGED_DURING_TEST');
console.log(JSON.stringify({SOURCE:after,RUNTIME_STARTED:false}));
