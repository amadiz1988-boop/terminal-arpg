import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const hook=new URL('./fixtures/odin-a0-mutation-hook.mjs',import.meta.url).href;
for(const mode of ['cue','fallback','weapon','speed','ready','ready-repeat','left','hurt','skill','direction','slice','generation','late-look'])test(`A0 registerHooks ${mode} dies by public assertion`,{timeout:25000},() => {
  const target=fileURLToPath(new URL(['late-look','generation'].includes(mode)?'./test-odin-a0-async.mjs':'./test-odin-a0-combat.mjs',import.meta.url));
  const env={...process.env,ODIN_A0_MUTATION:mode};delete env.NODE_TEST_CONTEXT;
  const result=spawnSync(process.execPath,['--max-old-space-size=1024','--import',hook,'--test','--test-timeout=15000',target],{env,encoding:'utf8',timeout:20000,windowsHide:true});
  const output=result.stdout+result.stderr;
  assert.equal(result.error,undefined,output);assert.equal(result.signal,null,output);
  assert.equal(result.status,1,output);assert.match(output,/AssertionError|ERR_ASSERTION/,output);
  assert.doesNotMatch(output,/MUTATION_TOOL_ERROR|SyntaxError|ReferenceError|TypeError|timed out|testTimeoutFailure/,output);
  console.log(`KILLED ${mode}: AssertionError`);
});
