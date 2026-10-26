import {expect, test} from 'vitest';
import {progressChild} from '../../scripts/lib/progress-child.mjs';

const run = (source: string, options = {}) => progressChild(process.execPath, ['--max-old-space-size=128', '-e', source], options);

test('process completion preserves exit status and both output channels', async () => {
  const result = await run('process.stdout.write("完成");process.stderr.write("error detail");process.exitCode=7');
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(7);
  expect(result.signal).toBeNull();
  expect(result.stdout).toBe('完成');
  expect(result.stderr).toBe('error detail');
}, 0);

test('output progress keeps an owned process alive past the idle window', async () => {
  const result = await run('let n=0;const t=setInterval(()=>{console.log(++n);if(n===10)clearInterval(t)},100)', {idleMs: 300, safetyMs: 60_000});
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(0);
  expect(result.stdout.trim().split('\n')).toHaveLength(10);
}, 0);

test('silent process-tree CPU work is not killed as a no-output stall', async () => {
  // The parent waits silently while its child, not the parent, consumes CPU.
  const source = `const {spawn}=require('node:child_process');spawn(process.execPath,['--max-old-space-size=128','-e','require("node:crypto").pbkdf2Sync("input","salt",8000000,64,"sha512")'],{stdio:'ignore'}).on('exit',c=>process.exitCode=c)`;
  const result = await run(source, {idleMs: 300, safetyMs: 60_000});
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(0);
}, 0);

test('a missing completion event fails closed instead of succeeding after a delay', async () => {
  const result = await run('setInterval(()=>{},1000)', {idleMs: 300, safetyMs: 60_000});
  expect(result.error?.code).toBe('CHILD_STALLED');
  expect(result.status).not.toBe(0);
}, 0);

test('an exited parent cannot leave an owned descendant holding the pipes forever', async () => {
  const source = `const {spawn}=require('node:child_process');const c=spawn(process.execPath,['--max-old-space-size=128','-e','setInterval(()=>{},1000)'],{detached:process.platform==='win32',windowsHide:true,stdio:['ignore',1,2]});console.log(c.pid);c.unref()`;
  const result = await run(source, {idleMs: 300, safetyMs: 60_000});
  expect(result.error?.code).toBe('CHILD_STALLED');
  // Preserve the root's exit code without reporting a failed wait as success.
  expect(result.exitStatus).toBe(0);
  expect(result.status).toBeNull();
  expect(() => process.kill(Number(result.stdout.trim()), 0)).toThrow();
}, 0);

test('safety remains enforced while a CPU probe is pending', async () => {
  const result = await run('setInterval(()=>{},1000)', {idleMs: 300, safetyMs: 700});
  expect(result.error?.code).toBe('CHILD_SAFETY_LIMIT');
  expect(result.status).not.toBe(0);
}, 0);

test('failed spawn and bounded output never masquerade as successful completion', async () => {
  const missing = await progressChild('g211-nonexistent-child-executable', []);
  expect(missing.error?.code).toBe('ENOENT');
  expect(missing.status).not.toBe(0);
  const overflow = await run('setInterval(()=>process.stdout.write("x".repeat(4096)),10)', {maxBuffer: 1024});
  expect(overflow.error?.code).toBe('ENOBUFS');
  expect(overflow.status).not.toBe(0);
}, 0);
