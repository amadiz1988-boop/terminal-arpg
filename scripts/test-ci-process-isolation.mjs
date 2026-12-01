import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn, execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {once} from 'node:events';
import {mkdtempSync, rmSync, writeFileSync, readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const exec = promisify(execFile);
const probe = fileURLToPath(new URL('./fixtures/ci-process-isolation-probe.mjs', import.meta.url));
const jobEnv = profile => ({...process.env, TEMP: profile, TMP: profile, TMPDIR: profile, G211_TEST_TMP_ROOT: profile});
function foreign(t) {
  const profile = mkdtempSync(join(process.env.G211_TEST_TMP_ROOT ?? tmpdir(), 'ci foreign-'));
  const child = spawn(process.execPath, ['--max-old-space-size=128', '-e',
    'console.log("ready");setInterval(()=>{},1000)', '--', '--user-data-dir=' + profile], {windowsHide: true});
  const ready = once(child.stdout, 'data');
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {const exited = once(child, 'exit'); child.kill(); await exited;}
    rmSync(profile, {recursive: true, force: true});
  });
  return {child, profile, ready};
}

test('P2 D6 failure cleanup preserves a foreign process after the original Chrome exited and its PID was reused', {timeout: 120_000}, async t => {
  const p = foreign(t); await p.ready;
  const result = await exec(process.execPath, ['--max-old-space-size=512', '--test-name-pattern=D6', probe, 'snapback', String(p.child.pid)],
    {windowsHide: true, timeout: 90_000, env: jobEnv(p.profile)}).then(value => ({...value, code: 0}), error => error);
  assert.equal(result.code, 1, 'the fixture deliberately exits before subscribing');
  assert.match(result.stdout + result.stderr, /the page subscribed/, 'exercise the real D6 finally after its page failure');
  assert.doesNotThrow(() => process.kill(p.child.pid, 0), 'cleanup must not kill a reused foreign PID');
});

for (const scenario of ['stale', 'older-grandchild', 'respawn-root']) {
  test('P5 public progressChild preserves foreign process: ' + scenario, {timeout: 120_000}, async t => {
    const p = foreign(t); await p.ready;
    const {stdout, stderr} = await exec(process.execPath, ['--max-old-space-size=256', probe, 'progress', String(p.child.pid), scenario, p.profile],
      {windowsHide: true, timeout: 90_000});
    assert.equal(p.child.exitCode, null, stdout + stderr);
    assert.doesNotThrow(() => process.kill(p.child.pid, 0));
  });
}

test('P5 older-grandchild ignores an older recycled-PPID candidate before the owned child', {timeout: 120_000}, async t => {
  const p = foreign(t); await p.ready;
  const hook = new URL('./fixtures/ci-process-isolation-inventory-hook.mjs', import.meta.url).href;
  const {stdout, stderr} = await exec(process.execPath, ['--max-old-space-size=256', '--import=' + hook,
    probe, 'progress', String(p.child.pid), 'older-grandchild', p.profile],
  {windowsHide: true, timeout: 90_000, env: jobEnv(p.profile)});
  assert.equal(p.child.exitCode, null, stdout + stderr);
  assert.doesNotThrow(() => process.kill(p.child.pid, 0));
});

test('two concurrent private-TEMP jobs clean up without deleting or killing the other job fixtures', {timeout: 120_000}, async t => {
  const a = foreign(t), b = foreign(t);
  await Promise.all([a.ready, b.ready]);
  const sentinel = join(b.profile, 'foreign.txt'); writeFileSync(sentinel, 'belongs to B');
  await Promise.all([[a, b], [b, a]].map(([own, other]) =>
    exec(process.execPath, ['--max-old-space-size=256', probe, 'progress', String(other.child.pid)],
      {windowsHide: true, timeout: 90_000, env: jobEnv(own.profile)})));
  assert.doesNotThrow(() => process.kill(a.child.pid, 0));
  assert.doesNotThrow(() => process.kill(b.child.pid, 0));
  const exited = once(a.child, 'exit'); a.child.kill(); await exited;
  rmSync(a.profile, {recursive: true});
  assert.equal(readFileSync(sentinel, 'utf8'), 'belongs to B');
  assert.doesNotThrow(() => process.kill(b.child.pid, 0));
});

test('P2 empty launch inventory still reaps a later owned profile process', {timeout: 120_000}, async t => {
  const p = foreign(t); await p.ready;
  await exec(process.execPath, ['--max-old-space-size=256', probe, 'browser-empty', String(p.child.pid), p.profile],
    {windowsHide: true, timeout: 90_000});
});

test('P2 owned reaper rejects a stale identity even when the PID is live', {timeout: 120_000}, async t => {
  const p = foreign(t); await p.ready;
  await exec(process.execPath, ['--max-old-space-size=256', probe, 'browser-identity', String(p.child.pid), p.profile],
    {windowsHide: true, timeout: 90_000});
  assert.doesNotThrow(() => process.kill(p.child.pid, 0));
});
