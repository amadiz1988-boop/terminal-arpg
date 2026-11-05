import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const hook=new URL('./fixtures/odin-combat-mutation-hook.mjs',import.meta.url).href;
const target=fileURLToPath(new URL('./test-odin-combat-scene.mjs',import.meta.url));
for(const [mode,pattern] of [
  ['timeline-null','timeline admission'],
  ['entity-filter','unrelated monster tails'],
  ['scene-completion-reset','never-opened LOG'],
  ['scene-admission','optional scene failed: open'],
  ['scene-dispose','scene disposal exactly once: resolved before'],
  ['scene-dispose-late','scene disposal exactly once: resolves after'],
  ['scene-dispose-repeat','scene disposal exactly once: resolved before'],
  ['reverse-open','reversing a closing eye'],['double-number','Q2 open eye'],['damage-window','hidden/zero-sized'],['damage-reset','character/session'],
  ['skill','monster skill'],['own-hit','switching monster'],['own-hurt','switching monster'],
  ['speed','Native speed'],['speed-view','Native speed'],['speed-shell','Native speed'],
  ['subscription','actual app public'],['occurrence','occurrence spacing'],['age','occurrence spacing'],
  ['app','actual app public'],['mount','actual app public'],['hero','actual app public'],['bridge','actual app public'],
  ['attack','actual app public'],['frame','actual app public'],['anchor','actual app public'],['prepare','actual app public'],
  ['closing','actual app public'],['metadata','actual app public'],['body','showcase body guard'],['hair','showcase hair guard'],
])test(`registerHooks kills ${mode} by public assertion`,{timeout:30000},() => {
  const env={...process.env,ODIN_SCENE_MUTATION:mode};delete env.NODE_TEST_CONTEXT;
  const result=spawnSync(process.execPath,['--max-old-space-size=1024','--import',hook,'--test','--test-name-pattern',pattern,target],{
    encoding:'utf8',timeout:20000,windowsHide:true,env});
  const output=result.stdout+result.stderr;
  assert.equal(result.error,undefined,output);assert.equal(result.signal,null,output);
  assert.equal(result.status,1,output);
  assert.match(output,/AssertionError|ERR_ASSERTION/,output);
  assert.doesNotMatch(output,/MUTATION_TOOL_ERROR|SyntaxError|ReferenceError|TypeError|timed out|testTimeoutFailure/,output);
  console.log(`KILLED ${mode}: assertion failure, rc=${result.status}`);
});
