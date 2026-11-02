import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const fixture = fileURLToPath(new URL('./fixtures/restart-map-conf.ps1', import.meta.url));
function run(scenario, mutation = 'none') {
  return spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', fixture, '-Scenario', scenario, '-Mutation', mutation],
  {encoding: 'utf8', windowsHide: true, timeout: 45_000});
}

test('restart replaces the conf group with exe only after old map exits, recording hashes and backups', {timeout: 50_000}, () => {
  const child = run('group');
  assert.equal(child.status, 0, child.stdout + child.stderr);
  assert.equal(JSON.parse(child.stdout).result, 'PASS');
});
