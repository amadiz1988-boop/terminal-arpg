import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const hook=new URL('./fixtures/odin-a0-mutation-hook.mjs',import.meta.url).href;
const combat='./test-odin-a0-combat.mjs',asynchronous='./test-odin-a0-async.mjs';
// Each mutant runs only the public tests that own its behaviour, so a kill names the guarding test.
const groups=[
  [combat,'actual app|public composition',['cue','fallback']],
  [combat,'^F17',['weapon']],
  [combat,'^F18',['speed']],
  [combat,'^F19',['ready','ready-repeat']],
  [combat,'^F20',['left','left-kagerou','H4']],
  [combat,'^F15',['hurt','H5','hurt-relative']],
  [combat,'^F26',['skill','skill-next','skill-hold','skill-floor','skill-monk','skill-doram']],
  [combat,'^F40',['direction','look-lag','look-complete','look-state','idle-head']],
  [combat,'^F40 self-target',['self-skill-guard','self-skill-guard-all']],
  [combat,'getAttackSlice',['slice']],
  [combat,'minimapLive',['A1','A2']],
  [combat,'state push prepares',['A4','A5']],
  [combat,'closed eye',['L3']],
  [combat,'reopening the eye',['L4']],
  [combat,'identity change',['L5']],
  [asynchronous,'M58 (look|close|identity|destroy) ',['late-look','generation']],
  [asynchronous,'M58 resolver',['resolver-wait','retry-cached','retry-storm']],
  [asynchronous,'module graph',['static-import']],
  [asynchronous,'finishing after close',['close-import']],
  [asynchronous,'starting after open',['lost-cue']],
  [asynchronous,'M58 A0 store',['P2','P4','P6']],
  // G8L-211: survivors of #583 (REVIEW.md:94-100, :375-383). Equivalent, not tested: N1 (refreshHero already maps a
  // rejected heroTask to false), N5 (close bumps heroOpen and reset empties the buffer), N6 (the import runs once per open
  // and reset keeps the hero), N9 (a stale buffer is replaced at the next open). H14/H15 belong to S11-B.
  [asynchronous,'G8L-211 (H9|P3)',['H9','P3']],
  [combat,'G8L-211 H9',['H9']],
  [asynchronous,'G8L-211 P5',['P5']],
  [asynchronous,'G8L-211 P1',['P1']],
  [asynchronous,'G8L-211 H13',['H13']],
  [asynchronous,'G8L-211 L2',['L2']],
  [asynchronous,'G8L-211 N3',['N3']],
  [asynchronous,'G8L-211 N4',['N4']],
  [combat,'G8L-211 N10',['N10','N11']],
  [combat,'G8L-211 N12',['N12']],
  [combat,'G8L-211 N13',['N13']],
  [combat,'G8L-211 N15',['N15']],
];
for(const [file,pattern,modes] of groups)for(const mode of modes)test(`A0 registerHooks ${mode} dies by public assertion`,{timeout:120000},() => {
  const env={...process.env,ODIN_A0_MUTATION:mode};delete env.NODE_TEST_CONTEXT;
  const result=spawnSync(process.execPath,['--max-old-space-size=1024','--import',hook,'--test','--test-timeout=60000',`--test-name-pattern=${pattern}`,fileURLToPath(new URL(file,import.meta.url))],{env,encoding:'utf8',timeout:110000,windowsHide:true});
  const output=result.stdout+result.stderr;
  assert.equal(result.error,undefined,output);assert.equal(result.signal,null,output);
  assert.equal(result.status,1,output);assert.match(output,/AssertionError|ERR_ASSERTION/,output);
  assert.doesNotMatch(output,/MUTATION_TOOL_ERROR|SyntaxError|ReferenceError|TypeError|timed out|testTimeoutFailure/,output);
  console.log(`KILLED ${mode}: AssertionError`);
});
