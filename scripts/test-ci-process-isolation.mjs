import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn, execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {once} from 'node:events';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const exec = promisify(execFile);
const probe = fileURLToPath(new URL('./fixtures/ci-process-isolation-probe.mjs', import.meta.url));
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
    {windowsHide: true, timeout: 90_000}).then(value => ({...value, code: 0}), error => error);
  assert.equal(result.code, 1, 'the fixture deliberately exits before subscribing');
  assert.match(result.stdout + result.stderr, /the page subscribed/, 'exercise the real D6 finally after its page failure');
  assert.doesNotThrow(() => process.kill(p.child.pid, 0), 'cleanup must not kill a reused foreign PID');
});

test('P5 public progressChild must not claim a foreign PID reused after inventory', {timeout: 120_000}, async t => {
  const p = foreign(t); await p.ready;
  const {stdout, stderr} = await exec(process.execPath, ['--max-old-space-size=256', probe, 'progress', String(p.child.pid)],
    {windowsHide: true, timeout: 90_000});
  assert.equal(p.child.exitCode, null, stdout + stderr);
  assert.doesNotThrow(() => process.kill(p.child.pid, 0));
});
